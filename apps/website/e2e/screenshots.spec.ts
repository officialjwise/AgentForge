import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

/**
 * Captures the Phase 0A visual evidence set. Viewport shots go to docs/evidence/phase-0a/screenshots
 * (committed); full-page shots go to test-results (not committed).
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "../../../docs/evidence/phase-0a/screenshots");
const FULL = join(HERE, "../test-results/full-page");
mkdirSync(OUT, { recursive: true });
mkdirSync(FULL, { recursive: true });

const WIDTHS = [1440, 1024, 768, 390] as const;
const PAGES = [
  { name: "home", path: "/" },
  { name: "pricing", path: "/pricing" },
  { name: "download", path: "/download" },
  { name: "docs", path: "/docs" },
  { name: "forensics", path: "/product/forensics" },
];
const SECTIONS = [
  "film",
  "difference",
  "plan",
  "agents",
  "design",
  "build",
  "tools",
  "deliver",
  "evidence",
  "surfaces",
  "security",
] as const;

for (const theme of ["dark", "light"] as const) {
  for (const width of WIDTHS) {
    test(`${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((t) => localStorage.setItem("af-theme", t), theme);
      for (const p of PAGES) {
        await page.goto(p.path, { waitUntil: "networkidle" });
        await page.screenshot({ path: join(OUT, `${p.name}-${width}-${theme}.png`) });
        if (width === 1440 || width === 390) {
          await page.screenshot({
            path: join(FULL, `${p.name}-${width}-${theme}-full.png`),
            fullPage: true,
          });
        }
      }
      if (width === 390) {
        await page.goto("/");
        await page.getByRole("button", { name: "Open menu" }).click();
        await page.screenshot({ path: join(OUT, `mobile-menu-390-${theme}.png`) });
      }
      if (width === 1440 || width === 390) {
        // Section-level evidence for the visual enhancement pass. Reduced motion is on (see
        // playwright.config.ts), so each demo shows its complete static state.
        await page.goto("/", { waitUntil: "networkidle" });
        // Tall element captures repaint fixed and sticky layers mid-image; hide the sticky
        // header and the skip link for these shots only.
        await page.addStyleTag({
          content: 'body > header, body > a[href="#main"] { visibility: hidden !important; }',
        });
        for (const section of SECTIONS) {
          await page
            .locator(`section[aria-labelledby="${section}-title"]`)
            .screenshot({ path: join(OUT, `section-${section}-${width}-${theme}.png`) });
        }
        await page
          .locator("footer")
          .screenshot({ path: join(OUT, `footer-${width}-${theme}.png`) });
        await page.goto("/company", { waitUntil: "networkidle" });
        await page.screenshot({ path: join(OUT, `company-${width}-${theme}.png`) });
      }
      if (width === 1440) {
        await page.goto("/product/forensics", { waitUntil: "networkidle" });
        const views = page.getByRole("tablist", { name: "Forensic readiness views" });
        const investigation = views.getByRole("tab", { name: /Investigation/ });
        await investigation.click();
        const panelId = await investigation.getAttribute("aria-controls");
        await page
          .locator(`[id="${panelId}"]`)
          .screenshot({ path: join(OUT, `forensics-investigation-1440-${theme}.png`) });
        await page.goto("/#lifecycle");
        await page.screenshot({ path: join(OUT, `lifecycle-1440-${theme}.png`) });
        await page.goto("/");
        await page.getByRole("button", { name: "Product", exact: true }).click();
        await page.screenshot({ path: join(OUT, `product-menu-1440-${theme}.png`) });
      }
    });
  }
}
