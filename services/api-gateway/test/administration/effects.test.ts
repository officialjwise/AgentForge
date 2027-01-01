// What the platform's settings and notices do to customers. The administration writes them, and the
// customer API follows with the next request, without a restart and without hearing of it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { unsafe, type Operation } from "../../src/api/operation";
import { delegatedOperations, operations } from "../../src/app.module";
import { external, internal } from "../../src/common/ids";
import type { PublishedKey } from "../../src/settings/platform";
import { account, issuer } from "../issuer";
import { Browser } from "../integration/browser";
import { parties, setup } from "../integration/setup";
import { requested, send, world } from "../integration/world";
import { bureau, type Bureau } from "./staff";
const reason = "Agreed with the people on duty today";
async function office(t: TestContext, options: Parameters<typeof setup>[0] = {}) {
  const f = await bureau();
  const c = await setup(options);
  await f.reset();
  t.after(async () => {
    await f.reset();
    await Promise.all([f.close(), c.close()]);
  });
  return { f, c, set: await decided(f) };
}
// Changes a setting the way the platform does: whoever may, alone or together.
async function decided(f: Bureau) {
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner"),
    chief = await f.colleague(["super_administrator"], "Sam Super"),
    infra = await f.colleague(["infrastructure_administrator"], "Ines Infra");
  return async (key: PublishedKey, value: unknown) => {
    const url = "/admin/v1/configuration/" + key;
    const { revision } = (await guard.as("GET", url)).json;
    const by = key.startsWith("customer.") ? guard : key.startsWith("maintenance.") ? infra : chief;
    const r = await by.as("POST", url + "/change", { body: { value, reason }, revision });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    if (r.json.outcome === "executed") return;
    const approver = key.startsWith("customer.") ? owner : guard;
    const agreed = await approver.as("POST", `/admin/v1/approvals/${r.json.approval_id}/approve`, {
      body: {},
    });
    assert.equal(agreed.json.state, "executed", JSON.stringify(agreed.json));
  };
}

test("a pause stops every change and leaves every way out open", async (t) => {
  const { c, set } = await office(t);
  const w = await world(c);
  const everything: readonly Operation[] = [...operations, ...delegatedOperations];
  const changes = everything.filter((op) => unsafe(op.method));
  const open = changes.filter((op) => op.always);
  // Whoever adds an operation that works during a pause has to say so here as well.
  assert.deepEqual(open.map((op) => op.id).sort(), [
    "declineSupportAccess",
    "disableServiceIdentity",
    "endMySession",
    "endOtherSessions",
    "lookupInvitation",
    "receiveLogout",
    "refuseStep",
    "revokeSupportAccess",
    "signOut",
    "withdrawApproval",
  ]);
  await set("maintenance.customer_changes", true);
  const page = await w.member.as("GET", "/api/v1/notices");
  assert.equal(page.json.changes_paused, true);
  const before = (await c.trail(w)).length;
  for (const op of changes.filter((op) => !op.always)) {
    const r = await send(op, w.owner.as, w.at(op));
    assert.deepEqual(
      [r.status, r.code, r.json.reason, r.json.retryable, r.headers["retry-after"]],
      [503, "service.unavailable", "maintenance", true, "60"],
      op.id,
    );
  }
  assert.equal((await c.trail(w)).length, before, "Nothing happened");
  // Without signing in, nobody learns of the pause: a stranger is a stranger first.
  assert.equal(
    (await c.ask(undefined, "POST", "/api/v1/orgs", { body: {} })).code,
    "auth.unauthenticated",
  );
  for (const op of everything.filter((op) => !unsafe(op.method) && op.access !== "public")) {
    const r = await send(op, w.owner.as, { ...w.at(op), evidence_id: external("evd") });
    assert.notEqual(r.json?.reason, "maintenance", op.id);
  }
  // The ways out. Each of them does what it always does.
  const { url } = w;
  const off = await w.owner.as(
    "POST",
    `${url}/service-identities/${w.ids.service_identity_id}/disable`,
  );
  assert.equal(off.json.status, "disabled", JSON.stringify(off.json));
  const no = await w.owner.as("POST", `${url}/support-access/${w.ids.grant_id}/decline`, {});
  assert.equal(no.json.state, "declined");
  assert.equal((await w.owner.as("DELETE", "/api/v1/me/sessions/" + w.ids.session_id)).status, 204);
  assert.equal((await w.owner.as("POST", "/api/v1/me/sessions/revoke-others", {})).status, 204);
  // Nobody can agree to a step meanwhile, and everybody can still stop one.
  const second = await requested(
    c,
    { ...w, project: internal("prj", w.ids.project_id!)! },
    w.member,
  );
  const [owner, member] = [await c.signedIn(w.owner), await c.signedIn(w.member)];
  const refusal = { body: { request_hash: w.request_hash, reason: "Not during the pause" } };
  const stopped = [
    await owner.as("POST", `${url}/approvals/${w.ids.approval_id}/refuse`, refusal),
    await member.as("POST", `${url}/approvals/${second.id}/withdraw`),
  ];
  assert.deepEqual(
    stopped.map(({ status, json }) => [status, json.status]),
    [
      [200, "refused"],
      [200, "withdrawn"],
    ],
  );
  // The same key, once the pause is over: it was never used up.
  const key = randomUUID();
  const body = { name: "Aurora " + key.slice(0, 8), slug: "p-" + key };
  const again = () => w.owner.as("POST", url + "/projects", { body, key });
  assert.equal((await again()).status, 503);
  await set("maintenance.customer_changes", false);
  assert.equal((await again()).status, 201);
  assert.equal((await w.member.as("GET", "/api/v1/notices")).json.changes_paused, false);
});

