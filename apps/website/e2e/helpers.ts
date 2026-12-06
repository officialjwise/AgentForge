import type { Page } from "@playwright/test";
import { routes } from "../src/content/routes";

export const publicPaths = routes.map((r) => r.path);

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
