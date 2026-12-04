import "server-only";
import { aiStatusView, forgetCloudAuth, noteFailure, noteOk, type AiMachine, type AiStatusStore } from "@/lib/ai-status";
import { getSetting, setSetting } from "./db";
import { claudeSecretInfo } from "./worker-secrets";
import { workerStatus } from "./montage";

// Where the state of Claude's connection is kept (METRI-24): one small setting, written by the job routes when a run
// counted Claude calls (it answered) or failed on Claude's login or limit. Global, as the connection itself is today.

const SETTING = "aiStatus";
const read = (): AiStatusStore => getSetting<AiStatusStore>(SETTING) ?? {};

/** A run of `machine` counted Claude calls: the connection works. Written at most once a minute per machine. */
export function claudeAnswered(machine: AiMachine) {
  const s = read();
  const last = s[machine]?.okAt;
  if (last && !s[machine]?.error && Date.now() - Date.parse(last) < 60_000) return;
  setSetting(SETTING, noteOk(s, machine));
}

/** A job failed on `machine`: kept when the error is about Claude's connection (login refused, limit reached). */
export function claudeFailed(machine: AiMachine, error: string | undefined) {
  const next = noteFailure(read(), machine, error);
  if (next) setSetting(SETTING, next);
}

/** The connection of the cloud was changed in Réglages: its refused login no longer counts. */
export function claudeConnectionChanged() {
  setSetting(SETTING, forgetCloudAuth(read()));
}

/**
 * For Réglages and the sidebar. The cloud shows once it has a connection here or has run Claude; the Mac once a Mac
 * worker has been seen or has run Claude.
 */
export function aiStatus() {
  const s = read();
  const machines: AiMachine[] = [];
  if (s.mac || workerStatus().lastSeen) machines.push("mac");
  if (s.cloud || claudeSecretInfo().set) machines.push("cloud");
  return aiStatusView(s, machines.length ? machines : ["mac"]);
}
