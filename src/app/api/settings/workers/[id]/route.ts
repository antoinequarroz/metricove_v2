import { NextResponse } from "next/server";
import { forgetWorkerToken, revokeWorkerToken } from "@/server/worker-tokens";

export const dynamic = "force-dynamic";

/** Revokes a machine's token (the next request made with it is refused); `?forget=1` removes a revoked one from the list. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const forget = new URL(req.url).searchParams.get("forget") === "1";
  const ok = forget ? forgetWorkerToken(id) : revokeWorkerToken(id);
  if (!ok) return NextResponse.json({ error: forget ? "Jeton introuvable ou encore actif" : "Jeton introuvable" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
