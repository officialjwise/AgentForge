// A connection to the database can end at any moment: the server restarts, or somebody ends it. That
// concerns the transaction that uses it and nobody else.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { PoolClient } from "pg";
import { internal } from "../../src/common/ids";
import { pool, scoped } from "../../src/db/transaction";
import { account, issuer } from "../issuer";
import { answers, started } from "./gateway";
import { cfg, parties, setup, superuser, waitFor } from "./setup";
const server = (t: TestContext) => {
  const root = pool({ db: { ...cfg.db, ...superuser } });
  t.after(() => root.end());
  return root;
};
const pidOf = async (tx: PoolClient) =>
  (await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
const cut = "SELECT pg_terminate_backend($1) AS cut";

test("a connection that ends in the middle of a transaction", async (t) => {
  const root = server(t);
  // One connection only, so the next user would get the same one again.
  const db = pool({ db: { ...cfg.db, max: 1 } });
  t.after(() => db.end());
  const next = () => scoped(db, cfg, {}, pidOf);
  await t.test("while a statement waits", async () => {
    const holder = await root.connect();
    let pid: number | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(1,1)");
      const lost = assert.rejects(
        scoped(db, cfg, {}, async (tx) => {
          pid = await pidOf(tx);
          await tx.query("SELECT pg_advisory_xact_lock(1,1)");
        }),
        { code: "dependency.unavailable" },
      );
      await waitFor(async () => {
        const waiting = "SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock'";
        return pid !== undefined && !!(await root.query(waiting, [pid])).rowCount;
      }, 5000);
      assert.deepEqual((await root.query(cut, [pid])).rows, [{ cut: true }]);
      await lost;
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    assert.notEqual(await next(), pid);
  });
  await t.test("between two statements", async () => {
    let pid: number | undefined;
    await assert.rejects(
      scoped(db, cfg, {}, async (tx) => {
        const ended = new Promise((resolve) => tx.once("end", resolve));
        pid = await pidOf(tx);
        assert.deepEqual((await root.query(cut, [pid])).rows, [{ cut: true }]);
        await ended;
        await tx.query("SELECT 1");
      }),
      { code: "dependency.unavailable" },
    );
    assert.notEqual(await next(), pid);
  });
  assert.equal(db.totalCount, 1);
  // Nobody who used it still listens to it.
  const tx = await db.connect(),
    listeners = tx.listenerCount("error");
  tx.release();
  assert.equal(listeners, 1);
});

test("one request loses its connection, and the others get their answers", async (t) => {
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp });
  t.after(() => f.close());
  const root = server(t);
  const token = await idp.access(idp.session(account(), { second: true }), "forge-cli");
  const place = async (name: string) => {
    const body = { name, slug: "org-" + randomUUID() };
    const { json } = await f.ask(token, "POST", "/api/v1/orgs", { body });
    const { id, tenant_id } = json as { id: string; tenant_id: string };
    return { projects: "/api/v1/orgs/" + id + "/projects", tenant: internal("tnt", tenant_id)! };
  };
  const alpha = await place("Alpha"),
    beta = await place("Beta");
  // Long enough for both to wait here.
  const { gateway, origin } = await started(t, idp, { TIMEOUT_MS: "5000" });
  const create = async ({ projects }: typeof alpha, key: string) => {
    const response = await fetch(origin + projects, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify({ name: "Lighthouse", slug: "lighthouse" }),
    });
    const { code } = (await response.json()) as { code?: string };
    return { status: response.status, code };
  };
  // Whoever writes to the audit trail of an organization waits for this lock.
  const held = async ({ tenant }: typeof alpha) => {
    const holder = await root.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [tenant]);
    const by = await pidOf(holder);
    return {
      async waiting() {
        let pid: number | undefined;
        await waitFor(async () => {
          const blocked = "SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))";
          pid = (await root.query<{ pid: number }>(blocked, [by])).rows[0]?.pid;
          return pid !== undefined;
        }, 5000);
        return pid!;
      },
      async over() {
        await holder.query("ROLLBACK");
        holder.release();
      },
    };
  };
  const locks = { alpha: await held(alpha), beta: await held(beta) };
  const key = randomUUID();
  let other;
  try {
    const lost = create(alpha, key);
    const pid = await locks.alpha.waiting();
    other = create(beta, randomUUID());
    await locks.beta.waiting();
    await root.query(cut, [pid]);
    assert.deepEqual(await lost, { status: 502, code: "dependency.unavailable" });
  } finally {
    await locks.alpha.over();
    await locks.beta.over();
  }
  assert.deepEqual(await other, { status: 201, code: undefined });
  assert.ok(await answers(origin + "/readyz"));
  assert.deepEqual([gateway.exitCode, gateway.signalCode], [null, null]);
  // The request that was lost did nothing, and the same one again does the work.
  const { json } = await f.ask(token, "GET", alpha.projects);
  assert.deepEqual(json.data, []);
  assert.deepEqual(await create(alpha, key), { status: 201, code: undefined });
});
