// Plans B-roll par projet (METRI-7) : node --test test/broll-scope.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { brollScope } from "../lib/broll.mjs";
import { buildEdl } from "../lib/jobs.mjs";

const projects = [{ id: "lm", name: "LivreMatch" }, { id: "aq", name: "AntoineQuarroz" }, { id: "cz", name: "Carnadzons" }];
const files = ["livrematch-fourth-wing.mp4", "LivreMatch Teaser.mov", "carnadzons-2027.mp4", "clavier-ordinateur.mp4", "antoinequarroz-bureau.mp4"];

test("une vidéo d'AntoineQuarroz ne prend pas les plans nommés d'après LivreMatch ou Carnadzons", () => {
  assert.deepEqual(files.filter(brollScope(projects, "aq")), ["clavier-ordinateur.mp4", "antoinequarroz-bureau.mp4"]);
});

test("une vidéo LivreMatch garde ses plans et les plans sans projet", () => {
  assert.deepEqual(files.filter(brollScope(projects, "lm")), ["livrematch-fourth-wing.mp4", "LivreMatch Teaser.mov", "clavier-ordinateur.mp4"]);
});

test("sans projet connu : tous les plans", () => {
  assert.equal(files.filter(brollScope([], "aq")).length, files.length);
});

test("un fichier hors projet donné par Claude n'est pas pris tel quel ; un fichier permis l'est", () => {
  const cands = [
    { id: "p1", rush: "r", in: 0, out: 3, text: "un outil", words: [{ w: "un", t0: 0, t1: 0.3 }, { w: "outil", t0: 0.3, t1: 3 }] },
    { id: "p2", rush: "r", in: 3, out: 7, text: "deuxième phrase", words: [{ w: "deuxième", t0: 3, t1: 4 }, { w: "phrase", t0: 4, t1: 7 }] },
  ];
  const p = (file) => ({ order: [{ id: "p1", kept: true }, { id: "p2", kept: true }], broll: [{ id: "p2", word: 0, dur: 2, query: "écran", file }] });
  const job = { id: "j", brief: { format: "9:16" }, rushIds: ["r"] };
  const refused = buildEdl(job, cands, p("livrematch-fourth-wing.mp4"), { mine: ["clavier-ordinateur.mp4"] }).broll;
  assert.equal(refused.length, 1, "le plan reste, cherché ailleurs");
  assert.equal(refused[0].source, undefined);
  const kept = buildEdl(job, cands, p("clavier-ordinateur.mp4"), { mine: ["clavier-ordinateur.mp4"] }).broll;
  assert.deepEqual([kept[0].source, kept[0].ref], ["mine", "clavier-ordinateur.mp4"]);
});
