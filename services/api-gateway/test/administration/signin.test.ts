// Staff sign in at their own provider, in their own process, with a passkey. Nothing that opens the
// customer API opens the administration, and nothing opens the other way round.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { operations as administration } from "../../src/admin/app.module";
import { operations as customers } from "../../src/app.module";
import type { Role } from "../../src/admin/authz/engine";
import type { Operation } from "../../src/api/operation";
import { internal } from "../../src/common/ids";
import { account, issuer, type Account, type Session } from "../issuer";
import type { Answer } from "../integration/asking";
import { Browser } from "../integration/browser";
import { parties as customerParties, setup, type Setup } from "../integration/setup";
import { Console, cookie } from "./console";
import { bureau, id, parties, type Bureau } from "./staff";

test("staff sign in", async (t) => {
  const idp = await issuer(parties);
  const f = await bureau({ issuer: idp });
  t.after(f.close);
  const { clock } = f;
  // Whom other tests appointed without a ceremony would make a first sign-in end the acting alone.
  await f.empty();

  await t.test("with a passkey, and arrive with no right at all", async () => {
    const before = await f.last();
    const b = new Console(f, idp),
      esi = account({ name: "Esi Boateng" });
    const { asked, to, page } = await b.signIn(esi);
    assert.equal(asked.get("acr_values"), "phr");
    assert.equal(to, id.webOrigin + "/overview");
    assert.deepEqual([...b.jar.keys()], [cookie]);
    assert.equal(page.status, 200);
    assert.equal(page.json.acr, "phr");
    assert.equal(page.json.staff.email, esi.email);
    assert.equal(page.json.step_up.acr, "phr");
    assert.equal(page.json.step_up.window_seconds, 300);
    assert.equal(page.json.idle_timeout_seconds, 900);
    // Eight hours after the sign-in at the latest.
    assert.equal(Date.parse(page.json.expires_at) - Date.parse(page.json.signed_in_at), 28800000);
    const me = await b.ask("GET", "/admin/v1/me");
    assert.deepEqual([me.json.roles, me.json.abilities], [[], []]);
    assert.equal(me.json.id, page.json.staff.id);
    const [person] = await f.beyond(
      "SELECT id,first_signed_in_at,last_signed_in_at FROM platform.users WHERE subject=$1",
      [esi.sub],
    );
    assert.ok(person!.first_signed_in_at);
    // A new member of staff belongs to no organization, and is no customer either.
    const { rows } = await f.root.query(
      `SELECT (SELECT count(*)::int FROM control.role_grants WHERE principal_id=$1) AS memberships,
 (SELECT count(*)::int FROM control.users WHERE id=$1 OR subject=$2) AS accounts`,
      [person!.id, esi.sub],
    );
    assert.deepEqual(rows[0], { memberships: 0, accounts: 0 });
    const entries = await f.trail(before);
    assert.deepEqual(
      entries.map((e) => [e.action, e.actor_id, e.outcome]),
      [
        ["staff.account_seen", page.json.staff.id, "allowed"],
        ["session.started", page.json.staff.id, "allowed"],
      ],
    );
    assert.match(entries[1]!.session_ref!, /^[\w-]{20,}$/);
  });
  await t.test("not with less than a passkey, whatever the provider lets through", async () => {
    // A password alone, and one with an authenticator app. Nobody is sent back for a second round, in
    // which they could add a passkey: the first one comes from a link that somebody approved.
    for (const second of [false, true]) {
      const b = new Console(f, idp),
        kofi = account();
      const { page, to } = await b.signIn(kofi, { second, less: true });
      assert.equal(page.status, 401);
      assert.equal(to, id.webOrigin + "/auth/sign-in?error=failed&return=%2Foverview");
      assert.equal(b.jar.size, 0);
      const { rows } = await f.root.query("SELECT 1 FROM platform.users WHERE subject=$1", [
        kofi.sub,
      ]);
      assert.equal(rows.length, 0);
    }
  });
  await t.test("a tab that waited while another one finished the same sign-in", async () => {
    const b = new Console(f, idp);
    const { url } = await b.signIn(account());
    const held = b.jar.get(cookie);
    const late = await b.ask("GET", url);
    assert.deepEqual([late.status, late.headers.location], [302, id.webOrigin + "/"]);
    assert.equal(b.jar.get(cookie), held);
    const other = await new Console(f, idp).ask("GET", url);
    assert.equal(other.headers.location, id.webOrigin + "/auth/sign-in?error=expired");
  });
  await t.test("a token in the header is no way in, not even a genuine one", async () => {
    const session = idp.session(account(), { second: true });
    session.resistant = true;
    for (const token of [await idp.access(session), await idp.program("forge-admin-console")]) {
      const r = await f.ask(token, "GET", "/admin/v1/me");
      assert.deepEqual([r.status, r.code], [401, "auth.unauthenticated"]);
    }
  });
  await t.test("only the console can change something", async () => {
    const b = new Console(f, idp);
    await b.signIn(account());
    const url = "/admin/v1/sessions/current/revoke";
    for (const headers of [
      { "x-csrf-token": "guess" },
      { origin: "https://elsewhere.example" },
      // The customers' web application is another origin.
      { origin: "http://localhost:3200" },
    ]) {
      const r = await b.copy().ask("POST", url, { headers });
      assert.deepEqual([r.status, r.code], [403, "auth.csrf_invalid"]);
    }
    const left = await b.ask("POST", url);
    // The provider confirmed the end, so there is no address to open.
    assert.deepEqual([left.status, left.json], [200, { end_session_url: null }]);
    assert.equal(b.jar.size, 0);
  });
  await t.test("signing out while the provider is away", async () => {
    const b = new Console(f, idp);
    await b.signIn(account());
    const used = b.copy();
    idp.state.down = true;
    const left = await b
      .ask("POST", "/admin/v1/sessions/current/revoke")
      .finally(() => (idp.state.down = false));
    assert.equal(left.status, 200);
    const next = new URL(left.json.end_session_url);
    assert.equal(next.origin, new URL(idp.url).origin);
    assert.equal(
      next.searchParams.get("post_logout_redirect_uri"),
      id.webOrigin + "/auth/signed-out",
    );
    assert.equal((await used.ask("GET", "/admin/v1/me")).status, 401);
  });
  await t.test("the provider says that a session is over", async () => {
    const b = new Console(f, idp);
    const { session } = await b.signIn(account());
    const send = (token: string) =>
      f.app.inject({
        method: "POST",
        url: "/admin/v1/auth/backchannel-logout",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ logout_token: token }).toString(),
      });
    assert.equal((await send("nonsense")).statusCode, 400);
    assert.equal((await send(await idp.notice({ sid: session.sid }))).statusCode, 200);
    const r = await b.ask("GET", "/admin/v1/me");
    assert.deepEqual([r.status, r.code], [401, "auth.session_revoked"]);
  });
  await t.test("where else somebody is signed in, and ending it", async () => {
    const esi = account(),
      here = new Console(f, idp),
      there = new Console(f, idp);
    await here.signIn(esi);
    await there.signIn(esi);
    const url = "/admin/v1/me/sessions";
    const { json } = await here.ask("GET", url);
    assert.equal(json.data.length, 2);
    const other = json.data.find((s: { current: boolean }) => !s.current),
      own = json.data.find((s: { current: boolean }) => s.current);
    const refused = await here.ask("DELETE", url + "/" + own.id);
    assert.deepEqual([refused.status, refused.json.reason], [409, "current_session"]);
    assert.equal((await here.ask("DELETE", url + "/" + other.id)).status, 204);
    assert.equal((await here.ask("DELETE", url + "/" + other.id)).status, 404);
    assert.equal((await there.ask("GET", "/admin/v1/me")).code, "auth.session_revoked");
    // Somebody else's session does not exist for them.
    const stranger = new Console(f, idp);
    await stranger.signIn(account());
    assert.equal((await stranger.ask("DELETE", url + "/" + own.id)).status, 404);
  });
  await t.test("the list follows the limits of this moment", async () => {
    const ama = account(),
      here = new Console(f, idp),
      there = new Console(f, idp);
    await here.signIn(ama);
    await there.signIn(ama);
    const listed = async () =>
      (await here.ask("GET", "/admin/v1/me/sessions")).json.data as {
        id: string;
        current: boolean;
      }[];
    const former = await listed();
    const other = internal("ses", former.find((s) => !s.current)!.id),
      own = internal("ses", former.find((s) => s.current)!.id);
    const chief = await f.colleague();
    const lower = (key: string, value: number) =>
      f.beyond(
        `INSERT INTO platform.setting_revisions (key,revision,value,action,changed_by,reason,changed_at)
 VALUES ($1,2,to_jsonb($2::int),'policy.tighten',$3,'A stricter limit for a test',now())`,
        [key, value, chief.id],
      );
    // Ten minutes without a request are fine until the limit is five.
    await f.beyond(
      "UPDATE platform.auth_sessions SET last_seen_at=now()-interval '10 minutes' WHERE id=$1",
      [other],
    );
    await f.beyond(
      "UPDATE platform.web_sessions SET last_used_at=now()-interval '10 minutes' WHERE session_id=$1",
      [other],
    );
    assert.equal((await listed()).length, 2);
    await lower("staff.auth.session_idle", 5);
    assert.deepEqual(
      (await listed()).map((s) => s.current),
      [true],
    );
    assert.equal((await there.ask("GET", "/admin/v1/me")).status, 401);
    // The longest time begins anew when somebody proves who they are, so this one still counts.
    await lower("staff.auth.session_absolute", 2);
    await f.beyond(
      "UPDATE platform.auth_sessions SET first_seen_at=now()-interval '3 hours' WHERE id=$1",
      [own],
    );
    assert.equal((await here.ask("GET", "/admin/v1/me")).status, 200);
    assert.equal((await listed()).length, 1);
    await f.reset();
  });
  await t.test("a quarter of an hour without a request, and eight hours in all", async () => {
    const b = new Console(f, idp);
    const { session } = await b.signIn(account());
    const [web] = await f.beyond(
      `UPDATE platform.web_sessions SET last_used_at=now()-interval '901 seconds'
 WHERE session_id=(SELECT id FROM platform.auth_sessions ORDER BY first_seen_at DESC LIMIT 1)
 RETURNING id`,
    );
    assert.ok(web);
    assert.equal((await b.ask("GET", "/admin/v1/me")).status, 401);
    const late = new Console(f, idp);
    await late.signIn(session.account);
    await f.beyond(
      `UPDATE platform.web_sessions SET auth_time=now()-interval '8 hours 1 second',
 last_used_at=now()-interval '61 seconds' WHERE ended_at IS NULL AND session_id=
 (SELECT id FROM platform.auth_sessions ORDER BY first_seen_at DESC LIMIT 1) RETURNING id`,
    );
    assert.equal((await late.ask("GET", "/admin/v1/me")).status, 401);
  });
  await t.test("suspended staff are out at the next request", async () => {
    const b = new Console(f, idp),
      kwame = account();
    const { page } = await b.signIn(kwame);
    assert.equal(page.status, 200);
    await f.beyond("UPDATE platform.users SET status='disabled' WHERE subject=$1 RETURNING id", [
      kwame.sub,
    ]);
    const r = await b.ask("GET", "/admin/v1/me");
    assert.deepEqual([r.status, r.json.reason], [401, "account_disabled"]);
    const { to } = await new Console(f, idp).signIn(kwame);
    assert.match(to, /\/auth\/sign-in\?error=account_disabled&/);
  });
  await t.test(
    "what began before counts for nothing, also a session that nobody here knows",
    async () => {
      const staff = (sub: string) =>
        f.beyond("SELECT id FROM platform.users WHERE subject=$1", [sub]).then((r) => r[0]!.id);
      const acting = async (role: Role) => {
        const b = new Console(f, idp),
          who = account();
        await b.signIn(who);
        await f.appoint(await staff(who.sub), role);
        return b;
      };
      const guard = await acting("security_administrator"),
        chief = await acting("super_administrator"),
        owner = await acting("platform_owner");
      const lost = account(),
        here = new Console(f, idp);
      const { page } = await here.signIn(lost);
      const url = "/admin/v1/staff/" + page.json.staff.id,
        body = { reason: "A laptop was lost on the way home" };
      // Signed in at the provider with another program. The administration has never heard of it.
      const elsewhere = () => {
        const s = idp.session(lost, { second: true });
        s.resistant = true;
        return s;
      };
      const refused = async (s: Session, what: string) => {
        const b = new Console(f, idp);
        const { to } = await b.signIn(s, { less: true });
        assert.equal(new URL(to).searchParams.get("prompt"), "login", what);
        assert.equal(b.jar.has(cookie), false, what);
      };
      const before = elsewhere();
      const ended = await guard.ask("POST", url + "/sessions/revoke", { body });
      assert.equal(ended.json.outcome, "executed", JSON.stringify(ended.json));
      assert.equal((await here.ask("GET", "/admin/v1/me")).code, "auth.session_revoked");
      // The provider has not been told, and lets the browser through without a question.
      await refused(before, "ended");
      // Suspended and reinstated while the provider cannot be reached: it never hears of either.
      const suspended = await guard.ask("POST", url + "/suspend", { body });
      assert.equal(suspended.json.outcome, "executed", JSON.stringify(suspended.json));
      const meanwhile = elsewhere();
      const { to } = await new Console(f, idp).signIn(meanwhile, { less: true });
      assert.match(to, /error=account_disabled/);
      const asked = await chief.ask("POST", url + "/reinstate", { body });
      assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
      const agreed = await owner.ask(
        "POST",
        `/admin/v1/approvals/${asked.json.approval_id}/approve`,
        {
          body: {},
        },
      );
      assert.equal(agreed.status, 200, JSON.stringify(agreed.json));
      await refused(before, "reinstated, from before the suspension");
      await refused(meanwhile, "reinstated, from during the suspension");
      const { rows } = await f.root.query(
        `SELECT kind,state FROM platform.provider_jobs WHERE subject_id=$1 AND kind<>'read_factors'
 ORDER BY id`,
        [await staff(lost.sub)],
      );
      assert.deepEqual(rows, [
        { kind: "end_sessions", state: "queued" },
        { kind: "disable", state: "queued" },
        { kind: "enable", state: "queued" },
      ]);
      // Whoever proves again who they are gets in.
      clock.pass(2);
      const again = new Console(f, idp);
      assert.equal((await again.signIn(lost)).to, id.webOrigin + "/overview");
      assert.equal((await again.ask("GET", "/admin/v1/me")).status, 200);
      await f.empty();
    },
  );
  await t.test("nobody signs in between a reset and the work at the provider", async () => {
    const acting = async (role: Role) => {
      const b = new Console(f, idp),
        { page } = await b.signIn(account());
      await f.appoint(internal("stf", page.json.staff.id)!, role);
      return b;
    };
    const chief = await acting("super_administrator"),
      owner = await acting("platform_owner");
    const esi = account(),
      { page } = await new Console(f, idp).signIn(esi);
    const url = `/admin/v1/staff/${page.json.staff.id}/authenticators/reset`;
    const body = { reason: "Their passkey is in the hands of somebody else" };
    const asked = await chief.ask("POST", url, { body });
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    // Asking for it changes nothing yet.
    clock.pass(2);
    assert.equal((await new Console(f, idp).signIn(esi)).page.status, 200);
    const approve = `/admin/v1/approvals/${asked.json.approval_id}/approve`;
    assert.equal((await owner.ask("POST", approve, { body: {} })).status, 200);
    clock.pass(2);
    const meanwhile = new Console(f, idp);
    const { to } = await meanwhile.signIn(esi);
    assert.match(to, /\/auth\/sign-in\?error=failed&/);
    assert.equal(meanwhile.jar.has(cookie), false);
    const person = internal("stf", page.json.staff.id);
    const { rows } = await f.root.query(
      "SELECT 1 FROM platform.auth_sessions WHERE user_id=$1 AND revoked_at IS NULL",
      [person],
    );
    assert.equal(rows.length, 0);
    // The relay has done it.
    await f.beyond(
      `UPDATE platform.provider_jobs SET state='done',finished_at=now()
 WHERE subject_id=$1 AND kind='reset_factors' AND state='queued'`,
      [person],
    );
    assert.equal((await new Console(f, idp).signIn(esi)).page.status, 200);
    await f.empty();
  });
  await t.test("a role that has run out is gone, and nothing had to be done for it", async () => {
    const b = new Console(f, idp),
      ada = account();
    await b.signIn(ada);
    const [person] = await f.beyond("SELECT id FROM platform.users WHERE subject=$1", [ada.sub]);
    await f.appoint(person!.id, "customer_support_agent", new Date(clock.now() + 60000));
    const me = () => b.ask("GET", "/admin/v1/me").then((r) => r.json);
    const { roles, abilities } = await me();
    assert.deepEqual(
      roles.map((r: { role: string }) => r.role),
      ["customer_support_agent"],
    );
    assert.ok(abilities.some((a: { action: string }) => a.action === "support.access.request"));
    clock.pass(59);
    assert.equal((await me()).roles.length, 1);
    clock.pass(2);
    assert.deepEqual((await me()).roles, []);
  });
  await t.test("the former address hears that another one took its place", async () => {
    const who = account({ name: "Adwoa Nkansah" }),
      b = new Console(f, idp),
      former = who.email;
    const { page, session } = await b.signIn(who);
    const from = await f.last();
    const told = () => f.mails(former, "staff.address_changed");
    // A new name alone is no reason to write, and neither is the same address in capitals.
    Object.assign(who, { name: "Adwoa Mensah", email: former.toUpperCase() });
    clock.pass(2);
    await b.signIn(session);
    assert.deepEqual(await told(), []);
    who.email = randomUUID() + "@staff.example.test";
    clock.pass(2);
    const { page: next } = await b.signIn(session);
    assert.deepEqual([next.json.staff.id, next.json.staff.email], [page.json.staff.id, who.email]);
    const [message, ...more] = await told();
    assert.deepEqual([message!.to.name, more], ["Adwoa Mensah", []]);
    assert.deepEqual(await f.mails(who.email, "staff.address_changed"), []);
    const entries = (await f.trail(from)).filter((e) => e.action === "staff.address_changed");
    assert.deepEqual(
      entries.map((e) => [e.actor_id, e.target_id, e.details]),
      [[page.json.staff.id, page.json.staff.id, {}]],
    );
  });
});

