// What the database itself refuses about requests and votes, whatever the two processes above it do. Each
// statement here is one that a mistake in one of them could send.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool, PoolClient } from "pg";
import { uuid } from "../../src/common/ids";
import { judging } from "../../src/config/config";
import { pool, scoped, see } from "../../src/db/transaction";
import { uncounted } from "./plans";
import { requests, type Request } from "./requests";
import { cfg, superuser, waitFor, type Person } from "./setup";
import { steps, thing, type Scene } from "./steps";

test("the database refuses what neither process must do", async (t) => {
  const s = await steps({ evidence: { writable: async () => true } });
  t.after(() => s.close());
  const { f } = s,
    { run, request, vote, contents, votes } = requests(s);
  const policy = uncounted(pool(judging(process.env)));
  t.after(() => policy.end());
  const place = await s.scene(),
    far = await s.scene(),
    one = await place.member("project_maintainer"),
    two = await place.member("project_admin");
  const { tenant } = place.org;
  const no = { code: "42501" },
    over = { code: "AF007" },
    unfit = { code: "AF008" },
    // How `scoped` says that such a row is there already (23505).
    taken = { code: "resource.conflict" };
  const asApi = <T>(who: Person, work: (tx: PoolClient) => Promise<T>, at = tenant) =>
    scoped(f.db, cfg, { tenant: at, actor: who.id }, work);
  const asPolicy = <T>(work: (tx: PoolClient) => Promise<T>, at = tenant) =>
    scoped(policy, cfg, { tenant: at }, work);
  // A transaction of its own that leaves nothing behind.
  const alone = async <T>(db: Pool, isolation: string, work: (tx: PoolClient) => Promise<T>) => {
    const tx = await db.connect();
    try {
      await tx.query("BEGIN ISOLATION LEVEL " + isolation);
      return await work(tx);
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
    }
  };
  // The SQL that copies one row of a table, with some of its columns changed.
  const copying = async (table: string, change: Readonly<Record<string, string>>) => {
    const columns = await run(
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema='policy'
 AND table_name=$1 ORDER BY ordinal_position`,
      [table],
    );
    const values = columns.map(({ name }) => change[name as string] ?? (name as string));
    return `INSERT INTO policy.${table} SELECT ${values.join(",")} FROM policy.${table} WHERE id=$1`;
  };
  // One vote as the API writes it, and what is different about it.
  const row = (r: Request, who: Person, change: Record<string, unknown> = {}) => ({
    id: uuid(),
    tenant_id: tenant,
    approval_id: r.uuid,
    request_hash: r.hash,
    user_id: who.id,
    choice: "agree",
    reason: null,
    session_id: place.sessions.get(who.id),
    session_ref: who.principal.sessionRef,
    mfa_fresh: true,
    decision_id: uuid(),
    policy_version: "synthetic",
    ...change,
  });
  const add = (tx: PoolClient, table: string, given: Record<string, unknown>) =>
    tx.query(
      `INSERT INTO policy.${table} (${Object.keys(given).join(",")})
 VALUES (${Object.keys(given)
   .map((_, i) => "$" + (i + 1))
   .join(",")})`,
      Object.values(given),
    );
  const cast = (r: Request, who: Person, change?: Record<string, unknown>) =>
    asApi(who, (tx) => add(tx, "votes", row(r, who, change)));

  const stateOf = (r: Request) =>
    asPolicy(async (tx) => {
      const { rows } = await tx.query<{ state: string }>(
        "SELECT policy.state_of($1,clock_timestamp()) AS state",
        [r.uuid],
      );
      return rows[0]!.state;
    });

  await t.test("a vote of somebody else, from nowhere, or about something else", async () => {
    const r = await request(place),
      { person } = place;
    const wrong: Readonly<Record<string, readonly [Record<string, unknown>, object]>> = {
      "in somebody else's name": [{ user_id: two.id }, no],
      "in a session of somebody else": [{ session_id: place.sessions.get(two.id) }, no],
      "in no session": [{ session_id: uuid() }, no],
      "in another organization": [{ tenant_id: far.org.tenant }, unfit],
      "about a request that does not exist": [{ approval_id: uuid() }, unfit],
      "about another text": [{ request_hash: "sha256:" + "0".repeat(64) }, { code: "23503" }],
      "of no kind": [{ choice: "maybe" }, { code: "23514" }],
      "without a kind": [{ choice: null }, unfit],
      "of nobody": [{ user_id: null }, unfit],
      "that does not say whether there was a second factor": [{ mfa_fresh: null }, unfit],
      "that refuses without a reason": [{ choice: "refuse" }, { code: "23514" }],
      "that agrees with a reason": [{ reason: "Fine." }, { code: "23514" }],
      "that takes back what somebody else asked": [{ choice: "withdraw" }, unfit],
      "with a time of its own": [{ voted_at: new Date() }, no],
    };
    for (const [what, [change, code]] of Object.entries(wrong))
      await assert.rejects(cast(r, one, change), code, what);
    // Whoever asked, whatever role they have.
    for (const choice of ["agree", "refuse"])
      await assert.rejects(
        cast(r, person, { choice, reason: choice === "refuse" ? "No." : null }),
        unfit,
      );
    // A session that somebody ended is none.
    const leaving = await place.member("project_maintainer");
    await f.beyond(
      "UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='signed_out' WHERE user_id=$1",
      [leaving.id],
    );
    await assert.rejects(cast(r, leaving), no);
    // Whoever waits for a request has to see what the others did meanwhile, for a vote as well as for an end.
    const stale = { code: "25001", message: /only under read committed/ };
    await assert.rejects(
      alone(f.db, "REPEATABLE READ", async (tx) => {
        await see(tx, { tenant, actor: one.id });
        await add(tx, "votes", row(r, one));
      }),
      stale,
    );
    await assert.rejects(
      alone(policy, "REPEATABLE READ", async (tx) => {
        await see(tx, { tenant });
        await tx.query("UPDATE policy.approvals SET closed_as='outdated' WHERE id=$1", [r.uuid]);
      }),
      stale,
    );
    assert.equal(await votes(place), 0);
    await cast(r, one);
    await assert.rejects(cast(r, one), taken);
  });

  await t.test("an agreement without a second factor where the request wants one", async () => {
    const r = await request(place, {}, "production");
    await assert.rejects(cast(r, two, { mfa_fresh: false }), unfit);
    await cast(r, two, { mfa_fresh: false, choice: "refuse", reason: "No." });
  });

  await t.test("a vote after the end, whichever end it is", async () => {
    const ends: Readonly<Record<string, (r: Request) => Promise<unknown>>> = {
      refused: (r) => vote(place, two, r, "refuse"),
      withdrawn: (r) => vote(place, place.person, r, "withdraw"),
      ended: (r) =>
        f.beyond(
          `UPDATE policy.approvals SET opened_at=opened_at-interval '10 minutes',expires_at=now()
 WHERE id=$1`,
          [r.uuid],
        ),
      run_ended: (r) => close(r, "run_ended"),
      outdated: (r) => close(r, "outdated"),
      used: async (r) => {
        await vote(place, two, r, "agree");
        await close(r, "used");
      },
    };
    const close = (r: Request, as: string) =>
      asPolicy((tx) =>
        tx.query("UPDATE policy.approvals SET closed_as=$2 WHERE id=$1", [r.uuid, as]),
      );
    for (const [end, make] of Object.entries(ends)) {
      const r = await request(place);
      await make(r);
      for (const [who, choice] of [
        [one, "agree"],
        [one, "refuse"],
        [place.person, "withdraw"],
      ] as const)
        await assert.rejects(
          cast(r, who, { choice, reason: choice === "refuse" ? "No." : null }),
          over,
          end + " " + choice,
        );
      // And no end after an end.
      for (const as of ["used", "outdated", "run_ended"])
        await assert.rejects(close(r, as), over, end + " " + as);
      assert.equal(await stateOf(r), end);
    }
  });

  await t.test("a request is used only when enough people have agreed, and once", async () => {
    const r = await request(place);
    const use = () =>
      asPolicy((tx) =>
        tx.query("UPDATE policy.approvals SET closed_as='used' WHERE id=$1", [r.uuid]),
      );
    await assert.rejects(use(), over);
    await vote(place, one, r, "agree");
    await use();
    await assert.rejects(use(), over);
    assert.equal(await stateOf(r), "used");
    // Taking the end away again is an end after an end.
    await assert.rejects(
      asPolicy((tx) =>
        tx.query("UPDATE policy.approvals SET closed_as=NULL WHERE id=$1", [r.uuid]),
      ),
      over,
    );
  });

  await t.test(
    "what was used stays used, and settling the run gets a request of its own",
    async () => {
      const here = await s.scene(),
        maintainer = await here.member("project_maintainer");
      await here.rules([
        {
          id: "somebody_else",
          reason: "Somebody else looks at it first.",
          effect: "require_approval",
          when: { actions: ["run.create", "run.settle"] },
          obligations: {
            approver_role: ["project_maintainer"],
            approver_count: 1,
            separation_of_duties: true,
            approval_valid_seconds: 900,
          },
        },
      ]);
      const r = await request(here, {}, "development");
      await vote(here, maintainer, r, "agree");
      await asPolicy(
        (tx) => tx.query("UPDATE policy.approvals SET closed_as='used' WHERE id=$1", [r.uuid]),
        here.org.tenant,
      );
      const end = () =>
        run("SELECT closed_as,closed_at FROM policy.approvals WHERE id=$1", [r.uuid]);
      const before = await end();
      assert.equal(before[0]!.closed_as, "used");
      // The program says that the attempt is over. That is noted, and what was used keeps its end.
      assert.equal(await s.over(r.q), "noted");
      assert.deepEqual(await end(), before);
      const { run_id, attempt_id } = r.q;
      const settle = await request(
        here,
        { action: "run.settle", run_id, attempt_id, content: { result: "unknown" } },
        "development",
        here.owner,
      );
      assert.notEqual(settle.id, r.id);
      assert.equal(await s.look(settle.q, settle.id), "open");
      assert.deepEqual(await end(), before);
    },
  );

  await t.test("a request that nobody asked for, or that says something else", async () => {
    const r = await request(place);
    // The same request once more, with one thing changed. Without a change only its being there already is wrong.
    const open = async (change: Readonly<Record<string, string>> = {}) => {
      const sql = await copying("approvals", { id: "gen_random_uuid()", ...change });
      return asPolicy((tx) => tx.query(sql, [r.uuid]));
    };
    await assert.rejects(open(), taken);
    for (const change of [
      { asked_id: "gen_random_uuid()" },
      { asked_by: "'{}'::uuid[]" },
      { asked_by: `ARRAY['${two.id}']::uuid[]` },
      { expires_at: "expires_at+interval '1 millisecond'" },
      { tenant_id: `'${far.org.tenant}'::uuid` },
      { closed_as: "'used'", closed_at: "now()" },
    ])
      await assert.rejects(open(change), no, JSON.stringify(change));
    await assert.rejects(open({ approver_role: "'{}'::text[]" }), { code: "23514" });
    await assert.rejects(open({ approver_role: "'{auditor}'::text[]" }), { code: "23514" });
    await assert.rejects(open({ approver_count: "0" }), { code: "23514" });
    await assert.rejects(open({ hash: "shown_hash" }), { code: "23514" });
    // A record that is used up opens nothing.
    await f.beyond(
      "UPDATE policy.asked SET taken_by=coalesce(taken_by,'x'),used_at=now() WHERE id=$1::uuid",
      [(await run("SELECT asked_id FROM policy.approvals WHERE id=$1", [r.uuid]))[0]!.asked_id],
    );
    await assert.rejects(open(), no);
  });

  // Whoever writes it, also with every right on the server.
  await t.test("what the table of requests refuses by itself", async () => {
    const r = await request(place);
    const [source] = await run("SELECT decision_id,asked_id FROM policy.approvals WHERE id=$1", [
      r.uuid,
    ]);
    const written = (change: Readonly<Record<string, string>> = {}) =>
      alone(s.root, "READ COMMITTED", async (tx) => {
        const [question, decision, asked] = [thing("qst"), uuid(), uuid()].map((id) => `'${id}'`);
        // A question, a decision and a record of its own, so that nothing but the change is wrong.
        for (const [table, from, made] of [
          ["questions", r.q.question_id, { id: question! }],
          ["decisions", source!.decision_id, { id: decision! + "::uuid", question_id: question! }],
          ["asked", source!.asked_id, { id: asked! + "::uuid" }],
        ] as const)
          await tx.query(await copying(table, made), [from]);
        const sql = await copying("approvals", {
          id: "gen_random_uuid()",
          question_id: question!,
          decision_id: decision! + "::uuid",
          asked_id: asked! + "::uuid",
          ...change,
        });
        return (await tx.query(sql, [r.uuid])).rowCount;
      });
    assert.equal(await written(), 1);
    const wrong: Readonly<Record<string, readonly [Record<string, string>, string]>> = {
      "out of another decision": [{ effect: "'allow'" }, "23514"],
      "a second one for a record": [{ asked_id: "asked_id" }, "23505"],
      "a second one out of a decision": [
        { decision_id: "decision_id", question_id: "question_id" },
        "23505",
      ],
      "for longer than a day": [
        { expires_at: "opened_at+interval '1 day 1 millisecond'" },
        "23514",
      ],
      "that nobody asked for": [{ asked_by: "'{}'::uuid[]" }, "23514"],
      "with an attempt and no run": [{ run_id: "NULL" }, "23514"],
      "in a project of another organization": [{ project_id: `'${far.project}'::uuid` }, "23503"],
      "about another call than the decision": [{ call_hash: "shown_hash" }, "23503"],
    };
    for (const [what, [change, code]] of Object.entries(wrong))
      await assert.rejects(written(change), { code }, what);
  });

  await t.test("a vote waits for whoever holds the request, and sees what they did", async () => {
    const held = await s.root.connect();
    const waiting = async (r: Request, statement: string) => {
      await held.query("BEGIN");
      await see(held, { tenant });
      await held.query(statement, [r.uuid]);
      const voted = cast(r, one).then(
        () => "counted",
        (e: { code?: string }) => e.code,
      );
      await waitFor(async () => {
        const sql = "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))";
        const { rows } = await held.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
        return (await run(sql, [rows[0]!.pid])).length === 1;
      }, 1500);
      const { rows } = await held.query<{ now: Date }>("SELECT clock_timestamp() AS now");
      await held.query("COMMIT");
      return [await voted, rows[0]!.now] as const;
    };
    try {
      const ending = await request(place);
      const [late] = await waiting(
        ending,
        "UPDATE policy.approvals SET closed_as='run_ended' WHERE id=$1",
      );
      assert.equal(late, "AF007");
      // The time of a vote is when it counts, and not when somebody began to wait.
      const r = await request(place);
      const [counted, since] = await waiting(
        r,
        "SELECT 1 FROM policy.approvals WHERE id=$1 FOR UPDATE",
      );
      assert.equal(counted, "counted");
      const [vote] = await run(
        "SELECT voted_at>=$2 AS after FROM policy.votes WHERE approval_id=$1",
        [r.uuid, since],
      );
      assert.equal(vote!.after, true);
    } finally {
      held.release(true);
    }
  });

  await t.test("a request whose state nobody can tell gets no vote and no end", async () => {
    const r = await request(place);
    // As if a later migration took away what the function sees. An unknown state is not a yes.
    const blind = (role: string, work: (tx: PoolClient) => Promise<unknown>) =>
      alone(s.root, "READ COMMITTED", async (tx) => {
        await tx.query("DROP POLICY held ON policy.approvals; SET LOCAL ROLE " + role);
        await see(tx, { tenant, actor: one.id });
        await work(tx);
      });
    await assert.rejects(
      blind("af_app", (tx) => add(tx, "votes", row(r, one))),
      unfit,
    );
    const end = "UPDATE policy.approvals SET closed_as='outdated' WHERE id=$1";
    await assert.rejects(
      blind("af_policy", (tx) => tx.query(end, [r.uuid])),
      over,
    );
    assert.equal(await stateOf(r), "open");
  });

  await t.test("a list of those who asked with a gap in it lets nobody else vote", async () => {
    const r = await request(place),
      gap = "UPDATE policy.approvals SET asked_by=array_append(asked_by,NULL) WHERE id=$1";
    await f.beyond(gap, [r.uuid]);
    for (const change of [{}, { choice: "refuse", reason: "No." }, { choice: "withdraw" }])
      await assert.rejects(cast(r, one, change), unfit, JSON.stringify(change));
    await cast(r, place.person, { choice: "withdraw" });
    assert.equal(await stateOf(r), "withdrawn");
  });

  await t.test("each process has the rights that it needs and no others", async () => {
    const r = await request(place);
    const refusals: readonly (readonly [
      string,
      (sql: string) => Promise<unknown>,
      readonly string[],
    ])[] = [
      [
        "customer API",
        (sql) => asApi(one, (tx) => tx.query(sql)),
        [
          "UPDATE policy.approvals SET closed_as='used'",
          "UPDATE policy.approvals SET id=id",
          "DELETE FROM policy.approvals",
          "INSERT INTO policy.approvals (id) VALUES (gen_random_uuid())",
          "UPDATE policy.votes SET choice='agree'",
          "DELETE FROM policy.votes",
          "UPDATE policy.shown SET sealed=sealed",
          "INSERT INTO policy.shown (approval_id) VALUES (gen_random_uuid())",
          "SELECT * FROM policy.endings",
          "INSERT INTO policy.endings (run_id) VALUES ('x')",
          "SELECT program_id FROM policy.approvals",
          "SELECT asked_hash FROM policy.asked",
          "UPDATE policy.asked SET used_at=now()",
          "SELECT policy.sees_the_newest()",
          "SELECT 1 FROM policy.approvals FOR UPDATE",
        ],
      ],
      [
        "process for decisions",
        (sql) => asPolicy((tx) => tx.query(sql)),
        [
          "INSERT INTO policy.votes (id) VALUES (gen_random_uuid())",
          "UPDATE policy.votes SET choice='agree'",
          "DELETE FROM policy.votes",
          "SELECT reason FROM policy.votes",
          "SELECT sealed FROM policy.shown",
          "UPDATE policy.shown SET expires_at=now()",
          "UPDATE policy.approvals SET hash=hash",
          "UPDATE policy.approvals SET approver_count=1",
          "UPDATE policy.approvals SET expires_at=now()",
          "DELETE FROM policy.approvals",
          "UPDATE policy.endings SET run_id=run_id",
          "DELETE FROM policy.endings",
          "SELECT policy.hold_request(gen_random_uuid())",
        ],
      ],
      [
        "relay",
        (sql) => f.relayDb.query(sql),
        [
          "SELECT sealed FROM policy.shown",
          "SELECT tenant_id FROM policy.shown",
          "UPDATE policy.shown SET expires_at=now()",
          "SELECT * FROM policy.approvals",
          "SELECT * FROM policy.votes",
          "SELECT * FROM policy.asked",
          "SELECT policy.state_of(gen_random_uuid(),now())",
          "SELECT policy.hold_request(gen_random_uuid())",
        ],
      ],
    ];
    for (const [who, as, all] of refusals)
      for (const sql of all) await assert.rejects(as(sql), no, who + ": " + sql);
    // What somebody is still being asked is not deleted by anybody.
    const gone = "DELETE FROM policy.shown",
      this_one = gone + " WHERE approval_id=$1";
    assert.equal((await asApi(one, (tx) => tx.query(this_one, [r.uuid]))).rowCount, 0);
    assert.equal((await asPolicy((tx) => tx.query(this_one, [r.uuid]))).rowCount, 0);
    await f.relayDb.query(gone + " WHERE expires_at<=now()");
    await f.relayDb.query(gone);
    assert.equal(await contents(r), 1);
    // Of another organization nobody sees anything.
    for (const table of ["approvals", "votes", "shown"]) {
      const count = (tx: PoolClient) =>
        tx.query("SELECT count(*)::int AS n FROM policy." + table).then((x) => x.rows[0].n);
      assert.equal(await asApi(far.owner, count, far.org.tenant), 0, table);
      assert.equal(await asPolicy(count, far.org.tenant), 0, table);
    }
    const endings = (tx: PoolClient) =>
      tx.query("SELECT count(*)::int AS n FROM policy.endings").then((x) => x.rows[0].n);
    assert.equal(await s.over(r.q), "noted");
    assert.ok((await asPolicy(endings)) > 0);
    assert.equal(await asPolicy(endings, far.org.tenant), 0);
    // Of what others asked nobody sees anything, also in their own organization.
    const records = (tx: PoolClient) =>
      tx.query("SELECT count(id)::int AS n FROM policy.asked").then((x) => x.rows[0].n);
    assert.ok((await asApi(place.person, records)) > 0);
    assert.equal(await asApi(one, records), 0);
  });

  await t.test("the functions are for the roles that need them", async () => {
    const all = await run(
      `SELECT p.proname AS name,array_agg(DISTINCT coalesce(r.rolname::text,'PUBLIC') ORDER BY coalesce(r.rolname::text,'PUBLIC'))
  FILTER (WHERE a.grantee IS DISTINCT FROM p.proowner) AS roles,o.rolname AS owner,p.prosecdef AS definer
 FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner
 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 LEFT JOIN pg_roles r ON r.oid=a.grantee
 WHERE p.pronamespace='policy'::regnamespace AND p.prorettype<>'trigger'::regtype
 GROUP BY 1,3,4 ORDER BY 1`,
    );
    const mine = all.filter(({ name }) => name !== "hold");
    assert.deepEqual(
      mine.map(({ name, roles, owner, definer }) => [name, roles, owner, definer]),
      [
        ["hold_request", ["af_app"], "af_policy_hold", true],
        ["sees_the_newest", ["af_policy", "af_policy_hold"], "af_owner", false],
        ["state_of", ["af_app", "af_policy"], "af_policy_hold", true],
      ],
    );
    for (const { name, roles } of all) assert.ok(!roles.includes("PUBLIC"), name);
  });

  await t.test("the role that holds a request cannot change it", async () => {
    const r = await request(place);
    const holds = uncounted(
      pool({ db: { ...cfg.db, ...superuser, options: "-c role=af_policy_hold" } }),
    );
    const as = (sql: string, at = tenant) =>
      scoped(holds, cfg, { tenant: at }, (tx) => tx.query(sql, [r.uuid]));
    try {
      const hold = "SELECT id FROM policy.approvals WHERE id=$1 FOR UPDATE";
      assert.equal((await as(hold)).rowCount, 1);
      assert.equal((await as(hold, far.org.tenant)).rowCount, 0);
      for (const sql of [
        "UPDATE policy.approvals SET id=id WHERE id=$1",
        "UPDATE policy.approvals SET closed_as='used' WHERE id=$1",
        "DELETE FROM policy.approvals WHERE id=$1",
        "SELECT request FROM policy.approvals WHERE id=$1",
        "SELECT user_id FROM policy.votes WHERE approval_id=$1",
        "INSERT INTO policy.votes (approval_id) VALUES ($1)",
      ])
        await assert.rejects(as(sql), no, sql);
    } finally {
      await holds.end();
    }
  });

  // The rows themselves say in which state a request is. Everybody who asks the function has to hear exactly
  // that, whoever they are: a row that a policy hides from it would turn a refusal into an agreement.
  await t.test("everybody hears the same state, and it is the one of the rows", async () => {
    const all: Request[] = [];
    const make = async (work: (r: Request, p: Scene) => Promise<unknown>) => {
      const r = await request(place);
      await work(r, place);
      all.push(r);
    };
    await make(async () => {});
    await make((r) => vote(place, one, r, "agree"));
    await make((r) => vote(place, one, r, "refuse"));
    await make(async (r) => {
      await vote(place, one, r, "agree");
      await vote(place, one, r, "refuse");
    });
    await make(async (r) => {
      await vote(place, two, r, "agree");
      await vote(place, place.person, r, "withdraw");
    });
    await make((r) =>
      asPolicy((tx) =>
        tx.query("UPDATE policy.approvals SET closed_as='run_ended' WHERE id=$1", [r.uuid]),
      ),
    );
    const heard = new Set<string>();
    for (const r of all) {
      const [{ state: truth }] = (await run(
        `SELECT coalesce(a.closed_as,CASE
  WHEN 'refuse'=ANY(v.choices) THEN 'refused' WHEN 'withdraw'=ANY(v.choices) THEN 'withdrawn'
  WHEN 'agree'=ANY(v.choices) THEN 'agreed' ELSE 'open' END) AS state
 FROM policy.approvals a CROSS JOIN LATERAL
  (SELECT array_agg(choice) AS choices FROM policy.votes WHERE approval_id=a.id) v WHERE a.id=$1`,
        [r.uuid],
      )) as [{ state: string }];
      heard.add(truth);
      const ask = (tx: PoolClient) =>
        tx
          .query("SELECT policy.state_of($1,clock_timestamp()) AS state", [r.uuid])
          .then((x) => x.rows[0].state as string);
      for (const who of [one, two, place.person, place.owner])
        assert.equal(await asApi(who, ask), truth);
      assert.equal(await asPolicy(ask), truth);
      // From another organization there is no such request, and no state is no yes.
      assert.equal(await asApi(far.owner, ask, far.org.tenant), null);
      assert.equal(await asPolicy(ask, far.org.tenant), null);
    }
    assert.deepEqual([...heard].sort(), ["agreed", "open", "refused", "run_ended", "withdrawn"]);
  });
});
