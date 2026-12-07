#!/usr/bin/env node
// Essai grandeur nature du rendu cloud (METRI-71) : 10 vidéos d'affilée, Mac éteint (5 reels vidéo Signature,
// 3 montages face cam, 2 carrousels). Mesure pour chacune l'attente, la durée, la machine, le coût et les échecs, puis
// écrit un rapport (Markdown et JSON) à côté, avec la référence du Mac tirée de l'historique.
//
// À blanc par défaut : vérifie le site, le cloud, le Mac et le plan, sans rien créer. `--go` lance l'essai pour de vrai.
//
//   METRICOVE_URL=https://metricove.postmelo.ch METRICOVE_TOKEN_FILE=~/chemin/du/jeton \
//     node essai-cloud.mjs --rush prise1.mov --rush prise2.mov --rush prise3.mov [--project <id>] [--go]
//
// Le jeton est l'API_TOKEN de Metricove (pas celui d'une machine : il ne crée pas de tâches). Il n'est jamais affiché.
// Options : --plan plan.json (remplace le plan par défaut), --rush-id <id> (un rush déjà envoyé, au lieu d'un fichier),
// --project <id>, --mac-allume (essai même si le Mac est là : la comparaison ne vaut alors plus rien),
// --sans-face-cam, --minutes 300 (délai maximal), --out <dossier> (rapport ; défaut : le dossier courant).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { Api } from "./lib/api.mjs";

export const CLOUD_MORE_WORKER = "0.31.0";
const POLL_MS = Number(process.env.ESSAI_POLL_MS) || 20_000;

/** Le plan par défaut : 5 + 3 + 2, sans musique du dossier du Mac (le cloud ne la lit pas). */
export function defaultPlan(audioKeys = {}) {
  const track = audioKeys.elevenlabs || audioKeys.google ? "gen" : undefined;
  const reel = (request, seconds) => ({ type: "reel", request, seconds, ...(track ? { track } : { music: false }) });
  return [
    reel("Trois idées reçues sur la lecture, démontées une par une, ton direct et chaleureux.", 30),
    reel("Pourquoi lire dix minutes par jour change une année : un chiffre fort, puis trois conseils simples.", 45),
    reel("Le livre qu'on n'arrive pas à finir : trois raisons, et la permission d'arrêter.", 30),
    reel("Trouver son prochain livre en moins d'une minute : la méthode en trois étapes.", 60),
    reel("Lire en hiver : un rituel du soir en quatre gestes, ambiance calme.", 15),
    { type: "facecam", format: "9:16" },
    { type: "facecam", format: "9:16" },
    { type: "facecam", format: "9:16" },
    { type: "carrousel", idea: "Cinq livres courts pour reprendre goût à la lecture, un par visuel, avec une phrase qui donne envie.", slides: 6 },
    { type: "carrousel", idea: "Les trois erreurs qui font abandonner un livre, et comment les éviter.", slides: 5 },
  ];
}

const cmp = (a, b) => {
  const pa = String(a ?? "0.0.0").split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
export const atLeast = (v, min) => cmp(v, min) >= 0;

/** Même calcul que src/lib/costs.ts (costOf), en francs. */
export function costOf(u, r) {
  if (!u || !r) return undefined;
  const claudeApi = (u.claudeUsd ?? 0) * r.usdChf;
  const claude = r.claudeSubscription ? 0 : claudeApi;
  const voice = ((u.ttsEleven ?? 0) / 1000) * r.elevenPer1k + ((u.ttsGoogle ?? 0) / 1000) * r.googlePer1k;
  const music = ((u.musicS ?? 0) / 60) * r.musicPerMin;
  const compute = ((u.macS ?? 0) / 3600) * r.macPerHour + ((u.cloudS ?? 0) / 3600) * r.cloudPerHour;
  return { chf: claude + voice + music + compute, claudeApi };
}

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : undefined;
};
/** Le type d'essai d'une tâche de Metricove. */
export const typeOf = (j) => (j.kind === "motion" && j.motion?.mode === "video" ? "reel" : j.kind === "montage" ? "facecam" : j.kind === "post" ? "carrousel" : undefined);

/** Référence du Mac : temps de machine médian des tâches terminées sur le Mac seulement, par type. */
export function macReference(jobs) {
  const by = { reel: [], facecam: [], carrousel: [] };
  for (const j of jobs) {
    const t = typeOf(j);
    if (t && j.status === "done" && j.usage?.macS && !j.usage?.cloudS) by[t].push(j.usage.macS);
  }
  return Object.fromEntries(Object.entries(by).map(([t, xs]) => [t, { seconds: median(xs), count: xs.length }]));
}

