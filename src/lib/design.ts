import type { Media, Post, PostDesign } from "./types";

/** What made a media, in words (the engines Metricove knows; an agent's own name is shown as it is). */
export const DESIGN_ENGINES: Record<string, string> = {
  facecam: "Face cam",
  signature: "Reel Signature",
  plateau: "Reel vidéo",
  anime: "Reel animé",
  carrousel: "Carrousel",
  photo: "Photo",
};

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : undefined);

/** A design sent by a page, a script or an agent, cleaned; undefined when it names no style. */
export function cleanDesign(raw: unknown): PostDesign | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const style = text(r.style, 60);
  if (!style) return undefined;
  const d: PostDesign = { style };
  const styleId = text(r.styleId, 60);
  const projectId = text(r.projectId, 60);
  const engine = text(r.engine, 40)?.toLowerCase();
  const hook = text(r.hook, 60);
  if (styleId) d.styleId = styleId;
  if (projectId) d.projectId = projectId;
  if (engine) d.engine = engine;
  if (hook) d.hook = hook;
  return d;
}

/** "Carnet de lecture · Reel Signature": the style and, when known, what made it. */
export function designLabel(d?: PostDesign): string | undefined {
  if (!d) return undefined;
  const engine = d.engine ? (DESIGN_ENGINES[d.engine] ?? d.engine) : undefined;
  return engine && engine.toLowerCase() !== d.style.toLowerCase() ? `${d.style} · ${engine}` : d.style;
}

/**
 * The design of a post saved by a page or a script: the one it sends, else the one it had (same media), else the
 * design of its first media. `sent` undefined = not named by the sender; null = taken away.
 */
export function designForPost(sent: unknown, existing: Pick<Post, "mediaId" | "design"> | undefined, mediaId: string | undefined, media: (id: string) => Media | undefined): PostDesign | undefined {
  if (sent !== undefined) return sent === null ? undefined : (cleanDesign(sent) ?? existing?.design);
  if (existing?.design && existing.mediaId === mediaId) return existing.design;
  return mediaId ? media(mediaId)?.design : undefined;
}
