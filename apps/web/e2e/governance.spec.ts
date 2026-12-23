import { expect, test, type Page } from "@playwright/test";
import { ORG, PERSONAL, settingsDialog, watchPage } from "./helpers";

/**
 * Personal workspaces, the one-way conversion, the old-case handovers and the states drawn for
 * 3D-4 (owner decisions P2 and P3). Everything here is simulated in the preview; the tests check
 * that each step is shown, ordered and refused as main's contract says.
 */

async function confirmStepUp(page: Page, button: RegExp) {
  // Opens over Settings, whose dialog contains it, so it is found by its own name.
  const dialog = page.getByRole("dialog", { name: "Confirm it’s you" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/Nothing has changed yet/);
  await expect(dialog).toContainText(/Simulated in this preview/);
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toBeHidden();
}

test("a personal workspace says what it is and can be turned into an organization, once", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${PERSONAL}?settings=general`);
  const dialog = settingsDialog(page);
  const group = dialog.getByRole("region", { name: "Workspace type" });
  await expect(group).toContainText("Personal workspace");
  await group.getByRole("button", { name: "Turn into an organization…" }).click();

  const confirm = page.getByRole("dialog", { name: /into an organization\?/ });
  await expect(confirm).toContainText(/can’t be undone/);
  await expect(confirm).toContainText(/no way back/);
  await expect(confirm.getByRole("link", { name: "Create an organization" })).toBeVisible();
  const go = confirm.getByRole("button", { name: "Turn into an organization" });
  await expect(go).toBeDisabled();
  await confirm.getByLabel("I understand that this is permanent.").check();
  await go.click();
  await confirmStepUp(page, /Confirm with your second factor/);

  await expect(group).toContainText("Organization");
  await expect(group).toContainText(/This was your personal workspace until/);
  await expect(group.getByRole("button", { name: /Turn into an organization/ })).toHaveCount(0);
  expect(watch.problems).toEqual([]);
});

test("a personal workspace refuses invitations and explains why", async ({ page }) => {
  await page.goto(`/${PERSONAL}?settings=people`);
  const dialog = settingsDialog(page);
  await expect(dialog.getByRole("note")).toContainText(/nobody can be invited or join/);
  await expect(dialog.getByRole("link", { name: /Invite people/ })).toHaveCount(0);
});

test("the person whose workspace it was asks to open an old case, with a lead and a reason", async ({
  page,
}) => {
  await page.goto(`/${ORG}/investigations`);
  const section = page.getByRole("region", { name: "Cases from the personal workspace" });
  await expect(section).toContainText(/was your personal workspace until/);
  const rows = section.getByRole("list", { name: "Cases from the personal workspace" });
  await expect(rows.getByRole("listitem")).toHaveCount(3);
  await rows.getByRole("button", { name: "Ask to open… HC-302" }).click();

  const ask = page.getByRole("dialog", { name: "Ask to open this case" });
  const send = ask.getByRole("button", { name: "Send request" });
  await expect(send).toBeDisabled();
  await ask.getByLabel("Reason").fill("Customer audit needs the earlier records");
  await send.click();
  await confirmStepUp(page, /Confirm with your second factor/);
  const row = rows.getByRole("listitem").filter({ hasText: "HC-302" });
  await expect(row).toContainText("Waiting for a decision");
  await expect(row).toContainText("Customer audit needs the earlier records");
});

test("a security analyst who did not ask approves; one who asked can't decide", async ({
  page,
}) => {
  await page.goto(`/harbor/investigations?as=security`);
  const rows = page.getByRole("list", { name: "Cases from the personal workspace" });
  const row = rows.getByRole("listitem").filter({ hasText: "HC-401" });
  // The titles stay with the person whose workspace it was.
  await expect(row).toContainText("Title visible only to the person whose workspace it was");
  await row.getByRole("button", { name: "Approve… HC-401" }).click();
  await page
    .getByRole("dialog", { name: "Approve this handover?" })
    .getByRole("button", { name: "Approve" })
    .click();
  await confirmStepUp(page, /Confirm with your second factor/);
  await expect(row).toContainText("Approved");

  // In Northwind, Ada asked for HC-301 herself: no decision buttons for her.
  await page.goto(`/${ORG}/investigations?as=security`);
  const own = page
    .getByRole("list", { name: "Cases from the personal workspace" })
    .getByRole("listitem")
    .filter({ hasText: "HC-301" });
  await expect(own).toContainText("Waiting for a decision");
  await expect(own.getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);
});

test("an archived project is read-only, and restoring it can be refused by the plan", async ({
  page,
}) => {
  await page.goto(`/${ORG}/projects/legacy-importer`);
  await expect(page.getByText("This project is archived")).toBeVisible();
  await expect(page.getByRole("link", { name: /New task in this project/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Preview/ }).click();
  await page.getByRole("button", { name: "The plan has no room" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Restore project" }).click();
  await expect(page.getByText("Your plan has no room for another project")).toBeVisible();
  await expect(page.getByText(/Reference corr_sample_0002/)).toBeVisible();
  await expect(page.getByRole("link", { name: "See plan limits" })).toBeVisible();
  await expect(page.getByText("This project is archived")).toBeVisible();
});

test("a suspended organization opens nothing", async ({ page }) => {
  await page.goto(`/${ORG}`);
  await page.getByRole("button", { name: /^Preview/ }).click();
  await page.getByLabel("Organization status").selectOption("suspended");
  await expect(page.getByRole("heading", { level: 1, name: /is suspended$/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  await page.getByRole("button", { name: /Make it active again/ }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
});

test("signing out other sessions asks for a fresh sign-in first", async ({ page }) => {
  await page.goto(`/${ORG}?settings=login`);
  const dialog = settingsDialog(page);
  await dialog.getByRole("button", { name: "Sign out everywhere else" }).click();
  await dialog.getByRole("button", { name: "Revoke others (simulated)" }).click();
  await confirmStepUp(page, /Sign in again/);
  await expect(dialog.getByRole("button", { name: "Sign out everywhere else" })).toHaveCount(0);
});

test("an account change shows how it went at the identity provider", async ({ page }) => {
  await page.goto(`/${ORG}?settings=account&action=update_email&action_status=cancelled`);
  const dialog = settingsDialog(page);
  await expect(dialog.getByText("Nothing changed")).toBeVisible();
  await dialog.getByRole("button", { name: "Dismiss" }).click();
  await expect(dialog.getByText("Nothing changed")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Change password (simulated)" }).click();
  await expect(dialog.getByText("Your password was changed")).toBeVisible();
});
