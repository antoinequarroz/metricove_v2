import { NextResponse } from "next/server";
import { letIn, letOut } from "@/server/spaces-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Lets a person into the space at their next sign-in with the Compte PostMelo: { email, name? }. */
export async function POST(req: Request, { params }: Ctx) {
  const b = (await req.json().catch(() => ({}))) as { email?: unknown; name?: unknown };
  const r = letIn((await params).id, b.email, b.name);
  if (r !== true) return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 400 });
  return NextResponse.json({ ok: true }, { status: 201 });
}

/** Takes a person out: ?email=… Their session ends at once. */
export async function DELETE(req: Request, { params }: Ctx) {
  const r = letOut((await params).id, new URL(req.url).searchParams.get("email") ?? "");
  if (r !== true) return NextResponse.json({ error: r }, { status: 404 });
  return NextResponse.json({ ok: true });
}
