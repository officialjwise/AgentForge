// Signing in with Google and GitHub, from the gateway through Keycloak to a simulated provider and
// back (`pnpm identity:start` first). For this the test makes a realm of its own and removes it.
import "./simulated-realm";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Browser } from "../integration/browser";
import { id, setup, type Setup } from "../integration/setup";
import { Clock } from "../issuer";
import { client, providers, realm, Simulated, type Someone } from "./simulated";
const tool = (name: string) =>
  import(pathToFileURL(resolve("../../infrastructure/identity", name)).href) as Promise<any>;

test("signing in with Google and GitHub", async (t) => {
  const { Page, post, start } = await tool("pages.mjs");
  const people = await tool("test/people.mjs");
  const { provisionRealm, realms } = await tool("provision.mjs");
  const { base, variables } = await tool("cli.mjs");
  const { secrets } = await tool("store.mjs");
  const simulated = new Simulated();
  const address = await simulated.start();
  const [customer] = realms();
  // What an interrupted run left behind.
  await people.kc.del("/" + realm).catch(() => undefined);
  const made = await provisionRealm(
    people.kc,
    {
      ...customer,
      realm,
      identityProviders: providers(address, customer.identityProviders),
      groups: [],
      users: [],
    },
    variables,
    {
      ...secrets(),
      KC_GOOGLE_CLIENT_ID: client.id,
      KC_GOOGLE_CLIENT_SECRET: client.secret,
      KC_GITHUB_CLIENT_ID: client.id,
      KC_GITHUB_CLIENT_SECRET: client.secret,
    },
    {},
  );
  const f: Setup = await setup({ clock: new Clock() });
  t.after(async () => {
    simulated.stop();
    await people.kc.del("/" + realm);
    await f.close();
  });
  assert.deepEqual(made.providers, { google: "configured", github: "configured" });
  const account = (name: string, options = {}) =>
    people.account(name, { client: { realm }, ...options });
  let last = 1000;
  const someone = (email: string, name = "Kofi Boateng"): Someone => ({
    id: String(++last),
    name,
    email,
  });
  const connected = (who: { path: string }): Promise<any[]> =>
    people.kc.get(who.path + "/federated-identity");
  const subjects = async (email: string, n: number) =>
    (await people.letters(email, n)).map((l: { subject: string }) => l.subject);

  // From our own address to Keycloak's page, or straight on to the provider.
  async function begin(query = "", b = new Browser(f, undefined as never), page = new Page()) {
    const a = await b.ask("GET", "/api/v1/auth/login" + query);
    assert.equal(a.status, 302, JSON.stringify(a.json));
    await page.open(String(a.headers.location));
    return { b, page };
  }
  async function arrive({ b, page }: { b: Browser; page: any }) {
    assert.ok(page.left, `Still at Keycloak: ${page.id} ${page.title}`);
    assert.equal(page.left.origin, id.webOrigin);
    const a = await b.ask("GET", page.left.pathname + page.left.search);
    assert.equal(a.status, 302);
    const { json } = await b.ask("GET", "/api/v1/auth/session");
    b.csrf = json.csrf_token ?? "";
    return { to: String(a.headers.location), session: json };
  }
  async function password(who: { email: string; password: string }, at: { page: any }) {
    await at.page.submit("kc-form-login", { username: who.email, password: who.password });
    if (at.page.id === "login-otp")
      await at.page.submit("kc-otp-login-form", { otp: people.code() });
  }

  // What Keycloak's own account page does for whoever is signed in there.
  async function accountPage(page: any) {
    const own = { realm, id: "account-console", redirect: `${base}/realms/${realm}/account/` };
    const { url, verifier } = await start(own, {}, page);
    const { body } = await post(`${base}/realms/${realm}/protocol/openid-connect/token`, {
      grant_type: "authorization_code",
      code: new URL(url).searchParams.get("code"),
      redirect_uri: own.redirect,
      code_verifier: verifier,
      client_id: own.id,
    });
    const headers = { authorization: "Bearer " + body.access_token, accept: "application/json" };
    return (method: string, path: string) => fetch(own.redirect + path, { method, headers });
  }

  await t.test("both are offered, GitHub first", async () => {
    const { b, page } = await begin();
    const buttons = [...page.html.matchAll(/id="social-(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(buttons, ["github", "google"]);
    const { json } = await b.ask("GET", "/api/v1/auth/providers");
    assert.deepEqual(
      json.methods.filter((m: any) => m.available).map((m: any) => m.id),
      ["password", "google", "github"],
    );
  });
  for (const [provider, scope] of [
    ["google", "openid email profile"],
    ["github", "read:user user:email"],
  ] as const)
    await t.test("somebody new comes from " + provider, async () => {
      const who = someone(people.address(provider));
      const at = await begin("?return=/welcome&provider=" + provider);
      const asked = at.page.left.searchParams;
      assert.deepEqual(asked.get("scope").split(/[ ,]/).sort(), scope.split(" ").sort());
      assert.equal(
        asked.get("redirect_uri"),
        `${base}/realms/${realm}/broker/${provider}/endpoint`,
      );
      await simulated.approve(at.page, who);
      // The provider's word is not enough: AgentForge sends its own message to the address.
      assert.equal(at.page.id, "login-verify-email");
      await at.page.open(await people.linkSentTo(who.email));
      const { to, session } = await arrive(at);
      assert.equal(to, id.webOrigin + "/welcome");
      const { user } = session;
      assert.deepEqual([user.name, user.email, user.email_verified], [who.name, who.email, true]);

      const again = await begin("?provider=" + provider);
      await simulated.approve(again.page, who);
      assert.equal((await arrive(again)).session.user.id, user.id);
      const sent = (await f.mails(who.email)).map((m) => m.template);
      assert.deepEqual(sent, ["account.welcome"]);

      // Signing out ends the session here and at Keycloak. The one at the provider is the person's own.
      const out = await again.b.ask("POST", "/api/v1/sessions/current/revoke");
      assert.deepEqual([out.status, out.json], [200, { end_session_url: null }]);
      assert.equal((await again.b.ask("GET", "/api/v1/auth/session")).status, 401);
      await begin("", again.b, again.page);
      assert.deepEqual([again.page.left, again.page.id], [undefined, "login"]);
    });
  await t.test("somebody who began on Keycloak's own page", async () => {
    // AgentForge hears of an account when somebody signs in here with it, and not before.
    const who = someone(people.address("detour"));
    const own = { realm, id: "account-console", redirect: `${base}/realms/${realm}/account/` };
    const page = await start(own, { kc_idp_hint: "google" });
    await simulated.approve(page, who);
    assert.equal(page.id, "login-verify-email");
    await page.open(await people.linkSentTo(who.email));
    assert.ok(page.url.startsWith(own.redirect), page.title);
    assert.deepEqual(await f.mails(who.email), []);

    const at = await begin("?provider=google");
    await simulated.approve(at.page, who);
    const { user } = (await arrive(at)).session;
    assert.deepEqual([user.email, user.email_verified], [who.email, true]);
    const sent = (await f.mails(who.email)).map((m) => m.template);
    assert.deepEqual(sent, ["account.welcome"]);
  });
  await t.test("an address that no message can reach", async () => {
    // The local mail catcher refuses it, as it takes only .test addresses.
    const at = await begin("?provider=google");
    await simulated.approve(at.page, someone(people.address("lost").replace(/test$/, "example")));
    assert.equal(at.page.left, undefined);
    assert.match(at.page.text, /We couldn’t send the email\. Try again in a few minutes/);
  });
  await t.test("a provider that does not know the whole name", async () => {
    const who = someone(people.address("mononym"), "Kwame");
    const at = await begin("?provider=github");
    await simulated.approve(at.page, who);
    assert.equal(at.page.id, "idp-review-user-profile");
    await at.page.submit("kc-idp-review-profile-form", { lastName: "Owusu" });
    assert.equal(at.page.id, "login-verify-email");
    await at.page.open(await people.linkSentTo(who.email));
    assert.equal((await arrive(at)).session.user.name, "Kwame Owusu");
  });
  await t.test("an address that already has an account", async () => {
    const ama = await account("known");
    const at = await begin("?provider=github");
    await simulated.approve(at.page, someone(ama.email));
    assert.equal(at.page.id, "login-idp-link-confirm");
    await at.page.submit("kc-register-form", { submitAction: "linkAccount" });
    assert.equal(at.page.id, "login-idp-link-email");
    // Whoever has an account at the provider still has to read this address, or know the password.
    // The link may be opened on another device. The browser that began then has to go on.
    const phone = await new Page().open(await people.linkSentTo(ama.email));
    assert.match(phone.text, /Connect the GitHub account person-\d+ to your AgentForge account\?/);
    await phone.follow(/action-token/);
    assert.match(phone.text, /Go back to the browser you started in/);
    assert.deepEqual([phone.left, await connected(ama)], [undefined, []]);
    await at.page.follow(/first-broker-login/);
    assert.equal((await arrive(at)).session.user.name, "Ama Mensah");
    assert.deepEqual(
      (await connected(ama)).map((x) => x.identityProvider),
      ["github"],
    );
    const later = await new Page().open(await people.linkSentTo(ama.email));
    assert.match(later.text, /This link was used before/);
  });
  await t.test("turning back at the provider", async () => {
    const at = await begin("?provider=google");
    await simulated.cancel(at.page);
    assert.equal(at.page.id, "login");
    assert.match(at.page.text, /Google didn’t confirm the sign-in\. Try again, or use another way/);
    await password(await account("undecided"), at);
    await arrive(at);
  });
  await t.test("a provider that is down, or does not know this application", async () => {
    for (const down of [true, false]) {
      const at = await begin("?provider=github");
      const to = new URL(at.page.left.searchParams.get("redirect_uri"));
      to.search = String(
        new URLSearchParams({ code: "unknown", state: at.page.left.searchParams.get("state") }),
      );
      simulated.down = down;
      await at.page.open(to.href);
      simulated.down = false;
      assert.equal(at.page.id, "error");
      assert.match(at.page.text, /We couldn’t finish signing you in with that account/);
      assert.ok(at.page.tag("backToApplication").includes(`href="${id.webOrigin}`));
    }
  });
  await t.test("connecting one to an account, using it, and disconnecting it", async () => {
    const esi = await account("esi", { app: true });
    const github = someone("someone.else@example.test", "Esi A");
    const at = await begin();
    await password(esi, at);
    const { user } = (await arrive(at)).session;
    const workspace = async ({ b }: { b: Browser }) => {
      const { status, json } = await b.ask("PUT", "/api/v1/me/personal-workspace");
      assert.equal(status, 200, JSON.stringify(json));
      return json.id as string;
    };
    const home = await workspace(at);
    const connect = "?action=link_github&return=/settings/security";
    const answer = id.webOrigin + "/settings/security?action=link_github&action_status=";

    await begin(connect, at.b, at.page);
    assert.equal(at.page.id, "link-idp-action");
    assert.equal(at.page.title, "Connect GitHub");
    for (const words of [
      "Your GitHub profile",
      "no access to your repositories",
      "Continue with GitHub",
    ])
      assert.ok(at.page.text.includes(words), at.page.text);
    // The mark stands inside the button and nowhere else.
    assert.match(
      at.page.html,
      /<button [^>]+id="kc-continue"[^>]+>\s*<span class="provider-mark"[^>]*><img [^>]+github-/,
    );
    assert.equal(at.page.html.split('class="provider-mark"').length, 2);
    await at.page.submit(undefined, { "cancel-aia": "Cancel" });
    assert.equal((await arrive(at)).to, answer + "cancelled");
    assert.deepEqual(await connected(esi), []);

    await begin(connect, at.b, at.page);
    await at.page.submit(undefined, {});
    await simulated.approve(at.page, github);
    const done = await arrive(at);
    assert.deepEqual([done.to, done.session.user.id], [answer + "completed", user.id]);
    const news = "A sign-in provider was connected to AgentForge";
    assert.deepEqual(await subjects(esi.email, 1), [news]);

    // It stands in for the password, not for the second factor.
    const again = await begin("?provider=github");
    await simulated.approve(again.page, github);
    assert.equal(again.page.id, "login-otp");
    await again.page.submit("kc-otp-login-form", { otp: people.code(undefined, 1) });
    const next = (await arrive(again)).session;
    assert.equal(next.user.id, user.id);
    assert.equal(next.user.email, esi.email);
    assert.ok(next.second_factor_at);
    // Another way in is not another person, so it leads to the same personal workspace.
    assert.equal(await workspace(again), home);

    // Nobody else can connect the same one.
    const yaw = await account("yaw");
    const other = await begin();
    await password(yaw, other);
    await arrive(other);
    await begin(connect, other.b, other.page);
    await other.page.submit(undefined, {});
    await simulated.approve(other.page, github);
    assert.equal(other.page.id, "error");
    assert.match(other.page.text, /connected to a different AgentForge account/);
    assert.deepEqual(await connected(yaw), []);

    // Keycloak's own account page is where a connection ends.
    const gone = await (await accountPage(at.page))("DELETE", "linked-accounts/github");
    assert.equal(gone.status, 204);
    const sent = await subjects(esi.email, 2);
    assert.deepEqual(sent.sort(), [news, "A sign-in provider was disconnected from AgentForge"]);
    // The same person at GitHub is a stranger again.
    const stranger = await begin("?provider=github");
    await simulated.approve(stranger.page, github);
    assert.notEqual(stranger.page.id, "login-otp");
    assert.equal(stranger.page.left, undefined);
  });
  await t.test("the only way to sign in stays, and the page says what to do first", async () => {
    const who = someone(people.address("only"));
    const at = await begin("?provider=google");
    await simulated.approve(at.page, who);
    await at.page.open(await people.linkSentTo(who.email));
    await arrive(at);
    const path = await people.registered(who.email, { realm });
    const ways = async () => (await connected({ path })).map((x) => x.identityProvider).sort();
    const ask = await accountPage(at.page);
    const refused = await ask("DELETE", "linked-accounts/google");
    const { errorMessage: reason } = await refused.json();
    // The same words for everybody. They name neither the person nor the account at the provider.
    assert.deepEqual(
      [refused.status, reason, await ways()],
      [
        400,
        "This is your only way to sign in. Add a password or connect another account first.",
        ["google"],
      ],
    );
    // The page shows this reason and nothing around it.
    const texts = await (await fetch(`${base}/resources/${realm}/account/en`)).json();
    const frame = texts.find((x: { key: string }) => x.key === "unLinkError");
    assert.equal(frame.value.replace("{{error}}", reason), reason);
    // What it says to do is true.
    await begin("?action=link_github&return=/settings/security", at.b, at.page);
    await at.page.submit(undefined, {});
    await simulated.approve(at.page, someone(who.email));
    await arrive(at);
    assert.deepEqual(await ways(), ["github", "google"]);
    assert.equal((await ask("DELETE", "linked-accounts/google")).status, 204);
    assert.deepEqual(await ways(), ["github"]);
  });
});
