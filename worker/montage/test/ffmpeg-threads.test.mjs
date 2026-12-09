// Fils de ffmpeg bornés dans le cloud et message clair quand ffmpeg est tué (METRI-71 : oom_kill au rendu final d'un face cam).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ffmpegArgs, killedBy, run } from "../lib/util.mjs";

test("ffmpegArgs borne chaque entrée, la sortie et les filtres", () => {
  const a = ["-v", "error", "-y", "-i", "base.mov", "-ss", "2", "-i", "son.wav", "-filter_complex", "[0][1]overlay[v]", "-map", "[v]", "out.mp4"];
  assert.deepEqual(ffmpegArgs(a, 2), [
    "-filter_threads", "1", "-filter_complex_threads", "1",
    "-v", "error", "-y", "-threads", "2", "-i", "base.mov", "-ss", "2", "-threads", "2", "-i", "son.wav",
    "-filter_complex", "[0][1]overlay[v]", "-map", "[v]", "-threads", "2", "out.mp4",
  ]);
});

test("ffmpegArgs ne change rien sur le Mac, ni quand -threads est déjà donné", () => {
  const a = ["-i", "x.mov", "out.mp4"];
  assert.equal(ffmpegArgs(a, 0), a);
  const b = ["-threads", "4", "-i", "x.mov", "out.mp4"];
  assert.equal(ffmpegArgs(b, 2), b);
});

test("ffmpegArgs garde une sortie « - » (analyse avec -f null)", () => {
  assert.deepEqual(ffmpegArgs(["-i", "a.wav", "-f", "null", "-"], 2).slice(-4), ["null", "-threads", "2", "-"]);
});

test("un enfant tué par SIGKILL le dit, au lieu de « (null) »", async () => {
  assert.equal(killedBy("SIGKILL"), "tué par SIGKILL : mémoire probablement insuffisante");
  assert.equal(killedBy("SIGTERM"), "tué par SIGTERM");
  await assert.rejects(run("sh", ["-c", "kill -9 $$"]), (e) => /sh a échoué \(tué par SIGKILL : mémoire probablement insuffisante\)/.test(e.message) && e.signal === "SIGKILL" && e.exitCode === null);
});
