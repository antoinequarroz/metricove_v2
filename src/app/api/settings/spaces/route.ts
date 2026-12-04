import { NextResponse } from "next/server";
import { newSpace, spacesOverview } from "@/server/spaces-admin";

export const dynamic = "force-dynamic";

/** Réglages → Clients (METRI-72): every space, its people and its projects. */
export function GET() {
  return NextResponse.json({ spaces: spacesOverview() });
}

/** A new client space: { name }. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { name?: unknown };
  const r = newSpace(b.name);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ space: r }, { status: 201 });
}
