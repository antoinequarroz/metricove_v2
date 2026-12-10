import "server-only";
import fs from "node:fs";
import path from "node:path";
import { BUILTIN_SFX, DEFAULT_AUDIO, DEFAULT_CAPTIONS, MAX_SFX, MAX_STAGES, STAGE_ANIMS, STAGE_KINDS, type Sfx, type Stage, JOB_PHASES, MAX_TEXTS, MUSIC_FADE, REEL_ACTORS, REEL_BRIDGES, REEL_BRIDGES_V1, REEL_CAMERAS, REEL_FPB_RANGE, REEL_LAYOUTS, REEL_LAYOUTS_V1, REEL_SCREENS, REEL_SHAPES, REEL_SOURCES, REEL_SURFACES, REEL_TARGETS, REEL_VIDEO, REEL_ZONES, VIDEO_BEAT_ID, VIDEO_BOARD, VIDEO_ENGINES, VIDEO_LIMITS, VIDEO_MOMENT_ID, VIDEO_WORKER, isVideoJob, type AudioSettings, type FreeText, type MusicCue, type Broll, type CaptionStyle, type Edl, type EdlWord, type JobAction, type JobPhase, type JobRun, type MontageFormat, type MontageJob, type MontageMark, type MontageVersion, type ReelBeat, type ReelBridge, type ReelCode, type ReelEngine, type ReelFx, type ReelLayout, type ReelMoment, type ReelPlan, type ReelScene, type ReelVideo, type Rush, type WorkerSpeed } from "@/lib/montage";
import { usualKey, type UsualSeconds } from "@/lib/job-progress";
import { atLeast } from "@/lib/worker-version";
import type { Look } from "@/lib/profiles";
import { DATA_DIR, db, listProjects, setSetting, spaceOfProject } from "./db";
import { currentSpace, MAIN_SPACE, runInSpace } from "./space";
import { removeSources } from "./sources";
import { deleteObject, downloadTo, isStored, keyOf, objectSize, presign, putFile, STORED, storeConfig } from "./object-store";
import { mimeOfFile } from "@/lib/formats";

/* ---------- Tables ---------- */

let ready = false;
function init() {
  if (ready) return db();
  const conn = db();
  conn.exec(`
    create table if not exists rushes (
      id text primary key,
      name text not null,
      origin text not null,
      size integer not null default 0,
      duration real,
      path text,
      thumb text,
      file text,
      created_at text not null
    );
    create table if not exists montage_jobs (
      id text primary key,
      data text not null,
      claimed_at integer,
      created_at text not null
    );
    create table if not exists uploads (
      id text primary key,
      name text not null,
      size integer not null,
      received integer not null default 0,
      created_at integer not null
    );
    create table if not exists kv (key text primary key, value text not null);
  `);
  // Direct uploads (METRI-68): the file goes from the worker straight to object storage, under `key`.
  if (!(conn.prepare("pragma table_info(uploads)").all() as { name: string }[]).some((c) => c.name === "key")) conn.exec("alter table uploads add column key text");
  // Espaces clients (METRI-72): an upload belongs to the space that started it (null: a render machine's, any space).
  if (!(conn.prepare("pragma table_info(uploads)").all() as { name: string }[]).some((c) => c.name === "space_id")) conn.exec("alter table uploads add column space_id text");
  ready = true;
  return conn;
}

