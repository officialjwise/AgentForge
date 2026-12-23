// The settings of the platform and what customers are told. Every value stays in the history, and which
// way a value goes decides who may move it.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { definition, keys, type Key } from "../../src/admin/settings";
import { external } from "../../src/common/ids";
import { bureau, type Bureau, type Colleague, type Options } from "./staff";
const reason = "Agreed in the monthly review of the platform";
const base = "/admin/v1/configuration";
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  // Other tests and other files expect the built-in values.
  const clean = () => f.reset();
  await clean();
  t.after(async () => {
    await clean();
    await f.close();
  });
  return f;
}
async function staff(f: Bureau) {
  return {
    owner: await f.colleague(["platform_owner"], "Petra Owner"),
    chief: await f.colleague(["super_administrator"], "Sam Super"),
    guard: await f.colleague(["security_administrator"], "Selma Security"),
    second: await f.colleague(["security_administrator"], "Simon Security"),
    infra: await f.colleague(["infrastructure_administrator"], "Ines Infra"),
    help: await f.colleague(["customer_support_agent"], "Sunny Support"),
    money: await f.colleague(["finance_administrator"], "Fiona Finance"),
    auditor: await f.colleague(["platform_auditor"], "Pavel Auditor"),
  };
}
const change = (who: Colleague, key: string, value: unknown, revision: number, a = {}) =>
  who.as("POST", `${base}/${key}/change`, { body: { value, reason }, revision, ...a });
const read = async (who: Colleague, key: string) => (await who.as("GET", `${base}/${key}`)).json;
const approve = (who: Colleague, id: string) =>
  who.as("POST", `/admin/v1/approvals/${id}/approve`, { body: {} });
// What the customer API would find.
const published = async (f: Bureau, key: string) =>
  (
    await f.root.query<{ revision: number; value: unknown }>(
      "SELECT revision,value FROM control.platform_settings WHERE key=$1",
      [key],
    )
  ).rows[0];

test("a stricter rule counts at once, and somebody else looks at it afterwards", async (t) => {
  const f = await office(t);
  const { guard, second, owner, infra } = await staff(f);
  const key = "customer.auth.step_up.max_age";
  const before = await read(guard, key);
  assert.deepEqual([before.value, before.revision, before.changed_by], [15, 1, null]);
  assert.deepEqual(before.ways, [
    { direction: "stricter", action: "policy.tighten", class: "A", can: "execute" },
  ]);
  const last = await f.last();
  const done = await change(guard, key, 5, 1);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.deepEqual(
    [done.json.outcome, done.json.target],
    ["executed", { type: "setting", id: key }],
  );
  assert.deepEqual(await published(f, key), { revision: 2, value: 5 });
  const after = await read(infra, key);
  assert.deepEqual([after.value, after.revision, after.changed_by.name], [5, 2, "Selma Security"]);
  // Infrastructure sees it and can move it neither way.
  assert.deepEqual(
    after.ways.map((w: any) => [w.direction, w.can]),
    [
      ["stricter", null],
      ["looser", null],
    ],
  );
  const [entry] = (await f.trail(last)).filter((e) => e.action === "policy.tighten");
  assert.deepEqual(
    [entry!.outcome, entry!.class, entry!.role, entry!.target_id, entry!.reason],
    ["allowed", "A", "security_administrator", key, reason],
  );
  assert.deepEqual(entry!.details.changes, [{ field: "value", from: "15", to: "5" }]);
  const about = `/admin/v1/reviews/${done.json.review_id}/complete`;
  const verdict = { body: { result: "in_order", note: "Seen it, and it was right" } };
  assert.equal((await guard.as("POST", about, verdict)).json.reason, "own_action");
  assert.equal((await second.as("POST", about, verdict)).status, 200);
  // An owner decides about looser rules only.
  assert.equal((await change(owner, key, 4, 2)).code, "auth.forbidden");
  assert.equal((await change(infra, key, 4, 2)).code, "auth.forbidden");
});

