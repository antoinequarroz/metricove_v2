// Digital strategy of a project and brand guidelines (« charte graphique »), both read by Claude on the Mac.
// No "use client" here: the server checks what the Mac sends back with the same lists.

import { cleanMotionStyle, cleanVideoLook, MAX_STYLE_NAME, MAX_STYLES, type Look, type LookField, type MotionStyle, type VideoLook } from "./profiles";

/** Length of the strategy kept in a profile (Claude gets it with every writing request). */
export const MAX_STRATEGY = 12_000;
/** Documents sent with one reading request (a strategy or a charte). */
export const MAX_SOURCES = 4;
/** One document: under the 10 MB limit of the server. */
export const MAX_SOURCE_BYTES = 9_000_000;
/** Text pasted in place of a document. */
export const MAX_SOURCE_TEXT = 30_000;

export type SourceType = "pdf" | "png" | "jpg" | "webp" | "txt" | "md" | "css" | "html" | "csv" | "docx" | "doc" | "odt" | "rtf" | "pptx";

/** What the file pickers accept for a strategy (documents of all kinds) and for a charte. */
export const STRATEGY_ACCEPT = ".pdf,.docx,.doc,.odt,.rtf,.pptx,.md,.markdown,.txt,.csv,image/png,image/jpeg,image/webp";
export const CHARTE_ACCEPT = ".pdf,.pptx,.docx,.css,.md,.txt,image/png,image/jpeg,image/webp";
export type SourceFile = { id: string; name: string; type: SourceType };

/** What the strategy reading gives back: a summary Claude can follow, ideas, and maybe a tone. */
export type StrategyResult = { strategy: string; ideas: string[]; tone?: string };

/** What the charte reading gives back: a look ready for the profile, and what it is based on. */
export type CharteResult = {
  look: Pick<Look, "theme" | "accent" | "font" | "fields" | "grid" | "align"> & { logo?: string };
  /** Brand colors found, with their name in the charte when it has one. */
  colors: { hex: string; name?: string }[];
  /** Font names found in the charte (the visuals use the closest of their three fonts). */
  fonts: string[];
  tone?: string;
  /** 2 to 4 sentences for Antoine: what was found, what was guessed. */
  notes: string;
};

/** Oldest worker that reads one document to start a project (mode "start"). */
export const START_WORKER = "0.32.0";
/** What one product of the brand gets: its own style, copied from the main one with its colour and what it is. */
export type StartStyle = { name: string; accent: string; brief: string };
export const MAX_START_BRIEF = 1200;

/**
 * « Démarrer d'un document » (mode "start"): one charte, strategy or brand book read once, everything a new project
 * needs. Nothing is applied before Antoine validates it on one screen.
 */
export type StartResult = {
  /** What the document really had: the rest was deduced, and the page says so. */
  found: { charte: boolean; strategy: boolean };
  charte: Omit<CharteResult, "tone" | "notes">;
  /** Empty when the document has no strategy. */
  strategy: string;
  ideas: string[];
  tone: string;
  video?: VideoLook;
  motion?: MotionStyle;
  /** One per product or sub-brand of the document (PostMelo: one per app). */
  styles: StartStyle[];
  notes: string;
};

/** kind "brand": documents, a website or a pasted text that Claude reads for a project. */
export type BrandRequest = {
  mode: "strategy" | "charte" | "start";
  project?: string;
  files: SourceFile[];
  url?: string;
  text?: string;
  result?: StrategyResult | CharteResult | StartResult;
};

export type PlanFormat = "carrousel" | "photo" | "reel" | "facecam" | "texte";
export const PLAN_FORMATS: { value: PlanFormat; label: string }[] = [
  { value: "carrousel", label: "Carrousel" },
  { value: "photo", label: "Post photo" },
  { value: "reel", label: "Reel animé" },
  { value: "facecam", label: "Face caméra" },
  { value: "texte", label: "Texte seul" },
];

export type PlanItem = {
  id: string;
  /** "YYYY-MM-DD" and "HH:MM", local time of Antoine. */
  date: string;
  time: string;
  format: PlanFormat;
  /** The pillar (theme) of the strategy this post serves. */
  pillar: string;
  /** The idea in one line: what the Studio gets. */
  idea: string;
  /** Why this post, in the strategy's terms. */
  why: string;
  /** A first description, to be reworked. */
  caption: string;
  /** Networks this post is meant for (lowercase), among the project's. */
  networks: string[];
};

/** kind "plan": Claude proposes posts for a period from the strategy of the project. */
export type PlanRequest = {
  project?: string;
  /** First day of the period, "YYYY-MM-DD", and its length. */
  from: string;
  days: number;
  count: number;
  formats: PlanFormat[];
  networks: string[];
  accounts: { network: string; handle: string }[];
  /** What Antoine wants this time (a launch, an event); empty for none. */
  focus?: string;
  /** What the statistics of the last weeks say (METRI-78), as instructions for Claude; only the changes Antoine kept. */
  results?: string[];
  /** The same changes, as shown to Antoine (« Plus de carrousels, moins de posts photo »). */
  adjusted?: string[];
  strategy: string;
  /** Posts already planned or published in and just before the period: Claude avoids the same subjects and days. */
  taken: { date: string; text: string }[];
  /** Idées du lundi (METRI-76): the result becomes posts in « À valider » by itself, nobody picks them on the page. */
  weekly?: boolean;
  result?: { items: PlanItem[]; notes: string };
};

