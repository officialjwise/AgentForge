import { expect, test, type Page } from "@playwright/test";
import { ORG, PERSONAL, openAccountMenu, sidebar, watchPage } from "./helpers";

/**
 * Plugins and connectors, drawn over preview data. Every provider answer here is simulated by the
 * preview's own controls; no provider is contacted. The tests check the order of each step, what is
 * refused, and that nothing in progress follows the person into another workspace.
 */

function main(page: Page) {
  return page.locator("#main");
}

test("the sidebar opens Explore, with tabs, Your plugins and the featured list", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${ORG}`);
  await sidebar(page).getByRole("link", { name: "Plugins" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/plugins$`));
  await expect(page.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Explore" });
  await expect(tabs.getByRole("link", { name: "Plugins" })).toHaveAttribute("aria-current", "page");
  await expect(main(page).getByRole("heading", { name: "Your plugins" })).toBeVisible();
  await expect(main(page).getByRole("heading", { name: "Featured plugins" })).toBeVisible();
  await expect(main(page)).toContainText("Nothing here is ranked by use.");
  await expect(main(page)).not.toContainText(/popular/i);
  expect(watch.problems).toEqual([]);
  expect(watch.external).toEqual([]);
});

test("the Add menu works from the keyboard, submenu included", async ({ page }) => {
  await page.goto(`/${ORG}/plugins`);
  const add = main(page).getByRole("button", { name: "Add", exact: true });
  await add.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("menu", { name: "Add" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveCount(6);
  // Policy and availability say why an item cannot be used, instead of hiding it.
  await expect(menu.getByRole("menuitem", { name: /Upload plugin/ })).toContainText(
    /Not allowed in this workspace/,
  );
  const account = menu.getByRole("menuitem", { name: "Add another account" });
  await account.focus();
  await page.keyboard.press("ArrowRight");
  const sub = page.getByRole("menu", { name: "Add another account" });
  await expect(sub).toBeVisible();
  await expect(sub.getByRole("menuitem", { name: "Gmail" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(sub).toBeHidden();
  await expect(account).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(add).toBeFocused();
});

test("filters live in the address, and Back from a plugin keeps them", async ({ page }) => {
  await page.goto(`/${ORG}/plugins/directory`);
  // The segments follow the address: a click (the radio covers its label) changes it, then the
  // checked state follows.
  await main(page).getByRole("radio", { name: "Skills" }).click();
  await expect(page).toHaveURL(/type=skill/);
  await expect(main(page).getByRole("radio", { name: "Skills" })).toBeChecked();
  await main(page).getByLabel("Search plugins").fill("review");
  await expect(page).toHaveURL(/q=review/);
  const list = main(page).getByRole("list", { name: "Plugins" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("link", { name: /Review checklist/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/plugins/code-review$`));
  // The way back is the "Plugins" link above the plugin's name.
  await main(page).getByRole("link", { name: "Plugins", exact: true }).first().click();
  await expect(page).toHaveURL(/type=skill/);
  await expect(page).toHaveURL(/q=review/);
  await expect(main(page).getByLabel("Search plugins")).toHaveValue("review");
});

test("connecting goes out and back: denial, wrong account, then approval", async ({ page }) => {
  await page.goto(`/${ORG}/plugins/figma/connect`);
  await expect(
    page.getByRole("heading", { level: 1, name: "From AgentForge to Figma and back" }),
  ).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Pause the demo" })).toHaveCount(0); // reduced motion
  await main(page).getByRole("button", { name: "Continue to Figma" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Waiting for Figma" })).toBeVisible();
  await expect(main(page)).toContainText("never sees your password");
  await main(page).getByRole("button", { name: "Deny" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /didn't allow access/ })).toBeVisible();
  await main(page).getByRole("button", { name: "Try again" }).click();
  await main(page).getByRole("button", { name: "Continue to Figma" }).click();
  await main(page).getByRole("button", { name: "Sign in as another account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /different account/ })).toBeVisible();
  await main(page)
    .getByRole("button", { name: /^Use other\..* instead$/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Figma is connected" })).toBeVisible();
  await expect(main(page)).toContainText("simulated: no provider was contacted");
  await main(page).getByRole("link", { name: "Open Figma" }).click();
  await expect(main(page)).toContainText(/other\.ada@example\.test/);
});

test("a member asks for a connector the workspace has not approved", async ({ page }) => {
  await page.goto(`/${ORG}/plugins/figma?as=member`);
  const field = main(page).getByLabel("What do you need it for?");
  await expect(field).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^Connect/ })).toHaveCount(0);
  await field.fill("Design review for the label printer flow.");
  await main(page).getByRole("button", { name: "Send request" }).click();
  await expect(main(page).getByText("Access requested").first()).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Request access" })).toHaveCount(0);
});

test("an edit after review withdraws it; a send happens once; an unknown outcome is locked", async ({
  page,
}) => {
  await page.goto(`/${ORG}/plugins/actions/act-mail`);
  const reviewed = main(page).getByRole("checkbox", { name: /I reviewed revision 1/ });
  const send = main(page).getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await reviewed.check();
  await expect(send).toBeEnabled();
  await main(page).getByLabel("Subject").fill("Changed after the review");
  await expect(
    main(page).getByRole("checkbox", { name: /I reviewed revision 2/ }),
  ).not.toBeChecked();
  await expect(send).toBeDisabled();

  await main(page).getByLabel("To", { exact: true }).fill("not-an-address");
  await expect(main(page)).toContainText("Correct not-an-address before you review it.");
  await expect(main(page).getByRole("checkbox", { name: /I reviewed revision/ })).toBeDisabled();
  await main(page).getByLabel("To", { exact: true }).fill("kwame@example.test");

  await main(page)
    .getByLabel(/how the provider answers the next send/)
    .selectOption("uncertain");
  await main(page)
    .getByRole("checkbox", { name: /I reviewed revision/ })
    .check();
  await send.click();
  await expect(
    main(page).getByRole("alert").or(main(page).getByText("Waiting for the provider.")),
  ).toBeVisible();
  await expect(main(page).getByText("We don't know whether it went through")).toBeVisible();
  await expect(main(page).getByLabel("Subject")).toBeDisabled();
  await expect(main(page).getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
  await main(page).getByRole("button", { name: "It did not" }).click();
  await expect(main(page).getByText("It failed")).toBeVisible();
  await expect(main(page).getByRole("checkbox", { name: /I reviewed revision/ })).not.toBeChecked();
});

test("a list of task changes retries only what failed", async ({ page }) => {
  await page.goto(`/${ORG}/plugins/actions/act-tasks`);
  await main(page)
    .getByLabel(/how the provider answers the next send/)
    .selectOption("failed");
  await main(page)
    .getByRole("checkbox", { name: /I reviewed revision/ })
    .check();
  await main(page).getByRole("button", { name: "Send 3 changes" }).click();
  await expect(main(page).getByRole("button", { name: "Send 1 failed again" })).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Send 1 failed again" })).toBeDisabled();
});

test("leaving the workspace drops unsent edits", async ({ page }) => {
  await page.goto(`/${ORG}/plugins/actions/act-mail`);
  const subject = main(page).getByLabel("Subject");
  const original = await subject.inputValue();
  await subject.fill("A Northwind-only edit");
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: /^Harbor & Pine Studio/ }).click();
  await expect(page).toHaveURL(/\/harbor$/);
  // Back is client-side, so the in-memory preview keeps everything it has not cleared itself.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/plugins/actions/act-mail$`));
  await expect(main(page).getByLabel("Subject")).toHaveValue(original);
});

test.describe("New project: the three ways to start", () => {
  async function name(page: Page, value: string) {
    await page.goto(`/${ORG}/projects/new`);
    await page.getByLabel("Project name").fill(value);
  }

  test("without a repository, no GitHub step is needed", async ({ page }) => {
    await name(page, "Label printer study");
    await main(page)
      .getByRole("radio", { name: /Start without a repository/ })
      .check();
    await main(page).getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/projects/label-printer-study$`));
  });

  test("a new repository is private unless public is confirmed, and a taken name is refused", async ({
    page,
  }) => {
    await name(page, "Dock scheduler");
    await main(page)
      .getByRole("radio", { name: /Create a new repository/ })
      .check();
    await main(page).locator("#field-repo-owner").selectOption("northwind");
    await main(page).getByLabel("Repository name").fill("inventory-sync");
    await main(page).getByRole("button", { name: "Create project" }).click();
    await expect(main(page)).toContainText("northwind/inventory-sync already exists");
    await main(page).getByLabel("Repository name").fill("dock-scheduler");
    await main(page)
      .getByRole("radio", { name: /^Public/ })
      .check();
    await expect(main(page).getByRole("note")).toContainText(
      "Everything in a public repository is public",
    );
    await main(page).getByRole("button", { name: "Create project" }).click();
    await expect(main(page)).toContainText("Confirm that the repository will be public");
    await main(page).locator("#field-repo-public").check();
    await main(page).getByRole("button", { name: "Create project" }).dblclick();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/projects/dock-scheduler\\?tab=repositories$`));
    await expect(main(page).getByText("northwind/dock-scheduler")).toHaveCount(1);
  });

  test("an existing repository needs a repository and a branch", async ({ page }) => {
    await name(page, "Forecast refresh");
    await main(page)
      .getByRole("radio", { name: /Connect an existing repository/ })
      .check();
    await main(page).getByLabel("Search repositories the GitHub App can see").fill("forecast");
    await main(page).getByRole("radio", { name: "northwind/forecast-models" }).check();
    await main(page).getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/${ORG}/projects/forecast-refresh\\?tab=repositories$`),
    );
    await expect(main(page)).toContainText("northwind/forecast-models");
  });

  test("the brief survives the trip to connect GitHub", async ({ page }) => {
    await page.goto(`/${PERSONAL}/projects/new`);
    await page.getByLabel("Project name").fill("Weekend notes app");
    await main(page)
      .getByRole("radio", { name: /Connect an existing repository/ })
      .check();
    await main(page).getByRole("button", { name: "Connect GitHub" }).click();
    await expect(page).toHaveURL(new RegExp(`/${PERSONAL}/plugins/github/connect\\?return=`));
    await main(page).getByRole("button", { name: "Continue to GitHub" }).click();
    await main(page)
      .getByRole("button", { name: /^Allow as / })
      .click();
    await main(page).getByRole("link", { name: "Back to where you were" }).click();
    await expect(page).toHaveURL(new RegExp(`/${PERSONAL}/projects/new`));
    await expect(page.getByLabel("Project name")).toHaveValue("Weekend notes app");
    await expect(
      main(page).getByRole("radio", { name: /Connect an existing repository/ }),
    ).toBeChecked();
    await expect(main(page)).toContainText("The GitHub App cannot see any repository yet.");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the Plugins home has its groups, and Add opens a sheet that drills down", async ({
    page,
  }) => {
    await page.goto(`/${ORG}/plugins`);
    await expect(page.getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible();
    for (const g of ["On this device", "Connector discovery", "Your plugins", "Most used"])
      await expect(main(page).getByRole("heading", { name: g })).toBeVisible();
    await main(page).getByRole("button", { name: "Add a plugin" }).click();
    const sheet = page.getByRole("dialog", { name: "Add" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: /Add another account/ }).click();
    await expect(sheet.getByRole("list", { name: "Providers" })).toBeVisible();
    await sheet.getByRole("button", { name: "Back to Add" }).click();
    await expect(sheet.getByRole("button", { name: /Upload plugin/ })).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
  });

  test("a plugin's access details come before its connection controls", async ({ page }) => {
    await page.goto(`/${ORG}/plugins/slack`);
    const rail = main(page).locator(".plugin-rail");
    const card = main(page).locator(".connector-card");
    const r = await rail.boundingBox();
    const c = await card.boundingBox();
    expect(r && c && r.y < c.y).toBe(true);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
  });
});