test("a looser rule takes two people, whoever asks", async (t) => {
  const f = await office(t);
  const { guard, owner, chief } = await staff(f);
  const key = "approval.expiry";
  assert.equal((await change(guard, key, 24, 1)).json.outcome, "executed");
  const asked = await change(guard, key, 96, 2);
  assert.equal(asked.json.outcome, "proposed");
  assert.equal((await read(guard, key)).value, 24);
  assert.deepEqual((await read(owner, key)).open_requests, [asked.json.approval_id]);
  // The setting has changed in between, so the owner would decide about something else.
  assert.equal((await change(guard, key, 12, 2)).json.outcome, "executed");
  const late = await approve(owner, asked.json.approval_id);
  assert.deepEqual([late.code, late.json.reason], ["approval.invalid", "target_changed"]);
  const again = await change(guard, key, 96, 3);
  assert.equal((await approve(chief, again.json.approval_id)).code, "auth.forbidden");
  assert.equal((await approve(owner, again.json.approval_id)).json.state, "executed");
  const now = await read(owner, key);
  assert.deepEqual([now.value, now.revision, now.open_requests], [96, 4, []]);
  const { data } = (await owner.as("GET", `${base}/${key}/revisions`)).json;
  assert.deepEqual(
    data.map((r: any) => [
      r.revision,
      r.value,
      r.changed_by?.name,
      r.approved_by?.name,
      r.approval_id,
    ]),
    [
      [4, 96, "Selma Security", "Petra Owner", again.json.approval_id],
      [3, 12, "Selma Security", undefined, null],
      [2, 24, "Selma Security", undefined, null],
      [1, 72, undefined, undefined, null],
    ],
  );
  // Only staff work with this one, so customers' processes hear nothing of it.
  assert.equal(await published(f, key), undefined);
});

test("without a second person a looser rule is refused, also for somebody with every role", async (t) => {
  const f = await office(t, { decided: { cooling_off: 45 } });
  await f.empty();
  const only = await f.colleague(["platform_owner", "security_administrator"], "Olu Alone");
  const asked = await change(only, "staff.auth.step_up_window", 10, 1);
  assert.deepEqual([asked.code, asked.json.reason], ["policy.denied", "no_independent_approver"]);
  assert.equal((await read(only, "staff.auth.step_up_window")).value, 5);
});

test("nobody changes a setting that they have not seen", async (t) => {
  const f = await office(t);
  const { guard, second, infra, chief } = await staff(f);
  const key = "support.access.longest";
  assert.equal((await change(guard, key, 12, 2)).code, "precondition.failed");
  assert.equal(
    (await guard.as("POST", `${base}/${key}/change`, { body: { value: 12, reason } })).code,
    "precondition.required",
  );
  const both = await Promise.all([change(guard, key, 12, 1), change(second, key, 6, 1)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 412]);
  const flag = "feature.organization_creation";
  const race = await Promise.all([change(infra, flag, false, 1), change(chief, flag, false, 1)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 412]);
  // The same request twice is one change.
  const kept = { key: "a-key-for-one-change-0001" };
  const now = await read(infra, flag);
  const first = await change(infra, flag, true, now.revision, kept);
  const second_time = await change(infra, flag, true, now.revision, kept);
  assert.deepEqual(second_time.json, first.json);
  assert.equal(second_time.headers["idempotent-replayed"], "true");
  assert.equal((await read(infra, flag)).revision, now.revision + 1);
});

test("a value has to be allowed, and there has to be something to change", async (t) => {
  const f = await office(t);
  const { guard, infra } = await staff(f);
  const refused = async (key: string, value: unknown) => {
    const r = await change(guard, key, value, 1);
    return [r.status, r.code, r.json.errors?.[0]?.pointer ?? r.json.reason];
  };
  const wrong = [422, "request.validation_failed", "/value"];
  assert.deepEqual(await refused("approval.expiry", 0), wrong);
  assert.deepEqual(await refused("approval.expiry", 169), wrong);
  assert.deepEqual(await refused("approval.expiry", true), wrong);
  assert.deepEqual(await refused("approval.expiry", 1.5), wrong);
  assert.deepEqual(await refused("feature.organization_creation", 1), wrong);
  assert.deepEqual(await refused("approval.expiry", 72), [
    409,
    "resource.conflict",
    "already_done",
  ]);
  // What must never be switched off is no setting.
  for (const key of ["audit.enabled", "tenant.isolation", "constructor.name"])
    assert.equal((await change(guard, key, false, 1)).code, "resource.not_found", key);
  assert.equal((await infra.as("GET", base + "/evidence.integrity")).code, "resource.not_found");
});

