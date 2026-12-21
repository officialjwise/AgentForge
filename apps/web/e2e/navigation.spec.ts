import { expect, test } from "@playwright/test";
import { AUTH_PATHS, DETAIL_PATHS, ORG, PAGE_ENTRIES, entryUrl, mainHeading, watchPage } from "./helpers";

/**
 * Every destination renders: the 36 page entries (the 37th, Sign out, is a journey), the detail
 * routes behind them and every signed-out screen. Each must render a main heading, log no console
 * error or warning and make no request beyond this origin.
 */
test.describe("every entry renders", () => {
  for (const e of PAGE_ENTRIES) {
    test(`${String(e.number).padStart(2, "0")} ${e.label}`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(entryUrl(e));
      await expect(mainHeading(page)).toBeVisible();
      await expect(page.getByText("Organization not found")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Preview controls" }).or(page.getByText("Full-workspace preview · synthetic data")).first()).toBeVisible();
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test.describe("detail routes render", () => {
  for (const path of DETAIL_PATHS) {
    test(path, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(`/${ORG}/${path}`);
      await expect(mainHeading(page)).toBeVisible();
      await expect(page.getByRole("heading", { name: /not found/i })).toHaveCount(0);
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test.describe("signed-out screens render", () => {
  for (const path of AUTH_PATHS) {
    test(path, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(path);
      await expect(mainHeading(page)).toBeVisible();
      // No screen asks for a password, a one-time code or a card number.
      await expect(page.locator('input[type="password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]')).toHaveCount(0);
      await expect(page.getByText("Full-workspace preview · synthetic data")).toBeVisible();
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test("unknown routes are not found", async ({ page }) => {
  for (const path of ["/auth/bogus", `/${ORG}/nope`, `/${ORG}/projects/a/b`, "/account/bogus"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  // An organization slug that does not exist renders the in-app "not found" state: organizations can
  // be created inside the preview tab, so the server cannot know them in advance.
  await page.goto("/no-such-org");
  await expect(page.getByRole("heading", { name: "Organization not found" })).toBeVisible();
});

test("the root opens the sample organization", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
  await expect(mainHeading(page)).toHaveText(/Welcome back/);
});

test("URLs survive refresh and back/forward", async ({ page }) => {
  await page.goto(`/${ORG}/tasks?status=failed`);
  await expect(mainHeading(page)).toHaveText("Task history");
  await page.getByRole("link", { name: /T-137/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-137$`));
  await page.reload();
  await expect(mainHeading(page)).toContainText("Upgrade billing portal dependencies");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks\\?status=failed$`));
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-137$`));

  await page.goto(`/${ORG}/projects/inventory-sync?tab=tests`);
  await expect(page.getByRole("link", { name: /^Tests/, exact: false }).filter({ has: page.locator('[aria-current="page"]') }).or(page.locator('[aria-current="page"]', { hasText: "Tests" })).first()).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/tab=tests/);
});

test("the sidebar marks the current page and groups expand", async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, "desktop sidebar");
  await page.goto(`/${ORG}/findings`);
  const nav = page.getByRole("navigation", { name: "Primary" });
  await expect(nav.getByRole("link", { name: "Findings" })).toHaveAttribute("aria-current", "page");
  const ops = nav.getByRole("button", { name: "Operations" });
  await expect(ops).toHaveAttribute("aria-expanded", "false");
  await ops.click();
  await expect(ops).toHaveAttribute("aria-expanded", "true");
  await nav.getByRole("link", { name: "Logs" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/logs$`));
  await expect(mainHeading(page)).toHaveText("Logs");
});
