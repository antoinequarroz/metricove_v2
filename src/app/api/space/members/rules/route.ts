import { NextResponse } from "next/server";
import { currentSpace, MAIN_SPACE } from "@/server/space";
import { saveSpaceRules } from "@/server/space-team";

/** The rules of a client space (METRI-73): { creatorsPublish }. Admins only (the middleware). */
export async function PUT(req: Request) {
  const space = currentSpace();
  if (!space || space === MAIN_SPACE) return NextResponse.json({ error: "Réglage des espaces clients" }, { status: 400 });
  return NextResponse.json({ rules: saveSpaceRules(space, (await req.json().catch(() => ({}))) as Record<string, unknown>) });
}
