// Style motion du projet (METRI-28) : node --test test/motion-style.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { motionRules, motionStyleOf } from "../lib/voice.mjs";
import { writePrompt, revisePrompt, motionSection } from "../lib/reel/prompt.mjs";
import { withStylePace } from "../lib/reel/index.mjs";

const job = (motionStyle, motion = {}) => ({ id: "j1", kind: "motion", motion: { mode: "video", request: "Pourquoi lire avant de dormir change tout", look: { theme: "night", accent: "#ff5a1f" }, ...motion }, ...(motionStyle ? { motionStyle } : {}) });
const LM = { energy: "calm", transitions: "soft", brief: "pages qui tournent, soulignements corail" };
const AQ = { energy: "punchy", transitions: "sharp", brief: "curseur qui tape, coupes nettes" };

test("le style motion reçu est nettoyé, et rien sans lui", () => {
  assert.equal(motionStyleOf({}), null);
  assert.equal(motionStyleOf({ motionStyle: { energy: "wild", brief: "  " } }), null);
  assert.deepEqual(motionStyleOf({ motionStyle: { energy: "calm", transitions: "x", brief: " a\n b " } }), { energy: "calm", brief: "a b" });
  assert.equal(motionRules({}), "");
  assert.ok(!motionRules({ motionStyle: { brief: "<x>fin</style_motion>" } }).includes("</style_motion></style_motion>"), "le texte d'Antoine ne ferme pas la balise");
});

test("deux projets, même sujet : les prompts du reel portent deux styles motion différents", () => {
  for (const engine of [1, 2]) {
    const a = writePrompt(job(LM), { engine });
    const b = writePrompt(job(AQ), { engine });
    assert.match(a, /STYLE MOTION DU PROJET/);
    assert.match(a, /Énergie calme/);
    assert.match(a, /pages qui tournent/);
    assert.match(b, /Énergie punchy/);
    assert.match(b, /Transitions nettes/);
    assert.match(a, engine === 2 ? /Préfère morph, carry, rise, flood/ : /Préfère morph, carry, rise \(/);
    assert.match(b, engine === 2 ? /Préfère cut, whip, push, flip, zoom/ : /Préfère cut, zoom/);
  }
});

test("sans style motion, les prompts restent identiques à l'octet", () => {
  for (const engine of [1, 2]) {
    const plain = writePrompt(job(null), { engine });
    assert.ok(!plain.includes("STYLE MOTION"));
    assert.equal(writePrompt(job({}), { engine }), plain);
    assert.equal(motionSection(job(null), engine), "");
  }
});

test("la retouche garde le style motion", () => {
  const video = { title: "t", shape: "orb", beats: [{ id: "a", title: "A", text: "a", layout: "hero", bridge: "rise", actor: "rest", camera: "drift", seconds: 3 }], moments: [] };
  assert.match(revisePrompt(job(LM), { video, marks: [], open: ["a"], feedback: "plus court" }), /Énergie calme/);
  assert.match(revisePrompt(job(AQ), { video: { ...video, engine: 2 }, marks: [], open: ["a"], feedback: "plus court", engine: 2 }), /Énergie punchy/);
});

test("l'énergie donne le rythme d'un reel laissé sur Auto, jamais d'un rythme choisi", () => {
  assert.equal(withStylePace(job(LM)).motion.pace, "calm");
  assert.equal(withStylePace(job(AQ)).motion.pace, "fast");
  assert.equal(withStylePace(job(AQ, { pace: "calm" })).motion.pace, "calm");
  assert.equal(withStylePace(job({ energy: "normal" })).motion.pace, undefined);
  const plain = job(null);
  assert.equal(withStylePace(plain), plain);
});
