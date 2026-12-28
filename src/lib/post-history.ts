import { readableError } from "./publish-result";
import type { Post, PostStatus, TargetResult } from "./types";

/** One line of a post's history (METRI-61): what happened, when, and for which account when it concerns one. */
export type PostEvent = {
  at: string;
  kind: "created" | "status" | "schedule" | "edit" | "attempt" | "published" | "failed" | "retry" | "alert" | "requeued";
  /** The account concerned (a publication result), when there is one. */
  accountId?: string;
  /** The line shown, in words. */
  text: string;
  /** Raw detail: the network's answer as treg gave it, or the id of the published post. */
  detail?: string;
};

const STATUS: Record<PostStatus, string> = {
  draft: "Brouillon",
  review: "À valider",
  scheduled: "Programmé",
  publishing: "Envoi en cours",
  published: "Publié",
  failed: "Échec",
};

const ORIGIN: Record<Post["origin"], string> = { manual: "à la main", "claude-code": "par Claude Code", hermes: "par Hermes" };

const when = (iso: string) =>
  new Date(iso).toLocaleString("fr-CH", { timeZone: "Europe/Zurich", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** One account's result: the readable reason in the line, treg's raw answer in the detail. */
function resultEvent(accountId: string, r: TargetResult): PostEvent {
  if (r.status === "failed") return { at: r.at, kind: "failed", accountId, text: `Échec · ${readableError(r.error)}`, detail: r.error };
  if (r.externalId?.startsWith("inbox:")) return { at: r.at, kind: "published", accountId, text: "Envoyé dans l'app TikTok, à finaliser", detail: r.externalId };
  if (r.goesLiveAt) return { at: r.at, kind: "published", accountId, text: `Envoyé à YouTube en avance, public ${when(r.goesLiveAt)}${r.note ? ` · ${r.note}` : ""}`, detail: r.externalId };
  return { at: r.at, kind: "published", accountId, text: r.note ? `Publié · ${r.note}` : "Publié", detail: r.externalId };
}

/**
 * What changed between the saved version of a post and the one being saved, as history lines.
 * `prev` absent: the post is new. Pure, so it can be tested without a database.
 */
export function diffPost(prev: Post | undefined, next: Post, now = new Date().toISOString()): PostEvent[] {
  if (!prev) {
    const by = next.preparedBy ? `par ${next.preparedBy}` : ORIGIN[next.origin];
    return [
      { at: next.createdAt ?? now, kind: "created", text: `Créé ${by} · ${STATUS[next.status].toLowerCase()}` },
      ...(next.status === "scheduled" || next.status === "review" ? [{ at: now, kind: "schedule" as const, text: `Prévu pour ${when(next.scheduledAt)}` }] : []),
    ];
  }
  const out: PostEvent[] = [];

  // Status moves that a person made (the scheduler's own moves are told above by the results).
  if (next.status !== prev.status && !["publishing", "published", "failed"].includes(next.status)) {
    const text =
      (prev.status === "review" || prev.status === "draft") && next.status === "scheduled"
        ? "Validé et programmé"
        : prev.status === "failed" && next.status === "scheduled"
          ? "Relancé à la main"
          : next.status === "review" && prev.status !== "review"
          ? "Renvoyé à valider"
          : `${STATUS[prev.status]} → ${STATUS[next.status]}`;
    out.push({ at: now, kind: "status", text });
  }
  // A new try: its number, then one line per account whose result just arrived.
  const attempts = next.attempts ?? 0;
  if (attempts > (prev.attempts ?? 0)) out.push({ at: now, kind: "attempt", text: `Essai d'envoi n° ${attempts}` });
  for (const [accountId, r] of Object.entries(next.results ?? {})) {
    const old = prev.results?.[accountId];
    if (old && old.at === r.at && old.status === r.status) continue;
    out.push(resultEvent(accountId, r));
  }
  // An error with no account (missing media, nothing connected…).
  if (next.status === "failed" && next.error && next.error !== prev.error && !Object.keys(next.results ?? {}).length)
    out.push({ at: now, kind: "failed", text: `Échec · ${readableError(next.error)}`, detail: next.error });

  if (next.retryAt && next.retryAt !== prev.retryAt) out.push({ at: now, kind: "retry", text: `Nouvel essai automatique prévu à ${when(next.retryAt)}` });
  if (next.status === "failed" && !next.retryAt && attempts > 0 && (prev.status !== "failed" || prev.retryAt)) out.push({ at: now, kind: "retry", text: "Plus de nouvel essai automatique" });
  if (next.alertedAt && next.alertedAt !== prev.alertedAt) out.push({ at: next.alertedAt, kind: "alert", text: "Mail d'alerte envoyé" });

  // Compared to the minute: a few seconds more is the same slot for Antoine.
  if (next.scheduledAt.slice(0, 16) !== prev.scheduledAt.slice(0, 16) && next.status !== "publishing")
    out.push({ at: now, kind: "schedule", text: `Prévu pour ${when(next.scheduledAt)}` });
  if (next.caption !== prev.caption) out.push({ at: now, kind: "edit", text: "Légende modifiée" });
  const sameAccounts = prev.accountIds.length === next.accountIds.length && prev.accountIds.every((id) => next.accountIds.includes(id));
  if (!sameAccounts) out.push({ at: now, kind: "edit", text: "Comptes modifiés" });
  const media = (p: Post) => (p.mediaIds?.length ? p.mediaIds : p.mediaId ? [p.mediaId] : []).join(",");
  if (media(next) !== media(prev)) out.push({ at: now, kind: "edit", text: "Média changé" });
  return out;
}

/** Lines for a post saved before the history existed, rebuilt from what the post still holds. */
export function reconstructed(post: Post): PostEvent[] {
  const out: PostEvent[] = [];
  if (post.createdAt) out.push({ at: post.createdAt, kind: "created", text: `Créé ${post.preparedBy ? `par ${post.preparedBy}` : ORIGIN[post.origin]}` });
  for (const [accountId, r] of Object.entries(post.results ?? {}))
    out.push(resultEvent(accountId, r));
  if (post.alertedAt) out.push({ at: post.alertedAt, kind: "alert", text: "Mail d'alerte envoyé" });
  return out;
}
