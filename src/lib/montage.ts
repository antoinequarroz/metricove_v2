import type { JobUsage } from "./costs";
import type { Look } from "./profiles";
import type { BrandRequest, MonthRequest, PlanRequest } from "./strategy";
/** Shared types for AI video editing. The contract is in docs/MONTAGE.md. */

export type MontageFormat = "9:16" | "4:5" | "1:1" | "16:9";

export type Rush = {
  id: string;
  name: string;
  /** "mac": the file is on the Mac. "upload": it waits on the server for the Mac to fetch it. */
  origin: "mac" | "upload";
  size: number;
  /** Seconds, when known. */
  duration?: number;
  /** Path on the Mac. */
  path?: string;
  /** Small JPEG as a data URL. */
  thumb?: string;
  createdAt: string;
};

export type EdlWord = {
  t0: number;
  t1: number;
  w: string;
  /** Cut from the video ("euh", stutter). The sentence around it stays. */
  cut?: boolean;
  /** Keyword: shown in the highlight color. */
  hl?: boolean;
  /** Emoji shown next to the subtitle while this word is spoken. */
  emoji?: string;  /** A new subtitle block starts at this word (set by hand on the timeline). */
  brk?: boolean;
  /** Stays in the same subtitle block as the word before (set by hand: merged blocks, moved limit). */
  glue?: boolean;
};

export type CaptionPosition = "auto" | "top" | "middle" | "bottom";
export type CaptionStyle = {
  /** Off: no subtitles burnt in. */
  on: boolean;
  /** "auto": above or below the face, wherever it does not cover it. */
  position: CaptionPosition;
  /** karaoke = the spoken word lights up; pop = word by word; simple = whole line. */
  look: "karaoke" | "pop" | "simple";
  size: "s" | "m" | "l";
  /** Color of keywords and of the spoken word (hex). Empty = project accent. */
  highlight?: string;
  /** Claude may add an emoji now and then. */
  emoji: boolean;
};

export type AudioSettings = {
  /** Background noise removal on the voice. */
  denoise: boolean;
  /** Silences between words: keep, shorten, or remove. */
  silences: "keep" | "tight" | "cut";
  /** Background music that ducks under the voice. `track`: file name in the Mac music folder, empty = Claude picks. */
  music: { on: boolean; track?: string; volume: number; duck: boolean } & MusicCue;
};

/** Illustration shot over the speaker (the voice keeps going). Times are timeline seconds. */
export type Broll = {
  at: number;
  dur: number;
  /** What the shot should show, in a few words (used to search). */
  query: string;
  /** Where the shot comes from: the Mac B-roll folder, Pexels, or a video of the Metricove library. Absent = the Mac searches. */
  source?: "mine" | "pexels" | "library";
  /** File name in the Mac B-roll folder, Pexels video id, or library media id. */
  ref?: string;
  /** Pexels: link of the video file picked in the page, so the Mac can fetch it without a Pexels key of its own. */
  url?: string;
  /** Second of the clip where the shot starts (absent = its start). */
  from?: number;
  /** Volume of the clip's own sound, under the voice (0 to 1; absent = muted). */
  sound?: number;
  /** Small JPEG data URL of the shot. */
  thumb?: string;
  /** full: replaces the picture; pip: small window, the speaker stays visible. */
  mode: "full" | "pip";
};

/** A precise change request drawn on the video. */
export type MontageMark = {
  id: string;
  /** Version the drawing was made on, and its timeline second. */
  version: number;
  t: number;
  text: string;
  /** JPEG data URL: the frame with the drawing on it. */
  image?: string;
};

/**
 * A review note kept on the server (face-cam review screen): a moment of a version, a few words, a drawing, maybe the
 * element of the picture it is about. `open` until Antoine marks it resolved; `sentIn` = the version asked with it.
 */
export type ReviewNote = {
  id: string;
  version: number;
  t: number;
  text: string;
  /** The frame with the drawing is stored as a file: GET /api/montage/jobs/:id/notes/:note/image. */
  image?: boolean;
  /** An element picked with « Inspecter » (centre in 0..1 of the picture). */
  target?: { kind: NoteTargetKind; label: string; x: number; y: number };
  status: "open" | "resolved";
  sentIn?: number;
  createdAt: number;
};
export type NoteTargetKind = "caption" | "text" | "stage" | "title" | "broll" | "face" | "end";
export const MAX_REVIEW_NOTES = 80;
/** Notes sent to Claude with one request (the drawings go with them). */
export const MAX_SENT_NOTES = 8;

export type EdlSegment = {
  id: string;
  rush: string;
  in: number;
  out: number;
  text: string;
  kept: boolean;
  reason?: string;
  words?: EdlWord[];
  /** Playback speed of the shot (0.5 to 2; left out: 1). Its length on the timeline is divided by it. */
  speed?: number;
};

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const speedOf = (s: { speed?: number }) => (s.speed && s.speed >= 0.5 && s.speed <= 2 ? s.speed : 1);

export type Edl = {
  format: MontageFormat;
  segments: EdlSegment[];
  title?: { text: string; until: number } | null;
  endCard?: { text: string } | null;
  /** Zooms in timeline seconds. `hold`: a still, tighter frame for the whole span (a reframing), not a move. */
  zooms?: { at: number; dur: number; scale: number; hold?: boolean }[];
  crop?: "face" | "center";
  /** Other hooks Claude proposed. `title.text` is the one used. */
  hooks?: string[];
  captions?: CaptionStyle;
  audio?: AudioSettings;
  /** More formats to render with the final video (same edit, reframed). */
  exports?: MontageFormat[];
  broll?: Broll[];
  /** Texts put on the video by hand (seconds of the edited video). */
  texts?: FreeText[];
  /** Claude adds B-roll where it helps (your shots first, then Pexels). */
  brollAuto?: boolean;
  /** Key moments where the layout changes (seconds of the editor timeline). Worker 0.17.0. */
  stages?: Stage[];
  /** Sound effects (seconds of the editor timeline). Worker 0.17.0. */
  sfx?: Sfx[];
  /** Claude stages key moments and adds sound effects (default on). */
  stageAuto?: boolean;
};

/**
 * A key moment staged differently: `split` = a card on one half, the face cropped on the other; `card` = a full-screen
 * card while the voice goes on; `pip` = a full-screen card with the face in a round badge.
 */
export type StageKind = "split" | "card" | "pip";
export const STAGE_KINDS: StageKind[] = ["split", "card", "pip"];
export const STAGE_LABEL: Record<StageKind, string> = { split: "Écran coupé", card: "Carte plein écran", pip: "Carte + pastille" };
export type StageAnim = "rise" | "slide" | "pop" | "wipe";
export const STAGE_ANIMS: StageAnim[] = ["rise", "slide", "pop", "wipe"];
export const ANIM_LABEL: Record<StageAnim, string> = { rise: "Monte", slide: "Glisse", pop: "Surgit", wipe: "Rideau" };
/** `illustration`: id of a library illustration. `anim` absent: the Mac picks one that differs from the previous card. */
export type Stage = { at: number; dur: number; kind: StageKind; title: string; body?: string; illustration?: string; anim?: StageAnim };
/** `sound`: id of a library sound effect, or `builtin:<name>` (made by the Mac with FFmpeg). */
export type Sfx = { at: number; sound: string; name: string; volume?: number };
export const BUILTIN_SFX = ["whoosh", "swoosh", "pop", "click", "ding", "impact", "riser", "thud"];
export const MAX_STAGES = 12;
export const MAX_SFX = 20;
/** The Mac version that renders key moments and sound effects. */
export const STAGE_WORKER = "0.17.0";
/** Oldest Mac that reads `model`, the voice-over, library music and music composed for a video. */
export const AUDIO_WORKER = "0.20.0";

