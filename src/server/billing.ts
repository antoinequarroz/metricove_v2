import "server-only";
import crypto from "node:crypto";
import { format } from "date-fns";
import { isPlanId, OVERAGE_CHF, OVERAGE_DEFAULT_MAX, OVERAGE_MAX, PLANS, type PlanId, type PlanStatus, type SpaceBilling, videoUnits, yearlyChf } from "@/lib/plans";
import { db, getSetting, listSpaces, setSetting } from "./db";
import { appUrl } from "./mailer";
import { listJobs } from "./montage";
import { currentSpace, MAIN_SPACE, runInSpace } from "./space";

/**
 * Facturation des espaces clients (METRI-81) : une formule par espace, un quota de vidéos par mois, l'abonnement
 * payé par Stripe (Checkout, portail client, webhook). Stripe est appelé par son API REST, sans SDK. Sans
 * STRIPE_SECRET_KEY, Antoine pose les formules à la main (offert ou réglé à part) et le paiement reste fermé.
 * L'espace d'Antoine n'a jamais de formule ni de quota.
 */

type Stored = {
  plan: PlanId;
  status: PlanStatus;
  yearly?: boolean;
  periodEnd?: string;
  byOwner?: boolean;
  customer?: string;
  subscription?: string;
  /** Dernier événement Stripe appliqué : un événement plus ancien qui arrive en retard ne revient pas en arrière. */
  eventAt?: number;
};

const key = (space: string) => `space-plan:${space}`;
const stored = (space: string): Stored | undefined => {
  const s = getSetting<Stored>(key(space));
  return s && isPlanId(s.plan) ? s : undefined;
};
const save = (space: string, s: Stored | undefined) => setSetting(key(space), s);

/** La formule en cours d'un espace (pas une formule résiliée). */
export const planOf = (space: string): PlanId | undefined => {
  const s = stored(space);
  return s && s.status !== "canceled" ? s.plan : undefined;
};

export const stripeReady = () => !!process.env.STRIPE_SECRET_KEY?.trim();

/** Les vidéos du mois d'un espace : un reel 1, une face cam ½ ; une tâche ratée ou annulée ne compte pas. */
export function videosUsed(space: string, now = new Date()): number {
  const month = format(now, "yyyy-MM");
  const jobs = runInSpace(space, () => listJobs());
  return jobs.filter((j) => j.createdAt.startsWith(month) && j.status !== "failed" && j.status !== "cancelled").reduce((n, j) => n + videoUnits(j.kind), 0);
}

/* ---------- Au-delà du quota (METRI-81, suite) ---------- */

type Overage = { on: boolean; max: number };
const overageKey = (space: string) => `space-overage:${space}`;
const overageUsedKey = (space: string, now: Date) => `space-overage-used:${space}:${format(now, "yyyy-MM")}`;
const overageOf = (space: string): Overage => ({ on: false, max: OVERAGE_DEFAULT_MAX, ...(getSetting<Partial<Overage>>(overageKey(space)) ?? {}) });
const overageUsed = (space: string, now = new Date()) => getSetting<number>(overageUsedKey(space, now)) ?? 0;
/** Only a subscription paid by Stripe can carry the extra videos (they go on its next invoice). */
const canOverage = (s: Stored | undefined) => !!s?.customer && !!s.subscription && s.status === "active" && stripeReady();

/** L'admin client permet (ou non) les vidéos en plus du quota, avec un plafond par mois. */
export function setOverage(space: string, b: { on?: unknown; max?: unknown }): string | undefined {
  const s = stored(space);
  if (b.on === true && !canOverage(s)) return "Les vidéos en plus se paient sur la facture Stripe : il faut un abonnement payé par carte";
  const max = Math.round(Number(b.max));
  const next = { ...overageOf(space), ...(typeof b.on === "boolean" ? { on: b.on } : {}), ...(b.max !== undefined && Number.isFinite(max) ? { max: Math.min(OVERAGE_MAX, Math.max(1, max)) } : {}) };
  setSetting(overageKey(space), next);
}

/** Brand limit of the plan: the projects of the space. */
const brandsOf = (space: string) => (db().prepare("select count(*) as n from projects where space_id = ?").get(space) as { n: number }).n;

