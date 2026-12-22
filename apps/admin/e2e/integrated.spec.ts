import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { FLOWS } from "../src/components/auth/flows";
import { PANELS } from "../src/domain/panels";
import { fixtureValues } from "../tests/fixture-values";

/**
 * The integrated build (AF_E2E_TARGET=integrated, `pnpm build`): no fixture data, no persona
 * selector, no preview tools and no silent fallback. Until 3C exists every route says staff sign-in
 * is not available.
 */
const APP = fileURLToPath(new URL("..", import.meta.url));

/**
 * Every distinctive value of the synthetic dataset (names, identifiers, titles, amounts), derived from
 * the fixtures themselves (tests/fixture-values.ts). DEC-1D-140 allows them in the isolated preview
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

const ROUTES = [
  ...PANELS.map((p) => p.href),
  "/approvals/APR-1051",
  "/configuration/security.policy.egress.default",
  "/security/events/SEC-5521",
  ...FLOWS.map((f) => `/auth/${f}`),
];

for (const path of ROUTES) {
  test(`${path} shows the unavailable state and no preview controls`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const response = await page.goto(path);
    expect(response?.status()).toBeLessThan(500);
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(
      page.getByRole("heading", { level: 1, name: "Staff sign-in is not available yet" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Preview tools/ })).toHaveCount(0);
    await expect(page.getByRole("menuitemradio")).toHaveCount(0);
    await expect(page.getByText(/Isolated fixture preview|Synthetic preview data/)).toHaveCount(0);
    const body = await page.locator("body").innerText();
    for (const s of FIXTURE_ONLY) expect(body, s).not.toContain(s);
    expect(await page.evaluate(() => window.localStorage.getItem("af-admin-preview"))).toBeNull();
    expect(errors).toEqual([]);
  });
}
