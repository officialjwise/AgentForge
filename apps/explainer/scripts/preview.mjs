/**
 * Motion preview: renders a scene (or a frame range) as a small silent video, so movement can be
 * checked, not only stills. Also writes a dense contact sheet and a motion report that flags
 * frames where the picture jumps (pops, cuts, flicker) instead of moving smoothly.
 *
 *   node scripts/preview.mjs surfaces                 whole scene plus transition overlap
 *   node scripts/preview.mjs 3229-3420                any whole-film frame range
 *   node scripts/preview.mjs surfaces --scale 0.5     larger preview (default 1/3)
 *
 * Outputs out/preview/<name>.mp4, <name>-sheet.jpg (every 6th frame) and <name>-motion.txt.
 * Shares the stills lock, so only one render runs at a time.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderMedia, selectComposition } from "@remotion/renderer";
import { webpackOverride } from "../src/webpack-override.ts";
import { findBrowser } from "./browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const args = process.argv.slice(2);
let scale = 1 / 3;
const si = args.indexOf("--scale");
if (si !== -1) {
  scale = Number(args[si + 1]);
  args.splice(si, 2);
}
const timeline = JSON.parse(readFileSync("narration/timeline.json", "utf8"));
let from;
let to;
let name = args[0];
const scene = timeline.scenes.find((s) => s.id === name);
if (scene) {
  from = Math.max(0, scene.startFrame - 10);
  to = Math.min(timeline.durationFrames - 1, scene.startFrame + scene.durationFrames + 18);
} else {
  [from, to] = name.split("-").map(Number);
  name = `f${from}-${to}`;
}

const lock = path.join(root, "out/.stills.lock");
mkdirSync(path.join(root, "out/preview"), { recursive: true });
for (;;) {
  try {
    mkdirSync(lock);
    break;
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > 30 * 60 * 1000) rmSync(lock, { recursive: true });
    } catch {
      /* released meanwhile */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}
process.on("exit", () => rmSync(lock, { recursive: true, force: true }));
process.on("SIGINT", () => process.exit(130));

const browserExecutable = findBrowser();
const chromiumOptions = { gl: "angle" };
const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts"), webpackOverride });
const browser = await openBrowser("chrome", { browserExecutable, chromiumOptions });
const out = path.join(root, "out/preview", `${name}.mp4`);
try {
  const composition = await selectComposition({
    serveUrl,
    id: "AgentForgeExplainer",
    puppeteerInstance: browser,
    browserExecutable,
    chromiumOptions,
  });
  const started = Date.now();
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    outputLocation: out,
    frameRange: [from, to],
    scale,
    crf: 23,
    muted: true,
    imageFormat: "jpeg",
    jpegQuality: 85,
    concurrency: 2,
    puppeteerInstance: browser,
    browserExecutable,
    chromiumOptions,
  });
  console.log(`${out}  frames ${from}-${to}  ${Math.round((Date.now() - started) / 1000)} s`);
} finally {
  await browser.close({ silent: true });
}

// Dense contact sheet: every 6th frame, 6 columns.
const sheet = path.join(root, "out/preview", `${name}-sheet.jpg`);
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-i",
  out,
  "-vf",
  "select='not(mod(n\\,6))',scale=320:-1,tile=6x" + Math.ceil((to - from + 1) / 36),
  "-frames:v",
  "1",
  "-q:v",
  "4",
  sheet,
]);
console.log(sheet);

// Motion report: mean absolute difference between consecutive frames (0-255 luma scale).
const log = execFileSync(
  "sh",
  [
    "-c",
    `ffmpeg -hide_banner -i "${out}" -vf "scale=160:-1,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG" -f null - 2>&1`,
  ],
  { encoding: "utf8" },
);
const diffs = [...log.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
const sorted = [...diffs].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
const lines = [`frames ${from}-${to}  median diff ${median.toFixed(2)}`];
const still = [];
diffs.forEach((d, i) => {
  const f = from + i + 1;
  if (d > Math.max(6, median * 5))
    lines.push(
      `JUMP  frame ${f} (scene-local ${scene ? f - scene.startFrame : "-"})  diff ${d.toFixed(2)}`,
    );
  if (d < 0.02) still.push(f);
});
// Runs of frozen frames longer than a second.
let run = [];
for (const f of [...still, Infinity]) {
  if (run.length && f !== run[run.length - 1] + 1) {
    if (run.length >= 30) lines.push(`FROZEN frames ${run[0]}-${run[run.length - 1]}`);
    run = [];
  }
  run.push(f);
}
const report = path.join(root, "out/preview", `${name}-motion.txt`);
writeFileSync(report, lines.join("\n") + "\n");
console.log(lines.join("\n"));
