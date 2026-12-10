"use client";

import { ArrowLeft, BarChart3, Compass, FolderPlus, Palette, Pencil, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { NETWORK_ORDER } from "@/lib/networks";
import { useStore } from "@/lib/store";
import type { Account, PostStat, Project, StatsPayload } from "@/lib/types";
import { cn, compact } from "@/lib/utils";
import { ProjectBudget } from "./budget";
import { ProjectEditor, ProjectMark } from "./projects";
import { ProjectStyle } from "./project-style";
import { StartFromDocument } from "./start-from-document";
import { ProjectStrategy } from "./strategy";
import { Avatar, AvatarStack, Button } from "./ui";

/** Totals count the posts published in this many days, like the Statistiques page. */
const DAYS = 28;

let statsCache: StatsPayload | undefined;
/** The numbers already read from the networks (never a new read: that stays on the Statistiques page). */
function useStats() {
  const [data, setData] = useState<StatsPayload | undefined>(statsCache);
  useEffect(() => {
    fetch("/api/stats")
      .then((r) => (r.ok ? (r.json() as Promise<StatsPayload>) : undefined))
      .then((d) => {
        if (!d) return;
        statsCache = d;
        setData(d);
      })
      .catch(() => {});
  }, []);
  return data;
}

const interactionsOf = (p: PostStat) => (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);

type Summary = { followers: number; delta?: number; posts: number; views?: number; interactions?: number; scheduled: number; review: number };

function useSummary(project: Project, stats: StatsPayload | undefined): Summary {
  const accounts = useStore((s) => s.accounts);
  const posts = useStore((s) => s.posts);
  return useMemo(() => {
    const ids = new Set(project.accountIds);
    const mine = accounts.filter((a) => ids.has(a.id));
    const since = Date.now() - DAYS * 86_400_000;
    const recent = (stats?.posts ?? []).filter((p) => ids.has(p.accountId) && p.publishedAt && new Date(p.publishedAt).getTime() >= since);
    const deltas = mine
      .map((a) => (stats?.history ?? []).filter((h) => h.accountId === a.id).map((h) => h.followers))
      .filter((h) => h.length > 1)
      .map((h) => h[h.length - 1] - h[0]);
    const followers = mine.reduce((t, a) => t + (stats?.accounts.find((s) => s.accountId === a.id)?.followers ?? a.followers ?? 0), 0);
    const touches = (accIds: string[]) => accIds.some((id) => ids.has(id));
    return {
      followers,
      delta: deltas.length ? deltas.reduce((t, d) => t + d, 0) : undefined,
      posts: recent.length,
      views: recent.some((p) => p.views !== undefined) ? recent.reduce((t, p) => t + (p.views ?? 0), 0) : undefined,
      interactions: recent.length ? recent.reduce((t, p) => t + interactionsOf(p), 0) : undefined,
      scheduled: posts.filter((p) => p.status === "scheduled" && touches(p.accountIds)).length,
      review: posts.filter((p) => p.status === "review" && touches(p.accountIds)).length,
    };
  }, [accounts, posts, project.accountIds, stats]);
}

const show = (n?: number) => (n === undefined ? "–" : compact(n));

/** Projets: one card per project, with its accounts and its numbers. */
export function ProjectsPage() {
  const projects = useStore((s) => s.projects);
  const accounts = useStore((s) => s.accounts);
  const loaded = useStore((s) => s.loaded);
  const router = useRouter();
  const stats = useStats();
  const [creating, setCreating] = useState(false);
  const loose = accounts.filter((a) => !projects.some((p) => p.accountIds.includes(a.id)));

  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div>
          <h1 className="font-display text-[30px] leading-none">Projets</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">Une marque ou un client : ses comptes, ses chiffres, son style et sa stratégie.</p>
        </div>
        {!creating && (
          <Button variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
            <FolderPlus className="size-4" />
            Nouveau projet
          </Button>
        )}
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
        <div className="mx-auto flex max-w-5xl flex-col gap-4">
          {creating && <ProjectEditor onDone={(p) => (setCreating(false), p && router.push(`/projets/${p.id}`))} />}
          {!loaded ? (
            <p className="text-[13px] text-ink-3">Chargement…</p>
          ) : projects.length === 0 && !creating ? (
            <button
              onClick={() => setCreating(true)}
              className="rise flex flex-col items-center gap-1 rounded-xl border border-dashed border-line-strong px-6 py-14 text-center hover:border-accent/50"
            >
              <FolderPlus className="size-5 text-ink-3" />
              <span className="mt-1 text-[14px] font-medium">Crée ton premier projet</span>
              <span className="max-w-sm text-[13px] text-ink-3">Par exemple LivreMatch avec son Instagram et son TikTok. Un compte peut être dans plusieurs projets.</span>
            </button>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {projects.map((p, i) => (
                <ProjectCard key={p.id} project={p} stats={stats} i={i} />
              ))}
            </div>
          )}
          {loaded && loose.length > 0 && (
            <p className="rise flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
              <span>
                {loose.length} compte{loose.length > 1 ? "s" : ""} dans aucun projet :
              </span>
              {loose.map((a) => (
                <span key={a.id} className="inline-flex items-center gap-1.5">
                  <Avatar account={a} size={18} badge={false} />@{a.handle}
                </span>
              ))}
            </p>
          )}
          <p className="text-[12px] text-ink-3">
            Les comptes eux-mêmes (connexion, synchronisation) sont dans{" "}
            <Link href="/settings#comptes" className="font-medium text-accent-text">
              Réglages → Comptes et connexions
            </Link>
            .
          </p>
        </div>
      </div>
    </>
  );
}

