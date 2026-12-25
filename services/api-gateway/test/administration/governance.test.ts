// Who may decide what, and what a decision needs before it counts. Real database, real rules; the
// people are synthetic.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import matrix from "@agentforge/contracts/authz/platform-matrix.v1.json";
import { governing } from "../../src/admin/authz/desk";
import type { Role } from "../../src/admin/authz/engine";
import { external, internal } from "../../src/common/ids";
import { waitFor } from "../integration/setup";
import { bureau, type Bureau, type Colleague, type Options } from "./staff";
const reason = "Agreed in the weekly review of access";
const day = 86400000;
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  t.after(() => f.close());
  return f;
}
const grants = (who: Colleague) => `/admin/v1/staff/${who.wire}/grants`;
const about = (id: string, verb: "approve" | "reject" | "cancel") =>
  `/admin/v1/approvals/${id}/${verb}`;
// Asks for a role for somebody. Finance needs an approval and nothing else.
async function requested(
  f: Bureau,
  by: Colleague,
  who: Colleague,
  role: Role = "finance_administrator",
) {
  const asked = await by.as("POST", grants(who), { body: { role, reason } });
  assert.equal(asked.status, 200, JSON.stringify(asked.json));
  assert.equal(asked.json.outcome, "proposed");
  assert.equal(asked.json.target.id, who.wire);
  return asked.json.approval_id as string;
}
const rolesOf = async (f: Bureau, who: Colleague) =>
  (
    await f.root.query<{ role: Role }>(
      "SELECT role FROM platform.role_grants WHERE user_id=$1 AND revoked_at IS NULL ORDER BY role",
      [who.id],
    )
  ).rows.map((r) => r.role);

