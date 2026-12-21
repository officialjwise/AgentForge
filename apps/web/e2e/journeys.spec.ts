import { expect, test, type Page } from "@playwright/test";
import { ORG, chooseRole, mainHeading, openAccountMenu, pickSegment, signInThroughProvider, watchPage } from "./helpers";

/**
 * The six click-through journeys of the brief. Each starts from a fresh tab (fresh sample data) and
 * moves only by clicking what a person would click; a direct URL is used only where the journey says
 * "visit". Every simulated action must say so on screen.
 */

/** Opens a sidebar page, expanding its group first when it is collapsed. */
async function navTo(page: Page, group: string, label: string) {
  const nav = page.getByRole("navigation", { name: "Primary" });
  const link = nav.getByRole("link", { name: label, exact: true });
  if (!(await link.isVisible())) await nav.getByRole("button", { name: group, exact: true }).click();
  await link.click();
  await expect(mainHeading(page)).toBeVisible();
}

test("1. signed out → organization → project → repository → new task → conversation → diff → review → tests → evidence", async ({ page, baseURL }) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${ORG}`);
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signed-out$/);
  await expect(mainHeading(page)).toHaveText(/You.re signed out/);

  await page.getByRole("link", { name: "Sign in again" }).click();
  await expect(mainHeading(page)).toHaveText("Sign in to AgentForge");
  await page.getByRole("button", { name: "Continue with your identity provider" }).click();
  await expect(page.getByText("Opening the identity provider to sign in")).toBeVisible();
  await expect(page.getByRole("group", { name: "Sample identity provider" })).toBeVisible();
  await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
  await expect(page).toHaveURL(/\/auth\/select-organization$/);
  await page.getByRole("link", { name: /Northwind Labs/ }).click();
  await expect(mainHeading(page)).toHaveText(/Welcome back, Ada/);

  await navTo(page, "Workspace", "Projects");
  await page.getByRole("link", { name: /Warehouse inventory synchronisation/ }).first().click();
  await page.locator("#main").getByRole("link", { name: /^Repositories/ }).first().click();
  await expect(page).toHaveURL(/tab=repositories/);
  await page.getByRole("link", { name: /northwind\/inventory-sync/ }).first().click();
  await expect(mainHeading(page)).toContainText("inventory-sync");
  await page.getByRole("link", { name: /^Start a task on / }).click();

  await expect(mainHeading(page)).toHaveText("New task");
  await page.getByLabel("Title").fill("Add a jitter test for the retry policy");
  await page.getByLabel("Description").fill("Add a unit test that proves the jitter never exceeds the capped delay.");
  await page.getByRole("button", { name: "Start task" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-p\\d+$`));
  await expect(mainHeading(page)).toContainText("Add a jitter test for the retry policy");
  await expect(page.getByText("Completed").first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/No agent ran/)).toBeVisible();

  await page.getByRole("link", { name: "Conversation", exact: true }).click();
  await expect(page.getByText("Add a unit test that proves the jitter never exceeds the capped delay.")).toBeVisible();
  await expect(page.getByText(/This is a scripted preview/)).toBeVisible();

  await navTo(page, "Development", "Code Changes");
  await page.getByRole("link", { name: /CH-88/ }).click();
  await expect(page.getByRole("table").first()).toBeVisible();
  await page.getByRole("link", { name: "Review this change" }).click();
  await expect(mainHeading(page)).toContainText(/R-51|Review/);

  await navTo(page, "Development", "Tests");
  await page.getByRole("link", { name: /TR-301/ }).click();
  await expect(page.getByText(/caps jitter at the maximum delay/).first()).toBeVisible();

  await navTo(page, "Security & Forensics", "Evidence");
  await page.getByRole("link", { name: /EV-1001/ }).click();
  await expect(page.getByText("Unavailable").first()).toBeVisible();

  expect(watch.problems).toEqual([]);
  expect(watch.external).toEqual([]);
});

