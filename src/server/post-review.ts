import "server-only";
import fs from "node:fs";
import path from "node:path";
import { postChecks } from "@/lib/checks";
import type { MontageJob } from "@/lib/montage";
import { NETWORK_ORDER } from "@/lib/networks";
import type { Network, Post, PostReview } from "@/lib/types";
import { DATA_DIR, getMedia, getMediaRow, getPost, listAccounts, listProjects, savePost } from "./db";
import { saveJob } from "./montage";
import { voiceOf } from "./profiles";
import { tick } from "./scheduler";

/** Longest request Antoine can write on a post. */
export const MAX_REVIEW_NOTE = 1000;

const emptyReview = (): PostReview => ({ notes: [], versions: [] });

/**
 * Why the networks would refuse the post as it is, or undefined: the red checks of « À valider » (METRI-60), plus a
 * file that is gone or empty on the disk, which only the server sees.
 */
function problemOf(post: Post) {
  const ids = post.mediaIds ?? (post.mediaId ? [post.mediaId] : []);
  const items = ids.map((id) => getMedia(id));
  const accounts = listAccounts().filter((a) => post.accountIds.includes(a.id));
  const networks = [...new Set(accounts.map((a) => a.network))] as Network[];
  const red = postChecks({ format: post.format, items, networks, caption: post.caption, youtube: post.youtube }).find((c) => c.level === "red");
  if (red) return red.text;
  for (const id of ids) {
    const row = getMediaRow(id);
    const file = row?.file ? path.join(DATA_DIR, "media", path.basename(row.file)) : undefined;
    let size = 0;
    try {
      size = file ? fs.statSync(file).size : 0;
    } catch {}
    if (file && !size) return "Le fichier d'une photo ou d'une vidéo du post est vide ou introuvable sur le serveur : remplace-la.";
  }
  return undefined;
}

/**
 * Validates a post that waited for validation: it is scheduled at the date proposed, or at `at`.
 * A date already past is refused unless `now` is set, so that validating a late post never publishes it by surprise.
 */
export function approvePost(post: Post, opts: { at?: string; now?: boolean } = {}): Post | string {
  if (post.status !== "review" && post.status !== "draft") return "Ce post n'attend pas de validation.";
  if (post.review?.notes.some((n) => n.state === "pending")) return "Claude corrige encore ce post : attends sa nouvelle version.";
  const when = new Date(opts.at ?? post.scheduledAt);
  if (isNaN(when.getTime())) return "Date invalide";
  if (when <= new Date() && !opts.now) return "La date proposée est passée : choisis une nouvelle date.";
  const problem = problemOf(post);
  if (problem) return problem;
  const next: Post = { ...post, status: "scheduled", scheduledAt: (when <= new Date() ? new Date() : when).toISOString() };
  savePost(next);
  if (when <= new Date()) void tick();
  return next;
}

/** The project the post belongs to: the first one that holds all its accounts. */
function projectOf(post: Post) {
  const projects = listProjects();
  return projects.find((p) => post.accountIds.every((id) => p.accountIds.includes(id))) ?? projects.find((p) => post.accountIds.some((id) => p.accountIds.includes(id)));
}

/**
 * Antoine's request on a post waiting for validation ("raccourcis la légende"): the Mac's Claude rewrites the caption
 * (a "caption" job tied to the post). The post stays in the queue and comes back with the new caption.
 */
