import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { routes, setTheme } from "./helpers";

/**
 * Automated WCAG 2.2 AA checks (axe-core rule tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa) in
 * both themes. Automated checks cover a subset of WCAG; the manual gaps are listed in the handoff.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map(
    (v) => `${v.impact}: ${v.id} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`,
  );
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`axe, ${theme} theme`, () => {
    for (const route of routes) {
      test(`${route.name}`, async ({ page }) => {
        await setTheme(page, theme);
        await page.goto(route.path, { waitUntil: "networkidle" });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await scan(page, `${route.path} (${theme})`);
      });
    }

    test("state variants: empty, loading, error, permission denial", async ({ page }) => {
      await setTheme(page, theme);
      for (const path of ["/?state=empty", "/?state=loading", "/projects?state=error", "/organization/policy?as=member", "/members?as=member"]) {
        await page.goto(path, { waitUntil: "networkidle" });
        await scan(page, `${path} (${theme})`);
      }
    });

    test("form validation errors and open dialogs", async ({ page }) => {
      await setTheme(page, theme);
      await page.goto("/projects/new", { waitUntil: "networkidle" });
      await page.getByLabel("Project name").fill("ab");
      await page.getByRole("button", { name: "Create project" }).click();
      await scan(page, `new project with errors (${theme})`);
      await page.getByLabel("Project name").fill("Draft");
      await page.getByRole("button", { name: "Cancel" }).click();
      await scan(page, `discard dialog (${theme})`);
      await page.goto("/members?as=owner", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Change role of Kwame Mensah" }).click();
      await scan(page, `role dialog (${theme})`);
    });

    test("settings with unsaved preview, rejection and a change dialog", async ({ page }) => {
      await setTheme(page, theme);
      await page.goto("/settings", { waitUntil: "networkidle" });
      await page.getByRole("combobox", { name: "Rows per page" }).selectOption("50");
      await page.getByRole("button", { name: "Save preferences" }).click();
      await scan(page, `settings rejection (${theme})`);
      await page.getByRole("button", { name: "Request change" }).click();
      await page.getByRole("button", { name: "Submit change" }).click();
      await scan(page, `settings dialog (${theme})`);
    });
  });
}

test("mobile drawer, when open, passes axe and keeps focus off the inert page", async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) >= 768, "mobile project only");
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await scan(page, "mobile drawer");
  // The page behind a native modal dialog is inert: focus stays in the dialog or leaves to browser UI.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    const where = await page.evaluate(() => {
      const el = document.activeElement;
      return !el || el === document.body ? "browser" : el.closest("dialog") ? "dialog" : "behind";
    });
    expect(where, `focus after tab ${i + 1}`).not.toBe("behind");
  }
  await page.getByRole("button", { name: "Close navigation menu" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeFocused();
});

test("reduced motion: skeleton shimmer and transitions are off", async ({ page }) => {
  await page.goto("/?state=loading", { waitUntil: "networkidle" });
  const animation = await page.locator(".af-skeleton").first().evaluate((el) => getComputedStyle(el).animationName);
  expect(animation).toBe("none");
});
