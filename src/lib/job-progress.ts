// Where a request to the montage program stands, in words and numbers: which machine takes it, how far it is, how long
// it has taken and what it usually takes. Pure functions, shared by every progress block of the app
// (src/components/job-progress.tsx) and by the server, which measures the runs.
// Type-only imports: scripts/job-progress.test.mjs loads this file as it is.
import type { MontageJob } from "./montage";

type Job = Pick<MontageJob, "id" | "kind" | "action" | "brand" | "status" | "step" | "progress" | "run" | "createdAt" | "updatedAt" | "cloudOk"> & { ahead?: number };
/** A machine as the page knows it (the Mac, or the cloud inside it). */
export type Machine = { online: boolean; lastSeen?: string; busy?: { id: string; title: string }; cloud?: Machine };

/**
 * What a request is, for the time it usually takes: its kind and action, and the mode of a reading ("brand:start",
 * "plan:month", "montage:final"…). The server measures the runs under this key.
 */
export const usualKey = (j: Pick<MontageJob, "kind" | "action" | "brand">) => (j.kind === "brand" ? `brand:${j.brand?.mode ?? "strategy"}` : `${j.kind}:${j.action ?? j.kind}`);
/** Seconds a request usually takes, shortest and longest, by usualKey. */
export type UsualSeconds = Record<string, [number, number]>;

/**
 * First estimates, used until the server has measured three runs of a kind here. Only "motion:motion" comes from the
 * app's own words (« Compte une à deux minutes ») ; the others are careful guesses, replaced by the real times.
 */
export const DEFAULT_USUAL: UsualSeconds = {
  "brand:strategy": [45, 120],
  "brand:charte": [45, 120],
  "brand:start": [60, 180],
  "plan:plan": [60, 150],
  "plan:month": [120, 240],
  "post:post": [30, 90],
  "script:script": [20, 60],
  "caption:caption": [30, 90],
  "cover:cover": [15, 60],
  "asset:asset": [60, 180],
  "style:style": [60, 240],
  "motion:motion": [60, 120],
  "montage:propose": [120, 360],
  "montage:preview": [60, 240],
  "montage:final": [60, 300],
};

/** The usual time of this request: measured here when it is known, else the first estimate; undefined for a kind without one. */
export function usualOf(job: Pick<MontageJob, "kind" | "action" | "brand">, measured?: UsualSeconds): { range: [number, number]; measured: boolean } | undefined {
  const key = usualKey(job);
  const m = measured?.[key];
  if (m && m[0] > 0 && m[1] >= m[0]) return { range: m, measured: true };
  const d = DEFAULT_USUAL[key];
  return d ? { range: d, measured: false } : undefined;
}

/** "45 s", "1 min 05". */
export const clock = (s: number) => (s < 60 ? `${Math.max(0, Math.floor(s))} s` : `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, "0")}`);

/** « moins d'une minute », « environ 2 min », « 1 à 3 min ». */
export function usualText([low, high]: [number, number]) {
  if (high <= 60) return "moins d'une minute";
  const a = Math.max(1, Math.round(low / 60));
  const b = Math.max(a, Math.round(high / 60));
  return a === b ? `environ ${a} min` : `${a} à ${b} min`;
}

const seen = (iso?: string, now = Date.now()) => {
  const d = iso ? new Date(iso) : undefined;
  if (!d || !Number.isFinite(d.getTime())) return "";
  const t = new Date(now);
  const two = (n: number) => String(n).padStart(2, "0");
  return d.toDateString() === t.toDateString() ? ` (vu à ${two(d.getHours())}:${two(d.getMinutes())})` : ` (vu le ${two(d.getDate())}.${two(d.getMonth() + 1)})`;
};

/** What the cloud said when it gave a request back to the Mac (handToMac writes it in `step`). */
export const cloudFailure = (step?: string) => step?.match(/^Le rendu cloud a échoué, le Mac va le reprendre \(([\s\S]*)\)$/)?.[1]?.trim() || undefined;

/**
 * Why a request still waits, and for which machine. The cloud takes what it can make (`cloudOk`); the rest needs the
 * Mac and its folders. `stuck`: nothing will take it until a machine comes back.
 */
export function waitText(job: Job, worker: Machine | undefined, now = Date.now()): { text: string; stuck: boolean } {
  const cloud = worker?.cloud;
  const other = (m: Machine) => (m.busy && m.busy.id !== job.id ? m.busy.title : "");
  const ahead = job.ahead && job.ahead > 1 ? ` (${job.ahead} demandes avant la tienne)` : "";
  if (cloud?.online && job.cloudOk) {
    const t = other(cloud);
    return { text: t ? `Le rendu cloud termine « ${t} », ta demande suit${ahead}` : `En file : le rendu cloud la prend dans quelques secondes${ahead}`, stuck: false };
  }
  if (worker?.online) {
    const t = other(worker);
    return { text: t ? `Ton Mac termine « ${t} », ta demande suit${ahead}` : `En file : ton Mac la prend dans quelques secondes${ahead}`, stuck: false };
  }
  if (!worker) return { text: "En file d'attente", stuck: false };
  const last = seen(worker.lastSeen, now);
  // The cloud tried and failed, and the request was left to a Mac that is not there: its error is what matters.
  const failed = cloudFailure(job.step);
  if (failed) return { text: `Le rendu cloud a échoué : ${failed.replace(/[.\s]+$/, "")}. Seul ton Mac peut la reprendre, et il est éteint ou en veille${last}. Annule-la, puis relance-la`, stuck: true };
  if (cloud?.online) return { text: `Cette demande ne peut se faire que sur ton Mac, et il est éteint ou en veille${last}`, stuck: true };
  return { text: cloud ? `Ni le rendu cloud ni ton Mac ne sont connectés${last ? ` : Mac${last.replace(/[()]/g, "")}` : ""}` : `Ton Mac est éteint ou en veille${last}`, stuck: true };
}

/**
 * How full the bar is, 0..1 (undefined while the request waits). The worker reports a few steps only (Claude works in
 * one long one): between two reports the bar goes on towards 90 %, half of what is left in the usual shortest time,
 * so it slows down and never ends before the result. `since`: seconds since the last report (or the start of the run).
 */
export function barValue(job: Pick<Job, "status" | "progress">, since: number, usual?: [number, number]) {
  if (job.status === "queued") return undefined;
  const base = Math.min(1, Math.max(0, job.progress ?? 0.05));
  if (!usual || base >= 0.9) return job.progress === undefined && !usual ? undefined : base;
  return Math.min(0.9, base + (0.9 - base) * (1 - Math.exp((-Math.max(0, since) * Math.LN2) / usual[0])));
}

/** A reading or a plan: preparing, Claude at work, finishing. From what the worker said, never from the bar moved on by the clock. */
export const PHASES = ["Préparation", "Claude lit et écrit", "Finitions"] as const;
export const phaseOf = (progress: number | undefined) => ((progress ?? 0) < 0.3 ? 0 : (progress ?? 0) < 0.85 ? 1 : 2);

/** Much longer than usual: said once, in words (the bar does not turn red for it). */
export const isLate = (running: number, usual?: [number, number]) => !!usual && running > usual[1] * 1.5;
