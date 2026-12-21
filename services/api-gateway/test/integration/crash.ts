import { setup, waitFor } from "./setup";
import { launch, delivered } from "./relay-process";
import { stream } from "../../src/messaging/nats";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { Published } from "../../src/outbox/writer";
async function main() {
  const f = await setup();
  let stop: ReturnType<typeof launch> | undefined;
  try {
    const prefix = "crash-" + randomUUID() + "-";
    const manager = await f.monitor.manager();
    const first = (await manager.streams.info(stream)).state.last_seq + 1;
    for (let i = 0; i < 1000; i += 4)
      await Promise.all(Array.from({ length: 4 }, (_, j) => f.create(prefix + (i + j))));
    const expected = new Set(
      (
        await f.relayDb.query<{ id: string }>(
          "SELECT event->>'event_id' id FROM control.outbox_events WHERE tenant_id=ANY($1::uuid[])",
          [f.ids],
        )
      ).rows.map((r) => r.id),
    );
    assert.equal(expected.size, 1000);
    stop = launch();
    const count = () => delivered(f.relayDb, f.ids);
    await waitFor(async () => (await count()) > 0);
    await stop("SIGKILL");
    stop = undefined;
    const before = await count();
    assert.ok(before > 0 && before < 1000);
    stop = launch();
    await waitFor(async () => (await count()) === 1000, 120000);
    const last = (await manager.streams.info(stream)).state.last_seq;
    const seen = new Set<string>();
    let duplicates = 0;
    for (let seq = first; seq <= last; seq++) {
      const msg = await manager.streams.getMessage(stream, { seq });
      assert.ok(msg);
      const id = msg.json<Published>().event_id;
      if (expected.has(id)) {
        if (seen.has(id)) duplicates++;
        seen.add(id);
      }
    }
    console.log({ before, unique: seen.size, duplicates, missing: expected.size - seen.size });
    assert.deepEqual(seen, expected);
  } finally {
    try {
      await stop?.();
    } finally {
      await f.close();
    }
  }
}
void main();
