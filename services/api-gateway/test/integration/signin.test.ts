// Signing in, staying signed in and being signed out, through the real gateway and PostgreSQL. The
// identity provider runs inside this process, so it can misbehave on request.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import type { Operation } from "../../src/api/operation";
import { operations } from "../../src/app.module";
import { sha256 } from "../../src/common/crypto";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { account, issuer, tokens } from "../issuer";
import { Browser } from "./browser";
import { cfg, id, parties, setup, type Setup } from "./setup";
const LOGIN = "/api/v1/auth/login",
  CALLBACK = "/api/v1/auth/callback",
  SESSION = "/api/v1/auth/session",
  OUT = "/api/v1/sessions/current/revoke",
  ME = "/api/v1/me",
  SESSIONS = "/api/v1/me/sessions",
  LOGOUT = "/api/v1/auth/backchannel-logout";
async function start(t: { after(fn: () => Promise<void>): void }) {
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp });
  t.after(() => f.close());
  const browser = () => new Browser(f, idp);
  // Reads and changes a person's own rows, for what only time or an operator does.
  const own = <T>(user: string, fn: (tx: PoolClient) => Promise<T>) =>
    scoped(f.db, cfg, { actor: internal("usr", user)! }, fn);
  const trail = async (user: string) =>
    (await f.account({ id: internal("usr", user)! } as never)).map((e) => ({
      action: e.action,
      client: e.client_id,
      target: e.target,
      details: e.details,
    }));
  const announced = async (user: string) => {
    const { rows } = await f.relayDb.query<{ event: { data: Record<string, unknown> } }>(
      `SELECT event FROM control.outbox_events WHERE event->>'event_type'='session.revoked'
 AND event->'data'->>'user_id'=$1 ORDER BY occurred_at,id`,
      [user],
    );
    return rows.map((r) => r.event.data);
  };
  const form = (token: string) =>
    f.app.inject({
      method: "POST",
      url: LOGOUT,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ logout_token: token }).toString(),
    });
  return { idp, f, browser, own, trail, announced, form };
}
// Only the platform's own administration may switch an account off, and it does not exist yet.
const disable = (f: Setup, user: string, status: "active" | "disabled") =>
  f.beyond("UPDATE control.users SET status=$2 WHERE id=$1", [internal("usr", user), status]);
const problem = (a: { status: number; code: string; json: { reason?: string } }) => [
  a.status,
  a.code,
  a.json.reason,
];