export const DEFAULT_CAPTIONS: CaptionStyle = { on: true, position: "auto", look: "karaoke", size: "m", emoji: true };
/** A text put on the video by hand: when, where (centre of the text, 0 to 1 of the picture), how big. */
export type FreeText = { id: string; text: string; start: number; end: number; x: number; y: number; size: "s" | "m" | "l" | "xl"; style: "plain" | "band" };
export const MAX_TEXTS = 12;
/** Height of the letters for a picture 1080 wide. Same as the Mac (worker/montage/lib/texts.mjs). */
export const TEXT_SIZE = { s: 44, m: 64, l: 92, xl: 128 } as const;
/** Where the music starts in its file, and its fades (seconds). Left out: from the start, short fades. */
export type MusicCue = { start?: number; fadeIn?: number; fadeOut?: number };
export const MUSIC_FADE = { in: 0.5, out: 1.5, maxIn: 5, maxOut: 8, maxStart: 600 };
/** Engine 2: the fades of the music when the cue leaves them out (a clean start on the beat, a short end). Same values as the Mac (worker/montage/lib/reel/vocab.mjs). */
export const SIG_MUSIC_FADE = { in: 0.02, out: 1.2 } as const;

export const DEFAULT_AUDIO: AudioSettings = { denoise: true, silences: "tight", music: { on: false, volume: 0.15, duck: true } };

/** Animation settings of a reel scene (picked by Claude from a direction, or the standard ones). */
export type ReelFx = {
  enter: "rise" | "type" | "punch" | "slide" | "blur";
  transition: "auto" | "up" | "circle" | "side" | "cut";
  decor: "ring" | "dots" | "bars" | "none";
  accent: string;
  count: boolean;
};
/** Code Claude wrote for a scene. `at`: the place the scene had when a whole scene ("art") was written. */
export type ReelCode = { html: string; css: string; js: string; at?: number };
export type ReelScene = {
  id: string;
  title: string;
  body: string;
  anim?: string;
  /** Seconds on screen chosen in the editing screen; left out, the Mac computes it from the text. */
  seconds?: number;
  /** Taken out of the reel (it stays in the plan, so it can come back). */
  cut?: boolean;
  fx?: ReelFx;
  /** Kept on the server and given to the Mac only: the page gets `custom` instead. */
  layer?: ReelCode;
  art?: ReelCode;
  /** What the page knows of the code: a whole custom scene, or a custom layer behind the text. */
  custom?: "art" | "layer";
  /** Seconds on screen in the rendered video (written by the Mac). */
  dur?: number;
};
/** A version of an animated reel: everything the Mac needs to render it again exactly. */
export type ReelPlan = {
  scenes: ReelScene[];
  look: Look;
  logo?: boolean;
  music: boolean;
  /** Music volume, 0 to 1. */
  volume?: number;
  /** File of the Mac's music folder; left out, the first one. */
  track?: string;
  /** Where the music starts in its file, and its fades. */
  cue?: MusicCue;
  /** Texts put over the reel by hand. */
  texts?: FreeText[];
  pace: "calm" | "normal" | "fast";
  direction?: string;
  /** Length of the rendered video, in seconds. */
  duration?: number;
  /** Continuous video reel (worker 0.15.0). With it, `scenes` is [] and `pace` is the rhythm of the whole video. */
  video?: ReelVideo;
  /** Video reel, engine 2: the sound effects laid on the tempo grid (left out: on). */
  sfx?: boolean;
};

export const REEL_PACE = { calm: 1.25, normal: 1, fast: 0.8 } as const;
/** Seconds a reel scene stays on screen. Same rule as the Mac (worker/montage/lib/motion.mjs). */
export const reelSceneSeconds = (s: { title: string; body: string; anim?: string; seconds?: number }, last: boolean, pace: keyof typeof REEL_PACE = "normal") =>
  s.seconds ? s.seconds : (Math.min(7, Math.max(2.8, 1.9 + 0.058 * (s.title.trim().length + s.body.trim().length))) + (s.anim?.trim() ? 1.5 : 0) + (last ? 1.2 : 0)) * REEL_PACE[pace];

/** The scenes that play, with their place on the timeline. `rendered`: use the lengths the Mac wrote (the video as it is). */
export function reelTimeline(plan: ReelPlan, rendered = false) {
  const kept = plan.scenes.filter((s) => !s.cut);
  let t = 0;
  return kept.map((s, i) => {
    const d = rendered && s.dur ? s.dur : reelSceneSeconds(s, i === kept.length - 1, plan.pace);
    const start = t;
    t += d;
    return { scene: s, index: i, start, end: t };
  });
}

/* ---------- Continuous video reel (worker 0.15.0; engine 2 « Signature »: worker 0.22.0; docs/MONTAGE.md « Reel vidéo continu ») ---------- */

/** Subtitles of a video reel's voice-over: on, and how the words appear (left out: the project's subtitle look). */
export type ReelCaptions = { on: boolean; look?: "karaoke" | "pop" | "simple" };
export const REEL_CAPTION_LOOKS = ["karaoke", "pop", "simple"] as const;
/** Oldest Mac that burns the subtitles of a video reel's voice-over (METRI-18). */
export const CAPTIONS_WORKER = "0.26.0";
/** Oldest Mac program that retouches one passage of a face-cam edit with Claude (action "passage", METRI-10). */
export const PASSAGE_WORKER = "0.26.0";
/** A page's subtitle request, checked: only with a voice-over (there is nothing else to subtitle). */
export function cleanReelCaptions(raw: unknown, voiced: boolean): ReelCaptions | undefined {
  const c = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : undefined;
  if (!voiced || !c || c.on !== true) return undefined;
  const look = REEL_CAPTION_LOOKS.find((l) => l === c.look);
  return { on: true, ...(look ? { look } : {}) };
}
/** Oldest Mac program that makes video reels: a video job carries it as `minWorker`, and only such a Mac can claim it (0.22.0 plays engine 2). */
export const VIDEO_WORKER = "0.22.0";
/**
 * Newest stage engine of the Mac (ReelVideo.engine): 1 « Plateau » (worker 0.15.0), 2 « Signature » (worker 0.22.0, a
 * library of scenes on the tempo grid of the music). New videos are made with it. A plan made by an engine the site does
 * not know is refused, never guessed.
 */
