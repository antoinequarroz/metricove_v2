// Facturation des espaces clients (METRI-81). Contre un serveur de dev qui parle à un faux Stripe que ce script
// ouvre lui-même sur le port 3999 :
//   STRIPE_SECRET_KEY=sk_test_faux STRIPE_API_BASE=http://localhost:3999 STRIPE_WEBHOOK_SECRET=whsec_essai \
//   APP_PASSWORD=… API_TOKEN=… DATA_DIR=/tmp/mc pnpm next dev -p 3124
//   BASE=http://localhost:3124 PASSWORD=… SECRET=<API_TOKEN> WHSEC=whsec_essai node --test scripts/billing.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";

const BASE = process.env.BASE ?? "http://localhost:3124";
const PASSWORD = process.env.PASSWORD ?? "";
const SECRET = process.env.SECRET ?? "";
const WHSEC = process.env.WHSEC ?? "whsec_essai";
const tag = crypto.randomUUID().slice(0, 6);
const ADMIN = `admin-${tag}@exemple.ch`;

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

// The fake Stripe: remembers what Metricove asked for.
const asked = [];
const stripe = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = Object.fromEntries(new URLSearchParams(raw));
    asked.push({ method: req.method, path: req.url, body, auth: req.headers.authorization });
    const send = (o) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
    if (req.url === "/v1/products") return send({ id: `prod_${body["metadata[plan]"]}` });
    if (req.url === "/v1/checkout/sessions") return send({ id: "cs_1", url: "https://checkout.stripe.test/cs_1" });
    if (req.url === "/v1/billing_portal/sessions") return send({ url: "https://billing.stripe.test/p_1" });
    if (req.url === "/v1/subscriptions/sub_1" && req.method === "GET") return send({ id: "sub_1", items: { data: [{ id: "si_1" }] } });
    if (req.url === "/v1/subscriptions/sub_1") return send({ id: "sub_1" });
    if (req.url === "/v1/invoiceitems") return send({ id: "ii_1" });
    res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "inconnu" } }));
  });
});
before(() => new Promise((ok) => stripe.listen(3999, ok)));
after(() => stripe.close());

const hook = async (event, secret = WHSEC) => {
  const raw = JSON.stringify({ created: Math.floor(Date.now() / 1000), ...event });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  const r = await fetch(`${BASE}/api/billing/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${sig}` }, body: raw });
  return r.status;
};
let P = "";
const video = (who, projectId = P) => call(who, "/api/montage/jobs", { method: "POST", body: JSON.stringify({ kind: "motion", mode: "video", projectId, request: "Un reel qui présente la nouvelle collection d'hiver en trois temps." }) });

test("Antoine offre une formule : le client voit son quota, au-delà ses nouvelles vidéos attendent", async () => {
  S = (await call(asOwner, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: `Facturation ${tag}` }) })).body.space.id;
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: ADMIN, role: "admin" }) });
  const none = (await call(as(ADMIN), "/api/space/billing")).body.billing;
  assert.deepEqual([none.plan, none.used, none.stripe], [undefined, 0, true]);
  assert.equal((await call(asOwner, `/api/settings/spaces/${S}`, { method: "PATCH", body: JSON.stringify({ plan: "publier" }) })).status, 200);
  P = (await call(as(ADMIN), "/api/projects", { method: "POST", body: JSON.stringify({ name: `Marque ${tag}` }) })).body.project.id;
  const offered = (await call(as(ADMIN), "/api/space/billing")).body.billing;
  assert.deepEqual([offered.plan, offered.status, offered.quota, offered.byOwner, offered.portal], ["publier", "offert", 4, true, false]);
  for (let i = 0; i < 4; i++) assert.equal((await video(as(ADMIN))).status, 201, `vidéo ${i + 1} sur 4`);
  const over = await video(as(ADMIN));
  assert.equal(over.status, 402);
  assert.match(over.body.error, /Quota du mois atteint : 4 vidéos sur 4/);
  assert.match((await video(as(ADMIN), "")).body.error, /Choisis un projet/, "sans projet, la vidéo ne compterait nulle part");
  assert.equal((await video(asOwner, "")).status, 201, "l'espace d'Antoine n'a pas de quota");
  const row = (await call(asOwner, "/api/settings/spaces")).body.spaces.find((s) => s.id === S);
  assert.deepEqual([row.billing.plan, row.billing.used], ["publier", 4]);
  // Publier = 1 person: the admin cannot invite a second one, Antoine can.
  const second = await call(as(ADMIN), "/api/space/members", { method: "POST", body: JSON.stringify({ email: `deux-${tag}@exemple.ch`, role: "createur" }) });
  assert.equal(second.status, 400);
  assert.match(second.body.error, /1 personne/);
  // Publier = 1 brand: a second project waits for a bigger plan.
  const brand = await call(as(ADMIN), "/api/projects", { method: "POST", body: JSON.stringify({ name: `Deuxième ${tag}` }) });
  assert.equal(brand.status, 400);
  assert.match(brand.body.error, /1 marque/);
  assert.deepEqual([row.billing.brands, row.billing.brandsMax], [1, 1]);
  // Extra videos go on a Stripe invoice: not for a plan Antoine offered.
  assert.equal((await call(as(ADMIN), "/api/space/billing", { method: "PUT", body: JSON.stringify({ on: true }) })).status, 400);
});

