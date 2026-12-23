// The gateway and the local Keycloak together (`pnpm identity:start` first). The gateway runs in
// this process on its configured port, because Keycloak sends its notices there. Scripts do not run
// in these pages, so passkeys are covered by the browser tests of the web application.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { internal } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { Browser } from "../integration/browser";
import { cfg, id, setup, type Setup } from "../integration/setup";
import { Clock } from "../issuer";
import { pair, token } from "../program";
import { bridge } from "./bridge";
const tool = (name: string) =>
  import(pathToFileURL(resolve("../../infrastructure/identity", name)).href) as Promise<any>;
const LOGIN = "/api/v1/auth/login",
  SESSION = "/api/v1/auth/session",
  OUT = "/api/v1/sessions/current/revoke",
  SESSIONS = "/api/v1/me/sessions";

test("the gateway with Keycloak", async (t) => {
  const { Page, post, pkce, arrive } = await tool("pages.mjs");
  const people = await tool("test/people.mjs");
  const clock = new Clock();
  const f: Setup = await setup({ clock });
  const unbridge = await bridge(cfg.port);
  t.after(async () => {
    unbridge();
    await people.remove();
    await f.close();
  });
  const browser = () => new Browser(f, undefined as never);
  // From our own address to the provider's page.
  async function begin(b: Browser, query: Record<string, string> = {}, page = new Page()) {
    const q = new URLSearchParams(query).toString();
    const a = await b.ask("GET", LOGIN + (q && "?" + q));
    assert.equal(a.status, 302, JSON.stringify(a.json));
    return page.open(String(a.headers.location));
  }
  // Back from the provider. The web application's server would pass this request on.
  async function back(b: Browser, page: any) {
    assert.ok(page.left, `Still at the provider: ${page.id} ${page.title}`);
    assert.equal(page.left.origin, id.webOrigin);
    const a = await b.ask("GET", page.left.pathname + page.left.search);
    assert.equal(a.status, 302);
    const session = await b.ask("GET", SESSION);
    b.csrf = session.json?.csrf_token ?? "";
    return { to: String(a.headers.location), session };
  }
  async function signIn(who: any, query: Record<string, string> = {}, b = browser()) {
    const page = await begin(b, query);
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    if (page.id === "login-otp") await page.submit("kc-otp-login-form", { otp: people.code() });
    return { b, page, ...(await back(b, page)) };
  }
  const own = (user: string, sql: string) =>
    scoped(f.db, cfg, { actor: internal("usr", user)! }, (tx) => tx.query(sql));
  // The provider's own list of a person's sessions.
  const sessions = (who: { path: string }) => people.kc.get(who.path + "/sessions");

  await t.test("somebody new registers, confirms the address and arrives", async () => {
    const email = people.address("new"),
      b = browser();
    const page = await begin(b, { prompt: "create", return: "/welcome" });
    assert.equal(page.id, "register");
    await page.submit("kc-register-form", { firstName: "Efua", lastName: "Asante", email });
    await people.registered(email);
    await page.open(await people.linkSentTo(email));
    assert.equal(page.id, "login-update-password");
    const password = randomUUID() + randomUUID();
    await page.submit("kc-passwd-update-form", {
      "password-new": password,
      "password-confirm": password,
    });
    const { to, session } = await back(b, page);
    assert.equal(to, id.webOrigin + "/welcome");
    assert.deepEqual(
      [session.json.user.name, session.json.user.email, session.json.user.email_verified],
      ["Efua Asante", email, true],
    );
    assert.deepEqual(
      (await f.mails(email)).map((m) => m.template),
      ["account.welcome"],
    );
  });
  await t.test("a password, and a second factor when it is asked for", async () => {
    const who = await people.account("factor", { app: true });
    const { b, page, session } = await signIn(who);
    // This account has an app, so the provider asks for it anyway.
    assert.ok(session.json.second_factor_at);
    const former = b.session;
    // Asked again: the provider wants proof, not a memory of it.
    clock.pass(61);
    await delay(1000);
    const again = await begin(b, { acr: "mfa", return: "/members" }, page);
    if (!again.left) {
      assert.equal(again.id, "login-otp");
      await again.submit("kc-otp-login-form", { otp: people.code(undefined, 1) });
    }
    const next = await back(b, again);
    assert.equal(next.to, id.webOrigin + "/members");
    assert.notEqual(b.session, former);
    assert.ok(next.session.json.second_factor_at);
  });
  await t.test("a token of the staff realm opens nothing here", async () => {
    const who = await people.account("colleague", { client: people.staff, app: true });
    const page = await people.signIn(who, people.staff);
    await page.submit("kc-otp-login-form", { otp: people.code() });
    const { access_token } = await arrive(people.staff, page);
    assert.match(access_token, /^eyJ/);
    for (const url of [SESSION, SESSIONS, "/api/v1/me/organizations"]) {
      const a = await f.ask(access_token, "GET", url);
      assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"], url);
    }
  });
  await t.test("changing the password at the provider", async () => {
    const who = await people.account("change");
    const { b, page } = await signIn(who);
    const query = { action: "update_password", return: "/settings/security" };
    const form = await begin(b, query, page);
    assert.equal(form.id, "login-update-password");
    const password = randomUUID() + randomUUID();
    await form.submit("kc-passwd-update-form", {
      "password-new": password,
      "password-confirm": password,
    });
    const done = await back(b, form);
    assert.equal(
      done.to,
      id.webOrigin + "/settings/security?action=update_password&action_status=completed",
    );
    const other = await begin(b, query, page);
    await other.submit("kc-passwd-update-form", { "cancel-aia": "true" });
    assert.match((await back(b, other)).to, /action_status=cancelled$/);
  });
  await t.test("renewing the tokens, again and again", async () => {
    const { b, session } = await signIn(await people.account("renew"));
    const user = session.json.user.id as string;
    for (let i = 0; i < 3; i++) {
      await own(user, "UPDATE control.web_sessions SET access_expires_at=now()");
      const all = await Promise.all(Array.from({ length: 5 }, () => b.ask("GET", SESSION)));
      assert.deepEqual([...new Set(all.map((a) => a.status))], [200], "round " + i);
    }
    const { rows } = await own(
      user,
      "SELECT access_expires_at>now()+interval '4 minutes' AS fresh FROM control.web_sessions",
    );
    assert.deepEqual(rows, [{ fresh: true }]);
  });
  await t.test("signing out ends the provider's session too", async () => {
    const who = await people.account("leave");
    const { b, page } = await signIn(who);
    assert.equal((await sessions(who)).length, 1);
    const a = await b.ask("POST", OUT);
    assert.deepEqual([a.status, a.json], [200, { end_session_url: null }]);
    assert.equal((await sessions(who)).length, 0);
    // The same browser has to prove again who it is.
    const next = await begin(b, {}, page);
    assert.equal(next.left, undefined);
    assert.equal(next.title, "Sign in to AgentForge");
  });
  await t.test("the provider's notice arrives before a remembered answer runs out", async () => {
    const who = await people.account("notice");
    const { b } = await signIn(who);
    assert.equal((await b.ask("GET", SESSION)).status, 200);
    await people.kc.post(who.path + "/logout", {});
    let a = await b.ask("GET", SESSION);
    for (let i = 0; i < 30 && a.status === 200; i++) {
      await delay(100);
      a = await b.ask("GET", SESSION);
    }
    assert.deepEqual([a.status, a.code], [401, "auth.session_revoked"]);
    assert.ok(f.lines.some((l) => l.includes('"operation":"receiveLogout","status":200')));
  });
  await t.test("an account that the provider switched off", async () => {
    const who = await people.account("off");
    const { b } = await signIn(who);
    await people.kc.put(who.path, { enabled: false });
    clock.pass(31);
    const a = await b.ask("GET", SESSION);
    assert.deepEqual([a.status, a.code], [401, "auth.session_revoked"]);
  });
  await t.test("a program with a secret, then with its own key, then stopped", async () => {
    const { b } = await signIn(await people.account("programs", { app: true }));
    const org = await b.ask("POST", "/api/v1/orgs", {
      body: { name: "Northwind Labs", slug: "org-" + randomUUID() },
    });
    assert.equal(org.status, 201, JSON.stringify(org.json));
    const url = "/api/v1/orgs/" + org.json.id,
      services = url + "/service-identities";
    const read = async (client: string, credential: Parameters<typeof token>[2]) => {
      const value = await token(id.issuer, client, credential);
      if (!value) return "no token";
      return (await f.ask(value, "GET", url)).status;
    };
    const made = await b.ask("POST", services, {
      body: {
        name: "Release bot",
        kind: "automation",
        allowed_actions: ["organization.read"],
      },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(await read(made.json.client_id, made.json.client_secret), 200);
    const value = (await token(id.issuer, made.json.client_id, made.json.client_secret))!;
    const at = services + "/" + made.json.id;
    const { jwk, privateKey } = pair();
    const next = await b.ask("POST", at + "/rotate", { body: { public_key: jwk } });
    assert.equal(next.status, 200, JSON.stringify(next.json));
    assert.equal(next.json.client_secret, null);
    // The former credential is gone at the provider, and a token from a moment ago opens nothing.
    assert.equal(await read(made.json.client_id, made.json.client_secret), "no token");
    assert.equal((await f.ask(value, "GET", url)).code, "auth.unauthenticated");
    assert.equal(await read(next.json.client_id, privateKey), 200);
    assert.equal(await read(next.json.client_id, pair().privateKey), "no token");
    assert.equal((await b.ask("POST", at + "/disable")).status, 200);
    assert.equal(await read(next.json.client_id, privateKey), "no token");
    const left = await people.kc.get(
      `/${people.customer.realm}/clients?clientId=${next.json.client_id}`,
    );
    assert.deepEqual(left, []);
  });
  await t.test("the command line, approved in the browser", async () => {
    const who = await people.account("cli");
    const { b, page } = await signIn(who);
    const at = `${id.issuer}/protocol/openid-connect`;
    const { verifier, query } = pkce();
    const { body: device } = await post(`${at}/auth/device`, {
      client_id: "forge-cli",
      scope: "openid",
      ...query,
    });
    await page.open(device.verification_uri_complete);
    await page.submit("", { accept: "" });
    assert.equal(page.title, "Device connected");
    const { status, body } = await post(`${at}/token`, {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: "forge-cli",
      device_code: device.device_code,
      code_verifier: verifier,
    });
    assert.equal(status, 200, body.error);
    const cli = () => f.ask(body.access_token, "GET", SESSION);
    assert.equal((await cli()).json.user.email, who.email);
    // An ID token is not a key to the API.
    assert.equal((await f.ask(body.id_token, "GET", SESSION)).code, "auth.unauthenticated");
    const list = await b.ask("GET", SESSIONS);
    assert.deepEqual(
      list.json.data.map((s: { clients: string[] }) => s.clients),
      [["forge-web", "forge-cli"]],
    );
    await b.ask("POST", OUT);
    assert.equal((await cli()).code, "auth.session_revoked");
  });
});
