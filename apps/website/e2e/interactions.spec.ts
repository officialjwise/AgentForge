import { expect, test, type Page } from "@playwright/test";
import { scriptsRun, watchPage } from "./helpers";

test("skip link moves focus to main content", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
});

for (const scheme of ["light", "dark"] as const) {
  test(`first visit follows the ${scheme} OS color scheme and stores nothing`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: scheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    await expect(page.locator("html")).toHaveAttribute("data-theme-pref", "system");
    expect(await page.evaluate(() => localStorage.getItem("af-theme"))).toBeNull();
    expect(await context.cookies()).toEqual([]);
    await context.close();
  });
}

test("theme choice persists across reloads", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /switch between dark and light theme/i }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(
    page.getByRole("group", { name: "Color theme" }).getByRole("button", { name: "Light" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("navigation menus open, close and navigate", async ({ page, isMobile, viewport }) => {
  await page.goto("/");
  await scriptsRun(page);
  if ((viewport?.width ?? 1440) < 1024 || isMobile) {
    const toggle = page.getByRole("button", { name: "Open menu" });
    await toggle.click();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // While open, the page behind the menu is inert (modal behavior).
    await expect(page.locator("main#main")).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    const reopened = page.getByRole("button", { name: "Open menu" });
    await expect(reopened).toHaveAttribute("aria-expanded", "false");
    // FR-WEB-003: Escape returns focus to the menu button and releases the page.
    await expect(reopened).toBeFocused();
    await expect(page.locator("main#main")).not.toHaveAttribute("inert", "");
    await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("navigation", { name: "Mobile" })
      .getByRole("link", { name: "Pricing" })
      .click();
  } else {
    const product = page.getByRole("button", { name: "Product", exact: true });
    await product.click();
    await expect(product).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(product).toHaveAttribute("aria-expanded", "false");
    await expect(product).toBeFocused();
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "Pricing" })
      .click();
  }
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Plans");
});

test("a click on a menu that pointing has opened keeps it open", async ({
  page,
  isMobile,
  viewport,
}) => {
  test.skip((viewport?.width ?? 1440) < 1024 || isMobile, "The narrow layout has no such menu.");
  await page.goto("/");
  await scriptsRun(page);
  const product = page.getByRole("button", { name: "Product", exact: true });
  // By its place, not its name alone: the footer has a link of the same name.
  const overview = page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: /^Platform overview/ });
  await product.hover();
  await expect(product).toHaveAttribute("aria-expanded", "true");
  await product.click();
  await expect(product).toHaveAttribute("aria-expanded", "true");
  await expect(overview).toBeVisible();
  // The next click closes it, and so does a key press on a menu that pointing has opened.
  await product.click();
  await expect(product).toHaveAttribute("aria-expanded", "false");
  await page.mouse.move(700, 600);
  await product.hover();
  await expect(product).toHaveAttribute("aria-expanded", "true");
  await product.press("Enter");
  await expect(product).toHaveAttribute("aria-expanded", "false");
});

test("moving quickly to the next menu leaves that one open", async ({
  page,
  isMobile,
  viewport,
}) => {
  test.skip((viewport?.width ?? 1440) < 1024 || isMobile, "The narrow layout has no such menu.");
  await page.goto("/");
  await scriptsRun(page);
  const product = page.getByRole("button", { name: "Product", exact: true });
  const developers = page.getByRole("button", { name: "Developers", exact: true });
  await product.hover();
  await expect(product).toHaveAttribute("aria-expanded", "true");
  await developers.hover();
  await expect(developers).toHaveAttribute("aria-expanded", "true");
  await expect(product).toHaveAttribute("aria-expanded", "false");
  // Longer than the 140 ms after which the first menu closes.
  await page.waitForTimeout(400);
  await expect(developers).toHaveAttribute("aria-expanded", "true");
});

test("lifecycle demo is keyboard operable", async ({ page }) => {
  await page.goto("/#lifecycle");
  const first = page.getByRole("tab", { name: /Requirements/ });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const second = page.getByRole("tab", { name: /Architecture/ });
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(second).toBeFocused();
  await expect(
    page.locator("#lifecycle").getByRole("tabpanel").getByRole("heading", { name: "Architecture" }),
  ).toBeVisible();
});

test("approval demo changes only local state", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  await page.goto("/product/agents");
  await page.getByRole("button", { name: /approve this action/i }).click();
  await expect(page.getByText("Approved in this demo")).toBeVisible();
  expect(posts).toEqual([]);
});

test("docs search filters results", async ({ page }) => {
  await page.goto("/docs");
  await page.getByLabel("Search documentation").fill("custody");
  const results = page.getByRole("list", { name: "Search results" });
  await expect(results.getByRole("link", { name: /Evidence and provenance/ })).toBeVisible();
  await expect(results.getByRole("link", { name: /Product surfaces/ })).toHaveCount(0);
});

test("downloads stay unavailable", async ({ page }) => {
  await page.goto("/download");
  await expect(page.getByRole("button", { name: /download unavailable/i })).toBeDisabled();
  await expect(
    page.locator('a[href$=".dmg"], a[href$=".exe"], a[href$=".deb"], a[download]'),
  ).toHaveCount(0);
});