test("2. finding → investigation → evidence → timeline, with a restricted case and uncertain times", async ({ page }) => {
  await page.goto(`/${ORG}/findings`);
  await page.getByRole("link", { name: /F-15/ }).click();
  await page.getByRole("link", { name: /INV-4/ }).click();
  await expect(mainHeading(page)).toContainText("Outbound connection during a pipeline build");
  await page.getByRole("link", { name: /^EV-\d+$/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/evidence/ev-\\d+$`));
  await page.getByRole("link", { name: "INV-4" }).click();
  await page.getByRole("link", { name: "Open timeline" }).click();
  await expect(page).toHaveURL(/timeline\?investigation=inv-4/);
  await expect(page.getByText(/± \d+ (ms|s|min)/).first()).toBeVisible();
  await expect(page.getByText(/^(observed|corroborated|inferred)$/).first()).toBeVisible();

  // The restricted case: listed without its title, opened without its content.
  await navTo(page, "Security & Forensics", "Investigations");
  await expect(page.getByRole("link", { name: /INV-5 Restricted case/ })).toBeVisible();
  await expect(page.getByText("Access review: former contractor account")).toHaveCount(0);
  await page.getByRole("link", { name: /INV-5 Restricted case/ }).click();
  await expect(page.getByRole("heading", { name: "This case is restricted" })).toBeVisible();
  await page.getByRole("button", { name: "Request access" }).click();
  await expect(page.getByRole("status").filter({ hasText: /simulated/ }).first()).toBeVisible();

  // Events of unknown time are listed apart rather than guessed into place.
  await navTo(page, "Security & Forensics", "Timeline");
  await expect(page.getByRole("heading", { name: "Time unknown" })).toBeVisible();
  await expect(page.getByText(/restricted case/)).toBeVisible();
});

test("3. deployment → logs → monitoring, including an environment without metrics", async ({ page }) => {
  await page.goto(`/${ORG}/deployments`);
  await page.getByRole("link", { name: /1\.8\.0-rc\.2|D-77/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/deployments/d-77$`));
  await page.locator("#main").getByRole("link", { name: "Logs" }).click();
  await expect(page).toHaveURL(/logs\?env=env-inv-staging/);
  await expect(page.getByRole("region", { name: "Log lines for inventory-sync · staging" })).toBeVisible();
  await navTo(page, "Operations", "Monitoring");
  await expect(page.getByText("Stale").first()).toBeVisible();
  await expect(page.getByText("Unavailable").first()).toBeVisible();
  await page.getByLabel("Environment").selectOption({ label: "inventory-sync · development" });
  await expect(page.getByRole("heading", { name: "Monitoring unavailable for this environment" })).toBeVisible();
});

test("4. invite → accept a sample invitation → change organization → isolation", async ({ page }) => {
  await page.goto(`/${ORG}/invitations`);
  await page.getByLabel("Email address").fill("not-an-email");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Enter an email address like name@example.test.").first()).toBeVisible();
  await page.getByLabel("Email address").fill("lin.zhou@example.test");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("lin.zhou@example.test", { exact: true })).toBeVisible();
  await expect(page.getByText(/No email was sent/).first()).toBeVisible();

  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Organizations" }).click();
  await page.getByRole("link", { name: /Review/ }).first().click();
  await expect(mainHeading(page)).toHaveText("Join Orbit Freight");
  await page.getByRole("button", { name: "Accept and join (simulated)" }).click();
  await expect(page).toHaveURL(/\/orbit$/);
  await expect(page.getByRole("button", { name: /Orbit Freight.*switch organization/i })).toBeVisible();

  // Nothing from Northwind is visible inside Orbit Freight: not in its lists, not in search.
  await navTo(page, "Workspace", "Projects");
  await expect(page).toHaveURL(/\/orbit\/projects$/);
  await expect(page.getByText("Warehouse inventory synchronisation")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Search pages, projects, tasks and actions" }).fill("T-142");
  await expect(page.getByText(/No page, project, task or action matches/)).toBeVisible();
  await page.keyboard.press("Escape");

  // A full load starts a fresh tab, so the membership is gone again: the preview keeps nothing.
  await page.goto("/orbit");
  await expect(page.getByRole("heading", { name: /not a member of Orbit Freight/ })).toBeVisible();
});

