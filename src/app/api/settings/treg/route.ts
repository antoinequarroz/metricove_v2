import { NextResponse } from "next/server";
import { addTregTeam, tregTeamsOverview } from "@/server/treg-teams";

export const dynamic = "force-dynamic";

/** The treg teams (METRI-25): label, where the token comes from, its last 4 characters, connections, project. Never a token. */
export async function GET() {
  return NextResponse.json({ teams: await tregTeamsOverview() });
}

/** Adds a team: { label, token }. The token is checked with treg, then stored encrypted. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { label?: unknown; token?: unknown };
  const error = await addTregTeam({ label: b.label, token: b.token });
  if (error) return NextResponse.json({ error }, { status: 400 });
  return NextResponse.json({ teams: await tregTeamsOverview() }, { status: 201 });
}
