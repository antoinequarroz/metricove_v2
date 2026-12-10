// Le design de chaque post (revue du workflow, propositions 1 et 3, 10.12.2026) : un média envoyé avec `design` le
// garde, son post aussi ; un post enregistré sans `design` prend celui de son média ; « Refaire en… » accepte un style.
// Contre un serveur lancé avec un mot de passe et un API_TOKEN, comme scripts/roles.mjs :
//   APP_PASSWORD=… API_TOKEN=… npx next dev -p 3124
//   BASE=http://localhost:3124 SECRET=<API_TOKEN> node --test scripts/design.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import zlib from "node:zlib";

const BASE = process.env.BASE ?? "http://localhost:3124";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const auth = { authorization: `Bearer ${SECRET}` };
const call = async (path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { ...(init.body instanceof FormData ? {} : { "content-type": "application/json" }), ...auth, ...init.headers } });
  return { status: r.status, body: await r.json().catch(() => undefined) };
};

/** A real 1080 × 1350 PNG (one colour), small enough to send as multipart. */
function png(w = 1080, h = 1350) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const upload = (post) => {
  const form = new FormData();
  form.set("file", new Blob([png()], { type: "image/png" }), `visuel-${tag}.png`);
  if (post) form.set("post", JSON.stringify(post));
  return call("/api/media", { method: "POST", body: form });
};

let account;
test("préparer un compte", async () => {
  const r = await call("/api/accounts", { method: "POST", body: JSON.stringify({ network: "instagram", handle: `design_${tag}` }) });
  assert.equal(r.status < 300, true, JSON.stringify(r.body));
  account = r.body.account;
});

test("un média envoyé avec un design le garde, et son post aussi", async () => {
  const r = await upload({ caption: "Essai design", accounts: [account.id], status: "review", design: { style: "  Autopilote   classique ", engine: "Autopilote-V1", hook: "question", extra: 1 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.media.design, { style: "Autopilote classique", engine: "autopilote-v1", hook: "question" });
  assert.deepEqual(r.body.post.design, r.body.media.design);
  const state = (await call("/api/state")).body;
  assert.deepEqual(state.media.find((m) => m.id === r.body.media.id).design, r.body.media.design);
  assert.deepEqual(state.posts.find((p) => p.id === r.body.post.id).design, r.body.media.design);
});

test("un design sans nom de style est ignoré", async () => {
  const r = await upload({ design: { engine: "signature" } });
  assert.equal(r.status, 201);
  assert.equal(r.body.media.design, undefined);
});

test("un post enregistré sans design prend celui de son média, et le garde ensuite", async () => {
  const m = (await upload({ design: { style: "Carnet de lecture", engine: "photo" } })).body.media;
  const when = new Date(Date.now() + 3 * 86400_000).toISOString();
  const a = await call("/api/posts", { method: "POST", body: JSON.stringify({ accountIds: [account.id], caption: "Sans design", mediaId: m.id, scheduledAt: when, status: "draft" }) });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual(a.body.design, { style: "Carnet de lecture", engine: "photo" });
  // Saved again by the editor, which does not send it: it stays.
  const b = await call("/api/posts", { method: "POST", body: JSON.stringify({ id: a.body.id, accountIds: [account.id], caption: "Modifié", mediaId: m.id, scheduledAt: when, status: "draft" }) });
  assert.deepEqual(b.body.design, a.body.design);
  // Named by a script: it wins; null takes it away.
  const c = await call("/api/posts", { method: "POST", body: JSON.stringify({ id: a.body.id, accountIds: [account.id], caption: "x", mediaId: m.id, scheduledAt: when, design: { style: "Liste punchy" } }) });
  assert.deepEqual(c.body.design, { style: "Liste punchy" });
  const d = await call("/api/posts", { method: "POST", body: JSON.stringify({ id: a.body.id, accountIds: [account.id], caption: "x", mediaId: m.id, scheduledAt: when, design: null }) });
  assert.equal(d.body.design, undefined);
});

test("un post qui change de média prend le design du nouveau", async () => {
  const m1 = (await upload({ design: { style: "Style A" } })).body.media;
  const m2 = (await upload({ design: { style: "Style B" } })).body.media;
  const when = new Date(Date.now() + 4 * 86400_000).toISOString();
  const a = (await call("/api/posts", { method: "POST", body: JSON.stringify({ accountIds: [account.id], caption: "a", mediaId: m1.id, scheduledAt: when }) })).body;
  const b = (await call("/api/posts", { method: "POST", body: JSON.stringify({ id: a.id, accountIds: [account.id], caption: "a", mediaId: m2.id, scheduledAt: when }) })).body;
  assert.equal(a.design.style, "Style A");
  assert.equal(b.design.style, "Style B");
});

test("la page du rapport de la semaine s’ouvre", async () => {
  const r = await fetch(`${BASE}/stats/semaine`, { headers: auth });
  assert.equal(r.status, 200);
});
