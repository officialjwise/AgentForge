import { expect, test } from "@playwright/test";
import {
  ORG,
  OWN_ORG,
  mainHeading,
  navTo,
  openAccountMenu,
  openSettings,
  pickSegment,
  settingsDialog,
  signInThroughProvider,
  watchPage,
} from "./helpers";

/**
 * The click-through journeys. Each starts from a fresh tab (fresh sample data) and moves only by
 * clicking what a person would click; a direct URL is used only where the journey says "visit".
 * Every simulated action must say so on screen.
 */

test("1. signed out → organization → project → repository → new task → conversation → diff → review → tests → evidence", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${ORG}`);
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signed-out$/);
  await expect(mainHeading(page)).toHaveText(/You.re signed out/);

  await page.getByRole("link", { name: "Sign in again" }).click();
  await expect(mainHeading(page)).toHaveText("Sign in to AgentForge");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByText("Opening GitHub to sign in")).toBeVisible();
  await expect(page.getByText("Not a real GitHub page")).toBeVisible();
  await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
  await expect(page).toHaveURL(/\/auth\/select-organization$/);
  await page.getByRole("link", { name: /Northwind Labs/ }).click();
  await expect(mainHeading(page)).toHaveText("What do you want to work on?");

  await navTo(page, "Projects");
  await page
    .getByRole("link", { name: /Warehouse inventory synchronisation/ })
    .first()
    .click();
  await page
    .locator("#main")
    .getByRole("link", { name: /^Repositories/ })
    .first()
    .click();
  await expect(page).toHaveURL(/tab=repositories/);
  await page
    .getByRole("link", { name: /northwind\/inventory-sync/ })
    .first()
    .click();
  await expect(mainHeading(page)).toContainText("inventory-sync");
  await page.getByRole("link", { name: /^Start a task on / }).click();

  await expect(mainHeading(page)).toHaveText("New task");
  await page
    .getByLabel("Describe the task")
    .fill("Add a unit test that proves the jitter never exceeds the capped delay.");
  await page.getByRole("button", { name: "Start task" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-p\\d+$`));
  await expect(mainHeading(page)).toContainText("Add a unit test that proves the jitter");
  await expect(page.getByText("Completed").first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/No agent ran/)).toBeVisible();

  await page.getByRole("link", { name: "Conversation", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/conversations/`));
  await expect(
    page
      .getByRole("list", { name: "Messages" })
      .getByText("Add a unit test that proves the jitter never exceeds the capped delay."),
  ).toBeVisible();
  await expect(page.getByText(/This is a scripted preview/)).toBeVisible();

  await navTo(page, "Code Changes");
  await page.getByRole("link", { name: /CH-88/ }).click();
  await expect(page.getByRole("table").first()).toBeVisible();
  await page.getByRole("link", { name: "Review this change" }).click();
  await expect(mainHeading(page)).toContainText(/R-51|Review/);

  await navTo(page, "Tests");
  await page.getByRole("link", { name: /TR-301/ }).click();
  await expect(page.getByText(/caps jitter at the maximum delay/).first()).toBeVisible();

  await navTo(page, "Evidence");
  await page.getByRole("link", { name: /EV-1001/ }).click();
  await expect(page.getByText("Unavailable").first()).toBeVisible();

  expect(watch.problems).toEqual([]);
  expect(watch.external).toEqual([]);
});

test("2. finding → investigation → evidence → timeline, with a restricted case and uncertain times", async ({
  page,
}) => {
  await page.goto(`/${ORG}/findings`);
  await page.getByRole("link", { name: /F-15/ }).click();
  await page.getByRole("link", { name: /INV-4/ }).click();
  await expect(mainHeading(page)).toContainText("Outbound connection during a pipeline build");
  await page
    .getByRole("link", { name: /^EV-\d+$/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/evidence/ev-\\d+$`));
  await page.getByRole("link", { name: "INV-4" }).click();
  await page.getByRole("link", { name: "Open timeline" }).click();
  await expect(page).toHaveURL(/timeline\?investigation=inv-4/);
  await expect(page.getByText(/± \d+ (ms|s|min)/).first()).toBeVisible();
  await expect(page.getByText(/^(observed|corroborated|inferred)$/).first()).toBeVisible();

  // The restricted case: listed without its title, opened without its content.
  await navTo(page, "Investigations");
  await expect(page.getByRole("link", { name: /INV-5 Restricted case/ })).toBeVisible();
  await expect(page.getByText("Access review: former contractor account")).toHaveCount(0);
  await page.getByRole("link", { name: /INV-5 Restricted case/ }).click();
  await expect(page.getByRole("heading", { name: "This case is restricted" })).toBeVisible();
  await page.getByRole("button", { name: "Request access" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /simulated/ })
      .first(),
  ).toBeVisible();

  // Events of unknown time are listed apart rather than guessed into place.
  await navTo(page, "Timeline");
  await expect(page.getByRole("heading", { name: "Time unknown" })).toBeVisible();
  await expect(page.getByText(/restricted case/)).toBeVisible();
});

