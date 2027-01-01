// Whether a step may happen, asked by a program that signs its questions and answered out of the database.
// Every answer goes through the readers of the contract. What the rules say about a call is tried in the
// policy engine; here it is about who asked, for what, once, and at which moment.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Permission, Question } from "@agentforge/contracts/policy/v1";
import reviewed from "@agentforge/contracts/policy/bundles/platform-default.v1.json";
import { actions, answerIn, binding, prepare } from "@agentforge/policy-engine";
import { external, internal, uuid } from "../../src/common/ids";
import { judging } from "../../src/config/config";
import { append, verify } from "../../src/db/audit";
import { migrate } from "../../src/db/migrate";
import { pool, scoped, see } from "../../src/db/transaction";
import { activate, addProgram, endProgram } from "../../src/policy/owner.main";
import { at, database } from "./database";
import { uncounted } from "./plans";
import { cfg, fact, owner, superuser, type Person } from "./setup";
import { steps, text, thing, type Change, type Scene } from "./steps";

test("whether a step may happen", async (t) => {
  // What a test can say about the evidence, and a gate that holds a question while it has its locks.
  const records = { writable: false, gate: undefined as Promise<void> | undefined };
  const s = await steps({
    evidence: {
      async writable() {
        await records.gate;
        return records.writable;
      },
    },
  });
  t.after(() => s.close());
  const { f } = s;
  const run = async (sql: string, values: unknown[] = []) =>
    (await s.root.query<Record<string, any>>(sql, values)).rows;
  const permissions = async (place: Scene) =>
    (await run("SELECT * FROM policy.permissions WHERE tenant_id=$1", [place.org.tenant])).length;
  const record = async (q: Question) =>
    (
      await run("SELECT taken_by,used_at IS NOT NULL AS used FROM policy.asked WHERE id=$1", [
        internal("ask", q.asked_id!),
      ])
    )[0]!;
  // With the evidence as somebody says, until the test is over.
  const writable = async (work: () => Promise<void>) => {
    records.writable = true;
    try {
      await work();
    } finally {
      records.writable = false;
    }
  };

  await t.test("what a person asked for gets one permission, and a line in the trail", async () => {
    const place = await s.scene(),
      { org, person } = place;
    // The customer API writes to the same trail before and after.
    const other = () =>
      scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
        append(tx, org.tenant, fact("tenant.read")),
      );
    await other();
    const q = await place.asked(place.question()),
      permission = await s.permitted(q);
    assert.ok([59, 60].includes(permission.seconds_left), String(permission.seconds_left));
    assert.deepEqual(
      [permission.principal_type, permission.mode, permission.approval_id, permission.obligations],
      ["user", "agent", null, { egress_policy: "none", max_output_bytes: 1048576 }],
    );
    assert.equal(Date.parse(permission.expires_at) - Date.parse(permission.given_at), 60_000);
    await other();
    assert.deepEqual(await record(q), { taken_by: q.attempt_id, used: true });
    // f.trail holds the whole chain against its hashes.
    const trail = await f.trail(org);
    const line = trail.at(-2)!;
    assert.deepEqual(
      trail.slice(-3).map((e) => e.action),
      ["tenant.read", "policy.permission", "tenant.read"],
    );
    assert.deepEqual(
      {
        ...Object.fromEntries(
          ["actor_type", "actor_id", "outcome", "decision_id", "target", "details"].map((k) => [
            k,
            line[k],
          ]),
        ),
      },
      {
        actor_type: "service",
        actor_id: s.broker.id,
        outcome: "allowed",
        decision_id: permission.decision_id,
        target: q.run_id,
        details: {
          ask: "now",
          step: "run.create",
          question_id: q.question_id,
          principal_id: person.wire,
          permission_id: permission.permission_id,
          evidence: "unavailable",
        },
      },
    );
    // The record is used up, whoever asks and for whatever.
    for (const change of [{}, { run_id: thing("run"), attempt_id: thing("att") }])
      assert.equal(
        await s.told({ ...q, ...change, question_id: thing("qst") } as Question),
        "asked_used",
      );
    assert.equal(await permissions(place), 1);
  });

  await t.test("asking whether it may be uses up nothing", async () => {
    const place = await s.scene();
    const { run_id: _, attempt_id: __, ...early } = place.question({ ask: "may_this_be" });
    const q = await place.asked(early as Question);
    assert.equal(await s.told(q), "allowed");
    assert.deepEqual(await record(q), { taken_by: null, used: false });
    // With the attempt it belongs to that attempt, and is still not used up.
    const names = { run_id: thing("run"), attempt_id: thing("att") };
    assert.equal(await s.told({ ...q, ...names, question_id: thing("qst") }), "allowed");
    assert.deepEqual(await record(q), { taken_by: names.attempt_id, used: false });
    const { content: ___, ...rest } = q;
    const now = { ...rest, ...names, ask: "now" } as Question;
    const second = { run_id: thing("run"), attempt_id: thing("att") };
    assert.equal(await s.told({ ...now, ...second, question_id: thing("qst") }), "asked_used");
    await s.permitted({ ...now, question_id: thing("qst") });
    assert.equal(await permissions(place), 1);
  });

  await t.test("only a permission takes the record of a step without an attempt", async () => {
    const place = await s.scene();
    await place.rules([
      {
        id: "somebody_else",
        reason: "Somebody else looks at it first.",
        effect: "require_approval",
        when: { actions: ["workspace.create", "folder.open"] },
        obligations: {
          approver_role: ["org_owner"],
          approver_count: 1,
          separation_of_duties: true,
          approval_valid_seconds: 900,
        },
      },
    ]);
    const all: Question[] = [];
    for (const action of ["workspace.create", "folder.open"])
      all.push(
        await place.asked(place.question({ action, principal_id: place.owner.wire }), {
          who: place.owner,
        }),
      );
    // A no after which asking later helps. The record stays with the person.
    await writable(async () => {
      for (const q of all) {
        assert.equal(await s.told(q), "approval_missing", q.action);
        assert.deepEqual(await record(q), { taken_by: null, used: false }, q.action);
      }
    });
    await f.beyond("DELETE FROM policy.active_rules WHERE tenant_id=$1", [place.org.tenant]);
    for (const q of all) {
      // Two questions at the same moment, and one of them gets it.
      const two = [thing("qst"), thing("qst")].map((question_id) => ({ ...q, question_id }));
      const told = await Promise.all(two.map((one) => s.told(one)));
      assert.deepEqual([...told].sort(), ["asked_used", "permission"], q.action);
      assert.deepEqual(
        await record(q),
        { taken_by: two[told.indexOf("permission")]!.question_id, used: true },
        q.action,
      );
    }
    assert.equal(await permissions(place), 2);
  });

  // One thing is wrong each time, and everything else is as in the test above.
  type Wrong = (place: Scene, q: Question) => Promise<Question | void> | Question;
  const elsewhere = () => s.scene();
  const wrong: Readonly<Record<string, readonly [string, Wrong, Change?]>> = {
    "an organization that does not exist": [
      "not_found",
      (_, q) => ({ ...q, tenant_id: external("tnt") }),
    ],
    "a project that does not exist": [
      "not_found",
      (_, q) => ({ ...q, project_id: external("prj") }),
    ],
    "a project of somebody else": [
      "not_found",
      async (_, q) => ({ ...q, project_id: external("prj", (await elsewhere()).project) }),
    ],
    "a project that does not exist, and no environment": [
      "not_found",
      (p, q) => p.asked({ ...q, project_id: external("prj") }, { environment: null }),
    ],
    "a record that does not exist": ["not_found", (_, q) => ({ ...q, asked_id: external("ask") })],
    "a record of another organization": [
      "not_found",
      async (_, q) => {
        const other = await elsewhere();
        return { ...q, asked_id: (await other.asked(other.question())).asked_id! };
      },
    ],
    "another person": ["asked_differs", (p, q) => ({ ...q, principal_id: p.owner.wire })],
    "another specification": [
      "asked_differs",
      (_, q) => ({ ...q, request_hash: "sha256:" + "1".repeat(64) }),
    ],
    "another workspace": [
      "asked_differs",
      (_, q) => ({ ...q, resource: { type: "workspace", id: thing("wsp") } }) as Question,
    ],
    "another way of starting": ["asked_differs", (_, q) => ({ ...q, starts: "shell" }) as Question],
    "somebody who left the organization": [
      "not_found",
      async (p) =>
        void (await f.beyond(
          `UPDATE control.role_grants SET revoked_at=now() WHERE principal_id=$1
 AND scope_type='organization'`,
          [p.person.id],
        )),
    ],
    "somebody without a role in the project": [
      "person_not_permitted",
      async (p) =>
        void (await f.beyond(
          `UPDATE control.role_grants SET revoked_at=now() WHERE principal_id=$1
 AND scope_type='project'`,
          [p.person.id],
        )),
    ],
    "a role in another project": [
      "person_not_permitted",
      async (p) => {
        const other = uuid();
        await f.beyond(
          `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Another',$5)`,
          [other, p.org.tenant, p.org.uuid, "p-" + other, p.owner.id],
        );
        await f.beyond(
          `UPDATE control.role_grants SET scope_id=$2 WHERE principal_id=$1 AND scope_type='project'`,
          [p.person.id, other],
        );
      },
    ],
    "a role that is over": [
      "person_not_permitted",
      async (p) =>
        void (await f.beyond(
          `UPDATE control.role_grants SET valid_until=now() WHERE principal_id=$1
 AND scope_type='project'`,
          [p.person.id],
        )),
    ],
    "a role that has not begun": [
      "person_not_permitted",
      async (p) =>
        void (await f.beyond(
          `UPDATE control.role_grants SET valid_from=now()+interval '1 minute' WHERE principal_id=$1
 AND scope_type='project'`,
          [p.person.id],
        )),
    ],
    "a disabled account": [
      "person_not_permitted",
      async (p) =>
        void (await f.beyond("UPDATE control.users SET status='disabled' WHERE id=$1", [
          p.person.id,
        ])),
    ],
    "a session that has ended": [
      "asked_ended",
      async (p) =>
        void (await f.beyond(
          `UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='signed_out'
 WHERE user_id=$1`,
          [p.person.id],
        )),
    ],
    "sessions that all ended": [
      "asked_ended",
      async (p) =>
        void (await f.beyond("UPDATE control.users SET sessions_from=now() WHERE id=$1", [
          p.person.id,
        ])),
    ],
    "a session that ended and was taken up again": [
      "asked_ended",
      async (p) =>
        void (await f.beyond("UPDATE control.auth_sessions SET not_before=now() WHERE user_id=$1", [
          p.person.id,
        ])),
    ],
    "a session that is not there any more": [
      "asked_ended",
      async (p) =>
        void (await f.beyond("DELETE FROM control.auth_sessions WHERE user_id=$1", [p.person.id])),
    ],
    "a record that is too old": ["asked_ended", async (_, q) => void (await s.older(q, 300))],
    "a record that is too old, a while before the step": [
      "asked_ended",
      async (_, q) => void (await s.older(q, 300)),
      { ask: "may_this_be" },
    ],
    "a record with less than a second left": [
      "asked_ended",
      async (_, q) => void (await s.older(q, 299.3)),
    ],
    "a suspended organization": [
      "denied",
      async (p) =>
        void (await f.beyond("UPDATE control.tenants SET status='suspended' WHERE id=$1", [
          p.org.tenant,
        ])),
    ],
    "an organization that is suspended by its own row": [
      "denied",
      async (p) =>
        void (await f.beyond("UPDATE control.organizations SET status='suspended' WHERE id=$1", [
          p.org.uuid,
        ])),
    ],
    "an archived project": [
      "not_found",
      async (p) =>
        void (await f.beyond("UPDATE control.projects SET status='archived' WHERE id=$1", [
          p.project,
        ])),
    ],
    "an environment that is not there any more": [
      "not_found",
      async (p) =>
        void (await f.beyond("DELETE FROM control.project_environments WHERE id=$1", [
          p.environments.development,
        ])),
    ],
    "nobody who asked": [
      "denied",
      (_, q) => {
        const { asked_id: _asked, ...rest } = q;
        return rest as Question;
      },
    ],
    "a second factor from long ago": [
      "mfa_not_fresh",
      async (p, q) => p.asked(q, { who: p.owner, mfa: false }),
      { action: "run.settle", principal_id: "owner" },
    ],
    "a content that is not the one": [
      "content_differs",
      (_, q) => ({ ...q, content: { command: { argv: ["rm"] } } }) as Question,
      { ask: "may_this_be" },
    ],
    "a content that starts in another way": [
      "content_differs",
      (_, q) => q,
      {
        ask: "may_this_be",
        content: { command: { mode: "shell", shell: "/bin/sh", script: "a", argv: [] } },
      },
    ],
    "a content that nobody can look through": [
      "content_too_large",
      (_, q) => q,
      { ask: "may_this_be", content: { command: { argv: ["a".repeat(260 * 1024)] } } },
    ],
  };
  await t.test("one thing that does not fit is enough for a no", async (t) => {
    for (const [what, [code, change, about = {}]] of Object.entries(wrong))
      await t.test(what, async () => {
        const place = await s.scene();
        const who = about.principal_id === "owner" ? place.owner : place.person;
        const q = await place.asked(place.question({ ...about, principal_id: who.wire }), { who });
        const changed = (await change(place, q)) ?? q;
        assert.equal(await s.told(changed), code);
        assert.equal(await permissions(place), 0);
        assert.equal((await record(q)).used, false);
        // It is on record, unless the organization does not exist.
        const kept = await run("SELECT outcome,code FROM policy.questions WHERE id=$1", [
          q.question_id,
        ]);
        const expected =
          code === "denied" ? { outcome: "denied", code: null } : { outcome: "refused", code };
        const known = changed.tenant_id === q.tenant_id;
        assert.deepEqual(kept, known ? [expected] : []);
        // In the trail of the organization a no is a no, with its reason.
        const lines = (await f.trail(place.org))
          .filter((e) => (e.action as string).startsWith("policy."))
          .map((e) => [e.action, e.outcome, code === "denied" ? !!e.reason_code : e.reason_code]);
        const line = ["policy." + expected.outcome, "denied", code === "denied" ? true : code];
        assert.deepEqual(lines, known ? [line] : []);
      });
  });

  await t.test(
    "a program asks about what stands in its list, and for itself only if it may",
    async () => {
      const place = await s.scene(),
        one = await s.program(["workspace.create"]);
      const q = await place.asked(place.question());
      assert.equal(await s.told(q, { program: one }), "not_found");
      await s.permitted(await place.asked(place.question({ action: "workspace.create" })), one);
      const itself = await s.program(["run.create"], true);
      const { asked_id: _, ...alone } = q;
      for (const from of [itself, s.broker]) {
        const mine = { ...alone, question_id: thing("qst"), principal_id: from.id } as Question;
        const answer = await s.send(mine, { program: from });
        // The default rules open nothing for a program.
        assert.equal(answer.outcome, "denied");
      }
      // One acts for itself. Of the other one nobody knows for whom it acts.
      for (const [from, type] of [
        [itself, "service"],
        [s.broker, "unknown"],
      ] as const) {
        const call = prepare({
          action: q.action,
          request_hash: q.request_hash,
          starts: q.starts!,
          tenant: { id: q.tenant_id, state: "active", kind: "managed" },
          project_id: q.project_id,
          subject: { type, principal_id: from.id },
          mode: actions[q.action].mode!,
          resources: [{ ...q.resource, tenant_id: q.tenant_id }],
          environment: "unknown",
          run: { run_id: q.run_id!, attempt_id: q.attempt_id! },
          budget: "not_tracked",
        });
        assert.ok(!("refused" in call));
        const judged = await run(
          `SELECT d.call_hash FROM policy.decisions d JOIN policy.questions q ON q.id=d.question_id
 WHERE q.tenant_id=$1 AND q.program_id=$2 AND q.outcome='denied'`,
          [place.org.tenant, from.id],
        );
        assert.deepEqual(judged, [{ call_hash: binding(call).hash }], type);
      }
      await endProgram(f.admin, one.id);
      const { status } = await s.post(text(place.question({ action: "workspace.create" })), {
        program: one,
      });
      assert.equal(status, 401);
    },
  );

  await t.test("somebody has to agree, and only about a run that has a name", async () => {
    const place = await s.scene();
    const at = (change: Change = {}, r: Parameters<Scene["asked"]>[1] = {}) =>
      place.asked(place.question(change), { class: "staging", ...r });
    // Without a word that it can be written as evidence it does not even come to that.
    assert.equal(await s.told(await at()), "evidence_unavailable");
    await writable(async () => {
      assert.equal(await s.told(await at()), "approval_missing");
      const { run_id: _, attempt_id: __, ...early } = place.question({ ask: "may_this_be" });
      const q = await place.asked(early as Question, { class: "production" });
      const answer = await s.send(q);
      assert.equal(answer.outcome, "needs_approval");
      assert.equal(answer.outcome === "needs_approval" && answer.approval, null);
      // Once the attempt has a name there is a request, which a question right before the step does not open.
      const names = { run_id: thing("run"), attempt_id: thing("att"), question_id: thing("qst") };
      const named = await s.send({ ...q, ...names });
      assert.equal(named.outcome === "needs_approval" && named.approval?.state, "open");
      // Right before the step it always has one.
      const { attempt_id: ___, ...nameless } = await at();
      assert.equal(await s.told(nameless as Question), "question_invalid");
      // Nobody else is there who could agree.
      await f.beyond(
        `INSERT INTO control.personal_workspaces (organization_id,tenant_id,owner_id,address_hash)
 VALUES ($1,$2,$3,$4)`,
        [place.org.uuid, place.org.tenant, place.owner.id, randomBytes(32)],
      );
      assert.equal(await s.told(await at()), "denied");
      // Until it becomes an organization with other people in it.
      await f.beyond(
        "UPDATE control.personal_workspaces SET ended_at=now(),ended_by=owner_id WHERE tenant_id=$1",
        [place.org.tenant],
      );
      assert.equal(await s.told(await at()), "approval_missing");
    });
    assert.equal(await permissions(place), 0);
  });

  await t.test("no rule moves the second factor to whoever agrees", async () => {
    const place = await s.scene();
    await place.rules([
      {
        id: "somebody_else",
        reason: "Somebody else looks at it first.",
        effect: "require_approval",
        when: { actions: ["run.settle", "folder.open"] },
        obligations: {
          approver_role: ["org_owner"],
          approver_count: 1,
          separation_of_duties: true,
          approval_valid_seconds: 900,
        },
      },
    ]);
    await writable(async () => {
      for (const action of ["run.settle", "folder.open"])
        for (const mfa of [false, true]) {
          const q = place.question({ action, principal_id: place.owner.wire });
          assert.equal(
            await s.told(await place.asked(q, { who: place.owner, mfa })),
            mfa ? "approval_missing" : "mfa_not_fresh",
            action,
          );
        }
    });
  });

  await t.test("what a run in an archived project left behind can still be settled", async () => {
    const place = await s.scene(),
      { owner: who } = place;
    await f.beyond("UPDATE control.projects SET status='archived' WHERE id=$1", [place.project]);
    const q = place.question({ action: "run.settle", principal_id: who.wire });
    await s.permitted(await place.asked(q, { who }));
    // A role that lets somebody start a run is not enough to settle one.
    const other = place.question({ action: "run.settle" });
    assert.equal(await s.told(await place.asked(other)), "person_not_permitted");
  });

  await t.test("everything that a question names stays where it was first", async () => {
    const [one, two] = [await s.scene(), await s.scene()];
    const first = await one.asked(one.question());
    await s.permitted(first);
    const named = { run_id: first.run_id, attempt_id: first.attempt_id, resource: first.resource };
    for (const member of ["run_id", "attempt_id", "resource"] as const) {
      const q = await two.asked(two.question({ [member]: named[member] }));
      assert.equal(await s.told(q), "not_found", member);
      // What fitted is not written down either, so nobody can claim an ID in passing.
      const ids = [q.run_id, q.attempt_id, q.resource.id].filter(
        (id) => !Object.values(named).some((n) => n === id || Object(n).id === id),
      );
      assert.deepEqual(
        await run("SELECT id FROM policy.things WHERE id=ANY($1)", [ids]),
        [],
        member,
      );
    }
    // Not in another project of the same organization either.
    const other = uuid(),
      { owner: who, org } = one;
    await f.beyond(
      `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Another',$5)`,
      [other, org.tenant, org.uuid, "p-" + other, who.id],
    );
    const there = (change: Change = {}) => {
      const q = one.question({
        project_id: external("prj", other),
        principal_id: who.wire,
        resource: { type: "workspace", id: thing("wsp") },
        ...change,
      });
      return one.asked(q, { who, environment: null });
    };
    await s.permitted(await there());
    for (const member of ["run_id", "resource"] as const)
      assert.equal(await s.told(await there({ [member]: named[member] })), "not_found", member);
    // A step about a project is about the one that the question names.
    const about = { type: "project", id: external("prj", other) } as const,
      own = await one.asked(one.question({ action: "workspace.create" }));
    assert.equal(await s.told({ ...own, resource: about }), "question_invalid");
    // An attempt belongs to one run.
    const moved = await one.asked(one.question({ attempt_id: first.attempt_id }));
    assert.equal(await s.told(moved), "not_found");
    const resumed = await one.asked(
      one.question({
        action: "run.resume",
        run_id: first.run_id,
        previous_attempt_id: first.attempt_id,
        resource: first.resource,
      }),
    );
    await s.permitted(resumed);
  });

  await t.test(
    "the same question gets the same answer for a minute, and any other none",
    async () => {
      const place = await s.scene(),
        other = await s.program();
      const q = await place.asked(place.question()),
        first = await s.permitted(q);
      await delay(1100);
      const again = await s.permitted(q);
      assert.deepEqual({ ...again, seconds_left: 0 }, { ...first, seconds_left: 0 });
      assert.ok(again.seconds_left < first.seconds_left);
      // The same ID with something else, from somebody else, or in another organization.
      const far = await s.scene();
      for (const [what, sent, from] of [
        ["another run", { ...q, run_id: thing("run") }, s.broker],
        ["another program", q, other],
        ["another organization", { ...far.question(), question_id: q.question_id }, s.broker],
      ] as const)
        assert.equal(await s.told(sent as Question, { program: from }), "question_reused", what);
      assert.ok(s.lines.some((line) => line.includes('"event":"policy.question_reused"')));
      // A permission that is over says so, however often somebody asks.
      const over = (ms: number) =>
        f.beyond(
          `UPDATE policy.questions SET answered_at=answered_at-interval '2 minutes',answer=
 jsonb_set(answer,'{permission,expires_at}',to_jsonb($2::text)) WHERE id=$1`,
          [q.question_id, new Date(Date.now() + ms).toISOString().replace(/\.?0+Z$/, "Z")],
        );
      for (const ms of [900, -1000]) {
        await over(ms);
        assert.equal(await s.told(q), "permission_ended");
      }
      // Every other answer is forgotten after a minute.
      const no = place.question();
      assert.equal(await s.told(no), "denied");
      assert.equal(await s.told(no), "denied");
      await f.beyond(
        "UPDATE policy.questions SET answered_at=answered_at-interval '61 seconds' WHERE id=$1",
        [no.question_id],
      );
      assert.equal(await s.told(no), "question_reused");
      assert.equal(await permissions(place), 1);
    },
  );

  await t.test(
    "a permission never lasts longer than the record that the person asked",
    async () => {
      const place = await s.scene(),
        q = await place.asked(place.question());
      await s.older(q, 280);
      const { seconds_left, given_at, expires_at } = await s.permitted(q);
      assert.ok(seconds_left <= 20 && seconds_left > 10, String(seconds_left));
      const [row] = await run("SELECT expires_at FROM policy.asked WHERE id=$1", [
        internal("ask", q.asked_id!),
      ]);
      assert.ok(Date.parse(expires_at) <= row!.expires_at.getTime());
      assert.ok(Date.parse(given_at) < Date.parse(expires_at));
    },
  );

  await t.test("fifty questions at the same moment give one permission", async () => {
    const place = await s.scene(),
      q = await place.asked(place.question());
    const all = (make: () => Question) =>
      Promise.all(Array.from({ length: 50 }, () => s.send(make())));
    // Different questions about the same step, and then about steps of their own.
    const told = [
      ...(await all(() => ({ ...q, question_id: thing("qst") }))),
      ...(await all(
        () =>
          ({
            ...q,
            question_id: thing("qst"),
            run_id: thing("run"),
            attempt_id: thing("att"),
          }) as Question,
      )),
    ];
    assert.equal(told.filter((a) => a.outcome === "permission").length, 1);
    for (const a of told)
      if (a.outcome !== "permission") assert.ok("code" in a && a.code === "asked_used");
    assert.equal(await permissions(place), 1);
    // The same question fifty times is one question.
    const next = await place.asked(place.question());
    const same = new Set(
      (await all(() => next)).map((a) =>
        a.outcome === "permission" ? a.permission.permission_id : a,
      ),
    );
    assert.equal(same.size, 1);
    assert.equal(await permissions(place), 2);
    await f.trail(place.org);
  });

  await t.test("nothing that was allowed once can be played again", async () => {
    const place = await s.scene(),
      q = await place.asked(place.question());
    await s.permitted(q);
    const next = (change: Change) => ({ ...q, question_id: thing("qst"), ...change }) as Question;
    const { asked_id: _, ...unasked } = q;
    const tries = [
      next({}),
      next({ run_id: thing("run") }),
      next({ attempt_id: thing("att") }),
      next({ run_id: thing("run"), attempt_id: thing("att") }),
      next({ resource: { type: "workspace", id: thing("wsp") } }),
      next({ request_hash: "sha256:" + "2".repeat(64) }),
      next({ principal_id: place.owner.wire }),
      next({ starts: "shell" }),
      next({ project_id: external("prj") }),
      next({ tenant_id: external("tnt") }),
      next({ action: "run.resume", previous_attempt_id: thing("att") }),
      { ...unasked, question_id: thing("qst") } as Question,
      { ...q, run_id: thing("run") } as Question,
    ];
    for (const from of [s.broker, await s.program()])
      for (const one of tries) {
        const answer = await s.send({ ...one }, { program: from });
        assert.ok(["refused", "denied"].includes(answer.outcome), JSON.stringify([one, answer]));
        // The next program asks with IDs of its own.
        Object.assign(one, { question_id: thing("qst") });
      }
    assert.equal(await permissions(place), 1);
  });

  // Everybody who can change something on which a permission relies has to wait until it is given.
  const writers: Readonly<Record<string, (place: Scene) => readonly [string, unknown[]]>> = {
    "suspending the tenant": (p) => [
      "UPDATE control.tenants SET status='suspended' WHERE id=$1",
      [p.org.tenant],
    ],
    "suspending the organization": (p) => [
      "UPDATE control.organizations SET status='suspended' WHERE id=$1",
      [p.org.uuid],
    ],
    "archiving the project": (p) => [
      "UPDATE control.projects SET status='archived' WHERE id=$1",
      [p.project],
    ],
    "changing the class of the environment": (p) => [
      "UPDATE control.project_environments SET class='production' WHERE id=$1",
      [p.environments.development],
    ],
    "disabling the person": (p) => [
      "UPDATE control.users SET status='disabled' WHERE id=$1",
      [p.person.id],
    ],
    "ending the session": (p) => [
      `UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='signed_out'
 WHERE user_id=$1`,
      [p.person.id],
    ],
    "taking the role in the project away": (p) => [
      `UPDATE control.role_grants SET revoked_at=now() WHERE principal_id=$1 AND scope_type='project'`,
      [p.person.id],
    ],
    "taking the role in the organization away": (p) => [
      `UPDATE control.role_grants SET revoked_at=now() WHERE principal_id=$1
 AND scope_type='organization'`,
      [p.person.id],
    ],
    "changing the rules of the organization": (p) => [
      "UPDATE policy.active_rules SET activated_at=now() WHERE tenant_id=$1",
      [p.org.tenant],
    ],
    "changing the rules of the platform": () => [
      "UPDATE policy.active_rules SET activated_at=now() WHERE tenant_id IS NULL",
      [],
    ],
    "using the record elsewhere": () => [
      "UPDATE policy.asked SET taken_by='somebody' WHERE taken_by IS NULL AND used_at IS NULL AND id=$1",
      [],
    ],
  };
  const deny = {
    id: "not_this_one",
    reason: "A rule that never applies here.",
    effect: "deny",
    when: { resource_ids: ["wsp_00000000000000000000000000"] },
  };
  await t.test("whoever changes a fact waits until the answer is on record", async (t) => {
    for (const [what, writer] of Object.entries(writers))
      await t.test(what, async (t) => {
        const place = await s.scene();
        await place.rules([deny]);
        const q = await place.asked(place.question()),
          [sql, values] = writer(place);
        const given =
          what === "using the record elsewhere" ? [internal("ask", q.asked_id!)] : values;
        let open!: () => void;
        records.gate = new Promise((resolve) => (open = resolve));
        const asked = s.told(q);
        const from = performance.now();
        const changed = await s.root.connect();
        try {
          // The question has its locks once somebody else cannot take them.
          await changed.query("SET lock_timeout='150ms'");
          for (let tries = 0; ; tries++) {
            assert.ok(tries < 20, "Nobody had to wait");
            await changed.query("BEGIN");
            const code = await changed.query(sql, given).then(
              () => "changed",
              (e: { code: string }) => e.code,
            );
            await changed.query("ROLLBACK");
            if (code === "55P03") break;
            assert.equal(code, "changed");
            await delay(20);
          }
          await changed.query("SET lock_timeout=0");
          const waits = changed.query(sql, given);
          await delay(50);
          open();
          assert.equal(await asked, "permission");
          const { rowCount } = await waits;
          // The record is used up by then, so there is nothing left to take.
          assert.equal(rowCount, what === "using the record elsewhere" ? 0 : 1);
          t.diagnostic(`waited ${(performance.now() - from).toFixed(0)} ms in all`);
        } finally {
          open();
          records.gate = undefined;
          await changed.query("SET lock_timeout=0");
          changed.release();
        }
      });
  });
  await t.test("a question waits for a change that is under way, and sees it", async (t) => {
    const cases: readonly [string, string][] = [
      ["taking the role in the project away", "person_not_permitted"],
      ["disabling the person", "person_not_permitted"],
      ["ending the session", "asked_ended"],
      ["suspending the tenant", "denied"],
      ["suspending the organization", "denied"],
      ["archiving the project", "not_found"],
      // The person asked for a step in development, and this is none any more.
      ["changing the class of the environment", "asked_differs"],
    ];
    for (const [what, code] of cases) {
      const place = await s.scene(),
        q = await place.asked(place.question()),
        [sql, values] = writers[what]!(place);
      const changing = await s.root.connect();
      try {
        await changing.query("BEGIN");
        await changing.query(sql, values);
        const from = performance.now(),
          asked = s.told(q);
        // It read nothing before the change was finished. With one view for the whole transaction, taken
        // at its first statement, it would still see the old state here.
        await delay(200);
        await changing.query("COMMIT");
        assert.equal(await asked, code, what);
        const waited = performance.now() - from;
        assert.ok(waited >= 200, what);
        t.diagnostic(`${what}: the answer came ${(waited - 200).toFixed(0)} ms after the change`);
      } finally {
        changing.release();
      }
    }
  });

  await t.test("the time counts at which the answer is given", async () => {
    // Long enough when the question comes, and over while it waits for somebody else.
    const place = await s.scene(),
      q = await place.asked(place.question());
    const changing = await s.root.connect();
    try {
      await changing.query("BEGIN");
      await changing.query("UPDATE control.projects SET name='Atlas 2' WHERE id=$1", [
        place.project,
      ]);
      await s.older(q, 298);
      const asked = s.told(q);
      await delay(1400);
      await changing.query("COMMIT");
      assert.equal(await asked, "asked_ended");
    } finally {
      changing.release();
    }
    assert.equal(await permissions(place), 0);
  });

  await t.test("without a line in the trail there is no permission", async () => {
    const place = await s.scene(),
      q = await place.asked(place.question());
    await s.root.query("REVOKE INSERT ON control.audit_events FROM af_policy");
    try {
      const { status } = await s.post(text(q));
      assert.equal(status, 500);
    } finally {
      await s.root.query("GRANT INSERT ON control.audit_events TO af_policy");
    }
    assert.deepEqual(await record(q), { taken_by: null, used: false });
    assert.deepEqual(await run("SELECT 1 FROM policy.questions WHERE id=$1", [q.question_id]), []);
    await s.permitted(q);
  });

  await t.test("a question that cannot be read is no question", async () => {
    const place = await s.scene(),
      q = await place.asked(place.question());
    const code = async (body: string | Buffer, sent?: Parameters<typeof s.post>[1]) => {
      const { status, text: said } = await s.post(body, sent);
      const { code, outcome } = JSON.parse(said) as Record<string, string>;
      // Also a refusal has the one spelling that a program reads.
      if (outcome) answerIn(said);
      return [status, outcome ?? "none", code];
    };
    assert.deepEqual(await code(" " + text(q)), [200, "refused", "question_invalid"]);
    assert.deepEqual(await code(text({ ...q, more: 1 })), [200, "refused", "question_invalid"]);
    assert.deepEqual(await code("{}"), [422, "none", "request.validation_failed"]);
    // Signed as they are, but no text, or one with a mark for the order of the bytes before it.
    const bytes = Buffer.from(text(place.question({ ask: "may_this_be", content: { a: "?" } })));
    const mark = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text(q))]);
    bytes[bytes.indexOf("?")] = 0xff;
    for (const sent of [bytes, mark])
      assert.deepEqual(await code(sent), [200, "refused", "question_invalid"]);
    assert.deepEqual(await code(text(q), { type: "text/plain" }), [
      415,
      "none",
      "request.unsupported_media_type",
    ]);
    assert.deepEqual(await code(text(q), { authorization: null }), [
      401,
      "none",
      "auth.unauthenticated",
    ]);
    assert.deepEqual(await run("SELECT 1 FROM policy.questions WHERE id=$1", [q.question_id]), []);
    // The same question in its right form is still a new one.
    await s.permitted(q);
  });

  await t.test("the content is neither stored nor in a log line", async () => {
    const place = await s.scene(),
      mark = "mark-" + randomBytes(12).toString("hex");
    const content = { command: { argv: [mark] } };
    const early = place.question({ ask: "may_this_be", content });
    assert.equal(await s.told(await place.asked(early)), "allowed");
    const again = { ...early, question_id: thing("qst") };
    assert.equal(await s.told(again), "denied");
    const other = { ...again, question_id: thing("qst"), content: { a: mark } };
    assert.equal(await s.told(other as Question), "content_differs");
    assert.ok(!s.lines.some((line) => line.includes(mark)));
    for (const table of ["questions", "decisions", "asked", "things", "permissions"])
      assert.deepEqual(
        await run(`SELECT 1 FROM policy.${table} t WHERE t::text LIKE '%'||$1||'%'`, [mark]),
        [],
        table,
      );
    const trail = await f.trail(place.org);
    assert.ok(!JSON.stringify(trail).includes(mark));
  });
});

