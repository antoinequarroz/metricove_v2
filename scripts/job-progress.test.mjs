// Suivi de chargement : les fonctions pures de src/lib/job-progress.ts (quelle machine prend la demande, où en est la
// barre, durée habituelle), puis le chemin serveur quand BASE et SECRET sont donnés (durées mesurées, cloudOk).
//   node --test scripts/job-progress.test.mjs
//   APP_PASSWORD=… API_TOKEN=… npx next dev -p 3124
//   BASE=http://localhost:3124 SECRET=<API_TOKEN> node --test scripts/job-progress.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { barValue, clock, cloudFailure, isLate, phaseOf, usualKey, usualOf, usualText, waitText } from "../src/lib/job-progress.ts";

const NOW = Date.parse("2026-12-10T21:00:00");
const job = (over = {}) => ({ id: "j1", kind: "brand", action: "brand", brand: { mode: "start" }, status: "queued", createdAt: "", updatedAt: "", ...over });
const mac = (over = {}) => ({ online: false, lastSeen: "2026-12-07T10:00:00", ...over });

test("la clé d'une demande : le mode d'une lecture, sinon type et action", () => {
  assert.equal(usualKey(job()), "brand:start");
  assert.equal(usualKey({ kind: "brand", action: "brand" }), "brand:strategy");
  assert.equal(usualKey({ kind: "plan", action: "month" }), "plan:month");
  assert.equal(usualKey({ kind: "montage", action: "final" }), "montage:final");
});

test("la durée habituelle : celle mesurée ici, sinon la première estimation", () => {
  assert.deepEqual(usualOf(job(), { "brand:start": [70, 95] }), { range: [70, 95], measured: true });
  assert.equal(usualOf(job())?.measured, false);
  assert.equal(usualOf(job(), { "brand:start": [0, 0] })?.measured, false);
  assert.equal(usualOf({ kind: "inconnu", action: "x" }), undefined);
});

test("les durées en mots", () => {
  assert.equal(clock(45.9), "45 s");
  assert.equal(clock(65), "1 min 05");
  assert.equal(usualText([20, 60]), "moins d'une minute");
  assert.equal(usualText([100, 130]), "environ 2 min");
  assert.equal(usualText([60, 180]), "1 à 3 min");
});

test("en attente : le rendu cloud prend ce qu'il sait faire, même Mac éteint", () => {
  const w = waitText(job({ cloudOk: true }), mac({ cloud: { online: true } }), NOW);
  assert.equal(w.stuck, false);
  assert.match(w.text, /rendu cloud la prend/);
});

test("en attente : le cloud est occupé par une autre demande", () => {
  const w = waitText(job({ cloudOk: true, ahead: 3 }), mac({ cloud: { online: true, busy: { id: "autre", title: "Reel LivreMatch" } } }), NOW);
  assert.equal(w.stuck, false);
  assert.match(w.text, /termine « Reel LivreMatch »/);
  assert.match(w.text, /3 demandes avant la tienne/);
});

test("en attente : une demande que seul le Mac sait faire, Mac éteint", () => {
  const w = waitText(job({ kind: "caption", action: "caption" }), mac({ cloud: { online: true } }), NOW);
  assert.equal(w.stuck, true);
  assert.match(w.text, /que sur ton Mac/);
  assert.match(w.text, /vu le 07\.12/);
});

