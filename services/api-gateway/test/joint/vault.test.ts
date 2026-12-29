// The API and the evidence vault as two real processes, with made-up evidence. What counts here: nothing is
// shown without the vault's record of its release and ours of the outcome, to nobody without the right,
// and whatever happens to the vault, the answer is evidence or a clear refusal.
import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { external, internal } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { Statements } from "../../src/modules/evidence/statements";
import { EvidenceVault } from "../../src/vault/client";
import { read, type Json } from "../../src/vault/document";
import { signer } from "../../src/vault/keys";
import { run } from "../../src/vault/program";
import { lifetime, signed, type Question } from "../../src/vault/request";
import type { Terms } from "../../src/vault/scope";
import type { Telling } from "../integration/telling-process";
import { Browser } from "../integration/browser";
import { cfg, parties, quiet, setup, waitFor, worker } from "../integration/setup";
import type { Answer, Asker, Person } from "../integration/setup";
import { account, issuer } from "../issuer";
import {
  about,
  accesses,
  api,
  compared,
  control,
  ending,
  everyEntryKnown,
  facts,
  ledger,
  logSize,
  question,
  registrations,
  relay,
  scopesCompared,
  started,
  told,
  tried,
  type Ours,
  type Place,
} from "./vault";
const said = (a: Answer) => [a.status, a.code];
const missing = [404, "resource.not_found"],
  silent = [503, "evidence.store_unavailable"];
const rounds = Number(process.env.VAULT_ROUNDS ?? 10);
// A refusal says that nothing can be said, and that asking again can help.
function saysNothing(a: Answer) {
  assert.deepEqual(said(a), silent, JSON.stringify(a.json));
  assert.ok(a.json.retryable && !("data" in a.json) && !/evd_|cus_/.test(JSON.stringify(a.json)));
}

