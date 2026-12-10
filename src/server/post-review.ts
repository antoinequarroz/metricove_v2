import "server-only";
import fs from "node:fs";
import { postChecks } from "@/lib/checks";
import { REEL_VIDEO, VIDEO_WORKER, type MontageJob } from "@/lib/montage";
import { NETWORK_ORDER } from "@/lib/networks";
import { DEFAULT_STYLE, noteLines } from "@/lib/profiles";
import type { Network, Post, PostReview, PostVersion, RemakeKind } from "@/lib/types";
import { getMedia, getMediaRow, getPost, listAccounts, listProjects, savePost } from "./db";
import { jobDesign } from "./design";
import { ingestVideo } from "./media";
import { localMediaPath } from "./media-store";
import { isStored } from "./object-store";
import { dropPreviews, previewPath, release, saveJob } from "./montage";
import { profileOf, saveProfile, styleIdOf, voiceOf } from "./profiles";
import { tick } from "./scheduler";
import { budgetBlock } from "./costs";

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
    // A file in object storage was checked when it was sent there (offloadMedia): only a file on the disk is looked at.
    const file = row?.file && !isStored(row.file) ? localMediaPath(row.file) : undefined;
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
  if (remaking(post)) return "Claude refait encore ce post : attends sa nouvelle version.";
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
  if (remaking(post)) return "Claude refait ce post : attends sa nouvelle version.";
  const accounts = listAccounts().filter((a) => post.accountIds.includes(a.id));
  if (!accounts.length) return "Le post n'a plus de compte.";
  const networks = NETWORK_ORDER.filter((n: Network) => accounts.some((a) => a.network === n));
  const media = post.mediaId ? getMedia(post.mediaId) : undefined;
  const project = projectOf(post);
  const blocked = budgetBlock(project?.id);
  if (blocked) return blocked;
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
  const lostNote = post.review?.notes.some((n) => n.state === "pending" && n.jobId && !jobExists(n.jobId));
  const r = post.review?.remake;
  const lostRemake = !!r && r.state !== "failed" && !jobExists(r.jobId);
  if (!post.review || (!lostNote && !lostRemake)) return post;
  const notes = post.review.notes.map((n) => (n.state === "pending" && n.jobId && !jobExists(n.jobId) ? { ...n, state: "failed" as const, error: "La demande a été retirée du Mac." } : n));
  const remake = lostRemake && r ? { ...r, state: "failed" as const, error: "La demande a été retirée du Mac." } : post.review.remake;
  const next = { ...post, review: { ...post.review, notes, remake } };
  savePost(next);
  return next;
}

/* ---------- « Refaire en… » (METRI-55) ---------- */

/** Claude is making a new version of the post in another format. */
const remaking = (post: Post) => !!post.review?.remake && post.review.remake.state !== "failed";

export const REMAKE_LABEL: Record<RemakeKind, string> = { carousel: "carrousel", photo: "post photo", reel: "reel animé" };

/** The version the post has now, as it is kept in its history. */
const versionOf = (post: Post, remade?: RemakeKind): PostVersion => ({
  caption: post.caption,
  at: new Date().toISOString(),
  ...(post.mediaId ? { mediaId: post.mediaId } : {}),
  ...(post.mediaIds?.length ? { mediaIds: post.mediaIds } : {}),
  ...(post.format ? { format: post.format } : {}),
  ...(remade ? { remade } : {}),
});

const MAX_VERSIONS = 10;

/**
 * « Refaire en… » on a post waiting for validation: Claude makes it again in another format from its text, by itself.
 * A carousel or a photo: Claude writes the slides (a "post" job), the page draws them in the project's look and
 * attaches them (attachRemake). A reel: the Mac makes a video reel; its first video replaces the post's media
 * (applyReelRemake). The post stays in « À valider » and its old version stays in the history.
 */
