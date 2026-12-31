import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { controlPlane } from "@agentforge/sdk-typescript";
import { uncounted } from "./plans";
import { cfg, fact, worker, quiet, setup, sink } from "./setup";
import { pool, withTenantTransaction } from "../../src/db/transaction";
import { append, digest, verify } from "../../src/db/audit";
import { current, migrate } from "../../src/db/migrate";
import { external, internal, uuid } from "../../src/common/ids";
import { Relay } from "../../src/outbox/relay";
import { consume } from "../../src/outbox/inbox";
import { Broker, subject, stream } from "../../src/messaging/nats";
import { enqueue, type Published } from "../../src/outbox/writer";
import { context } from "../../src/common/correlation/context";
import { replayScope } from "../../src/authz/access";
import { sha256 } from "../../src/common/crypto";
import { once } from "../../src/common/idempotency/store";
import { createTenant } from "../../src/modules/tenancy/operations";
import { insertTenant } from "../../src/modules/tenancy/tenants.service";

test("control plane with disposable dependencies", async (t) => {
  const f = await setup();
  t.after(f.close);
  const { db, relayDb } = f;
  // The relay and a consumer as their own processes run them, so their statements count as well.
  const delivery = pool(worker),
    reader = pool(cfg);
  t.after(() => Promise.all([delivery.end(), reader.end()]));
  const stored = async (tenant: string) =>
    (await relayDb.query("SELECT * FROM control.outbox_events WHERE tenant_id=$1", [tenant])).rows;
  await migrate(f.admin);
  assert.equal(await current(db), true);
  const sdk = controlPlane({ baseUrl: f.baseUrl, headers: f.headers });
  const key = randomUUID();
  const params = { header: { "Idempotency-Key": key } };
  const body = { slug: "tenant-alpha-" + key, display_name: "Synthetic" };
  const parent = "00-" + "1".repeat(32) + "-" + "2".repeat(16) + "-01";
  await t.test("HTTP conflict while a transaction holds the same replay key", async () => {
    const scope = replayScope("account", { principal: f.provisioner, op: createTenant });
    await assert.rejects(
      withTenantTransaction(db, cfg, uuid(), (tx) =>
        once(tx, scope, key, sha256("held"), cfg.retention, async () => {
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
  // Creating a tenant gives no access to it.
  const read = await sdk.GET("/api/v1/tenants/{tenant_id}", { params: { path: { tenant_id } } });
  assert.equal(read.response.status, 404);
  const other = await f.create("tenant-beta-" + key);
  await t.test("one af_app backend loses tenant context after commit and rollback", async (t) => {
    const single = uncounted(pool({ ...cfg, db: { ...cfg.db, max: 1 } }));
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
  await t.test("a person lists and reads exactly the tenants of their organizations", async () => {
    const someone = await f.person();
    const mine = controlPlane({
      baseUrl: f.baseUrl,
      headers: { authorization: "Bearer " + someone.id },
    });
    assert.deepEqual((await mine.GET("/api/v1/tenants")).data?.data, []);
    const orgs = [await f.organization(someone), await f.organization(someone)];
    const page = await mine.GET("/api/v1/tenants", { params: { query: { limit: 1 } } });
    assert.ok(page.data?.page.next_cursor);
    const next = await mine.GET("/api/v1/tenants", {
      params: { query: { limit: 1, cursor: page.data.page.next_cursor } },
    });
    assert.deepEqual(next.data?.page, { has_more: false, next_cursor: null });
    assert.deepEqual(
      [page.data.data[0]!.id, next.data?.data[0]!.id],
      orgs.map((o) => o.tenant_id),
    );
    const one = (id: string) =>
      mine.GET("/api/v1/tenants/{tenant_id}", { params: { path: { tenant_id: id } } });
    assert.deepEqual((await one(orgs[0]!.tenant_id)).data, page.data.data[0]);
    assert.equal((await one(tenant_id)).error?.code, "resource.not_found");
    // A cursor belongs to its caller.
    const stranger = await f.person();
    const stolen = await stranger.as(
      "GET",
      "/api/v1/tenants?limit=1&cursor=" + page.data.page.next_cursor,
    );
    assert.equal(stolen.code, "request.validation_failed");
  });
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
    // Every table, including ones added later, is closed to its own owner as well.
    const { rows: open } = await f.admin.query(
      `SELECT relnamespace::regnamespace||'.'||relname AS name FROM pg_class
 WHERE relnamespace=ANY('{control,platform,policy}'::regnamespace[]) AND relkind IN ('r','p')
  AND NOT (relrowsecurity AND relforcerowsecurity) ORDER BY 1`,
    );
    // Two hold what every customer may know: announcements, and the limits and switches of the platform.
    assert.deepEqual(
      open.map((r) => r.name),
      ["control.migrations", "control.notices", "control.platform_settings"],
    );
  });
  await t.test("expired keys can be reused within the same caller scope", async () => {
    const run = (value: string) =>
      withTenantTransaction(db, cfg, id, (tx) =>
        once(tx, "expiry-" + id, key, sha256(value), 0, async () => ({ value })),
      );
    assert.equal((await run("a")).replayed, false);
    assert.equal((await run("b")).body.value, "b");
  });
  // Row-level security looks at one row at a time. That a row leads to another row of the same
  // organization has to be part of the reference.
  await t.test("references between rows of an organization name the organization", async () => {
    const { rows } = await f.admin.query<{ name: string; tied: boolean | null }>(
      `SELECT c.conname AS name,
 array_position(c.conkey,a.attnum)=array_position(c.confkey,b.attnum) AS tied
 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attname='tenant_id'
 JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attname='tenant_id'
 JOIN pg_class r ON r.oid=c.confrelid AND r.relnamespace='control'::regnamespace
 WHERE c.contype='f' AND c.connamespace='control'::regnamespace ORDER BY 1`,
    );
    assert.ok(rows.length >= 18);
    // These two lead to the scope of a case, and another reference of the same row ties the case.
    assert.deepEqual(
      rows.filter((r) => !r.tied).map((r) => r.name),
      ["evidence_access_records", "evidence_export_requests"].map(
        (table) => table + "_case_id_scope_revision_fkey",
      ),
    );
  });
  await t.test("RLS without owner privileges and append-only audit", async () => {
    assert.equal((await db.query("SELECT * FROM control.tenants")).rowCount, 0);
    await withTenantTransaction(db, cfg, id, async (tx) => {
      assert.equal(
        (await tx.query("SELECT * FROM control.tenants WHERE id=$1", [other])).rowCount,
        0,
      );
      assert.deepEqual((await tx.query("SELECT id FROM control.tenants")).rows, [{ id }]);
      await append(tx, id, fact("fixture.check"));
      const rows = (await tx.query("SELECT * FROM control.audit_events ORDER BY seq")).rows;
      assert.equal(rows.length, 2);
      assert.ok(verify(rows));
      rows[0].actor_id = "tampered";
      assert.ok(!verify(rows));
    });
    // A chain that Phase 3A began in format 1 continues in format 2 and verifies as one.
    await withTenantTransaction(db, cfg, other, async (tx) => {
      const { rows: last } = await tx.query(
        "SELECT seq,entry_hash FROM control.audit_events ORDER BY seq DESC LIMIT 1",
      );
      const old = {
        tenant_id: other,
        seq: String(Number(last[0].seq) + 1),
        actor_id: "synthetic",
        action: "fixture.format_1",
        target_id: other,
        correlation_id: "test",
        occurred_at: new Date(),
        prev_hash: last[0].entry_hash,
      };
      await tx.query(
        `INSERT INTO control.audit_events
 (tenant_id,seq,actor_id,action,target_id,correlation_id,occurred_at,prev_hash,entry_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [...Object.values(old), digest(old)],
      );
      await append(tx, other, fact("fixture.format_2"));
      const rows = (await tx.query("SELECT * FROM control.audit_events ORDER BY seq")).rows;
      assert.deepEqual(
        rows.map((r) => r.format),
        [2, 1, 2],
      );
      assert.ok(verify(rows));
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
        insertTenant(tx, uuid(), { ...body, slug: "foreign-" + key }),
      ),
      { code: "42501" },
    );
  });
  await t.test("a change that was undone is not reported as saved", async () => {
    const saved = withTenantTransaction(db, cfg, id, async (tx) => {
      await tx.query("SELECT 1/0").catch(() => undefined);
      return "saved";
    });
    await assert.rejects(saved, /Nothing was committed/);
  });
  await t.test("transaction rollback and in-flight contention", async () => {
    const phantom = uuid();
    await assert.rejects(
      withTenantTransaction(db, cfg, phantom, async (tx) => {
        await insertTenant(tx, phantom, { ...body, slug: "rollback-" + key });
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
        once(tx, "test-" + id, key, sha256("same"), 60, effect),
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
    const relay = new Relay(delivery, worker, f.broker, quiet);
    await f.first([id]);
    assert.equal(await relay.step(), true);
    const waiting = await stored(id);
    assert.equal(waiting.length, 1);
    assert.ok(waiting[0].published_at);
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
      consume(reader, cfg, quiet, "fixture", scope, topic, event, async (tx) => {
        await append(tx, scope, fact("inbox.applied"));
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
  await t.test("an event nobody accepts is set aside after the last attempt", async () => {
    const lost = uuid();
    await withTenantTransaction(db, cfg, lost, async (tx) => {
      await insertTenant(tx, lost, { ...body, slug: "undeliverable-" + key });
      await enqueue(tx, lost, context({}));
    });
    // Nothing listens on this port.
    const nats = { ...worker.nats, servers: "nats://127.0.0.1:9" };
    const lines: string[] = [];
    const relay = new Relay(
      delivery,
      worker,
      new Broker({ ...worker, nats }),
      sink((line) => lines.push(line)),
    );
    for (let attempt = 1; attempt <= worker.attempts; attempt++) {
      await f.first([lost]);
      assert.equal(await relay.step(), true);
      const [row] = await stored(lost);
      assert.deepEqual(
        [row.attempts, row.last_error_code, row.published_at, row.dead_lettered_at !== null],
        [attempt, "PUBLISH_FAILED", null, attempt === worker.attempts],
      );
      assert.ok(row.available_at > new Date());
    }
    assert.equal(worker.attempts, 10);
    assert.deepEqual(relay.metrics, { published: 0, retried: 9, dead_lettered: 1, lag_ms: 0 });
    // The log names the failure and nothing of the event.
    const last = JSON.parse(lines.at(-1)!);
    assert.deepEqual(
      [last.level, last.event, last.last_error_code],
      [50, "relay.dead_lettered", "PUBLISH_FAILED"],
    );
    assert.ok(!lines.join().includes("undeliverable"));
    // The broker is back, and the event stays where an operator can look at it.
    await f.first([lost]);
    await new Relay(delivery, worker, f.broker, quiet).step();
    assert.equal((await stored(lost))[0].published_at, null);
  });
  // The subject of an event names its tenant, so this would tell one customer about another.
  await t.test("an event that does not belong to its row is never sent", async () => {
    const sent: unknown[] = [];
    const broker = { publish: async (event: unknown) => void sent.push(event) };
    const relay = new Relay(delivery, { ...worker, attempts: 1 }, broker, quiet);
    for (const prefix of ["tnt", "evt"] as const) {
      const tenant = uuid();
      await withTenantTransaction(db, cfg, tenant, async (tx) => {
        await insertTenant(tx, tenant, { ...body, slug: prefix + "-" + key });
        await enqueue(tx, tenant, context({}));
      });
      await f.beyond(
        `UPDATE control.outbox_events SET event=jsonb_set(event,ARRAY[$2],to_jsonb($3::text))
 WHERE tenant_id=$1`,
        [tenant, prefix === "tnt" ? "tenant_id" : "event_id", external(prefix)],
      );
      await f.first([tenant]);
      assert.equal(await relay.step(), true);
      const [row] = await stored(tenant);
      assert.deepEqual(
        [row.last_error_code, row.published_at, row.dead_lettered_at !== null],
        ["EVENT_INVALID", null, true],
      );
    }
    assert.deepEqual(sent, []);
  });
});
