// What the platform sees of a customer, and what it can do to one: close an organization, disable an
// account, and all of it only as the matrix says. effects.test.ts shows what a session notices of it.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Copies } from "../../src/admin/worker/copies";
import { internal } from "../../src/common/ids";
import { pool } from "../../src/db/transaction";
import { quiet, setup, worker } from "../integration/setup";
import { world } from "../integration/world";
import { bureau, type Bureau, type Colleague } from "./staff";
const reason = "Agreed with the people on duty today";
async function office(t: TestContext) {
  const f = await bureau();
  const c = await setup();
  const relay = pool(worker);
  t.after(async () => {
    await relay.end();
    await Promise.all([f.close(), c.close()]);
  });
  // Carries what was decided to the customers' trails, whatever other tests left behind.
  const deliver = async () => {
    const copies = new Copies(relay, worker, quiet);
    while (await copies.step());
  };
  return { f, c, deliver };
}
const organization = (id: string) => "/admin/v1/organizations/" + id;
const user = (id: string) => "/admin/v1/users/" + id;
const decide = (who: Colleague, id: string, verb: "approve" | "reject", body: object = {}) =>
  who.as("POST", `/admin/v1/approvals/${id}/${verb}`, { body });
const staff = async (f: Bureau) => ({
  owner: await f.colleague(["platform_owner"], "Petra Owner"),
  chief: await f.colleague(["super_administrator"], "Sam Super"),
  guard: await f.colleague(["security_administrator"], "Selma Security"),
  sunny: await f.colleague(["customer_support_agent"], "Sunny Support"),
});
// Somebody of support asks for an account to be disabled.
async function asked(by: Colleague, person: string) {
  const r = await by.as("POST", user(person) + "/disable", { body: { reason } });
  assert.deepEqual([r.status, r.json.outcome], [200, "proposed"], JSON.stringify(r.json));
  return r.json.approval_id as string;
}

test("staff see who a customer is and nothing of what they keep here", async (t) => {
  const { f, c } = await office(t);
  const { sunny, guard } = await staff(f);
  const w = await world(c);
  const sara = await c.join(w, await c.person("Sara Security"), "security_admin");
  const page = await sunny.as("GET", organization(w.id));
  const { created_at, contacts, ...rest } = page.json;
  assert.ok(Date.parse(created_at));
  assert.deepEqual(rest, {
    id: w.id,
    tenant_id: w.tenant_id,
    name: "Seeded",
    slug: w.slug,
    status: "active",
    personal: false,
    members: 3,
    plan_code: "dev_fixture",
    seat_limit: null,
    open_requests: [],
  });
  // Those who answer for it, and not every member.
  assert.deepEqual(
    contacts.map(({ since, ...who }: { since: string }) => (assert.ok(Date.parse(since)), who)),
    [
      { user_id: w.owner.wire, name: "Ama Mensah", email: w.owner.email, role: "org_owner" },
      { user_id: sara.wire, name: "Sara Security", email: sara.email, role: "security_admin" },
    ],
  );
  const person = await sunny.as("GET", user(w.owner.wire));
  const { organizations, last_active_at, ...known } = person.json;
  assert.ok(Date.parse(last_active_at));
  assert.deepEqual(known, {
    id: w.owner.wire,
    name: "Ama Mensah",
    email: w.owner.email,
    email_verified: true,
    status: "active",
    created_at: known.created_at,
    active_sessions: 1,
    open_requests: [],
  });
  assert.deepEqual(
    organizations.map((o: { since: string }) => ({ ...o, since: undefined })),
    [{ organization_id: w.id, name: "Seeded", role: "org_owner", since: undefined }],
  );
  // A request about them stands with them as long as it is open.
  const waiting = async () => (await sunny.as("GET", user(w.member.wire))).json.open_requests;
  const id = await asked(sunny, w.member.wire);
  assert.deepEqual(await waiting(), [id]);
  assert.equal((await decide(guard, id, "reject", { reason })).json.state, "rejected");
  assert.deepEqual(await waiting(), []);
  // Not a word of what is inside, neither its name nor its ID.
  const checks = await sunny.as("GET", organization(w.id) + "/diagnostics");
  const said = [page, person, checks].map((r) => JSON.stringify(r.json)).join();
  const { org_id, tenant_id, user_id, setting_key, ...inside } = w.ids;
  assert.ok(org_id && tenant_id && user_id && setting_key);
  assert.ok(Object.keys(inside).length > 10);
  for (const [what, value] of Object.entries(inside)) assert.ok(!said.includes(value!), what);
  for (const word of ["Atlas", "Platform", "Builder", "Old case", "synthetic", "Synthetic"])
    assert.ok(!said.includes(word), word);
});

