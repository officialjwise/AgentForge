// The periods that only the owner of the platform decides. The numbers here belong to the tests: the
// product has no built-in value, and none of these is a recommendation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { samples } from "@agentforge/email";
import { Decisions } from "../../src/admin/decisions";
import { Messages } from "../../src/admin/mail";
import { Vault } from "../../src/common/crypto";
import { uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { Mailer } from "../../src/mail/queue";
import { sink } from "../fixtures";
import type { Ask } from "../integration/asking";
import { bureau, id, shared, type Bureau, type Colleague, type Options } from "./staff";
const reason = "Agreed in the weekly review of access";
const minute = 60000;
const role = "finance_administrator";
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  t.after(() => f.close());
  return f;
}
// One person who does everything, somebody for whom they want to do something, and nobody else.
async function founded(t: TestContext, cooling_off = 30) {
  const f = await office(t, { decided: { cooling_off } });
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"], "Ada Alone"),
    fiona = await f.colleague([], "Fiona Finance");
  return { f, ada, fiona };
}
// The same person at another process, as after a restart with other settings.
const at = (g: Bureau, who: Colleague) => (method: string, url: string, a?: Ask) => {
  g.known.set(who.id, { ...who.principal, mfaAt: g.clock.seconds });
  return g.ask(who.id, method, url, a);
};
const appoint = (who: Colleague, a: Ask = {}) =>
  [`/admin/v1/staff/${who.wire}/grants`, { body: { role, reason }, ...a }] as const;
async function held(by: Colleague, who: Colleague) {
  const r = await by.as("POST", ...appoint(who));
  assert.equal(r.json.outcome, "held", JSON.stringify(r.json));
  return { id: r.json.approval_id as string, until: Date.parse(r.json.held_until) };
}
const approval = async (who: Colleague, id: string) =>
  (await who.as("GET", "/admin/v1/approvals/" + id)).json;
const grantsOf = async (f: Bureau, who: Colleague) =>
  (
    await f.root.query(
      "SELECT role FROM platform.role_grants WHERE user_id=$1 AND revoked_at IS NULL",
      [who.id],
    )
  ).rows.map((r) => r.role);
// Which values were written down since then.
const adopted = async (f: Bureau, after: number) =>
  (await f.trail(after))
    .filter((e) => e.action === "owner_decision.adopt")
    .map((e) => {
      const [change] = e.details.changes as { field: string; from: unknown; to: unknown }[];
      assert.deepEqual([e.actor_type, e.actor_id, e.outcome], ["system", "deployment", "allowed"]);
      return [e.target_id, e.details.revision, change!.from, change!.to];
    });

test("a period is written down before anything relies on it, and once for each value", async (t) => {
  const { f, ada, fiona } = await founded(t, 30);
  const from = await f.last();
  const shown = async (as = ada.as) =>
    (await as("GET", "/admin/v1/configuration")).json.owner_decisions.map((o: any) => [
      o.name,
      o.value,
      o.revision,
    ]);
  const none = [
    ["emergency_access", null, null],
    ["recovery_wait", null, null],
  ];
  // The process knows it. Nothing has needed it yet.
  assert.deepEqual(await shown(), [["cooling_off", 30, null], ...none]);
  assert.deepEqual(await adopted(f, from), []);
  const { id } = await held(ada, fiona);
  const entries = (await f.trail(from)).filter((e) => e.action !== "configuration.read");
  assert.deepEqual(
    entries.map((e) => [e.action, e.outcome]),
    [
      ["owner_decision.adopt", "allowed"],
      ["staff.appoint", "held"],
    ],
  );
  assert.equal(entries[0]!.correlation_id, entries[1]!.correlation_id);
  assert.deepEqual([entries[1]!.authority, entries[1]!.details.minutes], [id, 30]);
  assert.deepEqual(await shown(), [["cooling_off", 30, 1], ...none]);
  // The next request relies on the same revision.
  await held(ada, await f.colleague());
  assert.deepEqual(await adopted(f, from), [["cooling_off", 1, null, "30"]]);
  // The deployment gets another value. The process shows it, and says that nothing relied on it yet.
  const next = await office(t, { decided: { cooling_off: 45 }, clock: f.clock });
  const there = at(next, ada);
  assert.deepEqual(await shown(there), [["cooling_off", 45, null], ...none]);
  const r = await there("POST", ...appoint(await f.colleague()));
  assert.equal(Math.round((Date.parse(r.json.held_until) - f.clock.now()) / minute), 45);
  assert.deepEqual(await adopted(f, from), [
    ["cooling_off", 1, null, "30"],
    ["cooling_off", 2, "30", "45"],
  ]);
  const { rows } = await f.root.query(
    "SELECT revision,minutes FROM platform.owner_decisions WHERE key='cooling_off' ORDER BY revision",
  );
  assert.deepEqual(rows, [
    { revision: 1, minutes: 30 },
    { revision: 2, minutes: 45 },
  ]);
  // Nobody changes what was written down, not even the administrator of the server.
  for (const statement of [
    "UPDATE platform.owner_decisions SET minutes=1",
    "DELETE FROM platform.owner_decisions",
  ])
    await assert.rejects(f.root.query(statement), { code: "AF003" }, statement);
});

