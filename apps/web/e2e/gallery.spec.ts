import { test, type Browser, type Page } from "@playwright/test";
import {
  attempt,
  finishGallery,
  shot,
  startGallery,
  type GalleryRun,
  type Group,
  type ShotMeta,
} from "./gallery-lib";
import { navTo, stubVoice } from "./helpers";

/**
 * Captures the private gallery: one sequential test, so every capture lands in one dated folder.
 * Key screens lead; the before/after pairs follow when GALLERY_BEFORE names the earlier captures.
 *
 *   GALLERY_BEFORE=<folder of earlier PNGs> pnpm exec playwright test --project=gallery
 *
 * The output path is printed at the end. Nothing is written inside the repository.
 */
const ORG = "northwind";
type Theme = "dark" | "light";

const WIDTHS: Array<{ w: number; h: number; group: Group }> = [
  { w: 1920, h: 1080, group: "Desktop" },
  { w: 1440, h: 900, group: "Desktop" },
  { w: 1024, h: 768, group: "Tablet" },
  { w: 768, h: 1024, group: "Tablet" },
  { w: 390, h: 844, group: "Mobile" },
  { w: 320, h: 640, group: "Mobile" },
];

/** The screens captured at every width. */
const MATRIX: Array<{ id: string; title: string; path: string }> = [
  { id: "home", title: "Home", path: `/${ORG}` },
  { id: "review", title: "Code review", path: `/${ORG}/reviews/r-51` },
  { id: "settings-account", title: "Settings: Account", path: `/${ORG}?settings=account` },
  { id: "settings-billing", title: "Settings: Billing", path: `/${ORG}?settings=billing` },
  { id: "sign-in", title: "Sign in", path: "/auth/sign-in" },
];

async function context(
  browser: Browser,
  w: number,
  h: number,
  theme: Theme,
  prefs: Record<string, unknown> = {},
  extra: { dpr?: number; touch?: boolean; sample?: boolean } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: extra.dpr ?? 1,
    hasTouch: extra.touch ?? false,
    reducedMotion: "reduce",
    colorScheme: theme,
  });
  // Seed display preferences once per tab, so a change made during a sequence survives a reload.
  await ctx.addInitScript(
    (p) => {
      if (!sessionStorage.getItem("af-gallery-prefs")) {
        localStorage.setItem("af-web-prefs", JSON.stringify(p));
        sessionStorage.setItem("af-gallery-prefs", "1");
      }
    },
    { "ui.theme": theme, ...prefs },
  );
  // Most shots show the sample organizations; `sample: false` shows the new account.
  if (extra.sample !== false)
    await ctx.addInitScript(() => localStorage.setItem("af-web-preview-sample", "on"));
  const page = await ctx.newPage();
  return { ctx, page };
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "load" });
  if (path.includes("settings=")) await page.getByRole("dialog", { name: "Settings" }).waitFor();
  else await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(120);
}

async function settle(page: Page) {
  await page.waitForTimeout(160);
}

const vpLabel = (w: number, h: number, suffix = "") => `${w}×${h}${suffix}`;

