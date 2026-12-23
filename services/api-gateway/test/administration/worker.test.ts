// What the relay process does for the administration: it carries records to the trails of customers and
// into the platform's own, keeps a copy of the trail's head outside, and compares all of it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Pool } from "pg";
import { examine, readLine } from "../../src/admin/trail/document";
import { Anchors } from "../../src/admin/worker/anchors";
import { Checks } from "../../src/admin/worker/checks";
import { Copies } from "../../src/admin/worker/copies";
import { internal, uuid } from "../../src/common/ids";
import { pool } from "../../src/db/transaction";
import { tidy } from "../../src/outbox/housekeeping";
import { quiet, setup, sink, worker } from "../integration/setup";
import { failing, pretend } from "./faults";
import { bureau, type Options } from "./staff";
const reason = "Agreed with the people on duty today";
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  const c = await setup();
  const relay = pool(worker);
  await f.reset();
  t.after(async () => {
    await f.reset();
    await relay.end();
    await Promise.all([f.close(), c.close()]);
  });
  // Works until nothing is left, however much other tests have left behind.
  const drain = async (db: Pool = relay) => {
    const copies = new Copies(db, worker, quiet);
    const end = Date.now() + 60000;
    while (await copies.step()) assert.ok(Date.now() < end, "It never ends");
    return copies.metrics;
  };
  // A second attempt waits a while. Here it does not.
  const due = () =>
    f.root.query(
      "UPDATE platform.trail_records SET available_at=now() WHERE delivered_at IS NULL AND attempts>0",
    );
  const findings = async (open = true) =>
    (
      await f.root.query<{ kind: string; target: string; details: Record<string, unknown> }>(
        `SELECT kind,target,details FROM platform.findings
 WHERE (resolved_at IS NULL)=$1 ORDER BY found_at,id`,
        [open],
      )
    ).rows;
  return { f, c, relay, drain, due, findings };
}
type Office = Awaited<ReturnType<typeof office>>;
// Everything that an organization or a person has from the platform.
const from = <T extends { readonly details: Record<string, unknown> }>(rows: readonly T[]) =>
  rows.filter((r) => r.details.platform_record !== undefined);
async function suspended({ f, c }: Office, name: string) {
  const owner = await c.person("Olivia Owner");
  const org = await c.organization(owner, name);
  const security = await f.colleague(["security_administrator"], "Selma Security");
  const r = await security.as("POST", `/admin/v1/organizations/${org.id}/suspend`, {
    body: { reason },
  });
  assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
  return { owner, org, security, audit: r.json.audit_id as string };
}

test("everything that was decided about customers so far arrives with them", async (t) => {
  // In a complete run these are the decisions that every other file of this folder has made.
  const { f, relay, drain, findings } = await office(t);
  await drain();
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  const checks = new Checks(relay, quiet);
  const last = await f.last();
  while ((await checks.compare(), checks.metrics.entries < last));
  assert.deepEqual(await findings(), []);
});

