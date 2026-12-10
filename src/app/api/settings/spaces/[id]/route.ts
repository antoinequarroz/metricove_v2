import { NextResponse } from "next/server";
import { listSpaces } from "@/server/db";
import { setOwnerPlan } from "@/server/billing";
import { setSpaceBudget } from "@/server/costs";
import { purgeSpace } from "@/server/space-data";
import { saveSpaceRules } from "@/server/space-team";
import { dropSpace, editSpace } from "@/server/spaces-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Renames a space: { name }, or sets its rules: { creatorsPublish } (METRI-73). */
export async function PATCH(req: Request, { params }: Ctx) {
  const id = (await params).id;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // The monthly budget of the space: { budget } in francs, null or 0 for none.
  if (b.name === undefined && "budget" in b) {
    if (!listSpaces().some((s) => s.id === id) || id === "main") return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
    setSpaceBudget(id, b.budget);
    return NextResponse.json({ ok: true });
  }
  // Its plan, set by hand (METRI-81): { plan: "creer" } offered or paid outside Stripe, { plan: null } for none.
  if (b.name === undefined && "plan" in b) {
    if (!listSpaces().some((s) => s.id === id)) return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
    const refused = setOwnerPlan(id, b.plan);
    if (refused) return NextResponse.json({ error: refused }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (b.name === undefined && typeof b.creatorsPublish === "boolean") {
    if (!listSpaces().some((s) => s.id === id)) return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
    return NextResponse.json({ rules: saveSpaceRules(id, b) });
  }
  const r = editSpace(id, b.name);
  if (r !== true) return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}

/**
 * Deletes an empty client space; with ?tout=1 and { confirm: <its name> }, a space and everything in it, for good
 * (METRI-80).
 */
export async function DELETE(req: Request, { params }: Ctx) {
  const id = (await params).id;
  if (new URL(req.url).searchParams.get("tout") === "1") {
    const b = (await req.json().catch(() => ({}))) as { confirm?: unknown };
    const done = await purgeSpace(id, b.confirm);
    if (typeof done === "string") return NextResponse.json({ error: done }, { status: done === "Espace introuvable" ? 404 : 400 });
    return NextResponse.json({ ok: true, purged: done });
  }
  const r = dropSpace(id);
  if (r !== true) return NextResponse.json({ error: r }, { status: r === "Espace introuvable" ? 404 : 409 });
  return NextResponse.json({ ok: true });
}
