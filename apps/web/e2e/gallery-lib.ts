import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

/**
 * Private screenshot gallery for the owner's visual review (design section 3).
 * Output goes to a directory on the owner's Mac OUTSIDE every Git working tree, versioned by app,
 * commit and capture time. Nothing here is committed. Every capture is labelled with its screen,
 * viewport, theme, state and data source.
 */
export interface ShotMeta {
  id: string;
  title: string;
  screen: string;
  viewport: string;
  theme: "dark" | "light";
  state: string;
  /** "Isolated fixture preview" until 3D-4 integrates the real API. */
  dataSource: string;
  group: "Desktop" | "Tablet" | "Mobile" | "States" | "Light theme" | "Edge cases";
  fullPage?: boolean;
  /** Listed first in the "Best views" section as well as in its own group. */
  best?: boolean;
}

export interface GalleryRun {
  dir: string;
  commit: string;
  capturedAt: string;
  shots: Array<ShotMeta & { file: string }>;
}

export function startGallery(): GalleryRun {
  const root = process.env.GALLERY_ROOT;
  if (!root) throw new Error("Set GALLERY_ROOT to a private folder outside the repository; the gallery is never written into Git.");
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
  return { dir, commit, capturedAt, shots: [] };
}

export async function shot(run: GalleryRun, page: Page, meta: ShotMeta): Promise<void> {
  const file = `png/${meta.id}.png`;
  await page.screenshot({ path: join(run.dir, file), fullPage: meta.fullPage ?? false });
  run.shots.push({ ...meta, file });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** Writes manifest.json and a self-contained index.html contact sheet with clickable full-size PNGs. */
export function finishGallery(run: GalleryRun): void {
  writeFileSync(join(run.dir, "manifest.json"), JSON.stringify(run, null, 2));
  const groups = ["Best views", "Desktop", "Tablet", "Mobile", "States", "Light theme", "Edge cases"] as const;
  const sections = groups
    .map((group) => {
      const items = group === "Best views" ? run.shots.filter((s) => s.best) : run.shots.filter((s) => s.group === group);
      if (items.length === 0) return "";
      const cards = items
        .map(
          (s) => `<figure>
  <a href="${esc(s.file)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(s.file)}" alt="${esc(s.title)}, ${esc(s.viewport)}, ${esc(s.theme)} theme"></a>
  <figcaption><strong>${esc(s.title)}</strong>
    <span>${esc(s.viewport)} · ${esc(s.theme)} · ${esc(s.state)}${s.fullPage ? " · full page" : ""}</span>
    <span class="src">${esc(s.dataSource)} · commit ${esc(run.commit)}</span>
    <code>${esc(join(run.dir, s.file))}</code></figcaption>
</figure>`,
        )
        .join("\n");
      return `<section><h2>${group} <small>${items.length}</small></h2><div class="grid">${cards}</div></section>`;
    })
    .join("\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgentForge 3D-1 customer web gallery (private)</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#16181d;color:#e9eaee;font:14px/1.5 system-ui,-apple-system,sans-serif}
header{padding:28px 32px;border-bottom:1px solid #ffffff22;background:#121418}
h1{margin:0 0 6px;font-size:22px}
h2{margin:36px 32px 12px;font-size:17px}h2 small{color:#9a9eab;font-weight:400;margin-left:8px}
.meta{color:#b4b7c2;max-width:70ch}.meta code{color:#e9eaee}
.warn{display:inline-block;margin-top:10px;padding:2px 10px;border:1px dashed #f2c46d;border-radius:99px;color:#f2c46d;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:20px;padding:0 32px}
figure{margin:0;background:#1c1f26;border:1px solid #ffffff17;border-radius:12px;overflow:hidden}
figure img{display:block;width:100%;height:240px;object-fit:cover;object-position:top;background:#0d0e11}
figcaption{padding:12px 14px;display:flex;flex-direction:column;gap:3px}
figcaption span{color:#b4b7c2;font-size:12px}.src{color:#f2c46d!important}
figcaption code{color:#9a9eab;font-size:11px;word-break:break-all}
a{color:#a597ff}
footer{padding:32px;color:#9a9eab}
</style></head><body>
<header><h1>AgentForge 3D-1: customer web workspace, private gallery</h1>
<p class="meta">Commit <code>${esc(run.commit)}</code> · captured ${esc(run.capturedAt)} · ${run.shots.length} screenshots.<br>
Folder: <code>${esc(run.dir)}</code><br>Click an image for the full-resolution PNG.</p>
<span class="warn">Isolated fixture preview: synthetic data, no backend. Not an integration test. Visual acceptance is Daniel's.</span></header>
${sections}
<footer>Private review material. Keep outside Git. Contains only synthetic data.</footer>
</body></html>`;
  writeFileSync(join(run.dir, "index.html"), html);
}
