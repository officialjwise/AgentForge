// How support sees something of a customer, and how that ends. Both applications run on one database,
// each with its own role: what one of them cannot do, the other has to decide.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { samples } from "@agentforge/email";
import { operations } from "../../src/admin/app.module";
import { sha256, Vault } from "../../src/common/crypto";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { Mailer } from "../../src/mail/queue";
import { cfg, setup, type Person, type Setup } from "../integration/setup";
import { bureau, id, type Bureau, type Colleague, type Options } from "./staff";
const purpose = "The build of the storefront fails since yesterday";
const reason = "Agreed with the people on duty today";
const minute = 60000;
async function office(t: TestContext, options: Options = {}) {
  const f = await bureau(options);
  const c = await setup();
  await f.reset();
  t.after(async () => {
    await f.reset();
    await Promise.all([f.close(), c.close()]);
  });
  return { f, c };
}
// An organization with two projects and a team, and with everybody who could be asked.
async function customer(c: Setup) {
  const owner = await c.person("Olivia Owner"),
    guard = await c.person("Sara Security"),
    admin = await c.person("Adam Admin"),
    member = await c.person("Max Member");
  const org = await c.organization(owner);
  await c.join(org, guard, "security_admin");
  await c.join(org, admin, "org_admin");
  await c.join(org, member, "member");
  const project = async (name: string, visibility: string) =>
    (
      await owner.as("POST", org.url + "/projects", {
        body: { name, slug: "p-" + randomUUID(), visibility },
      })
    ).json as { id: string; name: string };
  const storefront = await project("Storefront", "organization"),
    payroll = await project("Payroll", "private");
  await owner.as("POST", `${org.url}/projects/${storefront.id}/environments`, {
    body: { name: "staging", class: "staging" },
  });
  await owner.as("POST", org.url + "/teams", { body: { name: "Platform", description: "Tools" } });
  return { owner, guard, admin, member, org, storefront, payroll };
}
type Customer = Awaited<ReturnType<typeof customer>>;
const base = "/admin/v1/support/access";
// How long an emergency may last here at most. The number is invented for these tests.
const longest = 150;
const ask = (who: Colleague, org: string, more: object = {}, a = {}) =>
  who.as("POST", base, { body: { organization_id: org, purpose, minutes: 60, ...more }, ...a });
async function requested(who: Colleague, org: string, more: object = {}) {
  const r = await ask(who, org, more);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.id as string;
}
const decide = (who: Person, k: Customer, id: string, verb: "grant" | "decline" | "revoke") =>
  who.as("POST", `${k.org.url}/support-access/${id}/${verb}`, {});
async function granted(who: Colleague, k: Customer, more: object = {}) {
  const id = await requested(who, k.org.id, more);
  const r = await decide(k.owner, k, id, "grant");
  assert.equal(r.json.state, "active", JSON.stringify(r.json));
  return id;
}
const issue = (who: Colleague, id: string) => who.as("POST", `${base}/${id}/tickets`, {});
async function ticket(who: Colleague, id: string) {
  const r = await issue(who, id);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.ticket as string;
}
const visit = (c: Setup, pass: string, path: string) => c.ask(pass, "GET", "/support/v1" + path);
// What stands in the customer's trail about support's reads, and what waits for the platform's.
const reads = async (c: Setup, k: Customer) =>
  (await c.trail(k.org)).filter((e) => e.action === "support.read");
const kept = async (f: Bureau, id: string) =>
  (
    await f.root.query("SELECT * FROM control.support_reads WHERE grant_id=$1 ORDER BY id", [
      internal("sup", id),
    ])
  ).rows;

