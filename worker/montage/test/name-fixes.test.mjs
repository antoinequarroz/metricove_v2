// Noms propres mal transcrits corrigés par Claude (METRI-7) : node --test test/name-fixes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEdl } from "../lib/jobs.mjs";

const cands = [{ id: "p1", rush: "r", in: 0, out: 2, text: "Moi c'est Antoine Coirot.", words: ["Moi", "c'est", "Antoine", "Coirot."].map((w, i) => ({ w, t0: i * 0.5, t1: i * 0.5 + 0.5 })) }];
const job = { id: "j", brief: { format: "9:16" }, rushIds: ["r"] };

test("le mot corrigé remplace le mot entendu, dans les sous-titres et le texte", () => {
  const edl = buildEdl(job, cands, { order: [{ id: "p1", kept: true }], fixes: [{ id: "p1", word: 3, text: "Quarroz." }] }, { settings: { brollAuto: false } });
  assert.deepEqual(edl.segments[0].words.map((w) => w.w), ["Moi", "c'est", "Antoine", "Quarroz."]);
  assert.equal(edl.segments[0].text, "Moi c'est Antoine Quarroz.");
  assert.equal(edl.segments[0].words[3].t0, 1.5, "le temps du mot ne bouge pas");
});

test("une correction de plusieurs mots ou vide est ignorée", () => {
  const edl = buildEdl(job, cands, { order: [{ id: "p1", kept: true }], fixes: [{ id: "p1", word: 3, text: "Quarroz et voilà" }, { id: "p1", word: 2, text: " " }] }, { settings: { brollAuto: false } });
  assert.equal(edl.segments[0].text, "Moi c'est Antoine Coirot.");
});
