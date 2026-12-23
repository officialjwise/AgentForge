import { expect, type Page } from "@playwright/test";
import { AUTH_STEPS } from "../src/preview/auth-steps";
import { ENTRIES, GROUPS, orgHref, type EntryDef } from "../src/preview/routes";

export const ORG = "northwind";
/** Your own organization in the sample data: empty, and the preview's entry address. */
export const OWN_ORG = "my-org";
/** The personal workspace's address once a new account creates it (`personal-<id>` in the API). */
export const PERSONAL = "personal-7k2m";

/**
 * Storage for a test about the new account: the projects in playwright.config.ts start with the
 * "Sample data" switch on; `test.use({ storageState: NEW_ACCOUNT })` starts without it.
 */
export const NEW_ACCOUNT = { cookies: [], origins: [] };

/**
 * The URL an entry opens. Settings, people, billing and account entries open the Settings dialog
 * over the current page (`?settings=`); the others are pages.
 */
export function entryUrl(e: EntryDef, org = ORG): string {
  if (e.settings !== undefined) return `/${org}?settings=${e.settings}`;
  return e.scope === "account" ? e.path : orgHref(org, e.path);
}

/** Every page entry (37 of the 38; Sign out, number 37, is an action tested in the journeys). */
export const PAGE_ENTRIES = ENTRIES.filter((e) => e.kind === "page");
/** Entries that are workspace pages (not the Settings dialog). */
export const WORK_ENTRIES = PAGE_ENTRIES.filter((e) => e.settings === undefined);
/** Entries that open the Settings dialog. */
export const SETTINGS_ENTRIES = PAGE_ENTRIES.filter((e) => e.settings !== undefined);

export function groupLabel(e: EntryDef): string {
  return GROUPS.find((g) => g.id === e.group)?.label ?? "";
}

/** Detail routes reached from the lists, with sample ids. */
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
  "artifacts",
  "plugins/directory",
  "plugins/manage",
  "plugins/actions",
  "plugins/actions/act-mail",
  "plugins/actions/act-event",
  "plugins/actions/act-tasks",
  "plugins/actions/act-reminder",
  "plugins/slack",
  "plugins/local-test-runner",
  "plugins/figma/connect",
  "repositories/r-inv/issues/new",
] as const;

/** Dialog locations behind the older detail routes, with sample ids. */
export const SETTINGS_DETAILS = [
  "people/member/u-kwame",
  "people/team/team-platform",
  "integrations/int-linear",
  "billing/plan-change",
  "billing/invoice/in-2026-12",
] as const;

export const AUTH_PATHS = [
  ...AUTH_STEPS.map((s) => (s === "invitation" ? "/auth/invitation/orbit-sample" : `/auth/${s}`)),
  "/auth/invitation/not-a-token",
];

/** Collects console problems and any request that leaves the app's own origin. */
export function watchPage(page: Page, baseURL: string) {
  const problems: string[] = [];
  const external: string[] = [];
  const origin = new URL(baseURL).origin;
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning")
      problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return;
    if (new URL(url).origin !== origin) external.push(url);
  });
  return { problems, external };
}

/** Seeds display preferences once per test, so a change made during the test survives a reload. */
export async function setPrefs(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem("af-test-prefs")) {
      localStorage.setItem("af-web-prefs", JSON.stringify(p));
      sessionStorage.setItem("af-test-prefs", "1");
    }
  }, prefs);
}

export async function setTheme(page: Page, theme: "dark" | "light") {
  await setPrefs(page, { "ui.theme": theme });
}

/** The page's main heading, once the client has rendered it. */
export function mainHeading(page: Page) {
  return page.getByRole("heading", { level: 1 }).first();
}

export function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

export function settingsDialog(page: Page) {
  return page.getByRole("dialog", { name: "Settings" });
}

/** Opens the preview controls (closed by default). */
export async function openPreviewControls(page: Page) {
  const region = page.getByRole("region", { name: "Preview controls" });
  if (!(await region.isVisible())) await page.getByRole("button", { name: /^Preview/ }).click();
  await expect(region).toBeVisible();
}

/** Picks the preview role from the preview controls. */
export async function chooseRole(
  page: Page,
  label: "Owner" | "Admin" | "Member" | "Billing manager" | "Security analyst",
) {
  await openPreviewControls(page);
  await page
    .getByRole("region", { name: "Preview controls" })
    .getByLabel("Role")
    .selectOption({ label });
}

/** Opens the account menu at the foot of the sidebar. */
export async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await expect(page.getByRole("menu", { name: "Account" })).toBeVisible();
}

