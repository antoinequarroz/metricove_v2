import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { headers, type UnsafeUnwrappedHeaders } from "next/headers";
import { mediaSecret } from "./password";
import { type Role, ROLE_HEADER, verifyRole } from "./roles";

/**
 * Espaces clients (METRI-72): every project, account, media and post belongs to one space, and a request only
 * sees its own. Antoine's space is "main": everything that existed before spaces went there.
 *
 * Who is in which space is decided by the middleware (cookie of the session, token of the agent) and passed to the
 * route as a signed header, so a browser can't choose its space by sending the header itself. The database reads
 * it through currentSpace(): a request without a valid header is in "main"; the scheduler and the render machines,
 * outside any space, see every space (null).
 */

export const MAIN_SPACE = "main";
export const SPACE_HEADER = "x-metricove-space";
export const SPACE_COOKIE = "mc_space";
/** The client space Antoine is looking at (Réglages → Clients → Ouvrir), signed; his own session stays his. */
export const VIEW_COOKIE = "mc_view";
/** The render machines work for every space: their requests are not narrowed to one. */
export const ALL_SPACES = "*";

const ID = /^[a-z0-9-]{1,40}$/;
export const isSpaceId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

const als = new AsyncLocalStorage<string>();

/** Runs `fn` as a request of `space` (MCP keys, tests, scripts). */
export const runInSpace = <T>(space: string, fn: () => T): T => als.run(space, fn);

/** `space.signature`, for the header and the cookie. The signature is an HMAC with the app's secret. */
export function signSpace(space: string, secret: string) {
  return `${space}.${crypto.createHmac("sha256", `space:${secret}`).update(space).digest("base64url")}`;
}

export function verifySpace(value: string | null | undefined, secret: string): string | undefined {
  if (!value || !secret) return undefined;
  const dot = value.lastIndexOf(".");
  const space = value.slice(0, dot);
  if (dot < 1 || !(space === ALL_SPACES || isSpaceId(space))) return undefined;
  const expected = signSpace(space, secret);
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? space : undefined;
}


/**
 * The session of a person signed in with the Compte Postmelo into a space other than "main": derived from the
 * password session, the space and the person, so removing the space cookie never falls back to Antoine's space, and
 * a person removed from the space (space-members.ts) is out at once.
 */
export const spaceSession = (session: string, space: string, email: string) =>
  crypto.createHmac("sha256", `session:${session}`).update(`${space}\n${email.toLowerCase()}`).digest("base64url");

/**
 * The space the current code works for: a string narrows every read and write to that space, null means every
 * space (the scheduler, the render machines). Outside a request and outside runInSpace: null.
 */
export function currentSpace(): string | null {
  const s = als.getStore();
  if (s) return s === ALL_SPACES ? null : s;
  let raw: string | null;
  try {
    raw = (headers() as unknown as UnsafeUnwrappedHeaders).get(SPACE_HEADER);
  } catch {
    // No request: the scheduler, a script.
    return null;
  }
  const space = verifySpace(raw, mediaSecret());
  if (space === ALL_SPACES) return null;
  return space ?? MAIN_SPACE;
}

/**
 * The role of the current request in its space (METRI-73). The middleware signs it with the space; without it (the
 * scheduler, scripts, runInSpace, routes the middleware skips, which check their own access) the code acts as admin.
 */
export function currentRole(): Role {
  if (als.getStore()) return "admin";
  let h: { get(name: string): string | null };
  try {
    h = headers() as unknown as UnsafeUnwrappedHeaders;
  } catch {
    return "admin";
  }
  const raw = h.get(ROLE_HEADER);
  if (!raw) return "admin";
  const space = verifySpace(h.get(SPACE_HEADER), mediaSecret());
  // A header that does not match its space: the least of the roles.
  return (space && verifyRole(raw, space, mediaSecret())) || "valide";
}
