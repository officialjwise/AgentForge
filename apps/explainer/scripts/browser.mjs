/**
 * Locates a Chrome Headless Shell for rendering. Prefers REMOTION_BROWSER_EXECUTABLE, then the
 * shell Playwright already installed for the website's e2e tests (no extra download). Returns
 * null to let Remotion download its pinned shell instead.
 */
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function findBrowser() {
  if (process.env.REMOTION_BROWSER_EXECUTABLE) return process.env.REMOTION_BROWSER_EXECUTABLE;
  const cache =
    process.platform === "darwin"
      ? path.join(os.homedir(), "Library/Caches/ms-playwright")
      : path.join(os.homedir(), ".cache/ms-playwright");
  if (!existsSync(cache)) return null;
  const shells = readdirSync(cache)
    .filter((d) => d.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const dir of shells) {
    for (const sub of readdirSync(path.join(cache, dir))) {
      const exe = path.join(cache, dir, sub, "chrome-headless-shell");
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}
