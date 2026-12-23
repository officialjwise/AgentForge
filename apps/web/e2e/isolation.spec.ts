import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_PATHS, DETAIL_PATHS, ORG, PAGE_ENTRIES, entryUrl } from "./helpers";

/**
 * Runs against an INTEGRATED build (`pnpm build:integrated`, served by `start:integrated`), which is
 * what any deployment uses. The fixture preview must be absent: every preview URL, with or without
 * ?as= and ?state=, is not found; no preview control or sample record reaches the browser; and the
 * built client code contains no fixture.
 */
const PREVIEW_PATHS = [
  ...PAGE_ENTRIES.map((e) => entryUrl(e)),
  ...DETAIL_PATHS.map((p) => `/${ORG}/${p}`),
  ...AUTH_PATHS,
  "/orbit",
  "/harbor/projects",
];

test("every preview URL is not found, with and without ?as= and ?state=", async ({ request }) => {
  test.setTimeout(180_000);
  for (const path of PREVIEW_PATHS) {
    for (const suffix of ["", "?as=owner", "?state=populated", "?as=billing&state=stress"]) {
      const res = await request.get(path + suffix, { maxRedirects: 0 });
      expect(res.status(), path + suffix).toBe(404);
      const body = await res.text();
      expect(body, path + suffix).not.toMatch(
        /Northwind|example\.test|Preview · Sample data|Sample data|synthetic data/,
      );
    }
  }
});

test("the root states that sign-in is not connected and shows no sample data", async ({ page }) => {
  for (const path of ["/", "/?as=owner", "/?state=stress"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "AgentForge workspace" })).toBeVisible();
    await expect(page.getByText(/Sign-in is not connected in this build/)).toBeVisible();
    await expect(
      page.getByText(/Sample data|Northwind|Preview controls|From task to reviewed code/),
    ).toHaveCount(0);
  }
});

test("the built client code contains no fixture or preview control", () => {
  const root = join(process.cwd(), ".next-integrated", "static");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|css|html|json)$/.test(name)) files.push(p);
    }
  };
  walk(root);
  expect(files.length).toBeGreaterThan(0);
  const needles = [
    "Northwind",
    "example.test",
    "Preview · Sample data",
    "Not a real GitHub page",
    "Approve sign-in (sample)",
    "Simulate a provider error",
    "afk_sample_",
    "Orbit Freight",
    "Preview: choose how",
    "Built and reviewed by AgentForge (sample)",
    "mcp.example.test",
  ];
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const n of needles) expect(text.includes(n), `${n} in ${f}`).toBe(false);
  }
});
