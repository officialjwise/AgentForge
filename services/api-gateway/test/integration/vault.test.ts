// Evidence through a vault that is another process, from the request of a person to the records on both
// sides. The vault is made up (test/fake-vault.mjs). What counts here: nothing is shown without the
// vault's record of its release and ours of the outcome, and every other end is a clear refusal.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { external, internal } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { Accesses } from "../../src/modules/evidence/accesses";
import { Statements } from "../../src/modules/evidence/statements";
import { EvidenceVault } from "../../src/vault/client";
import { scopeDigest, type Json } from "../../src/vault/document";
import { Watch } from "../../src/vault/watch";
import { fakeVault, type Behaviour, type FakeVault, type Recorded } from "../vault";
import { killed, leaving } from "./lost";
import type { Reading } from "./reading-process";
import { cfg, quiet, setup, sink, waitFor, type Answer, type Setup } from "./setup";
import { source } from "./synthetic-evidence";
import { assigned, world, type World } from "./world";
const said = (a: Answer) => [a.status, a.code];
const missing = [404, "resource.not_found"];
const silent = [503, "evidence.store_unavailable"];
const example = JSON.parse(
  readFileSync(
    "../../packages/contracts/fixtures/evidence/envelope/valid/process.envelope.json",
    "utf8",
  ),
) as { [member: string]: Json };
interface Attempt {
  readonly access_id: string;
  readonly operation: string;
  readonly vault_id: string | null;
  readonly outcome: string | null;
  readonly code: string | null;
  readonly custody_id: string | null;
  readonly refusal_custody_id: string | null;
  readonly process_end: string | null;
  readonly process_exit: number | null;
  readonly duration_ms: number | null;
  readonly evidence_ids: readonly string[] | null;
  readonly open: boolean;
  readonly due: string | null;
}
const attempts = (f: Setup, w: World) =>
  scoped(f.db, cfg, { tenant: w.tenant }, async (tx) => {
    const { rows } = await tx.query<Attempt>(
      `SELECT r.access_id,r.operation,r.vault_id,o.outcome,o.code,o.custody_id,o.refusal_custody_id,
 o.process_end,o.process_exit,o.duration_ms,o.evidence_ids,p.access_id IS NOT NULL AS open,
 d.code AS due FROM control.evidence_access_records r
 LEFT JOIN control.evidence_access_outcomes o USING (access_id,attempt)
 LEFT JOIN control.evidence_access_open p USING (access_id,attempt)
 LEFT JOIN control.vault_statements_due d USING (access_id,attempt)
 WHERE r.policy_version<>'authz-fixture' ORDER BY r.requested_at,r.access_id`,
    );
    return rows;
  });
// Every try to tell the vault how an access ended. No result: nobody could write down what came back.
interface Stated {
  readonly statement_id: string;
  readonly try: number;
  readonly vault_id: string;
  readonly result: string | null;
  readonly code: string | null;
  readonly custody_id: string | null;
}
const statements = async (f: Setup, w: World) => {
  const [row] = await f.beyond(
    `SELECT coalesce(json_agg(stated ORDER BY asked_at),'[]') AS all FROM (
 SELECT r.statement_id,r.try,r.vault_id,r.asked_at,s.result,s.code,s.custody_id
 FROM control.vault_statement_requests r LEFT JOIN control.vault_statements s USING (request_id)
 WHERE r.tenant_id=$1) stated`,
    [w.tenant],
  );
  return row!.all as Stated[];
};
const tried = (all: readonly Stated[]) => all.map((s) => [s.try, s.result, s.code]);
const last = async (f: Setup, w: World) => (await attempts(f, w)).at(-1)!;
// How a call ended, as our own record says it.
const ending = (a: Attempt) => `${a.outcome} ${a.code} ${a.process_end} ${a.process_exit}`;

async function started(t: TestContext, limits: object = {}) {
  const v = fakeVault();
  t.after(() => v.end());
  v.change({ limit: 3 });
  const f = await setup({
    evidence: v.connection,
    evidenceLimits: { call: 4000, place: 150, ...limits },
  });
  t.after(() => f.close());
  t.afterEach(() => v.behave());
  const vault = f.app.get(EvidenceVault);
  return { v, f, look: () => vault.look(), vault };
}
// What the control plane is going to register for the case of a world.
function register(
  v: FakeVault,
  w: World,
  changes: { readonly scope_version?: string; readonly status?: string } = {},
) {
  const scope = {
    case_scope_version: "1",
    tenant_id: w.tenant_id,
    case_id: w.ids.case_id!,
    scope_version: "1",
    status: "open",
    purpose: "exercise",
    scope: {
      source_ids: [source],
      ingest_from_utc: "2020-02-01T00:00:00Z",
      ingest_until_utc: null,
      evidence_ranges: null,
    },
    ...changes,
  };
  v.register({ ...scope, digest: scopeDigest(scope) });
}
const add = (v: FakeVault, w: World, changes: { readonly [member: string]: Json } = {}) => {
  const evidence_id = external("evd");
  v.hold(w.tenant_id, { ...example, tenant_id: w.tenant_id, evidence_id, ...changes });
  return evidence_id;
};
// An organization with a case, one record of evidence and a vault that knows the scope.
async function place(f: Setup, v: FakeVault) {
  const w = await world(f);
  register(v, w);
  v.verify(w.tenant_id);
  const evidence_id = add(v, w);
  return { ...w, evidence_id, url: `${w.url}/cases/${w.ids.case_id}`, org: w };
}
type Place = Awaited<ReturnType<typeof place>>;
const list = (p: Place) => p.owner.as("GET", p.url + "/evidence");
const of = (v: FakeVault, a: Attempt) =>
  v.ledger().filter((e) => e.access_id === external("acc", a.access_id));
const phases = (entries: readonly Recorded[]) => entries.map((e) => e.phase);
// Whether an answer says anything about what the vault holds.
function saysNothing(p: Place, a: Answer) {
  assert.deepEqual(said(a), silent);
  assert.ok(!("data" in a.json) && a.json.retryable, JSON.stringify(a.json));
  assert.ok(!JSON.stringify(a.json).includes(p.evidence_id));
}

