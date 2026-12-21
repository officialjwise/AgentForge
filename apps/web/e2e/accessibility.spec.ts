import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { AUTH_PATHS, DETAIL_PATHS, ORG, PAGE_ENTRIES, entryUrl, mainHeading, setTheme } from "./helpers";

/**
 * Automated WCAG 2.2 AA checks (axe-core tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa plus
 * best-practice). Automated checks cover a subset of WCAG; the manual gaps are listed in the handoff.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map((v) => `${v.impact}: ${v.id} (${v.nodes.length}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(mainHeading(page)).toBeVisible();
}

test.describe("axe, dark theme: every entry", () => {
  for (const e of PAGE_ENTRIES) {
    test(`${e.label}`, async ({ page }) => {
      await setTheme(page, "dark");
      await open(page, entryUrl(e));
      await scan(page, entryUrl(e));
    });
  }
});

test.describe("axe, light theme: every entry", () => {
  for (const e of PAGE_ENTRIES) {
    test(`${e.label}`, async ({ page }) => {
      await setTheme(page, "light");
      await open(page, entryUrl(e));
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await scan(page, `${entryUrl(e)} (light)`);
    });
  }
});

test.describe("axe: detail routes", () => {
  for (const path of DETAIL_PATHS) {
    test(path, async ({ page }) => {
      await open(page, `/${ORG}/${path}`);
      await scan(page, path);
    });
  }
});

test.describe("axe: signed-out screens", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const path of AUTH_PATHS) {
      test(`${path} (${theme})`, async ({ page }) => {
        await setTheme(page, theme);
        await open(page, path);
        await scan(page, `${path} (${theme})`);
      });
    }
  }
});

test("axe: states, denial, menus, dialogs and form errors", async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of [`/${ORG}?state=empty`, `/${ORG}/projects?state=loading`, `/${ORG}/tasks?state=error`, `/${ORG}/projects?state=stress`, `/${ORG}/usage?as=member`, `/${ORG}/billing/subscription/change?as=admin`]) {
    await page.goto(path);
    await page.locator("#main").waitFor();
    await scan(page, path);
  }

  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: /^Account:/ }).click();
  await scan(page, "account menu open");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await scan(page, "command palette open");
  await page.keyboard.press("Escape");

  await open(page, `/${ORG}/projects/new`);
  await page.getByRole("button", { name: "Create project" }).click();
  await scan(page, "new project with errors");

  await open(page, `/${ORG}/tasks/new`);
  await page.getByRole("button", { name: "Start task" }).click();
  await scan(page, "new task with errors");

  await open(page, `/${ORG}/billing/payment-methods`);
  await page.getByRole("button", { name: "Add payment method" }).click();
  await scan(page, "add payment method dialog");
});

test("axe: mobile drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await scan(page, "mobile drawer open");
});