function ProjectCard({ project, stats, i }: { project: Project; stats?: StatsPayload; i: number }) {
  const accounts = useStore((s) => s.accounts);
  const s = useSummary(project, stats);
  const mine = sortAccounts(accounts.filter((a) => project.accountIds.includes(a.id)));
  return (
    <Link
      href={`/projets/${project.id}`}
      className="rise group flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 shadow-card transition-colors duration-150 hover:border-line-strong"
      style={{ animationDelay: `${i * 40}ms` }}
    >
      <div className="flex items-center gap-3">
        <ProjectMark project={project} size={38} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{project.name}</p>
          <p className="truncate text-[12px] text-ink-3">{mine.length ? mine.map((a) => `@${a.handle}`).join(" · ") : "Aucun compte"}</p>
        </div>
        <AvatarStack accounts={mine} size={24} />
      </div>
      <div className="grid grid-cols-4 gap-2 border-t border-line pt-3">
        <Figure label="Abonnés" value={show(s.followers || undefined)} delta={s.delta} />
        <Figure label="Vues" value={show(s.views)} hint={`${DAYS} j`} />
        <Figure label="Posts" value={String(s.posts)} hint={`${DAYS} j`} />
        <Figure label="Programmés" value={String(s.scheduled)} hint={s.review ? `${s.review} à valider` : undefined} />
      </div>
    </Link>
  );
}

function Figure({ label, value, hint, delta }: { label: string; value: string; hint?: string; delta?: number }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[11.5px] text-ink-3">{label}</p>
      <p className="tabular mt-0.5 font-display text-[22px] leading-none">{value}</p>
      <p className={cn("mt-1 truncate text-[11px]", delta ? (delta > 0 ? "text-ok" : "text-danger") : "text-ink-3")}>
        {delta ? `${delta > 0 ? "+" : "−"}${compact(Math.abs(delta))}` : (hint ?? " ")}
      </p>
    </div>
  );
}

const sortAccounts = (list: Account[]) => [...list].sort((a, b) => NETWORK_ORDER.indexOf(a.network) - NETWORK_ORDER.indexOf(b.network) || a.handle.localeCompare(b.handle));

type Tab = "apercu" | "style" | "strategie";
const TABS: { key: Tab; label: string; Icon: typeof Users }[] = [
  { key: "apercu", label: "Aperçu", Icon: BarChart3 },
  { key: "style", label: "Style et charte", Icon: Palette },
  { key: "strategie", label: "Stratégie", Icon: Compass },
];

/** One project: its numbers and accounts, its style and charter, its strategy. */
export function ProjectPage({ id }: { id: string }) {
  const projects = useStore((s) => s.projects);
  const loaded = useStore((s) => s.loaded);
  const deleteProject = useStore((s) => s.deleteProject);
  const setActive = useStore((s) => s.setActiveProject);
  const router = useRouter();
  const project = projects.find((p) => p.id === id);
  const [tab, setTab] = useState<Tab>("apercu");
  const [editing, setEditing] = useState(false);

  // The tab lives in the address (#style, #strategie) so a link or a reload opens it again.
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as Tab;
      setTab(TABS.some((t) => t.key === h) ? h : "apercu");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const pick = (t: Tab) => {
    setTab(t);
    history.replaceState(null, "", t === "apercu" ? window.location.pathname : `#${t}`);
  };

  const remove = async () => {
    if (!project || !confirm(`Supprimer le projet « ${project.name} » ? Les comptes et les posts restent.`)) return;
    try {
      await deleteProject(project.id);
      toast.success("Projet supprimé");
      router.push("/projets");
    } catch (e) {
      toast.error("Suppression impossible", { description: (e as Error).message });
    }
  };

  if (!loaded) return <p className="p-6 text-[13px] text-ink-3">Chargement…</p>;
  if (!project)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-[14px] font-medium">Ce projet n&apos;existe plus</p>
        <Link href="/projets" className="text-[13px] font-medium text-accent-text">
          Revenir aux projets
        </Link>
      </div>
    );

  return (
    <>
      <header className="border-b border-line px-6 pt-4 max-md:px-4">
        <Link href="/projets" className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">
          <ArrowLeft className="size-3.5" />
          Projets
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <ProjectMark project={project} size={40} />
          <h1 className="min-w-0 truncate font-display text-[30px] leading-none">{project.name}</h1>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" onClick={() => (setActive(project.id), router.push("/calendar"))} title="Le calendrier ne montre plus que ce projet">
              Voir son calendrier
            </Button>
            <Button size="sm" onClick={() => setEditing((v) => !v)} aria-pressed={editing}>
              <Pencil className="size-3.5" />
              Modifier
            </Button>
            <button
              onClick={remove}
              aria-label={`Supprimer ${project.name}`}
              title="Supprimer le projet"
              className="press grid size-8 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-danger"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        </div>
        <nav className="mt-3 -mb-px flex gap-1 overflow-x-auto" aria-label="Sections du projet">
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => pick(key)}
              aria-current={tab === key ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 border-b-2 px-3 pb-2.5 text-[13px] font-medium transition-colors duration-150",
                tab === key ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </nav>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
        {editing && (
          <div className="mx-auto mb-5 max-w-5xl">
            <ProjectEditor project={project} onDone={() => setEditing(false)} />
          </div>
        )}
        {tab === "apercu" && <Overview project={project} />}
        {tab === "style" && <ProjectStyle key={project.id} project={project} />}
        {tab === "strategie" && (
          <div className="mx-auto max-w-[1480px]">
            <ProjectStrategy key={project.id} project={project} />
          </div>
        )}
      </div>
    </>
  );
}

