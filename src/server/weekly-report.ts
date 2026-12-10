import "server-only";
import { designLabel } from "@/lib/design";
import { NETWORK_ORDER, NETWORKS } from "@/lib/networks";
import type { Network, Post, PostStat } from "@/lib/types";
import { getMedia, getSetting, listAccounts, listFollowerHistory, listPostStats, listPosts, listProjects, setSetting } from "./db";
import { appUrl, mailLayout, mailReady, mailSettings, sendMail } from "./mailer";

const ZONE = "Europe/Zurich";
/** Monday, from this hour (Zurich): the report of the week that just ended. */
const REPORT_HOUR = 8;
/** Format, time slot and subjects are judged on this many weeks, so that one lucky post doesn't decide. */
const TREND_WEEKS = 4;

export type ReportNetwork = { network: Network; label: string; posts: number; views?: number; interactions: number; followers?: number };
export type ReportPost = { caption: string; network: Network; url?: string; views?: number; interactions: number; publishedAt: string; format?: string };
export type ReportPick = { label: string; posts: number; avg: number; ratio?: number; than?: string };
/** One design over the trend weeks: its posts (one per network), average views and interactions per post. */
export type ReportDesign = { label: string; posts: number; views?: number; interactions: number };

export type WeeklyReport = {
  /** Monday of the week, Zurich (YYYY-MM-DD). */
  start: string;
  /** Sunday of the week, Zurich. */
  end: string;
  /** "du 23 au 29 novembre". */
  label: string;
  /** The week isn't over yet. */
  ongoing: boolean;
  totals: { posts: number; views?: number; interactions: number; followers?: number };
  /** The same numbers for the week before, to compare. */
  before: { posts: number; views?: number; interactions: number };
  networks: ReportNetwork[];
  top: ReportPost[];
  format?: ReportPick;
  slot?: ReportPick;
  /** Designs compared over the trend weeks, best first (posts that kept their design only). */
  designs: ReportDesign[];
  /** The design that does best, with at least 3 posts, against the next one. */
  design?: ReportPick;
  subjects: string[];
  advice: string[];
  /** Posts waiting for Antoine's green light right now. */
  toReview: number;
  /** Posts Metricove published this week (all networks counted once per post). */
  sent: number;
  /** No statistics could be read at all. */
  noStats: boolean;
  /** The project the report is limited to. */
  project?: { id: string; name: string };
};

const dayOf = (d: Date | string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(typeof d === "string" ? new Date(d) : d);
const hourOf = (d: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date(d)));
const zurichHour = (d: Date) => hourOf(d.toISOString());
/** Adds days to a YYYY-MM-DD string, calendar-wise. */
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const interactionsOf = (p: PostStat) => (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);
const sum = (xs: (number | undefined)[]) => (xs.some((x) => x !== undefined) ? xs.reduce<number>((t, x) => t + (x ?? 0), 0) : undefined);
const firstLine = (s?: string) => (s?.split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 100);
const num = (n: number) => new Intl.NumberFormat("fr-CH", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);

const SLOTS: { label: string; from: number; to: number }[] = [
  { label: "le matin (6 h – 11 h)", from: 6, to: 11 },
  { label: "à midi (11 h – 14 h)", from: 11, to: 14 },
  { label: "l'après-midi (14 h – 18 h)", from: 14, to: 18 },
  { label: "le soir (18 h – 23 h)", from: 18, to: 23 },
];
const slotOf = (iso: string) => {
  const h = hourOf(iso);
  return SLOTS.find((s) => h >= s.from && h < s.to)?.label ?? "la nuit (23 h – 6 h)";
};

