import { NextResponse } from "next/server";
import { requestSpace } from "@/server/request-auth";
import { appendUpload, completeDirectUpload, getUpload, UploadError } from "@/server/montage";
import { runInSpace } from "@/server/space";

type Ctx = { params: Promise<{ id: string }> };

const denied = () => NextResponse.json({ error: "Non autorisé" }, { status: 401 });
const failed = (e: unknown) => NextResponse.json({ error: (e as Error).message }, { status: e instanceof UploadError ? e.status : 500 });

/** Where an upload stands, to resume it. Another space's upload is not found (METRI-72). */
export async function GET(req: Request, { params }: Ctx) {
  const space = await requestSpace(req);
  if (space === false) return denied();
  const { id } = await params;
  const u = runInSpace(space, () => getUpload(id));
  if (!u) return NextResponse.json({ error: "Envoi introuvable" }, { status: 404 });
  return NextResponse.json({ received: u.received, size: u.size });
}

/** Adds one chunk (8 MB maximum) at ?offset=. */
export async function PUT(req: Request, { params }: Ctx) {
  const space = await requestSpace(req);
  if (space === false) return denied();
  const { id } = await params;
  const offset = Number(new URL(req.url).searchParams.get("offset") ?? "0");
  try {
    const chunk = Buffer.from(await req.arrayBuffer());
    return NextResponse.json(runInSpace(space, () => appendUpload(id, offset, chunk)));
  } catch (e) {
    return failed(e);
  }
}

/** A direct upload (METRI-68) is in the bucket: checks its size there and makes it ready to be taken. */
export async function POST(req: Request, { params }: Ctx) {
  const space = await requestSpace(req);
  if (space === false) return denied();
  const { id } = await params;
  try {
    return NextResponse.json(await runInSpace(space, () => completeDirectUpload(id)));
  } catch (e) {
    return failed(e);
  }
}
