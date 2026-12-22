import { expect, test } from "@playwright/test";
import { openAs, rowAction, watch } from "./support";

/**
 * 3E settings acceptance in the fixture preview: an audited administrator change with rollback, a
 * refused unauthorized change, protected controls that cannot be switched off, secrets never shown
 * and open owner decisions that cannot be set. The real API checks are 3E-4's, after 3C.
 */
const FLAG = "flags.console.announcementBanner";

test("an administrator change becomes a new audited revision and can be rolled back", async ({
  page,
}) => {
  const w = watch(page);
  await openAs(page, "super_admin", `/configuration/${FLAG}`);
  await page.getByLabel("New value").selectOption("true");
  await page.getByRole("button", { name: "Review change" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Confirm and activate" }).click();
  await expect(dialog.getByText("Done (simulated)")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("tab", { name: /History/ }).click();
  const history = page.getByRole("table", { name: `Revision history of ${FLAG}` });
  await expect(
    history.getByRole("row").filter({ hasText: "true" }).getByText("active"),
  ).toBeVisible();

  await history
    .getByRole("row")
    .filter({ hasText: "superseded" })
    .first()
    .getByRole("button", { name: "Roll back" })
    .click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Confirm rollback" }).click();
  await expect(dialog.getByText("Done (simulated)")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("false").first()).toBeVisible();

  await page.getByRole("tab", { name: /Audit/ }).click();
  await expect(page.getByText(FLAG).first()).toBeVisible();
  w.assertClean();
});

test("a role outside the key's change path is refused and the attempt is audited", async ({
  page,
}) => {
  await openAs(page, "finance_admin", `/configuration/${FLAG}`);
  await expect(page.getByText(/Held by:/).first()).toBeVisible();
  await page.getByRole("button", { name: "Review change" }).click();
  // The attempt is not a change dialog: the simulated server refuses it and records the attempt.
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Action refused" })).toBeVisible();
  await expect(dialog.getByText(/^Refused:/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Confirm/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.goto("/audit");
  await expect(page.getByText(/^Attempted:/).first()).toBeVisible();
});

test("protected controls are rules, not settings: nothing can switch them off", async ({
  page,
}) => {
  await openAs(page, "platform_owner", "/configuration");
  const panel = page.getByRole("region", { name: "Protected controls" });
  for (const label of [
    "Tenant isolation",
    "Evidence integrity",
    "Mandatory approvals",
    "Audit protection",
  ]) {
    await expect(panel.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(panel.getByRole("switch")).toHaveCount(0);
  await expect(panel.getByRole("checkbox")).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);
});

test("a secret is write or rotate only and its reference is never shown", async ({ page }) => {
  await openAs(page, "security_admin", "/configuration/ai.provider.alpha.credential");
  await expect(page.getByText(/write or rotate only/).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("secret-ref");
});

test("an open owner decision has no value and cannot be set from the console", async ({ page }) => {
  await openAs(page, "platform_owner", "/configuration/admin.breakGlass.maxDuration");
  await expect(page.getByText("Not set (OD-19)").first()).toBeVisible();
  await expect(page.getByText(/Owner decision OD-19: no built-in value/).first()).toBeVisible();
  // No change path exists at all, not even a disabled one.
  await expect(page.getByRole("button", { name: "Review change" })).toHaveCount(0);
  await expect(page.getByLabel("New value")).toHaveCount(0);
});

test("the registry links a search, a filter and a compare view", async ({ page }) => {
  await openAs(page, "platform_owner", "/configuration?q=egress");
  await expect(page.getByRole("link", { name: "security.policy.egress.default" })).toBeVisible();
  await rowAction(page, "security.policy.egress.default", "Compare revisions");
  await expect(page.getByRole("tab", { name: "Compare", selected: true })).toBeVisible();
  await expect(page.getByLabel(/Revision \d+ compared with revision \d+/)).toBeVisible();
});
