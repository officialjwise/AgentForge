import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as fc from "fast-check";
import { type Pool, type PoolClient } from "pg";
import { configuration } from "../../src/config/config";
import { fixture } from "../fixtures";
import { cursor } from "../../src/common/cursor";
import { canonical, sha256 } from "../../src/common/crypto";
import { once, keyOf } from "../../src/common/idempotency/store";
import { uuid, external, internal } from "../../src/common/ids";
import { mapped } from "../../src/common/errors/problem";
import { context } from "../../src/common/correlation/context";
import { digest, verify } from "../../src/db/audit";
import { eventFor, validate, enqueue } from "../../src/outbox/writer";
import { Relay, retrySeconds } from "../../src/outbox/relay";
import { consume } from "../../src/outbox/inbox";
import { subject, environmentToken } from "../../src/messaging/nats";
import { logger } from "../../src/common/logging";
import type { Change, Effective } from "@agentforge/contracts/settings/v1";
const cfg = configuration(fixture);
const quiet = logger();
quiet.level = "silent";
test("cursor and canonical fingerprint properties", () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), (a, b) => {
      const id = uuid();
      assert.equal(internal("tnt", external("tnt", id).toUpperCase()), id);
      const c = cursor(cfg, a, 5);
      const token = c.encode(id);
      assert.equal(c.decode(token), id);
      assert.throws(() => c.decode(token + "x"));
      assert.throws(() => cursor(cfg, a + "!", 5).decode(token));
      assert.throws(() => cursor(cfg, a, 6).decode(token));
      assert.equal(canonical({ a, b: [{ b, a }] }), canonical({ b: [{ a, b }], a }));
    }),
  );
  assert.equal(internal("tnt", external("evt")), undefined);
  assert.equal(internal("tnt", "tnt_" + "0".repeat(26)), undefined);
  assert.equal(cfg.retention, 86400);
  assert.equal(cfg.attempts, 10);
  for (const length of [16, 128]) assert.equal(keyOf("k".repeat(length)), "k".repeat(length));
  for (const key of ["k".repeat(15), "k".repeat(129), "k".repeat(16) + " ", "a", 42])
    assert.throws(() => keyOf(key), /validation/);
  assert.throws(() => keyOf(undefined), /precondition.required/);
  assert.equal(mapped(new Error("SQL")).code, "internal.error");
  assert.equal(mapped({ statusCode: 413 }).code, "request.too_large");
  assert.equal(context({ "x-client-request-id": "bad" }).client_request_id, undefined);
});
test("signed cursor expires", async () => {
  const c = cursor({ ...cfg, cursorTtl: 0 }, "scope", 1);
  const token = c.encode(uuid());
  await delay(2);
  assert.throws(() => c.decode(token));
});
test("idempotency replay, conflict, lock, failed intent", async () => {
  const hash = sha256("a");
  let available = true,
    stored: unknown;
  const tx = {
    async query(sql: string, values: unknown[]) {
      if (sql.includes("try_advisory")) return { rows: [{ ok: available }] };
      if (sql.includes("SELECT request_hash")) return { rows: stored ? [stored] : [] };
      if (sql.includes("INSERT"))
        stored = { request_hash: values[2], response_body: JSON.parse(String(values[3])) };
      return { rows: [] };
    },
  } as unknown as PoolClient;
  const run = (input = hash) => once(tx, "scope", "key", input, 10, async () => ({ id: "ok" }));
  await assert.rejects(
    once(tx, "scope", "key", hash, 10, async () => {
      throw Error("intent");
    }),
    /intent/,
  );
  available = false;
  await assert.rejects(run(), /in_progress/);
  available = true;
  assert.equal((await run()).replayed, false);
  assert.equal((await run()).replayed, true);
  await assert.rejects(run(sha256("b")), /key_reused/);
});
test("per-tenant audit chain rejects reorder, deletion and mutation", () => {
  const row = {
    tenant_id: uuid(),
    seq: "1",
    actor_id: "synthetic",
    action: "created",
    target_id: uuid(),
    correlation_id: external("req"),
    occurred_at: new Date(),
    prev_hash: null,
  };
  const first = { ...row, entry_hash: digest(row) };
  const next = { ...row, seq: "2", prev_hash: first.entry_hash };
  const second = { ...next, entry_hash: digest(next) };
  assert.ok(verify([first, second]));
  assert.ok(!verify([second, first]));
  assert.ok(!verify([second]));
  assert.ok(!verify([first, { ...second, action: "changed" }]));
});
test("relay success, negative acknowledgement, dead letter and inbox", async () => {
  const tenant = uuid(),
    ctx = context({});
  const event = eventFor(tenant, ctx);
  const row = {
    event,
    id: internal("evt", event.event_id),
    tenant_id: tenant,
    attempts: 0,
    occurred_at: new Date(),
  };
  const calls: string[] = [];
  let duplicate = false,
    empty = false;
  const client = {
    release() {},
    async query(sql: string) {
      calls.push(sql);
      return {
        rows: sql.includes("SKIP LOCKED") && !empty ? [row] : [],
        rowCount: duplicate ? 0 : 1,
      };
    },
  };
  const db = { connect: async () => client } as unknown as Pool;
  await enqueue(client as unknown as PoolClient, tenant, ctx);
  let fail = true;
  const relay = new Relay(
    db,
    { ...cfg, attempts: 2 },
    {
      async publish() {
        if (fail) throw Error("no ack");
      },
    },
    quiet,
  );
  await relay.step();
  row.attempts++;
  await relay.step();
  assert.equal(relay.metrics.retried, 1);
  assert.equal(relay.metrics.dead_lettered, 1);
  assert.ok(!calls.some((s) => s.includes("SET published_at")));
  fail = false;
  await relay.step();
  assert.equal(relay.metrics.published, 1);
  empty = true;
  assert.equal(await relay.step(), false);
  assert.ok(retrySeconds(20, 300) <= 300);
  const message = { ...event, published_at: new Date().toISOString() };
  const future = { ...message, schema_version: "1.1", optional: "new" };
  assert.throws(() => validate(future));
  validate(future, true);
  assert.throws(() => validate({ ...future, schema_version: "2.0" }, true));
  assert.throws(() => validate({ ...message, data: { tenant_id: external("tnt") } }));
  let effects = 0;
  const read = (scope: string) =>
    consume(
      db,
      cfg,
      quiet,
      "synthetic",
      scope,
      subject(cfg.stage, event.tenant_id),
      message,
      async () => {
        effects++;
      },
    );
  assert.equal(await read(uuid()), "rejected");
  assert.equal(await read(tenant), "processed");
  duplicate = true;
  assert.equal(await read(tenant), "duplicate");
  assert.equal(effects, 1);
});
test("settings types preserve explicit false, unset and revisions", () => {
  type D = {
    key: "ui.sidebar.collapsed";
    type: "boolean";
    nullable: false;
    default_value: false;
    owner: "web";
    group: "ui";
    description: string;
    kind: "preference";
    scopes: ["user"];
    precedence: ["user"];
    read_permission: string;
    write_permission: string;
    approval_class: null;
    validation: string;
    effect: "immediate";
    audit_policy: string;
    lifecycle: "active";
    override: "allowed";
  };
  const revision = randomUUID();
  const change: Change<D> = {
    key: "ui.sidebar.collapsed",
    scope: "user",
    expected_revision: revision,
    reason: "preference",
    action: "set",
    value: false,
  };
  const local: Effective<D>["local"] = { state: "unset" };
  // @ts-expect-error Boolean preferences exclude string values.
  const invalid: Change<D> = { ...change, value: "false" };
  assert.equal(change.value, false);
  assert.equal(local.state, "unset");
  assert.notDeepEqual(invalid, change);
});

