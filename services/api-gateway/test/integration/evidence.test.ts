// Evidence through this API. The store behind it is synthetic; what is tested is everything around
// it: who may ask, what is written down before and after, and that nothing is shown otherwise.
import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { canonical, sha256 } from "../../src/common/crypto";
import { external, internal } from "../../src/common/ids";
import { scoped, transaction, see } from "../../src/db/transaction";
import { Accesses } from "../../src/modules/evidence/accesses";
import { StoreFailure } from "../../src/modules/evidence/store";
import { service } from "../fixtures";
import { cfg, setup, waitFor, type Answer, type Asker, type Person, type Setup } from "./setup";
import { source, syntheticStore, type SyntheticStore } from "./synthetic-evidence";
import { assigned, wanted, world, type World } from "./world";
const said = (a: Answer) => [a.status, a.code];
const missing = [404, "resource.not_found"];
const silent = [503, "evidence.store_unavailable"];
const stale = () => Math.floor(Date.now() / 1000) - 901;

// Everything one attempt left behind.
interface Record_ {
  readonly access_id: string;
  readonly outcome: string | null;
  readonly open: boolean;
  readonly [column: string]: any;
}
const attempts = (f: Setup, w: World) =>
  scoped(f.db, cfg, { tenant: w.tenant }, async (tx) => {
    const { rows } = await tx.query<Record_>(
      `SELECT r.*,o.outcome,o.code,o.record_count,o.evidence_ids,o.custody_id,
 p.access_id IS NOT NULL AS open FROM control.evidence_access_records r
 LEFT JOIN control.evidence_access_outcomes o USING (access_id,attempt)
 LEFT JOIN control.evidence_access_open p USING (access_id,attempt)
 WHERE r.policy_version<>'authz-fixture' ORDER BY r.requested_at,r.access_id`,
    );
    return rows;
  });
const accessed = async (f: Setup, w: World) =>
  (await f.trail(w)).filter((e) => e.action === "evidence.accessed");
// Every way to ask the store something, as a case lead would.
const questions = (w: World, as: Asker): readonly (readonly [string, () => Promise<Answer>])[] => {
  const url = `${w.url}/cases/${w.ids.case_id}`,
    id = w.ids.evidence_id ?? external("evd");
  return [
    ["evidence.list", () => as("GET", url + "/evidence")],
    ["evidence.get", () => as("GET", `${url}/evidence/${id}`)],
    ["evidence.get_raw", () => as("GET", `${url}/evidence/${id}/raw`)],
    ["evidence.timeline", () => as("GET", url + "/timeline")],
    ["custody.history", () => as("GET", url + "/custody")],
    ["evidence.verify", () => as("POST", url + "/verifications", { body: {} })],
  ];
};

test("without an evidence store", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  await t.test("every question fails, and no answer looks like an empty case", async () => {
    const w = await world(f);
    for (const [operation, ask] of questions(w, w.owner.as)) {
      const a = await ask();
      assert.deepEqual(said(a), silent, operation);
      assert.ok(!("data" in a.json) && a.json.retryable);
      const last = (await attempts(f, w)).at(-1)!;
      assert.deepEqual(
        [last.operation, last.outcome, last.code, last.open],
        [operation, "failed", "store_unavailable", false],
      );
    }
    const trail = await accessed(f, w);
    assert.equal(trail.length, 6);
    assert.ok(trail.every((e) => e.details.outcome === "failed" && e.details.record_count === 0));
    // The checks that never happened are listed as what they are.
    const checks = await w.owner.as("GET", `${w.url}/cases/${w.ids.case_id}/verifications`);
    assert.deepEqual(
      checks.json.data.map((v: { status: string; verdict: string | null }) => [
        v.status,
        v.verdict,
      ]),
      [
        ["failed", null],
        ["failed", null],
      ],
    );
  });
});

