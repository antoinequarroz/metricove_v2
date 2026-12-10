"use client";

import { Check, Clapperboard, FileText, Lightbulb, Palette, Sparkles, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_STYLE, type Look, MAX_IDEAS, MOTION_ENERGIES, MOTION_TRANSITIONS, type StyleProfile, VIDEO_HOOKS } from "@/lib/profiles";
import { type StartResult, type StartStyle, START_WORKER, STRATEGY_ACCEPT } from "@/lib/strategy";
import type { MontageJob } from "@/lib/montage";
import type { Project } from "@/lib/types";
import { type ProfileChange, useProfiles } from "@/lib/use-profiles";
import { cn } from "@/lib/utils";
import { appFonts, type Fonts, loadFonts, newSlide } from "@/lib/visuals";
import { atLeast, JobProgress, SourcePicker, startReading, useProjectJob } from "./brand-reading";
import { SlideCanvas } from "./montage/look-parts";
import { Button } from "./ui";

const START_MIN = START_WORKER.split(".").map(Number);
const FONT_NAME = { serif: "Serif", sans: "Sans", grotesque: "Grotesque", space: "Tech" } as const;
const ANIM_NAME = { karaoke: "mot par mot", pop: "qui sautent", simple: "simples" } as const;
const POSITION_NAME = { auto: "placés seuls", bottom: "en bas", middle: "au milieu", top: "en haut" } as const;

/** What « Tout appliquer » does with each part of the reading: everything is on, Antoine unticks what he does not want. */
type Keep = { charte: boolean; video: boolean; tone: boolean; strategy: boolean; ideas: string[]; styles: string[] };

/**
 * « Démarrer d'un document » (Projets → a project → Aperçu): one charte, strategy or brand book, read once by Claude,
 * gives the project its charte, tone, strategy and ideas, the look and motion of its videos and one style per product.
 * Antoine checks it all on one screen; nothing changes before « Tout appliquer ».
 */
export function StartFromDocument({ project }: { project: Project }) {
  const reading = useProjectJob(project.id, (j) => j.kind === "brand" && j.brand?.mode === "start");
  const { styles } = useProfiles();
  const list = styles?.[project.id];
  const main = list?.[0];
  // A project that has neither its own look nor a strategy is new: the card opens big.
  const fresh = !!main && !main.lookSet && !main.strategy.trim();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const job = reading.job;
  const old = !!reading.worker?.version && !atLeast(reading.worker.version, START_MIN);
  const result = job?.status === "done" ? (job.brand?.result as StartResult | undefined) : undefined;
  const failed = job && (job.status === "failed" || job.status === "cancelled") ? job : undefined;

  const read = async () => {
    if (sending) return;
    setSending(true);
    try {
      await startReading(project.id, "start", { files, url, text });
      setFiles([]);
      setUrl("");
      setText("");
      setOpen(false);
      reading.refresh();
    } catch (e) {
      toast.error("Lecture impossible", { description: (e as Error).message });
    } finally {
      setSending(false);
    }
  };

  if (!main) return null;
  if (job && reading.running) return <JobProgress job={job} onCancel={() => reading.dismiss(job.id)} />;
  if (failed)
    return (
      <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/[0.06] px-3.5 py-2.5 text-[12.5px]">
        <p className="min-w-0 flex-1">Claude n&apos;a pas pu lire le document{failed.error ? ` : ${failed.error}` : "."}</p>
        <Button size="sm" variant="ghost" onClick={() => reading.dismiss(failed.id)}>
          Fermer
        </Button>
      </div>
    );
  if (result && job && list) return <StartReview project={project} job={job} result={result} list={list} onDone={() => reading.dismiss(job.id)} />;

  if (!open && !fresh)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-card">
        <Wand2 className="size-4 shrink-0 text-accent-text" />
        <p className="min-w-0 flex-1 text-[12.5px] text-ink-2">Un nouveau brand book ou une nouvelle stratégie ? Claude peut tout reprendre d&apos;un seul document.</p>
        <Button size="sm" onClick={() => setOpen(true)}>
          Repartir d&apos;un document
        </Button>
      </div>
    );

  return (
    <section className="rise flex flex-col gap-3 rounded-xl border border-accent/30 bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <Wand2 className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">Démarrer d&apos;un document</h2>
          <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">
            Dépose ta charte graphique, ta stratégie digitale ou ton brand book. Claude en tire la charte, le ton, la stratégie et des idées, l&apos;habillage et le rythme des vidéos, et un style par produit s&apos;il y en a plusieurs. Tu valides tout sur un seul écran.
          </p>
        </div>
      </div>
      <SourcePicker files={files} setFiles={setFiles} url={url} setUrl={setUrl} text={text} setText={setText} accept={STRATEGY_ACCEPT} hint="PDF, PowerPoint, Word, texte ou captures · 4 fichiers, 9 Mo chacun" onError={(m) => toast.error(m)} />
      {old && (
        <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px] text-ink-2">
          Le programme de montage doit d&apos;abord être mis à jour (version {START_WORKER}) : déploie le worker, puis relance la lecture.
        </p>
      )}
      <div className="flex items-center gap-2">
        {!fresh && (
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            Annuler
          </Button>
        )}
        <Button variant="primary" className="ml-auto" onClick={read} disabled={sending || old || (!files.length && !url.trim() && !text.trim())}>
          <Sparkles className="size-4" />
          {sending ? "Envoi…" : "Lire avec Claude"}
        </Button>
      </div>
    </section>
  );
}