export const PLAN_DAYS = [7, 14, 30] as const;
export const MAX_PLAN_ITEMS = 15;
export const MAX_FOCUS = 500;

const HEX = /^#[0-9a-f]{6}$/i;
const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, n) : "");

/** A strategy reading sent by the Mac, checked. */
export function cleanStrategyResult(raw: unknown): StrategyResult | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strategy = str(r.strategy, MAX_STRATEGY);
  if (!strategy) return "Résumé de stratégie vide";
  const ideas = (Array.isArray(r.ideas) ? r.ideas : []).map((i) => str(i, 300).replace(/\s+/g, " ")).filter(Boolean).slice(0, 12);
  const tone = str(r.tone, 3000);
  return { strategy, ideas, ...(tone ? { tone } : {}) };
}

const FONTS = ["serif", "sans", "grotesque", "space"] as const;
const THEMES = ["paper", "night", "accent", "gradient", "custom"] as const;
const isLogo = (v: unknown): v is string => typeof v === "string" && v.length <= 400_000 && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v);

/** A charte reading sent by the Mac, checked. */
export function cleanCharteResult(raw: unknown): CharteResult | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const l = (r.look && typeof r.look === "object" ? r.look : {}) as Record<string, unknown>;
  const fields: LookField[] = (Array.isArray(l.fields) ? l.fields : [])
    .filter((f) => HEX.test(f?.bg) && HEX.test(f?.ink))
    .map((f) => ({ bg: String(f.bg).toLowerCase(), ink: String(f.ink).toLowerCase() }))
    .slice(0, 3);
  const accent = typeof l.accent === "string" && HEX.test(l.accent) ? l.accent.toLowerCase() : "";
  if (!accent && !fields.length) return "Aucune couleur trouvée dans la charte";
  const theme = THEMES.find((t) => t === l.theme) ?? (fields.length ? "custom" : "accent");
  const colors = (Array.isArray(r.colors) ? r.colors : [])
    .filter((c) => HEX.test(c?.hex))
    .map((c) => ({ hex: String(c.hex).toLowerCase(), ...(str(c.name, 40) ? { name: str(c.name, 40) } : {}) }))
    .slice(0, 12);
  return {
    look: {
      theme: theme === "custom" && !fields.length ? "accent" : theme,
      accent: accent || fields[0].bg,
      font: FONTS.find((f) => f === l.font) ?? "sans",
      fields: theme === "custom" ? fields : [],
      grid: l.grid === true,
      align: l.align === "center" ? "center" : "left",
      ...(isLogo(l.logo) ? { logo: l.logo } : {}),
    },
    colors,
    fonts: (Array.isArray(r.fonts) ? r.fonts : []).map((f) => str(f, 60)).filter(Boolean).slice(0, 6),
    ...(str(r.tone, 3000) ? { tone: str(r.tone, 3000) } : {}),
    notes: str(r.notes, 1200),
  };
}

/** A « Démarrer d'un document » reading sent by the Mac, checked: the charte part with the same rules as an import. */
export function cleanStartResult(raw: unknown): StartResult | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c = (r.charte && typeof r.charte === "object" ? r.charte : {}) as Record<string, unknown>;
  const charte = cleanCharteResult({ ...c, notes: "" });
  if (typeof charte === "string") return charte;
  const look = { look: charte.look, colors: charte.colors, fonts: charte.fonts };
  const strategy = str(r.strategy, MAX_STRATEGY);
  const f = (r.found && typeof r.found === "object" ? r.found : {}) as Record<string, unknown>;
  const names = new Set<string>();
  const styles: StartStyle[] = [];
  for (const s of (Array.isArray(r.styles) ? r.styles : []) as Record<string, unknown>[]) {
    const name = str(s?.name, MAX_STYLE_NAME).replace(/\s+/g, " ");
    const accent = typeof s?.accent === "string" && HEX.test(s.accent) ? s.accent.toLowerCase() : look.look.accent;
    const key = name.toLowerCase();
    if (!name || names.has(key)) continue;
    names.add(key);
    styles.push({ name, accent, brief: str(s?.brief, MAX_START_BRIEF) });
    // The main style counts too.
    if (styles.length >= MAX_STYLES - 1) break;
  }
  const video = cleanVideoLook(r.video);
  const motion = cleanMotionStyle(r.motion);
  return {
    found: { charte: f.charte === true, strategy: f.strategy === true && !!strategy },
    charte: look,
    strategy,
    ideas: (Array.isArray(r.ideas) ? r.ideas : []).map((i) => str(i, 300).replace(/\s+/g, " ")).filter(Boolean).slice(0, 12),
    tone: str(r.tone, 3000),
    ...(video ? { video } : {}),
    ...(motion ? { motion } : {}),
    styles,
    notes: str(r.notes, 1200),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The posts Claude proposed, checked against the request. */
export function cleanPlanResult(raw: unknown, req: PlanRequest): PlanRequest["result"] | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const first = new Date(`${req.from}T00:00:00Z`).getTime();
  const last = first + (req.days - 1) * 86_400_000;
  const items: PlanItem[] = [];
  for (const it of (Array.isArray(r.items) ? r.items : []) as Record<string, unknown>[]) {
    const idea = str(it?.idea, 300).replace(/\s+/g, " ");
    if (!idea) continue;
    let date = typeof it.date === "string" && DAY.test(it.date) ? it.date : req.from;
    const t = new Date(`${date}T00:00:00Z`).getTime();
    if (!(t >= first && t <= last)) date = req.from;
    const format = req.formats.find((f) => f === it.format) ?? req.formats[0] ?? "carrousel";
    const networks = (Array.isArray(it.networks) ? it.networks : []).map((n) => String(n).toLowerCase()).filter((n) => req.networks.includes(n));
    items.push({
      id: crypto.randomUUID(),
      date,
      time: typeof it.time === "string" && TIME.test(it.time) ? it.time : "12:00",
      format,
      pillar: str(it.pillar, 60),
      idea,
      why: str(it.why, 400),
      caption: str(it.caption, 3000),
      networks: networks.length ? [...new Set(networks)] : req.networks,
    });
    if (items.length >= MAX_PLAN_ITEMS) break;
  }
  if (!items.length) return "Claude n'a proposé aucun post";
  items.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  return { items, notes: str(r.notes, 1200) };
}

