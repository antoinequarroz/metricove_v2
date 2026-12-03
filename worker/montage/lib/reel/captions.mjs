// Sous-titres de la voix off du reel vidéo (METRI-18, worker 0.26.0).
// Les mots sont ceux de la phrase `say` de chaque temps fort (le texte exact que la voix lit, jamais une transcription),
// posés sur la durée où la voix parle vraiment : la phrase part VOICE_LEAD après le début du temps fort, accélérée comme
// au mixage (voicePlace), et ses silences de début et de fin sont mesurés (silencedetect). Le rendu reprend la surcouche
// des montages face cam (hf.mjs) : police, couleurs, look et taille des sous-titres du style du projet, en bas, dans la
// bande réservée aux sous-titres (CAPS_BAND), sans ombre de fond. Une panne laisse la vidéo sans sous-titres, avec une note.
import { join } from "node:path";
import { rmSync } from "node:fs";
import { run, ensureDir, log, themeFor } from "../util.mjs";
import { withFont } from "../fonts.mjs";
import { overlayPage, renderOverlay } from "../hf.mjs";
import { voicePlace } from "./narration.mjs";

export const CAPTION_LOOKS = ["karaoke", "pop", "simple"];

/** Les sous-titres demandés pour la vidéo : { on: true, look? } ou null. */
export function captionsOfVideo(video) {
  const c = video?.captions;
  if (!c || c.on !== true) return null;
  return { on: true, ...(CAPTION_LOOKS.includes(c.look) ? { look: c.look } : {}) };
}

/** Les sous-titres demandés par la page (job.motion.captions), seulement avec une voix off. */
export function captionsOfJob(job, voice) {
  return voice ? captionsOfVideo(job?.motion) : null;
}

/** Poids d'un mot dans le temps de la phrase : ses lettres, plus une pause après une virgule ou un point. */
const weight = (w) => Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, "").length) + 1 + (/[,;:]$/.test(w) ? 2 : /[.!?…]$/.test(w) ? 3 : 0);

/**
 * Mots d'une phrase répartis sur [s, e] selon leur poids. Renvoie [{ w, s, e, seg }].
 */
export function spreadWords(text, s, e, seg) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || !(e > s)) return [];
  const total = words.reduce((n, w) => n + weight(w), 0);
  let t = s;
  return words.map((w) => {
    const d = ((e - s) * weight(w)) / total;
    const x = { w, s: Math.round(t * 1000) / 1000, e: Math.round((t + d) * 1000) / 1000, seg };
    t += d;
    return x;
  });
}

/**
 * Silences de début et de fin d'un fichier de voix (secondes) : { head, tail }. 0 et 0 si ffmpeg ne dit rien.
 */
export async function speechSpan(file, dur, signal) {
  try {
    const out = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "silencedetect=n=-38dB:d=0.08", "-f", "null", "-"], { timeoutMs: 30_000, signal, stderr: true });
    return spanOf(String(out), dur);
  } catch (e) {
    if (signal?.aborted) throw e;
    return { head: 0, tail: 0 };
  }
}

