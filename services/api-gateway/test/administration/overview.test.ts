// What the overview says, held against what is in the tables. Nothing in it may be made up: what cannot
// be counted has no number, and what does not exist is called planned.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { operations } from "../../src/admin/app.module";
import { allowed, roles, rules, type Action, type Role } from "../../src/admin/authz/engine";
import { controls, registered, type Control } from "../../src/admin/overview/controls";
import { external, internal, uuid } from "../../src/common/ids";
import { configuration } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { Signs, type Kind } from "../../src/health/signs";
import { setup, quiet } from "../integration/setup";
import { uncounted } from "../integration/plans";
import { issuer } from "../issuer";
import { bureau, idle, parties, shared, type Bureau, type Colleague, type Options } from "./staff";
const reason = "Agreed with the people on duty today";
const minute = 60000;
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  t.after(() => f.close());
  await f.reset();
  return f;
}
// Nothing that other tests began runs out or begins while this one lets time pass.
async function settled(f: Bureau) {
  for (const statement of [
    "UPDATE control.notices SET withdrawn_at=now() WHERE withdrawn_at IS NULL",
    "UPDATE platform.approvals SET state='expired',closed_at=now() WHERE closed_at IS NULL",
    "UPDATE control.support_grants SET state='ended',ended_at=now(),ended_by='platform' WHERE state='active'",
    "UPDATE control.support_grants SET state='withdrawn' WHERE state='requested'",
  ])
    await f.root.query(statement);
}

