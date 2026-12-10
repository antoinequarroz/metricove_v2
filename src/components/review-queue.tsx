"use client";

import { Menu } from "@base-ui-components/react/menu";
import { AlertTriangle, BookmarkPlus, Check, ChevronDown, Clapperboard, Clock, History, Lightbulb, ListChecks, Loader2, MessageSquare, Palette, Pencil, Sparkles, Trash2, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { checkColor, postChecks, type Check as PostCheck, type CheckColor } from "@/lib/checks";
import { fmtChf, fmtSeconds } from "@/lib/costs";
import type { MontageJob } from "@/lib/montage";
import { NETWORKS } from "@/lib/networks";
import { designLabel } from "@/lib/design";
import { DEFAULT_STYLE, lookOf } from "@/lib/profiles";
import { PLAN_FORMATS } from "@/lib/strategy";
import { useProjectAccounts, useStore } from "@/lib/store";
import type { Account, Media, Post, PostVersion, Project, RemakeKind } from "@/lib/types";
import { useCosts } from "@/lib/use-costs";
import { useProfiles } from "@/lib/use-profiles";
import { cn, fmt } from "@/lib/utils";
import { appFonts, type Deck, emptyDeck, loadFonts, newSlide, renderSlide } from "@/lib/visuals";
import { JobLine } from "./job-progress";
import { useMontage } from "./montage/use-montage";
import { PostPreview } from "./previews";
import { Avatar, AvatarStack, Button, Kbd, MediaThumb } from "./ui";

/** Longest request (the server cuts there too). */
const MAX_NOTE = 1000;

/** The same hour as the proposed date, on the first day it is still ahead. */
/** Whether this person may validate (METRI-73): a creator only when their space lets them publish. */
const NO_APPROVE = "Un admin ou un valideur de l'espace valide ce post";
function useCanApprove() {
  const space = useStore((s) => s.space);
  return space.role !== "createur" || space.creatorsPublish;
}

function nextSlot(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const next = new Date(now);
  next.setHours(d.getHours(), d.getMinutes(), 0, 0);
  if (next <= new Date(now.getTime() + 5 * 60_000)) next.setDate(next.getDate() + 1);
  return next;
}

type Slot = { at: string; hour: number; observed: boolean; reason: string };

/** The best time for a post (METRI-78), asked again when its proposed date changes. */
function useSlot(postId: string, scheduledAt: string) {
  const [slot, setSlot] = useState<Slot | undefined>();
  useEffect(() => {
    let live = true;
    fetch(`/api/posts/${encodeURIComponent(postId)}/slot`)
      .then((r) => (r.ok ? r.json() : undefined))
      .then((b: Slot | undefined) => live && setSlot(b?.at ? b : undefined))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [postId, scheduledAt]);
  return slot;
}

/** Value of an <input type="datetime-local"> in local time. */
const localInput = (d: Date) => fmt(d, "yyyy-MM-dd'T'HH:mm");

const isLate = (p: Post) => new Date(p.scheduledAt) <= new Date();
const pendingNote = (p: Post) => p.review?.notes.find((n) => n.state === "pending");
/** « Refaire en… » on the way (Claude writes, or this page draws the slides). */
const remaking = (p: Post) => (p.review?.remake && p.review.remake.state !== "failed" ? p.review.remake : undefined);
/** Claude is working on the post: it cannot be validated until the new version is there. */
const working = (p: Post) => !!pendingNote(p) || !!remaking(p);
const lastNote = (p: Post) => p.review?.notes.at(-1);

async function decide(id: string, body: Record<string, unknown>): Promise<Post> {
  const res = await fetch(`/api/posts/${id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Erreur ${res.status}`);
  return data as Post;
}

/** The check before publishing (METRI-60), with the same rules as the server. */
function checksOf(p: Post, media: Media[], accounts: Account[]): PostCheck[] {
  const ids = p.mediaIds ?? (p.mediaId ? [p.mediaId] : []);
  const networks = [...new Set(accounts.filter((a) => p.accountIds.includes(a.id)).map((a) => a.network))];
  return postChecks({ format: p.format, items: ids.map((id) => media.find((m) => m.id === id)), networks, caption: p.caption, youtube: p.youtube });
}

const CHECK_LABEL: Record<CheckColor, string> = { green: "Prêt à partir", orange: "À vérifier", red: "Bloqué" };

/** Green, orange or red dot: what the check thinks of the post. */
function CheckDot({ color, className }: { color: CheckColor; className?: string }) {
  return (
    <span
      role="img"
      aria-label={CHECK_LABEL[color]}
      title={CHECK_LABEL[color]}
      className={cn("size-2 shrink-0 rounded-full", color === "red" ? "bg-danger" : color === "orange" ? "bg-warn" : "bg-ok", className)}
    />
  );
}

/** The formats Claude makes again by itself; a face cam video needs rushes, so it opens the Studio. */
const REMAKES: { kind: RemakeKind; label: string; hint: string }[] = [
  { kind: "carousel", label: "Carrousel", hint: "5 visuels" },
  { kind: "photo", label: "Post photo", hint: "1 visuel" },
  { kind: "reel", label: "Reel animé", hint: "vidéo 9:16" },
];
const REMAKE_NAME: Record<RemakeKind, string> = { carousel: "carrousel", photo: "post photo", reel: "reel animé" };

/** The project the post belongs to, by the same rule as the server: the first one that holds all its accounts. */
const projectOf = (p: Post, projects: Project[]) =>
  projects.find((x) => p.accountIds.every((id) => x.accountIds.includes(id))) ?? projects.find((x) => p.accountIds.some((id) => x.accountIds.includes(id)));

/** Where the request of a « Refaire en… » stands: read from the montage program's list only while one is running. */
function RemakeJob({ jobId }: { jobId: string }) {
  const { data } = useMontage();
  const job = data?.jobs.find((j) => j.id === jobId);
  return job && job.action ? <JobLine job={job} worker={data?.worker} className="mt-2" /> : null;
}

/**
 * Claude wrote the slides of a « Refaire en carrousel / photo »: this page draws them in the project's look (the same
 * drawing as the Studio's visuals), sends them to the library and attaches them to the post. One post at a time; if
 * another page was faster, the server refuses and the visuals drawn here are removed.
 */
function useRemakeRenderer(queue: Post[]) {
  const projects = useStore((s) => s.projects);
  const uploadMedia = useStore((s) => s.uploadMedia);
  const deleteMedia = useStore((s) => s.deleteMedia);
  const load = useStore((s) => s.load);
  const { profiles, styles } = useProfiles();
  const busy = useRef(false);
  const tried = useRef(new Set<string>());
  const next = queue.find((p) => p.review?.remake?.state === "render" && !tried.current.has(p.review.remake.jobId));
  useEffect(() => {
    const r = next?.review?.remake;
    if (!next || !r || busy.current || profiles === undefined) return;
    busy.current = true;
    tried.current.add(r.jobId);
    const post = next;
    const ids: string[] = [];
    (async () => {
      try {
        const res = await fetch(`/api/montage/jobs/${r.jobId}`);
        const job = ((await res.json().catch(() => ({}))) as { job?: MontageJob }).job;
        const result = job?.post?.result;
        if (!result?.slides.length) throw new Error("Claude n'a pas écrit de visuels");
        const project = projectOf(post, projects);
        // The style the remake was asked with (else the project's main style).
        const profile = project ? (styles?.[project.id]?.find((x) => x.id === (job?.styleId ?? DEFAULT_STYLE)) ?? profiles?.[project.id]) : undefined;
        const deck: Deck = {
          ...emptyDeck(),
          ...(profile ? { ...lookOf(profile.look), logo: profile.look.logo } : {}),
          format: "4:5",
          slides: result.slides.slice(0, r.kind === "photo" ? 1 : 10).map((x) => newSlide(x.title, x.body)),
          caption: result.caption,
        };
        const fonts = appFonts();
        await loadFonts(fonts);
        const name = (deck.slides[0].title.trim() || "Visuel").replace(/\s+/g, " ").slice(0, 60);
        for (let i = 0; i < deck.slides.length; i++) {
          const blob = await renderSlide(deck, i, fonts);
          const n = deck.slides.length;
          const file = new File([blob], `${name.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase() || "visuel"}-${i + 1}.jpg`, { type: "image/jpeg" });
          ids.push((await uploadMedia(file, undefined, n > 1 ? `${name} (${i + 1}/${n})` : name)).id);
        }
        await decide(post.id, { action: "attach", jobId: r.jobId, mediaIds: ids });
        toast.success(`Nouvelle version : ${REMAKE_NAME[r.kind]}`, { description: "L'ancienne version reste dans l'historique du post." });
      } catch (e) {
        await Promise.allSettled(ids.map((id) => deleteMedia(id)));
        // Another page attached its visuals first: nothing to say.
        if (!/déjà arrivée/.test((e as Error).message)) {
          toast.error("Nouvelle version pas dessinée", { description: `${(e as Error).message}. Nouvel essai dans une minute.` });
          setTimeout(() => tried.current.delete(r.jobId), 60_000);
        }
      } finally {
        busy.current = false;
        await load().catch(() => {});
      }
    })();
  }, [next, profiles, styles, projects, uploadMedia, deleteMedia, load]);
}

export function ReviewQueue() {
  const canApprove = useCanApprove();
  const all = useStore((s) => s.posts);
  const media = useStore((s) => s.media);
  const load = useStore((s) => s.load);
  const scope = useProjectAccounts();
  const queue = useMemo(
    () =>
      all
        .filter((p) => p.status === "review" && p.accountIds.some((id) => scope.some((a) => a.id === id)))
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    [all, scope],
  );
  const [currentId, setCurrentId] = useState<string>();
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const current = queue.find((p) => p.id === currentId) ?? queue[0];
  const commentRef = useRef<HTMLTextAreaElement>(null);

  useRemakeRenderer(queue);
  // A request on the way: look for Claude's new version more often than the app does.
  const waiting = queue.some(working);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), 5000);
    return () => clearInterval(id);
  }, [waiting, load]);

  const stillChecked = checked.filter((id) => queue.some((p) => p.id === id));
  /** After a decision, the next post of the queue opens. */
  const after = (id: string) => {
    const i = queue.findIndex((p) => p.id === id);
    setCurrentId((queue[i + 1] ?? queue[i - 1])?.id);
    setChecked((c) => c.filter((x) => x !== id));
  };

  const approve = useCallback(
    async (p: Post, at?: Date) => {
      setBusy(true);
      try {
        await decide(p.id, { action: "approve", at: at?.toISOString() });
        after(p.id);
        toast.success("Post validé", { description: `Programmé le ${fmt(at ?? new Date(p.scheduledAt), "EEEE d MMMM 'à' HH:mm")}.` });
        await load();
      } catch (e) {
        toast.error("Pas validé", { description: (e as Error).message });
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queue, load],
  );

  const approveChecked = async () => {
    const picked = queue.filter((p) => stillChecked.includes(p.id));
    const late = picked.filter(isLate);
    const ready = picked.filter((p) => !isLate(p));
    setBusy(true);
    let ok = 0;
    const errors: string[] = [];
    for (const p of ready) {
      try {
        await decide(p.id, { action: "approve" });
        ok++;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    setBusy(false);
    setChecked(late.map((p) => p.id));
    await load().catch(() => {});
    if (ok) toast.success(`${ok} post${ok > 1 ? "s" : ""} validé${ok > 1 ? "s" : ""}`, { description: "Ils partiront à la date proposée." });
    if (late.length) toast(`${late.length} post${late.length > 1 ? "s" : ""} en retard`, { description: "Leur date est passée : choisis une nouvelle date pour chacun." });
    if (errors.length) toast.error(`${errors.length} refusé${errors.length > 1 ? "s" : ""}`, { description: errors[0] });
  };

  // Keyboard: J / K (or arrows) move, V validates, C comments, X selects.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (useStore.getState().composer.open || !current) return;
      const i = queue.findIndex((p) => p.id === current.id);
      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setCurrentId(queue[Math.min(queue.length - 1, i + 1)]?.id);
      } else if (k === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setCurrentId(queue[Math.max(0, i - 1)]?.id);
      } else if (k === "v" && canApprove && !busy && !isLate(current) && !working(current)) {
        e.preventDefault();
        // Moved to another time on the card (best slot or date typed): V validates at that time, as the button does.
        const moved = document.querySelector<HTMLButtonElement>("[data-rescheduled]");
        if (moved) moved.click();
        else void approve(current);
      } else if (k === "c") {
        e.preventDefault();
        commentRef.current?.focus();
      } else if (k === "x") {
        e.preventDefault();
        setChecked((c) => (c.includes(current.id) ? c.filter((x) => x !== current.id) : [...c, current.id]));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [queue, current, busy, approve, canApprove]);

  const allChecked = queue.length > 0 && stillChecked.length === queue.length;

  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div>
          <h1 className="font-display text-[30px] leading-none">À valider</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">Les posts préparés par Claude et les agents. Valide, ou demande une correction.</p>
        </div>
        {queue.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-[12.5px] text-ink-2 hover:bg-ink/[0.04]">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={allChecked} onChange={() => setChecked(allChecked ? [] : queue.map((p) => p.id))} />
              Tout sélectionner
            </label>
            <Button variant="primary" disabled={!stillChecked.length || busy || !canApprove} onClick={approveChecked} title={canApprove ? undefined : NO_APPROVE}>
              <Check className="size-4" strokeWidth={2.4} />
              Valider {stillChecked.length ? `la sélection (${stillChecked.length})` : "la sélection"}
            </Button>
          </div>
        )}
      </header>

      {queue.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="rise flex max-w-sm flex-col items-center gap-1 text-center">
            <span className="mb-2 flex size-10 items-center justify-center rounded-full bg-review-soft text-review">
              <ListChecks className="size-5" />
            </span>
            <p className="text-[15px] font-medium">Rien à valider</p>
            <p className="text-[13px] text-ink-3">Quand l&apos;autopilote, la stratégie ou un agent prépare un post, il arrive ici avant de partir.</p>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(240px,300px)_minmax(0,1fr)] max-md:grid-cols-1 2xl:grid-cols-[360px_minmax(0,1fr)]">
          <ul className="scroll-thin min-h-0 overflow-y-auto border-r border-line p-2 max-md:max-h-[40vh] max-md:border-r-0 max-md:border-b" aria-label="Posts à valider">
            {queue.map((p) => (
              <QueueRow
                key={p.id}
                post={p}
                media={media}
                active={p.id === current?.id}
                checked={stillChecked.includes(p.id)}
                onOpen={() => setCurrentId(p.id)}
                onCheck={() => setChecked((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))}
              />
            ))}
          </ul>
          {current && <ReviewDetail key={current.id} post={current} media={media} busy={busy} onApprove={approve} commentRef={commentRef} onDeleted={() => after(current.id)} />}
        </div>
      )}
    </>
  );
}

