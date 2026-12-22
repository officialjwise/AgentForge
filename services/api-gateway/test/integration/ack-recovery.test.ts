import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { audit } from "../../src/db/audit";
import { withTenantTransaction } from "../../src/db/transaction";
import { external } from "../../src/common/ids";
import { stream, subject } from "../../src/messaging/nats";
import { consume } from "../../src/outbox/inbox";
import { Relay } from "../../src/outbox/relay";
import type { Published } from "../../src/outbox/writer";
import { cfg, quiet, setup, worker, waitFor } from "./setup";
import { delivered } from "./relay-process";

test("crash after broker ack leaves a retryable row and one consumer effect", async (t) => {
  const f = await setup();
  t.after(f.close);
  const { relayDb, db } = f;
  // Run only on the isolated fixture, with no competing relay or backlog.
  const pending = await relayDb.query(
    "SELECT 1 FROM control.outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL LIMIT 1",
  );
  assert.equal(pending.rowCount, 0, "Drain the local fixture relay first");
  const id = await f.create("ack-" + randomUUID());
  const topic = subject(cfg.stage, external("tnt", id));
  const events = await relayDb.query<{ id: string }>(
    "SELECT event->>'event_id' id FROM control.outbox_events WHERE tenant_id=$1",
    [id],
  );
  assert.equal(events.rowCount, 1);
  const key = events.rows[0]!.id;
  const manager = await f.monitor.manager();
  const child = fork(join(__dirname, "ack-worker.js"), [key], { execArgv: [] });
  const exit = once(child, "exit");
  try {
    const [ack] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(15000) }),
      exit,
    ]);
    assert.equal(ack, key);
    assert.equal(await delivered(relayDb, [id]), 0);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exit;
  }
  assert.equal(child.signalCode, "SIGKILL");
  const before = await manager.streams.getMessage(stream, { last_by_subj: topic });
  assert.ok(before);
  assert.equal(before.header.get("Nats-Msg-Id"), key);
  const retry = new Relay(relayDb, worker, f.broker, quiet);
  await waitFor(() => retry.step(), worker.duplicateWindow * 1000);
  assert.equal(retry.metrics.published, 1);
  assert.equal(await delivered(relayDb, [id]), 1);
  const after = await manager.streams.getMessage(stream, { last_by_subj: topic });
  assert.ok(after);
  assert.ok(Number.isSafeInteger(before.seq) && before.seq > 0);
  assert.equal(after.seq, before.seq, "JetStream must suppress the republished ID");
  const deliver = (event: Published) =>
    consume(db, cfg, quiet, "ack-recovery", id, topic, event, (tx) =>
      audit(tx, id, "synthetic", event.correlation_id, "fixture.ack_recovery"),
    );
  assert.equal(await deliver(before.json<Published>()), "processed");
  assert.equal(await deliver(after.json<Published>()), "duplicate");
  await withTenantTransaction(db, cfg, id, async (tx) => {
    const effects = await tx.query(
      "SELECT 1 FROM control.audit_events WHERE tenant_id=$1 AND action='fixture.ack_recovery'",
      [id],
    );
    assert.equal(effects.rowCount, 1);
  });
  t.diagnostic(
    "Two acknowledged publishes, one stream sequence, two deliveries, one committed effect",
  );
});
