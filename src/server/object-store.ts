import crypto from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

// Object storage compatible with S3 (METRI-68): the library's videos, photos and covers can live there instead of on
// the server's disk. Any provider that speaks S3 works (Infomaniak or Exoscale in Switzerland, Cloudflare R2, AWS…):
// requests are signed by hand (AWS Signature V4, presigned URLs), so no SDK is needed. Off while S3_BUCKET is unset.

export type StoreConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** https://endpoint/bucket/key (default) rather than https://bucket.endpoint/key. */
  pathStyle: boolean;
  /** Prepended to every key, e.g. "metricove/". */
  prefix: string;
};

/** The object storage set in the environment, or undefined: the files then stay on the server's disk. */
export function storeConfig(env: Record<string, string | undefined> = process.env): StoreConfig | undefined {
  const bucket = env.S3_BUCKET?.trim();
  const endpoint = env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) return undefined;
  if (!/^https?:\/\//.test(endpoint)) return undefined;
  const prefix = (env.S3_PREFIX ?? "").trim().replace(/^\/+/, "");
  return {
    endpoint,
    region: env.S3_REGION?.trim() || "us-east-1",
    bucket,
    accessKeyId,
    secretAccessKey,
    pathStyle: env.S3_PATH_STYLE !== "0" && env.S3_PATH_STYLE !== "false",
    prefix: prefix && !prefix.endsWith("/") ? `${prefix}/` : prefix,
  };
}

/** A key kept in the media table: "s3:<key>". A plain file name is a file on the server's disk. */
export const STORED = "s3:";
export const isStored = (file: string | null | undefined): file is string => !!file && file.startsWith(STORED);
export const keyOf = (file: string) => file.slice(STORED.length);

/** RFC 3986, as S3 wants it (encodeURIComponent leaves !'()* alone). */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: crypto.BinaryLike, data: string) => crypto.createHmac("sha256", key).update(data).digest();
const sha256 = (data: string) => crypto.createHash("sha256").update(data).digest("hex");

/**
 * A presigned URL (AWS Signature V4, query string): anyone holding it can do `method` on `key` until it expires.
 * `query` adds parameters that are signed too (e.g. response-content-type). `now` is for tests.
 */
export function presign(cfg: StoreConfig, method: "GET" | "PUT" | "DELETE" | "HEAD", key: string, expiresSec: number, opts: { query?: Record<string, string>; now?: Date } = {}) {
  const url = new URL(cfg.endpoint);
  const fullKey = cfg.prefix + key;
  const host = cfg.pathStyle ? url.host : `${cfg.bucket}.${url.host}`;
  const base = url.pathname.replace(/\/+$/, "");
  const objectPath = `${base}${cfg.pathStyle ? `/${enc(cfg.bucket)}` : ""}/${fullKey.split("/").map(enc).join("/")}`;
  const now = opts.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const params: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.max(1, Math.min(604_800, Math.round(expiresSec)))),
    "X-Amz-SignedHeaders": "host",
    ...(opts.query ?? {}),
  };
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${enc(k)}=${enc(params[k])}`)
    .join("&");
  const canonical = [method, objectPath, canonicalQuery, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, day), cfg.region), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(toSign).digest("hex");
  return `${url.protocol}//${host}${objectPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** The S3 error in a few words (its XML <Code> and <Message>), for the logs and the alerts. */
async function failure(res: Response, what: string) {
  const text = await res.text().catch(() => "");
  const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1];
  const message = text.match(/<Message>([^<]+)<\/Message>/)?.[1];
  return new Error(`Stockage objet : ${what} refusé (${res.status}${code ? ` ${code}` : ""}${message ? ` : ${message}` : ""})`);
}

/** Sends a file of the disk to `key` (streamed, never read whole into memory). */
export async function putFile(cfg: StoreConfig, key: string, file: string, contentType: string) {
  const size = fs.statSync(file).size;
  const res = await fetch(presign(cfg, "PUT", key, 3600), {
    method: "PUT",
    headers: { "content-type": contentType, "content-length": String(size) },
    body: Readable.toWeb(fs.createReadStream(file)) as ReadableStream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  if (!res.ok) throw await failure(res, "l'envoi");
  await res.body?.cancel();
}

/** Deletes `key` (an object already gone is fine). */
export async function deleteObject(cfg: StoreConfig, key: string) {
  const res = await fetch(presign(cfg, "DELETE", key, 300), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw await failure(res, "la suppression");
  await res.body?.cancel();
}

/** Size of `key` in bytes, or undefined when it does not exist. */
export async function objectSize(cfg: StoreConfig, key: string) {
  const res = await fetch(presign(cfg, "HEAD", key, 300), { method: "HEAD" });
  if (res.status === 404) return undefined;
  if (!res.ok) throw await failure(res, "la lecture");
  return Number(res.headers.get("content-length") ?? 0);
}

/** The whole object in memory (for the networks that want the bytes, such as LinkedIn). */
export async function readObject(cfg: StoreConfig, key: string) {
  const res = await fetch(presign(cfg, "GET", key, 600));
  if (!res.ok) throw await failure(res, "la lecture");
  return Buffer.from(await res.arrayBuffer());
}

/** `len` bytes of `key` from byte `start` (a Range request: reading an MP4's header without downloading the video). */
export async function readRange(cfg: StoreConfig, key: string, start: number, len: number) {
  if (len <= 0) return Buffer.alloc(0);
  const res = await fetch(presign(cfg, "GET", key, 300), { headers: { range: `bytes=${start}-${start + len - 1}` } });
  if (!res.ok) throw await failure(res, "la lecture");
  const buf = Buffer.from(await res.arrayBuffer());
  // A server that ignores Range sends the whole object (200): keep the part asked for.
  return res.status === 206 ? buf : buf.subarray(start, start + len);
}

/** Downloads `key` into the file `dest` (streamed). */
export async function downloadTo(cfg: StoreConfig, key: string, dest: string) {
  const res = await fetch(presign(cfg, "GET", key, 3600));
  if (!res.ok || !res.body) throw await failure(res, "la lecture");
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), fs.createWriteStream(dest));
}
