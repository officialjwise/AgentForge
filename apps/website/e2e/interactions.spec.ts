import { expect, test } from "@playwright/test";

test("skip link moves focus to main content", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
});

for (const scheme of ["light", "dark"] as const) {
  test(`first visit follows the ${scheme} OS color scheme and stores nothing`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: scheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    await expect(page.locator("html")).toHaveAttribute("data-theme-pref", "system");
    expect(await page.evaluate(() => localStorage.getItem("af-theme"))).toBeNull();
    expect(await context.cookies()).toEqual([]);
    await context.close();
  });
}

test("theme choice persists across reloads", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /switch between dark and light theme/i }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(
    page.getByRole("group", { name: "Color theme" }).getByRole("button", { name: "Light" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("navigation menus open, close and navigate", async ({ page, isMobile, viewport }) => {
  await page.goto("/");
  if ((viewport?.width ?? 1440) < 1024 || isMobile) {
    const toggle = page.getByRole("button", { name: "Open menu" });
    await toggle.click();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // While open, the page behind the menu is inert (modal behavior).
    await expect(page.locator("main#main")).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    const reopened = page.getByRole("button", { name: "Open menu" });
    await expect(reopened).toHaveAttribute("aria-expanded", "false");
    // FR-WEB-003: Escape returns focus to the menu button and releases the page.
    await expect(reopened).toBeFocused();
    await expect(page.locator("main#main")).not.toHaveAttribute("inert", "");
    await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("navigation", { name: "Mobile" })
      .getByRole("link", { name: "Pricing" })
      .click();
  } else {
    const product = page.getByRole("button", { name: "Product", exact: true });
    await product.click();
    await expect(product).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(product).toHaveAttribute("aria-expanded", "false");
    await expect(product).toBeFocused();
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Pricing" })
      .click();
  }
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Plans");
});

test("lifecycle demo is keyboard operable", async ({ page }) => {
  await page.goto("/#lifecycle");
  const first = page.getByRole("tab", { name: /Requirements/ });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const second = page.getByRole("tab", { name: /Architecture/ });
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(second).toBeFocused();
  await expect(
    page.locator("#lifecycle").getByRole("tabpanel").getByRole("heading", { name: "Architecture" }),
  ).toBeVisible();
});

test("approval demo changes only local state", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  await page.goto("/product/agents");
  await page.getByRole("button", { name: /approve this action/i }).click();
  await expect(page.getByText("Approved in this demo")).toBeVisible();
  expect(posts).toEqual([]);
});

test("docs search filters results", async ({ page }) => {
  await page.goto("/docs");
  await page.getByLabel("Search documentation").fill("custody");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("link", { name: /Evidence and provenance/ })).toBeVisible();
  await expect(results.getByRole("link", { name: /Product surfaces/ })).toHaveCount(0);
});

test("downloads stay unavailable", async ({ page }) => {
  await page.goto("/download");
  await expect(page.getByRole("button", { name: /download unavailable/i })).toBeDisabled();
  await expect(
    page.locator('a[href$=".dmg"], a[href$=".exe"], a[href$=".deb"], a[download]'),
  ).toHaveCount(0);
});

test("no page contains a form that collects data", async ({ page }) => {
  for (const path of ["/signin", "/early-access", "/contact", "/support"]) {
    await page.goto(path);
    await expect(page.locator("form")).toHaveCount(0);
    await expect(page.locator('input[type="email"], input[type="password"]')).toHaveCount(0);
  }
});
