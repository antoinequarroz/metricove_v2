// Rôles dans un espace client (METRI-73) : prouve qu'un « valide seulement » ne fait que valider, commenter et
// lire, qu'un créateur ne publie pas sans validation, et que seul un admin gère les membres.
// Contre un serveur lancé avec un mot de passe et un API_TOKEN, comme scripts/spaces-isolation.mjs :
//   APP_PASSWORD=… API_TOKEN=… npx next dev -p 3124
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> node --test scripts/roles.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const tag = crypto.randomUUID().slice(0, 6);
const ADMIN = `admin-${tag}@exemple.ch`;
const CREATOR = `createur-${tag}@exemple.ch`;
const VALIDATOR = `valideur-${tag}@exemple.ch`;

// The same derivations as src/server/auth.ts, src/server/space.ts and src/server/roles.ts.
const session = crypto.createHmac("sha256", PASSWORD).update("metricove-session-v1").digest("hex");
const signSpace = (s) => `${s}.${crypto.createHmac("sha256", `space:${SECRET}`).update(s).digest("base64url")}`;
const spaceSession = (s, email) => crypto.createHmac("sha256", `session:${session}`).update(`${s}\n${email}`).digest("base64url");
const signRole = (s, role) => `${role}.${crypto.createHmac("sha256", `role:${SECRET}`).update(`${s}\n${role}`).digest("base64url")}`;

const asOwner = { cookie: `mc_session=${session}` };
let S = "";
const as = (email) => ({ cookie: `mc_session=${spaceSession(S, email)}; mc_space=${signSpace(S)}; mc_member=${encodeURIComponent(email)}` });

const call = async (who, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...who, ...(init.headers ?? {}) }, redirect: "manual" });
  let body;
  try {
    body = await r.json();
  } catch {
    body = undefined;
  }
  return { status: r.status, body, location: r.headers.get("location") };
};
const post = (who, path, body) => call(who, path, { method: "POST", body: JSON.stringify(body) });

let account = "";
let reviewPost = "";

test("Antoine crée un espace et invite un admin, un créateur et un valideur", async () => {
  const made = await post(asOwner, "/api/settings/spaces", { name: "Client des rôles" });
  assert.equal(made.status, 201);
  S = made.body.space.id;
  for (const [email, role] of [
    [ADMIN, "admin"],
    [CREATOR, "createur"],
    [VALIDATOR, "valide"],
  ]) {
    const r = await post(asOwner, `/api/settings/spaces/${S}/members`, { email, role });
    assert.equal(r.status, 201, email);
    assert.equal(r.body.member.role, role);
    assert.equal(r.body.member.state, "invited");
    assert.match(r.body.link, /\/login\?invitation=/);
  }
  assert.equal((await post(asOwner, `/api/settings/spaces/${S}/members`, { email: "x@exemple.ch", role: "chef" })).status, 400, "rôle inconnu");
  const state = await call(as(VALIDATOR), "/api/state");
  assert.equal(state.status, 200);
  assert.equal(state.body.space.role, "valide");
  assert.equal((await call(as(CREATOR), "/api/state")).body.space.role, "createur");
});

test("seul un admin touche aux réseaux et aux membres", async () => {
  const acc = await post(as(ADMIN), "/api/accounts", { network: "instagram", handle: `roles_${tag}` });
  assert.equal(acc.status, 200);
  account = acc.body.account.id;
  assert.equal((await post(as(CREATOR), "/api/accounts", { network: "tiktok", handle: `c_${tag}` })).status, 403);
  assert.equal((await call(as(CREATOR), `/api/accounts/${account}`, { method: "DELETE" })).status, 403);
  assert.equal((await call(as(CREATOR), "/api/space/members")).status, 403);
  assert.equal((await call(as(VALIDATOR), "/api/space/members")).status, 403);
  const list = await call(as(ADMIN), "/api/space/members");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.members.map((m) => m.email).sort(), [ADMIN, CREATOR, VALIDATOR].sort());
  // Antoine's own space has no members.
  assert.equal((await call(asOwner, "/api/space/members")).status, 400);
});