test("a feature that is switched off is not offered any more, and what exists goes on", async (t) => {
  const { c, set } = await office(t);
  const ama = await c.person("Ama Mensah"),
    kofi = await c.person("Kofi Boateng");
  const home = "/api/v1/me/personal-workspace";
  const mine = await ama.as("PUT", home);
  assert.equal(mine.status, 200, JSON.stringify(mine.json));
  const org = await c.organization(ama);
  await set("feature.personal_workspaces", false);
  await set("feature.organization_creation", false);
  const body = () => ({ name: "Harbor Systems", slug: "org-" + randomUUID() });
  for (const r of [
    await kofi.as("PUT", home),
    await ama.as("POST", "/api/v1/orgs", { body: body() }),
  ])
    assert.deepEqual([r.status, r.code, r.json.reason], [403, "policy.denied", "feature_off"]);
  // Whoever has one keeps it and can work in it.
  assert.equal((await ama.as("PUT", home)).json.id, mine.json.id);
  assert.equal(
    (await ama.as("POST", org.url + "/projects", { body: { name: "Atlas", slug: "atlas" } }))
      .status,
    201,
  );
  await set("feature.personal_workspaces", true);
  await set("feature.organization_creation", true);
  assert.equal((await kofi.as("PUT", home)).status, 200);
  assert.equal((await ama.as("POST", "/api/v1/orgs", { body: body() })).status, 201);
});