test("one organization's slow rules cost nobody else", async (t) => {
  // Small shares, so that they are used up soon.
  const s = await steps({ shares: { organization: 60, person: 100_000, everybody: 100_000 } });
  t.after(() => s.close());
  const [slow, other] = [await s.scene(), await s.scene()];
  const ids = () => Array.from({ length: 20 }, () => thing("wsp"));
  // As large as rules of an organization may be, and none of them ever applies.
  await slow.rules(
    Array.from({ length: 330 }, (_, i) => ({
      id: "rule_" + i,
      reason: "Never applies.",
      effect: "deny",
      when: { actions: ["run.create"], resource_ids: ids() },
    })),
  );
  const ask = async (place: Scene) => {
    const q = await place.asked(place.question()),
      from = performance.now(),
      told = await s.told(q);
    return { told, ms: performance.now() - from };
  };
  const theirs: string[] = [],
    mine: number[] = [];
  let stop = false;
  const storm = Promise.all(
    Array.from({ length: 6 }, async () => {
      while (!stop && theirs.length < 2000) theirs.push((await ask(slow)).told);
    }),
  );
  // If something goes wrong there, it is said where the test waits for it.
  storm.catch(() => {});
  for (let i = 0; i < 25; i++) {
    const { told, ms } = await ask(other);
    assert.equal(told, "permission", "question " + i);
    mine.push(ms);
  }
  // Until the slow one has used up its share.
  for (let i = 0; i < 500 && !theirs.includes("too_many_questions"); i++) await delay(20);
  stop = true;
  await storm;
  assert.deepEqual([...new Set(theirs)].sort(), ["permission", "too_many_questions"]);
  assert.equal((await ask(other)).told, "permission");
  // A no for that reason is no decision: nothing is written down, and nobody has to agree to anything.
  const q = await slow.asked(slow.question());
  assert.equal(await s.told(q), "too_many_questions");
  const { rows } = await s.root.query("SELECT 1 FROM policy.questions WHERE id=$1", [
    q.question_id,
  ]);
  assert.deepEqual(rows, []);
  mine.sort((a, b) => a - b);
  t.diagnostic(
    `${theirs.length} questions of the slow one, the other one waited ${mine[12]!.toFixed(0)} ms, at most ${mine.at(-1)!.toFixed(0)} ms`,
  );
});
test("each part of the work on the one thread is counted", async (t) => {
  // This clock goes on by one whenever somebody looks at it. So each part that is timed costs exactly one.
  let looked = 0;
  t.mock.method(performance, "now", () => ++looked);
  const s = await steps({ shares: { organization: 12, person: 100_000, everybody: 100_000 } });
  t.after(() => s.close());
  const place = await s.scene();
  // Reading a question, preparing the call and judging it are three, and the first question reads the rules.
  // So four questions cost 13.
  const all: string[] = [];
  for (let i = 0; i < 6; i++) all.push(await s.told(await place.asked(place.question())));
  const [yes, no] = ["permission", "too_many_questions"];
  assert.deepEqual(all, [yes, yes, yes, yes, no, no]);
});
test("a person with many organizations has one share", async (t) => {
  const s = await steps({ shares: { organization: 100_000, person: 25, everybody: 100_000 } });
  t.after(() => s.close());
  const places = [await s.scene(), await s.scene(), await s.scene()];
  const [first] = places,
    who: Person = first!.person;
  for (const place of places.slice(1)) {
    await s.f.join(place.org, who, "member");
    await place.grant(who, "project_developer");
  }
  const session = first!.sessions.get(who.id)!;
  const ask = async (place: Scene, person: Person, own?: string) =>
    s.told(
      await place.asked(place.question({ principal_id: person.wire }), {
        who: person,
        ...(own ? { session: own } : {}),
      }),
    );
  let told = "";
  for (let i = 0; i < 400 && told !== "too_many_questions"; i++)
    told = await ask(places[i % 3]!, who, session);
  assert.equal(told, "too_many_questions");
  for (const place of places) {
    assert.equal(await ask(place, who, session), "too_many_questions");
    // Nobody else in these organizations waits for them.
    assert.equal(await ask(place, place.owner), "permission");
  }
});