/** Où en est une tâche de l'essai, d'après la liste des tâches de Metricove. Pur : testé dans test/essai-cloud.test.mjs. */
export function observe(row, job, now) {
  if (!job) return { ...row, state: row.state === "fini" ? "fini" : "supprimé", endedAt: row.endedAt ?? now };
  const next = { ...row };
  if (job.run?.startedAt && !next.claimedAt) next.claimedAt = job.run.startedAt;
  if (job.run) next.machines = [...new Set([...(next.machines ?? []), job.run?.on ?? "mac"])];
  if (/Mac va le reprendre/.test(job.step ?? "")) next.cloudFailed = job.step;
  next.usage = job.usage;
  const versioned = (job.versions ?? []).some((v) => v.preview);
  if (job.status === "failed") return { ...next, state: "échec", error: job.error, endedAt: next.endedAt ?? now };
  if (row.type === "facecam") {
    if (job.status === "done" && job.mediaId) return { ...next, state: "fini", endedAt: next.endedAt ?? now, mediaId: job.mediaId };
    if (!job.action && versioned && !next.proposedAt) return { ...next, state: "à valider", proposedAt: now };
    return { ...next, state: job.action === "final" ? "rendu final" : next.state ?? "en attente" };
  }
  const done = row.type === "carrousel" ? job.status === "done" : !job.action && versioned;
  if (done) return { ...next, state: "fini", endedAt: next.endedAt ?? now };
  return { ...next, state: job.run ? "en cours" : "en attente" };
}

