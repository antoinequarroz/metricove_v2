import { NextResponse } from "next/server";
import { memberOf } from "@/server/db";
import { currentSpace, MAIN_SPACE } from "@/server/space";
import { changeRole, dismiss, invite, spaceMembers, spaceRules } from "@/server/space-team";
import { viewer } from "@/server/viewer";

/**
 * Réglages → Membres (METRI-73): the admins of a client space manage its people. The middleware lets only admins
 * here (src/server/roles.ts); Antoine looking at the space is one. Antoine's own space has no members.
 */
async function who() {
  const space = currentSpace();
  if (!space || space === MAIN_SPACE) return undefined;
  const v = await viewer();
  const name = v.owner ? "Antoine" : (v.email && (memberOf(v.email)?.name || v.email)) || "Un admin";
  return { space, by: { name, owner: v.owner }, self: v.email };
}

const none = () => NextResponse.json({ error: "Ton espace n'a pas de membres : il est réservé aux administrateurs du Compte PostMelo" }, { status: 400 });

export async function GET() {
  const w = await who();
  if (!w) return none();
  return NextResponse.json({ members: spaceMembers(w.space), rules: spaceRules(w.space), self: w.self });
}

/** { email, name?, role } */
export async function POST(req: Request) {
  const w = await who();
  if (!w) return none();
  const r = await invite(w.space, (await req.json().catch(() => ({}))) as Record<string, unknown>, w.by);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json(r, { status: 201 });
}

/** { email, role } */
export async function PATCH(req: Request) {
  const w = await who();
  if (!w) return none();
  const b = (await req.json().catch(() => ({}))) as { email?: unknown; role?: unknown };
  const r = changeRole(w.space, typeof b.email === "string" ? b.email : "", b.role, w.by);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ member: r });
}

/** ?email=… */
export async function DELETE(req: Request) {
  const w = await who();
  if (!w) return none();
  const r = dismiss(w.space, new URL(req.url).searchParams.get("email") ?? "", w.by);
  if (r !== true) return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ ok: true });
}