test("a role takes two people, and both stand in the trail, the grant and the messages", async (t) => {
  const f = await office(t);
  const owner = await f.colleague(["platform_owner"], "Petra Owner"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    fiona = await f.colleague([], "Fiona Finance");
  const before = await f.last();
  const id = await requested(f, chief, fiona);
  assert.deepEqual(await rolesOf(f, fiona), [], "A request gives nothing");
  // The owner hears of it, sees it and can decide. Whoever asked can only take it back.
  const [mail] = await f.mails(owner.email, "approval.requested");
  assert.equal(mail!.values.requested_by, "Sam Super");
  assert.equal(mail!.values.link, "http://127.0.0.1:3302/approvals/" + id);
  const seen = await owner.as("GET", "/admin/v1/approvals/" + id);
  assert.deepEqual(seen.json.can, ["approve", "reject"]);
  assert.deepEqual(seen.json.changes, [{ field: "role", from: null, to: "Finance Administrator" }]);
  assert.equal(seen.json.class, "B");
  assert.deepEqual((await chief.as("GET", "/admin/v1/approvals/" + id)).json.can, ["cancel"]);
  assert.equal((await fiona.as("GET", "/admin/v1/approvals/" + id)).code, "auth.forbidden");
  const done = await owner.as("POST", about(id, "approve"), { body: { comment: "Seen it" } });
  assert.equal(done.json.state, "executed");
  assert.equal(done.json.decided_by.staff_id, owner.wire);
  assert.deepEqual(await rolesOf(f, fiona), ["finance_administrator"]);
  const [grant] = await f.beyond("SELECT * FROM platform.role_grants WHERE user_id=$1", [fiona.id]);
  assert.deepEqual(
    [grant!.origin, grant!.granted_by, grant!.approved_by],
    ["api", chief.id, owner.id],
  );
  const entries = (await f.trail(before)).filter((e) => e.authority === id);
  assert.deepEqual(
    entries.map((e) => [e.action, e.class, e.outcome, e.role, e.actor_id]),
    [
      ["staff.appoint", "B", "proposed", "super_administrator", chief.wire],
      ["staff.appoint", "B", "approved", "platform_owner", owner.wire],
    ],
  );
  assert.equal(entries[1]!.details.requested_by, chief.wire);
  assert.equal((await f.mails(chief.email, "approval.approved")).length, 1);
  const [told] = await f.mails(fiona.email, "staff.role_changed");
  assert.deepEqual(
    [told!.values.former_role, told!.values.role],
    ["None", "Finance Administrator"],
  );
  // A decision that was made is final, and there is no second one.
  for (const verb of ["approve", "cancel"] as const) {
    const again = await (verb === "approve" ? owner : chief).as("POST", about(id, verb), {
      body: {},
    });
    assert.equal(again.code, "resource.conflict");
    assert.equal(again.json.reason, "already_decided");
  }
});

test("nobody decides about their own request or gets something from their own decision", async (t) => {
  const f = await office(t);
  // Both roles: they may ask and they may approve, only never both about the same thing.
  const both = await f.colleague(["platform_owner", "super_administrator"], "Olu Both"),
    other = await f.colleague(["platform_owner"], "Otto Owner"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    fiona = await f.colleague();
  const id = await requested(f, both, fiona);
  for (const verb of ["approve", "reject"] as const) {
    const body = verb === "reject" ? { reason } : {};
    const own = await both.as("POST", about(id, verb), { body });
    assert.equal(own.code, "policy.separation_of_duties");
    assert.equal(own.json.reason, "own_request");
  }
  const denied = (await f.trail()).filter((e) => e.authority === id && e.outcome === "denied");
  assert.deepEqual(
    denied.map((e) => e.code),
    ["own_request", "own_request"],
  );
  // The database says the same, whatever the application does.
  await assert.rejects(
    f.root.query(
      `UPDATE platform.approvals SET state='executed',decided_by=requested_by,decided_at=now(),
 executed_at=now(),closed_at=now() WHERE requested_by=$1`,
      [both.id],
    ),
    { code: "23514" },
  );
  // Not for oneself, and not through somebody else's request.
  const self = await both.as("POST", grants(both), {
    body: { role: "infrastructure_administrator", reason },
  });
  assert.equal(self.code, "policy.self_elevation");
  const gift = await chief.as("POST", grants(other), {
    body: { role: "infrastructure_administrator", reason },
  });
  const beneficiary = await other.as("POST", about(gift.json.approval_id, "approve"), { body: {} });
  assert.equal(beneficiary.code, "policy.self_elevation");
  assert.deepEqual(
    (await other.as("GET", "/admin/v1/approvals/" + gift.json.approval_id)).json.can,
    [],
  );
  assert.equal(
    (await both.as("POST", about(gift.json.approval_id, "approve"), { body: {} })).json.state,
    "executed",
  );
  for (const [column, person] of [
    ["granted_by", other.id],
    ["approved_by", other.id],
  ])
    await assert.rejects(
      f.root.query(
        `INSERT INTO platform.role_grants (id,user_id,role,origin,granted_by,approved_by,approval_id,reason,
 granted_at) SELECT $1,user_id,'release_manager','api',${column === "granted_by" ? "$2" : "granted_by"},
 ${column === "approved_by" ? "$2" : "approved_by"},approval_id,reason,now()
 FROM platform.role_grants WHERE user_id=$2 AND origin='api'`,
        [randomUUID(), person],
      ),
      { code: "23514" },
    );
});

test("no record can say that somebody decided alone, except in the mode made for it", async (t) => {
  const f = await office(t);
  const [asker, other, third] = [await f.colleague(), await f.colleague(), await f.colleague()];
  const c = await f.root.connect();
  const kept: string[] = [];
  try {
    await c.query("BEGIN");
    for (const mode of ["dual", "single_operator"])
      for (const of of ["routine", "A", "B", "C"])
        for (const state of ["approved", "executed", "rejected", "cancelled", "expired"])
          for (const decider of [asker, other])
            for (const subject of [undefined, asker, other, third]) {
              await c.query("SAVEPOINT before");
              const refused = await c
                .query(
                  `INSERT INTO platform.approvals (id,kind,action,class,mode,state,parameters,parameters_digest,
 target_type,target,target_state,subject_id,reason,requested_by,requested_role,requested_at,expires_at,
 decided_by,decided_role,decided_at,closed_at,executed_at,correlation_id)
 VALUES ($1,'staff.grant','staff.appoint',$2,$3,$4,'{}',sha256(''),'staff','stf_x','{}',$5,$6,$7,'platform_owner',
 now(),now()+interval '1 day',$8,'platform_owner',now(),CASE WHEN $4='approved' THEN NULL ELSE now() END,
 CASE WHEN $4='executed' THEN now() END,'req_x')`,
                  [randomUUID(), of, mode, state, subject?.id, reason, asker.id, decider.id],
                )
                .then(
                  () => undefined,
                  (e: { code?: string }) => e.code,
                );
              await c.query("ROLLBACK TO before");
              const own = decider === asker && !["rejected", "cancelled"].includes(state);
              const allowed =
                (!own || mode === "single_operator") &&
                (mode === "dual" || of === "B") &&
                subject !== asker &&
                subject !== decider;
              const about = [mode, of, state, own ? "alone" : "with somebody"].join(" ");
              assert.equal(refused, allowed ? undefined : "23514", about);
              if (allowed) kept.push(about);
            }
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
  // Two people about anything, and one person about class B in the recorded mode.
  assert.ok(kept.includes("dual C executed with somebody"));
  assert.ok(kept.includes("single_operator B executed alone"));
});
test("of two people who decide at the same moment, one does", async (t) => {
  const f = await office(t);
  const one = await f.colleague(["platform_owner"]),
    two = await f.colleague(["platform_owner"]),
    chief = await f.colleague(["super_administrator"]);
  for (const verbs of [
    ["approve", "approve"],
    ["approve", "reject"],
  ] as const) {
    const who = await f.colleague();
    const id = await requested(f, chief, who);
    const answers = await Promise.all(
      [one, two].map((p, i) =>
        p.as("POST", about(id, verbs[i]!), { body: verbs[i] === "reject" ? { reason } : {} }),
      ),
    );
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
    const { rows } = await f.root.query(
      "SELECT count(*)::int AS n FROM platform.role_grants WHERE user_id=$1",
      [who.id],
    );
    const approved = answers.some((a) => a.json.state === "executed");
    assert.equal(rows[0].n, approved ? 1 : 0);
  }
  // The same request made twice at once is one request.
  const who = await f.colleague();
  const twice = await Promise.all(
    [chief, chief].map((c) =>
      c.as("POST", grants(who), { body: { role: "finance_administrator", reason } }),
    ),
  );
  assert.deepEqual(twice.map((a) => a.status).sort(), [200, 409]);
  assert.equal(twice.find((a) => a.status === 409)!.json.reason, "already_requested");
});

test("whoever may not decide waits for nobody, and what counts is what somebody may do at the end", async (t) => {
  const f = await office(t);
  const chief = await f.colleague(["super_administrator"], "Sam Super"),
    kofi = await f.colleague([], "Kofi New"),
    fiona = await f.colleague([], "Fiona Finance");
  await f.colleague(["platform_owner"], "Petra Owner");
  const ask = (who: Colleague) =>
    who.as("POST", grants(fiona), { body: { role: "finance_administrator", reason } });
  const before = await f.last();
  // The decision of somebody else is being written at this moment.
  const other = await f.root.connect();
  try {
    await other.query("BEGIN");
    await other.query(governing);
    const { rows } = await other.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    assert.equal((await ask(kofi)).code, "auth.forbidden");
    const waits = ask(chief);
    await waitFor(async () => {
      const waiting = "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))";
      return !!(await f.root.query(waiting, [rows[0]!.pid])).rowCount;
    }, 5000);
    // It takes the role from the one who waits, who was allowed to ask when they began.
    await other.query(
      "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of a test' WHERE user_id=$1",
      [chief.id],
    );
    await other.query("COMMIT");
    assert.equal((await waits).code, "auth.forbidden");
  } finally {
    // A test that failed must not leave its lock behind.
    other.release(true);
  }
  const entries = (await f.trail(before)).filter((e) => e.action === "staff.appoint");
  assert.deepEqual(
    entries.map((e) => [e.actor_id, e.outcome]),
    [
      [kofi.wire, "denied"],
      [chief.wire, "denied"],
    ],
  );
  assert.deepEqual(await rolesOf(f, fiona), []);
});

test("the same is not asked for twice, also when the server names what it is about", async (t) => {
  const f = await office(t);
  const colleagues = (role: Role) => Promise.all([f.colleague([role]), f.colleague([role])]);
  const [owner] = await colleagues("platform_owner"),
    [chief, deputy] = await colleagues("super_administrator"),
    [pavel, paula] = await colleagues("platform_auditor"),
    [sunny, sven] = await colleagues("customer_support_agent");
  const someone = () => randomUUID() + "@staff.example.test";
  const last_sequence = await f.last();
  const cases: [Colleague, Colleague, Colleague, string, object, object][] = [
    [
      chief,
      deputy,
      owner,
      "/admin/v1/staff/invitations",
      { email: someone(), name: "Ama Mensah", role: "finance_administrator" },
      { email: someone() },
    ],
    [
      pavel,
      paula,
      owner,
      "/admin/v1/audit/exports",
      { first_sequence: 1, last_sequence, with_reasons: false },
      { with_reasons: true },
    ],
    [
      sunny,
      sven,
      chief,
      "/admin/v1/notices",
      // A request of an earlier run may still be open.
      { kind: "announcement", title: "Database work", message: "On Sunday: " + randomUUID() },
      { title: "Network work" },
    ],
  ];
  for (const [first, second, decider, url, body, other] of cases) {
    const asked = await first.as("POST", url, { body: { ...body, reason } });
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    // Neither who asks nor why makes it something else.
    const more = "Somebody else would like this as well";
    const twice = await second.as("POST", url, { body: { ...body, reason: more } });
    assert.deepEqual([twice.status, twice.json.reason], [409, "already_requested"], url);
    const different = await first.as("POST", url, { body: { ...body, ...other, reason } });
    assert.equal(different.json.outcome, "proposed", url);
    // Once it is decided, it can be asked for again.
    const no = await decider.as("POST", about(asked.json.approval_id, "reject"), {
      body: { reason },
    });
    assert.equal(no.json.state, "rejected", JSON.stringify(no.json));
    const again = await second.as("POST", url, { body: { ...body, reason } });
    assert.equal(again.json.outcome, "proposed", url);
  }
});

test("the tables ask for the approval of a role as well, whatever the code thinks", async (t) => {
  const f = await office(t);
  const [asker, decider, person, other] = await Promise.all([1, 2, 3, 4].map(() => f.colleague()));
  type Decision = { kind?: string; of?: string; state?: string; role?: string; about?: string };
  // A decision and the role that rests on it, written as the administration writes them. Others may
  // have been decided before.
  const tried = async (
    last: Decision = {},
    grant: { role?: Role; by?: string; agreed?: string; times?: number } = {},
    before: readonly Decision[] = [],
  ) => {
    const { role = "release_manager", by = asker!.id, agreed = decider!.id, times = 1 } = grant;
    const db = await f.db.connect();
    const decide = async (decision: Decision) => {
      const approval = randomUUID(),
        state = decision.state ?? "approved",
        decided = state === "approved" || state === "executed";
      await db.query(
        `INSERT INTO platform.approvals (id,kind,action,class,state,parameters,parameters_digest,target_type,
 target,target_state,subject_id,reason,requested_by,requested_role,requested_at,expires_at,decided_by,
 decided_role,decided_at,closed_at,executed_at,correlation_id)
 VALUES ($1,$2,'staff.appoint',$3,$4,$5,sha256(''),'staff','stf_x','{}',$6,$7,$8,'super_administrator',now(),
 now()+interval '1 day',$9,'platform_owner',$10,$11,$11,'req_x')`,
        [
          approval,
          decision.kind ?? "staff.grant",
          decision.of ?? "C",
          state,
          { role: decision.role ?? role },
          decision.about ?? person!.id,
          reason,
          asker!.id,
          decided ? decider!.id : null,
          decided ? new Date() : null,
          state === "executed" ? new Date() : null,
        ],
      );
      return approval;
    };
    await db.query("BEGIN");
    try {
      for (const decision of before) await decide(decision);
      const approval = await decide(last);
      for (let i = 0; i < times; i++)
        await db.query(
          `INSERT INTO platform.role_grants (id,user_id,role,origin,granted_by,approved_by,approval_id,reason,
 granted_at,revoked_at,revoke_reason) VALUES ($1,$2,$3,'api',$4,$5,$6,$7,now(),$8,$9)`,
          [randomUUID(), person!.id, role, by, agreed, approval, reason].concat(
            // The former one has ended, so only the approval is used twice.
            (i < times - 1 ? [new Date(), "replaced"] : [null, null]) as string[],
          ),
        );
      return "allowed";
    } catch (e) {
      return (e as { code?: string }).code;
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  };
  for (const kind of ["staff.grant", "staff.invite"])
    assert.equal(await tried({ kind }), "allowed");
  for (const decision of [
    { kind: "staff.reinstate" },
    { state: "proposed" },
    { state: "executed" },
    { role: "customer_support_agent" },
    { about: other!.id },
  ])
    assert.equal(await tried(decision), "AF005", JSON.stringify(decision));
  assert.equal(await tried({}, { by: other!.id }), "AF005");
  assert.equal(await tried({}, { agreed: other!.id }), "AF005");
  assert.equal(await tried({}, { times: 2 }), "23505", "One decision, one role");
  // Another request that would fit does not help. The role has to name it.
  assert.equal(await tried({ state: "proposed" }, {}, [{}]), "AF005");
  // What somebody may decide alone in single-operator mode is of class B, and that never makes anybody
  // powerful. The approved matrix says which roles those are.
  for (const role of Object.keys(matrix.roles) as Role[])
    assert.equal(
      await tried({ of: "B" }, { role }),
      matrix.elevated_roles.includes(role) ? "AF005" : "allowed",
      role,
    );
});

test("a repeated key repeats the answer and does nothing twice", async (t) => {
  const f = await office(t);
  const owner = await f.colleague(["platform_owner"]),
    chief = await f.colleague(["super_administrator"]),
    who = await f.colleague();
  const key = randomUUID();
  const ask = () =>
    chief.as("POST", grants(who), { key, body: { role: "finance_administrator", reason } });
  const first = await ask(),
    second = await ask();
  assert.deepEqual(second.json, first.json);
  assert.equal(second.headers["idempotent-replayed"], "true");
  const decision = randomUUID();
  const decide = () =>
    owner.as("POST", about(first.json.approval_id, "approve"), { key: decision, body: {} });
  const [a, b] = await Promise.all([decide(), decide()]);
  assert.deepEqual(a.json, b.json);
  assert.deepEqual(await rolesOf(f, who), ["finance_administrator"]);
  // The key of a refused request stays free: a second factor later, the same key does the work.
  const late = randomUUID();
  const stale = chief.session({ mfaAt: f.clock.seconds - 301 });
  const other = await f.colleague();
  const body = { role: "finance_administrator", reason };
  const refused = await stale("POST", grants(other), { key: late, body });
  assert.equal(refused.code, "auth.step_up_required");
  assert.match(
    String(refused.headers["www-authenticate"]),
    /insufficient_user_authentication.*acr_values="phr".*max_age="300"/,
  );
  assert.equal((await chief.as("POST", grants(other), { key: late, body })).status, 200);
});

test("a decision counts only for what it was asked about", async (t) => {
  const f = await office(t);
  const owner = await f.colleague(["platform_owner"]),
    chief = await f.colleague(["super_administrator"]),
    second = await f.colleague(["super_administrator"]),
    guard = await f.colleague(["security_administrator"]);
  const refused = async (id: string, why: string) => {
    const a = await owner.as("POST", about(id, "approve"), { body: {} });
    assert.equal(a.code, "approval.invalid", why);
    assert.equal(a.json.reason, why);
    const now = await owner.as("GET", "/admin/v1/approvals/" + id);
    assert.equal(now.json.close_reason, why);
    assert.deepEqual(now.json.can, []);
    const entry = (await f.trail()).filter((e) => e.authority === id).at(-1)!;
    assert.deepEqual([entry.outcome, entry.code], [now.json.state, why]);
    return now.json.state;
  };
  // The person was suspended meanwhile.
  const suspended = await f.colleague();
  const a = await requested(f, chief, suspended);
  await guard.as("POST", `/admin/v1/staff/${suspended.wire}/suspend`, { body: { reason } });
  assert.equal(await refused(a, "target_changed"), "cancelled");
  assert.deepEqual(await rolesOf(f, suspended), []);
  // Somebody gave them another role, so this one would be more power than was asked for.
  const promoted = await f.colleague();
  const b = await requested(f, chief, promoted);
  await f.appoint(promoted.id, "release_manager");
  assert.equal(await refused(b, "target_changed"), "cancelled");
  // Whoever asked may no longer ask.
  const fired = await f.colleague();
  const c = await requested(f, second, fired);
  const { json } = await owner.as("GET", "/admin/v1/staff/" + second.wire);
  const taken = await guard.as("POST", `${grants(second)}/${json.roles[0].id}/revoke`, {
    body: { reason },
  });
  assert.equal(taken.json.outcome, "executed");
  assert.equal(await refused(c, "requester_left"), "cancelled");
  // Nobody decided in time.
  const late = await f.colleague();
  const d = await requested(f, chief, late);
  f.clock.pass(72 * 3600 + 1);
  assert.equal(await refused(d, "request_expired"), "expired");
});

test("the clock closes what nobody decided, and a restart changes nothing about it", async (t) => {
  const f = await office(t);
  await f.colleague(["platform_owner"]);
  const chief = await f.colleague(["super_administrator"]),
    who = await f.colleague();
  const id = await requested(f, chief, who);
  await f.due();
  const state = async () => (await chief.as("GET", "/admin/v1/approvals/" + id)).json.state;
  assert.equal(await state(), "proposed");
  // Another process, as after a restart, with the same clock.
  const next = await office(t, { clock: f.clock });
  f.clock.pass(72 * 3600 + 1);
  await next.due();
  assert.equal(await state(), "expired");
  const entry = (await f.trail()).find((e) => e.authority === id && e.outcome === "expired")!;
  assert.deepEqual([entry.actor_type, entry.actor_id], ["system", "approval-timer"]);
  const length = await f.last();
  await f.due();
  assert.equal(await f.last(), length, "Nothing is closed twice");
});

test("a founder alone waits, everybody is told, and somebody looks at it afterwards", async (t) => {
  const f = await office(t, { decided: { cooling_off: 30 } });
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"], "Ada Alone"),
    fiona = await f.colleague();
  const asked = await ada.as("POST", grants(fiona), {
    body: { role: "finance_administrator", reason },
  });
  assert.equal(asked.json.outcome, "held");
  assert.equal(
    Math.round((Date.parse(asked.json.held_until) - f.clock.now()) / 60000),
    30,
    "The owner's period, by the database's clock",
  );
  const id = asked.json.approval_id;
  const [mail] = await f.mails(ada.email, "approval.held");
  assert.equal(mail!.values.requested_by, "Ada Alone");
  // Before the time is over nothing happens, and they cannot hurry it.
  await f.due();
  assert.equal(
    (await ada.as("POST", about(id, "approve"), { body: {} })).code,
    "policy.separation_of_duties",
  );
  assert.deepEqual(await rolesOf(f, fiona), []);
  f.clock.pass(30 * 60 + 1);
  await f.due();
  assert.deepEqual(await rolesOf(f, fiona), ["finance_administrator"]);
  const approval = (await ada.as("GET", "/admin/v1/approvals/" + id)).json;
  assert.deepEqual([approval.state, approval.mode], ["executed", "single_operator"]);
  const [grant] = await f.beyond("SELECT * FROM platform.role_grants WHERE user_id=$1", [fiona.id]);
  assert.deepEqual([grant!.granted_by, grant!.approved_by], [ada.id, ada.id]);
  // It stays on the list until somebody else has looked at it.
  const list = async () =>
    (await ada.as("GET", "/admin/v1/reviews?limit=100")).json.data.find(
      (r: { approval_id: string }) => r.approval_id === id,
    );
  const review = await list();
  assert.deepEqual([review.kind, review.can_complete], ["single_operator", false]);
  const complete = `/admin/v1/reviews/${review.id}/complete`;
  const body = { result: "in_order", note: "The person works in finance since May" };
  const own = await ada.as("POST", complete, { body });
  assert.equal(own.code, "policy.separation_of_duties");
  assert.equal(own.json.reason, "own_action");
  const guard = await f.colleague(["security_administrator"]);
  assert.equal((await guard.as("POST", complete, { body })).json.reviewed_by.staff_id, guard.wire);
  assert.equal(await list(), undefined);
  assert.equal((await guard.as("POST", complete, { body })).json.reason, "already_done");
});

test("acting alone needs a period that the owner has decided, and never covers class C", async (t) => {
  const f = await office(t);
  await f.empty();
  const ada = await f.colleague([
      "platform_owner",
      "super_administrator",
      "security_administrator",
    ]),
    who = await f.colleague();
  const asked = await ada.as("POST", grants(who), {
    body: { role: "finance_administrator", reason },
  });
  assert.deepEqual([asked.code, asked.json.reason], ["policy.denied", "owner_decision_pending"]);
  const g = await office(t, { decided: { cooling_off: 1 }, clock: f.clock });
  g.known.set(ada.id, ada.principal);
  const elevated = await g.ask(ada.id, "POST", grants(who), {
    body: {
      role: "super_administrator",
      expires_at: new Date(f.clock.now() + 30 * day).toISOString(),
      reason,
    },
  });
  assert.deepEqual(
    [elevated.code, elevated.json.reason],
    ["policy.denied", "no_independent_approver"],
  );
  const refused = (await ada.as("GET", "/admin/v1/approvals?view=mine")).json.data;
  assert.deepEqual(
    refused.map((a: { state: string; close_reason: string }) => [a.state, a.close_reason]),
    [
      ["refused_no_independent_approver", "no_independent_approver"],
      ["refused_no_independent_approver", "owner_decision_pending"],
    ],
  );
  assert.deepEqual(await rolesOf(f, who), []);
});

test("a second person ends acting alone, and their leaving does not bring it back", async (t) => {
  const f = await office(t, { decided: { cooling_off: 30 } });
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"]),
    who = await f.colleague(),
    next = await f.colleague();
  const body = { role: "finance_administrator", reason };
  const held = (await ada.as("POST", grants(who), { body })).json.approval_id;
  // A second owner arrives while it is held back.
  const bea = await f.colleague(["platform_owner"]);
  f.clock.pass(30 * 60 + 1);
  await f.due();
  const waiting = (await bea.as("GET", "/admin/v1/approvals/" + held)).json;
  assert.deepEqual([waiting.state, waiting.mode, waiting.held_until], ["proposed", "dual", null]);
  assert.deepEqual(await rolesOf(f, who), []);
  assert.equal((await bea.as("POST", about(held, "approve"), { body: {} })).json.state, "executed");
  const ends = (await f.trail()).filter((e) => e.action === "single_operator.end");
  assert.ok(ends.some((e) => e.target_id === "staff.appoint"));
  // The second one leaves again. Alone is not enough any more until a recovery says so.
  await f.root.query(
    "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='Left the company' WHERE user_id=$1 AND revoked_at IS NULL",
    [bea.id],
  );
  const refused = await ada.as("POST", grants(next), { body });
  assert.deepEqual([refused.code, refused.json.reason], ["policy.denied", "single_operator_ended"]);
});

test("what somebody does alone can be stopped, and only by those who know of it", async (t) => {
  const f = await office(t, { decided: { cooling_off: 30 } });
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"]),
    chief = await f.colleague(["super_administrator"]),
    aiko = await f.colleague(["ai_operations_administrator"]),
    who = await f.colleague();
  const body = { role: "finance_administrator", reason };
  const id = (await ada.as("POST", grants(who), { body })).json.approval_id;
  assert.equal(
    (await aiko.as("POST", about(id, "cancel"), { body: {} })).code,
    "resource.not_found",
  );
  assert.deepEqual((await chief.as("GET", "/admin/v1/approvals/" + id)).json.can, ["cancel"]);
  const stopped = await chief.as("POST", about(id, "cancel"), {
    body: { comment: "Ada is on holiday, so somebody else asks here" },
  });
  assert.equal(stopped.json.state, "cancelled");
  f.clock.pass(31 * 60);
  await f.due();
  assert.deepEqual(await rolesOf(f, who), []);
  // A request that waits for somebody else belongs to whoever made it.
  const bea = await f.colleague(["platform_owner"]);
  const other = await requested(f, ada, who);
  assert.equal(
    (await chief.as("POST", about(other, "cancel"), { body: {} })).code,
    "auth.forbidden",
  );
  assert.equal(
    (await ada.as("POST", about(other, "cancel"), { body: {} })).json.state,
    "cancelled",
  );
  const { data } = (await bea.as("GET", "/admin/v1/approvals?view=to_decide&limit=100")).json;
  assert.ok(!data.some((a: { id: string }) => a.id === id || a.id === other));
});

test("what somebody is told they can do is what they then can", async (t) => {
  const f = await office(t, { decided: { cooling_off: 30 } });
  const verbs = ["approve", "reject", "cancel"] as const;
  const seen = new Set<string>();
  // Shows a request to somebody and then lets them try. The page and the answer have to agree.
  async function tries(who: Colleague, id: string, verb: (typeof verbs)[number]) {
    const page = await who.as("GET", "/admin/v1/approvals/" + id);
    const can: string[] = page.status === 200 ? page.json.can : [];
    const body = verb === "reject" ? { reason } : {};
    const answer = await who.as("POST", about(id, verb), { body });
    const state = page.json.state ?? "unseen";
    assert.equal(
      answer.status === 200,
      can.includes(verb),
      `${who.name}, ${verb}, ${state}: told ${can.join()} and got ${answer.status} ${answer.code}`,
    );
    if (answer.status === 200) seen.add(state + " " + verb);
    return answer;
  }
  async function everybody(people: readonly Colleague[], by: Colleague, outcome: string) {
    for (const who of people)
      for (const verb of verbs) {
        // Somebody without a role. With one, a further role always takes an independent approver.
        const subject = await f.colleague([], "Fiona Finance");
        const asked = await by.as("POST", grants(subject), {
          body: { role: "finance_administrator", reason },
        });
        assert.equal(asked.json.outcome, outcome, JSON.stringify(asked.json));
        await tries(who === by ? by : who, asked.json.approval_id, verb);
      }
  }
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"], "Ada Alone"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    auditor = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    aiko = await f.colleague(["ai_operations_administrator"], "Aiko Aiops");
  // Nobody else can decide, so it is held back.
  await everybody([ada, chief, auditor, aiko], ada, "held");
  // From now on there are two who can.
  const bea = await f.colleague(["platform_owner"], "Bea Owner");
  const people = [ada, chief, bea, auditor, aiko];
  await everybody(people, chief, "proposed");
  await everybody(people, ada, "proposed");
  // What is about somebody is never decided by them.
  for (const verb of verbs) {
    const subject = await f.colleague(["platform_owner"], "Otto Owner");
    const asked = await chief.as("POST", grants(subject), {
      body: { role: "infrastructure_administrator", reason },
    });
    const answer = await tries(subject, asked.json.approval_id, verb);
    assert.equal(answer.status, 403, verb);
  }
  assert.deepEqual([...seen].sort(), [
    "cooling_off cancel",
    "proposed approve",
    "proposed cancel",
    "proposed reject",
  ]);
  // It is over, one way or another. Then nobody can do anything, also not in the minute before the
  // clock has closed it.
  const [late] = [await requested(f, chief, await f.colleague())];
  f.clock.pass(8 * 86400);
  const states = ["executed", "cancelled", "rejected", "refused_no_independent_approver"];
  const { rows } = await f.root.query<{ id: string }>(
    "SELECT DISTINCT ON (state) id FROM platform.approvals WHERE state=ANY($1) ORDER BY state,id DESC",
    [states],
  );
  assert.equal(rows.length, states.length);
  const over = [late!, ...rows.map((r) => external("apr", r.id))];
  for (const id of over)
    for (const who of [ada, chief, bea])
      for (const verb of verbs) assert.notEqual((await tries(who, id, verb)).status, 200);
});

test("the review of access shows every role that counts and marks what deserves a look", async (t) => {
  const f = await office(t);
  await f.empty();
  const owner = await f.colleague(["platform_owner"], "Petra Owner"),
    chief = await f.colleague(["super_administrator"], "Sam Super");
  const list = async () => {
    const all: any[] = [];
    let next = "";
    do {
      const { json } = await owner.as("GET", "/admin/v1/access-review?limit=2" + next);
      all.push(...json.data);
      next = json.page.has_more ? "&cursor=" + json.page.next_cursor : "";
    } while (next);
    return all;
  };
  const marks = async (who: Colleague) =>
    Object.fromEntries(
      (await list())
        .filter((a) => a.staff.staff_id === who.wire)
        .map((a) => [a.grant.role, a.marks]),
    );
  const agreed = async (who: Colleague, body: object) => {
    const r = await chief.as("POST", grants(who), { body: { reason, ...body } });
    const done = await owner.as("POST", about(r.json.approval_id, "approve"), { body: {} });
    assert.equal(done.json.state, "executed", JSON.stringify(done.json));
  };
  // Two people gave this one, and it says who they were.
  const fiona = await f.colleague([], "Fiona Finance");
  await agreed(fiona, { role: "finance_administrator" });
  const [entry] = (await list()).filter((a) => a.staff.staff_id === fiona.wire);
  assert.partialDeepStrictEqual(entry, {
    staff: { name: "Fiona Finance" },
    status: "active",
    granted_by: { staff_id: chief.wire },
    approved_by: { staff_id: owner.wire },
    reason,
    marks: [],
  });
  // An owner from a ceremony stays on the list for good.
  assert.deepEqual(await marks(owner), { platform_owner: ["exception"] });
  // One that runs out in less than two weeks, and one that has a day more.
  const soon = await f.colleague([], "Simon Security"),
    later = await f.colleague([], "Selma Security");
  for (const [who, days] of [
    [soon, 13],
    [later, 15],
  ] as const)
    await agreed(who, {
      role: "security_administrator",
      expires_at: new Date(f.clock.now() + days * day).toISOString(),
    });
  assert.deepEqual(await marks(soon), { security_administrator: ["ends_soon"] });
  assert.deepEqual(await marks(later), { security_administrator: [] });
  f.clock.pass(2 * 86400);
  assert.deepEqual(await marks(later), { security_administrator: ["ends_soon"] });
  // Only a ceremony can put these two together.
  const olu = await f.colleague(["super_administrator", "finance_administrator"], "Olu Both");
  assert.deepEqual(await marks(olu), {
    super_administrator: ["exception", "held_together"],
    finance_administrator: ["exception", "held_together"],
  });
  // So is a role that a recovery gave back.
  const rex = await f.colleague([], "Rex Recovered");
  const end = new Date(f.clock.now() + 60 * day);
  await f.appoint(rex.id, "super_administrator", end, "recovery");
  assert.deepEqual(await marks(rex), { super_administrator: ["exception"] });
  // Somebody who was suspended still holds the role, and somebody else has never come.
  const off = await chief.as("POST", `/admin/v1/staff/${fiona.wire}/suspend`, { body: { reason } });
  assert.equal(off.json.outcome, "executed", JSON.stringify(off.json));
  assert.deepEqual(await marks(fiona), { finance_administrator: ["suspended"] });
  await f.beyond("UPDATE platform.users SET first_signed_in_at=NULL WHERE id=$1", [soon.id]);
  assert.deepEqual(await marks(soon), {
    security_administrator: ["never_signed_in", "ends_soon"],
  });
  // What has run out or was taken away does not count.
  f.clock.pass(12 * 86400);
  assert.deepEqual(await marks(soon), {});
  const [grant] = (await list()).filter((a) => a.staff.staff_id === later.wire);
  const gone = await chief.as(
    "POST",
    `/admin/v1/staff/${later.wire}/grants/${grant.grant.id}/revoke`,
    { body: { reason } },
  );
  assert.equal(gone.json.outcome, "executed", JSON.stringify(gone.json));
  assert.deepEqual(await marks(later), {});
});

test("a protective action happens at once and is reviewed by somebody else", async (t) => {
  const f = await office(t);
  await f.colleague(["platform_owner"]);
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    who = await f.colleague(["finance_administrator"]);
  const before = await f.last();
  const done = await guard.as("POST", `/admin/v1/staff/${who.wire}/suspend`, { body: { reason } });
  assert.equal(done.json.outcome, "executed");
  assert.ok(done.json.review_id);
  // Every request of theirs ends at once, whatever the console still shows.
  const after = await who.as("GET", "/admin/v1/me");
  assert.deepEqual([after.code, after.json.reason], ["auth.session_revoked", "account_disabled"]);
  const [entry] = (await f.trail(before)).filter((e) => e.action === "staff.suspend");
  assert.deepEqual([entry!.class, entry!.outcome, entry!.reason], ["A", "allowed", reason]);
  const review = `/admin/v1/reviews/${done.json.review_id}/complete`;
  const body = { result: "follow_up", note: "Ask the person what happened" };
  assert.equal((await guard.as("POST", review, { body })).code, "policy.separation_of_duties");
  // Reinstating takes somebody else's approval, and class C where the roles are powerful.
  const chief = await f.colleague(["super_administrator"]);
  const back = await chief.as("POST", `/admin/v1/staff/${who.wire}/reinstate`, {
    body: { reason },
  });
  assert.equal(back.json.outcome, "proposed");
  const seen = (await chief.as("GET", "/admin/v1/approvals/" + back.json.approval_id)).json;
  assert.deepEqual([seen.action, seen.class], ["staff.reinstate", "B"]);
});

test("the platform keeps an owner, also when two of them act at the same moment", async (t) => {
  const f = await office(t);
  await f.empty();
  const guard = await f.colleague(["security_administrator"]),
    other = await f.colleague(["security_administrator"]),
    one = await f.colleague(["platform_owner"]),
    two = await f.colleague(["platform_owner"]);
  const idOf = async (who: Colleague) =>
    (await guard.as("GET", "/admin/v1/staff/" + who.wire)).json.roles[0].id;
  const [a, b] = [await idOf(one), await idOf(two)];
  const answers = await Promise.all([
    guard.as("POST", `${grants(one)}/${a}/revoke`, { body: { reason } }),
    other.as("POST", `${grants(two)}/${b}/revoke`, { body: { reason } }),
  ]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 403]);
  assert.equal(answers.find((r) => r.status === 403)!.json.reason, "last_owner");
  const left = answers[0].status === 200 ? two : one;
  const suspend = await guard.as("POST", `/admin/v1/staff/${left.wire}/suspend`, {
    body: { reason },
  });
  assert.deepEqual([suspend.code, suspend.json.reason], ["policy.denied", "last_owner"]);
  // The database refuses it as well, one statement at a time and two at the same time.
  await assert.rejects(
    f.root.query(
      "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='x' WHERE user_id=$1 AND revoked_at IS NULL",
      [left.id],
    ),
    { code: "AF002" },
  );
  await assert.rejects(
    f.root.query("UPDATE platform.users SET status='disabled' WHERE id=$1", [left.id]),
    { code: "AF002" },
  );
  const third = await f.colleague(["platform_owner"]);
  const race = await Promise.allSettled(
    [left, third].map((o) =>
      f.root.query("UPDATE platform.users SET status='disabled' WHERE id=$1", [o.id]),
    ),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
});

test("an owner who was only invited is not the one who stays", async (t) => {
  const f = await office(t);
  await f.empty();
  const guard = await f.colleague(["security_administrator"]),
    owner = await f.colleague(["platform_owner"]),
    soon = await f.colleague(["platform_owner"]);
  const signed = (at: string) =>
    f.beyond(`UPDATE platform.users SET first_signed_in_at=${at} WHERE id=$1`, [soon.id]);
  const suspend = (who: Colleague) =>
    guard.as("POST", `/admin/v1/staff/${who.wire}/suspend`, { body: { reason } });
  await signed("NULL");
  const refused = await suspend(owner);
  assert.deepEqual([refused.code, refused.json.reason], ["policy.denied", "last_owner"]);
  // The database says the same about both ways to lose an owner.
  for (const statement of [
    "UPDATE platform.users SET status='disabled' WHERE id=$1",
    "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='x' WHERE user_id=$1",
  ])
    await assert.rejects(f.root.query(statement, [owner.id]), { code: "AF002" }, statement);
  await signed("now()");
  assert.equal((await suspend(owner)).json.outcome, "executed");
});

test("roles that are held apart stay apart, and an elevated one runs out", async (t) => {
  const f = await office(t);
  const owner = await f.colleague(["platform_owner"]),
    chief = await f.colleague(["super_administrator"]),
    auditor = await f.colleague(["platform_auditor"]),
    fiona = await f.colleague(["finance_administrator"]),
    ben = await f.colleague(),
    agreed = await requested(f, chief, await f.colleague());
  await owner.as("POST", about(agreed, "approve"), { body: {} });
  const approval = internal("apr", agreed)!;
  const until = new Date(f.clock.now() + 30 * day).toISOString();
  for (const [who, role, expires_at] of [
    [auditor, "customer_support_agent", undefined],
    [fiona, "platform_auditor", undefined],
    [fiona, "super_administrator", until],
  ] as const) {
    const refused = await chief.as("POST", grants(who), { body: { role, expires_at, reason } });
    assert.deepEqual([refused.code, refused.json.reason], ["policy.denied", "role_conflict"]);
    // An approval of two others does not help either: the table itself refuses the pair.
    await assert.rejects(
      f.root.query(
        `INSERT INTO platform.role_grants (id,user_id,role,origin,granted_by,approved_by,approval_id,reason,
 granted_at,expires_at) SELECT $1,$2,$3,'api',requested_by,decided_by,id,reason,now(),$4
 FROM platform.approvals WHERE id=$5`,
        [randomUUID(), who.id, role, expires_at ?? null, approval],
      ),
      { code: "AF001" },
    );
  }
  // Without an end, or with one too far away, an elevated role is not given at all.
  const body = { role: "security_administrator", reason };
  const far = new Date(f.clock.now() + 91 * day).toISOString();
  for (const expires_at of [undefined, far, "2026-12-31T23:59:60Z", "9999-12-31T23:59:59-01:00"]) {
    const refused = await chief.as("POST", grants(ben), { body: { ...body, expires_at } });
    assert.equal(refused.code, "request.validation_failed");
    assert.equal(refused.json.errors[0].pointer, "/expires_at");
  }
  const asked = await chief.as("POST", grants(ben), { body: { ...body, expires_at: until } });
  const { json } = await owner.as("GET", "/admin/v1/approvals/" + asked.json.approval_id);
  assert.deepEqual([json.action, json.class], ["staff.elevate", "C"]);
  await owner.as("POST", about(asked.json.approval_id, "approve"), { body: {} });
  const look = () => ben.as("GET", "/admin/v1/staff");
  assert.equal((await look()).status, 200);
  f.clock.pass(30 * 86400);
  assert.equal(
    (await look()).code,
    "auth.forbidden",
    "The moment it runs out it counts for nothing",
  );
  assert.deepEqual((await ben.as("GET", "/admin/v1/me")).json.roles, []);
});

test("a change that cannot be written down does not happen", async (t) => {
  const f = await office(t);
  const owner = await f.colleague(["platform_owner"]),
    chief = await f.colleague(["super_administrator"]),
    who = await f.colleague();
  const id = await requested(f, chief, who);
  await f.root.query("REVOKE INSERT ON platform.audit_events FROM af_admin");
  try {
    assert.ok((await owner.as("POST", about(id, "approve"), { body: {} })).status >= 500);
  } finally {
    await f.root.query("GRANT INSERT ON platform.audit_events TO af_admin");
  }
  assert.deepEqual(await rolesOf(f, who), []);
  assert.equal((await owner.as("GET", "/admin/v1/approvals/" + id)).json.state, "proposed");
  assert.equal((await owner.as("POST", about(id, "approve"), { body: {} })).json.state, "executed");
});
