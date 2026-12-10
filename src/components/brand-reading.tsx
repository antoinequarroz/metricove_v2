"use client";

import { FileText, Globe, Image as ImageIcon, Loader2, Paperclip, Type, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MontageJob } from "@/lib/montage";
import { MAX_SOURCE_BYTES, MAX_SOURCE_TEXT, MAX_SOURCES, type SourceFile } from "@/lib/strategy";
import { cn } from "@/lib/utils";
import { inputClass } from "./montage/look-parts";
import { Progress } from "./montage/parts";
import { montageApi, useMontage, type WorkerStatus } from "./montage/use-montage";
import { Button } from "./ui";

/** First Mac program that reads strategies and chartes and plans content. */
export const BRAND_WORKER = [0, 14, 1];
export const atLeast = (version: string | undefined, min: number[]) => {
  const v = (version ?? "").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== min[i]) return (v[i] ?? 0) > min[i];
  return true;
};
/** The Mac is known and too old for these requests. */
export const workerTooOld = (w?: WorkerStatus) => !!w?.version && !atLeast(w.version, BRAND_WORKER);

const ACTIVE = new Set(["queued", "working", "rendering"]);

/**
 * The latest request of one kind for one project (a strategy or charte reading, a content plan), followed
 * through the Mac's list: it survives a reload until it is dismissed.
 */
export function useProjectJob(projectId: string | undefined, match: (j: MontageJob) => boolean) {
  const { data, refresh } = useMontage();
  const [gone, setGone] = useState<string[]>([]);
  const job = useMemo(() => (data?.jobs ?? []).find((j) => j.projectId === projectId && match(j) && !gone.includes(j.id)), [data, projectId, gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const dismiss = useCallback(
    async (id: string) => {
      setGone((g) => [...g, id]);
      await montageApi(`/api/montage/jobs/${id}`, { method: "DELETE" }).catch(() => {});
      refresh();
    },
    [refresh],
  );
  // The cloud takes these requests when it is there (the Mac is often off): its version and presence are what count.
  const worker = data?.worker?.cloud?.online ? data.worker.cloud : data?.worker;
  return { job, running: !!job && ACTIVE.has(job.status), worker, refresh, dismiss, loaded: !!data };
}

/** Sends the documents, then asks the Mac to read them. Returns the request. */
export async function startReading(projectId: string, mode: "strategy" | "charte" | "start", input: { files: File[]; url: string; text: string }) {
  const sources: SourceFile[] = [];
  for (const file of input.files.slice(0, MAX_SOURCES)) {
    const res = await fetch(`/api/profiles/${projectId}/sources?name=${encodeURIComponent(file.name.slice(0, 120))}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${file.name} : ${body.error ?? `erreur ${res.status}`}`);
    sources.push(body.source);
  }
  const { job } = await montageApi<{ job: MontageJob }>("/api/montage/jobs", {
    method: "POST",
    body: JSON.stringify({ kind: "brand", mode, projectId, sources, url: input.url.trim() || undefined, text: input.text.trim() || undefined }),
  });
  return job;
}

const iconOf = (f: File) => (f.type.startsWith("image/") ? ImageIcon : FileText);
const sizeOf = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(b / 1e3))} Ko`);

/** Documents (dropped or picked), a website and a pasted text: what Claude reads. */
export function SourcePicker({
  files,
  setFiles,
  url,
  setUrl,
  text,
  setText,
  accept,
  hint,
  withUrl = true,
  onError,
}: {
  files: File[];
  setFiles: (f: File[]) => void;
  url: string;
  setUrl: (v: string) => void;
  text: string;
  setText: (v: string) => void;
  accept: string;
  hint: string;
  withUrl?: boolean;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [pasting, setPasting] = useState(!!text);
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (next.length >= MAX_SOURCES) {
        onError(`${MAX_SOURCES} documents au plus`);
        break;
      }
      if (f.size > MAX_SOURCE_BYTES) {
        onError(`${f.name} : 9 Mo au plus, exporte une version allégée`);
        continue;
      }
      if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    setFiles(next);
  };

  return (
    <div className="flex flex-col gap-2.5">
      <input ref={input} type="file" multiple accept={accept} className="hidden" onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), add(e.dataTransfer.files))}
        className={cn(
          "press flex flex-col items-center gap-1 rounded-xl border border-dashed px-4 py-5 text-center transition-[border-color,background-color] duration-150",
          over ? "border-accent bg-accent-soft" : "border-line-strong hover:border-ink-3 hover:bg-ink/[0.02]",
        )}
      >
        <Paperclip className="size-4 text-ink-3" />
        <span className="text-[13px] font-medium">Dépose tes documents ici</span>
        <span className="text-[11.5px] text-ink-3">{hint}</span>
      </button>
      {files.length > 0 && (
        <ul className="flex flex-col gap-1">
          {files.map((f, i) => {
            const Icon = iconOf(f);
            return (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-2.5 py-1.5 text-[12.5px]">
                <Icon className="size-3.5 shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="tabular shrink-0 text-[11px] text-ink-3">{sizeOf(f.size)}</span>
                <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Retirer ${f.name}`} className="press grid size-5 shrink-0 place-items-center rounded-md text-ink-3 hover:text-danger">
                  <X className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {withUrl && (
        <label className="flex items-center gap-2">
          <Globe className="size-4 shrink-0 text-ink-3" />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Ou l'adresse du site, par ex. livrematch.fr" inputMode="url" spellCheck={false} aria-label="Adresse du site" className={cn(inputClass, "h-9 min-w-0 flex-1")} />
        </label>
      )}
      {pasting ? (
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={MAX_SOURCE_TEXT} placeholder="Colle le texte ici." aria-label="Texte collé" className={cn(inputClass, "resize-y py-2 leading-snug")} />
      ) : (
        <button type="button" onClick={() => setPasting(true)} className="press flex items-center gap-1.5 self-start text-[12.5px] text-ink-2 hover:text-ink">
          <Type className="size-3.5" />
          Coller un texte à la place
        </button>
      )}
    </div>
  );
}