test("3. deployment → logs → monitoring, including an environment without metrics", async ({
  page,
}) => {
  await page.goto(`/${ORG}/deployments`);
  await page
    .getByRole("link", { name: /1\.8\.0-rc\.2|D-77/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/deployments/d-77$`));
  await page.locator("#main").getByRole("link", { name: "Logs" }).click();
  await expect(page).toHaveURL(/logs\?env=env-inv-staging/);
  await expect(
    page.getByRole("region", { name: "Log lines for inventory-sync · staging" }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Operations pages" })
    .getByRole("link", { name: "Monitoring" })
    .click();
  await expect(page.getByText("Stale").first()).toBeVisible();
  await expect(page.getByText("Unavailable").first()).toBeVisible();
  await page
    .getByLabel("Environment", { exact: true })
    .selectOption({ label: "inventory-sync · development" });
  await expect(
    page.getByRole("heading", { name: "Monitoring unavailable for this environment" }),
  ).toBeVisible();
});

test("4. invite → accept a sample invitation → change organization → isolation", async ({
  page,
}) => {
  await page.goto(`/${ORG}?settings=people.invitations`);
  const dialog = settingsDialog(page);
  await dialog.getByLabel("Email address").fill("not-an-email");
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(
    dialog.getByText("Enter an email address like name@example.test.").first(),
  ).toBeVisible();
  await dialog.getByLabel("Email address").fill("lin.zhou@example.test");
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByText("lin.zhou@example.test", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/No email is sent/).first()).toBeVisible();

  await dialog.getByRole("link", { name: "Account", exact: true }).click();
  await dialog.getByRole("link", { name: /^Review invitation to Orbit Freight/ }).click();
  await expect(mainHeading(page)).toHaveText("Join Orbit Freight");
  await page.getByRole("button", { name: "Accept and join (simulated)" }).click();
  await expect(page).toHaveURL(/\/orbit$/);
  await expect(page.getByRole("button", { name: /^Account menu.*Orbit Freight/ })).toBeVisible();

  // Nothing from Northwind is visible inside Orbit Freight: not in its lists, not in search.
  await navTo(page, "Projects");
  await expect(page).toHaveURL(/\/orbit\/projects$/);
  await expect(page.getByText("Warehouse inventory synchronisation")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: /Search pages, projects, tasks/ }).fill("T-142");
  await expect(page.getByText(/No page, project, task, setting or action matches/)).toBeVisible();
  await page.keyboard.press("Escape");

  // A full load starts a fresh tab, so the membership is gone again: the preview keeps nothing.
  await page.goto("/orbit");
  await expect(page.getByRole("heading", { name: /not a member of Orbit Freight/ })).toBeVisible();
});

test("4b. switching organization from the menu keeps data apart", async ({ page }) => {
  await page.goto(`/${ORG}/projects`);
  await expect(
    page.getByText("Warehouse inventory synchronisation and demand forecasting").first(),
  ).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: /^Harbor & Pine Studio/ }).click();
  await expect(page).toHaveURL(/\/harbor$/);
  await navTo(page, "Projects");
  await expect(
    page.getByText("Warehouse inventory synchronisation and demand forecasting"),
  ).toHaveCount(0);
  await expect(page.getByText("Booking service").first()).toBeVisible();
});

test("5. usage → plan change review → invoice → masked payment methods, then denied to a member", async ({
  page,
}) => {
  await page.goto(`/${ORG}?settings=usage`);
  const dialog = settingsDialog(page);
  await expect(dialog.getByRole("meter").first()).toBeVisible();
  // Northwind's usage is all measured. Its evidence retention allowance is not reported, so it reads
  // Unknown with a note, and is not presented as unknown usage (Daniel's decision, 2026-12-22).
  const retention = dialog.locator(".sd-row").filter({ hasText: "Evidence retention" });
  await expect(retention).toContainText("Unknown");
  await expect(retention).toContainText(
    "This plan does not report a value. Unknown is not none and not unlimited.",
  );
  await expect(dialog.getByText(/Unknown, not zero/)).toHaveCount(0);
  await dialog.getByRole("link", { name: "Billing", exact: true }).click();
  await dialog.getByRole("link", { name: "Change plan" }).click();
  await dialog.getByRole("radio", { name: /^Pro\b/ }).check();
  await expect(dialog.getByRole("heading", { name: "Review: Teams → Pro" })).toBeVisible();
  await expect(dialog.getByText("Features you would lose")).toBeVisible();
  // Northwind has more members than Pro allows, so the change is blocked, with the reason.
  await expect(dialog.getByText("More members than the new plan allows")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Schedule change" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/settings=billing\.subscription$/);

  await dialog.getByRole("link", { name: "SAMPLE-2026-012" }).click();
  await expect(dialog.getByText(/Sample figures without a currency/)).toBeVisible();
  await expect(dialog).not.toContainText(/[$€£¥₵]|\b(USD|EUR|GBP|GHS)\b/);

  await page.goto(`/${ORG}?settings=billing.payment-methods`);
  await expect(dialog.getByText(/•••• 0000/)).toBeVisible();
  expect(await dialog.innerText()).not.toMatch(/\b\d{12,19}\b/);
  await dialog.getByRole("button", { name: "Add payment method" }).click();
  await expect(dialog.getByRole("note")).toContainText(/provider/i);
  await expect(dialog.getByRole("note").locator("input")).toHaveCount(0);
  await dialog.getByRole("note").getByRole("button", { name: "Close" }).click();

  await page.goto(`/${ORG}?as=member&settings=billing.payment-methods`);
  await expect(dialog.getByText("You can't open Billing as Member")).toBeVisible();
  await expect(dialog.getByText(/•••• 0000/)).toHaveCount(0);
});

test("6. preference → reload → persistence → sign out → signed-out entry", async ({ page }) => {
  await page.goto(`/${ORG}`);
  await openSettings(page);
  await settingsDialog(page).getByRole("link", { name: "Appearance", exact: true }).click();
  await pickSegment(page, "Theme", "Light");
  await pickSegment(page, "Density", "Compact");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(settingsDialog(page).getByRole("radio", { name: "Light" })).toBeChecked();
  // Only the two non-sensitive preference keys: appearance and the sample-data switch.
  const stored = await page.evaluate(() => Object.keys(localStorage).sort());
  expect(stored).toEqual(["af-web-prefs", "af-web-preview-sample"]);
  await settingsDialog(page).getByRole("button", { name: "Close settings" }).click();

  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signed-out$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // A workspace URL while signed out shows the signed-out entry, which signs back in to that URL.
  // Since the preview opens as a new account, the workspace preview is your own organization; the
  // URL is awaited first because the signed-out screen it leaves has the same heading.
  await page.getByRole("link", { name: "Back to the workspace preview" }).click();
  await expect(page).toHaveURL(new RegExp(`/${OWN_ORG}$`));
  await expect(page.getByRole("heading", { name: /You.re signed out/ })).toBeVisible();
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/auth/sign-in\\?return=%2F${OWN_ORG}$`));
  await signInThroughProvider(page);
  await expect(page).toHaveURL(new RegExp(`/${OWN_ORG}$`));
  await expect(mainHeading(page)).toHaveText("Start with a project");
});
