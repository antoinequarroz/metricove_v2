import { NextResponse } from "next/server";
import { applyStripeEvent, verifyStripeSignature } from "@/server/billing";

export const dynamic = "force-dynamic";

/**
 * Les événements de Stripe (METRI-81) : paiement réussi, abonnement changé ou résilié, paiement raté. Route
 * publique (le middleware la laisse passer) : seule la signature STRIPE_WEBHOOK_SECRET fait foi.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Webhook Stripe non configuré" }, { status: 503 });
  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret)) return NextResponse.json({ error: "Signature refusée" }, { status: 400 });
  let event: Parameters<typeof applyStripeEvent>[0];
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Corps illisible" }, { status: 400 });
  }
  applyStripeEvent(event);
  return NextResponse.json({ received: true });
}