test("a decision about a customer arrives in their trail once", async (t) => {
  const o = await office(t);
  const { f, c, drain } = o;
  await drain();
  const { org, owner, security, audit } = await suspended(o, "Northwind Labs");
  assert.deepEqual(from(await c.trail(org)), []);
  assert.deepEqual(await drain(), { delivered: 1, retried: 0, reads: 0 });
  const [entry, ...more] = from(await c.trail(org));
  assert.deepEqual(more, []);
  const [source] = (await f.trail()).filter((e) => e.id === audit);
  assert.partialDeepStrictEqual(entry, {
    action: "organization.suspended",
    actor_type: "platform",
    actor_id: security.wire,
    client_id: null,
    outcome: "allowed",
    reason_code: "allowed",
    policy_version: source!.policy_version,
    session_ref: source!.session_ref,
    correlation_id: source!.correlation_id,
    decision_id: null,
    target_type: "organization",
    target: org.id,
  });
  assert.equal(entry!.details.platform_record, audit);
  assert.equal(entry!.details.happened_at, source!.occurred_at);
  // Nothing is left to do, and doing it again changes nothing.
  assert.deepEqual(await drain(), { delivered: 0, retried: 0, reads: 0 });
  await f.beyond("UPDATE platform.trail_records SET delivered_at=NULL WHERE audit_id=$1", [
    internal("pae", audit),
  ]);
  assert.deepEqual(await drain(), { delivered: 1, retried: 0, reads: 0 });
  assert.equal(from(await c.trail(org)).length, 1);

  // A person has a trail of their own, and so has every organization that they belong to.
  const other = await c.organization(owner, "Harbor Systems");
  const r = await security.as("POST", `/admin/v1/users/${owner.wire}/disable`, {
    body: { reason },
  });
  assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
  assert.equal((await drain()).delivered, 3);
  const mine = from(await c.account(owner));
  assert.deepEqual(
    mine.map((e) => [e.action, e.details.platform_record]),
    [["account.disabled", r.json.audit_id]],
  );
  for (const place of [org, other])
    assert.deepEqual(
      from(await c.trail(place)).at(-1)!.details.platform_record,
      r.json.audit_id,
      place.name,
    );
});

test("whatever fails and whenever, a record ends with one copy in the trail", async (t) => {
  const o = await office(t);
  const { c, relay, drain, due } = o;
  await drain();
  const seen = new Set<string>();
  for (const when of ["before", "after"] as const)
    for (let at = 1; ; at++) {
      const { org } = await suspended(o, "Northwind Labs");
      const broken = failing(relay, at, when);
      const copies = new Copies(broken.db, worker, quiet);
      await copies.step().catch(() => undefined);
      if (broken.failed === undefined) {
        assert.ok(at > 10, "Too few statements failed: " + at);
        break;
      }
      seen.add(broken.failed.trim().split(/\s/)[0]!);
      assert.ok(from(await c.trail(org)).length <= 1);
      await due();
      await drain();
      assert.equal(from(await c.trail(org)).length, 1, `${when} statement ${at}: ${broken.failed}`);
    }
  for (const word of ["BEGIN", "SELECT", "INSERT", "UPDATE", "COMMIT"])
    assert.ok(seen.has(word), word);
});

test("several relay processes share the work", async (t) => {
  const o = await office(t);
  const { c, relay, drain } = o;
  await drain();
  const { org, owner, security } = await suspended(o, "Northwind Labs");
  for (let i = 0; i < 6; i++) {
    const r = await security.as("POST", `/admin/v1/users/${owner.wire}/sessions/revoke`, {
      body: { reason },
    });
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
  }
  const workers = [1, 2, 3].map(() => new Copies(relay, worker, quiet));
  await Promise.all(
    workers.map(async (w) => {
      while (await w.step());
    }),
  );
  await drain();
  // One for the suspension and one for each of the six, in a chain without a gap.
  const own = from(await c.trail(org));
  assert.equal(own.length, 7);
  assert.equal(new Set(own.map((e) => e.details.platform_record)).size, 7);
  assert.equal(from(await c.account(owner)).length, 6);
});

