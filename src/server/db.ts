import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { seedAccounts, seedMedia, seedPosts } from "@/lib/seed";
import { mimeOfFile } from "@/lib/formats";
import type { Account, AccountStats, Media, Post, PostStat, Project } from "@/lib/types";
import { diffPost, type PostEvent } from "@/lib/post-history";
import { currentSpace, MAIN_SPACE } from "./space";
import { writeMembers } from "./space-members";

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "./data");

const globalForDb = globalThis as unknown as { __metricoveDb?: Database.Database };

export function db() {
  if (globalForDb.__metricoveDb) return globalForDb.__metricoveDb;
  fs.mkdirSync(path.join(DATA_DIR, "media"), { recursive: true });
  const conn = new Database(path.join(DATA_DIR, "metricove.db"));
  conn.pragma("journal_mode = WAL");
  conn.exec(`
    create table if not exists accounts (
      id text primary key,
      network text not null,
      name text not null,
      handle text not null,
      hue integer not null default 20,
      followers integer not null default 0,
      connected integer not null default 1,
      avatar_url text,
      external_id text,
      provider_kind text
    );
    create table if not exists media (
      id text primary key,
      title text not null,
      duration integer not null default 0,
      aspect text not null default '9:16',
      source text not null default 'upload',
      created_at text not null,
      hues text not null default '[20,340]',
      file text
    );
    create table if not exists posts (
      id text primary key,
      account_ids text not null,
      caption text not null default '',
      media_id text,
      scheduled_at text not null,
      status text not null,
      origin text not null default 'manual',
      results text,
      error text,
      youtube text,
      updated_at text not null
    );
    create table if not exists account_stats (
      account_id text primary key,
      data text not null
    );
    create table if not exists post_stats (
      account_id text not null,
      external_id text not null,
      data text not null,
      primary key (account_id, external_id)
    );
    create table if not exists follower_history (
      account_id text not null,
      day text not null,
      followers integer not null,
      primary key (account_id, day)
    );
    create index if not exists posts_due on posts (status, scheduled_at);
    -- History of each post (METRI-61): created, validated, each try and the network's answer.
    create table if not exists post_events (
      id integer primary key autoincrement,
      post_id text not null,
      at text not null,
      kind text not null,
      account_id text,
      text text not null,
      detail text
    );
    create index if not exists post_events_post on post_events (post_id, id);
    create table if not exists projects (
      id text primary key,
      name text not null,
      hue integer not null default 20,
      account_ids text not null default '[]',
      position integer not null default 0
    );
    create table if not exists settings (
      key text primary key,
      value text not null
    );
    -- Keys of the AI agents that read Metricove through MCP (Claude…). Only the SHA-256 is kept.
    create table if not exists mcp_tokens (
      id text primary key,
      name text not null,
      token_hash text not null unique,
      created_at text not null,
      last_used_at text
    );
    -- Connectors that registered themselves (OAuth dynamic client registration, as Claude does).
    create table if not exists oauth_clients (
      id text primary key,
      name text not null,
      redirect_uris text not null,
      created_at text not null
    );
    -- Espaces clients (METRI-72): each client sees only the projects, accounts, media and posts of its space.
    create table if not exists spaces (
      id text primary key,
      name text not null,
      created_at text not null
    );
    -- Who enters which space when signing in with the Compte Postmelo (by e-mail).
    create table if not exists space_members (
      email text primary key,
      space_id text not null,
      name text,
      role text not null default 'owner',
      created_at text not null
    );
    create table if not exists oauth_codes (
      code_hash text primary key,
      client_id text not null references oauth_clients (id) on delete cascade,
      redirect_uri text not null,
      code_challenge text not null,
      expires_at text not null
    );
  `);
  // Columns added after the first release.
  const cols = (conn.prepare("pragma table_info(posts)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("youtube")) conn.exec("alter table posts add column youtube text");
  const mediaCols = (conn.prepare("pragma table_info(media)").all() as { name: string }[]).map((c) => c.name);
  if (!mediaCols.includes("cover")) conn.exec("alter table media add column cover text");
  // Photos, for photo posts and stories.
  if (!mediaCols.includes("kind")) conn.exec("alter table media add column kind text not null default 'video'");
  if (!mediaCols.includes("width")) conn.exec("alter table media add column width integer");
  if (!mediaCols.includes("height")) conn.exec("alter table media add column height integer");
  // The design a media and a post were made with (JSON PostDesign), for the statistics by design.
  if (!mediaCols.includes("design")) conn.exec("alter table media add column design text");
  if (!cols.includes("design")) conn.exec("alter table posts add column design text");
  if (!cols.includes("format")) conn.exec("alter table posts add column format text");
  // Carousels: every media of the post, in order, as JSON.
  if (!cols.includes("media_ids")) conn.exec("alter table posts add column media_ids text");
  // Posts prepared by an agent wait for validation ("review"). The agents' drafts made before this status
  // existed are exactly that: they move once, when the columns arrive.
  if (!cols.includes("prepared_by")) {
    conn.exec("alter table posts add column prepared_by text");
    conn.exec("alter table posts add column created_at text");
    conn.exec("alter table posts add column review text");
    conn.exec("update posts set status = 'review' where status = 'draft' and origin != 'manual'");
  }
  // Automatic retries of failed posts, and the alert sent when they fail for good.
  if (!cols.includes("attempts")) {
    conn.exec("alter table posts add column attempts integer");
    conn.exec("alter table posts add column retry_at text");
    conn.exec("alter table posts add column alerted_at text");
  }
  // Espaces clients (METRI-72): every row gets a space; what existed before is Antoine's ("main").
  conn.prepare("insert or ignore into spaces (id, name, created_at) values (?, ?, ?)").run(MAIN_SPACE, "Antoine", new Date().toISOString());
  for (const t of ["accounts", "media", "posts", "projects", "mcp_tokens"]) {
    const has = (conn.prepare(`pragma table_info(${t})`).all() as { name: string }[]).some((c) => c.name === "space_id");
    if (!has) conn.exec(`alter table ${t} add column space_id text not null default '${MAIN_SPACE}'`);
  }
  conn.exec("create index if not exists posts_space on posts (space_id, scheduled_at)");
  // Invitations (METRI-73): a person invited and not signed in yet has until invite_until; joined_at once they came.
  const memberCols = (conn.prepare("pragma table_info(space_members)").all() as { name: string }[]).map((c) => c.name);
  if (!memberCols.includes("invite_until")) {
    conn.exec("alter table space_members add column invite_until text");
    conn.exec("alter table space_members add column invited_by text");
    conn.exec("alter table space_members add column joined_at text");
    conn.exec("update space_members set joined_at = created_at");
  }
  // The middleware's copy of who may enter which space, in step with the table from the start.
  writeMembers(conn.prepare("select email, space_id as spaceId, role from space_members").all() as { email: string; spaceId: string; role: string }[]);
  globalForDb.__metricoveDb = conn;
  maybeSeed(conn);
  return conn;
}

/** Demo data, only when the database is empty and demo mode is on. */
function maybeSeed(conn: Database.Database) {
  const demo = (process.env.PUBLISHER ?? "demo") === "demo" && process.env.SEED_DEMO !== "false";
  const empty = (conn.prepare("select count(*) as n from posts").get() as { n: number }).n === 0;
  if (!demo || !empty) return;
  const tx = conn.transaction(() => {
    seedAccounts.forEach(upsertAccount);
    seedMedia().forEach(insertMedia);
    seedPosts().forEach(savePost);
  });
  tx();
}

/* ---------- Settings (Réglages page) ---------- */

export function getSetting<T>(key: string): T | undefined {
  const row = db().prepare("select value from settings where key = ?").get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function setSetting(key: string, value: unknown) {
  if (value === undefined || value === null) db().prepare("delete from settings where key = ?").run(key);
  else db().prepare("insert into settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value").run(key, JSON.stringify(value));
}

/* ---------- Spaces (METRI-72) ---------- */

/** `and space_id = ?` and its value when the code works for one space; nothing for the scheduler (every space). */
function scope(column = "space_id"): [string, unknown[]] {
  const space = currentSpace();
  return space ? [` and ${column} = ?`, [space]] : ["", []];
}

/**
 * The space a row is written in: the current one. A row of another space is never overwritten nor deleted from a
 * request (the id is known only to its owner, but the check costs nothing). The scheduler keeps the row's space.
 */
function writeSpace(table: "accounts" | "media" | "posts" | "projects", id: string): string {
  const space = currentSpace();
  const row = db().prepare(`select space_id from ${table} where id = ?`).get(id) as { space_id: string } | undefined;
  if (row && space && row.space_id !== space) throw new Error("Introuvable");
  return row?.space_id ?? space ?? MAIN_SPACE;
}

/** The space of a project; Antoine's for none or an unknown one (jobs without a project are his). */
export function spaceOfProject(id?: string): string {
  if (!id) return MAIN_SPACE;
  const row = db().prepare("select space_id from projects where id = ?").get(id) as { space_id: string } | undefined;
  return row?.space_id ?? MAIN_SPACE;
}

/** The space of accounts (the first one known), for a post the scheduler creates outside any request. */
function spaceOfAccounts(ids: string[]): string | undefined {
  for (const id of ids) {
    const row = db().prepare("select space_id from accounts where id = ?").get(id) as { space_id: string } | undefined;
    if (row) return row.space_id;
  }
  return undefined;
}

export type Space = { id: string; name: string; createdAt: string };
export type SpaceMember = {
  email: string;
  spaceId: string;
  name?: string;
  /** admin, createur or valide (METRI-73); "owner" from before the roles reads as admin. */
  role: string;
  createdAt: string;
  /** Not signed in yet: the invitation holds until then. */
  inviteUntil?: string;
  invitedBy?: string;
  joinedAt?: string;
};

const MEMBER_COLUMNS = "email, space_id as spaceId, name, role, created_at as createdAt, invite_until as inviteUntil, invited_by as invitedBy, joined_at as joinedAt";
const cleanMember = (m: SpaceMember | undefined) => m && (Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null)) as SpaceMember);

export function listSpaces(): Space[] {
  return (db().prepare("select id, name, created_at as createdAt from spaces order by created_at").all() as Space[]);
}

export function createSpace(name: string): Space {
  const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "espace";
  const id = `${base}-${crypto.randomUUID().slice(0, 6)}`;
  const space = { id, name: name.trim().slice(0, 80) || "Espace", createdAt: new Date().toISOString() };
  db().prepare("insert into spaces (id, name, created_at) values (@id, @name, @createdAt)").run(space);
  return space;
}

export function memberOf(email: string): SpaceMember | undefined {
  return cleanMember(db().prepare(`select ${MEMBER_COLUMNS} from space_members where email = ?`).get(email.trim().toLowerCase()) as SpaceMember | undefined);
}

export function listMembers(spaceId?: string): SpaceMember[] {
  const sql = `select ${MEMBER_COLUMNS} from space_members`;
  return ((spaceId ? db().prepare(`${sql} where space_id = ? order by created_at`).all(spaceId) : db().prepare(`${sql} order by created_at`).all()) as SpaceMember[]).map((m) => cleanMember(m)!);
}

export function removeMember(email: string) {
  db().prepare("delete from space_members where email = ?").run(email.trim().toLowerCase());
  writeMembers(listMembers());
}

export function renameSpace(id: string, name: string) {
  db().prepare("update spaces set name = ? where id = ?").run(name.trim().slice(0, 80) || "Espace", id);
}

/**
 * Puts a person in a space with a role. An invitation (`invite`) holds until its date and waits for their first
 * sign-in; without it, they are in at once (the person who made their own space when signing in).
 */
export function addMember(email: string, spaceId: string, name?: string, role = "admin", invite?: { until: string; by?: string }) {
  const now = new Date().toISOString();
  db()
    .prepare(
      `insert into space_members (email, space_id, name, role, created_at, invite_until, invited_by, joined_at) values (?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(email) do update set space_id = excluded.space_id, name = coalesce(excluded.name, space_members.name), role = excluded.role,
         invite_until = excluded.invite_until, invited_by = excluded.invited_by, joined_at = excluded.joined_at, created_at = excluded.created_at`,
    )
    .run(email.trim().toLowerCase(), spaceId, name ?? null, role, now, invite?.until ?? null, invite?.by ?? null, invite ? null : now);
  writeMembers(listMembers());
}

export function setMemberRole(email: string, role: string) {
  db().prepare("update space_members set role = ? where email = ?").run(role, email.trim().toLowerCase());
  writeMembers(listMembers());
}

/** Their first sign-in: the invitation is used. */
export function markJoined(email: string) {
  db().prepare("update space_members set joined_at = ?, invite_until = null where email = ? and joined_at is null").run(new Date().toISOString(), email.trim().toLowerCase());
}

/* ---------- Accounts ---------- */

type AccountRow = {
  id: string;
  network: Account["network"];
  name: string;
  handle: string;
  hue: number;
  followers: number;
  connected: number;
  avatar_url: string | null;
  external_id: string | null;
  provider_kind: string | null;
};

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  network: r.network,
  name: r.name,
  handle: r.handle,
  hue: r.hue,
  followers: r.followers,
  connected: !!r.connected,
  avatarUrl: r.avatar_url ?? undefined,
  externalId: r.external_id ?? undefined,
  providerKind: r.provider_kind ?? undefined,
});

