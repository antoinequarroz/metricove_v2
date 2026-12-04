import "server-only";
import type { MontageJob } from "@/lib/montage";
import { NETWORK_ORDER } from "@/lib/networks";
import { MAX_FOCUS, MAX_PLAN_ITEMS, monthPlanLines, PLAN_FORMATS, type PlanFormat } from "@/lib/strategy";
import type { Network, Project } from "@/lib/types";
import { listAccounts, listPosts } from "./db";
import { planChanges } from "./learnings";
import { monthPlanOf } from "./month-plan";
import { profileOf, voiceOf } from "./profiles";

const TZ = process.env.TZ || "Europe/Zurich";
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });

export type PlanAsk = {
  from: string;
  days: number;
  count: number;
  formats: PlanFormat[];
  focus?: string;
  /** The keys of the statistics changes kept (METRI-78); "all" for every one of them. */
  results?: string[] | "all";
  weekly?: boolean;
};

/**
 * The request of a content plan for a period of a project (Proposer du contenu, and the Monday ideas of METRI-76):
 * the strategy, what is already planned, what the statistics say and the accepted plan of the month. A string: why not.
 */
export function buildPlanJob(project: Project, ask: PlanAsk): MontageJob | string {
  const profile = profileOf(project);
  if (!profile.strategy.trim()) return "Ajoute d'abord la stratégie digitale du projet";
  const { from, days } = ask;
  const count = Math.min(MAX_PLAN_ITEMS, Math.max(1, Math.round(ask.count) || 5));
  const formats = PLAN_FORMATS.map((f) => f.value).filter((f) => ask.formats.includes(f));
  const accounts = listAccounts().filter((a) => project.accountIds.includes(a.id));
  const networks = NETWORK_ORDER.filter((n: Network) => accounts.some((a) => a.network === n));
  // What is already planned in the period, and the two weeks before it: Claude avoids repeating them.
  const start = new Date(`${from}T00:00:00Z`).getTime() - 14 * 86_400_000;
  const end = new Date(`${from}T00:00:00Z`).getTime() + (days + 1) * 86_400_000;
  const taken = listPosts()
    .filter((p) => p.status !== "failed" && p.accountIds.some((id) => project.accountIds.includes(id)))
    .filter((p) => {
      const t = new Date(p.scheduledAt).getTime();
      return t >= start && t < end;
    })
    .sort((x, y) => x.scheduledAt.localeCompare(y.scheduledAt))
    .slice(-40)
    .map((p) => ({ date: dayOf(p.scheduledAt), text: p.caption.replace(/\s+/g, " ").trim().slice(0, 160) || "(sans texte)" }));
  const focus = (ask.focus ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_FOCUS);
  // What the statistics say (METRI-78), only the changes kept; worked out again here, never taken from the page.
  const all = ask.results === "all" || (ask.results?.length ?? 0) > 0 ? planChanges(project.id) : [];
  const changes = ask.results === "all" ? all : all.filter((c) => (ask.results as string[]).includes(c.key));
  // The accepted plan of the month the period starts in (METRI-75): its themes and rhythm guide the posts.
  const month = monthPlanOf(project.id, from.slice(0, 7));
  const voice = voiceOf(project.id);
  if (voice) delete voice.strategy;
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    kind: "plan",
    title: `${ask.weekly ? "Idées de la semaine" : "Plan de contenu"} : ${project.name}`.slice(0, 120),
    projectId: project.id,
    voice,
    status: "queued",
    action: "plan",
    brief: { format: "4:5" },
    plan: {
      project: project.name,
      from,
      days,
      count,
      formats: formats.length ? formats : ["carrousel", "photo", "reel"],
      networks,
      accounts: accounts.map((a) => ({ network: a.network, handle: a.handle })),
      ...(focus ? { focus } : {}),
      ...(changes.length || month
        ? {
            results: [...(month ? monthPlanLines(month) : []), ...changes.map((c) => c.prompt)],
            adjusted: [...(month ? ["Suit le plan du mois"] : []), ...changes.map((c) => c.text)],
          }
        : {}),
      strategy: profile.strategy.trim(),
      taken,
      ...(ask.weekly ? { weekly: true } : {}),
    },
    rushIds: [],
    versions: [],
    createdAt: now,
    updatedAt: now,
  };
}
