import { expect, test, type Page } from "@playwright/test";
import {
  ORG,
  mainHeading,
  openAccountMenu,
  openSettings,
  pickProject,
  pickSegment,
  settingsDialog,
} from "./helpers";

/**
 * The Settings dialog opens over the current work and leaves it untouched: the draft, the page, its
 * scroll position and its expanded files are all still there after it closes.
 */

async function closeSettings(page: Page) {
  // Escape first clears a search query, then closes.
  for (let i = 0; i < 3 && (await settingsDialog(page).isVisible()); i++)
    await page.keyboard.press("Escape");
  await expect(settingsDialog(page)).toBeHidden();
}

test("draft → Settings → Appearance → close: the draft and the page are intact (regression)", async ({
  page,
}) => {
  await page.goto(`/${ORG}`);
  const prompt = page.getByLabel("Describe the task");
  await prompt.fill("Find out why the rounding test fails on Mondays");
  await pickProject(page, "Warehouse inventory synchronisation and demand forecasting");

  await openSettings(page);
  const dialog = settingsDialog(page);
  await dialog.getByRole("link", { name: "Appearance", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}\\?settings=appearance$`));
  await pickSegment(page, "Theme", "Light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await closeSettings(page);

  await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
  await expect(prompt).toHaveValue("Find out why the rounding test fails on Mondays");
  await expect(
    page.getByRole("button", {
      name: /^Warehouse inventory synchronisation and demand forecasting\s?, project$/,
    }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Account menu/ })).toBeFocused();

  // The draft also survives moving to another page and back.
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Projects" })
    .click();
  await page.getByRole("link", { name: "AgentForge home", exact: true }).click();
  await expect(page.getByLabel("Describe the task")).toHaveValue(
    "Find out why the rounding test fails on Mondays",
  );
});

test("diff → Settings search “Invoices” → close: same file state and scroll position (regression)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`/${ORG}/reviews/r-51`);
  const firstToggle = page.locator(".diff-file").first().getByRole("button").first();
  await firstToggle.click();
  await expect(firstToggle).toHaveAttribute("aria-expanded", "false");
  await page.locator(".diff-file").nth(1).scrollIntoViewIfNeeded();
  const start = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 240);
  await page.waitForFunction((y) => window.scrollY > y, start);
  await expect
    .poll(async () => {
      const a = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(150);
      return a === (await page.evaluate(() => window.scrollY));
    })
    .toBe(true);
  const before = await page.evaluate(() => window.scrollY);

  await openSettings(page);
  const search = settingsDialog(page).getByRole("searchbox", { name: "Search settings" });
  await search.fill("Invoices");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/${ORG}/reviews/r-51\\?settings=billing\\.invoices$`));
  await expect(settingsDialog(page).locator("#section-invoices")).toBeInViewport();
  await closeSettings(page);

  await expect(page).toHaveURL(new RegExp(`/${ORG}/reviews/r-51$`));
  await expect(firstToggle).toHaveAttribute("aria-expanded", "false");
  const after = await page.evaluate(() => window.scrollY);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});

test("search finds labels, synonyms and keys; clears; and shows an empty state", async ({
  page,
}) => {
  await page.goto(`/${ORG}?settings=account`);
  const dialog = settingsDialog(page);
  const search = dialog.getByRole("searchbox", { name: "Search settings" });
  await search.fill("rows");
  await expect(
    dialog
      .locator("#settings-search-results")
      .getByRole("button", { name: /Rows per page/ })
      .first(),
  ).toBeVisible();
  await search.fill("2fa");
  await expect(
    dialog.locator("#settings-search-results").getByRole("button").first(),
  ).toBeVisible();
  await search.fill("tables.defaultPageSize");
  await expect(
    dialog.locator("#settings-search-results").getByRole("button").first(),
  ).toBeVisible();
  await search.fill("zzzz");
  await expect(dialog.getByText("No settings match “zzzz”.")).toBeVisible();
  await dialog.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();

  await search.fill("rows");
  await dialog
    .locator("#settings-search-results")
    .getByRole("button", { name: /Rows per page/ })
    .first()
    .click();
  await expect(page).toHaveURL(/settings=appearance/);
  await expect(dialog.getByLabel("Rows per page")).toBeFocused();
});