test("le client paie par Stripe : page de paiement, webhook signé, changement de formule, portail", async () => {
  const chosen = await call(as(ADMIN), "/api/space/billing", { method: "POST", body: JSON.stringify({ plan: "creer", yearly: true }) });
  assert.deepEqual([chosen.status, chosen.body.url], [200, "https://checkout.stripe.test/cs_1"]);
  const checkout = asked.find((a) => a.path === "/v1/checkout/sessions");
  assert.equal(checkout.auth, "Bearer sk_test_faux");
  assert.equal(checkout.body["line_items[0][price_data][unit_amount]"], "79000", "79 CHF × 10 mois");
  assert.equal(checkout.body["line_items[0][price_data][recurring][interval]"], "year");
  assert.equal(checkout.body["line_items[0][price_data][product]"], "prod_creer");
  assert.equal(checkout.body.client_reference_id, S);
  assert.equal(checkout.body.customer_email, ADMIN);

  assert.equal(await hook({ type: "checkout.session.completed", data: { object: { client_reference_id: S, customer: `cus_${tag}`, subscription: "sub_1", metadata: { space: S, plan: "creer", yearly: "1" } } } }, "whsec_faux"), 400, "mauvaise signature");
  assert.equal(await hook({ type: "checkout.session.completed", data: { object: { client_reference_id: S, customer: `cus_${tag}`, subscription: "sub_1", metadata: { space: S, plan: "creer", yearly: "1" } } } }), 200);
  const paid = (await call(as(ADMIN), "/api/space/billing")).body.billing;
  assert.deepEqual([paid.plan, paid.status, paid.yearly, paid.quota, paid.portal, paid.byOwner], ["creer", "active", true, 20, true, undefined]);
  assert.equal((await video(as(ADMIN))).status, 201, "20 vidéos maintenant");
  assert.equal((await call(asOwner, `/api/settings/spaces/${S}`, { method: "PATCH", body: JSON.stringify({ plan: "studio" }) })).status, 400, "Antoine ne remplace pas un abonnement payé");

  // Moving up: the running subscription changes, pro rata.
  const up = await call(as(ADMIN), "/api/space/billing", { method: "POST", body: JSON.stringify({ plan: "studio", yearly: true }) });
  assert.deepEqual([up.status, up.body.billing?.plan], [200, "studio"]);
  const change = asked.find((a) => a.path === "/v1/subscriptions/sub_1" && a.method === "POST");
  assert.deepEqual([change.body["items[0][id]"], change.body["items[0][price_data][unit_amount]"], change.body.proration_behavior], ["si_1", "199000", "create_prorations"]);

  const portal = await call(as(ADMIN), "/api/space/billing", { method: "POST", body: JSON.stringify({ portal: true }) });
  assert.equal(portal.body.url, "https://billing.stripe.test/p_1");
  assert.equal(asked.find((a) => a.path === "/v1/billing_portal/sessions").body.customer, `cus_${tag}`);
});