test("a value that a release does not allow any more gives way, and the history goes on", async (t) => {
  const f = await office(t);
  const { guard, second } = await staff(f);
  const key = "approval.expiry";
  const { maximum, default_value } = await read(guard, key);
  await f.beyond(
    `INSERT INTO platform.setting_revisions (key,revision,value,action,changed_by,reason,changed_at)
 VALUES ($1,2,to_jsonb($2::int),'policy.broaden',$3,$4,now())`,
    [key, maximum + 1, second.id, reason],
  );
  const now = await read(guard, key);
  assert.deepEqual([now.value, now.revision], [default_value, 2]);
  assert.equal((await change(guard, key, 48, 1)).code, "precondition.failed");
  assert.equal((await change(guard, key, 48, 2)).json.outcome, "executed");
  const then = await read(guard, key);
  assert.deepEqual([then.value, then.revision], [48, 3]);
  // It is no choice for a way back either.
  const back = await guard.as("POST", `${base}/${key}/rollback`, {
    body: { revision: 2, reason },
    revision: 3,
  });
  assert.equal(back.json.errors[0].pointer, "/revision");
});

test("a former value comes back as a new revision and needs what any change needs", async (t) => {
  const f = await office(t);
  const { guard, owner } = await staff(f);
  const key = "customer.invitation.expiry";
  const back = (who: Colleague, to: number, revision: number) =>
    who.as("POST", `${base}/${key}/rollback`, { body: { revision: to, reason }, revision });
  await change(guard, key, 3, 1);
  await change(guard, key, 2, 2);
  const unknown = await back(guard, 7, 3);
  assert.equal(unknown.json.errors[0].pointer, "/revision");
  // From 2 days to 3 is looser, and so is the way to the built-in 7.
  const asked = await back(guard, 2, 3);
  assert.equal(asked.json.outcome, "proposed");
  assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
  assert.deepEqual(await published(f, key), { revision: 4, value: 3 });
  const built_in = await back(guard, 1, 4);
  assert.equal((await approve(owner, built_in.json.approval_id)).json.state, "executed");
  // Stricter again, so nobody else is needed.
  assert.equal((await back(guard, 3, 5)).json.outcome, "executed");
  assert.equal((await back(guard, 3, 6)).json.reason, "already_done");
  const { data } = (await guard.as("GET", `${base}/${key}/revisions?limit=2`)).json;
  assert.deepEqual(
    data.map((r: any) => [r.revision, r.value, r.restored_from]),
    [
      [6, 2, 3],
      [5, 7, 1],
    ],
  );
  // Every value of the history once, whatever the size of a page.
  const seen: number[] = [];
  let cursor = "";
  do {
    const page = await guard.as("GET", `${base}/${key}/revisions?limit=2${cursor}`);
    seen.push(...page.json.data.map((r: any) => r.revision));
    cursor = page.json.page.has_more ? "&cursor=" + page.json.page.next_cursor : "";
  } while (cursor);
  assert.deepEqual(seen, [6, 5, 4, 3, 2, 1]);
});

test("a switch belongs to those who run the platform, a sensitive one takes security as well", async (t) => {
  const f = await office(t, { decided: { cooling_off: 45 } });
  const { infra, guard, chief, help, auditor } = await staff(f);
  const plain = "feature.personal_workspaces",
    sensitive = "feature.support_access",
    pause = "maintenance.customer_changes";
  assert.equal((await change(help, plain, false, 1)).code, "auth.forbidden");
  assert.equal((await change(auditor, plain, false, 1)).code, "auth.forbidden");
  const off = await change(infra, plain, false, 1);
  assert.deepEqual([off.json.outcome, off.json.review_id], ["executed", null]);
  assert.deepEqual(await published(f, plain), { revision: 2, value: false });
  const asked = await change(chief, sensitive, false, 1);
  assert.equal(asked.json.outcome, "proposed");
  assert.equal(await published(f, sensitive), undefined);
  assert.equal((await approve(infra, asked.json.approval_id)).code, "resource.not_found");
  assert.equal((await approve(guard, asked.json.approval_id)).json.state, "executed");
  assert.deepEqual(await published(f, sensitive), { revision: 2, value: false });
  // Pausing protects, so it happens at once and is reviewed. Going on is the normal state.
  assert.equal((await change(chief, pause, true, 1)).code, "auth.forbidden");
  const paused = await change(infra, pause, true, 1);
  assert.equal(paused.json.outcome, "executed");
  assert.match(paused.json.review_id, /^rvw_/);
  const on = await change(chief, pause, false, 2);
  assert.deepEqual([on.json.outcome, on.json.review_id], ["executed", null]);
});

