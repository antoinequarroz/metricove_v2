// « Demander à Claude de changer seulement ce passage » d'un montage face cam (METRI-10, worker 0.26.0).
// Antoine choisit un passage sur la timeline et écrit sa demande ; Claude ne revoit que les phrases de ce passage
// (garder, couper, remettre une autre prise, réordonner, mots coupés, mots clés, orthographe). Tout le reste du montage
// reste tel quel : les éléments posés sur la timeline (B-roll, zooms, temps forts, bruitages, textes) suivent leur
// phrase, ceux posés sur une phrase retirée sont enlevés, avec une note.
import { FILLER, timeline, toRush, toTimeline } from "./edl.mjs";
import { round } from "./util.mjs";

/** Au plus autant de prises non gardées montrées à Claude en plus de celles du passage. */
export const MAX_SPARES = 40;

const end = (tl) => (tl.length ? tl[tl.length - 1].start + tl[tl.length - 1].dur : 0);

/**
 * Le passage dans la liste des segments : du premier au dernier segment gardé qui touche [a, b] (secondes de la
 * timeline de l'éditeur), avec les prises coupées entre eux. `spares` : les autres prises non gardées (les plus proches
 * d'abord), que Claude peut remettre. null si aucune phrase gardée n'est dans le passage.
 */
export function passageWindow(edl, range) {
  const tl = timeline(edl);
  const total = end(tl);
  const a = Math.max(0, Number(range?.[0]) || 0), b = Math.min(total, Number.isFinite(Number(range?.[1])) ? Number(range[1]) : total);
  const hit = tl.filter((s) => s.start < b - 0.05 && s.start + s.dur > a + 0.05);
  if (!hit.length || !(b > a)) return null;
  const at = (id) => edl.segments.findIndex((s) => s.id === id);
  const lo = at(hit[0].id), hi = at(hit[hit.length - 1].id);
  const [from, to] = [Math.min(lo, hi), Math.max(lo, hi)];
  const ids = edl.segments.slice(from, to + 1).map((s) => s.id);
  const near = (i) => (i < from ? from - i : i - to);
  const spares = edl.segments
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => !s.kept && (i < from || i > to))
    .sort((x, y) => near(x.i) - near(y.i))
    .slice(0, MAX_SPARES)
    .map(({ s }) => s.id);
  const keptIdx = tl.map((s) => at(s.id));
  const before = tl.filter((_, k) => keptIdx[k] < from).slice(-1)[0];
  const after = tl.filter((_, k) => keptIdx[k] > to)[0];
  return { range: [round(a), round(b)], from, to, ids, spares, before: before?.text || "", after: after?.text || "" };
}

const refs = (list, allowed) => {
  const m = new Map();
  for (const r of list || []) {
    if (!allowed.has(r?.id)) continue;
    const set = m.get(r.id) || new Set();
    for (const i of r.words || []) if (Number.isInteger(i)) set.add(i);
    m.set(r.id, set);
  }
  return m;
};

/**
 * Applique la réponse de Claude au passage. Renvoie { edl, changed, notes } ; `edl` est une copie, l'original ne
 * bouge pas. Les éléments de la timeline sont recalés (retime).
 */
export function applyPassage(edl, win, p) {
  const allowed = new Set([...win.ids, ...win.spares]);
  const byId = new Map(edl.segments.map((s) => [s.id, s]));
  const seen = new Set();
  const order = [];
  for (const o of p?.order || []) {
    if (!allowed.has(o?.id) || seen.has(o.id)) continue;
    seen.add(o.id);
    order.push(o);
  }
  const notes = [];
  if (!order.length) return { edl, changed: false, notes: ["Claude n'a rien proposé pour ce passage : rien n'a changé."] };
  const cuts = refs(p.cuts, seen), hls = refs(p.highlights, seen);
  const fix = new Map();
  for (const f of p.fixes || []) {
    const t = String(f?.text || "").trim();
    if (seen.has(f?.id) && Number.isInteger(f.word) && t && !/\s/.test(t) && t.length <= 40) (fix.get(f.id) || fix.set(f.id, new Map()).get(f.id)).set(f.word, t);
  }
  const redo = (o) => {
    const s = structuredClone(byId.get(o.id));
    if (!o.kept) return { ...s, kept: false, reason: String(o.reason || "coupé").slice(0, 80) };
    const fx = fix.get(s.id);
    const words = (s.words || []).map((w, i) => {
      const x = { ...w, ...(fx?.has(i) ? { w: fx.get(i) } : {}) };
      delete x.cut;
      delete x.hl;
      if (cuts.get(s.id)?.has(i) || FILLER.test(x.w)) x.cut = true;
      if (hls.get(s.id)?.has(i)) x.hl = true;
      return x;
    });
    // Une phrase n'est jamais vidée par les mots coupés.
    if (words.length && words.every((w) => w.cut)) words.forEach((w) => delete w.cut);
    const { reason: _r, ...rest } = s;
    void _r;
    return { ...rest, kept: true, words, ...(fx ? { text: words.map((w) => w.w).join(" ") } : {}) };
  };
  const placed = order.map(redo);
  const left = win.ids.filter((id) => !seen.has(id)).map((id) => {
    const s = structuredClone(byId.get(id));
    return s.kept ? { ...s, kept: false, reason: "non retenu" } : s;
  });
  const outside = (s, i) => (i < win.from || i > win.to) && !seen.has(s.id);
  const segments = [
    ...edl.segments.filter((s, i) => i < win.from && outside(s, i)),
    ...placed, ...left,
    ...edl.segments.filter((s, i) => i > win.to && outside(s, i)),
  ];
  if (!segments.some((s) => s.kept && s.out > s.in)) return { edl, changed: false, notes: ["Claude retirait toutes les phrases de la vidéo : rien n'a changé."] };
  const next = { ...structuredClone(edl), segments };
  if (JSON.stringify(next.segments) === JSON.stringify(edl.segments)) return { edl, changed: false, notes: ["Claude n'a rien changé à ce passage."] };
  notes.push(...retime(edl, next));
  if (p.notes) notes.unshift(String(p.notes).trim().slice(0, 600));
  return { edl: next, changed: true, notes };
}

