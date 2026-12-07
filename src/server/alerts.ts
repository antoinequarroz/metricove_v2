import "server-only";
import { NETWORKS } from "@/lib/networks";
import type { Post } from "@/lib/types";
import { getPost, getSetting, listAccounts, listMembers, listPosts, listProjects, listSpaces, savePost, setSetting } from "./db";
import { MAIN_SPACE, runInSpace } from "./space";
import { weeklyIdeasOf } from "./weekly-ideas";
import { appUrl, mailLayout, mailReady, mailSettings, sendMail } from "./mailer";
import { cloudable, listJobs, workerStatus } from "./montage";
import { budgetsOf, costSummary } from "./costs";
import { fmtChf } from "@/lib/costs";

const ZONE = "Europe/Zurich";
/** The Mac may be away this long, with work waiting, before Antoine hears about it. */
const WORKER_GRACE_MS = 30 * 60_000;
/** Hour of the summary of the morning, Zurich time. */
const DIGEST_HOUR = 8;

const zurich = (d: Date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("fr-CH", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), time: `${parts.hour}:${parts.minute}` };
};
const when = (iso: string) => {
  const d = new Date(iso);
  return `${new Intl.DateTimeFormat("fr-CH", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" }).format(d)}, ${zurich(d).time}`;
};
const firstLine = (p: Post) => (p.caption.split("\n").find((l) => l.trim()) ?? (p.format === "story" ? "Story" : "Post sans texte")).slice(0, 90);
const accountLabel = (id: string) => {
  const a = listAccounts().find((x) => x.id === id);
  return a ? `${NETWORKS[a.network].label} @${a.handle}` : id;
};

/** Mails never break the scheduler: a failure is logged, and tried again at the next occasion. */
async function trySend(what: string, subject: string, mail: { html: string; text: string }) {
  try {
    await sendMail(subject, mail.html, mail.text);
    return true;
  } catch (e) {
    console.error(`[alertes] ${what} non envoyé :`, (e as Error).message);
    return false;
  }
}

/** A post failed for good (after its automatic retries): one mail, right away, with a way to open it. */
export async function alertFailure(post: Post) {
  const s = mailSettings();
  if (!s.alerts || !mailReady(s)) return;
  const failed = Object.entries(post.results ?? {}).filter(([, r]) => r.status === "failed");
  const lines = failed.length ? failed.map(([id, r]) => `${accountLabel(id)} : ${r.error ?? "erreur inconnue"}`) : [post.error ?? "Erreur inconnue"];
  const published = Object.entries(post.results ?? {}).filter(([, r]) => r.status === "published").map(([id]) => accountLabel(id));
  const open = `${appUrl()}/calendar?post=${encodeURIComponent(post.id)}`;
  const mail = mailLayout(
    "Une publication a échoué",
    [
      { lines: [`« ${firstLine(post)} »`, `Prévu ${when(post.scheduledAt)}${post.attempts && post.attempts > 1 ? `, ${post.attempts} essais` : ""}.`] },
      { heading: "Ce qui a échoué", lines },
      ...(published.length ? [{ heading: "Déjà publié", lines: published }] : []),
    ],
    [{ label: "Ouvrir et réessayer", href: open }],
  );
  if (await trySend("alerte d'échec", `Échec de publication : ${firstLine(post).slice(0, 60)}`, mail)) {
    const fresh = getPost(post.id);
    if (fresh) savePost({ ...fresh, alertedAt: new Date().toISOString() });
  }
}

type WorkerAlert = { alertedAt?: string };

/**
 * The Mac makes the videos. Gone for more than 30 minutes while work waits for it: one mail. Back: one more.
 * A Mac asleep with nothing to do says nothing.
 */
