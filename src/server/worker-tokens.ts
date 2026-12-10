// Tokens of the render machines (METRI-69): one per worker (the cloud, a Mac), made in Réglages, revocable one by one.
// A worker token opens only the routes a worker calls (WORKER_ROUTES), never the rest of the app; the app's own
// API_TOKEN keeps working as before. Only a hash is kept, in DATA_DIR/worker-tokens.json: the middleware reads it
// (Node runtime, no database there, as for the password), and a database backup never holds a usable token.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type WorkerTokenKind = "cloud" | "mac";

export type WorkerToken = {
  id: string;
  name: string;
  kind: WorkerTokenKind;
  /** sha256 of the whole token, hex. */
  hash: string;
  /** The last 4 characters, to tell tokens apart in the list. */
  hint: string;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
};

/** What the page sees of a token (never its hash). */
export type WorkerTokenInfo = Omit<WorkerToken, "hash">;

export const WORKER_TOKEN_PREFIX = "mcw_";
const TOKEN = /^mcw_([a-z0-9]{8})_([A-Za-z0-9_-]{43})$/;
export const MAX_WORKER_TOKENS = 20;

const file = () => path.join(path.resolve(process.env.DATA_DIR ?? "./data"), "worker-tokens.json");
let cache: { mtime: number; list: WorkerToken[] } | undefined;

function readAll(): WorkerToken[] {
  let mtime: number;
  try {
    mtime = fs.statSync(file()).mtimeMs;
  } catch {
    cache = undefined;
    return [];
  }
  if (cache?.mtime === mtime) return cache.list;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8")) as { tokens?: WorkerToken[] };
    const list = (Array.isArray(raw.tokens) ? raw.tokens : []).filter((t) => typeof t?.id === "string" && typeof t.hash === "string");
    cache = { mtime, list };
    return list;
  } catch (e) {
    // A broken file opens nothing (and is never rewritten from nothing: that would lose the other tokens).
    console.error("[jetons worker] worker-tokens.json illisible", e);
    return cache?.list ?? [];
  }
}

function writeAll(list: WorkerToken[]) {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ tokens: list }, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, f);
  cache = undefined;
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const info = ({ hash: _h, ...t }: WorkerToken): WorkerTokenInfo => (void _h, t);

export function listWorkerTokens(): WorkerTokenInfo[] {
  return readAll().map(info);
}

/** A new token: the only time its value exists in full. Returns it with its info, or why it was refused. */
export function createWorkerToken(name: string, kind: WorkerTokenKind): { token: string; info: WorkerTokenInfo } | string {
  const clean = name.replace(/[\0-\x1f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!clean) return "Donnez un nom à la machine";
  const list = readAll();
  if (list.filter((t) => !t.revokedAt).length >= MAX_WORKER_TOKENS) return `${MAX_WORKER_TOKENS} jetons actifs au plus : révoquez-en un d'abord`;
  let id = "";
  do id = crypto.randomBytes(5).toString("hex").slice(0, 8);
  while (list.some((t) => t.id === id));
  const token = `${WORKER_TOKEN_PREFIX}${id}_${crypto.randomBytes(32).toString("base64url")}`;
  const row: WorkerToken = { id, name: clean, kind, hash: sha256(token), hint: token.slice(-4), createdAt: new Date().toISOString() };
  writeAll([...list, row]);
  return { token, info: info(row) };
}

/** Revokes a token for good: the next request made with it is refused. False when there is no such token. */
export function revokeWorkerToken(id: string) {
  const list = readAll();
  const t = list.find((x) => x.id === id);
  if (!t) return false;
  if (!t.revokedAt) writeAll(list.map((x) => (x.id === id ? { ...x, revokedAt: new Date().toISOString() } : x)));
  return true;
}

/** Removes a revoked token from the list. */
export function forgetWorkerToken(id: string) {
  const list = readAll();
  const t = list.find((x) => x.id === id);
  if (!t || !t.revokedAt) return false;
  writeAll(list.filter((x) => x.id !== id));
  return true;
}

const lastSaved = new Map<string, number>();

/**
 * The worker a bearer token belongs to, or undefined (not a worker token, unknown, revoked). Notes when it was last
 * used, at most once a minute (a worker asks every few seconds).
 */
export function workerOfToken(bearer: string | null | undefined): WorkerTokenInfo | undefined {
  const m = bearer ? TOKEN.exec(bearer) : null;
  if (!m) return undefined;
  const t = readAll().find((x) => x.id === m[1]);
  if (!t || t.revokedAt) return undefined;
  const a = Buffer.from(sha256(bearer!), "hex");
  const b = Buffer.from(t.hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return undefined;
  const now = Date.now();
  if (now - (lastSaved.get(t.id) ?? 0) > 60_000) {
    lastSaved.set(t.id, now);
    try {
      writeAll(readAll().map((x) => (x.id === t.id ? { ...x, lastUsedAt: new Date(now).toISOString() } : x)));
    } catch (e) {
      console.error("[jetons worker] date d'utilisation non notée", e);
    }
  }
  return info(t);
}

/** The worker of a request (Authorization: Bearer mcw_…), or undefined. */
export const workerOfRequest = (req: Request) => workerOfToken(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""));

/**
 * The routes a worker token opens, method and path: what the worker of worker/montage calls, nothing else (no
 * settings, no posts, no accounts, no state). The upload routes check it themselves (they skip the middleware).
 */
const WORKER_ROUTES: [string, RegExp][] = [
  ["POST", /^\/api\/montage\/worker\/(claim|cloud)$/],
  ["GET", /^\/api\/montage\/jobs\/[\w-]+$/],
  ["PATCH", /^\/api\/montage\/jobs\/[\w-]+$/],
  ["POST", /^\/api\/montage\/jobs\/[\w-]+\/(board|versions|final)$/],
  ["POST", /^\/api\/montage\/jobs\/[\w-]+\/versions\/\d+\/preview$/],
  ["POST", /^\/api\/audio\/(tts|music)$/],
  ["POST", /^\/api\/media$/],
  ["GET", /^\/api\/media\/[\w-]+\/file$/],
  ["PUT", /^\/api\/media\/[\w-]+\/cover$/],
  ["POST", /^\/api\/library$/],
  ["GET", /^\/api\/library\/[^/]+\/file$/],
  ["POST", /^\/api\/montage\/rushes\/scan$/],
  ["GET", /^\/api\/montage\/rushes\/[\w-]+\/file$/],
  ["DELETE", /^\/api\/montage\/rushes\/[\w-]+\/file$/],
  ["GET", /^\/api\/profiles\/[\w-]+\/images\/[\w.-]+$/],
  // The documents of a reading (stratégie, charte, « Démarrer d'un document »): without it the cloud got 401 and said
  // « Aucun document lisible ».
  ["GET", /^\/api\/profiles\/[\w-]+\/sources\/[\w.-]+$/],
  ["GET", /^\/api\/projects$/],
  ["POST", /^\/api\/uploads$/],
  ["PUT", /^\/api\/uploads\/[\w-]+$/],
  ["POST", /^\/api\/uploads\/[\w-]+$/],
];

export const isWorkerRoute = (method: string, pathname: string) => WORKER_ROUTES.some(([m, re]) => (m === method || (m === "GET" && method === "HEAD")) && re.test(pathname));
