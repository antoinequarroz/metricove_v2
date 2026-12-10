import { NextResponse } from "next/server";
import { currentSpace, MAIN_SPACE } from "@/server/space";
import { cancelDeletion, deletionRequest, requestDeletion } from "@/server/space-data";
import { viewer } from "@/server/viewer";

export const dynamic = "force-dynamic";

/** The deletion of the space (METRI-80): asked by one of its admins, done by Antoine. Admins only (the middleware). */
export function GET() {
  return NextResponse.json({ request: deletionRequest(currentSpace() ?? MAIN_SPACE) ?? null });
}

export async function POST() {
  const v = await viewer();
  const r = await requestDeletion(currentSpace() ?? MAIN_SPACE, v.owner ? "Antoine" : (v.email ?? "un admin"));
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ request: r }, { status: 201 });
}

export function DELETE() {
  cancelDeletion(currentSpace() ?? MAIN_SPACE);
  return NextResponse.json({ request: null });
}
