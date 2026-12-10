// Le temps d'écriture d'un reel suit la puissance de Claude : « max » a 2,5 fois plus de temps (plafonné).
//   node --test test/effort-time.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { timeFor, withModel } from "../lib/claude.mjs";

const cfg = { claude: { effort: "" } };
const at = (effort, fn) => withModel(undefined, fn, effort);

test("puissance normale : le temps de la config", () => {
  assert.equal(timeFor(cfg, 6), 6);
  assert.equal(at("medium", () => timeFor(cfg, 6)), 6);
  assert.equal(at("high", () => timeFor(cfg, 6)), 6);
});

test("puissance max : 15 min pour écrire au lieu de 6, la relecture plafonnée à 10", () => {
  assert.equal(at("max", () => timeFor(cfg, 6)), 15);
  assert.equal(at("xhigh", () => timeFor(cfg, 6)), 10.5);
  assert.equal(at("max", () => timeFor(cfg, 4, 10)), 10);
  assert.equal(timeFor({ claude: { effort: "max" } }, 5), 12.5);
});
