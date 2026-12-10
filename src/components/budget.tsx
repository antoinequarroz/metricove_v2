"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { budgetShare, fmtChf, MAX_BUDGET } from "@/lib/costs";
import { useCosts } from "@/lib/use-costs";
import { cn } from "@/lib/utils";

/** « 12,40 CHF sur 30 CHF » with a bar: amber from 80 %, red at 100 % (new generations wait). */
export function BudgetBar({ chf, budget, className }: { chf: number; budget: number; className?: string }) {
  const share = budgetShare(chf, budget);
  const tone = share >= 1 ? "bg-danger" : share >= 0.8 ? "bg-warn" : "bg-accent";
  return (
    <div className={className}>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(share, 1) * 100)} aria-label="Budget du mois utilisé">
        <div className={cn("h-full rounded-full transition-[width] duration-300 ease-out", tone)} style={{ width: `${Math.min(share, 1) * 100}%` }} />
      </div>
    </div>
  );
}

/** The budget of one project, typed in place: saved on Enter or when the field is left. Empty = no limit. */
export function BudgetInput({ projectId, budget, name }: { projectId: string; budget?: number; name: string }) {
  const { saveRates } = useCosts();
  const [value, setValue] = useState(budget ? String(budget) : "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(budget ? String(budget) : ""), [budget]);

  const save = async () => {
    const n = Number(value.replace(",", ".").trim());
    const next = value.trim() === "" || n <= 0 ? undefined : n;
    if (value.trim() !== "" && (!Number.isFinite(n) || n < 0 || n > MAX_BUDGET)) {
      toast.error("Budget invalide", { description: "Un montant en francs, ou vide pour ne pas limiter." });
      return setValue(budget ? String(budget) : "");
    }
    if (next === budget) return;
    setSaving(true);
    try {
      await saveRates({ budgets: { [projectId]: next ?? null } });
      toast.success(next ? `Budget de ${name} : ${fmtChf(next)} par mois` : `Plus de budget pour ${name}`);
    } catch (e) {
      toast.error("Non enregistré", { description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <label className="relative flex items-center">
      <span className="sr-only">Budget par mois de {name}, en francs</span>
      <input
        inputMode="decimal"
        value={value}
        placeholder="Sans limite"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        className="tabular h-8 w-[7.5rem] rounded-lg border border-line-strong bg-surface pl-2.5 pr-11 text-right text-[13px] outline-none placeholder:text-ink-3 focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]"
      />
      <span className="pointer-events-none absolute right-2.5 text-[11.5px] text-ink-3">{saving ? <Loader2 className="size-3.5 animate-spin" /> : "CHF"}</span>
    </label>
  );
}

/** Projets → a project → Aperçu: what the project cost this month, against its budget when it has one. */
export function ProjectBudget({ projectId }: { projectId: string }) {
  const { summary } = useCosts();
  const p = summary?.projects.find((x) => x.id === projectId);
  if (!summary || !p) return null;
  const share = budgetShare(p.chf, p.budget);
  return (
    <section className="rise rounded-xl border border-line bg-surface px-4 py-3.5 shadow-card" style={{ animationDelay: "160ms" }}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[13px] font-semibold">Coûts du mois</h2>
        <p className="tabular text-[13px]">
          <span className="font-semibold">{fmtChf(p.chf)}</span>
          {p.budget ? <span className="text-ink-3"> sur {fmtChf(p.budget)}</span> : null}
        </p>
        <Link href="/settings#couts" className="ml-auto text-[12.5px] font-medium text-accent-text">
          {p.budget ? "Changer le budget" : "Fixer un budget"}
        </Link>
      </div>
      {p.budget ? <BudgetBar chf={p.chf} budget={p.budget} className="mt-2.5" /> : null}
      <p className={cn("mt-2 text-[12px]", share >= 1 ? "text-danger" : share >= 0.8 ? "text-warn" : "text-ink-3")}>
        {!p.budget
          ? `${p.videos} vidéo${p.videos > 1 ? "s" : ""} ce mois-ci. Sans budget, rien ne s'arrête.`
          : share >= 1
            ? "Budget atteint : les nouvelles vidéos et générations attendent le mois prochain. Les publications continuent."
            : share >= 0.8
              ? "Plus de 80 % du budget utilisé. À 100 %, les nouvelles générations se mettent en pause."
              : `Il reste ${fmtChf(p.budget - p.chf)} ce mois-ci.`}
      </p>
    </section>
  );
}
