// The evidence store hears of every scope of every case, in order, and only what it has confirmed counts.
// The vault is made up (test/fake-vault.mjs) and compares scopes with the reference rules of the contract.
// The relay looks at the cases of everybody, so this has a database to itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { external, internal, uuid } from "../../src/common/ids";
import { migrate } from "../../src/db/migrate";
import { pool, scoped } from "../../src/db/transaction";
import { EvidenceVault } from "../../src/vault/client";
import type { Json } from "../../src/vault/document";
import { evidenceLimits } from "../../src/vault/limits";
import { Registrations } from "../../src/vault/registrations";
import { utc } from "../../src/vault/request";
import { fakeVault, type Behaviour, type FakeVault, type HeldCase, type Received } from "../vault";
import { sink } from "../fixtures";
import { database, move } from "./database";
import { killed, leaving } from "./lost";
import { uncounted } from "./plans";
import {
  cfg,
  owner,
  setup,
  waitFor,
  worker,
  type Answer,
  type Person,
  type Place,
  type Setup,
} from "./setup";
import { source } from "./synthetic-evidence";
const said = (a: Answer) => [a.status, a.code];
const silent = [503, "evidence.store_unavailable"];
const scope = { purpose: "exercise", source_ids: [source] };
const other = "sha256:" + "1".repeat(64);
const example = JSON.parse(
  readFileSync(
    "../../packages/contracts/fixtures/evidence/envelope/valid/process.envelope.json",
    "utf8",
  ),
) as { [member: string]: Json };
const limits = { call: 2000, place: 500 };
interface Row {
  readonly vault_id: string | null;
  readonly compared: boolean;
  readonly due: boolean;
  readonly tries: number;
  readonly stopped_code: string | null;
  readonly registered_revision: number | null;
  readonly sources_verified_revision: number | null;
  readonly scope_revision: number;
}
// A question to the store, and its answer. No result: nobody could write down what came back.
interface Told {
  readonly request_id: string;
  readonly operation: string;
  readonly try: number;
  readonly revision: number;
  readonly result: string | null;
  readonly code: string | null;
  readonly held_version: string | null;
  readonly conflict_id: string | null;
  readonly custody_id: string | null;
  readonly sources_enrolled: readonly string[] | null;
  readonly sources_missing: readonly string[] | null;
}
const register = "case_scope.register",
  get = "case_scope.get",
  sources = "case_scope.confirm_sources";
async function started(t: TestContext) {
  const { name, drop } = await database();
  move(name);
  const admin = pool(owner);
  await migrate(admin);
  await admin.end();
  const v = fakeVault();
  v.change({ limit: 1 });
  const f = await setup({ evidence: v.connection, evidenceLimits: limits });
  const ends: (() => Promise<unknown>)[] = [];
  t.after(async () => {
    await Promise.all(ends.map((end) => end()));
    await f.close();
    v.end();
    await drop();
  });
  t.afterEach(() => v.behave());
  // One relay process, as far as this is concerned. Its statements are looked at like those of the API.
  // It looks at the store once and has no timer, unlike the real one. `clock` is the one of its connection.
  async function relay(
    at: FakeVault = v,
    db = pool(worker),
    now?: () => number,
    clock?: () => number,
  ) {
    const lines: string[] = [],
      log = sink((line) => void lines.push(line)),
      store = new EvidenceVault(at.relay, log, limits, clock);
    ends.push(() => db.end());
    await store.look();
    const r = new Registrations(db, worker, store, at.relay.signer.service, log, now);
    async function settle() {
      let n = 0;
      while (await r.step()) assert.ok(++n < 200, "It does not come to an end");
      // Without a fresh word of the store it does nothing, which looks as if there were nothing to do.
      assert.ok(store.listens, "The relay waits for the store, so it may not have finished");
      return n;
    }
    return { r, store, lines, settle };
  }
  return { v, f, relay, name };
}
// An organization with a case, opened and changed through the API as people do it.
async function office(f: Setup, v: FakeVault) {
  const owner = await f.person("Ama Mensah"),
    org = await f.seeded(owner),
    admin = await f.join(org, await f.person("Yaw Darko"), "security_admin"),
    lead = await f.join(org, await f.person("Efua Owusu"), "member"),
    body = { title: "Unexpected sign-ins", scope };
  const made = await admin.as("POST", org.url + "/cases", { body });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const role = { body: { role: "case_lead" } },
    member = `${org.url}/cases/${made.json.id}/members/${lead.wire}`;
  assert.equal((await admin.as("PUT", member, role)).status, 200);
  return desk(f, v, org, lead, made.json.id as string);
}
// One more case of an organization, opened by one of its administrators.
async function opened(f: Setup, v: FakeVault, { org, lead }: Office) {
  const admin = await f.join(org, await f.person("Kojo Mensah"), "security_admin"),
    body = { title: "Something else", scope },
    { status, json } = await admin.as("POST", org.url + "/cases", { body });
  assert.equal(status, 201, JSON.stringify(json));
  return desk(f, v, org, lead, json.id as string);
}
// One person alone, whose case names these sources.
async function workspace(f: Setup, v: FakeVault, source_ids: readonly string[]) {
  const who = await f.person("Akua Asante"),
    { json: made } = await who.as("PUT", "/api/v1/me/personal-workspace"),
    url = "/api/v1/orgs/" + made.id,
    body = { title: "My own machine", scope: { ...scope, source_ids } };
  const opened = await who.as("POST", url + "/cases", { body });
  assert.equal(opened.status, 201, JSON.stringify(opened.json));
  const tenant = internal("tnt", made.tenant_id as string)!;
  const uuid = internal("org", made.id as string)!;
  return desk(f, v, { url, tenant, uuid }, who, opened.json.id as string);
}
// One more case of the same person. In a workspace nobody can change the scope of one.
async function another(f: Setup, v: FakeVault, q: Office, source_ids: readonly string[]) {
  const body = { title: "Another", scope: { ...scope, source_ids } },
    { status, json } = await q.lead.as("POST", q.org.url + "/cases", { body });
  assert.equal(status, 201, JSON.stringify(json));
  return desk(f, v, q.org, q.lead, json.id as string);
}
async function desk(
  f: Setup,
  v: FakeVault,
  org: Place & { readonly url: string },
  lead: Person,
  case_id: string,
) {
  const url = `${org.url}/cases/${case_id}`,
    tenant_id = external("tnt", org.tenant),
    evidence_id = external("evd"),
    id = internal("case", case_id)!;
  // It arrives now. A personal workspace shows nothing from before its time.
  const [{ at }] = (await f.beyond("SELECT clock_timestamp() AS at")) as [{ at: Date }];
  v.hold(tenant_id, { ...example, tenant_id, evidence_id, ingest_time_utc: utc(at.getTime()) });
  v.verify(tenant_id);
  await f.app.get(EvidenceVault).look();
  let revision = 1;
  const ok = async (answer: Promise<Answer>) => {
    const a = await answer;
    assert.equal(a.status, 200, JSON.stringify(a.json));
    revision++;
  };
  const move = (to: "close" | "reopen") => () =>
    ok(lead.as("POST", url + "/" + to, { body: { reason: "Synthetic" } }));
  return {
    ...{ org, lead, url, case_id, id, tenant_id, evidence_id },
    see: (source_ids: string[]) =>
      ok(
        lead.as("PUT", url + "/scope", {
          body: { ...scope, source_ids, reason: "Synthetic" },
          revision,
        }),
      ),
    close: move("close"),
    reopen: move("reopen"),
    read: () => lead.as("GET", url + "/evidence"),
    confirmed: async () => (await lead.as("GET", url)).json.scope_confirmed as boolean,
    async row() {
      const [row] = await f.beyond(
        `SELECT v.vault_id,v.compared_at IS NOT NULL AS compared,v.due_at<=now() AS due,v.tries,
 v.stopped_code,c.registered_revision,c.sources_verified_revision,c.scope_revision FROM control.vault_cases v
 JOIN control.cases c ON c.id=v.case_id WHERE c.id=$1`,
        [id],
      );
      return row as Row;
    },
    async told() {
      const [row] = await f.beyond(
        `SELECT coalesce(json_agg(told ORDER BY asked_at),'[]') AS all FROM (
 SELECT r.request_id,r.operation,r.try,r.revision,r.asked_at,a.result,a.code,a.held_version,
 a.conflict_id,a.custody_id,a.sources_enrolled,a.sources_missing
 FROM control.vault_case_requests r
 LEFT JOIN control.vault_case_answers a USING (request_id) WHERE r.case_id=$1) told`,
        [id],
      );
      return row!.all as Told[];
    },
    due: () =>
      f.beyond("UPDATE control.vault_cases SET due_at=now()-interval '1 second' WHERE case_id=$1", [
        id,
      ]),
    // Until its next turn, from now on.
    async wait() {
      const [row] = await f.beyond(
        `SELECT round(extract(epoch FROM due_at-now())/3600)::int AS hours
 FROM control.vault_cases WHERE case_id=$1`,
        [id],
      );
      return row!.hours as number;
    },
    // Until its next turn, since both sides last agreed.
    async hours() {
      const [row] = await f.beyond(
        `SELECT round(extract(epoch FROM due_at-compared_at)/3600)::int AS hours
 FROM control.vault_cases WHERE case_id=$1`,
        [id],
      );
      return row!.hours as number;
    },
    held: () => v.scopes()[case_id],
    // What the vault holds, one word for each revision.
    versions: () => (v.scopes()[case_id]?.versions ?? []).map((e) => e.version + " " + e.status),
    registrations: () =>
      v.ledger().filter((e) => e.phase === "scope_registered" && e.case_id === case_id),
    asked: () => v.received().filter((r) => r.request.case_id === case_id),
  };
}
type Office = Awaited<ReturnType<typeof desk>>;
const of = (r: Received) => r.request.operation;
const tried = (told: readonly Told[]) => told.map((r) => [r.try, r.result, r.code, r.custody_id]);
const accesses = (f: Setup, q: Office) =>
  scoped(f.db, cfg, { tenant: q.org.tenant }, async (tx) => {
    const { rows } = await tx.query<{ outcome: string; code: string | null }>(
      `SELECT o.outcome,o.code FROM control.evidence_access_outcomes o
 JOIN control.evidence_access_records r USING (access_id,attempt) ORDER BY r.requested_at`,
    );
    return rows.map((r) => `${r.outcome} ${r.code}`);
  });

