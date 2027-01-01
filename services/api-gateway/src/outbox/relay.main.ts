// The second process of the control plane. It publishes events, delivers email, removes what has expired,
// does the administration's work in the background and tells the evidence store what each case may look
// at. None of these waits for the others.
import { setTimeout as delay } from "node:timers/promises";
import { Smtp } from "@agentforge/email";
import { workers } from "../admin/worker/workers";
import { Vault } from "../common/crypto";
import { logger } from "../common/logging";
import { configuration, delivery, evidence, operations, reason, verify } from "../config/config";
import { pool } from "../db/transaction";
import { Signs } from "../health/signs";
import { Courier } from "../mail/courier";
import { Broker } from "../messaging/nats";
import { EvidenceVault } from "../vault/client";
import { Registrations } from "../vault/registrations";
import { forget, tidy } from "./housekeeping";
import { Relay } from "./relay";
const minute = 60000,
  hour = 60 * minute;
interface Worker {
  readonly metrics: object;
  step(): Promise<boolean>;
}
async function main() {
  verify(process.env, "relay");
  const cfg = configuration(process.env, "relay"),
    post = delivery(process.env),
    store = evidence(process.env, "relay"),
    log = logger(),
    db = pool(cfg),
    broker = new Broker(cfg);
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop.abort());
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
  async function clean(some: typeof tidy, every: number) {
    while (!signal.aborted) {
      await some(db, log, () => signal.aborted);
      await pause(every);
    }
  }
  const signs = new Signs(db, "relay", log);
  // Nothing waits for it: a database that does not answer yet is asked again by everything here.
  void signs.start();
  const work = [
    run("relay", new Relay(db, cfg, broker, log)),
    clean(tidy, hour),
    clean(forget, minute),
  ];
  for (const [name, worker] of Object.entries(workers(db, cfg, operations(process.env), log)))
    work.push(run(name, worker));
  if (post) {
    const vault = new Vault(cfg.mailSecrets);
    work.push(run("mail", new Courier(db, vault, new Smtp(post.server), post.sender, log)));
  } else log.warn({ event: "mail.delivery_off" });
  const keeper = store && new EvidenceVault(store, log);
  if (keeper) {
    void keeper.start();
    const { service } = store.signer;
    work.push(run("scopes", new Registrations(db, cfg, keeper, service, log)));
  } else log.warn({ event: "evidence.store_off" });
  try {
    await Promise.all(work);
  } finally {
    await keeper?.stop();
    await signs.stop();
    await Promise.all([broker.close(), db.end()]);
  }
}
void main().catch((e) => {
  console.error(reason(e, "Relay startup failed"));
  process.exitCode = 1;
});