test("support reads what a customer agreed to, and both trails say so", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const k = await customer(c);
  const before = await f.last();
  const asked = await ask(sunny, k.org.id);
  assert.equal(asked.status, 201, JSON.stringify(asked.json));
  const { id } = asked.json;
  assert.deepEqual(
    [asked.json.state, asked.json.kind, asked.json.project_id, asked.json.can],
    ["requested", "consent", null, ["end"]],
  );
  // Those who answer for the organization are asked, and nobody else.
  for (const who of [k.owner, k.guard]) {
    const [mail] = await f.mails(who.email, "access.requested");
    assert.equal(mail!.values.requested_by, "Sunny Support");
    assert.equal(mail!.values.purpose, purpose);
    assert.equal(mail!.values.link, "http://localhost:3200/" + k.org.slug);
  }
  for (const who of [k.admin, k.member])
    assert.deepEqual(await f.mails(who.email, "access.requested"), []);
  const early = await issue(sunny, id);
  assert.equal(early.code, "approval.invalid");
  assert.equal(early.json.reason, "no_consent");
  // Everybody with an overview sees the request. Two roles decide, with a recent second factor.
  const list = k.org.url + "/support-access";
  assert.equal((await k.member.as("GET", list)).code, "auth.forbidden");
  const [seen] = (await k.owner.as("GET", list)).json.data;
  assert.deepEqual(
    [seen.id, seen.requested_by, seen.purpose, seen.project, seen.can],
    [id, "Sunny Support", purpose, null, ["grant", "decline"]],
  );
  assert.deepEqual((await k.admin.as("GET", list)).json.data[0].can, []);
  assert.equal((await decide(k.admin, k, id, "grant")).code, "auth.forbidden");
  const old = k.owner.session({ mfaAt: c.known.get(k.owner.id)!.mfaAt! - 3600 });
  assert.equal((await old("POST", `${list}/${id}/grant`, {})).code, "auth.step_up_required");
  const yes = await decide(k.owner, k, id, "grant");
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  assert.deepEqual(
    [yes.json.state, yes.json.decided_by.user_id, yes.json.can],
    ["active", k.owner.wire, ["revoke"]],
  );
  assert.equal(Date.parse(yes.json.expires_at) - Date.parse(yes.json.decided_at), 60 * minute);
  assert.equal((await decide(k.guard, k, id, "decline")).json.reason, "already_decided");
  for (const who of [k.owner, k.guard]) {
    const [mail] = await c.mails(who.email, "access.privileged");
    assert.deepEqual([mail!.values.phase, mail!.values.reference], ["started", id]);
  }
  // The ticket is shown once and kept as a hash.
  const key = randomUUID();
  const url = `${base}/${id}/tickets`;
  const got = await sunny.as("POST", url, { key });
  const pass = got.json.ticket as string;
  assert.match(pass, /^afs_[\w-]{43}$/);
  assert.equal((await sunny.as("POST", url, { key })).json.ticket, null);
  const [row] = await f.beyond("SELECT * FROM platform.support_tickets WHERE token_hash=$1", [
    sha256(pass),
  ]);
  assert.ok(!JSON.stringify(row).includes(pass));
  assert.equal(row!.session_id, sunny.principal.webSession);
  // Both times are the database's. The clock of this computer can be behind it.
  assert.ok(row!.expires_at.getTime() - row!.created_at.getTime() <= 15 * minute);
  // Everything that was agreed to, and only that.
  const access = await visit(c, pass, "/access");
  assert.equal(access.status, 200, JSON.stringify(access.json));
  assert.deepEqual(
    [access.json.id, access.json.organization.id, access.json.project_id],
    [id, k.org.id, null],
  );
  const org = await visit(c, pass, "/organization");
  assert.equal(org.json.name, "Northwind Labs");
  assert.equal(org.json.governance, "managed");
  assert.deepEqual(
    org.json.settings.find((s: { key: string }) => s.key === "invitation.expiry"),
    { key: "invitation.expiry", value: 7, source: "default" },
  );
  const teams = await visit(c, pass, "/teams");
  assert.deepEqual(
    teams.json.data.map((x: { name: string; member_count: number }) => [x.name, x.member_count]),
    [["Platform", 0]],
  );
  const one = await visit(c, pass, "/projects?limit=1");
  assert.equal(one.json.page.has_more, true);
  const two = await visit(c, pass, "/projects?limit=1&cursor=" + one.json.page.next_cursor);
  assert.deepEqual([one.json.data[0].name, two.json.data[0].name].sort(), [
    "Payroll",
    "Storefront",
  ]);
  const detail = await visit(c, pass, "/projects/" + k.storefront.id);
  assert.deepEqual(
    detail.json.environments.map((e: { name: string }) => e.name),
    ["staging"],
  );
  const missing = await visit(c, pass, "/projects/" + external("prj"));
  assert.equal(missing.code, "resource.not_found");
  // The customer finds every one of them, with the name they know.
  const trail = await reads(c, k);
  assert.deepEqual(
    trail.map((e) => [e.details.operation, e.outcome, e.target]),
    [
      ["getDelegatedAccess", "allowed", id],
      ["getDelegatedOrganization", "allowed", k.org.id],
      ["listDelegatedTeams", "allowed", k.org.id],
      ["listDelegatedProjects", "allowed", id],
      ["listDelegatedProjects", "allowed", id],
      ["getDelegatedProject", "allowed", k.storefront.id],
      ["getDelegatedProject", "denied", trail.at(-1)!.target],
    ],
  );
  for (const e of trail) {
    assert.deepEqual([e.actor_type, e.actor_id, e.details.access], ["platform", sunny.wire, id]);
    assert.equal(e.session_ref, sunny.principal.sessionRef);
  }
  const shown = await k.guard.as("GET", k.org.url + "/audit-events?action=support.read&limit=1");
  assert.deepEqual(shown.json.data[0].actor, {
    type: "platform",
    id: sunny.wire,
    name: "Sunny Support",
  });
  assert.equal(
    (await k.guard.as("GET", `${k.org.url}/audit-events?actor_id=${sunny.wire}`)).json.data.length,
    7,
  );
  const waiting = await kept(f, id);
  assert.deepEqual(
    waiting.map((r) => [r.operation, r.outcome, r.copied_at]),
    trail.map((e) => [e.details.operation, e.outcome, null]),
  );
  // The platform's side: the request and the ticket, both with the access as their authority.
  const entries = (await f.trail(before)).filter((e) => e.authority === id);
  assert.deepEqual(
    entries.map((e) => [e.action, e.outcome, e.code]),
    [
      ["support.access.request", "allowed", null],
      ["support.ticket.issue", "denied", "no_consent"],
      ["support.ticket.issue", "allowed", null],
    ],
  );
  // Another member of the organization ends it. The next request finds the door closed.
  const over = await decide(k.guard, k, id, "revoke");
  assert.deepEqual([over.json.state, over.json.ended_by, over.json.can], ["ended", "customer", []]);
  const refused = await visit(c, pass, "/projects");
  assert.equal(refused.status, 403);
  assert.deepEqual([refused.code, refused.json.reason], ["approval.invalid", "grant_ended"]);
  assert.equal((await issue(sunny, id)).json.reason, "grant_ended");
  assert.deepEqual(
    [(await reads(c, k)).at(-1)!.reason_code, (await kept(f, id)).at(-1)!.code],
    ["grant_ended", "grant_ended"],
  );
  assert.equal((await decide(k.guard, k, id, "revoke")).code, "resource.conflict");
  const mails = await c.mails(k.owner.email, "access.privileged");
  assert.deepEqual(mails.map((m) => m.values.phase).sort(), ["ended", "started"]);
});

test("an access for one project opens nothing else", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const k = await customer(c),
    other = await customer(c);
  const id = await granted(sunny, k, { project_id: k.payroll.id });
  const pass = await ticket(sunny, id);
  const [seen] = (await k.owner.as("GET", k.org.url + "/support-access")).json.data;
  assert.deepEqual(seen.project, { id: k.payroll.id, name: "Payroll" });
  assert.equal((await visit(c, pass, "/access")).json.project_id, k.payroll.id);
  const list = await visit(c, pass, "/projects");
  assert.deepEqual(
    list.json.data.map((p: { id: string }) => p.id),
    [k.payroll.id],
  );
  assert.equal((await visit(c, pass, "/projects/" + k.payroll.id)).json.visibility, "private");
  // The organization's own things, its other project, somebody else's project and one that never was
  // get the same answer.
  for (const path of [
    "/organization",
    "/teams",
    "/projects/" + k.storefront.id,
    "/projects/" + other.payroll.id,
    "/projects/" + external("prj"),
  ]) {
    const r = await visit(c, pass, path);
    assert.deepEqual([r.status, r.code, r.json.reason], [403, "approval.invalid", "out_of_scope"]);
  }
  assert.equal((await reads(c, k)).filter((e) => e.outcome === "denied").length, 5);
  // An access to one organization never leads to another one.
  const whole = await ticket(sunny, await granted(sunny, k));
  const strange = await visit(c, whole, "/projects/" + other.payroll.id);
  assert.equal(strange.code, "resource.not_found");
  assert.deepEqual(await reads(c, other), []);
});

test("a ticket ends no later than the role with which it was issued", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague([], "Sunny Support");
  const ends = new Date(f.clock.now() + 5 * minute);
  await f.appoint(sunny.id, "customer_support_agent", ends);
  const id = await granted(sunny, await customer(c));
  const { json } = await issue(sunny, id);
  assert.equal(json.expires_at, ends.toISOString());
  assert.ok(Date.parse(json.access.expires_at) > ends.getTime(), "The customer agreed to more");
  // Nobody gets another one without the role.
  f.clock.pass(301);
  assert.equal((await issue(sunny, id)).code, "auth.forbidden");
});

