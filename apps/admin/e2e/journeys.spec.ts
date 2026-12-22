import { expect, test } from "@playwright/test";
import { confirmAction, openAs, REASON, rowAction, switchTo, watch } from "./support";

/**
 * Governed journeys through the fixture preview: dual control, self-approval refusal, refused
 * attempts in the audit trail, class A confirmation, break-glass and delegated access. Every outcome
 * is simulated in the browser; the server-side equivalents are 3E-4's acceptance, after 3C.
 */

test("dual control: a class B proposal waits for another person and executes only on approval", async ({
  page,
}) => {
  const w = watch(page);
  await openAs(page, "super_admin", "/organizations");
  await rowAction(page, "org-orbit", "Propose reinstatement");
  await confirmAction(page, "Confirm and propose", REASON);
  const dialog = page.getByRole("dialog");
  const approvalLink = dialog
    .getByRole("link", { name: /^Approval APR-\d+/ })
    .or(dialog.getByRole("link", { name: /APR-\d+/ }));
  const approvalId = ((await approvalLink.first().textContent()) ?? "").match(/APR-\d+/)![0];
  await dialog.getByRole("button", { name: "Close" }).click();

  // The proposer cannot approve their own proposal.
  await page.goto(`/approvals/${approvalId}`);
  await expect(page.getByText(/cannot approve your own proposal|row 9/i).first()).toBeVisible();

  // The Platform Owner approves; the organization is active again.
  await switchTo(page, "platform_owner", `/approvals/${approvalId}`);
  await page.getByRole("button", { name: "Approve" }).click();
  await confirmAction(page, "Confirm and approve", REASON);
  await expect(page.getByRole("dialog").getByText(/Approved and executed/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await page.goto("/organizations?org=org-orbit");
  await expect(
    page.getByRole("region", { name: "Orbitwise Education" }).getByText("active", { exact: true }),
  ).toBeVisible();
  w.assertClean();
});

test("a role without the verb is refused and the refusal is in the audit trail", async ({
  page,
}) => {
  await openAs(page, "finance_admin", "/organizations");
  await rowAction(page, "org-northwind", "Suspend (not permitted)");
  await expect(
    page.getByRole("status").or(page.getByRole("alert")).getByText("Refused").first(),
  ).toBeVisible();
  await page.goto("/audit");
  await expect(page.getByText(/Attempted: Suspend Northwind Labs/).first()).toBeVisible();
});

test("a protective action (class A) asks for a reason and a step-up confirmation", async ({
  page,
}) => {
  await openAs(page, "infra_admin", "/infrastructure");
  await rowAction(page, "pool-arm64-large-a", "Cordon");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText(/Enter a reason/)).toBeVisible();
  await confirmAction(page, "Cordon pool", REASON);
  await expect(dialog.getByText("Done (simulated)")).toBeVisible();
});

test("class C refuses outright without an independent approver", async ({ page }) => {
  await openAs(page, "security_admin", "/access", { pool: "single_operator" });
  await page.getByRole("button", { name: /Request break-glass/ }).click();
  await confirmAction(page, "Submit for independent approval", REASON);
  await expect(
    page
      .getByRole("dialog")
      .getByText(/independent/i)
      .first(),
  ).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("refused").first()).toBeVisible();
});

test("break-glass issues no grant even when approved, because OD-19 has no value", async ({
  page,
}) => {
  await openAs(page, "security_admin", "/access");
  await page.getByRole("button", { name: /Request break-glass/ }).click();
  await confirmAction(page, "Submit for independent approval", REASON);
  const approvalId = (
    (await page
      .getByRole("dialog")
      .getByText(/APR-\d+/)
      .first()
      .textContent()) ?? ""
  ).match(/APR-\d+/)![0];
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await switchTo(page, "platform_owner", `/approvals/${approvalId}`);
  await page.getByRole("button", { name: "Approve" }).click();
  await confirmAction(page, "Confirm and approve", REASON);
  await expect(page.getByRole("dialog").getByText(/no grant is issued/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await page.goto("/access");
  await expect(page.getByText("blocked: no maximum").first()).toBeVisible();
});

test("delegated content needs a live tenant grant and stops when it expires", async ({ page }) => {
  await openAs(page, "support_agent", "/support?ticket=SUP-2031");
  await page.getByRole("tab", { name: /Delegated access/ }).click();
  await page.getByRole("button", { name: "View delegated content" }).click();
  await expect(page.getByText(/No live consent grant/).first()).toBeVisible();

  await page.getByRole("button", { name: "Request consent" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Send request" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Grant", exact: true }).click();
  await page.getByRole("button", { name: "View delegated content" }).click();
  await expect(page.getByText("Done (simulated)").first()).toBeVisible();

  await page.getByRole("button", { name: "Expire grant" }).click();
  await page.getByRole("button", { name: "View delegated content" }).click();
  await expect(page.getByText(/consent grant expired/i).first()).toBeVisible();
});

test("signing key material cannot be read by any role, the Security Administrator included", async ({
  page,
}) => {
  await openAs(page, "security_admin", "/security");
  await page.getByRole("button", { name: "Read key material" }).click();
  await expect(page.getByText("Refused").first()).toBeVisible();
  await page.goto("/audit");
  await expect(page.getByText(/Attempted: Read signing key material/).first()).toBeVisible();
});