export async function watchWorker(now = new Date()) {
  const s = mailSettings();
  if (!s.alerts || !mailReady(s)) return;
  const state = getSetting<WorkerAlert>("alerts:worker") ?? {};
  const w = workerStatus();
  if (w.online) {
    if (state.alertedAt) {
      const mail = mailLayout("Ton Mac est de retour", [{ lines: [`Il a repris le travail${w.version ? ` (version ${w.version})` : ""}.`] }], [{ label: "Ouvrir le Montage IA", href: `${appUrl()}/videos/montage` }]);
      if (await trySend("retour du Mac", "Ton Mac est reconnecté à Metricove", mail)) setSetting("alerts:worker", {});
    }
    return;
  }
  if (state.alertedAt) return;
  const since = w.lastSeen ? new Date(w.lastSeen) : undefined;
  if (since && now.getTime() - since.getTime() < WORKER_GRACE_MS) return;
  // What the cloud is there to make does not wait for the Mac.
  const waiting = listJobs().filter((j) => j.action && !j.run && !(w.cloud?.online && cloudable(j)));
  if (!waiting.length) return;
  const mail = mailLayout(
    "Ton Mac ne répond plus",
    [
      { lines: [since ? `Dernier signe ${when(since.toISOString())}.` : "Il ne s'est encore jamais connecté.", `${waiting.length} demande${waiting.length > 1 ? "s attendent" : " attend"} : ${waiting.slice(0, 3).map((j) => j.title.replace(/[.…\s]+$/, "")).join(", ")}${waiting.length > 3 ? "…" : ""}.`] },
      { heading: "Pour le relancer", lines: ["Réveille le Mac et branche-le. Si le worker ne revient pas, relance « Metricove v2/montage » dans Portly."] },
    ],
    [{ label: "Ouvrir le Montage IA", href: `${appUrl()}/videos/montage` }],
  );
  if (await trySend("alerte du Mac", "Ton Mac est déconnecté de Metricove", mail)) setSetting("alerts:worker", { alertedAt: now.toISOString() });
}

/** The summary of the morning: what waits for Antoine, yesterday's publications, today's, the Mac. Only when there is something. */
export async function morningDigest(now = new Date()) {
  const s = mailSettings();
  if (!s.morning || !mailReady(s)) return;
  const z = zurich(now);
  if (z.hour < DIGEST_HOUR || getSetting<string>("alerts:digest") === z.day) return;
  const mail = buildDigest(now);
  // Nothing to say: no mail, and the day counts as done.
  if (!mail) return setSetting("alerts:digest", z.day);
  if (await trySend("mail du matin", mail.subject, mail)) setSetting("alerts:digest", z.day);
}

/**
 * Espaces clients (METRI-72): each client space gets its own mail of the morning, about its posts only, sent to the
 * people who sign in to it. Same hour, same mail server as Antoine's; once a day per space.
 */
export async function clientDigests(now = new Date()) {
  const s = mailSettings();
  if (!s.morning || !mailReady(s)) return;
  const z = zurich(now);
  if (z.hour < DIGEST_HOUR) return;
  for (const space of listSpaces()) {
    if (space.id === MAIN_SPACE) continue;
    const key = `alerts:digest:${space.id}`;
    const to = listMembers(space.id).map((m) => m.email).join(", ");
    if (!to || getSetting<string>(key) === z.day) continue;
    const mail = runInSpace(space.id, () => buildDigest(now, { hello: "Bonjour", mac: false }));
    if (!mail) {
      setSetting(key, z.day);
      continue;
    }
    try {
      await sendMail(mail.subject, mail.html, mail.text, { ...s, to });
      setSetting(key, z.day);
    } catch (e) {
      console.error(`[alertes] mail du matin de l'espace ${space.id} non envoyé :`, (e as Error).message);
    }
  }
}