test("a check of an organization says what is wrong with it", async (t) => {
  const { f, c } = await office(t);
  const { guard, sunny } = await staff(f);
  const auditor = await f.colleague(["platform_auditor"], "Pavel Auditor");
  const w = await world(c, { agreed: true });
  const url = organization(w.id) + "/diagnostics";
  const look = async () => {
    const r = await sunny.as("GET", url);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return Object.fromEntries(
      r.json.checks.map((x: { name: string; result: string; count: number }) => [
        x.name,
        [x.result, x.count],
      ]),
    );
  };
  const fine = {
    standing: ["in_order", 0],
    owner: ["in_order", 1],
    sign_in: ["in_order", 1],
    platform_records: ["in_order", 0],
    identity_provider: ["in_order", 0],
    support_access: ["in_order", 1],
  };
  assert.deepEqual(await look(), fine);
  // Support looks at one customer and proves again who they are. An auditor only reads.
  const old = { mfaAt: f.clock.seconds - 301 };
  assert.equal((await sunny.session(old)("GET", url)).code, "auth.step_up_required");
  assert.equal((await auditor.session(old)("GET", url)).status, 200);
  // Nobody ever came, neither here nor anywhere else.
  const empty = await c.organization(await c.person("Kofi Boateng"), "Harbor Systems");
  const { json } = await sunny.as("GET", organization(empty.id) + "/diagnostics");
  const signIn = json.checks.find((x: { name: string }) => x.name === "sign_in");
  assert.deepEqual([signIn.result, signIn.count, signIn.at], ["attention", 0, null]);
  // The only owner is out, and the identity provider has not heard of it.
  const off = await guard.as("POST", user(w.owner.wire) + "/disable", { body: { reason } });
  assert.equal(off.json.outcome, "executed", JSON.stringify(off.json));
  const without = {
    ...fine,
    owner: ["attention", 0],
    sign_in: ["in_order", 0],
    identity_provider: ["attention", 1],
  };
  assert.deepEqual(await look(), without);
  // A record that has waited for longer than it ever should.
  await f.beyond(
    `UPDATE platform.trail_records SET available_at=now()-interval '6 minutes'
 WHERE subject_id=$1 AND delivered_at IS NULL`,
    [w.tenant],
  );
  const shut = await guard.as("POST", organization(w.id) + "/suspend", { body: { reason } });
  assert.equal(shut.json.outcome, "executed", JSON.stringify(shut.json));
  assert.deepEqual(await look(), {
    ...without,
    standing: ["attention", 1],
    platform_records: ["attention", 1],
  });
});

