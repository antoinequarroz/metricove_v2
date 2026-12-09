// Who may enter which client space (METRI-72): a copy of the space_members table in DATA_DIR/space-members.json,
// rewritten at each change. The middleware reads it (Node runtime, no database there, as for the password and the
// worker tokens), so removing a person or moving them to another space closes their session at their next request.
import fs from "node:fs";
import path from "node:path";
import { asRole, type Role } from "./roles";

/** The cookie that names the person of a client-space session (their e-mail); the session itself is bound to it. */
export const MEMBER_COOKIE = "mc_member";

const file = () => path.join(path.resolve(process.env.DATA_DIR ?? "./data"), "space-members.json");

// email → space (METRI-72), or { space, role } since the roles (METRI-73).
type Entry = string | { space: string; role: string };
let cache: { mtime: number; data: Record<string, Entry> } | undefined;

function entry(email: string | undefined): Entry | undefined {
  if (!email) return undefined;
  let mtime: number;
  try {
    mtime = fs.statSync(file()).mtimeMs;
  } catch {
    return undefined;
  }
  if (cache?.mtime !== mtime) {
    try {
      cache = { mtime, data: JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, Entry> };
    } catch {
      return undefined;
    }
  }
  return Object.hasOwn(cache.data, email.toLowerCase()) ? cache.data[email.toLowerCase()] : undefined;
}

/** The space a person may enter, by e-mail; undefined when they are no longer a member. */
export function memberSpace(email: string | undefined): string | undefined {
  const e = entry(email);
  return typeof e === "string" ? e : e?.space;
}

/** Their role in that space (METRI-73); read at each request, so a change applies at once. */
export function memberRole(email: string | undefined): Role {
  const e = entry(email);
  return asRole(typeof e === "string" ? undefined : e?.role);
}

/** Rewrites the copy (atomically: a request never reads half a file). */
export function writeMembers(members: { email: string; spaceId: string; role?: string }[]) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(members.map((m) => [m.email.toLowerCase(), { space: m.spaceId, role: asRole(m.role) }]))));
  fs.renameSync(tmp, target);
}
