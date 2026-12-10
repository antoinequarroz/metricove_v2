import { NextResponse } from "next/server";
import { jobDesign } from "@/server/design";
import { ingestStoredVideo, ingestVideo, MediaError } from "@/server/media";
import { inJobSpace, dropPreviews, getJob, materializeUpload, pageJob, release, takeUpload, UploadError } from "@/server/montage";

/** The worker sends the final video: { upload, title?, notes? }. It goes into the library. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const job = getJob((await params).id);
  if (!job) return NextResponse.json({ error: "Montage introuvable" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { upload?: string; title?: string; notes?: unknown };
  if (!b.upload) return NextResponse.json({ error: "Champ « upload » manquant" }, { status: 400 });
  try {
    // A direct upload (METRI-68) stays in the bucket: the library takes it from there.
    await materializeUpload(b.upload, { keepVideo: true });
    const up = takeUpload(b.upload);
    const name = up.name.endsWith(".mp4") ? up.name : `${up.name}.mp4`;
    const { media } = await inJobSpace(job, () => {
      // The style and the engine it was made with go with the video, for the statistics by design.
      const meta = { title: b.title || job.title, source: "claude-code" as const, design: jobDesign(job, job.approved) };
      return up.key ? ingestStoredVideo(up.key, name, meta) : ingestVideo(up.file, name, meta);
    });
    job.mediaId = media.id;
    if (typeof b.notes === "string" && b.notes.trim()) job.notes = b.notes.trim().slice(0, 1000);
    dropPreviews(job.id);
    job.versions.forEach((v) => (v.preview = false));
    return NextResponse.json({ job: pageJob(release(job, "done")), media }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof UploadError || e instanceof MediaError ? e.status : 500 });
  }
}