test("paiement raté puis résiliation : les nouvelles vidéos attendent, un vieil événement ne revient pas en arrière", async () => {
  assert.equal(await hook({ type: "invoice.payment_failed", data: { object: { customer: `cus_${tag}` } } }), 200);
  assert.equal((await call(as(ADMIN), "/api/space/billing")).body.billing.status, "past_due");
  assert.match((await video(as(ADMIN))).body.error, /paiement/);
  assert.equal(await hook({ type: "invoice.paid", data: { object: { customer: `cus_${tag}` } } }), 200);
  assert.equal((await call(as(ADMIN), "/api/space/billing")).body.billing.status, "active");
  assert.equal(await hook({ type: "customer.subscription.deleted", data: { object: { id: "sub_1", customer: `cus_${tag}`, status: "canceled", metadata: { space: S, plan: "studio", yearly: "1" } } } }), 200);
  assert.equal((await call(as(ADMIN), "/api/space/billing")).body.billing.status, "canceled");
  assert.match((await video(as(ADMIN))).body.error, /résilié/);
  assert.equal(await hook({ created: 1, type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: `cus_${tag}`, status: "active", metadata: { space: S, plan: "studio" } } } }), 200);
  assert.equal((await call(as(ADMIN), "/api/space/billing")).body.billing.status, "canceled", "un événement plus ancien est ignoré");
  // A space Metricove does not know (another product on the same Stripe account): accepted, nothing changes.
  assert.equal(await hook({ type: "checkout.session.completed", data: { object: { metadata: { space: "inconnu", plan: "creer" } } } }), 200);
});

test("au-delà du quota : la vidéo en plus va sur la facture Stripe, jusqu'au plafond choisi", async () => {
  S = (await call(asOwner, "/api/settings/spaces", { method: "POST", body: JSON.stringify({ name: `En plus ${tag}` }) })).body.space.id;
  await call(asOwner, `/api/settings/spaces/${S}/members`, { method: "POST", body: JSON.stringify({ email: ADMIN, role: "admin" }) });
  P = (await call(as(ADMIN), "/api/projects", { method: "POST", body: JSON.stringify({ name: `Marque 2 ${tag}` }) })).body.project.id;
  assert.equal(await hook({ type: "customer.subscription.updated", data: { object: { id: `sub_${tag}`, customer: `cus2_${tag}`, status: "active", metadata: { space: S, plan: "publier", yearly: "0" } } } }), 200);
  const b = (await call(as(ADMIN), "/api/space/billing")).body.billing;
  assert.deepEqual([b.plan, b.overage.possible, b.overage.on], ["publier", true, false]);
  for (let i = 0; i < 4; i++) assert.equal((await video(as(ADMIN))).status, 201);
  assert.match((await video(as(ADMIN))).body.error, /permets les vidéos en plus/);
  const on = await call(as(ADMIN), "/api/space/billing", { method: "PUT", body: JSON.stringify({ on: true, max: 1 }) });
  assert.deepEqual([on.status, on.body.billing.overage.on, on.body.billing.overage.max], [200, true, 1]);
  assert.equal((await video(as(ADMIN))).status, 201, "la 5e passe en plus");
  const item = asked.filter((a) => a.path === "/v1/invoiceitems").at(-1);
  assert.deepEqual([item.body.customer, item.body.subscription, item.body.amount, item.body.currency], [`cus2_${tag}`, `sub_${tag}`, "200", "chf"]);
  assert.match((await video(as(ADMIN))).body.error, /Plafond des vidéos en plus atteint : 1 sur 1/);
  const after = (await call(as(ADMIN), "/api/space/billing")).body.billing;
  assert.deepEqual([after.used, after.overage.used], [5, 1]);
});
