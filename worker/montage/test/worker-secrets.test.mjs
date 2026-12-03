// Connexion de Claude reçue de Metricove avec la tâche (METRI-69) : node --test test/worker-secrets.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeAuth, run, withJobClaude } from "../lib/util.mjs";

// Un faux claude qui affiche ce qu'il reçoit (seulement si la variable existe).
const dir = mkdtempSync(join(tmpdir(), "cle-"));
const bin = join(dir, "claude");
writeFileSync(bin, '#!/bin/sh\necho "oauth=${CLAUDE_CODE_OAUTH_TOKEN-absent} key=${ANTHROPIC_API_KEY-absent}"\n');
chmodSync(bin, 0o755);
const other = join(dir, "autre");
writeFileSync(other, '#!/bin/sh\necho "oauth=${CLAUDE_CODE_OAUTH_TOKEN-absent} key=${ANTHROPIC_API_KEY-absent}"\n');
chmodSync(other, 0o755);
const cfg = { claude: { bin } };
const TOKEN = "sk-ant-oat01-" + "x".repeat(30);
const KEY = "sk-ant-api03-" + "y".repeat(30);

test("mode app : la clé de la tâche va au seul binaire de Claude, pendant la tâche seulement", async () => {
  const env = { MONTAGE_CLAUDE_AUTH: "app", ANTHROPIC_API_KEY: KEY };
  const a = claudeAuth(cfg, env);
  assert.deepEqual(a, { mode: "app", ready: true, local: true });
  assert.equal(env.ANTHROPIC_API_KEY, undefined, "le secret de la machine quitte l'environnement du worker");
  // Sans clé de tâche : celle de la machine.
  assert.equal((await run(bin, [])).trim(), `oauth=absent key=${KEY}`);
  // Avec la clé de la tâche (abonnement) : elle remplace celle de la machine, et la clé API est retirée.
  const inJob = await withJobClaude({ mode: "account", secret: TOKEN }, async () => [await run(bin, []), await run(other, [])]);
  assert.equal(inJob[0].trim(), `oauth=${TOKEN} key=absent`);
  assert.equal(inJob[1].trim(), "oauth=absent key=absent", "aucune autre commande ne la reçoit");
  const api = await withJobClaude({ mode: "api-key", secret: KEY }, () => run(bin, []));
  assert.equal(api.trim(), `oauth=absent key=${KEY}`);
  // Après la tâche : plus rien d'elle.
  assert.equal((await run(bin, [])).trim(), `oauth=absent key=${KEY}`);
  // Une clé invalide est ignorée.
  assert.equal((await withJobClaude({ mode: "autre", secret: TOKEN }, () => run(bin, []))).trim(), `oauth=absent key=${KEY}`);
});

test("mode app sans connexion à la machine : prête quand même (Metricove la donne)", () => {
  const a = claudeAuth(cfg, { MONTAGE_CLAUDE_AUTH: "app", CLAUDE_CONFIG_DIR: dir });
  assert.deepEqual(a, { mode: "app", ready: true, local: false });
  assert.throws(() => claudeAuth(cfg, { MONTAGE_CLAUDE_AUTH: "magie" }), /auto, account, api-key ou app/);
});
