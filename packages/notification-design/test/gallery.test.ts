import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import catalogue from "../catalogue.v1.json" with { type: "json" };
import { buildGallery, esc, registryRows, schemeCopies, slots } from "../gallery/build.ts";
import { resolveInside } from "../gallery/serve.ts";

const T = catalogue.templates;
const sample = new Map([
  [
    "EM-001-account.welcome",
    { html: "<html><body>example</body></html>", text: "[EM-001: example] <b>not markup</b>" },
  ],
]);

describe("visual-review gallery (development only)", () => {
  const page = buildGallery({
    emails: sample,
    screens: ["home-1440-dark.png"],
    themeShots: [],
    generatedAt: "2026-12-22T00:00:00Z",
  });

  it("has a card for every catalogue entry", () => {
    for (const t of T) expect(page, t.key).toContain(`id="card-${t.id}-${t.key}"`);
    expect(page.match(/class="card"/g)).toHaveLength(T.length);
  });

  it("says that nothing is approved, delivered or tested in mail clients", () => {
    expect(page).toContain("Nothing here is approved");
    expect(page).toContain("not a\ndelivered message and not an end-to-end notification test");
    expect(page).toContain(
      "No e-mail client compatibility (Outlook, Gmail, Apple Mail) has been tested",
    );
    // No card claims a state past "planned": the catalogue test already refuses one, and the page
    // must not add its own.
    expect(page).not.toMatch(/<dd>(verified|end_to_end_verified|integrated|implemented)<\/dd>/);
    expect(page).not.toMatch(/\bapproved by the owner\b|\bvisually accepted\b/i);
  });

  it("shows rendered e-mails only in sandboxed frames with no scripts or navigation", () => {
    const frames = page.match(/<iframe [^>]*>/g) ?? [];
    expect(frames).toHaveLength(1);
    for (const f of frames) {
      expect(f).toContain('sandbox=""');
      expect(f).toContain('referrerpolicy="no-referrer"');
    }
    expect(page).toContain("connect-src 'none'");
    expect(page).toContain("form-action 'none'");
  });

  it("escapes the plain-text part and never invents a placeholder value", () => {
    expect(page).toContain("&lt;b&gt;not markup&lt;/b&gt;");
    expect(page).not.toContain("<b>not markup</b>");
    expect(slots("Timed out: {task_title}")).toBe(
      'Timed out: <span class="slot" title="Value from the sending service">task_title</span>',
    );
    expect(esc(`<a href="x">'`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;");
  });

  it("links no destination: actions are route hints, not hrefs", () => {
    const hrefs = [...page.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);
    for (const h of hrefs)
      expect(h, h).toMatch(
        /^(#[a-z-]+|screens\/[A-Za-z0-9._-]+\.png|theme\/[A-Za-z0-9._-]+\.png)$/,
      );
  });

  it("makes light and dark copies by switching only the one dark block", () => {
    const html = "<style>a{color:red}@media (prefers-color-scheme:dark){a{color:blue}}</style>";
    const c = schemeCopies(html);
    expect(c.switched).toBe(true);
    expect(c.light).toBe("<style>a{color:red}@media not all{a{color:blue}}</style>");
    expect(c.dark).toBe("<style>a{color:red}@media all{a{color:blue}}</style>");
    for (const odd of ["<p>no dark rules</p>", html + html]) {
      const o = schemeCopies(odd);
      expect(o).toEqual({ light: odd, dark: odd, switched: false });
    }
    expect(page).toContain("scheme copies unavailable: shown as sent");
  });

  it("reads owner and status from the e-mail package's own preview index", () => {
    const index =
      '<tr><td>EM-001</td><td><a href="EM-001-account.welcome.html">Welcome</a></td><td><a href="EM-001-account.welcome.txt">Text</a></td><td>api-gateway</td><td>active</td></tr>';
    expect(registryRows(index).get("EM-001-account.welcome")).toEqual({
      owner: "api-gateway",
      status: "active",
    });
    const shown = buildGallery({
      emails: new Map([
        [
          "EM-001-account.welcome",
          { html: "x", text: "y", registry: { owner: "api-gateway", status: "active" } },
        ],
      ]),
      generatedAt: "x",
    });
    expect(shown).toContain("registry: active");
    expect(page).toContain("registry status not supplied");
  });

  it("labels a missing input instead of drawing an empty section", () => {
    const bare = buildGallery({ generatedAt: "x" });
    expect(bare).toContain("No rendered e-mails were supplied to this build.");
    expect(bare).toContain("No customer screenshots were supplied to this build.");
  });
});

describe("gallery server path resolution", () => {
  const root = mkdtempSync(join(tmpdir(), "gallery-"));
  mkdirSync(join(root, "emails"));
  writeFileSync(join(root, "index.html"), "ok");
  writeFileSync(join(root, "emails", "EM-001-account.welcome.html"), "ok");
  writeFileSync(join(root, "secret.json"), "{}");
  const outside = mkdtempSync(join(tmpdir(), "outside-"));
  writeFileSync(join(outside, "x.html"), "no");
  symlinkSync(join(outside, "x.html"), join(root, "link.html"));

  it("serves files inside the folder", () => {
    expect(resolveInside(root, "/")).toMatch(/index\.html$/);
    expect(resolveInside(root, "/emails/EM-001-account.welcome.html")).toMatch(/welcome\.html$/);
  });

  it("refuses traversal, encoded traversal, symlinks out, unknown types and bad encoding", () => {
    for (const p of [
      "/../x.html",
      "/emails/../../x.html",
      "/%2e%2e/x.html",
      "/link.html",
      "/secret.json",
      "/%E0%A4%A",
      "/emails",
      "/a%00.html",
    ])
      expect(resolveInside(root, p), p).toBeNull();
  });
});