test("what support reads arrives in the platform's trail once", async (t) => {
  const o = await office(t);
  const { f, c, relay, drain } = o;
  await drain();
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const owner = await c.person("Olivia Owner");
  const org = await c.organization(owner);
  const asked = await sunny.as("POST", "/admin/v1/support/access", {
    body: { organization_id: org.id, purpose: "The build fails since yesterday", minutes: 60 },
  });
  const access = asked.json.id as string;
  await owner.as("POST", `${org.url}/support-access/${access}/grant`, {});
  const pass = (await sunny.as("POST", `/admin/v1/support/access/${access}/tickets`, {})).json
    .ticket as string;
  const read = () => c.ask(pass, "GET", "/support/v1/organization");
  await drain();
  const before = await f.last();
  // The same failures as with a record: before and after each statement.
  for (const when of ["before", "after"] as const)
    for (let at = 1; ; at++) {
      const answer = await read();
      assert.equal(answer.status, 200, JSON.stringify(answer.json));
      const mark = await f.last();
      // The first transaction looks for a record and finds none.
      const broken = failing(relay, at, when);
      await new Copies(broken.db, worker, quiet).step().catch(() => undefined);
      await drain();
      const copied = (await f.trail(mark)).filter((e) => e.action === "support.read");
      assert.equal(copied.length, 1, `${when} statement ${at}: ${broken.failed}`);
      if (broken.failed === undefined) break;
    }
  const entries = (await f.trail(before)).filter((e) => e.action === "support.read");
  const own = (await c.trail(org)).filter((e) => e.action === "support.read");
  assert.equal(entries.length, own.length);
  assert.partialDeepStrictEqual(entries[0], {
    actor_type: "staff",
    actor_id: sunny.wire,
    outcome: "allowed",
    class: null,
    authority: access,
    tenant_id: org.tenant_id,
    details: { operation: "getDelegatedOrganization" },
    correlation_id: own[0]!.correlation_id,
  });
  // The customer API wrote the customer's own entry in the moment of the read. Only the request itself
  // came with the relay process.
  assert.deepEqual(
    from(await c.trail(org)).map((e) => e.action),
    ["support.access_requested"],
  );
});

test("a customer who may not know yet finds everything in their trail later", async (t) => {
  const o = await office(t, { decided: { emergency_access: 150 } });
  const { f, c, relay, drain, findings } = o;
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    chief = await f.colleague(["platform_owner"], "Petra Owner");
  const owner = await c.person("Olivia Owner");
  const org = await c.organization(owner);
  const until = new Date(f.clock.now() + 2 * 86400000).toISOString();
  const asked = await guard.as("POST", "/admin/v1/support/emergency-access", {
    body: {
      organization_id: org.id,
      resource: "organization",
      minutes: 60,
      reason: "Synthetic danger for the data of this organization",
      delay: { until, obligation: "Order of a synthetic court, file 12" },
    },
  });
  await chief.as("POST", `/admin/v1/approvals/${asked.json.approval_id}/approve`, { body: {} });
  const access = (await guard.as("GET", "/admin/v1/support/access?organization_id=" + org.id)).json
    .data[0].id as string;
  const pass = (await guard.as("POST", `/admin/v1/support/access/${access}/tickets`, {})).json
    .ticket as string;
  assert.equal((await c.ask(pass, "GET", "/support/v1/organization")).status, 200);
  assert.equal((await c.ask(pass, "GET", "/support/v1/teams")).status, 403);
  await drain();
  // The platform's trail has both, and the customer's says nothing. That is no reason to worry.
  const known = (await f.trail()).filter((e) => e.authority === access);
  assert.deepEqual(
    known.map((e) => [e.action, e.outcome, e.code]),
    [
      ["support.ticket.issue", "allowed", null],
      ["support.read", "allowed", null],
      ["support.read", "denied", "out_of_scope"],
    ],
  );
  assert.deepEqual(from(await c.trail(org)), []);
  await new Checks(relay, quiet).compare();
  assert.deepEqual(await findings(), []);
  const waits = await f.beyond(
    "SELECT action,available_at FROM platform.trail_records WHERE subject_id=$1 AND delivered_at IS NULL ORDER BY audit_id",
    [org.tenant],
  );
  assert.deepEqual(
    waits.map((r) => [r.action, r.available_at.toISOString()]),
    ["support.emergency_access", "support.read", "support.read"].map((action) => [action, until]),
  );
  await f.beyond("UPDATE platform.trail_records SET available_at=now() WHERE subject_id=$1", [
    org.tenant,
  ]);
  await drain();
  assert.deepEqual(
    from(await c.trail(org))
      .map((e) => [e.action, e.actor_id, e.outcome, e.reason_code])
      .sort(),
    [
      ["support.emergency_access", chief.wire, "allowed", "allowed"],
      ["support.read", guard.wire, "allowed", "allowed"],
      ["support.read", guard.wire, "denied", "out_of_scope"],
    ],
  );
});

