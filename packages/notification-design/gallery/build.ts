/**
 * Development-only visual-review gallery for notifications and customer screens.
 *
 *   node packages/notification-design/gallery/build.ts --out <folder>
 *        [--emails <mail:preview folder>] [--screens <folder of PNGs>] [--theme-shots <folder of PNGs>]
 *
 * It renders nothing itself. E-mails with a template are the e-mail package's own output
 * (`pnpm mail:preview <folder>`), copied as they are and shown in sandboxed frames. Entries without a
 * template are presentation cards built from the catalogue and labelled as such. Screenshots are
 * copied from the given folders. The output is a private static folder: it is never committed, and
 * no app build includes this file.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import catalogue from "../catalogue.v1.json" with { type: "json" };
import { families, glyph, palette, tones, type ToneName } from "../handoff/email-tokens.ts";

export type Entry = (typeof catalogue.templates)[number];
/** One message as the e-mail package rendered it, with the status and owner its own index lists. */
export interface RenderedEmail {
  html: string;
  text: string;
  registry?: { owner: string; status: string };
}
type Action = { label: string; route_hint?: string } | null;

export interface GalleryInput {
  /** Rendered e-mails: `<id>-<key>.html` and `.txt` pairs from the e-mail package. */
  emails?: Map<string, RenderedEmail>;
  /** Customer screen screenshots, by file name. */
  screens?: string[];
  /** Hosted sign-in theme screenshots, by file name. */
  themeShots?: string[];
  generatedAt: string;
}

export const WIDTHS = [320, 375, 390, 430, 600, 768, 1024] as const;

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** A subject or preview with its placeholders shown as named slots, never filled with invented values. */
export const slots = (s: string) =>
  esc(s).replace(
    /\{([a-z_]+)\}/g,
    (_, n: string) => `<span class="slot" title="Value from the sending service">${n}</span>`,
  );

const familyTone = (f: string): ToneName =>
  (families as Record<string, { bar: ToneName }>)[f]?.bar ?? "neutral";
const emailFile = (t: Entry) => `${t.id}-${t.key}`;

function toneCss(): string {
  const rules: string[] = [];
  for (const scheme of ["light", "dark"] as const) {
    const p = palette[scheme];
    const vars = [
      `--canvas:${p.canvas}`,
      `--card:${p.card}`,
      `--inset:${p.inset}`,
      `--border:${p.border}`,
      `--border-strong:${p.borderStrong}`,
      `--text:${p.text}`,
      `--muted:${p.textMuted}`,
      `--subtle:${p.textSubtle}`,
      `--link:${p.link}`,
      `--accent:${p.buttonBg}`,
      `--on-accent:${p.buttonText}`,
      ...Object.entries(tones[scheme]).flatMap(([n, t]) => [
        `--${n}-fg:${t.fg}`,
        `--${n}-fill:${t.fill}`,
        `--${n}-rule:${t.rule}`,
      ]),
    ].join(";");
    rules.push(`[data-scheme="${scheme}"]{${vars};color-scheme:${scheme}}`);
  }
  return rules.join("\n");
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--canvas);color:var(--text)}
a{color:var(--link)}
header.top{position:sticky;top:0;z-index:2;background:var(--card);border-bottom:1px solid var(--border);padding:12px 24px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header.top h1{font-size:17px;margin:0 auto 0 0}
nav.toc a{margin-right:14px;font-size:14px}
main{max-width:1280px;margin:0 auto;padding:24px}
.notice{border-left:4px solid var(--warning-rule);background:var(--warning-fill);padding:12px 16px;border-radius:8px;margin:0 0 24px}
.notice strong{color:var(--warning-fg)}
h2{font-size:22px;margin:40px 0 8px}
h3{font-size:16px;margin:0}
.meta{color:var(--muted);font-size:13px}
.chip{display:inline-flex;gap:6px;align-items:center;font-size:12px;line-height:18px;padding:1px 8px;border-radius:6px;background:var(--neutral-fill);color:var(--neutral-fg);border:1px solid var(--border)}
${(
  [
    "brand",
    "info",
    "success",
    "warning",
    "danger",
    "security",
    "critical",
    "pending",
    "financial",
    "neutral",
  ] as const
)
  .map(
    (t) =>
      `.chip.t-${t}{background:var(--${t}-fill);color:var(--${t}-fg);border-color:var(--${t}-rule)}`,
  )
  .join("\n")}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px;border-top-width:4px}
