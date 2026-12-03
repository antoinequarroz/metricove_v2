import "server-only";
import { format } from "date-fns";
import { cleanRates, costOf, type CostRates, type CostSummary, DEFAULT_RATES, fmtChf, MAX_BUDGET } from "@/lib/costs";
import { getSetting, listProjects, setSetting } from "./db";
import { listJobs } from "./montage";

const KEY = "cost-rates";
const BUDGETS = "cost-budgets";

export const ratesOf = (): CostRates => cleanRates(getSetting<unknown>(KEY), DEFAULT_RATES);

export function saveRates(raw: unknown): CostRates {
  const rates = cleanRates(raw, ratesOf());
  setSetting(KEY, rates);
  return rates;
}

/** Monthly budget per project id, in francs (METRI-79). */
export function budgetsOf(): Record<string, number> {
  const raw = getSetting<Record<string, unknown>>(BUDGETS) ?? {};
  const ids = new Set(listProjects().map((p) => p.id));
  return Object.fromEntries(Object.entries(raw).filter(([id, v]) => ids.has(id) && typeof v === "number" && v > 0)) as Record<string, number>;
}

/** Sets or removes (null, 0, empty) the budget of the projects given; the others stay. */
export function saveBudgets(raw: unknown) {
  if (!raw || typeof raw !== "object") return;
  const next = budgetsOf();
  const ids = new Set(listProjects().map((p) => p.id));
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ids.has(id)) continue;
    const n = Number(typeof v === "string" ? v.replace(",", ".") : v);
    if (v === null || v === "" || !Number.isFinite(n) || n <= 0) delete next[id];
    else next[id] = Math.min(Math.round(n * 100) / 100, MAX_BUDGET);
  }
  setSetting(BUDGETS, next);
}

/**
 * Why a new generation for this project must wait (its budget of the month is spent), or undefined. Publishing,
 * renders of a version already made and work without a project never wait.
 */
export function budgetBlock(projectId: string | undefined | null, now = new Date()): string | undefined {
  if (!projectId) return;
  const budget = budgetsOf()[projectId];
  if (!budget) return;
  const p = costSummary(now).projects.find((x) => x.id === projectId);
  if (!p || p.chf < budget) return;
  return `Budget du mois atteint pour ${p.name} : ${fmtChf(p.chf)} sur ${fmtChf(budget)}. Les publications continuent ; augmente le budget dans Réglages → Coûts pour générer à nouveau.`;
}

/** What the jobs of the month cost (by the month they were asked in), in all and per project; and the cost of each video made. */
export function costSummary(now = new Date()): CostSummary {
  const rates = ratesOf();
  const month = format(now, "yyyy-MM");
  const names = new Map(listProjects().map((p) => [p.id, p.name]));
  const budgets = budgetsOf();
  const total = { chf: 0, claudeApi: 0, seconds: 0, videos: 0 };
  const byProject = new Map<string | null, CostSummary["projects"][number]>();
  for (const [id, name] of names) byProject.set(id, { id, name, chf: 0, claudeApi: 0, seconds: 0, videos: 0, ...(budgets[id] ? { budget: budgets[id] } : {}) });
  const media: CostSummary["media"] = {};
  for (const job of listJobs()) {
    const c = costOf(job.usage, rates);
    if (!c) continue;
    if (job.mediaId) media[job.mediaId] = { chf: c.chf, claudeApi: c.claudeApi, seconds: c.seconds };
    if (!job.createdAt.startsWith(month)) continue;
    const id = job.projectId && names.has(job.projectId) ? job.projectId : null;
    const p = byProject.get(id) ?? { id, name: id ? names.get(id)! : "Sans projet", chf: 0, claudeApi: 0, seconds: 0, videos: 0 };
    for (const t of [total, p]) {
      t.chf += c.chf;
      t.claudeApi += c.claudeApi;
      t.seconds += c.seconds;
      if (job.kind === "motion" || job.kind === "montage") t.videos++;
    }
    byProject.set(id, p);
  }
  const projects = [...byProject.values()].sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || b.chf - a.chf || b.claudeApi - a.claudeApi || a.name.localeCompare(b.name));
  return { rates, month, total, projects, budgets, media };
}