test("a program says at its start with which periods it runs", async (t) => {
  const f = await office(t, { decided: { cooling_off: 40, emergency_access: 90 } });
  await f.empty();
  const from = await f.last();
  const decisions = f.app.get(Decisions);
  // The first attempt fails, and leaves nothing half done.
  await f.root.query("REVOKE INSERT ON platform.audit_events FROM af_admin");
  try {
    await assert.rejects(decisions.announce());
  } finally {
    await f.root.query("GRANT INSERT ON platform.audit_events TO af_admin");
  }
  assert.equal((await f.root.query("SELECT 1 FROM platform.owner_decisions")).rows.length, 0);
  await Promise.all([decisions.announce(), decisions.announce()]);
  await decisions.announce();
  const all = [
    ["cooling_off", 1, null, "40"],
    ["emergency_access", 1, null, "90"],
  ];
  assert.deepEqual(await adopted(f, from), all);
  // Another start with the same values says nothing new. One without them does.
  await (
    await office(t, { decided: { cooling_off: 40, emergency_access: 90 } })
  ).app
    .get(Decisions)
    .announce();
  assert.deepEqual(await adopted(f, from), all);
  const without = await office(t);
  await without.app.get(Decisions).announce();
  assert.deepEqual((await adopted(f, from)).slice(2), [
    ["cooling_off", 2, "40", null],
    ["emergency_access", 2, "90", null],
  ]);
});

test("without a decision nobody acts alone, and a refusal decides nothing", async (t) => {
  const f = await office(t);
  await f.empty();
  const ada = await f.colleague(["platform_owner", "super_administrator"]);
  const from = await f.last();
  const no = await ada.as("POST", ...appoint(await f.colleague()));
  assert.deepEqual([no.code, no.json.reason], ["policy.denied", "owner_decision_pending"]);
  assert.deepEqual(await adopted(f, from), []);
  // Nor does a request that is wrong in itself.
  const g = await office(t, { decided: { cooling_off: 30 }, clock: f.clock });
  const there = at(g, ada),
    who = await f.colleague();
  for (const body of [{ role }, { role, reason: "Because" }, { role: "king", reason }])
    assert.equal((await there("POST", ...appoint(who, { body }))).status, 422);
  const stale = ada.session({ mfaAt: f.clock.seconds - 3600 });
  assert.equal((await stale("POST", ...appoint(who))).code, "auth.step_up_required");
  assert.deepEqual(await adopted(f, from), []);
});

test("what waits keeps the time that it was given", async (t) => {
  const { f, ada, fiona } = await founded(t, 30);
  const { id, until } = await held(ada, fiona);
  assert.equal(Math.round((until - f.clock.now()) / minute), 30);
  // A process that was told a shorter period does not hurry it.
  const shorter = await office(t, { decided: { cooling_off: 1 }, clock: f.clock });
  f.clock.pass(29 * 60);
  await shorter.due();
  assert.equal((await approval(ada, id)).state, "cooling_off");
  // One that was told a longer period does not hold it back.
  const longer = await office(t, { decided: { cooling_off: 600 }, clock: f.clock });
  f.clock.pass(61);
  await longer.due();
  const done = await approval(ada, id);
  assert.deepEqual([done.state, Date.parse(done.held_until)], ["executed", until]);
  assert.deepEqual(await grantsOf(f, fiona), [role]);
});

test("a decision that is withdrawn stops what still waits for it", async (t) => {
  const { f, ada, fiona } = await founded(t, 30);
  const { id } = await held(ada, fiona);
  const without = await office(t, { clock: f.clock });
  f.clock.pass(30 * 60 + 1);
  await without.due();
  const closed = await approval(ada, id);
  assert.deepEqual([closed.state, closed.close_reason], ["cancelled", "owner_decision_pending"]);
  const entry = (await f.trail()).filter((e) => e.authority === id).at(-1)!;
  assert.deepEqual(
    [entry.actor_id, entry.outcome, entry.code],
    ["approval-timer", "cancelled", "owner_decision_pending"],
  );
  // It is over, also for a process that still has the value.
  await f.due();
  assert.deepEqual(await grantsOf(f, fiona), []);
});

