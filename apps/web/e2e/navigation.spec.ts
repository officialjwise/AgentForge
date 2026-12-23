import { expect, test } from "@playwright/test";
import { parseLocation, sectionById } from "../src/preview/settings-nav";
import {
  AUTH_PATHS,
  DETAIL_PATHS,
  NEW_ACCOUNT,
  ORG,
  OWN_ORG,
  PERSONAL,
  SETTINGS_DETAILS,
  SETTINGS_ENTRIES,
  WORK_ENTRIES,
  entryUrl,
  mainHeading,
  moreDialog,
  moreLink,
  navTo,
  setPrefs,
  settingsDialog,
  sidebar,
  watchPage,
} from "./helpers";

/**
 * Every destination renders: the 37 page entries (Sign out, number 37, is a journey), the detail
 * routes behind them and every signed-out screen. Each must render its heading, log no console error
 * or warning and make no request beyond this origin.
 */
test.describe("every workspace page renders", () => {
  for (const e of WORK_ENTRIES) {
    test(`${String(e.number).padStart(2, "0")} ${e.label}`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(entryUrl(e));
      await expect(mainHeading(page)).toBeVisible();
      await expect(page.getByText("Organization not found")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Preview/ })).toBeVisible();
      // No phase numbers or fixture wording on customer screens.
      await expect(page.locator("#main")).not.toContainText(/\bPhase \d|\bfixture\b/i);
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test.describe("every settings entry opens the Settings dialog at its section", () => {
  for (const e of SETTINGS_ENTRIES) {
    test(`${String(e.number).padStart(2, "0")} ${e.label}`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(entryUrl(e));
      const dialog = settingsDialog(page);
      await expect(dialog).toBeVisible();
      const section = sectionById(parseLocation(e.settings!)!.section!)!;
      await expect(
        dialog.getByRole("heading", { level: 3, name: section.label, exact: true }),
      ).toBeVisible();
      if ((page.viewportSize()?.width ?? 1440) < 768) {
        // Phones show one section at a time with a way back to the list (workspace-preview.md, Settings dialog).
        await expect(dialog.getByRole("button", { name: "Back to all settings" })).toBeVisible();
      } else {
        await expect(
          dialog.getByRole("link", { name: section.label, exact: true }),
        ).toHaveAttribute("aria-current", "page");
      }
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test.describe("detail routes render", () => {
  for (const path of DETAIL_PATHS) {
    test(path, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(`/${ORG}/${path}`);
      await expect(mainHeading(page)).toBeVisible();
      await expect(page.getByRole("heading", { name: /not found/i })).toHaveCount(0);
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
  for (const location of SETTINGS_DETAILS) {
    test(`settings ${location}`, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(`/${ORG}?settings=${location}`);
      await expect(settingsDialog(page)).toBeVisible();
      await expect(settingsDialog(page).getByText(/isn.t here|not found/i)).toHaveCount(0);
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test.describe("signed-out screens render", () => {
  for (const path of AUTH_PATHS) {
    test(path, async ({ page, baseURL }) => {
      const watch = watchPage(page, baseURL!);
      await page.goto(path);
      await expect(mainHeading(page)).toBeVisible();
      // No screen asks for a password, a one-time code or a card number.
      await expect(
        page.locator(
          'input[type="password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]',
        ),
      ).toHaveCount(0);
      await expect(page.getByText("Preview · Sample data")).toBeVisible();
      expect(watch.problems).toEqual([]);
      expect(watch.external).toEqual([]);
    });
  }
});

test("unknown routes are not found", async ({ page }) => {
  // Both the HTTP status and the screen, for a sample organization too (regression: its unknown
  // paths answered 200 behind the organization gate's wait state).
  for (const path of [
    "/auth/bogus",
    `/${ORG}/nope`,
    `/${ORG}/projects/a/b`,
    "/account/bogus",
    `/${OWN_ORG}/nope`,
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "This page doesn't exist" }),
      path,
    ).toBeVisible();
  }
  // An organization slug that does not exist renders the in-app "not found" state: organizations can
  // be created inside the preview tab, so the server cannot know them in advance.
  await page.goto("/no-such-org");
  await expect(page.getByRole("heading", { name: "Organization not found" })).toBeVisible();
});

test("older settings URLs open the dialog and keep the other parameters", async ({ page }) => {
  await page.goto(`/${ORG}/billing/invoices?as=billing`);
  await expect(page).toHaveURL(new RegExp(`/${ORG}\\?as=billing&settings=billing\\.invoices$`));
  await expect(settingsDialog(page)).toBeVisible();
  await page.goto("/account/profile");
  await expect(page).toHaveURL(new RegExp(`/${ORG}\\?settings=account\\.profile$`));
  await expect(
    settingsDialog(page).getByRole("heading", { level: 3, name: "Account" }),
  ).toBeVisible();
});

test.describe("a new account", () => {
  test.use({ storageState: NEW_ACCOUNT });

  test("the root asks where to work and creates nothing until you choose", async ({
    page,
    baseURL,
  }) => {
    const watch = watchPage(page, baseURL!);
    await page.goto("/");
    await expect(page).toHaveURL(/\/auth\/select-organization$/);
    await expect(mainHeading(page)).toHaveText("Choose where to work");
    await expect(page.getByRole("list", { name: "Your organizations" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Create an organization/ })).toBeVisible();
    await page.getByRole("button", { name: /^Create your personal workspace/ }).click();
    await expect(page).toHaveURL(new RegExp(`/${PERSONAL}$`));
    await expect(mainHeading(page)).toHaveText("Start with a project");
    await expect(page.getByRole("link", { name: "New project" })).toBeVisible();
    // No sample record anywhere: the inbox is empty and the sample organizations are absent.
    await expect(
      page.getByRole("button", { name: /^Inbox, nothing needs your attention/ }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Northwind|Harbor|Orbit Freight/);
    expect(watch.problems).toEqual([]);
  });

  test("every list in the new personal workspace starts empty and says so", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Create your personal workspace/ }).click();
    await expect(page).toHaveURL(new RegExp(`/${PERSONAL}$`));
    // The preview keeps nothing across a reload, so the lists are reached by their links.
    for (const [label, path, text] of [
      ["Projects", "projects", /no projects/i],
      ["Task History", "tasks", /no tasks/i],
      ["Findings", "findings", /no findings|nothing/i],
    ] as const) {
      await navTo(page, label);
      await expect(page).toHaveURL(new RegExp(`/${PERSONAL}/${path}$`));
      await expect(page.locator("#main"), path).toContainText(text);
    }
  });

  test("a sample organization's address explains that sample data is off, and the switch brings it back", async ({
    page,
  }) => {
    await page.goto(`/${ORG}`);
    await expect(page.getByRole("heading", { name: "Organization not found" })).toBeVisible();
    await page.getByRole("button", { name: "Turn on sample data" }).click();
    await expect(mainHeading(page)).toHaveText("What do you want to work on?");
    await page.reload();
    await expect(mainHeading(page)).toHaveText("What do you want to work on?");
  });
});

test("with sample data on, the root still opens your own organization", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`/${OWN_ORG}$`));
  await expect(mainHeading(page)).toHaveText("Start with a project");
});

test("URLs survive refresh and back/forward", async ({ page }) => {
  await page.goto(`/${ORG}/tasks?status=failed`);
  await expect(mainHeading(page)).toHaveText("Task history");
  await page.getByRole("link", { name: /T-137/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-137$`));
  await page.reload();
  await expect(mainHeading(page)).toContainText("Upgrade billing portal dependencies");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks\\?status=failed$`));
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-137$`));

  await page.goto(`/${ORG}/projects/inventory-sync?tab=tests`);
  await expect(
    page.locator('#main [aria-current="page"]', { hasText: "Tests" }).first(),
  ).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/tab=tests/);
});

test("the sidebar has six primary entries, and More groups the rest", async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, "desktop sidebar");
  await page.goto(`/${ORG}`);
  const nav = sidebar(page);
  // Plugins joined the persistent sidebar with the plugins design (phase-3d-plugins-and-repositories).
  await expect(nav.getByRole("listitem")).toHaveCount(6);
  await expect(nav.getByRole("link", { name: "New task" })).toBeVisible();
  await expect(nav.getByRole("button", { name: /^Search/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Projects" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Agents" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Plugins" })).toBeVisible();
  await expect(page.getByRole("link", { name: "AgentForge home", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // One search, one profile control: no duplicates in the sidebar.
  await expect(
    page
      .getByRole("complementary", { name: "AgentForge navigation" })
      .getByRole("button", { name: /^Search/ }),
  ).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Account menu/ })).toHaveCount(1);

  await nav.getByRole("button", { name: /^More/ }).click();
  const more = moreDialog(page);
  for (const heading of ["Activity", "Development", "Security & Forensics", "Operations"])
    await expect(more.getByRole("navigation", { name: heading })).toBeVisible();
  await moreLink(page, "Findings").click();
  await expect(more).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/findings$`));
  await expect(mainHeading(page)).toHaveText("Findings");

  // Title, breadcrumb and section navigation agree; More says which section is open.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Findings");
  const section = page.getByRole("navigation", { name: "Security & Forensics pages" });
  await expect(section.getByRole("link", { name: "Findings" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await section.getByRole("link", { name: "Timeline" }).click();
  await expect(mainHeading(page)).toHaveText("Timeline");
  await expect(
    nav.getByRole("button", { name: /^More\s?, current section Security & Forensics$/ }),
  ).toBeVisible();
});

test("More stays inside the window from the full sidebar and from the rail (regression)", async ({
  page,
}) => {
  test.skip(page.viewportSize()!.width < 1024, "desktop sidebar");
  await page.goto(`/${ORG}`);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(size);
    for (const toggle of ["Collapse sidebar", "Expand sidebar"]) {
      const where = `${size.width}×${size.height}, before "${toggle}"`;
      await sidebar(page).getByRole("button", { name: /^More/ }).click();
      const dialog = moreDialog(page);
      await expect(dialog).toBeVisible();
      await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
      const box = (await dialog.boundingBox())!;
      expect(box.y, `${where}: top`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${where}: bottom`).toBeLessThanOrEqual(size.height);
      // The last destination can be reached (the panel scrolls when it is taller than the window).
      const last = dialog.getByRole("link").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last, where).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await page.getByRole("button", { name: toggle }).click();
    }
  }
});

test("every page entry opens from a collapsed sidebar", async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, "desktop rail");
  test.setTimeout(120_000);
  await setPrefs(page, { "ui.sidebar.collapsed": true });
  await page.goto(`/${ORG}`);
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  for (const e of WORK_ENTRIES.filter((x) => x.id !== "home")) {
    await navTo(page, e.label);
    await expect(page, e.label).toHaveURL(new RegExp(`/${ORG}/${e.path.replace(/\//g, "\\/")}$`));
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
  }
  await page.getByRole("link", { name: "AgentForge home", exact: true }).click();
  await expect(mainHeading(page)).toHaveText("What do you want to work on?");
});

test("collapsed icons show their label on hover and on focus", async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1024, "desktop rail");
  await setPrefs(page, { "ui.sidebar.collapsed": true });
  await page.goto(`/${ORG}`);
  const projects = sidebar(page).getByRole("link", { name: "Projects" });
  await expect(projects).toHaveAttribute("data-tip", "Projects");
  const tipShown = () =>
    projects.evaluate((el) => getComputedStyle(el, "::after").content !== "none");
  expect(await tipShown()).toBe(false);
  await projects.hover();
  expect(await tipShown()).toBe(true);
  await page.mouse.move(900, 600);
  await projects.focus();
  expect(await tipShown()).toBe(true);
});