test("the API and the vault as two processes", { skip: !!facts.damaged_tenant }, async (t) => {
  const { f, vault, places, inquiry, role, ready, ...tells } = await started(t),
    { relayed, settle, standing, register, due } = tells,
    [p, other] = places as [Place, Place];
  assert.ok(other, "Two organizations are needed");
  // Whatever a test did to it, the next one finds it running.
  t.afterEach(async () => {
    await control("thaw").catch(() => undefined);
    // Only where a test did not get to it. What was changed stays closed until the next start.
    await control("mend", other.tenant_id).then(
      () => control("stop"),
      () => undefined,
    );
    await control("start").catch(() => undefined);
    await ready();
  });
  const get = (w: Place, path: string, as: Asker = w.owner.as) => as("GET", w.home + path),
    last = async (w: Place) => (await accesses(f, w)).at(-1)!,
    terms = async (case_id: string) =>
      (
        await f.beyond("SELECT * FROM control.case_scopes WHERE case_id=$1 ORDER BY revision", [
          internal("case", case_id),
        ])
      ).at(-1) as Terms;
  // Everything that a list holds, page by page.
  async function all(w: Place, path = "/evidence?limit=100") {
    const ids: string[] = [];
    let cursor = "";
    do {
      const a = await get(w, path + cursor);
      assert.equal(a.status, 200, JSON.stringify(a.json));
      for (const e of a.json.data) {
        assert.equal(e.source_id, w.held.collector_id);
        ids.push(e.evidence_id);
      }
      cursor = a.json.page.has_more ? "&cursor=" + a.json.page.next_cursor : "";
    } while (cursor);
    assert.equal(new Set(ids).size, ids.length);
    return ids;
  }
  // Changes the scope of a case as people do. It gets the next revision.
  async function see(w: Place, more: object) {
    const { newest } = await standing(w.case_id),
      body = {
        purpose: "exercise",
        source_ids: [w.held.collector_id],
        reason: "Synthetic",
        ...more,
      },
      a = await w.owner.as("PUT", w.home + "/scope", { body, revision: newest });
    assert.equal(a.status, 200, JSON.stringify(a.json));
  }
  // The vault stands still while somebody asks and something changes. Then it answers, to somebody who
  // may not have the right any more.
  async function meanwhile(w: Place, ask: () => Promise<Answer>, change: () => Promise<unknown>) {
    const before = (await accesses(f, w)).length;
    await control("freeze");
    let pending;
    try {
      pending = ask();
      await waitFor(async () => (await accesses(f, w)).length > before, 3000);
      await change();
    } finally {
      await control("thaw");
    }
    return pending;
  }
  // Asks without the API, so there is no record on our side. Gives the code of the refusal.
  async function directly(asked: Question) {
    tried.add(asked.access_id);
    const o = await vault.ask(asked);
    return o.served ? "served" : o.code;
  }
  const phases = (w: Place, a: Ours) => about(ledger(w.tenant_id), a.access_id).map((e) => e.phase);

  await t.test("a case that the vault does not know shows nothing", async () => {
    // Our side believes that it was registered.
    saysNothing(await get(p, "/evidence"));
    assert.equal(ending(await last(p)), "refused case_not_registered exited 3");
    for (const w of places) await register(w.case_id);
    assert.equal((await get(p, "/evidence")).status, 200);
  });
  await t.test("the vault hears of every change, and nobody reads before", async () => {
    const q = await inquiry(p, {}, false);
    const confirmed = async () => (await get(q, "")).json.scope_confirmed as boolean;
    const move = async (to: "close" | "reopen") => {
      const a = await p.owner.as("POST", `${q.home}/${to}`, { body: { reason: "Synthetic" } });
      assert.equal(a.status, 200, JSON.stringify(a.json));
    };
    await see(q, { source_ids: [p.held.collector_id, "second"] });
    await see(q, {});
    await move("close");
    await move("reopen");
    const n = ledger(p.tenant_id).length;
    for (const path of ["/evidence", "/custody"]) {
      saysNothing(await get(q, path));
      assert.equal(ending(await last(q)), "refused scope_unconfirmed null null");
    }
    assert.deepEqual([await confirmed(), ledger(p.tenant_id).length], [false, n]);
    // Five revisions, and then whose the sources of the last one are.
    assert.equal(await settle(), 6);
    assert.equal(await confirmed(), true);
    assert.equal((await get(q, "/evidence")).status, 200);
    const entries = registrations(p.tenant_id, q.case_id);
    assert.deepEqual(
      entries.map((e) => e.details.case_scope!.scope_version),
      ["1", "2", "3", "4", "5"],
    );
    // Each answer that the relay wrote down names the record that the vault made of it.
    const answers = (await told(f, p)).filter(
      (a) => a.case_id === q.case_id && a.operation === "case_scope.register",
    );
    assert.deepEqual(
      answers.map((a) => [a.result, a.custody_id]),
      entries.map((e) => ["confirmed", e.custody_id]),
    );
    assert.equal(await settle(), 0);
  });

  await t.test("the vault says which sources belong to the organization", async () => {
    const theirs = other.held.collector_id;
    const asked = async (source_ids: string[]) => {
      const q = await inquiry(p, { source_ids }),
        a = (await told(f, p)).filter((a) => a.case_id === q.case_id).at(-1)!,
        [row] = await f.beyond(
          "SELECT sources_verified_revision AS sourced FROM control.cases WHERE id=$1",
          [internal("case", q.case_id)],
        );
      assert.deepEqual(
        [a.operation, a.result, a.revision, a.held_version, a.custody_id],
        ["case_scope.confirm_sources", "confirmed", 1, "1", null],
      );
      // In a managed organization that is no reason to refuse anything.
      assert.equal((await get(q, "/evidence")).status, 200);
      return [a.sources_enrolled, a.sources_missing, row!.sourced];
    };
    const mine = p.held.collector_id;
    assert.deepEqual(await asked([mine]), [[mine], [], 1]);
    // It says the same about a source of another organization as about one that nobody has.
    assert.deepEqual(await asked([mine, theirs]), [[mine], [theirs], null]);
    assert.deepEqual(await asked([mine, "nobody"]), [[mine], ["nobody"], null]);
  });

  await t.test("every kind of read, with its records on both sides", async () => {
    const id = p.held.an_evidence_id;
    for (const [path, operation] of [
      ["/evidence", "evidence.list"],
      ["/evidence/" + id, "evidence.get"],
      [`/evidence/${id}/raw`, "evidence.get_raw"],
      ["/custody", "custody.history"],
      ["/custody?evidence_id=" + id, "custody.history"],
    ] as const) {
      const a = await get(p, path);
      assert.equal(a.status, 200, path + JSON.stringify(a.json));
      const mine = await last(p);
      assert.deepEqual([mine.operation, ending(mine)], [operation, "completed null exited 0"]);
      assert.deepEqual(phases(p, mine), ["release_attempted", "release_completed"]);
    }
    // The history of a record in a case names the access that read it there a moment ago.
    const history = await get(p, "/custody?limit=100&evidence_id=" + id);
    const reads = (await accesses(f, p)).filter(
      (a) => external("case", a.case_id) === p.case_id && a.evidence_ids?.includes(id),
    );
    assert.ok(reads.length >= 2);
    for (const { access_id } of reads)
      assert.ok(history.json.data.some((e: { access_id: string }) => e.access_id === access_id));
  });
  await t.test("the list is complete, for each organization its own", async () => {
    const lists: Set<string>[] = [];
    for (const w of places) {
      const ids = await all(w);
      assert.equal(ids.length, w.held.records + (w.held.later_records ?? 0));
      assert.ok(ids.includes(w.held.an_evidence_id));
      lists.push(new Set(ids));
    }
    assert.ok([...lists[0]!].every((id) => !lists[1]!.has(id)));
  });

  // The requirement is a p95 under 200 ms for a list, with 10,000 records. What counts is how long the
  // caller waits. This only measures, because the time depends on the machine and its power supply. Whoever
  // records the run compares.
  // For each call the vault reads the newest file of its custody log, which grows with every access. So this
  // runs twice, and says how large that file was.
  const speed = async (t: TestContext) => {
    const times = (all: number[]) => {
      all.sort((a, b) => a - b);
      const [p50, p95, longest] = [0.5, 0.95, 1].map((q) => all[Math.ceil(q * all.length) - 1]!);
      return `median ${p50!.toFixed()}, p95 ${p95!.toFixed()}, longest ${longest!.toFixed()} ms`;
    };
    async function measure(what: string, n: number, path: () => string, then = (_: Answer) => {}) {
      const from = (await accesses(f, p)).length,
        waited: number[] = [];
      for (let i = 0; i < n; i++) {
        const start = performance.now(),
          a = await get(p, path());
        waited.push(performance.now() - start);
        assert.equal(a.status, 200, JSON.stringify(a.json));
        then(a);
      }
      const calls = (await accesses(f, p)).slice(from).map((a) => a.duration_ms!);
      assert.equal(calls.length, n);
      const size = (logSize(p.tenant_id) / 1e6).toFixed(1);
      t.diagnostic(
        `${what}: ${times(waited)}; the call alone: ${times(calls)}; ${n} reads; log then ${size} MB`,
      );
    }
    const list = "/evidence?limit=100",
      id = p.held.an_evidence_id,
      { event_type } = (await get(p, "/evidence/" + id)).json;
    t.diagnostic(`${p.held.records + (p.held.later_records ?? 0)} records, ${event_type}`);
    await measure("the first page of 100", 100, () => list);
    let cursor = "";
    await measure(
      "page after page",
      100,
      () => list + cursor,
      ({ json }) => (cursor = json.page.has_more ? "&cursor=" + json.page.next_cursor : ""),
    );
    await measure("one event type", 100, () => `${list}&event_type=${event_type}`);
    await measure("one record", 20, () => "/evidence/" + id);
    await measure("the custody history", 20, () => "/custody");
  };
  await t.test("how long a read takes at the beginning", speed);

  await t.test("nothing of another organization, whichever way it is asked for", async () => {
    const before = ledger(other.tenant_id).length,
      theirs = other.held.an_evidence_id;
    // Its case does not exist for a stranger, and its records do not exist in one's own case.
    for (const path of ["/evidence", "/evidence/" + theirs, "/custody"])
      assert.deepEqual(said(await get(other, path, p.owner.as)), missing);
    for (const path of ["", "/raw"]) {
      assert.deepEqual(said(await get(p, `/evidence/${theirs}${path}`)), missing);
      const mine = await last(p);
      assert.equal(ending(mine), "refused not_found exited 3");
      assert.deepEqual(phases(p, mine), ["release_refused"]);
      assert.ok(mine.refusal_custody_id);
    }
    // The history of a record that is not in the case says nothing about it either.
    const history = await get(p, "/custody?evidence_id=" + theirs);
    assert.ok(history.status !== 200 || !history.json.data.length, JSON.stringify(history.json));
    // A source of another organization in one's own scope finds nothing.
    const wide = await inquiry(p, { source_ids: [p.held.collector_id, other.held.collector_id] });
    assert.equal((await all(wide)).length, p.held.records + (p.held.later_records ?? 0));
    // Nor does it help if this service itself mixes the two up.
    const scope = await terms(p.case_id);
    for (const [tenant_id, case_id] of [
      [other.tenant_id, p.case_id],
      [p.tenant_id, other.case_id],
    ] as const) {
      const code = await directly(question({ tenant_id }, case_id, scope));
      assert.equal(code, "case_not_registered");
    }
    assert.equal(ledger(other.tenant_id).length, before);
  });

  // Its entries name neither a case nor an organization, so nobody but the vault can keep them apart.
  await t.test("a custody history names nothing of another case or organization", async () => {
    // Two cases of one organization look at the same evidence.
    const one = await inquiry(p),
      two = await inquiry(p),
      id = p.held.an_evidence_id;
    for (const w of [one, two, other])
      for (const path of ["/evidence", "/evidence/" + w.held.an_evidence_id, "/custody"])
        assert.equal((await get(w, path)).status, 200);
    for (const about of ["", "&evidence_id=" + id]) {
      const before = ledger(p.tenant_id),
        named: string[] = [];
      let cursor = "";
      do {
        const a = await get(one, "/custody?limit=3" + about + cursor);
        assert.equal(a.status, 200, JSON.stringify(a.json));
        named.push(...a.json.data.map((e: { id: string }) => e.id));
        cursor = a.json.page.has_more ? "&cursor=" + a.json.page.next_cursor : "";
      } while (cursor);
      const mine = before.filter((e) => e.case_id === one.case_id),
        theirs = new Set(ledger(other.tenant_id).map((e) => e.custody_id)),
        all = new Map(ledger(p.tenant_id).map((e) => [e.custody_id, e]));
      assert.ok(theirs.size && before.some((e) => e.case_id === two.case_id));
      for (const custody_id of named) {
        assert.ok(!theirs.has(custody_id), custody_id);
        // About one record it also says what was done with the batch, which belongs to no case.
        const of_case = all.get(custody_id)!.case_id;
        assert.ok(of_case === one.case_id || (about && of_case === null), custody_id);
      }
      // And it leaves out nothing of its own.
      const expected = about ? mine.filter((e) => e.details.evidence_ids?.includes(id)) : mine;
      assert.ok(expected.length >= 2);
      for (const e of expected) assert.ok(named.includes(e.custody_id), e.custody_id);
    }
  });

  await t.test("a scope with an end shows nothing from after it", async (t) => {
    if (!facts.split_at_utc) return t.skip("nothing was stored later");
    const early = await inquiry(p, { ingested_until: facts.split_at_utc }),
      late = p.held.a_later_evidence_id!;
    const ids = await all(early);
    assert.equal(ids.length, p.held.records);
    assert.ok(!ids.includes(late));
    assert.deepEqual(said(await get(early, "/evidence/" + late)), missing);
    assert.equal(ending(await last(early)), "refused not_found exited 3");
    // A filter cannot reach further than the scope.
    const far = "/evidence?limit=100&ingested_until=2100-01-01T00:00:00Z";
    assert.equal((await all(early, far)).length, p.held.records);
    // Narrower while the vault is answering: what it gives is not shown.
    const whole = await inquiry(p);
    const narrow = {
      ...{ purpose: "exercise", source_ids: [p.held.collector_id] },
      ...{ ingested_until: facts.split_at_utc, reason: "Too much" },
    };
    const a = await meanwhile(
      whole,
      () => get(whole, "/evidence/" + late),
      async () => {
        const r = await p.owner.as("PUT", whole.home + "/scope", { body: narrow, revision: 1 });
        assert.equal(r.status, 200, JSON.stringify(r.json));
      },
    );
    saysNothing(a);
    const mine = await last(whole);
    assert.equal(ending(mine), "refused scope_changed exited 0");
    assert.deepEqual(phases(whole, mine), ["release_attempted", "release_completed"]);
    // Until the vault knows the new scope, it is not asked. Afterwards the record is gone.
    saysNothing(await get(whole, "/evidence"));
    assert.equal(ending(await last(whole)), "refused scope_unconfirmed null null");
    await register(whole.case_id);
    assert.deepEqual(said(await get(whole, "/evidence/" + late)), missing);
    assert.equal((await get(whole, "/evidence/" + p.held.an_evidence_id)).status, 200);
    // The vault refuses the old scope by itself.
    const old = { ...(await terms(whole.case_id)), ...{ revision: 1, ingested_until: null } };
    assert.equal(await directly(question(p, whole.case_id, old)), "scope_stale");
  });

  await t.test("a closed case shows no evidence, also when it closes in between", async () => {
    const q = await inquiry(p);
    const a = await meanwhile(
      q,
      () => get(q, "/evidence"),
      async () => {
        const r = await p.owner.as("POST", q.home + "/close", { body: { reason: "Done" } });
        assert.equal(r.status, 200, JSON.stringify(r.json));
      },
    );
    assert.deepEqual([...said(a), a.json.reason], [409, "resource.conflict", "case_closed"]);
    const mine = await last(q);
    assert.equal(ending(mine), "refused case_closed exited 0");
    assert.deepEqual(mine.evidence_ids, []);
    // The vault's record of the release stands. Ours says that nobody saw it.
    assert.deepEqual(phases(q, mine), ["release_attempted", "release_completed"]);
    for (const path of ["/evidence", "/evidence/" + p.held.an_evidence_id])
      assert.deepEqual(said(await get(q, path)), [409, "resource.conflict"]);
    // Who read what stays readable, as soon as the vault knows that the case is closed.
    saysNothing(await get(q, "/custody"));
    await register(q.case_id);
    assert.equal((await get(q, "/custody")).status, 200);
    assert.deepEqual(said(await get(q, "/evidence")), [409, "resource.conflict"]);
  });

  await t.test("whoever loses the right to ask sees nothing, also in between", async (t) => {
    const url = "/evidence/" + p.held.an_evidence_id,
      q = await inquiry(p);
    const colleague = async () => {
      const who = await f.join(p, await f.person(), "member");
      await role(p, q.case_id, who, "case_viewer");
      assert.equal((await get(q, url, who.as)).status, 200);
      return who;
    };
    const update = (text: string, id: string) => () => f.beyond(text, [id]);
    for (const [name, table, change, back] of [
      [
        "the role is taken away",
        "role",
        "UPDATE control.role_grants SET revoked_at=now(),revoked_by=granted_by WHERE principal_id=$1",
        null,
      ],
      [
        "the account is disabled",
        "user",
        "UPDATE control.users SET status='disabled' WHERE id=$1",
        null,
      ],
      [
        "the customer is suspended",
        "tenant",
        "UPDATE control.tenants SET status='suspended' WHERE id=$1",
        "UPDATE control.tenants SET status='active' WHERE id=$1",
      ],
    ] as const)
      await t.test(name, async () => {
        const who = await colleague(),
          id = table === "tenant" ? p.tenant : who.id;
        let a: Answer, lost: Ours;
        try {
          a = await meanwhile(q, () => get(q, url, who.as), update(change, id));
          lost = await last(q);
        } finally {
          if (back) await update(back, id)();
        }
        assert.deepEqual(said(a), missing, JSON.stringify(a.json));
        assert.ok(!JSON.stringify(a.json).includes(p.held.an_evidence_id));
        assert.equal(ending(lost), "refused access_ended exited 0");
        assert.deepEqual(phases(q, lost), ["release_attempted", "release_completed"]);
        // The next request does not reach the vault. That a disabled account stops there too is up to the
        // sign-in, which these callers have not passed. The next test has it.
        if (table !== "role") return;
        const n = ledger(p.tenant_id).length;
        assert.deepEqual(said(await get(q, url, who.as)), missing);
        assert.equal(ledger(p.tenant_id).length, n);
      });
  });
  await t.test(
    "with the real sign-in, a disabled account does not get as far as the vault",
    async () => {
      const q = await inquiry(p),
        url = q.home + "/evidence/" + p.held.an_evidence_id,
        idp = await issuer(parties),
        real = await setup({ issuer: idp, evidence: api });
      try {
        await real.app.get(EvidenceVault).look();
        const b = new Browser(real, idp),
          { page } = await b.signIn(account(), {}, { second: true }),
          who = { id: internal("usr", page.json.user.id as string)! } as Person;
        await f.join(p, who, "member");
        await role(p, q.case_id, who, "case_viewer");
        const shown = await b.ask("GET", url);
        assert.equal(shown.status, 200, JSON.stringify(shown.json));
        const mine = await last(q);
        assert.deepEqual([mine.actor_id, ending(mine)], [who.id, "completed null exited 0"]);
        const n = ledger(p.tenant_id).length,
          asked = (await accesses(f, p)).length;
        await f.beyond("UPDATE control.users SET status='disabled' WHERE id=$1", [who.id]);
        const a = await b.ask("GET", url);
        assert.deepEqual(
          [...said(a), a.json.reason],
          [401, "auth.session_revoked", "account_disabled"],
        );
        // It is not even an access. Neither side has a new record.
        assert.deepEqual([ledger(p.tenant_id).length, (await accesses(f, p)).length], [n, asked]);
      } finally {
        await real.close();
      }
    },
  );

  await t.test("nobody but the two services is heard, and nobody twice", async () => {
    const scope = await terms(p.case_id),
      n = ledger(p.tenant_id).length;
    const send = async (bytes: Uint8Array) => {
      const args = ["call", "--socket", api.socket, "--wait-seconds", "8"];
      const { exit, output } = await run(api.program, args, bytes, 8000);
      const answer = read(output) as { [name: string]: Json } & {
        readonly error: { readonly code: string } | null;
      };
      return { exit, answer, code: answer.error?.code };
    };
    const ask = (): Question => question(p, p.case_id, scope);
    const strange = generateKeyPairSync("ed25519").privateKey;
    // A key that nobody enrolled, under any name, and each key of ours under another name.
    for (const by of [
      signer(external("svc"), strange),
      signer(api.signer.service, strange),
      signer(relay.signer.service, api.signer.key),
      signer(api.signer.service, relay.signer.key),
    ]) {
      const { exit, code, answer } = await send(signed(api.vault, by, ask()));
      assert.deepEqual([exit, code, answer.access_id], [3, "caller_not_authenticated", null]);
    }
    const stranger = new EvidenceVault({ ...api, signer: signer(external("svc"), strange) }, quiet);
    await stranger.look();
    const o = await stranger.ask(ask());
    assert.deepEqual([o.served, !o.served && o.code], [false, "caller_not_authenticated"]);
    // Too late, for another vault, and with one letter changed after signing.
    const late = await send(signed(api.vault, api.signer, ask(), Date.now() - lifetime));
    assert.deepEqual([late.exit, late.code], [3, "request_expired"]);
    const elsewhere = await send(signed("another-vault", api.signer, ask()));
    assert.equal(elsewhere.exit, 3);
    const text = signed(api.vault, api.signer, ask()).toString();
    const changed = await send(Buffer.from(text.replace('"limit":5', '"limit":6')));
    assert.equal(changed.exit, 3);
    assert.equal(ledger(p.tenant_id).length, n);
    // The same document a second time. The first one counts.
    const mine = ask(),
      once = signed(api.vault, api.signer, mine);
    assert.equal((await send(once)).exit, 0);
    // The API has no record of this one, and the comparison of the two histories notices that.
    await assert.rejects(everyEntryKnown(f, p), new RegExp(`neither the API.*${mine.access_id}`));
    tried.add(mine.access_id);
    await everyEntryKnown(f, p);
    const again = await send(once);
    assert.deepEqual([again.exit, again.code], [3, "request_replayed"]);
    assert.deepEqual(
      about(ledger(p.tenant_id), mine.access_id).map((e) => e.phase),
      ["release_attempted", "release_completed"],
    );
  });

  await t.test("a vault that was stopped, and that stands still", async () => {
    await control("stop");
    for (const path of ["/evidence", "/evidence/" + p.held.an_evidence_id, "/custody"]) {
      saysNothing(await get(p, path));
      assert.equal(ending(await last(p)), "failed vault_unreachable exited 2");
    }
    // Everything else goes on.
    assert.equal((await fetch(f.baseUrl + "/readyz")).status, 200);
    assert.equal((await get(p, "")).status, 200);
    await control("start");
    await ready();
    assert.equal((await get(p, "/evidence")).status, 200);
    await control("freeze");
    const from = performance.now(),
      a = await get(p, "/evidence");
    const waited = performance.now() - from;
    await control("thaw");
    saysNothing(a);
    const mine = await last(p);
    assert.match(ending(mine), /^unknown (call_stopped our_limit null|call_ended exited 1)$/);
    assert.ok(waited < 9500, String(waited));
    // It is told that nobody knows how this ended, or it knows better itself.
    assert.ok(mine.due);
    await ready();
    assert.equal((await get(p, "/evidence")).status, 200);
  });

  await t.test("the vault stands still while the relay tells it something", async () => {
    const q = await inquiry(p),
      { tries, confirmed } = await standing(q.case_id);
    assert.deepEqual([tries, confirmed], [0, 1]);
    await see(q, { source_ids: [p.held.collector_id, "second"] });
    await tells.keeper.look();
    await control("freeze");
    try {
      // One request, which does not come back in time.
      assert.equal(await relayed().step(), true);
    } finally {
      await control("thaw");
    }
    const failed = (await told(f, p)).filter((a) => a.case_id === q.case_id).at(-1)!;
    assert.deepEqual([failed.result, failed.revision], ["failed", 2]);
    assert.match(failed.code!, /^call_(stopped|ended)$/);
    assert.deepEqual(await standing(q.case_id), {
      ...{ tries: 1, stopped_code: null, confirmed: 1, newest: 2 },
    });
    // The vault may have it or not. Nobody reads before the relay knows.
    saysNothing(await get(q, "/evidence"));
    await ready();
    await due(q.case_id);
    await register(q.case_id);
    assert.equal(registrations(p.tenant_id, q.case_id).length, 2);
    assert.equal((await get(q, "/evidence")).status, 200);
  });
  await t.test("the relay is killed while the vault has its request", async (t) => {
    const q = await inquiry(p, {}, false),
      child = fork(join(__dirname, "../integration/telling-process.js"), { stdio: "inherit" });
    t.after(() => void child.kill("SIGKILL"));
    const done: unknown[] = [];
    child.on("message", (m) => done.push(m));
    const { signer: by, ...rest } = relay,
      key = by.key.export({ format: "pem", type: "pkcs8" }) as string,
      database = worker.db.database!;
    const telling: Telling = { what: "scopes", ...rest, database, service: by.service, key };
    // It looks at the vault before it sends anything, so the vault may only stand still after that. A lock
    // on the case holds it back meanwhile.
    try {
      await scoped(f.db, cfg, { tenant: p.tenant }, async (tx) => {
        const id = internal("case", q.case_id);
        await tx.query("SELECT 1 FROM control.cases WHERE id=$1 FOR NO KEY UPDATE", [id]);
        child.send(telling);
        await waitFor(async () => {
          const { rows } = await tx.query("SELECT 1 FROM pg_locks WHERE NOT granted");
          return rows.length > 0;
        }, 20000);
        await control("freeze");
      });
      await waitFor(async () => (await standing(q.case_id)).tries === 1, 5000);
      // Its client program still has to start and to send the request.
      await delay(1000);
      const end = once(child, "exit");
      child.kill("SIGKILL");
      assert.deepEqual(await end, [null, "SIGKILL"]);
    } finally {
      await control("thaw");
    }
    // The vault takes it, and nobody is left to hear that.
    await waitFor(async () => registrations(p.tenant_id, q.case_id).length > 0, 10000);
    const { tries, confirmed } = await standing(q.case_id);
    assert.deepEqual([done, tries, confirmed], [[], 1, null]);
    saysNothing(await get(q, "/evidence"));
    // Another relay goes on when the first one has certainly given up. The vault knows what it has.
    assert.equal(await settle(), 0);
    await due(q.case_id);
    await register(q.case_id);
    const answers = (await told(f, p)).filter((a) => a.case_id === q.case_id);
    assert.deepEqual(
      answers.map((a) => [a.operation, a.try, a.result, a.held_version, a.custody_id]),
      // The first question stays on record without an answer.
      [
        ["case_scope.register", 1, null, null, null],
        ["case_scope.register", 2, "confirmed", "1", null],
        ["case_scope.confirm_sources", 1, "confirmed", "1", null],
      ],
    );
    assert.equal(registrations(p.tenant_id, q.case_id).length, 1);
    assert.equal((await get(q, "/evidence")).status, 200);
  });
  await t.test("somebody else at the vault keeps an organization waiting", async () => {
    const one = "/evidence/" + other.held.an_evidence_id,
      q = await inquiry(other);
    await see(q, { source_ids: [other.held.collector_id, "second"] });
    await control("lock", other.tenant_id);
    try {
      // Nobody can write into its log now, so whatever is new there would be a mistake.
      const lines = ledger(other.tenant_id).length;
      for (const path of ["/evidence", one, "/custody"]) {
        const asked = (await accesses(f, other)).length;
        saysNothing(await get(other, path));
        const mine = await last(other);
        assert.equal(ending(mine), "failed lock_timeout exited 4", path);
        assert.deepEqual([mine.refusal_custody_id, mine.open, mine.due], [null, false, false]);
        // The vault keeps no record of this, so ours has to be there, once.
        assert.equal((await accesses(f, other)).length, asked + 1);
        assert.equal((await get(p, path === one ? "/evidence" : path)).status, 200);
      }
      const known = (await told(f, other)).length;
      assert.equal(await settle(), 1);
      const [answer, ...more] = (await told(f, other)).slice(known);
      assert.deepEqual(more, []);
      const { case_id, operation, result, code, custody_id } = answer!;
      assert.deepEqual(
        [case_id, operation, answer!.try, answer!.revision, result, code, custody_id],
        [q.case_id, "case_scope.register", 1, 2, "failed", "lock_timeout", null],
      );
      assert.equal(ledger(other.tenant_id).length, lines);
      assert.equal(registrations(other.tenant_id, q.case_id).length, 1);
      // It is only busy. What it has verified stays verified.
      await ready();
    } finally {
      await control("unlock", other.tenant_id);
    }
    assert.equal((await get(other, one)).status, 200);
    // The pause after the try still counts. Until then nobody reads for this case.
    saysNothing(await get(q, "/evidence"));
    assert.equal(ending(await last(q)), "refused scope_unconfirmed null null");
    await due(q.case_id);
    await register(q.case_id);
    assert.equal(registrations(other.tenant_id, q.case_id).length, 2);
    assert.equal((await get(q, one)).status, 200);
  });
  await t.test("a log that changes after the vault has verified it", async () => {
    const one = "/evidence/" + other.held.an_evidence_id;
    await ready();
    assert.equal((await get(other, one)).status, 200);
    const changed = await inquiry(other);
    await control("damage", other.tenant_id);
    // This service still relies on what the vault said last, so it asks. The vault writes nothing into a
    // log that may be damaged, and ours is the only record that somebody asked.
    for (const path of ["/evidence", one, one + "/raw", "/custody"]) {
      saysNothing(await get(other, path));
      const mine = await last(other);
      assert.equal(ending(mine), "failed vault_unverified exited 4", path);
      assert.deepEqual([mine.refusal_custody_id, mine.open, mine.due], [null, false, false]);
      assert.deepEqual(about(ledger(other.tenant_id), mine.access_id), []);
      assert.equal((await get(p, "/evidence")).status, 200);
    }
    // What the relay has to tell about this organization waits, and the other one's gets through, also about
    // a new case.
    await see(changed, { source_ids: [other.held.collector_id, "second"] });
    const q = await inquiry(p);
    assert.equal((await get(q, "/evidence")).status, 200);
    const failed = (await told(f, other)).filter((a) => a.case_id === changed.case_id).at(-1)!;
    assert.deepEqual(
      [failed.case_id, failed.result, failed.code, failed.custody_id],
      [changed.case_id, "failed", "vault_unverified", null],
    );
    assert.equal(registrations(other.tenant_id, changed.case_id).length, 1);
    saysNothing(await get(changed, "/evidence"));
    assert.equal(ending(await last(changed)), "refused scope_unconfirmed null null");
    // Now this service hears of it, and does not ask any more.
    const closed = async () => {
      await vault.look();
      assert.equal(vault.report().unverified, 1);
      saysNothing(await get(other, "/evidence"));
      assert.equal(ending(await last(other)), "failed vault_refuses_organization not_started null");
    };
    await closed();
    // The old content is back. That is for a person to look at, and nothing opens by itself.
    await control("mend", other.tenant_id);
    await closed();
    await control("stop");
    await control("start");
    await ready();
    assert.equal((await get(other, one)).status, 200);
    await due(changed.case_id);
    await register(changed.case_id);
    assert.equal(registrations(other.tenant_id, changed.case_id).length, 2);
    assert.equal((await get(changed, one)).status, 200);
  });

  // When people read and it is killed at random, nobody can say what it was doing. These two are certain.
  await t.test("killed before it hears a question, and in the middle of a release", async () => {
    // The answer has to be longer than what fits between the two programs.
    const path = "/evidence?limit=100",
      from = (await accesses(f, p)).length;
    const mine = async () => (await accesses(f, p)).slice(from);
    async function killed(before: () => Promise<unknown>, phase: readonly string[]) {
      // Once a minute the service tells the vault about older ones that nobody knows the end of. That would
      // take the place of this question, or be a second client program.
      await f.beyond(
        `WITH later AS (UPDATE control.vault_statements_due
 SET due_at=greatest(due_at,now()+interval '1 minute') RETURNING 1) SELECT count(*) FROM later`,
      );
      const n = (await mine()).length;
      await control("freeze");
      const pending = get(p, path);
      await waitFor(async () => (await mine()).length > n, 3000);
      // The client program has to start and to send the question.
      await delay(1000);
      await before();
      await control("crash");
      return { pending, n, phase };
    }
    const over = async ({ pending, n, phase }: Awaited<ReturnType<typeof killed>>) => {
      saysNothing(await pending);
      const a = (await mine())[n]!;
      assert.equal(ending(a), "unknown call_ended exited 1");
      assert.deepEqual([a.custody_id, a.due, phases(p, a)], [null, true, phase]);
      await control("start");
      await ready();
      assert.equal((await get(p, path)).status, 200);
    };
    await over(await killed(() => Promise.resolve(), []));
    // Now it has written down that it releases something, and cannot get rid of all of it, because the client
    // program does not take it. So there is no end of the release, and we get a part of the answer.
    let client = 0;
    try {
      const second = await killed(async () => {
        const args = ["-f", "call --socket " + api.socket];
        client = Number((await promisify(execFile)("pgrep", args)).stdout);
        assert.ok(client > 1, "One client program");
        process.kill(client, "SIGSTOP");
        await control("thaw");
        const { access_id } = (await mine()).at(-1)!;
        await waitFor(async () => about(ledger(p.tenant_id), access_id).length > 0, 3000);
      }, ["release_attempted"]);
      process.kill(client, "SIGCONT");
      client = 0;
      await over(second);
    } finally {
      if (client) process.kill(client, "SIGKILL");
    }
  });
  await t.test(`killed ${rounds} times while people read`, async (t) => {
    const from = await Promise.all(places.map(async (w) => (await accesses(f, w)).length));
    const ways = ["/evidence", "/evidence?limit=100", "/custody"];
    const seen: Record<string, number> = {};
    for (let round = 0; round < rounds; round++) {
      const pending: Promise<Answer>[] = [];
      let gone = false;
      // Both organizations ask without a pause until it is gone.
      const crash = delay(20 + round * 9).then(() => control("crash"));
      void crash.then(() => (gone = true));
      for (let i = 0; !gone && i < 200; i++) {
        pending.push(get(places[i % 2]!, ways[i % ways.length]!));
        await delay(5);
      }
      await crash;
      for (const a of await Promise.all(pending)) if (a.status !== 200) saysNothing(a);
      await control("start");
      // It listens, and has not verified everything yet.
      const early = await get(p, "/evidence");
      if (early.status !== 200) saysNothing(early);
      await ready();
      assert.equal((await get(p, "/evidence")).status, 200);
    }
    for (const [i, w] of places.entries())
      for (const a of (await accesses(f, w)).slice(from[i])) {
        const how = ending(a);
        seen[how] = (seen[how] ?? 0) + 1;
      }
    // How often it was in the middle of a call is chance. What each record says is compared at the end.
    t.diagnostic("how the calls ended: " + JSON.stringify(seen));
  });

  await t.test(`killed ${rounds} times while the relay tells it something`, async (t) => {
    const cases = [await inquiry(p), await inquiry(other)];
    for (let round = 0; round < rounds; round++) {
      for (const q of cases) {
        await see(q, { source_ids: [q.held.collector_id, "round-" + round] });
        await see(q, {});
      }
      let gone = false;
      // Without a pause until it is gone: four new revisions, and then comparisons.
      const crash = delay(round * 20).then(() => control("crash"));
      void crash.then(() => (gone = true));
      while (!gone) {
        await settle();
        for (const q of cases) await due(q.case_id);
      }
      await crash;
      await control("start");
      await ready();
      for (const q of cases) {
        const { confirmed, newest, stopped_code } = await standing(q.case_id);
        assert.equal(stopped_code, null);
        const a = await get(q, "/evidence");
        if (confirmed === newest) assert.equal(a.status, 200, JSON.stringify(a.json));
        else saysNothing(a);
        await due(q.case_id);
      }
      for (const q of cases) {
        await register(q.case_id);
        assert.equal((await get(q, "/evidence")).status, 200);
        // One record for each revision, however often it was sent.
        const { newest } = await standing(q.case_id);
        assert.equal(registrations(q.tenant_id, q.case_id).length, newest);
      }
    }
    const seen: Record<string, number> = {};
    for (const q of cases)
      for (const { case_id, operation, result, code } of await told(f, q))
        if (case_id === q.case_id) {
          const how = [operation, result, code].join(" ");
          seen[how] = (seen[how] ?? 0) + 1;
        }
    t.diagnostic("how the requests ended: " + JSON.stringify(seen));
    // Otherwise it was never killed in the middle of one, and this test says nothing.
    assert.ok(Object.keys(seen).some((how) => how.endsWith("failed call_ended")));
  });

  await t.test("how long a read takes at the end", speed);

  await t.test("how long the relay needs for one scope here, as measured", async (t) => {
    const one = await inquiry(p),
      telling = relayed();
    // One that has just started also compares every case that was there before. That is not measured here.
    await settle(telling);
    const before = telling.metrics.compared;
    for (const [what, change] of [
      ["the first scope of a case", () => inquiry(p, {}, false)],
      ["a later scope", (i: number) => see(one, { source_ids: [p.held.collector_id, "n-" + i] })],
    ] as const) {
      const taken: number[][] = [[], []];
      for (let i = 0; i < 20; i++) {
        await change(i);
        await tells.keeper.look();
        for (const times of taken) {
          const from = performance.now();
          assert.equal(await telling.step(), true);
          times.push(Math.round(performance.now() - from));
        }
        assert.equal(await telling.step(), false);
      }
      for (const [i, about] of [what, "whose its sources are"].entries()) {
        const times = taken[i]!.sort((a, b) => a - b);
        t.diagnostic(`${about}: median ${times[10]} ms, longest ${times[19]} ms, 20 times`);
      }
    }
    // Each first step was one of these scopes, and none failed. The later scopes name a source that nobody
    // has, so only the others were confirmed with their sources.
    const { confirmed, sourced, compared, failed } = telling.metrics;
    assert.deepEqual([confirmed, sourced, compared - before, failed], [40, 20, 20, 0]);
  });

  await t.test("the two histories fit, record by record", async (t) => {
    // What nobody knows is told to the vault, at the time when the product does it.
    const telling = f.app.get(Statements);
    await waitFor(async () => {
      await telling.tell();
      for (const w of places) if ((await accesses(f, w)).some((a) => a.due)) return false;
      return true;
    }, 90000);
    for (const w of places) {
      const pairs = await compared(f, w);
      t.diagnostic(`${w === p ? "first" : "second"} organization: ${JSON.stringify(pairs)}`);
    }
    // Also after a restart, when it has read its own records again.
    await control("stop");
    await control("start");
    await ready();
    for (const w of places) await compared(f, w);
  });
  await t.test("both sides have the same scopes, revision by revision", async (t) => {
    await f.beyond("UPDATE control.vault_cases SET due_at=now()");
    await settle();
    const [all] = await f.beyond(
      "SELECT count(*)::int AS n,count(stopped_at)::int AS stopped FROM control.vault_cases",
    );
    assert.equal(all!.stopped, 0);
    for (const w of places) {
      const sum = await scopesCompared(f, w);
      t.diagnostic(`${w === p ? "first" : "second"} organization: ${JSON.stringify(sum)}`);
    }
    // So the relay finds nothing to say when it starts again and asks about every case.
    const next = relayed();
    assert.equal(await settle(next), all!.n);
    assert.deepEqual(next.metrics, {
      confirmed: 0,
      sourced: 0,
      compared: all!.n,
      stopped: 0,
      failed: 0,
      late: 0,
    });
    // By now everybody has asked everything.
    for (const w of places) {
      const n = await everyEntryKnown(f, w);
      assert.ok(n > 0);
      t.diagnostic(`${n} entries of the vault name an access, and each one is known here`);
    }
  });
  await t.test("the log names no evidence, no key and no session", () => {
    const log = f.lines.join("");
    assert.match(log, /evidence\.vault_call/);
    for (const text of [
      p.held.an_evidence_id,
      p.owner.principal.sessionRef!,
      api.signer.key.export({ format: "jwk" }).d!,
      relay.signer.key.export({ format: "jwk" }).d!,
      api.socket,
    ])
      assert.ok(!log.includes(text), text.slice(0, 8));
  });
});
