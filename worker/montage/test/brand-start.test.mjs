// « Démarrer d'un document » (worker 0.32.0) : le schéma et la consigne du mode "start" de la lecture "brand".
import { test } from "node:test";
import assert from "node:assert/strict";
import { START_SCHEMA, startPrompt } from "../lib/brand.mjs";

test("le schéma demande tout ce que la page applique", () => {
  assert.deepEqual(START_SCHEMA.required, ["found", "charte", "strategy", "ideas", "tone", "video", "motion", "styles", "notes"]);
  assert.deepEqual(START_SCHEMA.properties.charte.properties.look.properties.font.enum, ["serif", "sans", "grotesque", "space"]);
  assert.deepEqual(START_SCHEMA.properties.styles.items.required, ["name", "accent", "brief"]);
  assert.deepEqual(START_SCHEMA.properties.video.properties.hook.enum, ["band", "text", "box"]);
});

test("la consigne porte le projet et les sources, et pas de logo sans site", () => {
  const p = startPrompt("PostMelo", "DOCUMENTS :\n- /tmp/document-1.pdf", null);
  assert.match(p, /« PostMelo »/);
  assert.match(p, /document-1\.pdf/);
  assert.match(p, /look\.logo : vide/);
  assert.match(p, /un élément par produit/);
  const withSite = startPrompt("PostMelo", "", { logos: [{ url: "https://postmelo.ch/logo.svg" }] });
  assert.match(withSite, /LOGOS POSSIBLES/);
});
