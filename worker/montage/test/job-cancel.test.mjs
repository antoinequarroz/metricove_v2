// Annuler une demande depuis la page arrête Claude sur le worker (METRI-12) : node --test test/job-cancel.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../lib/jobs.mjs";

const dir = mkdtempSync(join(tmpdir(), "mc-cancel-"));
const pidFile = join(dir, "claude.pid");
// « claude » de l'essai : note son pid et ne répond jamais (un appel qu'on ne veut pas laisser finir).
const bin = join(dir, "claude");
writeFileSync(bin, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 60\n`);
chmodSync(bin, 0o755);
const cfg = { workDir: dir, claude: { bin, model: "" }, minFreeGb: 0 };

/** Un Metricove joué : la tâche est annulée (plus d'action) dès la deuxième lecture. */
class FakeApi {
  constructor(answer) { this.writes = []; this.reads = 0; this.answer = answer; this.dryRun = false; }
  async req(method, path, o = {}) { this.writes.push([method, path, o.json]); return null; }
  patch(id, data) { return this.req("PATCH", `/api/montage/jobs/${id}`, { json: data }); }
  step(id, s, p) { return this.patch(id, { step: s, progress: p }).catch(() => {}); }
  fail(id, error) { return this.patch(id, { status: "failed", error }); }
  async job() { this.reads++; return this.answer(this.reads); }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const claimed = { action: "script", job: { id: "00000000-0000-4000-8000-000000000001", title: "Essai", brief: {}, run: { startedAt: "r1" } } };

for (const [name, answer] of [
  ["annulée depuis la page", (n) => (n < 2 ? { action: "script", run: { startedAt: "r1" } } : { action: null })],
  ["supprimée", (n) => (n < 2 ? { action: "script", run: { startedAt: "r1" } } : null)],
  ["reprise par une autre réclamation", (n) => (n < 2 ? { action: "script", run: { startedAt: "r1" } } : { action: "script", run: { startedAt: "r2" } })],
]) {
  test(`tâche ${name} : claude est tué et rien n'est envoyé`, async () => {
    writeFileSync(pidFile, "");
    const api = new FakeApi(answer);
    const t0 = Date.now();
    await handle(api, cfg, claimed, { watchMs: 150 });
    assert.ok(Date.now() - t0 < 10_000, "la tâche s'arrête vite");
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.ok(pid > 0, "claude a bien été lancé");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(alive(pid), false, "le processus claude ne tourne plus");
    assert.deepEqual(api.writes.filter(([, , j]) => j?.status), [], "ni résultat ni échec envoyé");
  });
}

test("tâche qui continue : claude n'est pas tué par la veille", async () => {
  writeFileSync(bin, `#!/bin/sh\necho '{"result":"Une phrase."}'\n`);
  const api = new FakeApi(() => ({ action: "script", run: { startedAt: "r1" } }));
  await handle(api, cfg, claimed, { watchMs: 50 });
  assert.deepEqual(api.writes.filter(([, , j]) => j?.status).map(([, , j]) => j), [{ script: "Une phrase.", status: "done" }]);
  assert.ok(existsSync(dir));
});
