import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Pool } from "pg";
import { transaction } from "../../src/db/transaction";
export function launch(from: "dist" | "coverage/src" = "dist") {
  const { TEST_AUTH: _, ...env } = process.env;
  const child = spawn(process.execPath, [from + "/outbox/relay.main.js"], {
    // The other suites leave messages in the queue that nobody should receive.
    env: { ...env, MAIL_DELIVERY: "off" },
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
// How many events of these tenants have gone out. The test asks this and not the product, so the time
// limit of a request does not apply: a busy computer may take longer to count.
export const delivered = (db: Pool, ids: string[]) =>
  transaction(db, async (tx) => {
    await tx.query("SET LOCAL statement_timeout='60s'");
    const { rows } = await tx.query<{ n: number }>(
      "SELECT count(*)::int n FROM control.outbox_events WHERE tenant_id=ANY($1::uuid[]) AND published_at IS NOT NULL",
      [ids],
    );
    return rows[0]!.n;
  });
