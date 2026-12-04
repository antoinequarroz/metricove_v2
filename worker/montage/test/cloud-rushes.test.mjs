// Rushes empruntés par le rendu cloud (METRI-71) : téléchargés dans le dossier de la tâche, jamais déclarés ni libérés.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localRushes } from "../lib/rushes.mjs";

const fakeApi = () => {
  const calls = [];
  return {
    calls,
    async downloadRush(id, dest) { calls.push(["download", id]); writeFileSync(dest, `video ${id}`); },
    async scan() { calls.push(["scan"]); },
    async freeRush(id) { calls.push(["free", id]); },
  };
};

test("cloud : rush téléchargé dans le dossier de la tâche, ni inventaire ni libération", async () => {
  const work = mkdtempSync(join(tmpdir(), "rushes71-"));
  try {
    const cfg = { workDir: work, rushesDir: join(work, "dossier-surveille"), minFreeGb: 0 };
    const api = fakeApi();
    const into = join(work, "taches", "j1", "rushes");
    const map = await localRushes(api, cfg, [{ id: "abc123", name: "prise 1.mov", origin: "upload", size: 10 }], { into });
    assert.ok(map.abc123.startsWith(into));
    assert.equal(readFileSync(map.abc123, "utf8"), "video abc123");
    assert.deepEqual(api.calls, [["download", "abc123"]]);
    assert.ok(!existsSync(cfg.rushesDir), "rien dans le dossier surveillé");
    // Une deuxième action de la même tâche reprend la copie déjà là.
    await localRushes(api, cfg, [{ id: "abc123", name: "prise 1.mov", origin: "upload", size: 10 }], { into });
    assert.equal(api.calls.length, 1);
    await assert.rejects(localRushes(api, cfg, [{ id: "m1", name: "a.mp4", origin: "mac", path: "/Users/x/a.mp4" }], { into }), /resté sur le Mac/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
