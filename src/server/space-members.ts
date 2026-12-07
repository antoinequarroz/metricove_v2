// Who may enter which client space (METRI-72): a copy of the space_members table in DATA_DIR/space-members.json,
// rewritten at each change. The middleware reads it (Node runtime, no database there, as for the password and the
// worker tokens), so removing a person or moving them to another space closes their session at their next request.
import fs from "node:fs";
import path from "node:path";

/** The cookie that names the person of a client-space session (their e-mail); the session itself is bound to it. */
export const MEMBER_COOKIE = "mc_member";

const file = () => path.join(path.resolve(process.env.DATA_DIR ?? "./data"), "space-members.json");

let cache: { mtime: number; data: Record<string, string> } | undefined;

/** The space a person may enter, by e-mail; undefined when they are no longer a member. */
export function memberSpace(email: string | undefined): string | undefined {
  if (!email) return undefined;
  let mtime: number;
  try {
    mtime = fs.statSync(file()).mtimeMs;
  } catch {
    return undefined;
  }
  if (cache?.mtime !== mtime) {
    try {
      cache = { mtime, data: JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, string> };
    } catch {
      return undefined;
    }
  }
  return Object.hasOwn(cache.data, email.toLowerCase()) ? cache.data[email.toLowerCase()] : undefined;
}

/** Rewrites the copy (atomically: a request never reads half a file). */
export function writeMembers(members: { email: string; spaceId: string }[]) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(members.map((m) => [m.email.toLowerCase(), m.spaceId]))));
  fs.renameSync(tmp, target);
}
