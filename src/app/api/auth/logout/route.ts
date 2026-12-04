import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/server/auth";
import { SPACE_COOKIE } from "@/server/space";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete(SPACE_COOKIE);
  return res;
}
