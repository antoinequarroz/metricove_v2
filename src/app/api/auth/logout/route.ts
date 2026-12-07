import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/server/auth";
import { SPACE_COOKIE, VIEW_COOKIE } from "@/server/space";
import { MEMBER_COOKIE } from "@/server/space-members";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(SPACE_COOKIE);
  res.cookies.delete(MEMBER_COOKIE);
  res.cookies.delete(VIEW_COOKIE);
  return res;
}
