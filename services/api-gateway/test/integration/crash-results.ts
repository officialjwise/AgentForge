import assert from "node:assert/strict";
import type { Pool } from "pg";
import { append } from "../../src/db/audit";
import { withTenantTransaction } from "../../src/db/transaction";
import { stream, type Broker } from "../../src/messaging/nats";
import { consume } from "../../src/outbox/inbox";
import type { Published } from "../../src/outbox/writer";
import { cfg, fact, quiet } from "./setup";

// Read stored messages, then deliver each to the inbox helper. This measures the
// application boundary separately from broker storage or a durable subscription.
export async function verifyRecovery(
  db: Pool,
  monitor: Broker,
  expected: Map<string, string>,
  first: number,
  last: number,
) {
  const manager = await monitor.manager();
  const seen = new Set<string>();
  let deliveries = 0,
    duplicates = 0,
    effects = 0;
  for (let seq = first; seq <= last; seq++) {
    const msg = await manager.streams.getMessage(stream, { seq });
    assert.ok(msg);
    const event = msg.json<Published>();
    const tenant = expected.get(event.event_id);
    if (!tenant) continue;
    assert.equal(msg.header.get("Nats-Msg-Id"), event.event_id);
    const result = await consume(
      db,
      cfg,
      quiet,
      "crash-fixture",
      tenant,
      msg.subject,
      event,
      async (tx) => {
        await append(tx, tenant, fact("fixture.crash_effect"));
      },
    );
    deliveries++;
    assert.equal(result, seen.has(event.event_id) ? "duplicate" : "processed");
    if (result === "duplicate") duplicates++;
    seen.add(event.event_id);
  }
  assert.deepEqual(seen, new Set(expected.keys()));
  // Each crash fixture creates exactly one event per synthetic tenant.
  assert.equal(new Set(expected.values()).size, expected.size);
  for (const tenant of expected.values()) {
    await withTenantTransaction(db, cfg, tenant, async (tx) => {
      const rows = await tx.query(
        "SELECT 1 FROM control.audit_events WHERE action='fixture.crash_effect'",
      );
      assert.equal(rows.rowCount, 1);
      effects += rows.rowCount;
    });
  }
  return {
    unique: seen.size,
    missing: expected.size - seen.size,
    deliveries,
    duplicateIds: deliveries - seen.size,
    inboxDuplicates: duplicates,
    effects,
    duplicateEffects: effects - seen.size,
  };
}
