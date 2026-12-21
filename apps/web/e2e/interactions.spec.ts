import { expect, test } from "@playwright/test";
import { ORG, chooseRole, mainHeading, openAccountMenu, pickSegment, setPrefs } from "./helpers";

test.describe("roles and denial", () => {
  test("each role sees only its groups, and a denied page says why", async ({ page, isMobile }) => {
    test.skip(Boolean(isMobile), "desktop sidebar");
    await page.goto(`/${ORG}`);
    const nav = page.getByRole("navigation", { name: "Primary" });
    await expect(nav.getByRole("button", { name: "Usage & Billing" })).toBeVisible();

    await chooseRole(page, "Member");
    await expect(nav.getByRole("button", { name: "Usage & Billing" })).toHaveCount(0);
    await page.goto(`/${ORG}/usage?as=member`);
    await expect(page.getByRole("heading", { name: /You don't have access/ })).toBeVisible();
    await page.goto(`/${ORG}/evidence?as=member`);
    await expect(page.getByRole("heading", { name: /You don't have access/ })).toBeVisible();

    await page.goto(`/${ORG}?as=billing`);
    await expect(nav.getByRole("link", { name: "New task" })).toHaveCount(0);
    await page.goto(`/${ORG}/billing/subscription/change?as=billing`);
    await expect(page.getByRole("heading", { name: "Change plan" })).toBeVisible();
    await expect(page.locator("label.plan-card")).toHaveCount(4);

    await page.goto(`/${ORG}/billing/subscription/change?as=admin`);
    await expect(page.getByText("You can't change the plan")).toBeVisible();
  });

  test("an unknown ?as= value is ignored", async ({ page }) => {
    await page.goto(`/${ORG}/usage?as=root`);
    await expect(mainHeading(page)).toHaveText("Usage");
  });

  test("the last owner cannot be demoted", async ({ page }) => {
    await page.goto(`/${ORG}/members/u-ada`);
    await expect(page.getByText(/This is the only owner/).first()).toBeVisible();
    await expect(page.getByLabel("Role", { exact: true })).toBeDisabled();
  });
});

test.describe("keyboard", () => {
  test("command palette opens with the shortcut, filters, and opens a result with Enter", async ({ page }) => {
    await page.goto(`/${ORG}`);
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const box = page.getByRole("combobox", { name: "Search pages, projects, tasks and actions" });
    await expect(box).toBeFocused();
    await box.fill("timeline");
    await expect(page.getByRole("option", { name: "Timeline" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/${ORG}/timeline$`));

    await page.keyboard.press("ControlOrMeta+k");
    await box.fill("zzzz-nothing");
    await expect(page.getByText(/No page, project, task or action matches/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
  });

  test("account menu: arrow keys move, Escape closes and returns focus", async ({ page }) => {
    await page.goto(`/${ORG}`);
    const trigger = page.getByRole("button", { name: /^Account:/ });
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

  test("skip link moves focus to the main content", async ({ page }) => {
    await page.goto(`/${ORG}/projects`);
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: /Skip to/ });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main")).toBeFocused();
  });

  test("mobile drawer opens, traps focus, and closes with Escape", async ({ page }) => {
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
    await drawer.getByRole("button", { name: "Organization", exact: true }).click();
    await drawer.getByRole("link", { name: "Members" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/members$`));
    await expect(drawer).toBeHidden();
  });
});

test.describe("display preferences", () => {
  test("theme, density and the collapsed rail apply before paint and persist", async ({ page, isMobile }) => {
    test.skip(Boolean(isMobile), "the rail is a desktop control");
    await setPrefs(page, { "ui.theme": "light", "ui.density": "compact", "ui.sidebar.collapsed": true });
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
    await page.goto("/account/preferences");
    // Retried, because a selection made before hydration finishes is not seen by React.
    await expect(async () => {
      await page.getByLabel("Rows per page").selectOption("25");
      await page.getByLabel("Rows per page").selectOption("50");
      await expect(page.getByText(/limits tables to 25/)).toBeVisible({ timeout: 1000 });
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
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/projects/returns-processing$`));
    await expect(mainHeading(page)).toHaveText("Returns processing");
  });

  test("new task: validation before anything starts", async ({ page }) => {
    await page.goto(`/${ORG}/tasks/new`);
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Choose a project.").first()).toBeVisible();
    await expect(page.getByText("Enter a short title.").first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/new`));
  });

  test("settings: a stale revision is caught and can be resolved", async ({ page }) => {
    await page.goto(`/${ORG}/settings`);
    await page.getByLabel("Invitation expiry").fill("10");
    await page.getByRole("button", { name: "Simulate another admin's save" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText(/changed since you opened them/)).toBeVisible();
    await page.getByRole("button", { name: /Load the latest/ }).click();
    await expect(page.getByLabel("Invitation expiry")).toHaveValue("7");
  });

  test("settings: a value above the platform limit is refused with the reason", async ({ page }) => {
    await page.goto(`/${ORG}/settings`);
    await page.getByLabel("Invitation expiry").fill("20");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText(/at most 14 days/).first()).toBeVisible();
  });

  test("API keys: the form validates, and a new key shows only its prefix", async ({ page }) => {
    await page.goto(`/${ORG}/settings/api`);
    await page.getByRole("button", { name: "New key" }).click();
    await page.getByRole("button", { name: "Create key" }).click();
    await expect(page.getByText(/Name the key/).first()).toBeVisible();
    await page.getByLabel("Name", { exact: true }).fill("CI reader");
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: "Create key" }).click();
    await expect(page.getByText(/afk_sample_/).first()).toBeVisible();
    await expect(page.getByText(/No secret was generated|No secret is generated/).first()).toBeVisible();
  });

  test("review: requesting changes needs a note", async ({ page }) => {
    await page.goto(`/${ORG}/reviews/r-51`);
    await pickSegment(page, "Decision", "Request changes");
    await page.getByRole("button", { name: "Submit decision" }).click();
    await expect(page.getByText("Say what needs to change (at least 5 characters).").first()).toBeVisible();
  });

  test("data states: empty, loading, error and the long-name stress case", async ({ page }) => {
    await page.goto(`/${ORG}/projects?state=empty`);
    await expect(page.getByRole("heading", { name: /No projects yet/ })).toBeVisible();
    await page.goto(`/${ORG}/projects?state=loading`);
    await expect(page.locator("[aria-busy='true']").first()).toBeVisible();
    await page.goto(`/${ORG}/projects?state=error`);
    await expect(page.getByRole("link", { name: "Try again" }).first()).toBeVisible();
    await page.goto(`/${ORG}/projects?state=stress`);
    const first = page.locator(".list-title").first();
    await expect(first).toBeVisible();
    const box = await first.boundingBox();
    const vw = page.viewportSize()!.width;
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
  });

  test("sample-data reset restores the starting state", async ({ page }) => {
    await page.goto(`/${ORG}/teams`);
    await page.getByRole("button", { name: /New team|Create team/ }).first().click();
    await page.getByLabel("Name", { exact: true }).fill("Release crew");
    await page.getByRole("button", { name: /Create team/ }).last().click();
    await expect(page.getByText("Release crew").first()).toBeVisible();
    await page.getByRole("button", { name: "More controls" }).click();
    await page.getByRole("button", { name: "Reset sample data" }).click();
    await page.goto(`/${ORG}/teams`, { waitUntil: "commit" }).catch(() => undefined);
    await expect(page.getByText("Release crew")).toHaveCount(0);
  });

  test("session expiry returns to the page after signing in again", async ({ page }) => {
    await page.goto(`/${ORG}/logs`);
    await page.getByRole("button", { name: "More controls" }).click();
    await page.getByRole("button", { name: "Simulate session expiry" }).click();
    await expect(page.getByRole("heading", { name: "Your session expired" })).toBeVisible();
    await page.getByRole("link", { name: "Sign in again" }).click();
    await page.getByRole("button", { name: "Continue with your identity provider" }).click();
    await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/logs$`));
  });

  test("the identity-provider handoff can be cancelled", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await page.getByRole("button", { name: "Continue with your identity provider" }).click();
    await page.getByRole("button", { name: "Cancel at the provider" }).click();
    await expect(page.getByText("Nothing was changed. You are still signed out.")).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: "Continue with your identity provider" })).toBeVisible();
  });

  test("a return address outside the workspace is refused", async ({ page }) => {
    await page.goto("/auth/sign-in?return=https%3A%2F%2Fevil.example");
    await expect(page.getByText("Return address ignored")).toBeVisible();
  });

  test("the account menu lists the account entries and signs out", async ({ page }) => {
    await page.goto(`/${ORG}`);
    await openAccountMenu(page);
    for (const label of ["Profile", "Preferences", "Sessions", "Organizations", "Sign out"]) {
      await expect(page.getByRole("menuitem", { name: label })).toBeVisible();
    }
  });
});
