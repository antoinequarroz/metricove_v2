// Client de l'API Metricove (contrat : docs/MONTAGE.md). Uniquement des requêtes sortantes.
import { open, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { basename } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { addUsage, log } from "./util.mjs";

const CHUNK = 8 * 1024 * 1024; // le serveur refuse les corps de plus de 10 Mo
/** Délais des requêtes (ms) : une requête simple, un morceau de 8 Mo envoyé. Une requête `raw` (flux) n'en a pas par défaut. */
export const REQ_TIMEOUT = Object.freeze({ json: 60_000, chunk: 180_000 });
/** Envoi direct vers le stockage objet (METRI-68) : 10 min, plus 1 min par 25 Mo (une connexion lente d'au moins ~400 ko/s). */
export const directTimeout = (size) => 600_000 + Math.ceil(size / 25e6) * 60_000;

/** Le signal d'une requête : son délai, plus l'annulation du job s'il y en a une. */
function requestSignal(timeoutMs, signal) {
  const list = [timeoutMs ? AbortSignal.timeout(timeoutMs) : null, signal || null].filter(Boolean);
  if (list.length < 2) return list[0];
  if (typeof AbortSignal.any === "function") return AbortSignal.any(list);
  const c = new AbortController();
  for (const s of list) { if (s.aborted) { c.abort(s.reason); break; } s.addEventListener("abort", () => c.abort(s.reason), { once: true }); }
  return c.signal;
}

export class Api {
  constructor(cfg, { dryRun = false } = {}) {
    this.base = cfg.metricoveUrl.replace(/\/$/, "");
    this.token = cfg.apiToken;
    this.dryRun = dryRun;
    this.cloud = process.env.MONTAGE_CLOUD === "1";
    if (!this.token) throw new Error("Jeton API introuvable : mettez API_TOKEN=… dans apiTokenFile, ou METRICOVE_API_TOKEN.");
  }

  /**
   * Une requête. `timeoutMs` : délai de toute la requête, corps de la réponse compris (60 s par défaut, aucun pour une
   * requête `raw` lue en flux, comme le téléchargement d'un rush) ; `signal` : l'annulation du job (sa raison remonte).
   * Un délai dépassé donne une erreur claire en français, `code = "TIMEOUT"`.
   */
  async req(method, path, { json, body, headers = {}, raw = false, write = method !== "GET", timeoutMs = raw ? 0 : REQ_TIMEOUT.json, signal, redirect } = {}) {
    if (this.dryRun && write && !/\/worker\/(claim|cloud)$/.test(path)) {
      log(`(essai à blanc) ${method} ${path}`, json ? JSON.stringify(json).slice(0, 300) : "");
      return null;
    }
    const h = { Authorization: `Bearer ${this.token}`, ...(this.cloud ? { "X-Metricove-Worker": "cloud" } : {}), ...headers };
    if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    try {
      const r = await fetch(this.base + path, { method, headers: h, body, duplex: body && typeof body !== "string" ? "half" : undefined, signal: requestSignal(timeoutMs, signal), ...(redirect ? { redirect } : {}) });
      if (raw) return r;
      if (r.status === 204) return null;
      const text = await r.text();
      if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${text.slice(0, 300)}`), { status: r.status, body: text.slice(0, 2000) });
      return text ? JSON.parse(text) : null;
    } catch (e) {
      if (signal?.aborted && signal.reason instanceof Error) throw signal.reason;
      if (e?.name === "TimeoutError" || (e?.name === "AbortError" && !signal?.aborted)) {
        throw Object.assign(new Error(`${method} ${path} : pas de réponse de Metricove en ${Math.round(timeoutMs / 1000)} s.`), { code: "TIMEOUT" });
      }
      throw e;
    }
  }

  /**
   * Voix off (worker 0.19.0) : Metricove lit `text` avec la voix choisie (ElevenLabs ou Google, clés gardées sur le
   * serveur). Renvoie { bytes (Buffer), ext ("mp3" | "wav") }.
   */
  async tts({ provider, voiceId, text }, { signal } = {}) {
    const r = await this.req("POST", "/api/audio/tts", { json: { provider, voiceId, text }, raw: true, timeoutMs: 120_000, signal });
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      let msg = body.slice(0, 300);
      try { msg = JSON.parse(body).error || msg; } catch { /* texte brut */ }
      throw Object.assign(new Error(`Voix off : ${msg || r.status}`), { status: r.status });
    }
    addUsage(provider === "google" ? { ttsGoogle: String(text || "").length } : { ttsEleven: String(text || "").length });
    const ext = r.headers.get("x-audio-ext") === "wav" || /wav/.test(r.headers.get("content-type") || "") ? "wav" : "mp3";
    return { bytes: Buffer.from(await r.arrayBuffer()), ext };
  }

  /** Musique composée par Metricove (ElevenLabs Music ou Lyria) et rangée dans Ressources → Musique : renvoie l'élément { id, … }. */
  async composeMusic({ prompt, provider, seconds, name, tags }, { signal } = {}) {
    const r = await this.req("POST", "/api/audio/music", { json: { prompt, seconds, name, tags, ...(provider ? { provider } : {}) }, timeoutMs: 300_000, signal });
    if (!r?.item?.id) throw new Error("Metricove n'a pas renvoyé la musique.");
    addUsage({ musicS: Number(r.item.duration) || Number(seconds) || 0 });
    return r.item;
  }

  /**
   * `speed` : { frameMs, writeS } appris par le Mac (reel vidéo) ; le site en tire « prête dans environ 5 min ».
   * Le worker cloud a sa propre adresse : un site d'avant METRI-66 répond 404 au lieu de le prendre pour le Mac.
   */
  claim(version, tracks, brolls, speed, { claude } = {}) {
    // `claude` (METRI-69) : "local" si la machine a sa propre connexion de Claude, "none" sinon (le site ne lui confie
    // alors une tâche que s'il a une clé à lui donner).
    if (this.cloud) return this.req("POST", "/api/montage/worker/cloud", { json: { version, ...(speed ? { speed } : {}), ...(claude ? { claude } : {}) } });
    return this.req("POST", "/api/montage/worker/claim", { json: { worker: "mac", version, ...(tracks ? { tracks } : {}), ...(brolls ? { brolls } : {}), ...(speed ? { speed } : {}) } });
  }
  patch(id, data) { return this.req("PATCH", `/api/montage/jobs/${id}`, { json: data }); }
  /** Étape et avancement ; `extra` = champs du reel vidéo (phase, phases, eta, frames, beats, done), ignorés par un ancien serveur. */
  step(id, step, progress, extra = {}) { return this.patch(id, { step, progress, ...extra }).catch((e) => log("étape non envoyée :", e.message)); }
  /**
   * Planche d'images du reel vidéo (data:image/jpeg;base64,…) et ses tuiles [{ id, t }]. Un ancien serveur répond 404 :
   * avalé, comme toute autre erreur (la planche n'est qu'un aperçu), SAUF un 409 (passage terminé : `run` ne
   * correspond plus) et l'annulation du job, relancés pour que le job s'arrête. Renvoie true si elle est arrivée.
   * `o.run` : le run.startedAt de la réclamation ; `o.signal` : l'annulation du job.
   */
  board(id, image, frames, { run, signal } = {}) {
    return this.req("POST", `/api/montage/jobs/${id}/board`, { json: { image, frames, ...(run !== undefined ? { run } : {}) }, signal }).then(() => true, (e) => {
      if (e?.status === 409 || signal?.aborted) throw e;
      log(/→ 404/.test(String(e.message)) ? "planche ignorée : Metricove ne la connaît pas encore" : `planche non envoyée : ${e.message}`);
      return false;
    });
  }
  /** La tâche vue par le site ({ job, worker, now } d'un serveur récent, la tâche seule d'un ancien) ; null si elle n'existe plus. */
  async job(id, { signal } = {}) {
    const r = await this.req("GET", `/api/montage/jobs/${id}`, { raw: true, timeoutMs: 30_000, signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GET /api/montage/jobs/${id} → ${r.status}`);
    const j = await r.json();
    return j && typeof j === "object" && j.job && typeof j.job === "object" ? j.job : j;
  }
  /** Échec de la tâche ; `run` (reel vidéo) : le run.startedAt de la réclamation (un 409 dit que le passage était déjà fini). */
  fail(id, error, run) { return this.patch(id, { status: "failed", error: String(error).slice(0, 2000), ...(run !== undefined ? { run } : {}) }); }
  /** `o.signal` : l'annulation du job (reel vidéo). */
  addVersion(id, data, { signal } = {}) { return this.req("POST", `/api/montage/jobs/${id}/versions`, { json: data, signal }); }
  /** Aperçu d'une version modifiée ; `broll` = plans trouvés (source, ref, thumb), réenregistrés dans la version. */
  setPreview(id, n, upload, broll, more = {}, { signal } = {}) { return this.req("POST", `/api/montage/jobs/${id}/versions/${n}/preview`, { json: { upload, ...(broll ? { broll } : {}), ...more }, signal }); }
  final(id, upload, title, notes) { return this.req("POST", `/api/montage/jobs/${id}/final`, { json: { upload, title, ...(notes ? { notes } : {}) } }); }
  /** Vidéo de plus dans la bibliothèque (formats en plus du rendu final). Renvoie { media }. */
  addMedia(upload, title) { return this.req("POST", "/api/media", { json: { upload, title } }); }
  /** Un fichier de plus dans la bibliothèque Illustrations ou Bruitages (worker 0.16.0). Renvoie { item }. */
  addAsset(kind, bytes, { name, tags = [], styles = [], type = "application/octet-stream" } = {}) {
    const q = new URLSearchParams({ kind, name: String(name || "").slice(0, 80), source: "claude" });
    if (tags.length) q.set("tags", tags.join(","));
    if (styles.length) q.set("styles", styles.join(","));
    return this.req("POST", `/api/library?${q}`, { body: bytes, headers: { "Content-Type": type } });
  }
  scan(rushes) {
    if (this.cloud) throw new Error("Le worker cloud n'envoie jamais d'inventaire de rushes.");
    return this.req("POST", "/api/montage/rushes/scan", { json: { rushes } });
  }
  freeRush(id) { return this.req("DELETE", `/api/montage/rushes/${id}/file`); }

  /**
   * Télécharge un rush « upload » vers `dest` en flux (sans tout charger en mémoire). Un rush rangé dans le stockage
   * objet (METRI-68) répond par une redirection vers un lien signé : suivi ici, SANS le jeton (il n'a rien à faire là-bas).
   */
  async downloadRush(id, dest) {
    let r = await this.req("GET", `/api/montage/rushes/${id}/file`, { raw: true, redirect: "manual" });
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (to) {
      await r.body?.cancel();
      r = await fetch(new URL(to, this.base));
    }
    if (!r.ok) throw new Error(`téléchargement du rush ${id} → ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(dest));
  }

  /**
   * Envoie un fichier par morceaux de 8 Mo ; renvoie l'id d'envoi à passer aux autres appels. `onChunk(envoyé, total)`
   * après chaque morceau ; `o.signal` : l'annulation du job. Chaque morceau a 3 min au plus.
   */
  async upload(file, name = basename(file), onChunk, { signal } = {}) {
    const { size } = await stat(file);
    if (this.dryRun) { log(`(essai à blanc) envoi de ${name} (${(size / 1e6).toFixed(1)} Mo)`); return "essai-a-blanc"; }
    // Avec un stockage objet sur le serveur (METRI-68), le fichier y va directement par un lien signé, sans passer par
    // le disque du serveur. Un serveur sans stockage objet (ou plus ancien) ignore `direct` : envoi par morceaux.
    const start = await this.req("POST", "/api/uploads", { json: { name, size, direct: true }, signal });
    if (start?.put) {
      try {
        await this.putDirect(start.put, file, size, { signal });
        await this.req("POST", `/api/uploads/${start.id}`, { signal });
        onChunk?.(size, size);
        return start.id;
      } catch (e) {
        if (signal?.aborted) throw e;
        log(`envoi direct de ${name} raté (${e.message}) : envoi par morceaux`);
      }
      return this.uploadChunks(file, name, size, onChunk, { signal });
    }
    // Pas de lien : l'envoi ouvert est un envoi par morceaux ordinaire.
    return this.uploadChunks(file, name, size, onChunk, { signal, id: start.id });
  }

  /** PUT du fichier entier vers le lien signé du stockage objet (sans le jeton de Metricove). */
  async putDirect(url, file, size, { signal } = {}) {
    const timeoutMs = directTimeout(size);
    try {
      const r = await fetch(url, {
        method: "PUT", headers: { "content-length": String(size), "content-type": /\.mov$/i.test(file) ? "video/quicktime" : "video/mp4" },
        body: Readable.toWeb(createReadStream(file)), duplex: "half", signal: requestSignal(timeoutMs, signal),
      });
      const text = await r.text().catch(() => "");
      if (!r.ok) throw new Error(`stockage objet → ${r.status} ${text.slice(0, 200)}`);
    } catch (e) {
      if (signal?.aborted && signal.reason instanceof Error) throw signal.reason;
      if (e?.name === "TimeoutError") throw new Error(`stockage objet : envoi pas fini en ${Math.round(timeoutMs / 60_000)} min`);
      throw e;
    }
  }

  /** Envoi par morceaux de 8 Mo vers /api/uploads (sans stockage objet, ou si l'envoi direct a échoué). */
  async uploadChunks(file, name, size, onChunk, { signal, id } = {}) {
    if (!id) ({ id } = await this.req("POST", "/api/uploads", { json: { name, size }, signal }));
    const fh = await open(file, "r");
    try {
      const buf = Buffer.alloc(CHUNK);
      for (let offset = 0; offset < size; ) {
        const { bytesRead } = await fh.read(buf, 0, CHUNK, offset);
        const res = await this.req("PUT", `/api/uploads/${id}?offset=${offset}`, {
          body: buf.subarray(0, bytesRead), headers: { "Content-Type": "application/octet-stream" }, timeoutMs: REQ_TIMEOUT.chunk, signal,
        });
        offset += bytesRead;
        if (res && typeof res.received === "number" && res.received !== offset) throw new Error(`envoi désynchronisé (${res.received} ≠ ${offset})`);
        onChunk?.(offset, size);
      }
    } finally { await fh.close(); }
    return id;
  }
}
