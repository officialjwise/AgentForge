import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

/**
 * Private screenshot gallery for the owner's visual review.
 * Output goes to a folder on the owner's Mac OUTSIDE every Git working tree, named by commit and
 * capture time. Nothing here is committed. Every capture is labelled with its viewport, theme, state
 * and data source; a capture that could not be taken is listed, never silently dropped.
 */
export const GROUPS = [
  "Key screens",
  "Before and after",
  "Home, composer and inbox",
  "More and search",
  "Sign-in providers",
  "Voice",
  "New account",
  "Sidebar recovery",
  "Draft preservation",
  "Desktop",
  "Tablet",
  "Mobile",
  "Short screens",
  "Light theme",
  "Zoom 200%",
  "Sign-in screens",
  "States",
] as const;
export type Group = (typeof GROUPS)[number];

export interface ShotMeta {
  id: string;
  title: string;
  viewport: string;
  theme: "dark" | "light";
  state: string;
  group: Group;
  fullPage?: boolean;
  /** Also listed under "Key screens", in capture order. */
  key?: boolean;
  /** File name of the matching capture in the "before" folder, if there is one. */
  before?: string;
}

export interface GalleryRun {
  dir: string;
  commit: string;
  capturedAt: string;
  dataSource: string;
  hasBefore: boolean;
  shots: Array<ShotMeta & { file: string }>;
  missing: Array<{ id: string; title: string; reason: string }>;
}

export const DATA_SOURCE = "Workspace preview · sample data, no backend";

const slug = (g: string) => g.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function startGallery(): GalleryRun {
  const root = process.env.GALLERY_ROOT;
  if (!root)
    throw new Error(
      "Set GALLERY_ROOT to a private folder outside the repository; the gallery is never written into Git.",
    );
  const commit = (() => {
    try {
      const sha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
      const dirty = execSync("git status --porcelain", { encoding: "utf8" }).trim() ? "-dirty" : "";
      return `${sha}${dirty}`;
    } catch {
      return "unknown";
    }
  })();
  const capturedAt = new Date().toISOString();
  const stamp = capturedAt.replace(/[:.]/g, "-").slice(0, 19);
  const dir = join(root, "phase-3d", "web", `${commit}_${stamp}Z`);
  mkdirSync(join(dir, "png"), { recursive: true });

  // The "before" captures are copied in, so the folder stands on its own.
  const beforeSrc = process.env.GALLERY_BEFORE;
  let hasBefore = false;
  if (beforeSrc && existsSync(beforeSrc)) {
    mkdirSync(join(dir, "before"), { recursive: true });
    for (const f of readdirSync(beforeSrc))
      if (f.endsWith(".png")) copyFileSync(join(beforeSrc, f), join(dir, "before", f));
    hasBefore = true;
  }
  return { dir, commit, capturedAt, dataSource: DATA_SOURCE, hasBefore, shots: [], missing: [] };
}

export async function shot(run: GalleryRun, page: Page, meta: ShotMeta): Promise<void> {
  const file = `png/${meta.id}.png`;
  await page.screenshot({ path: join(run.dir, file), fullPage: meta.fullPage ?? false });
  run.shots.push({ ...meta, file });
}

