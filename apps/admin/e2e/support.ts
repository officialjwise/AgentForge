import { expect, type Page } from "@playwright/test";
import type { RoleId } from "../src/domain/roles";

/**
 * Helpers for the fixture-preview specs. The persona is preview state in localStorage: choosing one
 * changes which synthetic principal the simulated decisions are made for, and grants nothing.
 */
export const STORAGE_KEY = "af-admin-preview";
export const PREFS_KEY = "af-admin-prefs";

export const DASHBOARD_TITLE: Record<RoleId, string> = {
  platform_owner: "Governance overview",
  super_admin: "Staff and configuration",
  infra_admin: "Fleet operations",
  security_admin: "Security posture",
  finance_admin: "Finance overview",
  ai_ops_admin: "AI operations",
  release_manager: "Release channels",
  support_agent: "Support queue",
  platform_auditor: "Audit review",
};

/** Opens the console as a persona, with optional theme and sidebar preferences, then goes to `url`. */
export async function openAs(
  page: Page,
  role: RoleId,
  url = "/",
  prefs: { theme?: "dark" | "light"; collapsed?: boolean; pool?: "dual" | "single_operator" } = {},
) {
  await page.goto("/");
  await page.waitForFunction((k) => window.localStorage.getItem(k) !== null, STORAGE_KEY);
  await page.evaluate(
    ([key, prefsKey, r, theme, collapsed, pool]) => {
      const s = JSON.parse(window.localStorage.getItem(key as string)!);
      s.personaRole = r;
      if (pool) s.pool = pool;
      window.localStorage.setItem(key as string, JSON.stringify(s));
      window.localStorage.setItem(
        prefsKey as string,
        JSON.stringify({ "ui.theme": theme ?? "dark", "ui.sidebar.collapsed": Boolean(collapsed) }),
      );
    },
    [
      STORAGE_KEY,
      PREFS_KEY,
      role,
      prefs.theme ?? null,
      prefs.collapsed ?? false,
      prefs.pool ?? null,
    ] as const,
  );
  await page.goto(url);
  await expect(page.locator("main")).toBeVisible();
}

/** Switches persona in place (same browser state), as the preview tools menu does. */
export async function switchTo(page: Page, role: RoleId, url?: string) {
  await page.evaluate(
    ([key, r]) => {
      const s = JSON.parse(window.localStorage.getItem(key)!);
      s.personaRole = r;
      window.localStorage.setItem(key, JSON.stringify(s));
    },
    [STORAGE_KEY, role] as const,
  );
  if (url) await page.goto(url);
  else await page.reload();
}

/** Completes the three-step confirmation dialog: reason, continue, step-up confirm. */
export async function confirmAction(page: Page, confirmLabel: string | RegExp, reason?: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // The reason field is "Reason", or a more specific label such as break-glass's "Emergency justification".
  if (reason !== undefined)
    await dialog.getByRole("textbox", { name: /^(Reason|Emergency justification)/ }).fill(reason);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: confirmLabel }).click();
  await expect(dialog.getByText("Step 3 of 3")).toBeVisible();
}

/** Opens the row action menu of a data grid row and chooses an item. */
export async function rowAction(page: Page, rowKey: string, item: string | RegExp) {
  await page.getByRole("button", { name: `Actions for ${rowKey}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/**
 * Records console errors, page errors and every request that leaves the console's own origin.
 * Call `assertClean()` at the end of a test.
 */
export function watch(page: Page) {
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return;
    const base = new URL(page.url() === "about:blank" ? r.url() : page.url());
    if (url.host !== base.host) foreign.push(r.url());
  });
  return {
    assertClean() {
      expect(errors, "console and page errors").toEqual([]);
      expect(foreign, "requests to another origin").toEqual([]);
    },
  };
}

/** Width of horizontal document overflow in pixels (0 when none). */
export function documentOverflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/**
 * The outermost elements that reach past the viewport's right edge and are not clipped by a
 * scrolling or hidden-overflow ancestor: the ones that widen the page. For a failure message.
 */
export function overflowCulprits(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = (el: HTMLElement) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return true;
      }
      return false;
    };
    const over = Array.from(document.body.querySelectorAll<HTMLElement>("*")).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > width + 0.5 && !clipped(el);
    });
    return over
      .filter((el) => !over.some((o) => o !== el && o.contains(el)))
      .slice(0, 5)
      .map((el) => {
        const cls = typeof el.className === "string" ? el.className.split(" ")[0] : "";
        const r = el.getBoundingClientRect();
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""} left=${Math.round(r.left)} right=${Math.round(r.right)}`;
      });
  });
}

export const REASON = "Synthetic end-to-end check with a readable reason.";

/**
 * Answers the administration API's two session reads in the browser, so a page of the integrated
 * build can be checked without a server behind it. It proves what the console draws for an answer,
 * never that the API gives it. Without `roles` nobody is signed in.
 */
export async function answerStaffSession(page: Page, roles?: readonly string[]) {
  const id = "0".repeat(26);
  const staff = { id: `stf_${id}`, name: "Test Person", email: "person@staff.example" };
  const at = "2026-12-01T10:00:00Z";
  await page.route("**/admin/v1/auth/session", (route) =>
    roles
      ? route.fulfill({
          json: {
            staff,
            csrf_token: "browser-test",
            signed_in_at: at,
            acr: "mfa",
            step_up: { acr: "mfa", window_seconds: 300, fresh_until: null },
            expires_at: at,
            idle_timeout_seconds: 900,
          },
        })
      : route.fulfill({
          status: 401,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "about:blank",
            title: "Nobody is signed in",
            status: 401,
            code: "auth.unauthenticated",
            retryable: false,
            correlation_id: "browser-test",
          }),
        }),
  );
  await page.route("**/admin/v1/me", (route) =>
    route.fulfill({
      json: {
        ...staff,
        roles: (roles ?? []).map((role) => ({
          id: `sga_${id}`,
          role,
          origin: "api",
          granted_at: at,
          expires_at: null,
        })),
        abilities: [],
        policy_version: "browser-test",
        created_at: at,
      },
    }),
  );
}

/** Every role except the Auditor, which excludes the others: together they list every panel. */
export const ALL_STAFF_ROLES = [
  "platform_owner",
  "super_administrator",
  "infrastructure_administrator",
  "security_administrator",
  "finance_administrator",
  "ai_operations_administrator",
  "release_manager",
  "customer_support_agent",
] as const;