test("a change needs a fresh second factor, looking at the settings does not", async (t) => {
  const f = await office(t);
  const { guard } = await staff(f);
  const stale = guard.session({ mfaAt: f.clock.seconds - 301 });
  const key = "approval.expiry";
  const refused = await stale("POST", `${base}/${key}/change`, {
    body: { value: 10, reason },
    revision: 1,
  });
  assert.equal(refused.code, "auth.step_up_required");
  assert.match(String(refused.headers["www-authenticate"]), /acr_values="phr", max_age="300"/);
  for (const [method, path, body] of [
    ["GET", base, undefined],
    ["GET", `${base}/${key}`, undefined],
    ["GET", `${base}/${key}/revisions`, undefined],
    ["GET", "/admin/v1/notices", undefined],
    ["POST", `${base}/${key}/preview`, { value: 10 }],
  ] as const)
    assert.equal((await stale(method, path, { body })).status, 200, path);
});

test("the list shows every setting and what the owner of the platform still has to decide", async (t) => {
  const f = await office(t);
  const { infra, money } = await staff(f);
  assert.equal((await money.as("GET", base)).code, "auth.forbidden");
  const { data, owner_decisions } = (await infra.as("GET", base)).json;
  assert.deepEqual(
    data.map((s: any) => s.key),
    keys,
  );
  for (const s of data) {
    const d = definition(s.key as Key);
    assert.equal(s.value, d.default_value, s.key);
    if (d.type === "integer") assert.ok(d.minimum <= s.value && s.value <= d.maximum, s.key);
  }
  assert.deepEqual(
    owner_decisions.map((o: any) => [o.name, o.unit]),
    [
      ["cooling_off", "minutes"],
      ["emergency_access", "minutes"],
      ["recovery_wait", "minutes"],
    ],
  );
  for (const o of owner_decisions.slice(0, 2))
    assert.deepEqual([o.value, o.revision, o.adopted_at], [null, null, null], o.name);
});

test("two moments can be compared", async (t) => {
  const f = await office(t);
  const { guard, infra } = await staff(f);
  const compare = async (since: Date, until?: Date) =>
    (
      await guard.as(
        "GET",
        `${base}/comparison?since=${since.toISOString()}${until ? "&until=" + until.toISOString() : ""}`,
      )
    ).json;
  const start = new Date(f.clock.now() - 1000);
  await change(guard, "approval.expiry", 48, 1);
  f.clock.pass(60);
  const middle = new Date(f.clock.now());
  f.clock.pass(60);
  await change(guard, "approval.expiry", 24, 2);
  await change(infra, "feature.personal_workspaces", false, 1);
  const short = (c: any) =>
    c.changes.map((x: any) => [x.key, x.from_revision, x.from, x.to_revision, x.to]);
  assert.deepEqual(short(await compare(start)), [
    ["approval.expiry", 1, 72, 3, 24],
    ["feature.personal_workspaces", 1, true, 2, false],
  ]);
  assert.deepEqual(short(await compare(start, middle)), [["approval.expiry", 1, 72, 2, 48]]);
  assert.deepEqual(short(await compare(middle)), [
    ["approval.expiry", 2, 48, 3, 24],
    ["feature.personal_workspaces", 1, true, 2, false],
  ]);
  for (const [query, pointer] of [
    ["", "/since"],
    [`?since=${middle.toISOString()}&until=${start.toISOString()}`, "/until"],
    // The form is right, and the calendar has no such moment.
    ["?since=2026-12-31T23:59:60Z", "/since"],
    [`?since=${middle.toISOString()}&until=9999-12-31T23:59:59-01:00`, "/until"],
  ]) {
    const r = await guard.as("GET", base + "/comparison" + query);
    assert.equal(r.json.errors[0].pointer, pointer);
  }
});

