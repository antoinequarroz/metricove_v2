// Ce que coûte une tâche est compté et envoyé à Metricove à la fin (METRI-70) : node --test test/job-usage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../lib/jobs.mjs";

const dir = mkdtempSync(join(tmpdir(), "mc-usage-"));
const bin = join(dir, "claude");
// « claude » de l'essai : répond comme `claude -p --output-format json`, avec son coût et ses jetons.
writeFileSync(bin, `#!/bin/sh\necho '{"result":"Une phrase.","total_cost_usd":0.42,"duration_ms":1200,"usage":{"input_tokens":100,"cache_read_input_tokens":900,"output_tokens":50}}'\n`);
chmodSync(bin, 0o755);
const cfg = { workDir: dir, claude: { bin, model: "" }, minFreeGb: 0 };

class FakeApi {
  constructor() { this.writes = []; this.dryRun = false; }
  async req(method, path, o = {}) { this.writes.push([method, path, o.json]); return null; }
  patch(id, data) { return this.req("PATCH", `/api/montage/jobs/${id}`, { json: data }); }
  step(id, s, p) { return this.patch(id, { step: s, progress: p }).catch(() => {}); }
  fail(id, error) { return this.patch(id, { status: "failed", error }); }
  async job() { return { action: "script", run: { startedAt: "r1" } }; }
}

const claimed = { action: "script", job: { id: "00000000-0000-4000-8000-000000000002", title: "Essai", brief: {}, run: { startedAt: "r1" } } };

test("le coût de Claude et le temps de calcul partent après le résultat", async () => {
  const api = new FakeApi();
  await handle(api, cfg, claimed, { watchMs: 50 });
  const bodies = api.writes.map(([, , j]) => j).filter((j) => j?.status || j?.usage);
  assert.deepEqual(bodies[0], { script: "Une phrase.", status: "done" });
  const { usage } = bodies[1];
  assert.equal(usage.claudeUsd, 0.42);
  assert.equal(usage.claudeCalls, 1);
  assert.equal(usage.inTokens, 1000);
  assert.equal(usage.outTokens, 50);
  assert.ok(usage.computeS >= 0);
});

test("une simulation (dry run) n'envoie aucun coût", async () => {
  const api = new FakeApi();
  api.dryRun = true;
  await handle(api, cfg, claimed, { watchMs: 50 });
  assert.equal(api.writes.filter(([, , j]) => j?.usage).length, 0);
});