function Overview({ project }: { project: Project }) {
  const accounts = useStore((s) => s.accounts);
  const setActive = useStore((s) => s.setActiveProject);
  const router = useRouter();
  const stats = useStats();
  const s = useSummary(project, stats);
  const mine = sortAccounts(accounts.filter((a) => project.accountIds.includes(a.id)));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <StartFromDocument project={project} />
      <section className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        <Tile label="Abonnés" value={show(s.followers || undefined)} hint={s.delta ? `${s.delta > 0 ? "+" : "−"}${compact(Math.abs(s.delta))} sur la période suivie` : "tous ses comptes"} i={0} />
        <Tile label="Vues" value={show(s.views)} hint={`posts des ${DAYS} derniers jours`} i={1} />
        <Tile label="Interactions" value={show(s.interactions)} hint="j'aime, commentaires, partages" i={2} />
        <Tile label="Programmés" value={String(s.scheduled)} hint={s.review ? `et ${s.review} à valider` : "posts à venir"} i={3} />
      </section>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => (setActive(project.id), router.push("/stats"))}>
          <BarChart3 className="size-3.5" />
          Statistiques détaillées
        </Button>
        <Link href={`/stats/semaine?projet=${encodeURIComponent(project.id)}`} className="press inline-flex h-7 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2">
          Rapport de la semaine
        </Link>
      </div>
      <ProjectBudget projectId={project.id} />
      <section className="rise" style={{ animationDelay: "120ms" }}>
        <h2 className="mb-2 text-[13px] font-semibold">
          Comptes du projet <span className="font-normal text-ink-3">{mine.length}</span>
        </h2>
        {mine.length ? (
          <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
            {mine.map((a, i) => {
              const stat = stats?.accounts.find((x) => x.accountId === a.id);
              return (
                <div key={a.id} className={cn("flex items-center gap-3 px-4 py-3", i && "border-t border-line")}>
                  <Avatar account={a} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium">{a.name}</p>
                    <p className="truncate text-[12px] text-ink-3">@{a.handle}</p>
                  </div>
                  <div className="tabular text-right text-[13px]">
                    <p className="font-semibold">{show(stat?.followers ?? (a.followers || undefined))}</p>
                    <p className="text-[11.5px] text-ink-3">abonnés</p>
                  </div>
                  <span className={cn("ml-2 inline-flex w-24 items-center justify-end gap-1.5 text-[12px]", a.connected ? "text-ok" : "text-warn")}>
                    <span className={cn("size-1.5 rounded-full", a.connected ? "bg-ok" : "bg-warn")} />
                    {a.connected ? "Connecté" : "À reconnecter"}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-[13px] text-ink-3">Aucun compte. Clique sur « Modifier » pour en ajouter.</p>
        )}
        <p className="mt-2 text-[12px] text-ink-3">
          Pour connecter un nouveau réseau : <Link href="/settings#comptes" className="font-medium text-accent-text">Réglages → Comptes et connexions</Link>.
        </p>
      </section>
    </div>
  );
}

function Tile({ label, value, hint, i }: { label: string; value: string; hint: string; i: number }) {
  return (
    <div className="rise rounded-xl border border-line bg-surface px-4 py-3.5 shadow-card" style={{ animationDelay: `${i * 40}ms` }}>
      <p className="text-[12px] font-medium text-ink-3">{label}</p>
      <p className="tabular mt-1 font-display text-[30px] leading-none">{value}</p>
      <p className="mt-1.5 truncate text-[11.5px] text-ink-3">{hint}</p>
    </div>
  );
}
