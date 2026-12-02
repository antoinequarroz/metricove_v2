import "server-only";
import { format } from "date-fns";
import { cleanRates, costOf, type CostRates, type CostSummary, DEFAULT_RATES } from "@/lib/costs";
import { getSetting, listProjects, setSetting } from "./db";
import { listJobs } from "./montage";

const KEY = "cost-rates";

export const ratesOf = (): CostRates => cleanRates(getSetting<unknown>(KEY), DEFAULT_RATES);

export function saveRates(raw: unknown): CostRates {
  const rates = cleanRates(raw, ratesOf());
  setSetting(KEY, rates);
  return rates;
}

/** What the jobs of the month cost (by the month they were asked in), in all and per project; and the cost of each video made. */
export function costSummary(now = new Date()): CostSummary {
  const rates = ratesOf();
  const month = format(now, "yyyy-MM");
  const names = new Map(listProjects().map((p) => [p.id, p.name]));
  const total = { chf: 0, claudeApi: 0, seconds: 0, videos: 0 };
  const byProject = new Map<string | null, CostSummary["projects"][number]>();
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
  return { rates, month, total, projects: [...byProject.values()].sort((a, b) => b.chf - a.chf || b.claudeApi - a.claudeApi), media };
}