test("4b. switching organization from the menu keeps data apart", async ({ page }) => {
  await page.goto(`/${ORG}/projects`);
  await expect(page.getByText("Warehouse inventory synchronisation and demand forecasting").first()).toBeVisible();
  await page.getByRole("button", { name: /Northwind Labs.*switch organization/i }).first().click();
  await page.getByRole("menuitem", { name: /Harbor & Pine Studio/ }).click();
  await expect(page).toHaveURL(/\/harbor$/);
  await navTo(page, "Workspace", "Projects");
  await expect(page.getByText("Warehouse inventory synchronisation and demand forecasting")).toHaveCount(0);
  await expect(page.getByText("Booking service").first()).toBeVisible();
});

test("5. usage → subscription review → invoice → masked payment methods, then denied to a member", async ({ page }) => {
  await page.goto(`/${ORG}/usage`);
  await expect(page.getByRole("meter").first()).toBeVisible();
  await page.getByRole("link", { name: "Subscription", exact: true }).first().click();
  await page.getByRole("link", { name: "Change plan" }).click();
  await page.locator("label.plan-card").filter({ has: page.locator(".card-title", { hasText: /^Pro$/ }) }).click();
  await expect(page.getByRole("heading", { name: "Review: Teams → Pro" })).toBeVisible();
  await expect(page.getByText("Features you would lose")).toBeVisible();
  // Northwind has more members than Pro allows, so the change is blocked, with the reason.
  await expect(page.getByText("More members than the new plan allows")).toBeVisible();
  await expect(page.getByRole("button", { name: "Schedule change" })).toBeDisabled();
  await page.locator("#main").getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/billing/subscription$`));

  await page.getByRole("link", { name: "Invoices", exact: true }).first().click();
  await page.getByRole("link", { name: "SAMPLE-2026-012" }).click();
  await expect(page.getByText("Sample invoice")).toBeVisible();
  await expect(page.getByText(/\(sample\)/).first()).toBeVisible();

  await navTo(page, "Usage & Billing", "Payment Methods");
  await expect(page.getByText(/•••• 0000/)).toBeVisible();
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/\b\d{12,19}\b/);
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page.getByRole("dialog")).toContainText(/provider/i);
  await expect(page.getByRole("dialog").locator("input")).toHaveCount(0);
  await page.getByRole("button", { name: "Understood" }).click();

  await chooseRole(page, "Member");
  await expect(page.getByRole("heading", { name: /You don't have access/ })).toBeVisible();
  await expect(page.getByText(/•••• 0000/)).toHaveCount(0);
});

test("6. preference → reload → persistence → sign out → signed-out entry", async ({ page }) => {
  await page.goto("/account/preferences");
  await pickSegment(page, "Theme", "Light");
  await pickSegment(page, "Density", "Compact");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  const stored = await page.evaluate(() => Object.keys(localStorage));
  expect(stored).toEqual(["af-web-prefs"]);

  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signed-out$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // A workspace URL while signed out shows the signed-out entry, which signs back in to that URL.
  await page.getByRole("link", { name: "Back to the workspace preview" }).click();
  await expect(page.getByRole("heading", { name: /You.re signed out/ })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).first().click();
  await expect(page).toHaveURL(/\/auth\/sign-in\?return=%2Fnorthwind/);
  await signInThroughProvider(page);
  await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
  await expect(mainHeading(page)).toHaveText(/Welcome back/);
});