export const VIDEO_ENGINE = 2;
/** The engines the server takes from the Mac (cleanVideo); a page edit keeps the engine of its base. */
export const VIDEO_ENGINES = [1, 2] as const;
// The lists stay one per line, as plain literals: worker/montage/test/reel-vocab.test.mjs reads them with a regex and compares them to lib/reel/vocab.mjs (TS_MIRROR).
/** Layouts of engine 2: the five of engine 1, played again, and the five new scenes of the library. */
export const REEL_LAYOUTS = ["hero", "stack", "number", "list", "cta", "slot", "phone", "cards", "bubbles", "wall"] as const;
/** Layouts of engine 1 (« Plateau »). */
export const REEL_LAYOUTS_V1 = ["hero", "stack", "number", "list", "cta"] as const;
/** Bridges (transitions) of engine 2: the five of engine 1 and five new ones. */
export const REEL_BRIDGES = ["rise", "morph", "carry", "zoom", "cut", "flood", "wipe", "whip", "push", "flip"] as const;
/** Bridges of engine 1. */
export const REEL_BRIDGES_V1 = ["rise", "morph", "carry", "zoom", "cut"] as const;
/** Engine 2: the background of a scene, taken from the look of the project (base, accent, ink, second background). */
export const REEL_SURFACES = ["base", "accent", "ink", "alt"] as const;
/** Engine 2: what the phone shows (layout "phone"). */
export const REEL_SCREENS = ["feed", "app", "chat", "notifs"] as const;
/** Engine 2: frames per music beat of each rhythm at 30 fps (100, 120 and 128.6 BPM); REEL_FPB_RANGE for a chosen music. */
export const REEL_FPB = { calm: 18, normal: 15, fast: 14 } as const;
export const REEL_FPB_RANGE = [12, 20] as const;
export const REEL_ACTORS = ["rest", "dot", "underline", "highlight", "bar", "hidden"] as const;
export const REEL_CAMERAS = ["drift", "push", "still"] as const;
export const REEL_ZONES = ["above", "below", "behind", "full"] as const;
export const REEL_SHAPES = ["orb", "line", "none"] as const;
export const REEL_SOURCES = ["idea", "script", "post"] as const;
export const REEL_TARGETS = [15, 30, 45, 60] as const;
/** request: characters (minRequest to ask); beats: written by Claude; keep: beats left after cuts; seconds: one beat; total: the video; last: floor of the last beat. */
export const REEL_VIDEO = { request: 4000, minRequest: 10, beats: [3, 12], keep: 2, moments: 3, seconds: [1.5, 10], total: [15, 60], last: 2.5 } as const;
/** Reading time multiplier of each rhythm (minimum length of a beat). */
export const READ_PACE = { calm: 1.15, normal: 1, fast: 0.88 } as const;
/** Engine 2: reading time of a scene (reelSigReadSeconds), the words entering one by one on the tempo. */
export const REEL_SIG_READ = { base: 0.8, perWord: 0.2, subWord: 0.15, perItem: 0.25, itemWord: 0.12 } as const;
/** Engine 2: the layouts that show their items (the Mac drops the items of the others). */
export const REEL_SIG_ITEM_LAYOUTS = ["list", "slot", "phone", "cards", "bubbles", "wall"] as const;
/** Longest texts and code of a video plan (characters). The server cuts texts and refuses code beyond them; the Mac checks again. `code`: all moments together. `beat.label`: the button, stamp or brand name of engine 2. */
export const VIDEO_LIMITS = {
  title: 80,
  caption: 2200,
  tools: 40,
  beat: { title: 40, text: 110, sub: 160, items: 4, item: 40, emphasis: 60, label: 24 },
  moment: { brief: 200, html: 12000, css: 8000, js: 12000 },
  code: 60000,
} as const;
/** Characters a layout holds at its starting size (`item`: each item of a list, a phone, cards, bubbles, a slot or a wall). Beyond, the engine shrinks the text down to a floor. */
export const VIDEO_BUDGETS = {
  hero: { text: 60 },
  stack: { text: 90, sub: 160 },
  number: { text: 40, sub: 120 },
  list: { text: 50, item: 40 },
  cta: { text: 50, sub: 60 },
  slot: { text: 30, item: 22 },
  phone: { text: 60, sub: 60, item: 34 },
  cards: { text: 50, sub: 50, item: 40 },
  bubbles: { text: 50, item: 28 },
  wall: { text: 40, item: 22 },
} as const satisfies Record<ReelLayout, { text: number; sub?: number; item?: number }>;
export const VIDEO_BEAT_ID = /^[a-z][a-z0-9-]{0,23}$/;
export const VIDEO_MOMENT_ID = /^[a-z][a-z0-9]{0,11}$/;

export type ReelEngine = (typeof VIDEO_ENGINES)[number];
export type ReelLayout = (typeof REEL_LAYOUTS)[number];
export type ReelBridge = (typeof REEL_BRIDGES)[number];
export type ReelSurface = (typeof REEL_SURFACES)[number];
export type ReelScreen = (typeof REEL_SCREENS)[number];
export type ReelActor = (typeof REEL_ACTORS)[number];
export type ReelCamera = (typeof REEL_CAMERAS)[number];
export type ReelZone = (typeof REEL_ZONES)[number];
export type ReelShape = (typeof REEL_SHAPES)[number];
export type ReelSource = (typeof REEL_SOURCES)[number];

/** A marker of a continuous reel: one idea of the video. `start`/`end` are video seconds written by the Mac. */
export type ReelBeat = {
  /** VIDEO_BEAT_ID, stable across versions. */
  id: string;
  /** Marker name, ≤ 40. */
  title: string;
  /** ≤ 110. */
  text: string;
  /** ≤ 160 (layout "cta": the text of the pill or button; engine 2 "cards": the punchline that follows the stamp). */
  sub?: string;
  /** Layout "list": 2–4 items of ≤ 40. Engine 2: the words of "slot" and "wall", the cards, the bubbles, what the phone shows. */
  items?: string[];
  /** ≤ 60, words copied from `text`. */
  emphasis?: string;
  /** Layout "number": the number counts up. */
  count?: boolean;
  /** Engine 1: REEL_LAYOUTS_V1 only. */
  layout: ReelLayout;
  /** How it is born from the previous beat (ignored on the first one). Engine 1: REEL_BRIDGES_V1 only. */
  bridge: ReelBridge;
  /** Engine 1: the brand shape. Engine 2: how the emphasis is marked. */
  actor: ReelActor;
  camera: ReelCamera;
  /** Engine 2: the background of the scene (left out: "base"). */
  surface?: ReelSurface;
  /** Engine 2, layout "phone": what the phone shows (left out: "app" with items, else "feed"). */
  screen?: ReelScreen;
  /** Engine 2, layout "phone" with screen "app": index in `items` of the choice the finger taps (left out: the button, else the first one). */
  pick?: number;
  /** Engine 2, layouts "phone", "cards" and "cta": the button (or the name of the conversation), the stamp, the brand name. One line, ≤ 24. */
  label?: string;
  /** Wanted length, 1.5–10 s. Read it through reelBeatSeconds. */
  seconds: number;
  /** Set by hand: the length is kept exactly (no reading floor, no scaling). */
  fixed?: boolean;
  /** Removed by hand, kept in the plan. */
  cut?: boolean;
  /** Reserved for METRI-18 (narration), never asked in v1. */
  say?: string;
  start?: number;
  end?: number;
};
/** Bespoke HyperFrames visual written by Claude over 1–3 consecutive beats (any number for zone "behind"). */
export type ReelMoment = {
  /** VIDEO_MOMENT_ID. */
  id: string;
  /** ≤ 200, shown on the page. */
  brief: string;
  /** Beat ids. */
  from: string;
  to: string;
  zone: ReelZone;
  /** Server and Mac only. */
  code?: ReelCode;
  /** Page side: the code exists on the server (false: removed by hand). */
  custom?: boolean;
};
export type ReelVideo = {
  /** 1 « Plateau » (worker 0.15.0), 2 « Signature » (worker 0.22.0). */
  engine: ReelEngine;
  /** ≤ 4000. */
  request: string;
  source: ReelSource;
  /** 15 | 30 | 45 | 60; left out = Auto. */
  target?: number;
  /** ≤ 1000. */
  direction?: string;
  /** ≤ 80. */
  title: string;
  shape: ReelShape;
  /** 3–12 written, ≥ 2 kept. */
  beats: ReelBeat[];
  /** ≤ 3 (engine 2: none, the library scenes are the visuals). */
  moments: ReelMoment[];
  /** ≤ 2200, the post description written with the video. */
  caption?: string;
  /** Engine 2: frames per music beat (an integer of REEL_FPB_RANGE), the tempo grid every cut and sound effect sits on. */
  fpb?: number;
  /** Engine 2: id of the kept beat where the music « drops » (the strong moment of the video). */
  drop?: string;
  /** uint32: the engine's randomness (halo paths…), fixed once the video exists. */
  seed: number;
  tools?: { worker?: string; hyperframes?: string };
  /** Subtitles of the voice-over burnt into the video (METRI-18, worker CAPTIONS_WORKER). */
  captions?: ReelCaptions;
  // Reserved, not read in v1:
  /** METRI-18. */
  voiceOver?: { provider: "elevenlabs" | "google"; voiceId: string };
  /** METRI-27/28. */
  motionStyle?: string;
};