test("the numbers follow what happens, and nothing is counted that nobody can count", async (t) => {
  const f = await office(t, { decided: { emergency_access: 90 } });
  const c = await setup();
  t.after(() => c.close());
  await settled(f);
  await f.root.query("DELETE FROM platform.audit_anchors");
  const owner = await f.colleague(["platform_owner"], "Petra Owner"),
    guard = await f.colleague(["security_administrator"], "Selma Security"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    nobody = await f.colleague([], "Nana Nobody");
  const url = "/admin/v1/overview";
  async function look() {
    f.clock.pass(61);
    const { rows } = await f.root.query<{ seq: string }>(
      "SELECT max(seq) AS seq FROM platform.audit_events",
    );
    const { json } = await sunny.as("GET", url);
    const numbers = new Map<string, number | null>(json.figures.map((x: any) => [x.key, x.value]));
    assert.equal(numbers.get("audit.entries"), Number(rows[0]!.seq));
    numbers.delete("audit.entries");
    return numbers;
  }
  let before = await look();
  // What is different from the last time, as it was asked for.
  async function changed(expected: Readonly<Record<string, number>>, what: string) {
    const after = await look();
    const found = [...after].flatMap(([key, value]) =>
      value === before.get(key) ? [] : [[key, (value ?? 0) - (before.get(key) ?? 0)]],
    );
    assert.deepEqual(Object.fromEntries(found), expected, what);
    before = after;
  }
  const boss = await c.person("Olivia Owner");
  const org = await c.organization(boss);
  await changed({ "organizations.active": 1, "users.active": 1, "users.new": 1 }, "customers");
  await boss.as("PUT", "/api/v1/me/personal-workspace", {});
  await changed({ "workspaces.personal": 1 }, "a personal workspace");
  const does = (who: Colleague, path: string, body: object = { reason }) =>
    who.as("POST", "/admin/v1" + path, { body });
  const asked = await does(sunny, "/support/access", {
    organization_id: org.id,
    purpose: "The build of the storefront fails since yesterday",
    minutes: 60,
  });
  assert.equal(asked.status, 201, JSON.stringify(asked.json));
  await changed({ "support.requested": 1 }, "support asks");
  await boss.as("POST", `${org.url}/support-access/${asked.json.id}/grant`, {});
  await changed({ "support.requested": -1, "support.active": 1 }, "the customer agrees");
  const urgent = await does(guard, "/support/emergency-access", {
    organization_id: org.id,
    resource: "projects",
    minutes: 30,
    reason,
  });
  await changed({ "approvals.waiting": 1 }, "security asks for an emergency access");
  await does(owner, `/approvals/${urgent.json.approval_id}/approve`, {});
  await changed(
    {
      "approvals.waiting": -1,
      "support.emergency": 1,
      "reviews.waiting": 1,
      "evidence.waiting": 1,
    },
    "the owner approves",
  );
  await does(guard, `/organizations/${org.id}/suspend`);
  await changed(
    { "organizations.active": -1, "organizations.suspended": 1, "reviews.waiting": 1 },
    "security suspends the organization",
  );
  await does(guard, `/users/${boss.wire}/disable`);
  await changed(
    { "users.active": -1, "users.disabled": 1, "reviews.waiting": 1 },
    "and the account of its owner",
  );
  const gone = await does(sunny, "/data-requests", {
    kind: "deletion",
    organization_id: org.id,
    reason,
  });
  await does(owner, `/approvals/${gone.json.approval_id}/approve`, {});
  await changed({ "data_requests.blocked": 1 }, "a deletion that nobody can carry out");
  const data = await does(sunny, "/data-requests", {
    kind: "export",
    organization_id: org.id,
    reason,
  });
  await does(owner, `/approvals/${data.json.approval_id}/approve`, {});
  await changed({ "data_requests.accepted": 1 }, "an export that waits for its service");
  await does(chief, "/notices", {
    kind: "announcement",
    title: "New regions",
    message: "Projects can live in two more regions from next month on.",
    reason,
  });
  await changed({ "notices.current": 1 }, "a notice");
  const newcomer = await f.colleague([], "Nora New");
  await changed({ "staff.active": 1 }, "somebody new on the staff");
  await f.beyond("UPDATE platform.users SET first_signed_in_at=NULL WHERE id=$1", [newcomer.id]);
  await changed({ "staff.active": -1, "staff.invited": 1 }, "who has never signed in");
  await does(guard, `/staff/${newcomer.wire}/suspend`);
  await changed(
    { "staff.invited": -1, "staff.suspended": 1, "reviews.waiting": 1 },
    "and is suspended",
  );
  const otto = await f.colleague(["platform_owner"], "Otto Owner");
  await changed({ "staff.active": 1, "staff.owners": 1 }, "a second owner");
  await f.beyond("UPDATE platform.users SET first_signed_in_at=NULL WHERE id=$1", [otto.id]);
  await changed(
    { "staff.active": -1, "staff.invited": 1, "staff.owners": -1 },
    "who was only invited",
  );
  const finding = uuid();
  await f.beyond(
    `INSERT INTO platform.findings (id,kind,target,found_at) VALUES ($1,'record_missing',$2,now())`,
    [finding, finding],
  );
  await changed({ "findings.open": 1 }, "a finding");
  // Nothing was ever anchored, so there is no number. That is not the same as zero.
  assert.equal(before.get("audit.unanchored"), null);
  await f.beyond(
    `INSERT INTO platform.audit_anchors (seq,entry_hash,anchored_at)
 SELECT seq,entry_hash,now() FROM platform.audit_events ORDER BY seq DESC LIMIT 1`,
  );
  // The look before this one wrote an entry of its own after its count.
  assert.equal((await look()).get("audit.unanchored"), 0);
  assert.equal((await look()).get("audit.unanchored"), 1);
  await f.root.query("DELETE FROM platform.audit_anchors");
  // Counted once a minute, however often somebody asks.
  const first = (await sunny.as("GET", url)).json;
  await c.person("Pat Person");
  const second = (await owner.as("GET", url)).json;
  assert.deepEqual([second.counted_at, second.figures], [first.counted_at, first.figures]);
  assert.equal((await nobody.as("GET", url)).code, "auth.forbidden");
  for (const figure of first.figures) assert.ok(figure.title && figure.counts, figure.key);
});

test("a service is as well as its own signs say", async (t) => {
  // An identity provider inside this process, which the test can take away.
  const idp = await issuer(parties);
  const f = await office(t, { issuer: idp, real: false });
  await idle(f);
  const ines = await f.colleague(["infrastructure_administrator"], "Ines Infra");
  const look = async (key: string) => {
    const { json } = await ines.as("GET", "/admin/v1/services");
    return json.services.find((s: any) => s.key === key);
  };
  const states = async (...keys: string[]) =>
    Promise.all(keys.map(async (k) => (await look(k)).state));
  // Nobody has said that they run. This API is answering, so it does.
  assert.deepEqual(
    await states("customer_api", "relay", "mail", "administration", "database", "staff_identity"),
    ["down", "down", "down", "working", "working", "working"],
  );
  assert.match((await look("relay")).note, /90 seconds/);
  assert.equal((await look("administration")).processes, 1);
  const databases = {
    customer_api: uncounted(pool(configuration(process.env))),
    administration: uncounted(pool(shared)),
    relay: uncounted(pool(configuration(process.env, "relay"))),
  } satisfies Record<Kind, unknown>;
  t.after(() => Promise.all(Object.values(databases).map((db) => db.end())));
  const one = new Signs(databases.customer_api, "customer_api", quiet),
    two = new Signs(databases.customer_api, "customer_api", quiet),
    relay = new Signs(databases.relay, "relay", quiet);
  for (const signs of [one, two, relay]) await signs.start();
  assert.deepEqual(await states("customer_api", "relay", "mail"), Array(3).fill("working"));
  const api = await look("customer_api");
  assert.equal(api.processes, 2);
  assert.ok(Math.abs(Date.parse(api.seen_at) - Date.now()) < minute);
  // One ends in order and is gone at once. The other one falls silent.
  await one.stop();
  assert.equal((await look("customer_api")).processes, 1);
  await f.beyond(
    "UPDATE control.processes SET seen_at=now()-interval '91 seconds' WHERE kind='customer_api'",
  );
  assert.equal((await look("customer_api")).state, "down");
  await two.stop();
  // Something waits, and then it waits for too long.
  const event = uuid();
  await f.beyond(
    `INSERT INTO control.outbox_events (id,event,occurred_at) VALUES ($1,'{}',now()-interval '9 minutes')`,
    [event],
  );
  const queue = async (service: string, key: string) =>
    (await look(service)).queues.find((q: any) => q.key === key);
  assert.equal((await queue("relay", "events")).waiting, 1);
  assert.equal((await look("relay")).state, "working");
  await f.beyond(
    "UPDATE control.outbox_events SET occurred_at=now()-interval '11 minutes' WHERE id=$1",
    [event],
  );
  assert.equal((await look("relay")).state, "degraded");
  assert.match((await look("relay")).note, /ten minutes/);
  assert.equal((await look("mail")).state, "working", "Email has a queue of its own");
  await f.beyond(
    "UPDATE control.outbox_events SET dead_lettered_at=now(),attempts=10 WHERE id=$1",
    [event],
  );
  const given = await queue("relay", "events");
  assert.deepEqual([given.waiting, given.since, given.failed], [0, null, 1]);
  await f.beyond("DELETE FROM control.outbox_events WHERE id=$1", [event]);
  // A process speaks for its own kind and for no other.
  for (const [kind, db] of Object.entries(databases))
    for (const other of Object.keys(databases)) {
      const claim = db.query("INSERT INTO control.processes (id,kind) VALUES ($1,$2)", [
        uuid(),
        other,
      ]);
      if (kind === other) await claim;
      else await assert.rejects(claim, { code: "42501" }, kind + " speaks for " + other);
    }
  await databases.administration.query("UPDATE control.processes SET stopped_at=now()");
  const { rows } = await f.root.query(
    "SELECT DISTINCT kind FROM control.processes WHERE stopped_at IS NULL",
  );
  assert.ok(
    rows.some((r) => r.kind === "relay"),
    "It cannot declare another process ended",
  );
  await assert.rejects(databases.administration.query("DELETE FROM control.processes"), {
    code: "42501",
  });
  await relay.stop();
  await f.root.query("DELETE FROM control.processes");
  // The identity provider goes away. Its keys are asked for again after a while.
  idp.state.down = true;
  f.clock.pass(600);
  assert.equal((await look("staff_identity")).state, "down");
  idp.state.down = false;
  f.clock.pass(600);
  assert.equal((await look("staff_identity")).state, "working");
});

test("what does not exist yet has a phase and no number", async (t) => {
  const f = await office(t);
  await f.root.query("DELETE FROM control.evidence_store_state");
  const pavel = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const { services } = (await sunny.as("GET", "/admin/v1/services")).json;
  const missing = services.filter((s: any) => /planned|not_connected/.test(s.state));
  assert.deepEqual(
    missing.map((s: any) => [s.key, s.state, s.phase]),
    [
      ["evidence_store", "not_connected", "2"],
      ["tool_policy", "planned", "5A"],
      ["model_gateway", "planned", "6A"],
      ["agent_runs", "planned", "6B"],
      ["security_findings", "planned", "8A"],
      ["managed_execution", "planned", "9C"],
      ["monitoring", "planned", "10A"],
      ["support_tickets", "planned", "14B"],
      ["finance", "planned", "14C"],
      ["releases", "planned", "14D"],
    ],
  );
  for (const s of missing)
    assert.deepEqual([s.processes, s.seen_at, s.note, s.queues], [null, null, null, []], s.key);
  for (const s of services.filter((x: any) => !missing.includes(x))) assert.equal(s.phase, null);
  // The evidence store: what it would have to say is missing, what waits for it is real.
  const url = "/admin/v1/evidence-health";
  await f.root.query("DELETE FROM platform.audit_anchors");
  const { rows } = await f.root.query<{ waiting: string; since: Date | null }>(
    "SELECT count(*) AS waiting,min(created_at) AS since FROM platform.evidence_submissions",
  );
  const health = (await pavel.as("GET", url)).json;
  assert.deepEqual(health.store, {
    state: "not_connected",
    ingestion_lag: null,
    last_verified_at: null,
    coverage: null,
    unverified: null,
    unanswered_last_day: null,
  });
  assert.deepEqual(health.submissions, {
    waiting: Number(rows[0]!.waiting),
    since: rows[0]!.since?.toISOString() ?? null,
    submitted: 0,
  });
  assert.deepEqual(health.anchor, { last_sequence: null, anchored_at: null, entries_since: null });
  const [head] = await f.beyond(
    `INSERT INTO platform.audit_anchors (seq,entry_hash,anchored_at)
 SELECT seq,entry_hash,now() FROM platform.audit_events ORDER BY seq DESC LIMIT 1 RETURNING seq`,
  );
  const { anchor } = (await pavel.as("GET", url)).json;
  assert.deepEqual([anchor.last_sequence, anchor.entries_since], [Number(head!.seq), 0]);
  await f.root.query("DELETE FROM platform.audit_anchors");
  assert.equal((await sunny.as("GET", url)).code, "auth.forbidden");
});

test("the evidence store is as well as the customer API last found it", async (t) => {
  const f = await office(t);
  await idle(f);
  const pavel = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const db = uncounted(pool(configuration(process.env))),
    api = new Signs(db, "customer_api", quiet);
  t.after(() => db.end());
  await api.start();
  const verified = new Date(Date.now() - 60 * minute);
  // What the customer API wrote down, and how many seconds ago.
  const found = (row: object) => {
    const { ago, usable, listens, unverified, at } = {
      ...{ ago: 0, usable: true, listens: true, unverified: 0, at: verified },
      ...row,
    };
    return f.beyond(
      `INSERT INTO control.evidence_store_state (vault_id,looked_at,usable,listens,unverified,verified_at)
 VALUES ('vault-office',now()-$1*interval '1 second',$2,$3,$4,$5) ON CONFLICT (one) DO UPDATE SET
 looked_at=excluded.looked_at,usable=$2,listens=$3,unverified=$4,verified_at=$5 RETURNING 1`,
      [ago, usable, listens, unverified, at],
    );
  };
  const [counted] = await f.beyond(
    `SELECT count(*)::int AS n FROM control.evidence_access_outcomes WHERE finished_at>now()-interval '1 day'
 AND (outcome='unknown' OR code='vault_busy' OR (outcome='failed' AND process_end IS NOT NULL))`,
  );
  // The same word in both places, with a reason unless all is well, and nothing beyond these members.
  async function says(state: string, note: RegExp | null, numbers: [Date | null, number | null]) {
    const { services } = (await sunny.as("GET", "/admin/v1/services")).json,
      one = services.find((s: any) => s.key === "evidence_store");
    assert.deepEqual([one.state, one.phase, one.queues], [state, null, []]);
    if (note) assert.match(one.note, note);
    else assert.equal(one.note, null);
    const answer = (await pavel.as("GET", "/admin/v1/evidence-health")).json;
    assert.deepEqual(answer.store, {
      state,
      ingestion_lag: null,
      last_verified_at: numbers[0]?.toISOString() ?? null,
      coverage: null,
      unverified: numbers[1],
      unanswered_last_day: counted!.n,
    });
    assert.ok(!JSON.stringify([services, answer]).includes("vault-office"));
  }
  await found({});
  await says("working", null, [verified, 0]);
  // It has two looks to miss before anybody worries.
  await found({ ago: 140 });
  await says("working", null, [verified, 0]);
  await found({ ago: 160 });
  await says("down", /Nobody has looked/, [null, null]);
  await found({ unverified: 2 });
  await says("degraded", /not verified every organization lately, or it refuses one/, [
    verified,
    2,
  ]);
  await found({ unverified: 1, at: null });
  await says("degraded", /not verified every organization/, [null, 1]);
  await found({ listens: false });
  await says("degraded", /does not take/, [verified, 0]);
  await found({ usable: false, listens: false, unverified: null, at: null });
  await says("down", /does not answer, it is not the one .+ more time than .+ serves nobody/, [
    null,
    null,
  ]);
  // Who asks it is not there, so nobody knows how it is.
  await found({});
  await api.stop();
  await says("down", /customer API is down/, [null, null]);
  await f.root.query("DELETE FROM control.evidence_store_state");
  await f.root.query("DELETE FROM control.processes");
  // The administration can neither write what it shows nor look behind the number.
  const admin = uncounted(pool(shared));
  t.after(() => admin.end());
  for (const statement of [
    "INSERT INTO control.evidence_store_state (vault_id,usable,listens,unverified) VALUES ('x',true,true,0)",
    "UPDATE control.evidence_store_state SET usable=true",
    "DELETE FROM control.evidence_store_state",
    "SELECT vault_id FROM control.evidence_store_state",
    "SELECT outcome FROM control.evidence_access_outcomes",
  ])
    await assert.rejects(admin.query(statement), { code: "42501" }, statement);
  // And the customer API cannot use the way around the organizations that the number takes.
  await assert.rejects(db.query("SELECT control.unanswered_evidence_questions()"), {
    code: "42501",
  });
});

test("a release that runs before its migration says so, and shows the rest", async (t) => {
  const f = await office(t);
  const pavel = await f.colleague(["platform_auditor"], "Pavel Auditor");
  const table = "control.evidence_store_state",
    [last] = await f.beyond("SELECT * FROM control.migrations ORDER BY name DESC LIMIT 1");
  await f.beyond("DELETE FROM control.migrations WHERE name=$1 RETURNING 1", [last!.name]);
  try {
    await f.root.query(`ALTER TABLE ${table} RENAME TO evidence_store_later`);
    try {
      const { status, json } = await pavel.as("GET", "/admin/v1/services");
      assert.equal(status, 200, JSON.stringify(json));
      const note = (key: string) => {
        const { state, note } = json.services.find((s: any) => s.key === key);
        return [state, note];
      };
      assert.deepEqual(note("database"), ["degraded", "Its tables do not fit this release."]);
      const unsure = "Nobody can tell. The tables do not fit this release.";
      assert.deepEqual(note("evidence_store"), ["down", unsure]);
      const health = await pavel.as("GET", "/admin/v1/evidence-health");
      assert.equal(health.status, 200, JSON.stringify(health.json));
      const { state, ...rest } = health.json.store;
      assert.equal(state, "down");
      assert.deepEqual([...new Set(Object.values(rest))], [null]);
    } finally {
      await f.root.query("ALTER TABLE control.evidence_store_later RENAME TO evidence_store_state");
    }
  } finally {
    await f.beyond(
      "INSERT INTO control.migrations (name,digest,applied_at) VALUES ($1,$2,$3) RETURNING 1",
      [last!.name, last!.digest, last!.applied_at],
    );
  }
});

test("no answer of the administration can carry evidence or tell where it is", () => {
  // Names that a payload, an object in a store or a case would have.
  const suspicious =
    /payload|object_(key|ref)|bucket|storage|content|evidence_id|case_id|signature/;
  const found: string[] = [];
  const visit = (schema: any, path: string) => {
    for (const [name, member] of Object.entries<any>(schema?.properties ?? {})) {
      if (suspicious.test(name)) found.push(path + "." + name);
      visit(member, path + "." + name);
    }
    for (const next of [schema?.items, ...(schema?.anyOf ?? [])]) if (next) visit(next, path);
    if (/\^(evd|cas|exp|vrf)_/.test(schema?.pattern ?? "")) found.push(path);
  };
  for (const op of operations) if ("response" in op) visit(op.response, op.id);
  assert.deepEqual(found, []);
});

test("every way to stop something at once is registered, and none is undone as quickly", async (t) => {
  const f = await office(t);
  const { json } = await (
    await f.colleague(["platform_auditor"])
  ).as("GET", "/admin/v1/protective-controls");
  const listed = json.controls;
  // Nothing of class A is offered without being on the list.
  const offered = new Set(
    operations
      .flatMap((o) => [o.duty ?? []].flat())
      .filter((a) => rules[a as Action].class === "A"),
  );
  assert.deepEqual(new Set(listed.map((x: any) => x.action)), offered);
  for (const x of listed) {
    const can = (verb: "execute" | "approve" | "change", action: Action) =>
      roles.filter((r) => rules[action].cells[r]?.includes(verb));
    assert.deepEqual(x.roles, can("execute", x.action), x.key);
    assert.equal(x.can_execute, false, "The auditor stops nothing");
    if (!x.reversal) continue;
    const { action, class: of } = x.reversal as { action: Action; class: string };
    assert.notEqual(of, "A", x.key);
    assert.deepEqual(x.reversal.roles, can(of === "routine" ? "change" : "approve", action), x.key);
  }
  for (const role of roles) {
    const who = await f.colleague([role]);
    const seen = (await who.as("GET", "/admin/v1/protective-controls")).json.controls;
    for (const x of seen)
      assert.equal(x.can_execute, !!allowed(x.action, [role], ["execute"]), role + " " + x.key);
  }
  // A later part of the platform registers its own. What does not fit stops the start.
  const [suspend] = controls as [Control];
  assert.equal(registered([suspend], operations).length, 1);
  const wrong: Readonly<Record<string, readonly Control[]>> = {
    "the same key twice": [suspend, suspend],
    "an action that takes two people": [{ ...suspend, action: "organization.reinstate" }],
    "an operation that does something else": [{ ...suspend, operation: "disableUser" }],
    "an operation that does not exist": [{ ...suspend, operation: "stopEverything" }],
    "undone at once by one person": [
      { ...suspend, reversal: { action: "user.disable", operation: "disableUser" } },
    ],
    "undone by nothing that exists": [
      { ...suspend, reversal: { action: "organization.reinstate", operation: "disableUser" } },
    ],
  };
  for (const [name, list] of Object.entries(wrong))
    assert.throws(() => registered(list, operations), /Protective control/, name);
});

test("whether the platform can be governed is counted, not claimed", async (t) => {
  const f = await office(t, { decided: { cooling_off: 45 } });
  await f.empty();
  const url = "/admin/v1/governance/readiness";
  const petra = await f.colleague(["platform_owner", "super_administrator"], "Petra Owner");
  const look = async (g: Bureau = f, who: Colleague = petra) => {
    const { json, status } = await who.as("GET", url);
    assert.equal(status, 200, JSON.stringify(json));
    const { action: _, ...rest } = json.actions.find((a: any) => a.action === "staff.appoint");
    return { json, ...rest };
  };
  const one = await look();
  assert.deepEqual(one.json.owners, { active: 1, with_passkey: 0, with_two_passkeys: 0 });
  assert.deepEqual([one.proposers, one.deciders, one.alone], [1, 1, "possible"]);
  assert.ok(one.json.bootstrapped_at);
  assert.equal(one.json.recovery_open, false);
  assert.deepEqual(one.json.owner_decisions, [
    { key: "cooling_off", decided: true },
    { key: "emergency_access", decided: false },
    { key: "recovery_wait", decided: false },
  ]);
  // Class C never has one person decide, and every action that takes two people is there.
  for (const a of one.json.actions) {
    assert.equal(a.class, rules[a.action as Action].class);
    if (a.class === "C") assert.equal(a.alone, "never");
  }
  assert.deepEqual(
    one.json.actions.map((a: any) => a.action),
    Object.entries(rules).flatMap(([a, r]) => (/^[BC]$/.test(r.class) ? [a] : [])),
  );
  const key = async (person: string) =>
    f.beyond(
      `INSERT INTO platform.authenticators (id,user_id,provider_ref,kind,added_at,seen_at)
 VALUES ($1::uuid,$2,$1::uuid::text,'passkey',now(),now())`,
      [uuid(), person],
    );
  await key(petra.id);
  const otto = await f.colleague(["platform_owner"], "Otto Owner");
  await key(otto.id);
  await key(otto.id);
  const signed = (at: string) =>
    f.beyond(`UPDATE platform.users SET first_signed_in_at=${at} WHERE id=$1`, [otto.id]);
  await signed("NULL");
  assert.equal((await look()).json.owners.active, 1, "Whoever never signed in helps nobody");
  await signed("now()");
  assert.deepEqual((await look()).json.owners, {
    active: 2,
    with_passkey: 2,
    with_two_passkeys: 1,
  });
  // Two people could decide now. The mode ends with the next request, and then for good.
  const fiona = await f.colleague([], "Fiona Finance");
  await petra.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
    body: { role: "finance_administrator", reason },
  });
  assert.deepEqual([(await look()).deciders, (await look()).alone], [2, "ended"]);
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [otto.id]);
  assert.deepEqual([(await look()).deciders, (await look()).alone], [1, "ended"]);
  // Without the owner's decision nobody acts alone.
  await f.empty();
  const g = await office(t);
  const alone = await g.colleague(["platform_owner", "super_administrator"]);
  assert.equal((await look(g, alone)).alone, "undecided");
  // Somebody could agree and nobody could ask: what an operations recovery is for.
  await f.beyond(
    `UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of a test'
 WHERE user_id=$1 AND role='super_administrator'`,
    [alone.id],
  );
  const stuck = await look(g, alone);
  assert.deepEqual([stuck.proposers, stuck.deciders], [0, 1]);
  const sunny = await g.colleague(["customer_support_agent"]);
  assert.equal((await sunny.as("GET", url)).code, "auth.forbidden");
});

