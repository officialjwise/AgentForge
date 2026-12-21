import { expect, test } from "@playwright/test";
import { routes, watchPage } from "./helpers";

test.describe("navigation and page health", () => {
  for (const route of routes) {
    test(`${route.name} renders with one h1, a landmark structure and no console or network problems`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      const response = await page.goto(route.path, { waitUntil: "networkidle" });
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(route.heading);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
      // The isolated-fixture label must be visible on every screen.
      await expect(page.getByText("Isolated fixture preview").first()).toBeVisible();
      expect(watch.problems, "console and page errors").toEqual([]);
      expect(watch.external, "requests to another origin").toEqual([]);
    });
  }

  test("security headers are present and the page is not indexable", async ({ request }) => {
    const response = await request.get("/");
    const headers = response.headers();
    expect(headers["x-robots-tag"]).toContain("noindex");
    expect(headers["content-security-policy"]).toContain("connect-src 'self'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["cache-control"]).toContain("no-store");
  });

  test("primary navigation reaches every section and marks the current page", async ({ page, isMobile, viewport }) => {
    const mobile = (viewport?.width ?? 1440) < 768 || isMobile;
    await page.goto("/", { waitUntil: "networkidle" });
    for (const [label, heading] of [
      ["Projects", /^Projects$/],
      ["Members", /^Members$/],
      ["Settings", /^Settings$/],
      ["Home", /Welcome back/],
    ] as const) {
      if (mobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
      const nav = mobile ? page.getByRole("dialog") : page.getByRole("complementary");
      await nav.getByRole("link", { name: label, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      if (mobile) await expect(page.getByRole("dialog")).toBeHidden();
      const current = (mobile ? page : page.getByRole("complementary")).getByRole("link", { name: label, exact: true });
      if (!mobile) await expect(current).toHaveAttribute("aria-current", "page");
    }
  });

  test("an unknown route shows a useful not-found page", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
    await page.getByRole("link", { name: "Go to home" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("preview controls are real links and survive navigation", async ({ page, viewport }) => {
    test.skip((viewport?.width ?? 1440) < 768, "the sidebar is a drawer on small screens; the drawer path is covered above");
    await page.goto("/members?as=member", { waitUntil: "networkidle" });
    await expect(page.getByText("You cannot invite members")).toBeVisible();
    await page.getByRole("complementary").getByRole("link", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/\/projects\?as=member/);
  });
});
