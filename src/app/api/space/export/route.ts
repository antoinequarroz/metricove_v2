import { NextResponse } from "next/server";
import { currentSpace, MAIN_SPACE } from "@/server/space";
import { exportResponse, exportSpace } from "@/server/space-data";

export const dynamic = "force-dynamic";

/** Everything the space holds, as a JSON file (METRI-80). Admins of the space only (the middleware). */
export function GET() {
  const space = currentSpace() ?? MAIN_SPACE;
  const data = space === MAIN_SPACE ? undefined : exportSpace(space);
  if (!data) return NextResponse.json({ error: "L'export est fait pour les espaces clients" }, { status: 400 });
  return exportResponse(data);
}
