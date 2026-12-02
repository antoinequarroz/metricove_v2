import { NextResponse } from "next/server";
import { costSummary, saveRates } from "@/server/costs";

export const dynamic = "force-dynamic";

/** Réglages → Coûts and À valider: the rates, the month's totals and the cost of each video made (METRI-70). */
export function GET() {
  return NextResponse.json(costSummary());
}

/** Saves the rates given (the others stay). */
export async function PUT(req: Request) {
  const b = await req.json().catch(() => ({}));
  saveRates(b);
  return NextResponse.json(costSummary());
}
