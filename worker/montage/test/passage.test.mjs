// Retouche d'un seul passage d'un montage face cam (METRI-10) : node --test test/passage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPassage, passageLines, passageWindow, retime } from "../lib/passage.mjs";
import { timeline } from "../lib/edl.mjs";

/** Une phrase de `n` mots d'une seconde chacun, à partir de `t` dans le rush. */
const seg = (id, t, n, kept = true, extra = {}) => ({
  id, rush: "r1", in: t, out: t + n, text: `${id} `.repeat(n).trim(), kept, ...(kept ? {} : { reason: "doublon" }),
  words: Array.from({ length: n }, (_, i) => ({ t0: t + i, t1: t + i + 1, w: `${id}w${i}` })),
  ...extra,
});

const base = () => ({
  format: "9:16",
  audio: { silences: "keep" },
  // Timeline : p1 0–2, p2 2–5, p3 5–7, p4 7–9 ; p5 = une autre prise de p2, coupée.
  segments: [seg("p1", 0, 2), seg("p2", 10, 3), seg("p3", 20, 2), seg("p4", 30, 2), seg("p5", 40, 3, false)],
  title: { text: "Accroche", until: 2.3 },
  zooms: [{ at: 0, dur: 2, scale: 1.1 }, { at: 7, dur: 2, scale: 1.08 }],
  broll: [{ at: 2.5, dur: 2, query: "livre" }, { at: 7.5, dur: 1.5, query: "café" }],
  sfx: [{ at: 7, sound: "builtin:pop", name: "pop" }],
  texts: [{ id: "t1", text: "Hey", start: 5, end: 7, x: 0.5, y: 0.5, size: "m", style: "plain" }],
});

test("le passage : les phrases gardées qui touchent la plage, les prises coupées à côté en réserve", () => {
  const edl = base();
  const w = passageWindow(edl, [2.2, 4.8]);
  assert.deepEqual(w.ids, ["p2"]);
  assert.deepEqual(w.spares, ["p5"]);
  assert.equal(w.before, "p1 p1");
  assert.equal(w.after, "p3 p3");
  assert.deepEqual(passageWindow(edl, [1.5, 5.5]).ids, ["p1", "p2", "p3"]);
  assert.equal(passageWindow(edl, [20, 30]), null, "hors de la vidéo : rien");
  const lines = passageLines(edl, w);
  assert.match(lines.passage, /^p2 \| gardée \| 0:p2w0 1:p2w1 2:p2w2$/);
  assert.match(lines.spares, /^p5 \| coupée \(doublon\)/);
});

test("Claude remet une autre prise : seul le passage change, le reste suit sa phrase", () => {
  const edl = base();
  const w = passageWindow(edl, [2, 5]);
  const before = JSON.stringify(edl);
  const r = applyPassage(edl, w, {
    order: [{ id: "p5", kept: true }, { id: "p2", kept: false, reason: "moins bonne prise" }],
    cuts: [{ id: "p5", words: [1] }], highlights: [{ id: "p5", words: [2] }], notes: "J'ai pris la prise suivante.",
  });
  assert.equal(JSON.stringify(edl), before, "l'original ne bouge pas");
  assert.ok(r.changed);
  assert.deepEqual(r.edl.segments.map((s) => `${s.id}:${s.kept ? 1 : 0}`), ["p1:1", "p5:1", "p2:0", "p3:1", "p4:1"]);
  const p5 = r.edl.segments[1];
  assert.equal(p5.reason, undefined);
  assert.deepEqual(p5.words.map((x) => [!!x.cut, !!x.hl]), [[false, false], [true, false], [false, true]]);
  // p5 dure 2 s (un mot coupé) au lieu de 3 : tout ce qui suit avance d'une seconde.
  const tl = timeline(r.edl);
  assert.deepEqual(tl.map((s) => [s.id, s.start]), [["p1", 0], ["p5", 2], ["p3", 4], ["p4", 6]]);
  assert.deepEqual(r.edl.zooms.map((z) => [z.at, z.dur]), [[0, 2], [6, 2]]);
  assert.deepEqual(r.edl.broll.map((b) => b.query), ["café"], "le B-roll posé sur la prise retirée est enlevé");
  assert.equal(r.edl.broll[0].at, 6.5);
  assert.equal(r.edl.sfx[0].at, 6);
  assert.deepEqual([r.edl.texts[0].start, r.edl.texts[0].end], [4, 6]);
  assert.equal(r.edl.title.until, 2.3, "la première phrase n'a pas changé : l'accroche non plus");
  assert.equal(r.notes[0], "J'ai pris la prise suivante.");
  assert.match(r.notes[1], /1 élément posé sur une phrase retirée/);
});

test("réponse vide, ids inconnus ou passage vidé de toute la vidéo : rien ne change", () => {
  const edl = base();
  const w = passageWindow(edl, [2, 5]);
  assert.equal(applyPassage(edl, w, { order: [{ id: "zz", kept: true }] }).changed, false);
  assert.equal(applyPassage(edl, w, { order: [{ id: "p2", kept: true }] }).changed, false, "même état : pas de nouvelle version");
  const one = { ...base(), segments: [seg("p1", 0, 2)] };
  const w1 = passageWindow(one, [0, 2]);
  const r = applyPassage(one, w1, { order: [{ id: "p1", kept: false }] });
  assert.equal(r.changed, false);
  assert.match(r.notes[0], /toutes les phrases/);
});

test("une phrase du passage oubliée par Claude est coupée, les mots « euh » restent coupés, une phrase n'est jamais vidée", () => {
  const edl = base();
  edl.segments[2].words[0].w = "euh";
  const w = passageWindow(edl, [1, 6]);
  const r = applyPassage(edl, w, { order: [{ id: "p3", kept: true }, { id: "p1", kept: true }], cuts: [{ id: "p1", words: [0, 1] }] });
  assert.deepEqual(r.edl.segments.map((s) => `${s.id}:${s.kept ? 1 : 0}`), ["p3:1", "p1:1", "p2:0", "p4:1", "p5:0"]);
  assert.equal(r.edl.segments[2].reason, "non retenu");
  assert.equal(r.edl.segments[0].words[0].cut, true, "euh");
  assert.ok(r.edl.segments[1].words.every((x) => !x.cut), "tous les mots coupés : la phrase reste entière");
  // La première phrase a changé : l'accroche suit sa durée.
  assert.equal(r.edl.title.until, 1.3);
});

test("retime : un élément à cheval sur une phrase retirée est enlevé, un élément après le passage recule", () => {
  const old = base();
  const next = structuredClone(old);
  next.segments[0].kept = false;
  const notes = retime(old, next);
  assert.deepEqual(next.zooms.map((z) => z.at), [5]);
  assert.equal(next.broll[0].at, 0.5);
  assert.match(notes[0], /1 élément/);
});
