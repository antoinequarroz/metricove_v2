import { NextResponse } from "next/server";
import { envTregTokens, removeTregTeam, setTeamProject, tregTeamsOverview } from "@/server/treg-teams";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ label: string }> };

/** Attaches the team's accounts to a project: { projectId } (null for none). Works for the .env's teams too. */
export async function PATCH(req: Request, { params }: Ctx) {
  const { label } = await params;
  const b = (await req.json().catch(() => ({}))) as { projectId?: unknown };
  const known = (await tregTeamsOverview()).some((t) => t.label === label);
  if (!known) return NextResponse.json({ error: "Équipe treg inconnue" }, { status: 404 });
  const projectId = typeof b.projectId === "string" && b.projectId ? b.projectId : null;
  const error = setTeamProject(label, projectId);
  if (error) return NextResponse.json({ error }, { status: 400 });
  return NextResponse.json({ teams: await tregTeamsOverview() });
}

/** Removes a team added in Réglages. A team of the .env is removed in the .env. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { label } = await params;
  if (!removeTregTeam(label)) {
    const error = envTregTokens().has(label) ? "Cette équipe vient du .env du serveur : retirez-la de TREG_TOKENS" : "Équipe treg inconnue";
    return NextResponse.json({ error }, { status: 404 });
  }
  return NextResponse.json({ teams: await tregTeamsOverview() });
}