export function listAccounts(): Account[] {
  const [where, args] = scope();
  return (db().prepare(`select * from accounts where 1${where} order by network, name`).all(...args) as AccountRow[]).map(toAccount);
}

export function upsertAccount(a: Account) {
  const spaceId = writeSpace("accounts", a.id);
  db()
    .prepare(
      `insert into accounts (id, network, name, handle, hue, followers, connected, avatar_url, external_id, provider_kind, space_id)
       values (@id, @network, @name, @handle, @hue, @followers, @connected, @avatarUrl, @externalId, @providerKind, @spaceId)
       on conflict(id) do update set network=excluded.network, name=excluded.name, handle=excluded.handle,
         followers=excluded.followers, connected=excluded.connected, avatar_url=excluded.avatar_url, external_id=excluded.external_id,
         provider_kind=excluded.provider_kind`,
    )
    .run({ ...a, connected: a.connected ? 1 : 0, avatarUrl: a.avatarUrl ?? null, externalId: a.externalId ?? null, providerKind: a.providerKind ?? null, spaceId });
}

/** Only the follower count, so a refresh never writes back an older name or avatar. */
export function setAccountFollowers(id: string, followers: number) {
  const [where, args] = scope();
  db().prepare(`update accounts set followers = ? where id = ?${where}`).run(followers, id, ...args);
}