test("signing in with a browser", async (t) => {
  const { idp, f, browser, own, trail, announced } = await start(t);

  await t.test("the way there and back", async () => {
    const b = browser(),
      ama = account({ name: "Ama Mensah" });
    const { start, done, to, page, session } = await b.signIn(ama, { return: "/projects?tab=1#x" });
    const asked = new URL(String(start.headers.location)).searchParams;
    assert.equal(asked.get("redirect_uri"), id.webOrigin + CALLBACK);
    assert.equal(asked.get("code_challenge_method"), "S256");
    for (const name of ["state", "nonce", "code_challenge"])
      assert.match(asked.get(name)!, /^[\w-]{43}$/);
    assert.equal(to, id.webOrigin + "/projects?tab=1#x");
    // One cookie remains: the attempt is over.
    assert.deepEqual([...b.jar.keys()], ["__Host-af_session"]);
    assert.equal(page.status, 200);
    assert.equal(page.json.user.name, "Ama Mensah");
    assert.equal(page.json.user.email, ama.email);
    assert.equal(page.json.second_factor_at, null);
    assert.equal(page.json.idle_timeout_seconds, 1800);
    assert.equal(
      Date.parse(page.json.expires_at) - Date.parse(page.json.signed_in_at),
      12 * 3600 * 1000,
    );
    // Nothing the provider gave us reaches the browser.
    const seen = JSON.stringify([start, done, page, [...b.jar]]);
    const { rows } = await own(page.json.user.id, (tx) =>
      tx.query(
        "SELECT token_hash,tokens,encode(tokens,'escape') AS text FROM control.web_sessions",
      ),
    );
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].token_hash, sha256(b.session!));
    assert.equal(idp.issued.length, 3);
    assert.equal(tokens(idp.issued.join()).length, 4, "Two of them are signed, each in two parts");
    for (const [where, text] of Object.entries({ seen, stored: rows[0].text as string })) {
      for (const secret of [session.sid, ama.sub, ...idp.issued])
        assert.ok(!text.includes(secret), where + ": " + secret);
      assert.deepEqual(tokens(text), [], where);
    }
    assert.ok(!JSON.stringify(rows).includes(b.session!));
    // It is their first sign-in, and they hear about it once.
    assert.deepEqual(
      (await trail(page.json.user.id)).map((e) => e.action),
      ["account.created", "session.started"],
    );
    const again = await browser().signIn(ama);
    assert.equal(again.page.json.user.id, page.json.user.id);
    const mails = await f.mails(ama.email);
    assert.deepEqual(
      mails.map((m) => [m.template, m.values]),
      [["account.welcome", { link: id.webOrigin + "/" }]],
    );
  });
  await t.test("the same account from two browsers at once is one person", async () => {
    const kofi = account({ name: "Kofi Boateng" });
    const all = await Promise.all(Array.from({ length: 6 }, () => browser().signIn(kofi)));
    assert.equal(new Set(all.map((x) => x.page.json.user.id)).size, 1);
    assert.equal((await f.mails(kofi.email)).length, 1);
  });
  await t.test("an address that nobody confirmed gets no mail", async () => {
    const who = account({ verified: false });
    const { page } = await browser().signIn(who);
    assert.equal(page.json.user.email_verified, false);
    assert.equal((await f.mails(who.email)).length, 0);
  });
  await t.test("a changed name or address arrives with the next sign-in", async () => {
    const who = account(),
      b = browser();
    const { session, page } = await b.signIn(who);
    Object.assign(who, { name: "Ama Owusu", email: randomUUID() + "@example.test" });
    // Older than the last change: the token must not bring the former name back.
    await own(page.json.user.id, (tx) =>
      tx.query("UPDATE control.users SET updated_at=now()-interval '1 minute'"),
    );
    const next = await b.signIn(session);
    assert.equal(next.page.json.user.id, page.json.user.id);
    assert.equal(next.page.json.user.name, "Ama Owusu");
    const me = await b.ask("GET", ME);
    assert.equal(me.json.revision, 2);
  });
  await t.test("the former address hears that it was replaced", async () => {
    const who = account({ name: "Adwoa Nkansah" }),
      b = browser(),
      former = who.email;
    const { page } = await b.signIn(who);
    const user = page.json.user.id;
    const told = () => f.mails(former, "account.email_changed");
    // A new name alone is no reason to write, and neither is the same address in capitals.
    Object.assign(who, { name: "Adwoa Mensah", email: former.toUpperCase() });
    idp.clock.pass(290);
    assert.equal((await b.ask("GET", SESSION)).json.user.name, "Adwoa Mensah");
    assert.deepEqual(await told(), []);
    // The session learns it from its next token: nobody has to sign in again first.
    who.email = randomUUID() + "@example.test";
    idp.clock.pass(290);
    const { json } = await b.ask("GET", SESSION);
    assert.equal(json.user.email, who.email);
    const [message, ...more] = await told();
    assert.deepEqual([message!.to.name, more], ["Adwoa Mensah", []]);
    assert.deepEqual(await f.mails(who.email, "account.email_changed"), []);
    const entries = (await trail(user)).filter((e) => e.action === "account.email_changed");
    assert.deepEqual(entries, [
      { action: "account.email_changed", client: null, target: user, details: {} },
    ]);
    // An address that nobody ever confirmed belongs to a stranger.
    const typo = account({ verified: false }),
      second = browser(),
      wrong = typo.email;
    await second.signIn(typo);
    Object.assign(typo, { email: randomUUID() + "@example.test", verified: true });
    idp.clock.pass(290);
    assert.equal((await second.ask("GET", SESSION)).json.user.email, typo.email);
    assert.deepEqual(await f.mails(wrong), []);
  });
  await t.test("an older token does not bring a former name back", async () => {
    const who = account({ name: "Former Name" }),
      session = idp.session(who);
    const former = await idp.access(session, "forge-cli");
    who.name = "Present Name";
    idp.clock.pass(2);
    const { page } = await browser().signIn(session);
    assert.equal(page.json.user.name, "Present Name");
    const cli = await f.ask(former, "GET", SESSION);
    assert.deepEqual([cli.status, cli.json.user.name], [200, "Present Name"]);
  });
  await t.test("two open tabs do not disturb each other", async () => {
    const b = browser(),
      who = account();
    const one = await b.ask("GET", LOGIN + "?return=/one"),
      two = await b.ask("GET", LOGIN + "?return=/two");
    assert.equal(b.jar.size, 2);
    const first = idp.visit(String(one.headers.location), who);
    const done = await b.ask("GET", first.url);
    assert.equal(done.headers.location, id.webOrigin + "/one");
    const second = idp.visit(String(two.headers.location), first.session);
    assert.equal((await b.ask("GET", second.url)).headers.location, id.webOrigin + "/two");
    // Attempts that nobody finishes do not pile up.
    for (let i = 0; i < 9; i++) await b.ask("GET", LOGIN);
    assert.equal([...b.jar.keys()].filter((k) => k.includes("login")).length, 4);
  });
  await t.test("what the web application may ask for", async () => {
    const asked = async (query: string) =>
      new URL(String((await browser().ask("GET", LOGIN + query)).headers.location));
    const plain = await asked("");
    for (const name of ["prompt", "acr_values", "kc_action", "kc_idp_hint", "login_hint"])
      assert.equal(plain.searchParams.get(name), null);
    for (const [query, name, value] of [
      ["?prompt=create", "prompt", "create"],
      ["?prompt=login", "prompt", "login"],
      ["?acr=mfa", "acr_values", "mfa"],
      ["?login_hint=ama@example.test", "login_hint", "ama@example.test"],
      ["?action=update_password", "kc_action", "UPDATE_PASSWORD"],
      ["?action=update_email", "kc_action", "UPDATE_EMAIL"],
      ["?action=add_passkey", "kc_action", "webauthn-register"],
    ] as const)
      assert.equal((await asked(query)).searchParams.get(name), value, query);
    // A way in that is not configured never reaches the provider.
    for (const query of ["?provider=google", "?provider=github", "?action=link_google"]) {
      const to = await asked(query);
      assert.equal(to.href, id.webOrigin + "/auth/sign-in?error=unavailable", query);
    }
    for (const query of [
      "?return=https://example.org",
      "?return=//example.org",
      "?return=/%5Cexample.org",
      "?acr=phr",
      "?prompt=none",
      "?action=delete_account",
      "?provider=facebook",
      "?login_hint=nobody",
    ]) {
      const a = await browser().ask("GET", LOGIN + query);
      assert.deepEqual([a.status, a.code], [422, "request.validation_failed"], query);
      assert.equal(a.headers["set-cookie"], undefined);
    }
    assert.equal((await browser().ask("GET", LOGIN + "?scope=admin")).code, "request.malformed");
  });
  await t.test("the ways to sign in that are offered", async () => {
    const a = await browser().ask("GET", "/api/v1/auth/providers");
    assert.deepEqual(a.json, {
      methods: [
        { id: "password", available: true },
        { id: "google", available: false },
        { id: "github", available: false },
        { id: "sso", available: false },
      ],
      self_registration: true,
    });
  });
  await t.test("an account action on the way", async () => {
    const b = browser(),
      who = account();
    const { session } = await b.signIn(who);
    for (const [status, shown] of [
      ["success", "completed"],
      ["cancelled", "cancelled"],
      ["error", "failed"],
    ] as const) {
      const { to } = await b.signIn(
        session,
        { action: "update_password", return: "/settings/security?tab=sign-in" },
        { status },
      );
      assert.equal(
        to,
        id.webOrigin +
          "/settings/security?tab=sign-in&action=update_password&action_status=" +
          shown,
      );
    }
  });
  await t.test("a failure says what happened and nothing more", async () => {
    const b = browser();
    const begin = async (query = "?return=/projects") =>
      String((await b.ask("GET", LOGIN + query)).headers.location);
    const failed = async (url: string, error: string, to = "&return=%2Fprojects") => {
      const a = await b.ask("GET", url);
      assert.equal(a.headers.location, id.webOrigin + "/auth/sign-in?error=" + error + to);
      assert.equal(b.session, undefined);
    };
    await failed(idp.abandon(await begin()), "cancelled");
    await failed(
      idp.abandon(await begin(), "temporarily_unavailable", "authentication_expired"),
      "expired",
    );
    await failed(idp.abandon(await begin(), "server_error"), "unavailable");
    await failed(idp.abandon(await begin(), "invalid_request", "<b>x</b>"), "failed");
    // Not this browser's attempt.
    const { url } = idp.visit(await begin(), account());
    const other = browser();
    const a = await other.ask("GET", url);
    assert.equal(a.headers.location, id.webOrigin + "/auth/sign-in?error=expired");
    assert.equal(other.jar.size, 0);
    // The answer of another provider, a code of another attempt, and a code that was used.
    await failed(url.replace(encodeURIComponent(idp.url), "https%3A%2F%2Fexample.org"), "failed");
    const one = idp.visit(await begin(), account()),
      two = idp.visit(await begin(), account());
    const codeOf = (x: string) => new URLSearchParams(x.split("?")[1]).get("code")!;
    await failed(one.url.replace(codeOf(one.url), codeOf(two.url)), "failed");
    const once = idp.visit(await begin(), account());
    const jar = [...b.jar];
    assert.equal((await b.ask("GET", once.url)).headers.location, id.webOrigin + "/projects");
    b.jar.clear();
    for (const [k, v] of jar) b.jar.set(k, v);
    await failed(once.url, "failed");
    // A callback without anything.
    b.jar.clear();
    await failed(CALLBACK, "expired", "");
    await failed(CALLBACK + "?state=x&code=y&unknown=" + "z".repeat(100), "expired", "");
  });
  await t.test("a tab that waited while another one finished the same sign-in", async () => {
    const b = browser(),
      who = account();
    const start = await b.ask("GET", LOGIN + "?return=/projects");
    const { url } = idp.visit(String(start.headers.location), who);
    assert.equal((await b.ask("GET", url)).headers.location, id.webOrigin + "/projects");
    const { session } = b;
    const { json } = await b.ask("GET", "/api/v1/auth/session");
    // The provider sends the first tab back with the same attempt, whatever it says about it.
    const back = [url, CALLBACK + "?state=x&code=y", CALLBACK + "?error=access_denied"];
    for (const address of back) {
      const late = await b.ask("GET", address);
      assert.deepEqual([late.status, late.headers.location], [302, id.webOrigin + "/"]);
      assert.equal(late.headers["set-cookie"], undefined);
      assert.equal(b.session, session);
    }
    const { rows } = await own(json.user.id, (tx) =>
      tx.query("SELECT ended_at FROM control.web_sessions"),
    );
    assert.deepEqual(rows, [{ ended_at: null }]);
    // Whoever is no longer signed in reads that this attempt is over.
    await f.beyond(
      "UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='user_revoked' WHERE user_id=$1 RETURNING id",
      [internal("usr", json.user.id)],
    );
    for (const address of back)
      assert.equal(
        (await b.ask("GET", address)).headers.location,
        id.webOrigin + "/auth/sign-in?error=expired",
      );
    b.jar.set("__Host-af_session", "not a session");
    assert.equal(
      (await b.ask("GET", url)).headers.location,
      id.webOrigin + "/auth/sign-in?error=expired",
    );
  });
  await t.test("tokens of two different sign-ins in one answer", async () => {
    const who = account(),
      b = browser();
    const refused = async (mixed: typeof idp.state.mixed) => {
      const start = await b.ask("GET", LOGIN);
      const { url } = idp.visit(String(start.headers.location), who);
      idp.state.mixed = mixed;
      const a = await b.ask("GET", url);
      idp.state.mixed = undefined;
      assert.equal(a.headers.location, id.webOrigin + "/auth/sign-in?error=failed");
      assert.equal(b.session, undefined);
    };
    await refused(idp.session(account()));
    await refused(idp.session(who));
    const kept = () =>
      scoped(f.db, cfg, { login: idp.url + " " + who.sub }, async (tx) => {
        const query = "SELECT 1 FROM control.users WHERE issuer=$1 AND subject=$2";
        return (await tx.query(query, [idp.url, who.sub])).rowCount;
      });
    assert.equal(await kept(), 0);
    await b.signIn(who);
    assert.equal(await kept(), 1);
  });
  await t.test(
    "an attempt lasts an hour, and the provider's session no longer than ours",
    async () => {
      const b = browser(),
        who = account();
      const start = await b.ask("GET", LOGIN + "?return=/projects");
      const { url, session } = idp.visit(String(start.headers.location), who);
      idp.clock.pass(3601);
      const late = await b.ask("GET", url);
      assert.equal(late.headers.location, id.webOrigin + "/auth/sign-in?error=expired");
      assert.equal(b.jar.size, 0);
      // Signed in at the provider half a day ago: it has to ask again, and it is asked only once.
      session.authTime -= 12 * 3600;
      const again = await b.ask("GET", LOGIN + "?return=/projects");
      const first = await b.ask("GET", idp.visit(String(again.headers.location), session).url);
      const next = new URL(String(first.headers.location));
      assert.equal(next.searchParams.get("prompt"), "login");
      next.searchParams.set("prompt", "consent");
      const second = await b.ask("GET", idp.visit(next.href, session).url);
      assert.equal(
        second.headers.location,
        id.webOrigin + "/auth/sign-in?error=failed&return=%2Fprojects",
      );
      assert.equal(b.jar.size, 0);
    },
  );
  await t.test("a planted cookie is not carried over", async () => {
    const attacker = browser(),
      victim = browser();
    await attacker.signIn(account());
    const planted = attacker.session!;
    victim.jar.set("__Host-af_session", planted);
    const { page } = await victim.signIn(account({ name: "Kofi Boateng" }));
    assert.notEqual(victim.session, planted);
    assert.equal(page.json.user.name, "Kofi Boateng");
    assert.equal((await attacker.ask("GET", SESSION)).status, 401);
  });
  await t.test("a second factor gives the session a new value", async () => {
    const b = browser(),
      who = account();
    const { session, page } = await b.signIn(who);
    const before = b.copy();
    const { page: after } = await b.signIn(session, { acr: "mfa", return: "/members" });
    assert.ok(after.json.second_factor_at);
    assert.notEqual(b.session, before.session);
    assert.notEqual(after.json.csrf_token, page.json.csrf_token);
    const old = await before.ask("GET", SESSION);
    assert.deepEqual([old.status, old.code], [401, "auth.unauthenticated"]);
    assert.equal(before.jar.size, 0);
    // Asked for a second factor, came back without one.
    const c = browser(),
      location = String((await c.ask("GET", LOGIN + "?acr=mfa")).headers.location);
    const visit = idp.visit(location.replace("acr_values=mfa", "acr_values=pwd"), account());
    const a = await c.ask("GET", visit.url);
    assert.equal(a.headers.location, id.webOrigin + "/auth/sign-in?error=failed");
    assert.equal(c.session, undefined);
  });
  await t.test("only our own pages can change something", async () => {
    const b = browser();
    const { page } = await b.signIn(account());
    const change = (headers: Record<string, string>) =>
      b.ask("PATCH", ME, { body: { title: "Engineer" }, revision: 1, headers });
    const token = page.json.csrf_token as string;
    for (const headers of [
      { "x-csrf-token": "" },
      { "x-csrf-token": token.slice(0, -1) + (token.endsWith("A") ? "B" : "A") },
      { origin: "https://example.org" },
      { origin: "null" },
      { origin: id.webOrigin + ".example.org" },
    ])
      assert.deepEqual(problem(await change(headers as Record<string, string>)), [
        403,
        "auth.csrf_invalid",
        undefined,
      ]);
    const other = browser();
    await other.signIn(account());
    assert.equal((await change({ "x-csrf-token": other.csrf })).code, "auth.csrf_invalid");
    assert.equal((await change({})).status, 200);
  });
  await t.test("signing out ends everything", async () => {
    const b = browser(),
      who = account();
    const { session, page } = await b.signIn(who);
    b.jar.set("__Host-af_invitation", "x");
    const before = b.copy();
    const a = await b.ask("POST", OUT);
    assert.deepEqual([a.status, a.json], [200, { end_session_url: null }]);
    assert.equal(b.jar.size, 0);
    assert.equal(session.over, true);
    const later = await before.ask("GET", SESSION);
    assert.deepEqual(problem(later), [401, "auth.session_revoked", undefined]);
    const user = page.json.user.id as string;
    assert.deepEqual((await trail(user)).at(-1)!.details, { reason: "signed_out" });
    assert.deepEqual(
      (await announced(user)).map((e) => e.reason),
      ["signed_out"],
    );
    // Nothing usable is left behind.
    const { rows } = await own(user, (tx) =>
      tx.query("SELECT tokens,end_reason FROM control.web_sessions"),
    );
    assert.deepEqual(rows, [{ tokens: null, end_reason: "signed_out" }]);
  });
  await t.test("signing out while the provider is away", async () => {
    const b = browser();
    const { session } = await b.signIn(account());
    const { logout } = idp.count;
    idp.state.down = true;
    const a = await b.ask("POST", OUT);
    idp.state.down = false;
    assert.equal(a.status, 200);
    const url = new URL(a.json.end_session_url);
    assert.equal(url.origin + url.pathname, idp.url + "/protocol/openid-connect/logout");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client_id: id.webClient,
      post_logout_redirect_uri: id.webOrigin + "/auth/signed-out",
    });
    assert.equal(b.jar.size, 0);
    assert.deepEqual([session.over, idp.count.logout], [false, logout]);
    // The provider still knows this browser. Here it has to sign in again all the same.
    const start = await b.ask("GET", LOGIN + "?return=/projects");
    const back = idp.visit(String(start.headers.location), session);
    const again = String((await b.ask("GET", back.url)).headers.location);
    assert.equal(new URL(again).searchParams.get("prompt"), "login");
    assert.equal(b.session, undefined);
    idp.clock.pass(2);
    const done = await b.ask("GET", idp.visit(again, session).url);
    assert.equal(done.headers.location, id.webOrigin + "/projects");
    assert.equal((await b.ask("GET", SESSION)).status, 200);
  });
});

