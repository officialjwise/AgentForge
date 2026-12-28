import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PLANNED_SECTIONS } from "../src/lib/planned-sections";
import { AUTH_PATHS, DETAIL_PATHS, ORG, PAGE_ENTRIES, entryUrl, watchPage } from "./helpers";

/**
 * Runs against an INTEGRATED build (`pnpm build:integrated`, served by `start:integrated`), which is
 * what any deployment uses. Build it with AF_WEB_API_ORIGIN set to an address where nothing listens
 * (README), so this run never reaches a backend. The fixture preview must be absent: every preview
 * URL, with or without ?as= and ?state=, is not found; no preview control or sample record reaches
 * the browser; and the built client code contains no fixture.
 *
 * The live app has its own pages at seven of the preview's auth addresses (`*.live.tsx`), the
 * invitation page at `/auth/invitation`, an organization's start page at `/{org}`, its project
 * pages under `/{org}/projects`, its Recent activity at `/{org}/activity`, its cases at
 * `/{org}/investigations`, and a "Not available yet" page at each workspace address no service provides yet (`src/lib/planned-sections.ts`). They must
 * answer, and must hold no sample text either; every other preview address stays not found.
 */
/** In the order of the preview's steps (`AUTH_STEPS`), which the test below compares with. */
const LIVE_AUTH_PATHS = [
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/select-organization",
  "/auth/create-organization",
  "/auth/access-denied",
  "/auth/session-expired",
  "/auth/signed-out",
];
const SAMPLE_TEXT = /Northwind|example\.test|Preview · Sample data|Sample data|synthetic data/;
/**
 * The live app answers any address an organization could have (one path segment, the contract's
 * pattern, not a route of its own) with its organization page, and the same organization's
 * `/projects`, `/projects/new` and `/projects/{project}` with its project pages and `/activity` with
 * its Recent activity, `/investigations`, `/investigations/new` and `/investigations/{case}` with its
 * cases, and a planned address such as `/tasks` with its "Not available yet" page. Each asks the API in the browser
 * whether the person may open it. The server answers 200 even for an address no case can have, such
 * as the preview's `inv-4`: only a signed-in person is then told that it is not found. Other deeper
 * preview addresses, such as a task's, have no live page.
 */
const PLANNED = PLANNED_SECTIONS.map((s) => s.slug).join("|");
const isLiveOrgPage = (url: string) => {
  const path = new URL(url, "http://localhost").pathname;
  const segment = "[a-z0-9][a-z0-9-]+";
  const live = new RegExp(
    `^/${segment}(/projects(/${segment})?|/activity|/investigations(/${segment})?|/(${PLANNED}))?$`,
  );
  const first = path.split("/")[1] ?? "";
  return live.test(path) && !["auth", "api", "account"].includes(first);
};
const ALL_PREVIEW_PATHS = [
  ...PAGE_ENTRIES.map((e) => entryUrl(e)),
  ...DETAIL_PATHS.map((p) => `/${ORG}/${p}`),
  ...AUTH_PATHS.filter((p) => !LIVE_AUTH_PATHS.includes(p)),
  "/orbit",
  "/harbor/projects",
  `/${ORG}/investigations/new`,
];
const PREVIEW_PATHS = ALL_PREVIEW_PATHS.filter((p) => !isLiveOrgPage(p));
const ORG_PAGE_PATHS = ALL_PREVIEW_PATHS.filter(isLiveOrgPage);

test("every preview URL is not found, with and without ?as= and ?state=", async ({ request }) => {
  test.setTimeout(180_000);
  for (const path of PREVIEW_PATHS) {
    for (const suffix of ["", "?as=owner", "?state=populated", "?as=billing&state=stress"]) {
      const res = await request.get(path + suffix, { maxRedirects: 0 });
      expect(res.status(), path + suffix).toBe(404);
      const body = await res.text();
      expect(body, path + suffix).not.toMatch(SAMPLE_TEXT);
    }
  }
});

