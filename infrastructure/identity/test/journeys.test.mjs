// Sign-in journeys against the running local identity stack (`pnpm identity:start` first). Every test
// creates its own synthetic account, so they run side by side; the accounts are removed at the end.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { variables } from "../cli.mjs";
import { claims, finish, issuer, Page, pkce, plain, post, random, start } from "../pages.mjs";
import {
  account,
  code,
  customer,
  forgotPassword,
  linkSentTo,
  remove,
  run,
  signIn,
  staff,
} from "./people.mjs";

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
    const fresh = await signIn(await account("new", { client: staff }), staff);
    assert.equal(fresh.id, "login-config-totp");
    const lower = await start(staff, { acr_values: "pwd" });
    await lower.submit("kc-form-login", await credentials("low"));
    assert.equal(lower.id, "login-config-totp", "asking for less does not give less");
  });
  it("ends on a signed-out page with a way back in both realms", async () => {
    for (const { realm } of [customer, staff]) {
      const page = await new Page().open(`${issuer(realm)}/protocol/openid-connect/logout`);
      await page.submit("kc-logout-confirm");
      assert.equal(page.title, "You’re signed out");
      assert.match(page.text, /Sign in again/);
    }
  });
  it("refuses an address the application never registered", async () => {
    const page = await start({ ...customer, redirect: `${variables.WEB_ORIGIN}/elsewhere` });
    assert.equal(page.left, undefined);
    assert.equal(page.title, "We couldn’t complete that");
  });
});

async function credentials(name) {
  const { email, password } = await account(name, { client: staff });
  return { username: email, password };
}