test("a ticket is worth nothing without its person, its session and its hour", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    max = await f.colleague(["customer_support_agent"], "Mara Support"),
    guard = await f.colleague(["security_administrator"], "Selma Security"),
    auditor = await f.colleague(["platform_auditor"], "Pavel Auditor");
  const k = await customer(c);
  const id = await granted(sunny, k);
  // A colleague in the same role does not even learn of it. Whoever may look at it cannot use it.
  assert.equal((await issue(max, id)).code, "resource.not_found");
  assert.equal((await max.as("GET", `${base}/${id}`)).code, "resource.not_found");
  assert.deepEqual((await max.as("GET", base)).json.data, []);
  const borrowed = await issue(guard, id);
  assert.deepEqual([borrowed.code, borrowed.json.reason], ["approval.invalid", "out_of_scope"]);
  assert.equal((await issue(auditor, id)).code, "auth.forbidden");
  assert.deepEqual((await auditor.as("GET", `${base}/${id}`)).json.can, []);
  // Each kind of credential opens its own doors.
  const pass = await ticket(sunny, id);
  for (const token of [undefined, k.owner.id, "afs_" + "x".repeat(43), "afs_short", pass + "x"])
    assert.equal((await c.ask(token, "GET", "/support/v1/access")).code, "auth.unauthenticated");
  assert.equal((await c.ask(pass, "GET", "/api/v1/me")).code, "auth.unauthenticated");
  assert.equal((await c.ask(pass, "GET", k.org.url)).code, "auth.unauthenticated");
  assert.equal((await f.ask(pass, "GET", "/admin/v1/me")).code, "auth.unauthenticated");
  assert.equal((await visit(c, pass, "/access")).status, 200);
  // Its own time ends first.
  await f.beyond(
    "UPDATE platform.support_tickets SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [sha256(pass)],
  );
  assert.equal((await visit(c, pass, "/access")).code, "auth.session_revoked");
  // The session in which it was issued.
  const second = await ticket(sunny, id);
  assert.equal((await visit(c, second, "/access")).status, 200);
  await f.beyond("UPDATE platform.web_sessions SET ended_at=now(),end_reason='test' WHERE id=$1", [
    sunny.principal.webSession,
  ]);
  assert.equal((await visit(c, second, "/access")).code, "auth.session_revoked");
  await f.beyond("UPDATE platform.web_sessions SET ended_at=NULL,end_reason=NULL WHERE id=$1", [
    sunny.principal.webSession,
  ]);
  assert.equal((await visit(c, second, "/access")).status, 200);
  // A session that nobody uses any more is over as well, although nobody has ended it. Reading with
  // the ticket is no use of it.
  const rested = (seconds: number) =>
    f.beyond(
      "UPDATE platform.web_sessions SET last_used_at=now()-(idle_seconds+$2)*interval '1 second' WHERE id=$1",
      [sunny.principal.webSession, seconds],
    );
  await rested(0);
  assert.equal((await visit(c, second, "/access")).code, "auth.session_revoked");
  await rested(-60);
  assert.equal((await visit(c, second, "/access")).status, 200);
  const [idle] = await f.beyond(
    `SELECT last_used_at<=now()-(idle_seconds-60)*interval '1 second' AS still
 FROM platform.web_sessions WHERE id=$1`,
    [sunny.principal.webSession],
  );
  assert.equal(idle!.still, true);
  // The hour that the customer agreed to.
  await f.beyond(
    "UPDATE control.support_grants SET expires_at=now()-interval '1 second' WHERE id=$1",
    [internal("sup", id)],
  );
  const late = await visit(c, second, "/access");
  assert.deepEqual([late.code, late.json.reason], ["approval.invalid", "grant_expired"]);
  assert.equal((await issue(sunny, id)).json.reason, "grant_expired");
  assert.equal((await sunny.as("GET", `${base}/${id}`)).json.state, "expired");
  assert.equal(
    (await k.owner.as("GET", k.org.url + "/support-access")).json.data[0].state,
    "expired",
  );
  assert.equal((await decide(k.owner, k, id, "revoke")).code, "resource.conflict");
  // Somebody who is suspended keeps nothing.
  const third = await granted(sunny, k);
  const last = await ticket(sunny, third);
  const gone = await guard.as("POST", `/admin/v1/staff/${sunny.wire}/suspend`, {
    body: { reason },
  });
  assert.equal(gone.json.outcome, "executed", JSON.stringify(gone.json));
  assert.equal((await visit(c, last, "/access")).json.reason, "grant_ended");
  const after = await guard.as("GET", `${base}/${third}`);
  assert.deepEqual([after.json.state, after.json.ended_by], ["ended", "platform"]);
});

test("support asks for something definite, for a limited time and only once", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    guard = await f.colleague(["security_administrator"], "Selma Security"),
    chief = await f.colleague(["super_administrator"], "Sam Super");
  const k = await customer(c),
    other = await customer(c);
  assert.equal((await ask(guard, k.org.id)).code, "auth.forbidden");
  const pointer = async (more: object, org = k.org.id) =>
    (await ask(sunny, org, more)).json.errors?.[0]?.pointer;
  assert.equal(await pointer({}, external("org")), "/organization_id");
  assert.equal(await pointer({ project_id: external("prj") }), "/project_id");
  assert.equal(await pointer({ project_id: other.payroll.id }), "/project_id");
  assert.equal(await pointer({ purpose: "Help" }), "/purpose");
  assert.equal(await pointer({ minutes: 24 * 60 + 1 }), "/minutes");
  assert.equal(await pointer({ minutes: 4 }), "/minutes");
  const id = await requested(sunny, k.org.id);
  assert.equal((await ask(sunny, k.org.id)).json.reason, "already_requested");
  await requested(sunny, k.org.id, { project_id: k.payroll.id });
  // A request that was declined or taken back, or that nobody answered, gives nothing any more.
  const no = await decide(k.guard, k, id, "decline");
  assert.deepEqual([no.json.state, no.json.can], ["declined", []]);
  assert.equal((await issue(sunny, id)).json.reason, "no_consent");
  assert.equal((await decide(k.owner, k, id, "grant")).json.reason, "already_decided");
  const second = await requested(sunny, k.org.id);
  const back = await sunny.as("POST", `${base}/${second}/end`, { body: { reason } });
  assert.deepEqual([back.json.outcome, back.json.review_id], ["executed", null]);
  assert.equal((await decide(k.owner, k, second, "grant")).json.reason, "already_decided");
  const third = await requested(sunny, k.org.id);
  await f.beyond("UPDATE control.support_grants SET lapses_at=now() WHERE id=$1", [
    internal("sup", third),
  ]);
  assert.equal((await decide(k.owner, k, third, "grant")).json.reason, "request_expired");
  assert.equal((await sunny.as("GET", `${base}/${third}`)).json.state, "lapsed");
  assert.deepEqual(
    (await k.owner.as("GET", k.org.url + "/support-access")).json.data.map(
      (r: { state: string }) => r.state,
    ),
    ["lapsed", "withdrawn", "requested", "declined"],
  );
  assert.equal(
    (await k.owner.as("GET", k.org.url + "/support-access?state=declined")).json.data.length,
    1,
  );
  // An access of one organization does not exist for another one.
  assert.equal(
    (await other.owner.as("POST", `${other.org.url}/support-access/${third}/grant`, {})).code,
    "resource.not_found",
  );
  // While the feature is off, support cannot ask. What was agreed goes on.
  const running = await granted(sunny, other);
  const off = await chief.as("POST", "/admin/v1/configuration/feature.support_access/change", {
    body: { value: false, reason },
    revision: 1,
  });
  const agreed = await guard.as("POST", `/admin/v1/approvals/${off.json.approval_id}/approve`, {
    body: {},
  });
  assert.equal(agreed.json.state, "executed", JSON.stringify(agreed.json));
  const closed = await ask(sunny, k.org.id);
  assert.deepEqual([closed.code, closed.json.reason], ["policy.denied", "feature_off"]);
  assert.equal((await visit(c, await ticket(sunny, running), "/access")).status, 200);
});

