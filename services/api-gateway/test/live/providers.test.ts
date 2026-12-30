// Signing in with Google and GitHub, from the gateway through Keycloak to a simulated provider and
// back (`pnpm identity:start` first). For this the test makes a realm of its own and removes it.
import "./simulated-realm";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { workers } from "../../src/admin/worker/workers";
import { operations } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { bureau } from "../administration/staff";
import { Browser } from "../integration/browser";
import { id, quiet, setup, worker, type Setup } from "../integration/setup";
import { Clock } from "../issuer";
import { client, providers, realm, Simulated, type Someone } from "./simulated";
const tool = (name: string) =>
  import(pathToFileURL(resolve("../../infrastructure/identity", name)).href) as Promise<any>;

test("signing in with Google and GitHub", async (t) => {
  const { Page, pkce, plain, post, start } = await tool("pages.mjs");
  const people = await tool("test/people.mjs");
  const { Passkey } = await tool("test/passkey.mjs");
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
    // Open connections would keep the whole run waiting.
    await people.kc.del("/" + realm).finally(() => f.close());
  });
  assert.deepEqual(made.providers, { google: "configured", github: "configured" });
  // Keycloak sends one person a link to a new password only every 30 seconds. That is a limit on messages,
  // and here one person asks for several, so this realm goes without it.
  const flow = `/${realm}/authentication`;
  const steps: { id: string; providerId?: string }[] = await people.kc.get(
    `${flow}/flows/agentforge-reset-credentials-v2/executions`,
  );
  const sends = steps.filter((s) => s.providerId === "reset-credential-email");
  assert.equal(sends.length, 1);
  await people.kc.post(`${flow}/executions/${sends[0]!.id}/config`, {
    alias: "several-messages",
    config: { emailResendCooldownSeconds: "0" },
  });
  // A code of an app works once, and here one person needs many. So this realm takes them long before
  // their time, and each one is the next that nobody has used.
  const { otpPolicyLookAheadWindow: _, ...policy } = Object.fromEntries(
    Object.entries(await people.kc.get("/" + realm)).filter(([k]) => k.startsWith("otpPolicy")),
  );
  await people.kc.put("/" + realm, { ...policy, otpPolicyLookAheadWindow: 40 });
  assert.equal((await people.kc.get("/" + realm)).otpPolicyLookAheadWindow, 40);
  let step = 0;
  const used = new Set<string>();
  const code = () => {
    const now = Math.floor(Date.now() / 30_000);
    // Two steps can have the same six digits, and that has happened.
    for (;;) {
      step = Math.max(step + 1, now);
      const next = people.code(undefined, step - now);
      if (!used.has(next)) {
        used.add(next);
        return next;
      }
    }
  };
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
    if (at.page.id === "login-otp") await at.page.submit("kc-otp-login-form", { otp: code() });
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

  // Two members of staff decide about a customer, and the relay carries it out here.
  async function administration(t: TestContext) {
    const office = await bureau();
    const relayDb = pool(worker);
    const relay = workers(relayDb, worker, operations(process.env), quiet).provider_jobs;
    t.after(() => Promise.all([relayDb.end(), office.close()]));
    // What other tests on this database left for a provider that is gone.
    await office.root
      .query(`WITH over AS (UPDATE platform.provider_jobs SET state='failed',finished_at=now()
 WHERE state='queued') UPDATE platform.users SET factors_asked_at=now()`);
    const guard = await office.colleague(["super_administrator"], "Sam Super"),
      owner = await office.colleague(["platform_owner"], "Petra Owner");
    return {
      async decide(user: string, what = "mfa/reset") {
        const body = { reason: "Somebody else got into this account" };
        const asked = await guard.as("POST", `/admin/v1/users/${user}/${what}`, { body });
        // Closing an account takes one person.
        if (asked.json.outcome === "executed") return;
        const agreed = await owner.as(
          "POST",
          `/admin/v1/approvals/${asked.json.approval_id}/approve`,
          { body: {} },
        );
        assert.equal(agreed.json.state, "approved", JSON.stringify([asked.json, agreed.json]));
      },
      // What became of the work about customers. The two colleagues have signed in, so the relay also reads
      // their factors.
      async work() {
        const count = async () => {
          const { rows } = await office.root.query<{ done: number; failed: number }>(
            `SELECT count(*) FILTER (WHERE state='done')::int AS done,
 count(*) FILTER (WHERE state='failed')::int AS failed FROM platform.provider_jobs WHERE realm='customers'`,
          );
          return rows[0]!;
        };
        const before = await count();
        while (await relay.step());
        const { done, failed } = await count();
        return { done: done - before.done, failed: failed - before.failed };
      },
    };
  }
  // The provider tells the time of a sign-in in whole seconds. One from the very second of a decision is
  // refused as well, so whatever is tried after it waits for the next second.
  const nextSecond = () => delay(1050);
  type At = Awaited<ReturnType<typeof begin>>;
  // Another tab of the same browser.
  const tab = ({ b, page }: At): At => ({
    b: b.copy(),
    page: Object.assign(new Page(), { cookies: page.cookies }),
  });
  async function forgot(email: string) {
    const at = await begin();
    await at.page.follow(/reset-credentials/);
    await at.page.submit("kc-reset-password-form", { username: email });
    return at;
  }
  // The link in a message that came after the one with this link.
  async function linkAfter(former: string, email: string): Promise<string> {
    for (let i = 0; i < 60; i++) {
      const link = await people.linkSentTo(email);
      if (link !== former) return link;
      await delay(250);
    }
    throw Error("No further message arrived");
  }
  // Behind a link to a new password Keycloak first asks for the app, if the account has one.
  async function follow(page: any, link: string) {
    await page.open(link);
    if (page.tag("kc-otp-login-form")) await page.submit("kc-otp-login-form", { otp: code() });
  }
  // The way back that they read about in the message: "Forgot password?" and a new password. Where nobody
  // has proven the address yet, Keycloak first sends a second message that does this.
  async function comeBack(t: TestContext, who: { email: string }, chosenNow: string, former = "") {
    const back = await forgot(who.email);
    const link = await linkAfter(former, who.email);
    await back.page.open(link);
    const proven = back.page.id !== "login-verify-email";
    if (!proven) await back.page.open(await linkAfter(link, who.email));
    t.diagnostic(`back with ${proven ? "one message" : "two messages"}: ${shown(back.page)}`);
    await back.page.submit("kc-passwd-update-form", chosen(chosenNow));
    return back;
  }
  const chosen = (value: string) => ({ "password-new": value, "password-confirm": value });
  // The account at the provider that has this address.
  async function accountOf(email: string) {
    const found = await people.kc.get(
      `/${realm}/users?exact=true&email=${encodeURIComponent(email)}`,
    );
    return found[0] && { ...found[0], path: `/${realm}/users/${found[0].id}` };
  }
  // A change of address that waits for its link is an attribute of the account, and its page comes before
  // every other one.
  const waits = "kc.email.pending";
  async function stay(email: string) {
    const there = await accountOf(email);
    if (!there) return;
    const { path, ...account } = there;
    const attributes = { ...account.attributes, [waits]: [""] };
    await people.kc.put(path, { ...account, attributes });
    assert.equal((await accountOf(email))?.attributes?.[waits], undefined);
  }
  // The provider closes an account for a while after a few wrong tries. Here every try counts as the first,
  // so that none looks closed only because of the ones before it.
  async function forgive(email: string) {
    const there = await accountOf(email);
    if (there)
      await people.kc.del(
        `/${realm}/attack-detection/brute-force/users/${there.id}`,
        undefined,
        [404],
      );
  }
  // What they put on the account themselves, in both rounds. The provider refuses a password or a name that
  // it has had before, and that would look like a closed way too. So each of these is new.
  interface Kit {
    passwords: string[];
    submitted?: string;
    passkeys: any[];
    apps: { label: string; value: string }[];
  }

  // Somebody who had the password and one code, and read the mail for a while, prepares every way back that
  // the pages and programs offer. Each of these says later whether it leads into the account.
  type Ways = Record<string, () => Promise<boolean>>;
  // Where the last of them ended, for the log: a way that led nowhere says why.
  let ended = "";
  const shown = (page: any) =>
    page.left
      ? "sent to " + page.left.origin + page.left.pathname
      : `${page.id} ${page.status} ${page.title}: ${page.text.slice(0, 200)}`;
  const security = "&return=/settings/security";
  const tokens = `${base}/realms/${realm}/protocol/openid-connect`;
  const program = { client_id: "forge-cli" };
  const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code";
  async function prepare(
    who: { email: string; password: string },
    user: string,
    at: At,
    theirs: Someone,
    mailed: (email: string) => Promise<string>,
    kit: Kit,
  ) {
    const mine = (json: any) => json?.user?.id === user;
    const answer = ({ status, json }: { status: number; json: any }) =>
      `${status} ${json?.code ?? json?.error?.code ?? ""}`.trim();
    const byToken = async (body?: { access_token?: string; error?: string }) => {
      ended = "no token: " + body?.error;
      if (!body?.access_token) return false;
      const here = await f.ask(body.access_token, "GET", "/api/v1/auth/session");
      ended = "a token, and here " + answer(here);
      return mine(here.json);
    };
    const bySession = async (b: Browser) => {
      const here = await b.ask("GET", "/api/v1/auth/session");
      ended = "a session, and here " + answer(here);
      return mine(here.json);
    };
    const byPage = async ({ b, page }: At) => {
      ended = shown(page);
      if (page.left?.origin !== id.webOrigin) return false;
      const { status } = await b.ask("GET", page.left.pathname + page.left.search);
      const inside = await bySession(b);
      ended = `${shown(page)} ${status}, ${ended}`;
      return inside;
    };
    // Pages in the browser in which they are signed in.
    const open = (action: string) => {
      const next = tab(at);
      return begin(`?action=${action}${security}`, next.b, next.page);
    };
    // As far as the password leads.
    const waiting = async () => {
      const next = await begin();
      await next.page.submit("kc-form-login", { username: who.email, password: who.password });
      assert.equal(next.page.id, "login-otp");
      return next;
    };
    const google = await open("link_google");
    await google.page.submit(undefined, {});
    assert.equal(google.page.left?.hostname, "google.invalid");
    const secret = await open("update_password");
    assert.match(secret.page.html, /id="kc-passwd-update-form"/);
    const app = await open("add_authenticator");
    assert.match(app.page.html, /id="kc-totp-settings-form"/);
    const passkey = await open("add_passkey");
    assert.match(passkey.page.html, /id="register"/);
    // Not sent yet: a change that waits for its link comes before every other page of this account.
    const moving = await open("update_email");
    assert.match(moving.page.html, /id="kc-update-email-form"/);
    const finished = tab(at);
    await begin("", finished.b, finished.page);
    assert.equal(finished.page.left?.origin, id.webOrigin, shown(finished.page));
    const [factor, again, github] = [await waiting(), await waiting(), await begin(viaGitHub)];
    await simulated.approve(github.page, theirs);
    assert.equal(github.page.id, "login-otp");
    // Two links to a new password. Behind one of them the form is open already.
    const unopened = await forgot(who.email);
    const link = await mailed(who.email);
    const opened = await forgot(who.email);
    await follow(opened.page, await mailed(who.email));
    assert.match(opened.page.html, /id="kc-passwd-update-form"/, shown(opened.page));
    // Another account at Google with this address waits until somebody confirms it by email.
    const newcomer = await begin("?provider=google");
    await simulated.approve(newcomer.page, someone(who.email, "Somebody Else"));
    await newcomer.page.submit("kc-register-form", { submitAction: "linkAccount" });
    assert.equal(newcomer.page.id, "login-idp-link-email");
    const joining = await mailed(who.email);
    // Command lines need no browser any more. One of them has not fetched its tokens yet.
    const device = async () => {
      const { verifier, query } = pkce();
      const asked = { ...program, ...query, scope: "openid" };
      const { body } = await post(tokens + "/auth/device", asked);
      const { page } = tab(at);
      await page.open(body.verification_uri_complete);
      // Whoever has agreed to this program before may not be asked again.
      if (/name="accept"/.test(page.html)) await page.submit("", { accept: "" });
      assert.equal(page.title, "Device connected");
      const { device_code } = body;
      const fields = { ...program, grant_type: deviceGrant, device_code, code_verifier: verifier };
      return () => post(tokens + "/token", fields);
    };
    const { body: held } = await (await device())();
    assert.equal(await byToken(held), true);
    const fetchLater = await device();
    const accountOfKeycloak = await accountPage(tab(at).page);
    const passwords = async () => {
      const there = await accountOf(who.email);
      const all: { type: string }[] = there ? await people.kc.get(there.path + "/credentials") : [];
      return JSON.stringify(all.filter(({ type }) => type.startsWith("password")));
    };
    const newPassword = async (page: any) => {
      const before = await passwords();
      kit.submitted = "Somebody else's " + ++last;
      await page.submit("kc-passwd-update-form", chosen(kit.submitted));
      if ((await passwords()) !== before) kit.passwords.push(kit.submitted);
    };
    // Something else than what the page asks for first.
    const another = async (page: any, what: string) => {
      await page.submit("kc-select-try-another-way-form", { tryAnotherWay: "on" });
      const choice = [...page.html.matchAll(/<button\s([^>]*)>([\s\S]*?)<\/button>/g)].find(
        ([, , label]) => plain(label).includes(what),
      );
      assert.ok(choice, `No choice "${what}"`);
      await page.submit("", { authenticationExecution: /value="([^"]*)"/.exec(choice[1])![1] });
    };

    const since = Date.now();
    const ways: Ways = {
      "the session here": () => bySession(at.b),
      "the session at the provider": async () => {
        const next = tab(at);
        return byPage(await begin("", next.b, next.page));
      },
      "the account page of the provider": async () => {
        const { ok, status } = await accountOfKeycloak("GET", "credentials");
        ended = "the provider said " + status;
        return ok;
      },
      "a token": () => byToken(held),
      "a new token": async () => {
        const { refresh_token } = held;
        const fields = { ...program, grant_type: "refresh_token", refresh_token };
        return byToken((await post(tokens + "/token", fields)).body);
      },
      "a command line that was let in": async () => byToken((await fetchLater()).body),
      "a sign-in that was not finished here": () => byPage(finished),
      "a page to connect another account": async () => {
        await simulated.approve(google.page, someone(theirs.email));
        return byPage(google);
      },
      "a page for a new password": async () => {
        await newPassword(secret.page);
        return byPage(secret);
      },
      "a page for an app": async () => {
        const [, value] = /name="totpSecret" value="([^"]+)"/.exec(app.page.html)!;
        const label = "Theirs " + ++last;
        kit.apps.push({ label, value: value! });
        // Without a name it is refused when the account has another one.
        const fields = { totp: people.code(value), userLabel: label };
        await app.page.submit("kc-totp-settings-form", fields);
        return byPage(app);
      },
      "a page for a passkey": async () => {
        const key = new Passkey("Theirs " + ++last);
        kit.passkeys.push(key);
        await key.register(passkey.page);
        return byPage(passkey);
      },
      "a page for another address": async () => {
        const elsewhere = people.address("elsewhere." + ++last);
        await moving.page.submit("kc-update-email-form", { email: elsewhere });
        ended = shown(moving.page);
        // It names the address to which it has sent a link. Whoever has that address has the account.
        if (!moving.page.text.includes(elsewhere)) return false;
        // Taken back, so that the ways after it are tried on the account as it was.
        await stay(who.email);
        return true;
      },
      "a page after the password": async () => {
        await factor.page.submit("kc-otp-login-form", { otp: code() });
        return byPage(factor);
      },
      // The same page once more, whatever else it offers, and from its beginning.
      "a page after the password, once more": async () => {
        await again.page.open(again.page.url);
        if (await byPage(again)) return true;
        if (again.page.tag("kc-select-try-another-way-form"))
          await again.page.submit("kc-select-try-another-way-form", { tryAnotherWay: "on" });
        if (await byPage(again)) return true;
        await again.page.follow(/login-actions\/restart/);
        return byPage(again);
      },
      "a page after the connected account": async () => {
        await github.page.open(github.page.url);
        if (await byPage(github)) return true;
        await github.page.submit("kc-otp-login-form", { otp: code() });
        return byPage(github);
      },
      "a link to a new password": async () => {
        await follow(unopened.page, link);
        await newPassword(unopened.page);
        return byPage(unopened);
      },
      "a page behind a link to a new password": async () => {
        await newPassword(opened.page);
        return byPage(opened);
      },
      "an account that waits to be connected": async () => {
        const phone = await new Page().open(joining);
        await phone.follow(/action-token/).catch(() => undefined);
        await newcomer.page.follow(/first-broker-login/);
        return byPage(newcomer);
      },
      "the connected account": async () => {
        const next = await begin(viaGitHub);
        await simulated.approve(next.page, theirs);
        return byPage(next);
      },
      // The newest password that they set, alone and with each passkey and each app that they registered.
      "what they put on the account": async () => {
        const password = kit.passwords.at(-1) ?? kit.submitted;
        const begun = async () => {
          await forgive(who.email);
          const next = await begin();
          await next.page.submit("kc-form-login", { username: who.email, password });
          return next;
        };
        const alone = await begun();
        if (await byPage(alone)) return true;
        // The password was refused, so nothing that comes after it is asked for.
        if (alone.page.tag("kc-form-login")) return false;
        const tried = ["the password was taken, then " + ended];
        for (const key of kit.passkeys) {
          const next = await begun();
          try {
            if (!next.page.tag("webauth")) await another(next.page, "Use a passkey");
            await key.use(next.page);
          } catch (e) {
            tried.push("a passkey: " + (e as Error).message);
            continue;
          }
          if (await byPage(next)) return true;
          tried.push("a passkey: " + ended);
        }
        const there = await accountOf(who.email);
        const held: { id: string; userLabel?: string }[] = await people.kc.get(
          there.path + "/credentials",
        );
        for (const { label, value } of kit.apps) {
          const selectedCredentialId = held.find((c) => c.userLabel === label)?.id;
          if (!selectedCredentialId) {
            tried.push("an app: not on the account");
            continue;
          }
          const next = await begun();
          // A code is accepted once, and the round before may have used the one of this moment.
          for (const ahead of [1, 0, -1]) {
            if (!next.page.tag("kc-otp-login-form")) break;
            const otp = people.code(value, ahead);
            await forgive(who.email);
            await next.page.submit("kc-otp-login-form", { otp, selectedCredentialId });
            if (await byPage(next)) return true;
            tried.push("an app: " + ended);
          }
        }
        ended = tried.join("; ");
        return false;
      },
    };
    return { since, ways, email: who.email, kit };
  }
  const viaGitHub = "?provider=github";
  // Tries all of them before anything is judged, so that a failure names every way in. A page that leads
  // nowhere any more often has no form for the next step.
  async function attack(
    t: TestContext,
    when: string,
    { since, ways, email, kit }: Awaited<ReturnType<typeof prepare>>,
  ) {
    const age = Math.round((Date.now() - since) / 1000);
    // Keycloak ends such a page after five minutes by itself, and then it would prove nothing.
    assert.ok(age < 200, `The pages are ${age} s old`);
    const led: string[] = [],
      refused: Record<string, string> = {},
      stopped: Record<string, string> = {};
    for (const [way, attempt] of Object.entries(ways))
      try {
        ended = "";
        await forgive(email);
        if (await attempt()) led.push(way);
        else refused[way] = ended;
      } catch (e) {
        stopped[way] = (e as Error).message;
      }
    t.diagnostic(`${when}, ${age} s old, led in: ${JSON.stringify(led)}`);
    t.diagnostic(`${when}, refused: ${JSON.stringify(refused, null, 1)}`);
    t.diagnostic(`${when}, stopped before the end: ${JSON.stringify(stopped, null, 1)}`);
    // A password that was taken is a way in, whatever comes after it.
    const taken = kit.passwords.splice(0).length;
    if (taken) led.push(`${taken} new passwords`);
    t.diagnostic(`${when}, passwords that were taken: ${taken}`);
    return led;
  }
  // What the account at the provider can be used with, and whose it is.
  async function held(email: string) {
    const there = await accountOf(email);
    return {
      ways: there && (await people.factors(there)),
      connected: there && (await connected(there)).map((x) => x.identityProvider),
      asked: there?.requiredActions,
    };
  }
  for (const [name, disabled] of [
    ["ama", false],
    ["abena", true],
  ] as const)
    await t.test(
      "a reset ends everything that somebody had prepared" +
        (disabled ? ", also for a disabled account" : ""),
      async (t) => {
        const { decide, work } = await administration(t);
        const who = await account(name, { app: true });
        const mine = await begin();
        await password(who, mine);
        const { user } = (await arrive(mine)).session;
        let newest = "";
        const mailed = async (email: string) => (newest = await linkAfter(newest, email));

        const theirs = someone(people.address("somebody.else." + name), "Somebody Else");
        const at = await begin();
        await at.page.submit("kc-form-login", { username: who.email, password: who.password });
        await at.page.submit("kc-otp-login-form", { otp: code() });
        await arrive(at);
        await begin("?action=link_github" + security, at.b, at.page);
        await at.page.submit(undefined, {});
        await simulated.approve(at.page, theirs);
        await arrive(at);
        assert.deepEqual((await held(who.email)).connected, ["github"]);
        // One set for right after the reset, and one for when the right person is back.
        const kit: Kit = { passwords: [], passkeys: [], apps: [] };
        const sets = [
          await prepare(who, user.id, at, theirs, mailed, kit),
          await prepare(who, user.id, at, theirs, mailed, kit),
        ] as const;

        if (disabled) {
          await decide(user.id, "disable");
          await work();
        }
        await decide(user.id);
        await nextSecond();
        // Keycloak knows nothing of it yet, and AgentForge does not wait for that.
        const early: string[] = [];
        for (const way of ["the connected account", "the session here", "a token"])
          if (await sets[0].ways[way]!()) early.push(way);
        assert.deepEqual(await work(), { done: 1, failed: 0 });
        if (disabled) {
          await decide(user.id, "reinstate");
          assert.deepEqual(await work(), { done: 1, failed: 0 });
        }
        await nextSecond();
        const first = await attack(t, "right after it", sets[0]);
        const left = await held(who.email);
        t.diagnostic("then on the account: " + JSON.stringify(left));

        // The way back is the one that they read about, and it leads to everything that was theirs.
        const own = "The right person's 1";
        const back = await comeBack(t, who, own, newest);
        const { session } = await arrive(back);
        assert.deepEqual(
          [session.user.id, session.user.email, session.user.email_verified],
          [user.id, who.email, true],
        );
        await begin("?action=add_authenticator" + security, back.b, back.page);
        const [, value] = /name="totpSecret" value="([^"]+)"/.exec(back.page.html)!;
        await back.page.submit("kc-totp-settings-form", { totp: people.code(value) });
        assert.equal((await arrive(back)).session.user.id, user.id);
        await nextSecond();
        const second = await attack(t, "once they are back", sets[1]);
        assert.deepEqual(
          { early, first, left, second, then: await held(who.email) },
          {
            early: [],
            first: [],
            left: { ways: [], connected: [], asked: [] },
            second: [],
            then: { ways: ["otp", "password"], connected: [], asked: [] },
          },
        );
        // They can use everything again, and connect an account of their own.
        const { b, page } = await begin();
        await page.submit("kc-form-login", { username: who.email, password: own });
        await page.submit("kc-otp-login-form", { otp: people.code(value, 1) });
        await arrive({ b, page });
        await begin("?action=link_github" + security, b, page);
        await page.submit(undefined, {});
        await simulated.approve(page, someone(who.email));
        assert.equal((await arrive({ b, page })).session.user.id, user.id);
      },
    );
  await t.test("a reset leaves a new account, and what happened with the former one", async (t) => {
    const { decide, work } = await administration(t);
    const yaa = await account("yaa");
    const at = await begin();
    await password(yaa, at);
    const { user } = (await arrive(at)).session;
    const theirs = someone(people.address("somebody.at.github"));
    await begin("?action=link_github" + security, at.b, at.page);
    await at.page.submit(undefined, {});
    await simulated.approve(at.page, theirs);
    await arrive(at);
    await decide(user.id);
    assert.deepEqual(await work(), { done: 1, failed: 0 });
    assert.equal(await people.kc.call("GET", yaa.path, undefined, [404]), undefined);
    // Keycloak still has the events of the former account, for whoever looks into what happened: what was
    // done with it, by which account at GitHub, and who deleted it.
    const former = yaa.path.split("/").at(-1);
    const events = await people.kc.get(`/${realm}/events?user=${former}&max=100`);
    const link = events.find((e: { type: string }) => e.type === "FEDERATED_IDENTITY_LINK");
    assert.equal(link?.details.identity_provider_identity, "person-" + theirs.id);
    const [end] = await people.kc.get(
      `/${realm}/admin-events?operationTypes=DELETE&resourcePath=users/${former}`,
    );
    const [operator] = await people.kc.get(`/${realm}/clients?clientId=forge-identity-operator`);
    assert.equal(end?.authDetails.clientId, operator.id);
    const path = await people.registered(yaa.email, { realm });
    const { username, email, emailVerified, enabled, firstName, lastName } =
      await people.kc.get(path);
    assert.deepEqual(
      [username, email, emailVerified, enabled, firstName, lastName],
      [yaa.email, yaa.email, false, true, "Ama", "Mensah"],
    );
  });
  await t.test("another address in the last moment does not take the account over", async (t) => {
    const { decide, work } = await administration(t);
    const kofi = await account("kofi");
    const theirs = people.address("taker");
    const at = await begin();
    await password(kofi, at);
    const { user } = (await arrive(at)).session;
    await begin("?action=update_email&return=/settings/security", at.b, at.page);
    await at.page.submit("kc-update-email-form", { email: theirs });
    const link = await people.linkSentTo(theirs);
    await decide(user.id);
    await new Page().open(link);
    assert.equal((await people.kc.get(kofi.path)).email, theirs);
    // Two people have agreed about the address from before. Somebody has to look at it, and until then
    // nobody gets in, neither here nor there.
    assert.deepEqual(await work(), { done: 0, failed: 1 });
    assert.equal((await people.kc.get(kofi.path)).enabled, false);
    await nextSecond();
    const next = await begin();
    await next.page.submit("kc-form-login", { username: theirs, password: kofi.password });
    assert.equal(next.page.left, undefined);
    // Somebody puts the address from before back in Keycloak, and the reset is decided again.
    await people.kc.put(kofi.path, { email: kofi.email });
    await decide(user.id);
    assert.deepEqual(await work(), { done: 1, failed: 0 });
    const path = await people.registered(kofi.email, { realm });
    assert.notEqual(path, kofi.path);
    assert.deepEqual(
      [(await people.kc.get(path)).enabled, await people.factors({ path })],
      [true, []],
    );
  });
  await t.test(
    "an address that somebody asked for before a reset is not offered later",
    async (t) => {
      const { decide, work } = await administration(t);
      const afua = await account("afua");
      const at = await begin();
      await password(afua, at);
      const { user } = (await arrive(at)).session;
      await begin("?action=update_email" + security, at.b, at.page);
      await at.page.submit("kc-update-email-form", { email: people.address("not.hers") });
      await decide(user.id);
      assert.deepEqual(await work(), { done: 1, failed: 0 });
      await nextSecond();
      // Keycloak would ask here for the new address, with that one filled in, and send the link once more.
      const back = await comeBack(t, afua, afua.password);
      t.diagnostic("after the new password: " + shown(back.page));
      const [, offered] = /id="email"[^>]*value="([^"]*)"/.exec(back.page.html) ?? [];
      const waiting = (await accountOf(afua.email))?.attributes?.[waits];
      assert.deepEqual({ offered, waiting }, { offered: undefined, waiting: undefined });
      assert.equal((await arrive(back)).session.user.id, user.id);
    },
  );
  await t.test("a link to another address from before a reset moves nothing", async (t) => {
    const { decide, work } = await administration(t);
    const abla = await account("abla");
    const at = await begin();
    await password(abla, at);
    const { user } = (await arrive(at)).session;
    const theirs = people.address("mover");
    await begin("?action=update_email" + security, at.b, at.page);
    await at.page.submit("kc-update-email-form", { email: theirs });
    const link = await people.linkSentTo(theirs);
    await decide(user.id);
    assert.deepEqual(await work(), { done: 1, failed: 0 });
    const moved = async (when: string) => {
      const page = await new Page().open(link);
      const there = await accountOf(theirs);
      t.diagnostic(`${when}, ${there ? "moved" : "not moved"}: ${shown(page)}`);
      return !!there;
    };
    const first = await moved("right after it");
    assert.equal(first, false);
    await nextSecond();
    const back = await comeBack(t, abla, abla.password);
    assert.equal((await arrive(back)).session.user.id, user.id);
    assert.equal(await moved("once they are back"), false);
    assert.equal((await accountOf(abla.email))?.enabled, true);
  });
  // The steps are those of docs/operations/control-plane-operations.md, "A customer's account".
  await t.test("an account with somebody else's address goes back to its person", async (t) => {
    const { decide, work } = await administration(t);
    const esi = await account("serwa");
    const theirs = people.address("another.owner");
    const at = await begin();
    await password(esi, at);
    const { user } = (await arrive(at)).session;
    await begin("?action=update_email&return=/settings/security", at.b, at.page);
    await at.page.submit("kc-update-email-form", { email: theirs });
    await new Page().open(await people.linkSentTo(theirs));
    // They sign in again, and from then on AgentForge knows only the address that they have chosen. It takes
    // that from a sign-in in a later second than the one before.
    await nextSecond();
    const thief = await begin();
    await password({ ...esi, email: theirs }, thief);
    const taken = (await arrive(thief)).session.user;
    assert.deepEqual([taken.id, taken.email, taken.email_verified], [user.id, theirs, true]);

    await decide(user.id, "disable");
    await decide(user.id);
    await work();
    // The new account has their address as well, but nobody can use it yet.
    const path = await people.registered(theirs, { realm });
    assert.notEqual(path, esi.path);
    assert.equal((await people.kc.get(path)).enabled, false);
    await people.kc.put(path, { email: esi.email });
    await decide(user.id, "reinstate");
    assert.deepEqual(await work(), { done: 1, failed: 0 });
    const { username, email, enabled } = await people.kc.get(path);
    assert.deepEqual([username, email, enabled], [esi.email, esi.email, true]);

    await nextSecond();
    const back = await comeBack(t, esi, esi.password);
    const hers = (await arrive(back)).session.user;
    assert.deepEqual([hers.id, hers.email, hers.email_verified], [user.id, esi.email, true]);
  });
});