const frames30 = (s: number) => Math.round(s * 30) / 30;
/** Words that take reading time: pieces between spaces (non-breaking ones too) that hold a letter or a digit. */
const readWords = (s?: string) => (s ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Minimum reading time of a beat, before the 1.5–10 s bounds. Same formula as the Mac (worker/montage/lib/reel/score.mjs). */
export function reelReadSeconds(b: Pick<ReelBeat, "text" | "sub" | "items" | "count">, pace: ReelPlan["pace"] = "normal") {
  const items = b.items ?? [];
  const words = readWords(b.text) + readWords(b.sub) + items.reduce((n, x) => n + readWords(x), 0);
  return (0.9 + 0.28 * words + (b.count ? 0.6 : 0) + 0.3 * items.length) * (READ_PACE[pace] ?? 1);
}

/**
 * Engine 2: minimum reading time of a scene, before the 1.5–10 s bounds (REEL_SIG_READ): the words of `text`, of `sub`
 * and of the items read, plus each item read. Only what the scene shows counts: its items on a layout of
 * REEL_SIG_ITEM_LAYOUTS (items left on another layout after a change of layout are not shown), its `sub` where the
 * layout has one (VIDEO_BUDGETS). Items read: all of them, the last one only for slot and cards (the others roll by),
 * none for wall (a backdrop of words); slot, cards and wall add nothing per item. The count of a number is in the
 * scene's own floor on the Mac. Same formula as the Mac (worker/montage/lib/reel/vocab.mjs minSeconds, engine 2).
 */
export function reelSigReadSeconds(b: Pick<ReelBeat, "text" | "sub" | "items" | "layout">, pace: ReelPlan["pace"] = "normal") {
  const layout: string = b.layout;
  const shown = (REEL_SIG_ITEM_LAYOUTS as readonly string[]).includes(layout) ? (b.items ?? []) : [];
  const read = layout === "wall" ? [] : layout === "slot" || layout === "cards" ? shown.slice(-1) : shown;
  const per = layout === "wall" || layout === "slot" || layout === "cards" ? 0 : read.length;
  const budget: { text: number; sub?: number } | undefined = VIDEO_BUDGETS[layout as ReelLayout];
  const sub = budget?.sub ? readWords(b.sub) : 0;
  const R = REEL_SIG_READ;
  return (R.base + R.perWord * readWords(b.text) + R.subWord * sub + R.itemWord * readWords(read.join(" ")) + R.perItem * per) * (READ_PACE[pace] ?? 1);
}

/**
 * Seconds a beat lasts in the video. Same formula as the Mac (worker/montage/lib/reel/vocab.mjs beatSeconds): `seconds`
 * (kept exactly when `fixed`, else at least the reading time), bounded to 1.5–10 s, at least 2.5 s for the last kept
 * beat, rounded to a frame (1/30 s). Engine 2 (`fpb` = frames per music beat, 0 = engine 1): the reading time of
 * reelSigReadSeconds, then the length is put on the tempo grid with reelOnGrid.
 */
export function reelBeatSeconds(b: ReelBeat, last: boolean, pace: ReelPlan["pace"] = "normal", fpb = 0): number {
  const want = Number.isFinite(b.seconds) ? b.seconds : 0;
  const [lo, hi] = REEL_VIDEO.seconds;
  const read = fpb ? reelSigReadSeconds(b, pace) : reelReadSeconds(b, pace);
  let s = Math.min(hi, Math.max(lo, b.fixed ? want : Math.max(want, read)));
  if (last) s = Math.max(s, REEL_VIDEO.last);
  return fpb ? reelOnGrid(frames30(s), fpb, !!b.fixed, last ? REEL_VIDEO.last : lo) : frames30(s);
}

/**
 * Engine 2: a length put on the tempo grid (`fpb` frames per music beat). A length set by hand (`fixed`) goes to the
 * nearest beat, any other to the next one (never under the reading time); always within floor–10 s (`floor`: 1.5 s,
 * 2.5 s for the last kept beat). Same rule as the Mac (worker/montage/lib/reel/vocab.mjs onGrid).
 */
export function reelOnGrid(seconds: number, fpb: number, fixed = false, floor: number = REEL_VIDEO.seconds[0]): number {
  const f = Math.round(seconds * 30);
  const lo = Math.round(Math.max(REEL_VIDEO.seconds[0], floor) * 30);
  const hi = Math.round(REEL_VIDEO.seconds[1] * 30);
  let n = fixed ? Math.round(f / fpb) : Math.ceil(f / fpb - 1e-6);
  if (n * fpb > hi) n = Math.floor(hi / fpb);
  if (n * fpb < lo) n = Math.ceil(lo / fpb);
  return (n * fpb) / 30;
}

/**
 * Frames per music beat of a video: its `fpb` for engine 2 when it is an integer of REEL_FPB_RANGE, else 0 (no grid:
 * engine 1). Same rule as the Mac (worker/montage/lib/reel/score.mjs fpbOf).
 */
export function videoFpb(video?: Pick<ReelVideo, "engine" | "fpb">): number {
  const fpb = video?.fpb;
  return Number(video?.engine) === 2 && typeof fpb === "number" && Number.isInteger(fpb) && fpb >= REEL_FPB_RANGE[0] && fpb <= REEL_FPB_RANGE[1] ? fpb : 0;
}

/** Instant a beat is settled (its text is in place): the storyboard tile and the cover are taken there. */
export const reelSettle = (p: { start: number; end: number }) => p.start + Math.min(1.2, 0.6 * (p.end - p.start));

/**
 * The beats that play, with their place on the timeline: same shape as reelTimeline(), so ReelTimeline shows them
 * unchanged (scene.title = marker name, scene.body = text, custom "art" when a moment covers the beat).
 * `rendered`: the times the Mac wrote (the video as it is), when every kept beat has them; otherwise laid end to end,
 * exactly as the Mac's timeScore (worker/montage/lib/reel/score.mjs: reelBeatSeconds with the tempo grid of videoFpb).
 */
export function videoTimeline(plan: ReelPlan, rendered = false): { scene: ReelScene; index: number; start: number; end: number }[] {
  const video = plan.video;
  if (!video) return [];
  const fpb = videoFpb(video);
  const kept = video.beats.filter((b) => !b.cut);
  const covered = new Set<string>();
  for (const m of video.moments ?? []) {
    if (!(m.custom ?? !!m.code)) continue;
    const a = video.beats.findIndex((b) => b.id === m.from);
    const z = video.beats.findIndex((b) => b.id === m.to);
    if (a >= 0 && z >= a) for (const b of video.beats.slice(a, z + 1)) covered.add(b.id);
  }
  const asRendered = rendered && kept.every((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && (b.end as number) > (b.start as number));
  let t = 0;
  return kept.map((b, index) => {
    const start = asRendered ? (b.start as number) : t;
    const end = asRendered ? (b.end as number) : frames30(t + reelBeatSeconds(b, index === kept.length - 1, plan.pace, fpb));
    t = end;
    const scene: ReelScene = { id: b.id, title: b.title, body: b.text, seconds: b.seconds, ...(covered.has(b.id) ? { custom: "art" as const } : {}), ...(asRendered ? { dur: end - start } : {}) };
    return { scene, index, start, end };
  });
}

export type MontageVersion = {
  n: number;
  edl: Edl;
  /** kind "motion": the plan of the reel. `edl` is then empty. */
  reel?: ReelPlan;
  notes?: string;
  /** True once the preview video is on the server. */
  preview: boolean;
  by: "claude" | "edit";
  createdAt: string;
};

export type JobStatus = "queued" | "working" | "review" | "rendering" | "done" | "failed" | "cancelled";
export type JobAction = null | "propose" | "preview" | "final" | "script" | "caption" | "cover" | "post" | "motion" | "broll" | "passage" | "brand" | "plan" | "month" | "asset" | "style";

/** Oldest Mac program that makes illustrations and sound effects (kind "asset"). */
export const ASSET_WORKER = "0.16.0";
export const MAX_ASSET_PROMPT = 600;
export const MAX_ASSET_COUNT = 4;

/** Oldest Mac program that writes style rules and copies a creator's style (kind "style"). */
export const STYLE_WORKER = "0.21.0";
export const MAX_STYLE_REFS = 3;
export const MAX_RULES = 6;

/**
 * kind "style". `rules`: Claude turns the review notes Antoine resolved into rules for the notes of the style
 * (he picks which to add). `copy`: the Mac fetches up to 3 reels (links read with yt-dlp, or videos of the Médias
 * library), measures them (shots, sound, words per minute, frames) and Claude writes a new style from them.
 */
export type StyleTask = {
  mode: "rules" | "copy";
  /** The style the rules are for, or that the copy starts from. */
  styleId: string;
  /** rules: the montage the notes come from, and the notes (text, element, version). */
  from?: string;
  notes?: string[];
  /** The notes the style already has (rules already there are not proposed again). */
  current?: string;
  /** copy: the name of the new style, the reels. */
  name?: string;
  refs?: { url?: string; mediaId?: string; title?: string }[];
  result?: {
    rules?: string[];
    /** copy: the style made, what Claude saw, its notes. */
    styleId?: string;
    summary?: string;
    notes?: string;
    accent?: string;
    /** copy: the Google font Claude matched to the creator's subtitles. */
    font?: string;
  };
};

/** What Claude is asked to make for a library, and what it made. */
export type AssetRequest = {
  kind: "illustration" | "sfx";
  /** What Antoine wants, e.g. "un robot tech", "un whoosh court". */
  prompt: string;
  count: number;
  /** Styles the new items go to ("<projectId>:<styleId>"). */
  styles: string[];
  /** The colors of the style (illustrations are drawn with them) and its name. */
  palette?: string[];
  style?: string;
  /** Ids of the library items made. */
  result?: string[];
};

/** What the Mac needs to write a post description, and what it wrote. */
export type CaptionRequest = {
  networks: string[];
  accounts: { network: string; handle: string }[];
  project?: string;
  /** What the user already typed: a draft or instructions. */
  draft?: string;
  mediaId?: string;
  youtube: boolean;
  result?: { caption: string; youtubeTitle?: string };
  /** A post waiting for validation whose caption this rewrites (request `noteId` of its review): the server applies the result. */
  postId?: string;
  noteId?: string;
};

/** A post asked from Claude in the Studio: the texts of each slide, and the description. */
export type PostRequest = {
  idea: string;
  /** How many slides Claude writes: 1 for a single image, up to 10 for a carousel. */
  slides: number;
  networks: string[];
  accounts: { network: string; handle: string }[];
  project?: string;
  /** The slides are the scenes of an animated reel: shorter texts, written to be watched. */
  reel?: boolean;
  result?: { caption: string; slides: { title: string; body: string }[] };
};

export const MAX_SCENES = 8;
/** Length of the animation direction of a reel. */
export const MAX_DIRECTION = 1000;

/** kind "motion": an animated reel (9:16, no rush) made of text scenes in the look of the project. */
export type MotionRequest = {
  /** `anim`: a free motion design instruction for the scene; Claude writes that scene's animation (worker 0.7.0). */
  scenes: { title: string; body: string; anim?: string }[];
  /** The look of the scenes. The logo is not stored here: the Mac gets the project's logo when it takes the job. */
  look: Look;
  /** Show the logo saved in the project's profile (false when the editor shows none). */
  logo?: boolean;
  /** A track of the Mac's music folder under the scenes (none when the folder is empty). */
  music: boolean;
  /** What Antoine asks of the animations: Claude picks them per scene and writes HyperFrames layers (worker 0.8.0). */
  direction?: string;
  /** Speed of the whole reel; left out, Claude chooses when there is a direction, else normal. */
  pace?: "calm" | "normal" | "fast";
  project?: string;
  /** "video": a continuous video written by Claude from `request` (worker 0.15.0, `scenes` is []). Left out = "scenes" (legacy). */
  mode?: "scenes" | "video";
  /** Video only: what Antoine asks (REEL_VIDEO.minRequest to REEL_VIDEO.request characters). */
  request?: string;
  /** Video only: an idea (Claude writes the texts), a script (kept word for word, cut into beats) or a published post. */
  source?: ReelSource;
  /** Video only: wanted length (REEL_TARGETS); left out = Auto. */
  seconds?: number;
  /** Video only: a file of the Mac's music folder, a library music ("lib:<id>") or "gen" (composed for the video); left out, the Mac picks. */
  track?: string;
  /** Video only: a voice-over read by ElevenLabs or Google; Claude writes the line said on each beat. */
  voice?: { provider: "elevenlabs" | "google"; voiceId: string; name?: string };
  /** Video only, with a voice-over: subtitles of the lines said, in the project's subtitle style (METRI-18, worker CAPTIONS_WORKER). */
  captions?: ReelCaptions;
  /** Video only, engine 2: false = no sound effects on the tempo grid (the Mac copies it into ReelPlan.sfx); left out = on. */
  sfx?: boolean;
};

/** Phases of a video job, in order. "review" is left out of `phases` when Claude does not need to look at the frames. */
export type JobPhase = "write" | "check" | "review" | "render" | "finish" | "upload";
export const JOB_PHASES: JobPhase[] = ["write", "check", "review", "render", "finish", "upload"];
/** The live state of a claimed job. Times are server times (ISO); queue() and release() clear it. */
export type JobRun = {
  /** Set by claimJob (any worker), so the elapsed time is always known. */
  startedAt: string;
  /** Version of the worker that took it. */
  by?: string;
  /** Which machine runs it (left out = the Mac). */
  on?: "cloud";
  /** Last PATCH from the worker. */
  beatAt: string;
  phase?: JobPhase;
  /** Planned phases (edit: check, render, finish, upload). */
  phases?: JobPhase[];
  /** When the current phase began. */
  phaseAt?: string;
  /** When the Mac expects to finish. */
  etaAt?: string;
  /** Rendered frames [i, n]. */
  frames?: [number, number];
  /** Known after the write phase. */
  beats?: { id: string; title: string; start: number; end: number }[];
  /** Storyboard sprite (one tile per beat), read with GET /api/montage/jobs/:id/board?v=<v>. */
  board?: { v: number; n: number; frames: { id: string; t: number }[] };
  /** Actual seconds of the finished phases. */
  done?: { phase: JobPhase; s: number }[];
};
/** What the Mac learned about its own speed (sent with each claim): ms per rendered frame, seconds Claude takes to write a video. */
export type WorkerSpeed = { frameMs?: number; writeS?: number };
/**
 * Storyboard sprite of a video job (POST /api/montage/jobs/:id/board): a JPEG data URL of at most `chars` characters
 * (`bytes` once decoded), one `tile` (w × h px) per beat side by side, `frames` tiles at most.
 */
export const VIDEO_BOARD = { chars: 800_000, bytes: 600 * 1024, frames: 12, tile: [180, 320] } as const;

export type MontageJob = {
  id: string;
  kind: "montage" | "script" | "caption" | "cover" | "post" | "motion" | "brand" | "plan" | "asset" | "style";
  title: string;
  projectId?: string;
  status: JobStatus;
  action: JobAction;
  /** Cloud claims of the current request: after CLOUD_TRIES without an end, only the Mac takes it. */
  cloudTries?: number;
  /** Page only (never stored): the cloud worker may take this job. */
  cloudOk?: boolean;
  step?: string;
  progress?: number;
  error?: string;
  brief: { format: MontageFormat; seconds?: number; instructions?: string; hook?: string; cta?: string };
  script?: string;
  caption?: CaptionRequest;
  /** kind "post": a whole post written by Claude from an idea (slide texts and the description). */
  post?: PostRequest;
  /** What the workers' runs cost: Claude, voice-over, music, machine time (METRI-70, worker 0.25.0). */
  usage?: JobUsage;
  /** « Refaire en… » of a post waiting for validation (post or video reel job): the result becomes the post's new version. */
  forPost?: string;
  motion?: MotionRequest;
  /** kind "brand": a strategy or a charte that Claude reads for a project (worker 0.14.0). */
  brand?: BrandRequest;
  /** kind "plan": posts Claude proposes for a period from the strategy (worker 0.14.0). */
  plan?: PlanRequest;
  /** kind "plan", action "month": the plan of a month (METRI-75, worker 0.29.0). */
  month?: MonthRequest;
  /** kind "asset": illustrations or sound effects Claude makes for the libraries (worker 0.16.0). */
  asset?: AssetRequest;
  /** kind "style": rules for a style drawn from resolved review notes, or a style copied from a creator's reels (worker 0.18.0). */
  styleTask?: StyleTask;
  /** What the Mac has to say about the finished video (a reel that fell back to the standard animations). */
  notes?: string;
  /** kind "cover": the video whose feed cover the Mac makes, then PUTs to /api/media/:id/cover. */
  cover?: { mediaId: string; project?: string; instructions?: string };
  rushIds: string[];
  feedback?: string;
  /** Drawings sent with the last request to Claude. */
  marks?: MontageMark[];
  /** kind "motion": the passage of the video (seconds) the last request is about, and the version it starts from. */
  range?: [number, number];
  base?: number;
  /** Face-cam edit: B-roll asked to Claude for one passage (timeline seconds) of the last version (action "broll", worker 0.13.0). */
  brollAsk?: { range: [number, number]; note?: string };
  /** Face-cam edit: Claude changes only this passage (timeline seconds) of the last version, as asked in `note` (action "passage", worker PASSAGE_WORKER). */
  passageAsk?: { range: [number, number]; note: string };
  /** One of the project's other styles the job is made with (left out: the default style). */
  styleId?: string;
  /** Voice of the project (style profile): Claude writes with it. Copied when the job was made; refreshed for edits and covers when the Mac takes the job. */
  voice?: { tone?: string; skill?: string; examples?: string[]; images?: string[]; strategy?: string };
  /** Colors and font of the project (style profile) for the video overlays: added when the Mac takes the job. */
  theme?: { accent: string; ink: string; dark?: string; text?: string; font?: string; googleFont?: string; fontStretch?: string };
  /** Subtitle style of the project, copied when the job was made. */
  style?: CaptionStyle;
  versions: MontageVersion[];
  approved?: number;
  mediaId?: string;
  createdAt: string;
  updatedAt: string;
  /** Oldest worker that may claim the job (VIDEO_WORKER for video jobs); left out = any worker. */
  minWorker?: string;
  /** The Claude model the Mac uses for this job (`claude --model`); left out, the one of Réglages, else the Mac's. */
  model?: string;
  /** How hard Claude thinks for this job (`claude --effort`, worker 0.20.0); left out, the one of Réglages. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Video: the next "motion" action writes a new video from the request instead of retouching a version. */
  regen?: boolean;
  run?: JobRun;
  /** GET responses only, never stored: jobs with an action created before this one. */
  ahead?: number;
};

/** A continuous video reel (new request or versions with a video plan), as opposed to a reel made of scenes. */
export const isVideoJob = (j: MontageJob) => j.kind === "motion" && (j.motion?.mode === "video" || j.versions.some((v) => !!v.reel?.video));

export const FORMATS: { value: MontageFormat; label: string; hint: string }[] = [
  { value: "9:16", label: "9:16", hint: "Reel, TikTok, Short" },
  { value: "4:5", label: "4:5", hint: "Feed Instagram, LinkedIn" },
  { value: "1:1", label: "1:1", hint: "Carré" },
  { value: "16:9", label: "16:9", hint: "YouTube" },
];

/**
 * Rush spans that do not reach the video: cut words, and the part of the pauses between words
 * that the silence setting removes (tight: pauses over 0.3 s keep 0.15 s; cut: pauses over 0.15 s keep 0.04 s).
 * Same rule as the Mac worker (worker/montage/lib/edl.mjs, minus its ffmpeg silence detection), so the timeline matches the preview.
 */
export function removedSpans(s: EdlSegment, silences: AudioSettings["silences"] = "keep"): [number, number][] {
  const spans: [number, number][] = [];
  const ws = (s.words ?? []).filter((w) => w.t1 > s.in && w.t0 < s.out);
  for (const w of ws) if (w.cut) spans.push([Math.max(w.t0, s.in), Math.min(w.t1, s.out)]);
  const live = ws.filter((w) => !w.cut);
  if (silences !== "keep" && live.length) {
    const keep = silences === "tight" ? 0.15 : 0.04;
    const min = silences === "tight" ? 0.3 : 0.15;
    const gaps: [number, number][] = [];
    let prev = s.in;
    for (const w of live) {
      if (w.t0 > prev) gaps.push([prev, w.t0]);
      prev = Math.max(prev, w.t1);
    }
    if (s.out > prev) gaps.push([prev, s.out]);
    for (const [a, b] of gaps) {
      if (b - a <= min) continue;
      const head = a <= s.in + 1e-3;
      const tail = b >= s.out - 1e-3;
      const ra = head ? a : tail ? a + keep : a + keep / 2;
      const rb = tail ? b : head ? b - keep : b - keep / 2;
      if (rb - ra > 0.02) spans.push([ra, rb]);
    }
  }
  spans.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const sp of spans) {
    const last = merged.at(-1);
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]);
    else if (sp[1] > sp[0]) merged.push([...sp]);
  }
  return merged;
}

