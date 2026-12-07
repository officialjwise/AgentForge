/**
 * Renders individual frames for visual review, without encoding a video.
 *
 *   node scripts/stills.mjs 44,120,300            full-size JPEGs in out/stills/
 *   node scripts/stills.mjs --sheet build 2010,2100,2200,...   one 3x3 contact sheet
 *   node scripts/stills.mjs --scene build         nine evenly spaced frames of one scene
 *   node scripts/stills.mjs --scene build 12      twelve evenly spaced frames of one scene
 *   node scripts/stills.mjs --poster              the Poster still
 *   node scripts/stills.mjs --scale 2 1200        full-size frames at 3840 x 2160
 *
 * Only one stills render runs at a time (a lock directory in out/), so parallel sessions do not
 * exhaust memory.
 *
 * Run `node scripts/build-css.mjs` first (the package script `stills` does).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
import { webpackOverride } from "../src/webpack-override.ts";
import { findBrowser } from "./browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const args = process.argv.slice(2);
let fullScale = 1;
const scaleAt = args.indexOf("--scale");
if (scaleAt !== -1) {
  fullScale = Number(args[scaleAt + 1]);
  args.splice(scaleAt, 2);
}
const timeline = JSON.parse(readFileSync("narration/timeline.json", "utf8"));

let frames = [];
let sheet = null;
const poster = args.includes("--poster");
if (args[0] === "--scene") {
  const scene = timeline.scenes.find((s) => s.id === args[1]);
  if (!scene) throw new Error(`Unknown scene ${args[1]}`);
  const count = Number(args[2] ?? 9);
  for (let i = 0; i < count; i++)
    frames.push(scene.startFrame + Math.round(((i + 0.5) / count) * scene.durationFrames));
  sheet = args[1];
} else if (args[0] === "--sheet") {
  sheet = args[1];
  frames = args[2].split(",").map(Number);
} else if (!poster) {
  frames = (args[0] ?? "0").split(",").map(Number);
}

// One render at a time. A lock older than ten minutes is treated as abandoned.
const lock = path.join(root, "out/.stills.lock");
mkdirSync(path.join(root, "out"), { recursive: true });
for (;;) {
  try {
    mkdirSync(lock);
    break;
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > 10 * 60 * 1000) rmSync(lock, { recursive: true });
    } catch {
      /* released meanwhile */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}
const release = () => rmSync(lock, { recursive: true, force: true });
process.on("exit", release);
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

const browserExecutable = findBrowser();
const chromiumOptions = { gl: "angle" };
const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts"), webpackOverride });
const browser = await openBrowser("chrome", { browserExecutable, chromiumOptions });
const outDir = path.join(root, "out/stills");
mkdirSync(outDir, { recursive: true });

try {
  if (poster) {
    const composition = await selectComposition({
      serveUrl,
      id: "Poster",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    const output = path.join(outDir, "poster.png");
    await renderStill({
      composition,
      serveUrl,
      output,
      imageFormat: "png",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    console.log(output);
  } else {
    const composition = await selectComposition({
      serveUrl,
      id: "AgentForgeExplainer",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    const scale = sheet ? 1 / 3 : fullScale;
    const written = [];
    for (const frame of frames) {
      const output = path.join(
        outDir,
        `${sheet ? "tile" : "f"}-${String(frame).padStart(5, "0")}.jpg`,
      );
      await renderStill({
        composition,
        serveUrl,
        output,
        frame,
        scale,
        imageFormat: "jpeg",
        jpegQuality: 88,
        puppeteerInstance: browser,
        browserExecutable,
        chromiumOptions,
      });
      written.push(output);
    }
    if (sheet) {
      const out = path.join(outDir, `sheet-${sheet}.jpg`);
      const inputs = written.flatMap((f) => ["-i", f]);
      const n = written.length;
      const layout = written.map((_, i) => `${(i % 3) * 640}_${Math.floor(i / 3) * 360}`).join("|");
      execFileSync("ffmpeg", [
        "-y",
        "-loglevel",
        "error",
        ...inputs,
        "-filter_complex",
        `${written.map((_, i) => `[${i}:v]`).join("")}xstack=inputs=${n}:layout=${layout}:fill=black`,
        "-q:v",
        "3",
        out,
      ]);
      for (const f of written) rmSync(f);
      console.log(out, `frames ${frames.join(",")}`);
    } else {
      console.log(written.join("\n"));
    }
  }
} finally {
  await browser.close({ silent: true });
}
