import { NextResponse } from "next/server";
import { claimedResponse } from "@/server/claimed";
import { claudeSecretInfo } from "@/server/worker-secrets";
import { workerOfRequest } from "@/server/worker-tokens";
import { claimJob, cleanSpeed, WORKER_HEADER, workerKind, workerSeen } from "@/server/montage";

export const dynamic = "force-dynamic";

/**
 * The cloud worker asks for work (METRI-66): its own address, so that an older site answers 404 instead of taking it
 * for the Mac. It only gets the jobs it can make (cloudable); it sends no rush, music or B-roll list. 204 = nothing to do.
 */
export async function POST(req: Request) {
  if (workerKind(req) !== "cloud") return NextResponse.json({ error: `En-tête ${WORKER_HEADER}: cloud attendu` }, { status: 400 });
  // A Mac's token never takes the cloud's work (METRI-69). The app's API_TOKEN still may, without keys.
  const worker = workerOfRequest(req);
  if (worker && worker.kind !== "cloud") return NextResponse.json({ error: "Ce jeton est celui d'un Mac : il ne prend pas le travail du cloud" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { version?: unknown; speed?: unknown; claude?: unknown };
  const version = typeof b.version === "string" ? b.version.slice(0, 20) : undefined;
  // A machine without its own connection of Claude (worker 0.28.0, `claude: "none"`) gets work only when the app has a
  // key to give it: otherwise the video would fail instead of going to the Mac (METRI-69).
  // Nor is it marked as seen: the Mac does not leave the reels to a cloud that cannot make them.
  if (b.claude === "none" && !(worker && claudeSecretInfo().set)) return new Response(null, { status: 204 });
  workerSeen({ worker: "cloud", version, speed: cleanSpeed(b.speed) }, { idle: true, kind: "cloud" });
  const claimed = claimJob(version, "cloud");
  return claimed ? claimedResponse(claimed, worker) : new Response(null, { status: 204 });
}
