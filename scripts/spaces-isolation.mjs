// Espaces clients (METRI-72) : prouve qu'un espace ne voit rien d'un autre, dans l'app comme par l'API.
// Contre un serveur lancé avec un mot de passe et un API_TOKEN (le secret qui signe les espaces) :
//   APP_PASSWORD=… API_TOKEN=… npx next dev -p 3124
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> node --test scripts/spaces-isolation.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const EMAIL = `client-${crypto.randomUUID().slice(0, 6)}@exemple.ch`;

// The same derivations as src/server/auth.ts and src/server/space.ts.
const session = crypto.createHmac("sha256", PASSWORD).update("metricove-session-v1").digest("hex");
const signSpace = (s) => `${s}.${crypto.createHmac("sha256", `space:${SECRET}`).update(s).digest("base64url")}`;
const spaceSession = (s, email) => crypto.createHmac("sha256", `session:${session}`).update(`${s}\n${email}`).digest("base64url");

const asA = { cookie: `mc_session=${session}` };
// The client space is made by Antoine in Réglages → Clients, with the client's address (before the tests run).
let B = "";
let asB = {};
const call = async (who, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...who, ...(init.headers ?? {}) }, redirect: "manual" });
  let body;
  try {
    body = await r.json();
  } catch {
    body = undefined;
  }
  return { status: r.status, body };
};

test("Antoine crée l'espace d'un client et lui ouvre l'accès", async () => {
  const made = await call(asA, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: "Client de test" }) });
  assert.equal(made.status, 201);
  B = made.body.space.id;
  assert.equal((await call(asA, `/api/settings/spaces/${B}/members`, { method: "POST", body: JSON.stringify({ email: EMAIL }) })).status, 201);
  asB = { cookie: `mc_session=${spaceSession(B, EMAIL)}; mc_space=${signSpace(B)}; mc_member=${encodeURIComponent(EMAIL)}` };
  // Personne n'entre dans l'espace d'Antoine par la liste des membres.
  assert.equal((await call(asA, "/api/settings/spaces/main/members", { method: "POST", body: JSON.stringify({ email: "x@exemple.ch" }) })).status, 400);
  const state = await call(asB, "/api/state");
  assert.equal(state.status, 200);
  assert.deepEqual([state.body.space.id, state.body.space.owner], [B, false]);
});

test("Antoine (mot de passe) voit son contenu ; le nouvel espace est vide", async () => {
  const a = await call(asA, "/api/state");
  assert.equal(a.status, 200);
  assert.ok(a.body.posts.length > 0 && a.body.projects.length > 0, "l'espace principal a du contenu");
  const b = await call(asB, "/api/state");
  assert.equal(b.status, 200);
  for (const k of ["posts", "projects", "accounts", "media"]) assert.equal(b.body[k].length, 0, `${k} vide dans l'espace ${B}`);
});

test("un projet créé dans un espace n'apparaît pas dans l'autre", async () => {
  const made = await call(asB, "/api/projects", { method: "POST", body: JSON.stringify({ name: "Projet du client" }) });
  assert.equal(made.status, 200);
  const id = made.body.project.id;
  assert.ok((await call(asB, "/api/projects")).body.projects.some((p) => p.id === id));
  assert.ok(!(await call(asA, "/api/projects")).body.projects.some((p) => p.id === id), "Antoine ne le voit pas");
  assert.equal((await call(asB, `/api/projects/${id}/month-plan`)).status, 200);
  assert.equal((await call(asA, `/api/projects/${id}/month-plan`)).status, 404);
});

test("un espace ne lit, ne déplace ni ne supprime un post d'un autre", async () => {
  const post = (await call(asA, "/api/state")).body.posts.find((p) => p.status !== "publishing" && p.status !== "published");
  assert.ok(post, "un post d'Antoine");
  assert.equal((await call(asB, `/api/posts/${post.id}/history`)).body?.events?.length ?? 0, 0);
  assert.equal((await call(asB, `/api/posts/${post.id}`, { method: "PATCH", body: JSON.stringify({ scheduledAt: "2030-01-01T10:00:00Z" }) })).status, 404);
  assert.equal((await call(asB, `/api/posts/${post.id}`, { method: "DELETE" })).status, 404);
  const again = (await call(asA, "/api/state")).body.posts.find((p) => p.id === post.id);
  assert.ok(again, "le post est toujours là");
  assert.equal(again.scheduledAt, post.scheduledAt);
});

