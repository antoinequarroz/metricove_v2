import "server-only";
import { DEFAULT_STYLE } from "@/lib/profiles";
import type { MontageJob } from "@/lib/montage";
import type { PostDesign } from "@/lib/types";
import { listProjects } from "./db";
import { profileOf } from "./profiles";

/** The design of a style of a project, as a media and a post keep it. */
export function styleDesign(projectId: string | undefined, styleId: string | undefined, engine?: string): PostDesign | undefined {
  const project = projectId ? listProjects().find((p) => p.id === projectId) : undefined;
  if (!project) return engine ? { style: "Sans style", engine } : undefined;
  const style = profileOf(project, styleId);
  return { style: style.name || "Style principal", styleId: style.id || DEFAULT_STYLE, projectId: project.id, ...(engine ? { engine } : {}) };
}

/** What made the video of a job: the face cam montage, or the reel's engine (Signature, Plateau, scenes). */
export function engineOfJob(job: MontageJob, n?: number): string | undefined {
  if (job.kind === "montage") return "facecam";
  if (job.kind === "post") return (job.post?.slides ?? 1) > 1 ? "carrousel" : "photo";
  if (job.kind !== "motion") return undefined;
  const v = (n !== undefined ? job.versions.find((x) => x.n === n) : undefined) ?? job.versions.findLast((x) => x.reel);
  const video = v?.reel?.video;
  if (video) return video.engine === 2 ? "signature" : "plateau";
  return "anime";
}

/** The design of what a job made: the style it was asked with, and its engine. */
export const jobDesign = (job: MontageJob, n?: number) => styleDesign(job.projectId, job.styleId, engineOfJob(job, n));