export function deleteAccount(id: string) {
  writeSpace("accounts", id);
  db().prepare("delete from accounts where id = ?").run(id);
  for (const t of ["account_stats", "post_stats", "follower_history"]) db().prepare(`delete from ${t} where account_id = ?`).run(id);
  for (const p of listProjects()) if (p.accountIds.includes(id)) saveProject({ ...p, accountIds: p.accountIds.filter((a) => a !== id) });
}

/* ---------- Projects ---------- */

type ProjectRow = { id: string; name: string; hue: number; account_ids: string; position: number };

const toProject = (r: ProjectRow): Project => ({ id: r.id, name: r.name, hue: r.hue, accountIds: JSON.parse(r.account_ids) });

export function listProjects(): Project[] {
  const [where, args] = scope();
  return (db().prepare(`select * from projects where 1${where} order by position, name`).all(...args) as ProjectRow[]).map(toProject);
}

export function saveProject(p: Project) {
  const spaceId = writeSpace("projects", p.id);
  db()
    .prepare(
      `insert into projects (id, name, hue, account_ids, position, space_id)
       values (@id, @name, @hue, @accountIds, (select coalesce(max(position), 0) + 1 from projects), @spaceId)
       on conflict(id) do update set name=excluded.name, hue=excluded.hue, account_ids=excluded.account_ids`,
    )
    .run({ id: p.id, name: p.name, hue: p.hue, accountIds: JSON.stringify(p.accountIds), spaceId });
}

