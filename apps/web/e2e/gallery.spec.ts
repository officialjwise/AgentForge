import { test, type Page } from "@playwright/test";
import { finishGallery, shot, startGallery, type ShotMeta } from "./gallery-lib";

/**
 * Captures the private gallery (design section 3). One sequential test, so every capture lands in
 * one dated folder. Run: pnpm build && pnpm gallery   (output path is printed at the end).
 */
const WIDTHS = [
  { w: 1440, h: 900, label: "1440×900", group: "Desktop" as const },
  { w: 1024, h: 768, label: "1024×768", group: "Tablet" as const },
  { w: 768, h: 1024, label: "768×1024", group: "Tablet" as const },
  { w: 390, h: 844, label: "390×844", group: "Mobile" as const },
];
const SRC = "Isolated fixture preview";

async function prime(page: Page, theme: "dark" | "light", prefs: Record<string, unknown> = {}) {
  await page.addInitScript(
    ([t, extra]) => {
      localStorage.setItem("af-web-prefs", JSON.stringify({ "ui.theme": t, ...(extra as object) }));
    },
    [theme, prefs] as const,
  );
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
}

test("capture private gallery", async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const run = startGallery();

  const screens = [
    { id: "home", title: "Home", path: "/" },
    { id: "projects", title: "Projects", path: "/projects" },
    { id: "new-project", title: "New project form", path: "/projects/new" },
    { id: "members", title: "Organization members", path: "/members" },
    { id: "settings", title: "Settings", path: "/settings" },
  ];

  // 1. Every screen at every width, default semi-dark theme.
  for (const vp of WIDTHS) {
    const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, reducedMotion: "reduce", colorScheme: "dark" });
    const page = await context.newPage();
    await prime(page, "dark");
    for (const s of screens) {
      await open(page, s.path);
      const meta: ShotMeta = {
        id: `${s.id}-${vp.w}-dark`,
        title: s.title,
        screen: s.id,
        viewport: vp.label,
        theme: "dark",
        state: "populated",
        dataSource: SRC,
        group: vp.group,
      };
      const best = ["home-1440-dark", "settings-1440-dark", "home-390-dark", "settings-390-dark", "new-project-1440-dark"].includes(meta.id);
      await shot(run, page, { ...meta, best });
      if (vp.w === 1440 || vp.w === 390) {
        await shot(run, page, { ...meta, id: `${s.id}-${vp.w}-dark-full`, fullPage: true });
      }
    }
    await context.close();
  }

  // 2. Mobile drawer open, sidebar rail and collapsed states.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true });
    const page = await context.newPage();
    await prime(page, "dark");
    await open(page, "/");
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "mobile-nav-open-390-dark", title: "Mobile navigation drawer open", screen: "shell", viewport: "390×844", theme: "dark", state: "drawer open", dataSource: SRC, group: "Mobile", best: true });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark", { "ui.sidebar.collapsed": true });
    await open(page, "/");
    await shot(run, page, { id: "home-1440-collapsed", title: "Home with the sidebar collapsed to an icon rail", screen: "home", viewport: "1440×900", theme: "dark", state: "sidebar collapsed", dataSource: SRC, group: "Desktop" });
    await prime(page, "dark", { "ui.density": "compact" });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark", { "ui.density": "compact" });
    await open(page, "/projects");
    await shot(run, page, { id: "projects-1440-compact", title: "Projects in compact density", screen: "projects", viewport: "1440×900", theme: "dark", state: "compact density", dataSource: SRC, group: "Desktop" });
    await context.close();
  }

  // 3. States: empty, loading, error, validation error, dialogs, denial.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark");
    const states: Array<[string, string, string, string]> = [
      ["home-empty", "Home, first-time empty state", "/?state=empty", "empty"],
      ["home-loading", "Home, loading", "/?state=loading", "loading"],
      ["projects-error", "Projects, load error", "/projects?state=error", "error"],
      ["policy-denied", "Permission denial (member role)", "/organization/policy?as=member", "permission denied"],
      ["members-as-member", "Members as a member (read-only)", "/members?as=member", "member role"],
    ];
    for (const [id, title, path, state] of states) {
      await open(page, path);
      await shot(run, page, { id: `${id}-1440-dark`, title, screen: id, viewport: "1440×900", theme: "dark", state, dataSource: SRC, group: "States" });
    }

    await open(page, "/projects/new");
    await page.getByLabel("Project name").fill("ab");
    await page.getByLabel("Identifier").fill("Bad Slug");
    await page.getByRole("button", { name: "Create project" }).click();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "new-project-validation-1440-dark", title: "New project: validation errors", screen: "new-project", viewport: "1440×900", theme: "dark", state: "validation error", dataSource: SRC, group: "States", best: true });

    await open(page, "/members?as=owner");
    await page.getByRole("button", { name: "Change role of Kwame Mensah" }).click();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "members-role-dialog-1440-dark", title: "Members: confirm role change", screen: "members", viewport: "1440×900", theme: "dark", state: "confirmation dialog", dataSource: SRC, group: "States" });

    await open(page, "/settings");
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await page.waitForTimeout(150);
    await shot(run, page, { id: "settings-preview-unsaved-1440", title: "Settings: unsaved appearance preview", screen: "settings", viewport: "1440×900", theme: "light", state: "unsaved preview", dataSource: SRC, group: "States" });

    await open(page, "/settings");
    await page.getByRole("combobox", { name: "Rows per page" }).selectOption("50");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "settings-restriction-1440-dark", title: "Settings: rejected by organization limit", screen: "settings", viewport: "1440×900", theme: "dark", state: "rejected", dataSource: SRC, group: "States" });
    await context.close();
  }


  // 3b. More states: honest result, rejected change on a phone, rail tooltip, wide displays.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark");
    await open(page, "/projects/new");
    await page.getByLabel("Project name").fill("Billing portal");
    await page.getByRole("button", { name: "Create project" }).click();
    await page.getByText("Nothing was created").waitFor();
    await shot(run, page, { id: "new-project-preview-complete-1440-dark", title: "New project: honest result (nothing created)", screen: "new-project", viewport: "1440×900", theme: "dark", state: "preview complete", dataSource: SRC, group: "States" });
    await open(page, "/settings?as=member");
    await page.getByRole("button", { name: "Request change" }).click();
    await page.getByRole("button", { name: "Submit change" }).click();
    await page.getByText(/Rejected: forbidden/).waitFor();
    await shot(run, page, { id: "settings-change-rejected-1440-dark", title: "Settings: change rejected for a member (simulated server response)", screen: "settings", viewport: "1440×900", theme: "dark", state: "rejected (forbidden)", dataSource: SRC, group: "States" });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true });
    const page = await context.newPage();
    await prime(page, "dark");
    await open(page, "/members?as=owner");
    await page.getByRole("button", { name: "Change role of Kwame Mensah" }).click();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "members-role-dialog-390-dark", title: "Members: role-change dialog on a phone", screen: "members", viewport: "390×844", theme: "dark", state: "confirmation dialog", dataSource: SRC, group: "Mobile" });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark");
    await open(page, "/projects");
    await page.getByRole("complementary").getByRole("link", { name: "Members", exact: true }).hover();
    await page.waitForTimeout(150);
    await shot(run, page, { id: "rail-tooltip-768-dark", title: "Icon rail with a label tooltip", screen: "shell", viewport: "768×1024", theme: "dark", state: "rail, tooltip", dataSource: SRC, group: "Tablet" });
    await context.close();
  }
  for (const wide of [{ w: 1920, h: 1080 }, { w: 2560, h: 1440 }]) {
    const context = await browser.newContext({ viewport: { width: wide.w, height: wide.h }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark");
    for (const [id, title, path] of [["home", "Home", "/"], ["projects", "Projects", "/projects"]] as const) {
      await open(page, path);
      await shot(run, page, { id: `${id}-${wide.w}-dark`, title, screen: id, viewport: `${wide.w}×${wide.h}`, theme: "dark", state: "populated, wide display", dataSource: SRC, group: "Edge cases" });
    }
    await context.close();
  }

  // 4. Light theme, representative desktop and mobile; 320 px and zoom edge cases.
  for (const vp of [WIDTHS[0]!, WIDTHS[3]!]) {
    const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, reducedMotion: "reduce", colorScheme: "light" });
    const page = await context.newPage();
    await prime(page, "light");
    for (const s of screens.filter((x) => ["home", "settings", "new-project", "members"].includes(x.id))) {
      await open(page, s.path);
      await shot(run, page, { id: `${s.id}-${vp.w}-light`, title: s.title, screen: s.id, viewport: vp.label, theme: "light", state: "populated", dataSource: SRC, group: "Light theme" });
    }
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await prime(page, "dark");
    for (const s of ["/", "/projects", "/members", "/settings"]) {
      await open(page, s);
      await shot(run, page, { id: `edge-320-${s === "/" ? "home" : s.slice(1)}`, title: `${s === "/" ? "Home" : s.slice(1)} at 320 px`, screen: s, viewport: "320×640", theme: "dark", state: "populated", dataSource: SRC, group: "Edge cases", fullPage: true });
    }
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 });
    const page = await context.newPage();
    await prime(page, "dark");
    await open(page, "/projects");
    await page.evaluate(() => { document.body.style.zoom = "2"; });
    await shot(run, page, { id: "edge-zoom-200-projects", title: "Projects at 200% zoom", screen: "projects", viewport: "1440×900 @200%", theme: "dark", state: "zoomed", dataSource: SRC, group: "Edge cases" });
    await context.close();
  }

  finishGallery(run);
  process.stdout.write(`GALLERY_DIR=${run.dir}\n`);
});
