import { expect, test } from "@playwright/test";
import { ORG, mainHeading, noHorizontalOverflow, setPrefs } from "./helpers";

/** Layout at phone, tablet, laptop, desktop and wide widths: no horizontal overflow anywhere. */
const WIDTHS = [320, 390, 768, 1024, 1440, 1920] as const;
const PAGES = [
  `/${ORG}`,
  `/${ORG}/projects?state=stress`,
  `/${ORG}/tasks/t-142`,
  `/${ORG}/changes/ch-88`,
  `/${ORG}/timeline`,
  `/${ORG}/logs`,
  `/${ORG}/monitoring`,
  `/${ORG}/members`,
  `/${ORG}/usage`,
  `/${ORG}/billing/subscription/change`,
  `/${ORG}/settings`,
  "/account/preferences",
  "/auth/sign-in",
  "/auth/select-organization",
];

for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(mainHeading(page)).toBeVisible();
      await noHorizontalOverflow(page);
    }
  });
}

test("layout modes: drawer under 768, rail from 768, sidebar from 1024", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${ORG}`);
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();

  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeHidden();
  await expect(page.locator(".group-nav-rail").first()).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspace pages" })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator(".group-nav-full").first()).toBeVisible();
});

test("home: actionable panels sit beside the lists on desktop and before them on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${ORG}`);
  const decision = page.getByRole("heading", { name: "Needs your decision" });
  const activity = page.getByRole("heading", { name: "Recent activity" });
  const projects = page.getByRole("heading", { name: "Recent projects" });
  const [d, a, p] = await Promise.all([decision.boundingBox(), activity.boundingBox(), projects.boundingBox()]);
  expect(d!.x).toBeGreaterThan(p!.x + p!.width / 2);
  expect(a!.y).toBeGreaterThan(p!.y);
  expect(Math.abs(a!.x - p!.x)).toBeLessThan(2);

  await page.setViewportSize({ width: 390, height: 844 });
  const [d2, p2] = await Promise.all([decision.boundingBox(), projects.boundingBox()]);
  expect(d2!.y).toBeLessThan(p2!.y);
});

test("mobile metadata wraps instead of truncating", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/${ORG}/projects?state=stress`);
  const title = page.locator(".list-title").first();
  await expect(title).toBeVisible();
  const clipped = await title.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === "ellipsis");
  expect(clipped).toBe(false);
  await noHorizontalOverflow(page);
});

test("compact density keeps every page within the viewport", async ({ page }) => {
  await setPrefs(page, { "ui.density": "compact" });
  await page.setViewportSize({ width: 1024, height: 800 });
  for (const path of [`/${ORG}`, `/${ORG}/findings`, `/${ORG}/invitations`]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await noHorizontalOverflow(page);
  }
});