export function deleteProject(id: string) {
  writeSpace("projects", id);
  db().prepare("delete from projects where id = ?").run(id);
}

/* ---------- Media ---------- */

type MediaRow = {
  id: string;
  title: string;
  duration: number;
  aspect: Media["aspect"];
  source: Media["source"];
  created_at: string;
  hues: string;
  file: string | null;
  /** Feed cover image (file name in data/media), when there is one. */
  cover?: string | null;
  kind?: Media["kind"] | null;
  width?: number | null;
  height?: number | null;
  design?: string | null;
};

const parseDesign = (raw?: string | null) => {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Media["design"];
  } catch {
    return undefined;
  }
};

const toMedia = (r: MediaRow): Media => ({
  id: r.id,
  title: r.title,
  kind: r.kind === "image" ? "image" : "video",
  width: r.width ?? undefined,
  height: r.height ?? undefined,
  mime: mimeOfFile(r.file),
  duration: r.duration,
  aspect: r.aspect,
  source: r.source,
  createdAt: r.created_at,
  hues: JSON.parse(r.hues),
  url: r.file ? `/api/media/${r.id}/file` : undefined,
  // The file name changes with each new cover, so browsers never show an old one.
  cover: r.cover ? `/api/media/${r.id}/cover?v=${encodeURIComponent(r.cover)}` : undefined,
  design: parseDesign(r.design),
});