test("an organization is closed at once, and two people open it again", async (t) => {
  const { f, c, deliver } = await office(t);
  const { owner, chief, guard } = await staff(f);
  const olivia = await c.person("Olivia Owner"),
    guest = await c.person("Ivy Invitee");
  const org = await c.organization(olivia, "Northwind Labs");
  const invited = await olivia.as("POST", org.url + "/invitations", {
    body: { email: guest.email, role: "member" },
  });
  assert.equal(invited.status, 201, JSON.stringify(invited.json));
  const [invitation] = await c.mails(guest.email, "organization.invitation");
  const token = /#token=([\w-]{43})$/.exec(String(invitation!.values.link))![1];
  const join = () => guest.as("POST", "/api/v1/invitations/accept", { body: { token } });
  const before = await f.last();
  const act = (who: Colleague, what: "suspend" | "reinstate") =>
    who.as("POST", `${organization(org.id)}/${what}`, { body: { reason } });

  const off = await act(guard, "suspend");
  assert.deepEqual([off.status, off.json.outcome], [200, "executed"], JSON.stringify(off.json));
  assert.ok(off.json.review_id, "Somebody else looks at it afterwards");
  // Neither its owner gets in nor somebody who was invited before.
  const closed = async () => {
    for (const r of [await olivia.as("GET", org.url), await join()])
      assert.deepEqual([r.status, r.code], [403, "tenant.suspended"]);
  };
  await closed();
  const [bad] = await f.mails(olivia.email, "organization.suspended");
  assert.deepEqual(
    [bad!.values.organization, bad!.values.reason, bad!.values.reference],
    ["Northwind Labs", reason, off.json.audit_id],
  );
  const [suspended] = await c.events(org, "tenant.suspended");
  assert.deepEqual(suspended!.data, {
    tenant_id: org.tenant_id,
    organization_id: org.id,
    principal: { type: "platform", id: guard.wire },
  });
  assert.equal((await act(chief, "suspend")).json.reason, "already_done");

  // Security may ask and may agree, never both about the same.
  const back = await act(guard, "reinstate");
  assert.equal(back.json.outcome, "proposed", JSON.stringify(back.json));
  const id = back.json.approval_id as string;
  assert.equal((await decide(guard, id, "approve")).code, "policy.separation_of_duties");
  assert.equal((await decide(chief, id, "approve")).code, "auth.forbidden");
  await closed();
  const agreed = await decide(owner, id, "approve", { comment: "The invoice was paid" });
  assert.equal(agreed.json.state, "executed", JSON.stringify(agreed.json));
  assert.equal((await olivia.as("GET", org.url)).status, 200);
  assert.equal((await join()).status, 200);
  assert.equal((await act(guard, "reinstate")).json.reason, "already_done");
  const entries = (await f.trail(before)).filter((e) => e.target_id === org.id);
  assert.deepEqual(
    entries.map((e) => [e.action, e.class, e.outcome, e.actor_id]),
    [
      ["organization.suspend", "A", "allowed", guard.wire],
      ["organization.reinstate", "B", "proposed", guard.wire],
      ["organization.reinstate", "B", "denied", guard.wire],
      ["organization.reinstate", "B", "denied", chief.wire],
      ["organization.reinstate", "B", "approved", owner.wire],
    ],
  );
  const [good, ...more] = await f.mails(olivia.email, "organization.reinstated");
  assert.deepEqual(more, []);
  assert.deepEqual(
    [good!.values.organization, good!.values.reference],
    ["Northwind Labs", entries.at(-1)!.id],
  );
  assert.equal((await c.events(org, "tenant.reinstated")).length, 1);
  // The customer reads both in their own trail, each with the entry that it stands for.
  await deliver();
  const theirs = (await c.trail(org)).filter((e) => e.actor_type === "platform");
  assert.deepEqual(
    theirs.map((e) => [e.action, e.details.platform_record, e.details.reason]),
    [
      ["organization.suspended", off.json.audit_id, reason],
      ["organization.reinstated", entries.at(-1)!.id, reason],
    ],
  );
});

