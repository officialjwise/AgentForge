import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end, accessibility, responsive and gallery checks for the staff console.
 *
 * Two targets, never served together (8 GiB Mac, one heavy job at a time):
 * - fixture preview (default): `pnpm build:preview` first; served on 127.0.0.1:3301 from
 *   .next-preview. Port 3300 stays free for the development server.
 * - integrated (AF_E2E_TARGET=integrated): `pnpm build` first; served on 127.0.0.1:3302 from
 *   .next-integrated. Only the `integrated` project runs against it.
 *
 * Set PLAYWRIGHT_BASE_URL to test an already running server instead.
 */
const integrated = process.env.AF_E2E_TARGET === "integrated";
const PORT = integrated ? 3302 : 3301;
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL,
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    trace: "off",
    // Kept in test-results only for failed tests; the folder is local and outside Git.
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
    colorScheme: "dark",
  },
  projects: integrated
    ? [
        {
          name: "integrated",
          testMatch: /(integrated|live-.*|forwarding|csp)\.spec\.ts/,
          use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
        },
      ]
    : [
        {
          name: "desktop",
          testIgnore: /(gallery|integrated|live-.*|forwarding)\.spec\.ts/,
          use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
        },
        {
          name: "mobile",
          testMatch: /(navigation|accessibility|responsive)\.spec\.ts/,
          use: {
            ...devices["Desktop Chrome"],
            viewport: { width: 390, height: 844 },
            hasTouch: true,
            // Without this, tests that check `isMobile` would run their desktop branch here.
            isMobile: true,
          },
        },
        {
          name: "gallery",
          testMatch: /gallery\.spec\.ts/,
          use: { ...devices["Desktop Chrome"], deviceScaleFactor: 1 },
        },
      ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `pnpm exec next start --port ${PORT} --hostname 127.0.0.1`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
        env: integrated
          ? { NEXT_TELEMETRY_DISABLED: "1", AF_ADMIN_DIST_DIR: ".next-integrated" }
          : {
              NEXT_TELEMETRY_DISABLED: "1",
              AF_ADMIN_DIST_DIR: ".next-preview",
              AF_ADMIN_FIXTURE_PREVIEW: "1",
            },
      },
});
