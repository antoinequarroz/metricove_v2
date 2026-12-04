// Apps de la suite (menu à côté du logo) : node --test src/lib/suite.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { suiteApps } from "./suite.ts";

test("suite : les autres apps à leur adresse habituelle, sans Metricove ni Lamio", () => {
  const apps = suiteApps({}, "metricove");
  assert.ok(!apps.some((a) => a.slug === "metricove" || a.slug === "lamio"));
  assert.deepEqual(apps.find((a) => a.slug === "stickup"), { slug: "stickup", name: "StickUp", role: "Tableau blanc", url: "https://stickup.postmelo.ch" });
});

test("suite : <APP>_URL donne une autre adresse (origine seule), off masque l'app", () => {
  const apps = suiteApps({ STICKUP_URL: "https://tableau.example.ch/boards/", LAMIO_URL: "https://lamio.example.ch", TICKUP_URL: "off" }, "metricove");
  assert.equal(apps.find((a) => a.slug === "stickup")?.url, "https://tableau.example.ch");
  assert.equal(apps[0].slug, "lamio");
  assert.ok(!apps.some((a) => a.slug === "tickup"));
});

test("suite : adresse cassée laissée de côté, SUITE_APPS=off masque tout", () => {
  assert.ok(!suiteApps({ CAIRN_URL: "javascript:alert(1)" }, "metricove").some((a) => a.slug === "cairn"));
  assert.deepEqual(suiteApps({ SUITE_APPS: "off" }, "metricove"), []);
});
