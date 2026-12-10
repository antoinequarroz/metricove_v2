// File commune Mac et cloud (METRI-66), contre un vrai site de test : jamais contre la production.
//   BASE=http://127.0.0.1:3977 DB=<DATA_DIR>/metricove.db SQLITE=<node_modules/better-sqlite3> node test/cloud-queue.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const BASE = process.env.BASE || "http://127.0.0.1:3977";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error("site de test local seulement");
const db = new (createRequire(import.meta.url)(process.env.SQLITE))(process.env.DB);
const V = "0.24.0";
const req = async (method, path, json, cloud) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: "Bearer test-token", "Content-Type": "application/json", ...(cloud ? { "X-Metricove-Worker": "cloud" } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};
const mac = (x = {}) => req("POST", "/api/montage/worker/claim", { worker: "mac", version: V, ...x });
const cloud = (version = V) => req("POST", "/api/montage/worker/cloud", { version }, true);
const state = async () => (await req("GET", "/api/montage")).body;
const ask = async (x = {}) => { const r = await req("POST", "/api/montage/jobs", { kind: "motion", mode: "video", request: "Un reel d'essai sur les livres d'hiver", ...x }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.job.id; };
const patchRow = (id, fn) => { const j = JSON.parse(db.prepare("select data from montage_jobs where id=?").get(id).data); const c = fn(j); db.prepare("update montage_jobs set data=?" + (c === undefined ? "" : ", claimed_at=?") + " where id=?").run(...[JSON.stringify(j), ...(c === undefined ? [] : [c]), id]); };
const drop = (id) => db.prepare("delete from montage_jobs where id=?").run(id);
const seen = (k, ms) => { const r = db.prepare("select value from kv where key=?").get(k); const v = JSON.parse(r.value); v.at = Date.now() - ms; db.prepare("update kv set value=? where key=?").run(JSON.stringify(v), k); };
let n = 0;
const ok = (m) => { n++; console.log("✔", m); };

// 1. Sans cloud : le Mac prend, comme avant.
let id = await ask();
assert.equal((await mac()).body.job.id, id); drop(id); ok("sans cloud, le Mac prend le reel");
// 2. Cloud présent : il passe d'abord.
assert.equal((await cloud()).status, 204);
id = await ask();
assert.equal((await mac()).status, 204); ok("cloud présent : le Mac laisse le reel");
let c = await cloud();
assert.equal(c.body.job.id, id); assert.equal(c.body.job.run.on, "cloud"); ok("le cloud prend le reel");
assert.equal((await mac()).status, 204); assert.equal((await cloud()).status, 204); ok("jamais pris deux fois");
// 3. Présences séparées.
await req("PATCH", `/api/montage/jobs/${id}`, { step: "x", progress: 0.1, run: c.body.job.run.startedAt }, true);
let s = await state();
assert.equal(s.worker.cloud.busy?.id, id); assert.equal(s.worker.busy, undefined); ok("présence : cloud occupé, Mac libre");
seen("worker", 600_000);
assert.equal((await req("PATCH", `/api/montage/jobs/${id}`, { step: "y", run: "vieux" }, true)).status, 409);
assert.equal((await state()).worker.online, false); ok("une écriture du cloud ne fait pas passer le Mac pour présent");
// 4. Cloud occupé depuis 10 min : le Mac prend le suivant.
const id2 = await ask();
assert.equal((await mac()).status, 204);
patchRow(id2, (j) => { j.updatedAt = new Date(Date.now() - 11 * 60_000).toISOString(); });
assert.equal((await mac()).body.job.id, id2); drop(id2); ok("demande en attente depuis 10 min : le Mac prend");
// 5. Plantages : deux essais du cloud, puis le Mac.
patchRow(id, () => Date.now() - 100_000);
assert.equal((await cloud()).body.job.id, id);
patchRow(id, () => Date.now() - 100_000);
assert.equal((await cloud()).status, 204);
assert.equal((await mac()).body.job.id, id); ok("deux essais du cloud sans fin : le Mac reprend, même cloud présent"); drop(id);
// 5b. Échec dans le cloud : le Mac reprend une fois, l'échec du Mac reste définitif.
id = await ask();
c = await cloud(); assert.equal(c.body.job.id, id);
let f = await req("PATCH", `/api/montage/jobs/${id}`, { status: "failed", error: "Claude a refusé", run: c.body.job.run.startedAt }, true);
assert.equal(f.status, 200); assert.equal(f.body.job.status, "queued"); assert.match(f.body.job.step, /Mac va le reprendre/);
assert.equal((await cloud()).status, 204);
let m = await mac(); assert.equal(m.body.job.id, id); ok("échec dans le cloud : le Mac reprend le reel");
f = await req("PATCH", `/api/montage/jobs/${id}`, { status: "failed", error: "panne", run: m.body.job.run.startedAt });
assert.equal(f.body.job.status, "failed"); assert.equal((await mac()).status, 204); ok("échec sur le Mac : définitif"); drop(id);
// 6. Cloud disparu.
id = await ask(); seen("worker-cloud", 40_000);
assert.equal((await mac()).body.job.id, id); drop(id); ok("cloud plus vu depuis 30 s : le Mac prend");
// 7. Ce que le cloud ne prend jamais.
await cloud();
id = await ask({ track: "musique-du-mac.mp3" });
assert.equal((await cloud()).status, 204); assert.equal((await mac()).body.job.id, id); drop(id); ok("musique du dossier du Mac : Mac seulement");
await mac({ tracks: ["a.mp3"] });
id = await ask(); assert.equal((await cloud()).status, 204); assert.equal((await mac()).body.job.id, id); drop(id); ok("musique au choix du Mac (dossier non vide) : Mac seulement");
id = await ask(); seen("worker", 2 * 3600_000);
assert.equal((await cloud()).body.job.id, id); drop(id); ok("musique au choix du Mac, mais Mac muet depuis 2 h : le cloud prend");
await mac({ tracks: ["a.mp3"] });
id = await ask({ music: false }); assert.equal((await cloud()).body.job.id, id); drop(id); ok("sans musique : cloud");
// 8. L'inventaire des rushes du Mac n'est jamais touché par le cloud.
await req("POST", "/api/montage/rushes/scan", { rushes: [{ path: "/Users/x/a.mp4", name: "a.mp4", size: 1 }] });
assert.equal((await req("POST", "/api/montage/rushes/scan", { rushes: [] }, true)).status, 403);
assert.equal((await state()).rushes.length, 1); ok("rushes du Mac intacts");
assert.equal((await req("POST", "/api/montage/worker/cloud", { version: V })).status, 400); ok("adresse du cloud refusée sans l'en-tête");
// 9. Carrousels et face cam (METRI-71) : seulement pour un cloud ≥ 0.31.0, et un face cam dont les rushes sont sur le serveur.
const NEW = "0.31.0";
const rush = (id, origin) => db.prepare("insert into rushes (id, name, origin, size, duration, path, file, created_at) values (?, ?, ?, 1000, 12, ?, ?, ?)").run(id, `${id}.mp4`, origin, origin === "mac" ? `/Users/x/${id}.mp4` : null, origin === "upload" ? `${id}.mp4` : null, new Date().toISOString());
const post = async () => { const r = await req("POST", "/api/montage/jobs", { kind: "post", idea: "Trois livres pour l'hiver", slides: 3 }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.job.id; };
const facecam = async (rushId) => { const r = await req("POST", "/api/montage/jobs", { kind: "montage", rushIds: [rushId], brief: { format: "9:16" } }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.job.id; };
await mac({ tracks: [] });
id = await post();
assert.equal((await cloud()).status, 204); ok("carrousel : un cloud d'avant 0.31.0 ne le prend pas");
c = await cloud(NEW); assert.equal(c.body.job.id, id); assert.equal(c.body.job.run.on, "cloud"); ok("carrousel : le cloud 0.31.0 le prend");
f = await req("PATCH", `/api/montage/jobs/${id}`, { status: "failed", error: "Claude a refusé" }, true);
assert.equal(f.body.job.status, "queued"); assert.equal((await cloud(NEW)).status, 204);
assert.equal((await mac()).body.job.id, id); ok("carrousel en échec dans le cloud : le Mac le reprend"); drop(id);
id = await post(); c = await cloud(NEW); assert.equal(c.body.job.id, id); seen("worker", 2 * 3600_000);
f = await req("PATCH", `/api/montage/jobs/${id}`, { status: "failed", error: "Claude a refusé" }, true);
assert.equal(f.body.job.status, "failed"); assert.equal(f.body.job.error, "Claude a refusé"); ok("carrousel en échec dans le cloud, Mac muet depuis 2 h : l'échec s'affiche, rien n'attend le Mac"); drop(id);
await mac();
rush("rush-envoye", "upload"); rush("rush-du-mac", "mac");
id = await facecam("rush-envoye");
assert.equal((await cloud()).status, 204);
c = await cloud(NEW); assert.equal(c.body.job.id, id);
assert.equal(c.body.rushes[0].url, "/api/montage/rushes/rush-envoye/file"); ok("face cam au rush envoyé : le cloud 0.31.0 le prend, avec l'adresse du rush");
assert.equal((await req("DELETE", "/api/montage/rushes/rush-envoye/file", undefined, true)).status, 403); ok("le cloud ne libère jamais le rush du serveur"); drop(id);
id = await facecam("rush-du-mac");
assert.equal((await cloud(NEW)).status, 204); assert.equal((await mac()).body.job.id, id); drop(id); ok("face cam au rush du dossier du Mac : Mac seulement");
id = await facecam("rush-envoye");
patchRow(id, (j) => { j.versions = [{ n: 1, preview: true, by: "claude", edl: { segments: [], broll: [{ source: "mine", ref: "plage.mp4" }] } }]; });
assert.equal((await cloud(NEW)).status, 204); assert.equal((await mac()).body.job.id, id); drop(id); ok("face cam avec du B-roll du dossier du Mac : Mac seulement");
console.log(`${n} vérifications réussies`);
