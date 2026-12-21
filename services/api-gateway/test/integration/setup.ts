import { configuration } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { Broker } from "../../src/messaging/nats";
import { logger } from "../../src/common/logging";
import { Writable } from "node:stream";
import { createApp } from "../../src/app.module";
import { authenticator } from "../fixtures";
import { internal } from "../../src/common/ids";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
export const cfg = configuration(process.env),
  worker = configuration(process.env, "relay"),
  owner = configuration(process.env, "owner");
export const quiet = logger(
  new Writable({
    write(_chunk, _encoding, cb) {
      cb();
    },
  }),
);
export async function setup() {
  const ids: string[] = [];
  const started = performance.now();
  const app = await createApp(cfg, authenticator(process.env, ids), quiet);
  await app.listen(0, "127.0.0.1");
  const baseUrl = await app.getUrl();
  const headers = { authorization: "Bearer synthetic" };
  const ready = await fetch(baseUrl + "/readyz");
  if (!ready.ok) await app.close();
  assert.equal(ready.status, 200, await ready.text());
  const startup = performance.now() - started;
  const db = pool(cfg),
    relayDb = pool(worker),
    admin = pool(owner);
  const broker = new Broker(worker),
    monitor = new Broker(owner);
  const create = async (slug: string) => {
    const r = await app.inject({
      method: "POST",
      url: "/api/v1/tenants",
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      payload: { slug, display_name: "Synthetic" },
    });
    assert.equal(r.statusCode, 201, r.body);
    const id = internal("tnt", r.json().id)!;
    ids.push(id);
    return id;
  };
  async function close() {
    await Promise.all([
      db.end(),
      relayDb.end(),
      admin.end(),
      broker.close(),
      monitor.close(),
      app.close(),
    ]);
  }
  return {
    ids,
    baseUrl,
    headers,
    app,
    db,
    admin,
    relayDb,
    broker,
    monitor,
    create,
    close,
    startup,
  };
}
export async function waitFor(fn: () => Promise<boolean>, max = 60000) {
  const end = Date.now() + max;
  while (!(await fn())) {
    if (Date.now() > end) throw Error("Timed out waiting for relay");
    await delay(100);
  }
}
