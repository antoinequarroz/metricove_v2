import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db } from "./db";
import { mimeOfFile } from "@/lib/formats";
import { deleteObject, isStored, keyOf, objectSize, presign, putFile, readObject, STORED, storeConfig } from "./object-store";

// Where the library's files are (METRI-68). A media row's `file` and `cover` are either a file name in DATA_DIR/media
// (the server's disk, as before) or "s3:media/<name>" (object storage). New files always land on the disk first; when
// object storage is set (S3_* variables), the scheduler moves them there and frees the disk (offloadMedia).

const mediaDir = () => path.join(DATA_DIR, "media");

/** Path on the disk of a file that is not in object storage. */
export const localMediaPath = (file: string) => path.join(mediaDir(), path.basename(file));

/**
 * What the publishers get for a file: its path on the disk, or "s3:<key>" for an object. Either way it is truthy, and
 * readMedia reads it.
 */
export const mediaRef = (file: string | null | undefined) => (!file ? undefined : isStored(file) ? file : localMediaPath(file));

/** A link that downloads the file straight from object storage for `hours`, or undefined for a file on the disk. */
export function storedUrl(file: string | null | undefined, hours = 1) {
  const cfg = storeConfig();
  if (!cfg || !isStored(file)) return undefined;
  const type = mimeOfFile(file);
  return presign(cfg, "GET", keyOf(file), hours * 3600, type ? { query: { "response-content-type": type } } : {});
}

/** The bytes of a file given by mediaRef (disk or object storage). */
export async function readMedia(ref: string) {
  if (!isStored(ref)) return fs.promises.readFile(ref);
  const cfg = storeConfig();
  if (!cfg) throw new Error("Ce fichier est dans le stockage objet, qui n'est plus configuré sur le serveur (variables S3_*).");
  return readObject(cfg, keyOf(ref));
}

/** Removes a file of the library, from the disk or from object storage. A failure is logged, never thrown. */
export async function removeMediaFile(file: string | null | undefined) {
  if (!file) return;
  if (!isStored(file)) {
    fs.rmSync(localMediaPath(file), { force: true });
    return;
  }
  const cfg = storeConfig();
  if (!cfg) return;
  await deleteObject(cfg, keyOf(file)).catch((e) => console.error("[stockage]", (e as Error).message));
}

const g = globalThis as unknown as { __metricoveOffload?: boolean };
type Row = { id: string; file: string | null; cover: string | null };

/**
 * Moves the library's files that are still on the disk to object storage, `max` at a time, the oldest first: the row
 * points to the object only once it is sent, then the disk copy is removed. Does nothing without object storage.
 * Returns how many files moved. A failure leaves the file on the disk (served from there) and is tried next time.
 */
export async function offloadMedia(max = 5) {
  const cfg = storeConfig();
  if (!cfg || g.__metricoveOffload) return 0;
  g.__metricoveOffload = true;
  let moved = 0;
  try {
    const rows = db()
      .prepare(
        `select id, file, cover from media
         where (file is not null and file not like '${STORED}%') or (cover is not null and cover not like '${STORED}%')
         order by created_at limit ?`,
      )
      .all(max) as Row[];
    for (const r of rows) {
      for (const col of ["file", "cover"] as const) {
        const name = r[col];
        if (!name || isStored(name)) continue;
        const local = localMediaPath(name);
        let size = 0;
        try {
          size = fs.statSync(local).size;
        } catch {}
        // An empty or missing file stays as it is: the app already tells which post it breaks.
        if (!size) continue;
        const key = `media/${path.basename(name)}`;
        try {
          await putFile(cfg, key, local, mimeOfFile(name) ?? "application/octet-stream");
          if ((await objectSize(cfg, key)) !== size) throw new Error("taille différente après l'envoi");
        } catch (e) {
          console.error(`[stockage] ${name} reste sur le disque : ${(e as Error).message}`);
          continue;
        }
        // The row changes only if it still names this file (a new cover may have come meanwhile).
        const done = db().prepare(`update media set ${col} = ? where id = ? and ${col} = ?`).run(`${STORED}${key}`, r.id, name);
        if (done.changes) {
          fs.rmSync(local, { force: true });
          moved++;
        } else await deleteObject(cfg, key).catch(() => {});
      }
    }
  } finally {
    g.__metricoveOffload = false;
  }
  return moved;
}
