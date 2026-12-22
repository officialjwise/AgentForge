// The second process of the control plane: it publishes events, delivers email and removes what has
// expired. The three do not wait for each other.
import { setTimeout as delay } from "node:timers/promises";
import { Smtp } from "@agentforge/email";
import { Vault } from "../common/crypto";
import { logger } from "../common/logging";
import { configuration, delivery } from "../config/config";
import { pool } from "../db/transaction";
import { Courier } from "../mail/courier";
import { Broker } from "../messaging/nats";
import { tidy } from "./housekeeping";
import { Relay } from "./relay";
const hour = 3600000;
interface Worker {
  readonly metrics: object;
  step(): Promise<boolean>;
}
async function main() {
  const cfg = configuration(process.env, "relay"),
    post = delivery(process.env),
    log = logger(),
    db = pool(cfg),
    broker = new Broker(cfg);
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.abort());
  const { signal } = stop;
  const pause = (ms: number) => delay(ms, undefined, { signal }).catch(() => undefined);
  // Works while there is something to do, and looks again after a pause.
  async function run(name: string, worker: Worker) {
    while (!signal.aborted) {
      let count = 0;
      try {
        while (!signal.aborted && count < cfg.batch && (await worker.step())) count++;
      } catch {
        log.error({ event: name + ".db_failure" });
      }
      if (count) log.info({ event: name + ".metrics", ...worker.metrics });
      if (count < cfg.batch) await pause(cfg.poll);
    }
  }
  async function clean() {
    while (!signal.aborted) {
      await tidy(db, log, () => signal.aborted);
      await pause(hour);
    }
  }
  const work = [run("relay", new Relay(db, cfg, broker, log)), clean()];
  if (post) {
    const vault = new Vault(cfg.mailSecrets);
    work.push(run("mail", new Courier(db, vault, new Smtp(post.server), post.sender, log)));
  } else log.warn({ event: "mail.delivery_off" });
  try {
    await Promise.all(work);
  } finally {
    await Promise.all([broker.close(), db.end()]);
  }
}
void main().catch((e) => {
  console.error(
    e instanceof Error && /^Invalid configuration for [A-Z_]+$/.test(e.message)
      ? e.message
      : "Relay startup failed",
  );
  process.exitCode = 1;
});
