import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { review } from "../tests/unit/live-answers";
import { answerStaffSession, documentOverflow, PREFS_KEY, watch } from "./support";

/**
 * The reviews of the integrated build, with answers prepared in the browser. They prove what the
 * console asks for and what it draws, never what the administration API decides.
 */
const ONE = review();
const LONG = review({
  id: `rvw_${"3".repeat(26)}`,
  kind: "single_operator",
  action: "staff.authenticators.reset",
  target: { type: "staff", id: "x".repeat(200) },
  tenant_id: `tnt_${"3".repeat(26)}`,
  approval_id: `apr_${"3".repeat(26)}`,
  can_complete: false,
});

/** Answers the reads and one review. Gives the reviews that were sent. */
async function answer(page: Page) {
  const sent: { path: string; key?: string; csrf?: string; body: unknown }[] = [];
  await answerStaffSession(page, ["platform_owner"]);
  await page.route("**/admin/v1/reviews**", (route) =>
    route.fulfill({ json: { data: [ONE, LONG], page: { next_cursor: null, has_more: false } } }),
  );
  await page.route("**/admin/v1/reviews/**", (route) => {
    const request = route.request();
    const headers = request.headers();
    const body = request.postDataJSON() as Record<string, unknown>;
    sent.push({
      path: new URL(request.url()).pathname,
      key: headers["idempotency-key"],
      csrf: headers["x-csrf-token"],
      body,
    });
    return route.fulfill({
      json: { ...ONE, ...body, reviewed_at: "2026-12-28T09:00:00Z", can_complete: false },
    });
  });
  return sent;
}

test("something is reviewed with one request", async ({ page }) => {
  const w = watch(page);
  const sent = await answer(page);
  await page.goto("/approvals/reviews");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reviews");
  await expect(page.getByRole("main").getByRole("button", { name: /^Review/ })).toHaveCount(1);

  // Leaving the dialog sends nothing and gives the focus back to the button.
  const start = page.getByRole("button", { name: /^Review Suspend a member of staff/ });
  await start.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(start).toBeFocused();
  expect(sent).toEqual([]);

  await start.click();
  await dialog.getByLabel("Result").selectOption({ label: "In order" });
  await dialog.getByRole("textbox").fill("The account was misused.");
  await dialog.getByRole("button", { name: "Record the review" }).click();
  await expect(page.locator(":focus")).toContainText("It is recorded as in order.");
  await expect(start).toHaveCount(0);
  expect(sent).toEqual([
    {
      path: `/admin/v1/reviews/${ONE.id}/complete`,
      key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      csrf: "browser-test",
      body: { result: "in_order", note: "The account was misused." },
    },
  ]);
  w.assertClean();
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test(`${theme}, ${width} px: no axe violation and no sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key!, value!),
        [PREFS_KEY, JSON.stringify({ "ui.theme": theme })],
      );
      await answer(page);
      const check = async (what: string) => {
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" "))}`),
          what,
        ).toEqual([]);
        expect(await documentOverflow(page), what).toBe(0);
      };
      await page.goto("/approvals/reviews");
      await page.getByRole("button", { name: /^Review / }).waitFor();
      await check("the list");
      await page.getByRole("button", { name: /^Review / }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Record the review" }).click();
      await expect(dialog.getByText("Choose a result.")).toBeVisible();
      await check("the dialog with errors");
    });
  }
}
