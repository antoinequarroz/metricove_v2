import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db, getSetting, listAccounts, listMedia, listPosts, listProjects, listSpaces, removeMember, setSetting } from "./db";
import { endSpaceBilling } from "./billing";
import { forgetStyleInLibrary } from "./library";
import { appUrl, mailLayout, mailReady, sendMail } from "./mailer";
import { removeMediaFile } from "./media-store";
import { signedCoverUrl, signedMediaUrl } from "./media-url";
import { deleteJob, listJobs } from "./montage";
import { monthPlans } from "./month-plan";
import { forgetProfile, listStyles } from "./profiles";
import { MAIN_SPACE, runInSpace } from "./space";
import { spaceMembers, spaceRules } from "./space-team";

/**
 * Les données d'un espace client (METRI-80, nLPD / RGPD): tout exporter, et tout supprimer à la demande. Le client
 * demande la suppression (Réglages → Données) ; Antoine l'exécute (Réglages → Clients), en tapant le nom de l'espace.
 */

export const EXPORT_LINK_HOURS = 24 * 7;

/** Everything a space holds, as one JSON document; the media are links valid seven days. No secret is in it. */
export function exportSpace(space: string) {
  const s = listSpaces().find((x) => x.id === space);
  if (!s) return undefined;
  return runInSpace(space, () => {
    const projects = listProjects();
    const styles = listStyles();
    return {
      format: "metricove-export-v1",
      exportedAt: new Date().toISOString(),
      space: { id: s.id, name: s.name, createdAt: s.createdAt, rules: spaceRules(space) },
      members: spaceMembers(space).map(({ email, name, role, state, createdAt, joinedAt }) => ({ email, name, role, state, createdAt, joinedAt })),
      projects: projects.map((p) => ({ ...p, styles: styles[p.id] ?? [], monthPlans: monthPlans(p.id) })),
      accounts: listAccounts().map(({ id, network, name, handle, followers }) => ({ id, network, name, handle, followers })),
      posts: listPosts(),
      postHistory: postEvents(listPosts().map((p) => p.id)),
      media: listMedia().map((m) => ({ ...m, download: signedMediaUrl(m.id, EXPORT_LINK_HOURS), cover: signedCoverUrl(m.id, EXPORT_LINK_HOURS) })),
      montageJobs: listJobs().map(({ id, kind, status, projectId, title, createdAt }) => ({ id, kind, status, projectId, title, createdAt })),
      note: `Les liens des médias sont valables ${EXPORT_LINK_HOURS / 24} jours. Les contenus de cet espace appartiennent à son titulaire.`,
    };
  });
}

