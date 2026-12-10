import { DEFAULT_STYLE, type StyleProfile } from "./profiles";
import type { PostDesign, Project } from "./types";

/**
 * The style chosen in a Studio page, as one value: "<projectId>" for the project's main style, or
 * "<projectId>:<styleId>" for another style of the project. Pages kept before styles had their own ids keep working.
 */
export function splitPick(pick?: string): { projectId?: string; styleId: string } {
  if (!pick) return { styleId: DEFAULT_STYLE };
  const at = pick.indexOf(":");
  return at < 0 ? { projectId: pick, styleId: DEFAULT_STYLE } : { projectId: pick.slice(0, at), styleId: pick.slice(at + 1) || DEFAULT_STYLE };
}

export const pickOf = (projectId: string, styleId?: string) => (styleId && styleId !== DEFAULT_STYLE ? `${projectId}:${styleId}` : projectId);

/** One option per project (its main style), then one per other style of the project, named « Projet · Style ». */
export function styleOptions(projects: Pick<Project, "id" | "name">[], styles?: Record<string, StyleProfile[]>): { id: string; name: string }[] {
  return projects.flatMap((p) => [
    { id: p.id, name: p.name },
    ...(styles?.[p.id] ?? []).filter((s) => s.id !== DEFAULT_STYLE).map((s) => ({ id: pickOf(p.id, s.id), name: `${p.name} · ${s.name}` })),
  ]);
}

/** The style a pick names, if it still exists (else the project's main style). */
export function styleOfPick(pick: string | undefined, profiles?: Record<string, StyleProfile>, styles?: Record<string, StyleProfile[]>): StyleProfile | undefined {
  const { projectId, styleId } = splitPick(pick);
  if (!projectId || !profiles?.[projectId]) return undefined;
  return styles?.[projectId]?.find((s) => s.id === styleId) ?? profiles[projectId];
}

/** The design a visual made in the Studio keeps (for the statistics by design). */
export function pickDesign(pick: string | undefined, style: StyleProfile | undefined, engine: string): PostDesign | undefined {
  const { projectId } = splitPick(pick);
  if (!projectId || !style) return undefined;
  return { style: style.name || "Style principal", styleId: style.id || DEFAULT_STYLE, projectId, engine };
}