/** How long these requests usually take, as Antoine sees it (seconds, low and high). */
function usualSeconds(job: MontageJob): [number, number] {
  if (job.kind === "plan") return job.action === "month" ? [120, 240] : [60, 150];
  return job.brand?.mode === "start" ? [60, 180] : [45, 120];
}
const clock = (s: number) => (s < 60 ? `${Math.max(0, Math.floor(s))} s` : `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, "0")}`);
const PHASES = ["Préparation", "Claude lit et écrit", "Finitions"] as const;
/** The phase is what the worker said (its step), never the bar moved on by the time spent. */
const phaseOf = (p: number) => (p < 0.3 ? 0 : p < 0.85 ? 1 : 2);

/**
 * Where a request stands (a strategy, charte or start document reading, a content plan): its phase, the time it has
 * taken and what it usually takes. The worker reports a few steps only (Claude reads in one long one), so while Claude
 * works the bar moves on with the time spent, slower and slower, and never reaches the end before the result.
 */
export function JobProgress({ job, worker, onCancel }: { job: MontageJob; worker?: WorkerStatus; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const waiting = job.status === "queued";
  const [low, high] = usualSeconds(job);
  const since = (iso?: string) => (iso && Number.isFinite(Date.parse(iso)) ? Math.max(0, (now - Date.parse(iso)) / 1000) : 0);
  const total = since(job.createdAt);
  const running = since(job.run?.startedAt ?? job.updatedAt);
  const base = job.progress ?? 0.1;
  // Claude's step: from what the worker said towards 90 %, half of the way at the usual low duration.
  const value = waiting ? undefined : base >= 0.85 ? base : base + (0.9 - base) * (1 - Math.exp((-running * Math.LN2) / low));
  const phase = phaseOf(base);
  const late = !waiting && running > high * 1.5;

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface-2/60 px-3.5 py-3" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[13px]">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-accent" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {waiting ? (worker?.online ? "En file : le programme de montage la prend dans quelques secondes" : "En attente du programme de montage (ni le cloud ni le Mac ne sont connectés)") : (job.step ?? "Claude travaille…")}
        </span>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
      </div>
      <Progress value={value} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        {!waiting && (
          <ol className="flex items-center gap-1.5" aria-label="Étapes">
            {PHASES.map((label, i) => (
              <li key={label} className={cn("flex items-center gap-1.5", i === phase ? "font-medium text-ink-2" : i < phase ? "text-ink-3" : "text-ink-3/60")}>
                {i > 0 && <span className="h-px w-3 bg-line-strong" aria-hidden />}
                <span className={cn("size-1.5 rounded-full", i < phase ? "bg-ok" : i === phase ? "bg-accent" : "bg-line-strong")} aria-hidden />
                {label}
              </li>
            ))}
          </ol>
        )}
        <span className="tabular ml-auto">
          depuis {clock(total)}
          {" · "}
          {late ? "plus long que d'habitude, Claude lit encore" : `d'habitude ${Math.round(low / 60) || 1} à ${Math.round(high / 60)} min`}
        </span>
      </div>
    </div>
  );
}

export function OldWorkerNote({ version = "0.14.1" }: { version?: string }) {
  return (
    <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px] text-ink-2">
      Le programme du Mac doit d&apos;abord être mis à jour (version {version}) : <code className="font-mono text-[11.5px]">git pull</code> puis redémarrer « montage » dans Portly.
    </p>
  );
}