test("the administration cannot agree in the customer's place, whatever its code does", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const k = await customer(c);
  const id = internal("sup", await requested(sunny, k.org.id))!;
  const administration = (statement: string) => scoped(f.db, cfg, {}, (tx) => tx.query(statement));
  for (const change of [
    "state='active'",
    "state='declined'",
    "state='ended',ended_at=now(),ended_by='customer'",
  ])
    await assert.rejects(
      administration(`UPDATE control.support_grants SET ${change} WHERE id='${id}'`),
      { code: "42501" },
      change,
    );
  // Not even the columns that say who agreed and until when can be written.
  for (const change of [
    "decided_by=staff_id",
    "expires_at=now()+interval '1 hour'",
    "minutes=4000",
    "staff_id=staff_id",
  ])
    await assert.rejects(
      administration(`UPDATE control.support_grants SET ${change} WHERE id='${id}'`),
      { code: "42501" },
      change,
    );
  const row = (state: string, extra = "") =>
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,staff_id,
 staff_name,purpose,minutes,requested_at,lapses_at${extra ? ",expires_at" : ""}) VALUES ('${uuid()}',
 '${k.org.tenant}','${k.org.uuid}','consent','${state}','organization','${sunny.id}','Sunny',
 'Synthetic purpose',60,now(),now()+interval '1 hour'${extra})`;
  await assert.rejects(administration(row("active", ",now()+interval '1 hour'")), {
    code: "42501",
  });
  await administration(row("requested"));
  // The customer API decides for nobody but the person who asked it to.
  const as = (who: Person, statement: string) =>
    scoped(c.db, cfg, { tenant: k.org.tenant, actor: who.id }, (tx) => tx.query(statement));
  await assert.rejects(
    as(
      k.owner,
      `UPDATE control.support_grants SET state='active',decided_by='${k.guard.id}',decided_at=now(),
 expires_at=now()+interval '1 hour' WHERE id='${id}'`,
    ),
    { code: "42501" },
  );
  // Longer than was asked for is impossible for everybody.
  await assert.rejects(
    as(
      k.owner,
      `UPDATE control.support_grants SET state='active',decided_by='${k.owner.id}',decided_at=now(),
 expires_at=now()+interval '2 hours' WHERE id='${id}'`,
    ),
    { code: "23514" },
  );
  // What is over stays over, also for the administrator of the server.
  assert.equal((await decide(k.owner, k, external("sup", id), "decline")).json.state, "declined");
  await assert.rejects(
    f.root.query("UPDATE control.support_grants SET state='active' WHERE id=$1", [id]),
    { code: "AF004" },
  );
});

test("whoever ends an access of somebody else has it looked at", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c);
  const id = await granted(sunny, k);
  const stop = (who: Colleague, a = {}) =>
    who.as("POST", `${base}/${id}/end`, { body: { reason }, ...a });
  assert.equal((await stop(owner)).code, "auth.forbidden");
  const stale = guard.session({ mfaAt: f.clock.seconds - 3600 });
  const url = `${base}/${id}/end`;
  assert.equal((await stale("POST", url, { body: { reason } })).code, "auth.step_up_required");
  const done = await stop(guard);
  assert.equal(done.json.outcome, "executed", JSON.stringify(done.json));
  assert.ok(done.json.review_id);
  const [review] = await f.beyond("SELECT * FROM platform.reviews WHERE id=$1", [
    internal("rvw", done.json.review_id),
  ]);
  assert.deepEqual(
    [review!.kind, review!.action, review!.actor_id],
    ["protective_action", "support.access.end", guard.id],
  );
  assert.equal((await stop(guard)).json.reason, "grant_ended");
  const [mail] = await f.mails(k.owner.email, "access.privileged");
  assert.equal(mail!.values.phase, "ended");
  const records = await f.beyond(
    "SELECT * FROM platform.trail_records WHERE target=$1 ORDER BY created_at",
    [id],
  );
  assert.deepEqual(
    records.map((r) => [r.kind, r.subject_id, r.action]),
    [
      ["tenant", k.org.tenant, "support.access_requested"],
      ["tenant", k.org.tenant, "support.access_ended"],
    ],
  );
  assert.equal(records[1]!.details.reason, reason);
});

test("what customers allowed a member of staff ends when they are suspended", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const selma = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner"),
    sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    chief = await f.colleague(["super_administrator"], "Sam Super");
  const [k, l, m] = [await customer(c), await customer(c), await customer(c)];
  const active = await granted(sunny, k),
    pass = await ticket(sunny, active);
  const waiting = await requested(sunny, l.org.id);
  // Time has ended this one already, and nobody hears of it again.
  const over = await granted(sunny, m);
  await f.beyond(
    "UPDATE control.support_grants SET expires_at=now()-interval '1 hour' WHERE id=$1",
    [internal("sup", over)],
  );
  // Says how many accesses ended with it.
  const suspend = async (who: Colleague) => {
    const from = await f.last();
    const r = await chief.as("POST", `/admin/v1/staff/${who.wire}/suspend`, { body: { reason } });
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
    const entry = (await f.trail(from)).find((e) => e.action === "staff.suspend");
    return entry!.details.accesses_ended;
  };
  assert.equal(await suspend(sunny), 2);
  assert.equal((await visit(c, pass, "/access")).json.reason, "grant_ended");
  const states = async (...ids: string[]) =>
    (
      await f.root.query(
        "SELECT state,ended_by FROM control.support_grants WHERE id=ANY($1) ORDER BY id",
        [ids.map((x) => internal("sup", x))],
      )
    ).rows.map((r) => [r.state, r.ended_by]);
  assert.deepEqual(await states(active, waiting, over), [
    ["ended", "platform"],
    ["withdrawn", null],
    ["active", null],
  ]);
  const records = async (...ids: string[]) =>
    (
      await f.root.query(
        `SELECT subject_id,action,details,available_at>now() AS later FROM platform.trail_records
 WHERE target=ANY($1) AND action IN ('support.access_ended','support.access_withdrawn') ORDER BY action`,
        [ids],
      )
    ).rows;
  // Each customer finds it in their own trail. They do not read why somebody was suspended.
  const why = { reason: "This member of staff no longer has access to the platform" };
  assert.deepEqual(await records(active, waiting, over), [
    { subject_id: k.org.tenant, action: "support.access_ended", details: why, later: false },
    { subject_id: l.org.tenant, action: "support.access_withdrawn", details: why, later: false },
  ]);
  const phases = async (who: Person) =>
    (await f.mails(who.email, "access.privileged")).map((x) => x.values.phase);
  assert.deepEqual(
    [await phases(k.owner), await phases(k.guard), await phases(l.owner), await phases(m.owner)],
    [["ended"], ["ended"], [], []],
  );
  // One of which the customer may not hear yet ends without a word as well.
  const until = new Date(f.clock.now() + 2 * 86400000).toISOString();
  const urgent = await selma.as("POST", emergency, {
    body: {
      organization_id: k.org.id,
      resource: "organization",
      minutes: 60,
      reason: danger,
      delay: { until, obligation: "Order of a synthetic court, file 12" },
    },
  });
  assert.equal((await approve(owner, urgent.json.approval_id)).json.state, "executed");
  const [secret] = (await selma.as("GET", base + "?organization_id=" + k.org.id)).json.data;
  assert.equal(await suspend(selma), 1);
  assert.deepEqual(await states(secret.id), [["ended", "platform"]]);
  assert.deepEqual(
    (await records(secret.id)).map((r) => [r.action, r.later]),
    [["support.access_ended", true]],
  );
  assert.deepEqual(await phases(k.owner), ["ended"]);
  assert.deepEqual(await f.mails(k.owner.email, "access.emergency"), []);
});
test("a suspended organization is closed for support as well", async (t) => {
  const { f, c } = await office(t);
  const sunny = await f.colleague(["customer_support_agent"], "Sunny Support"),
    guard = await f.colleague(["security_administrator"], "Selma Security");
  const k = await customer(c);
  const id = await granted(sunny, k);
  const pass = await ticket(sunny, id);
  const closed = await guard.as("POST", `/admin/v1/organizations/${k.org.id}/suspend`, {
    body: { reason },
  });
  assert.equal(closed.json.outcome, "executed", JSON.stringify(closed.json));
  assert.equal((await visit(c, pass, "/projects")).code, "tenant.suspended");
  assert.equal((await issue(sunny, id)).code, "tenant.suspended");
  assert.equal((await ask(sunny, k.org.id, { project_id: k.payroll.id })).code, "tenant.suspended");
  assert.equal((await decide(k.owner, k, id, "revoke")).code, "tenant.suspended");
  assert.equal((await reads(c, k)).at(-1)!.reason_code, "tenant.suspended");
});

const emergency = "/admin/v1/support/emergency-access";
const danger = "The build machines of this customer leak keys";
const approve = (who: Colleague, id: string) =>
  who.as("POST", `/admin/v1/approvals/${id}/approve`, { body: {} });

test("an emergency takes two people, and the customer hears of it at once", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    sunny = await f.colleague(["customer_support_agent"], "Sunny Support");
  const k = await customer(c);
  const body = { organization_id: k.org.id, resource: "projects", minutes: 60, reason: danger };
  for (const who of [chief, sunny, owner])
    assert.equal((await who.as("POST", emergency, { body })).code, "auth.forbidden");
  assert.equal(
    (await guard.as("POST", emergency, { body: { ...body, minutes: longest + 1 } })).json.errors[0]
      .pointer,
    "/minutes",
  );
  const last = await f.last();
  const asked = await guard.as("POST", emergency, { body });
  assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
  assert.deepEqual(await f.mails(k.owner.email, "access.emergency"), []);
  const own = await approve(guard, asked.json.approval_id);
  assert.deepEqual([own.code, own.json.reason], ["policy.separation_of_duties", "own_request"]);
  assert.equal((await approve(chief, asked.json.approval_id)).code, "auth.forbidden");
  const done = await approve(owner, asked.json.approval_id);
  assert.equal(done.json.state, "executed", JSON.stringify(done.json));
  // It is for the person who asked. The one who agreed gets nothing with it.
  const [access] = (await guard.as("GET", base + "?organization_id=" + k.org.id)).json.data;
  assert.deepEqual(
    [access.kind, access.state, access.staff.staff_id, access.approval_id, access.can],
    ["emergency", "active", guard.wire, asked.json.approval_id, ["open", "end"]],
  );
  assert.equal(access.resource, "projects");
  assert.ok(access.customer_told.told_at);
  assert.equal((await issue(owner, access.id)).code, "auth.forbidden");
  const [mail] = await f.mails(k.owner.email, "access.emergency");
  assert.deepEqual(
    [mail!.values.reason, mail!.values.reference, mail!.values.scope],
    [danger, access.id, "The projects of the organization"],
  );
  assert.equal((await f.mails(k.guard.email, "access.emergency")).length, 1);
  // The customer sees it and has no say in it.
  const [seen] = (await k.owner.as("GET", k.org.url + "/support-access")).json.data;
  assert.deepEqual(
    [seen.id, seen.kind, seen.state, seen.requested_by, seen.decided_by, seen.can],
    [access.id, "emergency", "active", "Selma Security", null, []],
  );
  assert.equal(seen.resource, "projects");
  for (const verb of ["grant", "decline", "revoke"] as const)
    assert.equal((await decide(k.owner, k, access.id, verb)).code, "resource.conflict");
  // The same narrow door as with consent. Cases and evidence are behind none.
  const pass = await ticket(guard, access.id);
  assert.equal((await visit(c, pass, "/projects")).json.data.length, 2);
  assert.equal((await visit(c, pass, "/cases")).code, "resource.not_found");
  assert.equal((await visit(c, pass, "/evidence")).code, "resource.not_found");
  assert.equal((await c.ask(pass, "GET", k.org.url + "/cases")).code, "auth.unauthenticated");
  assert.deepEqual(
    (await reads(c, k)).map((e) => [e.details.operation, e.details.access]),
    [["listDelegatedProjects", access.id]],
  );
  // Somebody looks at it again, and the evidence store will get a record of it.
  const entries = (await f.trail(last)).filter((e) => e.authority === asked.json.approval_id);
  assert.deepEqual(
    entries.map((e) => [e.action, e.class, e.outcome, e.code]),
    [
      ["support.access.emergency", "C", "proposed", null],
      ["support.access.emergency", "C", "denied", "own_request"],
      ["support.access.emergency", "C", "denied", "role_not_permitted"],
      ["support.access.emergency", "C", "approved", null],
    ],
  );
  const reviews = await f.beyond(
    "SELECT kind,actor_id FROM platform.reviews WHERE approval_id=$1",
    [internal("apr", asked.json.approval_id)],
  );
  assert.deepEqual(
    reviews.map((r) => r.kind),
    ["emergency_access"],
  );
  const [submission] = await f.beyond(
    "SELECT kind,submitted_at FROM platform.evidence_submissions WHERE audit_id=$1",
    [internal("pae", entries.at(-1)!.id)],
  );
  assert.deepEqual([submission!.kind, submission!.submitted_at], ["emergency_access", null]);
  // A super administrator ends it at once.
  assert.equal(
    (await chief.as("POST", `${base}/${access.id}/end`, { body: { reason } })).json.outcome,
    "executed",
  );
  assert.equal((await visit(c, pass, "/projects")).json.reason, "grant_ended");
});

test("an access of which nobody there could be told stays open as a finding", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner"),
    other = await f.colleague(["security_administrator"], "Simon Security");
  const k = await customer(c);
  // Nobody has confirmed one of the addresses of those who answer for the organization.
  const confirmed = (yes: boolean) =>
    f.beyond("UPDATE control.users SET email_verified=$2 WHERE id=ANY($1)", [
      [k.owner.id, k.guard.id],
      yes,
    ]);
  await confirmed(false);
  const asked = await guard.as("POST", emergency, {
    body: { organization_id: k.org.id, resource: "projects", minutes: 60, reason: danger },
  });
  assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
  const access = async () =>
    (await guard.as("GET", base + "?organization_id=" + k.org.id)).json.data[0];
  const { id, customer_told } = await access();
  assert.equal(customer_told.told_at, null);
  // It is open all the same: that was decided, and the entry in the customer's trail says so.
  assert.equal((await visit(c, await ticket(guard, id), "/projects")).status, 200);
  const findings = async (state = "open") =>
    (await guard.as("GET", `/admin/v1/audit/findings?state=${state}&limit=100`)).json.data.filter(
      (x: any) => x.target_id === id,
    );
  const [finding, ...more] = await findings();
  assert.deepEqual(
    [finding.kind, finding.details, more],
    ["customer_not_told", { organization_id: k.org.id, staff_id: guard.wire }, []],
  );
  const close = (who: Colleague) =>
    who.as("POST", `/admin/v1/audit/findings/${finding.id}/close`, {
      body: { note: "Called the owner and told them" },
    });
  assert.equal((await close(guard)).json.reason, "own_action");
  assert.equal((await close(other)).status, 200);
  // It is tried again after ten minutes. What somebody has closed is not reported once more.
  f.clock.pass(9 * 60);
  await f.due();
  const [first] = await f.beyond("SELECT told_tried_at FROM control.support_grants WHERE id=$1", [
    internal("sup", id),
  ]);
  f.clock.pass(61);
  await f.due();
  const [second] = await f.beyond("SELECT told_tried_at FROM control.support_grants WHERE id=$1", [
    internal("sup", id),
  ]);
  assert.equal(second!.told_tried_at - first!.told_tried_at >= 10 * minute, true);
  assert.deepEqual([(await findings()).length, (await findings("closed")).length], [0, 1]);
  // Somebody confirms the address, and hears of it once.
  await confirmed(true);
  await f.due();
  assert.deepEqual(await f.mails(k.owner.email, "access.emergency"), []);
  f.clock.pass(601);
  await f.due();
  f.clock.pass(601);
  await f.due();
  for (const who of [k.owner, k.guard])
    assert.equal((await f.mails(who.email, "access.emergency")).length, 1);
  assert.ok((await access()).customer_told.told_at);
});

test("a finding about a customer who could not be told closes once they were", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c);
  // One of the two has got so many of these within the hour that no other one is sent, and the address
  // of the other one is not confirmed.
  await f.beyond("UPDATE control.users SET email_verified=false WHERE id=$1", [k.guard.id]);
  const about = { organization_id: k.org.id, resource: "projects", minutes: 60, reason: danger };
  const template = "access.emergency",
    mailer = new Mailer(new Vault(id.mailSecrets), id.webOrigin);
  await scoped(f.db, cfg, {}, async (tx) => {
    for (let i = 0; i < 20; i++)
      await mailer.send(tx, {
        template,
        event: uuid(),
        user: k.owner.id,
        to: { email: k.owner.email },
        values: samples[template]!,
      });
  });
  const asked = await guard.as("POST", emergency, { body: about });
  assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
  const open = async () =>
    (await guard.as("GET", "/admin/v1/audit/findings?state=open&limit=100")).json.data.filter(
      (x: any) => x.details.organization_id === k.org.id,
    );
  assert.deepEqual(
    (await open()).map((x: any) => x.kind),
    ["customer_not_told"],
  );
  await f.beyond(
    "UPDATE control.mail_messages SET created_at=created_at-interval '1 hour' WHERE user_id=$1",
    [k.owner.id],
  );
  f.clock.pass(601);
  await f.due();
  assert.deepEqual(await open(), []);
  assert.equal((await f.mails(k.owner.email, template)).length, 1);
});

test("an emergency is asked for once, and by everybody for themselves", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    second = await f.colleague(["security_administrator"], "Simon Security");
  await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c);
  const body = { organization_id: k.org.id, resource: "projects", minutes: 60, reason: danger };
  const ask = (who: Colleague, more: object = {}) =>
    who.as("POST", emergency, { body: { ...body, ...more } });
  assert.equal((await ask(guard)).json.outcome, "proposed");
  const twice = await ask(guard, { reason: "The build machines still leak keys" });
  assert.deepEqual([twice.status, twice.json.reason], [409, "already_requested"]);
  assert.equal((await ask(guard, { resource: "teams" })).json.outcome, "proposed");
  // The access is for one person, so this is another one.
  assert.equal((await ask(second)).json.outcome, "proposed");
});

test("the tables ask for the approval of an emergency as well, whatever the code thinks", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c),
    { org: elsewhere } = await customer(c);
  // What was asked for, next to the rest of the approval. In minutes from now: when the customer hears.
  interface Decision {
    readonly kind?: string;
    readonly of?: string;
    readonly state?: string;
    readonly by?: string;
    readonly tenant?: string;
    readonly reason?: string;
    readonly parameters?: object;
  }
  interface Written {
    readonly project?: string;
    readonly told?: number;
    readonly because?: string;
  }
  // A decision and the access that rests on it, written as the administration writes them. Others may
  // have been decided before.
  const tried = async (
    last: Decision = {},
    before: readonly Decision[] = [],
    { project, told = 0, because }: Written = {},
  ) => {
    const db = await f.db.connect();
    const grant = uuid();
    const decide = async (decision: Decision) => {
      const a = {
        kind: "support.emergency",
        of: "C",
        state: "approved",
        by: guard.id,
        tenant: k.org.tenant,
        reason: danger,
        ...decision,
      };
      const approval = uuid(),
        decided = a.state !== "proposed";
      await db.query(
        `INSERT INTO platform.approvals (id,kind,action,class,state,parameters,parameters_digest,target_type,
 target,target_state,tenant_id,reason,requested_by,requested_role,requested_at,expires_at,decided_by,
 decided_role,decided_at,closed_at,executed_at,correlation_id)
 VALUES ($1,$2,'support.access.emergency',$3,$4,$5,sha256(''),'organization','org_x','{}',$6,$7,$8,
 'security_administrator',now(),now()+interval '1 day',$9,'platform_owner',$10,$11,$11,'req_x')`,
        [
          approval,
          a.kind,
          a.of,
          a.state,
          {
            grant_id: external("sup", grant),
            organization_id: k.org.id,
            resource: "projects",
            minutes: 60,
            ...decision.parameters,
          },
          a.tenant,
          a.reason,
          a.by,
          decided ? owner.id : null,
          decided ? new Date() : null,
          a.state === "executed" ? new Date() : null,
        ],
      );
      return approval;
    };
    await db.query("BEGIN");
    try {
      for (const decision of before) await decide(decision);
      const approval = await decide(last);
      await db.query(
        `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,resource,
 staff_id,staff_name,purpose,minutes,requested_at,lapses_at,expires_at,approval_id,project_id,tell_at,
 delay_reason)
 VALUES ($1,$2,$3,'emergency','active',CASE WHEN $7::uuid IS NULL THEN 'organization' ELSE 'project' END,
 'projects',$4,'Selma Security',$5,60,now(),now()+interval '1 hour',now()+interval '1 hour',$6,$7,
 now()+$8*interval '1 minute',$9)`,
        [
          grant,
          k.org.tenant,
          k.org.uuid,
          guard.id,
          danger,
          approval,
          project ? internal("prj", project) : null,
          told,
          because ?? null,
        ],
      );
      return "allowed";
    } catch (e) {
      return (e as { code?: string }).code;
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  };
  assert.equal(await tried(), "allowed");
  const other = await f.colleague(["security_administrator"], "Simon Security");
  for (const decision of [
    { kind: "support.end" },
    { of: "B" },
    { state: "proposed" },
    { state: "executed" },
    { by: other.id },
    { tenant: elsewhere.tenant },
    { reason: "Something else had been written down" },
    { parameters: { grant_id: external("sup") } },
    { parameters: { grant_id: undefined } },
    { parameters: { organization_id: elsewhere.id } },
    { parameters: { resource: "teams" } },
    { parameters: { minutes: 30 } },
    { parameters: { project_id: k.storefront.id } },
  ] satisfies Decision[])
    assert.equal(await tried(decision), "AF005", JSON.stringify(decision));
  // One project is not another one, and nothing that was approved for all of them is about one.
  const project = k.storefront.id,
    one = { parameters: { project_id: project } };
  assert.equal(await tried(one, [], { project }), "allowed");
  assert.equal(await tried(one, [], { project: k.payroll.id }), "AF005");
  assert.equal(await tried({}, [], { project }), "AF005");
  // The customer hears of it as late as was approved, for the reason that was approved, or earlier.
  const because = "Order of a synthetic court, file 12",
    until = new Date(Date.now() + 60 * minute).toISOString(),
    late = { parameters: { delay: { until, obligation: because } } };
  assert.equal(await tried(late, [], { told: 59, because }), "allowed");
  assert.equal(await tried(late), "allowed");
  for (const [decision, written] of [
    [{}, { told: 59, because }],
    [{}, { because }],
    [late, { told: 61, because }],
    [late, { told: 59, because: "Nobody has to know about this" }],
  ] as const)
    assert.equal(await tried(decision, [], written), "AF005", JSON.stringify(written));
  // Another request that would fit does not help. The access has to name it.
  assert.equal(await tried({ state: "proposed" }, [{}]), "AF005");
  // One that was opened for real can only end.
  const asked = await guard.as("POST", emergency, {
    body: { organization_id: k.org.id, resource: "projects", minutes: 60, reason: danger },
  });
  assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
  const opened = internal("apr", asked.json.approval_id);
  for (const state of ["requested", "declined", "withdrawn"])
    await assert.rejects(
      f.db.query("UPDATE control.support_grants SET state=$2 WHERE approval_id=$1", [
        opened,
        state,
      ]),
      { code: "23514" },
      state,
    );
});

test("an emergency opens one kind of content, for as long as was agreed and no longer", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c);
  const wanted = (more: object) =>
    guard.as("POST", emergency, {
      body: { organization_id: k.org.id, minutes: 60, reason: danger, ...more },
    });
  // Nobody asks for everything at once, for something that does not exist, or for a project of the teams.
  for (const [more, pointer] of [
    [{}, "/resource"],
    [{ resource: "cases" }, "/resource"],
    [{ resource: ["teams", "projects"] }, "/resource"],
    [{ resource: "teams", project_id: k.payroll.id }, "/project_id"],
  ] as const) {
    const r = await wanted(more);
    assert.deepEqual([r.status, r.json.errors?.[0].pointer], [422, pointer], JSON.stringify(more));
  }
  const opened = async (more: object) => {
    const asked = await wanted(more);
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    const { json } = await owner.as("GET", "/admin/v1/approvals/" + asked.json.approval_id);
    const change = json.changes.find((x: { field: string }) => x.field === "resource");
    assert.equal(change.to, (more as { resource: string }).resource, "Whoever agrees sees it");
    assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
    const { data } = (await guard.as("GET", base + "?organization_id=" + k.org.id)).json;
    return data[0].id as string;
  };
  const places = {
    organization: "/organization",
    teams: "/teams",
    projects: "/projects",
    one: "/projects/" + k.payroll.id,
    another: "/projects/" + k.storefront.id,
  };
  // Which of these addresses an access opens. Every other one says that it lies outside.
  const open = async (id: string) => {
    const pass = await ticket(guard, id);
    assert.equal((await visit(c, pass, "/access")).json.id, id);
    const found: string[] = [];
    for (const [name, path] of Object.entries(places)) {
      const r = await visit(c, pass, path);
      if (r.status === 200) found.push(name);
      else assert.deepEqual([r.code, r.json.reason], ["approval.invalid", "out_of_scope"], name);
    }
    return found;
  };
  assert.deepEqual(await open(await opened({ resource: "organization" })), ["organization"]);
  assert.deepEqual(await open(await opened({ resource: "teams" })), ["teams"]);
  assert.deepEqual(await open(await opened({ resource: "projects" })), [
    "projects",
    "one",
    "another",
  ]);
  const id = await opened({ resource: "projects", project_id: k.payroll.id });
  assert.deepEqual(await open(id), ["projects", "one"]);
  // What was refused stands in the customer's trail like what was read.
  const last = (await reads(c, k)).slice(-6).map((e) => [e.details.operation, e.outcome]);
  assert.deepEqual(last, [
    ["getDelegatedAccess", "allowed"],
    ["getDelegatedOrganization", "denied"],
    ["listDelegatedTeams", "denied"],
    ["listDelegatedProjects", "allowed"],
    ["getDelegatedProject", "allowed"],
    ["getDelegatedProject", "denied"],
  ]);
  // The kind of content cannot be changed or left out, whatever the code does.
  for (const change of ["resource='teams'", "resource=NULL"])
    await assert.rejects(
      scoped(f.db, cfg, {}, (tx) =>
        tx.query(`UPDATE control.support_grants SET ${change} WHERE id='${internal("sup", id)}'`),
      ),
      { code: "42501" },
      change,
    );
  // When its time is over it ends, with every ticket. Nobody can make it longer, and the next one takes
  // another request and another approval.
  const pass = await ticket(guard, id);
  await f.beyond(
    "UPDATE control.support_grants SET expires_at=now()-interval '1 second' WHERE id=$1",
    [internal("sup", id)],
  );
  const late = await visit(c, pass, "/projects");
  assert.deepEqual([late.code, late.json.reason], ["approval.invalid", "grant_expired"]);
  assert.equal((await issue(guard, id)).json.reason, "grant_expired");
  const changing = operations.filter((o) => o.path.startsWith("/admin/v1/support/access/{"));
  assert.deepEqual(
    changing.filter((o) => o.method !== "GET").map((o) => o.id),
    ["issueSupportTicket", "endSupportAccess"],
  );
  const next = await wanted({ resource: "projects", project_id: k.payroll.id });
  assert.equal(next.json.outcome, "proposed", "Never by itself");
});

test("no emergency without the owner's limit or without somebody who can agree", async (t) => {
  const { f, c } = await office(t);
  const k = await customer(c);
  const body = { organization_id: k.org.id, resource: "teams", minutes: 60, reason: danger };
  const guard = await f.colleague(["security_administrator"], "Selma Security");
  const none = await guard.as("POST", emergency, { body });
  assert.deepEqual(
    [none.status, none.code, none.json.reason],
    [403, "policy.denied", "owner_decision_pending"],
  );
  const g = await bureau({ decided: { emergency_access: longest } });
  t.after(() => g.close());
  await g.empty();
  // One person alone, on the first day of the platform: the one class where that is never enough.
  const alone = await g.colleague(["platform_owner", "security_administrator"], "Founder");
  const refused = await alone.as("POST", emergency, { body });
  assert.deepEqual(
    [refused.code, refused.json.reason],
    ["policy.denied", "no_independent_approver"],
  );
  assert.deepEqual((await alone.as("GET", base + "?organization_id=" + k.org.id)).json.data, []);
  const entry = (await g.trail()).filter((e) => e.actor_id === alone.wire).at(-2)!;
  assert.deepEqual(
    [entry.action, entry.outcome, entry.code],
    ["support.access.emergency", "denied", "no_independent_approver"],
  );
});

test("a law can keep the customer from hearing of it for a while, never for good", async (t) => {
  const { f, c } = await office(t, { decided: { emergency_access: longest } });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const k = await customer(c);
  const until = (days: number) => new Date(f.clock.now() + days * 86400000).toISOString();
  const obligation = "Order of a synthetic court, file 12";
  const attempt = (delay: object) =>
    guard.as("POST", emergency, {
      body: {
        organization_id: k.org.id,
        resource: "organization",
        minutes: 60,
        reason: danger,
        delay,
      },
    });
  // Without a reason, without an end, in the past or for longer than ninety days: no delay.
  for (const [delay, pointer] of [
    [{ until: until(2) }, "/delay/obligation"],
    [{ obligation }, "/delay/until"],
    [{ until: until(-1), obligation }, "/delay/until"],
    [{ until: until(91), obligation }, "/delay/until"],
    [{ until: "2026-12-31T23:59:60Z", obligation }, "/delay/until"],
    [{ until: until(2), obligation: "Because" }, "/delay/obligation"],
  ] as const) {
    const r = await attempt(delay);
    assert.deepEqual([r.status, r.json.errors?.[0].pointer], [422, pointer], JSON.stringify(delay));
  }
  const asked = await attempt({ until: until(2), obligation });
  const shown = await owner.as("GET", "/admin/v1/approvals/" + asked.json.approval_id);
  assert.ok(
    shown.json.changes.some(
      (x: { field: string; to: string }) =>
        x.field === "customer_told" && x.to.includes(obligation),
    ),
    "Whoever agrees sees that the customer will not hear of it",
  );
  assert.equal((await approve(owner, asked.json.approval_id)).json.state, "executed");
  const [access] = (await guard.as("GET", base + "?organization_id=" + k.org.id)).json.data;
  assert.deepEqual(
    [access.customer_told.told_at, access.customer_told.delay_reason],
    [null, obligation],
  );
  const kinds = (
    await f.beyond("SELECT kind FROM platform.reviews WHERE approval_id=$1 ORDER BY kind", [
      internal("apr", asked.json.approval_id),
    ])
  ).map((r) => r.kind);
  assert.deepEqual(kinds, ["emergency_access", "legal_delay"]);
  // Until then nothing on the customer's side gives it away: no message, no entry and no gap.
  const pass = await ticket(guard, access.id);
  assert.equal((await visit(c, pass, "/organization")).status, 200);
  await f.due();
  const list = k.org.url + "/support-access";
  assert.deepEqual((await k.owner.as("GET", list)).json, {
    data: [],
    page: { has_more: false, next_cursor: null },
  });
  assert.equal((await decide(k.owner, k, access.id, "revoke")).code, "resource.not_found");
  assert.deepEqual(await reads(c, k), []);
  assert.deepEqual(await f.mails(k.owner.email, "access.emergency"), []);
  const [read] = await kept(f, access.id);
  assert.deepEqual([read!.operation, read!.copied_at], ["getDelegatedOrganization", null]);
  const waits = await f.beyond(
    "SELECT action,available_at FROM platform.trail_records WHERE target=$1",
    [access.id],
  );
  assert.deepEqual(
    waits.map((r) => [r.action, r.available_at.toISOString()]),
    [["support.emergency_access", access.customer_told.planned_at]],
  );
  // It ends before they know. They hear of both together, with the real end.
  await guard.as("POST", `${base}/${access.id}/end`, { body: { reason } });
  assert.deepEqual(await f.mails(k.owner.email, "access.privileged"), []);
  f.clock.pass(2 * 86400 + 60);
  await f.due();
  await f.due();
  const mails = await f.mails(k.owner.email, "access.emergency");
  assert.equal(mails.length, 1);
  const over = (await guard.as("GET", `${base}/${access.id}`)).json;
  assert.equal(mails[0]!.values.ends_at, over.ended_at);
  assert.ok(over.customer_told.told_at);
  assert.deepEqual(await f.mails(k.owner.email, "access.privileged"), []);
  // The customer API has the database's clock, so the test moves the date instead.
  await f.beyond(
    `UPDATE control.support_grants SET tell_at=now()-interval '1 second' WHERE id=$1`,
    [internal("sup", access.id)],
  );
  const [known] = (await k.owner.as("GET", list)).json.data;
  assert.deepEqual([known.id, known.state, known.ended_by], [access.id, "ended", "staff"]);
});