.card .subject{font-weight:600;margin:8px 0 4px}
.card dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:13px;margin:10px 0 0}
.card dt{color:var(--muted)}
.card dd{margin:0;min-width:0;overflow-wrap:anywhere}
.slot{font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--inset);border:1px dashed var(--border-strong);border-radius:4px;padding:1px 4px}
.mail{background:var(--card);border:1px solid var(--border);border-radius:12px;margin:0 0 24px;overflow:hidden}
.mail > .head{padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--border)}
.mail > .head .controls{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.frame-wrap{background:var(--inset);padding:16px;overflow:auto}
.frame-wrap iframe{display:block;margin:0 auto;border:1px solid var(--border-strong);background:#fff;height:860px;max-width:none}
pre.text{margin:0;padding:16px;white-space:pre-wrap;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--card);border-top:1px solid var(--border)}
select,button{font:inherit;font-size:13px;padding:4px 8px;border-radius:6px;border:1px solid var(--border-strong);background:var(--card);color:var(--text);min-height:32px}
button:focus-visible,select:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:12px}
.shots figure{margin:0;background:var(--card);border:1px solid var(--border);border-radius:8px;padding:8px}
.shots img{width:100%;height:auto;display:block;border-radius:4px}
.shots figcaption{font-size:12px;color:var(--muted);margin-top:6px;word-break:break-word}
table.status{border-collapse:collapse;font-size:13px}
table.status td,table.status th{border-bottom:1px solid var(--border);padding:6px 12px 6px 0;text-align:left}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

const SCRIPT = `
const root=document.documentElement;
const saved=sessionStorage.getItem("gallery-scheme");
root.dataset.scheme=saved||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");
document.getElementById("scheme").addEventListener("click",()=>{root.dataset.scheme=root.dataset.scheme==="dark"?"light":"dark";sessionStorage.setItem("gallery-scheme",root.dataset.scheme);});
for(const m of document.querySelectorAll(".mail")){
  const f=m.querySelector("iframe");
  m.querySelector("select.w").addEventListener("change",e=>{f.style.width=e.target.value+"px";});
  m.querySelector("select.s").addEventListener("change",e=>{f.src=f.dataset.base+"."+e.target.value+".html";});
}
for(const s of document.querySelectorAll("select.all-w"))s.addEventListener("change",e=>{for(const f of document.querySelectorAll(".mail iframe"))f.style.width=e.target.value+"px";for(const x of document.querySelectorAll("select.w"))x.value=e.target.value;});
for(const s of document.querySelectorAll("select.all-s"))s.addEventListener("change",e=>{for(const m of document.querySelectorAll(".mail")){const x=m.querySelector("select.s");x.value=e.target.value;x.dispatchEvent(new Event("change"));}});
`;

function emailSection(entries: Entry[], emails: Map<string, RenderedEmail>): string {
  const rows = entries
    .filter((t) => emails.has(emailFile(t)))
    .map((t) => {
      const { text, html, registry: reg } = emails.get(emailFile(t))!;
      const switched = schemeCopies(html).switched;
      const tone = familyTone(t.design.layout_family);
      const widthOpts = WIDTHS.map(
        (w) => `<option value="${w}"${w === 600 ? " selected" : ""}>${w} px</option>`,
      ).join("");
      return `<article class="mail" id="${esc(t.id)}-${esc(t.key)}" aria-labelledby="h-${esc(t.key)}">
<div class="head"><span class="chip t-${tone}"><span aria-hidden="true">${esc(glyph[tone])}</span>${esc(t.design.layout_family)}</span>
<h3 id="h-${esc(t.key)}">${esc(t.id)} · ${esc(t.name)}</h3>
<span class="chip">${reg ? `registry: ${esc(reg.status)}` : "registry status not supplied"}</span><span class="chip">owner ${esc(reg?.owner ?? t.owner)}</span>${t.design.mandatory ? '<span class="chip t-security">mandatory</span>' : ""}${switched ? "" : '<span class="chip t-warning">scheme copies unavailable: shown as sent</span>'}
<div class="controls"><label>Width <select class="w" aria-label="Frame width for ${esc(t.id)} ${esc(t.key)}">${widthOpts}</select></label>
<label>Scheme <select class="s" aria-label="Colour scheme for ${esc(t.id)} ${esc(t.key)}"><option value="light">Light</option><option value="dark">Dark</option></select></label></div></div>
<div class="frame-wrap"><iframe title="${esc(t.id)} ${esc(t.name)}, rendered by the e-mail package" src="emails/${esc(emailFile(t))}.light.html" data-base="emails/${esc(emailFile(t))}" sandbox="" loading="lazy" referrerpolicy="no-referrer" style="width:600px"></iframe></div>
<details><summary class="meta" style="padding:8px 16px">Plain-text part</summary><pre class="text">${esc(text)}</pre></details>
</article>`;
    });
  return rows.join("\n");
}