test("capture private gallery", async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  const run: GalleryRun = startGallery();

  // 1. Key screens, desktop first, each paired with its "before" capture where one exists.
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    const base = {
      viewport: vpLabel(1440, 900),
      theme: "dark" as const,
      group: "Desktop" as const,
      key: true,
    };
    await attempt(run, "key-home", "Home", async () => {
      await open(page, `/${ORG}`);
      await shot(run, page, {
        ...base,
        id: "key-home-1440",
        title: "Home: “What do you want to work on?”",
        state: "sidebar expanded, composer focused",
        before: "01-home-expanded_1440.png",
      });
    });
    await attempt(run, "key-account-menu", "Account menu", async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: /^Account menu/ }).click();
      await page.getByRole("menu", { name: "Account" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "key-account-menu-1440",
        title: "Account menu: Switch organization, Settings, Sign out",
        state: "menu open",
        before: "03-account-menu_1440.png",
      });
    });
    await attempt(run, "key-settings-over-work", "Settings over the work", async () => {
      await open(page, `/${ORG}`);
      await page
        .getByLabel("Describe the task")
        .fill("Find out why the rounding test fails on Mondays");
      await page.getByRole("button", { name: /^Account menu/ }).click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
      await page.getByRole("dialog", { name: "Settings" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "key-settings-account-1440",
        title: "Settings dialog over Home (Account)",
        state: "dialog open, draft behind it",
        before: "05-account-profile_1440.png",
      });
    });
    await attempt(run, "key-settings-search", "Settings search", async () => {
      await open(page, `/${ORG}?settings=account`);
      await page.getByRole("searchbox", { name: "Search settings" }).fill("invoice");
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "key-settings-search-1440",
        title: "Settings search: “invoice”",
        state: "search results",
      });
      await page.keyboard.press("Enter");
      await page.locator("#section-invoices").waitFor();
      await page.waitForTimeout(400);
      await shot(run, page, {
        ...base,
        id: "key-settings-invoices-1440",
        title: "Settings search jumps to Invoices and highlights it",
        state: "jumped to control",
      });
    });
    for (const [id, title, path, before] of [
      [
        "settings-general",
        "Settings: Workspace general",
        `/${ORG}?settings=general`,
        "04-settings-page_1440.png",
      ],
      ["settings-usage", "Settings: Usage meters", `/${ORG}?settings=usage`, "06-usage_1440.png"],
      [
        "settings-billing",
        "Settings: Billing (plan, payment methods, invoices)",
        `/${ORG}?settings=billing`,
        "07-billing-subscription_1440.png",
      ],
      [
        "settings-appearance",
        "Settings: Appearance",
        `/${ORG}?settings=appearance`,
        "08-preferences_1440.png",
      ],
      [
        "review",
        "Code review: wide diff with a side pane",
        `/${ORG}/reviews/r-51`,
        "13-code-review_1440.png",
      ],
      ["sign-in", "Sign in", "/auth/sign-in", "10-sign-in_1440.png"],
      ["sign-up", "Create account", "/auth/sign-up", "11-sign-up_1440.png"],
      [
        "select-org",
        "Choose an organization",
        "/auth/select-organization",
        "12-select-organization_1440.png",
      ],
      ["create-org", "Create an organization", "/auth/create-organization", undefined],
    ] as const) {
      await attempt(run, `key-${id}`, title, async () => {
        await open(page, path);
        await shot(run, page, {
          ...base,
          id: `key-${id}-1440`,
          title,
          state: "default",
          ...(before ? { before } : {}),
        });
      });
    }
    await ctx.close();
  }
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark", {
      "ui.sidebar.collapsed": true,
    });
    await attempt(run, "key-home-collapsed", "Home, sidebar collapsed", async () => {
      await open(page, `/${ORG}`);
      await shot(run, page, {
        id: "key-home-collapsed-1440",
        title: "Home with the sidebar collapsed to a rail",
        viewport: vpLabel(1440, 900),
        theme: "dark",
        state: "sidebar collapsed",
        group: "Desktop",
        key: true,
        before: "02-home-collapsed_1440.png",
      });
    });
    await ctx.close();
  }
  {
    const { ctx, page } = await context(browser, 390, 844, "dark", {}, { touch: true });
    const base = {
      viewport: vpLabel(390, 844),
      theme: "dark" as const,
      group: "Mobile" as const,
      key: true,
    };
    await attempt(run, "key-home-390", "Home on a phone", async () => {
      await open(page, `/${ORG}`);
      await shot(run, page, {
        ...base,
        id: "key-home-390",
        title: "Home on a phone",
        state: "default",
        before: "14-home-phone_390.png",
      });
    });
    await attempt(run, "key-settings-390", "Settings on a phone", async () => {
      await open(page, `/${ORG}?settings=`);
      await shot(run, page, {
        ...base,
        id: "key-settings-list-390",
        title: "Settings on a phone: the list",
        state: "list",
        before: "09-mobile-settings_390.png",
      });
      await page
        .getByRole("dialog", { name: "Settings" })
        .getByRole("link", { name: "Billing", exact: true })
        .click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "key-settings-detail-390",
        title: "Settings on a phone: Billing with Back and Close",
        state: "detail",
      });
    });
    await attempt(run, "key-sign-in-390", "Sign in on a phone", async () => {
      await open(page, "/auth/sign-in");
      await shot(run, page, {
        ...base,
        id: "key-sign-in-390",
        title: "Sign in on a phone: compact header, form first",
        state: "default",
      });
    });
    await ctx.close();
  }

  // 2. Sidebar recovery sequence: collapse → tooltip → reload → expand.
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    const base = {
      viewport: vpLabel(1440, 900),
      theme: "dark" as const,
      group: "Sidebar recovery" as const,
    };
    await attempt(run, "seq-sidebar", "Sidebar recovery", async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: "Collapse sidebar" }).hover();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "seq-sidebar-1-expanded",
        title: "1. Expanded, the toggle shows its tooltip",
        state: "expanded, hover on toggle",
      });
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "seq-sidebar-2-collapsed",
        title: "2. Collapsed; the toggle stays at the top left",
        state: "collapsed",
      });
      await page
        .getByRole("navigation", { name: "Primary" })
        .getByRole("link", { name: "Projects", exact: true })
        .hover();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "seq-sidebar-3-tooltip",
        title: "3. A rail icon shows its label on hover",
        state: "collapsed, tooltip",
      });
      await page.reload({ waitUntil: "load" });
      await page.getByRole("heading", { level: 1 }).first().waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "seq-sidebar-4-reloaded",
        title: "4. After reload: still collapsed",
        state: "collapsed after reload",
      });
      await page.getByRole("button", { name: "Expand sidebar" }).focus();
      await page.keyboard.press("Enter");
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "seq-sidebar-5-expanded",
        title: "5. Expanded again from the keyboard",
        state: "expanded, toggle focused",
      });
    });
    await ctx.close();
  }
  {
    const { ctx, page } = await context(browser, 390, 844, "dark", {}, { touch: true });
    await attempt(run, "seq-drawer-390", "Phone drawer", async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: "Open navigation menu" }).tap();
      await settle(page);
      await shot(run, page, {
        id: "seq-drawer-390",
        title: "Phone: the navigation drawer",
        viewport: vpLabel(390, 844),
        theme: "dark",
        state: "drawer open",
        group: "Sidebar recovery",
      });
    });
    await ctx.close();
  }

  // 3. Draft preservation: draft → Settings → Appearance → Light → close → the draft is intact.
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    const base = { viewport: vpLabel(1440, 900), group: "Draft preservation" as const };
    await attempt(run, "seq-draft", "Draft preservation", async () => {
      await open(page, `/${ORG}`);
      await page
        .getByLabel("Describe the task")
        .fill("Find out why the rounding test fails on Mondays");
      await settle(page);
      await shot(run, page, {
        ...base,
        theme: "dark",
        id: "seq-draft-1",
        title: "1. A task draft on Home",
        state: "draft typed",
      });
      await page.getByRole("button", { name: /^Account menu/ }).click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await dialog.getByRole("link", { name: "Appearance", exact: true }).click();
      await dialog
        .getByRole("group", { name: "Theme" })
        .getByText("Light", { exact: true })
        .click();
      await settle(page);
      await shot(run, page, {
        ...base,
        theme: "light",
        id: "seq-draft-2",
        title: "2. Settings → Appearance → Light, over the draft",
        state: "dialog open",
      });
      for (let i = 0; i < 3 && (await dialog.isVisible()); i++) await page.keyboard.press("Escape");
      await settle(page);
      await shot(run, page, {
        ...base,
        theme: "light",
        id: "seq-draft-3",
        title: "3. Closed: the draft is intact",
        state: "dialog closed",
      });
    });
    await ctx.close();
  }

  // 4. The matrix: every width, semi-dark; light at 1440 and 390.
  for (const vp of WIDTHS) {
    for (const theme of (vp.w === 1440 || vp.w === 390 ? ["dark", "light"] : ["dark"]) as Theme[]) {
      const { ctx, page } = await context(browser, vp.w, vp.h, theme, {}, { touch: vp.w < 768 });
      for (const s of MATRIX) {
        const id = `${s.id}-${vp.w}-${theme}`;
        await attempt(run, id, s.title, async () => {
          await open(page, s.path);
          const meta: ShotMeta = {
            id,
            title: s.title,
            viewport: vpLabel(vp.w, vp.h),
            theme,
            state: "default",
            group: theme === "light" ? "Light theme" : vp.group,
          };
          await shot(run, page, meta);
        });
      }
      await ctx.close();
    }
  }

  // 4b. Sign-in screens at 1440 and 390, dark and light: the reference for the identity
  // provider's hosted pages and e-mails (Session 2 builds them; Session 4 compares). The sign-in
  // variants are taken signed out (the preview starts signed in, and a full load would sign it in
  // again): sign out from the account menu, follow the in-app link, then change `?providers=`
  // with history.pushState, which the router syncs to useSearchParams.
  {
    const PAGES: Array<{ id: string; title: string; path: string }> = [
      { id: "sign-up", title: "Create account", path: "/auth/sign-up" },
      {
        id: "sign-up-closed",
        title: "Create account: registration closed",
        path: "/auth/sign-up?providers=closed",
      },
      { id: "verify-email", title: "Check your inbox", path: "/auth/verify-email" },
      { id: "recover", title: "Can't sign in", path: "/auth/recover" },
      { id: "mfa", title: "Second step", path: "/auth/mfa" },
      { id: "mfa-recovery", title: "Lost second factor", path: "/auth/mfa-recovery" },
      { id: "invitation", title: "Invitation", path: "/auth/invitation/orbit-sample" },
      {
        id: "invitation-unusable",
        title: "Invitation that can't be used",
        path: "/auth/invitation/no-such-link",
      },
    ];
    const SIGNED_OUT: Array<{ id: string; title: string; search: string }> = [
      { id: "sign-in", title: "Sign in", search: "" },
      { id: "sign-in-email", title: "Sign in: email only", search: "?providers=email" },
      {
        id: "sign-in-unavailable",
        title: "Sign in: methods can't be loaded",
        search: "?providers=unavailable",
      },
    ];
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["dark", "light"] as Theme[]) {
        const { ctx, page } = await context(browser, w, h, theme, {}, { touch: w < 768 });
        const meta = (id: string, title: string, state: string): ShotMeta => ({
          id: `auth-${id}-${w}-${theme}`,
          title,
          viewport: vpLabel(w, h),
          theme,
          state,
          group: "Sign-in screens",
        });
        for (const s of PAGES) {
          await attempt(run, `auth-${s.id}-${w}-${theme}`, s.title, async () => {
            await open(page, s.path);
            await shot(run, page, meta(s.id, s.title, "default"));
          });
        }
        await attempt(run, `auth-sign-in-${w}-${theme}`, "Sign in, signed out", async () => {
          await open(page, `/${ORG}`);
          await page.getByRole("button", { name: /^Account menu/ }).click();
          await page.getByRole("menuitem", { name: "Sign out" }).click();
          await page.waitForURL(/\/auth\/signed-out$/);
          await page.getByRole("link", { name: "Sign in", exact: true }).click();
          await page.waitForURL(/\/auth\/sign-in/);
          for (const v of SIGNED_OUT) {
            await page.evaluate(
              (search) => window.history.pushState(null, "", `/auth/sign-in${search}`),
              v.search,
            );
            await page.getByRole("heading", { level: 1, name: "Sign in to AgentForge" }).waitFor();
            await settle(page);
            if (await page.getByText("You’re already signed in").isVisible())
              throw new Error("still signed in");
            await shot(run, page, meta(v.id, v.title, "signed out"));
          }
        });
        await ctx.close();
      }
    }
  }

  // 5. Short screens: the account area stays reachable; the dialog fits.
  for (const [w, h] of [
    [1440, 600],
    [1024, 560],
    [390, 560],
  ] as const) {
    const { ctx, page } = await context(browser, w, h, "dark", {}, { touch: w < 768 });
    const base = {
      viewport: vpLabel(w, h),
      theme: "dark" as const,
      group: "Short screens" as const,
    };
    if (w >= 768) {
      await attempt(run, `short-menu-${w}x${h}`, "Account menu on a short screen", async () => {
        await open(page, `/${ORG}`);
        await page.getByRole("button", { name: /^Account menu/ }).click();
        await page.getByRole("menu", { name: "Account" }).waitFor();
        await settle(page);
        await shot(run, page, {
          ...base,
          id: `short-menu-${w}x${h}`,
          title: "Account menu on a short screen",
          state: "menu open",
        });
      });
    }
    await attempt(run, `short-settings-${w}x${h}`, "Settings on a short screen", async () => {
      await open(page, `/${ORG}?settings=billing`);
      await shot(run, page, {
        ...base,
        id: `short-settings-${w}x${h}`,
        title: "Settings on a short screen",
        state: "dialog open",
      });
    });
    await attempt(run, `short-sign-in-${w}x${h}`, "Sign in on a short screen", async () => {
      await open(page, "/auth/sign-in");
      await shot(run, page, {
        ...base,
        id: `short-sign-in-${w}x${h}`,
        title: "Sign in on a short screen",
        state: "default",
      });
    });
    await ctx.close();
  }

  // 6. 200% zoom: a 1440×900 window at 200% lays out as 720×450 CSS pixels at device scale 2.
  for (const theme of ["dark", "light"] as Theme[]) {
    const { ctx, page } = await context(browser, 720, 450, theme, {}, { dpr: 2 });
    for (const s of [MATRIX[0]!, MATRIX[1]!, MATRIX[2]!, MATRIX[4]!]) {
      const id = `zoom-${s.id}-${theme}`;
      await attempt(run, id, s.title, async () => {
        await open(page, s.path);
        await shot(run, page, {
          id,
          title: `${s.title} at 200% zoom`,
          viewport: "1440×900 @200%",
          theme,
          state: "zoomed",
          group: "Zoom 200%",
        });
      });
    }
    await ctx.close();
  }

  // 6b. The redesign: Home and the inbox, More and search, providers, voice and the new account.
  for (const theme of ["dark", "light"] as const) {
    const { ctx, page } = await context(browser, 1440, 900, theme);
    const base = {
      viewport: vpLabel(1440, 900),
      theme,
      group: "Home, composer and inbox" as const,
    };
    const t = theme === "light" ? " (light)" : "";
    await attempt(run, `home-composer-${theme}`, `Home composer${t}`, async () => {
      await open(page, `/${ORG}`);
      await shot(run, page, {
        ...base,
        id: `home-composer-${theme}`,
        title: `Home: the composer, the attention notice and suggestions${t}`,
        state: "default",
      });
      await page.getByRole("button", { name: /, project$/ }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-picker-project-${theme}`,
        title: `Composer: project picker${t}`,
        state: "menu open",
      });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /, runs on$/ }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-picker-runs-on-${theme}`,
        title: `Composer: Runs on (cloud sandbox sample; others planned)${t}`,
        state: "menu open",
      });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /, model and effort$/ }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-picker-model-${theme}`,
        title: `Composer: model, effort and agent${t}`,
        state: "menu open",
      });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /, permission mode$/ }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-picker-mode-${theme}`,
        title: `Composer: permission mode${t}`,
        state: "menu open",
      });
      await page.keyboard.press("Escape");
    });
    await attempt(run, `home-inbox-${theme}`, `Inbox drawer${t}`, async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: "Open inbox" }).click();
      await page.getByRole("dialog", { name: "Inbox" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-inbox-attention-${theme}`,
        title: `Inbox: Needs your attention${t}`,
        state: "drawer open",
      });
      await page
        .getByRole("dialog", { name: "Inbox" })
        .getByRole("button", { name: /^Recent tasks/ })
        .click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-inbox-recent-${theme}`,
        title: `Inbox: Recent tasks with Resume, Review changes and View result${t}`,
        state: "drawer open",
      });
      await page.keyboard.press("Escape");
    });
    await attempt(run, `more-${theme}`, `More overlay${t}`, async () => {
      await open(page, `/${ORG}`);
      await page
        .getByRole("navigation", { name: "Primary" })
        .getByRole("button", { name: /^More/ })
        .click();
      await page.getByRole("dialog", { name: "More" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        group: "More and search",
        id: `more-overlay-${theme}`,
        title: `More: grouped grid over a blurred backdrop${t}`,
        state: "overlay open",
      });
      await page.keyboard.press("Escape");
    });
    await attempt(run, `search-${theme}`, `Search${t}`, async () => {
      await open(page, `/${ORG}/tasks/t-142`);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("dialog", { name: "Search" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        group: "More and search",
        id: `search-recents-${theme}`,
        title: `Search: title, type filters, Recent and key hints${t}`,
        state: "open, empty query",
      });
      await page.getByRole("combobox", { name: /Search pages/ }).fill("inv");
      await settle(page);
      await shot(run, page, {
        ...base,
        group: "More and search",
        id: `search-results-${theme}`,
        title: `Search: results for “inv”${t}`,
        state: "query",
      });
      await page.keyboard.press("Escape");
    });
    await attempt(run, `providers-${theme}`, `Sign-in providers${t}`, async () => {
      await open(page, "/auth/sign-in");
      await shot(run, page, {
        ...base,
        group: "Sign-in providers",
        id: `providers-sign-in-${theme}`,
        title: `Sign in: GitHub and Google with their official marks${t}`,
        state: "default",
      });
      await open(page, "/auth/sign-up");
      await shot(run, page, {
        ...base,
        group: "Sign-in providers",
        id: `providers-sign-up-${theme}`,
        title: `Create account: GitHub and Google${t}`,
        state: "default",
      });
    });
    await ctx.close();
  }
  {
    // Collapsed and expanded sidebar side by side in the same state.
    for (const collapsed of [false, true]) {
      const { ctx, page } = await context(browser, 1440, 900, "dark", {
        "ui.sidebar.collapsed": collapsed,
      });
      await attempt(
        run,
        `sidebar-${collapsed ? "rail" : "full"}`,
        `Sidebar ${collapsed ? "collapsed" : "expanded"}`,
        async () => {
          await open(page, `/${ORG}/projects`);
          await shot(run, page, {
            id: `sidebar-${collapsed ? "rail" : "full"}-1440`,
            title: `Sidebar ${collapsed ? "collapsed to a rail" : "expanded, with projects"}`,
            viewport: vpLabel(1440, 900),
            theme: "dark",
            state: collapsed ? "collapsed" : "expanded",
            group: "More and search",
          });
        },
      );
      await ctx.close();
    }
  }
  for (const [w, h, group] of [
    [390, 844, "Mobile"],
    [1024, 768, "Tablet"],
  ] as const) {
    const { ctx, page } = await context(browser, w, h, "dark", {}, { touch: w < 500 });
    const base = {
      viewport: vpLabel(w, h),
      theme: "dark" as const,
      group: "Home, composer and inbox" as const,
    };
    await attempt(run, `home-inbox-${w}`, `Home and inbox at ${w}`, async () => {
      await open(page, `/${ORG}`);
      await shot(run, page, {
        ...base,
        id: `home-composer-${w}`,
        title: `Home at ${w} px (${group.toLowerCase()})`,
        state: "default",
      });
      await page.getByRole("button", { name: /^Inbox,/ }).click();
      await page.getByRole("dialog", { name: "Inbox" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `home-inbox-${w}`,
        title: `Inbox drawer at ${w} px`,
        state: "drawer open",
      });
      await page.keyboard.press("Escape");
    });
    await attempt(run, `more-${w}`, `More at ${w}`, async () => {
      await open(page, `/${ORG}`);
      if (w < 768) {
        await page.getByRole("button", { name: "Open navigation menu" }).click();
        await page
          .getByRole("dialog", { name: "Navigation" })
          .getByRole("button", { name: /^More/ })
          .click();
      } else {
        await page
          .getByRole("navigation", { name: "Primary" })
          .getByRole("button", { name: /^More/ })
          .click();
      }
      await page.getByRole("dialog", { name: "More" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        group: "More and search",
        id: `more-overlay-${w}`,
        title: w < 768 ? "More on a phone: a bottom sheet" : `More at ${w} px`,
        state: "overlay open",
      });
    });
    await attempt(run, `search-${w}`, `Search at ${w}`, async () => {
      await open(page, `/${ORG}`);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("dialog", { name: "Search" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        group: "More and search",
        id: `search-${w}`,
        title: `Search at ${w} px`,
        state: "open",
      });
    });
    await ctx.close();
  }
  // Voice: dictation and conversation states, with speech recognition and the microphone stubbed.
  for (const [id, opts, title] of [
    [
      "listening",
      { transcript: "Fix the flaky checkout test" },
      "Dictation: listening, with the level meter and timer",
    ],
    ["denied", { micDenied: true }, "Dictation: microphone blocked"],
    [
      "unsupported",
      { availability: "unsupported" },
      "Dictation: no on-device recognition in this browser",
    ],
    ["download", { availability: "downloadable" }, "Dictation: speech pack needed"],
  ] as const) {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    await stubVoice(page, opts);
    await attempt(run, `voice-dictation-${id}`, title, async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: "Dictate" }).click();
      await page.waitForTimeout(id === "listening" ? 220 : 400);
      await shot(run, page, {
        id: `voice-dictation-${id}`,
        title,
        viewport: vpLabel(1440, 900),
        theme: "dark",
        state: id,
        group: "Voice",
      });
      if (id === "listening") {
        await page.waitForTimeout(500);
        await page.getByRole("button", { name: "Done" }).click();
        await settle(page);
        await shot(run, page, {
          id: "voice-dictation-done",
          title: "Dictation: the transcript is editable draft text",
          viewport: vpLabel(1440, 900),
          theme: "dark",
          state: "done",
          group: "Voice",
        });
      }
    });
    await ctx.close();
  }
  for (const [theme, w, h] of [
    ["dark", 1440, 900],
    ["light", 1440, 900],
    ["dark", 390, 844],
  ] as const) {
    const { ctx, page } = await context(browser, w, h, theme);
    await stubVoice(page, { transcript: "the checkout tests are failing" });
    const base = { viewport: vpLabel(w, h), theme, group: "Voice" as const };
    await attempt(
      run,
      `voice-talk-${theme}-${w}`,
      `Talk to AgentForge (${theme}, ${w})`,
      async () => {
        await open(page, `/${ORG}`);
        await page.getByRole("button", { name: "Talk to AgentForge" }).click();
        const talk = page.getByRole("dialog", { name: "Talk to AgentForge" });
        await talk.getByText("Listening", { exact: true }).waitFor();
        await shot(run, page, {
          ...base,
          id: `voice-talk-listening-${theme}-${w}`,
          title: `Talk: listening (${theme}, ${w} px)`,
          state: "listening",
        });
        await talk.getByText("AgentForge (sample)").waitFor({ timeout: 8000 });
        await settle(page);
        await shot(run, page, {
          ...base,
          id: `voice-talk-reply-${theme}-${w}`,
          title: `Talk: transcript with a labelled sample reply (${theme}, ${w} px)`,
          state: "speaking or listening",
        });
        await talk.getByRole("button", { name: "Mute" }).click({ timeout: 8000 });
        await settle(page);
        await shot(run, page, {
          ...base,
          id: `voice-talk-muted-${theme}-${w}`,
          title: `Talk: muted (${theme}, ${w} px)`,
          state: "muted",
        });
      },
    );
    await ctx.close();
  }
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    await stubVoice(page, { micDenied: true });
    await attempt(run, "voice-talk-denied", "Talk: microphone blocked", async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: "Talk to AgentForge" }).click();
      await page
        .getByRole("dialog", { name: "Talk to AgentForge" })
        .getByText("Microphone blocked")
        .waitFor();
      await shot(run, page, {
        id: "voice-talk-denied",
        title: "Talk: microphone blocked",
        viewport: vpLabel(1440, 900),
        theme: "dark",
        state: "denied",
        group: "Voice",
      });
    });
    await ctx.close();
  }
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    const { ctx, page } = await context(browser, w, h, "dark", {}, { sample: false });
    const base = { viewport: vpLabel(w, h), theme: "dark" as const, group: "New account" as const };
    await attempt(run, `new-account-${w}`, `New account at ${w}`, async () => {
      await open(page, "/");
      await page.getByRole("heading", { name: "Choose where to work" }).waitFor();
      await shot(run, page, {
        ...base,
        id: `new-account-choose-${w}`,
        title: `New account: choose a personal workspace or an organization (${w} px)`,
        state: "no organization",
      });
      await page.getByRole("button", { name: /^Create your personal workspace/ }).click();
      await page.getByRole("heading", { name: "Start with a project" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `new-account-home-${w}`,
        title: `New account: the personal workspace, no projects, tasks or history (${w} px)`,
        state: "empty",
      });
      await navTo(page, "Task History");
      await settle(page);
      await shot(run, page, {
        ...base,
        id: `new-account-tasks-${w}`,
        title: `New account: Task history is empty (${w} px)`,
        state: "empty",
      });
      if (w === 1440) {
        await page.getByRole("button", { name: /^Preview/ }).click();
        await settle(page);
        await shot(run, page, {
          ...base,
          id: "new-account-preview-controls",
          title: "Preview controls: the Sample data switch",
          state: "panel open",
        });
      }
    });
    await ctx.close();
  }

  // 7. States: empty workspace, preview controls, provider handoff, validation, unsaved guard, denial.
  {
    const { ctx, page } = await context(browser, 1440, 900, "dark");
    const base = { viewport: vpLabel(1440, 900), theme: "dark" as const, group: "States" as const };
    await attempt(run, "state-empty-org", "Empty workspace", async () => {
      await open(page, "/my-org");
      await shot(run, page, {
        ...base,
        id: "state-empty-org",
        title: "Empty workspace: the first step",
        state: "no projects",
      });
    });
    await attempt(run, "state-preview-controls", "Preview controls", async () => {
      await open(page, `/${ORG}`);
      await page.getByRole("button", { name: /^Preview/ }).click();
      await page.getByRole("region", { name: "Preview controls" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-preview-controls",
        title: "Preview controls (closed by default)",
        state: "panel open",
      });
    });
    await attempt(run, "state-provider", "Provider handoff", async () => {
      await open(page, "/auth/sign-in");
      await page.getByRole("button", { name: "Continue with GitHub" }).click();
      await shot(run, page, {
        ...base,
        id: "state-provider-1-redirecting",
        title: "Provider: opening GitHub (simulated)",
        state: "pending",
      });
      await page.getByRole("button", { name: "Approve sign-in (sample)" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-provider-2-at-provider",
        title: "Provider: simulated provider step",
        state: "at provider",
      });
      await page.getByRole("button", { name: "Simulate a provider error" }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-provider-3-error",
        title: "Provider: error with Retry",
        state: "error",
      });
      await page.getByRole("button", { name: "Retry" }).click();
      await page.getByRole("button", { name: "Cancel at the provider" }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-provider-4-cancelled",
        title: "Provider: cancelled with Try again",
        state: "cancelled",
      });
    });
    await attempt(run, "state-create-org-errors", "Create organization validation", async () => {
      await open(page, "/auth/create-organization");
      await page.getByRole("button", { name: "Create organization" }).click();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-create-org-errors",
        title: "Create an organization: validation",
        state: "validation errors",
      });
    });
    await attempt(run, "state-unsaved-guard", "Unsaved edits guard", async () => {
      await open(page, `/${ORG}?settings=account.profile`);
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await dialog.getByLabel("Title (optional)").fill("Staff engineer");
      await dialog.getByRole("link", { name: "Appearance", exact: true }).click();
      await page.getByRole("alertdialog", { name: "Save your changes?" }).waitFor();
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-unsaved-guard",
        title: "Unsaved edits: Save, Discard or Keep editing",
        state: "guard open",
      });
    });
    await attempt(run, "state-member-usage", "Denial for a member", async () => {
      await open(page, `/${ORG}?as=member&settings=usage`);
      await shot(run, page, {
        ...base,
        id: "state-member-usage",
        title: "Usage as a member: a plain denial",
        state: "permission denied",
      });
    });
    await attempt(run, "state-tasks-error", "Load error", async () => {
      await open(page, `/${ORG}/tasks?state=error`);
      await shot(run, page, {
        ...base,
        id: "state-tasks-error",
        title: "Task History: load error",
        state: "error",
      });
    });
    await attempt(run, "state-palette", "Search palette", async () => {
      await open(page, `/${ORG}`);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("combobox", { name: /Search pages/ }).fill("deploy");
      await settle(page);
      await shot(run, page, {
        ...base,
        id: "state-palette",
        title: "Search (⌘K): “deploy”",
        state: "palette open",
      });
    });
    await ctx.close();
  }

  finishGallery(run);
  process.stdout.write(
    `GALLERY_DIR=${run.dir}\nSHOTS=${run.shots.length} MISSING=${run.missing.length}\n`,
  );
});