/** Opens Settings through Avatar → Settings, as a person does. */
export async function openSettings(page: Page) {
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(settingsDialog(page)).toBeVisible();
}

/** Opens a primary entry directly, or another page through More. */
export async function navTo(page: Page, label: string) {
  // On a narrow screen the sidebar sits in the navigation drawer, opened from the top bar.
  const menu = page.getByRole("button", { name: "Open navigation menu" });
  const narrow = await menu.isVisible();
  if (narrow) await menu.click();
  const nav = narrow ? page.getByRole("dialog", { name: "Navigation" }) : sidebar(page);
  // Entry labels are title case ("New Task"); the sidebar writes them in sentence case ("New task").
  const direct = nav.getByRole("link", {
    name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
  });
  if (await direct.count()) {
    await direct.click();
  } else {
    await nav.getByRole("button", { name: /^More/ }).click();
    await moreLink(page, label).click();
  }
  await expect(mainHeading(page)).toBeVisible();
}

/** The More overlay, a modal dialog beside the sidebar. */
export function moreDialog(page: Page) {
  return page.getByRole("dialog", { name: "More" });
}

/** A destination in the More overlay: named by its label, described by its one-line summary. */
export function moreLink(page: Page, label: string) {
  return moreDialog(page).getByRole("link", { name: label, exact: true });
}

/** Chooses the task's project in the composer's project picker. */
export async function pickProject(page: Page, name: string) {
  await page.getByRole("button", { name: /, project$/ }).click();
  await page
    .getByRole("menu", { name: "Project" })
    .getByRole("menuitem", { name: new RegExp(`^${name}`) })
    .click();
}

/**
 * Replaces the browser's speech recognition and microphone with stand-ins, before any page script
 * runs, so the voice states can be exercised without a microphone, a speech pack or any audio.
 * `transcript` is "heard" once, shortly after recognition starts.
 */
export async function stubVoice(
  page: Page,
  opts: {
    availability?: "available" | "downloadable" | "unsupported";
    micDenied?: boolean;
    transcript?: string;
    install?: boolean;
  } = {},
) {
  await page.addInitScript((o) => {
    const w = window as unknown as Record<string, unknown>;
    delete w.webkitSpeechRecognition;
    let availability = o.availability ?? "available";
    let heard = false;
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      processLocally = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      private ended = false;
      start() {
        (window as unknown as { __afRecognitionStarts?: number }).__afRecognitionStarts =
          ((window as unknown as { __afRecognitionStarts?: number }).__afRecognitionStarts ?? 0) +
          1;
        setTimeout(() => {
          if (this.ended) return;
          if (o.transcript && !heard) {
            heard = true;
            this.onresult?.({
              resultIndex: 0,
              results: {
                length: 1,
                0: { isFinal: false, 0: { transcript: o.transcript.split(" ")[0] } },
              },
            });
            setTimeout(() => {
              if (this.ended) return;
              this.onresult?.({
                resultIndex: 0,
                results: { length: 1, 0: { isFinal: true, 0: { transcript: o.transcript } } },
              });
              if (!this.continuous) this.finish();
            }, 120);
          } else if (!this.continuous) {
            setTimeout(() => this.finish(), 400);
          }
        }, 150);
      }
      private finish() {
        if (this.ended) return;
        this.ended = true;
        this.onend?.();
      }
      stop() {
        setTimeout(() => this.finish(), 50);
      }
      abort() {
        this.ended = true;
      }
    }
    if (availability !== "unsupported") {
      Object.assign(FakeRecognition, {
        available: async () => availability,
        install: async () => {
          if (o.install === false) return false;
          availability = "available";
          return true;
        },
      });
    }
    w.SpeechRecognition = FakeRecognition;
    const media = navigator.mediaDevices as unknown as Record<string, unknown>;
    media.getUserMedia = async () => {
      if (o.micDenied) throw new DOMException("Permission denied", "NotAllowedError");
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const dest = ctx.createMediaStreamDestination();
      osc.connect(dest);
      osc.start();
      return dest.stream;
    };
  }, opts);
}

/** Signs in through a sample provider from /auth/sign-in. */
export async function signInThroughProvider(page: Page, provider = "GitHub") {
  await page.getByRole("button", { name: `Continue with ${provider}` }).click();
  await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
}

/** Picks an option of a segmented control by clicking its label, as a person does. */
export async function pickSegment(page: Page, legend: string, label: string) {
  const group = page.getByRole("group", { name: legend });
  await group.getByText(label, { exact: true }).click();
  await expect(group.getByRole("radio", { name: label })).toBeChecked();
}

export async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}