test("reading evidence through a vault", async (t) => {
  const { v, f, look, vault } = await started(t);
  const p = await place(f, v),
    other = await place(f, v);
  await look();

  await t.test("four records stand around every answer, in this order", async () => {
    const one = `${p.url}/evidence/${p.evidence_id}`;
    for (const [operation, url, names] of [
      ["evidence.list", p.url + "/evidence", true],
      ["evidence.get", one, true],
      ["evidence.get_raw", one + "/raw", true],
      ["custody.history", p.url + "/custody", false],
    ] as const) {
      const n = v.received().length;
      // The vault takes its time once the request is there. Ours is on record by then.
      v.behave({ waits: 700 });
      const pending = p.owner.as("GET", url);
      await waitFor(async () => v.received().length > n, 5000);
      const before = await last(f, p);
      assert.deepEqual([before.operation, before.outcome, before.open], [operation, null, true]);
      assert.deepEqual(of(v, before), []);
      const a = await pending;
      assert.equal(a.status, 200, operation + JSON.stringify(a.json));
      const after = await last(f, p),
        [attempted, completed, ...more] = of(v, after);
      assert.equal(after.access_id, before.access_id);
      assert.deepEqual(more, []);
      assert.deepEqual(phases([attempted!, completed!]), [
        "release_attempted",
        "release_completed",
      ]);
      assert.equal(ending(after), "completed null exited 0");
      assert.deepEqual(
        [after.vault_id, after.custody_id, after.refusal_custody_id, after.open, after.due],
        [v.connection.vault, attempted!.custody_id, null, false, null],
      );
      assert.ok(after.duration_ms! >= 700);
      if (names) {
        assert.deepEqual(attempted!.evidence_ids, [p.evidence_id]);
        assert.deepEqual(after.evidence_ids, [p.evidence_id]);
      }
      // Both sides name the same person and the same decision.
      assert.equal(attempted!.principal.id, p.owner.wire);
      const entry = (await f.trail(p)).filter((e) => e.action === "evidence.accessed").at(-1)!;
      assert.equal(attempted!.decision_id, entry.decision_id);
    }
  });
  await t.test("what it holds arrives, page by page", async () => {
    const q = await place(f, v),
      ids = [q.evidence_id, add(v, q), add(v, q)];
    await look();
    const seen: string[] = [];
    let cursor = "";
    for (let i = 0; i < 2; i++) {
      const a = await q.owner.as("GET", `${q.url}/evidence?limit=2${cursor}`);
      assert.equal(a.status, 200, JSON.stringify(a.json));
      seen.push(...a.json.data.map((e: { evidence_id: string }) => e.evidence_id));
      assert.equal(a.json.page.has_more, i === 0);
      cursor = "&cursor=" + a.json.page.next_cursor;
    }
    assert.deepEqual(seen, ids);
    const [first] = v.received().slice(-1);
    assert.deepEqual(Object.keys(first!.request.query).sort(), [
      "cursor",
      "event_types",
      "ingest_from_utc",
      "ingest_until_utc",
      "limit",
      "source_ids",
    ]);
    // A place in a list that the vault does not know any more is the caller's to correct.
    v.behave({ refuses: "cursor_invalid" });
    const a = await list(q);
    assert.deepEqual(
      [...said(a), a.json.errors?.[0]?.pointer],
      [422, "request.validation_failed", "/cursor"],
    );
  });
  await t.test("the timeline and a check are refused without asking the vault", async () => {
    const n = v.received().length;
    for (const ask of [
      () => p.owner.as("GET", p.url + "/timeline"),
      () => p.owner.as("POST", p.url + "/verifications", { body: {} }),
    ]) {
      assert.deepEqual(said(await ask()), silent);
      assert.equal(ending(await last(f, p)), "refused operation_unsupported null null");
    }
    assert.equal(v.received().length, n);
  });

  await t.test("nothing of another organization, whichever way it is asked for", async () => {
    const n = v.received().length;
    // Its case does not exist for a stranger. Nobody asks the vault about it.
    for (const path of ["/evidence", "/evidence/" + other.evidence_id, "/custody"])
      assert.deepEqual(said(await p.owner.as("GET", other.url + path)), missing);
    assert.equal(v.received().length, n);
    // Its evidence does not exist in one's own case. The vault says so and writes it down.
    const a = await p.owner.as("GET", `${p.url}/evidence/${other.evidence_id}`);
    assert.deepEqual(said(a), missing);
    const mine = await last(f, p);
    assert.equal(ending(mine), "refused not_found exited 3");
    const [refusal, ...more] = of(v, mine);
    assert.deepEqual(more, []);
    assert.equal(refusal!.phase, "release_refused");
    assert.deepEqual([mine.custody_id, mine.refusal_custody_id], [null, refusal!.custody_id]);
    // Nothing that this service could get wrong helps: the vault compares the case itself.
    const real = v.received().at(-1)!.request;
    const { access_id, ...rest } = real as never as Parameters<EvidenceVault["ask"]>[0];
    const question = {
      ...Object.fromEntries(
        Object.entries(rest).filter(([k]) =>
          /^(operation|case_id|tenant_id|scope_(version|digest)|principal|decision|purpose|reason|correlation_id|attempt|query)$/.test(
            k,
          ),
        ),
      ),
      access_id: external("acc"),
      idempotency_key: access_id,
    } as never as Parameters<EvidenceVault["ask"]>[0];
    for (const mixed of [{ tenant_id: other.tenant_id }, { case_id: other.ids.case_id! }]) {
      const o = await vault.ask({ ...question, access_id: external("acc"), ...mixed });
      assert.deepEqual([o.served, !o.served && o.code], [false, "case_not_registered"]);
    }
    // Nor does an answer from the vault that belongs to somebody else.
    v.behave({
      instead: {
        result: {
          item: {
            ledger_position: "1",
            envelope: { ...example, tenant_id: other.tenant_id, evidence_id: p.evidence_id },
            verification_policy_version: "1",
            retention: { state: "retained", policy_version: "1", hold_custody_ids: [] },
          },
        },
      },
    });
    const wrong = await p.owner.as("GET", `${p.url}/evidence/${p.evidence_id}`);
    saysNothing(p, wrong);
    const distrusted = await last(f, p);
    assert.equal(ending(distrusted), "failed outside_case exited 0");
    assert.ok(f.lines.some((l) => l.includes("security.evidence_outside_case")));
    // From now on nothing is asked for this case until its scope is confirmed anew.
    v.behave();
    const before = v.received().length;
    saysNothing(p, await list(p));
    assert.equal((await last(f, p)).code, "scope_distrusted");
    assert.equal(v.received().length, before);
  });

  await t.test("a custody history that mixes in another case is not shown", async () => {
    const q = await place(f, v),
      admin = await f.join(q.org, await f.person(), "security_admin");
    // A second case of the same organization, with the same person in charge.
    const scope = {
      purpose: "exercise",
      source_ids: [source],
      ingested_from: "2020-02-01T00:00:00Z",
    };
    const made = await admin.as("POST", q.org.url + "/cases", { body: { title: "Second", scope } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const second = made.json.id as string,
      url = `${q.org.url}/cases/${second}`;
    const lead = await admin.as("PUT", `${url}/members/${q.owner.wire}`, {
      body: { role: "case_lead" },
    });
    assert.equal(lead.status, 200, JSON.stringify(lead.json));
    register(v, { ...q.org, ids: { ...q.org.ids, case_id: second } });
    await f.confirm(second);
    await look();
    assert.equal((await list(q)).status, 200);
    assert.equal((await q.owner.as("GET", url + "/evidence")).status, 200);
    const elsewhere = v.ledger().filter((e) => e.case_id === second);
    assert.deepEqual(phases(elsewhere), ["release_attempted", "release_completed"]);
    // The history of the one names nothing of the other, and nothing of another organization.
    const history = () => q.owner.as("GET", q.url + "/custody");
    const right = await history();
    assert.equal(right.status, 200, JSON.stringify(right.json));
    const own = v.ledger().filter((e) => e.case_id === q.ids.case_id);
    assert.deepEqual(
      right.json.data.map((e: { id: string }) => e.id),
      own.slice(0, 2).map((e) => e.custody_id),
    );
    v.behave({ mixes: second });
    const wrong = await history();
    saysNothing(q, wrong);
    assert.ok(!JSON.stringify(wrong.json).includes(elsewhere[0]!.access_id));
    assert.equal(ending(await last(f, q)), "failed outside_case exited 0");
    // Until the scope is confirmed anew, nothing more is asked for this case.
    v.behave();
    saysNothing(q, await history());
    assert.equal((await last(f, q)).code, "scope_distrusted");
  });

  await t.test("a closed case shows no evidence, also when it closes in between", async () => {
    const q = await place(f, v);
    await look();
    const close = () => q.owner.as("POST", q.url + "/close", { body: { reason: "Done" } });
    v.behave({ waits: 1000 });
    const n = v.received().length,
      pending = list(q);
    await waitFor(async () => v.received().length > n, 5000);
    assert.equal((await close()).status, 200);
    const a = await pending;
    assert.deepEqual([...said(a), a.json.reason], [409, "resource.conflict", "case_closed"]);
    assert.ok(!JSON.stringify(a.json).includes(q.evidence_id));
    // The vault had released it. Its record stands, and ours says that nothing was shown.
    const late = await last(f, q),
      released = of(v, late);
    assert.deepEqual(phases(released), ["release_attempted", "release_completed"]);
    assert.equal(ending(late), "refused case_closed exited 0");
    assert.deepEqual([late.custody_id, late.evidence_ids], [released[0]!.custody_id, []]);
    v.behave();
    const before = v.received().length;
    assert.deepEqual(said(await list(q)), [409, "resource.conflict"]);
    // The vault has not heard of the closing, so it is not asked for the custody either.
    saysNothing(q, await q.owner.as("GET", q.url + "/custody"));
    assert.equal((await last(f, q)).code, "scope_unconfirmed");
    assert.equal(v.received().length, before);
    register(v, q, { scope_version: "2", status: "closed" });
    await f.confirm(q.ids.case_id!);
    assert.equal((await q.owner.as("GET", q.url + "/custody")).status, 200);
    assert.deepEqual(said(await list(q)), [409, "resource.conflict"]);
  });
  await t.test("whoever loses the right to ask sees nothing, also in between", async () => {
    const q = await place(f, v),
      viewer = await f.join(q, await f.person(), "member");
    await assigned(f, q.org, viewer, "case_viewer");
    await look();
    const url = `${q.url}/evidence/${q.evidence_id}`;
    assert.equal((await viewer.as("GET", url)).status, 200);
    v.behave({ waits: 1000 });
    const n = v.received().length,
      pending = viewer.as("GET", url);
    await waitFor(async () => v.received().length > n, 5000);
    await f.beyond(
      "UPDATE control.role_grants SET revoked_at=now(),revoked_by=$2 WHERE principal_id=$1",
      [viewer.id, q.owner.id],
    );
    const a = await pending;
    assert.deepEqual(said(a), missing);
    assert.ok(!JSON.stringify(a.json).includes(q.evidence_id));
    const lost = await last(f, q);
    assert.equal(ending(lost), "refused access_ended exited 0");
    assert.deepEqual(lost.evidence_ids, []);
    v.behave();
    // The next request does not reach the vault at all.
    const before = v.received().length;
    assert.deepEqual(said(await viewer.as("GET", url)), missing);
    assert.equal(v.received().length, before);
  });
  await t.test("without its custody record a read is worth nothing", async () => {
    const q = await place(f, v);
    await look();
    v.behave({ instead: { custody_id: null } });
    for (const path of ["/evidence", "/evidence/" + q.evidence_id, "/custody"]) {
      saysNothing(q, await q.owner.as("GET", q.url + path));
      assert.equal(ending(await last(f, q)), "unknown answer_unusable exited 0");
    }
    // The vault could not write it, so it released nothing.
    v.behave({ refuses: "custody_unavailable" });
    saysNothing(q, await list(q));
    const none = await last(f, q);
    assert.equal(ending(none), "failed custody_unavailable exited 4");
    assert.deepEqual([none.custody_id, none.refusal_custody_id], [null, null]);
    assert.deepEqual(of(v, none), []);
  });

  await t.test("every other end of a call is the same clear refusal", async () => {
    const q = await place(f, v);
    await look();
    const ends: [Behaviour, string, boolean][] = [
      // The last column: whether the vault has to be told that nobody knows.
      [{ exits: 1 }, "unknown call_ended exited 1", true],
      [{ exits: 2 }, "failed vault_unreachable exited 2", false],
      [{ exits: 3 }, "unknown answer_unusable exited 3", true],
      [{ exits: 4 }, "unknown answer_unusable exited 4", true],
      [{ exits: 5 }, "unknown answer_unusable exited 5", true],
      [{ exits: 9 }, "unknown answer_unusable exited 9", true],
      [{ dies: true }, "unknown call_ended signal null", true],
      [{ breaks: "half" }, "unknown answer_unusable exited 0", true],
      [{ breaks: "twice" }, "unknown answer_unusable exited 0", true],
      [{ breaks: "too_much" }, "unknown answer_unusable signal null", true],
      [{ breaks: "dies" }, "unknown call_ended signal null", true],
      // The whole answer was there, and too late to count.
      [{ breaks: "late" }, "unknown call_ended exited 1", true],
      [{ instead: { access_id: external("acc") } }, "unknown answer_unusable exited 0", true],
      [{ refuses: "lock_timeout" }, "failed lock_timeout exited 4", false],
      [{ refuses: "limit_exceeded" }, "failed limit_exceeded exited 4", false],
      [{ refuses: "request_expired" }, "refused request_expired exited 3", false],
      [{ refuses: "from_the_future" }, "refused unregistered_code exited 3", false],
    ];
    for (const [behaviour, expected, told] of ends) {
      const n = v.received().length;
      v.behave(behaviour);
      saysNothing(q, await list(q));
      const a = await last(f, q);
      assert.equal(ending(a), expected);
      assert.deepEqual([a.open, a.evidence_ids, a.custody_id], [false, [], null], expected);
      assert.equal(a.due, told ? a.code : null, expected);
      // Nobody asks a second time by themselves.
      assert.equal(v.received().length, n + 1, expected);
    }
    // Refusals that the vault recorded have the record of the vault, in the column for them.
    const all = await attempts(f, q),
      limit = all.find((a) => a.code === "limit_exceeded")!;
    assert.equal(limit.refusal_custody_id, of(v, limit)[0]!.custody_id);
    // The audit trail and the event have the outcome of each one, and no reason.
    const trail = (await f.trail(q)).filter((e) => e.action === "evidence.accessed");
    assert.equal(trail.length, ends.length);
    assert.ok(trail.every((e) => e.details.record_count === 0));
    assert.ok(!JSON.stringify(trail).includes("answer_unusable"));
  });
  await t.test("a refusal that the vault has no record of is on record here", async () => {
    // It never got the lock, or its own log is not the one it had verified.
    for (const code of ["lock_timeout", "vault_unverified"]) {
      const q = await place(f, v),
        one = "/evidence/" + q.evidence_id;
      await look();
      v.behave({ refuses: code, unrecorded: true });
      const asked = [
        ["evidence.list", "/evidence"],
        ["evidence.get", one],
        ["evidence.get_raw", one + "/raw"],
        ["custody.history", "/custody"],
      ] as const;
      for (const [operation, path] of asked) {
        saysNothing(q, await q.owner.as("GET", q.url + path));
        const a = await last(f, q);
        assert.deepEqual([a.operation, ending(a)], [operation, `failed ${code} exited 4`]);
        assert.deepEqual([a.custody_id, a.refusal_custody_id, a.evidence_ids], [null, null, []]);
        // It is finished, and the vault does not have to be told anything.
        assert.deepEqual([a.open, a.due], [false, null]);
      }
      assert.deepEqual(
        v.ledger().filter((e) => e.tenant_id === q.tenant_id),
        [],
      );
      const trail = (await f.trail(q)).filter((e) => e.action === "evidence.accessed");
      assert.deepEqual(
        trail.map((e) => [e.details.operation, e.details.outcome]),
        asked.map(([operation]) => [operation, "failed"]),
      );
    }
  });
  await t.test("a vault that hangs, is busy or away", async () => {
    const [slow, quick] = [await place(f, v), await place(f, v)];
    await look();
    v.behave({ about: slow.tenant_id, hangs: true });
    const pending = list(slow);
    const n = v.received().length;
    await waitFor(async () => v.received().length > n, 5000);
    const [second, fine] = await Promise.all([list(slow), list(quick)]);
    saysNothing(slow, second);
    assert.equal(fine.status, 200, JSON.stringify(fine.json));
    saysNothing(slow, await pending);
    assert.deepEqual((await attempts(f, slow)).map(ending).sort(), [
      "refused vault_busy not_started null",
      "unknown call_stopped our_limit null",
    ]);
    // It is started again: nobody listens, then it has not verified anything yet, then it serves.
    v.behave();
    v.change({ absent: true });
    v.restart();
    saysNothing(slow, await list(slow));
    assert.equal(ending(await last(f, slow)), "failed vault_unreachable exited 2");
    v.change({ absent: false });
    v.verify(slow.tenant_id, null);
    await look();
    const before = v.received().length;
    saysNothing(slow, await list(slow));
    assert.equal(ending(await last(f, slow)), "failed vault_verification_missing not_started null");
    assert.equal(v.received().length, before);
    v.verify(slow.tenant_id);
    await look();
    assert.equal((await list(slow)).status, 200);
  });
  await t.test("an organization that the vault has closed, whatever time it gives", async () => {
    const [q, other] = [await place(f, v), await place(f, v)];
    for (const [word, code] of [
      ["refusing", "vault_refuses_organization"],
      ["resting", "vault_verification_missing"],
      [null, "vault_verification_missing"],
    ] as const) {
      v.word(q.tenant_id, word);
      await look();
      const before = v.received().length;
      for (const path of ["/evidence", `/evidence/${q.evidence_id}`, "/custody"]) {
        saysNothing(q, await q.owner.as("GET", q.url + path));
        // It is on our record, and the vault has not heard of it.
        const a = await last(f, q);
        assert.equal(ending(a), `failed ${code} not_started null`, path);
        assert.deepEqual([a.open, a.due], [false, null]);
      }
      assert.equal(v.received().length, before);
      assert.equal((await list(other)).status, 200);
    }
    assert.equal((await attempts(f, q)).length, 9);
    // Nothing has to be started again when it says "ready", also while it verifies all of it anew.
    v.word(q.tenant_id, "ready");
    v.change({ again: { [q.tenant_id]: Date.now() - 1000 } });
    await look();
    assert.equal((await list(q)).status, 200);
  });
  await t.test("our own record of the outcome is missing: nothing is shown", async () => {
    const q = await place(f, v);
    await look();
    v.behave({ waits: 700 });
    const n = v.received().length,
      pending = list(q);
    await waitFor(async () => v.received().length > n, 5000);
    // Somebody holds the row that the second transaction has to take away.
    const held = await f.db.connect();
    let a: Answer;
    try {
      await held.query("BEGIN");
      await held.query("SELECT set_config('app.tenant_id',$1,true)", [q.tenant]);
      const { rowCount } = await held.query("DELETE FROM control.evidence_access_open");
      assert.equal(rowCount, 1);
      a = await pending;
    } finally {
      await held.query("ROLLBACK");
      held.release();
    }
    assert.deepEqual(said(a), [502, "dependency.unavailable"]);
    assert.ok(!JSON.stringify(a.json).includes(q.evidence_id));
    // The attempt is open and not lost, although the vault has released it.
    const lost = await last(f, q);
    assert.deepEqual([lost.outcome, lost.open], [null, true]);
    assert.deepEqual(phases(of(v, lost)), ["release_attempted", "release_completed"]);
  });

  await t.test("whatever was shown stands in the ledger of the vault", async () => {
    // Of every organization in this test.
    const shown = (await f.beyond(
      `SELECT o.access_id,o.custody_id FROM control.evidence_access_outcomes o
 JOIN control.evidence_access_records r USING (access_id,attempt)
 WHERE r.vault_id=$1 AND o.outcome='completed'`,
      [v.connection.vault],
    )) as Attempt[];
    assert.ok(shown.length >= 10);
    for (const a of shown) {
      const entry = v.ledger().find((e) => e.custody_id === a.custody_id)!;
      assert.equal(entry.phase, "release_attempted");
      assert.equal(entry.access_id, external("acc", a.access_id));
    }
  });
  await t.test("the log names no evidence, no key and no session", () => {
    const { key } = v.connection.signer;
    const log = f.lines.join("");
    assert.match(log, /evidence\.vault_call/);
    for (const text of [
      p.evidence_id,
      p.owner.principal.sessionRef!,
      key.export({ format: "jwk" }).d!,
      v.connection.socket,
    ])
      assert.ok(!log.includes(text), text.slice(0, 8));
  });
});

test("how the vault is, noted for the staff without the name of anybody", async (t) => {
  const { v, f } = await started(t, { look: 300, stale: 1500 }),
    watch = f.app.get(Watch);
  const noted = async () => {
    const [{ row }] = (await f.beyond(
      "SELECT (SELECT to_jsonb(s) FROM control.evidence_store_state s) AS row",
    )) as [{ row: Record<string, unknown> | null }];
    return row;
  };
  // The next look comes by itself.
  const becomes = async (expected: object) => {
    let row: Record<string, unknown> | null = null;
    await waitFor(async () => {
      row = await noted();
      return Object.entries(expected).every(([k, value]) => row?.[k] === value);
    }, 10_000).catch(() => undefined);
    for (const [k, value] of Object.entries(expected)) assert.equal(row?.[k], value, k);
    return row!;
  };
  const p = await place(f, v),
    q = await place(f, v),
    hour = 3600_000,
    recently = Math.floor(Date.now() / 1000) * 1000,
    earlier = recently - hour;
  const moment = (row: Record<string, unknown>) => Date.parse(row.verified_at as string);
  // There is one row for everybody, and a test before this one may have left it.
  await f.db.query("DELETE FROM control.evidence_store_state WHERE one");
  await delay(400);
  try {
    assert.equal(await noted(), null, "Nobody looks before the program says so");
    v.change({ verified: { [p.tenant_id]: recently, [q.tenant_id]: earlier } });
    await watch.start();
    const well = { usable: true, listens: true, unverified: 0 };
    const first = await becomes({ ...well, vault_id: v.connection.vault });
    assert.equal(moment(first), earlier);
    for (const secret of [
      p.tenant_id,
      p.tenant,
      p.ids.case_id!,
      p.evidence_id,
      v.connection.socket,
    ])
      assert.ok(!JSON.stringify(first).includes(secret));
    v.change({ verified: { [p.tenant_id]: recently, [q.tenant_id]: recently - 27 * hour } });
    assert.equal(moment(await becomes({ unverified: 1 })), recently - 27 * hour);
    v.change({ verified: { [p.tenant_id]: null, [q.tenant_id]: null } });
    await becomes({ unverified: 2, verified_at: null });
    // It has closed one, or has another word for it, and still gives the time of its last verification.
    v.change({ verified: { [p.tenant_id]: recently, [q.tenant_id]: earlier } });
    for (const word of ["refusing", "resting", null]) {
      v.word(q.tenant_id, "ready");
      await becomes(well);
      v.word(q.tenant_id, word);
      await becomes({ usable: true, unverified: 1, verified_at: null });
    }
    v.word(q.tenant_id, "ready");
    await becomes(well);
    // It serves nobody, although it knows everybody and has verified them all.
    v.change({ state: "refusing" });
    await becomes({ usable: false, listens: false, unverified: null, verified_at: null });
    v.change({ state: undefined });
    await becomes(well);
    v.change({ verified: { [p.tenant_id]: recently }, serves: "reads" });
    await becomes({ usable: true, listens: false, unverified: 0 });
    const gone = { usable: false, listens: false, unverified: null, verified_at: null };
    v.change({ serves: undefined, absent: true });
    const before = await becomes(gone);
    // It goes on looking, and what it then finds is a store with another name.
    v.change({ absent: false, vault_id: "vault-test-0002" });
    // Another test may start the program without a store at the same time, which takes the row away.
    await waitFor(async () => {
      const row = await noted();
      return !!row && row.looked_at !== before.looked_at;
    }, 10_000);
    await becomes({ ...gone, vault_id: v.connection.vault });
    v.change({ vault_id: v.connection.vault });
    await becomes(well);
  } finally {
    await watch.stop();
    // A service that has no store to ask takes back what was said about the one before.
    await new Watch(f.db, undefined, quiet).start();
  }
  assert.equal(await noted(), null);
});

test("how many questions the vault left without an answer", async (t) => {
  const { v, f, look } = await started(t),
    p = await place(f, v);
  await look();
  // The number is about everybody. Other tests ask at the same time, so what is theirs is taken off.
  const unanswered = async () => {
    const [{ n }] = (await f.beyond(
      `SELECT control.unanswered_evidence_questions()-count(*)::int AS n
 FROM control.evidence_access_outcomes WHERE tenant_id<>$1 AND finished_at>now()-interval '1 day'
 AND (outcome='unknown' OR code='vault_busy' OR (outcome='failed' AND process_end IS NOT NULL))`,
      [p.tenant],
    )) as [{ n: number }];
    return n;
  };
  assert.equal(await unanswered(), 0);
  // An answer and a refusal are both answers.
  assert.equal((await list(p)).status, 200);
  v.behave({ refuses: "not_found" });
  assert.notEqual((await list(p)).status, 200);
  assert.equal((await last(f, p)).outcome, "refused");
  assert.equal(await unanswered(), 0);
  v.behave({ exits: 1 });
  saysNothing(p, await list(p));
  assert.equal((await last(f, p)).outcome, "unknown");
  assert.equal(await unanswered(), 1);
  v.behave();
  v.change({ absent: true });
  await look();
  saysNothing(p, await list(p));
  assert.equal((await last(f, p)).outcome, "failed");
  assert.equal(await unanswered(), 2);
  // One question at a time for each organization. The second one is refused here, and nobody answered it.
  v.change({ absent: false });
  await look();
  v.behave({ waits: 1000 });
  const asked = async () => {
    const n = v.received().length,
      answer = list(p);
    await waitFor(async () => v.received().length > n, 5000);
    // In an object, or this would wait for the answer.
    return { answer };
  };
  const first = await asked();
  saysNothing(p, await list(p));
  assert.equal(ending(await last(f, p)), "refused vault_busy not_started null");
  assert.equal((await first.answer).status, 200);
  assert.equal(await unanswered(), 3);
  // The API was gone before the end of a call. The job that finds the attempt knows nothing about the call.
  const { answer: pending } = await asked();
  await f.beyond(
    "UPDATE control.evidence_access_open SET since=since-interval '6 minutes' WHERE tenant_id=$1 RETURNING 1",
    [p.tenant],
  );
  await f.app.get(Accesses).closeInterrupted();
  saysNothing(p, await pending);
  const interrupted = await last(f, p);
  assert.deepEqual(
    [interrupted.outcome, interrupted.code, interrupted.process_end],
    ["unknown", "interrupted", null],
  );
  assert.equal(await unanswered(), 4);
  // Tomorrow it is a matter of yesterday.
  await f.beyond(
    "UPDATE control.evidence_access_outcomes SET finished_at=finished_at-interval '25 hours' WHERE tenant_id=$1 RETURNING 1",
    [p.tenant],
  );
  assert.equal(await unanswered(), 0);
});

test("telling the vault what nobody knows", async (t) => {
  const { v, f, look, vault } = await started(t);
  // The job takes the 20 oldest tasks at a time. What earlier runs on the same database have left behind is
  // older than the task of a test, so this goes on until nothing is due.
  const tell = async () => {
    for (let pass = 0; pass < 10; pass++) {
      await f.app.get(Statements).tell();
      const due = "SELECT 1 FROM control.vault_statements_due WHERE due_at<=now() LIMIT 1";
      if (!(await f.db.query(due)).rowCount) return;
    }
  };
  // What the vault was asked about one organization. The job tells it about all of them, so a task that an
  // earlier test has left behind may become due at any moment of a later one.
  const asked = (w: World) => v.received().filter((r) => r.request.tenant_id === w.tenant_id);
  // Lets the time pass until the next try.
  const due = (w: World) =>
    f.beyond(
      "UPDATE control.vault_statements_due SET due_at=now()-interval '1 second' WHERE tenant_id=$1",
      [w.tenant],
    );
  // One access of which nobody knows how it ended.
  async function unknown(behaviour: Behaviour) {
    const q = await place(f, v);
    await look();
    v.behave({ about: q.tenant_id, ...behaviour });
    saysNothing(q, await list(q));
    v.behave();
    const a = await last(f, q);
    assert.equal(a.outcome, "unknown");
    assert.ok(a.due);
    return { q, a };
  }

  await t.test("not before the vault is certainly done with it, and then once", async () => {
    const { q, a } = await unknown({ breaks: "dies" });
    assert.deepEqual(phases(of(v, a)), ["release_attempted"]);
    const n = asked(q).length;
    await tell();
    assert.equal(asked(q).length, n);
    const [{ wait }] = (await f.beyond(
      "SELECT extract(epoch FROM due_at-observed_at)::int AS wait FROM control.vault_statements_due WHERE tenant_id=$1",
      [q.tenant],
    )) as [{ wait: number }];
    assert.equal(wait, 18);
    await due(q);
    await tell();
    const [attempted, stated] = of(v, a);
    assert.deepEqual(
      [stated!.phase, stated!.outcome_code, stated!.attempt],
      ["outcome_indeterminate", "call_ended", attempted!.attempt],
    );
    // The service speaks for itself, and names the decision that had allowed the access.
    const service = v.connection.signer.service;
    assert.deepEqual(stated!.principal.type, "service");
    assert.equal(stated!.principal.id, service);
    assert.equal(stated!.decision_id, attempted!.decision_id);
    assert.deepEqual(
      (await statements(f, q)).map((s) => [s.try, s.result, s.code, s.custody_id]),
      [[1, "recorded", null, stated!.custody_id]],
    );
    assert.equal((await last(f, q)).due, null);
    // Our own record stays as it was. The vault is not asked again.
    assert.equal(ending(await last(f, q)), ending(a));
    await tell();
    assert.equal(asked(q).length, n + 1);
  });
  await t.test("the vault knew better, or knows nothing of it", async () => {
    for (const [behaviour, known, result] of [
      [{ breaks: "dies_after" }, ["release_attempted", "release_completed"], "stood"],
      [{ breaks: "late" }, ["release_attempted", "release_failed"], "stood"],
      [{ dies: true }, [], "absent"],
    ] as const) {
      const { q, a } = await unknown(behaviour);
      await due(q);
      await tell();
      // Nothing was added to what the vault had recorded about the access itself.
      assert.deepEqual(phases(of(v, a)), known);
      const [s, ...more] = await statements(f, q);
      assert.deepEqual(more, []);
      assert.deepEqual([s!.result, s!.custody_id], [result, of(v, a)[1]?.custody_id ?? null]);
      assert.equal((await last(f, q)).due, null);
    }
  });
  // How many tries of its task are used up. Undefined: there is no task any more.
  const used = (w: World) =>
    scoped(f.db, cfg, { tenant: w.tenant }, async (tx) => {
      const { rows } = await tx.query<{ readonly tries: number }>(
        "SELECT tries FROM control.vault_statements_due",
      );
      assert.ok(rows.length <= 1);
      return rows[0]?.tries;
    });
  await t.test("what reaches nobody is no try", async () => {
    const { q, a } = await unknown({ breaks: "dies" });
    const n = asked(q).length;
    // The vault is started again, and this service has not noticed yet.
    v.change({ absent: true });
    assert.ok(vault.listens);
    for (let i = 0; i < 4; i++) {
      await due(q);
      await tell();
      assert.equal(await used(q), 0);
    }
    // Each one is on record, with the same number and the reason why nothing was sent.
    const unsent: unknown[] = Array(4).fill([1, "unsent", "vault_unreachable"]);
    assert.deepEqual(tried(await statements(f, q)), unsent);
    v.change({ absent: false });
    assert.equal(asked(q).length, n);
    // Somebody reads for the same organization, so there is no place.
    v.behave({ about: q.tenant_id, waits: 1500 });
    const pending = list(q);
    await waitFor(async () => asked(q).length > n, 5000);
    await due(q);
    await tell();
    assert.equal(await used(q), 0);
    assert.equal(asked(q).length, n + 1);
    assert.equal((await pending).status, 200);
    v.behave();
    unsent.push([1, "unsent", "vault_busy"]);
    assert.deepEqual(tried(await statements(f, q)), unsent);
    // All three are left. The vault gets the first one, with its number.
    await due(q);
    await tell();
    assert.deepEqual(tried(await statements(f, q)), [...unsent, [1, "recorded", null]]);
    assert.equal(asked(q).at(-1)!.request.attempt, 1);
    assert.deepEqual(phases(of(v, a)), ["release_attempted", "outcome_indeterminate"]);
    assert.equal(await used(q), undefined);
  });
  await t.test(
    "when the service stops, the one that has begun is finished and no other",
    async () => {
      const places = [await unknown({ breaks: "dies" }), await unknown({ breaks: "dies" })];
      for (const { q } of places) await due(q);
      const job = new Statements(f.db, cfg, vault, v.connection.signer.service, quiet),
        both = () => places.flatMap(({ q }) => asked(q)).length,
        n = both();
      v.behave({ waits: 700 });
      const pass = job.tell();
      await waitFor(async () => both() > n, 5000);
      await job.stop();
      await pass;
      v.behave();
      assert.equal(both(), n + 1);
      const told = await Promise.all(places.map(({ q }) => used(q)));
      assert.deepEqual(told.sort(), [0, undefined]);
      // Nor does it begin again.
      await job.tell();
      assert.equal(both(), n + 1);
      // The next process finds the other one.
      await tell();
      assert.deepEqual(await Promise.all(places.map(({ q }) => used(q))), [undefined, undefined]);
    },
  );
  await t.test("three tries, and none while nobody listens", async () => {
    const { q, a } = await unknown({ breaks: "dies" });
    await due(q);
    v.change({ serves: "reads" });
    await look();
    await tell();
    assert.deepEqual(await statements(f, q), []);
    assert.equal(await used(q), 0);
    v.change({ serves: "reads_and_statements" });
    await look();
    v.behave({ about: q.tenant_id, refuses: "lock_timeout" });
    for (let i = 1; i <= 3; i++) {
      await due(q);
      await tell();
      // Not at once again.
      await tell();
      assert.deepEqual(
        tried(await statements(f, q)),
        Array.from({ length: i }, (_, k) => [k + 1, "failed", "lock_timeout"]),
      );
    }
    assert.equal((await last(f, q)).due, null);
    assert.deepEqual(phases(of(v, a)), ["release_attempted"]);
    // Every try was a request of its own with the same name.
    const mine = asked(q).filter((r) => r.request.query.target_access_id !== undefined);
    assert.deepEqual(
      mine.map((r) => r.request.attempt),
      [1, 2, 3],
    );
    assert.equal(new Set(mine.map((r) => r.request.access_id)).size, 1);
    assert.equal(
      f.lines.filter((l) => l.includes('"evidence.statement"') && l.includes("lock_timeout"))
        .length,
      3,
    );
  });
  await t.test("a try stays on record when nobody can write its end down", async (t) => {
    const remote = leaving(cfg, f.beyond),
      lines: string[] = [],
      service = v.connection.signer.service,
      log = sink((line) => void lines.push(line)),
      job = new Statements(remote.db, cfg, vault, service, log);
    t.after(() => remote.db.end());
    // The first of the three, and the last one.
    for (const before of [0, 2])
      for (const lost of ["process", "database"]) {
        const { q, a } = await unknown({ breaks: "dies" }),
          { q: other } = await unknown({ breaks: "dies" }),
          what = `try ${before + 1}, the ${lost} is gone`;
        await f.beyond(
          "UPDATE control.vault_statements_due SET tries=$2,due_at=now()-interval '1 second' WHERE tenant_id=$1",
          [q.tenant, before],
        );
        // Somebody else's task is due as well, and comes before this one or after it.
        await f.beyond(
          "UPDATE control.vault_statements_due SET due_at=now()-$2::interval WHERE tenant_id=$1",
          [other.tenant, before ? "0 seconds" : "1 minute"],
        );
        const n = asked(q).length,
          from = lines.length,
          arrived = () => asked(q).length > n;
        // The vault keeps no record of this refusal, so the row here is all that is left of it.
        v.behave({ about: q.tenant_id, waits: 1000, refuses: "lock_timeout" });
        if (lost === "process")
          await killed(t, "statements", cfg.db.database, v.connection, arrived);
        else {
          const pass = job.tell();
          await waitFor(async () => arrived(), 5000);
          await remote.away();
          await pass;
          remote.back();
          const open = lines.slice(from).filter((l) => l.includes('"evidence.statement_open"'));
          const mine = open.filter((l) => l.includes(external("acc", a.access_id)));
          assert.equal(mine.length, 1, what);
          // The task that comes after it could not even begin.
          if (before) assert.ok(open.length > 1, what);
        }
        v.behave();
        const lone = [before + 1, null, null],
          all = await statements(f, q);
        assert.deepEqual(tried(all), [lone], what);
        const { access_id, attempt } = asked(q).at(-1)!.request;
        assert.deepEqual(
          [external("acc", all[0]!.statement_id), all[0]!.try],
          [access_id, attempt],
        );
        assert.ok(!v.ledger().some((e) => e.access_id === access_id), what);
        assert.equal(await used(q), before + 1, what);
        // It has used its number up. After the last one the vault is not asked again.
        await due(q);
        await tell();
        const next = before ? [] : [[2, "recorded", null]];
        assert.deepEqual(tried(await statements(f, q)), [lone, ...next], what);
        assert.equal(asked(q).length, n + 1 + next.length, what);
        assert.equal(phases(of(v, a)).length, 1 + next.length, what);
        assert.equal(await used(q), undefined, what);
        // Somebody hears that the last one was given up.
        const about = f.lines.filter((l) => l.includes(external("acc", a.access_id)));
        assert.equal(about.filter((l) => l.includes('"interrupted"')).length, before / 2, what);
      }
  });
  await t.test("another vault is not told about it", async () => {
    const { q } = await unknown({ breaks: "dies" });
    await f.beyond(
      "UPDATE control.evidence_access_records SET vault_id='vault-before' WHERE tenant_id=$1 AND vault_id IS NOT NULL",
      [q.tenant],
    );
    await due(q);
    const n = asked(q).length;
    await tell();
    assert.equal(asked(q).length, n);
    const [s, ...more] = await statements(f, q);
    assert.deepEqual([tried([s!]), more], [[[1, "unsent", "another_vault"]], []]);
    // On record is the one that it is meant for. This one does not count as nobody there.
    assert.deepEqual([s!.vault_id, await used(q)], ["vault-before", 1]);
  });
  await t.test("an attempt that was interrupted is told as well", async () => {
    const q = await place(f, v);
    await look();
    v.behave({ about: q.tenant_id, waits: 1000 });
    const n = asked(q).length,
      pending = list(q);
    await waitFor(async () => asked(q).length > n, 5000);
    await f.beyond(
      "UPDATE control.evidence_access_open SET since=since-interval '6 minutes' WHERE tenant_id=$1",
      [q.tenant],
    );
    await f.app.get(Accesses).closeInterrupted();
    // The answer arrives after somebody has given it up. Nobody sees it.
    saysNothing(q, await pending);
    const a = await last(f, q);
    assert.deepEqual([a.outcome, a.code, a.due], ["unknown", "interrupted", "interrupted"]);
    v.behave();
    await tell();
    assert.deepEqual(
      (await statements(f, q)).map((s) => s.result),
      ["stood"],
    );
  });
  await t.test("the API is killed in the middle: the attempt is open, never lost", async (t) => {
    // Another process of the API asks. It is ended the hard way while the vault works, or after the
    // vault has released everything and before the second record of the API.
    async function killed(q: Place, when: (n: number) => Promise<unknown>) {
      const child = fork(join(__dirname, "reading-process.js"), { stdio: "inherit" });
      t.after(() => void child.kill("SIGKILL"));
      const answers: unknown[] = [];
      child.on("message", (status) => answers.push(status));
      const { signer, ...rest } = v.connection,
        key = signer.key.export({ format: "pem", type: "pkcs8" }) as string,
        n = asked(q).length;
      const reading: Reading = {
        ...{ program: rest.program, socket: rest.socket, vault: rest.vault },
        ...{ service: signer.service, key },
        ...{ principal: q.owner.principal, url: q.url + "/evidence" },
      };
      child.send(reading);
      await when(n);
      const end = once(child, "exit");
      child.kill("SIGKILL");
      assert.deepEqual(await end, [null, "SIGKILL"]);
      assert.deepEqual(answers, []);
      const a = await last(f, q);
      assert.deepEqual([a.outcome, a.open, a.due], [null, true, null]);
      return a;
    }
    // What the job of any other process makes of it later.
    async function closed(q: Place) {
      await f.beyond(
        "UPDATE control.evidence_access_open SET since=since-interval '6 minutes' WHERE tenant_id=$1",
        [q.tenant],
      );
      await f.app.get(Accesses).closeInterrupted();
      const a = await last(f, q);
      assert.deepEqual(
        [a.outcome, a.code, a.open, a.due],
        ["unknown", "interrupted", false, "interrupted"],
      );
      await tell();
      return (await statements(f, q)).map((s) => s.result);
    }
    const first = await place(f, v);
    v.behave({ about: first.tenant_id, waits: 1500 });
    const during = await killed(first, (n) => waitFor(async () => asked(first).length > n, 20000));
    // The client of the vault may still be at work. It has nobody left to give the answer to.
    await waitFor(async () => of(v, during).length > 0, 10000);
    v.behave();
    assert.deepEqual(await closed(first), ["recorded"]);
    assert.deepEqual(phases(of(v, during)), ["release_attempted", "outcome_indeterminate"]);

    const second = await place(f, v),
      held = await f.db.connect();
    v.behave({ about: second.tenant_id, waits: 700 });
    try {
      const after = await killed(second, async (n) => {
        await waitFor(async () => asked(second).length > n, 20000);
        await held.query("BEGIN");
        await held.query("SELECT set_config('app.tenant_id',$1,true)", [second.tenant]);
        const { rowCount } = await held.query("DELETE FROM control.evidence_access_open");
        assert.equal(rowCount, 1);
        const { rows } = await held.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
        const waiting = "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))";
        await waitFor(async () => !!(await f.db.query(waiting, [rows[0]!.pid])).rowCount, 10000);
      });
      assert.deepEqual(phases(of(v, after)), ["release_attempted", "release_completed"]);
    } finally {
      await held.query("ROLLBACK");
      held.release();
    }
    v.behave();
    // The vault knew how it ended. Its own record stands.
    assert.deepEqual(await closed(second), ["stood"]);
  });
  await t.test("two processes tell it once", async () => {
    const { q, a } = await unknown({ breaks: "dies" });
    await due(q);
    const second = new Statements(f.db, cfg, vault, v.connection.signer.service, quiet);
    await Promise.all([tell(), second.tell()]);
    assert.equal((await statements(f, q)).length, 1);
    assert.deepEqual(phases(of(v, a)), ["release_attempted", "outcome_indeterminate"]);
  });
  await t.test(
    "one organization sees nothing of another, and nobody rewrites anything",
    async () => {
      const one = await unknown({ breaks: "dies" }),
        two = await unknown({ breaks: "dies" });
      await due(one.q);
      await tell();
      const tables = ["vault_statements", "vault_statements_due"];
      const count = (tenant: string | undefined, table: string) =>
        scoped(f.db, cfg, tenant ? { tenant } : {}, async (tx) => {
          const { rows } = await tx.query<{ tenant_id: string }>(
            "SELECT DISTINCT tenant_id FROM control." + table,
          );
          return rows.map((r) => r.tenant_id);
        });
      assert.deepEqual(await count(one.q.tenant, tables[0]!), [one.q.tenant]);
      assert.deepEqual(await count(one.q.tenant, tables[1]!), []);
      assert.deepEqual(await count(two.q.tenant, tables[0]!), []);
      assert.deepEqual(await count(two.q.tenant, tables[1]!), [two.q.tenant]);
      // The job acts for nobody, and sees only what is due.
      assert.deepEqual(await count(undefined, tables[0]!), []);
      assert.ok(!(await count(undefined, tables[1]!)).includes(two.q.tenant));
      const refused = (text: string, values: unknown[] = []) =>
        assert.rejects(
          scoped(f.db, cfg, { tenant: one.q.tenant }, (tx) => tx.query(text, values)),
          { code: "42501" },
          text,
        );
      await refused("UPDATE control.vault_statements SET result='recorded'");
      await refused("DELETE FROM control.vault_statements");
      await refused("SELECT 1 FROM control.vault_statement_requests");
      await refused("UPDATE control.vault_statement_requests SET try=2");
      await refused("DELETE FROM control.vault_statement_requests");
      await refused("INSERT INTO control.vault_statement_requests (asked_at) VALUES (now())");
      await refused(
        `INSERT INTO control.vault_statement_requests (request_id,tenant_id,access_id,attempt,try,
 statement_id,vault_id) VALUES (gen_random_uuid(),$1,gen_random_uuid(),1,1,gen_random_uuid(),'v')`,
        [two.q.tenant],
      );
      await refused("UPDATE control.vault_statements_due SET code='other'");
      await refused("UPDATE control.evidence_access_outcomes SET process_exit=0");
      await refused("UPDATE control.evidence_access_records SET vault_id='other'");
      // Nor can a row say what cannot have happened.
      const outcome = (columns: string, values: string) =>
        assert.rejects(
          f.beyond(
            `INSERT INTO control.evidence_access_outcomes (tenant_id,access_id,attempt,${columns})
 SELECT tenant_id,access_id,2,${values} FROM control.evidence_access_records
 WHERE tenant_id=$1 AND vault_id IS NOT NULL LIMIT 1`,
            [one.q.tenant],
          ),
          { code: "23514" },
          values,
        );
      const ended = "process_end,process_exit,duration_ms";
      await outcome("outcome,custody_id," + ended, "'completed','cus_a','exited',1,5");
      await outcome("outcome,custody_id," + ended, "'completed','cus_a','signal',NULL,5");
      await outcome("outcome,code,custody_id," + ended, "'refused','x','cus_a','exited',3,5");
      await outcome(
        "outcome,code,custody_id,refusal_custody_id," + ended,
        "'failed','x','cus_a','cus_b','exited',0,5",
      );
      await outcome("outcome,code," + ended, "'failed','x','exited',NULL,5");
      await outcome("outcome,code,process_end", "'failed','x','our_limit'");
      // Nor is there an end without its request, or one that hides why nothing was sent.
      const end = (request: string, result: string, code: string) =>
        assert.rejects(
          f.beyond(
            `INSERT INTO control.vault_statements (request_id,tenant_id,access_id,attempt,result,code,
 process_end,duration_ms) SELECT ${request},tenant_id,access_id,attempt,'${result}',${code},'signal',5
 FROM control.vault_statement_requests WHERE tenant_id=$1`,
            [one.q.tenant],
          ),
          { code: request === "request_id" ? "23514" : "23503" },
          result,
        );
      await end("gen_random_uuid()", "failed", "'x'");
      await end("request_id", "unsent", "NULL");
      await end("request_id", "failed", "NULL");
      await end("request_id", "recorded", "NULL");
      await end("request_id", "other", "'x'");
    },
  );
});
