// Traitement d'une tâche réclamée : propose / preview / final / script / caption / cover / post / motion / brand / plan / asset (contrat docs/MONTAGE.md).
// Un reel animé (kind "motion") a ses propres actions motion (création ou retouche par Claude) et preview (retouche à la main).
import { existsSync, readdirSync, statSync, rmSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { ensureDir, assertSpace, themeFor, log, round, withJobSignal, jobSignal, withUsage } from "./util.mjs";
import { localRushes } from "./rushes.mjs";
import { transcribe, sentences } from "./transcribe.mjs";
import { proposeEdit, proposeBroll, proposePassage, writeScript, withModel } from "./claude.mjs";
import { applyPassage, passageLines, passageWindow } from "./passage.mjs";
import { renderEdl } from "./render.mjs";
import { makeStyle } from "./style.mjs";
import { STAGE_KINDS, STAGE_ANIMS, BUILTIN_SFX } from "./stage.mjs";
import { timeline, toRush, toTimeline, FILLER, captionsOf, audioOf } from "./edl.mjs";
import { listTracks } from "./audio.mjs";
import { brollScope, listBroll, resolveBroll } from "./broll.mjs";
import { writeCaption } from "./caption.mjs";
import { makeCover } from "./cover.mjs";
import { withFont } from "./fonts.mjs";
import { writePost } from "./post.mjs";
import { readBrand } from "./brand.mjs";
import { planContent } from "./plan.mjs";
import { planMonth } from "./month.mjs";
import { cleanMotion, makeMotion, renderPlan } from "./motion.mjs";
import { reviseMotion, writeReelMarks } from "./motion-revise.mjs";
import { directMotion } from "./motion-direct.mjs";
import { cancelled, handleVideo, isVideoJob } from "./reel/index.mjs";
import { makeAssets } from "./asset.mjs";
import { referenceImages } from "./voice.mjs";

/** Passages de reels vidéo commencés par ce processus (suffixe du dossier de travail). */
let runs = 0;
/** Le dossier d'un passage vidéo : <id>-r<suffixe> (un id de Metricove est un UUID, sans « -r » suivi de lettres). */
const RUN_DIR = /-r[0-9a-z]+$/;
/** Les dossiers des passages vidéo en cours : retirés aussi quand le worker sort sur un signal (onSignal → process.exit). */
const live = new Set();
process.on("exit", () => { for (const d of live) { try { rmSync(d, { recursive: true, force: true }); } catch { /* repris au démarrage suivant */ } } });

/**
 * Au démarrage, verrou pris (aucun autre worker vivant) : les dossiers de passages vidéo laissés par un arrêt brutal
 * (kill -9, plantage, coupure) ou par un rendu encore en route à la sortie. Ils gardent la vidéo de travail de
 * HyperFrames (des centaines de Mo pour 40 s) et ne servent plus à rien : un passage interrompu est refait de zéro.
 */
export function sweepRuns(cfg) {
  const root = join(cfg.workDir, "taches");
  let n = 0;
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    if (!RUN_DIR.test(name)) continue;
    try { rmSync(join(root, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); n++; }
    catch (e) { log(`dossier de travail non supprimé (${e.code || e.message}) : ${join(root, name)}`); }
  }
  if (n) log(`${n} dossier(s) de travail laissé(s) par un passage interrompu, supprimé(s) (${root})`);
  return n;
}

/** Toutes les 10 s, la tâche est relue : annulée, supprimée ou reprise ailleurs, son travail s'arrête. */
export const WATCH_MS = 10_000;

/**
 * Veille d'une tâche (METRI-12) : annulée depuis la page (plus d'action), supprimée (404) ou reprise par une autre
 * réclamation (run.startedAt changé), elle déclenche le signal. Les appels à Claude le lisent (withJobSignal) et le
 * processus claude est tué ; les écritures vers Metricove qui suivent sont coupées (guardApi).
 * Pas pour un reel (kind "motion") : le reel vidéo a sa propre veille (reel/index.mjs), le reel à scènes son contrôle entre étapes.
 */
export function watchJob(api, job, everyMs = WATCH_MS) {
  const controller = new AbortController();
  const signal = controller.signal;
  const run = job.run?.startedAt;
  const stop = (why) => { if (!signal.aborted) { log(`[${job.id.slice(0, 8)}] ${why} : arrêt de Claude`); controller.abort(cancelled(why)); } };
  let busy = false, warned = false;
  const timer = setInterval(async () => {
    if (busy || signal.aborted) return;
    busy = true;
    try {
      const now = await api.job(job.id, { signal });
      if (!now) stop("demande supprimée depuis la page");
      else if (!now.action) stop("demande annulée depuis la page");
      else if (run && now.run?.startedAt && now.run.startedAt !== run) stop("demande reprise par un autre worker");
    } catch (e) {
      if (!signal.aborted && !warned) { warned = true; log(`[${job.id.slice(0, 8)}] veille de la tâche impossible (${e.message}) : on continue`); }
    } finally { busy = false; }
  }, everyMs);
  timer.unref?.();
  return { signal, stop, done: () => clearInterval(timer) };
}

/** L'API vue par une tâche veillée : après l'annulation, plus aucune écriture ne part (ni étape, ni résultat, ni échec). */
export function guardApi(api, signal) {
  const g = Object.create(api);
  g.req = (method, path, o = {}) => {
    if (signal.aborted && method !== "GET") return Promise.reject(signal.reason);
    return api.req.call(g, method, path, o);
  };
  return g;
}

/** Une tâche, avec le modèle Claude et la puissance qu'elle demande (job.model, posé par Metricove depuis la vidéo ou Réglages). */
export async function handle(api, cfg, claimed, { watchMs } = {}) {
  const j = claimed?.job;
  if (j?.model || j?.effort) log(`[${j.id.slice(0, 8)}] Claude : ${[j.model && `modèle ${j.model}`, j.effort && `puissance ${j.effort}`].filter(Boolean).join(", ")}`);
  // Un reel (kind "motion") garde ses propres règles : le reel vidéo a sa veille, le reel à scènes s'arrête sur un 404 entre deux étapes.
  const watch = j && !api.dryRun && j.kind !== "motion" ? watchJob(api, j, watchMs) : null;
  const jobApi = watch ? guardApi(api, watch.signal) : api;
  // What the job cost (METRI-70): Claude, voice-over, music, and the time the machine spent on it.
  const usage = {};
  const t0 = Date.now();
  try {
    return await withUsage(usage, () => withModel(j?.model, () => withJobSignal(watch?.signal, () => handleJob(jobApi, cfg, claimed)), j?.effort));
  } finally {
    watch?.done();
    if (j && !api.dryRun) await sendUsage(api, j.id, { ...usage, computeS: Math.round((Date.now() - t0) / 1000) });
  }
}

/** Sent after the result (even after a cancel: the work was done all the same). A site before METRI-70 ignores it. */
async function sendUsage(api, id, usage) {
  try {
    await api.patch(id, { usage });
  } catch (e) {
    // The job may be gone (deleted from the page): nothing to count it on.
    if (e?.status !== 404) log(`[${id.slice(0, 8)}] coût non envoyé : ${e.message}`);
  }
}

async function handleJob(api, cfg, { job, action, rushes = [], media }) {
  // Un reel vidéo travaille dans un dossier à lui par passage (<id>-r<suffixe>) : un passage abandonné (arrêté, repris
  // ailleurs, plafond atteint) qui finit seul ne peut ni écrire dans le dossier du passage suivant ni le supprimer.
  const video = job.kind === "motion" && isVideoJob(job);
  const dir = ensureDir(join(cfg.workDir, "taches", video ? `${job.id}-r${Date.now().toString(36)}${(++runs).toString(36)}` : job.id));
  if (video) live.add(dir);
  // Metricove redonne une tâche sans nouvelles depuis 15 min : on renvoie la dernière étape chaque minute.
  let last = { s: "Démarrage…", p: 0 };
  const step = (s, p) => { last = { s, p }; log(`[${job.id.slice(0, 8)}] ${s}`); return api.step(job.id, s, p); };
  const beat = setInterval(() => api.step(job.id, last.s, last.p), 60_000);
  try {
    if (action === "script") {
      await step("Écriture du texte du prompteur…", 0.3);
      const script = await writeScript(cfg, job, dir);
      await api.patch(job.id, { script, status: "done" });
      return;
    }
    if (action === "caption") {
      const t0 = Date.now();
      const { caption, youtubeTitle } = await writeCaption(api, cfg, { job, media }, step);
      await api.patch(job.id, { status: "done", caption, ...(youtubeTitle ? { youtubeTitle } : {}) });
      log(`[${job.id.slice(0, 8)}] description envoyée (${caption.length} car., ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "post") {
      const post = await writePost(api, cfg, job, step);
      await api.patch(job.id, { status: "done", post });
      log(`[${job.id.slice(0, 8)}] post envoyé (${post.slides.length} visuel(s), ${post.caption.length} car.)`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "brand") {
      const brand = await readBrand(api, cfg, job, step);
      await api.patch(job.id, { status: "done", brand });
      log(`[${job.id.slice(0, 8)}] ${{ charte: "charte", start: "document de démarrage" }[job.brand?.mode] ?? "stratégie"} lu(e) et envoyé(e)`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "month") {
      const month = await planMonth(cfg, job, step, dir);
      await api.patch(job.id, { status: "done", month });
      log(`[${job.id.slice(0, 8)}] plan du mois envoyé (${month.themes?.length ?? 0} thème(s))`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "plan") {
      const plan = await planContent(cfg, job, step, dir);
      await api.patch(job.id, { status: "done", plan });
      log(`[${job.id.slice(0, 8)}] plan de contenu envoyé (${plan.items?.length ?? 0} post(s))`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "style") {
      const style = await makeStyle(api, cfg, job, step, dir);
      await api.patch(job.id, { status: "done", style });
      log(`[${job.id.slice(0, 8)}] style : ${style.rules ? `${style.rules.length} règle(s) proposée(s)` : "nouveau style écrit"}`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (action === "asset") {
      const result = await makeAssets(api, cfg, job, step, dir);
      await api.patch(job.id, { status: "done", asset: { result } });
      log(`[${job.id.slice(0, 8)}] ${result.length} ${job.asset?.kind === "sfx" ? "bruitage(s)" : "illustration(s)"} dans la bibliothèque`);
      rmSync(dir, { recursive: true, force: true });
      return;
    }
    if (video) {
      // Reel vidéo continu (worker 0.15.0) : sa propre progression (battement de 15 s) remplace celui de 60 s.
      clearInterval(beat);
      assertSpace(cfg);
      await handleVideo(api, cfg, job, action, dir);
      return;
    }
    if (job.kind === "motion") {
      assertSpace(cfg);
      // « Annuler le reel » supprime la tâche : on s'arrête à l'étape suivante au lieu d'envoyer une vidéo dont personne ne veut.
      const alive = async () => api.dryRun || (await api.req("GET", `/api/montage/jobs/${job.id}`, { raw: true })).status !== 404;
      const guarded = async (s, p) => { if (!(await alive())) throw new Error("reel annulé"); return step(s, p); };
      const versions = job.versions || [];
      // Le plan d'une version, avec le logo du projet (jamais gardé dans la tâche : il arrive avec elle).
      const planOf = (v) => cleanMotion({ ...v.reel, look: { ...v.reel.look, logo: v.reel.logo === false ? "" : job.motion?.look?.logo } });
      try {
        if (action === "preview") {
          // Version retouchée à la main dans l'écran de montage : le plan est rendu tel quel, sans Claude.
          const v = versions[versions.length - 1];
          if (!v?.reel) throw new Error("Version du reel introuvable.");
          const r = await renderPlan(cfg, planOf(v), dir, guarded);
          await guarded("Envoi de l'aperçu…", 0.92);
          const upload = await api.upload(r.video, `reel-${job.id}-v${v.n}.mp4`);
          await api.setPreview(job.id, v.n, upload, undefined, { reel: r.plan, notes: r.notes.join("\n") });
          log(`[${job.id.slice(0, 8)}] aperçu du reel envoyé (version ${v.n}, ${r.duration.toFixed(1)} s)`);
          return;
        }
        if (action !== "motion") throw new Error(`Action inconnue pour un reel : ${action}`);
        const from = versions.find((v) => v.n === job.base && v.reel) || [...versions].reverse().find((v) => v.reel);
        let r;
        if (from) {
          // Retouche demandée dans l'écran de montage : Claude ne modifie que le passage visé.
          await guarded("Claude prépare la retouche…", 0.04);
          const rev = await reviseMotion(cfg, planOf(from), { feedback: job.feedback, marks: writeReelMarks(job, dir), range: job.range }, dir);
          r = await renderPlan(cfg, rev.plan, dir, guarded, rev.notes, rev.fresh);
        } else {
          r = await makeMotion(cfg, job, dir, guarded, directMotion);
        }
        await guarded("Envoi vers l'écran de montage…", 0.92);
        const upload = await api.upload(r.video, `${slug(job.title)}.mp4`);
        try {
          await api.addVersion(job.id, { reel: r.plan, notes: r.notes.join("\n"), upload });
        } catch (e) {
          // Un serveur qui ne connaît pas encore l'écran de montage du reel : la vidéo part dans la bibliothèque, comme avant.
          if (from || !/→ 400/.test(String(e.message))) throw e;
          const again = await api.upload(r.video, `${slug(job.title)}.mp4`);
          await api.final(job.id, again, job.title, r.notes.join("\n"));
        }
        log(`[${job.id.slice(0, 8)}] reel animé envoyé (${r.duration.toFixed(1)} s)`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      return;
    }
    if (action === "cover") {
      await makeCover(api, cfg, { job, media }, step);
      await api.patch(job.id, { status: "done" });
      return;
    }
    assertSpace(cfg);
    const theme = await withFont(cfg, themeFor(cfg, job));
    await step("Récupération des rushes…", 0.02);
    // Dans le cloud (METRI-71), les rushes sont empruntés le temps de la tâche : dans son dossier, retirés à la fin.
    const rushPaths = await localRushes(api, cfg, rushes.filter((r) => job.rushIds.includes(r.id)), api.cloud ? { into: join(dir, "rushes") } : {});

    if (action === "propose") {
      const cands = [];
      for (const [i, id] of job.rushIds.entries()) {
        await step(`Transcription ${i + 1}/${job.rushIds.length}…`, 0.05 + 0.25 * (i / job.rushIds.length));
        const words = await transcribe(cfg, rushPaths[id], statSync(rushPaths[id]));
        for (const s of sentences(id, words)) cands.push({ ...s, id: `p${cands.length + 1}`, rushName: basename(rushPaths[id]) });
      }
      if (!cands.length) throw new Error("Aucune parole détectée dans les rushes.");
      await step("Claude prépare le montage…", 0.35);
      const last = job.versions?.[job.versions.length - 1];
      const previous = last && {
        n: last.n,
        kept: last.edl.segments.filter((s) => s.kept).map((s) => cands.find((c) => c.rush === s.rush && Math.abs(c.in - s.in) < 0.3)?.id).filter(Boolean),
        title: last.edl.title?.text, endCard: last.edl.endCard?.text,
      };
      // Réglages choisis par Antoine sur la dernière version : on les garde.
      const settings = last ? { captions: last.edl.captions, audio: last.edl.audio, exports: last.edl.exports, crop: last.edl.crop, brollAuto: last.edl.brollAuto, stageAuto: last.edl.stageAuto } : {};
      const captions = captionsOf(settings, job.style);
      const audio = audioOf(settings);
      const tracks = audio.music.on && !audio.music.track ? listTracks(cfg) : [];
      const marks = writeMarks(job, cands, dir);
      const brollAuto = settings.brollAuto !== false;
      const brollOk = brollAuto ? await brollFor(api, job) : undefined;
      const mineBroll = brollAuto ? listBroll(cfg, brollOk) : [];
      const stage = settings.stageAuto !== false ? stageChoices(job) : null;
      // Images d'inspiration du style (images clés d'un créateur copié, captures choisies par Antoine) : Claude les regarde.
      const insp = await referenceImages(api, job, join(dir, "inspiration"));
      const p = await proposeEdit(cfg, { job, cands, previous, marks, captions, tracks, broll: brollAuto ? mineBroll : null, stage, inspiration: insp.files.map((f) => join("inspiration", basename(f))), cwd: dir }).finally(insp.clean);
      const edl = buildEdl(job, cands, p, { settings, captions, tracks, stage, mine: mineBroll });
      // Les textes posés à la main restent d'une proposition à l'autre.
      if (last?.edl.texts?.length) edl.texts = last.edl.texts;
      const bnotes = [];
      if (edl.broll?.length) {
        await step("Recherche du B-roll…", 0.45);
        const b = await resolveBroll(cfg, edl.broll, edl.format, brollOk);
        edl.broll = b.broll; bnotes.push(...b.notes);
      }
      await step("Rendu de l'aperçu…", 0.5);
      const r = await renderEdl(cfg, { edl, rushPaths, theme, quality: "preview", style: job.style, dir: join(dir, "apercu"), onStep: (s, x) => step(s, 0.5 + 0.45 * x) });
      const upload = await api.upload(r.video, `apercu-${job.id}.mp4`);
      const notes = [p.notes, ...bnotes, ...r.notes].filter(Boolean).join("\n");
      await api.addVersion(job.id, { edl, notes, upload });
      log(`[${job.id.slice(0, 8)}] proposition envoyée (${timeline(edl).length} phrases, ${r.duration.toFixed(1)} s)`);
      return;
    }

    if (action === "preview") {
      const v = job.versions[job.versions.length - 1];
      await withBroll(cfg, v.edl, step);
      const r = await renderEdl(cfg, { edl: v.edl, rushPaths, theme, quality: "preview", style: job.style, dir: join(dir, "apercu"), onStep: step });
      const upload = await api.upload(r.video, `apercu-${job.id}-v${v.n}.mp4`);
      await api.setPreview(job.id, v.n, upload, v.edl.broll);
      return;
    }

    if (action === "broll") {
      // « Claude, propose du B-roll ici » : seuls les plans du passage changent, puis un aperçu de la dernière version.
      const v = job.versions[job.versions.length - 1];
      const edl = v.edl;
      const tl = timeline(edl);
      const total = tl.length ? tl[tl.length - 1].start + tl[tl.length - 1].dur : 0;
      const a = Math.max(0, Number(job.brollAsk?.range?.[0]) || 0), b = Math.min(total, Number(job.brollAsk?.range?.[1]) || total);
      const notes = [];
      if (b - a >= 0.8) {
        await step("Claude choisit le B-roll du passage…", 0.05);
        const words = [];
        for (const s of tl) for (const w of s.words || []) {
          if (w.cut || w.t1 <= s.in || w.t0 >= s.out) continue;
          const t = toTimeline(s, Math.max(w.t0, s.in));
          if (t >= a - 0.05 && t < b) words.push({ t, w: w.w });
        }
        try {
          const mine = listBroll(cfg, await brollFor(api, job));
          const p = await proposeBroll(cfg, { job, range: [a, b], words, mine, note: job.brollAsk?.note, cwd: dir });
          const shots = [];
          for (const x of (p.shots || []).slice(0, 3)) {
            const at = round(Math.max(a, Number(x.at) || a));
            const dur = round(Math.min(4, Math.max(1.2, Number(x.dur) || 2), b - at));
            if (dur < 0.8 || !String(x.query || "").trim() || shots.some((o) => at < o.at + o.dur && o.at < at + dur)) continue;
            const file = x.file && mine.includes(x.file) ? x.file : null;
            shots.push({ at, dur, query: String(x.query).trim().slice(0, 80), mode: x.mode === "pip" ? "pip" : "full", ...(file ? { source: "mine", ref: file } : {}) });
          }
          if (shots.length) {
            edl.broll = [...(edl.broll || []).filter((s) => s.at + s.dur <= a || s.at >= b), ...shots].sort((x, y) => x.at - y.at).slice(0, 30);
            if (p.notes) notes.push(String(p.notes).trim());
          } else notes.push("Claude n'a pas trouvé de plan qui colle à ce passage : rien n'a changé.");
        } catch (e) {
          notes.push(`Claude n'a pas pu proposer de B-roll (${e.message.slice(0, 200)}) : rien n'a changé dans ce passage.`);
        }
      }
      notes.push(...await withBroll(cfg, edl, step));
      const r = await renderEdl(cfg, { edl, rushPaths, theme, quality: "preview", style: job.style, dir: join(dir, "apercu"), onStep: (s, x) => step(s, 0.2 + 0.75 * x) });
      const upload = await api.upload(r.video, `apercu-${job.id}-v${v.n}.mp4`);
      await api.setPreview(job.id, v.n, upload, edl.broll || [], { notes: notes.filter(Boolean).join("\n") });
      return;
    }

    if (action === "passage") {
      // « Claude, change seulement ce passage » (METRI-10) : une nouvelle version où seules les phrases du passage ont
      // changé ; si Claude échoue ou ne change rien, l'aperçu de la dernière version revient avec une note.
      const v = job.versions[job.versions.length - 1];
      const notes = [];
      let next = null;
      const win = passageWindow(v.edl, job.passageAsk?.range);
      if (!win) notes.push("Aucune phrase gardée dans ce passage : rien n'a changé.");
      else {
        await step("Claude retouche le passage…", 0.05);
        try {
          const p = await proposePassage(cfg, { job, win, lines: passageLines(v.edl, win), note: job.passageAsk?.note, cwd: dir });
          const r = applyPassage(v.edl, win, p);
          if (r.changed) next = r.edl;
          notes.push(...r.notes);
        } catch (e) {
          if (e?.cancelled || e?.code === "ABORT") throw e;
          notes.push(`Claude n'a pas pu retoucher ce passage (${e.message.slice(0, 200)}) : rien n'a changé.`);
        }
      }
      const edl = next || v.edl;
      notes.push(...await withBroll(cfg, edl, step));
      const r = await renderEdl(cfg, { edl, rushPaths, theme, quality: "preview", style: job.style, dir: join(dir, "apercu"), onStep: (s, x) => step(s, 0.2 + 0.75 * x) });
      const text = [...notes, ...r.notes].filter(Boolean).join("\n");
      if (next) {
        const upload = await api.upload(r.video, `apercu-${job.id}-passage.mp4`);
        await api.addVersion(job.id, { edl: next, notes: text, upload });
        log(`[${job.id.slice(0, 8)}] passage retouché envoyé (${r.duration.toFixed(1)} s)`);
      } else {
        const upload = await api.upload(r.video, `apercu-${job.id}-v${v.n}.mp4`);
        await api.setPreview(job.id, v.n, upload, edl.broll || [], { notes: text });
      }
      return;
    }

    if (action === "final") {
      const v = job.versions.find((x) => x.n === job.approved);
      if (!v) throw new Error(`Version validée introuvable (${job.approved}).`);
      await withBroll(cfg, v.edl, step);
      assertSpace(cfg, cfg.minFreeGb + 1);
      const exports = [...new Set(v.edl.exports || [])].filter((f) => f !== v.edl.format);
      const share = 0.8 / (1 + exports.length);
      const r = await renderEdl(cfg, { edl: v.edl, rushPaths, theme, quality: "final", style: job.style, dir: join(dir, "final"), onStep: (s, x) => step(s, 0.05 + share * x) });
      await step("Envoi vers la bibliothèque…", 0.05 + share);
      const upload = await api.upload(r.video, `${slug(job.title)}.mp4`);
      const res = await api.final(job.id, upload, job.title);
      rmSync(join(dir, "apercu"), { recursive: true, force: true });
      log(`[${job.id.slice(0, 8)}] vidéo finale envoyée : ${r.video}`);
      // Formats en plus : même montage recadré, chacun entre dans la bibliothèque comme sa propre vidéo.
      for (const [k, fmt] of exports.entries()) {
        assertSpace(cfg, cfg.minFreeGb + 0.5);
        const at = 0.05 + share * (k + 1);
        const fdir = join(dir, `final-${fmt.replace(":", "x")}`);
        try {
          // Les limites de blocs posées à la main valent pour la largeur de ligne du format principal : ailleurs, coupe automatique.
          const width = (f) => theme.captionsMaxChars?.[f] || 18; // comme hf.mjs
          const segments = width(fmt) === width(v.edl.format) ? v.edl.segments : v.edl.segments.map((s) => ({ ...s, words: s.words?.map(({ brk, glue, ...w }) => w) }));
          const e = await renderEdl(cfg, { edl: { ...v.edl, format: fmt, segments }, rushPaths, theme, quality: "final", style: job.style, dir: fdir, onStep: (s, x) => step(`${fmt} · ${s}`, at + share * x) });
          const up = await api.upload(e.video, `${slug(job.title)}-${fmt.replace(":", "x")}.mp4`);
          await api.addMedia(up, `${job.title} (${fmt})`);
          log(`[${job.id.slice(0, 8)}] format ${fmt} envoyé`);
        } catch (e) { log(`[${job.id.slice(0, 8)}] format ${fmt} non rendu :`, e.message); }
        finally { rmSync(fdir, { recursive: true, force: true }); }
      }
      // Couverture du feed faite avec le montage (même travail que l'action « cover »).
      const media = res?.media;
      if (media?.id) {
        try {
          await makeCover(api, cfg, { job: { ...job, cover: { mediaId: media.id, project: job.projectName || job.projectId } }, media: { ...media, title: media.title || job.title, duration: r.duration }, localVideo: r.video },
            async (s) => log(`[${job.id.slice(0, 8)}] couverture : ${s}`));
        } catch (e) { log(`[${job.id.slice(0, 8)}] couverture non faite :`, e.message); }
      }
      return;
    }
    throw new Error(`Action inconnue : ${action}`);
  } catch (e) {
    // Une annulation venue de la page (tâche supprimée, arrêtée ou reprise ailleurs) n'envoie pas d'échec.
    // Une annulation : la raison du signal, même quand l'erreur levée est celle d'un processus tué ou d'une écriture coupée.
    const stopped = e?.cancelled ? e : jobSignal()?.aborted ? jobSignal().reason : null;
    if (stopped) { log(`[${job.id.slice(0, 8)}] ${stopped.message} : arrêt sans rien envoyer`); return; }
    log(`[${job.id.slice(0, 8)}] échec :`, e.message);
    // Un reel vidéo porte l'identité de son passage : l'échec d'un passage déjà terminé est refusé (409) par Metricove.
    const run = video && job.run?.startedAt !== undefined ? job.run.startedAt : undefined;
    await api.fail(job.id, e.message, run).catch(() => {});
  } finally {
    clearInterval(beat);
    // Le dossier d'un passage vidéo qui n'a pas atteint handleVideo (disque plein…) ; handleVideo retire le sien lui-même.
    if (video) { live.delete(dir); rmSync(dir, { recursive: true, force: true }); }
    // Les rushes empruntés par le cloud (METRI-71) : le serveur garde les siens, la machine n'en garde aucun.
    if (api.cloud && !video) rmSync(join(dir, "rushes"), { recursive: true, force: true });
  }
}

/** Le filtre des plans B-roll pour le projet de la tâche (brollScope) ; sans la liste des projets, tous les plans. */
async function brollFor(api, job) {
  if (!job.projectId || api.dryRun) return undefined;
  try {
    const r = await api.req("GET", "/api/projects");
    return brollScope(Array.isArray(r?.projects) ? r.projects : [], job.projectId);
  } catch (e) {
    log(`[${job.id.slice(0, 8)}] projets illisibles (${e.message}) : tous les plans B-roll sont proposés`);
    return undefined;
  }
}

/** Plans de B-roll sans source (ajoutés ou changés à la main) : cherchés avant le rendu. */
async function withBroll(cfg, edl, step) {
  if (!edl.broll?.some((s) => !s.source || !s.thumb)) return [];
  await step("Recherche du B-roll…", 0.1);
  const b = await resolveBroll(cfg, edl.broll, edl.format);
  edl.broll = b.broll;
  for (const n of b.notes) log("note :", n);
  return b.notes;
}

/** Écrit les images des notes dessinées dans le dossier de travail (mark-<id>.jpg) et situe chaque note dans les phrases. */
function writeMarks(job, cands, dir) {
  return (job.marks || []).slice(0, 8).map((m) => {
    let file;
    const data = String(m.image || "").match(/^data:image\/(?:jpeg|jpg|png);base64,(.+)$/);
    if (data) {
      file = join(dir, `mark-${String(m.id).replace(/[^\w-]/g, "").slice(0, 40) || "note"}.jpg`);
      writeFileSync(file, Buffer.from(data[1], "base64"));
    }
    const v = job.versions?.find((x) => x.n === m.version);
    const seg = v && timeline(v.edl).find((s) => m.t < s.start + s.dur) ;
    const rt = seg ? toRush(seg, m.t) : null;
    const c = seg && cands.find((x) => x.rush === seg.rush && rt >= x.in - 0.1 && rt <= x.out + 0.1);
    return { file, t: Number(m.t) || 0, version: m.version, text: m.text, phrase: c?.id, said: seg?.text };
  });
}

/** Transforme la réponse de Claude en EDL du contrat (temps des segments et des mots dans le rush). */
/** Ce que Claude peut poser dans les temps forts : illustrations et bruitages du style (id de la bibliothèque), sinon les sons du Mac. */
export function stageChoices(job) {
  const idOf = (x) => x.id || /\/api\/library\/([\w-]+)\/file/.exec(x.url || "")?.[1];
  const list = (l) => (l || []).map((x) => ({ id: idOf(x), name: String(x.name || "").slice(0, 80), tags: (x.tags || []).slice(0, 6) })).filter((x) => x.id && x.name);
  return { illustrations: list(job.assets?.illustrations).slice(0, 40), sfx: list(job.assets?.sfx).slice(0, 40), builtin: BUILTIN_SFX };
}

export function buildEdl(job, cands, p, { settings = {}, captions = {}, tracks = [], stage = null, mine = null } = {}) {
  const byId = Object.fromEntries(cands.map((c) => [c.id, c]));
  const refs = (list) => {
    const m = {};
    for (const r of list || []) for (const i of r.words || []) (m[r.id] ||= new Set()).add(i);
    return m;
  };
  const cuts = refs(p.cuts), hls = refs(p.highlights);
  // Noms propres mal transcrits, corrigés par Claude : un seul mot, jamais une phrase réécrite.
  const fix = {};
  for (const f of p.fixes || []) {
    const t = String(f.text || "").trim();
    if (t && !/\s/.test(t) && t.length <= 40) (fix[f.id] ||= {})[f.word] = t;
  }
  const emo = {};
  if (captions.on !== false && captions.emoji) for (const e of p.emojis || []) if (e.emoji) (emo[e.id] ||= {})[e.word] = String(e.emoji).slice(0, 8);
  const wordsOf = (c) => {
    const ws = c.words.map((w, i) => ({
      ...w,
      ...(fix[c.id]?.[i] ? { w: fix[c.id][i] } : {}),
      ...(cuts[c.id]?.has(i) || FILLER.test(w.w) ? { cut: true } : {}),
      ...(hls[c.id]?.has(i) ? { hl: true } : {}),
      ...(emo[c.id]?.[i] ? { emoji: emo[c.id][i] } : {}),
    }));
    if (ws.every((w) => w.cut)) ws.forEach((w) => delete w.cut); // une phrase n'est jamais vidée par les mots coupés
    return ws;
  };
  const textOf = (c) => (fix[c.id] ? c.words.map((w, i) => fix[c.id][i] || w.w).join(" ") : c.text);
  const seen = new Set();
  const segments = [];
  for (const o of p.order || []) {
    const c = byId[o.id];
    if (!c || seen.has(o.id)) continue;
    seen.add(o.id);
    segments.push({ id: c.id, rush: c.rush, in: c.in, out: c.out, text: textOf(c), kept: !!o.kept, ...(o.kept ? {} : { reason: o.reason || "coupé" }), words: wordsOf(c) });
  }
  for (const c of cands) if (!seen.has(c.id)) segments.push({ id: c.id, rush: c.rush, in: c.in, out: c.out, text: textOf(c), kept: false, reason: "non retenu", words: wordsOf(c) });
  const hooks = [...new Set([p.title?.text, ...(p.hooks || [])].map((h) => String(h || "").trim()).filter(Boolean))].slice(0, 3);
  const titleText = p.title === null ? "" : p.title?.text?.trim() || hooks[0] || "";
  const edl = {
    format: job.brief?.format || "9:16", segments,
    title: titleText ? { text: titleText, until: 0 } : null,
    endCard: p.endCard?.text ? { text: p.endCard.text } : null,
    crop: settings.crop || "face", zooms: [],
    ...(hooks.length ? { hooks } : {}),
    ...(settings.captions ? { captions: settings.captions } : {}),
    ...(settings.audio ? { audio: structuredClone(settings.audio) } : {}),
    ...(settings.exports?.length ? { exports: settings.exports } : {}),
  };
  if (edl.audio?.music?.on && !edl.audio.music.track && tracks.includes(p.music)) edl.audio.music.track = p.music;
  if (settings.brollAuto === false) edl.brollAuto = false;
  const tl = timeline(edl);
  // B-roll : du mot choisi par Claude au temps de la timeline (1,5 à 3 s, sans chevauchement, hors accroche).
  if (settings.brollAuto !== false) {
    const total = tl.length ? tl[tl.length - 1].start + tl[tl.length - 1].dur : 0;
    const shots = [];
    for (const x of p.broll || []) {
      const s = tl.find((y) => y.id === x.id);
      const w = s?.words?.[x.word];
      if (!s || !w || !String(x.query || "").trim()) continue;
      const at = round(toTimeline(s, w.t0));
      const dur = round(Math.min(3, Math.max(1.5, Number(x.dur) || 2), total - at));
      if (dur < 1 || shots.some((o) => at < o.at + o.dur && o.at < at + dur)) continue;
      shots.push({ at, dur, query: String(x.query).trim().slice(0, 80), mode: x.mode === "pip" ? "pip" : "full", ...(x.file && (!mine || mine.includes(String(x.file))) ? { source: "mine", ref: String(x.file) } : {}) });
    }
    edl.broll = shots.sort((a, b) => a.at - b.at).slice(0, 5);
  }
  if (edl.title) edl.title.until = round(Math.min(2.8, tl[0] ? tl[0].dur + 0.3 : 2.5));
  const maxZooms = Math.max(3, Math.ceil(tl.length / 2) + 1);
  for (const z of (p.zooms || []).slice(0, maxZooms)) {
    const s = tl.find((x) => x.id === z.id);
    if (s && s.dur > 0.4 && !edl.zooms.some((y) => y.at === s.start)) edl.zooms.push({ at: s.start, dur: s.dur, scale: round(Math.min(1.2, Math.max(1.04, z.scale || 1.1)), 2) });
  }
  edl.zooms.sort((a, b) => a.at - b.at);
  if (settings.stageAuto === false) edl.stageAuto = false;
  if (stage) Object.assign(edl, stagesOf(p, tl, edl, stage));
  return edl;
}

/**
 * Temps forts et bruitages de Claude : du mot choisi au temps de la timeline. Pas sur l'accroche, pas sur un B-roll,
 * jamais deux fois la même mise en page de suite ; bruitages à 2 s l'un de l'autre au moins.
 */
export function stagesOf(p, tl, edl, stage) {
  const total = tl.length ? tl[tl.length - 1].start + tl[tl.length - 1].dur : 0;
  const first = tl[0]?.id;
  const ill = Object.fromEntries(stage.illustrations.map((x) => [x.name.toLowerCase(), x.id]));
  const stages = [];
  for (const x of p.stages || []) {
    const s = tl.find((y) => y.id === x.id);
    const w = s?.words?.[x.word];
    if (!s || !w || s.id === first || !STAGE_KINDS.includes(x.kind) || !String(x.title || "").trim()) continue;
    const at = round(toTimeline(s, w.t0));
    const dur = round(Math.min(5, Math.max(2, Number(x.dur) || 3), total - 2 - at));
    if (dur < 1.5) continue;
    if (stages.some((o) => at < o.at + o.dur + 1 && o.at < at + dur + 1)) continue;
    if ((edl.broll || []).some((o) => at < o.at + o.dur && o.at < at + dur)) continue;
    const prev = stages[stages.length - 1];
    const kind = prev?.kind === x.kind ? STAGE_KINDS.find((k) => k !== x.kind && k !== stages[stages.length - 2]?.kind) : x.kind;
    const id = ill[String(x.illustration || "").trim().toLowerCase()];
    stages.push({
      at, dur, kind, title: String(x.title).trim().slice(0, 80),
      ...(String(x.body || "").trim() ? { body: String(x.body).trim().slice(0, 140) } : {}),
      ...(id ? { illustration: id } : {}),
      ...(STAGE_ANIMS.includes(x.anim) ? { anim: x.anim } : {}),
    });
    if (stages.length >= 6) break;
  }
  stages.sort((a, b) => a.at - b.at);
  stages.forEach((s, i) => { if (i && s.anim && s.anim === stages[i - 1].anim) delete s.anim; });
  const lib = Object.fromEntries(stage.sfx.map((x) => [x.name.toLowerCase(), x]));
  const sfx = [];
  for (const x of p.sfx || []) {
    const s = tl.find((y) => y.id === x.id);
    const w = s?.words?.[x.word];
    if (!s || !w) continue;
    const name = String(x.name || "").trim().toLowerCase();
    const hit = lib[name] || (!stage.sfx.length && stage.builtin.includes(name) ? { id: `builtin:${name}`, name } : null);
    if (!hit) continue;
    const at = round(Math.max(0, toTimeline(s, w.t0) - 0.08));
    if (sfx.some((o) => Math.abs(o.at - at) < 2)) continue;
    sfx.push({ at, sound: hit.id, name: hit.name, volume: 0.6 });
    if (sfx.length >= 6) break;
  }
  return { stages, sfx: sfx.sort((a, b) => a.at - b.at) };
}

const slug = (s) => (s || "video").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 60) || "video";
