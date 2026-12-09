// Accueil guidé d'un espace client (METRI-74). Contre un serveur de dev, comme scripts/roles.mjs :
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> node --test scripts/onboarding.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const ADMIN = `admin-${tag}@exemple.ch`;
const VALIDATOR = `valideur-${tag}@exemple.ch`;

const session = crypto.createHmac("sha256", PASSWORD).update("metricove-session-v1").digest("hex");
const signSpace = (s) => `${s}.${crypto.createHmac("sha256", `space:${SECRET}`).update(s).digest("base64url")}`;
const spaceSession = (s, email) => crypto.createHmac("sha256", `session:${session}`).update(`${s}\n${email}`).digest("base64url");
const asOwner = { cookie: `mc_session=${session}` };
let S = "";
const as = (email) => ({ cookie: `mc_session=${spaceSession(S, email)}; mc_space=${signSpace(S)}; mc_member=${encodeURIComponent(email)}` });
const call = async (who, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...who }, redirect: "manual" });
  let body;
  try {
    body = await r.json();
  } catch {
    body = undefined;
  }
  return { status: r.status, body, location: r.headers.get("location") };
};
const put = (who, body) => call(who, "/api/space/onboarding", { method: "PUT", body: JSON.stringify(body) });
const step = (o, id) => o.steps.find((s) => s.id === id);

test("un nouvel espace commence par l'accueil, à 0 sur 6", async () => {
  S = (await call(asOwner, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: "Accueil" }) })).body.space.id;
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: ADMIN, role: "admin" }) });
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: VALIDATOR, role: "valide" }) });
  const o = await call(as(ADMIN), "/api/space/onboarding");
  assert.equal(o.status, 200);
  assert.equal(o.body.progress, 0);
  assert.equal((await call(as(ADMIN), "/")).location?.endsWith("/bienvenue"), true);
  assert.equal((await call(as(ADMIN), "/api/state")).body.space.onboarding.total, 6);
  // Antoine's own space has none, and goes to the calendar.
  assert.equal((await call(asOwner, "/api/space/onboarding")).status, 400);
  assert.match((await call(asOwner, "/")).location ?? "", /\/calendar$/);
  // Only admins.
  assert.equal((await call(as(VALIDATOR), "/api/space/onboarding")).status, 403);
  assert.match((await call(as(VALIDATOR), "/bienvenue")).location ?? "", /\/a-valider$/);
});

test("chaque étape se fait, se saute et se reprend", async () => {
  const a = as(ADMIN);
  const project = (await call(a, "/api/projects", { method: "POST", body: JSON.stringify({ name: "Projet accueil" }) })).body.project;
  let o = (await put(a, { spaceName: "Boulangerie" })).body;
  assert.equal(o.space.name, "Boulangerie");
  assert.equal(step(o, "espace").done, true);
  const acc = (await call(a, "/api/accounts", { method: "POST", body: JSON.stringify({ network: "instagram", handle: `acc_${tag}` }) })).body.account;
  await call(a, `/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ accountIds: [acc.id] }) });
  o = (await put(a, { ai: "metricove", format: "reel" })).body;
  assert.deepEqual([step(o, "reseaux").done, step(o, "ia").done, step(o, "format").done, o.format], [true, true, true, "reel"]);
  o = (await put(a, { skip: "strategie" })).body;
  assert.equal(step(o, "strategie").skipped, true);
  assert.equal(o.progress, 5);
  assert.equal((await put(a, { format: "nimporte" })).status, 400);
  o = (await put(a, { resume: "strategie" })).body;
  assert.equal(step(o, "strategie").skipped, false);
  o = (await put(a, { skip: "strategie" })).body;
  o = (await put(a, { skip: "plan" })).body;
  assert.equal(o.complete, true);
  assert.match((await call(a, "/")).location ?? "", /\/calendar$/);
});