export function remakePost(post: Post, raw: unknown, rawStyle?: unknown): Post | string {
  if (post.status !== "review" && post.status !== "draft") return "Ce post n'attend pas de validation.";
  const kind = (["carousel", "photo", "reel"] as const).find((k) => k === raw);
  if (!kind) return "Format inconnu";
  if (post.review?.notes.some((n) => n.state === "pending")) return "Claude corrige déjà ce post.";
  if (remaking(post)) return "Claude refait déjà ce post.";
  const accounts = listAccounts().filter((a) => post.accountIds.includes(a.id));
  if (!accounts.length) return "Le post n'a plus de compte.";
  const networks = NETWORK_ORDER.filter((n: Network) => accounts.some((a) => a.network === n));
  const media = post.mediaId ? getMedia(post.mediaId) : undefined;
  const subject = post.caption.trim() || media?.title || "";
  if (subject.length < REEL_VIDEO.minRequest) return "Le post n'a pas assez de texte pour que Claude le refasse : écris d'abord sa légende.";
  const project = projectOf(post);
  const blocked = budgetBlock(project?.id);
  if (blocked) return blocked;
  // The style asked for, else the one the post was made with (same project), else the project's main style.
  const styleId = project ? styleIdOf(project.id, rawStyle ?? (post.design?.projectId === project.id ? post.design.styleId : undefined)) : undefined;
  const now = new Date().toISOString();
  const base = {
    id: crypto.randomUUID(),
    projectId: project?.id,
    ...(styleId && styleId !== DEFAULT_STYLE ? { styleId } : {}),
    status: "queued" as const,
    forPost: post.id,
    rushIds: [],
    versions: [],
    createdAt: now,
    updatedAt: now,
  };
  let job: MontageJob;
  if (kind === "reel") {
    if (!project) return "Le post n'appartient à aucun projet : refais-le depuis le Studio.";
    // The logo stays out of the job (the Mac gets it when it takes the job), as in the Studio.
    const { logo: _logo, ...stored } = profileOf(project, styleId).look;
    void _logo;
    job = {
      ...base,
      kind: "motion",
      title: `Reel animé : ${(subject.split("\n")[0] ?? subject).slice(0, 60)}`,
      action: "motion",
      brief: { format: "9:16" },
      motion: {
        mode: "video",
        scenes: [],
        request: [`Refais ce post en reel vertical, avec le même message. Écris aussi sa description.`, "", "POST À REFAIRE :", subject].join("\n").slice(0, REEL_VIDEO.request),
        source: "post",
        music: true,
        logo: true,
        look: stored,
        project: project?.name,
      },
      minWorker: VIDEO_WORKER,
    };
  } else {
    job = {
      ...base,
      kind: "post",
      title: `Post : ${subject.split("\n")[0] ?? subject}`.slice(0, 120),
      voice: voiceOf(project?.id, styleId),
      action: "post",
      brief: { format: "4:5" },
      post: {
        idea: [kind === "carousel" ? "Refais ce post en carrousel, avec le même message." : "Refais ce post en un seul visuel, avec le même message.", "", subject].join("\n").slice(0, 3000),
        slides: kind === "carousel" ? 5 : 1,
        networks,
        accounts: accounts.map((a) => ({ network: a.network, handle: a.handle })),
        project: project?.name,
      },
    };
  }
  saveJob(job, null);
  const review = post.review ?? emptyReview();
  const next: Post = { ...post, review: { ...review, remake: { kind, jobId: job.id, at: now, state: "pending" } } };
  savePost(next);
  return next;
}

/** The post a remake job is for, while it still waits for this job. */
function remakeTarget(job: MontageJob) {
  const post = job.forPost ? getPost(job.forPost) : undefined;
  return post?.review?.remake?.jobId === job.id ? post : undefined;
}

/** The remake could not be made: the post shows why and can be validated as it is, or remade again. */
export function failRemake(job: MontageJob, error = job.error) {
  const post = remakeTarget(job);
  if (!post?.review?.remake) return;
  savePost({ ...post, review: { ...post.review, remake: { ...post.review.remake, state: "failed", error: (error || "Erreur inconnue").slice(0, 300) } } });
}

/** A post the remake arrives too late for (validated, published or deleted meanwhile). */
function tooLate(post: Post) {
  return post.status !== "review" && post.status !== "draft";
}

/** Claude wrote the slides of a carousel or photo remake: the page that has « À valider » open draws them. */
export function remakeWritten(job: MontageJob) {
  const post = remakeTarget(job);
  if (!post?.review?.remake) return;
  if (tooLate(post)) return failRemake(job, "Le post était déjà validé.");
  savePost({ ...post, review: { ...post.review, remake: { ...post.review.remake, state: "render" } } });
}

