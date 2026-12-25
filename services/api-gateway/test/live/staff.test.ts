// The administration API and the local Keycloak together (`pnpm identity:start` first). The first owner
// proves who they are at a command line, staff sign in with a passkey, and what is decided about an
// account happens at the provider. The passkey is made of software (infrastructure/identity/test/
// passkey.mjs) and the people are synthetic. Everything that they talk to is the real thing.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Role } from "../../src/admin/authz/engine";
import { Bootstrap } from "../../src/admin/ceremony/bootstrap";
import { Ceremony } from "../../src/admin/ceremony/ceremony";
import { prover, type Invitation } from "../../src/admin/ceremony/proof";
import { Recoveries } from "../../src/admin/ceremony/recovery";
import { sign } from "../../src/admin/ceremony/request";
import { Messages } from "../../src/admin/mail";
import { workers } from "../../src/admin/worker/workers";
import { Vault } from "../../src/common/crypto";
import { external, internal } from "../../src/common/ids";
import { ceremonies, configuration, operations } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { Mailer } from "../../src/mail/queue";
import { Console, cookie } from "../administration/console";
import { bureau, firstDay, id } from "../administration/staff";
import { quiet, worker } from "../integration/setup";
import { bridge } from "./bridge";
const tool = (name: string) =>
  import(pathToFileURL(resolve("../../infrastructure/identity", name)).href) as Promise<any>;
const LOGIN = "/admin/v1/auth/login",
  ME = "/admin/v1/me";
const reason = "Agreed with the people on duty today";
interface Person {
  readonly email: string;
  password: string;
  // Where the provider keeps the account. After a reset that is another one.
  path: string;
  key: any;
}
// Whether one way led in, and where it ended.
type Ended = readonly [led: boolean, where: string];
type Ways = Record<string, () => Promise<Ended>>;
// A command that somebody has stopped for a while.
interface Stopped {
  readonly until: Promise<void>;
  readonly answers: string[];
}

