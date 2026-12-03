import { NextResponse } from "next/server";
import { getMediaRow } from "@/server/db";
import { localMediaPath, storedUrl } from "@/server/media-store";
import { streamFile } from "@/server/stream";

/** Streams a library video, with Range support; a file in object storage is downloaded from there (a short link). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const row = getMediaRow((await params).id);
  const stored = storedUrl(row?.file);
  if (stored) return NextResponse.redirect(stored, { status: 302, headers: { "cache-control": "private, no-store" } });
  return streamFile(req, row?.file ? localMediaPath(row.file) : undefined);
}
