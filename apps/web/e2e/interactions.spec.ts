import { expect, test } from "@playwright/test";
import {
  ORG,
  chooseRole,
  mainHeading,
  openAccountMenu,
  openPreviewControls,
  pickProject,
  pickSegment,
  setPrefs,
  settingsDialog,
  sidebar,
} from "./helpers";

test.describe("roles and denial", () => {
  test("each role sees only the settings it may open, and a denied section says why", async ({
    page,
  }) => {
    await page.goto(`/${ORG}?settings=account`);
    const dialog = settingsDialog(page);
    await expect(dialog.getByRole("link", { name: "Usage", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await chooseRole(page, "Member");
    await page.goto(`/${ORG}?as=member&settings=account`);
    await expect(dialog.getByRole("link", { name: "Usage", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("link", { name: "Billing", exact: true })).toHaveCount(0);
    await page.goto(`/${ORG}?as=member&settings=usage`);
    await expect(dialog.getByText("You can't open Usage as Member")).toBeVisible();
    await page.goto(`/${ORG}/evidence?as=member`);
    await expect(page.getByRole("heading", { name: /You don't have access/ })).toBeVisible();

    await page.goto(`/${ORG}?as=billing&settings=billing/plan-change`);
    await expect(dialog.getByRole("group", { name: "Plans" }).getByRole("radio")).toHaveCount(4);
    await page.goto(`/${ORG}?as=admin&settings=billing/plan-change`);
    await expect(dialog.getByText("You can't change the plan")).toBeVisible();
  });

  test("an unknown ?as= value is ignored", async ({ page }) => {
    await page.goto(`/${ORG}?as=root&settings=usage`);
    await expect(
      settingsDialog(page).getByRole("heading", { level: 3, name: "Usage" }),
    ).toBeVisible();
    await expect(settingsDialog(page).getByText(/You can't open/)).toHaveCount(0);
  });

  test("the last owner cannot be demoted", async ({ page }) => {
    await page.goto(`/${ORG}?settings=people/member/u-ada`);
    await expect(
      settingsDialog(page)
        .getByText(/This is the only owner/)
        .first(),
    ).toBeVisible();
  });
});

test.describe("sidebar recovery (regression)", () => {
  test("collapse → reload → expand → navigate, by keyboard, across viewport changes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${ORG}`);
    const collapse = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await expect(collapse).toHaveAttribute("aria-controls", /.+/);
    await collapse.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");

    await page.reload();
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toBeVisible();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    // The toggle stays at the top left and clear of the development overlay at the bottom right.
    const box = (await expand.boundingBox())!;
    expect(box.x).toBeLessThan(80);
    expect(box.y).toBeLessThan(80);

    await expand.focus();
    await page.keyboard.press("Space");
    await expect(page.locator("html")).not.toHaveAttribute("data-sidebar", "collapsed");
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeFocused();
    await sidebar(page).getByRole("link", { name: "Projects" }).focus();
    await page.keyboard.press("Enter");
    await expect(mainHeading(page)).toHaveText("Projects");

    // A phone uses the drawer; going back to a wide window restores the desktop choice.
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "Open navigation menu" })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  });

  test("the toggle works by touch", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      hasTouch: true,
      storageState: test.info().project.use.storageState,
    });
    const page = await context.newPage();
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Collapse sidebar" }).tap();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).tap();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
    await context.close();
  });

  test("on a tablet the toggle opens the drawer and leaves the desktop choice alone", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 820, height: 1000 });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeFocused();
    const stored = await page.evaluate(() => localStorage.getItem("af-web-prefs"));
    expect(stored ?? "").not.toContain('"ui.sidebar.collapsed":true');
  });
});

test.describe("keyboard", () => {
  test("command palette opens with the shortcut, filters, and opens a result with Enter", async ({
    page,
  }) => {
    await page.goto(`/${ORG}`);
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const box = page.getByRole("combobox", { name: /Search pages, projects, tasks/ });
    await expect(box).toBeFocused();
    await box.fill("timeline");
    await expect(
      page.locator("dialog.palette").getByRole("option", { name: "Timeline" }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/${ORG}/timeline$`));

    await page.keyboard.press("ControlOrMeta+k");
    await box.fill("zzzz-nothing");
    await expect(page.getByText(/No page, project, task, setting or action matches/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
  });

  test("the palette finds a setting and opens Settings at it", async ({ page }) => {
    await page.goto(`/${ORG}/reviews`);
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox", { name: /Search pages, projects, tasks/ }).fill("invoice");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/${ORG}/reviews\\?settings=billing\\.invoices$`));
    await expect(
      settingsDialog(page).getByRole("heading", { name: "Invoices" }).first(),
    ).toBeVisible();
  });

  test("account menu: arrow keys move, Escape closes and returns focus", async ({ page }) => {
    await page.goto(`/${ORG}`);
    const trigger = page.getByRole("button", { name: /^Account menu/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Account" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem").nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("choosing a menu item returns focus to its button (regression)", async ({ page }) => {
    await page.goto(`/${ORG}`);
    // An item that changes a value: focus was lost to the page when the menu closed.
    await pickProject(page, "Warehouse inventory synchronisation and demand forecasting");
    await expect(
      page.getByRole("button", {
        name: /^Warehouse inventory synchronisation and demand forecasting\s?, project$/,
      }),
    ).toBeFocused();
    // An item that opens a dialog: closing the dialog returns to the button that opened the menu.
    await openAccountMenu(page);
    await page.getByRole("menuitem", { name: "Settings" }).click();
    await expect(settingsDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toBeHidden();
    await expect(page.getByRole("button", { name: /^Account menu/ })).toBeFocused();
  });

  test("the account menu reaches its last item on a short screen", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 480 });
    await page.goto(`/${ORG}`);
    await openAccountMenu(page);
    const signOut = page.getByRole("menuitem", { name: "Sign out" });
    await signOut.scrollIntoViewIfNeeded();
    await expect(signOut).toBeInViewport();
  });

  test("skip link moves focus to the main content", async ({ page }) => {
    await page.goto(`/${ORG}/projects`);
    // The first Tab once the workspace has rendered. A sample organization renders in the browser
    // (the server shows the organization gate's empty wait state), and a Tab pressed before that
    // has nothing to reach; the test raced it.
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: /Skip to/ });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main")).toBeFocused();
  });

  test("mobile drawer opens, traps focus, closes with Escape and on navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${ORG}`);
    const open = page.getByRole("button", { name: "Open navigation menu" });
    await open.click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Close navigation menu" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await drawer.getByRole("link", { name: "Projects" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/projects$`));
    await expect(drawer).toBeHidden();
  });
});