export function setMediaCover(id: string, cover: string | null) {
  const [where, args] = scope();
  db().prepare(`update media set cover = ? where id = ?${where}`).run(cover, id, ...args);
}

export function listMedia(): Media[] {
  const [where, args] = scope();
  return (db().prepare(`select * from media where 1${where} order by created_at desc`).all(...args) as MediaRow[]).map(toMedia);
}

/** One library item as the app sees it, or undefined. */
export function getMedia(id: string): Media | undefined {
  const r = getMediaRow(id);
  return r && toMedia(r);
}

export function getMediaRow(id: string) {
  const [where, args] = scope();
  return db().prepare(`select * from media where id = ?${where}`).get(id, ...args) as MediaRow | undefined;
}

export function insertMedia(m: Media & { file?: string }) {
  db()
    .prepare(
      `insert or ignore into media (id, title, duration, aspect, source, created_at, hues, file, kind, width, height, design, space_id)
       values (@id, @title, @duration, @aspect, @source, @createdAt, @hues, @file, @kind, @width, @height, @design, @spaceId)`,
    )
    .run({
      ...m,
      hues: JSON.stringify(m.hues),
      file: m.file ?? null,
      kind: m.kind ?? "video",
      width: m.width ?? null,
      height: m.height ?? null,
      design: m.design ? JSON.stringify(m.design) : null,
      spaceId: currentSpace() ?? MAIN_SPACE,
    });
}

/* ---------- Posts ---------- */

type PostRow = {
  id: string;
  account_ids: string;
  caption: string;
  media_id: string | null;
  scheduled_at: string;
  status: Post["status"];
  origin: Post["origin"];
  results: string | null;
  error: string | null;
  youtube: string | null;
  format?: string | null;
  media_ids?: string | null;
  prepared_by?: string | null;
  created_at?: string | null;
  review?: string | null;
  attempts?: number | null;
  retry_at?: string | null;
  alerted_at?: string | null;
  design?: string | null;
};

const toPost = (r: PostRow): Post => ({
  id: r.id,
  accountIds: JSON.parse(r.account_ids),
  caption: r.caption,
  mediaId: r.media_id ?? undefined,
  mediaIds: r.media_ids ? JSON.parse(r.media_ids) : undefined,
  format: r.format === "story" ? "story" : undefined,
  scheduledAt: r.scheduled_at,
  status: r.status,
  origin: r.origin,
  results: r.results ? JSON.parse(r.results) : undefined,
  error: r.error ?? undefined,
  youtube: r.youtube ? JSON.parse(r.youtube) : undefined,
  preparedBy: r.prepared_by ?? undefined,
  createdAt: r.created_at ?? undefined,
  review: r.review ? JSON.parse(r.review) : undefined,
  attempts: r.attempts ?? undefined,
  retryAt: r.retry_at ?? undefined,
  alertedAt: r.alerted_at ?? undefined,
  design: parseDesign(r.design) as Post["design"],
});

export function listPosts(): Post[] {
  const [where, args] = scope();
  return (db().prepare(`select * from posts where 1${where} order by scheduled_at`).all(...args) as PostRow[]).map(toPost);
}

export function getPost(id: string): Post | undefined {
  const [where, args] = scope();
  const r = db().prepare(`select * from posts where id = ?${where}`).get(id, ...args) as PostRow | undefined;
  return r && toPost(r);
}

