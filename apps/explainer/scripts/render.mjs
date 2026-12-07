/**
 * Renders the film in resumable chunks and publishes the web encodes to the website.
 *
 *   node scripts/render.mjs                  1080p master, then the web encodes, poster, captions
 *   node scripts/render.mjs --4k             native 3840 x 2160 master (render scale 2)
 *   node scripts/render.mjs --web-only       re-encode the web files from out/master-1080p.mp4
 *   node scripts/render.mjs --4k --bench 300 time the first 300 frames at 4K, then stop
 *   --concurrency N                          Chrome tabs in parallel (default 2, or 1 at 4K)
 *
 * Progress: out/render-<res>.progress.log (history) and out/render-<res>.status (latest line).
 *
 * Chunks of CHUNK frames go to out/chunks-<res>/; a finished chunk is kept, so an interrupted
 * render resumes where it stopped. Chunks are joined without re-encoding and muxed with the mix.
 *
 * Prerequisites: `pnpm audio` (writes public/audio/mix.wav) and `node scripts/build-css.mjs`
 * (the package script `render` runs the CSS build). Needs ffmpeg with libx264, libvpx-vp9 and
 * libopus, and cwebp, on PATH.
 *
 * Outputs
 *   out/master-1080p.mp4, out/master-4k.mp4      H.264 CRF 16 BT.709 + AAC 320k (not committed)
 *   ../website/public/media/explainer/
 *     explainer-1080p.mp4                        H.264 High, CRF 28, AAC 128k, faststart
 *     explainer-720p.mp4                         H.264 High, CRF 27, AAC 96k, faststart
 *     explainer-1080p.webm                       VP9 CRF 40 + Opus 96k (browsers without H.264)
 *   CRFs chosen on a 30 s sample: x264 CRF 28 scores VMAF 93 against the master at ~1 Mb/s;
 *   the film is dark with fine grain and dust, which CRF 23 spent 2.4 Mb/s on without visible gain.
 *     poster.webp, poster-1280.webp              player poster
 *     captions.en.vtt                            English captions (narration/captions.en.vtt)
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { webpackOverride } from "../src/webpack-override.ts";
import { findBrowser } from "./browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const args = process.argv.slice(2);
const is4k = args.includes("--4k");
const webOnly = args.includes("--web-only");
const benchAt = args.indexOf("--bench");
const bench = benchAt === -1 ? 0 : Number(args[benchAt + 1]);
const CHUNK = 600;
const concAt = args.indexOf("--concurrency");
/** Chrome tabs rendering in parallel. 4K defaults to one: an 8 GB Mac swaps hard with two. */
const CONCURRENCY = concAt === -1 ? (is4k ? 1 : 2) : Number(args[concAt + 1]);

const MIX = path.join(root, "public/audio/mix.wav");
const OUT = path.join(root, "out");
const RES = is4k ? "4k" : "1080p";
const MASTER = path.join(OUT, `master-${RES}.mp4`);
const CHUNKS = path.join(OUT, `chunks-${RES}`);
const WEB = path.resolve(root, "../website/public/media/explainer");
const timeline = JSON.parse(readFileSync("narration/timeline.json", "utf8"));

if (!existsSync(MIX)) {
  console.error("public/audio/mix.wav is missing. Run `pnpm audio` first.");
  process.exit(1);
}
mkdirSync(CHUNKS, { recursive: true });
mkdirSync(WEB, { recursive: true });

const ffmpeg = (...a) =>
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { stdio: "inherit" });
/** Limited-range BT.709, converted from whatever range and matrix the source is tagged with. */
const bt709 = (scale) => [
  "-vf",
  `${scale ? `scale=${scale}:flags=lanczos,` : ""}scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`,
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
];
const mb = (f) => `${(statSync(f).size / 1e6).toFixed(2)} MB`;

/**
 * Progress for people watching from another terminal: one line appended to
 * out/render-<res>.progress.log at most every 15 s, and the latest line alone in
 * out/render-<res>.status. Speed and the estimate count only frames rendered in this run.
 */
const PROGRESS_LOG = path.join(OUT, `render-${RES}.progress.log`);
const STATUS = path.join(OUT, `render-${RES}.status`);
const hms = (sec) => {
  const t = Math.max(0, Math.round(sec));
  return `${Math.floor(t / 3600)}h${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}m${String(t % 60).padStart(2, "0")}s`;
};
const status = (line) => {
  const stamped = `${new Date().toISOString().replace("T", " ").slice(0, 19)}  ${line}`;
  appendFileSync(PROGRESS_LOG, stamped + "\n");
  writeFileSync(STATUS, stamped + "\n");
};

const browserExecutable = findBrowser();
const chromiumOptions = { gl: "angle" };
console.log("Bundling…");
const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts"), webpackOverride });
const browser = await openBrowser("chrome", { browserExecutable, chromiumOptions });