const goneBefore = (gone: [number, number][], r: number) => gone.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, r) - a), 0);

type Placed = EdlSegment & { start: number; end: number; gone: [number, number][] };

/** Segments kept, in order, with their position on the output timeline. */
export function timeline(edl: Edl): Placed[] {
  let t = 0;
  const silences = (edl.audio ?? DEFAULT_AUDIO).silences;
  return edl.segments
    .filter((s) => s.kept)
    .map((s) => {
      const gone = removedSpans(s, silences);
      const start = t;
      t += Math.max(0, s.out - s.in - goneBefore(gone, s.out)) / speedOf(s);
      return { ...s, start, end: t, gone };
    });
}

/** Timeline second of a rush second inside a placed segment. */
export function toTimeline(s: Placed, rushT: number) {
  const r = Math.min(Math.max(rushT, s.in), s.out);
  return s.start + (r - s.in - goneBefore(s.gone, r)) / speedOf(s);
}

/** Characters per subtitle line by format, at size M. Same as the Mac (worker config captionsMaxChars). */
export const CAPTION_CHARS: Record<MontageFormat, number> = { "9:16": 18, "4:5": 22, "1:1": 22, "16:9": 38 };
const CAPTION_SIZE = { s: 0.8, m: 1, l: 1.2 } as const;

