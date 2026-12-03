// Connexion de Claude (util.mjs claudeAuth) : node --test test/claude-auth.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeAuth, run } from "../lib/util.mjs";

const BIN = process.execPath; // « claude » de l'essai : node, qui affiche son environnement
const SHOW = ["-e", "console.log(JSON.stringify([process.env.ANTHROPIC_API_KEY||'',process.env.CLAUDE_CODE_OAUTH_TOKEN||'',process.env.ANTHROPIC_AUTH_TOKEN||'']))"];
const cfg = (auth) => ({ claude: { bin: BIN, auth } });
const seen = async () => JSON.parse(await run(BIN, SHOW));
const NAMES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN_FILE", "ANTHROPIC_API_KEY_FILE", "MONTAGE_CLAUDE_AUTH", "CLAUDE_CONFIG_DIR"];
const reset = (env) => { for (const n of NAMES) delete process.env[n]; Object.assign(process.env, env); };

test("auto : rien ne change", async () => {
  reset({ ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" });
  assert.equal(claudeAuth(cfg("auto")).mode, "auto");
  assert.deepEqual(await seen(), ["k", "t", ""]);
});

test("account : la clé API est retirée, même présente", async () => {
  reset({ ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "a", CLAUDE_CODE_OAUTH_TOKEN: "t" });
  assert.deepEqual(claudeAuth(cfg("account")), { mode: "account", ready: true });
  assert.deepEqual(await seen(), ["", "t", ""]);
});

test("api-key : le jeton de l'abonnement est retiré", async () => {
  reset({ ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" });
  assert.deepEqual(claudeAuth(cfg("api-key")), { mode: "api-key", ready: true });
  assert.deepEqual(await seen(), ["k", "", ""]);
});

test("les autres commandes ne reçoivent aucun secret", async () => {
  reset({ CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k" });
  claudeAuth(cfg("account"));
  const out = await run("env", []);
  assert.ok(!/ANTHROPIC_API_KEY=|CLAUDE_CODE_OAUTH_TOKEN=/.test(out));
});

test("secret lu dans un fichier ; MONTAGE_CLAUDE_AUTH passe avant config.json", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "auth-")), "jeton");
  writeFileSync(f, "t2\n");
  reset({ CLAUDE_CODE_OAUTH_TOKEN_FILE: f, MONTAGE_CLAUDE_AUTH: "account" });
  assert.equal(claudeAuth(cfg("api-key")).mode, "account");
  assert.deepEqual(await seen(), ["", "t2", ""]);
});

test("pas de secret : pas prêt ; mode inconnu : erreur", () => {
  reset({ CLAUDE_CONFIG_DIR: "/nulle-part" });
  assert.equal(claudeAuth(cfg("account")).ready, false);
  assert.equal(claudeAuth(cfg("api-key")).ready, false);
  assert.throws(() => claudeAuth(cfg("autre")), /auto, account, api-key ou app/);
});
