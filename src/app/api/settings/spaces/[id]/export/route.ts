import { NextResponse } from "next/server";
import { exportResponse, exportSpace } from "@/server/space-data";

export const dynamic = "force-dynamic";

/** Antoine exports a client's space (METRI-80), e.g. to send it to them. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const data = exportSpace((await params).id);
  if (!data) return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  return exportResponse(data);
}
