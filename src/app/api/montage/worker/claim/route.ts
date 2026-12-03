import { NextResponse } from "next/server";
import { claimedResponse } from "@/server/claimed";
import { workerOfRequest } from "@/server/worker-tokens";
import { claimJob, cleanSpeed, saveMacBroll, workerSeen, type MacBroll } from "@/server/montage";

export const dynamic = "force-dynamic";

/**
 * The Mac asks for work every few seconds. 204 = nothing to do.
 * Otherwise: the job, what to do, and its rushes (with a download URL when the file waits on the server).
 */
export async function POST(req: Request) {
  // A cloud machine's token asks /api/montage/worker/cloud, never the Mac's work (METRI-69).
  const worker = workerOfRequest(req);
  if (worker?.kind === "cloud") return NextResponse.json({ error: "Ce jeton est celui d'une machine cloud : elle demande son travail à /api/montage/worker/cloud" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { worker?: unknown; version?: unknown; tracks?: unknown; brolls?: unknown; speed?: unknown };
  const version = typeof b.version === "string" ? b.version.slice(0, 20) : undefined;
  // The files of the Mac's music folder (worker 0.10.0), so that the page can offer them by name.
  const tracks = Array.isArray(b.tracks) ? b.tracks.filter((t): t is string => typeof t === "string" && t.length > 0 && t.length <= 200).slice(0, 200) : undefined;
  // The Mac only asks for work between two jobs: it is no longer busy. `speed` (worker 0.15.0): what it learned of its
  // own speed, for « prête dans environ 5 min ».
  workerSeen({ worker: typeof b.worker === "string" ? b.worker.slice(0, 40) : undefined, version, tracks, speed: cleanSpeed(b.speed) }, { idle: true });
  // The files of the Mac B-roll folder with a small picture (worker 0.13.0), sent when the folder changes.
  if (Array.isArray(b.brolls)) {
    const list: MacBroll[] = [];
    for (const x of b.brolls.slice(0, 300) as Record<string, unknown>[]) {
      if (!x || typeof x.name !== "string" || !x.name || x.name.length > 200) continue;
      const thumb = typeof x.thumb === "string" && x.thumb.startsWith("data:image/jpeg;base64,") && x.thumb.length < 16_000 ? x.thumb : undefined;
      const dur = typeof x.dur === "number" && Number.isFinite(x.dur) && x.dur > 0 ? Math.round(x.dur * 10) / 10 : undefined;
      list.push({ name: x.name, ...(thumb ? { thumb } : {}), ...(dur ? { dur } : {}) });
    }
    saveMacBroll(list);
  }
  // A job that needs a newer Mac (`minWorker`, e.g. a video reel) waits for one: an older Mac never gets it.
  const claimed = claimJob(version);
  if (!claimed) return new Response(null, { status: 204 });
  return claimedResponse(claimed, worker);
}
