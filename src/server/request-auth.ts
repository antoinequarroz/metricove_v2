import "server-only";
import { safeEqual, SESSION_COOKIE } from "./auth";
import { currentSessionToken, mediaSecret } from "./password";
import { ALL_SPACES, MAIN_SPACE, SPACE_COOKIE, spaceSession, verifySpace } from "./space";
import { roleRefusal } from "./roles";
import { MEMBER_COOKIE, memberRole, memberSpace } from "./space-members";
import { isWorkerRoute, workerOfToken } from "./worker-tokens";

/**
 * The middleware's check, for routes it skips: the session cookie, or "Authorization: Bearer <API_TOKEN>".
 * Next 15.5 reads the body of every request that goes through a Node.js middleware, and the route then
 * finds it used up ("Response body object should not be disturbed or locked"). Upload chunks skip the
 * middleware for that reason, and check here instead. Returns the space of the request (METRI-72), or false.
 */
export async function requestSpace(req: Request): Promise<string | false> {
  const expected = await currentSessionToken();
  if (!expected) return MAIN_SPACE;
  const apiToken = process.env.API_TOKEN;
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (apiToken && bearer && safeEqual(bearer, apiToken)) return MAIN_SPACE;
  // A render machine's token (METRI-69), on the routes a worker calls: it works for every space.
  if (bearer && isWorkerRoute(req.method, new URL(req.url).pathname) && workerOfToken(bearer)) return ALL_SPACES;
  const read = (name: string) => {
    const prefix = `${name}=`;
    const v = (req.headers.get("cookie") ?? "")
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(prefix))
      ?.slice(prefix.length);
    return v ? decodeURIComponent(v) : undefined;
  };
  const cookie = read(SESSION_COOKIE);
  if (!cookie) return false;
  if (safeEqual(cookie, expected)) return MAIN_SPACE;
  // A person signed in into their own space (METRI-72), while they are still one of its members.
  const space = verifySpace(read(SPACE_COOKIE), mediaSecret());
  const email = read(MEMBER_COOKIE);
  if (!space || space === ALL_SPACES || !email || memberSpace(email) !== space) return false;
  // Their role (METRI-73): « valide seulement » sends no file.
  if (roleRefusal(memberRole(email), req.method, new URL(req.url).pathname)) return false;
  return safeEqual(cookie, spaceSession(expected, space, email)) ? space : false;
}