/** Pourquoi un nouveau projet (une marque) dépasse la formule de l'espace de la requête, ou undefined. */
export function brandBlock(): string | undefined {
  const space = currentSpace();
  if (!space || space === MAIN_SPACE) return;
  const plan = planOf(space);
  if (!plan) return;
  const max = PLANS[plan].brands;
  if (brandsOf(space) < max) return;
  return `La formule ${PLANS[plan].name} compte ${max === 1 ? "1 marque" : `${max} marques`} : passe à la formule Studio dans Réglages → Abonnement pour en ajouter une`;
}

export function spaceBilling(space: string, now = new Date()): SpaceBilling {
  const s = stored(space);
  const o = overageOf(space);
  return {
    ...(s ? { plan: s.plan, status: s.status, ...(s.yearly ? { yearly: true } : {}), ...(s.periodEnd ? { periodEnd: s.periodEnd } : {}), ...(s.byOwner ? { byOwner: true } : {}), quota: PLANS[s.plan].videos } : {}),
    portal: !!s?.customer && stripeReady(),
    used: videosUsed(space, now),
    stripe: stripeReady(),
    brands: brandsOf(space),
    ...(s && s.status !== "canceled" ? { brandsMax: PLANS[s.plan].brands } : {}),
    overage: { on: o.on && canOverage(s), max: o.max, used: overageUsed(space, now), possible: canOverage(s) },
  };
}

/**
 * Ce qu'une nouvelle vidéo (reel ou face cam) demande dans l'espace de la requête : rien, attendre (`blocked`), ou
 * passer en plus du quota (`extra` : les unités à facturer). Un espace sans formule n'a pas encore de quota : seul
 * son budget compte (le temps que chaque client en choisisse une).
 */
export function videoQuota(kind: string, projectId: string | undefined, now = new Date()): { blocked?: string; extra?: number } {
  const units = videoUnits(kind);
  const space = currentSpace();
  if (!units || !space || space === MAIN_SPACE) return {};
  const s = stored(space);
  if (!s) return {};
  // A job without a project belongs to no client space (it would count nowhere): a client's video has a project.
  if (!projectId) return { blocked: "Choisis un projet pour cette vidéo : elle compte dans les vidéos du mois de ton espace." };
  if (s.status === "canceled") return { blocked: "Ton abonnement Metricove est résilié : choisis une formule dans Réglages → Abonnement pour créer de nouvelles vidéos. Les publications continuent." };
  if (s.status === "past_due") return { blocked: "Le dernier paiement de ton abonnement n'est pas passé : mets ta carte à jour dans Réglages → Abonnement. Les publications continuent." };
  const quota = PLANS[s.plan].videos;
  const used = videosUsed(space, now);
  if (used + units <= quota) return {};
  const o = overageOf(space);
  // What is past the quota (a face cam may straddle it: only its part beyond is billed).
  const extra = Math.min(units, used + units - quota);
  if (o.on && canOverage(s) && overageUsed(space, now) + extra <= o.max) return { extra };
  if (o.on && canOverage(s)) return { blocked: `Plafond des vidéos en plus atteint : ${fmt(overageUsed(space, now))} sur ${o.max} ce mois. Relève-le dans Réglages → Abonnement, ou attends le mois prochain.` };
  return { blocked: `Quota du mois atteint : ${fmt(used)} vidéos sur ${quota} avec la formule ${PLANS[s.plan].name}. Passe à une formule plus grande, ou permets les vidéos en plus (${OVERAGE_CHF} CHF le reel) dans Réglages → Abonnement.` };
}

/** Met les vidéos en plus du quota sur la prochaine facture Stripe du client, puis les compte pour le plafond. */
export async function chargeExtra(units: number, title: string, now = new Date()): Promise<string | undefined> {
  const space = currentSpace();
  const s = space ? stored(space) : undefined;
  if (!space || !s?.customer || !s.subscription) return "Pas d'abonnement Stripe pour facturer cette vidéo";
  try {
    await stripe("POST", "invoiceitems", {
      customer: s.customer,
      subscription: s.subscription,
      currency: "chf",
      amount: Math.round(units * OVERAGE_CHF * 100),
      description: `Vidéo en plus du quota : ${title.slice(0, 80)}`,
      metadata: { space },
    });
  } catch (e) {
    return `La vidéo en plus n'a pas pu être ajoutée à ta facture : ${(e as Error).message}`;
  }
  setSetting(overageUsedKey(space, now), overageUsed(space, now) + units);
}