export function savePost(p: Post) {
  const conn = db();
  const known = !!db().prepare("select 1 from posts where id = ?").get(p.id);
  // A new post made outside a request (Monday ideas, imports) goes to the space of its accounts.
  const spaceId = !known && !currentSpace() ? (spaceOfAccounts(p.accountIds) ?? MAIN_SPACE) : writeSpace("posts", p.id);
  // The history is written with the post, from what changed since the saved version.
  const before = conn.prepare("select * from posts where id = ?").get(p.id) as PostRow | undefined;
  const events = diffPost(before && toPost(before), p);
  conn.transaction(() => {
    writePost(p, spaceId);
    addPostEvents(p.id, events);
  })();
}

function writePost(p: Post, spaceId: string) {
  db()
    .prepare(
      `insert into posts (id, account_ids, caption, media_id, media_ids, scheduled_at, status, origin, results, error, youtube, format, prepared_by, created_at, review, attempts, retry_at, alerted_at, design, updated_at, space_id)
       values (@id, @accountIds, @caption, @mediaId, @mediaIds, @scheduledAt, @status, @origin, @results, @error, @youtube, @format, @preparedBy, @createdAt, @review, @attempts, @retryAt, @alertedAt, @design, @now, @spaceId)
       on conflict(id) do update set account_ids=excluded.account_ids, caption=excluded.caption, media_id=excluded.media_id, media_ids=excluded.media_ids,
         scheduled_at=excluded.scheduled_at, status=excluded.status, origin=excluded.origin, results=excluded.results,
         error=excluded.error, youtube=excluded.youtube, format=excluded.format, prepared_by=excluded.prepared_by,
         created_at=coalesce(posts.created_at, excluded.created_at), review=excluded.review, attempts=excluded.attempts,
         retry_at=excluded.retry_at, alerted_at=excluded.alerted_at, design=excluded.design, updated_at=excluded.updated_at`,
    )
    .run({
      ...p,
      accountIds: JSON.stringify(p.accountIds),
      // A carousel keeps its first media in media_id, so older code still finds a thumbnail.
      mediaId: p.mediaIds?.[0] ?? p.mediaId ?? null,
      mediaIds: p.mediaIds && p.mediaIds.length > 1 ? JSON.stringify(p.mediaIds) : null,
      results: p.results ? JSON.stringify(p.results) : null,
      error: p.error ?? null,
      youtube: p.youtube ? JSON.stringify(p.youtube) : null,
      format: p.format === "story" ? "story" : null,
      preparedBy: p.preparedBy ?? null,
      createdAt: p.createdAt ?? new Date().toISOString(),
      review: p.review && (p.review.notes.length || p.review.versions.length || p.review.remake || p.review.idea) ? JSON.stringify(p.review) : null,
      attempts: p.attempts ?? null,
      retryAt: p.retryAt ?? null,
      alertedAt: p.alertedAt ?? null,
      design: p.design ? JSON.stringify(p.design) : null,
      now: new Date().toISOString(),
      spaceId,
    });
}

export function deletePost(id: string) {
  writeSpace("posts", id);
  db().prepare("delete from posts where id = ?").run(id);
  db().prepare("delete from post_events where post_id = ?").run(id);
}

type PostEventRow = { at: string; kind: PostEvent["kind"]; account_id: string | null; text: string; detail: string | null };

export function addPostEvents(postId: string, events: PostEvent[]) {
  if (!events.length) return;
  const put = db().prepare("insert into post_events (post_id, at, kind, account_id, text, detail) values (?, ?, ?, ?, ?, ?)");
  // A network answer can be long (an HTML error page): 2000 characters are enough to understand it.
  for (const e of events) put.run(postId, e.at, e.kind, e.accountId ?? null, e.text, e.detail?.slice(0, 2000) ?? null);
}

/** The history of a post, oldest first. */
export function listPostEvents(postId: string): PostEvent[] {
  if (currentSpace() && !getPost(postId)) return [];
  return (db().prepare("select at, kind, account_id, text, detail from post_events where post_id = ? order by id").all(postId) as PostEventRow[]).map((r) => ({
    at: r.at,
    kind: r.kind,
    accountId: r.account_id ?? undefined,
    text: r.text,
    detail: r.detail ?? undefined,
  }));
}

/**
 * Atomically claims posts that are due, and failed posts whose automatic retry has come, so two ticks never
 * publish the same post.
 */
