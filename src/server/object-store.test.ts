// Object storage (METRI-68): node --test src/server/object-store.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deleteObject, downloadTo, objectSize, presign, putFile, readObject, readRange, storeConfig, type StoreConfig } from "./object-store.ts";

test("signature V4 : l'exemple officiel d'AWS (URL présignée GET)", () => {
  const cfg: StoreConfig = { endpoint: "https://s3.amazonaws.com", region: "us-east-1", bucket: "examplebucket", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", pathStyle: false, prefix: "" };
  const url = presign(cfg, "GET", "test.txt", 86400, { now: new Date("2013-05-24T00:00:00Z") });
  assert.equal(
    url,
    "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
  );
});

test("réglage : rien sans les 4 variables, chemin du bucket par défaut, préfixe terminé par /", () => {
  assert.equal(storeConfig({ S3_BUCKET: "b" }), undefined);
  const env = { S3_BUCKET: "metricove", S3_ENDPOINT: "https://s3.pub1.infomaniak.cloud/", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s", S3_PREFIX: "prod" };
  const cfg = storeConfig(env)!;
  assert.deepEqual(cfg, { endpoint: "https://s3.pub1.infomaniak.cloud", region: "us-east-1", bucket: "metricove", accessKeyId: "k", secretAccessKey: "s", pathStyle: true, prefix: "prod/" });
  const url = new URL(presign(cfg, "GET", "media/a b.mp4", 60, { query: { "response-content-type": "video/mp4" } }));
  assert.equal(url.host, "s3.pub1.infomaniak.cloud");
  assert.equal(url.pathname, "/metricove/prod/media/a%20b.mp4");
  assert.equal(url.searchParams.get("response-content-type"), "video/mp4");
  assert.equal(storeConfig({ ...env, S3_ENDPOINT: "s3.example.com" }), undefined, "un endpoint sans https:// est refusé");
});

test("envoi, taille, lecture et suppression contre un faux S3", async () => {
  const objects = new Map<string, Buffer>();
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    seen.push(`${req.method} ${url.pathname}`);
    if (!url.searchParams.get("X-Amz-Signature")) return res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
    const key = url.pathname;
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        assert.equal(Number(req.headers["content-length"]), body.length);
        objects.set(key, body);
        res.writeHead(200).end();
      });
      return;
    }
    const obj = objects.get(key);
    if (req.method === "DELETE") return objects.delete(key), res.writeHead(204).end();
    if (!obj) return res.writeHead(404).end("<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>");
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
    if (range && req.method === "GET") {
      const part = obj.subarray(Number(range[1]), Number(range[2]) + 1);
      return res.writeHead(206, { "content-length": part.length }).end(part);
    }
    res.writeHead(200, { "content-length": obj.length });
    res.end(req.method === "HEAD" ? undefined : obj);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const port = (server.address() as { port: number }).port;
    const cfg: StoreConfig = { endpoint: `http://127.0.0.1:${port}`, region: "ch-1", bucket: "metricove", accessKeyId: "k", secretAccessKey: "s", pathStyle: true, prefix: "" };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
    const file = path.join(dir, "v.mp4");
    fs.writeFileSync(file, Buffer.alloc(300_000, 7));
    await putFile(cfg, "media/v.mp4", file, "video/mp4");
    assert.equal(await objectSize(cfg, "media/v.mp4"), 300_000);
    assert.equal((await readObject(cfg, "media/v.mp4")).length, 300_000);
    // A Range read (an MP4's header) and a streamed download (a direct upload brought to the disk).
    fs.writeFileSync(file, Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)));
    await putFile(cfg, "media/r.mp4", file, "video/mp4");
    assert.deepEqual([...(await readRange(cfg, "media/r.mp4", 10, 4))], [10, 11, 12, 13]);
    await downloadTo(cfg, "media/r.mp4", path.join(dir, "copie.mp4"));
    assert.ok(fs.readFileSync(path.join(dir, "copie.mp4")).equals(fs.readFileSync(file)));
    await deleteObject(cfg, "media/r.mp4");
    await deleteObject(cfg, "media/v.mp4");
    assert.equal(await objectSize(cfg, "media/v.mp4"), undefined);
    await deleteObject(cfg, "media/v.mp4");
    await assert.rejects(readObject(cfg, "media/absent.mp4"), /lecture refusé \(404 NoSuchKey : The specified key does not exist\.\)/);
    assert.ok(seen.every((s) => s.includes("/metricove/media/")));
  } finally {
    server.close();
  }
});