test("transaction retry uses a fresh transaction after serialization failure", async () => {
  const { withTenantTransaction } = await import("../../src/db/transaction.js");
  const events: string[] = [];
  const db = {
    connect: async () => ({
      async query(s: string) {
        events.push(s);
      },
      release() {
        events.push("released");
      },
    }),
  } as unknown as Pool;
  let calls = 0;
  const id = uuid();
  await withTenantTransaction(db, cfg, id, async () => {
    if (++calls === 1) throw Object.assign(Error(), { code: "40001" });
  });
  assert.equal(calls, 2);
  assert.equal(events.filter((s) => s === "ROLLBACK").length, 1);
  assert.equal(events.filter((s) => s === "COMMIT").length, 1);
  assert.equal(events.filter((s) => s === "released").length, 2);
});
test("readiness fails for pending or altered history", async () => {
  const { current } = await import("../../src/db/migrate.js");
  const db = (rows: object[]) => ({ query: async () => ({ rows }) }) as unknown as Pool;
  assert.equal(await current(db([])), false);
  await assert.rejects(
    current(db([{ name: "0001_control_schema_foundation.sql", digest: "changed" }])),
    /Incompatible/,
  );
});

test("subject environment tokens follow conventions section 4.3 and reject unknown stages", () => {
  assert.equal(environmentToken("development"), "dev");
  assert.equal(environmentToken("test"), "test");
  assert.equal(environmentToken("production"), "prod");
  assert.equal(subject("production", "tnt_x"), "af.prod.control.tnt_x.tenant.created.v1");
  assert.equal(subject("development", "*"), "af.dev.control.*.tenant.created.v1");
  assert.equal(environmentToken("staging"), "staging");
  assert.equal(
    subject("test", null, "session.revoked"),
    "af.test.control.account.session.revoked.v1",
  );
  for (const stage of ["prod", "dev", "", "Production"])
    assert.throws(() => environmentToken(stage), /unknown stage/);
});
