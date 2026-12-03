import { NextResponse } from "next/server";
import { addUploadedRush, listRushes, materializeUpload, UploadError } from "@/server/montage";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ rushes: listRushes() });
}

/** Turns a finished upload into a rush: { upload, name?, duration? }. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { upload?: string; name?: string; duration?: number };
  if (!body.upload) return NextResponse.json({ error: "Champ « upload » manquant" }, { status: 400 });
  try {
    // A direct upload (METRI-68) comes to the disk first; the rush goes to object storage later (offloadRushes).
    await materializeUpload(body.upload);
    return NextResponse.json({ rush: addUploadedRush(body.upload, body.name, body.duration) }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof UploadError ? e.status : 500 });
  }
}