test("en attente : le cloud a échoué et le Mac est éteint, l'erreur du cloud se lit", () => {
  const step = "Le rendu cloud a échoué, le Mac va le reprendre (Claude : limite d'utilisation atteinte.)";
  assert.equal(cloudFailure(step), "Claude : limite d'utilisation atteinte.");
  assert.equal(cloudFailure("Claude lit le document…"), undefined);
  const w = waitText(job({ step }), mac({ cloud: { online: true } }), NOW);
  assert.equal(w.stuck, true);
  assert.match(w.text, /^Le rendu cloud a échoué : Claude : limite d'utilisation atteinte\. Seul ton Mac/);
  assert.match(w.text, /vu le 07\.12/);
  // Mac allumé : il la reprend, la phrase habituelle suffit.
  assert.match(waitText(job({ step }), mac({ online: true, cloud: { online: true } }), NOW).text, /ton Mac la prend/);
});

test("en attente : le Mac allumé la prend, et rien de connecté bloque", () => {
  assert.match(waitText(job(), mac({ online: true }), NOW).text, /ton Mac la prend/);
  const none = waitText(job({ cloudOk: true }), mac({ cloud: { online: false } }), NOW);
  assert.equal(none.stuck, true);
  assert.match(none.text, /Ni le rendu cloud ni ton Mac/);
  assert.equal(waitText(job(), undefined, NOW).stuck, false);
});

test("la barre : vide en attente, avance sans jamais finir avant le résultat", () => {
  assert.equal(barValue({ status: "queued" }, 30, [60, 120]), undefined);
  const start = barValue({ status: "working", progress: 0.3 }, 0, [60, 120]);
  const half = barValue({ status: "working", progress: 0.3 }, 60, [60, 120]);
  const late = barValue({ status: "working", progress: 0.3 }, 3600, [60, 120]);
  assert.equal(start, 0.3);
  assert.ok(Math.abs(half - 0.6) < 1e-9, `moitié du reste après la durée courte : ${half}`);
  assert.ok(late > half && late <= 0.9, `plafonne à 90 % : ${late}`);
  assert.equal(barValue({ status: "working", progress: 0.95 }, 600, [60, 120]), 0.95);
  assert.equal(barValue({ status: "working" }, 10), undefined);
});

test("les étapes viennent de ce que dit le worker, le retard de la durée longue", () => {
  assert.equal(phaseOf(undefined), 0);
  assert.equal(phaseOf(0.3), 1);
  assert.equal(phaseOf(0.9), 2);
  assert.equal(isLate(170, [60, 120]), false);
  assert.equal(isLate(181, [60, 120]), true);
  assert.equal(isLate(9999), false);
});

// ---------- Serveur ----------
const BASE = process.env.BASE;
const SECRET = process.env.SECRET ?? "";
const server = { skip: BASE ? false : "sans BASE : fonctions pures seulement" };
const tag = crypto.randomUUID().slice(0, 6);
const call = async (path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}`, ...init.headers } });
  return { status: r.status, body: await r.json().catch(() => undefined) };
};
const cloud = () => call("/api/montage/worker/cloud", { method: "POST", headers: { "x-metricove-worker": "cloud" }, body: JSON.stringify({ version: "0.32.0" }) });

test("une lecture en file dit que le cloud peut la prendre, et trois lectures finies donnent la durée d'ici", server, async () => {
  const p = await call("/api/projects", { method: "POST", body: JSON.stringify({ name: `Suivi ${tag}`, accountIds: [] }) });
  assert.equal(p.status < 300, true, JSON.stringify(p.body));
  const projectId = p.body.project?.id ?? p.body.id;
  // The page only says « le cloud la prend » once the cloud has given its version.
  await cloud();
  for (let i = 0; i < 3; i++) {
    const made = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "brand", projectId, mode: "charte", text: `Essai ${i} : fond #efede8, accent #12805c.` }) });
    assert.equal(made.status < 300, true, JSON.stringify(made.body));
    const id = made.body.job.id;
    const list = await call("/api/montage");
    assert.equal(list.body.jobs.find((j) => j.id === id)?.cloudOk, true, "cloudOk sur la lecture en file");
    // The cloud takes the oldest request first: one left by another test is ended, until ours comes.
    let taken;
    for (let n = 0; n < 20; n++) {
      taken = await cloud();
      if (taken.status === 204 || taken.body?.job?.id === id) break;
      await call(`/api/montage/jobs/${taken.body.job.id}`, { method: "PATCH", headers: { "x-metricove-worker": "cloud" }, body: JSON.stringify({ status: "failed", error: "essai" }) });
    }
    assert.equal(taken.body?.job?.id, id, JSON.stringify(taken.body));
    await new Promise((r) => setTimeout(r, 3200));
    const done = await call(`/api/montage/jobs/${id}`, { method: "PATCH", headers: { "x-metricove-worker": "cloud" }, body: JSON.stringify({ status: "done", brand: { look: { theme: "custom", accent: "#12805c", font: "inter", fields: [{ bg: "#efede8", ink: "#0f0f0e" }] }, colors: [{ hex: "#12805c" }], fonts: ["Geist"] } }) });
    assert.equal(done.status < 300, true, JSON.stringify(done.body));
  }
  const { body } = await call("/api/montage");
  const usual = body.usual?.["brand:charte"];
  assert.ok(Array.isArray(usual), `durée mesurée absente : ${JSON.stringify(body.usual)}`);
  assert.ok(usual[0] >= 3 && usual[1] < 60 && usual[0] <= usual[1], JSON.stringify(usual));
});

test("une demande que le cloud prend n'attend pas derrière celles laissées au Mac éteint", server, async () => {
  const p = await call("/api/projects", { method: "POST", body: JSON.stringify({ name: `File ${tag}`, accountIds: [] }) });
  const projectId = p.body.project?.id ?? p.body.id;
  await cloud();
  const before = (await call("/api/montage")).body.jobs.filter((j) => j.action && j.cloudOk).length;
  const asset = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "asset", assetKind: "illustration", prompt: `Essai ${tag}`, projectId }) });
  assert.equal(asset.status < 300, true, JSON.stringify(asset.body));
  const made = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "brand", projectId, mode: "charte", text: "Fond #efede8, accent #12805c." }) });
  const { jobs } = (await call("/api/montage")).body;
  const reading = jobs.find((j) => j.id === made.body.job.id);
  const drawing = jobs.find((j) => j.id === asset.body.job.id);
  assert.equal(drawing.cloudOk, undefined, "une illustration reste au Mac");
  assert.equal(reading.cloudOk, true);
  assert.equal(reading.ahead, before, "l'illustration du Mac ne compte pas devant la lecture");
  for (const j of [asset, made]) await call(`/api/montage/jobs/${j.body.job.id}`, { method: "DELETE" });
});
