// Runs programs side by side, like the three of `pnpm backend:dev`. Whichever ends first takes the
// others with it, and Ctrl+C ends them all. Says with which exit code to end: 0 if all ended because
// they were asked to.
import { spawn } from "node:child_process";

export async function together(scripts, options) {
  const children = scripts.map((script) =>
    spawn(process.execPath, [script], { stdio: "inherit", ...options }),
  );
  let asked = false,
    result = 0;
  // Each is asked once. A program that is closing down no longer catches a second signal.
  const stop = () => {
    asked = true;
    for (const c of children) if (c.exitCode === null && !c.killed) c.kill("SIGTERM");
  };
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);
  const ended = children.map(
    (child) =>
      new Promise((resolve) =>
        child.once("exit", (code, signal) => {
          if (!(asked && ["SIGINT", "SIGTERM"].includes(signal))) result ||= code ?? 1;
          stop();
          resolve();
        }),
      ),
  );
  await Promise.all(ended);
  return result;
}