test("un admin client invite dans son espace, pas ailleurs", async () => {
  const other = `autre-${tag}@exemple.ch`;
  assert.equal((await post(as(ADMIN), "/api/space/members", { email: other, role: "valide" })).status, 201);
  assert.equal((await call(as(ADMIN), "/api/space/members", { method: "PATCH", body: JSON.stringify({ email: other, role: "createur" }) })).body.member.role, "createur");
  assert.equal((await call(as(ADMIN), `/api/space/members?email=${encodeURIComponent(other)}`, { method: "DELETE" })).status, 200);
  // Someone of another space is not taken from it.
  const B = (await post(asOwner, "/api/settings/spaces", { name: "Autre client" })).body.space.id;
  const theirs = `pris-${tag}@exemple.ch`;
  await post(asOwner, `/api/settings/spaces/${B}/members`, { email: theirs });
  assert.equal((await post(as(ADMIN), "/api/space/members", { email: theirs })).status, 400);
  // The last admin stays an admin.
  assert.equal((await call(as(ADMIN), "/api/space/members", { method: "PATCH", body: JSON.stringify({ email: ADMIN, role: "valide" }) })).status, 400);
  assert.equal((await call(as(ADMIN), `/api/space/members?email=${encodeURIComponent(ADMIN)}`, { method: "DELETE" })).status, 400);
});

test("le post d'un créateur attend une validation, il ne la donne pas", async () => {
  const at = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const made = await post(as(CREATOR), "/api/posts", { accountIds: [account], scheduledAt: at, caption: "Post du créateur", status: "scheduled" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const p = made.body.post ?? made.body;
  assert.equal(p.status, "review");
  reviewPost = p.id;
  const approve = await post(as(CREATOR), `/api/posts/${reviewPost}/review`, { action: "approve" });
  assert.equal(approve.status, 403);
});

test("un « valide seulement » valide, commente et lit, rien d'autre", async () => {
  const v = as(VALIDATOR);
  for (const path of ["/api/state", "/api/projects", "/api/stats", "/api/montage/jobs"]) assert.equal((await call(v, path)).status, 200, path);
  assert.equal((await post(v, "/api/projects", { name: "Non" })).status, 403);
  assert.equal((await post(v, "/api/posts", { accountIds: [account], scheduledAt: new Date().toISOString() })).status, 403);
  assert.equal((await call(v, `/api/posts/${reviewPost}`, { method: "DELETE" })).status, 403);
  assert.equal((await post(v, "/api/media", {})).status, 403);
  assert.equal((await post(v, "/api/montage/jobs", {})).status, 403);
  assert.equal((await post(v, "/api/uploads", { name: "rush.mp4", size: 10 })).status, 401);
  // A review action other than approve or comment.
  assert.equal((await post(v, `/api/posts/${reviewPost}/review`, { action: "remake", kind: "photo" })).status, 403);
  // Approving is theirs (the post itself may still refuse, for a missing media, but not for the role).
  assert.notEqual((await post(v, `/api/posts/${reviewPost}/review`, { action: "approve", now: true })).status, 403);
  // The pages to make things send them to « À valider ».
  const page = await call(v, "/videos/studio");
  assert.equal(page.status, 307);
  assert.match(page.location ?? "", /\/a-valider$/);
});

test("un rôle forgé ne passe pas", async () => {
  const v = as(VALIDATOR);
  // The header sent by the browser is replaced by the middleware's.
  assert.equal((await post({ ...v, "x-metricove-role": signRole(S, "admin") }, "/api/projects", { name: "Non" })).status, 403);
  const state = await call({ ...v, "x-metricove-role": signRole(S, "admin") }, "/api/state");
  assert.equal(state.body.space.role, "valide");
});

test("un admin peut laisser ses créateurs publier, et changer un rôle tout de suite", async () => {
  assert.equal((await call(as(ADMIN), "/api/space/members/rules", { method: "PUT", body: JSON.stringify({ creatorsPublish: true }) })).status, 200);
  assert.equal((await call(as(CREATOR), "/api/state")).body.space.creatorsPublish, true);
  const at = new Date(Date.now() + 8 * 86_400_000).toISOString();
  const made = await post(as(CREATOR), "/api/posts", { accountIds: [account], scheduledAt: at, caption: "Sans validation", status: "draft" });
  assert.equal(made.status, 200);
  assert.notEqual((await post(as(CREATOR), `/api/posts/${(made.body.post ?? made.body).id}/review`, { action: "approve" })).status, 403);
  await call(as(ADMIN), "/api/space/members/rules", { method: "PUT", body: JSON.stringify({ creatorsPublish: false }) });
  // Promoted: the validator creates at once, without signing in again.
  assert.equal((await call(as(ADMIN), "/api/space/members", { method: "PATCH", body: JSON.stringify({ email: VALIDATOR, role: "createur" }) })).status, 200);
  assert.equal((await post(as(VALIDATOR), "/api/projects", { name: "Maintenant oui" })).status, 200);
});