/* ---------- Plan of the month (METRI-75) ---------- */

/** Oldest worker that writes a plan of the month (action "month"). */
export const MONTH_WORKER = "0.29.0";
export const MAX_THEMES = 5;
export const MAX_MONTH_ASK = 600;

export type MonthTheme = { name: string; why: string };
/** How often, and in which format, one network gets a post. */
export type MonthCadence = { network: string; perWeek: number; format: PlanFormat; why: string };
export type MonthPlan = { themes: MonthTheme[]; cadence: MonthCadence[]; notes: string };

/** kind "plan", action "month": Claude proposes the plan of a month (themes, rhythm, format per network). */
export type MonthRequest = {
  project?: string;
  /** "YYYY-MM". */
  month: string;
  networks: string[];
  strategy: string;
  /** What the statistics say (formats, moments, subjects), as plain sentences. */
  results: string[];
  /** What the networks did these last weeks, per network: posts and average interactions. */
  activity: { network: string; posts: number; avg: number }[];
  /** The plan shown before, and what Antoine asks to change in it (« moins de LinkedIn, un thème sur les coulisses »). */
  previous?: MonthPlan;
  ask?: string;
  result?: MonthPlan;
};

/** The accepted plan of a project's month, kept in its settings. */
export type SavedMonthPlan = MonthPlan & { month: string; acceptedAt: string };

export function cleanMonthPlan(raw: unknown, networks: string[]): MonthPlan | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const themes: MonthTheme[] = [];
  for (const t of (Array.isArray(r.themes) ? r.themes : []) as Record<string, unknown>[]) {
    const name = str(t?.name, 60).replace(/\s+/g, " ");
    if (name && !themes.some((x) => x.name.toLowerCase() === name.toLowerCase())) themes.push({ name, why: str(t?.why, 300) });
    if (themes.length >= MAX_THEMES) break;
  }
  const cadence: MonthCadence[] = [];
  for (const c of (Array.isArray(r.cadence) ? r.cadence : []) as Record<string, unknown>[]) {
    const network = String(c?.network ?? "").toLowerCase();
    if (!networks.includes(network) || cadence.some((x) => x.network === network)) continue;
    const n = Math.round(Number(c?.perWeek));
    const format = PLAN_FORMATS.find((f) => f.value === c?.format)?.value ?? "carrousel";
    cadence.push({ network, perWeek: Number.isFinite(n) ? Math.min(14, Math.max(0, n)) : 2, format, why: str(c?.why, 300) });
  }
  if (!themes.length) return "Claude n'a proposé aucun thème";
  if (!cadence.length) return "Claude n'a proposé de rythme pour aucun réseau";
  cadence.sort((a, b) => networks.indexOf(a.network) - networks.indexOf(b.network));
  return { themes, cadence, notes: str(r.notes, 1200) };
}

/** The plan as instructions for Claude when it proposes the posts of a period. */
export function monthPlanLines(p: MonthPlan): string[] {
  const label = (f: PlanFormat) => PLAN_FORMATS.find((x) => x.value === f)?.label.toLowerCase() ?? f;
  return [
    `Plan du mois accepté par Antoine. Thèmes : ${p.themes.map((t) => t.name).join(", ")}. Chaque post sert l'un de ces thèmes.`,
    `Rythme par réseau : ${p.cadence.map((c) => `${c.network} ${c.perWeek} post${c.perWeek > 1 ? "s" : ""}/semaine, surtout en ${label(c.format)}`).join(" ; ")}.`,
  ];
}
