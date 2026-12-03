// Jetons des machines de rendu (METRI-69) : node --test src/server/worker-tokens.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jetons-"));
const T = await import("./worker-tokens.ts");

test("un jeton créé ouvre le travail d'un worker, rien d'autre, jusqu'à sa révocation", () => {
  const r = T.createWorkerToken("  VPS   cloud ", "cloud");
  assert.ok(typeof r !== "string");
  const { token, info } = r as { token: string; info: { id: string; name: string; kind: string; hint: string } };
  assert.match(token, /^mcw_[a-z0-9]{8}_[A-Za-z0-9_-]{43}$/);
  assert.equal(info.name, "VPS cloud");
  assert.equal(info.hint, token.slice(-4));
  const file = fs.readFileSync(path.join(process.env.DATA_DIR!, "worker-tokens.json"), "utf8");
  assert.ok(!file.includes(token.slice(13)), "seul le hachage est gardé");
  assert.equal((fs.statSync(path.join(process.env.DATA_DIR!, "worker-tokens.json")).mode & 0o777).toString(8), "600");
  assert.equal(T.workerOfToken(token)?.id, info.id);
  assert.equal(T.workerOfToken(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")), undefined, "un caractère faux");
  assert.equal(T.workerOfToken("le-jeton-api-de-l-app"), undefined);
  assert.ok(T.listWorkerTokens()[0].lastUsedAt, "utilisation notée");
  assert.ok(!("hash" in T.listWorkerTokens()[0]), "la liste ne montre jamais le hachage");
  assert.ok(T.revokeWorkerToken(info.id));
  assert.equal(T.workerOfToken(token), undefined, "révoqué : refusé");
  assert.ok(T.forgetWorkerToken(info.id));
  assert.equal(T.listWorkerTokens().length, 0);
  assert.equal(T.createWorkerToken("   ", "mac"), "Donnez un nom à la machine");
});

test("routes ouvertes par un jeton de machine", () => {
  for (const [m, p] of [
    ["POST", "/api/montage/worker/cloud"],
    ["POST", "/api/montage/worker/claim"],
    ["PATCH", "/api/montage/jobs/3f2a-11"],
    ["POST", "/api/montage/jobs/abc/versions/2/preview"],
    ["POST", "/api/audio/tts"],
    ["PUT", "/api/uploads/u1"],
    ["GET", "/api/profiles/p1/images/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg"],
    ["HEAD", "/api/media/m1/file"],
  ]) assert.ok(T.isWorkerRoute(m, p), `${m} ${p}`);
  for (const [m, p] of [
    ["GET", "/api/settings"],
    ["POST", "/api/settings/workers"],
    ["PUT", "/api/settings/workers/claude"],
    ["GET", "/api/state"],
    ["POST", "/api/posts"],
    ["DELETE", "/api/media/m1"],
    ["DELETE", "/api/montage/jobs/abc"],
    ["POST", "/api/montage/jobs"],
    ["GET", "/api/montage/jobs/abc/../../settings"],
  ]) assert.ok(!T.isWorkerRoute(m, p), `${m} ${p} doit rester fermé`);
});
