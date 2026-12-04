import "server-only";
import type { MontageJob } from "@/lib/montage";
import { MAX_PLAN_ITEMS, type PlanFormat } from "@/lib/strategy";
import type { Post, RemakeKind } from "@/lib/types";
import { budgetBlock } from "./costs";
import { getSetting, listAccounts, listPosts, listProjects, savePost, setSetting } from "./db";
import { zurichAt } from "./learnings";
import { saveJob } from "./montage";
import { monthPlanOf } from "./month-plan";
import { buildPlanJob, dayOf } from "./plan-job";
import { remakePost } from "./post-review";

/**
 * Idées du lundi (METRI-76): every Monday at 6:00 (Zurich), the week of each project that asks for it fills itself
 * from its accepted plan of the month. Claude proposes the posts (an idea, a format, a time), they arrive in
 * « À valider », and the carousels, photos and reels are started in their format. Nothing is published without Antoine.
 */

export const WEEKLY_HOUR = 6;
export const WEEKLY_BY = "Idées du lundi";
const KEY = "weekly-ideas";

export type WeeklyIdeas = {
  on: boolean;
  /** Also start the carousels, photos and reels in their format (Claude writes them, the Mac renders the reels). */
  create: boolean;
  /** The Monday ("YYYY-MM-DD") of the last week asked for, the request, and what came of it. */
  lastWeek?: string;
  lastJob?: string;
  lastAt?: string;
  lastCount?: number;
  lastError?: string;
};

const DEFAULTS: WeeklyIdeas = { on: false, create: true };
const all = () => getSetting<Record<string, WeeklyIdeas>>(KEY) ?? {};
export const weeklyIdeasOf = (projectId: string): WeeklyIdeas => ({ ...DEFAULTS, ...all()[projectId] });

export function setWeeklyIdeas(projectId: string, patch: Partial<WeeklyIdeas>) {
  const map = all();
  map[projectId] = { ...DEFAULTS, ...map[projectId], ...patch };
  setSetting(KEY, map);
  return map[projectId];
}

const weekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Zurich", weekday: "short" }).format(d);
const hourOf = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", hour: "2-digit", hourCycle: "h23" }).format(d));
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** The Monday of the week of `day`. */
export const mondayOf = (day: string) => {
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
};

/**
 * Asks Claude for the posts of the rest of the week (from today to Sunday), as the plan of the month says: as many
 * posts as its rhythm gives for those days, in its formats. A string: why not.
 */
export function startWeek(projectId: string, now = new Date()): MontageJob | string {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) return "Projet introuvable";
  const from = dayOf(now.toISOString());
  const plan = monthPlanOf(projectId, from.slice(0, 7));
  if (!plan) return "Pas de plan du mois accepté pour ce mois-ci";
  const days = 7 - ((new Date(`${from}T12:00:00Z`).getUTCDay() + 6) % 7);
  const perWeek = plan.cadence.reduce((t, c) => t + c.perWeek, 0);
  if (!perWeek) return "Le plan du mois ne prévoit aucun post";
  const formats = [...new Set(plan.cadence.filter((c) => c.perWeek > 0).map((c) => c.format))] as PlanFormat[];
  const blocked = budgetBlock(projectId);
  if (blocked) return blocked;
  const job = buildPlanJob(project, { from, days, count: Math.min(MAX_PLAN_ITEMS, Math.max(1, Math.round((perWeek * days) / 7))), formats, results: "all", weekly: true });
  if (typeof job === "string") return job;
  saveJob(job, null);
  setWeeklyIdeas(projectId, { lastWeek: mondayOf(from), lastJob: job.id, lastAt: now.toISOString(), lastCount: undefined, lastError: undefined });
  return job;
}

/** From the scheduler: on Monday from 6:00, once a week per project that asked for it. */
export async function weeklyIdeas(now = new Date()) {
  if (weekday(now) !== "Mon" || hourOf(now) < WEEKLY_HOUR) return;
  const monday = dayOf(now.toISOString());
  for (const [projectId, s] of Object.entries(all())) {
    if (!s.on || s.lastWeek === monday) continue;
    const r = startWeek(projectId, now);
    // A week that cannot be asked for (no plan, budget spent) is not asked again every 15 seconds: it says why.
    if (typeof r === "string") setWeeklyIdeas(projectId, { lastWeek: monday, lastAt: now.toISOString(), lastError: r, lastCount: 0 });
    else console.log(`[idées du lundi] semaine demandée pour ${projectId} (${r.plan?.count} posts)`);
  }
}

const REMAKE_OF: Partial<Record<PlanFormat, RemakeKind>> = { carrousel: "carousel", photo: "photo", reel: "reel" };

/**
 * The posts Claude proposed for the week become posts in « À valider », each with its idea and proposed format; the
 * carousels, photos and reels are started in that format when the project asks for it. Returns how many were made.
 */
export function applyWeekly(job: MontageJob, now = new Date()): number {
  const items = job.plan?.result?.items ?? [];
  const project = listProjects().find((p) => p.id === job.projectId);
  if (!project || !items.length) return 0;
  const pool = listAccounts().filter((a) => project.accountIds.includes(a.id));
  if (!pool.length) return 0;
  const settings = weeklyIdeasOf(project.id);
  const soonest = now.getTime() + 30 * 60_000;
  // A request answered twice (a retry of the Mac) does not make the posts twice.
  const already = new Set(listPosts().filter((p) => p.preparedBy === WEEKLY_BY).map((p) => `${p.scheduledAt}|${p.review?.idea?.text}`));
  let made = 0;
  for (const it of items) {
    const [h, m] = it.time.split(":").map(Number);
    const at = zurichAt(it.date, h || 12, m || 0);
    if (at.getTime() < soonest || already.has(`${at.toISOString()}|${it.idea}`)) continue;
    const fit = pool.filter((a) => it.networks.includes(a.network));
    const post: Post = {
      id: crypto.randomUUID(),
      accountIds: (fit.length ? fit : pool).map((a) => a.id),
      caption: it.caption,
      scheduledAt: at.toISOString(),
      status: "review",
      origin: "claude-code",
      preparedBy: WEEKLY_BY,
      createdAt: now.toISOString(),
      review: { notes: [], versions: [], idea: { text: it.idea, format: it.format, ...(it.why ? { why: it.why } : {}), ...(it.pillar ? { pillar: it.pillar } : {}) } },
    };
    savePost(post);
    made++;
    const kind = REMAKE_OF[it.format];
    if (settings.create && kind) {
      const r = remakePost(post, kind);
      if (typeof r === "string") console.log(`[idées du lundi] ${it.format} non lancé pour « ${it.idea.slice(0, 40)} » : ${r}`);
    }
  }
  setWeeklyIdeas(project.id, { lastCount: made, lastError: made ? undefined : "Claude n'a proposé aucun post à venir" });
  return made;
}
