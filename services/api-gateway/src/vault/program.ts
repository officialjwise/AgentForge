// Runs the store's client program for one call: from a fixed path, without a shell, with an empty
// environment, one document in and a bounded answer out. When the time is over, the program and
// everything it started are ended, so a call never outlives the request that waited for it.
import { spawn } from "node:child_process";
import { largest } from "./document";
// exited and signal: the program ended by itself or was ended by somebody else. our_limit: this service
// ended it. not_started: there was no program, so nothing can have reached the store.
export type End = "exited" | "signal" | "our_limit" | "not_started";
export interface Run {
  readonly end: End;
  // Set exactly when it exited.
  readonly exit: number | null;
  readonly duration_ms: number;
  readonly output: Buffer;
  // It wrote more than an answer may have. The rest was not kept.
  readonly overflow: boolean;
}
// How long a program that has ended may leave its output open. Something it started holds it then.
const grace = 250;
const none = Buffer.alloc(0);
// Nothing runs without a process ID. A file that is missing or closed ends in an event, one that is
// damaged or not reachable by its path in an exception.
function begin(program: string, args: readonly string[]) {
  try {
    // Detached makes it the first of a group of its own, and the group is what gets ended.
    const child = spawn(program, args, {
      cwd: "/",
      // Node hands this one of its own settings to every child, unless it is named here.
      env: { NODE_V8_COVERAGE: undefined },
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    child.on("error", () => undefined);
    return child.pid === undefined ? undefined : { child, group: -child.pid };
  } catch {
    return;
  }
}
// Never rejects: whatever is wrong with the program is one of the ends above.
export function run(
  program: string,
  args: readonly string[],
  input: Uint8Array | undefined,
  limit: number,
): Promise<Run> {
  return new Promise((resolve) => {
    const begun = process.hrtime.bigint(),
      parts: Buffer[] = [];
    let bytes = 0,
      ours = false,
      done = false,
      late: NodeJS.Timeout | undefined;
    const finish = (end: End, exit: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(late);
      const overflow = bytes > largest;
      resolve({
        end: ours ? "our_limit" : end,
        exit: ours || end !== "exited" ? null : exit,
        duration_ms: Math.round(Number(process.hrtime.bigint() - begun) / 1e6),
        output: overflow ? none : Buffer.concat(parts),
        overflow,
      });
    };
    const started = begin(program, args);
    if (!started) {
      resolve({ end: "not_started", exit: null, duration_ms: 0, output: none, overflow: false });
      return;
    }
    const { child, group } = started;
    const kill = () => {
      try {
        process.kill(group, "SIGKILL");
      } catch {
        // Nothing of it is left.
      }
    };
    const timer = setTimeout(() => {
      ours = true;
      kill();
    }, limit);
    child.stdout.on("data", (part: Buffer) => {
      bytes += part.length;
      if (bytes > largest) kill();
      else parts.push(part);
    });
    // A program that ends without reading everything is judged by how it ended.
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
    child.on("exit", (code, signal) => {
      const ended = () => finish(signal ? "signal" : "exited", code);
      child.once("close", ended);
      late = setTimeout(() => {
        kill();
        child.stdout.destroy();
        ended();
      }, grace);
    });
  });
}
