import { NextResponse } from "next/server";
import { scanRushes, workerKind, workerSeen } from "@/server/montage";

/** The Mac reports the videos of its rush folder. */
export async function POST(req: Request) {
  // The list replaces the one of the Mac: the cloud has no rushes of its own and must never empty it.
  if (workerKind(req) === "cloud") return NextResponse.json({ error: "Seul le Mac envoie la liste des rushes" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { rushes?: unknown };
  if (!Array.isArray(body.rushes)) return NextResponse.json({ error: "Champ « rushes » manquant" }, { status: 400 });
  workerSeen({ worker: "mac" });
  return NextResponse.json({ count: scanRushes(body.rushes) });
}
