import { NextResponse } from "next/server";
import { claimedResponse } from "@/server/claimed";
import { claimJob, cleanSpeed, WORKER_HEADER, workerKind, workerSeen } from "@/server/montage";

export const dynamic = "force-dynamic";

/**
 * The cloud worker asks for work (METRI-66): its own address, so that an older site answers 404 instead of taking it
 * for the Mac. It only gets the jobs it can make (cloudable); it sends no rush, music or B-roll list. 204 = nothing to do.
 */
export async function POST(req: Request) {
  if (workerKind(req) !== "cloud") return NextResponse.json({ error: `En-tête ${WORKER_HEADER}: cloud attendu` }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { version?: unknown; speed?: unknown };
  const version = typeof b.version === "string" ? b.version.slice(0, 20) : undefined;
  workerSeen({ worker: "cloud", version, speed: cleanSpeed(b.speed) }, { idle: true, kind: "cloud" });
  const claimed = claimJob(version, "cloud");
  return claimed ? claimedResponse(claimed) : new Response(null, { status: 204 });
}
