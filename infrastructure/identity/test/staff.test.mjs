// The staff realm exactly as its file says. A developer's machine lets an authenticator app do, so the
// strict rules get a realm of their own here, which is gone at the end. The question everywhere is what
// somebody can do who has found out a password, or a password and a code.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { base, variables } from "../cli.mjs";
import { arrive, finish, issuer, Page, pkce, post, random, start } from "../pages.mjs";
import { drift, provisionRealm, realms } from "../provision.mjs";
import { secrets } from "../store.mjs";
import { Passkey } from "./passkey.mjs";
import {
  account,
  code,
  factors,
  kc,
  openLink,
  remove,
  sendLink,
  signIn,
  staff,
} from "./people.mjs";

const realm = "agentforge-strict-staff";
const at = "/" + realm;
const console_ = { ...staff, realm };
const file = { ...realms()[1], realm, groups: [], users: [] };
const { STAFF_MINIMUM_ACR: _, ...strict } = variables;

const refused = (page) =>
  assert.deepEqual([page.id, page.title], ["error", "Add your passkey first"], page.url);
const answerCode = (page) => page.submit("kc-otp-login-form", { otp: code() });
const choose = (page, password) =>
  page.submit("kc-passwd-update-form", { "password-new": password, "password-confirm": password });
// Somebody who works here: a password, an app or not, and a passkey from a link.
async function colleague(name, app = 0) {
  const who = await account(name, { client: console_, app });
  const key = new Passkey();
  await key.register(await openLink(await sendLink(who, console_, ["webauthn-register"])));
  return { ...who, key };
}

before(async () => {
  await kc.del(at, undefined, [404]);
  await provisionRealm(kc, file, strict, secrets(), {});
});
after(async () => {
  await remove();
  await kc.del(at);
});

