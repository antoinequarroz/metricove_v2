import "server-only";
import type { Post, TargetResult } from "@/lib/types";
import { AHEAD_RETRY_MS, aheadChange, canGoAhead, waitsOnYoutube } from "@/lib/youtube-ahead";
import { getPost, listAccounts, listPosts, savePost } from "./db";
import { getPublisher } from "./publishers";
import type { MediaFile } from "./publishers/types";

/**
 * Posts YouTube just refused, and when to try them again. Lost on a restart: they are then tried at once. On
 * globalThis like the scheduler's own state: Next loads this module once for the timer and once for the routes.
 */
const g = globalThis as unknown as { __metricoveAheadWaits?: Map<string, number> };
const waits = (g.__metricoveAheadWaits ??= new Map());

/**
 * Sends one scheduled video to YouTube before its hour. One per tick, so a post that is due never waits long.
 * A refusal changes nothing to the post: it is tried again every half hour, then at its hour as before.
 */
export async function sendAhead(fileOf: (id: string) => MediaFile | undefined, now = new Date()) {
  const publisher = getPublisher();
  if (!publisher.setAhead || !publisher.status().ready) return;
  const channels = new Map(listAccounts().filter((a) => a.network === "youtube" && a.connected).map((a) => [a.id, a]));
  if (!channels.size) return;
  for (const post of listPosts()) {
    if (!canGoAhead(post, now) || (waits.get(post.id) ?? 0) > now.getTime()) continue;
    const targets = post.accountIds.flatMap((id) => (post.results?.[id]?.status === "published" ? [] : (channels.get(id) ?? [])));
    const media = targets.length ? fileOf(post.mediaId!) : undefined;
    if (!media?.path || media.kind !== "video") continue;

    const results = await publisher.publish(post, targets, media, undefined, { goLiveAt: post.scheduledAt });
    const sent = Object.fromEntries(Object.entries(results).filter(([, r]) => r.status === "published"));
    const refused = Object.values(results).find((r) => r.status === "failed");
    if (refused) {
      waits.set(post.id, now.getTime() + AHEAD_RETRY_MS);
      console.warn(`[youtube] post ${post.id} : envoi en avance refusé, nouvel essai dans 30 min : ${refused.error?.slice(0, 300)}`);
    } else waits.delete(post.id);
    if (Object.keys(sent).length) await keepSent(post, sent);
    return;
  }
}

/** Writes the result on the post as it is now: it may have been changed, or deleted, during the upload. */
async function keepSent(sentPost: Post, sent: Record<string, TargetResult>) {
  const fresh = getPost(sentPost.id);
  let results = sent;
  try {
    results = (await followAhead({ ...sentPost, results: sent }, fresh)) ?? {};
  } catch (e) {
    console.error(`[youtube] post ${sentPost.id} modifié pendant l'envoi, YouTube garde l'ancienne version :`, (e as Error).message);
  }
  const last = getPost(sentPost.id);
  if (last) savePost({ ...last, results: { ...last.results, ...results } });
  console.log(`[youtube] post ${sentPost.id} → chez YouTube, public le ${sentPost.scheduledAt}`);
}

/**
 * Carries a change of a post to the video that waits on YouTube, BEFORE the change is saved. Returns the results of
 * the new version. Throws when YouTube refuses, so a post is never moved here while its video goes out at the old hour.
 */
export async function followAhead(prev: Post, next: Post | undefined, now = new Date()): Promise<Post["results"]> {
  const waiting = Object.entries(prev.results ?? {}).filter(([, r]) => waitsOnYoutube(r, now));
  if (!waiting.length) return next?.results;
  const publisher = getPublisher();
  const accounts = listAccounts();
  const results = { ...next?.results };
  for (const [id, r] of waiting) {
    const change = aheadChange(prev, next, id);
    if (change === "keep") {
      results[id] = r;
      continue;
    }
    const account = accounts.find((a) => a.id === id);
    try {
      if (!account || !publisher.setAhead) throw new Error("chaîne plus reliée à Metricove");
      if (change === "withdraw") {
        await publisher.setAhead(prev, account, r.externalId!, "private");
        delete results[id];
      } else {
        const at = next!.scheduledAt;
        const later = new Date(at) > now;
        await publisher.setAhead(next!, account, r.externalId!, later ? at : "public");
        results[id] = { ...r, goesLiveAt: later ? at : undefined };
      }
    } catch (e) {
      throw new Error(`La vidéo attend déjà sur YouTube, qui a refusé le changement : modifiez-la d'abord dans YouTube Studio. (${(e as Error).message.slice(0, 200)})`);
    }
  }
  return results;
}