function card(t: Entry, rendered: boolean): string {
  const tone = familyTone(t.design.layout_family);
  const action = t.design.primary_action as Action;
  return `<article class="card" style="border-top-color:var(--${tone}-rule)" id="card-${esc(t.id)}-${esc(t.key)}">
<div><span class="chip t-${tone}"><span aria-hidden="true">${esc(glyph[tone])}</span>${esc(t.design.layout_family)}</span> <span class="chip">${esc(t.id)}</span> ${t.design.mandatory ? '<span class="chip t-security">mandatory</span>' : ""}</div>
<p class="subject">${slots(t.subject)}</p>
<p class="meta">${slots(t.preview)}</p>
<dl>
<dt>Type</dt><dd>${esc(t.name)}</dd>
<dt>Sent when</dt><dd>${esc(t.trigger)}</dd>
<dt>To</dt><dd>${esc(t.recipient)}</dd>
<dt>Channels</dt><dd>${t.channels.map(esc).join(", ")}</dd>
<dt>Action</dt><dd>${action ? `${esc(action.label)}${action.route_hint ? ` → <code>${esc(action.route_hint)}</code>` : ""}` : "none"}</dd>
<dt>Owner</dt><dd>${esc(t.owner)}, phase ${esc(String(t.design.phase))}</dd>
<dt>Template</dt><dd>${rendered ? "rendered by the e-mail package (above)" : "none: presentation card only"}</dd>
<dt>Backend</dt><dd>${esc(t.design.backend_status)}</dd>
</dl></article>`;
}

function shots(title: string, dir: string, files: string[]): string {
  if (!files.length)
    return `<p class="meta">No ${esc(title.toLowerCase())} were supplied to this build.</p>`;
  return `<div class="shots">${files
    .map(
      (f) =>
        `<figure><a href="${esc(dir)}/${esc(f)}"><img src="${esc(dir)}/${esc(f)}" alt="${esc(f.replace(/\.png$/, "").replace(/[-_]/g, " "))}" loading="lazy"></a><figcaption>${esc(f)}</figcaption></figure>`,
    )
    .join("\n")}</div>`;
}

export function buildGallery(input: GalleryInput): string {
  const T = catalogue.templates as Entry[];
  const emails = input.emails ?? new Map();
  const rendered = T.filter((t) => emails.has(emailFile(t)));
  const byStatus = (s: string) => T.filter((t) => t.status === s).length;
  const regCount = (s: string) =>
    [...emails.values()].filter((e) => e.registry?.status === s).length;
  const allW = WIDTHS.map(
    (w) => `<option value="${w}"${w === 600 ? " selected" : ""}>${w} px</option>`,
  ).join("");
  return `<!doctype html>
<html lang="en" data-scheme="dark">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<title>AgentForge visual review gallery (development only)</title>
<style>${toneCss()}\n${CSS}</style></head>
<body>
<header class="top"><h1>AgentForge visual review gallery</h1>
<nav class="toc" aria-label="Sections"><a href="#screens">Customer screens</a><a href="#signin">Sign-in theme</a><a href="#emails">Rendered e-mails</a><a href="#cards">All 104 messages</a></nav>
<button id="scheme" type="button">Switch page light/dark</button></header>
<main>
<p class="notice"><strong>Development only, synthetic data.</strong> Nothing here is approved: every screen and message
is awaiting the owner's visual review. A rendered e-mail shows how a template looks with made-up values; it is not a
delivered message and not an end-to-end notification test. Cards without a template are presentation examples only.
No e-mail client compatibility (Outlook, Gmail, Apple Mail) has been tested. Built ${esc(input.generatedAt)}.</p>
<table class="status" aria-label="Catalogue summary"><tr><th>Messages in the catalogue</th><td>${T.length} (EM-001 to EM-100)</td></tr>
<tr><th>Rendered by the e-mail package</th><td>${rendered.length}</td></tr>
<tr><th>E-mail registry status (from the e-mail package)</th><td>${regCount("active")} active, ${regCount("prepared")} prepared${rendered.length - regCount("active") - regCount("prepared") ? `, ${rendered.length - regCount("active") - regCount("prepared")} other or not supplied` : ""}</td></tr>
<tr><th>Design catalogue status</th><td>${[...new Set(T.map((t) => t.status))].map((s) => `${s.replace("_", " ")} ${byStatus(s)}`).join(", ")}</td></tr></table>

<h2 id="screens">Customer screens (Forge Web preview)</h2>
<p class="meta">Screenshots of the local preview build on synthetic sample data. Open any image for full size.</p>
${shots("Customer screenshots", "screens", input.screens ?? [])}

<h2 id="signin">Hosted sign-in theme (identity provider)</h2>
<p class="meta">Screenshots of the customer and staff sign-in pages, owned by the identity session, shown here for design review.</p>
${shots("Sign-in screenshots", "theme", input.themeShots ?? [])}

<h2 id="emails">Rendered e-mails</h2>
<p class="meta">Each frame is the e-mail package's own HTML in a sandbox: no scripts, no navigation out. Width and scheme apply to the frame.
A frame cannot be told which scheme to prefer, so each message is copied twice: Light with its one
<code>prefers-color-scheme: dark</code> block switched off, Dark with that block always on, which is what a client that honours the
dark rules shows. Nothing else in the HTML changes.
All frames: <label>width <select class="all-w" aria-label="Width of every frame">${allW}</select></label>
<label>scheme <select class="all-s" aria-label="Colour scheme of every frame"><option value="light">Light</option><option value="dark">Dark</option></select></label></p>
${rendered.length ? emailSection(T, emails) : '<p class="meta">No rendered e-mails were supplied to this build.</p>'}

<h2 id="cards">All 104 messages (catalogue cards)</h2>
<p class="meta">Subjects and previews show their placeholders as named slots; no value is invented. Destinations are route hints, not links.</p>
<div class="grid">${T.map((t) => card(t, emails.has(emailFile(t)))).join("\n")}</div>
</main>
<script>${SCRIPT}</script>
</body></html>
`;
}