export const dir = (...parts: string[]) => {
  const d = path.join(DATA_DIR, ...parts);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/* ---------- Chunked uploads ---------- */

/** Bigger bodies are cut by the Next.js middleware, so files come in chunks. */
export const CHUNK_MAX = 8 * 1024 * 1024;
/** Keep this much disk free on the server, whatever happens. */
const DISK_RESERVE = 1024 * 1024 * 1024;

export function freeDisk() {
  try {
    const s = fs.statfsSync(DATA_DIR);
    return s.bavail * s.bsize;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

type UploadRow = { id: string; name: string; size: number; received: number; created_at: number; key: string | null };

const uploadPath = (id: string) => path.join(dir("uploads"), `${path.basename(id)}.part`);

/** How long the worker has to send a direct upload (a slow home connection and a long video). */
const DIRECT_PUT_HOURS = 6;

/**
 * Starts an upload. By default the file comes in chunks to PUT /api/uploads/:id. With `direct` and object storage set
 * (METRI-68), it goes straight to the bucket instead: the answer carries `put`, a signed link the sender PUTs the
 * whole file to, then POST /api/uploads/:id says it is there. Without object storage, `direct` is ignored.
 */
export function createUpload(name: string, size: number, opts: { direct?: boolean } = {}) {
  cleanUploads();
  if (!Number.isFinite(size) || size <= 0) throw new UploadError("Taille de fichier invalide", 400);
  const cfg = opts.direct ? storeConfig() : undefined;
  if (!cfg && freeDisk() - size < DISK_RESERVE) throw new UploadError("Le serveur n'a plus assez de place pour ce fichier", 507);
  const id = crypto.randomUUID();
  const clean = path.basename(name).slice(0, 200);
  // Under media/: a library video stays where it landed (no copy); a lifecycle rule on uploads/ would lose it.
  const key = cfg ? `media/${id}${path.extname(clean).toLowerCase().replace(/[^.a-z0-9]/g, "") || ".mp4"}` : null;
  init()
    .prepare("insert into uploads (id, name, size, received, created_at, key, space_id) values (?, ?, ?, 0, ?, ?, ?)")
    .run(id, clean, Math.round(size), Date.now(), key, currentSpace());
  if (!cfg || !key) {
    fs.writeFileSync(uploadPath(id), "");
    return { id };
  }
  return { id, put: presign(cfg, "PUT", key, DIRECT_PUT_HOURS * 3600) };
}

export class UploadError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function getUpload(id: string) {
  const u = init().prepare("select * from uploads where id = ?").get(id) as (UploadRow & { space_id: string | null }) | undefined;
  const space = currentSpace();
  // Another space's upload does not exist for this request; a render machine (no space) sees them all.
  return u && (!space || !u.space_id || u.space_id === space) ? u : undefined;
}

export function appendUpload(id: string, offset: number, chunk: Buffer) {
  const u = getUpload(id);
  if (!u) throw new UploadError("Envoi introuvable", 404);
  if (u.key) throw new UploadError("Envoi direct : le fichier va au lien signé reçu, puis POST /api/uploads/:id", 409);
  if (offset !== u.received) throw new UploadError(`Morceau attendu à l'octet ${u.received}`, 409);
  if (chunk.length > CHUNK_MAX) throw new UploadError("Morceau trop gros (8 Mo maximum)", 413);
  if (u.received + chunk.length > u.size) throw new UploadError("Le fichier dépasse la taille annoncée", 400);
  fs.appendFileSync(uploadPath(id), chunk);
  const received = u.received + chunk.length;
  init().prepare("update uploads set received = ? where id = ?").run(received, id);
  return { received, complete: received === u.size };
}

/** The sender says a direct upload is in the bucket: it counts once its size there is the one announced. */
export async function completeDirectUpload(id: string) {
  const u = getUpload(id);
  if (!u) throw new UploadError("Envoi introuvable", 404);
  if (!u.key) throw new UploadError("Cet envoi n'est pas un envoi direct", 409);
  const cfg = storeConfig();
  if (!cfg) throw new UploadError("Le stockage objet n'est plus configuré sur le serveur (variables S3_*)", 503);
  const size = await objectSize(cfg, u.key).catch((e) => {
    throw new UploadError((e as Error).message, 502);
  });
  if (size === undefined) throw new UploadError("Le fichier n'est pas dans le stockage objet", 409);
  if (size !== u.size) throw new UploadError(`Taille différente dans le stockage objet (${size} au lieu de ${u.size} octets)`, 409);
  init().prepare("update uploads set received = size where id = ?").run(id);
  return { received: u.size, complete: true };
}

/**
 * Brings a finished direct upload onto the server's disk, so that it is taken like any other (takeUpload): for what is
 * kept on the disk (a version's preview, a photo). `keepVideo` leaves a video in the bucket: the library takes it from
 * there (ingestStoredVideo). Does nothing for a chunked upload or an unknown id: takeUpload then says what is wrong.
 */
export async function materializeUpload(id: unknown, opts: { keepVideo?: boolean } = {}) {
  if (typeof id !== "string") return;
  const u = getUpload(id);
  if (!u?.key || u.received !== u.size) return;
  if (opts.keepVideo && /\.(mp4|mov|m4v)$/i.test(u.key)) return;
  const cfg = storeConfig();
  if (!cfg) throw new UploadError("Le stockage objet n'est plus configuré sur le serveur (variables S3_*)", 503);
  if (freeDisk() - u.size < DISK_RESERVE) throw new UploadError("Le serveur n'a plus assez de place pour ce fichier", 507);
  try {
    await downloadTo(cfg, u.key, uploadPath(id));
  } catch (e) {
    fs.rmSync(uploadPath(id), { force: true });
    throw new UploadError((e as Error).message, 502);
  }
  // Only if nobody took or dropped it meanwhile.
  if (init().prepare("update uploads set key = null where id = ? and key = ?").run(id, u.key).changes) await deleteObject(cfg, u.key).catch(() => {});
  else fs.rmSync(uploadPath(id), { force: true });
}

/**
 * Takes a finished upload and forgets it: `file` is its temporary path on the disk, or, for a direct upload still in
 * the bucket, `key` is its object (and `file` names nothing).
 */
export function takeUpload(id: string) {
  const u = getUpload(id);
  if (!u) throw new UploadError("Envoi introuvable", 404);
  if (u.received !== u.size) throw new UploadError("Envoi incomplet", 409);
  init().prepare("delete from uploads where id = ?").run(id);
  return { file: uploadPath(id), name: u.name, size: u.size, ...(u.key ? { key: u.key } : {}) };
}

/** Deletes the object of a direct upload nobody took. A failure is logged, never thrown. */
function dropObject(key: string | null) {
  const cfg = key ? storeConfig() : undefined;
  if (cfg && key) void deleteObject(cfg, key).catch((e) => console.error("[stockage]", (e as Error).message));
}

/** Forgets an upload nobody will take (a video refused because its run is over): frees the disk now, not in 24 hours. */
export function dropUpload(id: unknown) {
  const u = typeof id === "string" ? getUpload(id) : undefined;
  if (!u) return;
  init().prepare("delete from uploads where id = ?").run(u.id);
  fs.rmSync(uploadPath(u.id), { force: true });
  dropObject(u.key);
}

/** Unfinished or unused uploads are deleted after 24 hours. */
function cleanUploads() {
  const old = init()
    .prepare("select id, key from uploads where created_at < ?")
    .all(Date.now() - 24 * 3600_000) as { id: string; key: string | null }[];
  for (const { id, key } of old) {
    fs.rmSync(uploadPath(id), { force: true });
    init().prepare("delete from uploads where id = ?").run(id);
    dropObject(key);
  }
}

export function moveInto(from: string, to: string) {
  try {
    fs.renameSync(from, to);
  } catch {
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

/* ---------- Rushes ---------- */

type RushRow = { id: string; name: string; origin: Rush["origin"]; size: number; duration: number | null; path: string | null; thumb: string | null; file: string | null; created_at: string };

const toRush = (r: RushRow): Rush => ({
  id: r.id,
  name: r.name,
  origin: r.origin,
  size: r.size,
  duration: r.duration ?? undefined,
  path: r.path ?? undefined,
  thumb: r.thumb ?? undefined,
  createdAt: r.created_at,
});

export function listRushes(): Rush[] {
  return (init().prepare("select * from rushes order by created_at desc").all() as RushRow[]).map(toRush);
}

export function getRushRow(id: string) {
  return init().prepare("select * from rushes where id = ?").get(id) as RushRow | undefined;
}

/** A video filmed in the Studio or sent from the phone. It waits on the server for the Mac. */
export function addUploadedRush(uploadId: string, name?: string, duration?: number) {
  const up = takeUpload(uploadId);
  const id = crypto.randomUUID();
  const ext = path.extname(up.name).toLowerCase() || ".webm";
  const file = `${id}${ext}`;
  moveInto(up.file, path.join(dir("rushes"), file));
  init()
    .prepare("insert into rushes (id, name, origin, size, duration, file, created_at) values (?, ?, 'upload', ?, ?, ?, ?)")
    .run(id, (name || up.name).slice(0, 200), up.size, Number.isFinite(duration) ? duration : null, file, new Date().toISOString());
  return toRush(getRushRow(id)!);
}

/** Path on the disk of a rush waiting for the Mac, or undefined (none, or in object storage: rushUrl). */
export const rushFile = (r: RushRow) => (r.file && !isStored(r.file) ? path.join(dir("rushes"), path.basename(r.file)) : undefined);

/** A short link that downloads a rush from object storage (METRI-68), or undefined for a rush on the disk. */
export function rushUrl(r: RushRow, hours = 1) {
  const cfg = storeConfig();
  if (!cfg || !isStored(r.file)) return undefined;
  return presign(cfg, "GET", keyOf(r.file), hours * 3600, { query: { "response-content-type": rushType(r.file) } });
}

/** A Studio take is a WebM (mimeOfFile knows only the library's formats). */
const rushType = (file: string) => (/\.webm$/i.test(file) ? "video/webm" : (mimeOfFile(file) ?? "application/octet-stream"));

/** Removes the file of a rush, from the disk or from object storage. */
function removeRushFile(r: RushRow) {
  const f = rushFile(r);
  if (f) fs.rmSync(f, { force: true });
  if (isStored(r.file)) dropObject(keyOf(r.file));
}

/** The Mac fetched the file: free the server. The rush stays listed until the Mac reports it in its folder. */
export function releaseRushFile(id: string) {
  const r = getRushRow(id);
  if (!r) return false;
  removeRushFile(r);
  init().prepare("update rushes set file = null where id = ?").run(id);
  return true;
}

const rushOffload = globalThis as unknown as { __metricoveRushOffload?: boolean };

/**
 * Moves the rushes filmed in the Studio or sent from the phone to object storage (METRI-68), `max` at a time, the
 * oldest first, as offloadMedia does for the library: the row points to the object once it is sent and its size
 * checked, then the disk copy goes. The Mac then downloads it from the bucket. Does nothing without object storage.
 */
export async function offloadRushes(max = 3) {
  const cfg = storeConfig();
  if (!cfg || rushOffload.__metricoveRushOffload) return 0;
  rushOffload.__metricoveRushOffload = true;
  let moved = 0;
  try {
    const rows = init()
      .prepare(`select * from rushes where file is not null and file not like '${STORED}%' order by created_at limit ?`)
      .all(max) as RushRow[];
    for (const r of rows) {
      const local = rushFile(r);
      let size = 0;
      try {
        size = local ? fs.statSync(local).size : 0;
      } catch {}
      if (!local || !size || !r.file) continue;
      const key = `rushes/${path.basename(r.file)}`;
      try {
        await putFile(cfg, key, local, rushType(r.file));
        if ((await objectSize(cfg, key)) !== size) throw new Error("taille différente après l'envoi");
      } catch (e) {
        console.error(`[stockage] rush ${r.file} reste sur le disque : ${(e as Error).message}`);
        continue;
      }
      // Only if the rush still has this file (the Mac may have taken it, or it was deleted, meanwhile).
      if (init().prepare("update rushes set file = ? where id = ? and file = ?").run(`${STORED}${key}`, r.id, r.file).changes) {
        fs.rmSync(local, { force: true });
        moved++;
      } else dropObject(key);
    }
  } finally {
    rushOffload.__metricoveRushOffload = false;
  }
  return moved;
}

type ScanItem = { path: string; name?: string; size?: number; duration?: number; mtime?: string; thumb?: string; from?: string };

/** The Mac reports the videos in its folder. Replaces the list of "mac" rushes, keeping ids stable by path. */
export function scanRushes(items: ScanItem[]) {
  const conn = init();
  const existing = conn.prepare("select * from rushes where origin = 'mac'").all() as RushRow[];
  const byPath = new Map(existing.map((r) => [r.path, r]));
  const seen = new Set<string>();
  const tx = conn.transaction(() => {
    for (const it of items) {
      if (!it.path || seen.has(it.path)) continue;
      seen.add(it.path);
      const thumb = typeof it.thumb === "string" && it.thumb.startsWith("data:image/") && it.thumb.length < 60_000 ? it.thumb : null;
      const fields = {
        name: (it.name || path.basename(it.path)).slice(0, 200),
        size: Math.round(it.size ?? 0),
        duration: Number.isFinite(it.duration) ? it.duration! : null,
        path: it.path,
        thumb,
      };
      const prev = byPath.get(it.path);
      const from = it.from ? getRushRow(it.from) : undefined;
      if (prev) {
        conn.prepare("update rushes set name=@name, size=@size, duration=@duration, thumb=coalesce(@thumb, thumb) where id=@id").run({ ...fields, id: prev.id });
      } else if (from) {
        // A Studio take now stored on the Mac: same id, so jobs keep pointing to it.
        removeRushFile(from);
        conn
          .prepare("update rushes set origin='mac', name=@name, size=@size, duration=coalesce(@duration, duration), path=@path, thumb=coalesce(@thumb, thumb), file=null where id=@id")
          .run({ ...fields, id: from.id });
      } else {
        conn
          .prepare("insert into rushes (id, name, origin, size, duration, path, thumb, created_at) values (@id, @name, 'mac', @size, @duration, @path, @thumb, @createdAt)")
          .run({ ...fields, id: crypto.randomUUID(), createdAt: it.mtime && !Number.isNaN(Date.parse(it.mtime)) ? new Date(it.mtime).toISOString() : new Date().toISOString() });
      }
    }
    // Files gone from the Mac folder.
    for (const r of existing) if (!seen.has(r.path ?? "")) conn.prepare("delete from rushes where id = ?").run(r.id);
  });
  tx();
  return listRushes().filter((r) => r.origin === "mac").length;
}

export function deleteRush(id: string) {
  const r = getRushRow(id);
  if (!r) return false;
  removeRushFile(r);
  init().prepare("delete from rushes where id = ?").run(id);
  return true;
}

/* ---------- Jobs ---------- */

type JobRow = { id: string; data: string; claimed_at: number | null; created_at: string };

/**
 * Runs what a worker sends in the space of the job's project (METRI-72): the video it makes, the posts it fills go
 * there, never to Antoine's space. A person's request keeps its own space.
 */
export function inJobSpace<T>(job: Pick<MontageJob, "projectId">, fn: () => T): T {
  return currentSpace() ? fn() : runInSpace(spaceOfProject(job.projectId), fn);
}

export function listJobs(): MontageJob[] {
  const jobs = (init().prepare("select * from montage_jobs order by created_at desc").all() as JobRow[]).map((r) => JSON.parse(r.data) as MontageJob);
  // Espaces clients (METRI-72): a request sees the jobs of its projects; jobs without a project are Antoine's.
  const space = currentSpace();
  if (!space) return jobs;
  const mine = new Set(listProjects().map((p) => p.id));
  return jobs.filter((j) => (j.projectId ? mine.has(j.projectId) : space === MAIN_SPACE));
}

export function getJob(id: string): MontageJob | undefined {
  const r = init().prepare("select * from montage_jobs where id = ?").get(id) as JobRow | undefined;
  const job = r ? (JSON.parse(r.data) as MontageJob) : undefined;
  const space = currentSpace();
  if (!job || !space) return job;
  return (job.projectId ? listProjects().some((p) => p.id === job.projectId) : space === MAIN_SPACE) ? job : undefined;
}

export function saveJob(job: MontageJob, claimed?: number | null) {
  job.updatedAt = new Date().toISOString();
  const conn = init();
  conn
    .prepare(
      `insert into montage_jobs (id, data, claimed_at, created_at) values (@id, @data, @claimed, @createdAt)
       on conflict(id) do update set data = excluded.data${claimed === undefined ? "" : ", claimed_at = excluded.claimed_at"}`,
    )
    .run({ id: job.id, data: JSON.stringify(job), claimed: claimed ?? null, createdAt: job.createdAt });
  return job;
}

export function deleteJob(id: string) {
  // The documents a reading request was made of go with it.
  const job = getJob(id);
  if (job?.brand && job.projectId) removeSources(job.projectId, job.brand.files.map((f) => f.id));
  init().prepare("delete from montage_jobs where id = ?").run(id);
  setSetting(`review:${id}`, undefined);
  fs.rmSync(path.join(DATA_DIR, "montage", path.basename(id)), { recursive: true, force: true });
}

/** A claim without news for this long is given again (Mac asleep, crash). */
const CLAIM_STALE = 15 * 60_000;
/** Same for a video job held by a worker ≥ 0.15.0: it reports every 15 s, and workDir/worker.lock keeps it alone on its Mac. */
const CLAIM_STALE_FAST = 90_000;
/** The first worker whose video jobs report every 15 s (the first VIDEO_WORKER, which has moved on since: 0.22.0, engine 2). */
const FAST_BEAT_WORKER = "0.15.0";

/**
 * Does the worker that holds this job report every 15 s? Only a video job run by a worker ≥ 0.15.0 does (its own
 * progress heartbeat); every other path of that same worker (script, caption, post, cover, face-cam edit, reels of
 * scenes) and every older worker still report once a minute.
 */
const fastBeat = (job: MontageJob) => isVideoJob(job) && atLeast(job.run?.by, FAST_BEAT_WORKER);

/** Who asks or reports: the Mac, or the render worker in Docker (METRI-66). It says so with a header. */
export type WorkerKind = "mac" | "cloud";
export const WORKER_HEADER = "x-metricove-worker";
export const workerKind = (req: Request): WorkerKind => (req.headers.get(WORKER_HEADER) === "cloud" ? "cloud" : "mac");

/** A request that waits this long is taken by the Mac even when the cloud is there (busy with another video). */
const CLOUD_HEAD_START = 10 * 60_000;
/** Cloud claims of one request before it is left to the Mac (a render that keeps killing the container). */
const CLOUD_TRIES = 2;
/** A Mac quiet for longer than this no longer keeps the reels that would pick a track in its music folder. */
const MAC_MUSIC_MS = 60 * 60_000;

/** Cloud workers from this version also make carrousels and face-cam edits (METRI-71): older ones only video reels. */
export const CLOUD_MORE_WORKER = "0.31.0";

/**
 * Can the cloud worker make it? A continuous video reel: it needs neither a rush nor a file of the Mac. A music
 * picked in the Mac's folder stays with the Mac (an empty folder has nothing to pick). From CLOUD_MORE_WORKER on
 * (`version`: the cloud worker's, the last one seen when left out), also a carrousel (`post`: Claude only) and a
 * face-cam edit whose rushes were all sent to Metricove (none only in the Mac's folder), with neither B-roll nor
 * music of the Mac's folders.
 */
export function cloudable(job: MontageJob, version: string | undefined = cloudStatus().version): boolean {
  if ((job.cloudTries ?? 0) >= CLOUD_TRIES) return false;
  // « A track of the Mac's folder » waits for the Mac only while it is around: one not heard of for MAC_MUSIC_MS
  // (off since the cloud took over) no longer holds the reels; the cloud makes them with its own music (or none).
  const mac = readWorker();
  const macMusic = !!mac?.tracks?.length && Date.now() - mac.at < MAC_MUSIC_MS;
  if (isVideoJob(job)) {
    if (job.rushIds.length) return false;
    const free = (m: { music?: boolean; track?: string } | undefined) => !m || m.music === false || m.track === "gen" || !!m.track?.startsWith("lib:") || (!m.track && !macMusic);
    return free(job.motion) && job.versions.every((v) => free(v.reel));
  }
  if (!atLeast(version, CLOUD_MORE_WORKER)) return false;
  if (job.kind === "post") return job.action === "post";
  // Reading a strategy, a charte or a start document, the content plans and the plan of the month: Claude alone, no
  // file of the Mac. Before this, they waited for a Mac that is off since the cloud took over.
  if (job.kind === "brand") return job.action === "brand";
  if (job.kind === "plan") return job.action === "plan" || job.action === "month";
  if (job.kind !== "montage" || !job.rushIds.length) return false;
  const rushes = new Map(listRushes().map((r) => [r.id, r]));
  if (!job.rushIds.every((id) => rushes.get(id)?.origin === "upload")) return false;
  return job.versions.every((v) => {
    const music = v.edl.audio?.music;
    return !v.edl.broll?.some((b) => b.source === "mine") && !(music?.on && (music.track || macMusic));
  });
}

/**
 * Gives the oldest waiting job to the worker of version `version`, skipping the jobs it is too old for (`minWorker`;
 * a missing version counts as "0.0.0", so it gets no such job). A claim without news for 15 minutes is given again,
 * or for 90 s for a video job held by a worker ≥ 0.15.0 (fastBeat): a Mac that crashed in the middle of a video takes
 * it back as soon as it returns. Cloud first: the cloud only gets what it can make (cloudable); the Mac leaves that to a
 * cloud that is there, for CLOUD_HEAD_START at most. `run` starts again: the worker that held the job sees `run.startedAt` change and stops.
 */
export function claimJob(version?: string, kind: WorkerKind = "mac"): MontageJob | undefined {
  const conn = init();
  const now = Date.now();
  const cloudThere = kind === "mac" && cloudStatus().online;
  const rows = conn.prepare("select * from montage_jobs where claimed_at is null or claimed_at < ? order by created_at").all(now - CLAIM_STALE_FAST) as JobRow[];
  for (const row of rows) {
    const job: MontageJob = JSON.parse(row.data);
    if (!job.action) continue;
    // Claimed between 90 s and 15 min ago: only given again when it reports every 15 s (it would have reported).
    if (row.claimed_at !== null && row.claimed_at >= now - CLAIM_STALE && !fastBeat(job)) continue;
    // A video job also needs today's VIDEO_WORKER: one asked before a version bump keeps an older minWorker.
    if (!atLeast(version, job.minWorker) || (isVideoJob(job) && !atLeast(version, VIDEO_WORKER))) continue;
    if (kind === "cloud" ? !cloudable(job, version) : cloudThere && now - Date.parse(job.updatedAt) < CLOUD_HEAD_START && cloudable(job)) continue;
    // A video job starts its run from nothing: what an earlier run left (taken back, or a late report) means nothing here.
    if (job.minWorker) job.step = job.progress = undefined;
    if (job.status !== "rendering") job.status = "working";
    job.step = job.step ?? (kind === "cloud" ? "Pris en charge par le rendu cloud" : "Pris en charge par le Mac");
    if (kind === "cloud") job.cloudTries = (job.cloudTries ?? 0) + 1;
    job.error = undefined;
    const at = new Date(now).toISOString();
    job.run = { startedAt: at, ...(kind === "cloud" ? { on: "cloud" as const } : {}), ...(version ? { by: version.slice(0, 20) } : {}), beatAt: at };
    return saveJob(job, now);
  }
  return undefined;
}

/**
 * A write from the worker that belongs to a run that is over: answered 409, nothing is stored. `run` is the
 * `run.startedAt` the worker got with its claim and sends back with each write (worker ≥ 0.15.0, optional): another
 * value means the page stopped that run, or another claim took the job (`queue()` and `release()` clear `run`, a claim
 * sets a new one). Without it (older workers, or a worker that does not send it yet), only a video job (`video`) is
 * checked, by its state: it takes worker writes only while it is claimed, never with no action (stopped, cancelled,
 * finished) nor while it waits in the queue (a new request made after a stop, that nobody has claimed yet). Other jobs
 * keep their old behaviour. Returns the French reason, or undefined when the write is the current run's.
 * A refused write still says the Mac is there: its presence is refreshed (its `busy` job is left as it is, and
 * workerStatus no longer counts it once it is not the Mac's), so that a request queued after a stop never reads « Mac
 * éteint » while the Mac drops the old run. A worker 0.15.0 takes the 409 as the order to stop.
 */
export function staleWrite(job: MontageJob, run: unknown, video = isVideoJob(job), kind: WorkerKind = "mac"): string | undefined {
  let why: string | undefined;
  if (typeof run === "string" && run) why = run === job.run?.startedAt ? undefined : "Ce passage du Mac est terminé (arrêté, repris ou remplacé) : rien n'est enregistré";
  else if (video && (!job.action || job.status === "queued")) why = "Ce reel n'est plus en cours sur le Mac : rien n'est enregistré";
  if (why) workerSeen({}, { kind });
  return why;
}

/** The worker reports progress: keeps the claim alive. */
export function touchJob(id: string) {
  init().prepare("update montage_jobs set claimed_at = ? where id = ? and claimed_at is not null").run(Date.now(), id);
}

/** The job waits for the worker again. */
export function queue(job: MontageJob, action: JobAction) {
  job.action = action;
  job.status = action === "final" ? "rendering" : "queued";
  job.step = undefined;
  job.progress = undefined;
  job.error = undefined;
  job.run = undefined;
  job.cloudTries = undefined;
  return saveJob(job, null);
}

/**
 * A job the cloud could not finish (a video reel; a carrousel or a face-cam edit from METRI-71) goes to the Mac once
 * instead of failing (METRI-66 follow-up): it waits in the
 * queue again, `cloudTries` at CLOUD_TRIES so the cloud never takes it back, with the cloud's error on show until the Mac
 * claims it. Only for a run of the cloud that the Mac can make (no file of the Mac is missing: it has them all) and
 * while the Mac is around; a failure of the Mac itself is final as before. Returns the saved job, or undefined when it
 * does not apply.
 */
export function handToMac(job: MontageJob, kind: WorkerKind, error: string): MontageJob | undefined {
  if (kind !== "cloud" || !job.action) return undefined;
  // A Mac not heard of for MAC_MUSIC_MS (off since the cloud took over) takes nothing back: the request fails here,
  // with the cloud's error on show, instead of waiting for it without a word.
  const mac = readWorker();
  if (!mac || Date.now() - mac.at >= MAC_MUSIC_MS) return undefined;
  job.status = job.action === "final" ? "rendering" : "queued";
  job.step = `Le rendu cloud a échoué, le Mac va le reprendre (${error.slice(0, 160)})`;
  job.progress = undefined;
  job.error = undefined;
  job.run = undefined;
  job.cloudTries = CLOUD_TRIES;
  return saveJob(job, null);
}

/** The worker finished its part. */
export function release(job: MontageJob, status: MontageJob["status"]) {
  // A run that ends well says how long this kind of request takes (the video reels have their own estimate).
  const started = job.run?.startedAt ? Date.parse(job.run.startedAt) : NaN;
  if ((status === "done" || status === "review") && job.action && Number.isFinite(started) && !isVideoJob(job)) noteDuration(usualKey(job), (Date.now() - started) / 1000);
  job.action = null;
  job.status = status;
  job.step = undefined;
  job.progress = undefined;
  job.run = undefined;
  job.cloudTries = undefined;
  return saveJob(job, null);
}

const USUAL_KEEP = 8;
const USUAL_MIN = 3;

function readDurations(): Record<string, number[]> {
  const r = init().prepare("select value from kv where key = 'usual-seconds'").get() as { value: string } | undefined;
  try {
    const v = r ? JSON.parse(r.value) : {};
    return v && typeof v === "object" ? (v as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

/** Keeps the last runs of each kind of request: 3 s to 1 h, anything else is a clock gone wrong. */
function noteDuration(key: string, seconds: number) {
  if (!(seconds >= 3 && seconds <= 3600)) return;
  const all = readDurations();
  all[key] = [...(Array.isArray(all[key]) ? all[key] : []), Math.round(seconds)].slice(-USUAL_KEEP);
  init()
    .prepare("insert into kv (key, value) values ('usual-seconds', ?) on conflict(key) do update set value = excluded.value")
    .run(JSON.stringify(all));
}

/** What each kind of request usually takes here, shortest and longest of its last runs (3 at least). */
export function usualSeconds(): UsualSeconds {
  const out: UsualSeconds = {};
  for (const [key, list] of Object.entries(readDurations())) {
    const runs = (Array.isArray(list) ? list : []).filter((n) => typeof n === "number" && n > 0).sort((a, b) => a - b);
    if (runs.length >= USUAL_MIN) out[key] = [runs[0], runs[runs.length - 1]];
  }
  return out;
}

const intIn = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined);
const secIn = (v: unknown, hi = 3600) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= hi ? Math.round(v * 1000) / 1000 : undefined);
const isPhase = (v: unknown): v is JobPhase => JOB_PHASES.includes(v as JobPhase);

/** The markers of a run as the worker reports them: at most 12, with their times in the video. */
function cleanRunBeats(raw: unknown): JobRun["beats"] {
  if (!Array.isArray(raw)) return undefined;
  const out: NonNullable<JobRun["beats"]> = [];
  for (const b of (raw as Record<string, unknown>[]).slice(0, REEL_VIDEO.beats[1])) {
    const start = secIn(b?.start, 61);
    const end = secIn(b?.end, 61);
    if (typeof b?.id !== "string" || !VIDEO_BEAT_ID.test(b.id) || start === undefined || end === undefined || !(start < end)) continue;
    out.push({ id: b.id, title: line(b.title, VIDEO_LIMITS.beat.title), start, end });
  }
  return out.length ? out : undefined;
}

/**
 * What the worker reports while it works (PATCH { step, progress, phase?, phases?, eta?, frames?, beats?, done? }),
 * on the `run` of the job. Fields out of bounds are ignored; an older worker sends none of them and only refreshes
 * `beatAt`. Times are the server's: `phaseAt` when the phase changes, `etaAt` = now + eta seconds.
 */
export function reportRun(job: MontageJob, b: Record<string, unknown>) {
  const now = new Date();
  const at = now.toISOString();
  // A job taken before the server knew `run` (or by a worker that sends none) gets one at its first report.
  const run: JobRun = job.run ?? { startedAt: at, beatAt: at };
  if (isPhase(b.phase) && b.phase !== run.phase) {
    run.phase = b.phase;
    run.phaseAt = at;
  }
  if (Array.isArray(b.phases)) {
    const phases = [...new Set((b.phases as unknown[]).filter(isPhase))].slice(0, JOB_PHASES.length);
    if (phases.length) run.phases = phases;
  }
  const eta = secIn(b.eta);
  if (eta !== undefined) run.etaAt = new Date(now.getTime() + eta * 1000).toISOString();
  if (Array.isArray(b.frames) && b.frames.length === 2) {
    const n = intIn(b.frames[1], 0, 20_000);
    const i = n === undefined ? undefined : intIn(b.frames[0], 0, n);
    if (i !== undefined && n !== undefined) run.frames = [i, n];
  }
  const beats = cleanRunBeats(b.beats);
  if (beats) run.beats = beats;
  if (Array.isArray(b.done)) {
    const done = (b.done as Record<string, unknown>[])
      .slice(0, JOB_PHASES.length)
      .flatMap((d) => (isPhase(d?.phase) && secIn(d.s) !== undefined ? [{ phase: d.phase, s: secIn(d.s)! }] : []));
    if (done.length) run.done = done;
  }
  run.beatAt = at;
  job.run = run;
}

/* ---------- Storyboard of a video job (worker 0.15.0) ---------- */

export const boardPath = (jobId: string) => path.join(dir("montage", path.basename(jobId)), "board.jpg");

/** Where the board of a job would be, without creating its folder (GET). */
export const boardFile = (jobId: string) => path.join(DATA_DIR, "montage", path.basename(jobId), "board.jpg");

/**
 * The storyboard the Mac took before rendering: a JPEG sprite, one tile per beat at the instant it is settled.
 * `image` = "data:image/jpeg;base64,…" (VIDEO_BOARD.chars at most, VIDEO_BOARD.bytes decoded), `frames` = [{ id, t }]
 * (VIDEO_BOARD.frames at most). Stored as a file (the job only keeps its version number). Returns an error in French.
 */
export function saveBoard(job: MontageJob, image: unknown, frames: unknown): string | undefined {
  const prefix = "data:image/jpeg;base64,";
  if (typeof image !== "string" || !image.startsWith(prefix)) return "Planche attendue en data:image/jpeg;base64";
  if (image.length > VIDEO_BOARD.chars) return `Planche trop lourde (${Math.round(VIDEO_BOARD.bytes / 1024)} Ko au plus)`;
  const bytes = Buffer.from(image.slice(prefix.length), "base64");
  if (bytes.length > VIDEO_BOARD.bytes) return `Planche trop lourde (${Math.round(VIDEO_BOARD.bytes / 1024)} Ko au plus)`;
  // A JPEG starts with FF D8 FF and ends with FF D9.
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return "La planche n'est pas une image JPEG";
  if (!Array.isArray(frames) || !frames.length || frames.length > VIDEO_BOARD.frames) return `Tuiles de la planche : 1 à ${VIDEO_BOARD.frames}`;
  const tiles: NonNullable<JobRun["board"]>["frames"] = [];
  for (const f of frames as Record<string, unknown>[]) {
    const t = secIn(f?.t, 61);
    if (typeof f?.id !== "string" || !VIDEO_BEAT_ID.test(f.id) || t === undefined) return "Tuile de la planche invalide";
    tiles.push({ id: f.id, t });
  }
  const file = boardPath(job.id);
  fs.writeFileSync(`${file}.part`, bytes);
  fs.renameSync(`${file}.part`, file);
  const at = new Date().toISOString();
  job.run = { ...(job.run ?? { startedAt: at, beatAt: at }), beatAt: at, board: { v: Date.now(), n: tiles.length, frames: tiles } };
  return undefined;
}

/**
 * For each job that waits: how many jobs with an action were made before it (they go first). A job the cloud takes
 * (`cloudOk`, cloud there) only counts those the cloud takes too: the ones left to a Mac that is off are not in its way.
 */
export function withAhead<T extends MontageJob>(jobs: T[]): T[] {
  const cloud = cloudStatus().online;
  const active = jobs.filter((j) => j.action);
  return jobs.map((j) => (j.action && j.status === "queued" ? { ...j, ahead: active.filter((a) => a.createdAt < j.createdAt && (!(cloud && j.cloudOk) || a.cloudOk)).length } : j));
}

export const previewPath = (jobId: string, n: number) => path.join(dir("montage", path.basename(jobId)), `v${n}.mp4`);

export function addVersion(job: MontageJob, edl: Edl, by: MontageVersion["by"], notes?: string, reel?: ReelPlan) {
  const v: MontageVersion = { n: (job.versions.at(-1)?.n ?? 0) + 1, edl, ...(reel ? { reel } : {}), by, notes: notes?.slice(0, 2000), preview: false, createdAt: new Date().toISOString() };
  job.versions.push(v);
  return v;
}

/** Previews are only useful while reviewing. */
export function dropPreviews(jobId: string) {
  fs.rmSync(path.join(DATA_DIR, "montage", path.basename(jobId)), { recursive: true, force: true });
}

/* ---------- Worker presence ---------- */

/** The presence record of the Mac (kv 'worker'). `busy`: the job it reported on last (cleared by its next claim). */
type WorkerRecord = { worker?: string; version?: string; tracks?: string[]; speed?: WorkerSpeed; busy?: string; at: number };

/** One record per machine, so that the cloud never passes for the Mac. */
const workerKey = (kind: WorkerKind) => (kind === "cloud" ? "worker-cloud" : "worker");

function readWorker(kind: WorkerKind = "mac"): WorkerRecord | undefined {
  const r = init().prepare("select value from kv where key = ?").get(workerKey(kind)) as { value: string } | undefined;
  if (!r) return undefined;
  try {
    return JSON.parse(r.value) as WorkerRecord;
  } catch {
    return undefined;
  }
}

function writeWorker(w: WorkerRecord, kind: WorkerKind = "mac") {
  init()
    .prepare("insert into kv (key, value) values (@k, @v) on conflict(key) do update set value = excluded.value")
    .run({ k: workerKey(kind), v: JSON.stringify(w) });
}

/**
 * The Mac says it is there. What it does not send (version, music `tracks`, `speed`) keeps its last value: the rush
 * scan sends no version, and must not make the version gate blink. `idle` (a claim: the Mac only asks for work
 * between two jobs) clears `busy`.
 */
export function workerSeen(info: { worker?: string; version?: string; tracks?: string[]; speed?: WorkerSpeed }, { idle = false, kind = "mac" }: { idle?: boolean; kind?: WorkerKind } = {}) {
  const before = readWorker(kind);
  const worker = info.worker ?? before?.worker;
  const version = info.version ?? before?.version;
  const tracks = info.tracks ?? before?.tracks;
  const speed = info.speed ?? before?.speed;
  const busy = idle ? undefined : before?.busy;
  writeWorker({ worker, version, ...(tracks ? { tracks } : {}), ...(speed ? { speed } : {}), ...(busy ? { busy } : {}), at: Date.now() }, kind);
}

/** The Mac reported on a job (PATCH, board): it is there and busy with it. The rest of its record is kept. */
export function touchWorker(jobId: string, kind: WorkerKind = "mac") {
  const before = readWorker(kind);
  writeWorker({ ...before, busy: jobId, at: Date.now() }, kind);
}

/** The speed a claim reports ({ frameMs, writeS }), within sane bounds; undefined when nothing usable. */
export function cleanSpeed(raw: unknown): WorkerSpeed | undefined {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const frameMs = num(s.frameMs);
  const writeS = num(s.writeS);
  const out: WorkerSpeed = {
    ...(frameMs !== undefined && frameMs >= 1 && frameMs <= 10_000 ? { frameMs: Math.round(frameMs) } : {}),
    ...(writeS !== undefined && writeS >= 1 && writeS <= 3600 ? { writeS: Math.round(writeS) } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** One shot of the Mac B-roll folder, as the page lists it. */
export type MacBroll = { name: string; thumb?: string; dur?: number };

/** The files of the Mac B-roll folder (worker 0.13.0), kept apart from the presence record that is read every few seconds. */
export function saveMacBroll(list: MacBroll[]) {
  init()
    .prepare("insert into kv (key, value) values ('worker-broll', @v) on conflict(key) do update set value = excluded.value")
    .run({ v: JSON.stringify({ list, at: Date.now() }) });
}

export function macBroll(): { list: MacBroll[]; at?: string } {
  const r = init().prepare("select value from kv where key = 'worker-broll'").get() as { value: string } | undefined;
  if (!r) return { list: [] };
  const v = JSON.parse(r.value) as { list: MacBroll[]; at: number };
  return { list: v.list, at: new Date(v.at).toISOString() };
}

/** Presence windows: seen recently, or busy and reporting (a busy Mac sends no claim; it reports every 15 s on a video job of a 0.15.0 worker, every 60 s otherwise). */
const SEEN_MS = 30_000;
const BUSY_MS = 90_000;
const SILENT_MS = 45_000;
const SILENT_OLD_MS = 120_000;

export type WorkerState = {
  online: boolean;
  lastSeen?: string;
  name?: string;
  version?: string;
  tracks?: string[];
  /** The job the Mac works on right now. */
  busy?: { id: string; title: string };
  /** Busy, but no news for a while (asleep? crashed?): its job will be taken back. */
  silent?: boolean;
  speed?: WorkerSpeed;
  /** The render worker of the cloud, once it has been seen. */
  cloud?: WorkerState;
};

/** The Mac, with the cloud beside it once it exists. */
export function workerStatus(): WorkerState {
  const cloud = cloudStatus();
  return { ...stateOf("mac"), ...(cloud.lastSeen ? { cloud } : {}) };
}

export const cloudStatus = () => stateOf("cloud");

function stateOf(kind: WorkerKind): WorkerState {
  const w = readWorker(kind);
  if (!w) return { online: false };
  const age = Date.now() - w.at;
  // `busy` only counts while the Mac holds that job: finished, stopped or deleted, the Mac is free; back in the queue
  // (a new request after a stop, nobody has claimed it yet), it is not the Mac's either.
  const job = w.busy ? getJob(w.busy) : undefined;
  const busy = job && job.action && job.status !== "queued" && (job.run?.on ?? "mac") === kind ? { id: job.id, title: job.title } : undefined;
  return {
    online: age < SEEN_MS || (!!busy && age < BUSY_MS),
    lastSeen: new Date(w.at).toISOString(),
    name: w.worker,
    version: w.version,
    tracks: w.tracks,
    ...(busy && job ? { busy, silent: age >= (fastBeat(job) ? SILENT_MS : SILENT_OLD_MS) } : {}),
    ...(w.speed ? { speed: w.speed } : {}),
  };
}

/* ---------- Validation of what the worker or the page sends ---------- */

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : undefined);
/**
 * One line of text: no line breaks, no runs of breaking spaces (the engine lays out words, never raw markup). The
 * non-breaking spaces of French typography (U+00A0, narrow U+202F, figure U+2007: « Chapitre 3 », « 3 h », « 12 % »)
 * are kept: JavaScript's \s matches them too.
 */
const line = (v: unknown, max: number) => (str(v, max * 2) ?? "").replace(/[^\S\u00a0\u202f\u2007]+/g, " ").trim().slice(0, max);

export function cleanEdl(raw: unknown, rushIds: string[]): Edl | string {
  if (!raw || typeof raw !== "object") return "EDL manquante";
  const e = raw as Record<string, unknown>;
  const format = ["9:16", "4:5", "1:1", "16:9"].includes(e.format as string) ? (e.format as Edl["format"]) : undefined;
  if (!format) return "Format inconnu";
  if (!Array.isArray(e.segments) || !e.segments.length) return "Aucun segment";
  const segments: Edl["segments"] = [];
  for (const [i, s] of (e.segments as Record<string, unknown>[]).entries()) {
    const inn = num(s.in);
    const out = num(s.out);
    const rush = str(s.rush, 100);
    if (inn === undefined || out === undefined || out <= inn || !rush) return `Segment ${i + 1} invalide`;
    if (rushIds.length && !rushIds.includes(rush)) return `Segment ${i + 1} : rush inconnu`;
    const words = Array.isArray(s.words)
      ? (s.words as Record<string, unknown>[])
          .flatMap((w): EdlWord[] => {
            const t0 = num(w.t0);
            const t1 = num(w.t1);
            const text = str(w.w, 80);
            if (t0 === undefined || t1 === undefined || text === undefined) return [];
            return [{ t0, t1, w: text, cut: w.cut === true || undefined, hl: w.hl === true || undefined, emoji: str(w.emoji, 16) || undefined, brk: w.brk === true || undefined, glue: w.glue === true || undefined }];
          })
      : undefined;
    segments.push({
      id: str(s.id, 60) || `s${i + 1}`,
      rush,
      in: inn,
      out,
      text: str(s.text, 2000) ?? "",
      kept: s.kept !== false,
      reason: str(s.reason, 120),
      words,
      ...((sp) => (sp !== undefined && sp >= 0.5 && sp <= 2 && sp !== 1 ? { speed: Math.round(sp * 100) / 100 } : {}))(num(s.speed)),
    });
  }
  const t = e.title as Record<string, unknown> | null | undefined;
  const end = e.endCard as Record<string, unknown> | null | undefined;
  return {
    format,
    segments,
    title: t && str(t.text, 200) ? { text: str(t.text, 200)!, until: num(t.until) ?? 3 } : null,
    endCard: end && str(end.text, 200) ? { text: str(end.text, 200)! } : null,
    zooms: Array.isArray(e.zooms)
      ? (e.zooms as Record<string, unknown>[])
          .map((z) => ({ at: num(z.at)!, dur: num(z.dur)!, scale: num(z.scale)!, ...(z.hold === true ? { hold: true } : {}) }))
          .filter((z) => z.at !== undefined && z.dur !== undefined && z.scale !== undefined)
      : [],
    crop: e.crop === "center" ? "center" : "face",
    hooks: Array.isArray(e.hooks) ? (e.hooks as unknown[]).map((h) => str(h, 200)).filter((h): h is string => !!h?.trim()).slice(0, 5) : undefined,
    captions: e.captions === undefined ? undefined : cleanCaptions(e.captions),
    audio: e.audio === undefined ? undefined : cleanAudio(e.audio),
    broll: Array.isArray(e.broll) ? cleanBroll(e.broll) : undefined,
    brollAuto: e.brollAuto === undefined ? undefined : e.brollAuto === true,
    ...(Array.isArray(e.stages) && e.stages.length ? { stages: cleanStages(e.stages) } : {}),
    ...(Array.isArray(e.sfx) && e.sfx.length ? { sfx: cleanSfx(e.sfx) } : {}),
    ...(e.stageAuto === false ? { stageAuto: false } : {}),
    ...(Array.isArray(e.texts) && e.texts.length ? { texts: cleanTexts(e.texts) } : {}),
    exports: Array.isArray(e.exports) ? [...new Set((e.exports as unknown[]).filter((f): f is MontageFormat => FORMATS.includes(f as string)))].filter((f) => f !== format) : undefined,
  };
}

const FORMATS = ["9:16", "4:5", "1:1", "16:9"];

/** Key moments: at most 12, bounded (two at the same time: the Mac keeps the first). */
export function cleanStages(raw: unknown[]): Stage[] {
  const out: Stage[] = [];
  for (const x of (raw as Record<string, unknown>[]).slice(0, MAX_STAGES * 2)) {
    const at = num(x?.at), dur = num(x?.dur);
    const title = str(x?.title, 80)?.trim();
    const kind = STAGE_KINDS.find((k) => k === x?.kind);
    if (at === undefined || dur === undefined || !title || !kind) continue;
    const s: Stage = { at: Math.round(Math.max(0, at) * 100) / 100, dur: Math.round(Math.min(15, Math.max(0.8, dur)) * 100) / 100, kind, title };
    const body = str(x.body, 140)?.trim();
    if (body) s.body = body;
    const ill = str(x.illustration, 60);
    if (ill && /^[\w-]+$/.test(ill)) s.illustration = ill;
    const anim = STAGE_ANIMS.find((a) => a === x.anim);
    if (anim) s.anim = anim;
    out.push(s);
    if (out.length >= MAX_STAGES) break;
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Sound effects: a library id or a sound the Mac makes (`builtin:whoosh`). */
export function cleanSfx(raw: unknown[]): Sfx[] {
  const out: Sfx[] = [];
  for (const x of (raw as Record<string, unknown>[]).slice(0, MAX_SFX * 2)) {
    const at = num(x?.at);
    const sound = str(x?.sound, 60);
    if (at === undefined || !sound || !(/^[\w-]+$/.test(sound) || BUILTIN_SFX.some((b) => sound === `builtin:${b}`))) continue;
    const v = num(x.volume);
    out.push({ at: Math.round(Math.max(0, at) * 100) / 100, sound, name: str(x.name, 80)?.trim() || sound.replace(/^builtin:/, ""), ...(v !== undefined ? { volume: Math.round(Math.min(1.5, Math.max(0.05, v)) * 100) / 100 } : {}) });
    if (out.length >= MAX_SFX) break;
  }
  return out.sort((a, b) => a.at - b.at);
}

export function cleanBroll(raw: unknown[]): Broll[] {
  const out: Broll[] = [];
  for (const b of (raw as Record<string, unknown>[]).slice(0, 30)) {
    const at = num(b.at);
    const dur = num(b.dur);
    const query = str(b.query, 120)?.trim();
    if (at === undefined || dur === undefined || dur <= 0 || !query) continue;
    // A small picture made by the Mac, or the one shown in the picker (Pexels still, cover of a library video).
    const thumb =
      typeof b.thumb === "string" && ((b.thumb.startsWith("data:image/") && b.thumb.length < 60_000) || /^https:\/\/images\.pexels\.com\/[^\s"'<>]{1,500}$/.test(b.thumb) || /^\/api\/media\/[\w-]{1,80}\/cover$/.test(b.thumb))
        ? b.thumb
        : undefined;
    out.push({
      at: Math.max(0, at),
      dur: Math.min(30, dur),
      query,
      source: b.source === "mine" || b.source === "pexels" || b.source === "library" ? b.source : undefined,
      ref: str(b.ref, 300) || undefined,
      thumb,
      mode: b.mode === "pip" ? "pip" : "full",
      ...(b.source === "pexels" && typeof b.url === "string" && /^https:\/\/videos\.pexels\.com\/[^\s"'<>]{1,400}$/.test(b.url) ? { url: b.url } : {}),
      ...(num(b.from)! > 0 ? { from: Math.min(3600, Math.round(num(b.from)! * 100) / 100) } : {}),
      ...(num(b.sound)! > 0 ? { sound: Math.min(1, Math.round(num(b.sound)! * 100) / 100) } : {}),
    });
  }
  return out.sort((a, b) => a.at - b.at);
}
const HEX = /^#[0-9a-f]{6}$/i;

export function cleanCaptions(raw: unknown): CaptionStyle {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_CAPTIONS;
  return {
    on: c.on !== false,
    position: (["auto", "top", "middle", "bottom"] as const).find((p) => p === c.position) ?? d.position,
    look: (["karaoke", "pop", "simple"] as const).find((p) => p === c.look) ?? d.look,
    size: (["s", "m", "l"] as const).find((p) => p === c.size) ?? d.size,
    highlight: typeof c.highlight === "string" && HEX.test(c.highlight) ? c.highlight : undefined,
    emoji: c.emoji === undefined ? d.emoji : c.emoji === true,
  };
}

/** Where the music starts and its fades, kept only when set. */
/** Texts put on the video by hand: at most 12, bounded. */
export function cleanTexts(raw: unknown): FreeText[] {
  const out: FreeText[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []) {
    if (out.length >= MAX_TEXTS) break;
    const text = (str(t?.text, 200) ?? "").replace(/\r/g, "").trim();
    const start = Math.max(0, num(t?.start) ?? 0);
    const end = Math.min(num(t?.end) ?? start + 3, start + 600);
    if (!text || !(end - start >= 0.3)) continue;
    let id = (str(t?.id, 40) ?? "").replace(/[^\w-]/g, "");
    if (!id || seen.has(id)) id = `t-${crypto.randomUUID().slice(0, 8)}`;
    seen.add(id);
    const unit = (v: unknown) => Math.min(1, Math.max(0, num(v) ?? 0.5));
    out.push({
      id,
      text,
      start: Math.round(start * 100) / 100,
      end: Math.round(end * 100) / 100,
      x: Math.round(unit(t?.x) * 1000) / 1000,
      y: Math.round(unit(t?.y) * 1000) / 1000,
      size: (["s", "m", "l", "xl"] as const).find((z) => z === t?.size) ?? "m",
      style: t?.style === "band" ? "band" : "plain",
    });
  }
  return out;
}

export function cleanCue(raw: unknown): MusicCue {
  const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (v: unknown, max: number) => (num(v) !== undefined && num(v)! >= 0 ? Math.round(Math.min(max, num(v)!) * 10) / 10 : undefined);
  const [start, fadeIn, fadeOut] = [pick(m.start, MUSIC_FADE.maxStart), pick(m.fadeIn, MUSIC_FADE.maxIn), pick(m.fadeOut, MUSIC_FADE.maxOut)];
  return { ...(start ? { start } : {}), ...(fadeIn !== undefined ? { fadeIn } : {}), ...(fadeOut !== undefined ? { fadeOut } : {}) };
}

export function cleanAudio(raw: unknown): AudioSettings {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = (a.music && typeof a.music === "object" ? a.music : {}) as Record<string, unknown>;
  const d = DEFAULT_AUDIO;
  return {
    denoise: a.denoise === undefined ? d.denoise : a.denoise === true,
    silences: (["keep", "tight", "cut"] as const).find((p) => p === a.silences) ?? d.silences,
    music: {
      on: m.on === true,
      track: str(m.track, 200)?.trim() || undefined,
      volume: Math.min(1, Math.max(0, num(m.volume) ?? d.music.volume)),
      duck: m.duck !== false,
      ...cleanCue(m),
    },
  };
}

/** Drawings sent to Claude: at most 8, each image ≤ 400 KB. */
export function cleanMarks(raw: unknown): MontageMark[] | string {
  if (!Array.isArray(raw)) return [];
  const marks: MontageMark[] = [];
  for (const [i, m] of (raw as Record<string, unknown>[]).slice(0, 40).entries()) {
    if (marks.length >= 8) break;
    const t = num(m.t);
    const version = num(m.version);
    const text = str(m.text, 1000)?.trim() ?? "";
    const image = typeof m.image === "string" && m.image.startsWith("data:image/") ? m.image : undefined;
    if (image && image.length > 550_000) return `Dessin ${i + 1} trop lourd`;
    if (t === undefined || version === undefined || (!text && !image)) continue;
    marks.push({ id: str(m.id, 60) || `m${i + 1}`, version, t: Math.max(0, t), text, image });
  }
  return marks;
}

/* ---------- Animated reel: the plan of a version ---------- */

/** A reel version has no edit list. */
export const EMPTY_EDL: Edl = { format: "9:16", segments: [] };

const FX = {
  enter: ["rise", "type", "punch", "slide", "blur"],
  transition: ["auto", "up", "circle", "side", "cut"],
  decor: ["ring", "dots", "bars", "none"],
} as const;

function cleanFx(raw: unknown): ReelFx | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, among: readonly T[]) => (among.includes(v as T) ? (v as T) : among[0]);
  return { enter: pick(r.enter, FX.enter), transition: pick(r.transition, FX.transition), decor: pick(r.decor, FX.decor), accent: (str(r.accent, 60) ?? "").replace(/\s+/g, " ").trim(), count: r.count === true };
}

/** Code written by Claude on the Mac. The Mac checks it again before every render; here only its size is bounded. */
function cleanCode(raw: unknown): ReelCode | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.html !== "string" || typeof r.js !== "string" || r.html.length > 20_000 || r.js.length > 15_000) return undefined;
  const css = typeof r.css === "string" ? r.css : "";
  if (css.length > 12_000) return undefined;
  const at = num(r.at);
  return { html: r.html, css, js: r.js, ...(at !== undefined && Number.isInteger(at) && at >= 0 && at < 20 ? { at } : {}) };
}

const PACES = ["calm", "normal", "fast"] as const;

/* ---------- Continuous video reel (worker 0.15.0): the `video` of a plan ---------- */

const pick = <T extends string>(v: unknown, among: readonly T[], fallback: T): T => (among.includes(v as T) ? (v as T) : fallback);
/** Free text that may keep its line breaks (request, direction, caption). */
const para = (v: unknown, max: number) => (str(v, max * 2) ?? "").replace(/\r\n?/g, "\n").trim().slice(0, max);

/**
 * The texts and choices of a beat, bounded (shared by the Mac and the page). Undefined when it has no text at all.
 * `engine` gives the lists: engine 1 keeps REEL_LAYOUTS_V1 and REEL_BRIDGES_V1 and never has the fields of engine 2;
 * engine 2 takes the whole library and keeps the background, the phone screen, the tapped choice and the label, as the
 * Mac's cleanBeat does (worker/montage/lib/reel/score.mjs). A page edit falls back on the beat of its base.
 */
function beatFields(x: Record<string, unknown>, engine: ReelEngine, fallback?: ReelBeat): Omit<ReelBeat, "id" | "start" | "end" | "say"> | undefined {
  const L = VIDEO_LIMITS.beat;
  const text = line(x.text, L.text) || (fallback?.text ?? "");
  const title = line(x.title, L.title) || fallback?.title || text.slice(0, L.title);
  if (!text) return undefined;
  const sub = line(x.sub, L.sub);
  // Empty items are dropped; `kept` remembers where each one was, for the choice the phone taps.
  const kept = (Array.isArray(x.items) ? (x.items as unknown[]) : []).map((i, at) => ({ text: line(i, L.item), at })).filter((i) => i.text).slice(0, L.items);
  const items = kept.map((i) => i.text);
  const emphasis = line(x.emphasis, L.emphasis);
  const seconds = num(x.seconds) ?? fallback?.seconds ?? 3;
  const [lo, hi] = REEL_VIDEO.seconds;
  const sig = engine === 2;
  const layouts: readonly ReelLayout[] = sig ? REEL_LAYOUTS : REEL_LAYOUTS_V1;
  const bridges: readonly ReelBridge[] = sig ? REEL_BRIDGES : REEL_BRIDGES_V1;
  const layout = pick(x.layout, layouts, pick(fallback?.layout, layouts, "stack"));
  let scene: Pick<ReelBeat, "surface" | "screen" | "pick" | "label"> = {};
  if (sig) {
    const screen = layout === "phone" ? pick(x.screen, REEL_SCREENS, pick(fallback?.screen, REEL_SCREENS, items.length ? "app" : "feed")) : undefined;
    const tap = num(x.pick);
    const at = screen === "app" && tap !== undefined && Number.isInteger(tap) ? kept.findIndex((i) => i.at === tap) : -1;
    const label = ["phone", "cards", "cta"].includes(layout) ? line(x.label, L.label).trim() : "";
    scene = {
      surface: pick(x.surface, REEL_SURFACES, pick(fallback?.surface, REEL_SURFACES, "base")),
      ...(screen ? { screen } : {}),
      ...(at >= 0 ? { pick: at } : {}),
      ...(label ? { label } : {}),
    };
  }
  return {
    title,
    text,
    ...(sub ? { sub } : {}),
    ...(items.length ? { items } : {}),
    ...(emphasis ? { emphasis } : {}),
    ...(x.count === true ? { count: true } : {}),
    layout,
    bridge: pick(x.bridge, bridges, pick(fallback?.bridge, bridges, "morph")),
    actor: pick(x.actor, REEL_ACTORS, fallback?.actor ?? "rest"),
    camera: pick(x.camera, REEL_CAMERAS, fallback?.camera ?? "drift"),
    ...scene,
    seconds: Math.min(hi, Math.max(lo, seconds)),
    ...(x.fixed === true ? { fixed: true } : {}),
    ...(x.cut === true ? { cut: true } : {}),
  };
}

/** The reserved fields (METRI-18, METRI-27/28): not read in v1, kept bounded so that a newer Mac can round-trip them. */
function reservedVideo(v: Record<string, unknown>): Pick<ReelVideo, "captions" | "voiceOver" | "motionStyle"> {
  const c = v.captions as Record<string, unknown> | undefined;
  const o = v.voiceOver as Record<string, unknown> | undefined;
  const style = line(v.motionStyle, 1000);
  return {
    ...(c && typeof c === "object" ? { captions: { on: c.on === true, ...(["karaoke", "pop", "simple"].includes(c.look as string) ? { look: c.look as "karaoke" | "pop" | "simple" } : {}) } } : {}),
    ...(o && typeof o === "object" && (o.provider === "elevenlabs" || o.provider === "google") && /^[A-Za-z0-9_-]{1,100}$/.test(line(o.voiceId, 100)) ? { voiceOver: { provider: o.provider as "elevenlabs" | "google", voiceId: line(o.voiceId, 100) } } : {}),
    ...(style ? { motionStyle: style } : {}),
  };
}

/** Code of a moment from the Mac: strings within the bounds of VIDEO_LIMITS. The Mac checks it again before every render. */
function videoCode(raw: unknown): ReelCode | "trop long" | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const [html, css, js] = [r.html, r.css ?? "", r.js].map((x) => (typeof x === "string" ? x : undefined));
  if (html === undefined || css === undefined || js === undefined) return undefined;
  const M = VIDEO_LIMITS.moment;
  if (html.length > M.html || css.length > M.css || js.length > M.js) return "trop long";
  return { html, css, js };
}

/**
 * The `video` of a plan. From the Mac (`base` left out): the whole score, code of the moments included (bounded only:
 * the Mac is the safety boundary). From the page (`base` = the video of the version it starts from): the page edits
 * texts, choices, lengths, cuts and the order of the beats the base has; everything else (engine, request, seed, tempo
 * grid, moments and their code…) comes from the base, and a moment survives only when the page still marks it `custom`.
 * The engine (1 « Plateau », 2 « Signature ») decides the lists and fields of the beats; engine 2 has no moments.
 */
export function cleanVideo(raw: unknown, base?: ReelVideo): ReelVideo | string {
  if (!raw || typeof raw !== "object") return "Plan vidéo manquant";
  const v = raw as Record<string, unknown>;
  // From the Mac, an engine the site knows (compared strictly: never guessed); from the page, the engine of the base.
  const engine: ReelEngine | undefined = base ? (base.engine === 2 ? 2 : 1) : VIDEO_ENGINES.find((e) => e === v.engine);
  if (!engine) return "Moteur vidéo inconnu : mets le site à jour";
  const sig = engine === 2;

  // Beats.
  const beats: ReelBeat[] = [];
  const seen = new Set<string>();
  for (const [i, x] of (Array.isArray(v.beats) ? (v.beats as Record<string, unknown>[]) : []).entries()) {
    if (!x || typeof x !== "object" || beats.length >= REEL_VIDEO.beats[1]) continue;
    if (base) {
      // The page: only the beats of the base, each at most once; what it does not say well stays as in the base.
      const old = base.beats.find((b) => b.id === x.id);
      if (!old || seen.has(old.id)) continue;
      const f = beatFields(x, engine, old);
      if (!f) continue;
      seen.add(old.id);
      beats.push({ id: old.id, ...f, ...(old.say ? { say: old.say } : {}) });
      continue;
    }
    const f = beatFields(x, engine);
    if (!f) continue;
    // Ids are stable across versions: a bad or repeated one gets a new unique id (moments that pointed to it are dropped).
    let id = typeof x.id === "string" && VIDEO_BEAT_ID.test(x.id) && !seen.has(x.id) ? x.id : `b${i + 1}`;
    for (let k = 2; seen.has(id); k++) id = `b${i + 1}-${k}`;
    seen.add(id);
    const start = num(x.start);
    const end = num(x.end);
    const say = line(x.say, 300);
    beats.push({
      id,
      ...f,
      ...(say ? { say } : {}),
      ...(start !== undefined && end !== undefined && start >= 0 && start < end && end <= 61 ? { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 } : {}),
    });
  }
  const keptIds = new Set(beats.filter((b) => !b.cut).map((b) => b.id));
  if (keptIds.size < REEL_VIDEO.keep) return "Garde au moins deux temps forts";

  // Moments (engine 2 has none: the scenes of its library are the visuals).
  const ids = new Set(beats.map((b) => b.id));
  const moments: ReelMoment[] = [];
  let total = 0;
  for (const x of !sig && Array.isArray(v.moments) ? (v.moments as Record<string, unknown>[]) : []) {
    if (!x || typeof x !== "object" || moments.length >= REEL_VIDEO.moments) continue;
    if (moments.some((m) => m.id === x.id)) continue;
    if (base) {
      // The page never brings code nor moves a moment: kept from the base, while the page still marks it `custom`.
      const old = base.moments.find((m) => m.id === x.id);
      if (!old || x.custom !== true || !ids.has(old.from) || !ids.has(old.to)) continue;
      moments.push({ id: old.id, brief: old.brief, from: old.from, to: old.to, zone: old.zone, ...(old.code ? { code: old.code } : {}) });
      continue;
    }
    if (typeof x.id !== "string" || !VIDEO_MOMENT_ID.test(x.id)) continue;
    const from = typeof x.from === "string" ? x.from : "";
    const to = typeof x.to === "string" ? x.to : "";
    if (!ids.has(from) || !ids.has(to)) continue;
    const code = videoCode(x.code);
    if (code === "trop long") return "Code des animations trop long";
    total += code ? code.html.length + code.css.length + code.js.length : 0;
    if (total > VIDEO_LIMITS.code) return "Code des animations trop long";
    moments.push({ id: x.id, brief: line(x.brief, VIDEO_LIMITS.moment.brief), from, to, zone: pick(x.zone, REEL_ZONES, "above"), ...(code ? { code } : {}) });
  }

  if (base) {
    // Everything the page cannot change (engine, tempo grid…); the drop stays only while its beat is kept.
    const { beats: _b, moments: _m, drop, ...head } = base;
    void _b;
    void _m;
    return { ...head, beats, moments, ...(drop && keptIds.has(drop) ? { drop } : {}) };
  }
  const target = REEL_TARGETS.find((t) => t === v.target);
  const direction = para(v.direction, 1000);
  const caption = para(v.caption, VIDEO_LIMITS.caption);
  const seed = num(v.seed);
  const tools = (v.tools && typeof v.tools === "object" ? v.tools : {}) as Record<string, unknown>;
  const worker = line(tools.worker, VIDEO_LIMITS.tools);
  const hyperframes = line(tools.hyperframes, VIDEO_LIMITS.tools);
  // Engine 2: the tempo grid (frames per music beat) and the beat where the music drops, a kept one.
  const fpb = num(v.fpb);
  const drop = typeof v.drop === "string" ? v.drop : "";
  return {
    engine,
    request: para(v.request, REEL_VIDEO.request),
    source: pick(v.source, REEL_SOURCES, "idea"),
    ...(target ? { target } : {}),
    ...(direction ? { direction } : {}),
    title: line(v.title, VIDEO_LIMITS.title),
    shape: pick(v.shape, REEL_SHAPES, "orb"),
    beats,
    moments,
    ...(caption ? { caption } : {}),
    ...(sig && fpb !== undefined && Number.isInteger(fpb) && fpb >= REEL_FPB_RANGE[0] && fpb <= REEL_FPB_RANGE[1] ? { fpb } : {}),
    ...(sig && keptIds.has(drop) ? { drop } : {}),
    seed: seed !== undefined && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : 0,
    ...(worker || hyperframes ? { tools: { ...(worker ? { worker } : {}), ...(hyperframes ? { hyperframes } : {}) } } : {}),
    ...reservedVideo(v),
  };
}

/**
 * The plan of a reel version. From the Mac (`base` left out): taken as it is, code included.
 * From the page: the code never travels through the browser, so each scene takes the code of the scene with the same id
 * in `base` when the page still marks it `custom`. A whole custom scene whose text changed loses its code (the text is in it).
 * A video plan (`video`, worker 0.15.0) has no scenes: its `video` goes through cleanVideo. From the page, only a base
 * with a video makes a video plan (a page can never turn a reel of scenes into a video, nor bring code).
 */
export function cleanReel(raw: unknown, look: Look, base?: ReelPlan): ReelPlan | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (base ? !!base.video : r.video !== undefined) {
    const video = cleanVideo(r.video, base?.video);
    if (typeof video === "string") return video;
    return { ...planFields(r, look, base), scenes: [], video };
  }
  const seen = new Set<string>();
  const scenes: ReelScene[] = [];
  for (const x of (Array.isArray(r.scenes) ? (r.scenes as Record<string, unknown>[]) : []).slice(0, 16)) {
    const title = (str(x?.title, 120) ?? "").replace(/\r/g, "").trim();
    const body = (str(x?.body, 240) ?? "").replace(/\r/g, "").trim();
    if (!title && !body) continue;
    let id = (str(x?.id, 40) ?? "").replace(/[^\w-]/g, "");
    if (!id || seen.has(id)) id = `s-${crypto.randomUUID().slice(0, 8)}`;
    seen.add(id);
    const seconds = num(x?.seconds);
    const dur = num(x?.dur);
    const anim = (str(x?.anim, 300) ?? "").replace(/\s+/g, " ").trim();
    const fx = cleanFx(x?.fx);
    const old = base?.scenes.find((s) => s.id === id);
    const art = base ? (x?.custom === "art" && old?.art && old.title === title && old.body === body ? old.art : undefined) : cleanCode(x?.art);
    const layer = art ? undefined : base ? (x?.custom === "layer" ? old?.layer : undefined) : cleanCode(x?.layer);
    scenes.push({
      id,
      title,
      body,
      ...(anim ? { anim } : {}),
      ...(seconds !== undefined && seconds >= 1.5 ? { seconds: Math.round(Math.min(15, seconds) * 10) / 10 } : {}),
      ...(x?.cut === true ? { cut: true } : {}),
      ...(fx ? { fx } : {}),
      ...(art ? { art } : {}),
      ...(layer ? { layer } : {}),
      ...(!base && dur !== undefined && dur > 0 && dur < 60 ? { dur } : {}),
    });
  }
  if (!scenes.some((s) => !s.cut)) return "Garde au moins une scène";
  if (scenes.filter((s) => !s.cut).length > 8) return "8 scènes au plus";
  return { scenes, ...planFields(r, look, base) };
}

/**
 * What a plan of scenes and a video plan share: look, logo, music, hand-placed texts, rhythm, rendered length, and the
 * sound effects of engine 2 (`sfx`, a boolean kept as sent; left out: on).
 */
function planFields(r: Record<string, unknown>, look: Look, base?: ReelPlan): Omit<ReelPlan, "scenes" | "video"> {
  const volume = num(r.volume);
  const duration = num(r.duration);
  // Only compared with the names of the Mac's folder, never joined to a path: kept as it is.
  const track = str(r.track, 200)?.trim();
  const cue = cleanCue(r.cue);
  return {
    look,
    logo: r.logo !== false,
    music: r.music !== false,
    volume: volume === undefined ? (base?.volume ?? 0.7) : Math.min(1, Math.max(0, volume)),
    ...(track ? { track } : {}),
    ...(Object.keys(cue).length ? { cue } : {}),
    ...(typeof r.sfx === "boolean" ? { sfx: r.sfx } : {}),
    ...(Array.isArray(r.texts) && r.texts.length ? { texts: cleanTexts(r.texts) } : {}),
    pace: PACES.find((p) => p === r.pace) ?? base?.pace ?? "normal",
    ...(base?.direction ? { direction: base.direction } : str(r.direction, 1000)?.trim() ? { direction: str(r.direction, 1000)!.trim() } : {}),
    ...(!base && duration !== undefined && duration > 0 ? { duration } : {}),
  };
}

/** The plan as the page gets it: the code stays on the server, the page only learns that there is some. */
export function pageReel(plan: ReelPlan): ReelPlan {
  return {
    ...plan,
    scenes: plan.scenes.map(({ art, layer, ...s }) => ({ ...s, ...(art ? { custom: "art" as const } : layer ? { custom: "layer" as const } : {}) })),
    // A video: the moments without their code, `custom` says whether there is some.
    ...(plan.video ? { video: { ...plan.video, moments: (plan.video.moments ?? []).map(({ code, ...m }) => ({ ...m, custom: !!code })) } } : {}),
  };
}

/**
 * A job as the page gets it. For a reel: no code from Claude in the plans, and a link in place of each drawing.
 * The Mac gets the whole job when it takes it (worker/claim).
 */
export function pageJob(job: MontageJob): MontageJob {
  // `cloudOk` on a request that waits or runs: the page says which machine takes it.
  if (job.kind !== "motion") return job.action && cloudable(job) ? { ...job, cloudOk: true } : job;
  return {
    ...job,
    ...(isVideoJob(job) && cloudable(job) ? { cloudOk: true } : {}),
    ...(job.marks ? { marks: job.marks.map((m) => ({ ...m, image: m.image ? `/api/montage/jobs/${job.id}/marks/${m.id}` : undefined })) } : {}),
    versions: job.versions.map((v) => (v.reel ? { ...v, reel: pageReel(v.reel) } : v)),
  };
}

/** A reel whose last request failed goes back to its last good version: the versions edited by hand that never got a video are dropped. */
export function restoreReel(job: MontageJob) {
  while (job.versions.length > 1 && job.versions.at(-1)!.by === "edit" && !job.versions.at(-1)!.preview) job.versions.pop();
  job.marks = undefined;
  job.range = undefined;
  job.base = undefined;
}

/* ---------- Subtitle style per project ---------- */

export function getStyle(projectId: string): CaptionStyle | undefined {
  const r = init().prepare("select value from kv where key = ?").get(`style:${projectId}`) as { value: string } | undefined;
  return r ? cleanCaptions(JSON.parse(r.value)) : undefined;
}

export function setStyle(projectId: string, style: CaptionStyle) {
  init()
    .prepare("insert into kv (key, value) values (?, ?) on conflict(key) do update set value = excluded.value")
    .run(`style:${projectId}`, JSON.stringify(style));
}
