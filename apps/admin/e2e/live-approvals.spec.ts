import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { Approval } from "../src/api/approvals";
import { approval } from "../tests/unit/live-answers";
import { answerStaffSession, documentOverflow, PREFS_KEY, watch } from "./support";

/**
 * The approvals of the integrated build, with answers prepared in the browser. They prove what the
 * console asks for and what it draws, never what the administration API decides.
 */
const ONE = approval();
const HELD = approval({
  id: `apr_${"3".repeat(26)}`,
  title: "Remove the password and every authenticator of a member of staff",
  class: "B",
  mode: "single_operator",
  state: "cooling_off",
  held_until: "2026-12-29T09:00:00Z",
  target: { type: "staff", id: "x".repeat(200), label: null },
  can: ["cancel"],
});

/** Answers the reads, and a decision with `after`. Gives the decisions that were sent. */
async function answer(page: Page, after: Partial<Approval> = {}) {
  const sent: { path: string; key?: string; csrf?: string; body: unknown }[] = [];
  await answerStaffSession(page, ["platform_owner"]);
  await page.route("**/admin/v1/approvals**", (route) =>
    route.fulfill({
      json: { data: [ONE, HELD], page: { next_cursor: null, has_more: false } },
    }),
  );
  await page.route("**/admin/v1/approvals/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "GET")
      return route.fulfill({ json: pathname.endsWith(HELD.id) ? HELD : ONE });
    const headers = request.headers();
    sent.push({
      path: pathname,
      key: headers["idempotency-key"],
      csrf: headers["x-csrf-token"],
      body: request.postDataJSON() as unknown,
    });
    return route.fulfill({ json: { ...ONE, can: [], ...after } });
  });
  return sent;
}

test("a request is opened from the list and approved with one request", async ({ page }) => {
  const w = watch(page);
  const sent = await answer(page, { state: "executed", executed_at: "2026-12-28T09:00:00Z" });
  await page.goto("/approvals");
  await page.getByRole("link", { name: new RegExp(ONE.title) }).click();
  await expect(page).toHaveURL(new RegExp(`/approvals/${ONE.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ONE.title);

  // Leaving the dialog sends nothing and gives the focus back to the button.
  const approve = page.getByRole("main").getByRole("button", { name: "Approve" }).first();
  await approve.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link", { name: "Confirm it is you" })).toHaveAttribute(
    "href",
    `/admin/v1/auth/login?return=${encodeURIComponent(`/approvals/${ONE.id}`)}`,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(approve).toBeFocused();
  expect(sent).toEqual([]);

  await approve.click();
  await dialog.getByRole("textbox").fill("Agreed.");
  await dialog.getByRole("button", { name: "Approve" }).click();
  const done = page.getByText("The change has been made.");
  await expect(done).toBeVisible();
  await expect(page.locator(":focus")).toContainText("The change has been made.");
  await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
  expect(sent).toEqual([
    {
      path: `/admin/v1/approvals/${ONE.id}/approve`,
      key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      csrf: "browser-test",
      body: { comment: "Agreed." },
    },
  ]);
  w.assertClean();
});

test("the views are tabs of one address", async ({ page }) => {
  await answer(page);
  await page.goto("/approvals");
  await expect(page.getByRole("tab", { name: "To decide" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const asked = page.waitForRequest(/view=mine/);
  await page.getByRole("tab", { name: "To decide" }).press("ArrowRight");
  await asked;
  await expect(page).toHaveURL(/\/approvals\?view=mine$/);
  await expect(page.getByRole("tab", { name: "My requests" })).toBeFocused();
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
      await page.goto("/approvals");
      await expect(page.getByRole("link", { name: new RegExp(ONE.title) })).toBeVisible();
      await check("the list");
      await page.goto(`/approvals/${HELD.id}`);
      await expect(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
      await check("a request that is held back");
      await page.goto(`/approvals/${ONE.id}`);
      await page.getByRole("button", { name: "Reject" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Reject" }).click();
      await expect(dialog.getByText(/^Write at least 12 characters/)).toBeVisible();
      await check("the dialog with an error");
    });
  }
}
