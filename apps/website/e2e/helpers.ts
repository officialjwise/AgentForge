import { expect, type Page } from "@playwright/test";
import { routes } from "../src/content/routes";

export const publicPaths = routes.map((r) => r.path);

/**
 * Waits until the page's scripts run. The page is sent with no theme marked as chosen; the scripts
 * mark one. A click before that reaches a button that cannot act on it yet.
 */
export async function scriptsRun(page: Page) {
  const themes = page.getByRole("group", { name: "Color theme" });
  await expect(themes.getByRole("button", { pressed: true })).toHaveCount(1);
}

/** Collects console errors, page errors and any request that leaves the site's own origin. */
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
