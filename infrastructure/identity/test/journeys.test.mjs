// Sign-in journeys against the running local identity stack (`pnpm identity:start` first). Every test
// creates its own synthetic account, so they run side by side; the accounts are removed at the end.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { base, variables } from "../cli.mjs";
import {
  arrive,
  claims,
  exchange,
  finish,
  issuer,
  Page,
  pkce,
  plain,
  post,
  random,
  start,
} from "../pages.mjs";
import {
  account,
  address,
  code,
  customer,
  forgotPassword,
  kc,
  linkSentTo,
  registered,
  remove,
  run,
  signIn,
  staff,
} from "./people.mjs";
import { provisionRealm, realms } from "../provision.mjs";
import { secrets } from "../store.mjs";

describe("sign-in journeys", { concurrency: true }, () => {
  after(remove);

  it("shows each realm in its own theme", async () => {
    const pages = await Promise.all([start(customer), start(staff)]);
    assert.deepEqual(
      pages.map((p) => [p.title, /data-audience="(\w+)"/.exec(p.html)?.[1]]),
      [
        ["Sign in to AgentForge", "customer"],
        ["Sign in to the staff console", "staff"],
      ],
    );
    for (const p of pages)
      for (const [, url] of p.html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g))
        assert.equal(new URL(url).origin, new URL(p.url).origin, "a resource from another origin");
  });
  it("registers no client for a stranger", async () => {
    const body = JSON.stringify({ redirect_uris: ["https://example.test/callback"] });
    const headers = { "content-type": "application/json" };
    for (const { realm } of [customer, staff]) {
      const url = issuer(realm) + "/clients-registrations/openid-connect";
      const r = await fetch(url, { method: "POST", headers, body });
      assert.equal(r.status, 403);
      assert.equal((await r.json()).error, "insufficient_scope");
    }
  });
  it("offers customers no application that is for administrators", async () => {
    const who = await account("own"),
      { realm } = customer;
    const redirect = `${base}/admin/${realm}/console/`;
    const page = await start({ realm, id: "security-admin-console", redirect });
    assert.deepEqual([page.left, page.tag("kc-form-login")], [undefined, ""]);
    assert.equal(page.title, "We couldn’t complete that");
    // This one took a password without any page, so it told whether a password is right.
    const ask = (password) =>
      post(`${issuer(realm)}/protocol/openid-connect/token`, {
        grant_type: "password",
        client_id: "admin-cli",
        username: who.email,
        password,
      });
    const [right, wrong] = [await ask(who.password), await ask("not the password")];
    assert.deepEqual(right, wrong);
    assert.ok(right.status >= 400 && !right.body.access_token);
  });
  it("gives an unknown account and a wrong password the same answer", async () => {
    const known = await account("wrong");
    const wrong = { password: "not the password" };
    const [a, b] = await Promise.all([
      signIn({ ...wrong, email: known.email }),
      signIn({ ...wrong, email: `nobody.${run}@northwind.test` }),
    ]);
    assert.match(a.text, /The email or password isn’t right\./);
    assert.equal(a.text, b.text);
  });
  it("asks an enrolled account for its code and records both methods", async () => {
    const page = await signIn(await account("app", { app: true }));
    assert.equal(page.id, "login-otp");
    await page.submit("kc-otp-login-form", { otp: code() });
    const token = await finish(customer, page);
    assert.deepEqual([token.acr, [...token.amr].sort()], ["pwd", ["otp", "pwd"]]);
    assert.equal(token.aud, "forge-api");
  });
  it("proves a second factor when the application asks for one", async () => {
    const page = await signIn(await account("step", { app: true }), customer, {
      acr_values: "mfa",
    });
    await page.submit("kc-otp-login-form", { otp: code() });
    assert.equal((await finish(customer, page)).acr, "mfa");
  });
  it("sets up an authenticator app, and explains a wrong code at the field", async () => {
    const page = await signIn(await account("setup"), customer, { acr_values: "mfa" });
    assert.equal(page.id, "login-config-totp");
    assert.match(page.text, /Name for this app \(optional\)/);
    const field = page.tag("totp");
    for (const part of [
      'inputmode="numeric"',
      'autocomplete="one-time-code"',
      'aria-required="true"',
    ])
      assert.ok(field.includes(part), part);
    await page.submit("kc-totp-settings-form", { totp: "000000" });
    for (const part of [" autofocus", 'aria-invalid="true"', "input-error-totp"])
      assert.ok(page.tag("totp").includes(part), part);
    const shared = /name="totpSecret" value="([^"]+)"/.exec(page.html)[1];
    await page.submit("kc-totp-settings-form", { totp: code(shared) });
    assert.equal((await finish(customer, page)).acr, "mfa");
  });
  it("accepts a saved recovery code once in place of the app", async () => {
    const who = await account("codes", { app: true, steps: ["CONFIGURE_RECOVERY_AUTHN_CODES"] });
    const first = await signIn(who);
    await first.submit("kc-otp-login-form", { otp: code() });
    const codes = /name="generatedRecoveryAuthnCodes" value="([^"]+)"/
      .exec(first.html)[1]
      .split(",");
    await first.submit("kc-recovery-codes-settings-form", {
      kcRecoveryCodesConfirmationCheck: "on",
    });
    await finish(customer, first);

    const page = await signIn(who);
    assert.equal(page.id, "login-otp", "the app stays the first choice");
    await page.submit("kc-select-try-another-way-form", { tryAnotherWay: "on" });
    const choice = [...page.html.matchAll(/<button\s([^>]*)>([\s\S]*?)<\/button>/g)].find(
      ([, , label]) => plain(label).startsWith("Recovery code"),
    );
    await page.submit("", { authenticationExecution: /value="([^"]*)"/.exec(choice[1])[1] });
    assert.equal(page.id, "login-recovery-authn-code-input");
    await page.submit("kc-recovery-code-login-form", { recoveryCodeInput: "WRONGCODE123" });
    assert.match(page.text, /That recovery code isn’t right\./);
    await page.submit("kc-recovery-code-login-form", { recoveryCodeInput: codes[0].trim() });
    assert.ok((await finish(customer, page)).amr.includes("otp"));
  });
  it("resets a password, once per link, and returns to the application", async () => {
    const { email } = await account("reset");
    const page = await forgotPassword(email);
    const link = await linkSentTo(email);
    await page.open(link);
    const password = random();
    await page.submit("kc-passwd-update-form", {
      "password-new": password,
      "password-confirm": password,
    });
    await finish(customer, page);

    const used = await new Page().open(link);
    const damaged = await new Page().open(
      `${issuer(customer.realm)}/login-actions/action-token?key=damaged`,
    );
    assert.equal(used.title, "This link no longer works");
    assert.equal(used.text, damaged.text, "one answer, whatever the reason");
    assert.ok(used.html.includes(`href="${variables.WEB_ORIGIN}/auth/sign-in"`));
  });
  it("keeps the second factor during a password reset", async () => {
    const { email } = await account("resetapp", { app: true });
    await forgotPassword(email);
    const page = await new Page().open(await linkSentTo(email));
    assert.equal(page.id, "login-otp");
    await page.submit("kc-otp-login-form", { otp: code() });
    assert.equal(page.id, "login-update-password");
  });
  it("answers the same for a known and an unknown address after a reset request", async () => {
    const { email } = await account("ask");
    const [a, b] = await Promise.all([
      forgotPassword(email),
      forgotPassword(`nobody.${run}@northwind.test`),
    ]);
    assert.match(a.text, /If an account uses that address/);
    assert.equal(a.text, b.text);
  });
  it("introduces a required profile step in plain text", async () => {
    const page = await signIn(await account("profile", { steps: ["UPDATE_PROFILE"] }));
    assert.match(page.text, /We need your name before you continue\./);
    assert.doesNotMatch(page.html, /class="af-alert/);
  });
  it("says how long to wait for another confirmation email", async () => {
    const email = address("waiting");
    const page = await start(customer, { prompt: "create" });
    await page.submit("kc-register-form", { firstName: "Ama", lastName: "Mensah", email });
    await registered(email);
    assert.equal(page.title, "Check your inbox");
    await page.follow(/login-actions\/required-action/);
    const box = /<div class="af-alert[^>]*>/.exec(page.html)?.[0] ?? "";
    const seconds = Number(/data-af-cooldown="(\d+)"/.exec(box)?.[1]);
    assert.ok(seconds > 0 && seconds <= 30, box);
    assert.match(box, /is-info" role="status"/);
    assert.match(
      page.text,
      new RegExp(`Wait ${seconds} seconds? before you ask for another link\\.`),
    );
    // The page works without its script: Keycloak decides whether another email is sent.
    assert.match(page.tag("kc-resend"), / href="[^"]+"/);
    assert.match(page.html, /<script src="[^"]+\/js\/cooldown\.js\?v=/);
  });
  it("explains a sign-in that is no longer open in this browser", async () => {
    const page = await signIn(await account("elsewhere", { steps: ["UPDATE_PROFILE"] }));
    page.cookies.clear();
    await page.open(page.url);
    assert.equal(page.status, 400);
    assert.match(page.text, /no longer open in this browser.+you can sign in now/);
    assert.match(page.tag("backToApplication"), / href="[^"]+"/);
  });
  it("connects a device only after the person allows what is listed", async () => {
    const { verifier, query } = pkce();
    const at = `${issuer(customer.realm)}/protocol/openid-connect`;
    const request = { client_id: "forge-cli", scope: "openid", ...query };
    const { body: device } = await post(`${at}/auth/device`, request);
    const who = await account("device");
    const page = await new Page().open(device.verification_uri);
    await page.submit("kc-user-verify-device-user-code-form", {
      device_user_code: device.user_code,
    });
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    const listed = ["See your name", "See your email address", "Work in AgentForge as you"];
    const places = listed.map((line) => page.text.indexOf(line));
    assert.ok(!places.includes(-1), "every item is listed");
    assert.deepEqual(
      places,
      places.toSorted((x, y) => x - y),
      "who you are comes before what it may do",
    );
    const exchange = {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: "forge-cli",
      device_code: device.device_code,
      code_verifier: verifier,
    };
    const early = await post(`${at}/token`, exchange);
    assert.equal(early.body.error, "authorization_pending");
    await page.submit("", { accept: "" });
    assert.equal(page.title, "Device connected");
    // Keycloak asks a device to wait between two requests.
    await new Promise((r) => setTimeout(r, device.interval * 1000 + 200));
    const { status, body } = await post(`${at}/token`, exchange);
    assert.equal(status, 200, body.error);
    const token = claims(body.access_token);
    assert.deepEqual([token.aud, token.azp, token.email], ["forge-api", "forge-cli", who.email]);
  });
  it("requires a second factor from every staff account and offers no recovery codes", async () => {
    const enrolled = await signIn(await account("sam", { client: staff, app: true }), staff);
    assert.equal(enrolled.id, "login-otp");
    assert.equal(enrolled.tag("try-another-way"), "");
    await enrolled.submit("kc-otp-login-form", { otp: code() });
    assert.equal((await finish(staff, enrolled)).acr, "mfa");
    // Nobody can add one on the way, and asking for less does not give less.
    for (const [name, query] of [
      ["new", {}],
      ["low", { acr_values: "pwd" }],
    ]) {
      const page = await signIn(await account(name, { client: staff }), staff, query);
      assert.deepEqual([page.id, page.title], ["error", "Add your passkey first"], name);
      assert.match(page.text, /Set up your AgentForge staff account/);
    }
  });
  for (const [realm, client] of Object.entries({ customer, staff }))
    it(`accepts a refresh token of the ${realm} realm once, and nothing after it comes back`, async () => {
      const who = await account("renew", { client, app: true });
      const page = await signIn(who, client);
      await page.submit("kc-otp-login-form", { otp: code() });
      const first = await arrive(client, page);
      const renew = ({ refresh_token }) =>
        exchange(client, { grant_type: "refresh_token", refresh_token });
      const second = await renew(first);
      assert.notEqual(second.refresh_token, first.refresh_token);
      const facts = ({ access_token }) => {
        const { sub, sid, acr, amr, auth_time } = claims(access_token);
        return { sub, sid, acr, amr: [...amr].sort(), auth_time };
      };
      assert.deepEqual(facts(second), facts(first), "how somebody signed in stays the same");
      const third = await renew(second);
      // Two people hold it now, and nobody can tell which of them is the right one.
      await assert.rejects(renew(second), /400 invalid_grant/);
      await assert.rejects(renew(third), /400 invalid_grant/);
    });
  it("ends on a signed-out page with a way back in both realms", async () => {
    for (const { realm } of [customer, staff]) {
      const page = await new Page().open(`${issuer(realm)}/protocol/openid-connect/logout`);
      await page.submit("kc-logout-confirm");
      assert.equal(page.title, "You’re signed out");
      assert.match(page.text, /Sign in again/);
    }
  });
  it("lets several people sign out of a new staff realm at the same moment", async () => {
    // Keycloak makes some things only when somebody needs them for the first time.
    const [, file] = realms();
    const realm = "agentforge-new-staff";
    const path = "/" + realm;
    await kc.del(path, undefined, [404]);
    await provisionRealm(kc, { ...file, realm, groups: [], users: [] }, variables, secrets(), {});
    try {
      const out = `${issuer(realm)}/protocol/openid-connect/logout`;
      const pages = await Promise.all(Array.from({ length: 6 }, () => new Page().open(out)));
      for (const page of pages) await page.submit("kc-logout-confirm");
      assert.deepEqual([...new Set(pages.map((p) => p.title))], ["You’re signed out"]);
    } finally {
      await kc.del(path);
    }
  });
  it("refuses an address the application never registered", async () => {
    const page = await start({ ...customer, redirect: `${variables.WEB_ORIGIN}/elsewhere` });
    assert.equal(page.left, undefined);
    assert.equal(page.title, "We couldn’t complete that");
  });
});