/** Lit la sortie de silencedetect : le silence qui part de 0 et celui qui va jusqu'à la fin. */
export function spanOf(text, dur) {
  const starts = [...text.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  let head = 0, tail = 0;
  if (starts.length && starts[0] <= 0.02 && ends.length) head = ends[0];
  // Le dernier silence sans fin (ou qui finit avec le fichier) est la queue.
  const last = starts[starts.length - 1];
  if (starts.length && (ends.length < starts.length || Math.abs(ends[ends.length - 1] - dur) < 0.05) && last > head) tail = Math.max(0, dur - last);
  // Jamais plus de la moitié de la phrase prise par les silences (une mesure ratée garde la phrase entière).
  if (head + tail > dur * 0.5) return { head: 0, tail: 0 };
  return { head, tail };
}

/**
 * Les mots des sous-titres, en secondes de la vidéo : un segment par temps fort lu. `spans` : Map(id → { head, tail })
 * (silences de la voix, facultatif).
 */
export function captionWords(video, clips, marks, spans = new Map()) {
  const say = new Map((video?.beats || []).filter((b) => !b.cut && b.say).map((b) => [b.id, b.say]));
  const words = [];
  (marks || []).forEach((m, i) => {
    const c = clips?.get(m.id);
    const text = say.get(m.id);
    if (!c || !text) return;
    const p = voicePlace(m, c);
    const sp = spans.get(m.id) || { head: 0, tail: 0 };
    // Temps de la phrase dans la vidéo : atempo divise les durées, atrim coupe à la place laissée.
    const s = p.start + sp.head / p.tempo;
    const e = Math.min(p.start + p.room, p.start + (c.dur - sp.tail) / p.tempo);
    words.push(...spreadWords(text, s, e, i));
  });
  return words;
}

/** Le thème et le réglage des sous-titres : ceux du style du projet (job.theme, job.style), le look demandé par-dessus. */
export function captionSettings(cfg, job, video) {
  const want = captionsOfVideo(video) || {};
  const style = job?.style && typeof job.style === "object" ? job.style : {};
  const accent = /^#[0-9a-f]{6}$/i.test(job?.motion?.look?.accent || "") ? job.motion.look.accent : undefined;
  return {
    theme: themeFor(cfg, job || {}),
    captions: {
      on: true,
      look: want.look || (CAPTION_LOOKS.includes(style.look) ? style.look : "karaoke"),
      size: ["s", "m", "l"].includes(style.size) ? style.size : "m",
      highlight: /^#[0-9a-f]{6}$/i.test(style.highlight || "") ? style.highlight : accent,
      // Toujours en bas (la bande CAPS_BAND est gardée libre par la page), sans emoji ni ombre de fond.
      position: "bottom",
      emoji: false,
      shade: false,
    },
  };
}

/**
 * Pose les sous-titres sur la vidéo muette. Renvoie le chemin de la vidéo sous-titrée, ou `src` (avec une note) quand
 * il n'y a rien à poser ou que le rendu échoue.
 */
export async function burnCaptions(cfg, { job, video, clips, marks, duration, src, dir, signal, notes = [], io = { renderOverlay, run } }) {
  if (!captionsOfVideo(video) || !clips?.size) return src;
  try {
    const spans = new Map();
    for (const m of marks || []) {
      const c = clips.get(m.id);
      if (c) spans.set(m.id, await speechSpan(c.file, c.dur, signal));
    }
    const words = captionWords(video, clips, marks, spans);
    if (!words.length) return src;
    const { theme: base, captions } = captionSettings(cfg, job, video);
    const theme = await withFont(cfg, base);
    const work = ensureDir(join(dir, "sous-titres"));
    const html = overlayPage({ W: 1080, H: 1920, fps: 30, dur: duration, speechEnd: duration, words, title: null, endCard: null, theme, format: "9:16", captions });
    const overlay = await io.renderOverlay(cfg, work, html, join(work, "overlay.mov"), { fps: 30, theme });
    const out = join(dir, "muet-sous-titres.mp4");
    await io.run("ffmpeg", ["-v", "error", "-y", "-i", src, "-i", overlay, "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]", "-map", "[v]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", "10M", "-bufsize", "20M", "-r", "30", "-an", "-t", duration.toFixed(3), out], { timeoutMs: Math.max(120_000, Math.round(duration * 30) * 200), signal });
    rmSync(work, { recursive: true, force: true });
    log(`sous-titres posés : ${words.length} mots, look ${captions.look}`);
    return out;
  } catch (e) {
    if (signal?.aborted) throw e;
    log(`sous-titres : ${e.message}`);
    notes.push(`Les sous-titres n'ont pas pu être ajoutés (${String(e.message).replace(/\s+/g, " ").slice(0, 160)}) : la vidéo sort sans.`);
    return src;
  }
}
