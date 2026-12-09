// Copies du visage pendant les temps forts (split, pip) : elles commencent à 0 avec des images transparentes au lieu
// d'un trim qui jette le début. Sinon le split garde en mémoire toute l'image montée jusqu'au temps fort (METRI-71 :
// 2,7 Go dans le conteneur pour un écran coupé à 6 s et une pastille à 15 s, rendu final tué par le noyau).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { faceLayers } from "../lib/stage.mjs";

const stages = [
  { kind: "split", a: 5.95, b: 8.95 },
  { kind: "card", a: 10, b: 12 },
  { kind: "pip", a: 15.1, b: 19.6 },
];

test("chaque copie repart de 0, fondus relatifs, puis tpad jusqu'au temps fort", () => {
  const { filters, overlays } = faceLayers(stages, 1080, 1920, ["fc0", null, "fc2"]);
  assert.equal(filters.length, 2);
  assert.match(filters[0], /^\[fc0\]trim=start=5\.950:end=8\.950,setpts=PTS-STARTPTS,crop=/);
  assert.match(filters[0], /fade=t=in:st=0:d=0\.2:alpha=1,fade=t=out:st=2\.800:d=0\.2:alpha=1,tpad=start_duration=5\.950:color=black@0\[fl0\]$/);
  assert.match(filters[1], /^\[fc2\]trim=start=15\.100:end=19\.600,setpts=PTS-STARTPTS,crop=/);
  assert.match(filters[1], /fade=t=out:st=4\.300:d=0\.2:alpha=1,tpad=start_duration=15\.100:color=black@0\[fl2\]$/);
  assert.deepEqual(overlays.map((o) => [o.L, o.a, o.b]), [["fl0", 5.95, 8.95], ["fl2", 15.1, 19.6]]);
});

test("le graphe passe dans ffmpeg et garde toutes les images", { skip: !hasFfmpeg() }, () => {
  const dir = mkdtempSync(join(tmpdir(), "face-layers-"));
  try {
    const W = 270, H = 480;
    const { filters, overlays } = faceLayers(stages, W, H, ["fc0", null, "fc2"]);
    const chain = [`[0:v]setsar=1,format=yuv420p,split=3[s0][fc0][fc2]`, ...filters];
    let cur = "s0";
    overlays.forEach((o, n) => { chain.push(`[${cur}][${o.L}]overlay=${o.x}:${o.y}:format=auto:eof_action=pass:enable='between(t,${o.a},${o.b})'[o${n}]`); cur = `o${n}`; });
    chain.push(`[${cur}]format=yuv420p[v]`);
    const out = join(dir, "out.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=${W}x${H}:r=30:d=22`, "-filter_complex", chain.join(";"), "-map", "[v]", "-c:v", "libx264", "-preset", "ultrafast", out]);
    const frames = execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", out]).toString().trim();
    assert.equal(frames, "660");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function hasFfmpeg() { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } }
