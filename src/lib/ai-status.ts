// State of the connection of Claude (METRI-24), as the jobs show it: a run where Claude answered (its usage counts
// Claude calls) says the connection works; a job that failed because Claude refused the login or hit the limit of the
// subscription says it does not. Kept per machine (the Mac logs in with its own `claude`, the cloud gets the connection
// set in Réglages), shown in Réglages and at the bottom of the sidebar. Pure functions: node --test src/lib/ai-status.test.ts

export type AiMachine = "mac" | "cloud";
export type AiTrouble = "auth" | "limit";
export type AiSide = { okAt?: string; error?: { at: string; kind: AiTrouble; text: string } };
export type AiStatusStore = Partial<Record<AiMachine, AiSide>>;

export type AiMachineView = {
  machine: AiMachine;
  /** ok: Claude answered last time; auth: the login was refused; limit: the subscription's limit; unknown: not used yet. */
  state: "ok" | "auth" | "limit" | "unknown";
  okAt?: string;
  error?: { at: string; kind: AiTrouble; text: string };
};
export type AiStatusView = {
  machines: AiMachineView[];
  /** What the sidebar says, for all machines together. */
  summary: { state: AiMachineView["state"]; label: string };
};

/**
 * Why a job failed, when it is Claude's connection: the worker's messages (lib/claude.mjs, claudeTrouble) are in French,
 * Claude's own in English. Anything else (a render, a network error) says nothing about the connection.
 */
export function aiTroubleOf(error: string | undefined): AiTrouble | undefined {
  const t = error ?? "";
  if (/n'est plus connecté|\/login|OAuth|authenticat|not logged in|invalid api key|invalid x-api-key|unauthorized/i.test(t)) return "auth";
  if (/limite de l'abonnement|usage limit|rate.?limit|limit reached|quota|credit balance|weekly limit|5-hour limit|too many requests/i.test(t)) return "limit";
  return undefined;
}

/** Claude answered on `machine` at `at`: an older error is over. */
export function noteOk(store: AiStatusStore, machine: AiMachine, at = new Date()): AiStatusStore {
  const error = store[machine]?.error;
  const later = error && Date.parse(error.at) > at.getTime() ? error : undefined;
  return { ...store, [machine]: { okAt: at.toISOString(), ...(later ? { error: later } : {}) } };
}

/** A job failed on `machine`: kept only when the error is about Claude's connection. Returns undefined when nothing changes. */
export function noteFailure(store: AiStatusStore, machine: AiMachine, error: string | undefined, at = new Date()): AiStatusStore | undefined {
  const kind = aiTroubleOf(error);
  if (!kind) return undefined;
  // Claude's limit message ends with the time it is lifted (epoch seconds): said as a time instead.
  const text = (error ?? "")
    .replace(/\|(\d{10})\b/, (_, sec: string) => ` (jusque vers ${new Date(Number(sec) * 1000).toLocaleString("fr-CH", { timeZone: "Europe/Zurich", dateStyle: "short", timeStyle: "short" })})`)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return { ...store, [machine]: { ...store[machine], error: { at: at.toISOString(), kind, text } } };
}

/** The connection was changed in Réglages: the cloud's refused login no longer counts (the next job will tell). */
export function forgetCloudAuth(store: AiStatusStore): AiStatusStore {
  const side = store.cloud;
  if (side?.error?.kind !== "auth") return store;
  return { ...store, cloud: { ...(side.okAt ? { okAt: side.okAt } : {}) } };
}

const stateOf = (side: AiSide | undefined): AiMachineView["state"] => {
  if (!side?.okAt && !side?.error) return "unknown";
  if (side.error && (!side.okAt || Date.parse(side.error.at) >= Date.parse(side.okAt))) return side.error.kind;
  return "ok";
};

/** For Réglages and the sidebar. `machines`: the ones to show (a cloud without a connection set is left out by the caller). */
export function aiStatusView(store: AiStatusStore, machines: AiMachine[] = ["mac", "cloud"]): AiStatusView {
  const views = machines.map((machine): AiMachineView => {
    const side = store[machine];
    const state = stateOf(side);
    return { machine, state, ...(side?.okAt ? { okAt: side.okAt } : {}), ...(side?.error && state !== "ok" ? { error: side.error } : {}) };
  });
  // The worst state wins: a refused login, then the limit, then ok; unknown only when no machine has run Claude yet.
  const rank = { auth: 3, limit: 2, ok: 1, unknown: 0 } as const;
  const worst = views.reduce<AiMachineView | undefined>((w, v) => (!w || rank[v.state] > rank[w.state] ? v : w), undefined);
  const where = (v: AiMachineView) => (views.length > 1 ? (v.machine === "mac" ? " (Mac)" : " (cloud)") : "");
  const label = !worst || worst.state === "unknown" ? "Pas encore utilisé" : worst.state === "ok" ? "Connecté" : worst.state === "limit" ? `Limite atteinte${where(worst)}` : `Connexion refusée${where(worst)}`;
  return { machines: views, summary: { state: worst?.state ?? "unknown", label } };
}