test("support asks for protection, and whoever may act carries it out", async (t) => {
  const { f, c } = await office(t);
  const { owner, chief, guard, sunny } = await staff(f);
  const olivia = await c.person("Olivia Owner"),
    max = await c.person("Max Member");
  await c.join(await c.organization(olivia, "Northwind Labs"), max, "member");
  const status = async () => (await sunny.as("GET", user(max.wire))).json.status;
  const id = await asked(sunny, max.wire);
  assert.equal(await status(), "active", "A request changes nothing");
  const can = async (who: Colleague) =>
    (await who.as("GET", "/admin/v1/approvals/" + id)).json.can as string[];
  assert.deepEqual(await can(sunny), ["cancel"]);
  assert.deepEqual(await can(chief), ["approve", "reject"]);
  // The owner of the platform sees it. Protecting accounts is not their part.
  assert.deepEqual(await can(owner), []);
  assert.equal((await decide(owner, id, "approve")).code, "auth.forbidden");
  assert.equal((await decide(sunny, id, "approve")).code, "policy.separation_of_duties");
  const done = await decide(guard, id, "approve");
  assert.deepEqual([done.json.state, done.json.class], ["executed", "A"]);
  assert.equal(await status(), "disabled");
  // The person hears of it, those who answer for the organization do, and so does whoever asked.
  assert.equal((await f.mails(max.email, "account.security_intervention")).length, 1);
  const [told] = await f.mails(olivia.email, "member.security_intervention");
  assert.deepEqual(
    [told!.values.organization, told!.values.person],
    ["Northwind Labs", "Max Member"],
  );
  assert.equal((await f.mails(sunny.email, "approval.approved")).length, 1);
  // Somebody has to look at what was done. That is not whoever did it.
  const reviews = async (who: Colleague) =>
    (await who.as("GET", "/admin/v1/reviews?limit=100")).json.data.filter(
      (r: { approval_id: string }) => r.approval_id === id,
    );
  const [review, ...more] = await reviews(guard);
  assert.deepEqual(more, []);
  assert.deepEqual(
    [review.kind, review.actor.staff_id, review.can_complete],
    ["protective_action", guard.wire, false],
  );
  assert.equal((await reviews(owner))[0].can_complete, true);
});

test("a request that is turned down changes nothing, and whoever asked hears why", async (t) => {
  const { f, c } = await office(t);
  const { chief, guard, sunny } = await staff(f);
  const max = await c.person("Max Member");
  const id = await asked(sunny, max.wire);
  const before = await f.last();
  const why = "The owner of the account has explained it";
  assert.equal((await decide(guard, id, "reject")).code, "request.validation_failed");
  const no = await decide(guard, id, "reject", { reason: why });
  assert.equal(no.status, 200, JSON.stringify(no.json));
  assert.partialDeepStrictEqual(no.json, {
    id,
    state: "rejected",
    decided_by: { staff_id: guard.wire, name: "Selma Security" },
    decided_role: "security_administrator",
    decision_reason: why,
    close_reason: null,
    executed_at: null,
    can: [],
  });
  assert.equal(no.json.closed_at, no.json.decided_at);
  assert.equal((await sunny.as("GET", user(max.wire))).json.status, "active");
  const { rows } = await f.root.query(
    `SELECT (SELECT count(*)::int FROM platform.provider_jobs WHERE subject_id=$1) AS jobs,
 (SELECT count(*)::int FROM platform.trail_records WHERE subject_id=$1) AS records,
 (SELECT count(*)::int FROM platform.reviews WHERE approval_id=$2) AS reviews`,
    [max.id, internal("apr", id)],
  );
  assert.deepEqual(rows, [{ jobs: 0, records: 0, reviews: 0 }]);
  assert.deepEqual(await f.mails(max.email), []);
  assert.deepEqual(
    (await f.trail(before))
      .filter((e) => e.authority === id)
      .map((e) => [e.action, e.class, e.outcome, e.role, e.actor_id, e.reason]),
    [["user.disable", "A", "rejected", "security_administrator", guard.wire, why]],
  );
  const [mail, ...more] = await f.mails(sunny.email, "approval.rejected");
  assert.deepEqual(more, []);
  assert.deepEqual(
    [mail!.values.decided_by, mail!.values.reason, mail!.values.link],
    ["Selma Security", why, "http://127.0.0.1:3302/approvals/" + id],
  );
  // It is decided. Whoever still wants it asks again.
  for (const [verb, body] of [
    ["approve", {}],
    ["reject", { reason: why }],
  ] as const) {
    const late = await decide(chief, id, verb, body);
    assert.deepEqual([late.code, late.json.reason], ["resource.conflict", "already_decided"]);
  }
  assert.notEqual(await asked(sunny, max.wire), id);
});
