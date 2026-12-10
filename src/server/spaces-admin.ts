import "server-only";
import type { SpaceBilling } from "@/lib/plans";
import { createSpace, db, listSpaces, removeMember, renameSpace } from "./db";
import { spaceBilling } from "./billing";
import { spaceSpend } from "./costs";
import { deletionRequest } from "./space-data";
import { type Member, spaceMembers, spaceRules, type SpaceRules } from "./space-team";
import { MAIN_SPACE, runInSpace } from "./space";

/**
 * Réglages → Clients (METRI-72): Antoine sees every space, who enters it, and moves a project (with its accounts,
 * their posts and the media only those posts use) into a client's space. Owner-only: the route sits under
 * /api/settings, which the middleware keeps for Antoine's space.
 */

export type SpaceProject = { id: string; name: string; hue: number };
export type SpaceOverview = { id: string; name: string; createdAt: string; main: boolean; members: Member[]; rules: SpaceRules; deletionAsked?: string; spend: { chf: number; budget?: number }; billing?: SpaceBilling; projects: SpaceProject[]; accounts: number; posts: number; media: number };

const counts = (table: "accounts" | "posts" | "media") =>
  new Map((db().prepare(`select space_id as id, count(*) as n from ${table} group by space_id`).all() as { id: string; n: number }[]).map((r) => [r.id, r.n]));

export function spacesOverview(): SpaceOverview[] {
  const projects = db().prepare("select id, name, hue, space_id from projects order by position").all() as (SpaceProject & { space_id: string })[];
  const [accounts, posts, media] = [counts("accounts"), counts("posts"), counts("media")];
  return listSpaces().map((s) => ({
    ...s,
    main: s.id === MAIN_SPACE,
    members: spaceMembers(s.id),
    rules: spaceRules(s.id),
    deletionAsked: deletionRequest(s.id)?.at,
    spend: runInSpace(s.id, () => spaceSpend(s.id)),
    ...(s.id === MAIN_SPACE ? {} : { billing: spaceBilling(s.id) }),
    projects: projects.filter((p) => p.space_id === s.id).map(({ id, name, hue }) => ({ id, name, hue })),
    accounts: accounts.get(s.id) ?? 0,
    posts: posts.get(s.id) ?? 0,
    media: media.get(s.id) ?? 0,
  }));
}

const known = (id: string) => listSpaces().some((s) => s.id === id);

export function newSpace(name: unknown): SpaceOverview | string {
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean) return "Donne un nom au client";
  const s = createSpace(clean);
  return spacesOverview().find((x) => x.id === s.id)!;
}

export function editSpace(id: string, name: unknown): true | string {
  if (!known(id)) return "Espace introuvable";
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean) return "Donne un nom au client";
  renameSpace(id, clean);
  return true;
}

/** Only an empty client space goes: its people lose their access; nothing of a client is ever deleted from here. */
export function dropSpace(id: string): true | string {
  if (id === MAIN_SPACE) return "Ton espace ne se supprime pas";
  const s = spacesOverview().find((x) => x.id === id);
  if (!s) return "Espace introuvable";
  if (s.projects.length || s.accounts || s.posts || s.media) return "Cet espace a encore des projets, des comptes, des posts ou des médias : déplace d'abord ses projets.";
  for (const m of s.members) removeMember(m.email);
  db().prepare("delete from spaces where id = ?").run(id);
  return true;
}

export type Moved = { accounts: number; posts: number; media: number; keptPosts: number };

/**
 * Moves a project into another space with what belongs to it: its accounts, the posts made only for those accounts,
 * and the media used only by those posts. An account shared with a project that stays behind blocks the move.
 */
export function moveProject(projectId: string, spaceId: string): Moved | string {
  const conn = db();
  const project = conn.prepare("select id, name, account_ids, space_id from projects where id = ?").get(projectId) as
    | { id: string; name: string; account_ids: string; space_id: string }
    | undefined;
  if (!project) return "Projet introuvable";
  if (!known(spaceId)) return "Espace introuvable";
  if (project.space_id === spaceId) return "Le projet est déjà dans cet espace";
  const from = project.space_id;
  const accountIds = new Set(JSON.parse(project.account_ids) as string[]);

  // An account the projects staying behind still use would leave them with a hole.
  const others = conn.prepare("select name, account_ids from projects where space_id = ? and id != ?").all(from, projectId) as { name: string; account_ids: string }[];
  for (const o of others) {
    const shared = (JSON.parse(o.account_ids) as string[]).find((a) => accountIds.has(a));
    if (shared) {
      const a = conn.prepare("select handle from accounts where id = ?").get(shared) as { handle: string } | undefined;
      return `Le compte @${a?.handle ?? shared} sert aussi au projet « ${o.name} » : retire-le d'un des deux projets d'abord.`;
    }
  }

  const posts = conn.prepare("select id, account_ids, media_id, media_ids from posts where space_id = ?").all(from) as { id: string; account_ids: string; media_id: string | null; media_ids: string | null }[];
  const mediaOf = (p: (typeof posts)[number]) => [p.media_id, ...((p.media_ids ? JSON.parse(p.media_ids) : []) as string[])].filter((x): x is string => !!x);
  const going = posts.filter((p) => {
    const ids = JSON.parse(p.account_ids) as string[];
    return ids.length > 0 && ids.every((a) => accountIds.has(a));
  });
  const goingIds = new Set(going.map((p) => p.id));
  const staying = posts.filter((p) => !goingIds.has(p.id));
  const keptMedia = new Set(staying.flatMap(mediaOf));
  const media = [...new Set(going.flatMap(mediaOf))].filter((m) => !keptMedia.has(m));
  const keptPosts = staying.filter((p) => (JSON.parse(p.account_ids) as string[]).some((a) => accountIds.has(a))).length;

  conn.transaction(() => {
    conn.prepare("update projects set space_id = ? where id = ?").run(spaceId, projectId);
    const acc = conn.prepare("update accounts set space_id = ? where id = ? and space_id = ?");
    for (const a of accountIds) acc.run(spaceId, a, from);
    const post = conn.prepare("update posts set space_id = ? where id = ?");
    for (const p of going) post.run(spaceId, p.id);
    const med = conn.prepare("update media set space_id = ? where id = ? and space_id = ?");
    for (const m of media) med.run(spaceId, m, from);
  })();
  return { accounts: accountIds.size, posts: going.length, media: media.length, keptPosts };
}