test("no organization can be looser than the platform is now", async (t) => {
  const { c, set } = await office(t);
  const ama = await c.person("Ama Mensah");
  const org = await c.organization(ama);
  const url = org.url + "/settings/";
  const shown = async (key: string) =>
    (await ama.as("GET", org.url + "/settings")).json.data.find(
      (s: { key: string }) => s.key === key,
    );
  const choose = (key: string, value: unknown, revision: number) =>
    ama.as("PUT", url + key, { body: { value }, revision });
  // The organization has chosen a rule of its own, and then the platform gets stricter than that.
  assert.equal((await choose("invitation.expiry", 5, 1)).json.value, 5);
  await set("customer.invitation.expiry", 3);
  const view = await shown("invitation.expiry");
  assert.deepEqual(
    [view.value, view.max, view.default_value, view.source, view.revision],
    [3, 3, 3, "default", 2],
  );
  const loose = await choose("invitation.expiry", 4, 2);
  assert.deepEqual([loose.code, loose.json.reason], ["policy.denied", "exceeds_restriction"]);
  assert.equal((await choose("invitation.expiry", 2, 2)).json.source, "organization");
  const days = async () => {
    const r = await ama.as("POST", org.url + "/invitations", {
      body: { email: randomUUID() + "@example.test", role: "member" },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return Math.round((Date.parse(r.json.expires_at) - Date.now()) / 86400000);
  };
  assert.equal(await days(), 2);
  assert.equal((await choose("invitation.expiry", null, 3)).json.value, 3);
  assert.equal(await days(), 3);
  // The platform goes back to its first rule. What the organization chose earlier counts again.
  assert.equal((await choose("invitation.expiry", 1, 4)).json.value, 1);
  await set("customer.invitation.expiry", 7);
  assert.deepEqual([(await shown("invitation.expiry")).max, await days()], [7, 1]);
  // The age of a second factor, on the way to something sensitive.
  const ago = (minutes: number) =>
    ama.session({ mfaAt: Math.floor(Date.now() / 1000) - minutes * 60 });
  const act = (as: ReturnType<typeof ago>) =>
    as("PUT", url + "auth.session.idle_timeout", {
      body: { value: 20 },
      revision: 1,
    });
  await set("customer.auth.step_up.max_age", 4);
  const stale = await act(ago(6));
  assert.equal(stale.code, "auth.step_up_required");
  assert.match(String(stale.headers["www-authenticate"]), /max_age="240"/);
  assert.equal((await act(ago(3))).status, 200);
});

test("what the platform does to an account counts before the provider has heard of it", async (t) => {
  const idp = await issuer(parties);
  const { f, c } = await office(t, { issuer: idp });
  const guard = await f.colleague(["security_administrator"], "Selma Security"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const who = account({ name: "Ama Mensah" }),
    here = new Browser(c, idp);
  const { page } = await here.signIn(who);
  const url = "/admin/v1/users/" + page.json.user.id;
  const does = (what: string) => guard.as("POST", url + what, { body: { reason } });
  // Signed in at the provider, on a command line and in a browser that the customer API has never seen.
  const elsewhere = async () => {
    const session = idp.session(who, { second: true });
    return { session, token: await idp.access(session, "forge-cli") };
  };
  type Elsewhere = Awaited<ReturnType<typeof elsewhere>>;
  const ask = ({ token }: Elsewhere) => c.ask(token, "GET", "/api/v1/auth/session");
  const refused = async (e: Elsewhere, what: string) => {
    assert.equal((await ask(e)).code, "auth.session_revoked", what);
    const b = new Browser(c, idp);
    const start = await b.ask("GET", "/api/v1/auth/login");
    const back = await b.ask("GET", idp.visit(String(start.headers.location), e.session).url);
    const to = new URL(String(back.headers.location));
    assert.equal(to.searchParams.get("prompt"), "login", what);
    assert.equal(b.session, undefined, what);
  };
  const before = await elsewhere();
  assert.equal((await does("/sessions/revoke")).json.outcome, "executed");
  assert.equal((await here.ask("GET", "/api/v1/auth/session")).code, "auth.session_revoked");
  await refused(before, "ended");
  assert.equal((await does("/disable")).json.outcome, "executed");
  const during = await elsewhere();
  for (const e of [before, during])
    assert.equal((await ask(e)).json.reason, "account_disabled", "disabled");
  const asked = await does("/reinstate");
  assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
  const agreed = await owner.as("POST", `/admin/v1/approvals/${asked.json.approval_id}/approve`, {
    body: {},
  });
  // The rest happens at the provider, which has not been told about any of this.
  assert.equal(agreed.json.state, "approved", JSON.stringify(agreed.json));
  const { rows } = await f.root.query(
    "SELECT kind,state FROM platform.provider_jobs WHERE subject_id=$1 ORDER BY id",
    [internal("usr", page.json.user.id)],
  );
  assert.deepEqual(rows, [
    { kind: "end_sessions", state: "queued" },
    { kind: "disable", state: "queued" },
    { kind: "enable", state: "queued" },
  ]);
  await refused(before, "enabled again, from before");
  await refused(during, "enabled again, from while it was disabled");
  // Whoever proves again who they are gets in, on both ways.
  idp.clock.pass(2);
  assert.equal((await ask(await elsewhere())).status, 200);
  assert.equal((await new Browser(c, idp).signIn(who)).page.status, 200);
});

test("the platform's limits hold for sessions, also for people without an organization", async (t) => {
  const idp = await issuer(parties);
  const { c, set } = await office(t, { issuer: idp });
  await set("customer.auth.session.idle_timeout", 6);
  await set("customer.auth.session.absolute_lifetime", 2);
  const b = new Browser(c, idp);
  const { page } = await b.signIn(account());
  assert.equal(page.json.idle_timeout_seconds, 360);
  assert.equal(
    Date.parse(page.json.expires_at) - Date.parse(page.json.signed_in_at),
    2 * 3600 * 1000,
  );
  const user = internal("usr", page.json.user.id);
  await c.beyond(
    "UPDATE control.web_sessions SET last_used_at=now()-interval '7 minutes' WHERE user_id=$1",
    [user],
  );
  assert.equal((await b.ask("GET", "/api/v1/auth/session")).status, 401);
});

test("everybody who is signed in finds what the platform has to say", async (t) => {
  const { f, c } = await office(t);
  const chief = await f.colleague(["super_administrator"], "Sam Super");
  const ama = await c.person("Ama Mensah");
  await f.root.query("UPDATE control.notices SET withdrawn_at=now() WHERE withdrawn_at IS NULL");
  const list = async () => (await ama.as("GET", "/api/v1/notices")).json.notices;
  assert.deepEqual(await list(), []);
  const publish = async (more: object) => {
    const r = await chief.as("POST", "/admin/v1/notices", {
      body: {
        kind: "announcement",
        title: "New address for support",
        message: "Support has a new address. The old one works until spring.",
        reason,
        ...more,
      },
    });
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
    return r.json.target.id as string;
  };
  const day = 86400000;
  const id = await publish({});
  const later = await publish({
    kind: "maintenance",
    title: "Work on the database",
    starts_at: new Date(Date.now() + day).toISOString(),
    ends_at: new Date(Date.now() + 2 * day).toISOString(),
  });
  const [notice, ...more] = await list();
  assert.deepEqual(more, []);
  assert.deepEqual([notice.id, notice.kind, notice.ends_at], [id, "announcement", null]);
  await f.beyond("UPDATE control.notices SET starts_at=now()-interval '1 hour' WHERE id=$1", [
    internal("ntc", later),
  ]);
  assert.deepEqual(
    (await list()).map((n: { id: string }) => n.id),
    [id, later],
  );
  await f.beyond(
    `UPDATE control.notices SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 second'
 WHERE id=$1`,
    [internal("ntc", later)],
  );
  const gone = await chief.as("POST", `/admin/v1/notices/${id}/withdraw`, { body: { reason } });
  assert.equal(gone.json.outcome, "executed", JSON.stringify(gone.json));
  assert.deepEqual(await list(), []);
  assert.equal((await c.ask(undefined, "GET", "/api/v1/notices")).code, "auth.unauthenticated");
  assert.equal((await c.ask(external("usr"), "GET", "/api/v1/notices")).status, 401);
});
