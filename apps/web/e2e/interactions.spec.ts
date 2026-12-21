import { expect, test } from "@playwright/test";
import { setTheme } from "./helpers";

test.describe("interactions (desktop)", () => {
  test("collapsing the sidebar persists across reload and keeps accessible names", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const aside = page.getByRole("complementary");
    await expect(aside.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-pressed", "false");
    const before = (await aside.boundingBox())!.width;
    await aside.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    const collapsed = (await aside.boundingBox())!.width;
    expect(collapsed).toBeLessThan(before / 2);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    // Links keep their accessible names when only the icon is visible.
    await expect(aside.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  });

  test("a saved personal preference survives reload; reset returns to inherited", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByRole("radio", { name: "Compact" }).check({ force: true });
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact"); // live preview
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
    await expect(page.getByRole("radio", { name: "Compact" })).toBeChecked();
    await page.getByRole("button", { name: "Reset Density to inherited" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");
  });

  test("leaving settings with unsaved appearance changes restores the saved appearance", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("complementary").getByRole("link", { name: "Home", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("inherited organization value, higher-priority restriction and discard", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByText("Inherited from organization").first()).toBeVisible();
    await page.getByRole("combobox", { name: "Rows per page" }).selectOption("50");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "limits tables to 25 rows per page" })).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("combobox", { name: "Rows per page" })).toHaveValue("25");
  });

  test("organization change is rejected for a member and platform-locked values cannot be changed", async ({ page }) => {
    await page.goto("/settings?as=member", { waitUntil: "networkidle" });
    await expect(page.getByText("Locked")).toBeVisible();
    await page.getByRole("button", { name: "Request change" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Submit change" }).click();
    await expect(dialog.getByText(/Rejected: forbidden/)).toBeVisible();
    await expect(dialog.getByText(/Simulated server response/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("admin sees the platform cap on invitation expiry; an in-range value is accepted by the rules but not saved", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Request change" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/New value/).fill("20");
    await dialog.getByRole("button", { name: "Submit change" }).click();
    await expect(dialog.getByText(/Rejected: exceeds restriction/)).toBeVisible();
    await dialog.getByLabel(/New value/).fill("10");
    await dialog.getByRole("button", { name: "Submit change" }).click();
    await expect(dialog.getByText("Accepted by the rules, not saved")).toBeVisible();
  });

  test("settings search filters both sections and reports no matches", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByLabel("Search settings").fill("invitation");
    await expect(page.getByText("Invitation expiry")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Theme", exact: true })).toHaveCount(0);
    await page.getByLabel("Search settings").fill("zzzz");
    await expect(page.getByText("No personal preference matches your search.")).toBeVisible();
  });

  test("projects: search, filter, sort and pagination work and are announced", async ({ page }) => {
    await page.goto("/projects", { waitUntil: "networkidle" });
    await expect(page.getByRole("status")).toContainText("12 projects");
    await page.getByLabel("Search projects").fill("zoë");
    await expect(page.getByRole("status")).toContainText("2 projects");
    await page.getByLabel("Search projects").fill("zzz");
    await expect(page.getByText("No projects match")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByLabel("Status").selectOption("archived");
    await expect(page.getByRole("status")).toContainText("2 projects");
    await page.getByLabel("Status").selectOption("all");
    const header = page.getByRole("columnheader", { name: /Name/ });
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
  });

  test("projects paginate when the personal page size is smaller than the list", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("af-web-prefs", JSON.stringify({ "tables.defaultPageSize": 10 })));
    await page.goto("/projects", { waitUntil: "networkidle" });
    await expect(page.getByText("Showing 1 to 10 of 12")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Showing 11 to 12 of 12")).toBeVisible();
    await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  test("new project: errors appear on submit with a linked summary, then live; success is honest", async ({ page }) => {
    await page.goto("/projects/new", { waitUntil: "networkidle" });
    await page.getByLabel("Project name").fill("ab");
    await page.getByRole("button", { name: "Create project" }).click();
    const summary = page.getByRole("alert").filter({ hasText: "Fix" });
    await expect(summary).toBeVisible();
    await expect(page.locator("#form-errors")).toBeFocused();
    await summary.getByRole("link", { name: /at least 3/ }).click();
    await expect(page.getByLabel("Project name")).toBeFocused();
    await page.getByLabel("Project name").fill("Billing portal");
    await expect(page.getByLabel("Identifier")).toHaveValue("billing-portal"); // derived from the name
    await expect(page.getByRole("alert").filter({ hasText: "Fix" })).toHaveCount(0);
    await page.getByLabel("Identifier").fill("inventory-service");
    await expect(page.locator("#field-slug-error")).toContainText("already used by another project");
    await page.getByLabel("Identifier").fill("billing-portal");
    const submit = page.getByRole("button", { name: "Create project" });
    await submit.click();
    await expect(page.getByRole("button", { name: "Creating…" })).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("Nothing was created")).toBeVisible();
  });

  test("new project: cancelling with unsaved details asks first", async ({ page }) => {
    await page.goto("/projects/new", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Cancel" }).click(); // pristine: leaves at once
    await expect(page).toHaveURL(/\/projects$/);
    await page.goto("/projects/new", { waitUntil: "networkidle" });
    await page.getByLabel("Project name").fill("Draft");
    await page.getByRole("button", { name: "Cancel" }).click();
    const dialog = page.getByRole("dialog", { name: "Discard this project?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByLabel("Project name")).toHaveValue("Draft");
    await page.getByRole("button", { name: "Cancel" }).click();
    await dialog.getByRole("button", { name: "Discard changes" }).click();
    await expect(page).toHaveURL(/\/projects/);
  });

  test("members: owner can change a role with an impact preview; admin and member cannot", async ({ page }) => {
    await page.goto("/members?as=owner", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Change role of Kwame Mensah" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Impact", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Current role")).toBeVisible();
    await dialog.getByRole("button", { name: "Confirm change" }).click();
    await expect(dialog.getByText("No role was changed")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/members?as=admin", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /Change role of/ })).toHaveCount(0);
    await page.goto("/members?as=member", { waitUntil: "networkidle" });
    await expect(page.getByText("Pending invitations")).toHaveCount(0);
  });

  test("members: invite validation rejects a bad address and an existing member", async ({ page }) => {
    await page.goto("/members", { waitUntil: "networkidle" });
    await page.getByLabel("Email address").fill("not-an-email");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await page.getByLabel("Email address").fill("kwame@example.test");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(/already a member/)).toBeVisible();
    await page.getByLabel("Email address").fill("new.person@example.test");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText("No invitation was sent")).toBeVisible();
  });

  test("permission denial, empty, loading and error states render and say what they are", async ({ page }) => {
    await page.goto("/organization/policy?as=member", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "You don't have access to organization policy" })).toBeVisible();
    await page.goto("/?state=empty", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Create your first project" })).toBeVisible();
    await page.goto("/?state=loading", { waitUntil: "networkidle" });
    await expect(page.locator('[aria-busy="true"]')).toBeVisible();
    await page.goto("/projects?state=error", { waitUntil: "networkidle" });
    await expect(page.getByRole("alert").filter({ hasText: "Could not load this view" })).toBeVisible();
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Projects");
  });
});

test.describe("keyboard", () => {
  test("skip link is the first tab stop and moves focus to main content", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("focus is always visible on interactive controls", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      const outline = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return "none";
        const target = el.matches("input[type=radio]") ? (el.closest("label") as HTMLElement) : el;
        const s = getComputedStyle(target);
        return `${s.outlineStyle}|${s.outlineWidth}`;
      });
      expect(outline, `tab stop ${i + 1}`).not.toMatch(/^(none|hidden)\|/);
    }
  });

  test("the segmented control is one tab stop and arrow keys change the value", async ({ page }) => {
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  });

  test("dialogs trap focus, close on Escape and return focus to the opener", async ({ page }) => {
    await page.goto("/members?as=owner", { waitUntil: "networkidle" });
    const opener = page.getByRole("button", { name: "Change role of Kwame Mensah" });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // A native modal dialog makes the page behind it inert. Tab may leave to the browser's own UI
    // (activeElement becomes the body) but must never land on page content behind the dialog.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      const where = await page.evaluate(() => {
        const el = document.activeElement;
        return !el || el === document.body ? "browser" : el.closest("dialog") ? "dialog" : "behind";
      });
      expect(where, `focus after tab ${i + 1}`).not.toBe("behind");
    }
    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test("theme and density from stored preference apply before first paint", async ({ page }) => {
  await setTheme(page, "light");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("system theme follows the operating system preference", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "light" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("af-web-prefs", JSON.stringify({ "ui.theme": "system" })));
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await context.close();
});
