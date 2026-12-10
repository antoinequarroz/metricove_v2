"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DEFAULT_STYLE } from "@/lib/profiles";
import type { Project } from "@/lib/types";
import { useLibrary } from "@/lib/use-library";
import { useProfiles } from "@/lib/use-profiles";
import { appFonts, type Fonts, loadFonts } from "@/lib/visuals";
import { ProjectStyles } from "./resources/styles-board";
import { Button } from "./ui";

/**
 * Projets → a project → Style et charte: every style of the project, its default one open.
 * Charter (colours, fonts, logo, import), Claude's tone and skill, the motion look of the reels and the
 * default music all live in the style, with a preview of a visual and of a reel.
 */
export function ProjectStyle({ project }: { project: Project }) {
  const hooks = useProfiles();
  const { styles, error, reload } = hooks;
  const { items } = useLibrary();
  const [fonts, setFonts] = useState<Fonts | null>(null);
  const [picked, setPicked] = useState<string | undefined>(DEFAULT_STYLE);

  useEffect(() => {
    const f = appFonts();
    loadFonts(f).then(() => setFonts(f));
  }, []);
  // A project made since the styles were read.
  const missing = styles && !styles[project.id];
  useEffect(() => {
    if (missing) reload();
  }, [missing, reload]);
  const onPick = useCallback((id: string | undefined) => setPicked((p) => (!id || p === id ? undefined : id)), []);

  return (
    <div className="mx-auto flex max-w-[1480px] flex-col gap-4">
      <p className="max-w-3xl text-[13px] text-ink-3">
        Le style dit à Claude comment faire pour {project.name} : couleurs, polices et logo (ou une charte importée), le ton des textes, le skill à lire, et pour les vidéos le rythme, la façon d&apos;animer les textes, les sous-titres et la musique par défaut. Un style par défaut, et d&apos;autres pour des formats à part (podcast, clips…).
      </p>
      {error && !styles ? (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-[13px]">
          <span className="size-2 shrink-0 rounded-full bg-warn" />
          <p className="min-w-0 flex-1">Styles illisibles : {error}</p>
          <Button size="sm" onClick={reload}>
            Réessayer
          </Button>
        </div>
      ) : !styles?.[project.id] ? (
        <p className="text-[13px] text-ink-3">Lecture des styles…</p>
      ) : (
        <ProjectStyles project={project} list={styles[project.id]} items={items ?? []} fonts={fonts} hooks={hooks} picked={picked} onPick={onPick} />
      )}
      <p className="text-[12px] text-ink-3">
        Les illustrations, bruitages et musiques des styles se rangent dans{" "}
        <Link href="/videos/ressources" className="font-medium text-accent-text">
          Médias → Ressources
        </Link>
        .
      </p>
    </div>
  );
}