test("a preview organization address opens the live organization page, which holds no sample", async ({
  request,
  page,
  baseURL,
}) => {
  // The split must not be empty, and deeper addresses without a live page must stay with the
  // not-found test above.
  expect(ORG_PAGE_PATHS).toEqual(
    expect.arrayContaining([
      `/${ORG}`,
      "/orbit",
      `/${ORG}/projects`,
      "/harbor/projects",
      `/${ORG}/projects/new`,
      `/${ORG}/projects/inventory-sync`,
      `/${ORG}/activity`,
      `/${ORG}/investigations`,
      `/${ORG}/investigations/new`,
      `/${ORG}/investigations/inv-4`,
      `/${ORG}/tasks`,
      `/${ORG}/repositories`,
      `/${ORG}/evidence`,
      `/${ORG}/artifacts`,
    ]),
  );
  expect(PREVIEW_PATHS).toEqual(
    expect.arrayContaining([
      `/${ORG}/tasks/t-142`,
      `/${ORG}/tasks/new`,
      `/${ORG}/repositories/r-inv`,
      `/${ORG}/evidence/ev-1001`,
    ]),
  );
  for (const path of ORG_PAGE_PATHS) {
    for (const suffix of ["", "?as=owner", "?state=populated"]) {
      const url = path + (path.includes("?") ? suffix.replace("?", "&") : suffix);
      const res = await request.get(url, { maxRedirects: 0 });
      expect(res.status(), url).toBe(200);
      expect(await res.text(), url).not.toMatch(SAMPLE_TEXT);
    }
  }
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${ORG}`);
  // The session read goes through the /api proxy to an address where nothing listens.
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
  await expect(page.getByText(/Sample data|Northwind|Preview controls/)).toHaveCount(0);
  expect(watch.external).toEqual([]);
});

/**
 * The server answers 200 for a case address no case can have, so the status proves nothing there.
 * This checks what a person sees and what is asked. The API's answers are given here, in the
 * browser; nothing reaches a backend.
 */
test("an address no case can have shows nothing and asks for no case, signed in or not", async ({
  page,
  baseURL,
}) => {
  const id = (prefix: string, end: string) => `${prefix}_0${end.padStart(25, "a")}`;
  const now = Date.now();
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  let signedIn = false;
  let asked: string[] = [];
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    const problem = (status: number, code: string) =>
      route.fulfill({
        status,
        contentType: "application/problem+json",
        body: JSON.stringify({
          type: "about:blank",
          title: "Refused",
          status,
          code,
          retryable: false,
          correlation_id: "req_isolation01",
        }),
      });
    if (!signedIn) return problem(401, "auth.unauthenticated");
    if (pathname === "/api/v1/auth/session")
      return route.fulfill({
        json: {
          user: {
            id: id("usr", "1"),
            name: "Ada Lovelace",
            display_name: "Ada",
            email: "ada@acme.example",
            email_verified: true,
          },
          csrf_token: "tok_isolation",
          signed_in_at: at(-1),
          second_factor_at: null,
          expires_at: at(8),
          idle_timeout_seconds: 3600,
        },
      });
    if (pathname === "/api/v1/me/organizations")
      return route.fulfill({
        json: {
          data: [
            {
              id: id("org", "1"),
              tenant_id: id("tnt", "1"),
              slug: ORG,
              name: "Acme Robotics",
              status: "active",
              governance: "managed",
              revision: 1,
              role: "member",
              permissions: ["case.read"],
              policy_version: "1",
              joined_at: at(-48),
            },
          ],
          page: { next_cursor: null, has_more: false },
        },
      });
    return problem(404, "resource.not_found");
  });
  const watch = watchPage(page, baseURL!);
  const caseRequests = () => asked.filter((path) => /\/cases(\/|$)/.test(path));
  const bad = `/${ORG}/investigations/inv-4`;

  // Signed out: the sign-in page, as for every page of an organization.
  await page.goto(bad);
  await expect(page).toHaveURL(/\/auth\/sign-in\?/);
  await expect(page.getByRole("heading", { name: "Sign in to AgentForge" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(SAMPLE_TEXT);
  expect(asked).toContain("/api/v1/auth/session");
  expect(caseRequests()).toEqual([]);

  // Signed in, with a role that may read cases.
  signedIn = true;
  asked = [];
  await page.goto(bad);
  await expect(page.getByRole("heading", { name: "This page doesn't exist" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("body")).not.toContainText(SAMPLE_TEXT);
  expect(asked).toContain("/api/v1/me/organizations");
  expect(caseRequests()).toEqual([]);

  // The same answers do lead to a case request at an address a case can have, so the empty lists
  // above mean something.
  asked = [];
  await page.goto(`/${ORG}/investigations/${id("case", "1")}`);
  await expect.poll(() => caseRequests().length).toBeGreaterThan(0);
  expect(watch.external).toEqual([]);
});

test("the live auth pages answer and hold no sample, with and without ?as= and ?state=", async ({
  request,
}) => {
  expect(AUTH_PATHS.filter((p) => LIVE_AUTH_PATHS.includes(p))).toEqual(LIVE_AUTH_PATHS);
  // The invitation page reads its token from the fragment; the preview's token addresses below it
  // stay with the not-found test.
  expect(PREVIEW_PATHS.filter((p) => p.startsWith("/auth/invitation/")).length).toBeGreaterThan(0);
  for (const path of [...LIVE_AUTH_PATHS, "/auth/invitation"]) {
    for (const suffix of ["", "?as=owner", "?state=populated", "?providers=all"]) {
      const res = await request.get(path + suffix, { maxRedirects: 0 });
      expect(res.status(), path + suffix).toBe(200);
      const body = await res.text();
      expect(body, path + suffix).not.toMatch(SAMPLE_TEXT);
      expect(body, path + suffix).not.toMatch(/Approve sign-in \(sample\)|simulat/i);
    }
  }
});

test("without a backend the root says the service is unavailable and shows no sample data", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  for (const path of ["/", "/?as=owner", "/?state=stress"]) {
    await page.goto(path);
    // The session read goes through the /api proxy to an address where nothing listens.
    await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(
      page.getByText(/Sample data|Northwind|Preview controls|You’re signed in as/),
    ).toHaveCount(0);
    // The approved brand panel beside the page carries the product line; the page itself must not
    // show the preview's workflow content.
    await expect(page.locator("#main").getByText(/From task to reviewed code/)).toHaveCount(0);
  }
  expect(watch.external).toEqual([]);
});

test("the live sign-in page offers no method it could not read, and calls only this origin", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto("/auth/sign-in?error=cancelled");
  await expect(page.getByRole("heading", { name: "Sign in to AgentForge" })).toBeVisible();
  await expect(page.getByText("Sign-in was cancelled")).toBeVisible();
  await expect(page.getByText("Sign-in options can’t be loaded")).toBeVisible();
  await expect(page.locator(".provider-btn")).toHaveCount(0);
  await expect(page.getByText(/Sample|Preview/)).toHaveCount(0);
  expect(watch.external).toEqual([]);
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
    // The preview's own controls and its sample switch (migration plan, step 12). Each is in the
    // preview build's client code, so a leak would show here.
    "af-web-preview-sample",
    "Preview controls",
    "setSampleData",
    "resetData",
    "simulateConcurrentEdit",
    "simulateRollback",
  ];
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const n of needles) expect(text.includes(n), `${n} in ${f}`).toBe(false);
  }
});
