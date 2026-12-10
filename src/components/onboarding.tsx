"use client";

import { ArrowRight, Check, ChevronDown, Compass, Loader2, Palette, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { NETWORK_ORDER, NETWORKS } from "@/lib/networks";
import { useStore } from "@/lib/store";
import { PLAN_FORMATS, type PlanFormat } from "@/lib/strategy";
import type { Network } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

type StepId = "espace" | "reseaux" | "ia" | "strategie" | "format" | "plan";
type State = {
  space: { id: string; name: string };
  project?: { id: string; name: string; accounts: number; strategy: boolean; charter: boolean };
  format?: PlanFormat;
  steps: { id: StepId; done: boolean; skipped: boolean }[];
  progress: number;
  complete: boolean;
  hidden: boolean;
};

const STEPS: Record<StepId, { title: string; short: string; hint: string }> = {
  espace: { title: "Ton espace et ton premier projet", short: "projet", hint: "Un projet regroupe les comptes d'une marque." },
  reseaux: { title: "Tes réseaux", short: "réseaux", hint: "Les comptes sur lesquels tes posts partiront." },
  ia: { title: "L'IA qui écrit et monte", short: "IA", hint: "Elle rédige les textes, propose les idées et monte les vidéos." },
  strategie: { title: "Ta stratégie et ta charte", short: "stratégie", hint: "Ce que l'IA suit pour écrire et pour habiller tes visuels." },
  format: { title: "Ton format préféré", short: "format", hint: "Ce que l'IA propose en premier." },
  plan: { title: "Ton premier plan du mois", short: "plan du mois", hint: "L'IA propose le mois à partir de ta stratégie." },
};

const FORMAT_HINTS: Partial<Record<PlanFormat, string>> = {
  reel: "Une vidéo animée, sans tournage",
  carrousel: "Plusieurs images à faire défiler",
  facecam: "Toi face caméra, monté pour toi",
  photo: "Une seule image",
  texte: "Un texte, sans visuel",
};

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 text-[13.5px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}
const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

/**
 * L'accueil guidé d'un espace client (METRI-74): six étapes jusqu'au premier plan du mois, chacune faisable ici ou
 * d'un lien, sautée et reprise à volonté. La barre dit ce qui manque.
 */
export function Onboarding() {
  const role = useStore((s) => s.space.role);
  const reloadApp = useStore((s) => s.load);
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState<StepId | null>(null);

  const load = useCallback(
    () =>
      fetch("/api/space/onboarding")
        .then((r) => json<State>(r))
        .then((s) => {
          setState(s);
          return s;
        })
        .catch((e: Error) => {
          setFailed(e.message);
          return null;
        }),
    [],
  );
  useEffect(() => {
    void load().then((s) => s && setOpen(s.steps.find((x) => !x.done && !x.skipped)?.id ?? null));
  }, [load]);

  /** After a change: the page, the menu's count, and the next step to do opens. */
  const refresh = async (next?: State) => {
    const s = next ?? (await load());
    if (next) setState(next);
    void reloadApp();
    if (s) setOpen(s.steps.find((x) => !x.done && !x.skipped)?.id ?? null);
  };
  const put = async (body: Record<string, unknown>) => refresh(await json<State>(await send("/api/space/onboarding", "PUT", body)));

  if (role !== "admin")
    return (
      <Shell>
        <p className="text-[14px] text-ink-2">L&apos;admin de ton espace le prépare. En attendant, tu peux regarder le calendrier.</p>
        <Link href="/calendar" className="mt-3 inline-flex text-[13.5px] font-medium text-accent-text">
          Aller au calendrier
        </Link>
      </Shell>
    );
  if (!state)
    return (
      <Shell>
        <p className="text-[13px] text-ink-3">{failed ? `Illisible : ${failed}` : "Lecture…"}</p>
      </Shell>
    );

  const total = state.steps.length;
  const missing = state.steps.filter((s) => !s.done).map((s) => STEPS[s.id].short);

  return (
    <Shell>
      <div className="rise flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="shrink-0 whitespace-nowrap text-[13px] font-medium text-ink-2">
            {state.progress} sur {total}
            {state.complete ? " · tout est prêt" : ""}
          </p>
          {!state.complete && missing.length > 0 && <p className="min-w-0 truncate text-[12.5px] text-ink-3">Il manque : {missing.join(", ")}</p>}
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={state.progress} aria-label="Avancement de l'accueil">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${(state.progress / total) * 100}%` }} />
        </div>
      </div>

      {state.complete && (
        <div className="rise flex flex-wrap items-center gap-3 rounded-xl border border-accent/25 bg-accent-soft px-4 py-3">
          <Sparkles className="size-4 shrink-0 text-accent-text" />
          <p className="min-w-0 flex-1 text-[13.5px]">Ton espace est prêt. Les étapes sautées restent ici, reprends-les quand tu veux.</p>
          <Button size="sm" variant="ghost" onClick={() => void put({ hidden: true }).then(() => window.location.assign("/calendar"))}>
            Masquer l&apos;accueil
          </Button>
          <Link href="/calendar" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-ink">
            Aller au calendrier
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      )}

      <ol className="flex flex-col gap-2">
        {state.steps.map((step, i) => (
          <Step
            key={step.id}
            n={i + 1}
            step={step}
            open={open === step.id}
            onToggle={() => setOpen(open === step.id ? null : step.id)}
            onSkip={() => void put({ skip: step.id }).catch((e: Error) => toast.error("Pas fait", { description: e.message }))}
            onResume={() => void put({ resume: step.id }).then(() => setOpen(step.id))}
            delay={i * 40}
          >
            <StepBody id={step.id} state={state} put={put} refresh={() => refresh()} />
          </Step>
        ))}
      </ol>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div>
          <h1 className="font-display text-[30px] leading-none">Bien démarrer</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">Six étapes jusqu&apos;à ton premier plan du mois, une quinzaine de minutes. Chacune peut attendre.</p>
        </div>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">{children}</div>
      </div>
    </>
  );
}

function Step({
  n,
  step,
  open,
  onToggle,
  onSkip,
  onResume,
  delay,
  children,
}: {
  n: number;
  step: State["steps"][number];
  open: boolean;
  onToggle: () => void;
  onSkip: () => void;
  onResume: () => void;
  delay: number;
  children: React.ReactNode;
}) {
  const meta = STEPS[step.id];
  return (
    <li className="rise overflow-hidden rounded-xl border border-line bg-surface shadow-card" style={{ animationDelay: `${delay}ms` }}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink/[0.02]">
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full text-[12.5px] font-semibold",
            step.done ? "bg-accent text-accent-ink" : step.skipped ? "border border-dashed border-line-strong text-ink-3" : "border border-line-strong text-ink-2",
          )}
        >
          {step.done ? <Check className="size-3.5" strokeWidth={2.6} /> : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block text-[14px] font-medium", step.skipped && "text-ink-3")}>{meta.title}</span>
          <span className="block truncate text-[12.5px] text-ink-3">{meta.hint}</span>
        </span>
        <span className={cn("shrink-0 text-[12px]", step.done ? "text-accent-text" : "text-ink-3")}>{step.done ? "Fait" : step.skipped ? "Sautée" : "À faire"}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-ink-3 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-line px-4 py-4">
          {children}
          {!step.done && (
            <div className="mt-4 flex justify-end">
              {step.skipped ? (
                <Button size="sm" variant="ghost" onClick={onResume}>
                  Reprendre cette étape
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={onSkip}>
                  Passer pour l&apos;instant
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function StepBody({ id, state, put, refresh }: { id: StepId; state: State; put: (b: Record<string, unknown>) => Promise<void>; refresh: () => Promise<void> }) {
  const p = state.project;
  if (id === "espace") return <SpaceStep state={state} put={put} refresh={refresh} />;
  if (id === "reseaux") return p ? <NetworksStep projectId={p.id} refresh={refresh} /> : <Needs what="ton premier projet" />;
  if (id === "ia")
    return (
      <div className="flex flex-col gap-3 text-[13.5px]">
        <p>Metricove a son IA (Claude) : elle écrit tes textes, propose tes idées et monte tes vidéos. Il n&apos;y a rien à installer ni à payer à part.</p>
        <p className="text-[12.5px] text-ink-3">Brancher ta propre IA viendra plus tard, dans les Réglages.</p>
        {!state.steps.find((s) => s.id === "ia")?.done && (
          <div>
            <Button size="sm" variant="primary" onClick={() => void put({ ai: "metricove" })}>
              <Sparkles className="size-3.5" />
              Utiliser l&apos;IA de Metricove
            </Button>
          </div>
        )}
      </div>
    );
  if (id === "strategie")
    return p ? (
      <div className="flex flex-col gap-3 text-[13.5px]">
        <p>Dépose ta stratégie (un document suffit, l&apos;IA le lit), puis ta charte : logo, couleurs, polices, exemples que tu aimes.</p>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/projets/${encodeURIComponent(p.id)}#strategie`} done={p.strategy} Icon={Compass}>
            Stratégie
          </LinkButton>
          <LinkButton href={`/projets/${encodeURIComponent(p.id)}#style`} done={p.charter} Icon={Palette}>
            Charte et logo
          </LinkButton>
        </div>
        {p.strategy && !p.charter && <p className="text-[12.5px] text-ink-3">La stratégie suffit pour avancer ; la charte peut venir après.</p>}
      </div>
    ) : (
      <Needs what="ton premier projet" />
    );
  if (id === "format")
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2" role="radiogroup" aria-label="Format par défaut">
        {PLAN_FORMATS.map((f) => {
          const on = state.format === f.value;
          return (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => void put({ format: f.value })}
              className={cn(
                "press flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                on ? "border-accent bg-accent-soft" : "border-line-strong hover:bg-ink/[0.03]",
              )}
            >
              <span className="text-[13.5px] font-medium">{f.label}</span>
              <span className="text-[12px] text-ink-3">{FORMAT_HINTS[f.value]}</span>
            </button>
          );
        })}
      </div>
    );
  // plan
  if (!p) return <Needs what="ton premier projet" />;
  if (!p.strategy) return <Needs what="ta stratégie (étape 4)" />;
  return (
    <div className="flex flex-col gap-3 text-[13.5px]">
      <p>Dans l&apos;onglet Stratégie du projet, « Proposer le plan du mois » : l&apos;IA propose les thèmes et le rythme par réseau. Tu acceptes, ou tu demandes autre chose.</p>
      <div>
        <LinkButton href={`/projets/${encodeURIComponent(p.id)}#strategie`} done={false} Icon={Sparkles}>
          Proposer le plan du mois
        </LinkButton>
      </div>
    </div>
  );
}

