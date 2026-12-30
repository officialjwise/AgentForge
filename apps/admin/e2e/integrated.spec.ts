import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { FLOWS, LIVE_FLOWS } from "../src/components/auth/flows";
import { PANELS } from "../src/domain/panels";
import { fixtureValues } from "../tests/fixture-values";
import { ALL_STAFF_ROLES, answerStaffSession, documentOverflow, PREFS_KEY, watch } from "./support";

/**
 * The integrated build (AF_E2E_TARGET=integrated, `pnpm build`): no fixture data, no persona
 * selector, no preview tools and no silent fallback. Build it with the two API origins of README.md
 * ("Checks"), where nothing listens: these tests prove what the console does with an answer or
 * without one. They prove nothing about the administration API.
 */
const APP = fileURLToPath(new URL("..", import.meta.url));

/**
 * Every distinctive value of the synthetic dataset (names, identifiers, titles, amounts), derived from
 * the fixtures themselves (tests/fixture-values.ts). DEC-1D-140 (recorded in coordination records not yet published) allows them in the isolated preview
 * only; none may reach the integrated build.
 */
const FIXTURE_ONLY = [
  ...fixtureValues(),
  // The preview's own interface: the persona selector and its labels (src/preview/ui.tsx).
  "Isolated fixture preview",
  "Preview tools",
  "Preview persona",
  "Synthetic preview data",
];

function files(dir: string, ext = /\.(js|mjs|html|json|rsc|txt|body|meta)$/): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path, ext) : ext.test(name) ? [path] : [];
  });
}

function hits(dir: string) {
  const found: string[] = [];
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8");
    for (const s of FIXTURE_ONLY)
      if (text.includes(s)) found.push(`${file.slice(APP.length)}: ${s}`);
  }
  return found;
}

test("the integrated bundle contains none of the synthetic dataset", () => {
  const built = join(APP, ".next-integrated");
  // Fail closed: a missing build must not pass as "nothing found".
  expect(existsSync(join(built, "static")), "Run `pnpm build` first.").toBe(true);
  expect(files(join(built, "static")).length).toBeGreaterThan(0);
  expect(hits(join(built, "static"))).toEqual([]);
  expect(hits(join(built, "server"))).toEqual([]);
});

test("the strings checked above do exist in the fixture-preview bundle (the check can fail)", () => {
  const preview = join(APP, ".next-preview");
  test.skip(!existsSync(preview), "Run `pnpm build:preview` to cross-check.");
  expect(hits(join(preview, "static")).length).toBeGreaterThan(0);
});

/** No preview control, no preview state and no synthetic value on the page as it stands. */
async function holdsNothingOfThePreview(page: Page) {
  await expect(page.getByRole("button", { name: /Preview tools/ })).toHaveCount(0);
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  const body = await page.locator("body").innerText();
  for (const s of FIXTURE_ONLY) expect(body, s).not.toContain(s);
  expect(await page.evaluate(() => window.localStorage.getItem("af-admin-preview"))).toBeNull();
}

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

/** Pages without their data. A connected page has its own tests. */
const EMPTY_PANELS = PANELS.filter(
  (p) => p.id !== "walkthroughs" && p.serviceState !== "connected",
);

for (const panel of EMPTY_PANELS) {
  test(`${panel.href} says that its data is not there, and shows none`, async ({ page }) => {
    const w = watch(page);
    await answerStaffSession(page, ALL_STAFF_ROLES);
    const response = await page.goto(panel.href);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(heading(page)).toHaveText(panel.label);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 2 })).toHaveText(
      panel.serviceState === "not_built" ? "Not available yet" : "Not connected yet",
    );
    await expect(main.getByRole("button")).toHaveCount(0);
    await holdsNothingOfThePreview(page);
    w.assertClean();
  });
}

