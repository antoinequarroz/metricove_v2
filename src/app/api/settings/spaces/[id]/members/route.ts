import { NextResponse } from "next/server";
import { listSpaces } from "@/server/db";
import { MAIN_SPACE } from "@/server/space";
import { changeRole, dismiss, invite } from "@/server/space-team";

type Ctx = { params: Promise<{ id: string }> };

const owner = () => ({ name: listSpaces().find((s) => s.id === MAIN_SPACE)?.name || "Antoine", owner: true });

/**
 * Invites a person into the space (METRI-73): { email, name?, role? }. They enter at their first sign-in with the
 * Compte PostMelo within 7 days; the answer says whether the mail left, and gives the link to send otherwise.
 */
export async function POST(req: Request, { params }: Ctx) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const r = await invite((await params).id, b, owner());
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 400 });
  return NextResponse.json(r, { status: 201 });
}

/** Changes a person's role: { email, role }. */
export async function PATCH(req: Request, { params }: Ctx) {
  const b = (await req.json().catch(() => ({}))) as { email?: unknown; role?: unknown };
  const r = changeRole((await params).id, typeof b.email === "string" ? b.email : "", b.role, { owner: true });
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ member: r });
}

/** Takes a person out: ?email=… Their session ends at once. */
export async function DELETE(req: Request, { params }: Ctx) {
  const r = dismiss((await params).id, new URL(req.url).searchParams.get("email") ?? "", { owner: true });
  if (r !== true) return NextResponse.json({ error: r }, { status: 404 });
  return NextResponse.json({ ok: true });
}
