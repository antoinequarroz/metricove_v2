import { NextResponse } from "next/server";
import { moveProject } from "@/server/spaces-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Moves a project into this space, with its accounts, their posts and their media: { projectId }. */
export async function POST(req: Request, { params }: Ctx) {
  const b = (await req.json().catch(() => ({}))) as { projectId?: unknown };
  if (typeof b.projectId !== "string") return NextResponse.json({ error: "Champ « projectId » manquant" }, { status: 400 });
  const r = moveProject(b.projectId, (await params).id);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: /introuvable/.test(r) ? 404 : 409 });
  return NextResponse.json({ moved: r });
}