test("staying signed in", async (t) => {
  const { idp, f, browser, own, form, announced, trail } = await start(t);
  const nearEnd = (user: string) =>
    own(user, (tx) =>
      tx.query("UPDATE control.web_sessions SET access_expires_at=now()+interval '30 seconds'"),
    );

  await t.test("tokens are renewed once, however many requests need them", async () => {
    const b = browser();
    const { page, session } = await b.signIn(account());
    await nearEnd(page.json.user.id);
    const { token } = idp.count;
    const all = await Promise.all(Array.from({ length: 12 }, () => b.ask("GET", SESSION)));
    assert.deepEqual([...new Set(all.map((a) => a.status))], [200]);
    assert.equal(idp.count.token, token + 1);
    // Expired, so nobody can use what is there: they wait for the one that renews.
    await own(page.json.user.id, (tx) =>
      tx.query("UPDATE control.web_sessions SET access_expires_at=now()-interval '1 second'"),
    );
    idp.state.slow = 300;
    const late = await Promise.all(Array.from({ length: 12 }, () => b.ask("GET", SESSION)));
    idp.state.slow = 0;
    assert.deepEqual([...new Set(late.map((a) => a.status))], [200]);
    assert.equal(idp.count.token, token + 2);
    assert.equal(session.over, false);
  });
  await t.test("a renewal that the provider refuses ends the session", async () => {
    const b = browser();
    const { page, session } = await b.signIn(account());
    session.over = true;
    await nearEnd(page.json.user.id);
    assert.deepEqual(problem(await b.ask("GET", SESSION)), [
      401,
      "auth.session_revoked",
      undefined,
    ]);
    assert.equal(b.jar.size, 0);
    assert.deepEqual(
      (await announced(page.json.user.id)).map((e) => e.reason),
      ["refresh_refused"],
    );
  });
  await t.test("a renewal that answers with somebody else's token", async () => {
    const b = browser(),
      who = account();
    const { page } = await b.signIn(who);
    await nearEnd(page.json.user.id);
    idp.state.mixed = idp.session(who);
    const a = await b.ask("GET", SESSION);
    idp.state.mixed = undefined;
    assert.deepEqual([a.status, a.code], [401, "auth.session_revoked"]);
  });
  await t.test("a session that ends during its renewal stays ended", async () => {
    const b = browser();
    const { page, session } = await b.signIn(account());
    await nearEnd(page.json.user.id);
    idp.state.slow = 400;
    const late = b.ask("GET", SESSION);
    await delay(150);
    await form(await idp.notice({ sid: session.sid }));
    const a = await late;
    idp.state.slow = 0;
    assert.deepEqual([a.status, a.code], [401, "auth.session_revoked"]);
    // The tokens that arrived too late were given back.
    assert.equal(session.over, true);
  });
  await t.test("an outage does not sign anybody out", async () => {
    const b = browser();
    const { page } = await b.signIn(account());
    await nearEnd(page.json.user.id);
    idp.state.down = true;
    assert.equal((await b.ask("GET", SESSION)).status, 200);
    idp.clock.pass(31);
    const ready = await f.ask(undefined, "GET", "/readyz");
    assert.deepEqual([ready.status, ready.json], [200, { status: "ok", degraded: ["identity"] }]);
    await own(page.json.user.id, (tx) =>
      tx.query(
        "UPDATE control.web_sessions SET access_expires_at=now()-interval '1 second',refreshing_until=NULL",
      ),
    );
    const a = await b.ask("GET", SESSION);
    assert.deepEqual([a.status, a.code], [502, "dependency.unavailable"]);
    assert.ok(b.session);
    // Nobody can start a sign-in either, and the page says why.
    const start = async () => String((await browser().ask("GET", LOGIN)).headers.location);
    assert.equal(await start(), id.webOrigin + "/auth/sign-in?error=unavailable");
    idp.state.down = false;
    idp.clock.pass(2);
    assert.equal((await start()).startsWith(idp.url), true);
    await own(page.json.user.id, (tx) =>
      tx.query("UPDATE control.web_sessions SET refreshing_until=NULL"),
    );
    assert.equal((await b.ask("GET", SESSION)).status, 200);
  });
  await t.test("half an hour without a request", async () => {
    const b = browser();
    const { page, session } = await b.signIn(account());
    const user = page.json.user.id as string;
    const quiet = (minutes: number) =>
      own(user, async (tx) => {
        await tx.query(
          "UPDATE control.web_sessions SET last_used_at=now()-$1*interval '1 minute'",
          [minutes],
        );
        await tx.query(
          "UPDATE control.auth_sessions SET last_seen_at=now()-$1*interval '1 minute'",
          [minutes],
        );
      });
    await quiet(29);
    assert.equal((await b.ask("GET", SESSION)).status, 200);
    await quiet(31);
    const a = await b.ask("GET", SESSION);
    assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"]);
    assert.equal(b.jar.size, 0);
    // The provider's session is still there. It does not bring this one back without a password.
    await own(user, (tx) =>
      tx.query("UPDATE control.auth_sessions SET auth_time=auth_time-interval '40 minutes'"),
    );
    session.authTime -= 2400;
    const begin = await b.ask("GET", LOGIN);
    const back = await b.ask("GET", idp.visit(String(begin.headers.location), session).url);
    const { searchParams } = new URL(String(back.headers.location));
    assert.equal(searchParams.get("prompt"), "login");
    const done = await b.ask("GET", idp.visit(String(back.headers.location), session).url);
    assert.equal(done.headers.location, id.webOrigin + "/");
  });
  await t.test("the strictest organization decides, within a minute", async () => {
    const b = browser(),
      who = account();
    const { page } = await b.signIn(who);
    const user = page.json.user.id as string;
    const person = { id: internal("usr", user)!, wire: user } as never;
    const rule = async (key: string, value: number) => {
      const org = { tenant: uuid(), uuid: uuid() };
      await scoped(f.db, cfg, { tenant: org.tenant, actor: internal("usr", user)! }, async (tx) => {
        await tx.query(
          "INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,$2,'Synthetic')",
          [org.tenant, "tnt-" + randomUUID()],
        );
        await tx.query(
          "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,'Strict')",
          [org.uuid, org.tenant, "org-" + randomUUID()],
        );
        await tx.query(
          `INSERT INTO control.setting_revisions (tenant_id,organization_id,key,revision,value,changed_by,reason)
 VALUES ($1,$2,$3,1,$4,$5,'Synthetic')`,
          [org.tenant, org.uuid, key, JSON.stringify(value), internal("usr", user)],
        );
      });
      await f.join(org, person, "member");
    };
    await rule("auth.session.idle_timeout", 10);
    await rule("auth.session.idle_timeout", 20);
    await rule("auth.session.absolute_lifetime", 2);
    await own(user, (tx) =>
      tx.query("UPDATE control.web_sessions SET last_used_at=now()-interval '2 minutes'"),
    );
    const now = await b.ask("GET", SESSION);
    assert.equal(now.json.idle_timeout_seconds, 600);
    assert.equal(
      Date.parse(now.json.expires_at) - Date.parse(now.json.signed_in_at),
      2 * 3600 * 1000,
    );
    await own(user, (tx) =>
      tx.query("UPDATE control.web_sessions SET last_used_at=now()-interval '11 minutes'"),
    );
    assert.equal((await b.ask("GET", SESSION)).status, 401);
    // A rule that became stricter also ends what is already too old.
    const d = browser();
    await d.signIn(who);
    await own(user, (tx) =>
      tx.query(
        `UPDATE control.web_sessions SET auth_time=auth_time-interval '121 minutes',
 last_used_at=now()-interval '2 minutes' WHERE ended_at IS NULL`,
      ),
    );
    assert.equal((await d.ask("GET", SESSION)).status, 401);
    // After the longest time, activity does not help.
    const c = browser();
    await c.signIn(who);
    await own(user, (tx) =>
      tx.query("UPDATE control.web_sessions SET expires_at=now() WHERE ended_at IS NULL"),
    );
    assert.equal((await c.ask("GET", SESSION)).status, 401);
  });
  await t.test("the provider says that a session ended", async () => {
    const who = account(),
      one = browser(),
      two = browser(),
      three = browser();
    const first = await one.signIn(who);
    await two.signIn(first.session);
    await three.signIn(who);
    const user = first.page.json.user.id as string;
    const token = await idp.notice({ sid: first.session.sid });
    for (let i = 0; i < 2; i++) {
      const a = await form(token);
      assert.deepEqual([a.statusCode, a.body], [200, ""]);
    }
    assert.equal((await one.ask("GET", SESSION)).code, "auth.session_revoked");
    assert.equal((await two.ask("GET", SESSION)).code, "auth.session_revoked");
    assert.equal((await three.ask("GET", SESSION)).status, 200);
    assert.equal((await announced(user)).length, 1);
    // Without a session it means all of them, except those that began later.
    const early = await idp.notice({ sub: who.sub }, { iat: idp.clock.seconds - 30 });
    assert.equal((await form(early)).statusCode, 200);
    assert.equal((await three.ask("GET", SESSION)).status, 200);
    assert.equal((await form(await idp.notice({ sub: who.sub }))).statusCode, 200);
    assert.equal((await three.ask("GET", SESSION)).code, "auth.session_revoked");
    // A notice about nobody we know is no error. A bad one is, and says nothing.
    assert.equal((await form(await idp.notice({ sid: randomUUID() }))).statusCode, 200);
    for (const bad of [
      "x",
      await idp.notice({ sid: first.session.sid }, { aud: "forge-cli" }),
      (await idp.grant(first.session, "forge-web")).id_token,
    ]) {
      const a = await form(bad);
      assert.deepEqual([a.statusCode, a.json().code], [400, "request.malformed"]);
    }
    const typed = await f.app.inject({
      method: "POST",
      url: LOGOUT,
      payload: { logout_token: token },
    });
    assert.equal(typed.statusCode, 415);
  });
  await t.test("the provider ends a session and says nothing", async () => {
    const b = browser();
    const { session } = await b.signIn(account());
    assert.equal((await b.ask("GET", SESSION)).status, 200);
    session.over = true;
    // This is the longest that a revocation can take.
    idp.clock.pass(29);
    assert.equal((await b.ask("GET", SESSION)).status, 200);
    idp.clock.pass(2);
    assert.deepEqual(problem(await b.ask("GET", SESSION)), [
      401,
      "auth.session_revoked",
      undefined,
    ]);
    assert.equal(b.jar.size, 0);
  });
  await t.test("what weighs most does not rely on a remembered answer", async () => {
    const all: readonly Operation[] = operations;
    assert.deepEqual(
      all
        .filter((op) => op.fresh)
        .map((op) => op.id)
        .sort(),
      [
        "agreeToStep",
        "approveCaseHandover",
        "approveExport",
        "askForFolder",
        "askForStep",
        "convertOrganization",
        "getRawEvidence",
        "rejectCaseHandover",
        "rejectExport",
        "requestCaseHandover",
        "requestCaseRecovery",
        "requestExport",
      ],
    );
    const b = browser();
    const { session } = await b.signIn(account());
    const inCase = `/api/v1/orgs/${external("org")}/cases/${external("case")}/evidence`;
    const raw = () => b.ask("GET", `${inCase}/${external("evd")}/raw`);
    assert.equal((await b.ask("GET", inCase)).status, 404);
    const { introspection } = idp.count;
    for (let i = 0; i < 3; i++) assert.equal((await b.ask("GET", inCase)).status, 404);
    assert.equal(idp.count.introspection, introspection);
    for (let i = 0; i < 3; i++) assert.equal((await raw()).status, 404);
    assert.equal(idp.count.introspection, introspection + 3);
    session.over = true;
    assert.equal((await b.ask("GET", inCase)).status, 404);
    assert.deepEqual(problem(await raw()), [401, "auth.session_revoked", undefined]);
  });
  await t.test("a disabled account", async () => {
    const b = browser(),
      who = account();
    const { page, session } = await b.signIn(who);
    const user = page.json.user.id as string;
    await disable(f, user, "disabled");
    assert.deepEqual(problem(await b.ask("GET", SESSION)), [
      401,
      "auth.session_revoked",
      "account_disabled",
    ]);
    const bearer = await f.ask(await idp.access(session), "GET", SESSION);
    assert.deepEqual(problem(bearer), [401, "auth.session_revoked", "account_disabled"]);
    const begin = await b.ask("GET", LOGIN);
    const a = await b.ask("GET", idp.visit(String(begin.headers.location), who).url);
    assert.equal(a.headers.location, id.webOrigin + "/auth/sign-in?error=account_disabled");
    await disable(f, user, "active");
    assert.equal((await b.signIn(who)).page.status, 200);
  });
  await t.test("a new signing key", async () => {
    const b = browser(),
      who = account();
    await b.signIn(who);
    idp.clock.pass(31);
    await idp.rotate({ alg: "RS256" });
    const { page, session } = await browser().signIn(who);
    assert.equal(page.status, 200);
    assert.equal((await f.ask(await idp.access(session), "GET", SESSION)).status, 200);
  });
  await t.test("the trail names sessions in a way nobody can use", async () => {
    const who = account();
    const { page, session } = await browser().signIn(who);
    const entries = await trail(page.json.user.id);
    assert.ok(!JSON.stringify(entries).includes(session.sid));
    assert.match(entries.at(-1)!.target, /^ses_/);
  });
});

