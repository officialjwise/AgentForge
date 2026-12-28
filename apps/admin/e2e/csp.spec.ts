import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ALL_STAFF_ROLES, answerStaffSession } from "./support";

/**
 * The per-request script nonce (DEC-1D-161, recorded in coordination records not yet published; src/proxy.ts, src/lib/csp.ts), checked in both builds:
 * the desktop project runs it against the fixture preview, the integrated project against `pnpm build`.
 * The other specs already run every journey under the same enforced policy and fail on a console
 * error, which is how a policy violation reports itself.
 */
const ROUTES = ["/", "/configuration", "/auth/sign-in", "/no-such-route"];

// The integrated build asks the API who is signed in. A browser logs every refused or failed
// request as an error, which these tests treat as a policy violation, so the session is answered.
// The preview never asks.
test.beforeEach(({ page }) => answerStaffSession(page, ALL_STAFF_ROLES));

const NONCE_SOURCE = /'nonce-([A-Za-z0-9+/]{22}==)'/;

function scriptSrc(csp: string): string[] {
  const directive = csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith("script-src "));
  return directive ? directive.split(/\s+/).slice(1) : [];
}

/** Records every CSP violation in the page, from before its first script runs. */
async function recordViolations(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __afViolations: string[] };
    w.__afViolations = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      w.__afViolations.push(`${e.effectiveDirective} ${e.blockedURI || "inline"}`),
    );
  });
}

const violations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __afViolations: string[] }).__afViolations);

/** React attaches its fiber to a node only when hydration has run. */
const hydrated = (page: Page) =>
  page.evaluate(() => {
    const node = document.querySelector("h1");
    return Boolean(node && Object.keys(node).some((k) => k.startsWith("__reactFiber$")));
  });

for (const path of ROUTES) {
  test(`${path}: a fresh nonce on the header and on every script`, async ({ request }) => {
    const nonces: string[] = [];
    for (let i = 0; i < 2; i++) {
      const response = await request.get(path);
      const h = response.headers();
      const csp = h["content-security-policy"] ?? "";
      const sources = scriptSrc(csp);
      expect(sources).not.toContain("'unsafe-inline'");
      expect(sources).not.toContain("'unsafe-eval'");
      expect(sources).toContain("'strict-dynamic'");
      const nonce = csp.match(NONCE_SOURCE)?.[1];
      expect(nonce, "the policy carries a nonce").toBeDefined();
      nonces.push(nonce!);

      // No shared cache may keep a response whose nonce is in its markup.
      expect(h["cache-control"]).toContain("no-store");
      expect(h["cache-control"]).not.toMatch(/public|s-maxage/);
      // The other security headers are unchanged.
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["x-robots-tag"]).toContain("noindex");
      expect(h["referrer-policy"]).toBe("no-referrer");
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");

      // Every script in the document, framework and theme script alike, has this response's nonce.
      const html = await response.text();
      const scripts = html.match(/<script\b[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag, tag).toContain(`nonce="${nonce}"`);
    }
    expect(nonces[0]).not.toBe(nonces[1]);
  });
}

test("framework scripts, the theme script and hydration run under the enforced policy", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await recordViolations(page);
  for (const path of ["/", "/configuration", "/auth/sign-in"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect.poll(() => hydrated(page)).toBe(true);
    // Only the pre-paint theme script sets this attribute.
    await expect(page.locator("html")).toHaveAttribute("data-theme-pref", /dark|light|system/);
    expect(await violations(page)).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test("scripts without this response's nonce are blocked (controlled local fixture)", async ({
  page,
}) => {
  // A local fixture only: the served document is modified in this test, never in the app.
  const wrongNonce = randomBytes(16).toString("base64");
  const fixture = [
    "<script>window.__afInline = 1</script>",
    `<script nonce="${wrongNonce}">window.__afWrongNonce = 1</script>`,
    '<script src="/__af-csp-fixture.js"></script>',
    '<img src="/__af-csp-missing.png" alt="" onerror="window.__afHandler = 1">',
  ].join("");
  await page.route("**/__af-csp-fixture.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "window.__afExternal = 1" }),
  );
  await page.route("**/__af-csp-missing.png", (route) => route.fulfill({ status: 404, body: "" }));
  await page.route(
    (url) => url.pathname === "/configuration",
    async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-length"];
      delete headers["content-encoding"];
      const body = (await response.text()).replace("</head>", `${fixture}</head>`);
      await route.fulfill({ response, headers, body });
    },
  );
  await recordViolations(page);
  await page.goto("/configuration");
  await expect(page.locator("h1").first()).toBeVisible();

  const ran = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return ["__afInline", "__afWrongNonce", "__afExternal", "__afHandler"].filter((k) => k in w);
  });
  expect(ran).toEqual([]);

  const blocked = await violations(page);
  expect(blocked.filter((v) => v.startsWith("script-src-elem")).length).toBeGreaterThanOrEqual(3);
  expect(blocked.some((v) => v.startsWith("script-src-attr"))).toBe(true);

  // The console's own scripts still ran beside the blocked ones.
  await expect.poll(() => hydrated(page)).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("data-theme-pref", /dark|light|system/);
});

test("a policy or nonce sent by the client is ignored", async ({ request }) => {
  const spoofed = randomBytes(16).toString("base64");
  const response = await request.get("/configuration", {
    headers: {
      "content-security-policy": `script-src 'nonce-${spoofed}' 'unsafe-inline'`,
      "content-security-policy-report-only": "script-src *",
      "x-nonce": spoofed,
    },
  });
  const csp = response.headers()["content-security-policy"] ?? "";
  const nonce = csp.match(NONCE_SOURCE)?.[1];
  expect(nonce).toBeDefined();
  expect(nonce).not.toBe(spoofed);
  expect(scriptSrc(csp)).not.toContain("'unsafe-inline'");
  expect(response.headers()["content-security-policy-report-only"]).toBeUndefined();
  const html = await response.text();
  expect(html).not.toContain(spoofed);
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) expect(tag).toContain(`nonce="${nonce}"`);
});

test("the not-found page runs under the policy and client navigation leaves it", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await recordViolations(page);
  const response = await page.goto("/no-such-route");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect.poll(() => hydrated(page)).toBe(true);
  // A client-side transition: the router fetches the next page's payload under the same policy.
  await page.getByRole("link", { name: "Go to the overview" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("h1").first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a redirect is not cached and its target carries a fresh nonce", async ({ request }) => {
  // The console has no redirects of its own; Next.js removes a trailing slash with one.
  const redirect = await request.get("/configuration/", { maxRedirects: 0 });
  expect([307, 308]).toContain(redirect.status());
  expect(redirect.headers()["location"]).toMatch(/\/configuration$/);
  expect(redirect.headers()["cache-control"] ?? "").not.toMatch(/public|s-maxage/);
  const target = await request.get("/configuration/");
  expect(target.status()).toBe(200);
  expect(target.headers()["content-security-policy"] ?? "").toMatch(NONCE_SOURCE);
});
