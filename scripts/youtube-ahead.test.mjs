// Envoi en avance à YouTube : les fonctions pures de src/lib/youtube-ahead.ts.
//   node --test scripts/youtube-ahead.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { aheadChange, canGoAhead, lastQuotaReset, waitsOnYoutube } from "../src/lib/youtube-ahead.ts";

const post = (over = {}) => ({ id: "p", status: "scheduled", accountIds: ["yt", "ig"], mediaId: "m", caption: "Bonjour", scheduledAt: "2026-12-29T17:00:00.000Z", origin: "manual", youtube: { title: "T", format: "short", privacy: "public" }, ...over });
const reset = (iso) => lastQuotaReset(new Date(iso)).toISOString();

test("le compteur de Google repart à minuit en Californie", () => {
  assert.equal(reset("2026-12-29T17:00:00Z"), "2026-12-29T08:00:00.000Z");
  assert.equal(reset("2026-12-29T07:59:59Z"), "2026-12-28T08:00:00.000Z");
  assert.equal(reset("2026-12-29T08:00:00Z"), "2026-12-29T08:00:00.000Z");
  assert.equal(reset("2026-07-14T16:00:00Z"), "2026-07-14T07:00:00.000Z");
});

test("les jours de changement d'heure en Californie", () => {
  assert.equal(reset("2027-03-14T17:00:00Z"), "2027-03-14T08:00:00.000Z");
  assert.equal(reset("2027-11-07T17:00:00Z"), "2027-11-07T07:00:00.000Z");
});

test("un post de 18 h part dès 9 h 05, pas avant, pas dans les 20 dernières minutes", () => {
  assert.equal(canGoAhead(post(), new Date("2026-12-29T08:04:00Z")), false);
  assert.equal(canGoAhead(post(), new Date("2026-12-29T08:05:00Z")), true);
  assert.equal(canGoAhead(post(), new Date("2026-12-29T16:30:00Z")), true);
  assert.equal(canGoAhead(post(), new Date("2026-12-29T16:45:00Z")), false);
});

test("un post de 8 h part la veille", () => {
  const p = post({ scheduledAt: "2026-12-30T07:00:00.000Z" });
  assert.equal(canGoAhead(p, new Date("2026-12-29T08:00:00Z")), false);
  assert.equal(canGoAhead(p, new Date("2026-12-29T09:00:00Z")), true);
});

test("ce qui ne part jamais en avance", () => {
  const now = new Date("2026-12-29T10:00:00Z");
  for (const over of [{ status: "draft" }, { status: "review" }, { status: "failed" }, { format: "story" }, { mediaId: undefined }, { mediaIds: ["a", "b"] }, { youtube: { title: "", format: "short", privacy: "unlisted" } }])
    assert.equal(canGoAhead(post(over), now), false, JSON.stringify(over));
});

test("ce qu'une modification demande à la vidéo déjà chez YouTube", () => {
  assert.equal(aheadChange(post(), post(), "yt"), "keep");
  assert.equal(aheadChange(post(), post({ accountIds: ["yt"] }), "yt"), "keep");
  assert.equal(aheadChange(post(), post({ scheduledAt: "2026-12-30T17:00:00.000Z" }), "yt"), "update");
  assert.equal(aheadChange(post(), post({ caption: "Autre" }), "yt"), "update");
  for (const next of [undefined, post({ status: "draft" }), post({ accountIds: ["ig"] }), post({ mediaId: "autre" }), post({ youtube: { title: "T", format: "short", privacy: "private" } })])
    assert.equal(aheadChange(post(), next, "yt"), "withdraw");
});

test("une vidéo attend tant que son heure n'est pas passée", () => {
  const r = { status: "published", externalId: "v", at: "", goesLiveAt: "2026-12-29T17:00:00.000Z" };
  assert.equal(waitsOnYoutube(r, new Date("2026-12-29T16:59:00Z")), true);
  assert.equal(waitsOnYoutube(r, new Date("2026-12-29T17:00:00Z")), false);
  assert.equal(waitsOnYoutube({ ...r, goesLiveAt: undefined }, new Date("2026-12-29T10:00:00Z")), false);
});
