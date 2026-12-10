// Données d'un espace client (METRI-80) : pages légales publiques, export, demande puis suppression complète.
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> node --test scripts/space-data.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const ADMIN = `admin-${tag}@exemple.ch`;
const VALIDATOR = `valideur-${tag}@exemple.ch`;
const NAME = `Client à supprimer ${tag}`;

const session = crypto.createHmac("sha256", PASSWORD).update("metricove-session-v1").digest("hex");
const signSpace = (s) => `${s}.${crypto.createHmac("sha256", `space:${SECRET}`).update(s).digest("base64url")}`;
const spaceSession = (s, email) => crypto.createHmac("sha256", `session:${session}`).update(`${s}\n${email}`).digest("base64url");
const asOwner = { cookie: `mc_session=${session}` };
let S = "";
const as = (email) => ({ cookie: `mc_session=${spaceSession(S, email)}; mc_space=${signSpace(S)}; mc_member=${encodeURIComponent(email)}` });
const call = async (who, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...who }, redirect: "manual" });
  const text = await r.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: r.status, body, headers: r.headers };
};

test("les conditions et la confidentialité se lisent sans être connecté", async () => {
  for (const path of ["/conditions", "/confidentialite"]) {
    const r = await call({}, path);
    assert.equal(r.status, 200, path);
    assert.match(r.body, /Metricove/);
  }
  assert.match((await call({}, "/confidentialite")).body, /Anthropic/);
});

let post = "";
let antoinePosts = 0;

test("un espace avec du contenu s'exporte en entier, sans secret", async () => {
  antoinePosts = (await call(asOwner, "/api/state")).body.posts.length;
  S = (await call(asOwner, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: NAME }) })).body.space.id;
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: ADMIN, role: "admin" }) });
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: VALIDATOR, role: "valide" }) });
  const a = as(ADMIN);
  const project = (await call(a, "/api/projects", { method: "POST", body: JSON.stringify({ name: "Projet exporté" }) })).body.project;
  const acc = (await call(a, "/api/accounts", { method: "POST", body: JSON.stringify({ network: "instagram", handle: `exp_${tag}` }) })).body.account;
  await call(a, `/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ accountIds: [acc.id] }) });
  post = (await call(a, "/api/posts", { method: "POST", body: JSON.stringify({ accountIds: [acc.id], scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), caption: "À exporter" }) })).body.id;
  const exp = await call(a, "/api/space/export");
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get("content-disposition") ?? "", /attachment/);
  assert.equal(exp.body.format, "metricove-export-v1");
  assert.deepEqual([exp.body.projects.length, exp.body.accounts.length, exp.body.posts.length, exp.body.members.length], [1, 1, 1, 2]);
  assert.ok(!JSON.stringify(exp.body).includes(SECRET), "pas de secret dans l'export");
  assert.equal((await call(as(VALIDATOR), "/api/space/export")).status, 403);
  assert.equal((await call(asOwner, `/api/settings/spaces/${S}/export`)).body.posts.length, 1);
  assert.equal((await call(asOwner, "/api/space/export")).status, 400, "pas d'export de l'espace d'Antoine par cette route");
});

test("le client demande la suppression, Antoine la voit, le client peut annuler", async () => {
  const a = as(ADMIN);
  assert.equal((await call(as(VALIDATOR), "/api/space/deletion", { method: "POST" })).status, 403);
  assert.equal((await call(a, "/api/space/deletion", { method: "POST" })).status, 201);
  const mine = (await call(asOwner, "/api/settings/spaces")).body.spaces.find((s) => s.id === S);
  assert.ok(mine.deletionAsked, "visible dans Réglages → Clients");
  assert.equal((await call(a, "/api/space/deletion", { method: "DELETE" })).body.request, null);
  assert.equal((await call(a, "/api/space/deletion", { method: "POST" })).status, 201);
});

test("Antoine supprime tout, en tapant le nom exact", async () => {
  assert.equal((await call(asOwner, `/api/settings/spaces/${S}?tout=1`, { method: "DELETE", body: JSON.stringify({ confirm: "pas le nom" }) })).status, 400);
  assert.equal((await call(asOwner, "/api/settings/spaces/main?tout=1", { method: "DELETE", body: JSON.stringify({ confirm: "Antoine" }) })).status, 400);
  const r = await call(asOwner, `/api/settings/spaces/${S}?tout=1`, { method: "DELETE", body: JSON.stringify({ confirm: NAME }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.purged.projects, r.body.purged.accounts, r.body.purged.posts, r.body.purged.members], [1, 1, 1, 2]);
  // Gone: the space, its people's access, its post (even for Antoine), and nothing of Antoine's went with it.
  assert.ok(!(await call(asOwner, "/api/settings/spaces")).body.spaces.some((s) => s.id === S));
  assert.equal((await call(as(ADMIN), "/api/state")).status, 401);
  const state = (await call(asOwner, "/api/state")).body;
  assert.equal(state.posts.length, antoinePosts);
  assert.ok(!state.posts.some((p) => p.id === post));
  assert.equal((await call(asOwner, `/api/posts/${post}/history`)).body?.events?.length ?? 0, 0);
});
