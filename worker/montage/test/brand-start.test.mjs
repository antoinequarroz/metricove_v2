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

test("documents donnés mais aucun ouvert (401) : la lecture s'arrête, même avec un site", async () => {
  const { readBrand } = await import("../lib/brand.mjs");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const workDir = mkdtempSync(join(tmpdir(), "lecture-"));
  let site = false;
  const api = { req: async () => ({ ok: false, status: 401 }) };
  const job = { id: "j-401", projectId: "prj-1", brand: { mode: "start", project: "PostMelo", url: "", files: [{ id: "3f2a9c1e-0b4d-4c7a-9e21-5d6f7a8b9c0d.pdf", name: "charte.pdf", type: "pdf" }], text: "PostMelo, 9 apps" } };
  await assert.rejects(readBrand(api, { workDir }, job, async () => { site = true; }), /Aucun des documents n'a pu être ouvert/);
  assert.ok(site, "il a bien commencé (étape récupération)");
});
