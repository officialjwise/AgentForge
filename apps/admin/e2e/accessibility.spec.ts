import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { RoleId } from "../src/domain/roles";
import { openAs, watch } from "./support";

/**
 * Automated WCAG 2.2 AA checks (axe) in both themes. Automated checks find a subset of issues; the
 * manual gaps are listed in the 3E evidence summary.
 */
const PAGES: { role: RoleId; path: string }[] = [
  { role: "platform_owner", path: "/" },
  { role: "platform_owner", path: "/approvals" },
  { role: "platform_owner", path: "/approvals/APR-1051" },
  { role: "super_admin", path: "/staff" },
  { role: "support_agent", path: "/organizations" },
  { role: "platform_owner", path: "/configuration" },
  { role: "platform_owner", path: "/configuration/security.policy.egress.default" },
  { role: "platform_auditor", path: "/audit" },
  { role: "infra_admin", path: "/infrastructure" },
  { role: "security_admin", path: "/security" },
  { role: "finance_admin", path: "/finance" },
  { role: "ai_ops_admin", path: "/ai-operations" },
  { role: "release_manager", path: "/releases" },
  { role: "support_agent", path: "/support?ticket=SUP-2031" },
  { role: "security_admin", path: "/access" },
  { role: "platform_owner", path: "/recovery" },
  { role: "platform_owner", path: "/walkthroughs" },
  { role: "finance_admin", path: "/staff" },
];

for (const theme of ["dark", "light"] as const) {
  for (const { role, path } of PAGES) {
    test(`${theme}: ${path} as ${role} has no axe violations`, async ({ page }) => {
      const w = watch(page);
      await openAs(page, role, path, { theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        results.violations.map(
          (v) =>
            `${v.id}: ${v.nodes.length} × ${v.help} [${v.nodes.map((n) => n.target.join(" ")).join("; ")}]`,
        ),
      ).toEqual([]);
      w.assertClean();
    });
  }
}

for (const path of ["/auth/sign-in", "/auth/recovery", "/auth/denied"]) {
  test(`auth walkthrough ${path} has no axe violations`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

test("every interactive control shows a visible focus indicator", async ({ page }) => {
  await openAs(page, "platform_owner", "/approvals");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return "none (nothing focused)";
      // The indicator may be drawn by the control's own field wrapper (:focus-within), as for search.
      const field = el.parentElement?.matches(":focus-within") ? el.parentElement : null;
      const ring = (node: Element) => {
        const st = getComputedStyle(node);
        return st.outlineStyle !== "none" && st.outlineWidth !== "0px";
      };
      if (!ring(el) && field && ring(field) && el.tagName === "INPUT") return "outline";
      const cs = getComputedStyle(el);
      const what = `${el.tagName.toLowerCase()}.${el.className} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
      return cs.outlineStyle !== "none" && cs.outlineWidth !== "0px"
        ? "outline"
        : cs.boxShadow !== "none"
          ? "shadow"
          : `none on ${what}`;
    });
    expect(outline, `focus indicator on tab stop ${i + 1}`).toMatch(/^(outline|shadow)$/);
  }
});

test("the confirmation dialog keeps focus inside while open and closes with Escape", async ({
  page,
}) => {
  await openAs(page, "infra_admin", "/infrastructure");
  const trigger = page.getByRole("button", { name: "Actions for pool-arm64-large-a" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Cordon" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // The shared packages/ui Dialog, which wraps Tab itself; the console's own hook skips it. Ten
  // presses pass its last control, where Chromium would otherwise send focus to its own interface.
  await expect(dialog).toHaveClass(/\baf-dialog\b/);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  // With focus on the page body, as after it has left the dialog, Tab and Shift+Tab land inside.
  for (const key of ["Tab", "Shift+Tab"]) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(false);
    await page.keyboard.press(key);
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("under reduced motion no chart mark transitions, so marks never lag their axes", async ({
  page,
}) => {
  // Regression: a global 0.01ms transition made SVG geometry (rect x and width, path d) transition
  // after each resize, so bars and lines were drawn a frame behind their labels and grid.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAs(page, "finance_admin", "/");
  const marks = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll(".chart-box svg rect, .chart-box svg path")).map(
        (el) => getComputedStyle(el).transitionProperty,
      ),
    );
  const props = await marks();
  expect(props.length).toBeGreaterThan(0);
  expect(new Set(props)).toEqual(new Set(["none"]));
  await page.setViewportSize({ width: 1200, height: 900 });
  const running = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => (a.effect as KeyframeEffect | null)?.target?.closest?.(".chart-box")).length,
  );
  expect(running).toBe(0);
});

test("reduced motion is honoured", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAs(page, "platform_owner");
  const durations = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll("*"))
        .map(
          (el) =>
            parseFloat(getComputedStyle(el).transitionDuration) +
            parseFloat(getComputedStyle(el).animationDuration),
        )
        .filter((d) => d > 0.01).length,
  );
  expect(durations).toBe(0);
});