/** The export as a file to download. */
export function exportResponse(data: { space: { id: string } }) {
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="metricove-${data.space.id}-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

function postEvents(ids: string[]) {
  if (!ids.length) return [];
  const q = db().prepare("select post_id as postId, at, kind, account_id as accountId, text from post_events where post_id = ? order by id");
  return ids.flatMap((id) => q.all(id));
}

/* ---------- Suppression ---------- */

type DeletionRequest = { at: string; by: string };
const requestKey = (space: string) => `deletion-request:${space}`;
export const deletionRequest = (space: string) => getSetting<DeletionRequest>(requestKey(space));

/** A client admin asks for their space to be deleted: Antoine is told (mail when it is set up) and does it. */
export async function requestDeletion(space: string, by: string): Promise<DeletionRequest | string> {
  if (space === MAIN_SPACE) return "Ton espace ne se supprime pas";
  const s = listSpaces().find((x) => x.id === space);
  if (!s) return "Espace introuvable";
  const r = { at: new Date().toISOString(), by };
  setSetting(requestKey(space), r);
  console.log(`[données] suppression demandée pour l'espace ${space} par ${by}`);
  if (mailReady()) {
    const { html, text } = mailLayout(
      `Suppression demandée : ${s.name}`,
      [{ lines: [`${by} demande la suppression complète de l'espace « ${s.name} » et de toutes ses données.`, "Fais-la dans les 30 jours, depuis Réglages → Clients."] }],
      [{ label: "Ouvrir Réglages → Clients", href: `${appUrl()}/settings#clients` }],
    );
    await sendMail(`Suppression demandée : ${s.name}`, html, text).catch((e) => console.error(`[données] mail de suppression non envoyé : ${(e as Error).message}`));
  }
  return r;
}

export const cancelDeletion = (space: string) => setSetting(requestKey(space), undefined);

export type Purged = { projects: number; accounts: number; posts: number; media: number; jobs: number; members: number };

/**
 * Deletes a client space and everything in it, for good: projects and their styles, strategy, plans and documents,
 * accounts and their statistics, posts and their history, media files, edits, uploads, members, agent keys and the
 * space's own settings. `confirm` must be the space's name.
 */
export async function purgeSpace(space: string, confirm: unknown): Promise<Purged | string> {
  if (space === MAIN_SPACE) return "Ton espace ne se supprime pas";
  const s = listSpaces().find((x) => x.id === space);
  if (!s) return "Espace introuvable";
  if (typeof confirm !== "string" || confirm.trim() !== s.name.trim()) return "Tape le nom exact de l'espace pour confirmer";
  const conn = db();
  const ids = (table: string) => (conn.prepare(`select id from ${table} where space_id = ?`).all(space) as { id: string }[]).map((r) => r.id);
  const projects = ids("projects");
  const accounts = ids("accounts");
  const posts = ids("posts");
  const media = conn.prepare("select id, file, cover from media where space_id = ?").all(space) as { id: string; file: string | null; cover: string | null }[];
  const jobs = runInSpace(space, () => listJobs()).filter((j) => j.projectId && projects.includes(j.projectId));
  const members = spaceMembers(space);

  // Files first (outside the transaction): the edits, the media, the documents and images of each project.
  for (const j of jobs) deleteJob(j.id);
  for (const m of media) {
    await removeMediaFile(m.file);
    await removeMediaFile(m.cover);
  }
  for (const p of projects) {
    forgetProfile(p);
    forgetStyleInLibrary(p);
    fs.rmSync(path.join(DATA_DIR, "sources", p.replace(/[^\w-]/g, "")), { recursive: true, force: true });
  }

  // Its Stripe subscription stops now, before its data goes (METRI-81).
  await endSpaceBilling(space);
  conn.transaction(() => {
    const del = (sql: string, list: string[]) => {
      const q = conn.prepare(sql);
      for (const id of list) q.run(id);
    };
    del("delete from post_events where post_id = ?", posts);
    for (const t of ["account_stats", "post_stats", "follower_history"]) del(`delete from ${t} where account_id = ?`, accounts);
    for (const t of ["posts", "media", "accounts", "projects", "mcp_tokens"]) conn.prepare(`delete from ${t} where space_id = ?`).run(space);
    conn.prepare("delete from uploads where space_id = ?").run(space);
    for (const p of projects) conn.prepare("delete from settings where key = ?").run(`month-plan:${p}`);
    for (const k of [`space-rules:${space}`, `onboarding:${space}`, `alerts:digest:${space}`, `space-audio-keys:${space}`, `space-budget:${space}`, requestKey(space)])
      conn.prepare("delete from settings where key = ?").run(k);
    conn.prepare("delete from spaces where id = ?").run(space);
  })();
  // Its treg teams (tokens included), their Facebook choice and their project.
  const teams = getSetting<Record<string, { label: string }[]>>("tregTeams");
  if (teams?.[space]) {
    for (const t of teams[space]) setSetting(`treg.facebook.${t.label}`, null);
    const links = getSetting<Record<string, string>>("tregTeamProjects") ?? {};
    const keep = Object.fromEntries(Object.entries(links).filter(([label]) => !teams[space].some((t) => t.label === label)));
    setSetting("tregTeamProjects", Object.keys(keep).length ? keep : null);
    const { [space]: _gone, ...rest } = teams;
    void _gone;
    setSetting("tregTeams", rest);
  }
  const weekly = getSetting<Record<string, unknown>>("weekly-ideas");
  if (weekly && projects.some((p) => p in weekly)) setSetting("weekly-ideas", Object.fromEntries(Object.entries(weekly).filter(([p]) => !projects.includes(p))));
  // Their sessions end at their next request.
  for (const m of members) removeMember(m.email);
  console.log(`[données] espace ${space} supprimé : ${projects.length} projets, ${accounts.length} comptes, ${posts.length} posts, ${media.length} médias`);
  return { projects: projects.length, accounts: accounts.length, posts: posts.length, media: media.length, jobs: jobs.length, members: members.length };
}
