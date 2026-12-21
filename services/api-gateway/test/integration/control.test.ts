import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { controlPlane } from "@agentforge/sdk-typescript";
import { cfg, worker, quiet, setup } from "./setup";
import { pool, withTenantTransaction } from "../../src/db/transaction";
import { verify } from "../../src/db/audit";
import { current, migrate } from "../../src/db/migrate";
import { internal, uuid } from "../../src/common/ids";
import { Relay } from "../../src/outbox/relay";
import { consume } from "../../src/outbox/inbox";
import { subject, stream } from "../../src/messaging/nats";
import { enqueue, type Published } from "../../src/outbox/writer";
import { context } from "../../src/common/correlation/context";
import { audit } from "../../src/db/audit";
import { insert } from "../../src/modules/tenancy/tenants.repository";
import { once, fingerprint } from "../../src/common/idempotency/store";

test("control plane with disposable dependencies", async (t) => {
  const f = await setup();
  t.after(f.close);
  const { db, relayDb, ids } = f;
  await migrate(f.admin);
  assert.equal(await current(db), true);
  const sdk = controlPlane({ baseUrl: f.baseUrl, headers: f.headers });
  const key = randomUUID();
  const params = { header: { "Idempotency-Key": key } };
  const body = { slug: "tenant-alpha-" + key, display_name: "Synthetic" };
  const parent = "00-" + "1".repeat(32) + "-" + "2".repeat(16) + "-01";
  await t.test("HTTP conflict while a transaction holds the same replay key", async () => {
    const scope = JSON.stringify(["platform", "fixture", "POST /api/v1/tenants"]);
    await assert.rejects(
      withTenantTransaction(db, cfg, uuid(), (tx) =>
        once(tx, scope, key, fingerprint(body), cfg.retention, async () => {
          const duplicate = await sdk.POST("/api/v1/tenants", { params, body });
          assert.equal(duplicate.response.status, 409);
          assert.equal(duplicate.error?.code, "idempotency.in_progress");
          throw Error("roll back held key");
        }),
      ),
      /roll back held key/,
    );
  });
  const create = await sdk.POST("/api/v1/tenants", {
    params,
    body,
    headers: { traceparent: parent },
  });
  assert.equal(create.response.status, 201);
  assert.ok(create.data);
  assert.ok(create.response.headers.get("traceparent"));
  assert.notEqual(create.response.headers.get("traceparent"), parent);
  const tenant_id = create.data.id;
  const id = internal("tnt", tenant_id)!;
  const replay = await sdk.POST("/api/v1/tenants", { params, body });
  assert.equal(replay.response.headers.get("Idempotent-Replayed"), "true");
  assert.deepEqual(replay.data, create.data);
  assert.equal(
    (await sdk.POST("/api/v1/tenants", { params, body: { ...body, slug: "different" } })).error
      ?.code,
    "idempotency.key_reused",
  );
  const read = () => sdk.GET("/api/v1/tenants/{tenant_id}", { params: { path: { tenant_id } } });
  assert.equal((await read()).response.status, 404);
  ids.push(id);
  assert.deepEqual((await read()).data, create.data);
  const other = await f.create("tenant-beta-" + key);
  await t.test("one af_app backend loses tenant context after commit and rollback", async (t) => {
    const single = pool({ ...cfg, db: { ...cfg.db, max: 1 } });
    t.after(() => single.end());
    const pid = (await single.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const unscoped = async () => {
      const result = await single.query(
        `SELECT pg_backend_pid() AS pid, current_user AS role, control.scope() AS scope,
         (SELECT count(*)::int FROM control.tenants) AS tenants,
         (SELECT count(*)::int FROM control.audit_events) AS audit`,
      );
      assert.deepEqual(result.rows, [{ pid, role: "af_app", scope: null, tenants: 0, audit: 0 }]);
    };
    const scoped = (tenant: string, abort = false) =>
      withTenantTransaction(single, cfg, tenant, async (tx) => {
        const rows = await tx.query("SELECT pg_backend_pid() AS pid, id FROM control.tenants");
        assert.deepEqual(rows.rows, [{ pid, id: tenant }]);
        if (abort) throw Error("abort scope");
      });
    await unscoped();
    await scoped(id);
    await unscoped();
    await assert.rejects(scoped(other, true), /abort scope/);
    await unscoped();
    await scoped(other);
    await unscoped();
  });
  const page = await sdk.GET("/api/v1/tenants", { params: { query: { limit: 1 } } });
  assert.ok(page.data?.page.next_cursor);
  const next = await sdk.GET("/api/v1/tenants", {
    params: { query: { limit: 1, cursor: page.data.page.next_cursor } },
  });
  assert.equal(next.data?.page.has_more, false);
  assert.notEqual(next.data?.data[0]?.id, page.data.data[0]?.id);
  await t.test("application role cannot bypass policies or truncate audit", async () => {
    const { rows } = await db.query(
      "SELECT current_user AS role_name,pg_get_userbyid(relowner) AS owner_name,relrowsecurity,relforcerowsecurity,rolsuper, rolbypassrls, has_table_privilege('control.audit_events','TRUNCATE') AS truncate_audit FROM pg_roles CROSS JOIN pg_class WHERE rolname=current_user AND pg_class.oid='control.tenants'::regclass",
    );
    assert.deepEqual(rows, [
      {
        role_name: "af_app",
        owner_name: "af_owner",
        relrowsecurity: true,
        relforcerowsecurity: true,
        rolsuper: false,
        rolbypassrls: false,
        truncate_audit: false,
      },
    ]);
  });
  await t.test("expired keys can be reused within the same caller scope", async () => {
    const run = (value: string) =>
      withTenantTransaction(db, cfg, id, (tx) =>
        once(tx, "expiry-" + id, key, fingerprint({ value }), 0, async () => ({ value })),
      );
    assert.equal((await run("a")).replayed, false);
    assert.equal((await run("b")).body.value, "b");
  });
  await t.test("RLS without owner privileges and append-only audit", async () => {
    assert.equal((await db.query("SELECT * FROM control.tenants")).rowCount, 0);
    await withTenantTransaction(db, cfg, id, async (tx) => {
      assert.equal(
        (await tx.query("SELECT * FROM control.tenants WHERE id=$1", [other])).rowCount,
        0,
      );
      assert.deepEqual((await tx.query("SELECT id FROM control.tenants")).rows, [{ id }]);
      await audit(tx, id, "synthetic", "test", "fixture.check");
      const rows = (await tx.query("SELECT * FROM control.audit_events ORDER BY seq")).rows;
      assert.equal(rows.length, 2);
      assert.ok(verify(rows));
      rows[0].actor_id = "tampered";
      assert.ok(!verify(rows));
    });
    for (const sql of [
      "UPDATE control.audit_events SET action='x'",
      "DELETE FROM control.audit_events",
    ]) {
      await assert.rejects(
        withTenantTransaction(db, cfg, id, (tx) => tx.query(sql)),
        { code: "42501" },
      );
    }
    await assert.rejects(
      withTenantTransaction(db, cfg, id, (tx) =>
        insert(tx, uuid(), { ...body, slug: "foreign-" + key }),
      ),
      { code: "42501" },
    );
  });
  await t.test("transaction rollback and in-flight contention", async () => {
    const phantom = uuid();
    await assert.rejects(
      withTenantTransaction(db, cfg, phantom, async (tx) => {
        await insert(tx, phantom, { ...body, slug: "rollback-" + key });
        await enqueue(tx, phantom, context({}));
        throw Error("abort");
      }),
      /abort/,
    );
    assert.equal(
      (await relayDb.query("SELECT id FROM control.outbox_events WHERE tenant_id=$1", [phantom]))
        .rowCount,
      0,
    );
    assert.equal(
      await withTenantTransaction(
        db,
        cfg,
        phantom,
        async (tx) => (await tx.query("SELECT id FROM control.tenants")).rowCount,
      ),
      0,
    );
    const run = (effect: () => Promise<string>) =>
      withTenantTransaction(db, cfg, id, (tx) =>
        once(tx, "test-" + id, key, fingerprint(body), 60, effect),
      );
    await assert.rejects(
      run(async () => {
        await assert.rejects(
          run(async () => "duplicate"),
          /idempotency.in_progress/,
        );
        throw Error("rollback");
      }),
      /rollback/,
    );
    assert.equal((await run(async () => "ok")).replayed, false);
  });
  await t.test("JetStream acknowledgement, scope checks and transactional inbox", async () => {
    const relay = new Relay(relayDb, worker, f.broker, quiet);
    for (let i = 0; i < 100 && (await relay.step()); i++) {}
    const result = await relayDb.query("SELECT * FROM control.outbox_events WHERE tenant_id=$1", [
      id,
    ]);
    assert.equal(result.rowCount, 1);
    assert.ok(result.rows[0].published_at);
    const topic = subject(cfg.stage, tenant_id);
    const msg = await (
      await f.monitor.manager()
    ).streams.getMessage(stream, { last_by_subj: topic });
    assert.ok(msg);
    const event = msg.json<Published>();
    assert.equal(msg.header.get("Nats-Msg-Id"), event.event_id);
    assert.equal(event.trace_context.traceparent, create.response.headers.get("traceparent"));
    assert.equal(event.correlation_id, create.response.headers.get("x-request-id"));
    const apply = (scope: string, fail = false) =>
      consume(db, cfg, quiet, "fixture", scope, topic, event, async (tx) => {
        await audit(tx, scope, "synthetic", "test", "inbox.applied");
        if (fail) throw Error("rollback");
      });
    assert.equal(await apply(other), "rejected");
    const checkCommitted = (expected: number) =>
      withTenantTransaction(db, cfg, id, async (tx) => {
        const result = await tx.query(
          `SELECT (SELECT count(*)::int FROM control.inbox_processed
                    WHERE consumer='fixture' AND event_id=$1) AS markers,
                  (SELECT count(*)::int FROM control.audit_events
                    WHERE action='inbox.applied') AS effects`,
          [internal("evt", event.event_id)],
        );
        assert.deepEqual(result.rows, [{ markers: expected, effects: expected }]);
      });
    await assert.rejects(apply(id, true), /rollback/);
    await checkCommitted(0);
    assert.equal(await apply(id), "processed");
    assert.equal(await apply(id), "duplicate");
    await checkCommitted(1);
  });
});