test("the preview says what then happens", async (t) => {
  const f = await office(t, { decided: { cooling_off: 45 } });
  await f.empty();
  const alone = await f.colleague(
      ["super_administrator", "infrastructure_administrator"],
      "Ola Two",
    ),
    guard = await f.colleague(["security_administrator"]),
    help = await f.colleague(["customer_support_agent"]);
  const cases: [Colleague, Key, number | boolean, string][] = [
    [guard, "approval.expiry", 24, "executed"],
    [guard, "approval.expiry", 100, "refused"],
    [alone, "feature.support_access", false, "proposed"],
    [alone, "feature.personal_workspaces", false, "executed"],
    [help, "feature.organization_creation", false, "refused"],
    [guard, "feature.support_access", true, "unchanged"],
  ];
  for (const [who, key, value, expected] of cases) {
    const { revision } = await read(who, key);
    const last = await f.last();
    const p = await who.as("POST", `${base}/${key}/preview`, { body: { value } });
    assert.equal(p.json.outcome, expected, key);
    assert.equal(p.json.revision, revision);
    assert.equal((await read(who, key)).revision, revision, "A preview changes nothing");
    assert.ok((await f.trail(last)).every((e) => e.action === "configuration.read"));
    const real = await change(who, key, value, revision);
    if (expected === "unchanged") assert.equal(real.json.reason, "already_done");
    else if (expected === "refused")
      assert.deepEqual([real.status, p.json.reason], [403, real.json.reason ?? null]);
    else assert.equal(real.json.outcome, expected, key);
  }
  const wrong = await guard.as("POST", `${base}/approval.expiry/preview`, { body: { value: 0 } });
  assert.equal(wrong.json.errors[0].pointer, "/value");
});

test("customers are told something from a moment on until another one", async (t) => {
  const f = await office(t);
  const { infra, help, money, guard } = await staff(f);
  const at = (minutes: number) => new Date(f.clock.now() + minutes * 60000).toISOString();
  const publish = (who: Colleague, body: object) =>
    who.as("POST", "/admin/v1/notices", {
      body: {
        kind: "maintenance",
        title: "Database work",
        message: "No changes on Sunday.",
        reason,
        ...body,
      },
    });
  assert.equal((await publish(money, {})).code, "auth.forbidden");
  const planned = await publish(infra, { starts_at: at(30), ends_at: at(90) });
  assert.equal(planned.json.outcome, "executed");
  const id = planned.json.target.id;
  assert.match(id, /^ntc_/);
  const listed = async (who: Colleague) =>
    (await who.as("GET", "/admin/v1/notices")).json.data.find((n: any) => n.id === id);
  assert.equal((await listed(help)).state, "scheduled");
  f.clock.pass(31 * 60);
  assert.equal((await listed(help)).state, "shown");
  // Support asks, and somebody who may do it decides.
  const asked = await help.as("POST", `/admin/v1/notices/${id}/withdraw`, { body: { reason } });
  assert.equal(asked.json.outcome, "proposed");
  assert.equal((await approve(guard, asked.json.approval_id)).json.state, "executed");
  assert.equal((await listed(help)).state, "withdrawn");
  const twice = await infra.as("POST", `/admin/v1/notices/${id}/withdraw`, { body: { reason } });
  assert.equal(twice.json.reason, "already_done");
  for (const [body, pointer] of [
    [{ starts_at: at(10), ends_at: at(5) }, "/ends_at"],
    [{ starts_at: at(-10), ends_at: at(-5) }, "/ends_at"],
    [{ starts_at: "2026-12-31T23:59:60Z" }, "/starts_at"],
    [{ ends_at: "2026-12-31T23:59:60Z" }, "/ends_at"],
    [{ message: "" }, "/message"],
  ] as const)
    assert.equal((await publish(infra, body)).json.errors[0].pointer, pointer);
  const nobody = external("ntc", "00000000-0000-7000-8000-000000000000");
  assert.equal(
    (await infra.as("POST", `/admin/v1/notices/${nobody}/withdraw`, { body: { reason } })).code,
    "resource.not_found",
  );
});
