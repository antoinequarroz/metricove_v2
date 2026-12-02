import { NextResponse } from "next/server";
import { getPost, listAccounts, listPostEvents, listPostStats } from "@/server/db";
import { reconstructed } from "@/lib/post-history";
import type { Network } from "@/lib/types";

/** A link to the post on the network, guessed from its id when the stats have not read it yet. */
function guessedUrl(network: Network, id: string): string | undefined {
  if (id.startsWith("inbox:") || id.startsWith("demo-")) return undefined;
  if (network === "youtube") return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  if (network === "x") return `https://x.com/i/status/${encodeURIComponent(id)}`;
  if (network === "facebook") return `https://www.facebook.com/${encodeURIComponent(id)}`;
  if (network === "linkedin" && id.startsWith("urn:li:")) return `https://www.linkedin.com/feed/update/${id}`;
  return undefined;
}

/** The post's history (METRI-61): every saved event, and a link to each published copy. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const post = getPost((await params).id);
  if (!post) return NextResponse.json({ error: "Post introuvable" }, { status: 404 });

  const saved = listPostEvents(post.id);
  // Posts saved before the history existed: rebuilt from what they still hold.
  const events = saved.length ? saved : reconstructed(post);

  const networks = new Map(listAccounts().map((a) => [a.id, a.network]));
  const stats = listPostStats();
  const links: Record<string, string> = {};
  for (const [accountId, r] of Object.entries(post.results ?? {})) {
    if (r.status !== "published" || !r.externalId) continue;
    const url = stats.find((s) => s.accountId === accountId && s.externalId === r.externalId)?.url;
    const network = networks.get(accountId);
    const link = url ?? (network && guessedUrl(network, r.externalId));
    if (link) links[accountId] = link;
  }
  return NextResponse.json({ events, links });
}
