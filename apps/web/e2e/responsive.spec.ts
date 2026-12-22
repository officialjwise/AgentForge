import { expect, test } from "@playwright/test";
import { ORG, mainHeading, noHorizontalOverflow, setPrefs, settingsDialog } from "./helpers";

/** Layout at phone, tablet, laptop, desktop and wide widths: no horizontal overflow anywhere. */
const WIDTHS = [320, 390, 768, 1024, 1440, 1920] as const;
const PAGES = [
  `/${ORG}`,
  `/${ORG}/projects?state=stress`,
  `/${ORG}/tasks/t-142`,
  `/${ORG}/changes/ch-88`,
  `/${ORG}/reviews/r-51`,
  `/${ORG}/timeline`,
  `/${ORG}/logs`,
  `/${ORG}/monitoring`,
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/select-organization",
  "/auth/create-organization",
];
const DIALOG = [
  `/${ORG}?settings=people.members`,
  `/${ORG}?settings=usage`,
  `/${ORG}?settings=billing.invoices`,
  `/${ORG}?settings=general`,
  `/${ORG}?settings=appearance`,
];

for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(mainHeading(page)).toBeVisible();
      await noHorizontalOverflow(page);
    }
    for (const path of DIALOG) {
      await page.goto(path);
      await expect(settingsDialog(page)).toBeVisible();
      await noHorizontalOverflow(page);
      const box = (await settingsDialog(page).boundingBox())!;
      expect(box.x, path).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, path).toBeLessThanOrEqual(width);
    }
  });
}

test("the Settings dialog is a large centered panel on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/${ORG}?settings=billing`);
  const box = (await settingsDialog(page).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(1000);
  expect(box.width).toBeLessThanOrEqual(1120);
  expect(box.height / 900).toBeGreaterThanOrEqual(0.78);
  expect(box.height / 900).toBeLessThanOrEqual(0.86);
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(2);
  const nav = (await settingsDialog(page)
    .getByRole("navigation", { name: "Settings sections" })
    .boundingBox())!;
  expect(nav.width).toBeGreaterThanOrEqual(220);
  expect(nav.width).toBeLessThanOrEqual(250);
});

test("short screens: the dialog and the account menu stay reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto(`/${ORG}?settings=billing.invoices`);
  const box = (await settingsDialog(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(560);
  await expect(
    settingsDialog(page).getByRole("button", { name: "Close settings" }),
  ).toBeInViewport();
});

test("layout modes: drawer under 768, rail from 768, sidebar from 1024", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${ORG}`);
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-layout", "phone");

  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-layout", "rail");
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator("html")).toHaveAttribute("data-layout", "full");
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
});

test("home: the composer is the focus at every width; the pickers wrap and nothing overflows", async ({
  page,
}) => {
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/${ORG}`);
    const heading = mainHeading(page);
    const composer = page.getByLabel("Describe the task");
    await expect(composer).toBeVisible();
    const [h, c] = await Promise.all([heading.boundingBox(), composer.boundingBox()]);
    expect(h!.y, `${width}: heading above the composer`).toBeLessThan(c!.y);
    // The composer is centred in the content column and fully on screen.
    expect(c!.x, `${width}: composer inside the viewport`).toBeGreaterThanOrEqual(0);
    expect(c!.x + c!.width, `${width}: composer inside the viewport`).toBeLessThanOrEqual(width);
    await expect(page.getByRole("button", { name: "Start task" })).toBeInViewport();
    await expect(page.getByRole("button", { name: "Dictate" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Talk to AgentForge" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Needs your attention" })).toHaveCount(0);
    await noHorizontalOverflow(page);
  }
});

test("the inbox drawer fits a phone and a desktop", async ({ page }) => {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: /^Inbox,/ }).click();
    const drawer = page.getByRole("dialog", { name: "Inbox" });
    const box = await drawer.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.width).toBeLessThanOrEqual(Math.min(448, width));
    await expect(drawer.getByRole("button", { name: "Close inbox" })).toBeInViewport();
    await page.keyboard.press("Escape");
  }
});

test("mobile metadata wraps instead of truncating", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`/${ORG}/projects?state=stress`);
  const title = page.locator(".list-title").first();
  await expect(title).toBeVisible();
  const clipped = await title.evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === "ellipsis",
  );
  expect(clipped).toBe(false);
  await noHorizontalOverflow(page);
});

test("compact density keeps every page within the viewport", async ({ page }) => {
  await setPrefs(page, { "ui.density": "compact" });
  await page.setViewportSize({ width: 1024, height: 800 });
  for (const path of [`/${ORG}`, `/${ORG}/findings`, `/${ORG}?settings=people.invitations`]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await noHorizontalOverflow(page);
  }
});

test("200% zoom equivalent: 720 px wide at twice the pixel density keeps content usable", async ({
  browser,
}) => {
  // Browser zoom to 200% on a 1440 px window gives a 720 px layout viewport.
  const context = await browser.newContext({
    viewport: { width: 720, height: 450 },
    deviceScaleFactor: 2,
    storageState: test.info().project.use.storageState,
  });
  const page = await context.newPage();
  for (const path of [`/${ORG}`, `/${ORG}/reviews/r-51`, "/auth/sign-in"]) {
    await page.goto(path);
    await expect(mainHeading(page)).toBeVisible();
    await noHorizontalOverflow(page);
  }
  await page.goto(`/${ORG}?settings=billing.invoices`);
  await expect(
    settingsDialog(page).getByRole("button", { name: "Close settings" }),
  ).toBeInViewport();
  await context.close();
});
