// The messages Keycloak sends, from real journeys on the running local stack to the mail catcher.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { finish, random, start } from "../pages.mjs";
import { Passkey } from "./passkey.mjs";
import {
  account,
  address,
  code,
  customer,
  forgotPassword,
  kc,
  letters,
  openLink,
  Page,
  registered,
  remove,
  sendLink,
  signIn,
  staff,
} from "./people.mjs";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Exactly this many messages, also a moment later.
async function exactly(email, count) {
  await letters(email, count);
  await pause(700);
  const found = await letters(email, count);
  assert.deepEqual(found.length, count, found.map((l) => l.subject).join(" | "));
  return found;
}
const looks = (letter, audience = "customer") => {
  const { text, html, from } = letter;
  assert.equal(
    from,
    audience === "staff" ? "no-reply@staff.agentforge.test" : "no-reply@agentforge.test",
  );
  assert.match(html, /<h1[^>]*>[^<]+<\/h1>/);
  assert.match(html, /Local development/);
  assert.match(html, /prefers-color-scheme:dark/);
  assert.doesNotMatch(html, /<img|<script|src="http|FreeMarker/);
  // Nothing is left of the template language, and no message key is shown instead of its text.
  for (const part of [text, html]) assert.doesNotMatch(part, /\$\{|<#|\baf\.[a-z]|\{\d\}/);
};
const choose = (page, password = random()) =>
  page.submit("kc-passwd-update-form", { "password-new": password, "password-confirm": password });
const register = async (email, first = "Ama", last = "Mensah") => {
  const page = await start(customer, { prompt: "create" });
  return page.submit("kc-register-form", { firstName: first, lastName: last, email });
};

describe("messages of the identity provider", { concurrency: true }, () => {
  after(remove);

  it("verifies a new address without repeating the name somebody typed", async () => {
    const email = address("signup");
    const page = await register(email, "Win a prize", "at example");
    const [letter] = await exactly(email, 1);
    await registered(email);
    looks(letter);
    assert.equal(letter.subject, "Verify your email address for AgentForge");
    assert.match(letter.text, /The link expires after 1 hour\./);
    assert.doesNotMatch(letter.text + letter.html, /prize|Hi/);
    await page.open(letter.link);
    await choose(page);
    await finish(customer, page);
    const [password] = await exactly(email, 2);
    looks(password);
    assert.equal(password.subject, "Your AgentForge sign-in details changed");
    assert.match(password.text, /Your account has a new password/);
    assert.match(password.text, /Hi Win a prize,/);
    const again = await new Page().open(letter.link);
    assert.notEqual(again.id, "login-update-password", "the link opens nothing twice");
  });
  it("sends a reset link and one notice after the change", async () => {
    const { email } = await account("mailreset");
    await forgotPassword(email);
    const [letter] = await exactly(email, 1);
    looks(letter);
    assert.equal(letter.subject, "Reset your AgentForge password");
    assert.match(letter.text, /Hi Ama,/);
    assert.match(letter.text, /works once and expires after 30 minutes\./);
    const page = await new Page().open(letter.link);
    const password = random();
    await choose(page, password);
    const all = await exactly(email, 2);
    looks(all[0]);
    assert.match(
      all[0].text,
      /Your account has a new password[\s\S]*Time: \d+ \w+ \d{4}, \d\d:\d\d UTC/,
    );
    assert.match(all[0].text, /Wasn’t you\?/);
    for (const l of all) assert.ok(!(l.text + l.html).includes(password), "never the password");
  });
  it("answers a reset request for an unknown address with no message at all", async () => {
    const email = address("nobodyhere");
    await forgotPassword(email);
    await pause(700);
    assert.equal((await letters(email, 0)).length, 0);
  });
  it("tells about an added app, about recovery codes and about a removed app", async () => {
    const who = await account("factors", { steps: ["CONFIGURE_RECOVERY_AUTHN_CODES"] });
    const page = await signIn(who, customer, { acr_values: "mfa" });
    const shared = /name="totpSecret" value="([^"]+)"/.exec(page.html)[1];
    await page.submit("kc-totp-settings-form", { totp: code(shared) });
    const [app] = await exactly(who.email, 1);
    looks(app);
    assert.match(app.text, /An authenticator app was added/);
    await page.submit("kc-recovery-codes-settings-form", {
      kcRecoveryCodesConfirmationCheck: "on",
    });
    await finish(customer, page);
    const [codes] = await exactly(who.email, 2);
    assert.match(codes.text, /New recovery codes were created/);
    const [{ id }] = (await kc.get(who.path + "/credentials")).filter((c) => c.type === "otp");
    const next = await start(
      customer,
      { kc_action: "delete_credential:" + id, acr_values: "mfa" },
      page,
    );
    if (next.id === "login-otp") await next.submit("kc-otp-login-form", { otp: code(shared, 1) });
    await next.submit("", { accept: "" });
    const [gone] = await exactly(who.email, 3);
    looks(gone);
    assert.equal(gone.subject, "A sign-in method was removed from your AgentForge account");
    assert.match(gone.text, /An authenticator app was removed/);
  });
  it("says once that sign-in is paused, and nothing about a single wrong password", async () => {
    const { email } = await account("paused");
    const wrong = { email, password: "not the password" };
    await signIn(wrong);
    await pause(500);
    assert.equal((await letters(email, 0)).length, 0);
    for (let i = 0; i < 6; i++) await signIn(wrong);
    const [letter] = await exactly(email, 1);
    looks(letter);
    assert.equal(letter.subject, "Sign-in to your AgentForge account is paused");
  });
  it("changes the address only after the new one is confirmed", async () => {
    const who = await account("moving");
    const page = await signIn(who);
    await finish(customer, page);
    await start(customer, { kc_action: "UPDATE_EMAIL" }, page);
    const next = address("moved");
    await page.submit("kc-update-email-form", { email: next });
    assert.equal(page.title, "Check your new inbox");
    const [letter] = await exactly(next, 1);
    looks(letter);
    assert.equal(letter.subject, "Confirm your new AgentForge email address");
    assert.doesNotMatch(letter.text, /Hi/);
    assert.equal((await kc.get(who.path)).email, who.email, "unchanged until the link is opened");
    await new Page().open(letter.link);
    const changed = await kc.get(who.path);
    assert.deepEqual([changed.email, changed.emailVerified], [next, true]);
  });
  for (const [client, audience, subject, asked, steps] of [
    [
      customer,
      "customer",
      "Finish securing your AgentForge account",
      ["CONFIGURE_TOTP", "UPDATE_PASSWORD"],
      "Set up an authenticator app, Choose a new password",
    ],
    // What the relay sends to somebody who was invited. An app is no longer among the steps for staff.
    [
      staff,
      "staff",
      "Set up your AgentForge staff account",
      ["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"],
      "Verify your email address, Choose a new password, Add a passkey",
    ],
  ])
    it(`names the steps an administrator asks for (${audience})`, async () => {
      const who = await account("asked", { client });
      await kc.put(who.path + "/execute-actions-email", asked);
      const [letter] = await exactly(who.email, 1);
      looks(letter, audience);
      assert.equal(letter.subject, subject);
      assert.ok(letter.text.includes(`Steps: ${steps}\n`), letter.text);
      assert.match(letter.text, /expires after 4 hours\./);
      for (const own of [/platform administration/, /Staff accounts have no recovery codes\./])
        assert.equal(own.test(letter.text), audience === "staff");
    });
  it("speaks to staff in their own words", async () => {
    const who = await account("staffkey", { client: staff });
    await new Passkey().register(await openLink(await sendLink(who, staff, ["webauthn-register"])));
    const [letter] = await exactly(who.email, 2);
    looks(letter, "staff");
    assert.match(letter.text, /A passkey was added/);
    assert.match(letter.text, /Tell AgentForge platform security right away\./);
    assert.doesNotMatch(letter.text, /Forgot password/);
  });
  it("leaves out a first name that is not plainly a name", async () => {
    const who = await account("odd");
    await kc.put(who.path, {
      firstName: "Visit example.com now",
      lastName: "Mensah",
      email: who.email,
    });
    await forgotPassword(who.email);
    const [letter] = await exactly(who.email, 1);
    assert.match(letter.text, /\nHi,\n/);
    assert.doesNotMatch(letter.text + letter.html, /example\.com/);
  });
});