test("the administration with Keycloak", async (t) => {
  const { Page, start, arrive, pkce, post } = await tool("pages.mjs");
  const { base } = await tool("cli.mjs");
  const people = await tool("test/people.mjs");
  const { Passkey } = await tool("test/passkey.mjs");
  const f = await bureau({ real: true });
  const unbridge = await bridge(id.port);
  const relayDb = pool(worker),
    ownerDb = pool(configuration(process.env, "owner"));
  // What the relay process does with the decisions about accounts.
  const relay = workers(relayDb, worker, operations(process.env), quiet).provider_jobs;
  const work = async () => {
    const end = Date.now() + 30000;
    while (await relay.step()) assert.ok(Date.now() < end, "It never ends");
  };
  await firstDay(f);
  // What other tests on this database left for a provider that is gone.
  await f.root
    .query(`WITH over AS (UPDATE platform.provider_jobs SET state='failed',finished_at=now()
 WHERE state='queued') UPDATE platform.users SET factors_asked_at=now()`);
  t.after(async () => {
    unbridge();
    await people.remove();
    await Promise.all([relayDb.end(), ownerDb.end(), f.close()]);
  });

  // Follows a link that sets up an account, with everything it asks for.
  async function setUp(link: string, who: Person) {
    const page = await new Page().open(link);
    await page.follow(/action-token/);
    if (/id="kc-passwd-update-form"/.test(page.html)) {
      who.password = randomUUID() + randomUUID();
      const again = { "password-new": who.password, "password-confirm": who.password };
      await page.submit("kc-passwd-update-form", again);
    }
    who.key = new Passkey();
    await who.key.register(page);
    return page;
  }
  // Somebody who has an account and a passkey, and has never opened the console.
  async function colleague(name: string): Promise<Person> {
    const who = { ...(await people.account(name, { client: people.staff })), key: undefined };
    await setUp(await people.sendLink(who, people.staff, ["webauthn-register"]), who);
    return who;
  }
  // Somebody whom only the administrator of the realm can make: the first owner, and whoever a recovery
  // is for. There is no password that anybody else would know. The administrator makes the account and
  // sends the link from Keycloak's own console, which names no application.
  async function outsider(name: string): Promise<Person> {
    const made = await people.account(name, { client: people.staff, invited: true });
    const who: Person = { ...made, password: "", key: undefined };
    assert.deepEqual(await credentials(who), []);
    const steps = ["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"];
    await people.kc.put(who.path + "/execute-actions-email", steps);
    await setUp(await people.linkSentTo(who.email), who);
    assert.deepEqual(await credentials(who), ["password", "webauthn"]);
    return who;
  }
  // From the console's address through the provider's pages and back. It says what was asked for.
  async function signIn(
    who: Person,
    b = new Console(f, undefined as never),
    page = new Page(),
    from = "",
  ) {
    const asked: string[] = [];
    let to = from || String((await b.ask("GET", LOGIN + "?return=/staff")).headers.location);
    while (to.startsWith(base)) {
      await page.open(to);
      while (!page.left) {
        assert.ok(asked.length < 6, `Still at the provider: ${page.id} ${page.title}`);
        if (/id="kc-form-login"/.test(page.html)) {
          asked.push("password");
          await page.submit("kc-form-login", { username: who.email, password: who.password });
        } else if (/id="kc-otp-login-form"/.test(page.html)) {
          asked.push("code");
          await page.submit("kc-otp-login-form", { otp: people.code(undefined, 1) });
        } else {
          asked.push("passkey");
          await who.key.use(page);
        }
      }
      assert.equal(page.left.origin, id.webOrigin);
      to = String((await b.ask("GET", page.left.pathname + page.left.search)).headers.location);
    }
    const session = await b.ask("GET", "/admin/v1/auth/session");
    b.csrf = session.json?.csrf_token ?? "";
    return { b, page, asked, to: to.replace(id.webOrigin, ""), session, at: Date.now() };
  }
  // The same with a role. A real grant takes two others.
  async function acting(name: string, role: Role) {
    const who = await colleague(name);
    const seen = await signIn(who);
    await f.appoint(internal("stf", seen.session.json.staff.id)!, role);
    return { who, ...seen };
  }
  const change = (b: Console, path: string, body: object = {}, key?: string) =>
    b.ask("POST", "/admin/v1" + path, { body: { reason, ...body }, ...(key ? { key } : {}) });
  const done = async (b: Console, path: string, body: object = {}) => {
    const a = await change(b, path, body);
    assert.equal(a.json.outcome, "executed", JSON.stringify(a.json));
    return a.json;
  };
  // The provider tells the time of a sign-in in whole seconds. One from the very second in which a
  // decision ended everything counts as older than the decision, so a new one waits for the next second.
  const nextSecond = () => delay(1050);
  const sessions = (who: Person) => people.kc.get(who.path + "/sessions");
  const credentials = async (who: Person) =>
    (await people.kc.get(who.path + "/credentials")).map((c: { type: string }) => c.type).sort();

  // Somebody at a command line. The address is opened in a browser that the command knows nothing of.
  const settings = ceremonies(process.env);
  const vault = new Vault(settings.mailSecrets);
  const messages = new Messages(
    new Mailer(vault, settings.webOrigin),
    "https://customers.example.test",
  );
  // Goes on at the provider with what somebody has, up to the page with this form or as far as it leads.
  // Everything is tried once, because the provider closes an account after a few wrong passwords.
  async function walk(page: any, who: Person, until?: string, code = "") {
    const forms: Record<string, () => Promise<unknown>> = {
      "kc-form-login": () =>
        page.submit("kc-form-login", { username: who.email, password: who.password }),
      "kc-user-verify-device-user-code-form": () =>
        page.submit("kc-user-verify-device-user-code-form", { device_user_code: code }),
      webauth: () => who.key.use(page),
      accept: () => page.submit(undefined, { accept: "Yes" }),
    };
    for (const tried = new Set<string>(); ;) {
      const form = Object.keys(forms).find((x) =>
        x === "accept" ? /name="accept"/.test(page.html) : page.tag(x),
      );
      if (!form || form === until || tried.has(form)) return form;
      tried.add(form);
      await forms[form]!();
    }
  }
  const letIn = async (who: Person, { address, code }: Invitation) =>
    walk(await new Page().open(address), who, undefined, code);
  function atTheCommandLine(who: Person) {
    let seen: Promise<unknown> = Promise.resolve();
    const prove = prover(settings, quiet, (to) => void (seen = letIn(who, to)));
    return async () => {
      const proof = await prove();
      await seen;
      return proof;
    };
  }
  const first = new Bootstrap(new Ceremony("bootstrap", ownerDb, id.issuer, messages, vault), 30);
  const { privateKey, publicKey: anchor } = generateKeyPairSync("ed25519");
  let passed = 0;
  const recovery = new Recoveries(
    new Ceremony("recovery", ownerDb, id.issuer, messages, vault, () => passed),
    { anchor, wait: 120, contacts: [`advisor.${people.run}@contacts.example.test`] },
  );

  let petra: Awaited<ReturnType<typeof signIn>> & { who: Person };
  await t.test(
    "the first owner shows a passkey at the command line, and is the owner",
    async () => {
      const who = await outsider("petra");
      const { token } = (await first.prepare(who.email, ["super_administrator"], reason)) as {
        token: string;
      };
      const { person, roles } = (await first.complete(token, atTheCommandLine(who))) as {
        person: { email: string };
        roles: Role[];
      };
      assert.deepEqual(roles, ["platform_owner", "super_administrator"]);
      assert.equal(person.email, who.email);
      await nextSecond();
      const seen = await signIn(who);
      assert.deepEqual([seen.to, seen.session.status], ["/staff", 200], JSON.stringify(seen.asked));
      assert.deepEqual([seen.session.json.acr, [...seen.b.jar.keys()]], ["phr", [cookie]]);
      const me = await seen.b.ask("GET", ME);
      assert.deepEqual(
        me.json.roles.map((r: { role: string; origin: string }) => [r.role, r.origin]).sort(),
        [
          ["platform_owner", "bootstrap"],
          ["super_administrator", "bootstrap"],
        ],
      );
      petra = { ...seen, who };
    },
  );
  await t.test("an authenticator app is not a passkey, and leads to none", async () => {
    const who = await people.account("app", { client: people.staff, app: true });
    const b = new Console(f, undefined as never);
    const a = await b.ask("GET", LOGIN + "?return=/staff");
    const page = await new Page().open(String(a.headers.location));
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    await page.submit("kc-otp-login-form", { otp: people.code() });
    // Whoever found out the password and a code would add a passkey of their own on the next page.
    assert.deepEqual([page.title, page.left], ["Add your passkey first", undefined]);
    assert.deepEqual([b.jar.has(cookie), await credentials(who)], [false, ["otp", "password"]]);
    // With a link they add their own, and only that opens the console.
    who.key = undefined;
    await setUp(await people.sendLink(who, people.staff, ["webauthn-register"]), who);
    const seen = await signIn(who);
    assert.deepEqual([seen.asked, seen.to], [["password", "code", "passkey"], "/staff"]);
    assert.equal(seen.session.json.acr, "phr");
  });
  await t.test("no token opens the administration, whoever it was made for", async () => {
    const staff = await signedInAt(petra.who);
    const customer = await people.account("customer", { app: true });
    const page = await people.signIn(customer);
    if (!page.left) await page.submit("kc-otp-login-form", { otp: people.code() });
    const { access_token } = await arrive(people.customer, page);
    for (const token of [staff, access_token as string]) {
      assert.match(token, /^eyJ/);
      const a = await f.ask(token, "GET", ME);
      assert.deepEqual([a.status, a.code], [401, "auth.unauthenticated"]);
    }
  });
  let sam: Awaited<ReturnType<typeof acting>>, fiona: typeof sam;
  const key = randomUUID();
  const endTheirs = () =>
    change(sam.b, `/staff/${fiona.session.json.staff.id}/sessions/revoke`, {}, key);
  await t.test("a change takes a passkey from the last minutes", async () => {
    sam = await acting("sam", "super_administrator");
    fiona = await acting("fiona", "finance_administrator");
    await f.beyond(
      `UPDATE platform.web_sessions SET mfa_at=mfa_at-interval '5 minutes' WHERE user_id=$1
 RETURNING id`,
      [internal("stf", sam.session.json.staff.id)],
    );
    const refused = await endTheirs();
    assert.deepEqual([refused.status, refused.code], [401, "auth.step_up_required"]);
    assert.match(String(refused.headers["www-authenticate"]), /acr_values="phr", max_age="300"/);
    assert.equal((await sessions(fiona.who)).length, 1);
  });
  await t.test("the provider's notice ends the session here", async () => {
    const { who, b, session } = await acting("rene", "release_manager");
    assert.equal((await b.ask("GET", ME)).status, 200);
    await people.kc.post(who.path + "/logout", {});
    let a = await b.ask("GET", ME);
    for (let i = 0; i < 50 && a.status === 200; i++) {
      await delay(100);
      a = await b.ask("GET", ME);
    }
    assert.deepEqual([a.status, a.code], [401, "auth.session_revoked"]);
    const [ended] = await f.beyond(
      "SELECT end_reason FROM platform.web_sessions WHERE user_id=$1",
      [internal("stf", session.json.staff.id)],
    );
    assert.equal(ended!.end_reason, "provider_logout");
  });
  await t.test("signing out here ends the provider's session", async () => {
    const { who, b, page } = await acting("aiko", "ai_operations_administrator");
    assert.equal((await sessions(who)).length, 1);
    const a = await b.ask("POST", "/admin/v1/sessions/current/revoke");
    assert.deepEqual([a.status, a.json, b.jar.size], [200, { end_session_url: null }, 0]);
    assert.equal((await sessions(who)).length, 0);
    const next = await signIn(who, b, page);
    assert.deepEqual(next.asked, ["password", "passkey"]);
  });
  await t.test("another passkey, and never without one", async () => {
    const { who, b, page } = await acting("ines", "infrastructure_administrator");
    const a = await b.ask("GET", LOGIN + "?return=/account&action=add_passkey");
    await page.open(String(a.headers.location));
    if (/id="webauth"/.test(page.html)) await who.key.use(page);
    const spare = new Passkey("Spare key");
    await spare.register(page);
    const back = await b.ask("GET", page.left.pathname + page.left.search);
    assert.equal(
      back.headers.location,
      id.webOrigin + "/account?action=add_passkey&action_status=completed",
    );
    b.csrf = (await b.ask("GET", "/admin/v1/auth/session")).json.csrf_token;
    await work();
    const list = async () => (await b.ask("GET", ME + "/authenticators")).json.data;
    const labels = (all: { label: string }[]) => all.map((x) => x.label).sort();
    const two = await list();
    assert.deepEqual(labels(two), ["Software passkey", "Spare key"]);
    const url = (label: string) =>
      ME + "/authenticators/" + two.find((x: { label: string }) => x.label === label).id;
    const removed = await b.ask("DELETE", url("Software passkey"));
    assert.ok(removed.status < 300, JSON.stringify(removed.json));
    await work();
    assert.deepEqual(await credentials(who), ["password", "webauthn"]);
    assert.deepEqual(labels(await list()), ["Spare key"]);
    const last = await b.ask("DELETE", url("Spare key"));
    assert.deepEqual([last.status, last.json.reason], [403, "last_authenticator"]);
    who.key = spare;
    await b.ask("POST", "/admin/v1/sessions/current/revoke");
    assert.equal((await signIn(who)).to, "/staff");
  });

  // Petra is the owner and may agree to what others ask for.
  const agreed = async (
    from: Console,
    path: string,
    body: object = {},
    // What happens before the provider hears of it.
    meanwhile: () => Promise<unknown> = async () => undefined,
    by = petra.who,
  ) => {
    const asked = await change(from, path, body);
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    const url = "/admin/v1/approvals/" + asked.json.approval_id;
    const again = await signIn(by);
    const a = await again.b.ask("POST", url + "/approve", { body: {} });
    assert.equal(a.json.state, "approved", JSON.stringify(a.json));
    await meanwhile();
    await work();
    assert.equal((await again.b.ask("GET", url)).json.state, "executed");
    return asked.json.target.id as string;
  };
  await t.test("somebody invited, suspended, let back in and set up again", async () => {
    const chief = (await acting("olu", "super_administrator")).b,
      email = people.address("selma", people.staff);
    const staff = await agreed(chief, "/staff/invitations", {
      ...{ email, name: "Selma Security", role: "security_administrator" },
      expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    });
    const who: Person = {
      ...{ email, password: "", key: undefined },
      path: await people.registered(email, people.staff),
    };
    const account = () => people.kc.get(who.path);
    // The account has nothing to sign in with until its owner has opened the link.
    assert.deepEqual([await credentials(who), (await account()).enabled], [[], true]);
    await setUp(await people.linkSentTo(email), who);
    assert.deepEqual(await credentials(who), ["password", "webauthn"]);
    const selma = await signIn(who);
    assert.deepEqual([selma.to, selma.session.json.staff.id], ["/staff", staff]);
    const roles = (await selma.b.ask("GET", ME)).json.roles;
    assert.deepEqual(
      roles.map((r: { role: string; origin: string }) => [r.role, r.origin]),
      [["security_administrator", "api"]],
    );

    await done(chief, `/staff/${staff}/suspend`);
    // At once, and before the provider has heard of it.
    const out = await selma.b.ask("GET", ME);
    assert.deepEqual([out.status, out.json.reason], [401, "account_disabled"]);
    assert.equal((await account()).enabled, true);
    await work();
    assert.deepEqual([(await account()).enabled, (await sessions(who)).length], [false, 0]);
    const closed = await start(people.staff);
    await closed.submit("kc-form-login", { username: email, password: who.password });
    assert.equal(closed.left, undefined);

    await agreed(chief, `/staff/${staff}/reinstate`);
    assert.equal((await account()).enabled, true);
    await nextSecond();
    const back = await signIn(who);
    assert.deepEqual([back.to, back.session.status], ["/staff", 200], JSON.stringify(back.asked));

    await agreed(chief, `/staff/${staff}/authenticators/reset`);
    // The account from before is gone, and nobody can sign in with the new one yet.
    assert.equal(await people.kc.get(who.path, [404]), undefined);
    who.path = await people.registered(email, people.staff);
    assert.deepEqual(await credentials(who), []);
    assert.ok((await people.letters(email, 2)).length >= 2);
    await setUp(await people.linkSentTo(email), who);
    await nextSecond();
    const anew = await signIn(who);
    assert.deepEqual([anew.to, anew.session.json.staff.id], ["/staff", staff]);
  });
  // What somebody else can have in their hands when a member of staff is reset: they sat at the browser in
  // which the person is signed in, know the password, read the mail for a while and began things at a
  // command line. Two sets are prepared, one for right after the reset and one for when the person is back.
  // Each has pages, links, codes, passwords and passkeys of its own.
  type Seen = Awaited<ReturnType<typeof signIn>> & { who: Person };
  const signedIn = async (who: Person): Promise<Seen> => ({ ...(await signIn(who)), who });
  const direct = globalThis.fetch;
  const stopped = new AsyncLocalStorage<Stopped>();
  // A command that was stopped asks the provider only when it goes on. The provider would let it wait until
  // the code is over, so the test ends the command after two answers, and both are in the log.
  t.mock.method(globalThis, "fetch", async (...[url, init]: Parameters<typeof fetch>) => {
    const command = stopped.getStore();
    if (!command || !String(init?.body).includes("device_code=")) return direct(url, init);
    await command.until;
    if (command.answers.length > 1)
      return Response.json({ error: "expired_token" }, { status: 400 });
    const answer = await direct(url, { ...init, signal: null });
    const { error } = (await answer.clone().json()) as { error?: string };
    if (error !== "slow_down") command.answers.push(error ?? "a token");
    return answer;
  });
  const shown = (at: any) =>
    at.left
      ? `sent to ${at.left.origin}${at.left.pathname}`
      : `${at.status} ${at.title || at.id}: ${at.text.slice(0, 120)}`;
  // Whether a page has led into the console as this member of staff.
  const inside = async (own: Console, at: any, staff: string): Promise<Ended> => {
    if (at.left?.origin !== id.webOrigin) return [false, shown(at)];
    const back = await own.ask("GET", at.left.pathname + at.left.search);
    const session = await own.ask("GET", "/admin/v1/auth/session");
    const to = String(back.headers.location).replace(id.webOrigin, "");
    return [
      session.json?.staff?.id === staff,
      `${shown(at)}, then to ${to}, session ${session.status}`,
    ];
  };
  const begin = async (page = new Page(), own = new Console(f, undefined as never), more = "") => {
    const to = await own.ask("GET", LOGIN + "?return=/staff" + more);
    return { own, at: await page.open(String(to.headers.location)) };
  };
  // The provider refuses even the right password for a while after three wrong ones. Without that nobody
  // could tell afterwards what has closed a way.
  const forgive = ({ path }: Person) =>
    people.kc.del(
      path.replace("/users/", "/attack-detection/brute-force/users/"),
      undefined,
      [404],
    );
  const password = async ({ path }: Person) =>
    JSON.stringify(
      (await people.kc.get(path + "/credentials")).filter(
        (c: { type: string }) => c.type === "password",
      ),
    );
  const labels = async ({ path }: Person): Promise<string[]> =>
    (await people.kc.get(path + "/credentials")).map((c: { userLabel?: string }) => c.userLabel);
  // The link in the message that somebody gets because of this.
  async function linkFrom(email: string, what: () => Promise<unknown>): Promise<string> {
    const all = async (): Promise<string[]> =>
      (await people.letters(email, 0)).map((l: { link?: string }) => l.link).filter(Boolean);
    const before = await all();
    await what();
    for (let i = 0; i < 60; i++) {
      const link = (await all()).find((l) => !before.includes(l));
      if (link) return link;
      await delay(250);
    }
    throw Error("No other message arrived");
  }
  // What they choose, and whether the provider took it. Every password and every passkey is a new one: the
  // provider refuses a name that it has and a password that it had, and that would close nothing.
  let last = 0;
  function chosen(who: Person) {
    const kit = { password: "", keys: [] as any[], taken: 0 };
    const newPassword = async (at: any) => {
      if (!at.tag("kc-passwd-update-form")) return false;
      const before = await password(who);
      const mine = randomUUID() + randomUUID();
      kit.password ||= mine;
      const form = { "password-new": mine, "password-confirm": mine };
      await at.submit("kc-passwd-update-form", form);
      if ((await password(who)) === before) return false;
      kit.password = mine;
      return !!++kit.taken;
    };
    const newPasskey = async (at: any) => {
      if (!at.tag("register")) return false;
      const key = new Passkey("Theirs " + ++last);
      kit.keys.push(key);
      await key.register(at);
      return (await labels(who)).includes(key.label);
    };
    const both = async (at: any): Promise<Ended> => {
      const [took, added] = [await newPassword(at), await newPasskey(at)];
      return [took || added, shown(at)];
    };
    const byLink = async (link: string) => {
      const at = await new Page().open(link);
      try {
        await at.follow(/action-token/);
      } catch {
        return [false, shown(at)] as const;
      }
      return both(at);
    };
    // With what they have put on the account by then, if the provider has taken any of it.
    const signInWith = async (staff: string): Promise<Ended> => {
      let ended = "nothing to try";
      for (const key of kit.keys) {
        await forgive(who);
        const { own, at } = await begin();
        const form = await walk(at, { ...who, password: kit.password, key });
        const [led, where] = await inside(own, at, staff);
        if (led) return [led, where];
        ended = where;
        if (form === "kc-form-login") break;
      }
      return [false, ended];
    };
    return { kit, newPassword, newPasskey, both, byLink, signInWith };
  }
  const reachable = `${id.issuer}/protocol/openid-connect`;
  const grant = "urn:ietf:params:oauth:grant-type:device_code";
  // A command line of their own that asks for what the ceremonies ask for. Its browser stops at this page.
  async function device(who: Person, until?: string) {
    const { verifier, query } = pkce();
    const program = { client_id: settings.client };
    const asked = { ...program, ...query, scope: "openid", acr_values: "phr" };
    const { body } = await post(reachable + "/auth/device", asked);
    const page = await new Page().open(body.verification_uri_complete);
    const stoppedAt = await walk(page, who, until, body.user_code);
    assert.equal(stoppedAt, until, shown(page));
    const { device_code } = body;
    const fields = { ...program, grant_type: grant, device_code, code_verifier: verifier };
    // The provider says "pending" also when the session behind a code is gone, so it is asked twice.
    const fetchTokens = async () => {
      const answers: string[] = [];
      for (let wait = 5100; ; await delay(wait)) {
        const { body: given } = await post(reachable + "/token", fields);
        if (given.access_token) return { given, ended: [true, "a token"] as const };
        answers.push(given.error);
        if (given.error === "slow_down") wait += 5000;
        else if (given.error !== "authorization_pending" || answers.length > 1)
          return { given, ended: [false, "no token: " + answers.join(", ")] as const };
      }
    };
    return { page, fetchTokens };
  }
  // A ceremony in this person's name that somebody began and stopped. The browser has let it in already.
  async function ceremony(who: Person, staff: string) {
    let goOn = () => {},
      proven = false;
    const command = { until: new Promise<void>((r) => (goOn = r)), answers: [] as string[] };
    const request = await sign(privateKey, {
      ...{ issuer: id.issuer, outcome: "owner", person: who.email, replaces: null },
      reason: "Somebody else asks for it in their name",
    });
    let open!: (page: Promise<unknown>) => void;
    const seen = new Promise((r) => (open = r));
    const prove = prover(settings, quiet, (to) => open(letIn(who, to)));
    const proof = async () => {
      const found = await prove();
      proven = true;
      return found;
    };
    // A rehearsal goes as far as the real one and leaves nothing behind.
    const outcome = stopped.run(command, () =>
      recovery.request(request, proof, true).then(
        ({ person }) =>
          person.id === internal("stf", staff) ? "for this member of staff" : "for somebody new",
        (e: Error & { code?: string }) => e.code ?? e.constructor.name,
      ),
    );
    assert.equal(await seen, undefined);
    return async (): Promise<Ended> => {
      goOn();
      const ended = await outcome;
      return [proven, `${ended}, the provider said ${command.answers.join(", ")}`];
    };
  }
  async function leftOpen({ who, session }: Seen) {
    const since = Date.now(),
      staff = session.json.staff.id as string,
      old = { ...who },
      mine = chosen(who);
    // Browsers in which they are signed in. Each way has its own, because the provider lets the other pages
    // of a browser run out soon after somebody has signed in there.
    const browser = async () => {
      const { b, page } = await signIn(old);
      return { b, tab: Object.assign(new Page(), { cookies: page.cookies }) };
    };
    const confirmed = async (at: any, form: string) => {
      await walk(at, old, form);
      assert.ok(at.tag(form), shown(at));
      return at;
    };
    const steps = ["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"];
    // The console's links and the ones of the realm's administrator, which name no application.
    const link = (query = "") =>
      linkFrom(who.email, () => people.kc.put(`${who.path}/execute-actions-email${query}`, steps));
    const named = "?client_id=" + people.staff.id;

    const [one, two, three] = [
      await device(old),
      await device(old, "webauth"),
      await device(old, "accept"),
    ];
    const { given: held } = await (await device(old)).fetchTokens();
    assert.ok(held?.access_token, "No token before the reset");
    const under = await ceremony(old, staff);
    const [here, there, other] = [await browser(), await browser(), await browser()];
    const passkey = await begin(there.tab, there.b, "&action=add_passkey");
    await confirmed(passkey.at, "register");
    const secret = await start(people.staff, { kc_action: "UPDATE_PASSWORD" }, other.tab);
    await confirmed(secret, "kc-passwd-update-form");
    const opened = await people.openLink(await link(named));
    await confirmed(opened, "kc-passwd-update-form");
    const reopened = await link(named);
    await people.openLink(reopened);
    const [unopened, unnamed] = [await link(named), await link()];
    // Three pages after the password, and one from which the console has not heard yet.
    const waiting = async () => {
      const next = await begin();
      await confirmed(next.at, "webauth");
      return next;
    };
    const [next, again, anew, issued] = [
      await waiting(),
      await waiting(),
      await waiting(),
      await waiting(),
    ];
    await walk(issued.at, old);
    assert.ok(issued.at.left, shown(issued.at));

    const until = Date.now();
    // At a command line all of it can be tried at the same time.
    const commands: Ways = {
      "a command line that was let in": async () => (await one.fetchTokens()).ended,
      "a command line whose page waits for the passkey": async () => {
        await walk(two.page, old).catch(() => undefined);
        const { ended } = await two.fetchTokens();
        return [ended[0], `${shown(two.page)}; ${ended[1]}`];
      },
      "a command line whose page asks whether to let it in": async () => {
        await walk(three.page, old).catch(() => undefined);
        const { ended } = await three.fetchTokens();
        return [ended[0], `${shown(three.page)}; ${ended[1]}`];
      },
      "a token": async () => {
        const headers = { authorization: "Bearer " + held.access_token };
        const { status } = await fetch(reachable + "/userinfo", { headers });
        return [status === 200, `the provider said ${status}`];
      },
      "a new token": async () => {
        const { refresh_token } = held;
        if (!refresh_token) return [false, "the provider gave nothing for it"];
        const fields = { client_id: settings.client, grant_type: "refresh_token", refresh_token };
        const { status, body } = await post(reachable + "/token", fields);
        return [!!body.access_token, `${status} ${body.error ?? "a token"}`];
      },
      "a ceremony that goes on": under,
    };
    const ways: Ways = {
      "the session here": async () => {
        const { status, code } = await here.b.ask("GET", ME);
        return [status === 200, `${status} ${code ?? ""}`];
      },
      // Good for a minute. Afterwards it is refused in any case.
      "a code from before": async () => {
        const age = Math.round((Date.now() - until) / 1000);
        const [led, where] = await inside(issued.own, issued.at, staff);
        return [led, `${where}, ${age} s old`];
      },
      "the session at the provider": async () => {
        const { own, at } = await begin(here.tab);
        if (at.tag("kc-form-login")) return [false, shown(at)];
        await walk(at, old);
        return inside(own, at, staff);
      },
      "a page after the password": async () => {
        await walk(next.at, old);
        return inside(next.own, next.at, staff);
      },
      // The same page once more. The provider says that it is over, and offers to go on from there.
      "a page after the password, opened again": async () => {
        await again.at.open(again.at.url);
        if (again.at.tag("loginContinueLink")) await again.at.follow(/login-actions\/authenticate/);
        await walk(again.at, old);
        if (again.at.tag("kc-select-try-another-way-form"))
          await again.at.submit("kc-select-try-another-way-form", { tryAnotherWay: "on" });
        return inside(again.own, again.at, staff);
      },
      "a page after the password, from its beginning": async () => {
        await anew.at.follow(/login-actions\/restart/);
        await walk(anew.at, old);
        return inside(anew.own, anew.at, staff);
      },
      "what they knew": async () => {
        const { own, at } = await begin();
        await walk(at, old);
        return inside(own, at, staff);
      },
      "a page for a passkey": async () => {
        const added = await mine.newPasskey(passkey.at);
        const [led, where] = await inside(passkey.own, passkey.at, staff);
        return [added || led, where];
      },
      "a page for a new password": async () => [await mine.newPassword(secret), shown(secret)],
      "a page behind a link": () => mine.both(opened),
      "a link that was opened": () => mine.byLink(reopened),
      "a link that nobody opened": () => mine.byLink(unopened),
      "a link of the realm that nobody opened": () => mine.byLink(unnamed),
      "what they put on the account": () => mine.signInWith(staff),
    };
    return { who, since, until, commands, ways, kit: mine.kit };
  }
  // Tries all of it before anything is judged, so that a run in which something gets through shows
  // everything. It says what led in.
  async function attack(when: string, from: Awaited<ReturnType<typeof leftOpen>>) {
    const { who, since, until, commands, ways, kit } = from;
    const [oldest, youngest] = [since, until].map((x) => Math.round((Date.now() - x) / 1000));
    // A page of this realm is over after five minutes and a code after ten, and then they prove nothing.
    assert.ok(oldest! < 240, `The pages are ${oldest} s old`);
    const led: string[] = [],
      refused: Record<string, string> = {};
    const attempt = async ([way, go]: [string, () => Promise<Ended>]) => {
      try {
        const [yes, where] = await go();
        if (yes) led.push(way);
        else refused[way] = where;
      } catch (e) {
        refused[way] = "stopped: " + (e as Error).message;
      }
    };
    await forgive(who);
    await Promise.all(Object.entries(commands).map(attempt));
    for (const way of Object.entries(ways)) {
      await forgive(who);
      await attempt(way);
    }
    await forgive(who);
    // A password that was taken is a way in, whatever comes after it, and so is a passkey.
    if (kit.taken) led.push(`${kit.taken} new passwords`);
    const keys = (await labels(who)).filter((label) => label?.startsWith("Theirs"));
    if (keys.length) led.push(`${keys.length} new passkeys`);
    t.diagnostic(`${when}, ${youngest} to ${oldest} s old, led in: ${JSON.stringify(led)}`);
    t.diagnostic(`${when}, refused: ${JSON.stringify(refused, null, 1)}`);
    return led;
  }
  const rolesOf = async (b: Console) =>
    (await b.ask("GET", ME)).json.roles
      .map((r: { role: string; origin: string }) => [r.role, r.origin])
      .sort();
  const owners = async () =>
    (
      await f.root.query<{ n: number }>(
        `SELECT count(DISTINCT u.id)::int AS n FROM platform.users u
 JOIN platform.role_grants g ON g.user_id=u.id AND g.role='platform_owner' AND g.revoked_at IS NULL
 WHERE u.status='active'`,
      )
    ).rows[0]!.n;
  // An owner who was replaced or switched off.
  const staysOut = async (who: Person) => {
    const { own, at } = await begin();
    await walk(at, who);
    assert.equal(at.left, undefined);
    assert.equal((await own.ask("GET", ME)).status, 401);
    assert.equal((await people.kc.get(who.path)).enabled, false);
  };
  const oscar = await acting("oscar", "super_administrator"),
    vito = await acting("vito", "security_administrator");
  // Two sets of all that, then the reset. The first set is tried right after it and the second one once the
  // person is back. The younger set comes first, because a code of the provider is good for a minute only.
  async function reset(name: string, from: Seen, { by = petra.who, suspended = false } = {}) {
    const { who, session } = from,
      staff = session.json.staff.id as string,
      roles = await rolesOf(from.b);
    const [second, firstSet] = [await leftOpen(from), await leftOpen(from)];
    const old = { ...who };
    const chief = (await signIn(oscar.who)).b;
    const there = [await owners()];
    let between: unknown[] = [];
    if (suspended) {
      await done(chief, `/staff/${staff}/suspend`);
      await work();
    }
    const link = await linkFrom(who.email, async () => {
      const meanwhile = async () => {
        there.push(await owners());
        await nextSecond();
        // Whoever is suspended is refused at the provider as well by now.
        if (suspended) return;
        // The provider has not heard of it yet, so everything from before still works there.
        const { asked, to, session } = await signIn(old);
        between = [asked, to, session.status];
      };
      await agreed(chief, `/staff/${staff}/authenticators/reset`, {}, meanwhile, by);
      if (suspended) await agreed(chief, `/staff/${staff}/reinstate`, {}, undefined, by);
    });
    there.push(await owners());
    const gone = (await people.kc.get(old.path, [404])) === undefined;
    who.path = await people.registered(who.email, people.staff);
    await nextSecond();
    const found = [await attack(name + ", right after it", firstSet)];
    const left = await credentials(who);

    // They come back with the link that the reset sent, and nobody else does then either.
    await setUp(link, who);
    await nextSecond();
    const back = await signIn(who);
    assert.deepEqual([back.to, back.session.json.staff.id], ["/staff", staff]);
    assert.deepEqual(await rolesOf(back.b), roles);
    found.push(await attack(name + ", once they are back", second));
    // All of it at the end, so that a run in which something gets through shows everything.
    assert.deepEqual(found, [[], []], name);
    assert.deepEqual([gone, left], [true, []]);
    const refused = [["password", "passkey"], "/auth/sign-in?error=failed&return=%2Fstaff", 401];
    assert.deepEqual(between, suspended ? [] : refused);
    assert.deepEqual(await credentials(who), ["password", "webauthn"]);
    // One account at the provider and one member of staff here, whom a ceremony knows as well.
    const accounts: { id: string }[] = await people.kc.get(
      `/${people.staff.realm}/users?exact=true&email=${encodeURIComponent(who.email)}`,
    );
    const { rows } = await f.root.query<{ id: string; subject: string }>(
      "SELECT id,subject FROM platform.users WHERE lower(email)=lower($1)",
      [who.email],
    );
    const [{ subject }, account] = [await atTheCommandLine(who)(), who.path.split("/").at(-1)!];
    assert.deepEqual([accounts.map((a) => a.id), subject], [[account], account]);
    assert.deepEqual(rows, [{ id: internal("stf", staff), subject: account }]);
    assert.equal((await signIn(who)).to, "/staff");
    return { roles, owners: there };
  }
  // Somebody who was invited and has not opened the link yet.
  async function newcomer(name: string) {
    const chief = (await signIn(oscar.who)).b,
      email = people.address(name, people.staff);
    let staff = "";
    const link = await linkFrom(email, async () => {
      staff = await agreed(chief, "/staff/invitations", {
        ...{ email, name: "Synthetic Newcomer", role: "security_administrator" },
        expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
    });
    const path = await people.registered(email, people.staff);
    const who: Person = { ...{ email, password: "", key: undefined }, path };
    assert.deepEqual(await credentials(who), []);
    return { chief, who, staff, link };
  }
  await t.test("without a reset every way of somebody else leads in", async () => {
    const wanda = await acting("wanda", "security_administrator");
    const from = await leftOpen({ ...wanda });
    const led = await attack("nobody was reset", from);
    const all = [...Object.keys(from.commands), ...Object.keys(from.ways)];
    assert.deepEqual(
      all.filter((way) => !led.includes(way)),
      [],
    );
    const { who, staff, link } = await newcomer("ivy");
    const theirs = chosen(who);
    const taken = await theirs.byLink(link);
    const into = await theirs.signInWith(staff);
    t.diagnostic(`an invitation, nobody was reset: ${JSON.stringify([taken, into])}`);
    assert.deepEqual([taken[0], into[0]], [true, true]);
  });
  await t.test("nothing from before a reset opens anything after it", async () => {
    for (const suspended of [false, true]) {
      const from = await acting(suspended ? "vera" : "victor", "security_administrator");
      await reset(suspended ? "vera, suspended" : "victor", from, { suspended });
    }
  });
  await t.test("an invitation that nobody opened is worth nothing after a reset", async () => {
    const invited = [
      ["ivo", false, true],
      ["ida", false, false],
      ["ines", true, true],
      ["igor", true, false],
    ] as const;
    // The link is tried for the first time right after the reset, or not before the person is back.
    for (const [name, suspended, early] of invited) {
      const { chief, who, staff, link } = await newcomer(name + ".invited");
      // A link to somebody who was invited keeps the next one back until it is over. Here the relay believes
      // that it is, and the provider still takes it.
      await f.beyond(
        `UPDATE platform.provider_jobs SET sent_at=sent_at-interval '1 day'
 WHERE subject_id=$1 AND kind='set_up' AND sent_at IS NOT NULL RETURNING id`,
        [internal("stf", staff)],
      );
      const old = who.path;
      const fresh = await linkFrom(who.email, async () => {
        if (suspended) {
          await done(chief, `/staff/${staff}/suspend`);
          await work();
        }
        await agreed(chief, `/staff/${staff}/authenticators/reset`);
        if (suspended) await agreed(chief, `/staff/${staff}/reinstate`);
      });
      assert.equal(await people.kc.get(old, [404]), undefined);
      who.path = await people.registered(who.email, people.staff);
      const found: string[] = [];
      const attempt = async (when: string) => {
        const theirs = chosen(who);
        const ended = [await theirs.byLink(link), await theirs.signInWith(staff)];
        await forgive(who);
        found.push(...ended.filter(([led]) => led).map(([, where]) => `${when}: ${where}`));
        t.diagnostic(`${name}${suspended ? ", suspended" : ""}, ${when}: ${JSON.stringify(ended)}`);
      };
      if (early) await attempt("right after it");
      const left = await credentials(who);
      await setUp(fresh, who);
      await nextSecond();
      const back = await signIn(who);
      assert.deepEqual([back.to, back.session.json.staff.id], ["/staff", staff]);
      assert.deepEqual(await rolesOf(back.b), [["security_administrator", "api"]]);
      await attempt("once they are back");
      assert.deepEqual([found, left], [[], []], name);
      assert.deepEqual(await credentials(who), ["password", "webauthn"]);
      assert.equal((await signIn(who)).to, "/staff");
    }
  });
  await t.test("the first owner is reset, as the only one and as one of two", async () => {
    const roles = [
      ["platform_owner", "bootstrap"],
      ["super_administrator", "bootstrap"],
    ];
    // Nobody can suspend the only owner. A reset is possible, and the platform keeps its owner all the time.
    const chief = (await signIn(oscar.who)).b,
      staff = petra.session.json.staff.id;
    const refused = await change(chief, `/staff/${staff}/suspend`);
    assert.deepEqual([refused.status, refused.json.reason], [403, "last_owner"]);
    const only = await reset("petra, the only owner", await signedIn(petra.who), { by: vito.who });
    assert.deepEqual([only.owners, only.roles], [[1, 1, 1], roles]);
    const second = { code: "bootstrap_done" };
    await assert.rejects(first.prepare(petra.who.email, [], reason), second);

    const odile = await acting("odile", "platform_owner");
    const one = await reset("petra, one of two owners", await signedIn(petra.who), {
      by: odile.who,
      suspended: true,
    });
    assert.deepEqual([one.owners, one.roles], [[2, 1, 2], roles]);
    await assert.rejects(first.prepare(petra.who.email, [], reason), second);
    // The other one is an owner no longer, so that the recovery finds a single one again.
    const other = odile.session.json.staff.id;
    const [grant] = await f.beyond(
      "SELECT id FROM platform.role_grants WHERE user_id=$1 AND revoked_at IS NULL",
      [internal("stf", other)],
    );
    const again = (await signIn(oscar.who)).b;
    await done(again, `/staff/${other}/grants/${external("sga", grant!.id)}/revoke`);
    assert.equal(await owners(), 1);
  });
  await t.test("the passkey once more, and the change happens once", async () => {
    // The provider asks for it again when it was used more than a minute ago.
    await delay(Math.max(0, sam.at + 61000 - Date.now()));
    const again = await signIn(sam.who, sam.b, sam.page);
    assert.deepEqual([again.asked, again.to], [["passkey"], "/staff"]);
    const first = await endTheirs(),
      second = await endTheirs();
    assert.equal(first.json.outcome, "executed", JSON.stringify(first.json));
    assert.deepEqual([second.json, second.headers["idempotent-replayed"]], [first.json, "true"]);
    await work();
    assert.equal((await sessions(fiona.who)).length, 0);
  });
  let ama: Person;
  await t.test("a recovered owner is not locked out, and the lost one is", async () => {
    ama = await outsider("ama");
    const request = await sign(privateKey, {
      ...{ issuer: id.issuer, outcome: "owner", person: ama.email, replaces: petra.who.email },
      reason: "The only owner lost both of their security keys",
    });
    const prove = atTheCommandLine(ama);
    await recovery.request(request, prove);
    // Nothing before its time. The passkey is asked for once more at the end.
    const early = await signIn(ama);
    assert.deepEqual((await early.b.ask("GET", ME)).json.roles, []);
    passed = 121 * 60;
    assert.equal((await recovery.complete(prove)).role, "platform_owner");
    passed = 0;
    // What the command asked for is due two hours from now as well.
    await f.root.query("UPDATE platform.provider_jobs SET available_at=now() WHERE state='queued'");
    await work();
    await nextSecond();
    const seen = await signIn(ama);
    assert.deepEqual([seen.to, seen.session.json.acr], ["/staff", "phr"]);
    const { roles } = (await seen.b.ask("GET", ME)).json;
    assert.deepEqual(
      roles.map((r: { role: string; origin: string }) => [r.role, r.origin]),
      [["platform_owner", "recovery"]],
    );
    await staysOut(petra.who);
  });
  await t.test("an owner whom a recovery appointed is reset like the first one", async () => {
    const lost = async () => {
      await staysOut(petra.who);
      await assert.rejects(first.prepare(ama.email, [], reason), { code: "bootstrap_done" });
    };
    // Whoever was replaced is suspended, so this is the only owner once more.
    const only = await reset("ama, the only owner", await signedIn(ama), { by: vito.who });
    assert.deepEqual(only.owners, [1, 1, 1]);
    assert.deepEqual(only.roles, [["platform_owner", "recovery"]]);
    await lost();
    const { who: by } = await acting("odette", "platform_owner");
    const one = await reset("ama, one of two owners", await signedIn(ama), { by, suspended: true });
    assert.deepEqual(one.owners, [2, 1, 2]);
    assert.deepEqual(one.roles, only.roles);
    await lost();
  });
  // A token of the kind that the provider gives to the console, which keeps it to itself.
  async function signedInAt(who: Person) {
    const page = await start(people.staff, { acr_values: "phr" });
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    if (!page.left) await who.key.use(page);
    return (await arrive(people.staff, page)).access_token as string;
  }
});
