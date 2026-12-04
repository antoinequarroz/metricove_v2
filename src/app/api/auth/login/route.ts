import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/server/auth";
import { SPACE_COOKIE, VIEW_COOKIE } from "@/server/space";
import { MEMBER_COOKIE } from "@/server/space-members";
import { checkPassword, currentSessionToken, passwordRequired, SESSION_MAX_AGE } from "@/server/password";

export async function POST(req: Request) {
  const { password: given } = (await req.json().catch(() => ({}))) as { password?: unknown };
  if (!passwordRequired()) return NextResponse.json({ ok: true });
  if (!(await checkPassword(given))) {
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.json({ error: "Mot de passe incorrect" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, (await currentSessionToken())!, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  // The password is Antoine's: his space ("main"), whatever space the browser was in before.
  res.cookies.delete(SPACE_COOKIE);
  res.cookies.delete(MEMBER_COOKIE);
  res.cookies.delete(VIEW_COOKIE);
  return res;
}
