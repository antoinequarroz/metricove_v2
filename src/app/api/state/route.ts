import { NextResponse } from "next/server";
import { getState } from "@/server/state";
import { viewer } from "@/server/viewer";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ ...getState(), space: await viewer() });
}
