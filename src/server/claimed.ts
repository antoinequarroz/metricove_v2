import "server-only";
import { NextResponse } from "next/server";
import { listMedia, listProjects } from "@/server/db";
import { isVideoJob, type MontageJob } from "@/lib/montage";
import { getStyle, listRushes } from "@/server/montage";
import { assetsFor } from "@/server/library";
import { audioPrefs } from "@/server/audio-ai";
import { secretsForJob } from "@/server/worker-secrets";
import type { WorkerTokenInfo } from "@/server/worker-tokens";
import { captionsOf, mediaOf, motionStyleOf, profileOf, themeOf, voiceOf } from "@/server/profiles";

/** What a worker gets with a job it has just claimed (the Mac or the cloud): the job, what to do, its rushes, its media. */
export function claimedResponse(claimed: MontageJob, worker?: WorkerTokenInfo) {
  // An edit lives for days (versions, feedback, final render): it gets the project's profile as it is now,
  // not as it was when the job was made. Not stored with the job.
  const styled = claimed.kind === "montage" || claimed.kind === "cover";
  // A video reel is written by Claude in the project's voice: tone, skill, model posts and inspiration images.
  const video = isVideoJob(claimed);
  // The style the job was made with (the default one when it was removed since).
  const voice = styled || video ? voiceOf(claimed.projectId, claimed.styleId) : undefined;
  // A video reel with subtitles (METRI-18) draws them like the project's edits: same theme and subtitle settings.
  const captioned = video && claimed.motion?.captions?.on === true;
  const theme = styled || captioned ? themeOf(claimed.projectId, claimed.styleId) : undefined;
  const style = captioned && claimed.projectId ? captionsOf(claimed.projectId, claimed.styleId, getStyle(claimed.projectId)) : undefined;
  // An animated reel shows the logo of its project: kept out of the stored job, added here.
  const owner = claimed.kind === "motion" && claimed.motion?.logo !== false && claimed.projectId ? listProjects().find((p) => p.id === claimed.projectId) : undefined;
  const logo = owner ? profileOf(owner, claimed.styleId).look.logo : undefined;
  if (claimed.motion && logo) claimed.motion = { ...claimed.motion, look: { ...claimed.motion.look, logo } };
  // The illustrations and sound effects of the job's style (worker 0.16.0 uses them; older ones ignore them).
  const assets = (styled || claimed.kind === "motion") && claimed.projectId ? assetsFor(claimed.projectId, claimed.styleId) : undefined;
  // A montage also gets the inspiration images of its style (worker 0.19.0 shows them to Claude; older ones ignore them).
  // The Claude model: the job's own, else the one of its style, else the one of Réglages (passed to `claude --model`).
  const chosen = mediaOf(claimed.projectId, claimed.styleId);
  const model = claimed.model || chosen?.claudeModel || audioPrefs().claudeModel || undefined;
  // The thinking effort the same way (passed to `claude --effort`; older workers ignore it).
  const effort = claimed.effort || chosen?.claudeEffort || audioPrefs().claudeEffort || undefined;
  // Who composes the music of the video and in what style (worker 0.21.0 sends both with its music request).
  const music = chosen?.musicProvider || chosen?.musicStyle ? { music: { ...(chosen.musicProvider ? { provider: chosen.musicProvider } : {}), ...(chosen.musicStyle ? { style: chosen.musicStyle } : {}) } } : {};
  // How the style's animations move (METRI-28): reels, motion design and the rhythm of edits (worker 0.27.0 uses it).
  const motionStyle = claimed.kind === "motion" || claimed.kind === "montage" ? motionStyleOf(claimed.projectId, claimed.styleId) : undefined;
  const job = { ...claimed, ...(model ? { model } : {}), ...(motionStyle ? { motionStyle } : {}), ...(effort ? { effort } : {}), ...music, ...(voice ? { voice: video ? voice : { tone: voice.tone, skill: voice.skill, ...(claimed.kind === "montage" && voice.images ? { images: voice.images } : {}) } } : {}), ...(theme ? { theme } : {}), ...(style ? { style } : {}), ...(assets ? { assets } : {}) };
  const rushes = listRushes()
    .filter((r) => job.rushIds.includes(r.id))
    .map((r) => ({ ...r, thumb: undefined, url: r.origin === "upload" ? `/api/montage/rushes/${r.id}/file` : undefined }));
  // A description request comes with its video, so the Mac can transcribe it.
  // A cover request too: the Mac can pick a frame or read the subtitles from it.
  const mediaId = job.caption?.mediaId ?? job.cover?.mediaId;
  const m = mediaId ? listMedia().find((x) => x.id === mediaId) : undefined;
  const media = m
    ? { id: m.id, title: m.title, duration: m.duration, aspect: m.aspect, url: `/api/media/${m.id}/file`, coverUrl: `/api/media/${m.id}/cover` }
    : undefined;
  // The keys of the job (METRI-69): only to a cloud machine that claimed with its own token, only when the step calls
  // Claude. Next to the job, never inside it (the job is logged and stored by the worker); never cached.
  const secrets = secretsForJob(job, worker);
  return NextResponse.json({ job, action: job.action, rushes, media, ...(secrets ? { secrets } : {}) }, secrets ? { headers: { "Cache-Control": "no-store" } } : undefined);
}
