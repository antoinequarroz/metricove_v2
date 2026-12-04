import { NextResponse } from "next/server";
import { aiStatus } from "@/server/ai-status";
import { claudeSecretInfo } from "@/server/worker-secrets";
import { createWorkerToken, listWorkerTokens } from "@/server/worker-tokens";

export const dynamic = "force-dynamic";

/** The render machines' tokens (never their value), the connection of Claude they get (never the secret) and its state (METRI-24). */
export async function GET() {
  return NextResponse.json({ tokens: listWorkerTokens(), claude: claudeSecretInfo(), ai: aiStatus() }, { headers: { "Cache-Control": "no-store" } });
}

/** A new token for a render machine: its value is in this answer only, never again. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { name?: unknown; kind?: unknown };
  const kind = b.kind === "mac" ? "mac" : b.kind === "cloud" ? "cloud" : undefined;
  if (!kind) return NextResponse.json({ error: "Choisissez cloud ou Mac" }, { status: 400 });
  const r = createWorkerToken(typeof b.name === "string" ? b.name : "", kind);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json(r, { status: 201, headers: { "Cache-Control": "no-store" } });
}
