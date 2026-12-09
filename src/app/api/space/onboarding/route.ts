import { NextResponse } from "next/server";
import { onboardingOf, updateOnboarding } from "@/server/onboarding";
import { currentSpace, MAIN_SPACE } from "@/server/space";

export const dynamic = "force-dynamic";

/** L'accueil guidé de l'espace (METRI-74). Admins of the space only (the middleware, src/server/roles.ts). */
export function GET() {
  const space = currentSpace() ?? MAIN_SPACE;
  const o = onboardingOf(space);
  if (!o) return NextResponse.json({ error: "L'accueil guidé est fait pour les espaces clients" }, { status: 400 });
  return NextResponse.json(o);
}

export async function PUT(req: Request) {
  const r = updateOnboarding(currentSpace() ?? MAIN_SPACE, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json(r);
}