export function claimDuePosts(now = new Date()): Post[] {
  const conn = db();
  const tx = conn.transaction(() => {
    const rows = conn
      .prepare("select * from posts where status = 'scheduled' and scheduled_at <= ? order by scheduled_at limit 20")
      .all(now.toISOString()) as PostRow[];
    const mark = conn.prepare("update posts set status = 'publishing', updated_at = ? where id = ? and status = 'scheduled'");
    const due = rows.filter((r) => mark.run(now.toISOString(), r.id).changes === 1).map((r) => ({ ...toPost(r), status: "publishing" as const }));
    // Failed posts whose automatic retry has come.
    const again = conn
      .prepare("select * from posts where status = 'failed' and retry_at is not null and retry_at <= ? order by retry_at limit 20")
      .all(now.toISOString()) as PostRow[];
    const markAgain = conn.prepare("update posts set status = 'publishing', retry_at = null, updated_at = ? where id = ? and status = 'failed' and retry_at is not null");
    const retried = again
      .filter((r) => markAgain.run(now.toISOString(), r.id).changes === 1)
      .map((r) => ({ ...toPost(r), status: "publishing" as const, retryAt: undefined }));
    return [...due, ...retried];
  });
  return tx();
}

/** Posts stuck in "publishing" after a crash go back to the queue. */
export function releaseStuckPosts(olderThanMinutes = 10) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const stuck = db().prepare("select id from posts where status = 'publishing' and updated_at < ?").all(cutoff) as { id: string }[];
  if (!stuck.length) return;
  db().prepare("update posts set status = 'scheduled' where status = 'publishing' and updated_at < ?").run(cutoff);
  const now = new Date().toISOString();
  for (const { id } of stuck) addPostEvents(id, [{ at: now, kind: "requeued", text: `Envoi bloqué depuis plus de ${olderThanMinutes} min : remis dans la file` }]);
}

/* ---------- Statistics ---------- */

export function listAccountStats(): AccountStats[] {
  const [where, args] = scope("(select space_id from accounts where accounts.id = account_id)");
  return (db().prepare(`select data from account_stats where 1${where}`).all(...args) as { data: string }[]).map((r) => JSON.parse(r.data));
}

/** Keeps the last good numbers when a refresh only brings an error. */
export function saveAccountStats(s: AccountStats) {
  const old = db().prepare("select data from account_stats where account_id = ?").get(s.accountId) as { data: string } | undefined;
  const merged: AccountStats = s.error && old ? { ...(JSON.parse(old.data) as AccountStats), error: s.error } : s;
  db()
    .prepare("insert into account_stats (account_id, data) values (?, ?) on conflict(account_id) do update set data = excluded.data")
    .run(s.accountId, JSON.stringify(merged));
  if (!s.error && s.followers !== undefined) {
    db()
      .prepare("insert into follower_history (account_id, day, followers) values (?, ?, ?) on conflict(account_id, day) do update set followers = excluded.followers")
      .run(s.accountId, s.fetchedAt.slice(0, 10), s.followers);
  }
}

export function listPostStats(): PostStat[] {
  const [where, args] = scope("(select space_id from accounts where accounts.id = account_id)");
  return (db().prepare(`select data from post_stats where 1${where}`).all(...args) as { data: string }[]).map((r) => JSON.parse(r.data));
}

/** Adds or updates the posts just read for one account. Older posts keep their last numbers. */
export function savePostStats(accountId: string, posts: PostStat[]) {
  const conn = db();
  const tx = conn.transaction(() => {
    const put = conn.prepare("insert into post_stats (account_id, external_id, data) values (?, ?, ?) on conflict(account_id, external_id) do update set data = excluded.data");
    for (const p of posts) put.run(accountId, p.externalId, JSON.stringify(p));
    // Posts older than 90 days are no longer shown anywhere.
    const cutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
    conn.prepare("delete from post_stats where account_id = ? and json_extract(data, '$.publishedAt') < ?").run(accountId, cutoff);
  });
  tx();
}

export function listFollowerHistory(): { accountId: string; day: string; followers: number }[] {
  const [where, args] = scope("(select space_id from accounts where accounts.id = account_id)");
  return db().prepare(`select account_id as accountId, day, followers from follower_history where day >= date('now', '-90 days')${where} order by day`).all(...args) as {
    accountId: string;
    day: string;
    followers: number;
  }[];
}
