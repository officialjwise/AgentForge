import { expect, test } from "@playwright/test";
import { routes, watchPage } from "./helpers";

const WIDTHS = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

test.describe("responsive layout", () => {
  for (const vp of WIDTHS) {
    test(`no horizontal overflow and no clipped page at ${vp.width}px`, async ({ page, baseURL }) => {
      test.skip(test.info().project.name === "mobile" && vp.width > 390, "desktop project covers wide viewports");
      await page.setViewportSize(vp);
      const watch = watchPage(page, baseURL!);
      for (const route of routes) {
        await page.goto(route.path, { waitUntil: "networkidle" });
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth, `${route.path} at ${vp.width}`).toBeLessThanOrEqual(clientWidth);
      }
      expect(watch.problems).toEqual([]);
    });
  }

  test("layout mode follows the breakpoints: drawer, icon rail, expanded sidebar", async ({ page }) => {
    test.skip(test.info().project.name === "mobile", "needs resizing across breakpoints");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("complementary")).toBeHidden();
    await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();

    await page.setViewportSize({ width: 800, height: 900 });
    await expect(page.getByRole("complementary")).toBeVisible();
    await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeHidden();
    const rail = (await page.getByRole("complementary").boundingBox())!.width;
    expect(rail).toBeLessThan(90);
    // Labels remain available to assistive technology and as a tooltip.
    await expect(page.getByRole("complementary").getByRole("link", { name: "Projects", exact: true })).toHaveAttribute("data-tip", "Projects");

    await page.setViewportSize({ width: 1280, height: 900 });
    const expanded = (await page.getByRole("complementary").boundingBox())!.width;
    expect(expanded).toBeGreaterThan(200);
  });

  test("interactive controls meet the 24 px minimum target size (WCAG 2.2 SC 2.5.8)", async ({ page, viewport }) => {
    for (const path of ["/", "/projects", "/members", "/settings", "/projects/new"]) {
      await page.goto(path, { waitUntil: "networkidle" });
      const small = await page.evaluate(() => {
        const out: string[] = [];
        const nodes = document.querySelectorAll<HTMLElement>("button, select, input:not([type=radio]):not([type=checkbox]), summary, [role=switch], nav a, .nav-link");
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const style = getComputedStyle(el);
          if (style.visibility === "hidden") continue;
          if (r.width < 24 || r.height < 24) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return out;
      });
      expect(small, `${path} at ${viewport?.width}`).toEqual([]);
    }
  });

  test("long values truncate or wrap without breaking the layout (projects, members)", async ({ page }) => {
    await page.goto("/projects", { waitUntil: "networkidle" });
    const long = page.getByRole("rowheader", { name: /exceptionally long name/ });
    await expect(long).toBeVisible();
    // The full value remains available to hover and to assistive technology.
    await expect(long.locator("span").first()).toHaveAttribute("title", /exceptionally long name that must truncate/);
    await page.goto("/members", { waitUntil: "networkidle" });
    await expect(page.getByText("zoe.muller-akesson@example.test")).toBeVisible();
  });

  test("the table region scrolls on its own, so the page never does", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/members", { waitUntil: "networkidle" });
    const region = page.getByRole("region", { name: "Organization members" });
    const dims = await region.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(dims.scroll).toBeGreaterThan(dims.client);
    await region.focus();
    await page.keyboard.press("ArrowRight");
    // Keyboard scrolling can be animated; poll rather than read once.
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  });
});
