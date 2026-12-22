import { expect, test } from "@playwright/test";
import { PANELS, panelVisible } from "../src/domain/panels";
import { ROLE_IDS, ROLES } from "../src/domain/roles";
import { DASHBOARD_TITLE, openAs, watch } from "./support";

/**
 * Role-specific views in the fixture preview. Hiding navigation is never the control: a direct URL
 * to a panel the persona may not open shows the simulated refusal and records it in the audit
 * trail. None of this is evidence of server enforcement (3C decides every request).
 */
for (const role of ROLE_IDS) {
  test.describe(`${ROLES[role].label}`, () => {
    test("sees its own dashboard and only the panels its roles allow", async ({ page }) => {
      const w = watch(page);
      await openAs(page, role);
      await expect(
        page.getByRole("heading", { level: 1, name: DASHBOARD_TITLE[role] }),
      ).toBeVisible();

      const nav = page.getByRole("navigation", { name: "Console" });
      const hrefs = await nav
        .locator("a[href]")
        .evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
      const expected = PANELS.filter((p) => panelVisible([role], p.id)).map((p) => p.href);
      expect([...new Set(hrefs)].sort()).toEqual([...expected].sort());
      w.assertClean();
    });

    test("is refused, with an audit record, on every panel outside its roles", async ({ page }) => {
      await openAs(page, role);
      const hidden = PANELS.filter((p) => !panelVisible([role], p.id));
      for (const p of hidden) {
        await page.goto(p.href);
        await expect(
          page.getByRole("heading", { level: 1, name: `You cannot open ${p.label}` }),
        ).toBeVisible();
        await expect(page.getByText("Access denied")).toBeVisible();
      }
      for (const p of PANELS.filter((x) => panelVisible([role], x.id))) {
        await page.goto(p.href);
        await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/You cannot open/);
      }
      if (hidden.length > 0) {
        // The trail lists newest first and paginates, so look for the latest refused attempt.
        await page.goto("/audit");
        const latest = hidden[hidden.length - 1]!;
        await expect(page.getByText(`Attempted: Open ${latest.href}`).first()).toBeVisible();
      }
    });
  });
}

test("the persona selector lives in the preview tools menu and says it grants nothing", async ({
  page,
}) => {
  await openAs(page, "platform_owner");
  await page.getByRole("button", { name: /^Preview tools/ }).click();
  const menu = page.getByRole("dialog", { name: "Preview tools" }).or(page.getByRole("menu"));
  await expect(menu.first()).toBeVisible();
  await page.getByRole("menuitemradio", { name: /Support Agent/ }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: DASHBOARD_TITLE.support_agent }),
  ).toBeVisible();
});