test("evidence", async (t) => {
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  t.afterEach(() => {
    store.state.during = undefined;
  });
  const at = (w: World) => `${w.url}/cases/${w.ids.case_id}`;
  const asked = (n = 1) => store.asked.at(-n)!;
  const close = (w: World, reason = "Done") =>
    w.owner.as("POST", at(w) + "/close", { body: { reason } });
  const job = () => f.app.get(Accesses).closeInterrupted();
  // Lets time pass for an attempt that nobody has finished.
  const age = (w: World) =>
    f.beyond(
      "UPDATE control.evidence_access_open SET since=since-interval '6 minutes' WHERE tenant_id=$1",
      [w.tenant],
    );
  // Holds something in the database until the function is done, then lets go of it unchanged.
  async function holding(w: World, statement: string, values: unknown[], fn: () => Promise<void>) {
    const enough = new Error();
    await transaction(f.db, async (tx: PoolClient) => {
      await see(tx, { tenant: w.tenant });
      const { rowCount } = await tx.query(statement, values);
      assert.equal(rowCount, 1);
      await fn();
      throw enough;
    }).catch((e: unknown) => assert.equal(e, enough));
  }

  await t.test("a request is on record before the store hears of it", async () => {
    const w = await world(f);
    for (const [operation, ask] of questions(w, w.owner.as)) {
      let before: Record_ | undefined,
        entries = -1;
      store.state.during = async () => {
        before = (await attempts(f, w)).at(-1);
        entries = (await accessed(f, w)).length;
      };
      const already = (await accessed(f, w)).length;
      const a = await ask();
      assert.ok(a.status < 300, operation + JSON.stringify(a.json));
      assert.deepEqual([before!.operation, before!.outcome, before!.open], [operation, null, true]);
      assert.equal(entries, already);
      const after = (await attempts(f, w)).at(-1)!;
      assert.deepEqual(
        [after.access_id, after.outcome, after.code, after.open],
        [before!.access_id, "completed", null, false],
      );
      assert.match(after.custody_id, /^cus_/);
    }
  });
  await t.test("the record says who, why, under which decision and what came out", async () => {
    const w = await world(f);
    const { evidence_id } = store.add(w.tenant_id);
    const a = await w.owner.as("GET", `${at(w)}/evidence/${evidence_id}`);
    assert.equal(a.status, 200);
    const [r] = await attempts(f, w),
      [e] = await accessed(f, w);
    const { principal } = w.owner;
    assert.deepEqual(
      {
        ...r,
        requested_at: "",
        mfa_at: Math.floor(r!.mfa_at.getTime() / 1000),
        query_hash: r!.query_hash.toString("hex"),
        custody_id: "",
      },
      {
        tenant_id: w.tenant,
        access_id: r!.access_id,
        attempt: 1,
        case_id: internal("case", w.ids.case_id!),
        scope_revision: 1,
        operation: "evidence.get",
        query: { evidence_id },
        query_hash: sha256(
          canonical(["agentforge/control/v1/evidence-query", "evidence.get", { evidence_id }]),
        ).toString("hex"),
        purpose: "exercise",
        actor_type: "user",
        actor_id: w.owner.id,
        client_id: principal.client,
        session_ref: principal.sessionRef,
        mfa_at: principal.mfaAt,
        decision_id: e!.decision_id,
        policy_version: e!.policy_version,
        correlation_id: a.headers["x-request-id"] ?? e!.correlation_id,
        requested_at: "",
        // This store is no process of its own.
        vault_id: null,
        outcome: "completed",
        code: null,
        record_count: 1,
        evidence_ids: [evidence_id],
        custody_id: "",
        open: false,
      },
    );
    const access_id = external("acc", r!.access_id);
    assert.deepEqual(
      [e!.actor_id, e!.outcome, e!.target_type, e!.target, e!.details],
      [
        w.owner.wire,
        "allowed",
        "case",
        w.ids.case_id,
        {
          access_id,
          governance: "managed",
          operation: "evidence.get",
          outcome: "completed",
          record_count: 1,
          scope_revision: 1,
        },
      ],
    );
    const [event, ...more] = await f.events(w, "evidence.accessed");
    assert.equal(more.length, 0);
    assert.deepEqual(event!.data, {
      organization_id: w.id,
      case_id: w.ids.case_id,
      access_id,
      actor_id: w.owner.wire,
      operation: "evidence.get",
      outcome: "completed",
      record_count: 1,
      query_hash: "sha256:" + r!.query_hash.toString("hex"),
      decision_id: r!.decision_id,
    });
    // The trail and the event name the access. What was found stays in the record of the access.
    assert.ok(!JSON.stringify([e, event]).includes(evidence_id));
  });
  await t.test("the store learns who asks, for which case and under which scope", async () => {
    const w = await world(f);
    const a = await w.owner.as("GET", at(w) + "/evidence?limit=7&event_type=sensor.file");
    assert.equal(a.status, 200);
    const [r] = await attempts(f, w);
    const { operation, query, at: attested } = asked();
    assert.equal(operation, "list");
    assert.deepEqual(query, {
      source_ids: null,
      event_types: ["sensor.file"],
      ingested_from: null,
      ingested_until: null,
      limit: 7,
      cursor: null,
    });
    const { scope, principal, ...rest } = attested;
    assert.deepEqual(rest, {
      access_id: external("acc", r!.access_id),
      attempt: 1,
      tenant_id: w.tenant_id,
      case_id: w.ids.case_id,
      decision_id: r!.decision_id,
      policy_version: r!.policy_version,
      purpose: "exercise",
      correlation_id: r!.correlation_id,
    });
    assert.equal(principal, w.owner.principal);
    assert.deepEqual(
      [scope.revision, scope.status, scope.source_ids, scope.evidence_ranges],
      [1, "open", [source], null],
    );
  });
  await t.test("evidence arrives as it was recorded, except for two members", async () => {
    const w = await world(f);
    const record = store.add(w.tenant_id, {
      provenance_confidence: "inferred",
      coverage: null,
      errors: null,
      time_uncertainty_ms: null,
      raw_object_ref: "vault://synthetic/raw/1",
    });
    const url = `${at(w)}/evidence/${record.evidence_id}`;
    const { tenant_id: _, raw_object_ref, ...shown } = record;
    const whole = await w.owner.as("GET", url);
    assert.deepEqual(whole.json, { ...shown, has_raw_object: true });
    const list = await w.owner.as("GET", at(w) + "/evidence");
    const [first, second] = list.json.data;
    assert.deepEqual([first.has_raw_object, second.has_raw_object], [false, true]);
    for (const [name, value] of Object.entries(second as object))
      if (name !== "has_raw_object")
        assert.deepEqual(value, (record as Record<string, unknown>)[name], name);
    for (const name of ["metadata", "tenant_id", "raw_object_ref", "signature"])
      assert.ok(!(name in second), name);
    // A list never claims to be everything there was.
    assert.equal(list.json.completeness, "not_reported");
    assert.ok(!JSON.stringify([whole.json, list.json]).includes("vault://"));
    assert.deepEqual((await w.owner.as("GET", url + "/raw")).json, {
      evidence_id: record.evidence_id,
      raw_object_ref,
    });
    assert.deepEqual((await w.owner.as("GET", `${at(w)}/evidence/${w.ids.evidence_id}/raw`)).json, {
      evidence_id: w.ids.evidence_id,
      raw_object_ref: null,
    });
  });
  await t.test("filters and pages", async () => {
    const w = await world(f);
    const ids = [w.ids.evidence_id!];
    for (let i = 1; i < 7; i++)
      ids.push(store.add(w.tenant_id, { ingest_time_utc: `2026-01-01T00:00:0${i}Z` }).evidence_id);
    const list = async (query: string, as = w.member.as) => {
      const a = await as("GET", at(w) + "/evidence" + query);
      assert.equal(a.status, 200, query + JSON.stringify(a.json));
      return a.json as { data: { evidence_id: string }[]; page: any };
    };
    const seen: string[] = [];
    let cursor = "",
      pages = 0;
    for (;;) {
      const { data, page } = await list("?limit=3" + cursor);
      seen.push(...data.map((e) => e.evidence_id));
      pages++;
      assert.equal(page.has_more, page.next_cursor !== null);
      if (!page.has_more) break;
      cursor = "&cursor=" + page.next_cursor;
    }
    assert.deepEqual([pages, seen], [3, ids]);
    const found = async (query: string) =>
      (await list(query)).data.map((e) => ids.indexOf(e.evidence_id));
    const from = "2026-01-01T00:00:02Z",
      until = "2026-01-01T00:00:04Z";
    assert.deepEqual(await found("?ingested_from=" + from), [0, 2, 3, 4, 5, 6]);
    assert.deepEqual(await found(`?ingested_from=${from}&ingested_until=${until}`), [2, 3]);
    assert.deepEqual(await found("?source_id=" + source), [0, 1, 2, 3, 4, 5, 6]);
    const wider = await w.owner.as("PUT", at(w) + "/scope", {
      body: { purpose: "exercise", source_ids: [source, "second"], reason: "One more" },
      revision: 1,
    });
    assert.equal(wider.status, 200, JSON.stringify(wider.json));
    await f.confirm(w.ids.case_id!);
    ids.push(store.add(w.tenant_id, { source_id: "second" }).evidence_id);
    assert.deepEqual(await found("?source_id=second"), [7]);
    assert.deepEqual(await found(""), [0, 1, 2, 3, 4, 5, 6, 7]);
    // A place in one list is no place in another one, nor for another person.
    const { page } = await list("?limit=3");
    const reuse = async (as: Asker, query: string) =>
      said(await as("GET", `${at(w)}/${query}&cursor=${page.next_cursor}`));
    const refused = [422, "request.validation_failed"];
    assert.deepEqual(await reuse(w.member.as, "evidence?limit=2"), refused);
    assert.deepEqual(await reuse(w.member.as, "evidence?limit=3&source_id=" + source), refused);
    assert.deepEqual(await reuse(w.owner.as, "evidence?limit=3"), refused);
    assert.deepEqual(await reuse(w.member.as, "timeline?limit=3"), refused);
    const n = store.asked.length;
    for (const [query, pointer] of [
      // The members of a case know its scope, so this is a mistake and not an empty answer.
      ["source_id=elsewhere", "/source_id"],
      [`ingested_from=${until}&ingested_until=${from}`, "/ingested_until"],
      ["ingested_from=2026-01-01T00:00:00.12345Z", "/ingested_from"],
      ["event_type=Sensor", "/event_type"],
      ["limit=101", "/limit"],
    ] as const) {
      const a = await w.member.as("GET", at(w) + "/evidence?" + query);
      assert.deepEqual([a.status, a.json.errors?.[0].pointer], [422, pointer], query);
    }
    assert.equal(store.asked.length, n);
  });
  await t.test("the timeline and the custody records page the same way", async () => {
    const w = await world(f);
    const second = store.add(w.tenant_id).evidence_id;
    for (const path of ["/timeline", "/custody"]) {
      const one = await w.member.as("GET", at(w) + path + "?limit=1");
      assert.deepEqual([one.json.data.length, one.json.page.has_more], [1, true], path);
      const next = "&cursor=" + one.json.page.next_cursor;
      const two = await w.member.as("GET", at(w) + path + "?limit=1" + next);
      assert.deepEqual([two.json.data.length, two.json.page.has_more], [1, false], path);
      assert.notDeepEqual(two.json.data, one.json.data);
    }
    const about = await w.member.as("GET", at(w) + "/custody?evidence_id=" + second);
    assert.deepEqual(about.json.data.length, 1);
    assert.deepEqual(asked().query, { evidence_id: second, limit: 25, cursor: null });
  });
  await t.test("what lies outside the scope does not exist", async () => {
    const w = await world(f),
      theirs = await world(f);
    const outside = store.add(w.tenant_id, { source_id: "elsewhere" }).evidence_id;
    for (const id of [outside, theirs.ids.evidence_id!, external("evd")])
      for (const path of ["", "/raw"])
        assert.deepEqual(said(await w.owner.as("GET", `${at(w)}/evidence/${id}${path}`)), missing);
    const a = await w.owner.as("POST", at(w) + "/verifications", {
      body: { evidence_ids: [w.ids.evidence_id, outside] },
    });
    assert.deepEqual(said(a), missing);
    const all = await attempts(f, w);
    assert.equal(all.length, 7);
    assert.ok(all.every((r) => r.outcome === "refused" && r.code === "not_found"));
  });
  await t.test("why the store said nothing is for the operators", async () => {
    const w = await world(f);
    for (const [code, ending] of [
      ["scope_stale", "refused"],
      ["custody_unavailable", "failed"],
      ["internal_error", "unknown"],
    ] as const) {
      f.lines.length = 0;
      store.state.during = () => {
        throw new StoreFailure(code, ending);
      };
      const a = await w.owner.as("GET", at(w) + "/evidence");
      assert.deepEqual(said(a), silent);
      assert.ok(!JSON.stringify(a.json).includes(code));
      const last = (await attempts(f, w)).at(-1)!;
      assert.deepEqual([last.outcome, last.code, last.record_count], [ending, code, 0]);
      const line = f.lines.find((l) => l.includes("evidence.not_released"));
      assert.ok(line?.includes(code) && line.includes(external("acc", last.access_id)));
    }
    store.state.during = () => {
      throw new StoreFailure("cursor_invalid", "refused");
    };
    const a = await w.owner.as("GET", at(w) + "/evidence");
    assert.deepEqual([a.status, a.json.errors], [422, [{ pointer: "/cursor", code: "invalid" }]]);
  });
  await t.test("what nobody expected counts as unknown", async () => {
    const w = await world(f);
    f.lines.length = 0;
    store.state.during = () => {
      throw Error("disk of volta-laptop is full");
    };
    const a = await w.owner.as("GET", at(w) + "/evidence");
    assert.deepEqual(said(a), silent);
    const [last] = await attempts(f, w);
    assert.deepEqual(
      [last!.outcome, last!.code, last!.open],
      ["unknown", "unexpected_error", false],
    );
    assert.ok(f.lines.some((l) => l.includes("evidence.store_error")));
    assert.ok(![...f.lines, JSON.stringify(a.json)].some((l) => l.includes("volta")));
  });
  await t.test("a request that cannot be written down is never made", async () => {
    const w = await world(f),
      n = store.asked.length;
    // A lock on the case keeps the record of the request from being written.
    await holding(
      w,
      "SELECT 1 FROM control.cases WHERE id=$1 FOR UPDATE",
      [internal("case", w.ids.case_id!)],
      async () => {
        const a = await w.owner.as("GET", at(w) + "/evidence");
        assert.deepEqual(said(a), [502, "dependency.unavailable"]);
      },
    );
    assert.equal(store.asked.length, n);
    assert.deepEqual(await attempts(f, w), []);
  });
  await t.test("an outcome that cannot be written down is not shown", async () => {
    const w = await world(f);
    let answer: Answer | undefined;
    let release = () => {};
    const locked = new Promise<void>((r) => (release = r));
    // The store waits until the outcome of this attempt cannot be recorded any more.
    store.state.during = () => locked;
    const pending = w.owner.as("GET", at(w) + "/evidence").then((a) => (answer = a));
    await waitFor(async () => (await attempts(f, w)).length === 1);
    await holding(
      w,
      "DELETE FROM control.evidence_access_open WHERE tenant_id=$1",
      [w.tenant],
      async () => {
        release();
        await pending;
      },
    );
    assert.deepEqual(said(answer!), [502, "dependency.unavailable"]);
    assert.ok(!JSON.stringify(answer!.json).includes(w.ids.evidence_id!));
    assert.deepEqual(await accessed(f, w), []);
    // It stays open until the job closes it, and the job waits until nobody can still be working.
    const state = async () => (await attempts(f, w)).map((r) => [r.outcome, r.code, r.open]);
    await job();
    assert.deepEqual(await state(), [[null, null, true]]);
    await age(w);
    await job();
    await job();
    assert.deepEqual(await state(), [["unknown", "interrupted", false]]);
    const [r] = await attempts(f, w);
    const access_id = external("acc", r!.access_id);
    const closed = (await f.trail(w)).filter((e) => e.action === "evidence.access_interrupted");
    assert.deepEqual(
      closed.map((e) => [e.actor_type, e.actor_id, e.target, e.decision_id, e.details]),
      [
        [
          "system",
          "evidence-access",
          w.ids.case_id,
          r!.decision_id,
          {
            access_id,
            asked_by: w.owner.wire,
            operation: "evidence.list",
            outcome: "unknown",
            scope_revision: 1,
          },
        ],
      ],
    );
    const events = await f.events(w, "evidence.accessed");
    assert.deepEqual(
      events.map((e) => [e.data.access_id, e.data.outcome, e.data.actor_id]),
      [[access_id, "unknown", w.owner.wire]],
    );
  });
  await t.test("an attempt that was given up in the meantime shows nothing either", async () => {
    const w = await world(f);
    store.state.during = async () => {
      await age(w);
      await job();
    };
    assert.deepEqual(said(await w.owner.as("GET", at(w) + "/evidence")), silent);
    const all = await attempts(f, w);
    assert.deepEqual(
      all.map((r) => [r.outcome, r.code]),
      [["unknown", "interrupted"]],
    );
    assert.deepEqual(await accessed(f, w), []);
  });
  await t.test("the job that closes attempts learns nothing about them", async () => {
    const w = await world(f);
    let release = () => {};
    store.state.during = () => new Promise<void>((r) => (release = r));
    const pending = w.owner.as("GET", at(w) + "/evidence");
    await waitFor(async () => (await attempts(f, w)).length === 1);
    const open = () =>
      f.db.query("SELECT 1 FROM control.evidence_access_open WHERE tenant_id=$1", [w.tenant]);
    // Acting for no tenant, it does not even see an attempt that may still be running.
    assert.equal((await open()).rowCount, 0);
    await age(w);
    assert.equal((await open()).rowCount, 1);
    for (const table of ["records", "outcomes"]) {
      const { rowCount } = await f.db.query("SELECT 1 FROM control.evidence_access_" + table);
      assert.equal(rowCount, 0, table);
    }
    await assert.rejects(f.db.query("UPDATE control.evidence_access_open SET since=now()"), {
      code: "42501",
    });
    release();
    assert.equal((await pending).status, 200);
  });
  await t.test("a scope counts once the store has confirmed it", async () => {
    const w = await world(f);
    const scope = { purpose: "legal_matter", source_ids: [source, "elsewhere"], reason: "More" };
    const outside = store.add(w.tenant_id, { source_id: "elsewhere" }).evidence_id;
    const n = store.asked.length;
    assert.equal(
      (await w.owner.as("PUT", at(w) + "/scope", { body: scope, revision: 1 })).status,
      200,
    );
    for (const [operation, ask] of questions(w, w.owner.as)) {
      assert.deepEqual(said(await ask()), silent, operation);
      const last = (await attempts(f, w)).at(-1)!;
      assert.deepEqual(
        [last.operation, last.scope_revision, last.outcome, last.code],
        [operation, 2, "refused", "scope_unconfirmed"],
      );
    }
    assert.equal(store.asked.length, n);
    await f.confirm(w.ids.case_id!);
    assert.equal((await w.owner.as("GET", `${at(w)}/evidence/${outside}`)).status, 200);
    const { at: attested } = asked();
    assert.deepEqual(
      [attested.scope.revision, attested.scope.source_ids, attested.purpose],
      [2, ["elsewhere", source], "legal_matter"],
    );
  });
  await t.test("a closed case shows its custody records and no evidence", async () => {
    const w = await world(f);
    assert.equal((await close(w)).status, 200);
    await f.confirm(w.ids.case_id!);
    for (const [operation, ask] of questions(w, w.owner.as)) {
      const a = await ask(),
        last = (await attempts(f, w)).at(-1)!;
      if (operation === "custody.history") {
        assert.equal(a.status, 200);
        assert.equal(asked().at.scope.status, "closed");
      } else {
        assert.deepEqual([...said(a), a.json.reason], [409, "resource.conflict", "case_closed"]);
        // Asking for evidence of a closed case is worth knowing about.
        assert.deepEqual([last.outcome, last.code], ["refused", "case_closed"], operation);
      }
    }
  });
  await t.test(
    "the raw reference needs a role in the case and a recent second factor",
    async () => {
      const w = await world(f);
      const url = `${at(w)}/evidence/${w.ids.evidence_id}/raw`;
      const viewer = await f.join(w, await f.person(), "member");
      await assigned(f, w, viewer, "case_viewer");
      const admin = await f.join(w, await f.person(), "security_admin");
      assert.equal((await viewer.as("GET", url.replace("/raw", ""))).status, 200);
      assert.deepEqual(said(await viewer.as("GET", url)), [403, "auth.forbidden"]);
      for (const path of ["/evidence", "/timeline", "/custody", "/verifications"])
        assert.deepEqual(said(await admin.as("GET", at(w) + path)), [403, "auth.forbidden"], path);
      for (const mfaAt of [undefined, stale()])
        assert.deepEqual(said(await w.member.session({ mfaAt })("GET", url)), [
          401,
          "auth.step_up_required",
        ]);
      assert.equal((await w.member.as("GET", url)).status, 200);
      const refused = (await f.trail(w)).filter((e) => e.outcome === "denied");
      assert.equal(refused.length, 7);
      assert.ok(refused.every((e) => e.target === w.ids.case_id));
      // What was denied never became a request to the store.
      assert.equal((await attempts(f, w)).length, 2);
    },
  );
  await t.test("programs have no way to evidence", async () => {
    const w = await world(f);
    f.known.set("robot", service({ id: internal("svc", w.ids.service_identity_id!)! }));
    for (const [operation, ask] of questions(w, (method, url, a) => f.ask("robot", method, url, a)))
      assert.deepEqual(said(await ask()), [403, "auth.forbidden"], operation);
    assert.deepEqual(await attempts(f, w), []);
  });

  await t.test("a check has a result, runs or has failed", async () => {
    const w = await world(f);
    const one = store.add(w.tenant_id).evidence_id;
    // Asked for in the wrong order, which must not make it another question.
    const ids = [one, w.ids.evidence_id!].sort().reverse();
    const check = (body: object = {}) => w.member.as("POST", at(w) + "/verifications", { body });
    let running: Answer | undefined;
    store.state.during = async () => {
      running = await w.owner.as("GET", at(w) + "/verifications?limit=100");
    };
    const done = await check({ evidence_ids: ids });
    assert.equal(done.status, 201, JSON.stringify(done.json));
    const { id, requested_at, finished_at, report_digest, ...rest } = done.json;
    assert.match(id, /^vrf_/);
    assert.ok(Date.parse(finished_at) >= Date.parse(requested_at));
    assert.match(report_digest, /^sha256:/);
    assert.deepEqual(rest, {
      status: "completed",
      scope_revision: 1,
      evidence_ids: [...ids].sort(),
      verdict: "incomplete",
      summary: { verified: 2, warning: 0, unverifiable: 1, failed: 0 },
      requested_by: { user_id: w.member.wire, name: "Kofi Boateng" },
    });
    const during = running!.json.data.find((v: { id: string }) => v.id === id);
    assert.deepEqual([during.status, during.verdict, during.finished_at], ["running", null, null]);
    assert.deepEqual((await w.owner.as("GET", `${at(w)}/verifications/${id}`)).json, done.json);
    store.state.during = () => {
      throw new StoreFailure("internal_error", "failed");
    };
    assert.deepEqual(said(await check()), silent);
    store.state.during = undefined;
    // The world brings a failed check of its own.
    const all = await w.owner.as("GET", at(w) + "/verifications");
    assert.deepEqual(
      all.json.data.map((v: { status: string }) => v.status),
      ["failed", "completed", "failed"],
    );
    const paged = await w.owner.as("GET", at(w) + "/verifications?limit=2");
    const last = await w.owner.as(
      "GET",
      at(w) + "/verifications?limit=2&cursor=" + paged.json.page.next_cursor,
    );
    assert.deepEqual([...paged.json.data, ...last.json.data], all.json.data);
    for (const evidence_ids of [
      [],
      [one, one],
      ["evd_x"],
      Array.from({ length: 101 }, () => external("evd")),
    ])
      assert.equal((await check({ evidence_ids })).status, 422);
    // A check belongs to its case.
    const other = await second(w);
    assert.deepEqual(said(await w.owner.as("GET", `${other}/verifications/${id}`)), missing);
  });
  // Another case of the same organization with the same lead.
  async function second(w: World) {
    const made = await w.owner.as("POST", w.url + "/cases", {
      body: { title: "Second", scope: { purpose: "exercise", source_ids: [source] } },
    });
    const ids = { ...w.ids, case_id: made.json.id as string };
    await assigned(f, { ...w, ids }, w.owner, "case_lead");
    return `${w.url}/cases/${made.json.id}`;
  }

  await exports_(t, f, store);
});