/** Runs one capture step; a failure is recorded as missing and the gallery carries on. */
export async function attempt(
  run: GalleryRun,
  id: string,
  title: string,
  fn: () => Promise<void>,
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    const reason = err instanceof Error ? (err.message.split("\n")[0] ?? err.message) : String(err);
    run.missing.push({ id, title, reason });
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

function figure(run: GalleryRun, s: ShotMeta & { file: string }): string {
  return `<figure>
  <a href="${esc(s.file)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(s.file)}" alt="${esc(s.title)}, ${esc(s.viewport)}, ${esc(s.theme)} theme"></a>
  <figcaption><strong>${esc(s.title)}</strong>
    <span>${esc(s.viewport)} · ${esc(s.theme)} · ${esc(s.state)}${s.fullPage ? " · full page" : ""}</span>
    <span class="src">${esc(run.dataSource)} · commit ${esc(run.commit)}</span></figcaption>
</figure>`;
}

function section(run: GalleryRun, group: Group): string {
  if (group === "Before and after") {
    const pairs = run.hasBefore ? run.shots.filter((s) => s.before) : [];
    if (pairs.length === 0) return "";
    const rows = pairs
      .map(
        (s) => `<div class="pair">
  <figure><a href="before/${esc(s.before ?? "")}" target="_blank" rel="noopener"><img loading="lazy" src="before/${esc(s.before ?? "")}" alt="Before: ${esc(s.title)}"></a>
    <figcaption><strong>Before</strong><span>${esc(s.before ?? "")}</span></figcaption></figure>
  <figure><a href="${esc(s.file)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(s.file)}" alt="After: ${esc(s.title)}"></a>
    <figcaption><strong>After: ${esc(s.title)}</strong><span>${esc(s.viewport)} · ${esc(s.theme)} · ${esc(s.state)}</span></figcaption></figure>
</div>`,
      )
      .join("\n");
    return `<section id="${slug(group)}"><h2>${group} <small>${pairs.length}</small></h2><div class="pairs">${rows}</div></section>`;
  }
  const items =
    group === "Key screens"
      ? run.shots.filter((s) => s.key)
      : run.shots.filter((s) => s.group === group);
  if (items.length === 0) return "";
  return `<section id="${slug(group)}"><h2>${group} <small>${items.length}</small></h2><div class="grid">${items.map((s) => figure(run, s)).join("\n")}</div></section>`;
}

/** Writes manifest.json and a self-contained index.html contact sheet with clickable full-size PNGs. */
export function finishGallery(run: GalleryRun): void {
  writeFileSync(join(run.dir, "manifest.json"), JSON.stringify(run, null, 2));
  const present = GROUPS.filter((g) => section(run, g) !== "");
  const missing = run.missing.length
    ? `<section id="not-captured"><h2>Not captured <small>${run.missing.length}</small></h2><ul class="missing">${run.missing
        .map(
          (m) =>
            `<li><strong>${esc(m.title)}</strong> <code>${esc(m.id)}</code>: ${esc(m.reason)}</li>`,
        )
        .join("")}</ul></section>`
    : "";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgentForge customer workspace gallery (private)</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#16181d;color:#e9eaee;font:14px/1.5 system-ui,-apple-system,sans-serif}
header{padding:28px 32px;border-bottom:1px solid #ffffff22;background:#121418}
h1{margin:0 0 6px;font-size:22px}
h2{margin:36px 32px 12px;font-size:17px}h2 small{color:#9a9eab;font-weight:400;margin-left:8px}
.meta{color:#b4b7c2;max-width:80ch}.meta code{color:#e9eaee}
nav{margin-top:12px;display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px}
.warn{display:inline-block;margin-top:12px;padding:2px 10px;border:1px dashed #f2c46d;border-radius:99px;color:#f2c46d;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:20px;padding:0 32px}
.pairs{display:flex;flex-direction:column;gap:24px;padding:0 32px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
figure{margin:0;background:#1c1f26;border:1px solid #ffffff17;border-radius:12px;overflow:hidden}
figure img{display:block;width:100%;height:260px;object-fit:cover;object-position:top left;background:#0d0e11}
.pair figure img{height:360px}
figcaption{padding:12px 14px;display:flex;flex-direction:column;gap:3px}
figcaption span{color:#b4b7c2;font-size:12px}.src{color:#f2c46d!important}
.missing{padding:0 32px 0 52px;color:#f2c46d}
a{color:#a597ff}
footer{padding:32px;color:#9a9eab}
</style></head><body>
<header><h1>AgentForge customer workspace: private gallery</h1>
<p class="meta">Commit <code>${esc(run.commit)}</code> · captured ${esc(run.capturedAt)} · ${run.shots.length} screenshots${run.missing.length ? ` · ${run.missing.length} not captured (listed at the end)` : ""}.<br>
Click an image for the full-resolution PNG.</p>
<nav aria-label="Sections">${present.map((g) => `<a href="#${slug(g)}">${g}</a>`).join("")}${run.missing.length ? `<a href="#not-captured">Not captured</a>` : ""}</nav>
<span class="warn">${esc(run.dataSource)}. Not an integration test. Visual acceptance is Daniel's.</span></header>
${GROUPS.map((g) => section(run, g)).join("\n")}
${missing}
<footer>Private review material. Keep outside Git. Contains only sample data.</footer>
</body></html>`;
  writeFileSync(join(run.dir, "index.html"), html);
}