type LiveWord = { i: number; w: string; s: number; e: number; brk?: boolean; glue?: boolean };
const linesOf = (ws: LiveWord[], maxc: number) => {
  let n = 0;
  let cur: LiveWord[] = [];
  for (const w of ws) {
    if (cur.length && [...cur, w].map((x) => x.w).join(" ").length > maxc) {
      n++;
      cur = [];
    }
    cur.push(w);
  }
  return n + (cur.length ? 1 : 0);
};

/**
 * Subtitle blocks exactly as the Mac cuts them (worker/montage/lib/hf.mjs chunksOf): two lines at most, cut on
 * punctuation, pauses over 0.35 s and shots, plus the limits set by hand (`brk`: a block starts here, `glue`: no cut
 * before this word, up to three lines). Times are timeline seconds; `from` and `to` index the words of the shot.
 */
export function captionBlocks(edl: Edl, style?: CaptionStyle) {
  const maxc = Math.round(CAPTION_CHARS[edl.format] / (CAPTION_SIZE[(style ?? edl.captions ?? DEFAULT_CAPTIONS).size] ?? 1));
  const out: { seg: number; from: number; to: number; start: number; end: number }[] = [];
  for (const s of timeline(edl)) {
    const seg = edl.segments.findIndex((x) => x.id === s.id);
    // Words that are not shown (cut, outside the shot, too short to render) hand their block start to the next word,
    // as the Mac does (worker/montage/lib/edl.mjs outputWords).
    const live: LiveWord[] = [];
    let carry = false;
    (s.words ?? []).forEach((w, i) => {
      const ms = (t: number) => Math.round(toTimeline(s, t) * 1000) / 1000;
      const gone = w.cut || w.t1 <= s.in || w.t0 >= s.out || ms(Math.min(w.t1, s.out)) - ms(Math.max(w.t0, s.in)) < 0.02;
      if (gone) {
        carry ||= !!w.brk;
        return;
      }
      live.push({ i, w: w.w, s: toTimeline(s, w.t0), e: toTimeline(s, w.t1), brk: w.brk || carry || undefined, glue: carry ? undefined : w.glue });
      carry = false;
    });
    const chunks: LiveWord[][] = [];
    let cur: LiveWord[] = [];
    for (const w of live) {
      if (cur.length) {
        const p = cur[cur.length - 1];
        const auto = linesOf([...cur, w], maxc) > 2 || w.s - p.e > 0.35 || (/[.?!,]$/.test(p.w) && cur.map((x) => x.w).join(" ").length >= 8);
        if (w.brk || (w.glue ? linesOf([...cur, w], maxc) > 3 : auto)) {
          chunks.push(cur);
          cur = [];
        }
      }
      cur.push(w);
    }
    if (cur.length) chunks.push(cur);
    // A single word left alone after a short pause joins the block before, unless a limit was set by hand.
    for (let k = 1; k < chunks.length; ) {
      const a = chunks[k - 1];
      const b = chunks[k];
      if (b.length === 1 && !b[0].brk && b[0].s - a[a.length - 1].e < 0.35 && linesOf([...a, ...b], maxc) <= 2) {
        a.push(...chunks.splice(k, 1)[0]);
        continue;
      }
      k++;
    }
    for (const c of chunks) out.push({ seg, from: c[0].i, to: c[c.length - 1].i, start: c[0].s, end: c[c.length - 1].e });
  }
  return out;
}