test("unsaved edits ask Save, Discard or Keep editing, without stacking dialogs", async ({
  page,
}) => {
  await page.goto(`/${ORG}?settings=account.profile`);
  const dialog = settingsDialog(page);
  await dialog.getByLabel("Title (optional)").fill("Staff engineer");
  await dialog.getByRole("link", { name: "Appearance", exact: true }).click();
  const guard = page.getByRole("alertdialog", { name: "Save your changes?" });
  await expect(guard).toBeVisible();
  await expect(guard.getByRole("button", { name: "Save" })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await guard.getByRole("button", { name: "Keep editing" }).click();
  await expect(guard).toBeHidden();
  await expect(page).toHaveURL(/settings=account\.profile/);
  await expect(dialog.getByLabel("Title (optional)")).toHaveValue("Staff engineer");

  // Escape with unsaved edits asks too; Discard closes and throws the edit away.
  await page.keyboard.press("Escape");
  await expect(guard).toBeVisible();
  await guard.getByRole("button", { name: "Discard" }).click();
  await expect(dialog).toBeHidden();
  await page.goto(`/${ORG}?settings=account.profile`);
  await expect(settingsDialog(page).getByLabel("Title (optional)")).not.toHaveValue(
    "Staff engineer",
  );
});

test("Back, Forward, refresh and direct links", async ({ page }) => {
  await page.goto(`/${ORG}/changes/ch-88`);
  await expect(mainHeading(page)).toContainText("CH-88");
  await openSettings(page);
  const dialog = settingsDialog(page);
  await dialog.getByRole("link", { name: "Billing", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/changes/ch-88\\?settings=billing$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/changes/ch-88\\?settings=$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/changes/ch-88$`));
  await expect(dialog).toBeHidden();
  await page.goForward();
  await expect(dialog).toBeVisible();

  await page.goto(`/${ORG}/changes/ch-88?settings=billing.invoices`);
  await expect(dialog.getByRole("heading", { level: 3, name: "Billing" })).toBeVisible();
  await page.reload();
  await expect(dialog.getByRole("heading", { level: 3, name: "Billing" })).toBeVisible();
  await expect(mainHeading(page)).toContainText("CH-88");
});

test("dialog accessibility: labelled, focus kept inside, Escape and focus return", async ({
  page,
}) => {
  await page.goto(`/${ORG}`);
  await openSettings(page);
  const dialog = settingsDialog(page);
  await expect(dialog).toHaveAttribute("aria-labelledby", "settings-title");
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(
      () => !!document.activeElement?.closest("dialog.settings-dialog"),
    );
    expect(inside, `tab ${i}`).toBe(true);
  }
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Account menu/ })).toBeFocused();
});

test("phone: a list, then a section with Back and Close", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${ORG}?settings=`);
  const dialog = settingsDialog(page);
  await expect(dialog.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  await dialog.getByRole("link", { name: "Billing", exact: true }).click();
  await expect(dialog.getByRole("heading", { level: 3, name: "Billing" })).toBeVisible();
  await expect(dialog.getByRole("navigation", { name: "Settings sections" })).toBeHidden();
  await dialog.getByRole("button", { name: "Back to all settings" }).click();
  await expect(dialog.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await expect(dialog).toBeHidden();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("roles: a member sees personal settings and a plain denial for the rest", async ({ page }) => {
  await page.goto(`/${ORG}?as=member&settings=general`);
  const dialog = settingsDialog(page);
  await expect(dialog.getByText(/Read-only for Member/)).toBeVisible();
  await page.goto(`/${ORG}?as=member&settings=billing.invoices`);
  await expect(dialog.getByText("You can't open Billing as Member")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Account", exact: true })).toBeVisible();
});

test("organization switching: the dialog follows the organization, and drafts stay where they were made", async ({
  page,
}) => {
  await page.goto(`/${ORG}`);
  await page.getByLabel("Describe the task").fill("A Northwind-only draft about the retry policy");
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: /^Harbor & Pine Studio/ }).click();
  await expect(page).toHaveURL(/\/harbor$/);
  await expect(page.getByLabel("Describe the task")).toHaveValue("");

  await openSettings(page);
  await expect(settingsDialog(page)).toContainText("Harbor & Pine Studio");
  await closeSettings(page);

  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: /^Northwind Labs/ }).click();
  await expect(page.getByLabel("Describe the task")).toHaveValue(
    "A Northwind-only draft about the retry policy",
  );
});

test("usage keeps zero, unknown, unavailable, unlimited, not configured and not included apart", async ({
  page,
}) => {
  // Harbor's sample usage holds the cases Northwind does not: usage not reported, a measurement that
  // can't be read, an unlimited allowance and one not configured. The billing role may open Usage.
  await page.goto("/harbor?as=billing&settings=usage");
  const dialog = settingsDialog(page);
  const meterRow = (label: string) => dialog.locator(".meter-row").filter({ hasText: label });
  const row = (label: string) => dialog.locator(".sd-row").filter({ hasText: label });

  // Measured: a meter with the numbers.
  await expect(meterRow("Agent runs this month").getByRole("meter")).toHaveAttribute(
    "aria-valuetext",
    "120 of 500 runs",
  );
  // Unknown usage: no meter, never a number, never zero.
  const tokens = meterRow("Model tokens this month");
  await expect(tokens).toContainText("Unknown, not zero");
  await expect(tokens.getByRole("meter")).toHaveCount(0);
  expect(await tokens.locator(".meter-value").innerText()).not.toMatch(/\d/);
  await expect(tokens.locator(".meter-state")).toHaveText("Unknown");
  // Unavailable usage: also no meter and no number, and labelled apart from unknown.
  const compute = meterRow("Managed compute this month");
  await expect(compute).toContainText("Unavailable, not zero");
  await expect(compute.getByRole("meter")).toHaveCount(0);
  expect(await compute.locator(".meter-value").innerText()).not.toMatch(/\d/);
  await expect(compute.locator(".meter-state")).toHaveText("Unavailable");
  // Allowances: unlimited and not configured read as such.
  await expect(row("Connected repositories")).toContainText("Unlimited");
  await expect(row("Monthly spending cap")).toContainText("Not configured");
  await expect(row("Monthly spending cap")).toContainText("No value is set for this organization.");

  // Northwind: not in plan; and a new organization's measured zero is a zero, with a meter.
  await page.goto(`/${ORG}?settings=usage`);
  await expect(row("Single sign-on")).toContainText("Not in plan");
  await page.goto("/my-org?settings=usage");
  await expect(meterRow("Agent runs this month").getByRole("meter")).toHaveAttribute(
    "aria-valuetext",
    "0 of 50 runs",
  );
});
