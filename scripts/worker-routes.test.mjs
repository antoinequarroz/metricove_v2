// Chaque adresse que le worker appelle doit être ouverte à son jeton (WORKER_ROUTES) : sinon le rendu cloud reçoit 401
// et la tâche échoue (le 10.12, « Aucun document lisible » sur toutes les lectures du cloud).
//   node --test scripts/worker-routes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isWorkerRoute } from "../src/server/worker-tokens.ts";

const ID = "3f2a9c1e-0b4d-4c7a-9e21-5d6f7a8b9c0d";
// Une valeur d'exemple pour chaque morceau variable des adresses du worker.
const SAMPLE = { id: ID, "job.id": ID, "job.projectId": "prj-c1acac2c", "f.id": `${ID}.pdf`, "media.id": ID, n: "2", "start.id": ID, offset: "0", q: "kind=sfx" };
const fill = (tpl) => tpl.replace(/\$\{encodeURIComponent\(([^)]*)\)\}?/g, (_, k) => SAMPLE[k.trim()] ?? "x").replace(/\$\{([^}]+)\}/g, (_, k) => SAMPLE[k.trim()] ?? "x");

function workerCalls() {
  const root = path.resolve("worker/montage");
  const files = [path.join(root, "montage.mjs"), ...fs.readdirSync(path.join(root, "lib"), { recursive: true }).filter((f) => f.endsWith(".mjs")).map((f) => path.join(root, "lib", f))];
  const calls = new Set();
  for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/req\("([A-Z]+)", [`"](\/api\/[^`"]*)[`"]/g)) calls.add(`${m[1]} ${m[2]}`);
  return [...calls];
}

test("le jeton du worker ouvre toutes les adresses que le worker appelle", () => {
  const calls = workerCalls();
  assert.ok(calls.length > 15, `trop peu d'appels trouvés : ${calls.length}`);
  const closed = calls.filter((c) => {
    const [method, tpl] = c.split(" ");
    return !isWorkerRoute(method, fill(tpl).split("?")[0]);
  });
  assert.deepEqual(closed, []);
});

test("les documents d'une lecture s'ouvrent, le reste du projet non", () => {
  assert.equal(isWorkerRoute("GET", `/api/profiles/prj-c1acac2c/sources/${ID}.pdf`), true);
  assert.equal(isWorkerRoute("POST", `/api/profiles/prj-c1acac2c/sources`), false);
  assert.equal(isWorkerRoute("DELETE", `/api/profiles/prj-c1acac2c/sources/${ID}.pdf`), false);
  assert.equal(isWorkerRoute("GET", "/api/profiles"), false);
  assert.equal(isWorkerRoute("GET", "/api/state"), false);
});