export const edlDuration = (edl: Edl) => timeline(edl).at(-1)?.end ?? 0;

/** Rush second of a timeline second inside a placed segment (inverse of toTimeline). */
export function toRush(s: Placed, t: number) {
  let r = s.in + Math.max(0, t - s.start) * speedOf(s);
  for (const [a, b] of s.gone) if (a <= r) r += Math.min(b, s.out) - a;
  return Math.min(r, s.out);
}

const joinWords = (ws?: EdlWord[]) => (ws ?? []).map((w) => w.w).join(" ");

/** Splits the kept segment under timeline second `t` in two. Null if `t` is too close to an edge. */
export function splitAt(edl: Edl, t: number): Edl | null {
  const placed = timeline(edl).find((s) => t > s.start + 0.15 && t < s.end - 0.15);
  if (!placed) return null;
  const at = toRush(placed, t);
  const next = structuredClone(edl);
  const i = next.segments.findIndex((s) => s.id === placed.id);
  const s = next.segments[i];
  const wa = s.words?.filter((w) => w.t0 < at);
  const wb = s.words?.filter((w) => w.t0 >= at);
  const a: EdlSegment = { ...s, out: at, words: wa, text: wa?.length ? joinWords(wa) : s.text };
  const b: EdlSegment = { ...s, id: `${s.id}-${Math.random().toString(36).slice(2, 6)}`, in: at, words: wb, text: wb?.length ? joinWords(wb) : "" };
  next.segments.splice(i, 1, a, b);
  return next;
}

/** Puts the kept segments in a new order. Cut segments keep their place in the list. */
export function reorderKept(edl: Edl, ids: string[]): Edl {
  const next = structuredClone(edl);
  const slots = next.segments.map((s, i) => (s.kept ? i : -1)).filter((i) => i >= 0);
  const byId = new Map(next.segments.map((s) => [s.id, s]));
  const segs = [...next.segments];
  ids.forEach((id, k) => (segs[slots[k]] = byId.get(id)!));
  next.segments = segs;
  return next;
}

/** Fillers that can be cut word by word. */
export const FILLER = /^(e+u+h+|h+e+u+h*|h+u+m+|h+m+|bah|ben)[.,!?…]*$/i;

