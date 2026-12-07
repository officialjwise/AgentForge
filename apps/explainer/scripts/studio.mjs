/**
 * Remotion Studio with live CSS: rebuilds src/generated/styles.css when the film or the website
 * sources change, and serves the studio at http://localhost:3000 (or the next free port).
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browser = findBrowser();
const env = { ...process.env, ...(browser ? { REMOTION_BROWSER_EXECUTABLE: browser } : {}) };
const css = spawn(process.execPath, ["scripts/build-css.mjs", "--watch"], {
  cwd: root,
  stdio: "inherit",
});
const studio = spawn("pnpm", ["exec", "remotion", "studio", "src/index.ts"], {
  cwd: root,
  stdio: "inherit",
  env,
});
const stop = () => {
  css.kill();
  studio.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
studio.on("exit", (code) => {
  css.kill();
  process.exit(code ?? 0);
});