const fmt = (n: number) => n.toLocaleString("fr-CH", { maximumFractionDigits: 1 });

/** Antoine pose ou retire la formule d'un client à la main (offerte, ou réglée en dehors de Stripe). */
export function setOwnerPlan(space: string, raw: unknown): string | undefined {
  if (space === MAIN_SPACE) return "Ton espace n'a pas de formule";
  const s = stored(space);
  if (raw === null || raw === "") {
    if (s?.subscription && s.status !== "canceled") return "Ce client paie par Stripe : il résilie depuis son portail, ou toi depuis le tableau de bord Stripe";
    save(space, undefined);
    return;
  }
  if (!isPlanId(raw)) return "Formule inconnue";
  if (s?.subscription && s.status !== "canceled") return "Ce client paie par Stripe : il change de formule depuis Réglages → Abonnement";
  save(space, { plan: raw, status: "offert", byOwner: true, ...(s?.customer ? { customer: s.customer } : {}) });
}

/* ---------- Stripe ---------- */

/** Encode a nested object the way Stripe's API reads forms: a[b][0][c]=… */
function form(params: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => (typeof item === "object" ? form(item as Record<string, unknown>, `${name}[${i}]`, out) : out.append(`${name}[${i}]`, String(item))));
    else if (typeof v === "object") form(v as Record<string, unknown>, name, out);
    else out.append(name, String(v));
  }
  return out;
}

async function stripe<T = Record<string, unknown>>(method: "GET" | "POST" | "DELETE", path: string, params?: Record<string, unknown>): Promise<T> {
  const secret = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secret) throw new Error("Stripe n'est pas configuré sur ce serveur");
  const base = (process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/+$/, "");
  const r = await fetch(`${base}/v1/${path}`, {
    method,
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/x-www-form-urlencoded", "stripe-version": "2024-06-20" },
    ...(params && method !== "GET" ? { body: form(params).toString() } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!r.ok) throw new Error(body.error?.message ? `Stripe : ${body.error.message}` : `Stripe a répondu ${r.status}`);
  return body;
}

/** The Stripe product of a plan, made once and kept (its prices are given with each subscription). */
async function productOf(plan: PlanId): Promise<string> {
  const known = getSetting<Record<string, string>>("stripe-products") ?? {};
  if (known[plan]) return known[plan];
  const p = PLANS[plan];
  const made = await stripe<{ id: string }>("POST", "products", { name: `Metricove ${p.name}`, description: `${p.videos} vidéos par mois`, metadata: { plan } });
  setSetting("stripe-products", { ...(getSetting<Record<string, string>>("stripe-products") ?? {}), [plan]: made.id });
  return made.id;
}

const priceOf = async (plan: PlanId, yearly: boolean) => ({
  currency: "chf",
  product: await productOf(plan),
  unit_amount: (yearly ? yearlyChf(PLANS[plan]) : PLANS[plan].chf) * 100,
  recurring: { interval: yearly ? "year" : "month" },
});

/**
 * Choisir une formule : une page de paiement Stripe pour un premier abonnement (il s'active quand le webhook
 * arrive), ou le changement direct de l'abonnement en cours, au prorata. Retourne l'adresse où aller, ou rien quand
 * c'est déjà fait.
 */
export async function choosePlan(space: string, plan: PlanId, yearly: boolean, email?: string): Promise<string | undefined> {
  const s = stored(space);
  const metadata = { space, plan, yearly: yearly ? "1" : "0" };
  const back = `${appUrl()}/settings#abonnement`;
  if (s?.subscription && s.status !== "canceled") {
    const sub = await stripe<{ items: { data: { id: string }[] } }>("GET", `subscriptions/${s.subscription}`);
    const item = sub.items?.data?.[0]?.id;
    if (!item) throw new Error("Abonnement Stripe illisible : gère-le depuis le portail");
    await stripe("POST", `subscriptions/${s.subscription}`, { items: [{ id: item, price_data: await priceOf(plan, yearly) }], metadata, proration_behavior: "create_prorations" });
    save(space, { ...s, plan, yearly, byOwner: undefined });
    return;
  }
  const session = await stripe<{ url: string }>("POST", "checkout/sessions", {
    mode: "subscription",
    client_reference_id: space,
    ...(s?.customer ? { customer: s.customer } : email ? { customer_email: email } : {}),
    line_items: [{ quantity: 1, price_data: await priceOf(plan, yearly) }],
    metadata,
    subscription_data: { metadata },
    allow_promotion_codes: true,
    locale: "fr",
    success_url: `${appUrl()}/settings?paiement=ok#abonnement`,
    cancel_url: back,
  });
  return session.url;
}

/** Le portail client de Stripe : factures, carte, changement de formule, résiliation. */
export async function portalUrl(space: string): Promise<string> {
  const customer = stored(space)?.customer;
  if (!customer) throw new Error("Pas encore d'abonnement payé par Stripe pour ton espace");
  const session = await stripe<{ url: string }>("POST", "billing_portal/sessions", { customer, return_url: `${appUrl()}/settings#abonnement`, locale: "fr" });
  return session.url;
}

/** À la suppression complète d'un espace : son abonnement Stripe s'arrête tout de suite, puis la formule s'efface. */
export async function endSpaceBilling(space: string) {
  const s = stored(space);
  if (s?.subscription && s.status !== "canceled" && stripeReady()) await stripe("DELETE", `subscriptions/${s.subscription}`).catch(() => undefined);
  save(space, undefined);
  setSetting(overageKey(space), undefined);
}

/** Vérifie la signature Stripe-Signature (t=…,v1=…) d'un webhook, à 5 minutes près. */
export function verifyStripeSignature(raw: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return parts.filter(([k]) => k === "v1").some(([, v]) => v?.length === expected.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(expected)));
}

