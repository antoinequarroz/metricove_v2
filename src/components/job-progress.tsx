"use client";

import { Laptop, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { barValue, clock, isLate, PHASES, phaseOf, usualOf, usualText, waitText } from "@/lib/job-progress";
import type { MontageJob } from "@/lib/montage";
import { cn } from "@/lib/utils";
import { Progress } from "./montage/parts";
import { useMontageStatus, type WorkerStatus } from "./montage/use-montage";
import { etaText, liveProgress } from "./montage/use-reel-job";
import { Button } from "./ui";

type Job = MontageJob & { ahead?: number };
const SPIN = "animate-spin motion-reduce:animate-none";

/** The clock of this browser, once a second while something is shown. */
function useNow(on = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/**
 * Where a request stands, for any progress block: which machine it waits for, what the worker says it is doing, how
 * full the bar is, how long it has taken and what it usually takes here. The machines and the measured durations come
 * from the last read of /api/montage (useMontageStatus), so a block only needs the job.
 */
export function useJobProgress(job: Job, given?: { worker?: WorkerStatus }) {
  const status = useMontageStatus();
  const worker = given?.worker ?? status.worker;
  const now = useNow() + status.skew;
  const waiting = job.status === "queued";
  const usual = usualOf(job, status.usual);
  const ms = (iso?: string) => (iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : NaN);
  const since = (t: number) => (Number.isFinite(t) ? Math.max(0, (now - t) / 1000) : 0);

  // When the worker last said something new: the bar goes on from there.
  const key = `${job.id}:${job.run?.startedAt ?? ""}:${job.progress ?? ""}:${job.step ?? ""}`;
  const last = useRef({ key, at: ms(job.updatedAt) });
  if (last.current.key !== key) last.current = { key, at: now };

  const total = since(ms(job.createdAt));
  const running = since(ms(job.run?.startedAt ?? job.updatedAt));
  // A video reel reports its own phases and remaining time: its bar follows them.
  const phased = !!job.run?.phase;
  const raw = phased ? liveProgress(job, now) : barValue(job, since(last.current.at), usual?.range);
  // Never back while one run is followed (a report can be lower than what was drawn ahead of it).
  const top = useRef({ run: "", value: 0 });
  const runKey = `${job.id}:${job.run?.startedAt ?? ""}`;
  if (top.current.run !== runKey) top.current = { run: runKey, value: 0 };
  if (raw !== undefined) top.current.value = Math.max(top.current.value, raw);
  const value = waiting || raw === undefined ? undefined : top.current.value;

  const wait = waiting ? waitText(job, worker, now) : undefined;
  const eta = phased && job.run?.etaAt ? etaText((ms(job.run.etaAt) - now) / 1000) : "";
  const late = !waiting && !phased && isLate(running, usual?.range);
  const text = wait?.text ?? job.step ?? "Au travail…";
  const time = waiting
    ? `depuis ${clock(total)}`
    : eta
      ? `${Math.floor((value ?? 0) * 100)} % · ${eta}`
      : `depuis ${clock(running)}${late ? " · plus long que d'habitude" : usual ? ` · d'habitude ${usualText(usual.range)}` : ""}`;
  return { waiting, stuck: !!wait?.stuck, text, value, time, late, usual, phase: phaseOf(job.progress), reported: job.progress };
}

/**
 * A request in a card: what it is doing, the bar, and (for a reading or a plan) its three steps, the time it has
 * taken and what it usually takes. `onCancel` adds the button.
 */
export function JobProgress({ job, worker, onCancel, cancelLabel = "Annuler", className }: { job: Job; worker?: WorkerStatus; onCancel?: () => void; cancelLabel?: string; className?: string }) {
  const p = useJobProgress(job, { worker });
  const steps = !p.waiting && (job.kind === "brand" || job.kind === "plan");
  return (
    <div className={cn("flex flex-col gap-2.5 rounded-xl border border-line bg-surface-2/60 px-3.5 py-3", className)} role="status">
      <div className="flex items-center gap-2 text-[13px]">
        {/* Nothing moves while no machine can take it: no spinner, no bar. */}
        {p.stuck ? <Laptop className="size-3.5 shrink-0 text-warn" /> : <Loader2 className={cn("size-3.5 shrink-0 text-accent-text", SPIN)} />}
        {/* Read out when the step changes, not the clock beside it. */}
        <span className="min-w-0 flex-1 font-medium text-pretty" aria-live="polite">
          {p.text}
        </span>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </Button>
        )}
      </div>
      {!p.stuck && <Progress value={p.value} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        {steps && (
          <ol className="flex items-center gap-1.5" aria-label="Étapes">
            {PHASES.map((label, i) => (
              <li key={label} className={cn("flex items-center gap-1.5", i === p.phase ? "font-medium text-ink-2" : i < p.phase ? "text-ink-3" : "text-ink-3/60")}>
                {i > 0 && <span className="h-px w-3 bg-line-strong" aria-hidden />}
                <span className={cn("size-1.5 rounded-full", i < p.phase ? "bg-ok" : i === p.phase ? "bg-accent" : "bg-line-strong")} aria-hidden />
                {label}
              </li>
            ))}
          </ol>
        )}
        <span className="tabular ml-auto">{p.time}</span>
      </div>
    </div>
  );
}

/**
 * The same follow-up without a card, for a row of a list or a line under a button: what it is doing and the time on
 * one line, the bar under it.
 */
export function JobLine({ job, worker, className, bar = true, tone = "light" }: { job: Job; worker?: WorkerStatus; className?: string; bar?: boolean; tone?: "light" | "dark" }) {
  const p = useJobProgress(job, { worker });
  const dark = tone === "dark";
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5 text-[12px]", className)} role="status">
      <p className="flex min-w-0 items-baseline gap-2">
        {p.stuck ? <Laptop className="size-3 shrink-0 self-center text-warn" /> : <Loader2 className={cn("size-3 shrink-0 self-center text-accent-text", SPIN)} />}
        <span className={cn("min-w-0 flex-1 truncate", p.stuck ? "text-warn" : dark ? "text-white/75" : "text-ink-2")} title={p.text} aria-live="polite">
          {p.text}
        </span>
        <span className={cn("tabular shrink-0 text-[11.5px]", dark ? "text-white/50" : "text-ink-3")}>{p.time}</span>
      </p>
      {bar && !p.stuck && <Progress value={p.value} />}
    </div>
  );
}
