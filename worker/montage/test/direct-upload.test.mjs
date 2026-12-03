// Envoi direct vers le stockage objet et rush suivi jusqu'au bucket (METRI-68) : node --test test/direct-upload.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Api } from "../lib/api.mjs";

const TOKEN = "mcw_test_" + "z".repeat(20);
const dir = mkdtempSync(join(tmpdir(), "direct-"));
const file = join(dir, "reel.mp4");
writeFileSync(file, Buffer.alloc(20_000, 3));

/** Un faux Metricove (/api/…) et un faux bucket (/bucket/…) sur le même port. `direct` : le serveur a un stockage objet. */
async function fake({ direct = true, bucketFails = false } = {}) {
  const seen = [];
  const objects = new Map();
  const chunks = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const body = [];
    req.on("data", (c) => body.push(c));
    req.on("end", () => {
      const buf = Buffer.concat(body);
      seen.push({ method: req.method, path: url.pathname, auth: req.headers.authorization ?? null, json: req.headers["content-type"]?.includes("json") ? JSON.parse(buf || "{}") : undefined });
      const port = server.address().port;
      if (url.pathname.startsWith("/bucket/")) {
        if (req.method === "PUT") {
          if (bucketFails) return res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
          objects.set(url.pathname, buf);
          return res.writeHead(200).end();
        }
        const obj = objects.get(url.pathname);
        return obj ? res.writeHead(200).end(obj) : res.writeHead(404).end();
      }
      if (req.method === "POST" && url.pathname === "/api/uploads") {
        const b = JSON.parse(buf);
        const id = `up${seen.length}`;
        return res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify(direct && b.direct ? { id, put: `http://127.0.0.1:${port}/bucket/media/${id}.mp4?X-Amz-Signature=s`, chunk: 8 << 20 } : { id, chunk: 8 << 20 }));
      }
      if (req.method === "POST" && /^\/api\/uploads\/\w+$/.test(url.pathname)) {
        const id = url.pathname.split("/").pop();
        const obj = objects.get(`/bucket/media/${id}.mp4`);
        return obj ? res.writeHead(200).end(JSON.stringify({ received: obj.length, complete: true })) : res.writeHead(409).end("{}");
      }
      if (req.method === "PUT" && /^\/api\/uploads\/\w+$/.test(url.pathname)) {
        chunks.push(buf);
        const received = chunks.reduce((n, c) => n + c.length, 0);
        return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ received }));
      }
      if (req.method === "GET" && url.pathname === "/api/montage/rushes/r1/file") {
        objects.set("/bucket/rushes/r1.webm", Buffer.from("rush du face cam"));
        return res.writeHead(302, { location: `http://127.0.0.1:${port}/bucket/rushes/r1.webm?X-Amz-Signature=s` }).end();
      }
      res.writeHead(404).end();
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const api = new Api({ metricoveUrl: `http://127.0.0.1:${server.address().port}`, apiToken: TOKEN });
  return { api, seen, objects, chunks, close: () => server.close() };
}

test("avec un stockage objet : le fichier va au bucket sans le jeton, puis l'envoi est confirmé", async () => {
  const f = await fake();
  try {
    const progress = [];
    const id = await f.api.upload(file, "reel.mp4", (a, b) => progress.push([a, b]));
    assert.equal(id, "up1");
    assert.deepEqual(f.seen[0].json, { name: "reel.mp4", size: 20_000, direct: true });
    const put = f.seen.find((s) => s.path.startsWith("/bucket/"));
    assert.equal(put.auth, null, "le jeton de Metricove ne part jamais vers le bucket");
    assert.ok(f.objects.get("/bucket/media/up1.mp4").equals(readFileSync(file)));
    assert.ok(f.seen.some((s) => s.method === "POST" && s.path === "/api/uploads/up1" && s.auth === `Bearer ${TOKEN}`));
    assert.equal(f.chunks.length, 0);
    assert.deepEqual(progress, [[20_000, 20_000]]);
  } finally {
    f.close();
  }
});

test("sans stockage objet (ou serveur plus ancien) : envoi par morceaux, comme avant", async () => {
  const f = await fake({ direct: false });
  try {
    assert.equal(await f.api.upload(file, "reel.mp4"), "up1");
    assert.equal(f.chunks.length, 1);
    assert.ok(!f.seen.some((s) => s.path.startsWith("/bucket/")));
  } finally {
    f.close();
  }
});

test("le bucket refuse : repli sur l'envoi par morceaux, le fichier arrive quand même", async () => {
  const f = await fake({ bucketFails: true });
  try {
    const id = await f.api.upload(file, "reel.mp4");
    assert.notEqual(id, "up1", "un nouvel envoi, par morceaux");
    assert.equal(Buffer.concat(f.chunks).length, 20_000);
    assert.deepEqual(f.seen.filter((s) => s.path === "/api/uploads").map((s) => s.json.direct), [true, undefined]);
  } finally {
    f.close();
  }
});

test("un rush dans le bucket : la redirection est suivie sans le jeton", async () => {
  const f = await fake();
  try {
    const dest = join(dir, "rush.webm");
    await f.api.downloadRush("r1", dest);
    assert.equal(readFileSync(dest, "utf8"), "rush du face cam");
    const [first, second] = f.seen;
    assert.equal(first.auth, `Bearer ${TOKEN}`);
    assert.equal(second.path, "/bucket/rushes/r1.webm");
    assert.equal(second.auth, null);
  } finally {
    f.close();
  }
});
