import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { member } from "../tests/unit/live-answers";
import { answerStaffSession, documentOverflow, PREFS_KEY, watch } from "./support";

/**
 * The staff pages of the integrated build, with answers prepared in the browser. They prove what
 * the console asks for and what it draws, never what the administration API decides.
 */
const ONE = member();
const LONG = member({
  id: `stf_${"3".repeat(26)}`,
  name: "x".repeat(200),
  status: "suspended",
  invited: true,
  former_roles: [
    {
      role: "release_manager",
      granted_at: "2026-11-01T10:00:00Z",
      ended_at: "2026-12-01T10:00:00Z",
      ended_by: null,
      reason: null,
    },
  ],
});

async function answer(page: Page) {
  await answerStaffSession(page, ["platform_owner"]);
  await page.route("**/admin/v1/staff**", (route) =>
    route.fulfill({ json: { data: [ONE, LONG], page: { next_cursor: null, has_more: false } } }),
  );
  await page.route("**/admin/v1/staff/**", (route) =>
    route.fulfill({ json: route.request().url().endsWith(LONG.id) ? LONG : ONE }),
  );
}

test("a person is opened from the list, and also directly by address", async ({ page }) => {
  const w = watch(page);
  await answer(page);
  await page.goto("/staff");
  await page.getByRole("link", { name: /Second Person/ }).click();
  await expect(page).toHaveURL(new RegExp(`/staff/${ONE.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Second Person");
  const response = await page.reload();
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Second Person");
  w.assertClean();
});

test("a search is sent once, and its text is not in the address", async ({ page }) => {
  await answer(page);
  await page.goto("/staff");
  await page.getByRole("searchbox").fill("second");
  const asked = page.waitForRequest(/[?&]q=second(&|$)/);
  await page.getByRole("searchbox").press("Enter");
  await asked;
  await expect(page).toHaveURL(/\/staff$/);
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
      for (const [path, ready] of [
        ["/staff", "Second Person"],
        [`/staff/${LONG.id}`, "Former roles"],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole("main").getByText(ready).first()).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" "))}`),
          path,
        ).toEqual([]);
        expect(await documentOverflow(page), path).toBe(0);
      }
    });
  }
}
