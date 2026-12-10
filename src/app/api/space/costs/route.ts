import { NextResponse } from "next/server";
import { spaceSpend } from "@/server/costs";
import { currentSpace, MAIN_SPACE } from "@/server/space";

export const dynamic = "force-dynamic";

/** What the client space spent this month, against the budget Antoine gave it. Admins only (the middleware). */
export function GET() {
  const s = currentSpace() ?? MAIN_SPACE;
  if (s === MAIN_SPACE) return NextResponse.json({ error: "Tes coûts sont dans Réglages → Coûts" }, { status: 400 });
  return NextResponse.json(spaceSpend(s));
}
