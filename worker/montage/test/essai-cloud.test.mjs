// Le suivi et le rapport de l'essai du rendu cloud (METRI-71), sans réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, defaultPlan, macReference, observe, report, typeOf } from "../essai-cloud.mjs";

const T0 = "2026-12-05T10:00:00.000Z";
const at = (min) => new Date(Date.parse(T0) + min * 60_000).toISOString();

test("plan par défaut : 5 reels, 3 face cam, 2 carrousels ; musique composée seulement avec une clé", () => {
  const p = defaultPlan({});
  assert.deepEqual(["reel", "facecam", "carrousel"].map((t) => p.filter((x) => x.type === t).length), [5, 3, 2]);
  assert.ok(p.filter((x) => x.type === "reel").every((x) => x.music === false && !x.track));
  assert.ok(defaultPlan({ elevenlabs: true }).filter((x) => x.type === "reel").every((x) => x.track === "gen"));
});

test("suivi d'un reel : pris par le cloud, fini à sa version", () => {
  let r = { id: "a", type: "reel", createdAt: T0, state: "en attente" };
  r = observe(r, { status: "queued", action: "motion", versions: [] }, at(1));
  assert.equal(r.state, "en attente");
  r = observe(r, { status: "working", action: "motion", run: { startedAt: at(2), on: "cloud" }, versions: [] }, at(3));
  assert.equal(r.state, "en cours"); assert.equal(r.claimedAt, at(2)); assert.deepEqual(r.machines, ["cloud"]);
  r = observe(r, { status: "review", action: null, versions: [{ n: 1, preview: true }], usage: { cloudS: 600, claudeUsd: 1 } }, at(12));
  assert.equal(r.state, "fini"); assert.equal(r.endedAt, at(12));
  assert.equal(observe(r, { status: "review", action: null, versions: [{ n: 1, preview: true }] }, at(20)).endedAt, at(12), "la fin ne bouge plus");
});

test("suivi d'un face cam : proposé (à valider), rendu final, fini avec son média ; échec repris par le Mac noté", () => {
  let r = { id: "b", type: "facecam", createdAt: T0 };
  r = observe(r, { status: "review", action: null, run: undefined, versions: [{ n: 1, preview: true }] }, at(8));
  assert.equal(r.state, "à valider"); assert.equal(r.proposedAt, at(8));
  r = observe({ ...r, state: "rendu final" }, { status: "rendering", action: "final", run: { startedAt: at(9), on: "cloud" }, versions: [{ n: 1, preview: true }] }, at(10));
  assert.equal(r.state, "rendu final");
  r = observe(r, { status: "rendering", action: "final", step: "Le rendu cloud a échoué, le Mac va le reprendre (ffmpeg)", versions: [{ n: 1, preview: true }] }, at(11));
  assert.match(r.cloudFailed, /Mac va le reprendre/);
  r = observe(r, { status: "done", action: null, mediaId: "m1", run: undefined, versions: [{ n: 1, preview: true }] }, at(30));
  assert.equal(r.state, "fini"); assert.equal(r.mediaId, "m1");
});

test("échec, tâche supprimée, carrousel fini", () => {
  assert.equal(observe({ type: "reel" }, { status: "failed", error: "Claude a refusé", versions: [] }, at(5)).state, "échec");
  assert.equal(observe({ type: "reel", state: "en cours" }, undefined, at(5)).state, "supprimé");
  assert.equal(observe({ type: "carrousel" }, { status: "done", action: null, versions: [] }, at(5)).state, "fini");
});

test("référence du Mac : médiane des tâches finies sur le Mac seulement", () => {
  const jobs = [
    { kind: "motion", motion: { mode: "video" }, status: "done", usage: { macS: 100 } },
    { kind: "motion", motion: { mode: "video" }, status: "done", usage: { macS: 300 } },
    { kind: "motion", motion: { mode: "video" }, status: "done", usage: { macS: 50, cloudS: 500 } },
    { kind: "montage", status: "failed", usage: { macS: 900 } },
    { kind: "post", status: "done", usage: { macS: 40 } },
  ];
  assert.equal(typeOf(jobs[0]), "reel");
  assert.deepEqual(macReference(jobs), { reel: { seconds: 200, count: 2 }, facecam: { seconds: undefined, count: 0 }, carrousel: { seconds: 40, count: 1 } });
});

test("rapport : coûts, machines, comparaison et grille de qualité", () => {
  const rates = { usdChf: 0.8, claudeSubscription: true, elevenPer1k: 0.18, googlePer1k: 0.013, musicPerMin: 0.5, macPerHour: 0, cloudPerHour: 0.05 };
  assert.equal(costOf({ cloudS: 3600, claudeUsd: 2 }, rates).chf, 0.05);
  const md = report({
    startedAt: T0, endedAt: at(90), rates, plan: [{ type: "reel" }], worker: { online: false, cloud: { version: "0.31.0" } },
    reference: { reel: { seconds: 120, count: 4 }, facecam: { count: 0 }, carrousel: { count: 0 } },
    rows: [
      { id: "a", type: "reel", title: "Reel animé : test", createdAt: T0, claimedAt: at(1), endedAt: at(11), state: "fini", machines: ["cloud"], usage: { cloudS: 600, claudeUsd: 1 } },
      { id: "b", type: "facecam", title: "Face cam", createdAt: T0, state: "échec", error: "Rush illisible", machines: ["cloud"] },
    ],
  });
  assert.match(md, /\*\*1 sur 2 faites par le cloud sans aide\.\*\*/);
  assert.match(md, /\| 1 \| Reel vidéo \| Reel animé : test \| cloud \| 1 min 00 \| 10 min 00 \| fini \| 0\.01 CHF \| 0\.80 CHF \|/);
  assert.match(md, /\| Reel vidéo \| 10 min 00 \| 2 min 00 \(4 tâches\) \| × 5\.0 \|/);
  assert.match(md, /échec : Rush illisible/);
  assert.match(md, /Mac : éteint/);
});
