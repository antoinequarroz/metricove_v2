import { NextResponse } from "next/server";
import { freeDisk, listJobs, listRushes, pageJob, usualSeconds, withAhead, workerStatus } from "@/server/montage";

export const dynamic = "force-dynamic";

/** Everything the editing page needs, in one call (polled while a job runs). */
export function GET() {
  // Drawings are heavy and only the Mac needs them: the page gets a link instead.
  // The code Claude wrote for a reel stays here too: the page only learns which scenes have some.
  const jobs = listJobs().map((j) => ({
    ...pageJob(j),
    ...(j.marks ? { marks: j.marks.map((m) => ({ ...m, image: m.image ? `/api/montage/jobs/${j.id}/marks/${m.id}` : undefined })) } : {}),
  }));
  // `now`: the server's clock, so that the page counts elapsed and remaining times without trusting its own.
  // `ahead` on each job waiting for the Mac: how many go before it. `usual`: what each kind of request takes here.
  return NextResponse.json({ jobs: withAhead(jobs), rushes: listRushes(), worker: workerStatus(), freeDisk: freeDisk(), now: Date.now(), usual: usualSeconds() });
}