function Needs({ what }: { what: string }) {
  return <p className="text-[13.5px] text-ink-3">Cette étape vient après {what}.</p>;
}

function LinkButton({ href, done, Icon, children }: { href: string; done: boolean; Icon: typeof Compass; children: React.ReactNode }) {
  return (
    <Link href={href} className="press inline-flex h-9 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium shadow-card hover:bg-ink/[0.03]">
      {done ? <Check className="size-3.5 text-accent-text" strokeWidth={2.6} /> : <Icon className="size-3.5 text-ink-3" />}
      {children}
      <ArrowRight className="size-3.5 text-ink-3" />
    </Link>
  );
}

function SpaceStep({ state, put, refresh }: { state: State; put: (b: Record<string, unknown>) => Promise<void>; refresh: () => Promise<void> }) {
  const [space, setSpace] = useState(state.space.name);
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (space.trim() && space.trim() !== state.space.name) await put({ spaceName: space });
      if (!state.project) {
        await json(await send("/api/projects", "POST", { name: project }));
        await refresh();
      }
    } catch (e) {
      toast.error("Pas enregistré", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-ink-2">
        Nom de ton espace
        <input className={inputClass} value={space} onChange={(e) => setSpace(e.target.value)} placeholder="Ton entreprise" />
      </label>
      <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-ink-2">
        Premier projet
        {state.project ? (
          <span className="flex h-9 items-center gap-2 text-[13.5px] font-normal text-ink">
            <Check className="size-3.5 text-accent-text" strokeWidth={2.6} />
            {state.project.name}
          </span>
        ) : (
          <input className={inputClass} value={project} onChange={(e) => setProject(e.target.value)} placeholder="Ta marque, ton site, ton podcast…" />
        )}
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" variant="primary" disabled={busy || (!state.project && !project.trim()) || !space.trim()}>
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {state.project ? "Enregistrer le nom" : "Créer le projet"}
        </Button>
      </div>
    </form>
  );
}