test("what does not arrive is reported until it does", async (t) => {
  const o = await office(t);
  const { f, c, relay, drain, findings } = o;
  await drain();
  const lines: string[] = [];
  const checks = new Checks(
    relay,
    sink((line) => lines.push(line)),
  );
  await checks.compare();
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  const { org, audit } = await suspended(o, "Northwind Labs");
  // It waits for a moment only, so there is nothing to say.
  await checks.compare();
  assert.deepEqual(await findings(), []);
  const late =
    "UPDATE platform.trail_records SET available_at=now()-interval '11 minutes' WHERE audit_id=$1";
  await f.beyond(late, [internal("pae", audit)]);
  assert.equal(await checks.compare(), 1);
  assert.equal(await checks.compare(), 0);
  assert.deepEqual(await findings(), [
    { kind: "record_overdue", target: audit, details: { problem: "not_delivered", attempts: 0 } },
  ]);
  assert.ok(lines.some((l) => l.includes("platform.finding") && l.includes(audit)));
  // Somebody closes it although it still waits, and it is there again.
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  assert.equal(await checks.compare(), 1);
  await drain();
  await checks.compare();
  assert.deepEqual(await findings(), []);

  // The copy is gone from the customer's trail, or a decision never left a record. One transaction that
  // is taken back again shows it, so the real trails stay whole.
  await pretend(f.root, async (root, db) => {
    await root.query(
      "DELETE FROM control.audit_events WHERE tenant_id=$1 AND actor_type='platform'",
      [org.tenant],
    );
    const again = new Checks(db, quiet);
    while ((await again.compare(), again.metrics.entries < (await f.last())));
    const open = await root.query(
      "SELECT kind,target,details FROM platform.findings WHERE resolved_at IS NULL",
    );
    assert.deepEqual(open.rows, [
      { kind: "record_missing", target: audit, details: { problem: "gone", kind: "tenant" } },
    ]);
    // Somebody has looked at it. The same is not news.
    await root.query("UPDATE platform.findings SET resolved_at=now()");
    const later = new Checks(db, quiet);
    while ((await later.compare(), later.metrics.entries < (await f.last())));
    assert.equal(later.metrics.findings, 0);
    await root.query("DELETE FROM platform.trail_records WHERE audit_id=$1", [
      internal("pae", audit),
    ]);
    const last = new Checks(db, quiet);
    while ((await last.compare(), last.metrics.entries < (await f.last())));
    const { rows } = await root.query(
      "SELECT target,details FROM platform.findings WHERE resolved_at IS NULL",
    );
    assert.deepEqual(rows, [{ target: audit, details: { problem: "never_written", kind: null } }]);
  });
  assert.deepEqual(await findings(), []);
  assert.equal(from(await c.trail(org)).length, 1);
});