export function commentPost(post: Post, text: string): Post | string {
  if (post.status !== "review" && post.status !== "draft") return "Ce post n'attend pas de validation.";
  const request = text.trim().slice(0, MAX_REVIEW_NOTE);
  if (!request) return "Écris ce que Claude doit changer.";
  if (post.review?.notes.some((n) => n.state === "pending")) return "Claude corrige déjà ce post.";
  const accounts = listAccounts().filter((a) => post.accountIds.includes(a.id));
  if (!accounts.length) return "Le post n'a plus de compte.";
  const networks = NETWORK_ORDER.filter((n: Network) => accounts.some((a) => a.network === n));
  const media = post.mediaId ? getMedia(post.mediaId) : undefined;
  const project = projectOf(post);
  const noteId = crypto.randomUUID();
  const now = new Date().toISOString();
  const job: MontageJob = {
    id: crypto.randomUUID(),
    kind: "caption",
    title: `Correction : ${(post.caption.split("\n")[0] || media?.title || "post").slice(0, 100)}`,
    projectId: project?.id,
    voice: voiceOf(project?.id),
    status: "queued",
    action: "caption",
    brief: { format: media?.aspect ?? "9:16" },
    caption: {
      networks,
      accounts: accounts.map((a) => ({ network: a.network, handle: a.handle })),
      project: project?.name,
      draft: [
        "LÉGENDE ACTUELLE (garde tout ce que la consigne ne vise pas) :",
        post.caption.trim() || "(vide)",
        "",
        `CONSIGNE D'ANTOINE, À APPLIQUER À CETTE LÉGENDE : ${request}`,
      ].join("\n").slice(0, 5000),
      mediaId: media?.id,
      youtube: networks.includes("youtube"),
      postId: post.id,
      noteId,
    },
    rushIds: [],
    versions: [],
    createdAt: now,
    updatedAt: now,
  };
  saveJob(job, null);
  const review = post.review ?? emptyReview();
  const next: Post = { ...post, review: { ...review, notes: [...review.notes, { id: noteId, text: request, at: now, state: "pending", jobId: job.id }] } };
  savePost(next);
  return next;
}

/** The Mac rewrote the caption of a post waiting for validation: the post takes it, the old one is kept. */
export function applyCaptionRevision(job: MontageJob) {
  const c = job.caption;
  if (!c?.postId || !c.result) return;
  const post = getPost(c.postId);
  if (!post) return;
  const review = post.review ?? emptyReview();
  const changed = c.result.caption.trim() !== post.caption.trim();
  const next: Post = {
    ...post,
    caption: c.result.caption,
    youtube: post.youtube && c.result.youtubeTitle ? { ...post.youtube, title: c.result.youtubeTitle } : post.youtube,
    review: {
      notes: review.notes.map((n) => (n.id === c.noteId ? { ...n, state: "done", error: undefined } : n)),
      versions: changed ? [...review.versions, { caption: post.caption, at: new Date().toISOString() }].slice(-10) : review.versions,
    },
  };
  // Published or scheduled meanwhile (validated from the calendar): the caption Antoine validated stays.
  if (post.status !== "review" && post.status !== "draft") {
    savePost({ ...post, review: { ...review, notes: next.review!.notes.map((n) => (n.id === c.noteId ? { ...n, state: "failed", error: "Le post était déjà validé." } : n)) } });
    return;
  }
  savePost(next);
}

/** The Mac could not rewrite the caption: the request shows the error, and the post can be validated or asked again. */
export function failCaptionRevision(job: MontageJob) {
  const c = job.caption;
  if (!c?.postId) return;
  const post = getPost(c.postId);
  if (!post?.review) return;
  const notes = post.review.notes.map((n) => (n.id === c.noteId && n.state === "pending" ? { ...n, state: "failed" as const, error: job.error?.slice(0, 300) } : n));
  savePost({ ...post, review: { ...post.review, notes } });
}

/** A request whose job disappeared (deleted from the Mac's list) no longer blocks the post. */
export function releaseLostNote(post: Post, jobExists: (id: string) => boolean): Post {
  if (!post.review?.notes.some((n) => n.state === "pending" && n.jobId && !jobExists(n.jobId))) return post;
  const notes = post.review.notes.map((n) => (n.state === "pending" && n.jobId && !jobExists(n.jobId) ? { ...n, state: "failed" as const, error: "La demande a été retirée du Mac." } : n));
  const next = { ...post, review: { ...post.review, notes } };
  savePost(next);
  return next;
}