const statusOf = (s: string): PlanStatus => (s === "active" || s === "trialing" ? "active" : s === "past_due" || s === "unpaid" || s === "incomplete" ? "past_due" : "canceled");

type StripeObject = {
  id?: string;
  customer?: string;
  subscription?: string;
  client_reference_id?: string;
  status?: string;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data?: { current_period_end?: number }[] };
};

/**
 * Applique un événement Stripe déjà vérifié. Retourne l'espace touché, ou undefined quand l'événement ne concerne
 * pas Metricove (un autre produit du même compte Stripe, un espace supprimé).
 */
export function applyStripeEvent(event: { type?: string; created?: number; data?: { object?: StripeObject } }): string | undefined {
  const o = event.data?.object ?? {};
  // An invoice carries its subscription's metadata elsewhere: its customer tells the space.
  const space = o.metadata?.space ?? o.client_reference_id ?? (o.customer ? listSpaces().find((s) => stored(s.id)?.customer === o.customer)?.id : undefined);
  if (!space || space === MAIN_SPACE || !listSpaces().some((s) => s.id === space)) return;
  const before = stored(space);
  const at = Number(event.created) || 0;
  if (before?.eventAt && at && at < before.eventAt) return space;
  const plan = isPlanId(o.metadata?.plan) ? o.metadata.plan : before?.plan;
  if (!plan) return;
  const periodEnd = o.current_period_end ?? o.items?.data?.[0]?.current_period_end;
  const base: Stored = { ...(before ?? {}), plan, status: before?.status ?? "active", byOwner: undefined, eventAt: at || before?.eventAt };
  switch (event.type) {
    case "checkout.session.completed":
      save(space, { ...base, status: "active", yearly: o.metadata?.yearly === "1", customer: o.customer ?? before?.customer, subscription: o.subscription ?? before?.subscription });
      return space;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      save(space, {
        ...base,
        status: event.type === "customer.subscription.deleted" ? "canceled" : statusOf(o.status ?? "active"),
        yearly: o.metadata?.yearly === "1",
        customer: o.customer ?? before?.customer,
        subscription: o.id ?? before?.subscription,
        ...(periodEnd ? { periodEnd: new Date(periodEnd * 1000).toISOString() } : {}),
      });
      return space;
    case "invoice.payment_failed":
      if (before) save(space, { ...base, status: "past_due" });
      return space;
    case "invoice.paid":
      if (before && before.status === "past_due") save(space, { ...base, status: "active" });
      return space;
  }
  return space;
}