test("an owner stops a recovery, and nobody else does", async (t) => {
  const f = await office(t);
  const petra = await f.colleague(["platform_owner"], "Petra Owner"),
    selma = await f.colleague(["security_administrator"], "Selma Security"),
    nana = await f.colleague([], "Nana New");
  // As the ceremony leaves it.
  const day = 86400000;
  async function begun(effective: number, role: Role = "platform_owner") {
    const id = uuid(),
      at = f.clock.now();
    await f.beyond(
      `INSERT INTO platform.recoveries (id,outcome,role,user_id,request_hash,anchor,reason,requested_at,
 effective_at,lapses_at) VALUES ($1::uuid,'owner',$2,$3,sha256($1::uuid::text::bytea),'sha256:test',$4,$5,$6,$7)`,
      [
        id,
        role,
        nana.id,
        "The only owner has lost every key",
        new Date(at + effective - 2 * day),
        new Date(at + effective),
        new Date(at + effective + day),
      ],
    );
    return external("rcv", id);
  }
  const url = "/admin/v1/recoveries";
  const seen = async (who: Colleague, id: string) =>
    (await who.as("GET", url)).json.data.find((r: any) => r.id === id);
  const stop = (who: Colleague, id: string) =>
    who.as("POST", `${url}/${id}/cancel`, { body: { reason } });
  const id = await begun(day);
  const mine = await seen(petra, id);
  assert.deepEqual(
    [mine.state, mine.outcome, mine.role, mine.person, mine.can_cancel, mine.closed_at],
    ["waiting", "owner", "platform_owner", { staff_id: nana.wire, name: "Nana New" }, true, null],
  );
  assert.equal((await seen(selma, id)).can_cancel, false);
  assert.equal((await stop(selma, id)).code, "auth.forbidden");
  assert.equal((await stop(nana, id)).code, "auth.forbidden");
  const old = petra.session({ mfaAt: f.clock.seconds - 3600 });
  assert.equal(
    (await old("POST", `${url}/${id}/cancel`, { body: { reason } })).code,
    "auth.step_up_required",
  );
  assert.equal((await petra.as("GET", "/admin/v1/governance/readiness")).json.recovery_open, true);
  const before = await f.last();
  const done = await stop(petra, id);
  assert.equal(done.json.outcome, "executed", JSON.stringify(done.json));
  assert.match(done.json.review_id, /^rvw_/, "Somebody else looks at it afterwards");
  const after = await seen(petra, id);
  assert.deepEqual(
    [after.state, after.cancelled_by.staff_id, after.can_cancel],
    ["cancelled", petra.wire, false],
  );
  const [entry] = await f.trail(before);
  assert.deepEqual(
    [entry!.action, entry!.class, entry!.target_id, entry!.reason],
    ["recovery.cancel", "A", id, reason],
  );
  assert.equal((await stop(petra, id)).json.reason, "already_done");
  assert.equal((await stop(petra, external("rcv", uuid()))).code, "resource.not_found");
  // Still possible when the waiting period is over, and not when the time to finish it is.
  const due = await begun(-day / 2);
  assert.equal((await seen(petra, due)).state, "due");
  f.clock.pass((2 * day) / 1000);
  assert.equal((await seen(petra, due)).state, "lapsed");
  assert.equal((await stop(petra, due)).json.reason, "request_expired");
  // Whatever its code does, the administration can only stop one. It never starts or finishes any.
  const wire = internal("rcv", due)!;
  await assert.rejects(
    f.db.query("UPDATE platform.recoveries SET completed_at=now() WHERE id=$1", [wire]),
    { code: "42501" },
  );
  await assert.rejects(
    f.db.query(
      `INSERT INTO platform.recoveries (id,outcome,user_id,request_hash,anchor,reason,requested_at,
 effective_at,lapses_at) VALUES ($1,'single_operator',$2,sha256('x'),'a','A reason of its own',now(),
 now()+interval '1 day',now()+interval '2 days')`,
      [uuid(), nana.id],
    ),
    { code: "42501" },
  );
  await f.beyond("DELETE FROM platform.recoveries WHERE user_id=$1", [nana.id]);
});