test("programs", async (t) => {
  const { idp, f, browser, own } = await start(t);
  const bearer = (token: string) => (method: string, url: string, a?: object) =>
    f.ask(token, method, url, a);

  await t.test("the command line acts for the person who approved it", async () => {
    const who = account({ name: "Efua Asante" });
    const session = idp.session(who, { second: true });
    const token = await idp.access(session, "forge-cli");
    const ask = bearer(token);
    const { introspection } = idp.count;
    const me = await ask("GET", SESSION);
    assert.equal(me.status, 200);
    assert.equal(me.json.user.name, "Efua Asante");
    // No cookie, so nothing to protect it from.
    assert.equal(me.json.csrf_token, null);
    assert.equal(me.json.expires_at, null);
    assert.ok(me.json.second_factor_at);
    assert.equal((await ask("PATCH", ME, { body: { title: "SRE" }, revision: 1 })).status, 200);
    for (let i = 0; i < 20; i++) await ask("GET", SESSION);
    assert.equal(idp.count.introspection, introspection + 1);
    assert.equal((await f.mails(who.email)).length, 1);
  });
  await t.test("tokens that are not for us", async () => {
    const session = idp.session(account());
    const { id_token } = await idp.grant(session, "forge-web", "n");
    const [head, body] = (await idp.access(session)).split(".");
    for (const [name, value] of Object.entries({
      "another application": await idp.access(session, "some-app"),
      "an ID token": id_token,
      "no signature": head + "." + body + ".",
      "a program we do not know": await idp.program("svc-unknown"),
      "a program with a person's session": await idp.program("svc-unknown", { sid: session.sid }),
    })) {
      const a = await f.ask(value, "GET", SESSION);
      assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"], name);
    }
    for (const authorization of ["Bearer", "Basic YTpi", "Bearer a b", "bearer x", ""]) {
      const a = await f.ask(undefined, "GET", SESSION, { headers: { authorization } });
      assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"], authorization);
      assert.match(String(a.headers["www-authenticate"]), /^Bearer/);
    }
    // Only a cookie decides for a browser, and a request with both uses the header.
    const b = browser();
    await b.signIn(account());
    const both = await b.ask("GET", SESSION, { headers: { authorization: "Bearer a.b.c" } });
    assert.equal(both.status, 401);
    assert.ok(b.session);
  });
  await t.test("one session at the provider is one session here", async () => {
    const who = account(),
      b = browser();
    const { session, page } = await b.signIn(who, { acr: "mfa" });
    // Approving the command line in this browser puts it into the browser's session.
    const cli = bearer(await idp.access(session, "forge-cli"));
    assert.equal((await cli("GET", SESSION)).status, 200);
    const list = await b.ask("GET", SESSIONS);
    assert.equal(list.json.data.length, 1);
    assert.deepEqual(list.json.data[0].clients, ["forge-web", "forge-cli"]);
    assert.equal(list.json.data[0].device, "Chrome on macOS");
    assert.equal(list.json.data[0].current, true);
    assert.equal(list.json.data[0].second_factor, true);
    await b.ask("POST", OUT);
    assert.deepEqual(problem(await cli("GET", SESSION)), [401, "auth.session_revoked", undefined]);
    // Tokens from before the end stay refused after the person signed in again.
    const old = await idp.access(session, "forge-cli");
    idp.clock.pass(2);
    session.over = false;
    session.authTime = idp.clock.seconds;
    assert.equal((await b.signIn(session)).page.json.user.id, page.json.user.id);
    assert.equal((await f.ask(old, "GET", SESSION)).code, "auth.session_revoked");
    assert.equal((await f.ask(await idp.access(session), "GET", SESSION)).status, 200);
  });
  await t.test("ending sessions elsewhere", async () => {
    const who = account(),
      here = browser(),
      there = browser();
    const { page } = await here.signIn(who);
    const other = await there.signIn(who);
    const cli = idp.session(who);
    const token = await idp.access(cli, "forge-cli");
    assert.equal((await f.ask(token, "GET", SESSION)).status, 200);
    const list = async () => (await here.ask("GET", SESSIONS)).json.data as { id: string }[];
    const all = (await list()) as { id: string; clients: string[]; current: boolean }[];
    assert.deepEqual(
      all.map((s) => [s.clients[0], s.current]),
      [
        ["forge-web", true],
        ["forge-web", false],
        ["forge-cli", false],
      ],
    );
    const [mine, theirs] = all;
    assert.deepEqual(problem(await here.ask("DELETE", SESSIONS + "/" + mine!.id)), [
      409,
      "resource.conflict",
      "current_session",
    ]);
    assert.equal((await here.ask("DELETE", SESSIONS + "/" + theirs!.id)).status, 204);
    assert.equal(other.session.over, true);
    assert.equal((await there.ask("GET", SESSION)).code, "auth.session_revoked");
    assert.equal((await here.ask("DELETE", SESSIONS + "/" + theirs!.id)).status, 404);
    assert.equal((await here.ask("POST", SESSIONS + "/revoke-others")).status, 204);
    assert.equal((await f.ask(token, "GET", SESSION)).code, "auth.session_revoked");
    assert.equal((await here.ask("GET", SESSION)).status, 200);
    assert.equal((await list()).length, 1);
    // One message for each decision, not for each session, and none when nothing ended.
    assert.equal((await here.ask("POST", SESSIONS + "/revoke-others")).status, 204);
    const told = await f.mails(who.email, "account.session_ended");
    assert.deepEqual(
      told.map((m) => m.values.sessions),
      [1, 1],
    );
    // Somebody else's session looks like none.
    const stranger = browser();
    const { page: their } = await stranger.signIn(account());
    assert.notEqual(their.json.user.id, page.json.user.id);
    const [session] = (await stranger.ask("GET", SESSIONS)).json.data;
    for (const id of [session.id, external("ses")])
      assert.equal((await here.ask("DELETE", SESSIONS + "/" + id)).code, "resource.not_found");
    assert.equal((await stranger.ask("GET", SESSION)).status, 200);
    // It takes a sign-in of the last 15 minutes.
    await own(page.json.user.id, (tx) =>
      tx.query(
        "UPDATE control.web_sessions SET auth_time=auth_time-interval '16 minutes' WHERE ended_at IS NULL",
      ),
    );
    const late = await here.ask("POST", SESSIONS + "/revoke-others");
    assert.deepEqual(problem(late), [401, "auth.step_up_required", "sign_in_again"]);
    assert.match(String(late.headers["www-authenticate"]), /insufficient_user_auth.*max_age="900"/);
    assert.ok(here.session);
  });
  await t.test("service identities", async () => {
    const { page } = await browser().signIn(account());
    const user = page.json.user.id as string;
    const org = { tenant: uuid(), uuid: uuid() },
      name = "svc-" + randomUUID(),
      service = uuid();
    const change = (sql: string, values: unknown[]) =>
      scoped(f.db, cfg, { tenant: org.tenant }, (tx) => tx.query(sql, values));
    await change("INSERT INTO control.tenants (id,slug,display_name) VALUES ($1,$2,'Synthetic')", [
      org.tenant,
      "tnt-" + randomUUID(),
    ]);
    await change(
      "INSERT INTO control.organizations (id,tenant_id,slug,name) VALUES ($1,$2,$3,'Synthetic')",
      [org.uuid, org.tenant, "org-" + randomUUID()],
    );
    await change(
      `INSERT INTO control.service_identities (id,tenant_id,organization_id,name,kind,status,idp_client_id,registration,allowed_actions,created_by)
 VALUES ($1,$2,$3,'Runner','automation','active',$4,'\\x00','{organization.read}',$5)`,
      [service, org.tenant, org.uuid, name, internal("usr", user)],
    );
    const url = "/api/v1/orgs/" + external("org", org.uuid);
    const ask = bearer(await idp.program(name));
    assert.equal((await ask("GET", url)).status, 200);
    // It is not a person.
    assert.deepEqual(problem(await ask("GET", SESSION)), [403, "auth.forbidden", undefined]);
    await change("UPDATE control.service_identities SET status='disabled' WHERE id=$1", [service]);
    assert.equal((await ask("GET", url)).code, "auth.unauthenticated");
    await change("UPDATE control.service_identities SET status='active' WHERE id=$1", [service]);
    assert.equal((await ask("GET", url)).status, 200);
    // Switched off at the provider: known here within the time an answer is remembered.
    idp.revoked.add(name);
    idp.clock.pass(31);
    assert.equal((await ask("GET", url)).code, "auth.session_revoked");
  });
  await t.test("the provisioning client", async () => {
    const ask = bearer(await idp.program("svc-provisioner"));
    const body = { slug: "tnt-" + randomUUID().slice(0, 13), display_name: "Synthetic" };
    const made = await ask("POST", "/api/v1/tenants", { body });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const [entry] = await f.trail({ tenant: internal("tnt", made.json.id)! });
    assert.equal(entry!.client_id, "svc-provisioner");
    const user = bearer(await idp.access(idp.session(account())));
    assert.equal((await user("POST", "/api/v1/tenants", { body })).status, 403);
  });
  await t.test("without the provider's keys nobody gets in, and the process says so", async () => {
    const away = await issuer(parties);
    away.state.down = true;
    const g = await setup({ issuer: away });
    try {
      const ready = await g.ask(undefined, "GET", "/readyz");
      assert.deepEqual(ready.json, { status: "ok", degraded: ["identity"] });
      const a = await g.ask(await away.access(away.session(account())), "GET", SESSION);
      assert.deepEqual([a.status, a.code], [502, "dependency.unavailable"]);
      const b = new Browser(g, away);
      const begin = await b.ask("GET", LOGIN + "?return=/projects");
      assert.equal(
        begin.headers.location,
        id.webOrigin + "/auth/sign-in?error=unavailable&return=%2Fprojects",
      );
      away.state.down = false;
      await delay(1100);
      assert.equal((await b.signIn(account())).page.status, 200);
      assert.equal((await g.ask(undefined, "GET", "/readyz")).json.status, "ok");
    } finally {
      await g.close();
      await away.close();
    }
  });
});

