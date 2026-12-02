import { NextResponse } from "next/server";
import { listProjects } from "@/server/db";
import { planChanges } from "@/server/learnings";

export const dynamic = "force-dynamic";

/** What the statistics change in the next plan of the project (METRI-78), each change with its reason. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  if (!listProjects().some((p) => p.id === id)) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
  return NextResponse.json({ changes: planChanges(id).map(({ prompt: _prompt, ...c }) => (void _prompt, c)) });
}
