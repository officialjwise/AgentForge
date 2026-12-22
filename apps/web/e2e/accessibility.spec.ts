import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  AUTH_PATHS,
  DETAIL_PATHS,
  ORG,
  PAGE_ENTRIES,
  SETTINGS_DETAILS,
  entryUrl,
  mainHeading,
  openAccountMenu,
  setTheme,
  settingsDialog,
  stubVoice,
} from "./helpers";

/**
 * Automated WCAG 2.2 AA checks (axe-core tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa plus
 * best-practice). Automated checks cover a subset of WCAG; the manual gaps are listed in the handoff.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  // Contrast failures also say which colours axe measured, so a failure can be traced to a token.
  const detail = (n: (typeof results.violations)[number]["nodes"][number]) => {
    const d = n.any.find((c) => c.id === "color-contrast")?.data as
      { fgColor?: string; bgColor?: string; contrastRatio?: number; fontSize?: string } | undefined;
    return d?.fgColor ? ` [${d.fgColor} on ${d.bgColor}, ${d.contrastRatio}:1, ${d.fontSize}]` : "";
  };
  const summary = results.violations.map(
    (v) =>
      `${v.impact}: ${v.id} (${v.nodes.length}) ${v.nodes
        .slice(0, 2)
        .map((n) => n.target.join(" ") + detail(n))
        .join(" | ")}`,
  );
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(mainHeading(page)).toBeVisible();
  // A Settings location also waits for the dialog, so the scan sees it.
  if (path.includes("settings=")) await expect(settingsDialog(page)).toBeVisible();
}

test.describe("axe, dark theme: every entry", () => {
  for (const e of PAGE_ENTRIES) {
    test(`${e.label}`, async ({ page }) => {
      await setTheme(page, "dark");
      await open(page, entryUrl(e));
      await scan(page, entryUrl(e));
    });
  }
});

test.describe("axe, light theme: every entry", () => {
  for (const e of PAGE_ENTRIES) {
    test(`${e.label}`, async ({ page }) => {
      await setTheme(page, "light");
      await open(page, entryUrl(e));
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await scan(page, `${entryUrl(e)} (light)`);
    });
  }
});

test.describe("axe: detail routes", () => {
  for (const path of DETAIL_PATHS) {
    test(path, async ({ page }) => {
      await open(page, `/${ORG}/${path}`);
      await scan(page, path);
    });
  }
  for (const location of SETTINGS_DETAILS) {
    test(`settings ${location}`, async ({ page }) => {
      await open(page, `/${ORG}?settings=${location}`);
      await scan(page, location);
    });
  }
});

test.describe("axe: signed-out screens", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const path of AUTH_PATHS) {
      test(`${path} (${theme})`, async ({ page }) => {
        await setTheme(page, theme);
        await open(page, path);
        await scan(page, `${path} (${theme})`);
      });
    }
  }
});

test("axe: states, denial, menus, dialogs and form errors", async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of [
    `/${ORG}?state=empty`,
    `/${ORG}/projects?state=loading`,
    `/${ORG}/tasks?state=error`,
    `/${ORG}/projects?state=stress`,
    `/${ORG}?as=member&settings=usage`,
    `/${ORG}?as=admin&settings=billing/plan-change`,
    "/auth/sign-in?providers=email",
    "/auth/sign-in?providers=google",
    "/auth/sign-in?providers=unavailable",
    "/auth/sign-up?providers=closed",
    "/auth/invitation/withdrawn-sample",
  ]) {
    await page.goto(path);
    await page.locator("#main").waitFor();
    await scan(page, path);
  }

  await open(page, `/${ORG}`);
  await openAccountMenu(page);
  await scan(page, "account menu open");
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: /^More/ })
    .click();
  await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
  await scan(page, "More overlay open");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Inbox,/ }).click();
  await scan(page, "inbox drawer open");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /, project$/ }).click();
  await scan(page, "composer project picker open");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await scan(page, "command palette open");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Preview/ }).click();
  await scan(page, "preview controls open");

  await open(page, `/${ORG}?settings=account`);
  await settingsDialog(page).getByRole("searchbox", { name: "Search settings" }).fill("invoice");
  await scan(page, "settings search results");
  await settingsDialog(page).getByRole("searchbox", { name: "Search settings" }).fill("zzzz");
  await scan(page, "settings search empty");

  await open(page, `/${ORG}?settings=account.profile`);
  await settingsDialog(page).getByLabel("Title (optional)").fill("Staff engineer");
  await settingsDialog(page).getByRole("button", { name: "Close settings" }).click();
  await expect(page.getByRole("alertdialog", { name: "Save your changes?" })).toBeVisible();
  await scan(page, "unsaved changes question");

  await open(page, `/${ORG}/projects/new`);
  await page.getByRole("button", { name: "Create project" }).click();
  await scan(page, "new project with errors");

  await open(page, `/${ORG}/tasks/new`);
  await page.getByRole("button", { name: "Start task" }).click();
  await scan(page, "new task with errors");

  await open(page, `/${ORG}?settings=billing.payment-methods`);
  await settingsDialog(page).getByRole("button", { name: "Add payment method" }).click();
  await scan(page, "add payment method note");

  await page.goto("/auth/sign-in");
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await page.getByRole("button", { name: "Simulate a provider error" }).click();
  await scan(page, "provider error");
});

test("axe: mobile drawer and mobile settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await scan(page, "mobile drawer open");
  await open(page, `/${ORG}?settings=`);
  await scan(page, "mobile settings list");
  await open(page, `/${ORG}?settings=billing`);
  await scan(page, "mobile settings detail");
});

test("axe: collapsed rail", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("af-web-prefs", JSON.stringify({ "ui.sidebar.collapsed": true })),
  );
  await open(page, `/${ORG}`);
  await scan(page, "collapsed rail");
});

// The speech stand-in hears its transcript once per page, so dictation and the conversation each
// get their own page: in one page the dictation step used up the words the conversation answers.
test("axe: dictation states", async ({ page }) => {
  await stubVoice(page, { transcript: "Fix the flaky checkout test" });
  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();
  await scan(page, "dictation listening");
  await page.getByRole("button", { name: "Done" }).click();
});

test("axe: voice conversation states", async ({ page }) => {
  await stubVoice(page, { transcript: "Fix the flaky checkout test" });
  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: "Talk to AgentForge" }).click();
  const talk = page.getByRole("dialog", { name: "Talk to AgentForge" });
  await expect(talk.getByText("AgentForge (sample)")).toBeVisible({ timeout: 8000 });
  await scan(page, "voice conversation with transcript");
  await talk.getByRole("button", { name: "End", exact: true }).click();
});

test("axe: microphone blocked", async ({ page }) => {
  await stubVoice(page, { micDenied: true });
  await open(page, `/${ORG}`);
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Microphone access is blocked" }),
  ).toBeVisible();
  await scan(page, "dictation denied");
});