try {
  if (!webOnly) {
    const composition = await selectComposition({
      serveUrl,
      id: "AgentForgeExplainer",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    if (composition.durationInFrames !== timeline.durationFrames)
      throw new Error("Composition and narration timeline disagree on duration");
    const total = bench || composition.durationInFrames;
    const parts = [];
    const started = Date.now();
    let skipped = 0; // frames in chunks finished by an earlier run
    let renderedHere = 0; // frames in chunks finished by this run
    let lastReport = 0;
    const report = (current, force = false) => {
      const now = Date.now();
      if (!force && now - lastReport < 15000) return;
      lastReport = now;
      const elapsed = (now - started) / 1000;
      const doneHere = renderedHere + current;
      const done = skipped + doneHere;
      const fps = elapsed > 0 ? doneHere / elapsed : 0;
      const left = fps > 0 ? (total - done) / fps : NaN;
      const eta = Number.isFinite(left)
        ? new Date(now + left * 1000).toTimeString().slice(0, 5)
        : "--:--";
      status(
        `${RES} rendering  ${done}/${total} frames  ${((done / total) * 100).toFixed(1)}%  ${fps.toFixed(2)} fps  elapsed ${hms(elapsed)}  remaining ${Number.isFinite(left) ? hms(left) : "?"}  done at ${eta}  (concurrency ${CONCURRENCY})`,
      );
    };
    status(`${RES} started  ${total} frames  concurrency ${CONCURRENCY}`);
    for (let from = 0; from < total; from += CHUNK) {
      const to = Math.min(total, from + CHUNK) - 1;
      // A benchmark chunk is shorter than a real one, so it never takes a real chunk's name.
      const file = path.join(
        CHUNKS,
        `${bench ? "bench" : "c"}-${String(from).padStart(5, "0")}.mp4`,
      );
      parts.push(file);
      if (existsSync(file) && !bench) {
        skipped += to - from + 1;
        continue;
      }
      const t0 = Date.now();
      const tmp = file.replace(/\.mp4$/, ".part.mp4");
      await renderMedia({
        composition,
        serveUrl,
        codec: "h264",
        outputLocation: tmp,
        frameRange: [from, to],
        scale: is4k ? 2 : 1,
        crf: 16,
        pixelFormat: "yuv420p",
        colorSpace: "bt709",
        imageFormat: "jpeg",
        jpegQuality: 95,
        muted: true,
        concurrency: CONCURRENCY,
        puppeteerInstance: browser,
        browserExecutable,
        chromiumOptions,
        onProgress: ({ renderedFrames }) => report(renderedFrames),
      });
      renameSync(tmp, file);
      renderedHere += to - from + 1;
      report(0, true);
      const s = (Date.now() - t0) / 1000;
      console.log(
        `  ${RES} frames ${from}-${to}  ${Math.round(s)} s  ${((to - from + 1) / s).toFixed(2)} fps  total ${Math.round((Date.now() - started) / 60000)} min`,
      );
    }
    if (bench) {
      console.log(`Benchmark only; chunk kept in ${CHUNKS}.`);
    } else {
      const list = path.join(CHUNKS, "list.txt");
      writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n") + "\n");
      console.log("Joining chunks with the mix…");
      ffmpeg(
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list,
        "-i",
        MIX,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "320k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        "-shortest",
        MASTER,
      );
      console.log(`Master: ${MASTER} (${mb(MASTER)})`);
      status(`${RES} DONE  master ${mb(MASTER)}  total ${hms((Date.now() - started) / 1000)}`);
    }
  }

  if (!is4k && !bench) {
    const SRC = path.join(OUT, "master-1080p.mp4");
    const meta = ["-map_metadata", "-1", "-metadata", "title=AgentForge product film"];
    const h264 = (out, crf, scale, abr) =>
      ffmpeg(
        "-i",
        SRC,
        "-i",
        MIX,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        String(crf),
        "-profile:v",
        "high",
        "-level",
        scale ? "3.1" : "4.1",
        ...bt709(scale),
        "-x264-params",
        "aq-mode=3",
        "-g",
        "60",
        "-c:a",
        "aac",
        "-b:a",
        abr,
        "-ar",
        "48000",
        ...meta,
        "-movflags",
        "+faststart",
        "-shortest",
        out,
      );
    console.log("Encoding 1080p MP4…");
    h264(path.join(WEB, "explainer-1080p.mp4"), 28, null, "128k");
    console.log("Encoding 720p MP4…");
    h264(path.join(WEB, "explainer-720p.mp4"), 27, "1280:720", "96k");
    console.log("Encoding WebM…");
    ffmpeg(
      "-i",
      SRC,
      "-i",
      MIX,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "libvpx-vp9",
      "-crf",
      "40",
      "-b:v",
      "0",
      "-row-mt",
      "1",
      "-deadline",
      "good",
      "-cpu-used",
      "2",
      ...bt709(null),
      "-g",
      "60",
      "-c:a",
      "libopus",
      "-b:a",
      "96k",
      ...meta,
      "-shortest",
      path.join(WEB, "explainer-1080p.webm"),
    );

    console.log("Poster…");
    const posterComp = await selectComposition({
      serveUrl,
      id: "Poster",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    const posterPng = path.join(OUT, "poster.png");
    await renderStill({
      composition: posterComp,
      serveUrl,
      output: posterPng,
      imageFormat: "png",
      puppeteerInstance: browser,
      browserExecutable,
      chromiumOptions,
    });
    execFileSync("cwebp", [
      "-quiet",
      "-q",
      "82",
      "-m",
      "6",
      posterPng,
      "-o",
      path.join(WEB, "poster.webp"),
    ]);
    execFileSync("cwebp", [
      "-quiet",
      "-q",
      "82",
      "-m",
      "6",
      "-resize",
      "1280",
      "0",
      posterPng,
      "-o",
      path.join(WEB, "poster-1280.webp"),
    ]);
    copyFileSync("narration/captions.en.vtt", path.join(WEB, "captions.en.vtt"));

    for (const f of [
      "explainer-1080p.mp4",
      "explainer-720p.mp4",
      "explainer-1080p.webm",
      "poster.webp",
      "poster-1280.webp",
      "captions.en.vtt",
    ]) {
      console.log(`  ${f.padEnd(24)} ${mb(path.join(WEB, f))}`);
    }
  }
} catch (err) {
  status(`${RES} FAILED  ${err instanceof Error ? err.message : String(err)}`);
  throw err;
} finally {
  await browser.close({ silent: true });
}
