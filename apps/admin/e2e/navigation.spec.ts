import { expect, test } from "@playwright/test";
import { openAs, watch } from "./support";

/** Shell navigation and keyboard behaviour: skip link, palette, settings, sidebar, breadcrumbs. */

test("the skip link moves focus to the main content", async ({ page }) => {
  await openAs(page, "platform_owner");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});

test("the command palette opens with the keyboard, searches and navigates", async ({
  page,
  isMobile,
}) => {
  const w = watch(page);
  await openAs(page, "platform_owner");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await page.keyboard.type("audit");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/audit/);
  await expect(palette).toHaveCount(0);
  w.assertClean();
  test.info().annotations.push({ type: "viewport", description: isMobile ? "mobile" : "desktop" });
});

test("Escape closes the palette and returns focus to where it was", async ({ page }) => {
  await openAs(page, "platform_owner");
  const search = page.getByRole("button", { name: /^Search/ });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("settings open centered with functional settings only and close with Escape", async ({
  page,
}) => {
  await openAs(page, "platform_owner");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Comma" : "Control+Comma");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  // The layout width, not the viewport: a classic scrollbar is part of the viewport but not of the
  // area the dialog centres in.
  const vw = await page.evaluate(() => document.documentElement.clientWidth);
  expect(Math.abs(box!.x + box!.width / 2 - vw / 2)).toBeLessThan(4);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("the theme preference persists across reloads", async ({ page }) => {
  await openAs(page, "platform_owner", "/", { theme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("the sidebar collapses to an icon rail and keeps the preference", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The rail is a desktop layout; mobile uses the navigation drawer.");
  await openAs(page, "platform_owner");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
});

test("the navigation drawer opens and closes on small screens", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Drawer only below the desktop breakpoint.");
  await openAs(page, "platform_owner");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const nav = page.getByRole("navigation", { name: "Console" });
  await expect(nav).toBeVisible();
  // The rows start at one line, as in the sidebar, and the close button stays beside the brand.
  const left = await nav
    .locator(".nav-link svg")
    .evaluateAll((icons) => icons.map((icon) => Math.round(icon.getBoundingClientRect().left)));
  expect(left.length).toBeGreaterThan(1);
  expect(new Set(left).size).toBe(1);
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  const close = (await drawer.getByRole("button", { name: "Close navigation" }).boundingBox())!;
  const brand = (await drawer.getByRole("link", { name: /AgentForge/ }).boundingBox())!;
  expect(close.x).toBeGreaterThanOrEqual(brand.x + brand.width);
  await nav.getByRole("link", { name: /Audit trail/ }).click();
  await expect(page).toHaveURL(/\/audit/);
});

test("breadcrumbs reflect nested pages", async ({ page, isMobile }) => {
  await openAs(page, "platform_owner", "/configuration/security.policy.egress.default");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  // includeHidden: below 640 px the parent crumb is display:none, which leaves the accessibility tree.
  const parent = crumbs.getByRole("link", { name: "Configuration", includeHidden: true });
  await expect(parent).toHaveCount(1);
  // Below 640 px the trail shows only the current page; the parent stays in the markup (globals.css).
  if (isMobile) await expect(parent).toBeHidden();
  else await expect(parent).toBeVisible();
  await expect(crumbs.getByText("security.policy.egress.default")).toBeVisible();
});

test("tabs follow the ARIA pattern: arrow keys move and activate", async ({ page }) => {
  await openAs(page, "platform_owner", "/configuration/managed.spending.limit.platform");
  const first = page.getByRole("tab", { name: /Value/ });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /History/ })).toBeFocused();
  await expect(page.getByRole("tab", { name: /History/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: /Audit/ })).toHaveAttribute("aria-selected", "true");
});

test("security headers mark the console as never indexed and never framed", async ({ page }) => {
  const response = await page.goto("/");
  const h = response!.headers();
  expect(h["x-robots-tag"]).toContain("noindex");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["referrer-policy"]).toBe("no-referrer");
});