const DARK_RULES = "@media (prefers-color-scheme:dark)";
/**
 * Light and dark copies of a rendered message for side-by-side review. The message must contain
 * exactly one dark block; otherwise both copies are the original, unchanged, and the gallery says so.
 */
export function schemeCopies(html: string): { light: string; dark: string; switched: boolean } {
  if (html.split(DARK_RULES).length !== 2) return { light: html, dark: html, switched: false };
  return {
    light: html.replace(DARK_RULES, "@media not all"),
    dark: html.replace(DARK_RULES, "@media all"),
    switched: true,
  };
}

function readEmails(dir: string): Map<string, RenderedEmail> {
  const out = new Map<string, RenderedEmail>();
  for (const f of readdirSync(dir).filter((x) => /^EM-\d{3}-[a-z0-9._]+\.html$/.test(x))) {
    const name = f.slice(0, -5);
    const txt = join(dir, name + ".txt");
    out.set(name, {
      html: readFileSync(join(dir, f), "utf8"),
      text: existsSync(txt) ? readFileSync(txt, "utf8") : "",
    });
  }
  const index = join(dir, "index.html");
  if (existsSync(index))
    for (const [name, registry] of registryRows(readFileSync(index, "utf8")))
      if (out.has(name)) out.get(name)!.registry = registry;
  return out;
}

/**
 * Owner and status per message from the e-mail package's preview index (its `mail:preview` page:
 * one row per message, `<td>id</td><td><a href="name.html">…</a></td><td>…</td><td>owner</td><td>status</td>`).
 */
export function registryRows(index: string): Map<string, { owner: string; status: string }> {
  const rows = new Map<string, { owner: string; status: string }>();
  const row =
    /<tr><td>EM-\d{3}<\/td><td><a href="([^"]+)\.html">[\s\S]*?<\/td><td>[\s\S]*?<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g;
  for (const m of index.matchAll(row)) rows.set(m[1]!, { owner: m[2]!, status: m[3]! });
  return rows;
}
const pngs = (dir: string) =>
  readdirSync(dir)
    .filter((f) => /^[A-Za-z0-9._-]+\.png$/.test(f))
    .sort();

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n: string) => {
    const i = process.argv.indexOf(n);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const out = arg("--out");
  if (!out) {
    console.error(
      "Use --out <folder> [--emails <folder>] [--screens <folder>] [--theme-shots <folder>]",
    );
    process.exit(2);
  }
  const emailsDir = arg("--emails");
  const screensDir = arg("--screens");
  const themeDir = arg("--theme-shots");
  mkdirSync(join(out, "emails"), { recursive: true });
  const emails = emailsDir ? readEmails(emailsDir) : new Map<string, RenderedEmail>();
  for (const [name, { html }] of emails) {
    const schemes = schemeCopies(html);
    writeFileSync(join(out, "emails", name + ".light.html"), schemes.light);
    writeFileSync(join(out, "emails", name + ".dark.html"), schemes.dark);
  }
  const copyAll = (dir: string | undefined, sub: string) => {
    if (!dir) return [];
    mkdirSync(join(out, sub), { recursive: true });
    const files = pngs(dir);
    for (const f of files) copyFileSync(join(dir, f), join(out, sub, basename(f)));
    return files;
  };
  const screens = copyAll(screensDir, "screens");
  const themeShots = copyAll(themeDir, "theme");
  writeFileSync(
    join(out, "index.html"),
    buildGallery({ emails, screens, themeShots, generatedAt: new Date().toISOString() }),
  );
  console.log(
    `Gallery: ${emails.size} rendered e-mails, ${screens.length} screens, ${themeShots.length} sign-in shots → ${join(out, "index.html")}`,
  );
}
