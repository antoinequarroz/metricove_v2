import "server-only";
import { cleanMonthPlan, type MonthPlan, type SavedMonthPlan } from "@/lib/strategy";
import { NETWORK_ORDER } from "@/lib/networks";
import { getSetting, listAccounts, listPostStats, listProjects, setSetting } from "./db";

/** The accepted plan of each month of a project (METRI-75), by "YYYY-MM". */
const key = (projectId: string) => `month-plan:${projectId}`;
const MONTH = /^\d{4}-\d{2}$/;

export const thisMonth = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" }).slice(0, 7);
export const nextMonth = (d = new Date()) => {
  const [y, m] = thisMonth(d).split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
export const isMonth = (m: unknown): m is string => typeof m === "string" && MONTH.test(m);

export function monthPlans(projectId: string): Record<string, SavedMonthPlan> {
  return getSetting<Record<string, SavedMonthPlan>>(key(projectId)) ?? {};
}

/** The accepted plan for this month (or the next one, from its first day), if there is one. */
export const monthPlanOf = (projectId: string, month = thisMonth()) => monthPlans(projectId)[month];

export function projectNetworks(projectId: string): string[] {
  const project = listProjects().find((p) => p.id === projectId);
  const accounts = listAccounts().filter((a) => project?.accountIds.includes(a.id));
  return NETWORK_ORDER.filter((n) => accounts.some((a) => a.network === n));
}

/** Saves a plan as accepted (Antoine may have changed it by hand), or removes it (`null`). */
export function saveMonthPlan(projectId: string, month: string, raw: unknown | null): SavedMonthPlan | undefined | string {
  const all = monthPlans(projectId);
  if (raw === null) {
    delete all[month];
    setSetting(key(projectId), all);
    return undefined;
  }
  const plan = cleanMonthPlan(raw, projectNetworks(projectId));
  if (typeof plan === "string") return plan;
  const saved: SavedMonthPlan = { ...plan, month, acceptedAt: new Date().toISOString() };
  // Twelve months kept at most: the oldest go.
  const kept = Object.fromEntries(Object.entries({ ...all, [month]: saved }).sort(([a], [b]) => b.localeCompare(a)).slice(0, 12));
  setSetting(key(projectId), kept);
  return saved;
}

/** What each network of the project did these four weeks: posts and average interactions per post. */
export function networkActivity(projectId: string, now = new Date()) {
  const project = listProjects().find((p) => p.id === projectId);
  const ids = new Set(project?.accountIds ?? []);
  const since = now.getTime() - 28 * 86_400_000;
  const stats = listPostStats().filter((s) => ids.has(s.accountId) && s.publishedAt && new Date(s.publishedAt).getTime() >= since);
  return projectNetworks(projectId).map((network) => {
    const mine = stats.filter((s) => s.network === network);
    const total = mine.reduce((t, s) => t + (s.likes ?? 0) + (s.comments ?? 0) + (s.shares ?? 0) + (s.saves ?? 0), 0);
    return { network, posts: mine.length, avg: mine.length ? Math.round(total / mine.length) : 0 };
  });
}

export type { MonthPlan };
