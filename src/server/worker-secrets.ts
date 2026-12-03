import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MontageJob } from "@/lib/montage";
import { DATA_DIR, getSetting, setSetting } from "./db";
import type { WorkerTokenInfo } from "./worker-tokens";

// The keys a render machine needs (METRI-69), set in Réglages instead of a .env file on each machine. Today: the
// connection of Claude (`claude setup-token` for the subscription, or an API key). ElevenLabs and Google never leave the
// server (the worker asks /api/audio/tts and /api/audio/music). Stored encrypted (AES-256-GCM); the key is
// METRICOVE_SECRETS_KEY, or DATA_DIR/secrets.key made on first use, next to the database but never inside it: a copy of
// the database alone holds no usable key. Kept per space ("default" for now: each client its own keys, step 4).

export type ClaudeMode = "account" | "api-key";
type Sealed = { iv: string; tag: string; data: string };
type ClaudeSecret = { mode: ClaudeMode; sealed: Sealed; hint: string; updatedAt: string };
type Stored = Record<string, { claude?: ClaudeSecret }>;

const SETTING = "workerSecrets";
const SPACE = "default";
/** What a token from `claude setup-token` or an Anthropic API key looks like (no spaces, no line breaks). */
const SECRET = /^[A-Za-z0-9_\-.:=+/]{20,400}$/;

let cachedKey: Buffer | undefined;
function key(): Buffer {
  if (cachedKey) return cachedKey;
  const env = process.env.METRICOVE_SECRETS_KEY?.trim();
  if (env) {
    const k = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, "hex") : Buffer.from(env, "base64");
    if (k.length !== 32) throw new Error("METRICOVE_SECRETS_KEY doit faire 32 octets (64 caractères hexadécimaux ou base64)");
    return (cachedKey = k);
  }
  const f = path.join(DATA_DIR, "secrets.key");
  try {
    const k = Buffer.from(fs.readFileSync(f, "utf8").trim(), "hex");
    if (k.length === 32) return (cachedKey = k);
    throw new Error("secrets.key illisible");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const k = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // wx: never overwrite a key another process has just written (the secrets sealed with it would be lost).
  try {
    fs.writeFileSync(f, k.toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return key();
    throw e;
  }
  return (cachedKey = k);
}

export function seal(text: string): Sealed {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return { iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function unseal(s: Sealed): string {
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(s.iv, "base64"));
  d.setAuthTag(Buffer.from(s.tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(s.data, "base64")), d.final()]).toString("utf8");
}

const stored = (): Stored => getSetting<Stored>(SETTING) ?? {};

/** What Réglages shows: never the secret, only that there is one, its kind, its last 4 characters and when. */
export function claudeSecretInfo() {
  const c = stored()[SPACE]?.claude;
  return c ? { set: true as const, mode: c.mode, hint: c.hint, updatedAt: c.updatedAt } : { set: false as const };
}

/** Saves the connection of Claude for the render machines, or clears it (`null`). Returns why it was refused. */
export function saveClaudeSecret(input: { mode: unknown; secret: unknown } | null): string | undefined {
  const all = stored();
  if (input === null) {
    const { claude: _c, ...rest } = all[SPACE] ?? {};
    void _c;
    setSetting(SETTING, { ...all, [SPACE]: rest });
    return;
  }
  const mode = input.mode === "api-key" ? "api-key" : input.mode === "account" ? "account" : undefined;
  if (!mode) return "Choisissez abonnement ou clé API";
  const secret = typeof input.secret === "string" ? input.secret.trim() : "";
  if (!SECRET.test(secret)) return mode === "account" ? "Collez le jeton donné par « claude setup-token »" : "Collez la clé API Anthropic";
  if (mode === "api-key" && !secret.startsWith("sk-ant-")) return "Une clé API Anthropic commence par sk-ant-";
  setSetting(SETTING, { ...all, [SPACE]: { ...all[SPACE], claude: { mode, sealed: seal(secret), hint: secret.slice(-4), updatedAt: new Date().toISOString() } } });
}

/** Render steps that never call Claude: the machine gets no key for them. */
const NO_CLAUDE = new Set(["preview", "final"]);

/**
 * The keys a job needs, for the worker that claimed it with its own token, or undefined. Only a cloud machine gets them
 * (a Mac uses its own login of Claude, as before), and only for a step that calls Claude. The worker keeps them in
 * memory for that job only (never on its disk, never in its logs).
 */
export function secretsForJob(job: Pick<MontageJob, "action">, worker: WorkerTokenInfo | undefined) {
  if (!worker || worker.kind !== "cloud" || NO_CLAUDE.has(String(job.action))) return undefined;
  const c = stored()[SPACE]?.claude;
  if (!c) return undefined;
  try {
    return { claude: { mode: c.mode, secret: unseal(c.sealed) } };
  } catch (e) {
    // A changed or lost key: the secret must be typed again in Réglages. Never the secret itself in the log.
    console.error("[clés worker] clé de Claude illisible (METRICOVE_SECRETS_KEY ou secrets.key changé ?) :", (e as Error).message);
    return undefined;
  }
}
