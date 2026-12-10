// Connexions, clés et budget propres à chaque espace client. Contre un serveur de dev :
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> node --test scripts/space-connections.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const ADMIN = `admin-${tag}@exemple.ch`;
const CREATOR = `createur-${tag}@exemple.ch`;

const session = crypto.createHmac("sha256", PASSWORD).update("metricove-session-v1").digest("hex");
const signSpace = (s) => `${s}.${crypto.createHmac("sha256", `space:${SECRET}`).update(s).digest("base64url")}`;
const spaceSession = (s, email) => crypto.createHmac("sha256", `session:${session}`).update(`${s}\n${email}`).digest("base64url");
const asOwner = { cookie: `mc_session=${session}` };
let S = "";
const as = (email) => ({ cookie: `mc_session=${spaceSession(S, email)}; mc_space=${signSpace(S)}; mc_member=${encodeURIComponent(email)}` });
const call = async (who, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...who } });
  return { status: r.status, body: await r.json().catch(() => undefined) };
};

test("un admin client gère ses équipes treg, un créateur non", async () => {
  S = (await call(asOwner, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: `Connexions ${tag}` }) })).body.space.id;
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: ADMIN, role: "admin" }) });
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: CREATOR, role: "createur" }) });
  const mine = await call(as(ADMIN), "/api/space/treg");
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.teams, [], "aucune équipe d'Antoine dans l'espace du client");
  assert.equal((await call(as(ADMIN), "/api/space/treg", { method: "POST", body: JSON.stringify({ label: "client", token: "court" }) })).status, 400);
  assert.equal((await call(as(CREATOR), "/api/space/treg")).status, 403);
  assert.equal((await call(as(ADMIN), "/api/settings/treg")).status, 403, "les équipes d'Antoine restent à lui");
  // Importing their accounts is theirs now (the demo server has nothing to import, but the route is open to them).
  assert.notEqual((await call(as(ADMIN), "/api/accounts/sync", { method: "POST" })).status, 403);
  assert.equal((await call(as(CREATOR), "/api/accounts/sync", { method: "POST" })).status, 403);
});

test("une clé de l'espace passe avant celle de Metricove, sans toucher aux réglages d'Antoine", async () => {
  const before = (await call(asOwner, "/api/settings/audio")).body.keys;
  assert.deepEqual((await call(as(ADMIN), "/api/space/keys")).body.own, { elevenlabs: false, google: false });
  const set = await call(as(ADMIN), "/api/space/keys", { method: "PUT", body: JSON.stringify({ provider: "elevenlabs", key: `sk_test_${tag}` }) });
  // The provider may refuse a fake key when it is reachable; offline, the key is kept and the first real call will tell.
  if (set.status === 200) {
    assert.equal(set.body.own.elevenlabs, true);
    assert.ok(!JSON.stringify(set.body).includes(`sk_test_${tag}`), "la clé ne revient jamais");
    assert.deepEqual((await call(asOwner, "/api/settings/audio")).body.keys, before);
    assert.equal((await call(as(ADMIN), "/api/space/keys", { method: "PUT", body: JSON.stringify({ provider: "elevenlabs", key: "" }) })).body.own.elevenlabs, false);
  } else assert.equal(set.status, 400);
  assert.equal((await call(as(CREATOR), "/api/space/keys")).status, 403);
  assert.equal((await call(asOwner, "/api/space/keys")).status, 400);
});

test("Antoine fixe le budget d'un client, le client le voit", async () => {
  assert.equal((await call(asOwner, `/api/settings/spaces/${S}`, { method: "PATCH", body: JSON.stringify({ budget: "25,50" }) })).status, 200);
  const costs = await call(as(ADMIN), "/api/space/costs");
  assert.deepEqual([costs.status, costs.body.budget, costs.body.chf], [200, 25.5, 0]);
  const row = (await call(asOwner, "/api/settings/spaces")).body.spaces.find((s) => s.id === S);
  assert.equal(row.spend.budget, 25.5);
  await call(asOwner, `/api/settings/spaces/${S}`, { method: "PATCH", body: JSON.stringify({ budget: null }) });
  assert.equal((await call(as(ADMIN), "/api/space/costs")).body.budget, undefined);
  assert.equal((await call(as(CREATOR), "/api/space/costs")).status, 403);
});
