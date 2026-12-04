import { NextResponse } from "next/server";
import { claudeConnectionChanged } from "@/server/ai-status";
import { claudeSecretInfo, saveClaudeSecret } from "@/server/worker-secrets";

export const dynamic = "force-dynamic";

/** Sets the connection of Claude the cloud machines get with their jobs: { mode: "account" | "api-key", secret }. Never sent back. */
export async function PUT(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { mode?: unknown; secret?: unknown };
  const why = saveClaudeSecret({ mode: b.mode, secret: b.secret });
  if (why) return NextResponse.json({ error: why }, { status: 400 });
  claudeConnectionChanged();
  return NextResponse.json({ claude: claudeSecretInfo() });
}

/** Removes it: the cloud machines then need their own connection of Claude again. */
export async function DELETE() {
  saveClaudeSecret(null);
  claudeConnectionChanged();
  return NextResponse.json({ claude: claudeSecretInfo() });
}