test("the head of the trail stands in a file outside, and a trail that was changed does not agree", async (t) => {
  const o = await office(t);
  const { f, relay, findings } = o;
  const folder = await mkdtemp(join(tmpdir(), "anchors-"));
  t.after(() => rm(folder, { recursive: true }));
  // Anchors belong to one file, so this test begins with neither.
  await f.root.query("DELETE FROM platform.audit_anchors");
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  const file = join(folder, "trail.jsonl");
  const anchors = new Anchors(relay, file, quiet);
  const lines = async () => (await readFile(file, "utf8")).split("\n").filter(Boolean);
  const rows = async () =>
    (
      await f.root.query<{ seq: string }>("SELECT seq FROM platform.audit_anchors ORDER BY seq")
    ).rows.map((r) => Number(r.seq));
  const grow = async () => {
    await suspended(o, "Northwind Labs");
    return f.last();
  };
  const one = await grow();
  assert.equal(await anchors.anchor(), true);
  assert.equal(await anchors.anchor(), false);
  assert.deepEqual(await rows(), [one]);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const two = await grow();
  // Two processes at once write one line.
  const both = await Promise.all([anchors.anchor(), new Anchors(relay, file, quiet).anchor()]);
  assert.deepEqual(both.filter(Boolean), [true]);
  assert.deepEqual(await rows(), [one, two]);
  const kept = await lines();
  assert.deepEqual(
    kept.map((l) => readLine(l)!.sequence),
    [one, two],
  );
  // Not more often than once a minute, however often it is asked.
  await grow();
  const patient = new Anchors(relay, file, quiet);
  assert.deepEqual([await patient.step(), await patient.step()], [true, false]);
  assert.equal(patient.metrics.anchored, 1);

  // The process ended between the file and the database: the line gets its row.
  const three = (await rows()).at(-1)!;
  await f.beyond("DELETE FROM platform.audit_anchors WHERE seq=$1", [three]);
  assert.equal(await anchors.anchor(), false);
  assert.deepEqual(await rows(), [one, two, three]);

  // An entry was changed and the whole chain after it calculated anew. The file knows better, and no new
  // line confirms such a trail.
  await pretend(f.root, async (root, db) => {
    await root.query("UPDATE platform.audit_events SET entry_hash=sha256('another') WHERE seq=$1", [
      three,
    ]);
    const size = (await stat(file)).size;
    assert.equal(await new Anchors(db, file, quiet).anchor(), false);
    assert.equal((await stat(file)).size, size);
    const { rows: open } = await root.query(
      "SELECT kind,target,details->>'problem' AS problem FROM platform.findings WHERE resolved_at IS NULL",
    );
    assert.deepEqual(open, [
      { kind: "anchor_differs", target: String(three), problem: "other_digest" },
    ]);
  });
  await pretend(f.root, async (root, db) => {
    await root.query("DELETE FROM platform.audit_events WHERE seq>=$1", [three]);
    assert.equal(await new Anchors(db, file, quiet).anchor(), false);
    const { rows: open } = await root.query(
      "SELECT target,details->>'problem' AS problem FROM platform.findings WHERE resolved_at IS NULL",
    );
    assert.deepEqual(open, [{ target: String(three), problem: "entry_gone" }]);
  });

  // The file ends in the middle of a line, or cannot be used at all. Nothing is cut off or overwritten.
  await grow();
  await appendFile(file, '{"sequence":');
  const damaged = await readFile(file, "utf8");
  assert.equal(await anchors.anchor(), false);
  assert.equal(await readFile(file, "utf8"), damaged);
  assert.deepEqual(await findings(), [
    { kind: "anchor_overdue", target: "anchors", details: { problem: "unreadable" } },
  ]);
  await truncate(file, damaged.length - '{"sequence":'.length);
  assert.equal(await anchors.anchor(), true);
  assert.deepEqual(await findings(), []);
  const nowhere = new Anchors(relay, join(folder, "missing", "trail.jsonl"), quiet);
  await f.beyond("DELETE FROM platform.audit_anchors RETURNING seq");
  await grow();
  assert.equal(await nowhere.anchor(), false);
  assert.deepEqual(await findings(), [
    { kind: "anchor_overdue", target: "anchors", details: { problem: "ENOENT" } },
  ]);
  assert.equal(await anchors.anchor(), true);
  assert.deepEqual(await findings(), []);

  // Somebody took lines out of the file. The database remembers what stood there.
  const all = await lines();
  const newest = readLine(all.at(-1)!)!.sequence;
  await writeFile(file, all.slice(0, 1).join("\n") + "\n");
  assert.equal(await anchors.anchor(), true);
  const [gone] = await findings();
  assert.partialDeepStrictEqual(gone, {
    kind: "anchor_differs",
    target: String(newest),
    details: { problem: "lines_lost" },
  });
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  await rm(file);
  await grow();
  assert.equal(await anchors.anchor(), true);
  assert.equal((await findings()).length, 1);
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");

  // The offline check reads the same file.
  const { problem } = examine({}, await readFile(file, "utf8")).findings[0]!;
  assert.match(problem, /no complete export/);
});