test("whoever oversees the platform hears of it, and it can be stopped until the last second", async (t) => {
  const { f, ada, fiona } = await founded(t, 30);
  const selma = await f.colleague(["security_administrator"], "Selma Security"),
    pavel = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    aiko = await f.colleague(["ai_operations_administrator"], "Aiko Other");
  const { id, until } = await held(ada, fiona);
  for (const who of [ada, selma, pavel]) {
    const [mail, ...more] = await f.mails(who.email, "approval.held");
    assert.equal(more.length, 0, who.name);
    assert.equal(mail!.values.requested_by, "Ada Alone");
    assert.equal(mail!.values.executes_at, new Date(until).toISOString());
  }
  for (const who of [fiona, aiko])
    assert.deepEqual(await f.mails(who.email, "approval.held"), [], who.name);
  f.clock.pass(30 * 60 - 1);
  await f.due();
  assert.equal((await approval(ada, id)).state, "cooling_off");
  const stop = { body: { comment: "It was a mistake" } };
  const stopped = await ada.as("POST", `/admin/v1/approvals/${id}/cancel`, stop);
  assert.equal(stopped.json.state, "cancelled", JSON.stringify(stopped.json));
  f.clock.pass(60);
  await f.due();
  assert.deepEqual(await grantsOf(f, fiona), []);
});

test("a warning gets through, however many messages were sent before it", async (t) => {
  const f = await office(t);
  const selma = await f.colleague(["security_administrator"], "Selma Security");
  const lines: string[] = [];
  const messages = new Messages(
    new Mailer(new Vault(id.mailSecrets), id.webOrigin),
    undefined,
    sink((line) => lines.push(line)),
  );
  const sent = async (template: string) => {
    await scoped(f.db, shared, {}, async (tx) => {
      for (let i = 0; i < 31; i++)
        await messages.staff(tx, [selma.id], {
          template,
          event: uuid(),
          values: samples[template]!,
        });
    });
    return (await f.mails(selma.email, template)).length;
  };
  // Whoever has taken over an account can ask for harmless things as often as they like.
  assert.equal(await sent("approval.requested"), 30);
  const [line, ...more] = lines.map((l) => JSON.parse(l));
  assert.deepEqual(
    [line.event, line.template, line.staff, more],
    ["mail.staff_limit", "approval.requested", selma.wire, []],
  );
  assert.ok(!lines.join().includes(selma.email));
  for (const template of ["approval.held", "staff.authenticator_changed", "staff.role_changed"])
    assert.equal(await sent(template), 31, template);
  assert.equal(lines.length, 1);
});

test("it happens once, however often somebody asks and however many processes look", async (t) => {
  const { f, ada, fiona } = await founded(t, 30);
  const key = randomUUID();
  const ask = () => ada.as("POST", ...appoint(fiona, { key }));
  const first = await ask();
  assert.equal(first.json.outcome, "held");
  // The same request again waits no second time.
  assert.deepEqual((await ask()).json, first.json);
  assert.equal((await ada.as("POST", ...appoint(fiona))).json.reason, "already_requested");
  const other = await office(t, { decided: { cooling_off: 30 }, clock: f.clock });
  f.clock.pass(30 * 60 + 1);
  await Promise.all([f.due(), other.due(), f.due()]);
  await other.due();
  assert.deepEqual(await grantsOf(f, fiona), [role]);
  // The answer that was kept does not do it again either.
  assert.deepEqual((await ask()).json, first.json);
  const id = first.json.approval_id;
  const entries = (await f.trail()).filter((e) => e.authority === id);
  assert.deepEqual(
    entries.map((e) => e.outcome),
    ["held", "approved"],
  );
  assert.deepEqual(
    [entries[1]!.details.mode, entries[1]!.details.held_until],
    ["single_operator", first.json.held_until],
  );
  const reviews = (await ada.as("GET", "/admin/v1/reviews?limit=100")).json.data;
  assert.deepEqual(
    reviews.filter((r: any) => r.approval_id === id).map((r: any) => [r.kind, r.can_complete]),
    [["single_operator", false]],
  );
});

test("at the end everything is looked at once more", async (t) => {
  const { f, ada } = await founded(t, 30);
  const ends = async (change: (who: Colleague) => Promise<unknown>) => {
    const who = await f.colleague();
    const { id } = await held(ada, who);
    await change(who);
    f.clock.pass(30 * 60 + 1);
    await f.due();
    assert.deepEqual(await grantsOf(f, who), []);
    const { state, close_reason } = await approval(ada, id);
    return [state, close_reason];
  };
  // The person it was for is suspended by now.
  const suspended = await ends((who) =>
    f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [who.id]),
  );
  assert.deepEqual(suspended, ["cancelled", "target_changed"]);
  // Nobody was there to carry it out, for much longer than anything waits.
  assert.deepEqual(await ends(() => Promise.resolve(f.clock.pass(100 * 3600))), [
    "expired",
    "expired",
  ]);
  // Whoever began it may no longer ask for such a thing. An owner is left, and that is not enough.
  const former = await ends(() =>
    f.beyond(
      `UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of a test'
 WHERE user_id=$1 AND role='super_administrator'`,
      [ada.id],
    ),
  );
  assert.deepEqual(former, ["cancelled", "requester_left"]);
});