test("a person's own profile", async (t) => {
  const { f, browser } = await start(t);
  const b = browser();
  const { page } = await b.signIn(account({ name: "Ama Mensah" }));
  const change = (body: object, revision: number) => b.ask("PATCH", ME, { body, revision });

  await t.test("reading and changing it", async () => {
    const me = await b.ask("GET", ME);
    assert.equal(me.headers.etag, '"1"');
    assert.deepEqual(
      [me.json.display_name, me.json.title, me.json.time_zone, me.json.last_organization_id],
      [null, null, null, null],
    );
    const next = await change(
      { display_name: "Ama", title: "Engineer", time_zone: "Africa/Accra" },
      1,
    );
    assert.equal(next.status, 200);
    assert.deepEqual([next.json.display_name, next.json.revision], ["Ama", 2]);
    const cleared = await change({ title: null }, 2);
    assert.deepEqual([cleared.json.title, cleared.json.display_name], [null, "Ama"]);
    assert.deepEqual(problem(await change({ title: "x" }, 2)), [
      412,
      "precondition.failed",
      undefined,
    ]);
    const none = await b.ask("PATCH", ME, { body: { title: "x" } });
    assert.equal(none.code, "precondition.required");
    const trail = await f.account({ id: internal("usr", page.json.user.id)! } as never);
    assert.deepEqual(trail.at(-2)!.details, { changed: ["display_name", "time_zone", "title"] });
  });
  await t.test("what it refuses", async () => {
    for (const body of [
      {},
      { name: "Somebody" },
      { email: "other@example.test" },
      { email_verified: true },
      { time_zone: "Mars/Olympus" },
      { time_zone: "+01:00" },
      { display_name: "" },
      { display_name: "a\u202eb" },
      { display_name: "x".repeat(101) },
      { last_organization_id: external("org") },
      { last_organization_id: "org_1" },
    ])
      assert.deepEqual(
        [(await change(body, 3)).code, JSON.stringify(body)],
        ["request.validation_failed", JSON.stringify(body)],
      );
    assert.equal((await b.ask("GET", ME)).json.revision, 3);
  });
  await t.test("the organization that opens first is one of theirs", async () => {
    const made = await b.ask("POST", "/api/v1/orgs", {
      body: { name: "Northwind Labs", slug: "org-" + randomUUID() },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const set = await change({ last_organization_id: made.json.id }, 3);
    assert.equal(set.json.last_organization_id, made.json.id);
    const other = browser();
    await other.signIn(account());
    const theirs = await other.ask("POST", "/api/v1/orgs", {
      body: { name: "Elsewhere", slug: "org-" + randomUUID() },
    });
    assert.equal(
      (await change({ last_organization_id: theirs.json.id }, 4)).code,
      "request.validation_failed",
    );
  });
});

test("nothing secret is logged", async (t) => {
  const { idp, f, browser, form } = await start(t);
  const who = account({ name: "Unmistakable Name" });
  const b = browser();
  const first = await b.signIn(who);
  const former = b.session!;
  await b.signIn(first.session, { acr: "mfa" });
  const grant = await idp.grant(first.session, "forge-cli");
  await f.ask(grant.access_token, "GET", SESSION);
  await f.ask(grant.id_token, "GET", SESSION);
  await b.ask("GET", CALLBACK + "?state=visible-state&code=visible-code&error=visible-error");
  await b.ask("GET", idp.abandon(String((await b.ask("GET", LOGIN)).headers.location), "x-bad"));
  idp.state.down = true;
  await b.ask("GET", LOGIN);
  await b.ask("POST", OUT);
  idp.state.down = false;
  await form(await idp.notice({ sid: first.session.sid }));
  await form("visible-token");
  await f.ask(undefined, "GET", SESSION, { headers: { cookie: "__Host-af_session=" + former } });
  const log = f.lines.join("");
  assert.ok(f.lines.some((l) => l.includes('"operation":"finishSignIn"')));
  assert.ok(f.lines.some((l) => l.includes("identity.provider_failed")));
  assert.ok(f.lines.some((l) => l.includes("identity.sign_in_failed")));
  for (const secret of [
    who.email,
    who.name,
    who.sub,
    first.session.sid,
    former,
    grant.access_token,
    grant.refresh_token,
    "eyJ",
    "visible-",
    first.page.json.csrf_token as string,
    first.url.split("?")[1]!,
    new URL(String(first.start.headers.location)).searchParams.get("state")!,
    new URL(String(first.start.headers.location)).searchParams.get("nonce")!,
  ])
    assert.ok(!log.includes(secret), "The log contains " + secret);
});
