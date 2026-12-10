import { NextResponse } from "next/server";
import type { Project } from "@/lib/types";
import { brandBlock } from "@/server/billing";
import { listProjects, saveProject } from "@/server/db";
import { cleanProject } from "@/server/projects";
import { viewer } from "@/server/viewer";

export function GET() {
  return NextResponse.json({ projects: listProjects() });
}

/** Creates a project: { name, accountIds?, hue? }. */
export async function POST(req: Request) {
  const project = cleanProject((await req.json().catch(() => ({}))) as Partial<Project>);
  if (typeof project === "string") return NextResponse.json({ error: project }, { status: 400 });
  // The brands of the client's plan (METRI-81); Antoine may go beyond in a client's space.
  const refused = (await viewer()).owner ? undefined : brandBlock();
  if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  saveProject(project);
  return NextResponse.json({ project });
}
