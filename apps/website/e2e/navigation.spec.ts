import { expect, test } from "@playwright/test";
import { publicPaths, watchPage } from "./helpers";

test.describe("every route", () => {
  for (const path of publicPaths) {
    test(`${path} renders cleanly`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      const res = await page.goto(path, { waitUntil: "networkidle" });
      expect(res?.status()).toBe(200);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page).toHaveTitle(/AgentForge/);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test("internal links resolve", async ({ page, request }) => {
  const seen = new Set<string>();
  for (const path of publicPaths) {
    await page.goto(path);
    const hrefs = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    for (const href of hrefs) {
      if (!href.startsWith("/")) {
        expect(href.startsWith("#"), `unexpected non-internal link ${href} on ${path}`).toBe(true);
        continue;
      }
      seen.add(href.split("#")[0]!);
    }
  }
  for (const href of seen) {
    const res = await request.get(href);
    expect(res.status(), href).toBe(200);
  }
  expect(seen.size).toBeGreaterThan(30);
});

test("unknown routes return 404 with a helpful page", async ({ page }) => {
  const res = await page.goto("/this-page-does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page does not exist.");
});

test("metadata files are served and keep the preview private", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("Disallow: /");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  expect(xml).toContain("/pricing");
  expect(xml).not.toContain("/brand");
  const og = await request.get("/opengraph-image");
  expect(og.status()).toBe(200);
  expect(og.headers()["content-type"]).toContain("image/png");
  const home = await request.get("/");
  expect(home.headers()["x-robots-tag"]).toContain("noindex");

  // Security headers required by NFR-WEB-007. 'unsafe-inline' is accepted risk AR-0A-01.
  const headers = home.headers();
  const csp = headers["content-security-policy"] ?? "";
  for (const directive of [
    "default-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]) {
    expect(csp, directive).toContain(directive);
  }
  expect(csp, "no remote script sources").not.toMatch(/script-src[^;]*(https?:|\*)/);
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["permissions-policy"]).toContain("camera=()");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();
});