/** Words that say nothing about the subject of a post. */
const STOP = new Set(
  "alors aussi avant avec avoir cette celui comme dans depuis donc elle elles encore entre être faire fait leur leurs mais même moins notre nous parce pendant peut plus pour quand quel quelle quels sans sera sont sous tout toute toutes tous très votre vous ceux chez voici voilà juste vraiment encore autre autres avez avons était ici lien bio jour jours aujourd'hui demain chaque premier première comment pourquoi quoi faut veux veut peux toujours jamais rien choses chose beaucoup quelque quelques the and for with your this that from have just more".split(
    " ",
  ),
);
const wordsOf = (caption?: string) => {
  const tags = (caption?.match(/#[\p{L}\p{N}_]{3,}/gu) ?? []).map((t) => t.toLowerCase());
  const words = (caption?.replace(/#[\p{L}\p{N}_]+/gu, " ").toLowerCase().match(/[\p{L}][\p{L}'’-]{4,}/gu) ?? []).map((w) => w.replace(/^[ldjmnst]['’]/, "")).filter((w) => w.length >= 5 && !STOP.has(w));
  return new Set([...tags, ...words]);
};

/** What kind of post this was: from the Metricove post when it was sent from here, else from the network. */
function formatOf(stat: PostStat, byExternal: Map<string, Post>): string | undefined {
  const post = byExternal.get(`${stat.accountId}:${stat.externalId}`);
  if (post) {
    if (post.format === "story") return "Story";
    if ((post.mediaIds?.length ?? 0) > 1) return "Carrousel";
    if (!post.mediaId) return "Texte";
    return getMedia(post.mediaId)?.kind === "video" ? "Vidéo" : "Photo";
  }
  if (stat.network === "tiktok" || stat.network === "youtube") return "Vidéo";
  return undefined;
}

/** The design a published post was made with, as Metricove kept it on the post (« Carnet de lecture · Reel Signature »). */
function designOf(stat: PostStat, byExternal: Map<string, Post>): string | undefined {
  return designLabel(byExternal.get(`${stat.accountId}:${stat.externalId}`)?.design);
}

/** Best group by average interactions per post, with at least `min` posts, and how it compares to the next one. */
function pick(groups: Map<string, number[]>, min: number): ReportPick | undefined {
  const rows = [...groups].filter(([, v]) => v.length >= min).map(([label, v]) => ({ label, posts: v.length, avg: v.reduce((t, x) => t + x, 0) / v.length }));
  rows.sort((a, b) => b.avg - a.avg);
  const [best, next] = rows;
  if (!best || best.avg <= 0) return undefined;
  return { ...best, ratio: next && next.avg > 0 ? best.avg / next.avg : undefined, than: next?.label };
}

/**
 * The report of one week, Monday to Sunday (Zurich). `weeksBack` 1 is the week that just ended, 0 the current one.
 * Views and interactions are those of the posts published that week, as the networks report them now.
 */
export function buildWeeklyReport(now = new Date(), weeksBack = 1, projectId?: string): WeeklyReport {
  const start = addDays(mondayOf(dayOf(now)), -7 * weeksBack);
  const end = addDays(start, 6);
  // One project (Projets → a project): only its accounts and the posts sent to them.
  const project = projectId ? listProjects().find((p) => p.id === projectId) : undefined;
  const accounts = listAccounts().filter((a) => !project || project.accountIds.includes(a.id));
  const ids = new Set(accounts.map((a) => a.id));
  const networkOf = new Map(accounts.map((a) => [a.id, a.network]));
  const stats = listPostStats().filter((p) => ids.has(p.accountId) && p.publishedAt);
  const posts = listPosts().filter((p) => !project || p.accountIds.some((id) => ids.has(id)));
  const byExternal = new Map<string, Post>();
  for (const p of posts) for (const [acc, r] of Object.entries(p.results ?? {})) if (r.externalId) byExternal.set(`${acc}:${r.externalId}`, p);

  const inRange = (from: string, to: string) => stats.filter((p) => dayOf(p.publishedAt!) >= from && dayOf(p.publishedAt!) <= to);
  const week = inRange(start, end);
  const prev = inRange(addDays(start, -7), addDays(start, -1));
  const trend = inRange(addDays(start, -7 * (TREND_WEEKS - 1)), end);

  // Followers won: the last count of the week against the last one before it (or the first of the week).
  const history = listFollowerHistory().filter((h) => ids.has(h.accountId));
  const followersOf = (accountId: string) => {
    const mine = history.filter((h) => h.accountId === accountId && h.day <= end).sort((a, b) => a.day.localeCompare(b.day));
    const last = mine[mine.length - 1];
    const base = [...mine].reverse().find((h) => h.day < start) ?? mine.find((h) => h.day >= start);
    return last && base && last.day >= start && last.day !== base.day ? last.followers - base.followers : undefined;
  };

  const networks: ReportNetwork[] = [];
  for (const network of NETWORK_ORDER) {
    const accs = accounts.filter((a) => a.network === network);
    if (!accs.length) continue;
    const mine = week.filter((p) => networkOf.get(p.accountId) === network);
    networks.push({
      network,
      label: NETWORKS[network].label,
      posts: mine.length,
      views: sum(mine.map((p) => p.views)),
      interactions: mine.reduce((t, p) => t + interactionsOf(p), 0),
      followers: sum(accs.map((a) => followersOf(a.id))),
    });
  }

  const top = [...week]
    .sort((a, b) => interactionsOf(b) - interactionsOf(a) || (b.views ?? 0) - (a.views ?? 0))
    .slice(0, 3)
    .map((p) => ({ caption: firstLine(p.caption) || "Post sans texte", network: p.network, url: p.url, views: p.views, interactions: interactionsOf(p), publishedAt: p.publishedAt!, format: formatOf(p, byExternal) }));

  const byFormat = new Map<string, number[]>();
  const bySlot = new Map<string, number[]>();
  for (const p of trend) {
    const f = formatOf(p, byExternal);
    if (f) byFormat.set(f, [...(byFormat.get(f) ?? []), interactionsOf(p)]);
    const s = slotOf(p.publishedAt!);
    bySlot.set(s, [...(bySlot.get(s) ?? []), interactionsOf(p)]);
  }
  const format = pick(byFormat, 2);
  const slot = pick(bySlot, 2);

  // Designs: interactions decide, as for the format; views are shown beside them (TikTok shows every video to a first
  // circle, so views alone say little).
  const byDesign = new Map<string, PostStat[]>();
  for (const p of trend) {
    const d = designOf(p, byExternal);
    if (d) byDesign.set(d, [...(byDesign.get(d) ?? []), p]);
  }
  const designs: ReportDesign[] = [...byDesign]
    .map(([label, ps]) => {
      const views = ps.filter((p) => p.views !== undefined);
      return {
        label,
        posts: ps.length,
        views: views.length ? Math.round(views.reduce((t, p) => t + (p.views ?? 0), 0) / views.length) : undefined,
        interactions: Math.round((ps.reduce((t, p) => t + interactionsOf(p), 0) / ps.length) * 10) / 10,
      };
    })
    .sort((a, b) => b.interactions - a.interactions || (b.views ?? 0) - (a.views ?? 0));
  const design = pick(new Map([...byDesign].map(([k, ps]) => [k, ps.map(interactionsOf)])), 3);

  // Subjects: words and hashtags found in at least two posts, ranked by the interactions of those posts against the average.
  const avgAll = trend.length ? trend.reduce((t, p) => t + interactionsOf(p), 0) / trend.length : 0;
  const byWord = new Map<string, number[]>();
  for (const p of trend) for (const w of wordsOf(p.caption)) byWord.set(w, [...(byWord.get(w) ?? []), interactionsOf(p)]);
  const subjects = [...byWord]
    .filter(([, v]) => v.length >= 2)
    .map(([w, v]) => ({ w, avg: v.reduce((t, x) => t + x, 0) / v.length }))
    .filter((x) => x.avg > avgAll)
    .sort((a, b) => b.avg - a.avg)
    .slice(0, 3)
    .map((x) => x.w);

  const sent = posts.filter((p) => p.status === "published" && dayOf(p.scheduledAt) >= start && dayOf(p.scheduledAt) <= end).length;
  const toReview = posts.filter((p) => p.status === "review").length;
  const totals = {
    posts: week.length,
    views: sum(week.map((p) => p.views)),
    interactions: week.reduce((t, p) => t + interactionsOf(p), 0),
    followers: sum(networks.map((n) => n.followers)),
  };
  const before = { posts: prev.length, views: sum(prev.map((p) => p.views)), interactions: prev.reduce((t, p) => t + interactionsOf(p), 0) };

  // Three simple things to do, the most useful first.
  const advice: string[] = [];
  if (format?.ratio && format.ratio >= 1.3 && format.than)
    advice.push(`Fais plus de ${format.label.toLowerCase()}s : sur ${TREND_WEEKS} semaines, ils font ${format.ratio.toFixed(1).replace(".", ",")} fois plus d'interactions que les ${format.than.toLowerCase()}s.`);
  if (design?.ratio && design.ratio >= 1.3 && design.than)
    advice.push(`Le design « ${design.label} » fait ${design.ratio.toFixed(1).replace(".", ",")} fois plus d'interactions que « ${design.than} » : garde-le pour les prochains posts.`);
  if (slot?.ratio && slot.ratio >= 1.3) advice.push(`Programme plutôt ${slot.label} : c'est là que tes posts réagissent le mieux.`);
  const silent = networks.filter((n) => !n.posts && before.posts);
  if (silent.length) advice.push(`Rien de publié sur ${silent.map((n) => n.label).join(", ")} cette semaine : prévois au moins deux posts.`);
  if (subjects[0]) advice.push(`Reprends le sujet « ${subjects[0].replace(/^#/, "")} » : les posts qui en parlent font mieux que ta moyenne.`);
  if (toReview) advice.push(`${toReview} post${toReview > 1 ? "s attendent" : " attend"} ton feu vert dans « À valider ».`);
  if (totals.posts < before.posts) advice.push(`Tu as publié moins que la semaine d'avant (${totals.posts} contre ${before.posts}) : remplis le calendrier de la semaine.`);
  if (top[0]) advice.push(`Ton meilleur post (« ${top[0].caption.slice(0, 50)} ») peut être décliné : refais-le dans un autre format.`);
  advice.push("Garde un rythme régulier : quelques posts chaque semaine valent mieux qu'une rafale.");

  const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-CH", { timeZone: "UTC", ...opts }).format(new Date(`${d}T12:00:00Z`));
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const label = `du ${fmtDay(start, sameMonth ? { day: "numeric" } : { day: "numeric", month: "long" })} au ${fmtDay(end, { day: "numeric", month: "long" })}`;

  return {
    start,
    end,
    label,
    ongoing: dayOf(now) <= end,
    totals,
    before,
    networks,
    top,
    format,
    slot,
    designs,
    design,
    subjects,
    advice: [...new Set(advice)].slice(0, 3),
    toReview,
    sent,
    noStats: !listPostStats().length,
    project: project && { id: project.id, name: project.name },
  };
}

/** The mail that sums the report up, or undefined when the week holds nothing to tell. */
export function weeklyMail(r: WeeklyReport) {
  if (!r.totals.posts && !r.sent) return undefined;
  const pct = (a?: number, b?: number) => (a === undefined || !b ? "" : ` (${a >= b ? "+" : "−"}${Math.round((Math.abs(a - b) / b) * 100)} %)`);
  const blocks: { heading?: string; lines: string[] }[] = [
    {
      lines: [
        `${r.totals.posts} post${r.totals.posts > 1 ? "s" : ""} publié${r.totals.posts > 1 ? "s" : ""}${pct(r.totals.posts, r.before.posts)}.`,
        ...(r.totals.views !== undefined ? [`${num(r.totals.views)} vues${pct(r.totals.views, r.before.views)}.`] : []),
        `${num(r.totals.interactions)} interactions${pct(r.totals.interactions, r.before.interactions)}.`,
        ...(r.totals.followers !== undefined ? [`${r.totals.followers >= 0 ? "+" : ""}${num(r.totals.followers)} abonnés.`] : []),
      ],
    },
    {
      heading: "Par réseau",
      lines: r.networks
        .filter((n) => n.posts || n.followers)
        .map((n) => `${n.label} : ${n.posts} post${n.posts > 1 ? "s" : ""}${n.views !== undefined ? `, ${num(n.views)} vues` : ""}, ${num(n.interactions)} interactions${n.followers ? `, ${n.followers > 0 ? "+" : ""}${n.followers} abonnés` : ""}`),
    },
  ];
  const learnt = [
    ...(r.format ? [`Meilleur format : ${r.format.label.toLowerCase()}.`] : []),
    ...(r.slot ? [`Meilleur moment : ${r.slot.label}.`] : []),
    ...(r.design ? [`Meilleur design : ${r.design.label}.`] : []),
    ...(r.subjects.length ? [`Sujets qui marchent : ${r.subjects.join(", ")}.`] : []),
  ];
  if (learnt.length) blocks.push({ heading: `Ce qui marche (${TREND_WEEKS} semaines)`, lines: learnt });
  blocks.push({ heading: "À faire cette semaine", lines: r.advice.map((a, i) => `${i + 1}. ${a}`) });
  const subject = `Ta semaine ${r.label} : ${r.totals.posts} post${r.totals.posts > 1 ? "s" : ""}${r.totals.views !== undefined ? `, ${num(r.totals.views)} vues` : ""}`;
  return { subject, ...mailLayout(`Ta semaine ${r.label}`, blocks, [{ label: "Voir le rapport", href: `${appUrl()}/stats/semaine` }]) };
}

/** Called by the scheduler: Monday from 8 h (Zurich), the report of the week that ended, once. */
export async function weeklyReport(now = new Date()) {
  const s = mailSettings();
  if (!s.weekly || !mailReady(s)) return;
  const today = dayOf(now);
  if (new Date(`${today}T12:00:00Z`).getUTCDay() !== 1 || zurichHour(now) < REPORT_HOUR) return;
  const week = addDays(today, -7);
  if (getSetting<string>("alerts:weekly") === week) return;
  const mail = weeklyMail(buildWeeklyReport(now, 1));
  if (!mail) return setSetting("alerts:weekly", week);
  try {
    await sendMail(mail.subject, mail.html, mail.text);
    setSetting("alerts:weekly", week);
  } catch (e) {
    console.error("[alertes] rapport de la semaine non envoyé :", (e as Error).message);
  }
}