test("les réglages de l'app restent à Antoine", async () => {
  for (const path of ["/api/settings/mail", "/api/settings/workers", "/api/settings/spaces", "/api/mcp/keys", "/api/accounts/sync"]) assert.equal((await call(asB, path)).status, 403, path);
});

test("on ne change pas d'espace en trichant", async () => {
  // Un en-tête d'espace envoyé par le navigateur est ignoré.
  const forged = await call(asB, "/api/state", { headers: { "x-metricove-space": "main" } });
  assert.equal(forged.body.posts.length, 0);
  // Sans le cookie d'espace, la session d'un client n'ouvre rien (pas de retour à l'espace d'Antoine).
  assert.equal((await call({ cookie: `mc_session=${spaceSession(B, EMAIL)}; mc_member=${encodeURIComponent(EMAIL)}` }, "/api/state")).status, 401);
  // Un cookie d'espace mal signé non plus.
  assert.equal((await call({ cookie: `mc_session=${spaceSession(B, EMAIL)}; mc_space=main.faux; mc_member=${encodeURIComponent(EMAIL)}` }, "/api/state")).status, 401);
  // Ni la session d'une autre personne avec l'adresse de ce client.
  assert.equal((await call({ cookie: `mc_session=${spaceSession(B, "autre@exemple.ch")}; mc_space=${signSpace(B)}; mc_member=${encodeURIComponent(EMAIL)}` }, "/api/state")).status, 401);
});

test("un envoi de fichier appartient à l'espace qui l'a commencé", async () => {
  const up = await call(asB, "/api/uploads", { method: "POST", body: JSON.stringify({ name: "rush.mp4", size: 10 }) });
  assert.equal(up.status, 201);
  assert.equal((await call(asB, `/api/uploads/${up.body.id}`)).status, 200);
  assert.equal((await call(asA, `/api/uploads/${up.body.id}`)).status, 404);
});

test("Antoine déplace un projet dans l'espace du client, et peut l'ouvrir", async () => {
  const made = await call(asA, "/api/projects", { method: "POST", body: JSON.stringify({ name: "Projet à confier" }) });
  const id = made.body.project.id;
  const moved = await call(asA, `/api/settings/spaces/${B}/projects`, { method: "POST", body: JSON.stringify({ projectId: id }) });
  assert.equal(moved.status, 200);
  assert.ok((await call(asB, "/api/projects")).body.projects.some((p) => p.id === id), "le client le voit");
  assert.ok(!(await call(asA, "/api/projects")).body.projects.some((p) => p.id === id), "il a quitté l'espace d'Antoine");
  // Antoine ouvre l'espace du client : l'app montre cet espace, ses réglages restent les siens.
  const view = await fetch(`${BASE}/api/settings/view`, { method: "POST", headers: { "content-type": "application/json", ...asA }, body: JSON.stringify({ spaceId: B }) });
  assert.equal(view.status, 200);
  const cookie = view.headers.getSetCookie().find((c) => c.startsWith("mc_view="))?.split(";")[0];
  assert.ok(cookie, "cookie de vue");
  const asView = { cookie: `${asA.cookie}; ${cookie}` };
  const seen = await call(asView, "/api/state");
  assert.deepEqual([seen.body.space.id, seen.body.space.viewing], [B, true]);
  assert.ok(seen.body.projects.some((p) => p.id === id));
  assert.equal((await call(asView, "/api/settings/mail")).status, 200);
  // Le client ne peut pas se servir de ce cookie pour entrer chez Antoine.
  assert.equal((await call({ cookie: `${asB.cookie}; ${cookie.replace(B, "main")}` }, "/api/state")).body.space.id, B);
  // Retour du projet chez Antoine.
  assert.equal((await call(asA, "/api/settings/spaces/main/projects", { method: "POST", body: JSON.stringify({ projectId: id }) })).status, 200);
});

test("un client retiré de son espace est dehors tout de suite", async () => {
  assert.equal((await call(asA, `/api/settings/spaces/${B}/members?email=${encodeURIComponent(EMAIL)}`, { method: "DELETE" })).status, 200);
  assert.equal((await call(asB, "/api/state")).status, 401);
});