const fmtS = (s) => (s === undefined ? "–" : s >= 60 ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")}` : `${Math.round(s)} s`);
const sec = (a, b) => (a && b ? (Date.parse(b) - Date.parse(a)) / 1000 : undefined);

/** Le rapport, en Markdown. */
export function report({ rows, startedAt, endedAt, rates, reference, worker, plan }) {
  const label = { reel: "Reel vidéo", facecam: "Face cam", carrousel: "Carrousel" };
  const lines = [
    `# Essai du rendu cloud (METRI-71) — ${startedAt.slice(0, 16).replace("T", " ")} UTC`,
    "",
    `Cloud : worker ${worker.cloud?.version ?? "?"}${worker.cloud?.name ? ` (${worker.cloud.name})` : ""}. Mac : ${worker.online ? "**allumé pendant l'essai : la comparaison ne vaut pas**" : "éteint"}. Durée totale : ${fmtS(sec(startedAt, endedAt))}.`,
    "",
    "| # | Type | Tâche | Machine | Attente | Durée | Résultat | Coût | Claude (prix API) |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  let ok = 0, chf = 0, api = 0;
  rows.forEach((r, i) => {
    const c = costOf(r.usage, rates);
    if (c) { chf += c.chf; api += c.claudeApi; }
    if (r.state === "fini" && !(r.machines ?? []).includes("mac")) ok++;
    const machine = (r.machines ?? []).map((m) => (m === "cloud" ? "cloud" : "Mac")).join(" puis ") || "–";
    const result = r.state === "fini" ? (r.cloudFailed ? "fini par le Mac après un échec du cloud" : "fini") : r.state === "échec" ? `échec : ${(r.error ?? "").slice(0, 120)}` : r.state;
    lines.push(`| ${i + 1} | ${label[r.type]} | ${r.title ?? r.id} | ${machine} | ${fmtS(sec(r.createdAt, r.claimedAt))} | ${fmtS(sec(r.claimedAt ?? r.createdAt, r.endedAt))} | ${result} | ${c ? `${c.chf.toFixed(2)} CHF` : "–"} | ${c ? `${c.claudeApi.toFixed(2)} CHF` : "–"} |`);
  });
  lines.push("", `**${ok} sur ${rows.length} faites par le cloud sans aide.** Coût total : ${chf.toFixed(2)} CHF (Claude au prix de l'API : ${api.toFixed(2)} CHF${rates?.claudeSubscription ? ", compris dans l'abonnement" : ""}).`, "");
  lines.push("## Comparaison avec le Mac", "", "| Type | Cloud (médiane, temps de machine) | Mac (médiane de l'historique) | Écart |", "|---|---|---|---|");
  for (const t of ["reel", "facecam", "carrousel"]) {
    const cloud = median(rows.filter((r) => r.type === t).map((r) => r.usage?.cloudS));
    const mac = reference[t]?.seconds;
    lines.push(`| ${label[t]} | ${fmtS(cloud)} | ${fmtS(mac)}${reference[t]?.count ? ` (${reference[t].count} tâches)` : ""} | ${cloud && mac ? `× ${(cloud / mac).toFixed(1)}` : "–"} |`);
  }
  lines.push("", "## Qualité (à remplir par Antoine)", "", "Chaque vidéo est dans le Studio, sous le titre ci-dessus. Note de 1 à 5, et ce qui ne va pas :", "");
  rows.forEach((r, i) => lines.push(`- ${i + 1}. ${label[r.type]} « ${r.title ?? r.id} » : … /5 —`));
  lines.push("", "## Plan de l'essai", "", "```json", JSON.stringify(plan, null, 2), "```", "");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------

function args(argv) {
  const o = { rush: [], rushId: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === "--go") o.go = true;
    else if (a === "--mac-allume") o.macOk = true;
    else if (a === "--sans-face-cam") o.noFacecam = true;
    else if (a === "--rush") o.rush.push(v());
    else if (a === "--rush-id") o.rushId.push(v());
    else if (a === "--plan") o.plan = v();
    else if (a === "--project") o.project = v();
    else if (a === "--minutes") o.minutes = Number(v());
    else if (a === "--out") o.out = v();
    else throw new Error(`Option inconnue : ${a}`);
  }
  return o;
}

function token() {
  if (process.env.METRICOVE_TOKEN) return process.env.METRICOVE_TOKEN.trim();
  const f = process.env.METRICOVE_TOKEN_FILE?.replace(/^~/, homedir());
  if (f && existsSync(f)) return readFileSync(f, "utf8").trim();
  throw new Error("Jeton absent : METRICOVE_TOKEN_FILE=<fichier qui contient l'API_TOKEN> (ou METRICOVE_TOKEN).");
}

async function main() {
  const o = args(process.argv.slice(2));
  const base = (process.env.METRICOVE_URL ?? "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("METRICOVE_URL manquant (par exemple https://metricove.postmelo.ch).");
  delete process.env.MONTAGE_CLOUD; // l'essai parle comme la page, jamais comme un worker
  const api = new Api({ metricoveUrl: base, apiToken: token() });
  const get = async (path) => api.req("GET", path);
  const say = (...m) => console.log(...m);

  // 1. Vérifications, toujours.
  const state = await get("/api/montage");
  const worker = state.worker ?? {};
  const audio = await get("/api/settings/audio").catch(() => ({}));
  const costs = await get("/api/settings/costs").catch(() => ({}));
  let plan = o.plan ? JSON.parse(readFileSync(o.plan, "utf8")) : defaultPlan(audio.keys);
  if (o.noFacecam) plan = plan.filter((p) => p.type !== "facecam");
  const facecams = plan.filter((p) => p.type === "facecam").length;
  const rushFiles = o.rush.map((f) => resolve(f.replace(/^~/, homedir())));
  const problems = [];
  if (!worker.cloud?.online) problems.push("le cloud n'est pas en ligne (conteneur metricove-worker arrêté ?)");
  else if (!atLeast(worker.cloud.version, CLOUD_MORE_WORKER) && plan.some((p) => p.type !== "reel")) problems.push(`le cloud est en ${worker.cloud.version} : il faut ${CLOUD_MORE_WORKER} pour les face cam et les carrousels (deployer.sh worker)`);
  if (worker.online && !o.macOk) problems.push("le Mac est allumé : éteins le worker du Mac (portly stop « Metricove v2/montage ») ou passe --mac-allume");
  if (rushFiles.length + o.rushId.length < facecams) problems.push(`${facecams} face cam prévus : donne ${facecams} rush(es) avec --rush <fichier> ou --rush-id <id> (ou --sans-face-cam)`);
  for (const f of rushFiles) if (!existsSync(f)) problems.push(`rush introuvable : ${f}`);
  for (const id of o.rushId) {
    const r = (state.rushes ?? []).find((x) => x.id === id);
    if (!r) problems.push(`rush ${id} inconnu de Metricove`);
    else if (r.origin !== "upload") problems.push(`rush ${id} : il est dans le dossier du Mac, le cloud ne peut pas le lire (envoie le fichier avec --rush)`);
  }
  const reference = macReference(state.jobs ?? []);
  say(`Site : ${base}`);
  say(`Cloud : ${worker.cloud?.online ? `en ligne, worker ${worker.cloud.version}` : "hors ligne"} · Mac : ${worker.online ? `allumé (worker ${worker.version})` : "éteint"}`);
  say(`Voix et musique : ${audio.keys?.elevenlabs ? "ElevenLabs" : ""}${audio.keys?.google ? " Google" : ""}${audio.keys?.elevenlabs || audio.keys?.google ? "" : "aucune clé (reels sans musique)"}`);
  say(`Plan : ${plan.length} tâches (${["reel", "facecam", "carrousel"].map((t) => `${plan.filter((p) => p.type === t).length} ${t}`).join(", ")})`);
  say(`Référence Mac : ${Object.entries(reference).map(([t, r]) => `${t} ${fmtS(r.seconds)} (${r.count})`).join(", ")}`);
  if (problems.length) say(`\nÀ régler avant l'essai :\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  if (!o.go) { say(`\nEssai à blanc : rien n'a été créé.${problems.length ? "" : " Tout est prêt : relance avec --go."}`); return; }
  if (problems.length) throw new Error("essai non lancé (voir ci-dessus)");

  // 2. Les rushes, puis les 10 tâches d'affilée.
  const rushIds = [...o.rushId];
  for (const f of rushFiles) {
    say(`envoi du rush ${basename(f)}…`);
    const upload = await api.upload(f, basename(f));
    rushIds.push((await api.req("POST", "/api/montage/rushes", { json: { upload, name: basename(f) } })).rush.id);
  }
  const startedAt = new Date().toISOString();
  const rows = [];
  let nRush = 0;
  for (const p of plan) {
    const body =
      p.type === "reel" ? { kind: "motion", mode: "video", request: p.request, ...(p.seconds ? { seconds: p.seconds } : {}), ...(p.track ? { track: p.track } : {}), ...(p.music === false ? { music: false } : {}) }
      : p.type === "facecam" ? { kind: "montage", title: p.title ?? `Essai cloud : face cam ${nRush + 1}`, rushIds: [rushIds[nRush++]], brief: { format: p.format ?? "9:16" } }
      : { kind: "post", idea: p.idea, slides: p.slides ?? 5 };
    const r = await api.req("POST", "/api/montage/jobs", { json: { ...body, ...(o.project ? { projectId: o.project } : {}) } });
    rows.push({ id: r.job.id, type: p.type, title: r.job.title, createdAt: r.job.createdAt, state: "en attente" });
    say(`créé : ${r.job.title}`);
  }

  // 3. Suivi jusqu'à la fin (ou le délai).
  const out = resolve(o.out ?? ".");
  const stamp = startedAt.slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");
  const save = (endedAt) => {
    const data = { startedAt, endedAt, worker, rates: costs.rates, reference, plan, rows };
    writeFileSync(join(out, `essai-cloud-${stamp}.json`), JSON.stringify(data, null, 2));
    writeFileSync(join(out, `essai-cloud-${stamp}.md`), report({ ...data, endedAt: endedAt ?? new Date().toISOString() }));
  };
  const deadline = Date.now() + (o.minutes || 300) * 60_000;
  let last = "";
  for (;;) {
    const s = await get("/api/montage").catch((e) => { say(`lecture impossible : ${e.message}`); return null; });
    if (s) {
      const now = new Date(s.now ?? Date.now()).toISOString();
      for (const [i, r] of rows.entries()) {
        const job = s.jobs.find((j) => j.id === r.id);
        rows[i] = observe(r, job, now);
        // Un face cam proposé : validé tout de suite, pour mesurer aussi son rendu final.
        if (rows[i].state === "à valider" && job) {
          const n = job.versions[job.versions.length - 1].n;
          await api.req("PATCH", `/api/montage/jobs/${r.id}`, { json: { approve: n } }).then(() => { rows[i].state = "rendu final"; }).catch((e) => say(`validation de ${r.title} : ${e.message}`));
        }
      }
      if (s.worker?.online && !o.macOk) say("attention : le Mac vient de se connecter, l'essai n'est plus « Mac éteint »");
      const line = rows.map((r) => `${r.type[0]}:${r.state}`).join(" ");
      if (line !== last) { say(`${now.slice(11, 19)} ${line}`); last = line; }
      save();
      if (rows.every((r) => ["fini", "échec", "supprimé"].includes(r.state))) { save(now); break; }
    }
    if (Date.now() > deadline) { say("délai dépassé : rapport en l'état"); save(new Date().toISOString()); break; }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  say(`\nRapport : ${join(out, `essai-cloud-${stamp}.md`)}`);
}

if (process.argv[1]?.endsWith("essai-cloud.mjs")) {
  main().catch((e) => { console.error("✘", e.message); process.exit(1); });
}