/**
 * Recale les éléments posés sur la timeline (secondes de l'éditeur) de `old` sur les segments de `next` : un élément
 * suit sa phrase (par son temps de rush), un élément posé sur une phrase retirée est enlevé. Modifie `next`.
 */
export function retime(old, next) {
  const otl = timeline(old), ntl = timeline(next);
  const nById = new Map(ntl.map((s) => [s.id, s]));
  const total = end(ntl);
  const map = (t, isEnd = false) => {
    const s = otl.find((x) => (isEnd ? t > x.start + 1e-6 && t <= x.start + x.dur + 1e-6 : t >= x.start - 1e-6 && t < x.start + x.dur)) || (t >= end(otl) ? otl[otl.length - 1] : null);
    const n = s && nById.get(s.id);
    if (!n) return null;
    return round(Math.min(total, toTimeline(n, toRush(s, Math.min(t, s.start + s.dur)))));
  };
  let dropped = 0;
  const span = (list, a = "at", d = "dur", min = 0.3) => (list || []).flatMap((x) => {
    const s = map(x[a]);
    const e = map(x[a] + x[d], true);
    if (s === null || e === null || e - s < min) { dropped++; return []; }
    return [{ ...x, [a]: s, [d]: round(e - s) }];
  }).sort((x, y) => x[a] - y[a]);
  if (next.zooms) next.zooms = span(next.zooms);
  if (next.broll) next.broll = span(next.broll);
  if (next.stages) next.stages = span(next.stages);
  if (next.sfx) next.sfx = next.sfx.flatMap((x) => { const t = map(x.at); if (t === null) { dropped++; return []; } return [{ ...x, at: t }]; }).sort((x, y) => x.at - y.at);
  if (next.texts) {
    next.texts = next.texts.flatMap((x) => {
      const s = map(x.start), e = map(x.end, true);
      if (s === null || e === null || e - s < 0.3) { dropped++; return []; }
      return [{ ...x, start: s, end: e }];
    });
  }
  // L'accroche reste sur la première phrase gardée : sa durée suit cette phrase si elle a changé.
  if (next.title && otl[0]?.id !== ntl[0]?.id) next.title = { ...next.title, until: round(Math.min(2.8, ntl[0] ? ntl[0].dur + 0.3 : 2.5)) };
  return dropped ? [`${dropped} élément${dropped > 1 ? "s" : ""} posé${dropped > 1 ? "s" : ""} sur une phrase retirée (B-roll, zoom, temps fort, bruitage ou texte) ${dropped > 1 ? "ont" : "a"} été enlevé${dropped > 1 ? "s" : ""}.`] : [];
}

/** Les phrases du passage et les prises de réserve, pour le prompt : id | état | mots numérotés ([x] = coupé). */
export function passageLines(edl, win) {
  const byId = new Map(edl.segments.map((s) => [s.id, s]));
  const line = (s) => `${s.id} | ${s.kept ? "gardée" : `coupée (${s.reason || "—"})`} | ${(s.words || []).map((w, i) => `${i}:${w.w}${w.cut ? "[x]" : ""}${w.hl ? "*" : ""}`).join(" ") || s.text}`;
  return {
    passage: win.ids.map((id) => line(byId.get(id))).join("\n"),
    spares: win.spares.map((id) => line(byId.get(id))).join("\n"),
  };
}
