// Stops the real broker and the real database, one after the other, and starts them again.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { external } from "../../src/common/ids";
import { stream, subject } from "../../src/messaging/nats";
import { Relay } from "../../src/outbox/relay";
import { quiet, setup, waitFor, worker, type Setup } from "./setup";
import { start, stop } from "./stack";
const relayOf = (f: Setup) => new Relay(f.relayDb, worker, f.broker, quiet);
const outcome = async (f: Setup, tenant: string) =>
  (
    await f.relayDb.query<{ id: string; attempts: number; aside: boolean; sent: boolean }>(
      `SELECT id,attempts,dead_lettered_at IS NOT NULL AS aside,published_at IS NOT NULL AS sent
 FROM control.outbox_events WHERE tenant_id=$1`,
      [tenant],
    )
  ).rows[0]!;
// While the broker is away an event waits for its next turn, and after the last one it is set aside.
async function away(f: Setup) {
  const tenant = await f.create("offline-" + randomUUID());
  const relay = relayOf(f);
  for (let attempt = 1; attempt <= worker.attempts; attempt++) {
    await f.first([tenant]);
    await relay.step();
    const { attempts, aside, sent } = await outcome(f, tenant);
    assert.deepEqual([attempts, aside, sent], [attempt, attempt === worker.attempts, false]);
  }
  const retried = worker.attempts - 1;
  assert.deepEqual(relay.metrics, { published: 0, retried, dead_lettered: 1, lag_ms: 0 });
  return tenant;
}
// The statement of docs/operations/control-plane-operations.md.
const release = `UPDATE control.outbox_events SET dead_lettered_at=NULL,attempts=0,available_at=now()
 WHERE id=$1 AND dead_lettered_at IS NOT NULL AND published_at IS NULL RETURNING id`;
// The broker is back. The event waits until somebody has looked at it, and then goes out.
async function back(f: Setup, tenant: string) {
  const relay = relayOf(f);
  await f.first([tenant]);
  await relay.step();
  const { id, aside, sent } = await outcome(f, tenant);
  assert.deepEqual([aside, sent], [true, false]);
  await f.beyond(release, [id]);
  await f.first([tenant]);
  await waitFor(async () => {
    await relay.step();
    return (await outcome(f, tenant)).sent;
  });
  await relay.step();
  const { streams } = await f.monitor.manager();
  const about = subject(worker.stage, external("tnt", tenant));
  const { state } = await streams.info(stream, { subjects_filter: about });
  assert.deepEqual(state.subjects, { [about]: 1 });
  const message = await streams.getMessage(stream, { last_by_subj: about });
  assert.equal(message!.json<{ event_id: string }>().event_id, external("evt", id));
  // What has been sent cannot be released again.
  assert.equal((await f.relayDb.query(release, [id])).rowCount, 0);
}
// Does the end in any case. What fails there after a failure often only follows from it, so the first one counts.
async function ending(work: () => Promise<void>, end: () => unknown) {
  try {
    await work();
  } catch (first) {
    try {
      await end();
    } catch (second) {
      console.error("After the failure below:", second);
    }
    throw first;
  }
  await end();
}
async function main() {
  const f = await setup();
  const ready = async () => (await f.app.inject({ url: "/readyz" })).statusCode === 200;
  const outages = async () => {
    for (const name of ["nats", "postgres"] as const) {
      let waiting = "";
      const without = async () => {
        stop(name);
        assert.equal(await ready(), false);
        assert.equal((await f.app.inject({ url: "/healthz" })).statusCode, 200);
        if (name === "nats") waiting = await away(f);
        else {
          const r = await f.app.inject({ url: "/api/v1/tenants", headers: f.headers });
          assert.equal(r.json().code, "dependency.unavailable");
        }
      };
      await ending(without, () => start(name));
      await waitFor(ready);
      if (waiting) await back(f, waiting);
      console.log(name, "degraded and recovered");
    }
  };
  await ending(outages, () => f.close());
}
void main();