test.describe("display preferences", () => {
  test("theme, density and the collapsed rail apply before paint and persist", async ({ page }) => {
    await setPrefs(page, {
      "ui.theme": "light",
      "ui.density": "compact",
      "ui.sidebar.collapsed": true,
    });
    await page.goto(`/${ORG}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-sidebar", "collapsed");
  });

  test("system theme follows the operating system", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await setPrefs(page, { "ui.theme": "system" });
    await page.goto(`/${ORG}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("rows per page cannot exceed the organization's limit", async ({ page }) => {
    await page.goto(`/${ORG}?settings=appearance`);
    const rows = settingsDialog(page).getByLabel("Rows per page");
    // Retried, because a selection made before hydration finishes is not seen by React.
    await expect(async () => {
      await rows.selectOption("25");
      await rows.selectOption("50");
      await expect(settingsDialog(page).getByText(/limits tables to 25/)).toBeVisible({
        timeout: 1000,
      });
    }).toPass({ timeout: 15_000 });
  });
});

test.describe("forms and states", () => {
  test("new project: errors are summarised, focused and fixed in place", async ({ page }) => {
    await page.goto(`/${ORG}/projects/new`);
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.locator("#form-errors")).toBeFocused();
    await expect(page.getByText(/Enter a project name/i).first()).toBeVisible();
    await page.getByLabel("Project name").fill("Returns processing");
    // How the repository starts is now a required choice; it is summarised like the name was.
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.locator("#form-errors")).toBeFocused();
    await expect(page.locator("#form-errors")).toContainText("Choose how the project starts");
    await page.getByText("Start without a repository").click();
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/projects/returns-processing$`));
    await expect(mainHeading(page)).toHaveText("Returns processing");
  });

  test("new task: validation before anything starts", async ({ page }) => {
    await page.goto(`/${ORG}/tasks/new`);
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText(/Describe what you want done/).first()).toBeVisible();
    await expect(page.getByText("Choose a project.").first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/new`));
  });

  test("home: the composer's pickers choose project, repository, mode and model, then start a task", async ({
    page,
  }) => {
    await page.goto(`/${ORG}`);
    await expect(page.getByLabel("Describe the task")).toBeFocused();
    await page
      .getByLabel("Describe the task")
      .fill("Explain how the retry policy picks its delays.");
    await pickProject(page, "Warehouse inventory synchronisation and demand forecasting");
    // The repository picker appears once a project is chosen, with its first connected repository.
    const repo = page.getByRole("button", { name: /, repository and branch$/ });
    await expect(repo).toBeVisible();
    await repo.click();
    const repoMenu = page.getByRole("menu", { name: "Repository and branch" });
    await expect(repoMenu.getByRole("menuitem", { name: /^No repository/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(repo).toBeFocused();
    // Permission mode, from the chip inside the card.
    await page.getByRole("button", { name: /, permission mode$/ }).click();
    await page
      .getByRole("menu", { name: "Permission mode" })
      .getByRole("menuitem", { name: /^Ask/ })
      .click();
    await expect(page.getByRole("button", { name: /^Ask\s?, permission mode$/ })).toBeVisible();
    // Runs on: only the sample cloud sandbox is offered; the others say they are planned.
    await page.getByRole("button", { name: /, runs on$/ }).click();
    await page
      .getByRole("menu", { name: "Runs on" })
      .getByRole("menuitem", { name: /^This computer/ })
      .click();
    await expect(page.getByText(/is planned and not available in this preview/)).toBeVisible();
    // Model and effort.
    await page.getByRole("button", { name: /, model and effort$/ }).click();
    await page
      .getByRole("menu", { name: "Model, effort and agent" })
      .getByRole("menuitem", { name: /^High$/ })
      .click();
    await expect(page.getByRole("button", { name: /High\s?, model and effort$/ })).toBeVisible();
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/t-p\\d+$`));
  });

  test("home: suggestions fill the task box; nothing starts until you send", async ({ page }) => {
    await page.goto(`/${ORG}`);
    const suggestions = page.getByRole("list", { name: "Suggestions" });
    await suggestions.getByRole("button").first().click();
    await expect(page.getByLabel("Describe the task")).toBeFocused();
    await expect(page.getByLabel("Describe the task")).not.toHaveValue("");
    await expect(suggestions).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
  });

  test("home: the inbox holds what needs attention and recent tasks, in a drawer", async ({
    page,
  }) => {
    await page.goto(`/${ORG}`);
    // Neither list sits under the composer.
    await expect(page.getByRole("heading", { name: "Needs your attention" })).toHaveCount(0);
    await expect(page.locator("#main").getByRole("list", { name: "Recent tasks" })).toHaveCount(0);
    const notice = page
      .getByRole("status")
      .filter({ hasText: /need your attention|needs your attention/ });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Open inbox" }).click();
    const drawer = page.getByRole("dialog", { name: "Inbox" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: /^Needs your attention/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      drawer.getByRole("list", { name: "Needs your attention" }).getByRole("listitem").first(),
    ).toBeVisible();
    await drawer.getByRole("button", { name: /^Recent tasks/ }).click();
    await expect(drawer.getByRole("list", { name: "Recent tasks" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(notice.getByRole("button", { name: "Open inbox" })).toBeFocused();
    // The top-bar button opens the same drawer from any page; a click outside closes it.
    await page.goto(`/${ORG}/projects`);
    await page.getByRole("button", { name: /^Inbox, \d+ items? needs? your attention/ }).click();
    await expect(drawer).toBeVisible();
    await page.mouse.click(40, 400);
    await expect(drawer).toBeHidden();
    // Hiding the notice keeps the inbox one click away.
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Hide this notice" }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Inbox,/ })).toBeVisible();
  });

  test("home: Resume only for unfinished tasks; completed work offers its result", async ({
    page,
  }) => {
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: /^Recent tasks/ }).click();
    const list = page
      .getByRole("dialog", { name: "Inbox" })
      .getByRole("list", { name: "Recent tasks" });
    await expect(list).toBeVisible();
    const rows = list.getByRole("listitem");
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const completed = await row.getByText("Completed", { exact: true }).count();
      if (completed)
        await expect(
          row.getByRole("link", { name: /^(Review changes|View result)/ }),
        ).toBeVisible();
      else await expect(row.getByRole("link", { name: /^Resume/ })).toBeVisible();
    }
  });

  test("settings: a stale revision is caught and can be resolved", async ({ page }) => {
    await page.goto(`/${ORG}?settings=general`);
    const dialog = settingsDialog(page);
    await dialog.getByLabel("Invitation expiry").fill("5");
    await dialog.getByRole("button", { name: "Simulate another admin's save" }).click();
    await dialog.getByRole("button", { name: "Save changes" }).first().click();
    await expect(dialog.getByText(/changed since you opened them/)).toBeVisible();
    await dialog.getByRole("button", { name: /Load the latest/ }).click();
    await expect(dialog.getByLabel("Invitation expiry")).toHaveValue("7");
  });

  test("settings: a value above the platform limit is refused with the reason", async ({
    page,
  }) => {
    await page.goto(`/${ORG}?settings=general`);
    const dialog = settingsDialog(page);
    await dialog.getByLabel("Invitation expiry").fill("20");
    await dialog.getByRole("button", { name: "Save changes" }).first().click();
    await expect(dialog.getByText(/at most 7 days/).first()).toBeVisible();
  });

  test("API keys: the form validates, and a new key shows only its prefix", async ({ page }) => {
    await page.goto(`/${ORG}?settings=api`);
    const dialog = settingsDialog(page);
    await dialog.getByRole("button", { name: "New key" }).click();
    await dialog.getByRole("button", { name: "Create key" }).click();
    await expect(dialog.getByText(/Name the key/).first()).toBeVisible();
    await dialog.getByLabel("Name", { exact: true }).fill("CI reader");
    await dialog.getByRole("checkbox").first().check();
    await dialog.getByRole("button", { name: "Create key" }).click();
    await expect(dialog.getByText(/afk_sample_/).first()).toBeVisible();
    await expect(
      dialog
        .getByText(/No secret was generated|No secret is generated|generates no secret/)
        .first(),
    ).toBeVisible();
  });

  test("review: requesting changes needs a note", async ({ page }) => {
    await page.goto(`/${ORG}/reviews/r-51`);
    await pickSegment(page, "Decision", "Request changes");
    await page.getByRole("button", { name: "Submit decision" }).click();
    await expect(
      page.getByText("Say what needs to change (at least 5 characters).").first(),
    ).toBeVisible();
  });

  test("a shared confirmation dialog keeps Tab and Shift+Tab inside, closes with Escape and returns focus (regression)", async ({
    page,
  }) => {
    await page.goto(`/${ORG}/reviews/r-51`);
    await pickSegment(page, "Decision", "Approve");
    const submit = page.getByRole("button", { name: "Submit decision" });
    await submit.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const inside = () => page.evaluate(() => !!document.activeElement?.closest("dialog"));
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      expect(await inside(), `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await inside(), `Shift+Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(submit).toBeFocused();
  });

  test("review: wide diff with line numbers, collapsible files, wrapping and the latest test first", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${ORG}/reviews/r-51`);
    const files = page.getByRole("region", { name: /^Diff of / });
    const first = page.locator(".diff-file").first();
    await expect(first.getByRole("cell", { name: "new line 1" }).first()).toBeVisible();
    const toggle = first.getByRole("button").first();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(files).toHaveCount(await page.locator(".diff-file").count());
    await page.getByLabel("Wrap lines").check();
    await expect(page.locator(".diff-view")).toHaveAttribute("data-wrap", "true");
    await expect(page.getByText("Latest ·", { exact: false }).first()).toBeVisible();
    // The diff scrolls inside each file, never the page.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("data states: empty, loading, error and the long-name stress case", async ({ page }) => {
    await page.goto(`/${ORG}/projects?state=empty`);
    await expect(page.getByRole("heading", { name: /No projects yet/ })).toBeVisible();
    await page.goto(`/${ORG}/projects?state=loading`);
    await expect(page.locator("[aria-busy='true']").first()).toBeVisible();
    await page.goto(`/${ORG}/projects?state=error`);
    await expect(page.getByRole("link", { name: "Try again" }).first()).toBeVisible();
    // Evidence that can't be reached is never shown as no evidence (S9).
    await page.goto(`/${ORG}/evidence?state=error`);
    await expect(page.getByText(/The evidence store isn.t available/)).toBeVisible();
    await expect(page.getByText(/doesn.t mean there is none/)).toBeVisible();
    await expect(page.getByText("No evidence records")).toHaveCount(0);
    // The same for one record and for a case: unavailable, never an empty case.
    await page.goto(`/${ORG}/evidence/ev-1001?state=error`);
    await expect(page.getByText(/The evidence store isn.t available/)).toBeVisible();
    await page.goto(`/${ORG}/investigations/inv-4?state=error`);
    await expect(page.getByRole("link", { name: "Try again" }).first()).toBeVisible();
    await expect(page.getByText("No evidence linked.")).toHaveCount(0);
    await page.goto(`/${ORG}/projects?state=stress`);
    const first = page.locator(".list-title").first();
    await expect(first).toBeVisible();
    const box = await first.boundingBox();
    const vw = page.viewportSize()!.width;
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
  });

  test("sample-data reset restores the starting state", async ({ page }) => {
    await page.goto(`/${ORG}?settings=people.teams`);
    const dialog = settingsDialog(page);
    await dialog.getByRole("button", { name: "New team" }).click();
    await dialog.getByLabel("Name", { exact: true }).fill("Release crew");
    await dialog.getByRole("button", { name: /Create team/ }).click();
    await expect(dialog.getByText("Release crew").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await openPreviewControls(page);
    await page.getByRole("button", { name: "Reset sample data" }).click();
    await page.goto(`/${ORG}?settings=people.teams`);
    await expect(settingsDialog(page).getByText("Release crew")).toHaveCount(0);
  });

  test("session expiry returns to the page after signing in again", async ({ page }) => {
    await page.goto(`/${ORG}/logs`);
    await openPreviewControls(page);
    await page.getByRole("button", { name: "Session expiry" }).click();
    await expect(page.getByRole("heading", { name: "Your session expired" })).toBeVisible();
    await page.getByRole("link", { name: "Sign in again" }).click();
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/logs$`));
  });

  test("a return address outside the workspace is refused", async ({ page }) => {
    await page.goto("/auth/sign-in?return=https%3A%2F%2Fevil.example");
    await expect(page.getByText("Return address ignored")).toBeVisible();
  });

  test("the account menu: identity row, organizations, Settings and Sign out", async ({ page }) => {
    await page.goto(`/${ORG}`);
    await openAccountMenu(page);
    const menu = page.getByRole("menu", { name: "Account" });
    await expect(menu.getByText("Switch organization")).toBeVisible();
    for (const label of [/^Ada Example/, /^Harbor & Pine Studio/, /^Settings$/, /^Sign out$/])
      await expect(menu.getByRole("menuitem", { name: label })).toBeVisible();
    await menu.getByRole("menuitem", { name: /^Ada Example/ }).click();
    await expect(
      settingsDialog(page).getByRole("heading", { level: 3, name: "Account" }),
    ).toBeVisible();
  });
});
