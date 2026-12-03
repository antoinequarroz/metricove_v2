// Sous-titres de la voix off du reel vidéo (METRI-18) : node --test test/reel-captions.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { burnCaptions, captionSettings, captionWords, captionsOfJob, captionsOfVideo, spanOf, spreadWords } from "../lib/reel/captions.mjs";
import { overlayPage } from "../lib/hf.mjs";
import { VOICE_LEAD, voicePlace } from "../lib/reel/narration.mjs";

test("sous-titres demandés : seulement avec une voix off, look connu ou laissé au projet", () => {
  assert.equal(captionsOfJob({ motion: { captions: { on: true } } }, null), null);
  assert.deepEqual(captionsOfJob({ motion: { captions: { on: true, look: "pop" } } }, { provider: "google", voiceId: "x" }), { on: true, look: "pop" });
  assert.deepEqual(captionsOfVideo({ captions: { on: true, look: "zoom" } }), { on: true });
  assert.equal(captionsOfVideo({ captions: { on: false } }), null);
  assert.equal(captionsOfVideo({}), null);
});

test("les mots couvrent toute la phrase, dans l'ordre, plus longs quand ils ont plus de lettres", () => {
  const w = spreadWords("Un outil concret, enfin.", 1, 3, 0);
  assert.deepEqual(w.map((x) => x.w), ["Un", "outil", "concret,", "enfin."]);
  assert.equal(w[0].s, 1);
  assert.ok(Math.abs(w[3].e - 3) < 0.002);
  for (let i = 1; i < w.length; i++) assert.ok(Math.abs(w[i].s - w[i - 1].e) < 0.002, "sans trou ni chevauchement");
  assert.ok(w[2].e - w[2].s > w[0].e - w[0].s);
  assert.deepEqual(spreadWords("", 0, 1, 0), []);
  assert.deepEqual(spreadWords("mot", 2, 2, 0), []);
});

test("silencedetect : silence du début et de la fin, mesure absurde ignorée", () => {
  const out = "[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 0.21 | silence_duration: 0.21\n[silencedetect @ 0x1] silence_start: 2.62\n";
  assert.deepEqual(spanOf(out, 2.9), { head: 0.21, tail: 2.9 - 2.62 });
  assert.deepEqual(spanOf("", 2), { head: 0, tail: 0 });
  // Un silence au milieu n'est ni le début ni la fin.
  assert.deepEqual(spanOf("silence_start: 1.0\nsilence_end: 1.3 | x\n", 2.5), { head: 0, tail: 0 });
  assert.deepEqual(spanOf("silence_start: 0\nsilence_end: 1.9 | x\n", 2.5), { head: 0, tail: 0 });
});

test("les mots suivent la voix : départ après VOICE_LEAD, silences retirés, accélération comme au mixage", () => {
  const video = { beats: [{ id: "a", say: "Bonjour à tous" }, { id: "b", say: "coupé", cut: true }, { id: "c", say: "Abonne-toi vite" }] };
  const marks = [{ id: "a", start: 0, end: 3 }, { id: "b", start: 3, end: 5 }, { id: "c", start: 5, end: 7 }];
  const clips = new Map([["a", { file: "a.mp3", dur: 2 }], ["b", { file: "b.mp3", dur: 1 }], ["c", { file: "c.mp3", dur: 2.4 }]]);
  const spans = new Map([["a", { head: 0.2, tail: 0.3 }]]);
  const w = captionWords(video, clips, marks, spans);
  assert.deepEqual(w.map((x) => x.w), ["Bonjour", "à", "tous", "Abonne-toi", "vite"], "le temps fort coupé n'a pas de sous-titres");
  assert.equal(w[0].s, VOICE_LEAD + 0.2);
  assert.ok(Math.abs(w[2].e - (VOICE_LEAD + 1.7)) < 0.002);
  assert.deepEqual([...new Set(w.map((x) => x.seg))], [0, 2], "un segment par temps fort");
  // c : 2,4 s dans 1,75 s de place → accélérée ×1,2 puis coupée à la place laissée.
  const p = voicePlace(marks[2], clips.get("c"));
  assert.equal(p.tempo, 1.2);
  assert.ok(w[4].e <= 5 + VOICE_LEAD + p.room + 0.001);
});

test("réglage : style du projet, look demandé par-dessus, toujours en bas et sans ombre", () => {
  const cfg = { theme: { font: "Inter", accent: "#123456", fallbackFonts: "sans-serif" }, themes: {} };
  const job = { style: { look: "pop", size: "l", highlight: "#ff0000", position: "top" }, motion: { look: { accent: "#00ff00" } } };
  const a = captionSettings(cfg, job, { captions: { on: true } });
  assert.deepEqual(a.captions, { on: true, look: "pop", size: "l", highlight: "#ff0000", position: "bottom", emoji: false, shade: false });
  const b = captionSettings(cfg, { motion: { look: { accent: "#00ff00" } } }, { captions: { on: true, look: "simple" } });
  assert.equal(b.captions.look, "simple");
  assert.equal(b.captions.highlight, "#00ff00", "sans couleur de mot clé : l'accent de la vidéo");
});

test("surcouche sans ombre de fond quand shade = false", () => {
  const words = spreadWords("Un deux trois", 0.5, 2, 0);
  const theme = { font: "Inter", fallbackFonts: "sans-serif", accent: "#ff0000", text: "#ffffff", ink: "#000000", dark: "#111111" };
  const page = (captions) => overlayPage({ W: 1080, H: 1920, fps: 30, dur: 3, speechEnd: 3, words, title: null, endCard: null, theme, format: "9:16", captions });
  assert.match(page({ on: true, position: "bottom" }), /class="clip shade/);
  assert.doesNotMatch(page({ on: true, position: "bottom", shade: false }), /class="clip shade/);
  assert.match(page({ on: true, position: "bottom", shade: false }), /class="clip cap"/);
});

test("pose : surcouche rendue puis incrustée ; une panne rend la vidéo d'origine avec une note", async () => {
  const dir = mkdtempSync(join(tmpdir(), "caps-"));
  const voice = join(dir, "a.mp3");
  writeFileSync(voice, "");
  const cfg = { theme: { font: "Inter", accent: "#123456", fallbackFonts: "sans-serif" }, themes: {}, workDir: dir };
  const base = { job: {}, video: { captions: { on: true }, beats: [{ id: "a", say: "Bonjour à tous" }] }, clips: new Map([["a", { file: voice, dur: 2 }]]), marks: [{ id: "a", start: 0, end: 3 }], duration: 3, src: join(dir, "muet.mp4"), dir };
  const calls = [];
  const io = {
    renderOverlay: async (_c, _d, html, out) => { calls.push(["overlay", html.includes("Bonjour")]); return out; },
    run: async (cmd, args) => { calls.push([cmd, args.includes("[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]")]); return ""; },
  };
  const out = await burnCaptions(cfg, { ...base, io });
  assert.equal(out, join(dir, "muet-sous-titres.mp4"));
  assert.deepEqual(calls, [["overlay", true], ["ffmpeg", true]]);

  const notes = [];
  const failed = await burnCaptions(cfg, { ...base, notes, io: { ...io, renderOverlay: async () => { throw new Error("Chrome absent"); } } });
  assert.equal(failed, base.src);
  assert.match(notes[0], /sous-titres n'ont pas pu être ajoutés \(Chrome absent\)/);

  assert.equal(await burnCaptions(cfg, { ...base, video: { beats: base.video.beats }, io }), base.src, "pas demandés : rien");
  assert.equal(await burnCaptions(cfg, { ...base, clips: new Map(), io }), base.src, "pas de voix : rien");
});
