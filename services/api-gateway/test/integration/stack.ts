// The containers of the stack under test. Compose finds its settings in the environment, as every
// other part of the suites does.
import { execFileSync } from "node:child_process";
export const docker = (args: readonly string[], input?: Buffer) =>
  execFileSync("docker", args, {
    cwd: "../..",
    maxBuffer: 2 ** 28,
    stdio: [input ? "pipe" : "ignore", "pipe", "inherit"],
    ...(input ? { input } : {}),
  });
export const compose = (args: readonly string[], input?: Buffer) =>
  docker(
    ["compose", "-f", "infrastructure/docker/compose.dev.yaml", "--progress", "quiet", ...args],
    input,
  );
type Name = "postgres" | "nats";
export const stop = (name: Name) => compose(["stop", name]);
export const start = (name: Name) =>
  compose(["up", "-d", "--pull", "never", "--wait", "--wait-timeout", "60", name]);
