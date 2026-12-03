import { NextResponse } from "next/server";
import { costSummary, saveBudgets, saveRates } from "@/server/costs";

export const dynamic = "force-dynamic";

/** Réglages → Coûts and À valider: the rates, the month's totals and the cost of each video made (METRI-70). */
export function GET() {
  return NextResponse.json(costSummary());
}

/** Saves the rates given (the others stay), and the budgets per project under `budgets` (METRI-79). */
export async function PUT(req: Request) {
  const b = await req.json().catch(() => ({}));
  const { budgets, ...rates } = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  if (Object.keys(rates).length) saveRates(rates);
  if (budgets !== undefined) saveBudgets(budgets);
  return NextResponse.json(costSummary());
}
