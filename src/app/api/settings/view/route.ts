import { NextResponse } from "next/server";
import { listSpaces } from "@/server/db";
import { mediaSecret, SESSION_MAX_AGE } from "@/server/password";
import { MAIN_SPACE, signSpace, VIEW_COOKIE } from "@/server/space";

/**
 * Antoine opens a client's space (METRI-72): { spaceId }. The app then shows that space (its projects, posts,
 * media) until he comes back; Réglages and what belongs to the whole app stay his.
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { spaceId?: unknown };
  const id = typeof b.spaceId === "string" ? b.spaceId : "";
  if (!listSpaces().some((s) => s.id === id)) return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  const res = NextResponse.json({ ok: true });
  if (id === MAIN_SPACE) res.cookies.delete(VIEW_COOKIE);
  else res.cookies.set(VIEW_COOKIE, signSpace(id, mediaSecret()), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_MAX_AGE });
  return res;
}

/** Back to his own space. */
export function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(VIEW_COOKIE);
  return res;
}
