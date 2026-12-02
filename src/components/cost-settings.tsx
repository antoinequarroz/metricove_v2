"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { type CostRates, fmtChf, fmtSeconds, RATE_FIELDS } from "@/lib/costs";
import { useCosts } from "@/lib/use-costs";
import { fmt } from "@/lib/utils";
import { Button } from "./ui";

const inputClass =
  "h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-[14px] tabular outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";

/** Réglages → Coûts (METRI-70): the month's total per project, and the rates that turn what the workers count into francs. */
export function CostSection({ delay = 0 }: { delay?: number }) {
  const { summary, saveRates } = useCosts();
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (summary) setForm(Object.fromEntries(RATE_FIELDS.map((f) => [f.key, String(summary.rates[f.key])])));
  }, [summary]);

  const save = async (extra: Partial<CostRates> = {}) => {
    setSaving(true);
    try {
      const rates = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v.replace(",", "."))]));
      await saveRates({ ...rates, ...extra });
      toast.success("Tarifs enregistrés");
    } catch (e) {
      toast.error("Non enregistré", { description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const sub = summary?.rates.claudeSubscription;
  const month = summary ? fmt(`${summary.month}-01T12:00:00`, "MMMM yyyy") : "";

  return (
    <section id="couts" className="rise scroll-mt-4" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">Coûts</h2>
      <p className="mt-1.5 text-[13px] text-ink-3">
        Ce que coûte chaque vidéo : Claude, la voix off, la musique composée et le temps de calcul. Seules les vidéos faites par un worker à jour (0.25.0 ou plus) sont comptées.
      </p>
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        {!summary ? (
          <p className="p-4 text-[13px] text-ink-3">Lecture…</p>
        ) : (
          <>
            <div className="p-4">
              <p className="text-[12.5px] text-ink-3 first-letter:uppercase">{month}</p>
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-3">
                <span className="tabular font-display text-[28px] leading-none">{fmtChf(summary.total.chf)}</span>
                <span className="text-[12.5px] text-ink-3">
                  {summary.total.videos} vidéo{summary.total.videos > 1 ? "s" : ""} · {fmtSeconds(summary.total.seconds)} de calcul
                  {sub && summary.total.claudeApi > 0 ? ` · Claude au prix API : ${fmtChf(summary.total.claudeApi)} (inclus dans ton abonnement)` : ""}
                </span>
              </p>
              {summary.projects.length > 0 && (
                <ul className="mt-3 flex flex-col divide-y divide-line rounded-lg border border-line">
                  {summary.projects.map((p) => (
                    <li key={p.id ?? "none"} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="text-[12px] text-ink-3">
                        {p.videos} vidéo{p.videos > 1 ? "s" : ""} · {fmtSeconds(p.seconds)}
                      </span>
                      <span className="tabular w-24 text-right font-medium">{fmtChf(p.chf)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {summary.projects.length === 0 && <p className="mt-2 text-[12.5px] text-ink-3">Aucune vidéo comptée ce mois-ci pour l&apos;instant.</p>}
            </div>

            <form
              className="grid gap-3 border-t border-line p-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label className="flex cursor-pointer items-center gap-3 sm:col-span-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium">Claude passe par mon abonnement</span>
                  <span className="block text-[12.5px] text-ink-3">Claude ne coûte alors rien de plus par vidéo ; son prix API reste affiché pour comparer.</span>
                </span>
                <input type="checkbox" role="switch" checked={!!sub} onChange={(e) => void save({ claudeSubscription: e.target.checked })} className="size-4 accent-[var(--accent)]" />
              </label>
              {RATE_FIELDS.map((f) => (
                <label key={f.key} className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[12.5px] font-medium text-ink-2">
                    {f.label} <span className="font-normal text-ink-3">({f.unit})</span>
                  </span>
                  <input
                    inputMode="decimal"
                    className={inputClass}
                    value={form[f.key] ?? ""}
                    onChange={(e) => setForm((x) => ({ ...x, [f.key]: e.target.value }))}
                  />
                </label>
              ))}
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  Enregistrer les tarifs
                </Button>
                <p className="text-[12px] text-ink-3">Prix publics de décembre 2026, arrondis. Change-les si ton offre diffère.</p>
              </div>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