function NetworksStep({ projectId, refresh }: { projectId: string; refresh: () => Promise<void> }) {
  const accounts = useStore((s) => s.accounts);
  const projects = useStore((s) => s.projects);
  const project = projects.find((p) => p.id === projectId);
  const mine = accounts.filter((a) => project?.accountIds.includes(a.id));
  const [network, setNetwork] = useState<Network>("instagram");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const { account } = await json<{ account: { id: string } }>(await send("/api/accounts", "POST", { network, handle }));
      await json(await send(`/api/projects/${encodeURIComponent(projectId)}`, "PATCH", { accountIds: [...(project?.accountIds ?? []), account.id] }));
      setHandle("");
      await refresh();
    } catch (e) {
      toast.error("Pas ajouté", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 text-[13.5px]">
      {mine.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {mine.map((a) => (
            <li key={a.id} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12.5px]">
              <span className="size-2 rounded-full" style={{ background: NETWORKS[a.network].color }} />
              {NETWORKS[a.network].label} · @{a.handle}
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (handle.trim()) void add();
        }}
      >
        <select className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-[13.5px] outline-none focus:border-accent/60" value={network} onChange={(e) => setNetwork(e.target.value as Network)} aria-label="Réseau">
          {NETWORK_ORDER.map((n) => (
            <option key={n} value={n}>
              {NETWORKS[n].label}
            </option>
          ))}
        </select>
        <input className={cn(inputClass, "flex-1 basis-48")} value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@nom_du_compte" aria-label="Nom du compte" />
        <Button type="submit" size="sm" disabled={busy || !handle.trim()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          Ajouter
        </Button>
      </form>
      <p className="text-[12.5px] text-ink-3">
        Pour publier, relie ensuite tes réseaux avec une équipe treg dans{" "}
        <Link href="/settings#reseaux" className="font-medium text-ink underline underline-offset-2">
          Réglages → Réseaux
        </Link>
        . Tu peux tout préparer avant.
      </p>
    </div>
  );
}
