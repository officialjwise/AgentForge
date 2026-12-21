import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end, accessibility and gallery checks against the production build.
 * Run `pnpm build` first; the web server below serves that build on port 3201.
 * Set PLAYWRIGHT_BASE_URL to test an already running server instead.
 */
const PORT = 3201;
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // One heavy job at a time on the 8 GiB Mac (SESSION-PROTOCOL 4.8).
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
      testIgnore: /gallery\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testIgnore: /gallery\.spec\.ts/,
      testMatch: /(navigation|accessibility|responsive)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true },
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
        env: { NEXT_TELEMETRY_DISABLED: "1" },
      },
});