function QueueRow({ post, media, active, checked, onOpen, onCheck }: { post: Post; media: Media[]; active: boolean; checked: boolean; onOpen: () => void; onCheck: () => void }) {
  const all = useStore((s) => s.accounts);
  const accounts = all.filter((a) => post.accountIds.includes(a.id));
  const m = media.find((x) => x.id === post.mediaId);
  const color = checkColor(checksOf(post, media, all));
  const late = isLate(post);
  const pending = working(post);
  const failed = lastNote(post)?.state === "failed" || post.review?.remake?.state === "failed";
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <li ref={ref}>
      <div
        className={cn(
          "group flex w-full items-center gap-2.5 rounded-lg px-2 py-2 transition-colors duration-150",
          active ? "bg-surface shadow-card ring-1 ring-line-strong" : "hover:bg-ink/[0.035]",
        )}
      >
        <input type="checkbox" aria-label="Sélectionner" checked={checked} onChange={onCheck} className="size-4 shrink-0 accent-[var(--accent)]" />
        <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none">
          {m ? <MediaThumb media={m} showMeta={false} className="size-11 shrink-0 rounded-md" /> : <span className="size-11 shrink-0 rounded-md bg-surface-2" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] leading-snug font-medium">{post.caption.split("\n")[0] || "Sans texte"}</span>
            <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-3">
              <CheckDot color={color} />
              <AvatarStack accounts={accounts} size={16} />
              <span className={cn("tabular truncate", late && "text-danger")}>
                {late ? "En retard · " : ""}
                {fmt(post.scheduledAt, "EEE d MMM, HH:mm")}
              </span>
              {pending && <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-review" aria-label="Claude travaille sur ce post" />}
              {!pending && failed && <AlertTriangle className="ml-auto size-3.5 shrink-0 text-danger" aria-label="Correction impossible" />}
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}

function ReviewDetail({
  post,
  media,
  busy,
  onApprove,
  commentRef,
  onDeleted,
}: {
  post: Post;
  media: Media[];
  busy: boolean;
  onApprove: (p: Post, at?: Date) => Promise<void>;
  commentRef: React.RefObject<HTMLTextAreaElement | null>;
  onDeleted: () => void;
}) {
  const canApprove = useCanApprove();
  const allAccounts = useStore((s) => s.accounts);
  const accounts = allAccounts.filter((a) => post.accountIds.includes(a.id));
  const checks = checksOf(post, media, allAccounts);
  const color = checkColor(checks);
  const blocked = color === "red";
  const openComposer = useStore((s) => s.openComposer);
  const deletePost = useStore((s) => s.deletePost);
  const load = useStore((s) => s.load);
  const [previewId, setPreviewId] = useState(accounts[0]?.id);
  const preview: Account | undefined = accounts.find((a) => a.id === previewId) ?? accounts[0];
  const items = (post.mediaIds ?? (post.mediaId ? [post.mediaId] : [])).map((id) => media.find((m) => m.id === id)).filter((m): m is Media => !!m);
  const late = isLate(post);
  const [when, setWhen] = useState(() => localInput(late ? nextSlot(post.scheduledAt) : new Date(post.scheduledAt)));
  // The best time for this post (METRI-78): one click moves it there; a past date starts from it.
  const slot = useSlot(post.id, post.scheduledAt);
  const [moved, setMoved] = useState(false);
  const touched = useRef(false);
  useEffect(() => {
    if (late && slot && !touched.current) setWhen(localInput(new Date(slot.at)));
  }, [late, slot]);
  const slotDiffers = slot && Math.abs(new Date(slot.at).getTime() - new Date(post.scheduledAt).getTime()) >= 60_000;
  const onSlot = slot && Math.abs(new Date(slot.at).getTime() - new Date(when).getTime()) < 60_000;
  const reschedule = late || moved;
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const pending = pendingNote(post);
  const remake = post.review?.remake;
  // What the video of the post cost to make (METRI-70).
  const { summary: costs } = useCosts();
  const videoCost = post.mediaId ? costs?.media[post.mediaId] : undefined;
  const busyClaude = working(post);
  const notes = post.review?.notes ?? [];
  const versions = post.review?.versions ?? [];
  const [acting, setActing] = useState(false);
  // « Refaire en… » in a style of the project: the one the post was made with, unless another is picked.
  const projects = useStore((s) => s.projects);
  const { styles } = useProfiles();
  const project = projectOf(post, projects);
  const projectStyles = project ? (styles?.[project.id] ?? []) : [];
  const [remakeStyle, setRemakeStyle] = useState<string | undefined>();
  const chosenStyle = remakeStyle ?? (post.design?.projectId === project?.id ? post.design?.styleId : undefined) ?? DEFAULT_STYLE;
  const designText = designLabel(post.design);

  /** A decision that changes the post and stays on it (remake, restore, rule). */
  const act = async (body: Record<string, unknown>, ok: { title: string; description?: string }, fail: string) => {
    setActing(true);
    try {
      await decide(post.id, body);
      toast(ok.title, { description: ok.description, icon: <Sparkles className="size-4" /> });
      await load();
    } catch (e) {
      toast.error(fail, { description: (e as Error).message });
    } finally {
      setActing(false);
    }
  };
  const remakeAs = (kind: RemakeKind) =>
    act(
      { action: "remake", kind, ...(projectStyles.length > 1 ? { styleId: chosenStyle } : {}) },
      { title: `Claude refait le post en ${REMAKE_NAME[kind]}`, description: kind === "reel" ? "La vidéo arrive ici quand ton Mac l'a faite, en général en 5 à 15 minutes." : "Les visuels arrivent ici dans une ou deux minutes." },
      "Pas envoyé à Claude",
    );
  const idea = encodeURIComponent(post.caption.trim().slice(0, 1500));

  const send = async () => {
    const text = note.trim();
    if (!text) return;
    setSending(true);
    try {
      await decide(post.id, { action: "comment", text });
      setNote("");
      toast("Demande envoyée à Claude", { description: "Le post revient ici avec la nouvelle légende, en général en moins de deux minutes.", icon: <Sparkles className="size-4" /> });
      await load();
    } catch (e) {
      toast.error("Demande non envoyée", { description: (e as Error).message });
    } finally {
      setSending(false);
    }
  };

  const at = new Date(when);
  const atValid = !isNaN(at.getTime()) && at > new Date();

  return (
    <section className="grid min-h-0 grid-cols-[minmax(0,1fr)_300px] max-lg:grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_380px]" aria-label="Post sélectionné">
      {/* Caption, requests, actions */}
      <div className="flex min-h-0 flex-col">
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-review-soft px-2 py-0.5 font-medium text-review">
              <Sparkles className="size-3" />
              {post.preparedBy ?? (post.origin === "hermes" ? "Hermes" : "Claude")}
            </span>
            {post.createdAt && <span>préparé le {fmt(post.createdAt, "d MMM 'à' HH:mm")}</span>}
            {designText && (
              <span className="inline-flex items-center gap-1" title="Le design de ce post : il sert à comparer les designs dans le rapport de la semaine">
                <Palette className="size-3.5" />
                {designText}
              </span>
            )}
            {videoCost && (
              <span title={costs?.rates.claudeSubscription && videoCost.claudeApi > 0 ? `Claude inclus dans l'abonnement (${fmtChf(videoCost.claudeApi)} au prix API)` : undefined}>
                vidéo : {fmtChf(videoCost.chf)} · {fmtSeconds(videoCost.seconds)}
              </span>
            )}
            <span className={cn("inline-flex items-center gap-1", late && "text-danger")}>
              <Clock className="size-3.5" />
              {late ? "Date proposée passée : " : "Proposé pour "}
              {fmt(post.scheduledAt, "EEEE d MMMM, HH:mm")}
            </span>
          </div>

          {post.review?.idea && <IdeaNote idea={post.review.idea} />}

          <div
            className={cn(
              "mt-4 max-w-[68ch] rounded-lg border px-3 py-2.5 text-[13px]",
              color === "red" ? "border-danger/30 bg-danger/[0.06]" : color === "orange" ? "border-warn/30 bg-warn/[0.07]" : "border-line bg-surface-2/50",
            )}
          >
            <p className="flex items-center gap-2 font-medium">
              <CheckDot color={color} />
              {color === "green" ? "Contrôle avant publication : rien à signaler" : color === "red" ? "Bloqué : à corriger avant de valider" : "À vérifier avant de valider"}
            </p>
            {checks.length > 0 && (
              <ul className="mt-1.5 flex flex-col gap-1 pl-4">
                {checks.map((c) => (
                  <li key={c.text} className={cn("list-disc", c.level === "red" ? "text-danger" : "text-ink-2")}>
                    {c.text}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {remake && (
            <div
              role="status"
              className={cn(
                "mt-4 flex max-w-[68ch] items-start gap-2 rounded-lg border px-3 py-2.5 text-[13px]",
                remake.state === "failed" ? "border-danger/30 bg-danger/[0.06]" : "border-review/25 bg-review-soft",
              )}
            >
              {remake.state === "failed" ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" /> : <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-review" />}
              <div className="min-w-0 flex-1">
              <p>
                {remake.state === "failed" ? (
                  <>
                    <span className="font-medium">Pas refait en {REMAKE_NAME[remake.kind]}</span>
                    {remake.error ? ` : ${remake.error}` : ""}. Le post est resté comme il était.
                  </>
                ) : remake.state === "render" ? (
                  <>Claude a écrit le {REMAKE_NAME[remake.kind]} : dessin des visuels…</>
                ) : (
                  <>
                    <span className="font-medium">Claude refait ce post en {REMAKE_NAME[remake.kind]}.</span> La nouvelle version arrive ici, l&apos;ancienne restera dans l&apos;historique.
                  </>
                )}
              </p>
              {remake.state !== "failed" && remake.state !== "render" && <RemakeJob jobId={remake.jobId} />}
              </div>
            </div>
          )}

          <p className="mt-4 max-w-[68ch] text-[14px] leading-relaxed whitespace-pre-wrap break-words">{post.caption || <span className="text-ink-3 italic">Pas de texte</span>}</p>

          {(notes.length > 0 || versions.length > 0) && (
            <div className="mt-6 border-t border-line pt-4">
              <h2 className="text-[12px] font-medium tracking-wide text-ink-3 uppercase">Historique</h2>
              <ol className="mt-2 flex flex-col gap-2">
                {notes.map((n) => (
                  <li key={n.id} className="flex gap-2 text-[13px]">
                    <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words">{n.text}</p>
                      <p className={cn("flex flex-wrap items-center gap-x-2 text-[11.5px]", n.state === "failed" ? "text-danger" : n.state === "pending" ? "text-review" : "text-ink-3")}>
                        <span>
                          {fmt(n.at, "d MMM, HH:mm")} ·{" "}
                          {n.state === "pending" ? "Claude corrige…" : n.state === "done" ? "corrigé" : `pas corrigé${n.error ? ` : ${n.error}` : ""}`}
                        </span>
                        {n.state !== "pending" &&
                          (n.kept ? (
                            <span className="inline-flex items-center gap-1 text-ok">
                              <Check className="size-3" strokeWidth={2.6} />
                              règle du style
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={acting}
                              onClick={() => act({ action: "rule", noteId: n.id }, { title: "Ajouté aux notes du style", description: "Claude suivra cette règle sur les prochains posts du projet." }, "Pas ajouté")}
                              title="Ajouter cette demande aux notes du style du projet : Claude la suivra sur les prochains posts"
                              className="inline-flex items-center gap-1 rounded text-ink-2 underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
                            >
                              <BookmarkPlus className="size-3" />
                              Garder comme règle
                            </button>
                          ))}
                      </p>
                      {n.state === "pending" && n.jobId && <RemakeJob jobId={n.jobId} />}
                    </div>
                  </li>
                ))}
              </ol>
              {versions.length > 0 && (
                <details className="mt-3 text-[12.5px] text-ink-2" open={versions.some((v) => v.remade) || undefined}>
                  <summary className="cursor-pointer text-ink-3 hover:text-ink">Versions précédentes ({versions.length})</summary>
                  <ol className="mt-2 flex flex-col gap-2">
                    {[...versions].reverse().map((v) => (
                      <OldVersion
                        key={v.at}
                        version={v}
                        media={media}
                        disabled={acting || busyClaude}
                        onRestore={() => act({ action: "restore", at: v.at }, { title: "Version rétablie", description: "La version remplacée reste dans l'historique." }, "Pas rétablie")}
                      />
                    ))}
                  </ol>
                </details>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-line bg-surface/80 px-5 py-4 max-md:px-4">
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Demander une correction à Claude</span>
              <textarea
                ref={commentRef}
                value={note}
                maxLength={MAX_NOTE}
                disabled={!!pending}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void send();
                  } else if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
                }}
                rows={2}
                placeholder={pending ? "Claude corrige déjà ce post…" : "Demande une correction à Claude : « raccourcis la légende »…"}
                className="block w-full resize-none rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] outline-none placeholder:text-ink-3 focus:border-accent/60 disabled:opacity-60"
              />
            </label>
            <Button disabled={!note.trim() || sending || !!pending} onClick={send} title="Envoyer à Claude (⌘ Entrée)">
              {sending ? <Loader2 className="size-4 animate-spin" /> : <MessageSquare className="size-4" />}
              Envoyer
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {slot && (slotDiffers || late) && (
              <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[12.5px]">
                <TrendingUp className="size-3.5 shrink-0 text-accent-text" />
                <p className="min-w-0 flex-1">
                  <span className="font-medium">Meilleur créneau : {fmt(slot.at, "EEEE d MMMM 'à' HH:mm")}</span>
                  <span className="block text-[12px] text-ink-3">{slot.reason}</span>
                </p>
                {onSlot ? (
                  <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ok">
                    <Check className="size-3.5" /> Choisi
                  </span>
                ) : (
                  <Button size="sm" onClick={() => ((touched.current = true), setWhen(localInput(new Date(slot.at))), setMoved(true))}>
                    Programmer à ce créneau
                  </Button>
                )}
              </div>
            )}
            {reschedule && (
              <label className={cn("flex w-full items-center gap-2 text-[12.5px]", late ? "text-danger" : "text-ink-2")}>
                {late ? "Nouvelle date" : "Date"}
                <input
                  type="datetime-local"
                  value={when}
                  onChange={(e) => ((touched.current = true), setWhen(e.target.value))}
                  className="h-9 rounded-lg border border-line-strong bg-surface px-2 text-[13px] outline-none focus:border-accent/60"
                />
              </label>
            )}
            <Button
              variant="primary"
              data-rescheduled={moved || undefined}
              disabled={busy || busyClaude || blocked || (reschedule && !atValid) || !canApprove}
              onClick={() => onApprove(post, reschedule ? at : undefined)}
              title={!canApprove ? NO_APPROVE : busyClaude ? "Attends la nouvelle version de Claude" : blocked ? "Corrige d'abord ce qui est en rouge" : undefined}
            >
              <Check className="size-4" strokeWidth={2.4} />
              Valider
              {!late && <Kbd>V</Kbd>}
            </Button>

            <Menu.Root>
              <Menu.Trigger
                disabled={busyClaude || acting}
                className="press inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-[13.5px] font-medium shadow-card outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-50"
              >
                {acting ? <Loader2 className="size-3.5 animate-spin" /> : null}
                Refaire en…
                <ChevronDown className="size-3.5 text-ink-3" />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="top" align="start" sideOffset={6} className="z-50">
                  <Menu.Popup className="pop min-w-56 rounded-xl border border-line-strong bg-surface p-1 shadow-card outline-none">
                    <p className="px-2.5 pt-1.5 pb-1 text-[11.5px] text-ink-3">Claude refait le post, il revient ici</p>
                    {projectStyles.length > 1 && (
                      <>
                        <p className="px-2.5 pt-1 pb-0.5 text-[11.5px] font-medium text-ink-2">Dans le style</p>
                        {projectStyles.map((st) => (
                          <Menu.Item
                            key={st.id}
                            closeOnClick={false}
                            onClick={() => setRemakeStyle(st.id)}
                            className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] outline-none data-[highlighted]:bg-ink/5"
                          >
                            <Check className={cn("size-3.5 text-accent-text", st.id !== chosenStyle && "invisible")} strokeWidth={2.4} />
                            {st.name}
                          </Menu.Item>
                        ))}
                        <div className="my-1 h-px bg-line" />
                      </>
                    )}
                    {REMAKES.map((r) => (
                      <Menu.Item
                        key={r.kind}
                        onClick={() => void remakeAs(r.kind)}
                        className="flex h-8 items-center justify-between gap-4 rounded-lg px-2.5 text-[13px] outline-none data-[highlighted]:bg-ink/5"
                      >
                        {r.label}
                        <span className="text-[11.5px] text-ink-3">{r.hint}</span>
                      </Menu.Item>
                    ))}
                    <div className="my-1 h-px bg-line" />
                    <Menu.Item
                      render={<Link href={`/videos/studio?idee=${idea}`} />}
                      className="flex h-8 items-center justify-between gap-4 rounded-lg px-2.5 text-[13px] outline-none data-[highlighted]:bg-ink/5"
                    >
                      Face caméra
                      <span className="text-[11.5px] text-ink-3">dans le Studio</span>
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>

            <Button variant="ghost" className="ml-auto" title="Modifier dans l'éditeur" aria-label="Modifier" onClick={() => openComposer({ postId: post.id })}>
              <Pencil className="size-3.5" />
              <span className="max-2xl:hidden">Modifier</span>
            </Button>
            <Button
              variant="ghost"
              title="Supprimer le post"
              aria-label="Supprimer"
              className="text-ink-3 hover:text-danger"
              onClick={() =>
                deletePost(post.id).then(
                  () => {
                    onDeleted();
                    toast("Post supprimé");
                  },
                  (e: Error) => toast.error("Pas supprimé", { description: e.message }),
                )
              }
            >
              <Trash2 className="size-3.5" />
              <span className="max-2xl:hidden">Supprimer</span>
            </Button>
          </div>
          <p className="text-[11.5px] text-ink-3 max-2xl:hidden">
            <Kbd>J</Kbd> <Kbd>K</Kbd> post suivant ou précédent · <Kbd>V</Kbd> valider · <Kbd>C</Kbd> commenter · <Kbd>X</Kbd> sélectionner
          </p>
        </div>
      </div>

      {/* Preview, per account */}
      <aside className="scroll-thin flex min-h-0 flex-col overflow-y-auto border-l border-line bg-bg-2/60 max-lg:hidden">
        <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-line bg-bg-2/90 px-4 py-2.5 backdrop-blur">
          <span className="mr-2 text-[12px] font-medium text-ink-3">Aperçu</span>
          <div className="flex flex-wrap gap-1">
            {accounts.map((a) => (
              <button
                key={a.id}
                onClick={() => setPreviewId(a.id)}
                title={`@${a.handle}`}
                className={cn("press rounded-full p-0.5 ring-2", preview?.id === a.id ? "ring-accent" : "ring-transparent hover:ring-line-strong")}
              >
                <Avatar account={a} size={24} />
              </button>
            ))}
          </div>
        </div>
        <div className="p-4">
          {preview && (
            <div key={preview.id} className="rise mx-auto max-w-[320px]">
              <PostPreview
                account={preview}
                caption={post.caption}
                media={items[0]}
                items={items.length > 1 ? items : undefined}
                date={new Date(post.scheduledAt)}
                youtube={post.youtube}
                format={post.format}
              />
              <p className="mt-3 text-center text-[11.5px] text-ink-3">
                {NETWORKS[preview.network].label} · @{preview.handle}
              </p>
            </div>
          )}
        </div>
      </aside>
    </section>
  );
}

/** An earlier version of the post: its caption and media, and a way back to it. */
function OldVersion({ version: v, media, disabled, onRestore }: { version: PostVersion; media: Media[]; disabled: boolean; onRestore: () => void }) {
  const items = (v.mediaIds ?? (v.mediaId ? [v.mediaId] : [])).map((id) => media.find((m) => m.id === id)).filter((m): m is Media => !!m);
  return (
    <li className="rounded-lg border border-line bg-surface-2/60 p-2.5">
      <div className="mb-1.5 flex items-center gap-2 text-[11px] text-ink-3">
        <span>
          jusqu&apos;au {fmt(v.at, "d MMM, HH:mm")}
          {v.remade ? ` · remplacée par le ${REMAKE_NAME[v.remade]}` : !items.length ? " · légende seule" : ""}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={onRestore}
          className="ml-auto inline-flex items-center gap-1 rounded px-1 text-ink-2 hover:text-ink hover:underline disabled:pointer-events-none disabled:opacity-50"
        >
          <History className="size-3" />
          Revenir à cette version
        </button>
      </div>
      {items.length > 0 && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto">
          {items.map((m) => (
            <MediaThumb key={m.id} media={m} showMeta={false} className="size-14 shrink-0 rounded-md" />
          ))}
        </div>
      )}
      <p className="whitespace-pre-wrap break-words">{v.caption || <span className="italic">Pas de texte</span>}</p>
    </li>
  );
}

/** Idées du lundi (METRI-76): the idea the post comes from and the format Claude proposes for it. */
function IdeaNote({ idea }: { idea: NonNullable<NonNullable<Post["review"]>["idea"]> }) {
  const label = PLAN_FORMATS.find((f) => f.value === idea.format)?.label ?? idea.format;
  const q = `?idee=${encodeURIComponent(idea.text)}`;
  // Formats nobody makes by itself: a face cam is filmed, a text is the caption.
  const studio = idea.format === "facecam" ? `/videos/studio${q}` : undefined;
  return (
    <div className="mt-4 flex max-w-[68ch] items-start gap-2.5 rounded-lg border border-line bg-surface-2/50 px-3 py-2.5 text-[13px]">
      <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-accent-text" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{idea.text}</p>
        <p className="mt-0.5 text-[12.5px] text-ink-3">
          Format proposé : <span className="font-medium text-ink-2">{label}</span>
          {idea.pillar ? ` · ${idea.pillar}` : ""}
          {idea.why ? ` · ${idea.why}` : ""}
        </p>
      </div>
      {studio && (
        <Link href={studio} className="press inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-ink/5 hover:text-ink">
          <Clapperboard className="size-3.5" />
          Filmer
        </Link>
      )}
    </div>
  );
}
