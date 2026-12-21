import { setTimeout as delay } from "node:timers/promises";
import { pool } from "../db/transaction";
import { configuration } from "../config/config";
import { Broker } from "../messaging/nats";
import { logger } from "../common/logging";
import { Relay } from "./relay";
async function main() {
  const cfg = configuration(process.env, "relay"),
    log = logger(),
    db = pool(cfg),
    broker = new Broker(cfg);
  const relay = new Relay(db, cfg, broker, log);
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.abort());
  try {
    while (!stop.signal.aborted) {
      let count = 0;
      try {
        while (!stop.signal.aborted && count < cfg.batch && (await relay.step())) count++;
      } catch {
        log.error({ event: "relay.db_failure" });
      }
      if (count) log.info({ event: "relay.metrics", ...relay.metrics });
      if (count < cfg.batch)
        await delay(cfg.poll, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  } finally {
    await Promise.all([broker.close(), db.end()]);
  }
}
void main().catch(() => {
  console.error("Relay startup failed. Check configuration.");
  process.exitCode = 1;
});