/** The mail of the morning, or undefined when there is nothing to tell. Exported for the test button. */
export function buildDigest(now = new Date(), opts: { hello?: string; mac?: boolean } = {}) {
  const today = zurich(now).day;
  const yesterday = zurich(new Date(now.getTime() - 24 * 3600_000)).day;
  const posts = listPosts();
  const dayOf = (p: Post) => zurich(new Date(p.scheduledAt)).day;
  const toReview = posts.filter((p) => p.status === "review");
  const yPublished = posts.filter((p) => p.status === "published" && dayOf(p) === yesterday);
  const failed = posts.filter((p) => p.status === "failed");
  const todayPlanned = posts.filter((p) => (p.status === "scheduled" || p.status === "publishing") && dayOf(p) === today).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const w = workerStatus();
  if (!toReview.length && !yPublished.length && !failed.length && !todayPlanned.length) return undefined;

  const blocks: { heading?: string; lines: string[] }[] = [];
  if (toReview.length)
    blocks.push({
      heading: `${toReview.length} post${toReview.length > 1 ? "s attendent" : " attend"} ton feu vert`,
      lines: toReview.slice(0, 5).map((p) => `${when(p.scheduledAt)} · ${firstLine(p)}`).concat(toReview.length > 5 ? [`et ${toReview.length - 5} autre${toReview.length - 5 > 1 ? "s" : ""}`] : []),
    });
  // Idées du lundi (METRI-76): the weeks filled this morning.
  const weeks = listProjects()
    .map((p) => ({ p, w: weeklyIdeasOf(p.id) }))
    .filter(({ w }) => w.on && w.lastAt && zurich(new Date(w.lastAt)).day === today && (w.lastCount || w.lastError));
  if (weeks.length)
    blocks.push({
      heading: "Idées de la semaine",
      lines: weeks.map(({ p, w }) => (w.lastCount ? `${p.name} : ${w.lastCount} post${w.lastCount > 1 ? "s préparés" : " préparé"}, à valider.` : `${p.name} : rien de préparé (${w.lastError}).`)),
    });
  if (failed.length) blocks.push({ heading: `${failed.length} en échec`, lines: failed.slice(0, 5).map((p) => `${firstLine(p)}${p.retryAt ? " (nouvel essai prévu)" : ""}`) });
  blocks.push({ heading: "Hier", lines: [yPublished.length ? `${yPublished.length} publié${yPublished.length > 1 ? "s" : ""}.` : "Rien de publié."] });
  blocks.push({ heading: "Aujourd'hui", lines: todayPlanned.length ? todayPlanned.slice(0, 6).map((p) => `${zurich(new Date(p.scheduledAt)).time} · ${firstLine(p)}`) : ["Rien de programmé."] });
  if (opts.mac !== false) blocks.push({ heading: "Ton Mac", lines: [w.online ? `Connecté${w.version ? ` (version ${w.version})` : ""}.` : `Déconnecté${w.lastSeen ? ` depuis ${when(w.lastSeen)}` : ""}.`] });

  const subject = toReview.length ? `${toReview.length} post${toReview.length > 1 ? "s" : ""} à valider ce matin` : failed.length ? `${failed.length} publication${failed.length > 1 ? "s" : ""} en échec` : "Ta journée sur Metricove";
  const buttons = [
    ...(toReview.length ? [{ label: "Ouvrir « À valider »", href: `${appUrl()}/a-valider` }] : []),
    { label: "Ouvrir le calendrier", href: `${appUrl()}/calendar` },
  ];
  return { subject, ...mailLayout(opts.hello ?? "Bonjour Antoine", blocks, buttons) };
}

type BudgetAlert = { month?: string; sent?: Record<string, number> };

/**
 * Budgets per project (METRI-79): one mail when a project passes 80 % of its budget of the month, one more at 100 %
 * (new generations then wait, publishing goes on). Once per level, project and month.
 */
export async function budgetAlerts(now = new Date()) {
  const s = mailSettings();
  if (!s.alerts || !mailReady(s) || !Object.keys(budgetsOf()).length) return;
  const summary = costSummary(now);
  const state = getSetting<BudgetAlert>("alerts:budget") ?? {};
  const sent = state.month === summary.month ? { ...state.sent } : {};
  let changed = state.month !== summary.month;
  for (const p of summary.projects) {
    if (!p.id || !p.budget) continue;
    const share = p.chf / p.budget;
    const level = share >= 1 ? 100 : share >= 0.8 ? 80 : 0;
    if (!level || (sent[p.id] ?? 0) >= level) continue;
    const full = level === 100;
    const mail = mailLayout(
      full ? `Budget atteint : ${p.name}` : `${p.name} a utilisé ${Math.round(share * 100)} % de son budget`,
      [
        { lines: [`Ce mois : ${fmtChf(p.chf)} sur ${fmtChf(p.budget)}.`] },
        {
          lines: [
            full
              ? "Les nouvelles vidéos et générations de ce projet sont en pause jusqu'au mois prochain. Les posts déjà prévus se publient normalement."
              : "À 100 %, les nouvelles vidéos et générations de ce projet se mettent en pause. Les publications continuent.",
          ],
        },
      ],
      [{ label: "Voir les coûts", href: `${appUrl()}/settings#couts` }],
    );
    if (await trySend("alerte de budget", full ? `Budget du mois atteint : ${p.name}` : `Budget à ${Math.round(share * 100)} % : ${p.name}`, mail)) {
      sent[p.id] = level;
      changed = true;
    }
  }
  if (changed) setSetting("alerts:budget", { month: summary.month, sent });
}
