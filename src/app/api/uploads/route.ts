import { NextResponse } from "next/server";
import { requestSpace } from "@/server/request-auth";
import { CHUNK_MAX, createUpload, UploadError } from "@/server/montage";
import { runInSpace } from "@/server/space";

/**
 * Starts a chunked upload: { name, size } → { id, chunk }. Then PUT /api/uploads/:id?offset=…
 * With { direct: true } and object storage set (METRI-68): → { id, put }. PUT the whole file to `put`, then POST /api/uploads/:id.
 * The upload belongs to the space of whoever started it (METRI-72).
 */
export async function POST(req: Request) {
  const space = await requestSpace(req);
  if (space === false) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { name?: string; size?: number; direct?: unknown };
  try {
    const up = runInSpace(space, () => createUpload(body.name ?? "video", Number(body.size), { direct: body.direct === true }));
    return NextResponse.json({ ...up, chunk: CHUNK_MAX }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof UploadError ? e.status : 500 });
  }
}
