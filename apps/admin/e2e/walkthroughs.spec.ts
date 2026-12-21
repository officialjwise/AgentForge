import { expect, test } from "@playwright/test";
import { FLOWS, FLOW_META } from "../src/components/auth/flows";
import { watch } from "./support";

/**
 * Staff authentication walkthroughs. They show the flows the staff realm will have (3C, 3E-4); none
 * collects a credential, recovery code or secret, and none signs anyone in.
 */
for (const flow of FLOWS) {
  test(`${FLOW_META[flow].title}: walkthrough collects no credential`, async ({ page }) => {
    const w = watch(page);
    const response = await page.goto(`/auth/${flow}`);
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(
      page.locator(
        'input[autocomplete="one-time-code"], input[autocomplete="current-password"], input[autocomplete="username"]',
      ),
    ).toHaveCount(0);
    await expect(page.locator("form[action]")).toHaveCount(0);
    w.assertClean();
  });
}

test("there is no public registration route", async ({ page }) => {
  for (const path of ["/auth/register", "/auth/sign-up", "/register", "/signup"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});
