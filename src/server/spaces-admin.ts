import "server-only";
import { addMember, createSpace, db, listMembers, listSpaces, removeMember, renameSpace, type SpaceMember } from "./db";
import { MAIN_SPACE } from "./space";

/**
 * Réglages → Clients (METRI-72): Antoine sees every space, who enters it, and moves a project (with its accounts,
 * their posts and the media only those posts use) into a client's space. Owner-only: the route sits under
 * /api/settings, which the middleware keeps for Antoine's space.
 */

export type SpaceProject = { id: string; name: string; hue: number };
export type SpaceOverview = { id: string; name: string; createdAt: string; main: boolean; members: SpaceMember[]; projects: SpaceProject[]; accounts: number; posts: number; media: number };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const counts = (table: "accounts" | "posts" | "media") =>
  new Map((db().prepare(`select space_id as id, count(*) as n from ${table} group by space_id`).all() as { id: string; n: number }[]).map((r) => [r.id, r.n]));

export function spacesOverview(): SpaceOverview[] {
  const members = listMembers();
  const projects = db().prepare("select id, name, hue, space_id from projects order by position").all() as (SpaceProject & { space_id: string })[];
  const [accounts, posts, media] = [counts("accounts"), counts("posts"), counts("media")];
  return listSpaces().map((s) => ({
    ...s,
    main: s.id === MAIN_SPACE,
    members: members.filter((m) => m.spaceId === s.id),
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

/**
 * Lets a person in: at their next sign-in with the Compte PostMelo, they enter this space. Antoine's space has no
 * members (the administrators of the Compte enter it), so a client never gets the owner's access by mistake.
 */
export function letIn(spaceId: string, email: unknown, name: unknown): true | string {
  if (spaceId === MAIN_SPACE) return "Ton espace est réservé aux administrateurs du Compte PostMelo";
  if (!known(spaceId)) return "Espace introuvable";
  const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!EMAIL.test(clean) || clean.length > 200) return "Adresse e-mail invalide";
  addMember(clean, spaceId, typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : undefined);
  return true;
}

/** Takes a person out; their session ends at their next request. */
export function letOut(spaceId: string, email: string): true | string {
  const m = listMembers(spaceId).find((x) => x.email === email.trim().toLowerCase());
  if (!m) return "Personne introuvable dans cet espace";
  removeMember(m.email);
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