/** The look a product gets: the main one, with its colour for the key words, numbers and subtitles. */
export function productLook(look: Look, accent: string): Look {
  return { ...look, accent, ...(look.video ? { video: { ...look.video, highlight: accent } } : {}) };
}

/** The main look after « Tout appliquer »: the charte read (or the current look), and the video look read. */
export function startLook(current: Look, result: StartResult, keep: Pick<Keep, "charte" | "video">): Look {
  const c = result.charte.look;
  const look: Look = keep.charte ? { ...current, ...c, fields: c.fields, logo: c.logo ?? current.logo } : { ...current };
  if (keep.video && result.video) look.video = { ...current.video, ...result.video, highlight: result.video.highlight ?? look.accent };
  return look;
}

function StartReview({ project, job, result, list, onDone }: { project: Project; job: MontageJob; result: StartResult; list: StyleProfile[]; onDone: () => void }) {
  const { save, createStyle, removeStyle } = useProfiles();
  const main = list[0];
  const known = main.refs.ideas.map((i) => i.text);
  const ideas = result.ideas.filter((i) => !known.includes(i));
  const [keep, setKeep] = useState<Keep>(() => ({
    charte: true,
    video: !!result.video || !!result.motion,
    tone: !!result.tone,
    // A strategy typed or imported before is not replaced unless Antoine asks.
    strategy: !!result.strategy && !main.strategy.trim(),
    ideas,
    styles: result.styles.map((s) => s.name),
  }));
  const [busy, setBusy] = useState(false);
  const [fonts, setFonts] = useState<Fonts | null>(null);
  useEffect(() => {
    const f = appFonts();
    loadFonts(f).then(() => setFonts(f));
  }, []);
  const name = job.brand?.files.map((f) => f.name).join(", ") || job.brand?.url || "texte collé";
  const look = useMemo(() => startLook(main.look, result, keep), [main.look, result, keep]);
  const existing = (s: StartStyle) => list.find((x) => x.id !== DEFAULT_STYLE && x.name.toLowerCase() === s.name.toLowerCase());
  // The product styles this reading does not update: a double, or one from an earlier reading that guessed wrong
  // (10.12: the charte could not be opened, Claude guessed the apps from the site). Removed on « Tout appliquer »
  // unless Antoine unticks it, so that a new reading leaves exactly its own styles.
  const updated = new Set(result.styles.map((s) => existing(s)?.id).filter(Boolean));
  const stale = result.styles.length ? list.filter((x) => x.id !== DEFAULT_STYLE && !updated.has(x.id)) : [];
  const [replace, setReplace] = useState(true);
  const room = Math.max(0, MAX_IDEAS - known.length);
  const set = <K extends keyof Keep>(k: K, v: Keep[K]) => setKeep((x) => ({ ...x, [k]: v }));
  const flip = (k: "ideas" | "styles", v: string) => setKeep((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  const apply = async () => {
    setBusy(true);
    try {
      const added = keep.ideas.slice(0, room).map((text) => ({ id: crypto.randomUUID(), text }));
      const change: ProfileChange = {
        look,
        ...(keep.tone && result.tone ? { tone: result.tone } : {}),
        ...(keep.strategy && result.strategy ? { strategy: result.strategy, strategySource: name.slice(0, 120) } : {}),
        ...(added.length ? { refs: { ideas: [...main.refs.ideas, ...added] } } : {}),
        ...(keep.video && result.motion ? { motion: result.motion } : {}),
      };
      await save(project.id, change);
      let removed = 0;
      if (replace) for (const x of stale) {
        await removeStyle(project.id, x.id);
        removed++;
      }
      let made = 0;
      for (const s of result.styles.filter((x) => keep.styles.includes(x.name))) {
        // A style of the same name is updated: reading the same brand book twice does not double the styles.
        const before = existing(s);
        const id = before?.id ?? (await createStyle(project.id, s.name)).id;
        // Its own ideas only (« Cairn : … »): the copy of the main style would carry those of every product.
        const own = added.filter((i) => i.text.toLowerCase().startsWith(s.name.toLowerCase()));
        await save(project.id, { look: productLook(look, s.accent), notes: s.brief, refs: { ideas: [...(before?.refs.ideas ?? []), ...own] }, ...(change.tone ? { tone: change.tone } : {}), ...(change.motion ? { motion: change.motion } : {}) }, id);
        made++;
      }
      toast.success("Projet prêt", { description: [added.length && `${added.length} idée${added.length > 1 ? "s" : ""}`, made && `${made} style${made > 1 ? "s" : ""} de produit`, removed && `${removed} ancien${removed > 1 ? "s" : ""} retiré${removed > 1 ? "s" : ""}`].filter(Boolean).join(", ") || undefined });
      onDone();
    } catch (e) {
      toast.error("Pas tout appliqué", { description: `${(e as Error).message}. Ce qui est déjà enregistré reste : relance « Tout appliquer » pour finir.` });
    } finally {
      setBusy(false);
    }
  };

  const v = result.video;
  const m = result.motion;
  return (
    <section className="rise flex flex-col gap-4 rounded-xl border border-accent/30 bg-accent-soft/30 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="size-4 text-accent-text" />
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">Claude a lu « {name} »</h2>
        <Found ok={result.found.charte} yes="Charte trouvée" no="Charte déduite" />
        <Found ok={result.found.strategy} yes="Stratégie trouvée" no="Pas de stratégie" />
      </div>
      {result.notes && <p className="text-[12.5px] leading-snug text-ink-2">{result.notes}</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        <Part title="Charte" icon={<Palette className="size-3.5" />} on={keep.charte} onChange={(x) => set("charte", x)}>
          <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3">
            <Preview look={look} title={project.name} fonts={fonts} />
            <div className="flex min-w-0 flex-col gap-2 text-[12.5px]">
              <div className="flex flex-wrap gap-1">
                {result.charte.colors.map((c) => (
                  <span key={c.hex} title={c.name ? `${c.name} ${c.hex}` : c.hex} className="flex items-center gap-1 rounded-full border border-line bg-surface py-0.5 pr-2 pl-0.5 text-[11px] text-ink-2">
                    <span className="size-3.5 rounded-full shadow-[0_0_0_1px_var(--line-strong)]" style={{ background: c.hex }} />
                    {c.name ?? c.hex}
                  </span>
                ))}
              </div>
              <p className="text-ink-2">
                Police : <span className="font-medium text-ink">{FONT_NAME[result.charte.look.font]}</span>
                {result.charte.fonts.length ? <span className="text-ink-3"> ({result.charte.fonts.join(", ")})</span> : null}
                {result.charte.look.logo ? " · logo récupéré" : ""}
              </p>
            </div>
          </div>
        </Part>

        <Part title="Vidéos" icon={<Clapperboard className="size-3.5" />} on={keep.video} onChange={(x) => set("video", x)} disabled={!v && !m}>
          {v || m ? (
            <div className="flex flex-col gap-1.5 text-[12.5px] text-ink-2">
              {v && (
                <p>
                  Sous-titres{v.font ? <> en <span className="font-medium text-ink">{v.font}</span></> : null}
                  {v.weight ? ` ${v.weight}` : ""}
                  {v.upper ? ", majuscules" : ""}
                  {v.anim ? `, ${ANIM_NAME[v.anim]}` : ""}
                  {v.position ? `, ${POSITION_NAME[v.position]}` : ""}
                  {v.hook ? ` · accroche ${VIDEO_HOOKS.find((h) => h.value === v.hook)?.label.toLowerCase()}` : ""}
                </p>
              )}
              {m && (
                <p>
                  Mouvement {MOTION_ENERGIES.find((e) => e.value === m.energy)?.label.toLowerCase() ?? "par défaut"}, transitions {MOTION_TRANSITIONS.find((t) => t.value === m.transitions)?.label.toLowerCase() ?? "par défaut"}
                  {m.brief ? <span className="mt-0.5 block text-ink-3">{m.brief}</span> : null}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[12.5px] text-ink-3">Rien sur les vidéos dans le document.</p>
          )}
        </Part>

        <Part title="Ton de Claude" icon={<Sparkles className="size-3.5" />} on={keep.tone} onChange={(x) => set("tone", x)} disabled={!result.tone}>
          <p className="scroll-thin max-h-40 overflow-y-auto whitespace-pre-line text-[12.5px] leading-snug text-ink-2">{result.tone || "Pas de ton dans le document."}</p>
          {result.tone && main.saved && main.tone.trim() && keep.tone && <p className="text-[11.5px] text-ink-3">Remplace le ton actuel.</p>}
        </Part>

        <Part title="Stratégie" icon={<FileText className="size-3.5" />} on={keep.strategy} onChange={(x) => set("strategy", x)} disabled={!result.strategy}>
          <pre className="scroll-thin max-h-40 overflow-y-auto whitespace-pre-wrap font-sans text-[12.5px] leading-snug text-ink-2">{result.strategy || "Le document ne parle pas de stratégie. Tu pourras en importer une dans l'onglet Stratégie."}</pre>
          {result.strategy && main.strategy.trim() && <p className="text-[11.5px] text-ink-3">{keep.strategy ? "Remplace la stratégie actuelle." : "Le projet a déjà une stratégie : coche pour la remplacer."}</p>}
        </Part>
      </div>

      {result.styles.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-[12.5px] font-medium text-ink-2">
            Un style par produit <span className="font-normal text-ink-3">(copié du style principal, avec sa couleur et ce qu&apos;il est)</span>
          </p>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {result.styles.map((s) => {
              const on = keep.styles.includes(s.name);
              const again = existing(s);
              return (
                <button
                  key={s.name}
                  type="button"
                  onClick={() => flip("styles", s.name)}
                  aria-pressed={on}
                  className={cn("press flex items-start gap-2.5 rounded-xl border bg-surface p-2.5 text-left transition-opacity duration-150", on ? "border-line-strong" : "border-line opacity-55")}
                >
                  <Preview look={productLook(look, s.accent)} title={s.name} fonts={fonts} small />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.accent }} />
                      <span className="truncate">{s.name}</span>
                      {on && <Check className="ml-auto size-3.5 shrink-0 text-accent-text" />}
                    </span>
                    <span className="line-clamp-3 text-[11.5px] leading-snug text-ink-3">{s.brief}</span>
                    {again && <span className="text-[11px] text-ink-3">Existe déjà : mis à jour</span>}
                  </span>
                </button>
              );
            })}
          </div>
          {stale.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[12.5px] text-ink-2">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="mt-0.5 size-3.5 accent-[var(--accent)]" />
              <span>
                Retirer les {stale.length} style{stale.length > 1 ? "s" : ""} de produit que cette lecture ne contient pas
                <span className="block text-[11.5px] text-ink-3">{stale.map((x) => x.name).join(", ")} (doubles ou anciennes lectures). Le style principal reste.</span>
              </span>
            </label>
          )}
        </div>
      )}

      {ideas.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[12.5px] font-medium text-ink-2">
            Idées de posts <span className="font-normal text-ink-3">(cochées : ajoutées au projet)</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {ideas.map((i) => {
              const on = keep.ideas.includes(i);
              return (
                <button key={i} type="button" onClick={() => flip("ideas", i)} aria-pressed={on} className={cn("press flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-left text-[12px]", on ? "border-accent/40 bg-surface text-ink" : "border-line-strong text-ink-3 line-through decoration-ink-3/50")}>
                  {on ? <Check className="size-3 shrink-0 text-accent-text" /> : <Lightbulb className="size-3 shrink-0" />}
                  <span className="truncate">{i}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Button size="sm" variant="ghost" onClick={onDone} disabled={busy}>
          Ignorer
        </Button>
        <span className="ml-auto text-[12px] text-ink-3">Rien n&apos;est changé avant de cliquer.</span>
        <Button variant="primary" onClick={apply} disabled={busy}>
          <Check className="size-4" />
          {busy ? "Application…" : "Tout appliquer"}
        </Button>
      </div>
    </section>
  );
}

function Found({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px]", ok ? "border-ok/30 text-ok" : "border-line-strong text-ink-3")}>
      <span className={cn("size-1.5 rounded-full", ok ? "bg-ok" : "bg-ink-3")} />
      {ok ? yes : no}
    </span>
  );
}

function Part({ title, icon, on, onChange, disabled, children }: { title: string; icon: React.ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: React.ReactNode }) {
  const active = on && !disabled;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 rounded-xl border bg-surface p-3 transition-opacity duration-150", active ? "border-line-strong" : "border-line", !active && "opacity-60")}>
      <label className={cn("flex items-center gap-2 text-[12.5px] font-medium", disabled ? "cursor-default" : "cursor-pointer")}>
        <input type="checkbox" checked={active} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-4 shrink-0 accent-[var(--accent)]" />
        <span className="text-accent-text">{icon}</span>
        {title}
      </label>
      {children}
    </div>
  );
}

function Preview({ look, title, fonts, small }: { look: Look; title: string; fonts: Fonts | null; small?: boolean }) {
  const slides = useMemo(() => [newSlide(title, "Le style tiré de ton document."), newSlide("Suite", "")], [title]);
  return (
    <div className={cn("shrink-0", small ? "w-14" : "w-24")}>
      <SlideCanvas deck={{ ...look, format: "4:5", slides, caption: "" }} index={0} fonts={fonts} small={small} className="rounded-md shadow-[0_8px_20px_-12px_rgba(0,0,0,0.45)]" />
    </div>
  );
}
