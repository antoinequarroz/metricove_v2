// « Démarrer d'un document » (mode "start" de la lecture "brand", worker 0.32.0) : une seule lecture donne la charte,
// la stratégie, le ton, l'habillage vidéo et un style par produit. Ces tests vérifient le chemin serveur : la demande,
// le worker trop vieux qui ne la prend pas, et le résultat nettoyé avant d'arriver à la page.
// Contre un serveur lancé avec un mot de passe et un API_TOKEN, comme scripts/design.mjs :
//   APP_PASSWORD=… API_TOKEN=… npx next dev -p 3124
//   BASE=http://localhost:3124 SECRET=<API_TOKEN> node --test scripts/start-document.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const call = async (path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}`, ...init.headers } });
  return { status: r.status, body: await r.json().catch(() => undefined) };
};
const claim = (version) => call("/api/montage/worker/claim", { method: "POST", body: JSON.stringify({ worker: "mac", version }) });

const reading = {
  found: { charte: true, strategy: true },
  charte: {
    look: { theme: "custom", accent: "#FF5A1F", font: "space", fields: [{ bg: "#f7f5f0", ink: "#181715" }], grid: true, align: "left", logo: "" },
    colors: [{ hex: "#ff5a1f", name: "Orange Metricove" }, { hex: "#4f56e8" }, { hex: "pas une couleur" }],
    fonts: ["Space Grotesk", "Inter"],
  },
  strategy: "OBJECTIFS\n- Faire connaître la suite",
  ideas: ["Metricove : programmer une semaine en 5 minutes", "", "Cairn : le tableau de bord d'un indépendant"],
  tone: "- Tutoiement\n- Phrases courtes",
  video: { font: "Space Grotesk", weight: 820, upper: true, hook: "band", anim: "pop", size: "énorme", card: "#181715" },
  motion: { energy: "punchy", transitions: "sharp", brief: "Cartes qui glissent comme une app." },
  styles: [
    { name: "Metricove", accent: "#ff5a1f", brief: "Calendrier et publication." },
    { name: "metricove", accent: "#000000", brief: "Doublon." },
    { name: "Cairn", accent: "violet", brief: "Tableau de bord." },
    { name: "", accent: "#123456", brief: "Sans nom." },
  ],
  notes: "Tout vient du brand book.",
};

let project;
let job;
test("préparer un projet sans compte", async () => {
  const r = await call("/api/projects", { method: "POST", body: JSON.stringify({ name: `Suite ${tag}`, accountIds: [] }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  project = r.body.project ?? r.body;
  assert.ok(project.id);
});

test("la demande « start » part avec la version minimale du worker", async () => {
  const empty = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "brand", mode: "start", projectId: project.id }) });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /document/);
  const r = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "brand", mode: "start", projectId: project.id, text: "PostMelo, une suite de 7 logiciels." }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  job = r.body.job;
  assert.equal(job.brand.mode, "start");
  assert.match(job.title, /^Démarrage : Suite/);
  assert.equal(job.minWorker, "0.32.0");
  assert.equal(job.voice, undefined);
});

test("un worker trop vieux ne la prend pas, le bon oui", async () => {
  const old = await claim("0.31.3");
  assert.notEqual(old.body?.job?.id, job.id, "0.31.3 l'aurait lue comme une stratégie");
  let got;
  for (let i = 0; i < 20 && got?.job?.id !== job.id; i++) {
    const r = await claim("0.32.0");
    if (r.status === 204) break;
    got = r.body;
  }
  assert.equal(got?.job?.id, job.id);
});

test("un résultat sans couleur est refusé", async () => {
  const r = await call(`/api/montage/jobs/${job.id}`, { method: "PATCH", body: JSON.stringify({ status: "done", brand: { ...reading, charte: { look: {}, colors: [], fonts: [] } } }) });
  assert.equal(r.status, 400);
});

test("le résultat est nettoyé : styles uniques, couleurs valides, police Tech gardée", async () => {
  const r = await call(`/api/montage/jobs/${job.id}`, { method: "PATCH", body: JSON.stringify({ status: "done", brand: reading }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  const res = r.body.job.brand.result;
  assert.deepEqual(res.found, { charte: true, strategy: true });
  assert.equal(res.charte.look.accent, "#ff5a1f");
  assert.equal(res.charte.look.font, "space");
  assert.equal(res.charte.look.theme, "custom");
  assert.deepEqual(res.charte.colors.map((c) => c.hex), ["#ff5a1f", "#4f56e8"]);
  assert.equal(res.charte.look.logo, undefined);
  assert.deepEqual(res.ideas, ["Metricove : programmer une semaine en 5 minutes", "Cairn : le tableau de bord d'un indépendant"]);
  // Doublon (casse ignorée) et style sans nom écartés ; une couleur illisible prend l'accent de la marque.
  assert.deepEqual(res.styles.map((s) => [s.name, s.accent]), [["Metricove", "#ff5a1f"], ["Cairn", "#ff5a1f"]]);
  assert.deepEqual(res.video, { font: "Space Grotesk", weight: 800, upper: true, hook: "band", anim: "pop", card: "#181715" });
  assert.deepEqual(res.motion, { energy: "punchy", transitions: "sharp", brief: "Cartes qui glissent comme une app." });
  assert.equal(res.notes, "Tout vient du brand book.");
});

test("« Tout appliquer » : style principal puis un style par produit, copié avec sa couleur", async () => {
  const look = { ...reading.charte.look, accent: "#ff5a1f", pill: false, valign: "top", grain: false, numbers: true, handle: "", video: { font: "Space Grotesk", highlight: "#ff5a1f" } };
  const main = await call(`/api/profiles/${project.id}`, { method: "PUT", body: JSON.stringify({ look, tone: reading.tone, strategy: reading.strategy, motion: reading.motion }) });
  assert.equal(main.status < 300, true, JSON.stringify(main.body));
  assert.equal(main.body.profile.lookSet, true, "le look choisi habille les vidéos");
  const made = await call(`/api/profiles/${project.id}/styles`, { method: "POST", body: JSON.stringify({ name: "Cairn" }) });
  assert.equal(made.status < 300, true, JSON.stringify(made.body));
  const id = made.body.profile.id;
  assert.equal(made.body.profile.tone, reading.tone, "copié du style principal");
  const r = await call(`/api/profiles/${project.id}?style=${id}`, { method: "PUT", body: JSON.stringify({ look: { ...look, accent: "#4f56e8", video: { ...look.video, highlight: "#4f56e8" } }, notes: "Tableau de bord." }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  assert.equal(r.body.profile.look.accent, "#4f56e8");
  assert.equal(r.body.profile.look.video.highlight, "#4f56e8");
  assert.equal(r.body.profile.strategy, reading.strategy, "la stratégie reste celle du projet");
});

test("le rendu cloud prend les lectures et les plans (le Mac est éteint)", async () => {
  const r = await call("/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "brand", mode: "charte", projectId: project.id, text: "Fond #efede8, accent #12805c." }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  let got;
  for (let i = 0; i < 20 && got?.job?.id !== r.body.job.id; i++) {
    const c = await call("/api/montage/worker/cloud", { method: "POST", headers: { "x-metricove-worker": "cloud" }, body: JSON.stringify({ version: "0.32.0" }) });
    if (c.status === 204) break;
    got = c.body;
  }
  assert.equal(got?.job?.id, r.body.job.id, "le cloud aurait laissé la lecture au Mac");
  assert.equal(got.job.run.on, "cloud");
});
