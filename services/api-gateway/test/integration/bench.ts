import { setup, waitFor } from "./setup";
import { launch, delivered } from "./relay-process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
function stats(samples: number[]) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((q) =>
    Number(samples[Math.ceil(q * samples.length) - 1]!.toFixed(3)),
  );
}
async function main() {
  const f = await setup();
  let stop: ReturnType<typeof launch> | undefined;
  try {
    const id = await f.create("bench-" + randomUUID());
    const who = await f.person(),
      { tenant_id } = await f.organization(who);
    const headers = { authorization: "Bearer " + who.id };
    console.log({ startup_ms: f.startup });
    for (const path of ["/healthz", "/api/v1/tenants/" + tenant_id]) {
      const samples = [];
      for (let i = -50; i < 1000; i++) {
        const start = performance.now();
        const r = await fetch(f.baseUrl + path, { headers });
        await r.arrayBuffer();
        assert.equal(r.status, 200);
        if (i >= 0) samples.push(performance.now() - start);
      }
      console.log(path.split("/")[1], stats(samples));
    }
    console.log(
      "harness RSS KiB",
      execFileSync("ps", ["-o", "rss=", "-p", String(process.pid)], { encoding: "utf8" }).trim(),
    );
    await f.first([id]);
    stop = launch();
    await waitFor(async () => (await delivered(f.relayDb, [id])) === 1);
    const start = performance.now();
    const pending: Promise<string>[] = [];
    const prefix = "rate-" + randomUUID() + "-";
    for (let i = 0; i < 1000; i++) {
      await delay(Math.max(0, start + i * 10 - performance.now()));
      const created = f.create(prefix + i);
      // The failure is reported below. Without this, it would end the process and leave the relay running.
      created.catch(() => undefined);
      pending.push(created);
    }
    const ids = await Promise.all(pending);
    const rate = (ids.length * 1000) / (performance.now() - start);
    await waitFor(async () => (await delivered(f.relayDb, ids)) === ids.length, 120000);
    const { rows } = await f.relayDb.query<{ lag: number }>(
      "SELECT (extract(epoch from published_at-occurred_at)*1000)::float8 lag FROM control.outbox_events WHERE tenant_id=ANY($1::uuid[])",
      [ids],
    );
    console.log({ rate, events: rows.length, lag_ms: stats(rows.map((r) => r.lag)) });
  } finally {
    try {
      await stop?.();
    } finally {
      await f.close();
    }
  }
}
void main();
