import { defineConfig, devices } from "@playwright/test";

/**
 * Browser checks against production builds, never against the dev server.
 *
 * - Preview target (default): `pnpm build:preview`, served from .next-preview on port 3201. Runs the
 *   desktop, mobile and gallery projects over the fixture preview.
 * - Integrated target (AF_E2E_TARGET=integrated): `pnpm build:integrated`, served from
 *   .next-integrated on port 3202. Runs the isolation project, which proves the preview is absent.
 *
 * Separate output folders keep both builds from touching a running `next dev` (.next).
 * Set PLAYWRIGHT_BASE_URL to test an already running server instead.
 */
const integrated = process.env.AF_E2E_TARGET === "integrated";
const PORT = integrated ? 3202 : 3201;
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${PORT}`;
const ONLY_SPECIAL = /(gallery|isolation)\.spec\.ts/;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Modest concurrency on the 8 GiB Mac (SESSION-PROTOCOL 4.8).
  workers: 2,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL,
    // Fail fast: Playwright has no default action timeout, so a wrong locator would otherwise wait for the whole test.
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    trace: "off",
    reducedMotion: "reduce",
    colorScheme: "dark",
  },
  projects: [
    {
      name: "desktop",
      testIgnore: ONLY_SPECIAL,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testMatch: /navigation\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: false },
    },
    {
      name: "gallery",
      testMatch: /gallery\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], deviceScaleFactor: 1 },
    },
    {
      name: "isolation",
      testMatch: /isolation\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: integrated ? "pnpm start:integrated" : "pnpm start:preview",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
        env: { NEXT_TELEMETRY_DISABLED: "1" },
      },
});
