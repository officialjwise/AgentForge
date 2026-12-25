// The administration API and the local Keycloak together (`pnpm identity:start` first). The first owner
// proves who they are at a command line, staff sign in with a passkey, and what is decided about an
// account happens at the provider. The passkey is made of software (infrastructure/identity/test/
// passkey.mjs) and the people are synthetic. Everything that they talk to is the real thing.
import assert from "node:assert/strict";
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
import { internal } from "../../src/common/ids";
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

test("the administration with Keycloak", async (t) => {
  const { Page, start, arrive } = await tool("pages.mjs");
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
  function atTheCommandLine(who: Person, enter: (page: any) => Promise<unknown>) {
    let seen: Promise<unknown> = Promise.resolve();
    const invited = async ({ address, code }: Invitation) => {
      const page = await new Page().open(address);
      for (
        let i = 0;
        i < 6 && !/device\/status|You.re all set|success/i.test(page.url + page.title);
        i++
      ) {
        if (/id="kc-form-login"/.test(page.html))
          await page.submit("kc-form-login", { username: who.email, password: who.password });
        else if (/id="kc-user-verify-device-user-code-form"/.test(page.html))
          await page.submit("kc-user-verify-device-user-code-form", { device_user_code: code });
        else if (/name="accept"/.test(page.html)) await page.submit(undefined, { accept: "Yes" });
        else await enter(page);
      }
    };
    const prove = prover(settings, quiet, (to) => void (seen = invited(to)));
    return async () => {
      const proof = await prove();
      await seen;
      return proof;
    };
  }

  let petra: Awaited<ReturnType<typeof signIn>> & { who: Person };
  await t.test(
    "the first owner shows a passkey at the command line, and is the owner",
    async () => {
      const who = await outsider("petra");
      const first = new Bootstrap(
        new Ceremony("bootstrap", ownerDb, id.issuer, messages, vault),
        30,
      );
      const { token } = (await first.prepare(who.email, ["super_administrator"], reason)) as {
        token: string;
      };
      const { person, roles } = (await first.complete(
        token,
        atTheCommandLine(who, (page) => who.key.use(page)),
      )) as { person: { email: string }; roles: Role[] };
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
  ) => {
    const asked = await change(from, path, body);
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    const url = "/admin/v1/approvals/" + asked.json.approval_id;
    const again = await signIn(petra.who);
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
  await t.test("nothing from before a reset opens anything after it", async () => {
    const chief = (await acting("oscar", "super_administrator")).b;
    const newest = async (before: string, { email }: Person) => {
      for (let i = 0; i < 60; i++) {
        const link: string = await people.linkSentTo(email);
        if (link !== before) return link;
        await delay(250);
      }
      throw Error("No other message arrived");
    };
    // How a page answers. One that leads nowhere any more has no form for it.
    const answer = async (at: any, what: () => Promise<unknown>) => {
      try {
        await what();
        return at.left ? "back to the console" : `${at.status} ${at.title}`;
      } catch (e) {
        return (e as Error).message;
      }
    };
    // As far as the password leads. The passkey comes next.
    const begin = async ({ email, password }: Person) => {
      const own = new Console(f, undefined as never);
      const to = await own.ask("GET", LOGIN + "?return=/staff");
      const at = await new Page().open(String(to.headers.location));
      await at.submit("kc-form-login", { username: email, password });
      return { own, at };
    };
    type Begun = Awaited<ReturnType<typeof begin>>;
    // Whether the page has led into the console as this member of staff.
    const inside = async ({ own, at }: Begun, staff: string) => {
      if (!at.left) return false;
      await own.ask("GET", at.left.pathname + at.left.search);
      return (await own.ask("GET", "/admin/v1/auth/session")).json?.staff?.id === staff;
    };
    // One try, because the provider closes an account for a while after a few wrong passwords.
    const getsIn = async (who: Person, staff: string) => {
      const next = await begin(who);
      if (/id="webauth"/.test(next.at.html)) await who.key.use(next.at).catch(() => undefined);
      return inside(next, staff);
    };
    for (const name of ["victor", "vera"]) {
      const suspended = name === "vera";
      const { who, b, page, session } = await acting(name, "security_administrator");
      const staff = session.json.staff.id as string;
      const old = { ...who };
      const tab = () => Object.assign(new Page(), { cookies: page.cookies });
      const confirmed = async (at: any) => {
        if (/id="webauth"/.test(at.html)) await who.key.use(at);
        return at;
      };
      // Somebody else sits at the browser in which they are signed in, and reads their mail for a while.
      const steps = ["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"];
      let link: string = await people.linkSentTo(who.email);
      const leftOpen = async () => {
        const since = Date.now();
        const own = b.copy();
        const to = await own.ask("GET", LOGIN + "?return=/account&action=add_passkey");
        const passkey = await confirmed(await tab().open(String(to.headers.location)));
        const password = await confirmed(
          await start(people.staff, { kc_action: "UPDATE_PASSWORD" }, tab()),
        );
        await people.sendLink(who, people.staff, steps);
        link = await newest(link, who);
        const opened = await people.openLink(link);
        for (const at of [password, opened]) assert.match(at.html, /id="kc-passwd-update-form"/);
        // Two pages after the password, and one from which the console has not heard yet.
        const [waiting, other, issued] = [await begin(who), await begin(who), await begin(who)];
        for (const { at } of [waiting, other, issued]) assert.match(at.html, /id="webauth"/);
        await who.key.use(issued.at);
        assert.ok(issued.at.left);
        return { since, own, passkey, password, opened, link, waiting, other, issued };
      };
      const sets = [await leftOpen(), await leftOpen()] as const;
      // They try everything that they have, and then to get in with what they have chosen.
      const attack = async (from: (typeof sets)[0], when: string) => {
        const { since, own, passkey, password, opened, link, waiting, other, issued } = from;
        // A page of this realm is over after five minutes, and then it would prove nothing.
        const age = Math.round((Date.now() - since) / 1000);
        assert.ok(age < 240, `The pages are ${age} s old`);
        const chosen = randomUUID() + randomUUID();
        const form = { "password-new": chosen, "password-confirm": chosen };
        const keys = ["page", "opened", "unopened"].map((x) => new Passkey("Theirs, " + x));
        const later = new Page();
        const answers = [
          await answer(passkey, () => keys[0]!.register(passkey)),
          await answer(password, () => password.submit("kc-passwd-update-form", form)),
          await answer(opened, async () => {
            await opened.submit("kc-passwd-update-form", form);
            await keys[1]!.register(opened);
          }),
          await answer(later, async () => {
            await later.open(link);
            await later.follow(/action-token/);
            await later.submit("kc-passwd-update-form", form);
            await keys[2]!.register(later);
          }),
          await answer(waiting.at, () => old.key.use(waiting.at)),
          // Once more the same page, then whatever else it offers, then from its beginning.
          await answer(other.at, async () => {
            await other.at.open(other.at.url);
            if (/kc-select-try-another-way-form/.test(other.at.html))
              await other.at.submit("kc-select-try-another-way-form", { tryAnotherWay: "on" });
          }),
          await answer(other.at, () => other.at.follow(/login-actions\/restart/)),
        ];
        if (passkey.left) await own.ask("GET", passkey.left.pathname + passkey.left.search);
        await nextSecond();
        const labels: string[] = (await people.kc.get(who.path + "/credentials")).map(
          (c: { userLabel?: string }) => c.userLabel ?? "",
        );
        const key = keys.find((k) => labels.includes(k.label)) ?? keys[0];
        const found = {
          "their passkeys": labels.filter((label) => label.startsWith("Theirs")),
          "in with what they chose": await getsIn({ ...who, password: chosen, key }, staff),
          "in with what there was before": await nextSecond().then(() => getsIn(old, staff)),
          "in with that page": (await own.ask("GET", ME)).status === 200,
          "in after the password": await inside(waiting, staff),
          "in another way": await inside(other, staff),
          "in with a code from before": await inside(issued, staff),
          "still in": (await b.ask("GET", ME)).status === 200,
        };
        const said = { "seconds since the pages were opened": age, answers, found };
        t.diagnostic(`${name}, ${when}: ${JSON.stringify(said)}`);
        return found;
      };
      const nothing = {
        "their passkeys": [],
        "in with what they chose": false,
        "in with what there was before": false,
        "in with that page": false,
        "in after the password": false,
        "in another way": false,
        "in with a code from before": false,
        "still in": false,
      };

      if (suspended) {
        await done(chief, `/staff/${staff}/suspend`);
        await work();
      }
      // The provider has not heard of it yet, so everything from before still works there.
      let between = "";
      await agreed(chief, `/staff/${staff}/authenticators/reset`, {}, async () => {
        await nextSecond();
        // Whoever is suspended is refused there as well by now.
        if (suspended) return;
        const { asked, to, session } = await signIn(old);
        between = JSON.stringify([asked, to, session.status]);
        t.diagnostic(`${name}, between the decision and the work: ${between}`);
      });
      if (suspended) await agreed(chief, `/staff/${staff}/reinstate`);
      const gone = (await people.kc.get(old.path, [404])) === undefined;
      who.path = await people.registered(who.email, people.staff);
      await nextSecond();
      const found = [await attack(sets[0], "right after it")];
      const left = await credentials(who);

      // They come back with the link that the reset sent, and nobody else does then either.
      await setUp(await newest(link, who), who);
      await nextSecond();
      const back = await signIn(who);
      assert.deepEqual([back.to, back.session.json.staff.id], ["/staff", staff]);
      const { roles } = (await back.b.ask("GET", ME)).json;
      assert.deepEqual(
        roles.map((r: { role: string }) => r.role),
        ["security_administrator"],
      );
      found.push(await attack(sets[1], "once they are back"));
      // All of it at the end, so that a run in which something gets through shows everything.
      assert.deepEqual(found, [nothing, nothing], name);
      assert.deepEqual([gone, left], [true, []]);
      const passed = ["password", "passkey"];
      const refused = [passed, "/auth/sign-in?error=failed&return=%2Fstaff", 401];
      assert.equal(between, suspended ? "" : JSON.stringify(refused));
      assert.deepEqual(await credentials(who), ["password", "webauthn"]);
      assert.equal((await signIn(who)).to, "/staff");
    }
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
  await t.test("a recovered owner is not locked out, and the lost one is", async () => {
    const ama = await outsider("ama");
    const { privateKey, publicKey: anchor } = generateKeyPairSync("ed25519");
    let passed = 0;
    const recovery = new Recoveries(
      new Ceremony("recovery", ownerDb, id.issuer, messages, vault, () => passed),
      { anchor, wait: 120, contacts: [`advisor.${people.run}@contacts.example.test`] },
    );
    const request = await sign(privateKey, {
      ...{ issuer: id.issuer, outcome: "owner", person: ama.email, replaces: petra.who.email },
      reason: "The only owner lost both of their security keys",
    });
    const prove = atTheCommandLine(ama, (page) => ama.key.use(page));
    await recovery.request(request, prove);
    // Nothing before its time. The passkey is asked for once more at the end.
    const early = await signIn(ama);
    assert.deepEqual((await early.b.ask("GET", ME)).json.roles, []);
    passed = 121 * 60;
    assert.equal((await recovery.complete(prove)).role, "platform_owner");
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
    const { email, password, path } = petra.who;
    const lost = await start(people.staff);
    await lost.submit("kc-form-login", { username: email, password });
    assert.equal(lost.left, undefined);
    assert.equal((await people.kc.get(path)).enabled, false);
  });
  // A token of the kind that the provider gives to the console, which keeps it to itself.
  async function signedInAt(who: Person) {
    const page = await start(people.staff, { acr_values: "phr" });
    await page.submit("kc-form-login", { username: who.email, password: who.password });
    if (!page.left) await who.key.use(page);
    return (await arrive(people.staff, page)).access_token as string;
  }
});