describe("a staff account without a passkey", { concurrency: true }, () => {
  // The later ones ask for less than the console does, or for a page that adds or changes something.
  const attempts = {
    "as the console asks": {},
    "asking for a password only": { acr_values: "pwd" },
    "asking for an app": { acr_values: "mfa" },
    "asking for a passkey page": { acr_values: "mfa", kc_action: "webauthn-register" },
    "asking for an app's page": { acr_values: "mfa", kc_action: "CONFIGURE_TOTP" },
    "asking for a new password": { acr_values: "mfa", kc_action: "UPDATE_PASSWORD" },
  };
  for (const app of [0, 1])
    for (const [i, [how, query]] of Object.entries(attempts).entries())
      it(`opens nothing with a password${app ? " and a code" : ""}, ${how}`, async () => {
        const who = await account(`try${app}${i}`, { client: console_, app });
        const page = await signIn(who, console_, query);
        if (app) {
          assert.equal(page.id, "login-otp");
          await answerCode(page);
        }
        refused(page);
        assert.deepEqual(await factors(who), app ? ["otp", "password"] : ["password"]);
      });
  it("does not even see a sign-in page when a request insists on less", async () => {
    for (const acr of ["pwd", "mfa"]) {
      const claims = JSON.stringify({ id_token: { acr: { essential: true, values: [acr] } } });
      const page = await start(console_, { claims });
      assert.deepEqual(
        [page.status, page.id, page.title, page.tag("kc-form-login")],
        [400, "error", "We couldn’t complete that", ""],
        acr,
      );
    }
  });
  for (const app of [0, 1])
    it(`does not carry out a command either, with a password${app ? " and a code" : ""}`, async () => {
      const { verifier, query } = pkce();
      const client_id = "forge-admin-ceremony";
      const url = `${issuer(realm)}/protocol/openid-connect`;
      const asked = { client_id, scope: "openid", acr_values: "mfa", ...query };
      const { body: device } = await post(url + "/auth/device", asked);
      const who = await account("command" + app, { client: console_, app });
      const page = await new Page().open(device.verification_uri_complete);
      if (page.tag("kc-user-verify-device-user-code-form"))
        await page.submit("kc-user-verify-device-user-code-form", {
          device_user_code: device.user_code,
        });
      await page.submit("kc-form-login", { username: who.email, password: who.password });
      if (app) await answerCode(page);
      refused(page);
      const { status, body } = await post(url + "/token", {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        client_id,
        device_code: device.device_code,
        code_verifier: verifier,
      });
      assert.equal(status, 400);
      assert.equal(body.access_token, undefined);
      assert.deepEqual(await factors(who), app ? ["otp", "password"] : ["password"]);
    });
  it("finds none of Keycloak's own applications open", async () => {
    const who = await account("own", { client: console_ });
    for (const [id, redirect] of [
      ["account", `${issuer(realm)}/account/`],
      ["account-console", `${issuer(realm)}/account/`],
      ["security-admin-console", `${base}/admin/${realm}/console/`],
    ]) {
      const page = await start({ realm, id, redirect });
      assert.deepEqual([page.left, page.tag("kc-form-login")], [undefined, ""], id);
      assert.equal(page.title, "We couldn’t complete that", id);
    }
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
  it("is not opened by a setup that somebody left halfway, and its link works again", async () => {
    const who = await account("halfway", { client: console_, invited: true });
    const link = await sendLink(who, console_, file.requiredActions);
    const first = await openLink(link);
    const password = random();
    await choose(first, password);
    assert.equal(first.id, "webauthn-register");
    assert.deepEqual(await factors(who), ["password"]);
    // The browser is closed here, and somebody tries what they have seen being typed.
    for (let i = 0; i < 3; i++) {
      refused(await signIn({ ...who, password }, console_));
      // Keycloak takes two attempts in the same second for a program.
      await new Promise((r) => setTimeout(r, 1100));
    }
    // Now it takes nobody for a while. That keeps nobody from the link, which begins from the start.
    const attempts = `/${realm}/attack-detection/brute-force/users/${who.path.split("/").at(-1)}`;
    assert.partialDeepStrictEqual(await kc.get(attempts), { numFailures: 3, disabled: true });
    const next = await openLink(link);
    assert.equal(next.id, "login-update-password");
    const own = random();
    await choose(next, own);
    const key = new Passkey();
    await key.register(next);
    // The third one is the digest of the former password, so that nobody chooses it again.
    assert.deepEqual(await factors(who), ["password", "password-history", "webauthn"]);
    // It has done its work and is worth nothing now.
    const again = await new Page().open(link);
    assert.deepEqual([again.id, again.title], ["error", "This link no longer works"]);
    const early = await signIn({ ...who, password: own }, console_);
    assert.equal(early.id, "login", "The pause is not over");
    await kc.del(attempts);
    const page = await signIn({ ...who, password: own }, console_);
    await key.use(page);
    assert.equal((await finish(console_, page)).acr, "phr");
  });
});

describe("a staff account with a passkey", { concurrency: true }, () => {
  it("opens with the passkey", async () => {
    const who = await colleague("plain");
    const page = await signIn(who, console_);
    await who.key.use(page);
    const token = await finish(console_, page);
    assert.deepEqual([token.acr, [...token.amr].sort()], ["phr", ["hwk", "pwd"]]);
  });
  it("still asks for it after an app's code, whatever the request says", async () => {
    const who = await colleague("both", 1);
    const page = await signIn(who, console_, { acr_values: "mfa" });
    assert.equal(page.id, "login-otp");
    await answerCode(page);
    assert.equal(page.id, "webauthn-authenticate");
    await who.key.use(page);
    assert.equal((await finish(console_, page)).acr, "phr");
  });
  it("adds another one from the console", async () => {
    const who = await colleague("spare");
    const page = await signIn(who, console_, { kc_action: "webauthn-register" });
    await who.key.use(page);
    await new Passkey("Spare key").register(page);
    assert.equal(page.left.searchParams.get("kc_action_status"), "success");
    await arrive(console_, page);
    assert.deepEqual(await factors(who), ["password", "webauthn", "webauthn"]);
  });
  it("changes neither its name nor its address nor anything else on Keycloak's pages", async () => {
    // A customer sees the name when a member of staff asks for access.
    const who = await colleague("same");
    const facts = async () => {
      const { firstName, lastName, email, username, attributes } = await kc.get(who.path);
      return { firstName, lastName, email, username, attributes, factors: await factors(who) };
    };
    const earlier = await facts();
    const [{ id }] = (await kc.get(who.path + "/credentials")).filter((c) => c.type === "webauthn");
    const page = await signIn(who, console_);
    await who.key.use(page);
    await arrive(console_, page);
    const refusedAt = (action) => {
      assert.ok(page.left, `${action} led to ${page.id}: ${page.title}`);
      assert.equal(page.left.searchParams.get("kc_action_status"), "error", action);
    };
    for (const action of [
      "UPDATE_PROFILE",
      "VERIFY_PROFILE",
      "UPDATE_EMAIL",
      "CONFIGURE_TOTP",
      "CONFIGURE_RECOVERY_AUTHN_CODES",
      "webauthn-register-passwordless",
      "delete_credential:" + id,
    ]) {
      await start(console_, { kc_action: action }, page);
      refusedAt(action);
    }
    // Keycloak asks for a new sign-in before this one, unless the last one was in the same second. The
    // test always takes that way, and it leads to nothing either.
    await start(console_, { kc_action: "delete_account", prompt: "login" }, page);
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    await who.key.use(page);
    refusedAt("delete_account");
    assert.deepEqual(await facts(), earlier);
  });
});

it("a client or a step that somebody switched on by hand is reported", async () => {
  const differs = () => drift(kc, file, strict, secrets());
  assert.deepEqual(await differs(), []);
  await kc.post(at + "/clients", { clientId: "added-by-hand", protocol: "openid-connect" });
  const step = at + "/authentication/required-actions/CONFIGURE_TOTP";
  await kc.put(step, { ...(await kc.get(step)), enabled: true });
  assert.deepEqual(await differs(), [
    "client added-by-hand is not in the file",
    "required action CONFIGURE_TOTP is not in the file",
  ]);
  // Applying the file again takes the step away. The client stays until somebody has looked at it.
  await provisionRealm(kc, file, strict, secrets(), {}, true);
  assert.deepEqual(await differs(), ["client added-by-hand is not in the file"]);
});
