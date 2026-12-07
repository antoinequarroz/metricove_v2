import { NextResponse } from "next/server";
import { getRushRow, releaseRushFile, rushFile, rushUrl, workerKind } from "@/server/montage";
import { workerOfRequest } from "@/server/worker-tokens";
import { streamFile } from "@/server/stream";

type Ctx = { params: Promise<{ id: string }> };

/** A rush waiting on the server: the Mac downloads it, the page can play it. In object storage: a short link there. */
export async function GET(req: Request, { params }: Ctx) {
  const r = getRushRow((await params).id);
  const stored = r && rushUrl(r);
  if (stored) return NextResponse.redirect(stored, { status: 302, headers: { "cache-control": "private, no-store" } });
  return streamFile(req, r ? rushFile(r) : undefined, "private, no-store");
}

/** The Mac has the file: free the server. A cloud worker only borrows the rush for one job (METRI-71): never. */
export async function DELETE(req: Request, { params }: Ctx) {
  if (workerKind(req) === "cloud" || workerOfRequest(req)?.kind === "cloud") return NextResponse.json({ error: "Le rendu cloud ne garde pas les rushes : le serveur garde le sien" }, { status: 403 });
  if (!releaseRushFile((await params).id)) return NextResponse.json({ error: "Rush introuvable" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