test("the database refuses what the process must not do", async (t) => {
  const s = await steps();
  t.after(() => s.close());
  const { f } = s;
  const policy = uncounted(pool(judging(process.env)));
  t.after(() => policy.end());
  const [place, far] = [await s.scene(), await s.scene()];
  const { tenant } = place.org;
  const no = { code: "42501" };
  await t.test("another trail, another actor and another action", async () => {
    const line = {
      ...fact("policy.allowed"),
      actor_type: "service" as const,
      actor_id: s.broker.id,
    };
    const write = (scope: string, to: string, change: Partial<typeof line> | object) =>
      scoped(policy, cfg, { tenant: scope }, (tx) => append(tx, to, { ...line, ...change }));
    await write(tenant, tenant, {});
    for (const [scope, to, change] of [
      [tenant, far.org.tenant, {}],
      [tenant, tenant, { action: "tenant.created" }],
      [tenant, tenant, { action: "policyX" }],
      [tenant, tenant, { actor_type: "user" }],
      [tenant, tenant, { actor_type: "platform" }],
      [tenant, tenant, { actor_type: "system" }],
    ] as const)
      await assert.rejects(write(scope, to, change), no, JSON.stringify(change));
    // Both write to one chain, and it holds.
    await scoped(f.db, cfg, { tenant }, (tx) => append(tx, tenant, fact("tenant.read")));
    await write(tenant, tenant, {});
    const trail = await f.trail(place.org);
    assert.deepEqual(
      trail.map((e) => e.action),
      ["policy.allowed", "tenant.read", "policy.allowed"],
    );
    const bent = trail.map((e, i) => (i === 2 ? { ...e, reason_code: "bent" } : e));
    assert.equal(verify(bent), false);
  });
  await t.test("another organization, and what it has written itself", async () => {
    const q = await place.asked(place.question());
    await s.permitted(q);
    const seen = (scope: string) =>
      scoped(policy, cfg, { tenant: scope }, async (tx) => {
        const all: Record<string, number> = {};
        for (const table of ["asked", "things", "questions", "decisions", "permissions"])
          all[table] = (await tx.query("SELECT 1 FROM policy." + table)).rowCount!;
        return all;
      });
    const nothing = { asked: 0, things: 0, questions: 0, decisions: 0, permissions: 0 };
    assert.deepEqual(await seen(far.org.tenant), nothing);
    assert.deepEqual(await seen(tenant), {
      asked: 1,
      things: 3,
      questions: 1,
      decisions: 1,
      permissions: 1,
    });
    // What has been used up stays that way, and what was taken stays with whoever took it.
    const change = (set: string, { asked_id }: Question) =>
      scoped(policy, cfg, { tenant }, (tx) =>
        tx.query(`UPDATE policy.asked SET ${set} WHERE id=$1`, [internal("ask", asked_id!)]),
      );
    for (const set of ["used_at=NULL", "used_at=now()", "taken_by=NULL", "taken_by='x'"])
      await assert.rejects(change(set, q), { code: "AF006" }, set);
    const taken = await place.asked(place.question({ ask: "may_this_be" }));
    assert.equal(await s.told(taken), "allowed");
    for (const set of ["taken_by=NULL", "taken_by='x'"])
      await assert.rejects(change(set, taken), { code: "AF006" }, set + ", not used yet");
  });
  await t.test("a second permission, a longer one and one after a no", async () => {
    // Written past the service, by its own role: the tables hold these rules as well.
    const zeros = "sha256:" + "0".repeat(64);
    interface Wrong {
      readonly effect?: string;
      readonly call_hash?: string;
      readonly seconds?: number;
      readonly question?: string;
      readonly decision?: string;
      readonly asked?: string | null;
      // A decision that nobody uses.
      readonly unused?: true;
    }
    const give = (w: Wrong = {}) =>
      scoped(policy, cfg, { tenant }, async (tx) => {
        const question = w.question ?? thing("qst"),
          decision = w.decision ?? uuid();
        if (!w.question)
          await tx.query(
            `INSERT INTO policy.questions
 (id,tenant_id,program_id,question_hash,ask,action,outcome,answer,answered_at)
 VALUES ($1,$2,$3,$4,'now','run.create','permission','{}',now())`,
            [question, tenant, s.broker.id, zeros],
          );
        if (!w.decision)
          await tx.query(
            `INSERT INTO policy.decisions (id,tenant_id,question_id,call_hash,effect,decision,decided_at)
 VALUES ($1,$2,$3,$4,$5,'{}',now())`,
            [decision, tenant, question, zeros, w.effect ?? "allow"],
          );
        if (w.unused) return { question, decision };
        await tx
          .query(
            `INSERT INTO policy.permissions
 (id,tenant_id,question_id,decision_id,asked_id,call_hash,given_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,now(),now()+$7*interval '1 second')`,
            [
              uuid(),
              tenant,
              question,
              decision,
              w.asked ?? null,
              w.call_hash ?? zeros,
              w.seconds ?? 60,
            ],
          )
          .catch(({ constraint }: { constraint?: string }) => {
            throw Error("Refused by " + constraint);
          });
        return { question, decision };
      });
    const q = await place.asked(place.question()),
      asked = internal("ask", q.asked_id!)!;
    const first = await give({ asked }),
      spare = (await give({ unused: true })).decision;
    const no = {
      "for the same question": [
        { question: first.question, decision: first.decision },
        "decision_id_key",
      ],
      "for the question of another decision": [
        { question: first.question, decision: spare },
        "decision_fkey",
      ],
      "from the decision of another question": [{ decision: spare }, "decision_fkey"],
      "out of the same record": [{ asked }, "asked_id_key"],
      "after a no": [{ effect: "deny" }, "decision_fkey"],
      "where somebody has to agree": [{ effect: "require_approval" }, "decision_fkey"],
      "for another call": [{ call_hash: "sha256:" + "1".repeat(64) }, "decision_fkey"],
      "for more than a minute": [{ seconds: 61 }, "check"],
      "for no time at all": [{ seconds: 0 }, "check"],
    } as const;
    for (const [what, [wrong, by]] of Object.entries(no))
      await assert.rejects(give(wrong), { message: "Refused by permissions_" + by }, what);
    // One question never has two decisions either.
    await assert.rejects(give({ question: first.question }), { code: "resource.conflict" });
  });
  await t.test("the role that locks rows cannot change one of them", async () => {
    await place.rules([
      { id: "a", reason: "Never applies.", effect: "deny", when: { resource_ids: [thing("wsp")] } },
    ]);
    const locks = uncounted(
      pool({ db: { ...cfg.db, ...superuser, options: "-c role=af_policy_hold" } }),
    );
    try {
      for (const [table, column] of [
        ["control.tenants", "id"],
        ["control.organizations", "id"],
        ["control.projects", "id"],
        ["control.project_environments", "id"],
        ["control.role_grants", "id"],
        ["control.users", "id"],
        ["control.auth_sessions", "id"],
        ["policy.active_rules", "tenant_id"],
      ] as const) {
        const as = (sql: string) =>
          scoped(locks, cfg, { tenant, actor: place.person.id }, (tx) => tx.query(sql));
        const { rowCount } = await as(`SELECT ${column} FROM ${table} FOR SHARE`);
        assert.ok(rowCount! >= 1, table);
        await assert.rejects(as(`UPDATE ${table} SET ${column}=${column}`), no, table);
        await assert.rejects(as(`DELETE FROM ${table}`), no, table);
      }
      // Of other organizations and persons it sees nothing.
      await scoped(locks, cfg, { tenant, actor: place.person.id }, async (tx) => {
        const { rows } = await tx.query(
          `SELECT (SELECT count(*)::int FROM control.tenants) AS tenants,
 (SELECT count(*)::int FROM control.users) AS users,
 (SELECT count(*)::int FROM control.projects WHERE tenant_id<>$1) AS projects`,
          [tenant],
        );
        assert.deepEqual(rows, [{ tenants: 1, users: 1, projects: 0 }]);
      });
    } finally {
      await locks.end();
    }
  });
  await t.test("a record that somebody asked is their own, in a session of theirs", async () => {
    const { person, owner: other, sessions, org } = place;
    const write = (change: Record<string, unknown>, actor = person.id) => {
      const row: Record<string, unknown> = {
        id: uuid(),
        tenant_id: org.tenant,
        user_id: person.id,
        session_id: sessions.get(person.id),
        session_ref: person.principal.sessionRef,
        mfa_fresh: true,
        asked_hash: "sha256:" + "0".repeat(64),
        ...change,
      };
      const names = Object.keys(row);
      return scoped(f.db, cfg, { tenant: org.tenant, actor }, (tx) =>
        tx.query(
          `INSERT INTO policy.asked (${names.join(",")}) VALUES (${names.map((_, i) => "$" + (i + 1)).join(",")})`,
          Object.values(row),
        ),
      );
    };
    await write({});
    for (const change of [
      { tenant_id: far.org.tenant },
      { user_id: other.id },
      { session_id: sessions.get(other.id) },
      { session_id: uuid() },
      { asked_at: new Date() },
      { taken_by: "x" },
      { used_at: new Date() },
    ])
      await assert.rejects(write(change), no, JSON.stringify(change));
    // It can end before its five minutes are over, with the browser session, and never after them.
    const { rows } = await s.root.query<{ now: Date }>("SELECT now() AS now");
    const now = rows[0]!.now;
    const at = (seconds: number) => ({ expires_at: new Date(now.getTime() + seconds * 1000) });
    await write(at(60));
    for (const seconds of [-1, 310]) await assert.rejects(write(at(seconds)), { code: "23514" });
    await f.beyond(
      `UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='signed_out' WHERE user_id=$1`,
      [person.id],
    );
    await assert.rejects(write({}), no);
  });
  await t.test("each statement sees what has been committed before it", async () => {
    const levels = await scoped(policy, cfg, { tenant }, async (tx) => {
      await see(tx, { actor: place.person.id });
      return (await tx.query("SHOW transaction_isolation")).rows;
    });
    assert.deepEqual(levels, [{ transaction_isolation: "read committed" }]);
  });
});