// Every operation of one API, asked with everything that opens the other.
async function strangers(
  operations: readonly Operation[],
  ask: (method: string, url: string, headers: Record<string, string>) => Promise<Answer>,
  keys: readonly Record<string, string>[],
) {
  const guarded = operations.filter((o) => o.access !== "public");
  assert.ok(guarded.length > 0);
  for (const o of guarded)
    for (const headers of keys) {
      const url = o.path.replace(/\{\w+\}/g, "x");
      const r = await ask(o.method, url, headers);
      assert.equal(r.status, 401, `${o.id} answered ${r.status} ${r.code}`);
    }
  return guarded.length;
}
test("the two APIs refuse each other's credentials", async (t) => {
  const staffIdp = await issuer(parties),
    customerIdp = await issuer(customerParties);
  const f = await bureau({ issuer: staffIdp });
  const c: Setup = await setup({ issuer: customerIdp });
  t.after(async () => {
    await c.close();
    await f.close();
  });
  const ama = account(),
    esi = account();
  const customer = new Browser(c, customerIdp),
    colleague = new Console(f, staffIdp);
  const ours = await customer.signIn(ama, {}, { second: true }),
    theirs = await colleague.signIn(esi);
  assert.deepEqual([ours.page.status, theirs.page.status], [200, 200]);
  const customerCookie = customer.jar.get("__Host-af_session")!,
    staffCookie = colleague.jar.get(cookie)!;
  const named = (name: string, value: string) => ({ cookie: name + "=" + value });
  await t.test("no credential of a customer or a program opens the administration", async () => {
    const program = await customerIdp.program("svc-provisioner");
    const count = await strangers(
      administration,
      (method, url, headers) => f.ask(undefined, method, url, { headers }),
      [
        { authorization: "Bearer " + (await customerIdp.access(ours.session)) },
        { authorization: "Bearer " + program },
        named("__Host-af_session", customerCookie),
        // The value under the name that the administration reads.
        named(cookie, customerCookie),
        {},
      ],
    );
    t.diagnostic(`${count} administration operations refuse customers and programs`);
  });
  await t.test("no credential of staff opens the customer API", async () => {
    const count = await strangers(
      customers,
      (method, url, headers) => c.ask(undefined, method, url, { headers }),
      [
        { authorization: "Bearer " + (await staffIdp.access(theirs.session)) },
        named(cookie, staffCookie),
        named("__Host-af_session", staffCookie),
      ],
    );
    t.diagnostic(`${count} customer operations refuse staff`);
  });
  await t.test("the same person on both sides is two accounts", async () => {
    const both = account();
    await new Browser(c, customerIdp).signIn(both, {}, { second: true });
    await new Console(f, staffIdp).signIn(both);
    const { rows } = await f.root.query(
      `SELECT (SELECT id FROM control.users WHERE subject=$1) AS customer,
 (SELECT id FROM platform.users WHERE subject=$1) AS staff`,
      [both.sub],
    );
    assert.ok(rows[0].customer && rows[0].staff && rows[0].customer !== rows[0].staff);
  });
  await t.test("neither knows a path of the other", async () => {
    for (const o of administration.filter((o) => o.path.startsWith("/admin")))
      assert.equal((await c.ask(undefined, "GET", o.path.replace(/\{\w+\}/g, "x"))).status, 404);
    for (const o of customers.filter((o) => o.path.startsWith("/api")))
      assert.equal((await f.ask(undefined, "GET", o.path.replace(/\{\w+\}/g, "x"))).status, 404);
  });
  await t.test("nothing secret is logged", () => {
    const text = [...f.lines, ...c.lines].join("\n");
    for (const s of [customerCookie, staffCookie, ama.email, esi.email])
      assert.ok(!text.includes(s));
  });
});
