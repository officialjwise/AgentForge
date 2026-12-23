import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Pool } from "pg";
export function launch() {
  const child = spawn(process.execPath, ["dist/outbox/relay.main.js"], {
    // The other suites leave messages in the queue that nobody should receive.
    env: { ...process.env, MAIL_DELIVERY: "off" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const done = once(child, "exit");
  return async (signal: NodeJS.Signals = "SIGTERM") => {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    const [status, killed] = await done;
    if (signal === "SIGKILL" ? killed !== signal : status !== 0)
      throw Error("Unexpected relay termination");
  };
}
export async function delivered(db: Pool, ids: string[]) {
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int n FROM control.outbox_events WHERE tenant_id=ANY($1::uuid[]) AND published_at IS NOT NULL",
    [ids],
  );
  return rows[0]!.n;
}
