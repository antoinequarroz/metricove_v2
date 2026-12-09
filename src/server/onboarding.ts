import "server-only";
import { PLAN_FORMATS, type PlanFormat } from "@/lib/strategy";
import { getSetting, listAccounts, listProjects, listSpaces, renameSpace, setSetting } from "./db";
import { monthPlans, nextMonth, thisMonth } from "./month-plan";
import { profileOf } from "./profiles";
import { MAIN_SPACE } from "./space";

/**
 * L'accueil guidé d'un espace client (METRI-74): six étapes jusqu'au premier plan du mois. Chacune se fait, ou se
 * saute et se reprend plus tard ; l'état se lit de ce qui existe (projet, comptes, stratégie, plan) et du peu que
 * l'accueil retient lui-même (étapes sautées, format par défaut, choix de l'IA).
 */

export const STEP_IDS = ["espace", "reseaux", "ia", "strategie", "format", "plan"] as const;
export type StepId = (typeof STEP_IDS)[number];

type Kept = { skipped?: StepId[]; format?: PlanFormat; ai?: "metricove"; hidden?: boolean };
export type OnboardingStep = { id: StepId; done: boolean; skipped: boolean };
export type Onboarding = {
  space: { id: string; name: string };
  project?: { id: string; name: string; accounts: number; strategy: boolean; charter: boolean };
  format?: PlanFormat;
  steps: OnboardingStep[];
  /** Done or skipped, out of six. */
  progress: number;
  complete: boolean;
  hidden: boolean;
};

const key = (space: string) => `onboarding:${space}`;
const kept = (space: string): Kept => getSetting<Kept>(key(space)) ?? {};

/** The state of a client space, read in that space (currentSpace narrows the projects and accounts). */
export function onboardingOf(space: string): Onboarding | undefined {
  if (space === MAIN_SPACE) return undefined;
  const s = listSpaces().find((x) => x.id === space);
  if (!s) return undefined;
  const k = kept(space);
  const first = listProjects()[0];
  const known = new Set(listAccounts().map((a) => a.id));
  const profile = first && profileOf(first);
  const plans = first ? monthPlans(first.id) : {};
  const project = first && {
    id: first.id,
    name: first.name,
    accounts: first.accountIds.filter((id) => known.has(id)).length,
    strategy: !!profile?.strategy.trim(),
    charter: !!(profile?.saved || profile?.lookSet),
  };
  const done: Record<StepId, boolean> = {
    espace: !!project,
    reseaux: !!project && project.accounts > 0,
    ia: k.ai === "metricove",
    strategie: !!project?.strategy,
    format: !!k.format,
    plan: !!(plans[thisMonth()] || plans[nextMonth()]),
  };
  const skipped = new Set(k.skipped ?? []);
  const steps = STEP_IDS.map((id) => ({ id, done: done[id], skipped: !done[id] && skipped.has(id) }));
  const progress = steps.filter((x) => x.done || x.skipped).length;
  return { space: { id: s.id, name: s.name }, project, format: k.format, steps, progress, complete: progress === steps.length, hidden: !!k.hidden };
}

/** { skip, resume, format, ai, hidden, spaceName }: what the page changed. A string: why not. */
export function updateOnboarding(space: string, b: Record<string, unknown>): Onboarding | string {
  if (space === MAIN_SPACE) return "L'accueil guidé est fait pour les espaces clients";
  const k = kept(space);
  const step = (v: unknown) => STEP_IDS.find((x) => x === v);
  const skipped = new Set(k.skipped ?? []);
  if (b.skip !== undefined) {
    const s = step(b.skip);
    if (!s) return "Étape inconnue";
    skipped.add(s);
  }
  if (b.resume !== undefined) {
    const s = step(b.resume);
    if (!s) return "Étape inconnue";
    skipped.delete(s);
  }
  if (b.format !== undefined) {
    const f = PLAN_FORMATS.find((x) => x.value === b.format)?.value;
    if (!f) return "Format inconnu";
    k.format = f;
  }
  if (b.ai === "metricove") k.ai = "metricove";
  if (typeof b.hidden === "boolean") k.hidden = b.hidden;
  if (b.spaceName !== undefined) {
    const name = typeof b.spaceName === "string" ? b.spaceName.trim() : "";
    if (!name) return "Donne un nom à ton espace";
    renameSpace(space, name);
  }
  setSetting(key(space), { ...k, skipped: [...skipped] });
  return onboardingOf(space)!;
}
