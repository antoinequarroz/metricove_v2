// État de la connexion de Claude (METRI-24) : node --test src/lib/ai-status.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { aiStatusView, aiTroubleOf, forgetCloudAuth, noteFailure, noteOk, type AiStatusStore } from "./ai-status.ts";

test("les erreurs du worker et de Claude sont classées ; le reste ne dit rien de la connexion", () => {
  assert.equal(aiTroubleOf("Claude Code n'est plus connecté sur le Mac. Ouvre un Terminal, lance « claude » puis /login, puis réessaie."), "auth");
  assert.equal(aiTroubleOf("Invalid API key · Please run /login"), "auth");
  assert.equal(aiTroubleOf("Limite de l'abonnement Claude atteinte (remise à zéro lundi 14:00) : réessaie plus tard."), "limit");
  assert.equal(aiTroubleOf("Your credit balance is too low to access the Anthropic API"), "limit");
  assert.equal(aiTroubleOf("ffmpeg a échoué (code 1)"), undefined);
  assert.equal(aiTroubleOf("Métadonnées : 401 pages, 429 images"), undefined, "un nombre seul ne dit rien de la connexion");
  assert.equal(aiTroubleOf("API Error: 401 Unauthorized"), "auth");
  assert.equal(aiTroubleOf(undefined), undefined);
});

test("une réussite efface l'erreur plus ancienne ; une erreur plus récente l'emporte", () => {
  let s: AiStatusStore = {};
  assert.deepEqual(aiStatusView(s).summary, { state: "unknown", label: "Pas encore utilisé" });
  s = noteOk(s, "mac", new Date("2026-12-04T10:00:00Z"));
  assert.deepEqual(aiStatusView(s).summary, { state: "ok", label: "Connecté" });
  s = noteFailure(s, "mac", "Limite de l'abonnement Claude atteinte : réessaie plus tard.", new Date("2026-12-04T11:00:00Z"))!;
  assert.equal(aiStatusView(s).summary.label, "Limite atteinte (Mac)");
  assert.equal(aiStatusView(s).machines[0].error?.kind, "limit");
  assert.equal(noteFailure(s, "mac", "rendu raté"), undefined, "une erreur sans rapport ne change rien");
  s = noteOk(s, "mac", new Date("2026-12-04T12:00:00Z"));
  assert.equal(aiStatusView(s).summary.label, "Connecté");
  assert.equal(s.mac?.error, undefined);
});

test("la pire machine décide du résumé ; changer la connexion oublie le refus du cloud", () => {
  let s: AiStatusStore = noteOk({}, "mac");
  s = noteFailure(s, "cloud", "Claude Code n'est plus connecté sur le Mac (OAuth token has expired).")!;
  assert.deepEqual(aiStatusView(s).summary, { state: "auth", label: "Connexion refusée (cloud)" });
  assert.deepEqual(aiStatusView(s, ["mac"]).summary, { state: "ok", label: "Connecté" }, "sans cloud montré, seul le Mac compte");
  s = forgetCloudAuth(s);
  assert.equal(aiStatusView(s).machines[1].state, "unknown");
  assert.equal(aiStatusView(s).summary.label, "Connecté");
});

test("la fin de la limite donnée par Claude est dite en heure", () => {
  const s = noteFailure({}, "cloud", "Claude AI usage limit reached|1765000000")!;
  assert.equal(s.cloud?.error?.kind, "limit");
  assert.match(s.cloud!.error!.text, /^Claude AI usage limit reached \(jusque vers 06\.12\.25,? 06:46\)$/);
});
