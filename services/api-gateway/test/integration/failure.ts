import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setup, waitFor, worker, quiet } from "./setup";
import { Relay } from "../../src/outbox/relay";
import { start, stop } from "./stack";
async function main() {
  const f = await setup();
  const ready = async () => (await f.app.inject({ url: "/readyz" })).statusCode === 200;
  try {
    for (const name of ["nats", "postgres"] as const) {
      try {
        stop(name);
        assert.equal(await ready(), false);
        assert.equal((await f.app.inject({ url: "/healthz" })).statusCode, 200);
        if (name === "nats") {
          await f.create("offline-" + randomUUID());
          const relay = new Relay(f.relayDb, worker, f.broker, quiet);
          await relay.step();
          assert.equal(relay.metrics.retried, 1);
        } else {
          const r = await f.app.inject({ url: "/api/v1/tenants", headers: f.headers });
          assert.equal(r.json().code, "dependency.unavailable");
        }
      } finally {
        start(name);
      }
      await waitFor(ready);
      if (name === "nats") {
        const relay = new Relay(f.relayDb, worker, f.broker, quiet);
        await waitFor(async () => {
          await relay.step();
          return relay.metrics.published === 1;
        });
      }
      console.log(name, "degraded and recovered");
    }
  } finally {
    await f.close();
  }
}
void main();
