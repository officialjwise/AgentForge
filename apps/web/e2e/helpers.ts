import type { Page } from "@playwright/test";

/** Every route of the workspace. Each must render, navigate and pass the accessibility checks. */
export const routes = [
  { path: "/", name: "Home", heading: /Welcome back/ },
  { path: "/projects", name: "Projects", heading: /^Projects$/ },
  { path: "/projects/new", name: "New project", heading: /^New project$/ },
  { path: "/members", name: "Members", heading: /^Members$/ },
  { path: "/settings", name: "Settings", heading: /^Settings$/ },
  { path: "/organization/policy", name: "Organization policy", heading: /^Organization policy$/ },
] as const;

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

export async function setTheme(page: Page, theme: "dark" | "light") {
  await page.addInitScript((t) => localStorage.setItem("af-web-prefs", JSON.stringify({ "ui.theme": t })), theme);
}
