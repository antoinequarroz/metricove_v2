// Durée et cadre d'une vidéo, depuis le disque ou par morceaux (METRI-68) : node --test src/server/mp4.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { probeMp4, probeMp4At } from "./mp4.ts";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("probeMp4At lit la même chose que probeMp4, moov au début ou à la fin, en peu de lectures", { skip: !hasFfmpeg && "ffmpeg absent" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mp4-"));
  for (const faststart of [true, false]) {
    const file = path.join(dir, `v-${faststart}.mp4`);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=30:duration=3", "-f", "lavfi", "-i", "sine=duration=3",
      "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", ...(faststart ? ["-movflags", "+faststart"] : []), "-y", file]);
    const bytes = fs.readFileSync(file);
    let reads = 0;
    let read = 0;
    const info = await probeMp4At(async (pos, len) => {
      reads++;
      read += len;
      return bytes.subarray(pos, pos + len);
    }, bytes.length);
    assert.deepEqual(info, probeMp4(file));
    assert.equal(info?.width, 360);
    assert.equal(info?.height, 640);
    assert.ok(Math.abs((info?.duration ?? 0) - 3) < 0.1);
    assert.ok(reads <= 6, `${reads} lectures`);
    assert.ok(read < bytes.length / 4, "jamais la vidéo entière");
  }
});

test("probeMp4At : un fichier qui n'est pas une vidéo donne null", async () => {
  const junk = Buffer.from("pas une vidéo du tout, juste du texte");
  assert.equal(await probeMp4At(async (pos, len) => junk.subarray(pos, pos + len), junk.length), null);
});