test("the evidence store hears of every scope", async (t) => {
  const { v, f, relay, name } = await started(t);
  const one = await relay();
  // The real one looks once a minute. What it heard counts for 150 seconds, and these tests take longer.
  t.beforeEach(() => one.store.look());

  await t.test("a case shows nothing until the store has confirmed its scope", async () => {
    const q = await office(f, v);
    assert.deepEqual(said(await q.read()), silent);
    assert.deepEqual(await accesses(f, q), ["refused scope_unconfirmed"]);
    assert.deepEqual([q.asked().length, await q.confirmed()], [0, false]);
    assert.equal(await one.settle(), 2);
    assert.deepEqual([q.versions(), await q.confirmed()], [["1 open"], true]);
    const a = await q.read();
    assert.deepEqual([a.status, a.json.data[0].evidence_id], [200, q.evidence_id]);
    // The relay speaks for itself, and names the decision that had allowed the change.
    const [entry, ...more] = q.registrations();
    assert.deepEqual(more, []);
    assert.deepEqual(
      [entry!.service_id, entry!.principal],
      [
        v.relay.signer.service,
        { ...entry!.principal, type: "service", id: v.relay.signer.service },
      ],
    );
    const created = (await f.trail(q.org)).find((e) => e.action === "case.created")!;
    assert.equal(entry!.decision_id, created.decision_id);
    assert.deepEqual(
      (await q.told()).map((r) => [
        r.operation,
        r.revision,
        r.result,
        r.held_version,
        r.custody_id,
      ]),
      [
        [register, 1, "confirmed", "1", entry!.custody_id],
        // This answer leaves no record there, because it gives nothing out.
        [sources, 1, "confirmed", "1", null],
      ],
    );
    // Then there is nothing to do.
    assert.equal(await one.settle(), 0);
  });
  await t.test("every change arrives, in order, also when the store was away", async () => {
    const q = await office(f, v);
    await one.settle();
    v.change({ serves: "reads" });
    await one.store.look();
    await q.see([source, "second"]);
    await q.see([source]);
    await q.close();
    await q.reopen();
    await q.close();
    // No try is used up while nobody listens.
    assert.equal(await one.r.step(), false);
    assert.deepEqual([(await q.row()).tries, q.versions().length], [0, 1]);
    // One's own record of who saw what stays closed as well, until both sides agree again.
    assert.deepEqual(said(await q.lead.as("GET", q.url + "/custody")), silent);
    v.change({ serves: "reads_and_statements" });
    await one.store.look();
    // Its sources are asked about once, and only for the newest one.
    assert.equal(await one.settle(), 6);
    // Closed, never revoked: nothing could follow that.
    assert.deepEqual(q.versions(), [
      "1 open",
      "2 open",
      "3 open",
      "4 closed",
      "5 open",
      "6 closed",
    ]);
    assert.equal(await q.confirmed(), true);
    assert.equal((await q.lead.as("GET", q.url + "/custody")).status, 200);
    assert.deepEqual(said(await q.read()), [409, "resource.conflict"]);
    assert.deepEqual(
      (await q.told()).map((r) => r.held_version),
      ["1", "1", "2", "3", "4", "5", "6", "6"],
    );
  });
  await t.test("a relay that has not heard of the store lately waits until it does", async () => {
    let ago = evidenceLimits.stale + 1000;
    const late = await relay(v, undefined, undefined, () => Date.now() - ago);
    ago = 0;
    const q = await office(f, v);
    assert.equal(await late.r.step(), false);
    // That is not the end of its work, and `settle` does not take it for that.
    await assert.rejects(late.settle(), /waits for the store/);
    const { tries, due, stopped_code } = await q.row();
    assert.deepEqual([tries, due, stopped_code, q.asked().length], [0, true, null, 0]);
    // Its next look is enough. Nothing was lost.
    await late.store.look();
    await late.settle();
    assert.deepEqual([q.asked().map(of), await q.confirmed()], [[register, sources], true]);
  });

  await t.test("the scope becomes narrower while somebody reads", async () => {
    const q = await office(f, v);
    await q.see([source, "second"]);
    await one.settle();
    v.behave({ about: '"evidence.list"', waits: 1000 });
    const n = q.asked().length,
      pending = q.read();
    await waitFor(async () => q.asked().length > n, 5000);
    await q.see(["second"]);
    await one.settle();
    assert.equal(await q.confirmed(), true);
    // The store may have released it under either scope. It is not shown.
    const a = await pending;
    assert.deepEqual(said(a), silent);
    assert.ok(!JSON.stringify(a.json).includes(q.evidence_id));
    assert.match((await accesses(f, q)).at(-1)!, /^refused (scope_changed|scope_stale)$/);
    v.behave();
    // What is no longer in the scope is not there.
    const now = await q.read();
    assert.deepEqual([now.status, now.json.data], [200, []]);
  });

  await t.test("the store said yes and nobody heard it", async () => {
    const q = await office(f, v);
    v.behave({ breaks: "dies" });
    assert.equal(await one.settle(), 1);
    v.behave();
    assert.deepEqual([q.versions(), await q.confirmed()], [["1 open"], false]);
    const { tries, due, stopped_code } = await q.row();
    assert.deepEqual([tries, due, stopped_code], [1, false, null]);
    const lost = [1, "failed", "call_ended", null];
    assert.deepEqual(tried(await q.told()), [lost]);
    // Not at once again. Then the store recognizes what it has.
    assert.equal(await one.settle(), 0);
    await q.due();
    assert.equal(await one.settle(), 2);
    assert.deepEqual([q.versions(), q.registrations().length], [["1 open"], 1]);
    assert.equal(await q.confirmed(), true);
    assert.deepEqual(tried(await q.told()), [
      lost,
      [2, "confirmed", null, null],
      [1, "confirmed", null, null],
    ]);
    assert.equal((await q.row()).tries, 0);
  });
  await t.test("the relay is killed between the yes of the store and its own record", async (t) => {
    const q = await office(f, v);
    v.behave({ about: q.tenant_id, waits: 1000 });
    await killed(t, "scopes", name, v.relay, () => q.asked().length > 0);
    // The client of the store may go on by itself. Nobody is left to hear its answer.
    await waitFor(async () => q.versions().length > 0, 10000);
    assert.equal(await q.confirmed(), false);
    v.behave();
    // Another relay waits until the first one has certainly given up, and then goes on.
    assert.equal(await one.settle(), 0);
    await q.due();
    assert.equal(await one.settle(), 2);
    assert.deepEqual([q.versions(), await q.confirmed()], [["1 open"], true]);
    assert.equal(q.registrations().length, 1);
    // Nobody could write down how the first try ended.
    assert.deepEqual(tried(await q.told()), [
      [1, null, null, null],
      [2, "confirmed", null, null],
      [1, "confirmed", null, null],
    ]);
  });
  await t.test("a question stays on record when nobody can write its answer down", async (t) => {
    const remote = leaving(worker, f.beyond),
      two = await relay(v, remote.db);
    for (const operation of [register, get, sources])
      for (const lost of ["relay", "database"]) {
        const q = await office(f, v),
          what = `${operation}, the ${lost} is gone`,
          compares = operation !== register;
        // While one is missing it is asked for again.
        if (operation === sources) v.enroll(q.tenant_id, []);
        if (compares) {
          await one.settle();
          await q.due();
        }
        const before = (await q.told()).length,
          asked = q.asked().length,
          arrived = () => q.asked().length > asked;
        // The store keeps no record of this refusal, so the question here is all that is left of it.
        v.behave({ about: q.tenant_id, waits: 1000, refuses: "lock_timeout" });
        if (lost === "relay") await killed(t, "scopes", name, v.relay, arrived);
        else {
          const step = assert.rejects(two.r.step(), { code: "dependency.unavailable" }, what);
          await waitFor(async () => arrived(), 5000);
          await remote.away();
          await step;
          remote.back();
        }
        v.behave();
        const [question, ...more] = (await q.told()).slice(before);
        assert.deepEqual(more, [], what);
        assert.deepEqual(
          [question!.operation, question!.try, question!.revision, question!.result],
          [operation, 1, 1, null],
          what,
        );
        const { access_id } = q.asked().at(-1)!.request;
        assert.equal(external("acc", question!.request_id), access_id, what);
        assert.ok(!v.ledger().some((e) => e.access_id === access_id), what);
        assert.equal(await q.confirmed(), compares, what);
        // The next try works, and says nothing about the one before.
        await q.due();
        assert.equal(await one.settle(), compares ? 1 : 2, what);
        assert.equal(await q.confirmed(), true, what);
        const custody_id = compares ? null : q.registrations()[0]!.custody_id;
        assert.deepEqual(
          tried((await q.told()).slice(before, before + 2)),
          [
            [1, null, null, null],
            [2, "confirmed", null, custody_id],
          ],
          what,
        );
      }
  });
  await t.test("nothing is asked that cannot be written down first", async (t) => {
    const q = await office(f, v),
      root = uncounted(pool(owner)),
      lines = one.lines.length;
    t.after(() => root.end());
    const rule = "ALTER POLICY asking ON control.vault_case_requests WITH CHECK ";
    await root.query(rule + "(false)");
    try {
      assert.equal(await one.settle(), 1);
    } finally {
      await root.query(rule + "(tenant_id=control.scope())");
    }
    assert.deepEqual([q.asked(), await q.told(), await q.confirmed()], [[], [], false]);
    const [line] = one.lines.slice(lines).filter((l) => l.includes("evidence.scope_not_prepared"));
    assert.equal(JSON.parse(line!).case_id, q.case_id);
    await q.due();
    assert.equal(await one.settle(), 2);
    assert.deepEqual([(await q.told()).length, await q.confirmed()], [2, true]);
  });
  await t.test("two relays at once register everything once", async () => {
    const two = await relay(),
      cases: Office[] = [];
    for (let i = 0; i < 4; i++) {
      const q = await office(f, v);
      await q.see([source, "second"]);
      cases.push(q);
    }
    await two.settle();
    for (const q of cases) await q.see([source]);
    await Promise.all([one.settle(), two.settle()]);
    // Each may have stopped looking while the other one was at work.
    await one.settle();
    for (const q of cases) {
      assert.deepEqual(q.versions(), ["1 open", "2 open", "3 open"]);
      assert.deepEqual([q.registrations().length, await q.confirmed()], [3, true]);
      assert.equal((await q.row()).stopped_code, null);
    }
  });

  await t.test("a try that failed is on record, and made again, later each time", async () => {
    const q = await office(f, v);
    let tries = 0;
    const failures: [Behaviour, string][] = [
      // The vault keeps no record of the first one.
      [{ refuses: "lock_timeout" }, "lock_timeout"],
      [{ refuses: "limit_exceeded" }, "limit_exceeded"],
      [{ refuses: "request_invalid" }, "request_invalid"],
      [{ refuses: "from_the_future" }, "unregistered_code"],
      [{ instead: { access_id: external("acc") } }, "answer_unusable"],
      [{ exits: 2 }, "vault_unreachable"],
      [{ hangs: true }, "call_stopped"],
    ];
    for (const [behaviour, code] of failures) {
      v.behave({ about: q.tenant_id, ...behaviour });
      await q.due();
      assert.equal(await one.settle(), 1, JSON.stringify(behaviour));
      const row = await q.row();
      assert.deepEqual(
        [row.tries, row.due, row.stopped_code, row.registered_revision],
        [++tries, false, null, null],
        JSON.stringify(behaviour),
      );
      const last = (await q.told()).at(-1)!;
      assert.deepEqual(
        [last.operation, last.try, last.result, last.code, last.held_version],
        [register, tries, "failed", code, null],
      );
      // Both sides know the request by the same name, and ours names the record that the vault made of
      // its refusal.
      const { access_id } = q.asked().at(-1)!.request,
        theirs = v.ledger().find((e) => e.access_id === access_id && e.phase === "release_refused");
      assert.equal(external("acc", last.request_id), access_id, code);
      assert.equal(last.custody_id, theirs?.custody_id ?? null, code);
    }
    const all = await q.told();
    assert.equal(all.length, failures.length);
    assert.deepEqual([all[0]!.custody_id, typeof all[1]!.custody_id], [null, "string"]);
    assert.deepEqual(said(await q.read()), silent);
    v.behave();
    // A change does not wait for the end of the pause.
    await q.see([source, "second"]);
    assert.equal(await one.settle(), 3);
    assert.equal(await q.confirmed(), true);
    assert.deepEqual(tried((await q.told()).slice(tries)), [
      [tries + 1, "confirmed", null, null],
      [1, "confirmed", null, q.registrations().at(-1)!.custody_id],
      [1, "confirmed", null, null],
    ]);
    // So is a comparison that was refused. It takes nothing back.
    v.behave({ about: q.tenant_id, refuses: "lock_timeout" });
    await q.due();
    assert.equal(await one.settle(), 1);
    const last = (await q.told()).at(-1)!;
    assert.deepEqual(
      [last.operation, last.try, last.result, last.code],
      [get, 1, "failed", "lock_timeout"],
    );
    assert.equal(await q.confirmed(), true);
    // The next one works. That it found nothing new is on record as well.
    v.behave();
    await q.due();
    const n = (await q.told()).length;
    assert.equal(await one.settle(), 1);
    assert.deepEqual(tried((await q.told()).slice(n)), [[2, "confirmed", null, null]]);
    assert.equal((await q.row()).tries, 0);
  });
  await t.test("an answer is on record, also when the case was stopped meanwhile", async () => {
    for (const refuses of ["lock_timeout", undefined]) {
      const q = await office(f, v),
        { late } = one.r.metrics;
      v.behave({ about: q.tenant_id, waits: 1000, ...(refuses && { refuses }) });
      const pending = one.settle();
      await waitFor(async () => q.asked().length > 0, 5000);
      await f.beyond(
        "UPDATE control.vault_cases SET stopped_at=now(),stopped_code='drill' WHERE case_id=$1",
        [q.id],
      );
      await pending;
      assert.equal(one.r.metrics.late, late + 1);
      const custody_id = q.registrations()[0]?.custody_id ?? null;
      assert.deepEqual(tried(await q.told()), [
        refuses ? [1, "failed", refuses, null] : [1, "confirmed", null, custody_id],
      ]);
      assert.equal(custody_id === null, !!refuses);
      // It is on record, and changes nothing.
      const { stopped_code, registered_revision } = await q.row();
      assert.deepEqual([stopped_code, registered_revision], ["drill", null]);
    }
  });
  await t.test("a case that cannot be prepared waits, and holds up nobody else's", async (t) => {
    const bad = await office(f, v),
      q = await office(f, v);
    await one.settle();
    // A test before this one makes the same relay log such a line as well.
    const earlier = one.lines.length;
    // Nothing that people can do leads here: the case names a revision of its scope that is not there.
    const newest = (n: number) =>
      f.beyond("UPDATE control.cases SET scope_revision=$2 WHERE id=$1", [bad.id, n]);
    // Also when this test fails, so that the next one finds every case in order.
    t.after(async () => {
      await newest(1);
      await bad.due();
      await one.settle();
    });
    await newest(2);
    const asked = [bad.asked().length, q.asked().length] as const;
    // On a slow machine its next turn can come before the others are through. So this counts its tries
    // and looks at how long it has to wait after the last one, by the clock of the database.
    const clock = async () => (await f.beyond("SELECT now()::text AS at"))[0]!.at as string;
    const waits = async (since: string) => {
      const [row] = await f.beyond(
        `SELECT v.tries,v.stopped_code,c.registered_revision AS confirmed,v.due_at BETWEEN
 $2::timestamptz+0.75*least(power(2,tries),$3)*interval '1 second'
 AND now()+least(power(2,tries),$3)*interval '1 second' AS fits
 FROM control.vault_cases v JOIN control.cases c ON c.id=v.case_id WHERE c.id=$1`,
        [bad.id, since, worker.retryCap],
      );
      const { tries, stopped_code, confirmed, fits } = row!;
      assert.deepEqual([fits, stopped_code, confirmed], [true, null, 1], JSON.stringify(row));
      return tries as number;
    };
    // Its turn comes before the other one's, first when a relay starts and compares everything.
    const next = await relay();
    let since = await clock();
    await next.settle();
    const tries = await waits(since);
    assert.ok(tries >= 1);
    assert.equal(next.r.metrics.failed, tries);
    assert.deepEqual([bad.asked().length, q.asked().length], [asked[0], asked[1] + 1]);
    // Then when both have something to do. One step for each: after its turn it is behind the other one.
    const { failed } = one.r.metrics;
    await bad.due();
    await q.see([source, "second"]);
    since = await clock();
    assert.equal(await one.r.step(), true);
    assert.deepEqual([one.r.metrics.failed, await q.confirmed()], [failed + 1, false]);
    assert.equal(await waits(since), tries + 1);
    assert.equal(await one.r.step(), true);
    assert.deepEqual([q.versions(), await q.confirmed()], [["1 open", "2 open"], true]);
    assert.equal(await one.r.step(), true);
    assert.equal((await q.row()).sources_verified_revision, 2);
    assert.deepEqual([one.r.metrics.failed, bad.asked().length], [failed + 1, asked[0]]);
    // The log names it each time. The store was not asked, so there is no question on record.
    const named = (lines: readonly string[]) =>
      lines
        .filter((l) => l.includes("evidence.scope_not_prepared"))
        .map((l) => JSON.parse(l))
        .map((l) => [l.case_id, l.error]);
    assert.deepEqual(named(next.lines), Array(tries).fill([bad.case_id, "TypeError"]));
    assert.deepEqual(named(one.lines.slice(earlier)), [[bad.case_id, "TypeError"]]);
    assert.equal((await bad.told()).length, 2);
    // Once it can be prepared again, everything goes on by itself.
    await newest(1);
    await bad.due();
    assert.equal(await one.settle(), 1);
    assert.deepEqual([await bad.confirmed(), (await bad.row()).tries], [true, 0]);
  });
  await t.test("both sides are compared at the start and once a day", async () => {
    const q = await office(f, v);
    await one.settle();
    const [{ n, missing }] = (await f.beyond(
      `SELECT count(*)::int AS n,count(*) FILTER (WHERE c.sources_verified_revision IS NULL)::int
 AS missing FROM control.vault_cases v JOIN control.cases c ON c.id=v.case_id
 WHERE v.stopped_at IS NULL`,
    )) as [{ n: number; missing: number }];
    const next = await relay(),
      before = v.received().length,
      told = (await q.told()).length;
    assert.equal(await next.settle(), n);
    const asked = v.received().slice(before);
    // Two cases from before have a source that is missing. There the question about the sources takes the
    // place of the comparison, because it compares as well.
    const many = (operation: string) => asked.filter((r) => of(r) === operation).length;
    assert.deepEqual([missing, many(sources), many(get)], [2, 2, n - 2]);
    assert.equal(new Set(asked.map((r) => r.request.case_id)).size, n);
    const nothing = { confirmed: 0, sourced: 0, stopped: 0, failed: 0, late: 0 };
    assert.deepEqual(next.r.metrics, { ...nothing, compared: n });
    // Each question is on record, also when it brought nothing new. It is not asked again.
    const [compared, ...more] = (await q.told()).slice(told);
    assert.deepEqual([compared!.operation, compared!.result], [get, "confirmed"]);
    assert.deepEqual([more, await next.settle()], [[], 0]);
    assert.equal(await q.hours(), 24);
    await q.due();
    assert.equal(await next.settle(), 1);
  });

  await t.test("when the two sides disagree, the case stops until a person decides", async () => {
    const version = (n: number, digest = other): HeldCase["versions"][number] => ({
      ...{ version: String(n), digest, status: "open", purpose: "exercise", resolution: "null" },
    });
    const conflict_id = external("acc").replace("acc", "cfl");
    const kinds: [string, (held: HeldCase) => HeldCase | undefined, string, boolean?][] = [
      // The last column: whether the scope changes here before the relay asks.
      ["ahead", (h) => ({ ...h, versions: [...h.versions, version(3)] }), "vault_ahead"],
      ["behind", (h) => ({ ...h, versions: h.versions.slice(0, 1) }), "vault_behind"],
      ["digest", (h) => ({ ...h, versions: [version(1), version(2)] }), "scope_digest_differs"],
      ["forgotten", () => undefined, "case_not_registered"],
      ["somebody else's", (h) => ({ ...h, tenant: external("tnt") }), "case_not_registered"],
      ["somebody else's", (h) => ({ ...h, tenant: external("tnt") }), "not_found", true],
      [
        "gap",
        (h) => ({ ...h, versions: h.versions.slice(0, 1) }),
        "scope_version_unregistered",
        true,
      ],
      ["skipped", (h) => ({ ...h, versions: [...h.versions, version(4)] }), "scope_stale", true],
      [
        "other next",
        (h) => ({ ...h, versions: [...h.versions, version(3)] }),
        "scope_conflict",
        true,
      ],
      [
        "revoked",
        (h) => ({ ...h, versions: [h.versions[0]!, { ...h.versions[1]!, status: "revoked" }] }),
        "scope_revoked",
        true,
      ],
      [
        "conflict",
        (h) => ({
          ...h,
          conflict: conflict_id,
          about: {
            conflict_id,
            scope_version: "2",
            registered_digest: h.versions[1]!.digest,
            offered_digest: other,
            recorded_at_utc: "2026-01-01T00:00:00Z",
          },
        }),
        "scope_conflict",
      ],
    ];
    for (const [kind, change, code, changes] of kinds) {
      const q = await office(f, v),
        what = `${kind} ${code}`;
      await q.see([source, "second"]);
      await one.settle();
      assert.equal((await q.read()).status, 200, what);
      const before = q.held()!;
      v.tamper((all) => {
        const now = change(before);
        if (now) all[q.case_id] = now;
        else delete all[q.case_id];
      });
      if (changes) await q.see([source]);
      else await q.due();
      const lines = one.lines.length;
      assert.equal(await one.settle(), 1, what);
      const row = await q.row();
      assert.deepEqual(
        [row.stopped_code, row.registered_revision, row.sources_verified_revision],
        [code, null, null],
        what,
      );
      const last = (await q.told()).at(-1)!;
      assert.deepEqual([last.result, last.code], ["differs", code], what);
      assert.equal(last.conflict_id, kind === "conflict" ? conflict_id : null);
      const alert = one.lines.slice(lines).find((l) => /security\.evidence_scope_differs/.test(l));
      assert.ok(alert && JSON.parse(alert).case_id === q.case_id, what);
      // Nobody asks the store for this case any more, neither for evidence nor with another scope.
      const n = q.asked().length;
      assert.deepEqual(said(await q.read()), silent, what);
      assert.equal(await q.confirmed(), false);
      await q.close();
      assert.equal(await one.settle(), 0, what);
      // A relay that starts anew does not begin again by itself either.
      assert.equal(q.asked().length, n, what);
      // A person has put it right at the store and says so here. Then everything goes on from there.
      v.tamper((all) => void (all[q.case_id] = before));
      await f.beyond(
        "UPDATE control.vault_cases SET stopped_at=NULL,stopped_code=NULL,tries=0,due_at=now() WHERE case_id=$1 AND stopped_at IS NOT NULL",
        [q.id],
      );
      await one.settle();
      assert.equal(await q.confirmed(), true, what);
      assert.equal(q.versions().at(-1), `${changes ? 4 : 3} closed`, what);
    }
    const again = await relay();
    await again.settle();
    assert.equal(again.r.metrics.stopped, 0);
  });
  await t.test("an organization that the store does not know yet waits until it does", async () => {
    const q = await office(f, v),
      strange = { about: q.tenant_id, refuses: "case_not_registered" };
    v.behave(strange);
    const { stopped } = one.r.metrics,
      lines = one.lines.length,
      warned = () =>
        one.lines.slice(lines).filter((l) => /"evidence\.organization_not_enrolled"/.test(l));
    assert.equal(await one.settle(), 1);
    const waits = async () => {
      const { compared, due, tries, stopped_code, registered_revision } = await q.row();
      return [compared, due, tries, stopped_code, registered_revision];
    };
    assert.deepEqual(await waits(), [false, false, 0, null, null]);
    assert.deepEqual([one.r.metrics.stopped, warned().length], [stopped, 1]);
    assert.equal(JSON.parse(warned()[0]!).case_id, q.case_id);
    assert.ok(!one.lines.slice(lines).some((l) => /security\./.test(l)));
    assert.deepEqual(said(await q.read()), silent);
    assert.deepEqual(tried(await q.told()), [[1, "failed", "case_not_registered", null]]);
    // Not again before a day has passed, because each question leaves a line there.
    assert.equal(await q.wait(), 24);
    assert.equal(await one.settle(), 0);
    await q.due();
    assert.equal(await one.settle(), 1);
    assert.deepEqual([await waits(), await q.wait()], [[false, false, 0, null, null], 24]);
    // A relay that starts asks once at once, and then waits as well.
    const next = await relay();
    await next.settle();
    assert.equal(q.asked().length, 3);
    assert.deepEqual([await next.settle(), await q.wait()], [0, 24]);
    // Before there was this rule, such a case stopped. Once a person lets it go on, it waits like any other.
    await f.beyond(
      "UPDATE control.vault_case_answers SET result='differs' WHERE case_id=$1 AND code='case_not_registered'",
      [q.id],
    );
    await q.due();
    assert.equal(await next.settle(), 1);
    assert.deepEqual([await waits(), await q.wait()], [[false, false, 0, null, null], 24]);
    // Somebody has enrolled a source of it. Nobody has to let anything go on.
    v.behave();
    const last = await relay();
    await last.settle();
    assert.deepEqual([q.versions(), await q.confirmed()], [["1 open"], true]);
    assert.equal((await q.read()).status, 200);
  });
  await t.test("a store that has forgotten an organization is no such case", async () => {
    // It had confirmed a scope of another case, or it had said something else that shows that it knew them.
    // With the last one its records were not intact, and the case has only a try that failed. Since then it
    // was started again, perhaps with an older copy.
    for (const [what, stops] of [
      ["confirmed", false],
      ["not_found", true],
      ["scope_conflict", true],
      ["vault_unverified", false],
    ] as const) {
      const p = await office(f, v);
      if (what !== "confirmed") v.behave({ about: p.tenant_id, refuses: what });
      // Once a scope is confirmed, the question about its sources follows at once.
      assert.equal(await one.settle(), what === "confirmed" ? 2 : 1, what);
      assert.equal((await p.row()).stopped_code, stops ? what : null, what);
      assert.equal((await p.told()).at(-1)!.code, what === "confirmed" ? null : what);
      v.restart();
      const q = await opened(f, v, p);
      v.behave({ about: p.tenant_id, refuses: "case_not_registered" });
      const lines = one.lines.length;
      // On a slow machine the try that failed may be due again as well.
      assert.ok((await one.settle()) >= 1, what);
      assert.equal((await q.row()).stopped_code, "case_not_registered", what);
      const alarms = () =>
        one.lines
          .slice(lines)
          .filter((l) => /security\.evidence_scope_differs/.test(l))
          .map((l) => JSON.parse(l).case_id);
      assert.ok(alarms().includes(q.case_id), what);
      if (what === "vault_unverified") {
        // The first case has only that try. It is asked about again, and stops as well.
        await p.due();
        await one.settle();
        assert.equal((await p.row()).stopped_code, "case_not_registered");
        assert.ok(alarms().includes(p.case_id));
      }
      v.behave();
    }
    // Every start of the store says this for a moment, also about an organization that it does not know.
    const early = await office(f, v);
    v.behave({ about: early.tenant_id, refuses: "lock_timeout" });
    assert.equal(await one.settle(), 1);
    v.behave({ about: early.tenant_id, refuses: "case_not_registered" });
    await early.due();
    assert.equal(await one.settle(), 1);
    const { tries, stopped_code } = await early.row();
    assert.deepEqual([tries, stopped_code, await early.wait()], [0, null, 24]);
    v.behave();
    // Only a case that was confirmed is asked about in the two other ways. So it stops also when nothing is
    // left of the answers that would show it.
    const p = await office(f, v);
    await one.settle();
    await f.beyond("DELETE FROM control.vault_case_answers WHERE case_id=$1", [p.id]);
    await p.due();
    v.behave({ about: p.tenant_id, refuses: "case_not_registered" });
    assert.equal(await one.settle(), 1);
    assert.equal(p.asked().at(-1)!.request.operation, get);
    assert.equal((await p.row()).stopped_code, "case_not_registered");
    v.behave();
    // The one about the sources needs the answer about the scope. So that goes while the question is under way.
    const w = await workspace(f, v, [source]);
    assert.equal(await one.r.step(), true);
    v.behave({ about: w.tenant_id, refuses: "case_not_registered", waits: 1000 });
    const asked = w.asked().length,
      settled = one.settle();
    await waitFor(async () => w.asked().length > asked, 5000);
    await f.beyond("DELETE FROM control.vault_case_answers WHERE case_id=$1", [w.id]);
    assert.equal(await settled, 1);
    assert.equal(w.asked().at(-1)!.request.operation, sources);
    // Its own answer is the only one that is left, so nothing showed that the store had known them.
    assert.deepEqual(
      (await w.told()).map((r) => [r.operation, r.result, r.code]),
      [
        [register, null, null],
        [sources, "differs", "case_not_registered"],
      ],
    );
    assert.equal((await w.row()).stopped_code, "case_not_registered");
  });
  await t.test("a difference that is found while somebody reads", async () => {
    const q = await office(f, v);
    await one.settle();
    v.behave({ about: '"evidence.list"', waits: 1000 });
    const n = q.asked().length,
      pending = q.read();
    await waitFor(async () => q.asked().length > n, 5000);
    const before = q.held()!;
    // Somebody stops the case, and the store still answers under the scope that this read named.
    await f.beyond(
      "UPDATE control.vault_cases SET stopped_at=now(),stopped_code='drill' WHERE case_id=$1",
      [q.id],
    );
    await f.beyond("UPDATE control.cases SET registered_revision=NULL WHERE id=$1", [q.id]);
    const a = await pending;
    assert.deepEqual(said(a), silent);
    assert.ok(!JSON.stringify(a.json).includes(q.evidence_id));
    assert.equal((await accesses(f, q)).at(-1), "refused scope_unconfirmed");
    assert.deepEqual(q.held(), before);
  });

  // ADR-0048, decision 5. The store says whose a source is, and nobody else can.
  const own = "my-own-machine";
  await t.test("a personal workspace shows its evidence once every source is its own", async () => {
    const q = await workspace(f, v, [source, own]),
      lines = one.lines.length;
    v.enroll(q.tenant_id, [source]);
    assert.equal(await one.settle(), 2);
    const { registered_revision, sources_verified_revision, stopped_code } = await q.row();
    assert.deepEqual(
      [registered_revision, sources_verified_revision, stopped_code],
      [1, null, null],
    );
    // The answer for each source is on record, under the ID by which the store was asked.
    const last = (await q.told()).at(-1)!;
    assert.deepEqual(
      [last.operation, last.result, last.held_version, last.sources_enrolled, last.sources_missing],
      [sources, "confirmed", "1", [source], [own]],
    );
    const { request } = q.asked().at(-1)!;
    assert.deepEqual(
      [request.access_id, request.purpose, request.scope_digest],
      [external("acc", last.request_id), "exercise", q.held()!.versions[0]!.digest],
    );
    const warned = one.lines
      .slice(lines)
      .filter((l) => l.includes("evidence.sources_not_enrolled"));
    assert.deepEqual(
      warned.map((l) => JSON.parse(l)).map((l) => [l.case_id, l.missing]),
      [[q.case_id, 1]],
    );
    // Nothing of it is shown, and the store is not even asked for it.
    const asked = q.asked().length;
    assert.deepEqual([said(await q.read()), await q.confirmed()], [silent, false]);
    assert.deepEqual(said(await q.lead.as("GET", q.url + "/custody")), silent);
    assert.deepEqual(
      [(await accesses(f, q)).at(-1), q.asked().length],
      ["refused sources_unverified", asked],
    );
    // The question comes again after a day and not before.
    assert.deepEqual([await one.settle(), (await q.row()).tries], [0, 0]);
    assert.equal(await q.hours(), 24);
    v.enroll(q.tenant_id, [source, own]);
    await q.due();
    assert.equal(await one.settle(), 1);
    assert.equal(await q.confirmed(), true);
    const a = await q.read();
    assert.deepEqual([a.status, a.json.data[0]?.evidence_id], [200, q.evidence_id]);
  });
  await t.test(
    "an answer is about one revision, and the next one is asked about anew",
    async () => {
      // In a workspace nobody can change a scope, so this is a managed organization.
      const q = await office(f, v),
        row = async () => {
          const { registered_revision, sources_verified_revision } = await q.row();
          return [registered_revision, sources_verified_revision];
        };
      await one.settle();
      assert.deepEqual(await row(), [1, 1]);
      await q.see([source, "second"]);
      assert.deepEqual(await row(), [1, 1]);
      v.behave({ about: sources, refuses: "lock_timeout" });
      assert.equal(await one.settle(), 2);
      assert.deepEqual(await row(), [2, 1]);
      v.behave();
      await q.due();
      assert.equal(await one.settle(), 1);
      assert.deepEqual(await row(), [2, 2]);
    },
  );
  await t.test("in a managed organization a missing source changes nothing", async () => {
    const all: Office[] = [],
      { failed } = one.r.metrics;
    for (let i = 0; i < 4; i++) {
      const q = await office(f, v);
      v.enroll(q.tenant_id, []);
      all.push(q);
    }
    // One question more for each, one after the other, and none of them finds the store busy.
    assert.equal(await one.settle(), 8);
    assert.equal(one.r.metrics.failed, failed);
    for (const q of all) {
      const row = await q.row();
      assert.deepEqual(
        [row.registered_revision, row.sources_verified_revision, row.stopped_code, row.tries],
        [1, null, null, 0],
      );
      assert.deepEqual([(await q.read()).status, await q.confirmed()], [200, true]);
      // After a day this question takes the place of the comparison, because it compares as well.
      await q.due();
    }
    assert.equal(await one.settle(), 4);
    for (const q of all) {
      assert.deepEqual(
        q
          .asked()
          .filter((e) => of(e).startsWith("case_scope"))
          .map(of),
        [register, sources, sources],
      );
      assert.equal((await q.read()).status, 200);
    }
  });
  await t.test("an answer about anything else is no answer", async () => {
    const q = await workspace(f, v, [source, own]);
    v.behave({ about: sources, refuses: "lock_timeout" });
    assert.equal(await one.settle(), 2);
    const [{ digest }] = q.held()!.versions as [HeldCase["versions"][number]],
      yes = [own, source].sort().map((source_id) => ({ source_id, enrolled: true })),
      registered = { status: "open", registered_at_utc: "2026-01-01T00:00:00Z" };
    const wrong: [string, Behaviour, string][] = [
      ["no source", { sources: { sources: [] } }, "answer_unusable"],
      ["one is left out", { sources: { sources: yes.slice(0, 1) } }, "answer_unusable"],
      [
        "one too many",
        { sources: { sources: [...yes, { source_id: "z", enrolled: true }] } },
        "answer_unusable",
      ],
      ["another order", { sources: { sources: [...yes].reverse() } }, "answer_unusable"],
      [
        "another digest",
        { sources: { registered: { ...registered, scope_version: "1", scope_digest: other } } },
        "answer_unusable",
      ],
      [
        "another version",
        { sources: { registered: { ...registered, scope_version: "2", scope_digest: digest } } },
        "answer_unusable",
      ],
      // A code that nobody knows yet, and one that says what is wrong with the question.
      ["a new code", { refuses: "from_the_future" }, "unregistered_code"],
      ["another purpose", { refuses: "scope_outside_case" }, "scope_outside_case"],
    ];
    let tries = 1;
    for (const [what, behaviour, code] of wrong) {
      v.behave({ about: sources, ...behaviour });
      await q.due();
      assert.equal(await one.settle(), 1, what);
      const last = (await q.told()).at(-1)!,
        row = await q.row();
      assert.deepEqual(
        [last.operation, last.result, last.code, last.sources_enrolled, last.sources_missing],
        [sources, "failed", code, null, null],
        what,
      );
      // Neither a yes nor a no, and no reason to stop. It is asked again, later each time.
      assert.deepEqual(
        [row.sources_verified_revision, row.registered_revision, row.stopped_code, row.tries],
        [null, 1, null, ++tries],
        what,
      );
      assert.equal(row.due, false, what);
      assert.deepEqual(said(await q.read()), silent, what);
    }
    v.behave();
    await q.due();
    assert.equal(await one.settle(), 1);
    assert.equal((await q.read()).status, 200);
  });
  await t.test("a store that does not know the question hears it once a day", async () => {
    let now = Date.now();
    const later = await relay(v, undefined, () => now),
      all = [await office(f, v), await office(f, v), await workspace(f, v, [own])];
    v.change({ lacks: [sources] });
    const before = v.received().length,
      questions = () =>
        v
          .received()
          .slice(before)
          .filter((e) => of(e) === sources).length;
    const round = async () => {
      for (const q of all) await q.due();
      await later.settle();
      // The one that was refused comes again after a pause.
      for (const q of all) if ((await q.row()).tries) await q.due();
      await later.settle();
    };
    try {
      await round();
      assert.equal(questions(), 1);
      await round();
      assert.equal(questions(), 1);
      // Everything else goes on: both sides are compared, and nothing stops.
      for (const q of all) {
        const row = await q.row();
        assert.deepEqual([row.registered_revision, row.stopped_code, row.tries], [1, null, 0]);
        assert.equal(await q.hours(), 24);
        assert.equal(of(q.asked().at(-1)!), get);
      }
      assert.deepEqual([(await all[0]!.read()).status, said(await all[2]!.read())], [200, silent]);
      now += 86400_000;
      await round();
      assert.equal(questions(), 2);
      const refusals = v.ledger().filter((e) => e.outcome_code === "operation_unsupported");
      assert.equal(refusals.length, 2);
    } finally {
      v.change({ lacks: [] });
    }
    const logged = later.lines.filter((l) => l.includes("evidence.sources_not_supported"));
    assert.equal(logged.length, 2);
    // A newer store takes its place.
    now += 86400_000;
    await round();
    for (const q of all) assert.equal((await q.row()).sources_verified_revision, 1);
    assert.equal((await all[2]!.read()).status, 200);
  });
  const lost = (lines: readonly string[]) =>
    lines.filter((l) => l.includes("security.evidence_source_lost")).map((l) => JSON.parse(l));
  await t.test("a source that no longer belongs to its organization is an alarm", async () => {
    const from = one.lines.length,
      q = await workspace(f, v, [source, own]),
      p = await office(f, v);
    v.enroll(p.tenant_id, []);
    v.enroll(q.tenant_id, [source, own]);
    await one.settle();
    // The third one was never there, which is nothing special.
    await p.see([source, own, "third"]);
    const next = await another(f, v, q, [source, own, "third"]);
    await one.settle();
    assert.deepEqual(lost(one.lines.slice(from)), []);
    v.enroll(q.tenant_id, [source]);
    await next.due();
    assert.equal(await one.settle(), 1);
    const { request_id } = (await next.told()).at(-1)!;
    assert.deepEqual(
      lost(one.lines.slice(from)).map((l) => [l.case_id, l.request_id]),
      [[next.case_id, external("acc", request_id)]],
    );
    // A person has to look at it. The case itself does not stop, and shows nothing.
    assert.equal((await next.row()).stopped_code, null);
    assert.deepEqual(said(await next.read()), silent);
  });
  await t.test("also when it was another case for which the store had confirmed it", async () => {
    const from = one.lines.length,
      q = await workspace(f, v, [source, own]);
    v.enroll(q.tenant_id, [source, own]);
    await one.settle();
    v.enroll(q.tenant_id, [source]);
    const second = await another(f, v, q, [own]),
      // Never there, although another organization has one of the same name.
      other = await workspace(f, v, [own]);
    v.enroll(other.tenant_id, []);
    await one.settle();
    assert.deepEqual(
      lost(one.lines.slice(from)).map((l) => l.case_id),
      [second.case_id],
    );
    assert.deepEqual(said(await second.read()), silent);
    // The first case was confirmed before. Nobody asks about the same scope again, so it stays as it is.
    await q.due();
    assert.equal(await one.settle(), 1);
    assert.equal(of(q.asked().at(-1)!), get);
    assert.deepEqual([(await q.read()).status, await q.confirmed()], [200, true]);
  });
  await t.test("the store is asked only about a scope that it has confirmed", async () => {
    const q = await office(f, v);
    v.enroll(q.tenant_id, []);
    await one.settle();
    // Nothing that people can do leads here: the scope has changed under the same number.
    await f.beyond("UPDATE control.case_scopes SET source_ids='{changed}' WHERE case_id=$1", [
      q.id,
    ]);
    const n = q.asked().length;
    await q.due();
    assert.equal(await one.settle(), 1);
    // The other question would have opened a conflict there, and only a person can close that.
    assert.deepEqual(q.asked().slice(n).map(of), [get]);
    assert.deepEqual(
      [q.held()!.conflict, (await q.row()).stopped_code],
      [null, "scope_digest_differs"],
    );
  });

  await t.test("another store hears everything from the start", async (t) => {
    const second = fakeVault();
    t.after(() => second.end());
    second.change({ limit: 1 });
    const q = await office(f, v),
      p = await office(f, v);
    await q.see([source, "second"]);
    await one.settle();
    // It has never known one of the organizations. What the first one had confirmed for it says nothing here.
    second.behave({ about: p.tenant_id, refuses: "case_not_registered" });
    const moved = await relay(second);
    await moved.settle();
    const waiting = await p.row();
    assert.deepEqual(
      [waiting.vault_id, waiting.compared, waiting.tries, waiting.stopped_code],
      [second.connection.vault, false, 0, null],
    );
    const row = await q.row();
    // What the first one said about the sources counts here as little as what it said about the scope.
    assert.deepEqual(
      second.received().filter((e) => e.request.case_id === q.case_id && of(e) === sources).length,
      1,
    );
    assert.deepEqual(
      [row.vault_id, row.registered_revision, row.sources_verified_revision, row.stopped_code],
      [second.connection.vault, 2, 2, null],
    );
    assert.deepEqual(
      second.scopes()[q.case_id]!.versions.map((e) => e.version),
      ["1", "2"],
    );
    // Whoever still talks to the first one does not undo that.
    assert.equal(q.versions().length, 2);
  });

  await t.test("what the database refuses to the relay and to the API", async (t) => {
    const q = await office(f, v),
      p = await office(f, v);
    // With the rights of the relay, but these statements are not its own: it never sends them.
    const db = uncounted(pool(worker));
    t.after(() => db.end());
    const by =
      (who: typeof db, tenant: string | undefined) =>
      (text: string, values: unknown[] = []) =>
        scoped(who, cfg, tenant ? { tenant } : {}, (tx) => tx.query(text, values));
    const mine = by(db, q.org.tenant),
      api = by(f.db, q.org.tenant);
    const refused = (as: typeof mine, text: string, values: unknown[] = []) =>
      assert.rejects(as(text, values), { code: "42501" }, text);
    const confirm = "UPDATE control.cases SET registered_revision=1 WHERE id=$1";
    // Without an answer of the store there is no confirmation, whatever the relay believes.
    await refused(mine, confirm, [q.id]);
    const question = `INSERT INTO control.vault_case_requests (request_id,tenant_id,case_id,vault_id,
 operation,try,revision,digest) VALUES ($1,$2,$3,$4,'case_scope.register',1,1,$5)`;
    const answer = `INSERT INTO control.vault_case_answers (request_id,tenant_id,case_id,vault_id,result,
 held_version,held_digest) VALUES ($1,$2,$3,$4,'confirmed','1',$5)`;
    const request = uuid(),
      about = (o: Office, vault = "another") => [request, o.org.tenant, o.id, vault, other];
    // An answer needs its question, asked about the same case at the same store.
    const unasked = { code: "23503" };
    await assert.rejects(mine(answer, about(q)), unasked);
    await mine(question, about(q));
    await assert.rejects(mine(answer, about(q, "third")), unasked);
    await mine(answer, about(q));
    await refused(mine, confirm, [q.id]);
    for (const text of [question, answer]) await refused(mine, text, about(p));
    // It sees one organization at a time, and of a case nothing that people wrote.
    assert.equal((await mine("SELECT id FROM control.cases")).rowCount, 1);
    assert.equal((await mine("SELECT revision FROM control.case_scopes")).rowCount, 1);
    assert.equal((await mine("UPDATE control.vault_cases SET tries=0")).rowCount, 1);
    const nobody = by(db, undefined);
    for (const table of ["cases", "case_scopes", "vault_case_answers"])
      assert.equal((await nobody("SELECT tenant_id FROM control." + table)).rowCount, 0, table);
    for (const text of [
      "SELECT title FROM control.cases",
      "SELECT description FROM control.cases",
      "SELECT reason FROM control.case_scopes",
      "SELECT changed_by FROM control.case_scopes",
      "UPDATE control.cases SET scope_revision=2",
      "UPDATE control.case_scopes SET status='open'",
      "INSERT INTO control.vault_cases (case_id,tenant_id) SELECT case_id,tenant_id FROM control.vault_cases",
      "DELETE FROM control.vault_cases",
      "UPDATE control.vault_case_answers SET result='confirmed'",
      "DELETE FROM control.vault_case_answers",
      // Not even what it has asked itself, nor when that was.
      "SELECT 1 FROM control.vault_case_requests",
      "UPDATE control.vault_case_requests SET try=2",
      "DELETE FROM control.vault_case_requests",
      "INSERT INTO control.vault_case_requests (asked_at) VALUES (now())",
    ])
      await refused(mine, text);
    // The API says that there is something to do. How that went is not its business.
    for (const text of [
      confirm.replace("$1", "id"),
      "SELECT stopped_code FROM control.vault_cases",
      "UPDATE control.vault_cases SET tries=0",
      "UPDATE control.vault_cases SET stopped_at=NULL,stopped_code=NULL",
      "DELETE FROM control.vault_cases",
      "SELECT 1 FROM control.vault_case_answers",
      "INSERT INTO control.vault_case_answers (request_id) VALUES (gen_random_uuid())",
      "SELECT 1 FROM control.vault_case_requests",
      "INSERT INTO control.vault_case_requests (request_id) VALUES (gen_random_uuid())",
    ])
      await refused(api, text);
    await one.settle();
    assert.equal(await q.confirmed(), true);
  });
  await t.test("the database takes no word for a source but the store's", async (t) => {
    const q = await office(f, v);
    v.enroll(q.tenant_id, []);
    await one.settle();
    const db = uncounted(pool(worker));
    t.after(() => db.end());
    const by = (who: typeof db) => (text: string, values: unknown[]) =>
      scoped(who, cfg, { tenant: q.org.tenant }, (tx) => tx.query(text, values));
    const mine = by(db),
      verified = "UPDATE control.cases SET sources_verified_revision=1 WHERE id=$1";
    const refused = (what: string, as = mine) =>
      assert.rejects(as(verified, [q.id]), { code: "42501" }, what);
    const answered = async (vault: string, enrolled: unknown, missing: unknown, version = "1") => {
      const about = [uuid(), q.org.tenant, q.id, vault];
      await mine(
        `INSERT INTO control.vault_case_requests (request_id,tenant_id,case_id,vault_id,operation,try,
 revision,digest) VALUES ($1,$2,$3,$4,'case_scope.confirm_sources',1,1,$5)`,
        [...about, other],
      );
      await mine(
        `INSERT INTO control.vault_case_answers (request_id,tenant_id,case_id,vault_id,result,
 held_version,held_digest,sources_enrolled,sources_missing)
 VALUES ($1,$2,$3,$4,'confirmed',$5,$6,$7,$8)`,
        [...about, version, other, enrolled, missing],
      );
    };
    const vault = v.connection.vault;
    // The store has said no.
    await refused("one is missing");
    await answered(vault, [], []);
    await refused("it says nothing about the source of the case");
    await answered(vault, [source, own], []);
    await refused("it is about other sources");
    await answered("another", [source], []);
    await refused("another store says so");
    await answered(vault, [source], [], "2");
    await refused("it is about another revision");
    await assert.rejects(answered(vault, [source], null), { code: "23514" });
    await refused("the API says so itself", by(f.db));
    await f.beyond(
      "UPDATE control.vault_cases SET stopped_at=now(),stopped_code='drill' WHERE case_id=$1",
      [q.id],
    );
    await answered(vault, [source], []);
    await refused("the case has stopped");
    await f.beyond(
      "UPDATE control.vault_cases SET stopped_at=NULL,stopped_code=NULL WHERE case_id=$1",
      [q.id],
    );
    assert.equal((await mine(verified, [q.id])).rowCount, 1);
  });
  await t.test("the log names no scope, no person and no key", () => {
    const log = one.lines.join("");
    for (const event of ["scope_confirmed", "sources_confirmed", "sources_not_enrolled"])
      assert.ok(log.includes("evidence." + event), event);
    for (const text of [
      source,
      "my-own-machine",
      "exercise",
      "Synthetic",
      "sha256:",
      v.relay.signer.key.export({ format: "jwk" }).d!,
      v.relay.socket,
    ])
      assert.ok(!log.includes(text), text.slice(0, 12));
  });
});
