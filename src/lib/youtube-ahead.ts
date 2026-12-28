import type { Post, TargetResult } from "./types";

/**
 * YouTube ahead of time. Google counts the uploads of treg's app per day, for everyone who uses it: by the evening the
 * count is often spent (429 « Video Uploads per day »). So a scheduled video goes to YouTube soon after the count
 * starts again, private, with the hour at which YouTube makes it public by itself (`publishAt`).
 */
const PACIFIC = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" });

const MIN = 60_000;
/** Left after the reset, so the count is really back to zero. */
const AFTER_RESET = 5 * MIN;
/** Closer than this to its hour, the post goes out with the other networks. */
const TOO_LATE = 20 * MIN;
/** Between two tries when YouTube refuses. */
export const AHEAD_RETRY_MS = 30 * MIN;

/** The last time Google's daily count started again (midnight in California, 9:00 in Zurich) before `date`. */
export function lastQuotaReset(date: Date): Date {
  const clock = (d: Date) => {
    const p = Object.fromEntries(PACIFIC.formatToParts(d).map((x) => [x.type, Number(x.value)]));
    return (p.hour * 3600 + p.minute * 60 + p.second) * 1000;
  };
  const guess = Math.floor(date.getTime() / 1000) * 1000 - clock(date);
  // On the day the clocks change, the guess falls an hour off: at 23:00 or at 1:00.
  const off = clock(new Date(guess));
  return new Date(off === 0 ? guess : off > 12 * 60 * MIN ? guess + 60 * MIN : guess - off);
}

/** Whether the video of a post can go to YouTube now, before the hour of the post. */
export function canGoAhead(post: Post, now = new Date()): boolean {
  if (post.status !== "scheduled" || post.format === "story" || !post.mediaId || (post.mediaIds?.length ?? 0) > 1) return false;
  // YouTube only takes an hour for a video that becomes public.
  if ((post.youtube?.privacy ?? "public") !== "public") return false;
  const at = new Date(post.scheduledAt);
  return at.getTime() - now.getTime() > TOO_LATE && now.getTime() >= lastQuotaReset(at).getTime() + AFTER_RESET;
}

/** The video is on YouTube, still private, waiting for its hour. */
export const waitsOnYoutube = (r: TargetResult | undefined, now = new Date()) => r?.status === "published" && !!r.externalId && !!r.goesLiveAt && new Date(r.goesLiveAt) > now;

const sameMedia = (a: Post, b: Post) => a.mediaId === b.mediaId && (a.mediaIds ?? []).join() === (b.mediaIds ?? []).join() && a.format === b.format;

/**
 * What a change of the post asks for a video already waiting on YouTube: nothing, the new hour or text, or to be
 * taken back (it stays private on the channel). `next` absent: the post is deleted.
 */
export function aheadChange(prev: Post, next: Post | undefined, accountId: string): "keep" | "update" | "withdraw" {
  if (!next || next.status === "draft" || next.status === "review" || !next.accountIds.includes(accountId) || !sameMedia(prev, next)) return "withdraw";
  if ((next.youtube?.privacy ?? "public") !== "public") return "withdraw";
  const same = prev.scheduledAt === next.scheduledAt && prev.caption === next.caption && prev.youtube?.title === next.youtube?.title && prev.youtube?.format === next.youtube?.format;
  return same ? "keep" : "update";
}
