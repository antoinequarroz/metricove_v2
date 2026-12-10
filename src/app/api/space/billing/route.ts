import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isPlanId, PLANS } from "@/lib/plans";
import { choosePlan, portalUrl, setOverage, spaceBilling } from "@/server/billing";
import { currentSpace, MAIN_SPACE } from "@/server/space";
import { MEMBER_COOKIE } from "@/server/space-members";

export const dynamic = "force-dynamic";

const clientSpace = () => {
  const s = currentSpace() ?? MAIN_SPACE;
  return s === MAIN_SPACE ? undefined : s;
};

/** L'abonnement de l'espace client (METRI-81) : formule, vidéos du mois, formules proposées. Admins seulement (le middleware). */
export function GET() {
  const s = clientSpace();
  if (!s) return NextResponse.json({ error: "Ton espace n'a pas d'abonnement" }, { status: 400 });
  return NextResponse.json({ billing: spaceBilling(s), plans: Object.values(PLANS) });
}

/**
 * { plan, yearly } : choisir une formule (une page de paiement Stripe la première fois, sinon le changement au
 * prorata) ; { portal: true } : le portail Stripe (factures, carte, résiliation). Retourne { url } où aller, ou
 * l'abonnement à jour.
 */
export async function POST(req: Request) {
  const s = clientSpace();
  if (!s) return NextResponse.json({ error: "Ton espace n'a pas d'abonnement" }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { plan?: unknown; yearly?: unknown; portal?: unknown };
  if (!process.env.STRIPE_SECRET_KEY?.trim()) return NextResponse.json({ error: "Le paiement en ligne n'est pas encore ouvert : écris à Metricove pour choisir une formule." }, { status: 503 });
  try {
    if (b.portal === true) return NextResponse.json({ url: await portalUrl(s) });
    if (!isPlanId(b.plan)) return NextResponse.json({ error: "Formule inconnue" }, { status: 400 });
    const email = (await cookies()).get(MEMBER_COOKIE)?.value?.toLowerCase();
    const url = await choosePlan(s, b.plan, b.yearly === true, email);
    return NextResponse.json(url ? { url } : { billing: spaceBilling(s) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

/** { on, max } : permettre les vidéos en plus du quota, sur la facture Stripe, avec un plafond par mois. */
export async function PUT(req: Request) {
  const s = clientSpace();
  if (!s) return NextResponse.json({ error: "Ton espace n'a pas d'abonnement" }, { status: 400 });
  const refused = setOverage(s, (await req.json().catch(() => ({}))) as { on?: unknown; max?: unknown });
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  return NextResponse.json({ billing: spaceBilling(s) });
}