/* ---------- Subtitles edited on the timeline ---------- */

export type CaptionBlock = ReturnType<typeof captionBlocks>[number];

const liveIn = (s: EdlSegment, from: number, to: number) => (s.words ?? []).map((w, i) => ({ w, i })).filter((x) => x.i >= from && x.i <= to && !x.w.cut);
const retext = (s: EdlSegment) => (s.text = (s.words ?? []).filter((w) => !w.cut && w.w).map((w) => w.w).join(" "));

/**
 * Pins the blocks of shot `seg` as they are shown now (each block's first word starts a block, the others stay with the
 * previous word), so that a hand change to one block never makes the blocks after it flow again.
 */
function freeze(edl: Edl, seg: number, style?: CaptionStyle) {
  const words = edl.segments[seg]?.words;
  if (!words) return;
  for (const b of captionBlocks(edl, style).filter((x) => x.seg === seg))
    for (const x of liveIn(edl.segments[seg], b.from, b.to)) {
      delete x.w.brk;
      delete x.w.glue;
      if (x.i === b.from) x.w.brk = true;
      else x.w.glue = true;
    }
}

/**
 * New text for a subtitle block. Same number of words: each word keeps its timing, colour and emoji. Otherwise the new
 * words share the time of the block in proportion to their length. Only the subtitles change, never the sound.
 */
export function retextBlock(edl: Edl, b: CaptionBlock, text: string, style?: CaptionStyle): Edl {
  const tokens = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).slice(0, 60);
  const next = structuredClone(edl);
  freeze(next, b.seg, style);
  const s = next.segments[b.seg];
  const live = liveIn(s, b.from, b.to);
  if (!s.words || !live.length || !tokens.length) return edl;
  if (tokens.length === live.length) live.forEach((x, k) => (s.words![x.i].w = tokens[k].slice(0, 80)));
  else {
    // The new words take the speech of the old ones, never the pauses between them: the silences removed from the
    // shot (audio.silences) stay the same, so the sound and the timeline do not move.
    const runs: { t0: number; t1: number }[] = [];
    for (const x of live) {
      const r = runs[runs.length - 1];
      if (r && x.w.t0 - r.t1 <= 0.04) r.t1 = Math.max(r.t1, x.w.t1);
      else runs.push({ t0: x.w.t0, t1: x.w.t1 });
    }
    // Tokens per run: one each, the rest in proportion to the length of the run. A run left without a token keeps
    // its time as an empty word (nothing shows).
    const count = runs.map(() => 0);
    const spare = Math.max(0, tokens.length - runs.length);
    const speech = runs.reduce((n, r) => n + (r.t1 - r.t0), 0) || 1;
    runs.forEach((r, k) => (count[k] = k < tokens.length ? 1 + Math.floor((spare * (r.t1 - r.t0)) / speech) : 0));
    for (let left = tokens.length - count.reduce((n, c) => n + c, 0), k = 0; left > 0; k = (k + 1) % runs.length, left--) count[k]++;
    const words: EdlWord[] = [];
    let next0 = 0;
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    runs.forEach((r, k) => {
      let mine = tokens.slice(next0, next0 + count[k]);
      next0 += count[k];
      // A word needs time to be read (and the Mac drops words under 20 ms): too many for this run share a word.
      const fit = Math.max(1, Math.floor((r.t1 - r.t0) / 0.08));
      if (mine.length > fit) {
        const per = Math.ceil(mine.length / fit);
        mine = Array.from({ length: Math.ceil(mine.length / per) }, (_, j) => mine.slice(j * per, j * per + per).join(" "));
      }
      if (!mine.length) return void words.push({ t0: r.t0, t1: r.t1, w: "", glue: true });
      const total = mine.reduce((n, t) => n + t.length + 1, 0);
      let at = r.t0;
      for (const t of mine) {
        const d = ((r.t1 - r.t0) * (t.length + 1)) / total;
        words.push({ t0: ms(at), t1: ms(at + d), w: t.slice(0, 80), glue: true });
        at += d;
      }
    });
    words[0].t0 = runs[0].t0;
    delete words[0].glue;
    words[0].brk = true;
    const t0 = live[0].w.t0;
    const drop = new Set(live.map((x) => x.i));
    const rest = s.words.filter((_, i) => !drop.has(i));
    rest.splice(rest.filter((w) => w.t0 < t0).length, 0, ...words);
    s.words = rest;
  }
  retext(s);
  return next;
}

/** A new block starts at word `i` of shot `seg`. */
export function splitBlock(edl: Edl, seg: number, i: number, style?: CaptionStyle): Edl {
  const next = structuredClone(edl);
  freeze(next, seg, style);
  const w = next.segments[seg]?.words?.[i];
  if (!w) return edl;
  w.brk = true;
  delete w.glue;
  return next;
}

/** Block `b` and the block right after it (same shot) become one. */
export function mergeBlocks(edl: Edl, a: CaptionBlock, b: CaptionBlock, style?: CaptionStyle): Edl {
  if (a.seg !== b.seg) return edl;
  const next = structuredClone(edl);
  freeze(next, a.seg, style);
  for (const x of liveIn(next.segments[a.seg], a.from + 1, b.to)) {
    delete x.w.brk;
    x.w.glue = true;
  }
  return next;
}

/** Moves the limit between two blocks of the same shot: the second one now starts at word `first`. */
export function moveBlockLimit(edl: Edl, a: CaptionBlock, b: CaptionBlock, first: number, style?: CaptionStyle): Edl {
  if (a.seg !== b.seg || first <= a.from || first > b.to) return edl;
  const next = structuredClone(edl);
  freeze(next, a.seg, style);
  for (const x of liveIn(next.segments[a.seg], a.from + 1, b.to)) {
    delete x.w.brk;
    delete x.w.glue;
    if (x.i === first) x.w.brk = true;
    else x.w.glue = true;
  }
  return next;
}

const takeWords = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );

/** Other takes of what shot `id` says, among the shots left out of the edit: the closest wording first. */
export function otherTakes(edl: Edl, id: string, max = 6) {
  const s = edl.segments.find((x) => x.id === id);
  if (!s) return [];
  const a = takeWords(s.text);
  return edl.segments
    .filter((x) => !x.kept && x.id !== id && x.out - x.in >= 0.3)
    .map((x) => {
      const b = takeWords(x.text);
      const common = [...a].filter((w) => b.has(w)).length;
      return { seg: x, score: a.size + b.size ? common / Math.max(1, Math.min(a.size, b.size)) : 0 };
    })
    .filter((x) => x.score >= 0.4)
    .sort((p, q) => q.score - p.score)
    .slice(0, max)
    .map((x) => x.seg);
}

/** Puts take `other` (a shot left out) in place of shot `id`, which is left out in its turn. Speed goes with the place. */
export function swapTake(edl: Edl, id: string, other: string): Edl {
  const next = structuredClone(edl);
  const cur = next.segments.find((x) => x.id === id);
  const alt = next.segments.find((x) => x.id === other);
  if (!cur || !alt || !cur.kept || alt.kept) return edl;
  next.segments = next.segments.filter((x) => x !== alt);
  next.segments.splice(next.segments.indexOf(cur), 0, alt);
  alt.kept = true;
  delete alt.reason;
  if (cur.speed) alt.speed = cur.speed;
  else delete alt.speed;
  cur.kept = false;
  cur.reason = "autre prise";
  delete cur.speed;
  return next;
}