const exports_ = (t: test.TestContext, f: Setup, store: SyntheticStore) =>
  t.test("exports", async (t) => {
    const at = (w: World, id = "") =>
      `${w.url}/cases/${w.ids.case_id}/exports${id ? "/" + id : ""}`;
    const request = (w: World, who: Person, body: object = {}) =>
      who.as("POST", at(w), { body: { reason: "For the regulator", ...body } });
    const act = (w: World, id: string, what: string, as: Asker, body?: object) =>
      as("POST", at(w, id) + "/" + what, body ? { body } : {});
    const conflict = (a: Answer) => [...said(a), a.json.reason];
    const because = (reason: string) => [409, "resource.conflict", reason];
    const change = (w: World, set: string, id: string) =>
      scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
        tx.query("UPDATE control.evidence_export_requests SET " + set + " WHERE id=$1", [
          internal("exp", id),
        ]),
      );

    await t.test("one person asks, another one decides", async () => {
      const w = await world(f),
        n = store.asked.length;
      const ids = [external("evd"), external("evd")];
      const made = await request(w, w.member, { evidence_ids: [...ids].reverse() });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      const { id, requested_at, expires_at, ...rest } = made.json;
      assert.deepEqual(rest, {
        status: "pending_approval",
        scope_revision: 1,
        evidence_ids: [...ids].sort(),
        redaction_profile: "standard",
        reason: "For the regulator",
        requested_by: { user_id: w.member.wire, name: "Kofi Boateng" },
        decided_by: null,
        decided_at: null,
        decision_reason: null,
        approver_available: true,
        // Nothing can produce the copy yet, and nothing pretends to.
        bundle_status: "unavailable",
      });
      const hours = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 3600000);
      assert.equal(hours(requested_at, expires_at), 7 * 24);
      const approved = await act(w, id, "approve", w.owner.as);
      assert.equal(approved.status, 200, JSON.stringify(approved.json));
      assert.deepEqual(
        [approved.json.status, approved.json.decided_by, approved.json.bundle_status],
        ["approved", { user_id: w.owner.wire, name: "Ama Mensah" }, "unavailable"],
      );
      assert.equal(hours(approved.json.decided_at, approved.json.expires_at), 24);
      assert.deepEqual((await w.member.as("GET", at(w, id))).json, approved.json);
      // The evidence store was not asked for anything.
      assert.equal(store.asked.length, n);
      const trail = (await f.trail(w)).filter((e) => /^evidence\.export_/.test(e.action));
      assert.deepEqual(
        trail.map((e) => [e.action, e.actor_id, e.target]),
        [
          ["evidence.export_requested", w.member.wire, w.ids.case_id],
          ["evidence.export_approved", w.owner.wire, w.ids.case_id],
        ],
      );
      const { approval_id, ...details } = trail[1]!.details as Record<string, unknown>;
      assert.match(String(approval_id), /^apr_/);
      assert.deepEqual(details, {
        export_id: id,
        requested_by: w.member.wire,
        scope_revision: 1,
      });
      assert.deepEqual(
        (await f.events(w)).filter((e) => e.event_type.includes("export")).map((e) => e.data),
        [
          {
            organization_id: w.id,
            case_id: w.ids.case_id,
            export_id: id,
            requested_by: w.member.wire,
          },
          {
            organization_id: w.id,
            case_id: w.ids.case_id,
            export_id: id,
            requested_by: w.member.wire,
            approved_by: w.owner.wire,
          },
        ],
      );
      assert.ok(!JSON.stringify([trail, await f.events(w)]).includes("regulator"));
    });
    await t.test("nobody decides about their own request", async () => {
      const w = await world(f);
      const { id } = (await request(w, w.owner)).json;
      for (const [what, body] of [
        ["approve", undefined],
        ["reject", { reason: "No" }],
      ] as const)
        assert.deepEqual(said(await act(w, id, what, w.owner.as, body)), [
          403,
          "policy.separation_of_duties",
        ]);
      assert.equal((await w.owner.as("GET", at(w, id))).json.status, "pending_approval");
      // Nor would the database accept it.
      for (const status of ["approved", "rejected"])
        await assert.rejects(
          change(
            w,
            `status='${status}',decided_by=requested_by,decided_at=now()` +
              (status === "approved" ? ",approval_id=gen_random_uuid()" : ""),
            id,
          ),
          { code: "23514" },
        );
      const admin = await f.join(w, await f.person(), "security_admin");
      assert.equal((await act(w, id, "approve", admin.as)).status, 200);
    });
    await t.test("a decision needs a recent second factor", async () => {
      const w = await world(f);
      for (const mfaAt of [undefined, stale()])
        for (const [what, body] of [
          ["approve", undefined],
          ["reject", { reason: "No" }],
        ] as const)
          assert.deepEqual(
            said(await act(w, w.ids.export_id!, what, w.owner.session({ mfaAt }), body)),
            [401, "auth.step_up_required"],
          );
    });
    await t.test("a decision is made once", async () => {
      const w = await world(f),
        id = w.ids.export_id!;
      const again = { key: "approve-" + id };
      const first = await w.owner.as("POST", at(w, id) + "/approve", again);
      const repeated = await w.owner.as("POST", at(w, id) + "/approve", again);
      assert.deepEqual([first.status, repeated.json], [200, first.json]);
      for (const [what, body] of [
        ["approve", undefined],
        ["reject", { reason: "Too late" }],
      ] as const)
        assert.deepEqual(
          conflict(await act(w, id, what, w.owner.as, body)),
          because("already_decided"),
        );
      const other = await wanted(f, w, w.member);
      const no = await act(w, other, "reject", w.owner.as, { reason: "Not needed" });
      assert.deepEqual([no.json.status, no.json.decision_reason], ["rejected", "Not needed"]);
      assert.deepEqual(
        conflict(await act(w, other, "approve", w.owner.as)),
        because("already_decided"),
      );
      assert.ok(!JSON.stringify(await f.trail(w)).includes("Not needed"));
    });
    await t.test("two deciders at once: the first one decides", async () => {
      const w = await world(f);
      const admin = await f.join(w, await f.person(), "security_admin");
      for (let i = 0; i < 5; i++) {
        const id = await wanted(f, w, w.member);
        const [a, b] = await Promise.all([
          act(w, id, "approve", w.owner.as),
          act(w, id, "reject", admin.as, { reason: "No" }),
        ]);
        const lost = a.status === 200 ? b : a;
        assert.deepEqual([a.status, b.status].sort(), [200, 409]);
        assert.deepEqual(conflict(lost), because("already_decided"));
      }
    });
    await t.test(
      "only the person who asked takes a request back, also after approval",
      async () => {
        const w = await world(f);
        const approved = w.ids.export_id!,
          pending = await wanted(f, w, w.member);
        assert.equal((await act(w, approved, "approve", w.owner.as)).status, 200);
        for (const id of [approved, pending]) {
          assert.deepEqual(said(await act(w, id, "cancel", w.owner.as)), [403, "auth.forbidden"]);
          const back = await act(w, id, "cancel", w.member.as);
          assert.deepEqual([back.status, back.json.status], [200, "cancelled"]);
          assert.deepEqual(back.json.decided_by, { user_id: w.member.wire, name: "Kofi Boateng" });
          assert.deepEqual(
            conflict(await act(w, id, "cancel", w.member.as)),
            because("already_decided"),
          );
        }
        const trail = (await f.trail(w)).filter((e) => e.action === "evidence.export_cancelled");
        assert.deepEqual(
          trail.map((e) => e.details.from),
          ["approved", "pending_approval"],
        );
      },
    );
    await t.test("another scope ends every request and every approval", async () => {
      const w = await world(f);
      const approved = w.ids.export_id!,
        pending = await wanted(f, w, w.member);
      assert.equal((await act(w, approved, "approve", w.owner.as)).status, 200);
      const scope = { purpose: "exercise", source_ids: ["elsewhere"], reason: "Other machine" };
      const url = `${w.url}/cases/${w.ids.case_id}/scope`;
      assert.equal((await w.owner.as("PUT", url, { body: scope, revision: 1 })).status, 200);
      const list = await w.member.as("GET", at(w) + "?status=superseded");
      assert.deepEqual(
        new Set(list.json.data.map((e: { id: string }) => e.id)),
        new Set([approved, pending]),
      );
      assert.deepEqual((await w.member.as("GET", at(w) + "?status=approved")).json.data, []);
      assert.deepEqual(
        conflict(await act(w, pending, "approve", w.owner.as)),
        because("scope_changed"),
      );
      assert.deepEqual(
        conflict(await act(w, approved, "cancel", w.member.as)),
        because("scope_changed"),
      );
    });
    await t.test("requests and approvals lapse", async () => {
      const w = await world(f);
      const approved = w.ids.export_id!,
        pending = await wanted(f, w, w.member);
      assert.equal((await act(w, approved, "approve", w.owner.as)).status, 200);
      for (const id of [approved, pending]) {
        await change(w, "expires_at=now()", id);
        assert.equal((await w.member.as("GET", at(w, id))).json.status, "expired");
      }
      assert.deepEqual(
        conflict(await act(w, pending, "approve", w.owner.as)),
        because("request_expired"),
      );
      assert.deepEqual(
        conflict(await act(w, approved, "cancel", w.member.as)),
        because("request_expired"),
      );
    });
    await t.test("an approval does not reach somebody who lost the role", async () => {
      const w = await world(f);
      const url = `${w.url}/cases/${w.ids.case_id}/members/${w.member.wire}`;
      const approve = () => act(w, w.ids.export_id!, "approve", w.owner.as);
      const viewer = await w.owner.as("PUT", url, { body: { role: "case_viewer" } });
      assert.equal(viewer.status, 200);
      assert.deepEqual(conflict(await approve()), because("requester_left"));
      assert.equal((await w.owner.as("DELETE", url)).status, 204);
      assert.deepEqual(conflict(await approve()), because("requester_left"));
      const back = await w.owner.as("PUT", url, { body: { role: "case_investigator" } });
      assert.equal(back.status, 200);
      assert.equal((await approve()).status, 200);
    });
    await t.test("a closed case takes no requests", async () => {
      const w = await world(f);
      const url = `${w.url}/cases/${w.ids.case_id}/close`;
      assert.equal((await w.owner.as("POST", url, { body: { reason: "Done" } })).status, 200);
      assert.deepEqual(conflict(await request(w, w.member)), because("case_closed"));
      assert.deepEqual(
        conflict(await act(w, w.ids.export_id!, "approve", w.owner.as)),
        because("scope_changed"),
      );
      assert.equal((await w.member.as("GET", at(w))).status, 200);
    });
    await t.test("at most 20 wait for a decision", async () => {
      const w = await world(f);
      const made = await Promise.all(Array.from({ length: 19 }, () => wanted(f, w, w.member)));
      assert.deepEqual(said(await request(w, w.member)), [429, "quota.exceeded"]);
      await change(w, "expires_at=now()", made[0]!);
      assert.equal((await request(w, w.member)).status, 201);
      assert.deepEqual(said(await request(w, w.member)), [429, "quota.exceeded"]);
      // Another scope ends all of them, so there is room again.
      const url = `${w.url}/cases/${w.ids.case_id}/scope`;
      const body = { purpose: "exercise", source_ids: [source, "second"], reason: "One more" };
      assert.equal((await w.owner.as("PUT", url, { body, revision: 1 })).status, 200);
      assert.equal((await request(w, w.member)).status, 201);
    });
    await t.test("what a request may say", async () => {
      const w = await world(f);
      const one = external("evd");
      for (const [body, pointer] of [
        [{ reason: "" }, "/reason"],
        [{ reason: "x".repeat(513) }, "/reason"],
        [{ reason: "two\nlines" }, "/reason"],
        [{ redaction_profile: "none" }, "/redaction_profile"],
        [{ evidence_ids: [] }, "/evidence_ids"],
        [{ evidence_ids: [one, one] }, "/evidence_ids"],
        [{ status: "approved" }, "/status"],
      ] as const) {
        const a = await request(w, w.member, body);
        assert.deepEqual([a.status, a.json.errors?.[0].pointer], [422, pointer], pointer);
      }
      // Without a list it is about everything in the scope.
      assert.equal((await request(w, w.member, { evidence_ids: null })).json.evidence_ids, null);
    });
    await t.test("the application cannot store a request that is already decided", async () => {
      const w = await world(f);
      await assert.rejects(
        scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
          tx.query(
            `INSERT INTO control.evidence_export_requests (id,tenant_id,case_id,scope_revision,
 redaction_profile,reason,requested_by,expires_at,status)
 VALUES (gen_random_uuid(),$1,$2,1,'standard','x',$3,now(),'approved')`,
            [w.tenant, internal("case", w.ids.case_id!), w.member.id],
          ),
        ),
        { code: "42501" },
      );
    });
  });

test("the job runs every minute", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const store = syntheticStore();
  const f = await setup({ store });
  t.after(() => f.close());
  const w = await world(f);
  let release = () => {};
  store.state.during = () => new Promise<void>((r) => (release = r));
  const pending = w.owner.as("GET", `${w.url}/cases/${w.ids.case_id}/evidence`);
  await waitFor(async () => (await attempts(f, w)).length === 1);
  await f.beyond(
    "UPDATE control.evidence_access_open SET since=since-interval '6 minutes' WHERE tenant_id=$1",
    [w.tenant],
  );
  t.mock.timers.tick(59999);
  await delay(200);
  assert.equal((await attempts(f, w))[0]!.outcome, null);
  t.mock.timers.tick(1);
  await waitFor(async () => (await attempts(f, w))[0]!.outcome === "unknown", 5000);
  release();
  assert.deepEqual(said(await pending), silent);
});
