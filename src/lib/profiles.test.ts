// Style motion d'un style (METRI-28) : node --test src/lib/profiles.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMotionStyle, PRESETS, sameMotion, starterProfile } from "./profiles.ts";

test("style motion : valeurs inconnues retirées, vide = aucun", () => {
  assert.equal(cleanMotionStyle(null), undefined);
  assert.equal(cleanMotionStyle({ energy: "wild", brief: "  " }), undefined);
  assert.deepEqual(cleanMotionStyle({ energy: "calm", transitions: "sharp", brief: " a \n b ", x: 1 }), { energy: "calm", transitions: "sharp", brief: "a b" });
  assert.equal(cleanMotionStyle({ brief: "x".repeat(900) })?.brief?.length, 600);
  assert.ok(sameMotion(undefined, {}));
  assert.ok(!sameMotion({ energy: "calm" }, { energy: "punchy" }));
});

test("LivreMatch et AntoineQuarroz partent de deux styles motion opposés", () => {
  const lm = starterProfile("livrematch").motion!;
  const aq = starterProfile("antoine").motion!;
  assert.equal(lm.energy, "calm");
  assert.equal(aq.energy, "punchy");
  assert.notEqual(lm.transitions, aq.transitions);
  for (const p of PRESETS) assert.deepEqual(cleanMotionStyle(p.motion), p.motion, `${p.id} : style motion valide`);
});
