import { NextResponse } from "next/server";
import { dropSpace, editSpace } from "@/server/spaces-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Renames a space: { name }. */
export async function PATCH(req: Request, { params }: Ctx) {
  const b = (await req.json().catch(() => ({}))) as { name?: unknown };
  const r = editSpace((await params).id, b.name);
  if (r !== true) return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}

/** Deletes an empty client space. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const r = dropSpace((await params).id);
  if (r !== true) return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 409 });
  return NextResponse.json({ ok: true });
}