test("a change of the trail is found, wherever it is", async (t) => {
  const o = await office(t);
  const { f, findings } = o;
  await f.root.query("UPDATE platform.findings SET resolved_at=now() WHERE resolved_at IS NULL");
  await suspended(o, "Northwind Labs");
  await suspended(o, "Harbor Systems");
  const last = await f.last();
  const target = last - 1;
  type Change = (query: (text: string, values: unknown[]) => Promise<unknown>) => Promise<unknown>;
  const cases: readonly [string, Change, readonly [string, string, string][]][] = [
    [
      "another reason",
      (q) =>
        q("UPDATE platform.audit_events SET reason='Nothing happened here at all' WHERE seq=$1", [
          target,
        ]),
      [["chain_broken", String(target), "changed"]],
    ],
    [
      "an entry less",
      (q) => q("DELETE FROM platform.audit_events WHERE seq=$1", [target]),
      [["chain_broken", String(target), "missing"]],
    ],
    [
      "a digest that fits the new content",
      (q) => q("UPDATE platform.audit_events SET entry_hash=sha256('x') WHERE seq=$1", [target]),
      [
        ["chain_broken", String(target), "changed"],
        ["chain_broken", String(target + 1), "unlinked"],
      ],
    ],
  ];
  for (const [name, change, expected] of cases)
    await pretend(f.root, async (root, db) => {
      await change((text, values) => root.query(text, values));
      const checks = new Checks(db, quiet);
      while ((await checks.compare(), checks.metrics.entries < last - 1));
      const { rows } = await root.query<{ kind: string; target: string; problem: string }>(
        `SELECT kind,target,details->>'problem' AS problem FROM platform.findings
 WHERE resolved_at IS NULL ORDER BY target::int`,
      );
      assert.deepEqual(
        rows.map((r) => [r.kind, r.target, r.problem]),
        expected,
        name,
      );
    });
  // The end was cut off. What is left is a whole chain, but the check remembers the entry and so does
  // an anchor.
  await pretend(f.root, async (root, db) => {
    const checks = new Checks(db, quiet);
    await checks.compare();
    await root.query(
      "INSERT INTO platform.audit_anchors (seq,entry_hash,anchored_at) SELECT seq,entry_hash,now() FROM platform.audit_events WHERE seq=$1 ON CONFLICT DO NOTHING",
      [last],
    );
    await root.query("DELETE FROM platform.audit_events WHERE seq>=$1", [target]);
    await checks.compare();
    const { rows } = await root.query<{ kind: string; target: string; problem: string }>(
      `SELECT kind,target,details->>'problem' AS problem FROM platform.findings
 WHERE resolved_at IS NULL ORDER BY kind`,
    );
    assert.deepEqual(
      rows.map((r) => [r.kind, r.target, r.problem]),
      [
        ["anchor_differs", String(last), "entry_gone"],
        ["chain_broken", String(last), "gone"],
      ],
    );
  });
  assert.deepEqual(await findings(), []);
});
test("what the administration no longer needs goes after a while, and nothing before that", async (t) => {
  const { f, c, relay } = await office(t);
  const who = await f.colleague(["customer_support_agent"], "Sunny Support");
  const org = await c.organization(await c.person("Olivia Owner"), "Northwind Labs");
  const grant = uuid();
  await f.root.query(
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,staff_id,
 staff_name,purpose,minutes,requested_at,lapses_at)
 VALUES ($1,$2,$3,'consent','withdrawn','organization',$4,'Sunny Support',$5,60,now(),now())`,
    [grant, org.tenant, org.uuid, who.id, reason],
  );
  const count = async (table: string, id: string) => {
    const column = table === "platform.idempotency_keys" ? "idem_key" : "id";
    const { rows } = await f.root.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE ${column}=$1`,
      [id],
    );
    return rows[0]!.n;
  };
  // Ages in days: the first is over the limit of its table, the second is not yet.
  const sorts: [table: string, ages: [number, number], insert: string, more?: unknown[]][] = [
    [
      "platform.idempotency_keys",
      [0, -1],
      `(scope_key,idem_key,request_hash,response_status,response_body,expires_at)
 VALUES ('fixture',$1,sha256('x'),200,'{}',now()-$2*interval '1 day')`,
    ],
    [
      "platform.support_tickets",
      [31, 29],
      `(id,token_hash,grant_id,staff_id,session_id,session_ref,created_at,expires_at)
 VALUES ($1::uuid,sha256(convert_to($1::uuid::text,'UTF8')),$3,$4,$1,'ses_fixture',now(),
  now()-$2*interval '1 day')`,
      [grant, who.id],
    ],
    [
      "platform.auth_sessions",
      [31, 29],
      `(id,user_id,issuer,sid_hash,client_id,first_seen_at,last_seen_at)
 VALUES ($1::uuid,$3,'https://issuer.test/realm',sha256(convert_to($1::uuid::text,'UTF8')),
  'forge-admin-console',
  now()-interval '40 days',now()-$2*interval '1 day')`,
      [who.id],
    ],
    [
      "platform.web_sessions",
      [8, 6],
      `(id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1::uuid,sha256(convert_to($1::uuid::text,'UTF8')),$3,$4,now(),now(),900,
  now()-$2*interval '1 day')`,
    ],
    [
      "platform.provider_jobs",
      [31, 29],
      `(id,realm,kind,subject_id,correlation_id,created_at,available_at,state,finished_at)
 VALUES ($1,'staff','end_sessions',$3,'req_test',now(),now(),'done',now()-$2*interval '1 day')`,
      [who.id],
    ],
    [
      "control.processes",
      [8, 6],
      "(id,kind,seen_at) VALUES ($1,'administration',now()-$2*interval '1 day')",
    ],
  ];
  const kept: [table: string, id: string][] = [],
    over: [table: string, id: string][] = [];
  const add = async (table: string, age: number, insert: string, more: unknown[], list = over) => {
    const id = randomUUID();
    await f.root.query("INSERT INTO " + table + " " + insert, [id, age, ...more]);
    list.push([table, id]);
    return id;
  };
  // A browser session belongs to one that is still there.
  let session = "";
  for (const [table, [old, young], insert, more = []] of sorts) {
    const own = table === "platform.web_sessions" ? [session, who.id] : more;
    await add(table, old, insert, own);
    const id = await add(table, young, insert, own, kept);
    if (table === "platform.auth_sessions") session = id;
  }
  // Work that failed for good stays until somebody has looked at it, and so does work that waits.
  for (const state of ["failed", "queued"])
    await add(
      "platform.provider_jobs",
      90,
      `(id,realm,kind,subject_id,correlation_id,created_at,available_at,state,finished_at)
 VALUES ($1,'staff','end_sessions',$3,'req_test',now(),now()+interval '1 day','${state}',
  ${state === "failed" ? "now()-$2*interval '1 day'" : "CASE WHEN $2::int=0 THEN now() END"})`,
      [who.id],
      kept,
    );
  for (const [table, id] of kept) {
    const column = table === "platform.idempotency_keys" ? "idem_key" : "id";
    const { rowCount } = await relay.query(`DELETE FROM ${table} WHERE ${column}=$1`, [id]);
    assert.deepEqual([table, rowCount], [table, 0], "Whatever runs as the relay");
  }
  await tidy(relay, quiet);
  for (const [table, id] of over) assert.equal(await count(table, id), 0, table);
  for (const [table, id] of kept) assert.equal(await count(table, id), 1, table);
  await f.root.query(
    "UPDATE platform.provider_jobs SET state='failed',finished_at=now() WHERE state='queued' AND subject_id=$1",
    [who.id],
  );
});
