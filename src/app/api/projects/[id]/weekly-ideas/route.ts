import { NextResponse } from "next/server";
import { listProjects } from "@/server/db";
import { setWeeklyIdeas, startWeek, weeklyIdeasOf } from "@/server/weekly-ideas";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const known = (id: string) => listProjects().some((p) => p.id === id);

/** The Monday ideas of the project (METRI-76): on or off, and the last week asked for. */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  return NextResponse.json({ weekly: weeklyIdeasOf(id) });
}

/** Turns them on or off: { on?, create? }. */
export async function PUT(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { on?: unknown; create?: unknown };
  const patch = { ...(typeof b.on === "boolean" ? { on: b.on } : {}), ...(typeof b.create === "boolean" ? { create: b.create } : {}) };
  return NextResponse.json({ weekly: setWeeklyIdeas(id, patch) });
}

/** Fills the rest of this week now, without waiting for Monday. */
export async function POST(_req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!known(id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  const r = startWeek(id);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json({ weekly: weeklyIdeasOf(id), job: { id: r.id, count: r.plan?.count } }, { status: 201 });
}
