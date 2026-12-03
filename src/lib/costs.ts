/**
 * What each video costs (METRI-70): the worker counts Claude, the voice-over, the music and the time its machine
 * spent; Metricove turns it into francs with rates set in Réglages.
 */

/** What the workers reported for a job, summed over its runs (first video, retouches, regenerations). */
export type JobUsage = {
  /** Claude at the API price (`total_cost_usd` of `claude -p`), even with a subscription. */
  claudeUsd?: number;
  claudeCalls?: number;
  /** Time Claude spent answering. */
  claudeMs?: number;
  inTokens?: number;
  outTokens?: number;
  /** Characters read by ElevenLabs and by Google. */
  ttsEleven?: number;
  ttsGoogle?: number;
  /** Seconds of music composed. */
  musicS?: number;
  /** Time spent by the Mac and by the cloud worker. */
  macS?: number;
  cloudS?: number;
  /** Runs counted. */
  runs?: number;
};

export type CostRates = {
  /** Francs for one dollar. */
  usdChf: number;
  /** Claude through Antoine's subscription: it costs nothing more per video (its API price is shown for reference). */
  claudeSubscription: boolean;
  /** Francs per 1000 characters read. */
  elevenPer1k: number;
  googlePer1k: number;
  /** Francs per minute of composed music. */
  musicPerMin: number;
  /** Francs per hour of machine time. */
  macPerHour: number;
  cloudPerHour: number;
};

/** Public prices of December 2026, rounded; every one can be changed in Réglages. */
export const DEFAULT_RATES: CostRates = {
  usdChf: 0.8,
  claudeSubscription: true,
  elevenPer1k: 0.18,
  googlePer1k: 0.013,
  musicPerMin: 0.5,
  macPerHour: 0,
  cloudPerHour: 0.05,
};

export const RATE_FIELDS: { key: Exclude<keyof CostRates, "claudeSubscription">; label: string; unit: string; max: number }[] = [
  { key: "usdChf", label: "Dollar en francs", unit: "CHF pour 1 $", max: 10 },
  { key: "elevenPer1k", label: "Voix ElevenLabs", unit: "CHF / 1000 caractères", max: 10 },
  { key: "googlePer1k", label: "Voix Google", unit: "CHF / 1000 caractères", max: 10 },
  { key: "musicPerMin", label: "Musique composée", unit: "CHF / minute", max: 50 },
  { key: "macPerHour", label: "Calcul sur le Mac", unit: "CHF / heure", max: 50 },
  { key: "cloudPerHour", label: "Calcul dans le cloud", unit: "CHF / heure", max: 50 },
];

const USAGE_KEYS = ["claudeUsd", "claudeCalls", "claudeMs", "inTokens", "outTokens", "ttsEleven", "ttsGoogle", "musicS", "macS", "cloudS", "runs"] as const;

/** Keeps the numbers that make sense in what a worker sent (one run: at most a day, a few dollars of Claude). */
export function cleanUsage(raw: unknown): Omit<JobUsage, "macS" | "cloudS" | "runs"> & { computeS?: number } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (k: string, max: number) => {
    const v = Number(r[k]);
    return Number.isFinite(v) && v > 0 ? Math.min(v, max) : undefined;
  };
  const out = {
    claudeUsd: n("claudeUsd", 200),
    claudeCalls: n("claudeCalls", 500),
    claudeMs: n("claudeMs", 86_400_000),
    inTokens: n("inTokens", 1e9),
    outTokens: n("outTokens", 1e8),
    ttsEleven: n("ttsEleven", 1e6),
    ttsGoogle: n("ttsGoogle", 1e6),
    musicS: n("musicS", 3600),
    computeS: n("computeS", 86_400),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/** Adds one run to what a job already counted. */
export function addUsage(usage: JobUsage | undefined, run: ReturnType<typeof cleanUsage>, on: "mac" | "cloud"): JobUsage {
  const next: JobUsage = { ...usage };
  const { computeS, ...rest } = run;
  for (const [k, v] of Object.entries(rest)) next[k as keyof JobUsage] = (next[k as keyof JobUsage] ?? 0) + (v as number);
  if (computeS) next[on === "cloud" ? "cloudS" : "macS"] = (next[on === "cloud" ? "cloudS" : "macS"] ?? 0) + computeS;
  next.runs = (next.runs ?? 0) + 1;
  return next;
}

/** Rates sent by the page: known keys, sensible numbers; the rest from `base`. */
export function cleanRates(raw: unknown, base: CostRates = DEFAULT_RATES): CostRates {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const next = { ...base };
  for (const f of RATE_FIELDS) {
    const v = Number(r[f.key]);
    if (r[f.key] !== undefined && Number.isFinite(v) && v >= 0 && v <= f.max) next[f.key] = Math.round(v * 10_000) / 10_000;
  }
  if (typeof r.claudeSubscription === "boolean") next.claudeSubscription = r.claudeSubscription;
  return next;
}

export type Cost = {
  /** What the video cost, in francs. */
  chf: number;
  claude: number;
  voice: number;
  music: number;
  compute: number;
  /** Claude at the API price, in francs (what it would cost without the subscription). */
  claudeApi: number;
  /** Machine time, in seconds. */
  seconds: number;
};

export function costOf(u: JobUsage | undefined, r: CostRates): Cost | undefined {
  if (!u || !USAGE_KEYS.some((k) => (u[k] ?? 0) > 0)) return undefined;
  const claudeApi = (u.claudeUsd ?? 0) * r.usdChf;
  const claude = r.claudeSubscription ? 0 : claudeApi;
  const voice = ((u.ttsEleven ?? 0) / 1000) * r.elevenPer1k + ((u.ttsGoogle ?? 0) / 1000) * r.googlePer1k;
  const music = ((u.musicS ?? 0) / 60) * r.musicPerMin;
  const compute = ((u.macS ?? 0) / 3600) * r.macPerHour + ((u.cloudS ?? 0) / 3600) * r.cloudPerHour;
  return { chf: claude + voice + music + compute, claude, voice, music, compute, claudeApi, seconds: (u.macS ?? 0) + (u.cloudS ?? 0) };
}

/** 0,42 CHF ; under a centime: « < 0,01 CHF ». */
export function fmtChf(n: number) {
  if (n > 0 && n < 0.01) return "< 0,01 CHF";
  return `${n.toLocaleString("fr-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CHF`;
}

/** 45 s, 6 min, 1 h 05. */
export function fmtSeconds(s: number) {
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = Math.floor(s / 3600);
  return `${h} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")}`;
}

/** The month's totals (Réglages, À valider): all jobs, and per project. */
export type CostSummary = {
  rates: CostRates;
  month: string;
  total: { chf: number; claudeApi: number; seconds: number; videos: number };
  /** Every project (this month's cost, zero included), then « Sans projet » when it cost something. */
  projects: { id: string | null; name: string; chf: number; claudeApi: number; seconds: number; videos: number; budget?: number }[];
  /** Monthly budget per project id, in francs (METRI-79): at 100 %, no new generation for that project. */
  budgets: Record<string, number>;
  /** Cost of the video in the library made by a job, by media id (this month and before). */
  media: Record<string, { chf: number; claudeApi: number; seconds: number }>;
};

/** Highest monthly budget that can be set for a project, in francs. */
export const MAX_BUDGET = 100_000;

/** Share of the budget spent (0 when there is none). */
export const budgetShare = (chf: number, budget?: number) => (budget ? chf / budget : 0);
