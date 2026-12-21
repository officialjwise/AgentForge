import { expect, type Page } from "@playwright/test";
import { AUTH_STEPS } from "../src/preview/auth-steps";
import { ENTRIES, orgHref, type EntryDef } from "../src/preview/routes";

export const ORG = "northwind";

/** The URL an entry opens, as the navigation builds it. */
export function entryUrl(e: EntryDef, org = ORG): string {
  return e.scope === "account" ? e.path : orgHref(org, e.path);
}

/** Every page entry (36 of the 37; the 37th, Sign out, is an action tested in the journeys). */
export const PAGE_ENTRIES = ENTRIES.filter((e) => e.kind === "page");

/** Detail routes reached from the lists, with fixture ids. */
export const DETAIL_PATHS = [
  "projects/new",
  "projects/inventory-sync",
  "repositories/r-inv",
  "tasks/t-142",
  "tasks/t-139",
  "conversations/c-142",
  "agents/software-engineer",
  "changes/ch-88",
  "reviews/r-51",
  "tests/tr-301",
  "environments/env-inv-staging",
  "findings/f-15",
  "investigations/inv-4",
  "investigations/inv-5",
  "evidence/ev-1001",
  "deployments/d-77",
  "members/u-kwame",
  "teams/team-platform",
  "integrations/int-linear",
  "billing/subscription/change",
  "billing/invoices/in-2026-12",
] as const;

export const AUTH_PATHS = [...AUTH_STEPS.map((s) => (s === "invitation" ? "/auth/invitation/orbit-sample" : `/auth/${s}`)), "/auth/invitation/not-a-token"];

/** Collects console problems and any request that leaves the app's own origin. */
export function watchPage(page: Page, baseURL: string) {
  const problems: string[] = [];
  const external: string[] = [];
  const origin = new URL(baseURL).origin;
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return;
    if (new URL(url).origin !== origin) external.push(url);
  });
  return { problems, external };
}

export async function setPrefs(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript((p) => localStorage.setItem("af-web-prefs", JSON.stringify(p)), prefs);
}

export async function setTheme(page: Page, theme: "dark" | "light") {
  await setPrefs(page, { "ui.theme": theme });
}

/** The page's main heading, once the client has rendered it. */
export function mainHeading(page: Page) {
  return page.getByRole("heading", { level: 1 }).first();
}

/** The preview bar's role control. */
export async function chooseRole(page: Page, label: "Owner" | "Admin" | "Member" | "Billing manager" | "Security analyst") {
  await page.getByRole("region", { name: "Preview controls" }).getByLabel("Role").selectOption({ label });
}

/** Opens the account menu from the top bar. */
export async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: /^Account:/ }).click();
  await expect(page.getByRole("menu", { name: "Account" })).toBeVisible();
}

/** Signs in through the sample identity provider from /auth/sign-in. */
export async function signInThroughProvider(page: Page) {
  await page.getByRole("button", { name: "Continue with your identity provider" }).click();
  await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
}

/** Picks an option of a segmented control by clicking its label, as a person does. */
export async function pickSegment(page: Page, legend: string, label: string) {
  const group = page.getByRole("group", { name: legend });
  await group.getByText(label, { exact: true }).click();
  await expect(group.getByRole("radio", { name: label })).toBeChecked();
}

export async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}