test("the commands for the rules and the programs", async (t) => {
  const { name, drop } = await database();
  const admin = at(owner, name),
    root = at(owner, name, superuser);
  t.after(async () => {
    await Promise.all([admin.end(), root.end()]);
    await drop();
  });
  await migrate(admin);
  const active = async () =>
    (
      await root.query(
        `SELECT v.version FROM policy.active_rules a JOIN policy.rule_versions v ON v.id=a.rule_id`,
      )
    ).rows.map((r) => r.version as number);
  assert.deepEqual(await active(), []);
  const { version } = reviewed;
  assert.equal((await activate(admin)).changed, true);
  assert.equal((await activate(admin)).changed, false);
  const later = { ...reviewed, version: version + 1 };
  // Two at the same moment, and one of them has nothing left to do.
  const both = await Promise.all([activate(admin, later), activate(admin, later)]);
  assert.deepEqual(both.map((r) => r.changed).sort(), [false, true]);
  for (const [value, why] of [
    [reviewed, /nothing goes back/],
    [{ ...later, rules: reviewed.rules.slice(1) }, /with another content/],
    [{ ...later, version: version + 2, bundle_id: "another" }, /nothing goes back/],
    [
      {
        ...later,
        version: version + 2,
        scope: "tenant",
        tenant_id: external("tnt"),
        rules: [{ id: "a", reason: "Never applies.", effect: "deny", when: { modes: ["ask"] } }],
      },
      /no rules of the platform/,
    ],
  ] as const)
    await assert.rejects(activate(admin, value), why);
  // A version that is there already with another content, and does not count yet.
  await root.query(
    `INSERT INTO policy.rule_versions (id,bundle_id,version,hash,bundle)
 VALUES ($1,$2,$3,'sha256:'||encode(sha256('{}'),'hex'),'{}')`,
    [uuid(), reviewed.bundle_id, version + 2],
  );
  await assert.rejects(
    activate(admin, { ...later, version: version + 2 }),
    /is there already, with another content/,
  );
  assert.deepEqual(await active(), [version + 1]);
  const key = randomBytes(32).toString("base64url");
  const add = { name: "broker", key, actions: ["run.create"] };
  const id = await addProgram(admin, add);
  await assert.rejects(addProgram(admin, { ...add, name: "other" }), /already/);
  await assert.rejects(
    addProgram(admin, { ...add, key: randomBytes(32).toString("base64url") }),
    /already/,
  );
  await endProgram(admin, id);
  await assert.rejects(endProgram(admin, id), /ended already/);
});