for (const path of ["/", "/approvals/APR-1051", "/security/events/SEC-5521"]) {
  test(`${path} asks for a sign-in when nobody is signed in`, async ({ page }) => {
    await answerStaffSession(page);
    await page.goto(path);
    await expect(heading(page)).toHaveText("Sign in to the staff console");
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/admin/v1/auth/login?return=${encodeURIComponent(path)}`,
    );
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await holdsNothingOfThePreview(page);
  });
}

test("a silent API is not called signed out, and the console opens nothing", async ({ page }) => {
  // No answer is prepared here: the build forwards to an origin where nothing listens.
  await page.goto("/");
  await expect(heading(page)).toHaveText("The console cannot be reached");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("the server forwards the administration API and no other address", async ({ request }) => {
  // Forwarded: nothing listens at the other end, so the console's server answers 500 itself.
  expect((await request.get("/admin/v1/auth/session")).status()).toBe(500);
  // Not forwarded: the console has no such page.
  for (const path of ["/api/v1/auth/session", "/admin/v2/me", "/admin", "/support/v1/access"])
    expect((await request.get(path)).status(), path).toBe(404);
});

test("the sign-in pages work without a session and send no request to the API", async ({
  page,
}) => {
  const w = watch(page);
  const asked: string[] = [];
  page.on("request", (r) => /\/(admin|support)\/v1/.test(r.url()) && asked.push(r.url()));
  await page.goto("/auth/sign-in?return=%2Fstaff&error=expired");
  await expect(heading(page)).toHaveText("Sign in to the staff console");
  await expect(page.getByText("The sign-in took too long")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/admin/v1/auth/login?return=%2Fstaff",
  );
  await page.goto("/auth/signed-out");
  await expect(heading(page)).toHaveText("You are signed out");
  await holdsNothingOfThePreview(page);
  expect(asked).toEqual([]);
  w.assertClean();
});

test("the preview's other walkthroughs have no page here", async ({ page, request }) => {
  const live: readonly string[] = LIVE_FLOWS;
  for (const flow of FLOWS.filter((f) => !live.includes(f)))
    expect((await request.get(`/auth/${flow}`)).status(), flow).toBe(404);
  await answerStaffSession(page, ALL_STAFF_ROLES);
  await page.goto("/walkthroughs");
  await expect(heading(page)).toHaveText("Page not found");
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test(`${theme}, ${width} px: no axe violation and no sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key!, value!),
        [PREFS_KEY, JSON.stringify({ "ui.theme": theme })],
      );
      const check = async (path: string) => {
        await page.goto(path);
        await expect(heading(page)).not.toHaveText("Checking your sign-in");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" "))}`),
          path,
        ).toEqual([]);
        expect(await documentOverflow(page), path).toBe(0);
      };
      await check("/auth/sign-in?error=unavailable");
      await check("/auth/signed-out");
      await check("/");
      await answerStaffSession(page, ALL_STAFF_ROLES);
      await check("/");
      await check("/finance");
      await page.getByRole("button", { name: /^Account: Test Person/ }).click();
      await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
      expect(await documentOverflow(page), "with the account menu open").toBe(0);
    });
  }
}

test("no source map is in the client output, and no server source map is reachable", async ({
  request,
}) => {
  const built = join(APP, ".next-integrated");
  const clientMaps = files(join(built, "static"), /\.map$/);
  expect(clientMaps).toEqual([]);

  // The server keeps source maps for its own stack traces. None may be served: try each map's path
  // as it could be guessed (under /_next and under the build directory) and expect 404.
  const serverMaps = files(join(built, "server"), /\.map$/).slice(0, 10);
  expect(serverMaps.length).toBeGreaterThan(0);
  for (const file of serverMaps) {
    const rel = file.slice(built.length + 1);
    for (const path of [`/_next/${rel}`, `/.next-integrated/${rel}`, `/_next/static/../${rel}`]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
    }
  }
  // And a client chunk's would-be map.
  const chunk = files(join(built, "static", "chunks"), /\.js$/)[0]!;
  const map = `/_next/static/chunks/${chunk.split("/").pop()}.map`;
  expect((await request.get(map)).status(), map).toBe(404);
});
