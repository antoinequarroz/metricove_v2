"use client";

import { useCallback, useEffect, useState } from "react";
import type { CostSummary } from "./costs";

let cache: CostSummary | undefined;
let pending: Promise<CostSummary> | null = null;
const listeners = new Set<(s: CostSummary) => void>();

function publish(s: CostSummary) {
  cache = s;
  listeners.forEach((l) => l(s));
}

async function fetchSummary(): Promise<CostSummary> {
  const res = await fetch("/api/settings/costs");
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as CostSummary;
}

/** The rates and the month's costs (METRI-70), read once and shared by every component that shows a cost. */
export function useCosts() {
  const [summary, setSummary] = useState<CostSummary | undefined>(cache);
  const reload = useCallback(() => {
    pending ??= fetchSummary().finally(() => (pending = null));
    return pending.then(publish);
  }, []);
  useEffect(() => {
    listeners.add(setSummary);
    reload().catch(() => {});
    return () => {
      listeners.delete(setSummary);
    };
  }, [reload]);
  const saveRates = useCallback(async (rates: Record<string, unknown>) => {
    const res = await fetch("/api/settings/costs", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rates) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
    publish(body as CostSummary);
  }, []);
  return { summary, reload, saveRates };
}
