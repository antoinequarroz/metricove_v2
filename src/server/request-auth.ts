import "server-only";
import { safeEqual, SESSION_COOKIE } from "./auth";
import { currentSessionToken, mediaSecret } from "./password";
import { ALL_SPACES, SPACE_COOKIE, spaceSession, verifySpace } from "./space";
import { isWorkerRoute, workerOfToken } from "./worker-tokens";

/**
 * The middleware's check, for routes it skips: the session cookie, or "Authorization: Bearer <API_TOKEN>".
 * Next 15.5 reads the body of every request that goes through a Node.js middleware, and the route then
 * finds it used up ("Response body object should not be disturbed or locked"). Upload chunks skip the
 * middleware for that reason, and check here instead.
 */
export async function isAllowed(req: Request): Promise<boolean> {
  const expected = await currentSessionToken();
  if (!expected) return true;
  const apiToken = process.env.API_TOKEN;
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (apiToken && bearer && safeEqual(bearer, apiToken)) return true;
  // A render machine's token (METRI-69), on the routes a worker calls.
  if (bearer && isWorkerRoute(req.method, new URL(req.url).pathname) && workerOfToken(bearer)) return true;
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
  if (safeEqual(cookie, expected)) return true;
  // A person signed in into their own space (METRI-72).
  const space = verifySpace(read(SPACE_COOKIE), mediaSecret());
  return !!space && space !== ALL_SPACES && safeEqual(cookie, spaceSession(expected, space));
}
