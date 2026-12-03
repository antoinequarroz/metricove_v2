import { NextResponse } from "next/server";
import { getPost } from "@/server/db";
import { suggestSlot } from "@/server/learnings";

export const dynamic = "force-dynamic";

/** À valider: the best time for this post (METRI-78), from the statistics of its project or the network's default hour. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const post = getPost((await params).id);
  if (!post) return NextResponse.json({ error: "Post introuvable" }, { status: 404 });
  return NextResponse.json(suggestSlot(post));
}