test("no page contains a form that collects data", async ({ page }) => {
  for (const path of ["/signin", "/early-access", "/contact", "/support"]) {
    await page.goto(path);
    await expect(page.locator("form")).toHaveCount(0);
    await expect(page.locator('input[type="email"], input[type="password"]')).toHaveCount(0);
  }
});

/** Collects requests for the film's media files. */
function watchMedia(page: Page) {
  const media: string[] = [];
  page.on("request", (r) => {
    if (/\.(mp4|webm)(\?|$)/.test(r.url())) media.push(r.url());
  });
  return media;
}

const playFilm = /^Play the product film:\s*Watch AgentForge in action/;

test("under reduced motion the film requests no media until played, then plays with sound controls and captions", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  const media = watchMedia(page);
  await page.goto("/");
  const section = page.locator("#film");
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole("heading", { name: "Watch AgentForge in action" })).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  expect(media).toEqual([]);
  await expect(section.getByRole("button", { name: /the product film$/ })).toHaveCount(0);

  // Keyboard only: focus the poster button and press Enter.
  await section.getByRole("button", { name: playFilm }).focus();
  await page.keyboard.press("Enter");
  const video = section.locator("video");
  await expect(video).toBeFocused();
  await expect(video).toHaveAttribute("controls", "");
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
    .toBeGreaterThan(0.5);
  expect(media.length).toBeGreaterThan(0);
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  const tracks = await video.evaluate((v: HTMLVideoElement) =>
    Array.from(v.textTracks).map((t) => ({ kind: t.kind, language: t.language, mode: t.mode })),
  );
  expect(tracks).toEqual([{ kind: "captions", language: "en", mode: "showing" }]);
  await video.evaluate((v: HTMLVideoElement) => v.pause());
  expect(watch.problems).toEqual([]);
  expect(watch.external).toEqual([]);
});

test.describe("first visit with motion allowed", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the film plays without sound only once it is in view, and can be paused or watched with sound", async ({
    page,
    baseURL,
  }) => {
    const watch = watchPage(page, baseURL!);
    const media = watchMedia(page);
    // A short window keeps the player below the fold when the page loads.
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 600 });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(media).toEqual([]);

    const section = page.locator("#film");
    const video = section.locator("video");
    const state = () =>
      video.evaluate((v: HTMLVideoElement) => ({
        paused: v.paused,
        muted: v.muted,
        time: v.currentTime,
        controls: v.controls,
      }));

    await video.scrollIntoViewIfNeeded();
    const pause = section.getByRole("button", { name: /^Pause\s*the product film$/ });
    await expect(pause).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await state()).time, { timeout: 20_000 }).toBeGreaterThan(0.3);
    expect(await state()).toMatchObject({ paused: false, muted: true, controls: false });
    expect(media.length).toBeGreaterThan(0);
    const tracks = await video.evaluate((v: HTMLVideoElement) =>
      Array.from(v.textTracks).map((t) => ({ kind: t.kind, mode: t.mode })),
    );
    expect(tracks).toEqual([{ kind: "captions", mode: "showing" }]);
    await expect(section.getByText("Playing without sound. Captions are on.")).toBeVisible();

    // Scrolling away pauses it; coming back resumes the muted run.
    await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
    await expect.poll(async () => (await state()).paused).toBe(true);
    await video.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await state()).paused).toBe(false);

    // The visitor's own pause is respected, also after scrolling away and back.
    await pause.click();
    await expect.poll(async () => (await state()).paused).toBe(true);
    const play = section.getByRole("button", { name: /^Play\s*the product film$/ });
    await expect(play).toBeVisible();
    await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
    await video.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect((await state()).paused).toBe(true);
    await play.click();
    await expect.poll(async () => (await state()).paused).toBe(false);

    // Sound is the visitor's choice: it restarts from the beginning with the native controls.
    await expect.poll(async () => (await state()).time, { timeout: 20_000 }).toBeGreaterThan(1);
    await section.getByRole("button", { name: "Watch with sound" }).click();
    const after = await state();
    expect(after.muted).toBe(false);
    expect(after.time).toBeLessThan(1);
    await expect(video).toBeFocused();
    await expect(video).toHaveAttribute("controls", "");
    await expect(section.getByRole("button", { name: /the product film$/ })).toHaveCount(0);
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    expect(watch.problems).toEqual([]);
    expect(watch.external).toEqual([]);
  });

  test("a visitor who asks to save data gets the poster and no automatic playback", async ({
    page,
  }) => {
    const media = watchMedia(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        value: { saveData: true, effectiveType: "4g" },
      });
    });
    await page.goto("/");
    const section = page.locator("#film");
    await section.locator("video").scrollIntoViewIfNeeded();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    expect(media).toEqual([]);
    await expect(section.getByRole("button", { name: playFilm })).toBeVisible();
    await expect(section.getByRole("button", { name: /the product film$/ })).toHaveCount(0);
  });
});