/** The first video of a reel remake: it goes to the library and replaces the post's media; the job is over. */
export function applyReelRemake(job: MontageJob, n: number): boolean {
  const post = remakeTarget(job);
  if (!post?.review?.remake) return false;
  const file = previewPath(job.id, n);
  if (!fs.existsSync(file)) return false;
  const { media } = ingestVideo(file, "reel.mp4", { title: job.title.replace(/^Reel animé : /, ""), source: "claude-code", design: jobDesign(job, n) });
  job.approved = n;
  job.mediaId = media.id;
  dropPreviews(job.id);
  job.versions.forEach((v) => (v.preview = false));
  release(job, "done");
  if (tooLate(post)) {
    failRemake(job, "Le post était déjà validé : le reel est dans Médias.");
    return true;
  }
  const caption = job.versions.find((v) => v.n === n)?.reel?.video?.caption?.trim();
  const review = post.review;
  savePost({
    ...post,
    caption: caption || post.caption,
    mediaId: media.id,
    mediaIds: undefined,
    format: undefined,
    design: media.design,
    youtube: post.youtube ? { ...post.youtube, format: media.duration <= 180 ? "short" : "video" } : post.youtube,
    review: { ...review, versions: [...review.versions, versionOf(post, "reel")].slice(-MAX_VERSIONS), remake: undefined },
  });
  return true;
}

/**
 * The page drew the slides of a carousel or photo remake and sent them to the library: they become the post's media,
 * with the caption Claude wrote. Only the remake the post waits for, once: a second page gets an error.
 */
export function attachRemake(post: Post, job: MontageJob | undefined, raw: unknown): Post | string {
  const r = post.review?.remake;
  if (!r || !job || r.jobId !== job.id || r.state !== "render") return "Cette nouvelle version est déjà arrivée.";
  if (tooLate(post)) return "Ce post n'attend plus de validation.";
  const ids = (Array.isArray(raw) ? raw : []).filter((id): id is string => typeof id === "string" && !!getMedia(id)).slice(0, 10);
  if (!ids.length) return "Visuels introuvables";
  const caption = job.post?.result?.caption.trim();
  const next: Post = {
    ...post,
    caption: caption || post.caption,
    mediaId: ids[0],
    mediaIds: ids.length > 1 ? ids : undefined,
    format: "feed",
    // The slides were drawn in the style the remake was asked with.
    design: jobDesign(job),
    youtube: undefined,
    review: { ...post.review!, versions: [...post.review!.versions, versionOf(post, r.kind)].slice(-MAX_VERSIONS), remake: undefined },
  };
  savePost(next);
  return next;
}

/** Back to an earlier version: it becomes the post again, and the version it had goes to the history. */
export function restoreVersion(post: Post, at: unknown): Post | string {
  if (post.status !== "review" && post.status !== "draft") return "Ce post n'attend pas de validation.";
  if (remaking(post) || post.review?.notes.some((n) => n.state === "pending")) return "Claude travaille sur ce post : attends sa nouvelle version.";
  const v = post.review?.versions.find((x) => x.at === at);
  if (!v || !post.review) return "Version introuvable";
  const hasMedia = !!(v.mediaId || v.mediaIds?.length);
  const next: Post = {
    ...post,
    caption: v.caption,
    ...(hasMedia ? { mediaId: v.mediaId ?? v.mediaIds?.[0], mediaIds: v.mediaIds, format: v.format } : {}),
    review: { ...post.review, versions: [...post.review.versions.filter((x) => x !== v), versionOf(post)].slice(-MAX_VERSIONS) },
  };
  savePost(next);
  return next;
}

/**
 * « Garder comme règle » : a request Antoine made on a post becomes a note of the project's style, so Claude follows
 * it on the next posts (the notes travel in the tone, voiceOf).
 */
export function keepAsRule(post: Post, noteId: unknown): Post | string {
  const note = post.review?.notes.find((n) => n.id === noteId);
  if (!note || !post.review) return "Demande introuvable";
  const project = projectOf(post);
  if (!project) return "Le post n'appartient à aucun projet.";
  const profile = profileOf(project);
  const rule = note.text.replace(/\s+/g, " ").trim();
  if (!noteLines(profile.notes).includes(rule)) {
    const saved = saveProfile(project, { notes: [profile.notes.trim(), rule].filter(Boolean).join("\n") });
    if (typeof saved === "string") return saved;
  }
  const next: Post = { ...post, review: { ...post.review, notes: post.review.notes.map((n) => (n.id === note.id ? { ...n, kept: true } : n)) } };
  savePost(next);
  return next;
}
