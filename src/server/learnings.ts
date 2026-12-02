import "server-only";
import { NETWORK_ORDER, NETWORKS } from "@/lib/networks";
import type { PlanFormat } from "@/lib/strategy";
import type { Network, Post, PostStat } from "@/lib/types";
import { listAccounts, listPostStats, listPosts, listProjects } from "./db";
import { buildWeeklyReport } from "./weekly-report";

/**
 * The loop closes (METRI-78): what the statistics show changes the next plan of the month and the time proposed when a
 * post is validated. Every change comes with its reason, and can be refused.
 */

const ZONE = "Europe/Zurich";
/** Hours are judged on the posts of this many weeks. */
const SLOT_WEEKS = 8;
/** Below this many posts with statistics, the default hours of the network are used. */
const MIN_POSTS = 6;
/** A format, an hour or a subject must do at least this much better than the next one to change anything. */
const MIN_RATIO = 1.2;

/** Hours of good audience by network, while there is not enough data (Zurich time). */
export const DEFAULT_HOURS: Record<Network, number> = { instagram: 18, facebook: 13, linkedin: 8, x: 12, tiktok: 19, youtube: 17 };

const interactionsOf = (p: PostStat) => (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);
const ratioText = (r: number) => r.toFixed(1).replace(".", ",");
const zurichParts = (d: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
const zurichDay = (d: Date) => {
  const p = zurichParts(d);
  return `${p.year}-${p.month}-${p.day}`;
};
const zurichHour = (d: Date) => Number(zurichParts(d).hour);

/** The instant of `hour`:00 on `day` (YYYY-MM-DD), Zurich time, summer time included. */
export function zurichAt(day: string, hour: number, minute = 0): Date {
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const p = zurichParts(guess);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return new Date(guess.getTime() - (wall - guess.getTime()));
}

/** Report formats as the plan knows them. */
const PLAN_OF: Record<string, { value: PlanFormat; plural: string }> = {
  Carrousel: { value: "carrousel", plural: "carrousels" },
  Photo: { value: "photo", plural: "posts photo" },
  Vidéo: { value: "reel", plural: "vidéos (reels)" },
  Texte: { value: "texte", plural: "posts texte" },
};
const plural = (label: string) => PLAN_OF[label]?.plural ?? `${label.toLowerCase()}s`;

export type PlanChange = {
  key: "format" | "slot" | "subjects";
  /** What changes, for Antoine. */
  text: string;
  /** Why: the numbers behind it. */
  why: string;
  /** The instruction given to Claude. */
  prompt: string;
  /** The plan format to tick, for a format change. */
  format?: PlanFormat;
};

/** What the last four weeks of a project say for its next plan: more of the format that works, the best moment, the subjects. */
export function planChanges(projectId: string, now = new Date()): PlanChange[] {
  const r = buildWeeklyReport(now, 0, projectId);
  const out: PlanChange[] = [];
  if (r.format?.ratio && r.format.ratio >= MIN_RATIO && r.format.than) {
    const more = plural(r.format.label);
    const less = plural(r.format.than);
    out.push({
      key: "format",
      text: `Plus de ${more}, moins de ${less}`,
      why: `Sur 4 semaines, les ${more} font ${ratioText(r.format.ratio)} fois plus d'interactions que les ${less} (${r.format.posts} posts).`,
      prompt: `Les ${more} font ${ratioText(r.format.ratio)} fois plus d'interactions que les ${less} : si ce format est permis, donne-lui au moins la moitié des posts, et réduis les ${less}.`,
      format: PLAN_OF[r.format.label]?.value,
    });
  }
  if (r.slot?.ratio && r.slot.ratio >= MIN_RATIO) {
    out.push({
      key: "slot",
      text: `Publier plutôt ${r.slot.label}`,
      why: `C'est là que les posts du projet réagissent le mieux : ${ratioText(r.slot.ratio)} fois plus d'interactions ${r.slot.than ? `que ${r.slot.than}` : "qu'aux autres moments"}.`,
      prompt: `Place les heures de publication de préférence ${r.slot.label} : c'est là que les posts du projet font le plus d'interactions.`,
    });
  }
  if (r.subjects.length) {
    const list = r.subjects.map((s) => `« ${s.replace(/^#/, "")} »`).join(", ");
    out.push({
      key: "subjects",
      text: `Reprendre ${r.subjects.length > 1 ? "les sujets" : "le sujet"} ${list}`,
      why: "Les posts qui en parlent font mieux que la moyenne du projet sur 4 semaines.",
      prompt: `Ces sujets font mieux que la moyenne : ${list}. Reprends-en un ou deux sous un angle neuf, sans répéter un post déjà publié.`,
    });
  }
  return out;
}

export type SlotSuggestion = {
  /** ISO instant proposed. */
  at: string;
  hour: number;
  /** Seen in the statistics of the project (true) or the default hour of the network. */
  observed: boolean;
  /** Why this time, in one sentence. */
  reason: string;
};

function projectOf(post: Post) {
  const projects = listProjects();
  return projects.find((p) => post.accountIds.every((id) => p.accountIds.includes(id))) ?? projects.find((p) => post.accountIds.some((id) => p.accountIds.includes(id)));
}

/** The best hour for these accounts' networks in this project, from the posts of the last weeks; else the network's default. */
export function bestHour(accountIds: string[], projectId?: string, now = new Date()): Omit<SlotSuggestion, "at"> {
  const accounts = listAccounts().filter((a) => accountIds.includes(a.id));
  const networks = NETWORK_ORDER.filter((n) => accounts.some((a) => a.network === n));
  const project = projectId ? listProjects().find((p) => p.id === projectId) : undefined;
  // The same networks, on every account of the project: one account alone rarely has enough posts.
  const pool = new Set(listAccounts().filter((a) => networks.includes(a.network) && (project ? project.accountIds.includes(a.id) : accountIds.includes(a.id))).map((a) => a.id));
  const since = now.getTime() - SLOT_WEEKS * 7 * 86_400_000;
  const stats = listPostStats().filter((s) => pool.has(s.accountId) && s.publishedAt && new Date(s.publishedAt).getTime() >= since);
  const label = networks.map((n) => NETWORKS[n].label).join(" et ") || "ce réseau";
  if (stats.length >= MIN_POSTS) {
    const byHour = new Map<number, number[]>();
    for (const s of stats) {
      const h = zurichHour(new Date(s.publishedAt!));
      byHour.set(h, [...(byHour.get(h) ?? []), interactionsOf(s)]);
    }
    const avg = stats.reduce((t, s) => t + interactionsOf(s), 0) / stats.length;
    const rows = [...byHour].filter(([, v]) => v.length >= 2).map(([h, v]) => ({ h, n: v.length, avg: v.reduce((t, x) => t + x, 0) / v.length }));
    rows.sort((a, b) => b.avg - a.avg);
    const best = rows[0];
    if (best && avg > 0 && best.avg / avg >= MIN_RATIO) {
      return {
        hour: best.h,
        observed: true,
        reason: `Tes posts ${label} publiés vers ${best.h} h font ${ratioText(best.avg / avg)} fois plus d'interactions que ta moyenne (${best.n} posts sur ${SLOT_WEEKS} semaines).`,
      };
    }
  }
  const hour = DEFAULT_HOURS[networks[0] ?? "instagram"];
  return {
    hour,
    observed: false,
    reason: `Heure de bonne audience sur ${networks[0] ? NETWORKS[networks[0]].label : "Instagram"}, en attendant assez de statistiques (${stats.length} post${stats.length > 1 ? "s" : ""} sur ${MIN_POSTS} nécessaires).`,
  };
}

/**
 * The time proposed when a post is validated: the best hour, on the first day from the proposed one (or from now, if
 * it is past) where those accounts have nothing else within two hours.
 */
export function suggestSlot(post: Post, now = new Date()): SlotSuggestion {
  const best = bestHour(post.accountIds, projectOf(post)?.id, now);
  const proposed = new Date(post.scheduledAt);
  const from = proposed > now ? proposed : now;
  const others = listPosts()
    .filter((p) => p.id !== post.id && (p.status === "scheduled" || p.status === "review") && p.accountIds.some((id) => post.accountIds.includes(id)))
    .map((p) => new Date(p.scheduledAt).getTime());
  const soonest = now.getTime() + 30 * 60_000;
  let day = zurichDay(from);
  let at = zurichAt(day, best.hour);
  for (let i = 0; i < 21; i++) {
    at = zurichAt(day, best.hour);
    const free = !others.some((t) => Math.abs(t - at.getTime()) < 2 * 3_600_000);
    if (at.getTime() >= soonest && free) break;
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
  }
  return { ...best, at: at.toISOString() };
}
