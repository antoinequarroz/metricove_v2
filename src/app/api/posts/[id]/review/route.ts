import { NextResponse } from "next/server";
import { getPost } from "@/server/db";
import { getJob } from "@/server/montage";
import { approvePost, commentPost, releaseLostNote } from "@/server/post-review";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A decision on a post waiting for validation.
 * { action: "approve", at?, now? }: scheduled at the date proposed (or `at`); a past date needs `now: true`.
 * { action: "comment", text }: Claude rewrites the caption on the Mac; the post comes back with it.
 */
export async function POST(req: Request, { params }: Ctx) {
  const found = getPost((await params).id);
  if (!found) return NextResponse.json({ error: "Post introuvable" }, { status: 404 });
  const post = releaseLostNote(found, (id) => !!getJob(id));
  const b = (await req.json().catch(() => ({}))) as { action?: string; at?: unknown; now?: unknown; text?: unknown };
  const result =
    b.action === "approve"
      ? approvePost(post, { at: typeof b.at === "string" ? b.at : undefined, now: b.now === true })
      : b.action === "comment"
        ? commentPost(post, typeof b.text === "string" ? b.text : "")
        : "Action inconnue";
  if (typeof result === "string") return NextResponse.json({ error: result }, { status: result === "Action inconnue" ? 400 : 409 });
  return NextResponse.json(result);
}
