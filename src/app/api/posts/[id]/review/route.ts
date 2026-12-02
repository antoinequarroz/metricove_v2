import { NextResponse } from "next/server";
import { getPost } from "@/server/db";
import { getJob } from "@/server/montage";
import { approvePost, attachRemake, commentPost, keepAsRule, releaseLostNote, remakePost, restoreVersion } from "@/server/post-review";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A decision on a post waiting for validation.
 * { action: "approve", at?, now? }: scheduled at the date proposed (or `at`); a past date needs `now: true`.
 * { action: "comment", text }: Claude rewrites the caption on the Mac; the post comes back with it.
 * { action: "remake", kind }: « Refaire en… » carousel, photo or reel; the post comes back as a new version.
 * { action: "attach", jobId, mediaIds }: the page drew the slides of a carousel or photo remake.
 * { action: "restore", at }: back to an earlier version.
 * { action: "rule", noteId }: a request becomes a note of the project's style.
 */
export async function POST(req: Request, { params }: Ctx) {
  const found = getPost((await params).id);
  if (!found) return NextResponse.json({ error: "Post introuvable" }, { status: 404 });
  const post = releaseLostNote(found, (id) => !!getJob(id));
  const b = (await req.json().catch(() => ({}))) as { action?: string; at?: unknown; now?: unknown; text?: unknown; kind?: unknown; jobId?: unknown; mediaIds?: unknown; noteId?: unknown };
  const result =
    b.action === "approve"
      ? approvePost(post, { at: typeof b.at === "string" ? b.at : undefined, now: b.now === true })
      : b.action === "comment"
        ? commentPost(post, typeof b.text === "string" ? b.text : "")
        : b.action === "remake"
          ? remakePost(post, b.kind)
          : b.action === "attach"
            ? attachRemake(post, typeof b.jobId === "string" ? getJob(b.jobId) : undefined, b.mediaIds)
            : b.action === "restore"
              ? restoreVersion(post, b.at)
              : b.action === "rule"
                ? keepAsRule(post, b.noteId)
                : "Action inconnue";
  if (typeof result === "string") return NextResponse.json({ error: result }, { status: result === "Action inconnue" ? 400 : 409 });
  return NextResponse.json(result);
}
