// Rôles dans un espace client (METRI-73). Pure: the middleware (no database there) and the routes both use it.
//
// - admin: everything in the space, its members and its networks included. Antoine is always admin in every space.
// - createur: writes posts, styles and edits, launches montages; does not touch the networks nor the members, and a
//   post they finish waits for validation unless the space lets its creators publish (Réglages → Membres).
// - valide: reads everything in the space, validates or comments the posts waiting for validation, comments an edit.

import crypto from "node:crypto";

export const ROLES = ["admin", "createur", "valide"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = { admin: "Admin", createur: "Créateur", valide: "Valide seulement" };

/** The role of a stored member; "owner" (METRI-72, before roles) is an admin. */
export const asRole = (v: unknown): Role => (ROLES.find((r) => r === v) ?? "admin");
export const isRole = (v: unknown): v is Role => ROLES.some((r) => r === v);

export const ROLE_HEADER = "x-metricove-role";

/** `role.signature`, bound to the space, so a header copied from another space or forged says nothing. */
export function signRole(space: string, role: Role, secret: string) {
  return `${role}.${crypto.createHmac("sha256", `role:${secret}`).update(`${space}\n${role}`).digest("base64url")}`;
}

export function verifyRole(value: string | null | undefined, space: string, secret: string): Role | undefined {
  if (!value || !secret) return undefined;
  const role = value.slice(0, value.indexOf("."));
  if (!isRole(role)) return undefined;
  const a = Buffer.from(value);
  const b = Buffer.from(signRole(space, role, secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? role : undefined;
}

const READ = new Set(["GET", "HEAD", "OPTIONS"]);

/** Routes only an admin of the space reaches: its networks, its members and its guided start (METRI-74). */
const ADMIN_ONLY = /^\/api\/(accounts|space)(\/|$)/;

/** What « valide seulement » may write: a decision on a post, notes on an edit, leaving. */
const VALIDATOR_WRITES: [string, RegExp][] = [
  ["POST", /^\/api\/posts\/[^/]+\/review$/],
  ["POST", /^\/api\/montage\/jobs\/[^/]+\/notes$/],
  ["PATCH", /^\/api\/montage\/jobs\/[^/]+\/notes\/[^/]+$/],
  ["DELETE", /^\/api\/montage\/jobs\/[^/]+\/notes\/[^/]+$/],
  ["POST", /^\/api\/auth\/logout$/],
];

/** Pages a « valide seulement » never opens (the app sends them to « À valider »). */
const VALIDATOR_PAGES = /^\/(videos\/(studio|ressources)|accounts|bienvenue)(\/|$)/;

/**
 * Whether a role may make this request, by method and path; the routes check what depends on the body (the action
 * of a review, the status of a post). Returns why not, or undefined.
 */
export function roleRefusal(role: Role, method: string, pathname: string): string | undefined {
  if (role === "admin") return undefined;
  if (ADMIN_ONLY.test(pathname) && !(READ.has(method) && pathname.startsWith("/api/accounts"))) return "Réservé aux admins de l'espace";
  if (role === "createur") return undefined;
  if (!pathname.startsWith("/api/")) return VALIDATOR_PAGES.test(pathname) ? "page" : undefined;
  if (READ.has(method)) return undefined;
  return VALIDATOR_WRITES.some(([m, re]) => m === method && re.test(pathname)) ? undefined : "Ton rôle permet de valider, commenter et lire, pas de modifier";
}

/** The review actions of each role: a validator approves or comments; a creator does all but approve (unless allowed). */
export function reviewRefusal(role: Role, action: string | undefined, creatorsPublish: boolean): string | undefined {
  if (role === "admin") return undefined;
  if (role === "valide") return action === "approve" || action === "comment" ? undefined : "Ton rôle permet de valider ou de commenter";
  return action === "approve" && !creatorsPublish ? "Un admin ou un valideur de l'espace valide ce post" : undefined;
}
