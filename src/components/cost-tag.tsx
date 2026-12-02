"use client";

import { costOf, fmtChf, fmtSeconds, type JobUsage } from "@/lib/costs";
import { useCosts } from "@/lib/use-costs";

/** « 0,42 CHF · 6 min », with the detail on hover; nothing for a job the worker did not count (METRI-70). */
export function CostTag({ usage, className }: { usage?: JobUsage; className?: string }) {
  const { summary } = useCosts();
  const c = summary ? costOf(usage, summary.rates) : undefined;
  if (!c || !summary) return null;
  const detail = [
    `Claude : ${summary.rates.claudeSubscription ? `inclus dans l'abonnement (${fmtChf(c.claudeApi)} au prix API)` : fmtChf(c.claude)}`,
    c.voice > 0 ? `Voix off : ${fmtChf(c.voice)}` : "",
    c.music > 0 ? `Musique : ${fmtChf(c.music)}` : "",
    `Calcul : ${fmtChf(c.compute)} (${fmtSeconds(c.seconds)})`,
  ].filter(Boolean);
  return (
    <span className={className} title={detail.join("\n")}>
      {fmtChf(c.chf)} · {fmtSeconds(c.seconds)}
    </span>
  );
}
