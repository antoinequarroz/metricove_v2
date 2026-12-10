import { NextResponse, type NextRequest } from "next/server";
import { safeEqual, SESSION_COOKIE, validMediaSignature } from "./server/auth";
import { currentSessionToken, mediaSecret } from "./server/password";
import { ALL_SPACES, MAIN_SPACE, signSpace, SPACE_COOKIE, SPACE_HEADER, spaceSession, verifySpace, VIEW_COOKIE } from "./server/space";
import { MEMBER_COOKIE, memberRole, memberSpace } from "./server/space-members";
import { type Role, ROLE_HEADER, roleRefusal, signRole } from "./server/roles";
import { isWorkerRoute, WORKER_TOKEN_PREFIX, workerOfToken } from "./server/worker-tokens";

/** Routes of the whole app, not of one space (METRI-72, first part): only Antoine's space reaches them. */
const MAIN_ONLY = /^\/(api\/(settings|mcp\/keys|hermes|montage\/rushes|montage\/worker|library|broll|oauth\/authorize)|oauth\/authorize)(\/|$)/;

/**
 * Lets the request through, in a space (METRI-72): the route reads it from a header the middleware signs, and a
 * header sent by the browser itself is always removed. Without a space, the route decides (the MCP server).
 */
function pass(req: NextRequest, space?: string, role: Role = "admin") {
  const headers = new Headers(req.headers);
  headers.delete(SPACE_HEADER);
  headers.delete(ROLE_HEADER);
  if (space) headers.set(SPACE_HEADER, signSpace(space, mediaSecret()));
  // Its role in that space (METRI-73), signed with the space; Antoine, his token and the render machines are admins.
  if (space) headers.set(ROLE_HEADER, signRole(space, role, mediaSecret()));
  return NextResponse.next({ request: { headers } });
}

// Everything is private once a password is set (APP_PASSWORD, or the one changed in Réglages).
// Scripts (Hermes, Claude Code) can use "Authorization: Bearer <API_TOKEN>" on /api routes.
export async function middleware(req: NextRequest) {
  // Called by AI agents and their servers, never with the cookie: the MCP server (it checks its own
  // key), the OAuth discovery documents and the code exchange, the public feed of published videos and Stripe's webhook (it checks its own signature). The consent page itself stays private.
  if (/^\/(mcp|api\/mcp|api\/oauth\/(register|token|metadata|protected-resource)|api\/public\/videos|api\/billing\/webhook|\.well-known\/.*)$/.test(req.nextUrl.pathname)) return pass(req);

  const expected = await currentSessionToken();
  if (!expected) return pass(req, MAIN_SPACE);

  const apiToken = process.env.API_TOKEN;
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (apiToken && bearer && req.nextUrl.pathname.startsWith("/api/") && safeEqual(bearer, apiToken)) return pass(req, MAIN_SPACE);

  // A render machine's own token (METRI-69): only the routes a worker calls, and only while it is not revoked.
  if (bearer?.startsWith(WORKER_TOKEN_PREFIX) && req.nextUrl.pathname.startsWith("/api/")) {
    // A render machine works for every space.
    if (isWorkerRoute(req.method, req.nextUrl.pathname) && workerOfToken(bearer)) return pass(req, ALL_SPACES);
    return NextResponse.json({ error: "Jeton de machine de rendu refusé (révoqué, inconnu, ou route hors du travail d'un worker)" }, { status: 401 });
  }

  // Signed, expiring video links, for Instagram, Facebook and Co. to download the video.
  // Covers are signed with "<id>:cover", so a video link can't be reused for its cover and the other way round.
  const media = req.nextUrl.pathname.match(/^\/api\/media\/([^/]+)\/(file|cover)$/);
  const signed = media && (media[2] === "file" ? media[1] : `${media[1]}:cover`);
  if ((req.method === "GET" || req.method === "HEAD") && signed && (await validMediaSignature(signed, req.nextUrl.searchParams.get("exp"), req.nextUrl.searchParams.get("sig"), mediaSecret())))
    return pass(req, ALL_SPACES);

  const cookie = req.cookies.get(SESSION_COOKIE)?.value;
  // The space of the person signed in: set at sign-in, signed; the password is Antoine's ("main").
  if (cookie && safeEqual(cookie, expected)) {
    // Antoine looking at a client's space: the app shows that space; what belongs to the whole app stays his.
    const view = verifySpace(req.cookies.get(VIEW_COOKIE)?.value, mediaSecret());
    return pass(req, view && view !== ALL_SPACES && !MAIN_ONLY.test(req.nextUrl.pathname) ? view : MAIN_SPACE);
  }
  // Someone else, signed in with the Compte Postmelo: a session bound to their space and to them (METRI-72), valid
  // while they are still a member of that space.
  const space = verifySpace(req.cookies.get(SPACE_COOKIE)?.value, mediaSecret());
  const email = req.cookies.get(MEMBER_COOKIE)?.value;
  if (cookie && space && space !== ALL_SPACES && email && memberSpace(email) === space && safeEqual(cookie, spaceSession(expected, space, email))) {
    // What is shared by the whole app stays Antoine's until each space has its own (réglages, clés, rushes du Mac…).
    if (MAIN_ONLY.test(req.nextUrl.pathname)) return NextResponse.json({ error: "Réservé au propriétaire de Metricove" }, { status: 403 });
    // What their role allows (METRI-73): checked here for every route, the routes check what depends on the body.
    const role = memberRole(email);
    const refused = roleRefusal(role, req.method, req.nextUrl.pathname);
    if (refused === "page") return NextResponse.redirect(new URL("/a-valider", req.url));
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });
    return pass(req, space, role);
  }

  if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const url = req.nextUrl.clone();
  // Claude asking for access: back to its consent page once signed in.
  const next = req.nextUrl.pathname === "/oauth/authorize" ? `${req.nextUrl.pathname}${req.nextUrl.search}` : "";
  url.pathname = "/login";
  url.search = next ? `?next=${encodeURIComponent(next)}` : "";
  return NextResponse.redirect(url);
}

export const config = {
  // Node runtime: the password changed in Réglages is read from a file in DATA_DIR.
  runtime: "nodejs",
  // Upload chunks check their own access (src/server/request-auth.ts): the middleware would use up their body.
  matcher: ["/((?!login|conditions|confidentialite|api/uploads|api/auth/login|api/auth/compte|_next/static|_next/image|brand/|favicon.ico|apple-icon|manifest.webmanifest).*)"],
};
