import "server-only";
import { claimDuePosts, getMediaRow, listAccounts, releaseStuckPosts, savePost } from "./db";
import { scanInbox } from "./media";
import { mediaRef, offloadMedia } from "./media-store";
import { offloadRushes } from "./montage";
import { storeConfig } from "./object-store";
import { refreshStatsIfStale } from "./stats";
import { getPublisher } from "./publishers";
import type { MediaFile } from "./publishers/types";
import { mimeOfFile } from "@/lib/formats";
import type { Post } from "@/lib/types";
import { nextRetry } from "@/lib/delivery";
import { alertFailure, budgetAlerts, clientDigests, watchWorker, morningDigest } from "./alerts";
import { MAIN_SPACE, runInSpace } from "./space";
import { weeklyReport } from "./weekly-report";
import { sendAhead } from "./youtube-ahead";
import { weeklyIdeas } from "./weekly-ideas";

const g = globalThis as unknown as { __metricoveTimer?: NodeJS.Timeout; __metricoveBusy?: boolean; __metricoveAgain?: boolean };

/** Publishes every post whose time has come. Safe to call often. */
export async function tick() {
  // A tick asked while another runs is not lost: it runs right after.
  if (g.__metricoveBusy) {
    g.__metricoveAgain = true;
    return;
  }
  g.__metricoveBusy = true;
  try {
    releaseStuckPosts();
    scanInbox();
    do {
      g.__metricoveAgain = false;
      for (const post of claimDuePosts()) await publishOne(post);
    } while (g.__metricoveAgain);
    await sendAhead(fileOf);
    refreshStatsIfStale();
    // Mails: the Mac gone for too long while work waits, the summary of the morning, the report of the week (Monday).
    await watchWorker();
    // Antoine's mails speak of his space only (METRI-72); each client space gets its own mail of the morning.
    await runInSpace(MAIN_SPACE, async () => {
      await morningDigest();
      await weeklyReport();
      await budgetAlerts();
    });
    await clientDigests();
    // Idées du lundi (METRI-76): Monday from 6:00, the week of the projects that ask for it.
    await weeklyIdeas();
  } catch (e) {
    console.error("[scheduler]", e);
  } finally {
    g.__metricoveBusy = false;
  }
}

const fileOf = (id: string): MediaFile | undefined => {
  const row = getMediaRow(id);
  return row
    ? {
        id: row.id,
        title: row.file ?? row.title,
        kind: row.kind === "image" ? "image" : "video",
        duration: row.duration,
        aspect: row.aspect,
        path: mediaRef(row.file),
        mime: mimeOfFile(row.file) ?? "video/mp4",
        cover: mediaRef(row.cover),
      }
    : undefined;
};

async function publishOne(post: Post) {
  const publisher = getPublisher();
  const accounts = listAccounts().filter((a) => post.accountIds.includes(a.id));
  const media = post.mediaId ? fileOf(post.mediaId) : undefined;
  // A carousel: every media in order. A missing one stops the publication rather than posting fewer.
  const items = post.mediaIds && post.mediaIds.length > 1 ? post.mediaIds.map(fileOf) : undefined;
  if (items?.some((f) => !f?.path)) {
    const saved: Post = { ...post, status: "failed", error: "Une photo ou une vidéo du carrousel a été supprimée de la bibliothèque.", retryAt: undefined };
    savePost(saved);
    if (!post.alertedAt) await alertFailure(saved);
    return;
  }

  // Only accounts not already published, so a retry never posts twice.
  const pending = accounts.filter((a) => post.results?.[a.id]?.status !== "published");
  const results = { ...post.results, ...(await publisher.publish(post, pending, media, items as MediaFile[] | undefined)) };
  const failed = Object.entries(results).filter(([, r]) => r.status === "failed");

  // A failure that may pass (network, "internal"…) is tried again by itself, after 5 then 30 minutes. Accounts
  // already published keep their result, so a retry never posts twice.
  const attempts = (post.attempts ?? 0) + 1;
  const retryAt = failed.length ? nextRetry(attempts, failed.map(([, r]) => r.error ?? "")) : undefined;
  const saved: Post = {
    ...post,
    results,
    status: failed.length ? "failed" : "published",
    error: failed.length ? failed.map(([id, r]) => `${accounts.find((a) => a.id === id)?.handle ?? id} : ${r.error}`).join("\n") : undefined,
    attempts,
    retryAt: retryAt?.toISOString(),
  };
  savePost(saved);
  console.log(
    `[scheduler] post ${post.id} → ${failed.length ? (retryAt ? `échec, nouvel essai à ${retryAt.toISOString()}` : "échec définitif") : "publié"} via ${publisher.name} (essai ${attempts})`,
  );
  // Failed for good: Antoine hears about it now, once per post.
  if (failed.length && !retryAt && !post.alertedAt) await alertFailure(saved);
}

export function startScheduler(intervalMs = 15_000) {
  if (g.__metricoveTimer) return;
  g.__metricoveTimer = setInterval(tick, intervalMs);
  setTimeout(tick, 2_000);
  // New library files go to object storage when it is set (METRI-68). On a timer of its own: a big video takes a
  // while to send, and a publication never waits for it. A failure leaves the file on the disk, tried again later.
  if (storeConfig()) {
    setInterval(() => void offloadMedia().catch((e) => console.error("[stockage]", e)), 30_000);
    // The rushes filmed in the Studio too, until the Mac takes them (METRI-68, second part).
    setInterval(() => void offloadRushes().catch((e) => console.error("[stockage]", e)), 30_000);
    console.log("[stockage] stockage objet actif : les nouveaux fichiers de la bibliothèque et les rushes y partent");
  }
  console.log(`[scheduler] démarré (${getPublisher().label}, toutes les ${intervalMs / 1000}s)`);
}
