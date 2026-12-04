import { NextResponse } from "next/server";
import { listProjects } from "@/server/db";
import { isMonth, monthPlans, nextMonth, saveMonthPlan, thisMonth } from "@/server/month-plan";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const known = (id: string) => listProjects().some((p) => p.id === id);

/** The accepted plans of the project (METRI-75), this month and the next one first. */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  return NextResponse.json({ plans: monthPlans(id), thisMonth: thisMonth(), nextMonth: nextMonth() });
}

/** Accepts a plan for a month, as proposed or changed by hand: { month, plan }. */
export async function PUT(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { month?: unknown; plan?: unknown };
  if (!isMonth(b.month)) return NextResponse.json({ error: "Mois invalide" }, { status: 400 });
  const saved = saveMonthPlan(id, b.month, b.plan ?? {});
  if (typeof saved === "string") return NextResponse.json({ error: saved }, { status: 400 });
  return NextResponse.json({ plans: monthPlans(id) });
}

/** Removes the plan of a month: ?month=YYYY-MM. */
export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  const month = new URL(req.url).searchParams.get("month");
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  if (!isMonth(month)) return NextResponse.json({ error: "Mois invalide" }, { status: 400 });
  saveMonthPlan(id, month, null);
  return NextResponse.json({ plans: monthPlans(id) });
}
