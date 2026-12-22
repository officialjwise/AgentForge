import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { configuration } from "../dist/config/config.js";
const cfg = configuration(process.env);
const start = performance.now();
const child = spawn(process.execPath, ["dist/main.js"], { stdio: "ignore" });
const exit = once(child, "exit");
try {
  let ok = false;
  while (!ok && performance.now() - start < 15000) {
    await delay(50);
    if (child.exitCode !== null) throw Error("API exited");
    ok = await fetch("http://127.0.0.1:" + cfg.port + "/readyz").then(
      (r) => r.ok,
      () => false,
    );
  }
  if (!ok) throw Error("Not ready");
  console.log("Startup ms", performance.now() - start);
  await delay(1000);
  console.log(
    "Idle KiB",
    execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).trim(),
  );
} finally {
  child.kill("SIGTERM");
  const [status] = await exit;
  if (status !== 0) throw Error("Shutdown failed");
}
