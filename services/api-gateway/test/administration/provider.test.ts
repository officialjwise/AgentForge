// What was decided about an account is carried out at the identity provider: once, in the order of the
// decisions, and after every failure. The provider here runs inside the test process; the tests in
// test/live ask the real one.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import type { Pool } from "pg";
import type { Role } from "../../src/admin/authz/engine";
import { Messages } from "../../src/admin/mail";
import { Jobs, type Sides } from "../../src/admin/worker/jobs";
import { Operator } from "../../src/admin/worker/operator";
import { Vault } from "../../src/common/crypto";
import { external, internal, uuid } from "../../src/common/ids";
import { operations } from "../../src/config/config";
import { pool, transaction } from "../../src/db/transaction";
import { Mailer } from "../../src/mail/queue";
import { way, type Held } from "../directory";
import { account, issuer } from "../issuer";
import { Browser } from "../integration/browser";
import { uncounted } from "../integration/plans";
import { cfg, parties as clients, setup, sink, worker, type Person } from "../integration/setup";
import { failing } from "./faults";
import { bureau, id, parties, type Colleague } from "./staff";
const own = operations(process.env);
const reason = "Agreed with the people on duty today";
const customersRealm = "https://issuer.test/realm";
const link = {
  client: id.webClient,
  seconds: 4 * 3600,
  actions: ["VERIFY_EMAIL", "UPDATE_PASSWORD", "webauthn-register"],
};
// Somebody follows the link that was sent to them, and registers something there.
const follow = (account: Held, ...ways: Held["ways"]) => {
  account.emailVerified = true;
  account.ways.push(...ways);
};
async function office(t: TestContext) {
  const f = await bureau(),
    c = await setup();
  const relay = pool(worker);
  const staff = await issuer({ ...parties, operator: own.staff.operator }),
    customers = await issuer({ ...clients, operator: own.customers.operator });
  const lines: string[] = [];
  const log = sink((line) => lines.push(line));
  const operator = (idp: typeof staff, client: typeof own.staff.operator) =>
    new Operator({ issuer: idp.url, timeout: 2000 }, client, log);
  const sides: Sides = {
    staff: {
      issuer: id.issuer,
      operator: operator(staff, own.staff.operator),
      console: own.staff.console,
    },
    customers: {
      issuer: customersRealm,
      operator: operator(customers, own.customers.operator),
    },
  };
  const messages = new Messages(new Mailer(new Vault(own.mailSecrets), own.webOrigin));
  const jobs = (db: Pool = relay) => new Jobs(db, worker, sides, messages, log);
  // Whatever other tests have left behind is no business of these.
  const quieten = () =>
    f.root.query(`WITH over AS (UPDATE platform.provider_jobs SET state='failed',finished_at=now()
 WHERE state='queued') UPDATE platform.users SET factors_asked_at=now()`);
  await quieten();
  t.after(async () => {
    await quieten();
    await relay.end();
    await Promise.all([f.close(), c.close(), staff.close(), customers.close()]);
    // Nothing that a log keeps says who it was about, or could be used to sign in.
    assert.doesNotMatch(lines.join(""), /@[\w.-]+\.test\b|eyJ/);
  });
  // Works until nothing is left that could be done now.
  const work = async (db?: Pool) => {
    const w = jobs(db);
    const end = Date.now() + 30000;
    while (await w.step()) assert.ok(Date.now() < end, "It never ends");
    return w.metrics;
  };
  // A second attempt waits a while. Here it does not. What is held back stays so.
  const due = () =>
    f.root.query(`UPDATE platform.provider_jobs SET available_at=greatest(now(),held_until)
 WHERE state='queued'`);
  // So much time passes that no link works any more that was sent to somebody.
  const over = (who: string) =>
    f.root.query(
      `UPDATE platform.provider_jobs SET created_at=created_at-t.later,available_at=available_at-t.later,
 sent_at=sent_at-t.later,held_until=held_until-t.later,finished_at=finished_at-t.later
 FROM (SELECT interval '256 minutes' AS later) t WHERE subject_id=$1`,
      [internal("stf", who)],
    );
  // A member of staff who has an account at the provider.
  const somebody = async (roles: readonly Role[], name: string, held: Partial<Held> = {}) => {
    const who = await f.colleague(roles, name);
    const [row] = await f.beyond(
      "UPDATE platform.users SET factors_asked_at=now() WHERE id=$1 RETURNING subject",
      [who.id],
    );
    return {
      ...who,
      account: staff.directory.put({ id: row!.subject, email: who.email, ...held }),
    };
  };
  const owner = await somebody(["platform_owner"], "Petra Owner"),
    chief = await somebody(["super_administrator"], "Sam Super");
  // Sam asks and Petra agrees. What comes back is the approval, which waits for the provider.
  const agreed = async (path: string, body: object = {}) => {
    const asked = await chief.as("POST", "/admin/v1" + path, { body: { reason, ...body } });
    assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
    const approval = asked.json.approval_id as string;
    const r = await owner.as("POST", `/admin/v1/approvals/${approval}/approve`, { body: {} });
    assert.equal(r.json.state, "approved", JSON.stringify(r.json));
    return { approval, target: asked.json.target.id as string };
  };
  // What Sam may do alone.
  const done = async (path: string) => {
    const r = await chief.as("POST", "/admin/v1" + path, { body: { reason } });
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
  };
  const stateOf = async (approval: string) =>
    (await owner.as("GET", "/admin/v1/approvals/" + approval)).json.state as string;
  const invited = async (
    email = randomUUID() + "@staff.example.test",
    name = "Fiona van der Berg",
  ) => {
    const role = "finance_administrator";
    return { email, ...(await agreed("/staff/invitations", { email, name, role })) };
  };
  // The work about somebody, oldest first, and what the trail says that became of it.
  const jobsOf = async (who: string) =>
    (
      await f.root.query<{ kind: string; state: string; attempts: number; code: string | null }>(
        `SELECT kind,state,attempts,last_error_code AS code FROM platform.provider_jobs
 WHERE subject_id=$1 ORDER BY id`,
        [internal(who.startsWith("stf") ? "stf" : "usr", who)],
      )
    ).rows;
  const said = async (who: string) =>
    (
      await f.root.query<{ action: string; outcome: string; code: string | null; details: any }>(
        `SELECT action,outcome,code,details FROM platform.audit_events
 WHERE target=$1 AND actor_id='identity-worker' ORDER BY seq`,
        [who],
      )
    ).rows.map((r) => [r.action, r.outcome, r.details.result ?? r.code]);
  const open = async (who: string) =>
    (
      await f.root.query<{ kind: string; details: Record<string, unknown> }>(
        "SELECT kind,details FROM platform.findings WHERE target=$1 AND resolved_at IS NULL",
        [who],
      )
    ).rows;
  // What AgentForge knows about a customer's account at the provider, now and from before.
  const knownOf = async (who: Pick<Person, "id">) => {
    const [row] = await f.beyond(
      `SELECT u.subject,u.sessions_from='infinity' AS closed,
 array(SELECT o.subject FROM control.former_accounts o WHERE o.user_id=u.id ORDER BY o.replaced_at) AS former
 FROM control.users u WHERE u.id=$1`,
      [who.id],
    );
    return row as { subject: string; closed: boolean; former: string[] };
  };
  // A customer who has an account at the provider, with everything that such an account can have.
  const customer = async (held: Partial<Held> = {}) => {
    const who = await c.person("Ama Mensah");
    const { subject } = await knownOf(who);
    const account = customers.directory.put({
      id: subject,
      email: who.email,
      firstName: "Ama",
      lastName: "Mensah",
      // Somebody has asked for another address, and has not opened the link yet.
      attributes: { "kc.email.pending": ["somebody.else@northwind.test"] },
      ways: [way("password"), way("otp"), way("recovery-authn-codes")],
      connected: ["google", "github"],
      ...held,
    });
    return { ...who, account, at: "/users/" + who.wire };
  };
  // Our copy of somebody's factors that are still there.
  const copyOf = async (who: Colleague) =>
    (
      await f.root.query<{ id: string; kind: string; label: string | null; ref: string }>(
        `SELECT id,kind,label,provider_ref AS ref FROM platform.authenticators
 WHERE user_id=$1 AND removed_at IS NULL ORDER BY added_at,id`,
        [who.id],
      )
    ).rows;
  // The only account at the provider with this address.
  const accountOf = (email: string) => {
    const [account, ...more] = staff.directory.at(email);
    assert.deepEqual(more, [], "More than one account");
    return account!;
  };
  // Which account AgentForge takes for this person.
  const knownAs = async (who: string) =>
    (
      await f.root.query<{ subject: string }>("SELECT subject FROM platform.users WHERE id=$1", [
        internal("stf", who),
      ])
    ).rows[0]!.subject;
  const gone = async (who: Colleague) =>
    (
      await f.root.query<{ id: string }>(
        "SELECT id FROM platform.authenticators WHERE user_id=$1 AND removed_at IS NOT NULL",
        [who.id],
      )
    ).rows.map((r) => r.id);
  // Somebody signed in, or registered a factor from the console, so their factors are read.
  const reading = (who: Pick<Colleague, "id">, parameters: object = {}) =>
    f.beyond(
      `INSERT INTO platform.provider_jobs (id,realm,kind,subject_id,parameters,correlation_id,created_at,
 available_at) VALUES ($1,'staff','read_factors',$2,$3,'req_test',now(),now())`,
      [uuid(), who.id, parameters],
    );
  // Every connection breaks once at every moment, to the database and to the provider, before and after
  // the other side has done what it was asked for. The work is then done again, and has to end the same.
  async function everywhere<T>(
    prepare: () => Promise<T>,
    check: (made: T, broken: string) => Promise<void>,
    // How things are between the attempt that broke off and the next one.
    meanwhile: (made: T, broken: string) => Promise<void> = async () => undefined,
  ) {
    const tried = { database: 0, provider: 0 };
    for (const when of ["before", "after"] as const) {
      for (let at = 1, more = true; more; at++) {
        const made = await prepare();
        const broken = failing(relay, at, when);
        await work(broken.db).catch((e: { code?: string }) => assert.equal(e.code, "08006"));
        more = broken.failed !== undefined;
        if (more) tried.database++;
        await meanwhile(made, `${when} statement ${at}: ${broken.failed}`);
        await due();
        await work();
        await check(made, `${when} statement ${at}: ${broken.failed}`);
      }
      for (let at = 1, more = true; more; at++) {
        const made = await prepare();
        const lost = { at, when };
        for (const idp of [staff, customers]) idp.state.lost = lost;
        await work();
        more = lost.at <= 0;
        if (more) tried.provider++;
        for (const idp of [staff, customers]) idp.state.lost = undefined;
        await meanwhile(made, `${when} request ${at}`);
        await due();
        await work();
        await check(made, `${when} request ${at}`);
      }
    }
    return tried;
  }
  return {
    ...{
      f,
      c,
      relay,
      staff,
      customers,
      lines,
      jobs,
      work,
      due,
      over,
      somebody,
      owner,
      chief,
      agreed,
      done,
    },
    ...{ stateOf, invited, jobsOf, said, open, copyOf, gone, reading, everywhere },
    ...{ customer, knownOf },
    ...{ accountOf, knownAs },
  };
}

test("an invitation becomes one account that nobody can use yet, and a link", async (t) => {
  const o = await office(t);
  const address = `New.Person.${randomUUID()}@Staff.Example.test`;
  const { approval, target } = await o.invited(address);
  assert.equal(await o.jobs().step(), true);
  assert.equal(await o.stateOf(approval), "approved", "Nobody can use it without the link");
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  const [account, ...more] = o.staff.directory.at(address);
  assert.deepEqual(more, []);
  assert.partialDeepStrictEqual(account, {
    email: address.toLowerCase(),
    firstName: "Fiona",
    lastName: "van der Berg",
    enabled: true,
    emailVerified: false,
    ways: [],
    links: [link],
  });
  const [row] = await o.f.beyond("SELECT subject FROM platform.users WHERE id=$1", [
    internal("stf", target),
  ]);
  assert.equal(row!.subject, account!.id);
  assert.equal(await o.stateOf(approval), "executed");
  assert.deepEqual(await o.said(target), [
    ["provider.account_created", "allowed", "created"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
  const entries = (await o.f.trail()).filter((e) => e.target_id === target).slice(-2);
  for (const e of entries)
    assert.deepEqual(
      [e.actor_type, e.actor_id, e.authority],
      ["system", "identity-worker", approval],
    );
  // The provider writes to them. A second message from us would only confuse.
  assert.deepEqual(await o.f.mails(address), []);
  // They lost the link, so the invitation is repeated. What stands there about them stays, and nobody is
  // told that it changed.
  const again = await o.invited(address, "Somebody Else");
  assert.equal(again.target, target);
  const [asked] = await o.f.beyond(
    "SELECT target_label,changes FROM platform.approvals WHERE id=$1",
    [internal("apr", again.approval)],
  );
  assert.deepEqual(asked, {
    target_label: "Fiona van der Berg",
    changes: [{ field: "invitation", from: "sent", to: "sent again" }],
  });
  // As long as the first link works, there is no second one.
  await o.work();
  assert.deepEqual(o.staff.directory.at(address), [{ ...account, links: [link] }]);
  assert.equal(await o.stateOf(again.approval), "approved");
  await o.over(target);
  await o.work();
  assert.deepEqual(o.staff.directory.at(address), [{ ...account, links: [link, link] }]);
  assert.equal(await o.stateOf(again.approval), "executed");
  assert.deepEqual((await o.said(target)).slice(2), [
    ["provider.account_created", "allowed", "known"],
    ["provider.link_sent", "held", "link_open"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
});
test("nobody has two links that work, and none keeps back what is decided meanwhile", async (t) => {
  const o = await office(t);
  const { email, target } = await o.invited();
  await o.work();
  const first = o.accountOf(email);
  await o.agreed(`/staff/${target}/authenticators/reset`);
  await o.work();
  // The link that went out leads to an account that is gone. The next one is held back all the same.
  const account = o.accountOf(email);
  assert.notEqual(account.id, first.id);
  assert.deepEqual([first.links, account.links], [[link], []]);
  // The held one is no work that is late.
  const waiting = async () =>
    (
      await o.f.root.query<{ waiting: number }>(
        "SELECT waiting FROM control.queues() WHERE queue='identity_work'",
      )
    ).rows[0]!.waiting;
  assert.equal(await waiting(), 0);
  await o.done(`/staff/${target}/suspend`);
  await o.work();
  assert.equal(account.enabled, false, "A suspension waits for no link");
  // Whoever comes back needs a link as well. One is on its way, and it is enough.
  const back = await o.agreed(`/staff/${target}/reinstate`);
  await o.work();
  assert.equal(await o.stateOf(back.approval), "executed");
  assert.deepEqual([account.enabled, account.links], [true, []]);
  await o.over(target);
  assert.equal(await waiting(), 1);
  await o.work();
  await o.work();
  assert.deepEqual(account.links, [link]);
  assert.deepEqual((await o.said(target)).slice(2), [
    ["provider.factors_reset", "allowed", "replaced"],
    ["provider.link_sent", "held", "link_open"],
    ["provider.account_disabled", "allowed", "disabled"],
    ["provider.account_enabled", "allowed", "enabled"],
    ["provider.link_sent", "cancelled", "link_waiting"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
  // They used it. Whoever has a passkey needs no link, whatever is decided.
  follow(account, way("password"), way("webauthn", "Laptop"));
  const third = await o.invited(email);
  await o.work();
  assert.equal(await o.stateOf(third.approval), "executed");
  assert.equal(account.links.length, 1);
  assert.deepEqual((await o.said(target)).at(-1), [
    "provider.link_sent",
    "cancelled",
    "has_passkey",
  ]);
  // A link that is held back is held back once, whatever breaks.
  const twice = async () => {
    const first = await o.invited();
    await o.work();
    return { ...first, again: (await o.invited(first.email)).approval };
  };
  await o.everywhere(twice, async (made, broken) => {
    assert.equal(o.staff.directory.at(made.email)[0]!.links.length, 1, broken);
    assert.equal(await o.stateOf(made.again), "approved", broken);
    assert.deepEqual(
      (await o.said(made.target)).slice(2),
      [
        ["provider.account_created", "allowed", "known"],
        ["provider.link_sent", "held", "link_open"],
      ],
      broken,
    );
  });
  await o.f.trail();
});
test("a lost connection never makes a second account and never loses the link", async (t) => {
  const o = await office(t);
  let both = 0;
  const tried = await o.everywhere(o.invited, async ({ email, approval, target }, broken) => {
    const accounts = o.staff.directory.at(email);
    assert.equal(accounts.length, 1, broken);
    assert.ok(accounts[0]!.links.length >= 1, broken);
    assert.equal(await o.stateOf(approval), "executed", broken);
    const said = await o.said(target);
    assert.deepEqual(
      said.map(([action, outcome]) => [action, outcome]),
      [
        ["provider.account_created", "allowed"],
        ["provider.link_sent", "allowed"],
      ],
      broken,
    );
    // Either the first attempt was heard of, or the second one found what it had left.
    assert.ok(["created", "found"].includes(said[0]![2]), broken);
    assert.deepEqual(
      (await o.jobsOf(target)).map((j) => [j.kind, j.state]),
      [
        ["create", "done"],
        ["set_up", "done"],
      ],
      broken,
    );
    if (accounts[0]!.links.length === 1) return;
    // The first link had gone out before the connection broke, so two of them work, and only one is known.
    // When both are used, one passkey has its reason and the other one is found.
    both++;
    follow(
      accounts[0]!,
      ...[way("password"), way("webauthn", "Laptop"), way("webauthn", "Stranger")],
    );
    await o.reading({ id: internal("stf", target)! });
    await o.work();
    assert.deepEqual(
      (await o.said(target)).slice(2),
      [
        ["authenticator.added", "allowed", "expected"],
        ["authenticator.added", "allowed", "unexpected"],
      ],
      broken,
    );
  });
  // Two pieces of work: neither of them has only a few moments.
  assert.ok(tried.database >= 40 && tried.provider >= 6, JSON.stringify(tried));
  assert.ok(both >= 2, "It breaks after the link at the provider and at the database");
  await o.f.trail();
});
test("an account that is there already is only taken when nobody can use it", async (t) => {
  const o = await office(t);
  const at = (held: Partial<Held>) =>
    o.staff.directory.put({ email: randomUUID() + "@staff.example.test", ...held });
  // Somebody created it by hand and never sent a link.
  const empty = at({});
  const { target } = await o.invited(empty.email.toUpperCase());
  await o.work();
  assert.deepEqual(o.staff.directory.at(empty.email), [{ ...empty, links: [link] }]);
  assert.deepEqual((await o.said(target))[0], ["provider.account_created", "allowed", "found"]);
  const refused: [held: Partial<Held>, code: string][] = [
    [{ ways: [way("password")] }, "account_in_use"],
    [{ ways: [way("webauthn", "Laptop")] }, "account_in_use"],
    [{ enabled: false }, "account_off"],
  ];
  for (const [held, code] of refused) {
    const used = at(held);
    const before = structuredClone(used);
    const { approval, target: who } = await o.invited(used.email);
    assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
    assert.deepEqual(used, before, "Nothing about it changes");
    assert.deepEqual(await o.said(who), [["provider.account_created", "failed", code]]);
    assert.deepEqual(await o.open(who), [
      { kind: "provider_work_failed", details: { operation: "create", code } },
    ]);
    assert.equal(await o.stateOf(approval), "approved", "It never says that it was carried out");
  }
});
test("whoever was invited and suspended is not invited again", async (t) => {
  const o = await office(t);
  const { email, target } = await o.invited();
  await o.done(`/staff/${target}/suspend`);
  await o.work();
  // The suspension came before the provider had heard of anything.
  assert.deepEqual(o.staff.directory.at(email), []);
  assert.deepEqual(await o.said(target), [
    ["provider.account_created", "cancelled", "superseded"],
    ["provider.account_disabled", "allowed", "absent"],
  ]);
  const r = await o.chief.as("POST", "/admin/v1/staff/invitations", {
    body: { email, name: "Fiona", role: "finance_administrator", reason },
  });
  assert.deepEqual(
    [r.status, r.code, r.json.reason],
    [409, "resource.conflict", "account_disabled"],
  );
  // Reinstating is the way back, and it creates the account that is still missing.
  await o.agreed(`/staff/${target}/reinstate`);
  await o.work();
  assert.deepEqual(
    o.staff.directory.at(email).map((a) => [a.enabled, a.links]),
    [[true, [link]]],
  );
});
test("several workers share the work and never do any of it twice", async (t) => {
  const o = await office(t);
  const all = [];
  for (let i = 0; i < 8; i++) all.push(await o.invited());
  const { asked } = o.staff.directory;
  const before = asked.length;
  const metrics = await Promise.all(Array.from({ length: 5 }, () => o.work()));
  // Somebody who found nothing to do may have left before the links were due.
  await o.work();
  assert.equal(
    metrics.reduce((sum, m) => sum + m.retried + m.failed, 0),
    0,
  );
  for (const { email, approval } of all) {
    assert.deepEqual(
      o.staff.directory.at(email).map((a) => a.links),
      [[link]],
    );
    assert.equal(await o.stateOf(approval), "executed");
  }
  const count = (what: string) => asked.slice(before).filter((a) => a === what).length;
  assert.deepEqual([count("POST users"), count("PUT users :id execute-actions-email")], [8, 8]);
});
test("a suspension and a way back happen in the order in which they were decided", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", {
    ways: [way("password"), way("webauthn", "Laptop")],
  });
  const { account } = rene;
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.work();
  assert.deepEqual([account.enabled, account.ended], [false, 1]);
  const back = await o.agreed(`/staff/${rene.wire}/reinstate`);
  assert.equal(await o.stateOf(back.approval), "approved");
  await o.work();
  assert.deepEqual([account.enabled, account.links], [true, []], "They have what they need");
  assert.equal(await o.stateOf(back.approval), "executed");
  // Two decisions before the first was carried out: only the last one counts, whichever that is.
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.agreed(`/staff/${rene.wire}/reinstate`);
  await o.work();
  assert.deepEqual([account.enabled, account.ended], [true, 1]);
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.work();
  const third = await o.agreed(`/staff/${rene.wire}/reinstate`);
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.work();
  assert.equal(account.enabled, false);
  assert.equal(await o.stateOf(third.approval), "executed");
  assert.deepEqual(await o.said(rene.wire), [
    ["provider.account_disabled", "allowed", "disabled"],
    ["provider.account_enabled", "allowed", "enabled"],
    ["provider.account_disabled", "cancelled", "superseded"],
    ["provider.account_enabled", "allowed", "enabled"],
    ["provider.account_disabled", "allowed", "disabled"],
    ["provider.account_enabled", "cancelled", "superseded"],
    ["provider.account_disabled", "allowed", "disabled"],
  ]);
  // Work that has to be tried again keeps back what was decided later about the same person only.
  const other = await o.somebody(["release_manager"], "Yaw Darko");
  o.staff.state.down = true;
  await o.agreed(`/staff/${rene.wire}/reinstate`);
  assert.deepEqual(await o.work(), { done: 0, retried: 1, failed: 0 });
  o.staff.state.down = false;
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.done(`/staff/${other.wire}/sessions/revoke`);
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  assert.equal(other.account.ended, 1);
  assert.deepEqual(
    (await o.jobsOf(rene.wire)).slice(-2).map((j) => [j.kind, j.state, j.attempts]),
    [
      ["enable", "queued", 1],
      ["disable", "queued", 0],
    ],
  );
  await o.due();
  assert.deepEqual(await o.work(), { done: 2, retried: 0, failed: 0 });
  assert.deepEqual((await o.said(rene.wire)).slice(-2), [
    ["provider.account_enabled", "cancelled", "superseded"],
    ["provider.account_disabled", "allowed", "disabled"],
  ]);
  await o.f.trail();
});
test("while the provider is away a decision counts here, and the rest follows", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release");
  assert.equal((await rene.as("GET", "/admin/v1/me")).status, 200);
  o.staff.state.down = true;
  await o.done(`/staff/${rene.wire}/suspend`);
  assert.equal((await rene.as("GET", "/admin/v1/me")).status, 401, "It counts at once");
  assert.deepEqual(await o.work(), { done: 0, retried: 1, failed: 0 });
  assert.deepEqual(await o.jobsOf(rene.wire), [
    { kind: "disable", state: "queued", attempts: 1, code: "dependency.unavailable" },
  ]);
  // It is not due at once, and a short outage is nothing that somebody has to look at.
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 0 });
  assert.deepEqual(await o.open(rene.wire), []);
  await o.f.beyond(
    "UPDATE platform.provider_jobs SET created_at=now()-interval '11 minutes' WHERE subject_id=$1",
    [rene.id],
  );
  for (let i = 0; i < 2; i++) {
    await o.due();
    assert.deepEqual(await o.work(), { done: 0, retried: 1, failed: 0 });
    assert.deepEqual(await o.open(rene.wire), [
      {
        kind: "provider_work_failed",
        details: { operation: "disable", code: "dependency.unavailable" },
      },
    ]);
  }
  o.staff.state.down = false;
  await o.due();
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  assert.equal(rene.account.enabled, false);
  assert.deepEqual(await o.open(rene.wire), [], "It closes with the first success");
  assert.deepEqual(await o.said(rene.wire), [["provider.account_disabled", "allowed", "disabled"]]);
});
test("a credential that the provider has forgotten is asked for again", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release");
  await o.done(`/staff/${rene.wire}/sessions/revoke`);
  await o.work();
  o.staff.state.forgotten = true;
  await o.done(`/staff/${rene.wire}/sessions/revoke`);
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  assert.equal(rene.account.ended, 2);
});
test("a worker that was too slow writes nothing any more", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release");
  await o.done(`/staff/${rene.wire}/suspend`);
  let other: Promise<unknown> | undefined;
  o.staff.state.changing = async (what) => {
    if (other || !what.endsWith("/logout")) return;
    // The lease is over while this request is on its way, and somebody else takes the work.
    await o.due();
    other = o.work();
    await other;
  };
  const metrics = await o.work();
  o.staff.state.changing = undefined;
  assert.deepEqual(metrics, { done: 0, retried: 0, failed: 0 });
  assert.deepEqual(await o.jobsOf(rene.wire), [
    { kind: "disable", state: "done", attempts: 2, code: null },
  ]);
  const once = [["provider.account_disabled", "allowed", "disabled"]];
  assert.deepEqual(await o.said(rene.wire), once);
  // The same while the second worker is still busy: only the one that holds the work writes its end.
  const kofi = await o.somebody(["release_manager"], "Kofi Boateng");
  await o.done(`/staff/${kofi.wire}/suspend`);
  let second: ReturnType<typeof o.work> | undefined;
  let there!: () => void, go!: () => void;
  const arrived = new Promise<void>((resolve) => (there = resolve)),
    gate = new Promise<void>((resolve) => (go = resolve));
  o.staff.state.changing = async (what) => {
    if (!what.endsWith("/logout")) return;
    if (second) {
      there();
      return gate;
    }
    await o.due();
    second = o.work();
    await arrived;
  };
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 0 });
  assert.deepEqual(await o.jobsOf(kofi.wire), [
    { kind: "disable", state: "queued", attempts: 2, code: null },
  ]);
  assert.deepEqual(await o.said(kofi.wire), []);
  go();
  assert.deepEqual(await second, { done: 1, retried: 0, failed: 0 });
  o.staff.state.changing = undefined;
  assert.deepEqual(await o.said(kofi.wire), once);
});
test("a reset leaves nothing with which anybody could sign in", async (t) => {
  const o = await office(t);
  const ways = () => [way("password"), way("webauthn", "Laptop"), way("otp", "Phone")];
  const reset = async () => {
    const rene = await o.somebody(["release_manager"], "Rene Release", { ways: ways() });
    await o.reading(rene);
    await o.work();
    assert.equal((await o.copyOf(rene)).length, 2);
    return { rene, ...(await o.agreed(`/staff/${rene.wire}/authenticators/reset`)) };
  };
  const { rene, approval } = await reset();
  // Whoever is signed in somewhere registers another factor at every step of the work.
  o.staff.state.changing = () => void rene.account.ways.push(way("webauthn", "Stranger"));
  await o.work();
  o.staff.state.changing = undefined;
  // The account from before was closed first, and it is gone with everything that belongs to it.
  assert.deepEqual([rene.account.enabled, rene.account.ended, rene.account.links], [false, 1, []]);
  const account = o.accountOf(rene.email);
  assert.notEqual(account.id, rene.account.id);
  assert.equal(await o.knownAs(rene.wire), account.id);
  assert.deepEqual([account.ways, account.links], [[], [link]]);
  assert.deepEqual([account.enabled, account.emailVerified], [true, false]);
  assert.deepEqual([account.firstName, account.lastName], ["Rene", "Release"]);
  assert.deepEqual(await o.copyOf(rene), []);
  assert.equal(await o.stateOf(approval), "executed");
  // The first look at them found two. What the stranger added came and went without being seen.
  assert.deepEqual(await o.said(rene.wire), [
    ["authenticator.added", "allowed", "expected"],
    ["authenticator.added", "allowed", "expected"],
    ["provider.factors_reset", "allowed", "replaced"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
  const { rows } = await o.f.root.query(
    "SELECT details FROM platform.audit_events WHERE target=$1 AND action='provider.factors_reset'",
    [rene.wire],
  );
  assert.deepEqual(
    [
      rows[0]!.details.former_account,
      rows[0]!.details.new_account,
      rows[0]!.details.authenticators,
    ],
    [rene.account.id, account.id, 2],
  );
  // The link tells them. One message for every factor would say the same three times.
  assert.deepEqual(await o.f.mails(rene.email, "staff.authenticator_changed"), []);
  // The passkey that they register with the link is expected. A second one is not.
  follow(account, way("password"), way("webauthn", "New laptop"));
  await o.reading(rene);
  await o.work();
  account.ways.push(way("webauthn", "Stranger"));
  await o.reading(rene);
  await o.work();
  assert.deepEqual((await o.said(rene.wire)).slice(4), [
    ["authenticator.added", "allowed", "expected"],
    ["authenticator.added", "allowed", "unexpected"],
  ]);
  // The first link is used up, so nothing has to wait for it.
  await o.agreed(`/staff/${rene.wire}/authenticators/reset`);
  await o.work();
  const third = o.accountOf(rene.email);
  assert.notEqual(third.id, account.id);
  assert.deepEqual([third.ways, third.links], [[], [link]]);
  await o.everywhere(reset, async (made, broken) => {
    const now = o.accountOf(made.rene.email);
    assert.notEqual(now.id, made.rene.account.id, broken);
    assert.equal(await o.knownAs(made.rene.wire), now.id, broken);
    assert.deepEqual([now.ways, now.enabled], [[], true], broken);
    assert.ok(now.links.length >= 1, broken);
    assert.deepEqual(await o.copyOf(made.rene), [], broken);
    assert.equal(await o.stateOf(made.approval), "executed", broken);
    assert.deepEqual(
      (await o.said(made.rene.wire)).slice(2).map(([action]) => action),
      ["provider.factors_reset", "provider.link_sent"],
      broken,
    );
  });
  await o.f.trail();
});
test("a link explains no passkey of somebody who has not followed it", async (t) => {
  const o = await office(t);
  // After a reset, and for somebody who comes back without a passkey and has been here for long.
  const ways = [way("password"), way("webauthn", "Laptop")];
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways }),
    vera = await o.somebody(["release_manager"], "Vera Release", { ways: [way("password")] });
  await o.agreed(`/staff/${rene.wire}/authenticators/reset`);
  await o.done(`/staff/${vera.wire}/suspend`);
  await o.agreed(`/staff/${vera.wire}/reinstate`);
  await o.work();
  for (const who of [rene, vera]) {
    const account = o.accountOf(who.email);
    assert.deepEqual([account.links, account.emailVerified], [[link], false]);
    const before = (await o.said(who.wire)).length;
    // However it got there, they are told and somebody has to look at it.
    account.ways.push(way("webauthn", "Stranger"));
    await o.reading(who);
    await o.work();
    const [stranger] = await o.copyOf(who);
    assert.deepEqual(await o.open(external("atr", stranger!.id)), [
      { kind: "factor_unknown", details: { staff_id: who.wire, kind: "passkey" } },
    ]);
    const news = await o.f.mails(who.email, "staff.authenticator_changed");
    assert.deepEqual(
      news.map((m) => m.values.change),
      ["Passkey added"],
    );
    // Their own comes from the link, and nobody asks about that.
    follow(account, way("webauthn", "New laptop"));
    await o.reading(who);
    await o.work();
    assert.deepEqual((await o.said(who.wire)).slice(before), [
      ["authenticator.added", "allowed", "unexpected"],
      ["authenticator.added", "allowed", "expected"],
    ]);
  }
  await o.f.trail();
});
test("somebody who is suspended is reset, and comes back with nothing from before", async (t) => {
  const o = await office(t);
  const reset = async () => {
    const vera = await o.somebody(["release_manager"], "Vera Release", {
      ways: [way("password"), way("webauthn", "Stranger")],
    });
    await o.done(`/staff/${vera.wire}/suspend`);
    await o.work();
    return { vera, ...(await o.agreed(`/staff/${vera.wire}/authenticators/reset`)) };
  };
  const { vera, approval } = await reset();
  await o.work();
  const account = o.accountOf(vera.email);
  assert.notEqual(account.id, vera.account.id);
  // Nobody gets a link while they are suspended.
  assert.deepEqual([account.enabled, account.ways, account.links], [false, [], []]);
  assert.equal(await o.stateOf(approval), "executed");
  await o.agreed(`/staff/${vera.wire}/reinstate`);
  await o.work();
  assert.deepEqual([account.enabled, account.ways, account.links], [true, [], [link]]);
  assert.deepEqual(await o.said(vera.wire), [
    ["provider.account_disabled", "allowed", "disabled"],
    ["provider.factors_reset", "allowed", "replaced"],
    ["provider.account_enabled", "allowed", "enabled"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
  // Suspended after the reset was decided, and before anything was done.
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways: [way("password")] });
  await o.agreed(`/staff/${rene.wire}/authenticators/reset`);
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.work();
  const closed = o.accountOf(rene.email);
  assert.notEqual(closed.id, rene.account.id);
  assert.deepEqual([closed.enabled, closed.links], [false, []]);
  await o.everywhere(reset, async (made, broken) => {
    const now = o.accountOf(made.vera.email);
    assert.notEqual(now.id, made.vera.account.id, broken);
    assert.equal(await o.knownAs(made.vera.wire), now.id, broken);
    assert.deepEqual([now.enabled, now.ways, now.links], [false, [], []], broken);
    assert.equal(await o.stateOf(made.approval), "executed", broken);
  });
  await o.f.trail();
});
test("a reset gives the account to nobody else", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways: [way("password")] });
  const reset = `/staff/${rene.wire}/authenticators/reset`;
  const { directory } = o.staff;
  // Somebody has put another address on the account. Two people have agreed about the one from before.
  const moved = directory.put({ ...rene.account, email: "someone.else@staff.example.test" });
  const stopped = await o.agreed(reset);
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
  assert.equal(await o.stateOf(stopped.approval), "approved");
  assert.deepEqual([moved.enabled, moved.links, directory.at(rene.email)], [false, [], []]);
  const codes = async () => (await o.open(rene.wire)).map((f) => f.details.code);
  assert.deepEqual(await codes(), ["address_changed"]);
  // The account from before is gone, and somebody uses another one with the same address.
  directory.accounts.delete(moved.id);
  const other = directory.put({ email: rene.email, ways: [way("password")] });
  await o.agreed(reset);
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
  assert.deepEqual([other.enabled, other.ways.length, other.links], [true, 1, []]);
  // The finding stays open with the first cause, and the trail names each of them.
  assert.deepEqual(await codes(), ["address_changed"]);
  assert.deepEqual(await o.said(rene.wire), [
    ["provider.factors_reset", "failed", "address_changed"],
    ["provider.factors_reset", "failed", "account_in_use"],
  ]);
  // Work that was given up does not come back by itself. Once the cause is gone, the same is decided again.
  directory.accounts.delete(other.id);
  const again = await o.agreed(reset);
  assert.deepEqual(await o.work(), { done: 2, retried: 0, failed: 0 });
  assert.equal(await o.stateOf(again.approval), "executed");
  assert.deepEqual([o.accountOf(rene.email).links, await codes()], [[link], []]);
});
test("somebody who registers factors faster than they go is not left with one", async (t) => {
  const o = await office(t);
  const ama = await o.c.person("Ama Mensah");
  const [row] = await o.f.beyond("SELECT subject FROM control.users WHERE id=$1", [ama.id]);
  const account = o.customers.directory.put({
    id: row!.subject,
    email: ama.email,
    ways: [way("password")],
  });
  const { approval } = await o.agreed(`/users/${ama.wire}/mfa/reset`);
  // They add one at every step of the work, and each of them goes with the account from before.
  o.customers.state.changing = () => void account.ways.push(way("otp"));
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  o.customers.state.changing = undefined;
  const [now, ...others] = o.customers.directory.at(ama.email);
  assert.ok(account.ways.length > 2 && now && now.id !== account.id);
  assert.deepEqual([now.ways, others, await o.stateOf(approval)], [[], [], "executed"]);
});
test("whoever removes one of their own passkeys hears of it", async (t) => {
  const o = await office(t);
  const old = way("webauthn", "Old laptop");
  const removal = async () => {
    const rene = await o.somebody(["release_manager"], "Rene Release", {
      ways: [way("password"), way("webauthn", "Laptop"), { ...old, id: randomUUID() }],
    });
    await o.reading(rene);
    await o.work();
    const [, , ref] = rene.account.ways;
    const mine = (await o.copyOf(rene)).find((k) => k.ref === ref!.id)!;
    const r = await rene.as("DELETE", "/admin/v1/me/authenticators/" + external("atr", mine.id));
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
    return { rene, gone: external("atr", mine.id) };
  };
  await o.everywhere(removal, async ({ rene, gone }, broken) => {
    assert.deepEqual(
      rene.account.ways.map((w) => w.userLabel),
      [undefined, "Laptop"],
      broken,
    );
    assert.deepEqual(
      (await o.copyOf(rene)).map((k) => k.label),
      ["Laptop"],
      broken,
    );
    assert.deepEqual(
      (await o.said(rene.wire)).slice(2),
      [["authenticator.removed", "allowed", "expected"]],
      broken,
    );
    const mails = await o.f.mails(rene.email, "staff.authenticator_changed");
    assert.deepEqual(
      mails.map((m) => [m.values.change, m.values.name]),
      [["Passkey removed", "Old laptop"]],
      broken,
    );
    assert.ok(gone);
  });
});
test("a factor that nobody asked for is found, told and written down", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", {
    ways: [way("password"), way("webauthn", "Laptop"), way("recovery-authn-codes")],
  });
  const news = async () =>
    (await o.f.mails(rene.email, "staff.authenticator_changed")).map((m) => m.values.change);
  const read = async (parameters?: object) => {
    await o.reading(rene, parameters);
    await o.work();
  };
  // Whatever the first look finds was there before.
  await read();
  assert.deepEqual(
    (await o.copyOf(rene)).map((k) => [k.kind, k.label]),
    [["passkey", "Laptop"]],
  );
  assert.deepEqual(
    [await news(), await o.said(rene.wire)],
    [[], [["authenticator.added", "allowed", "expected"]]],
  );
  // A second look at the same things says nothing, and a new name is no new factor.
  rene.account.ways = rene.account.ways.map((w) => (w.userLabel ? { ...w, userLabel: "Work" } : w));
  await read();
  assert.deepEqual(
    (await o.copyOf(rene)).map((k) => k.label),
    ["Work"],
  );
  assert.equal((await o.said(rene.wire)).length, 1);
  // They register one from the console, which says so.
  rene.account.ways.push(way("webauthn", "Phone"));
  await read({ enrolled: "true" });
  assert.deepEqual((await o.said(rene.wire)).slice(1), [
    ["authenticator.added", "allowed", "expected"],
  ]);
  assert.deepEqual(await news(), [], "The provider has told them");
  // A day later there is another one, and nobody said anything.
  await o.f.beyond(
    "UPDATE platform.provider_jobs SET created_at=created_at-interval '2 days' WHERE subject_id=$1",
    [rene.id],
  );
  rene.account.ways.push(way("webauthn", "Stranger"));
  await read();
  await read();
  const stranger = (await o.copyOf(rene)).at(-1)!;
  assert.equal(stranger.label, "Stranger");
  assert.deepEqual((await o.said(rene.wire)).slice(2), [
    ["authenticator.added", "allowed", "unexpected"],
  ]);
  assert.deepEqual(await o.open(external("atr", stranger.id)), [
    { kind: "factor_unknown", details: { staff_id: rene.wire, kind: "passkey" } },
  ]);
  assert.deepEqual(await news(), ["Passkey added"]);
  // One disappears at the provider without a word, and is back after its database was restored. They
  // register another one at the same moment: only that one was expected.
  const all = rene.account.ways;
  rene.account.ways = all.filter((w) => w.userLabel !== "Phone");
  await read();
  const phone = external("atr", (await o.gone(rene))[0]!);
  rene.account.ways = [...all, way("webauthn", "Tablet")];
  await read({ enrolled: "true" });
  await read();
  assert.deepEqual((await o.said(rene.wire)).slice(3), [
    ["authenticator.removed", "allowed", "unexpected"],
    ["authenticator.added", "allowed", "unexpected"],
    ["authenticator.added", "allowed", "expected"],
  ]);
  assert.deepEqual(await o.open(phone), [
    { kind: "factor_unknown", details: { staff_id: rene.wire, kind: "passkey" } },
  ]);
  assert.deepEqual(await news(), ["Passkey added", "Passkey removed", "Passkey added"]);
  assert.deepEqual([(await o.copyOf(rene)).length, await o.gone(rene)], [4, []]);
  await o.f.trail();
});
test("somebody who had no factor at first is told of one that nobody asked for", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways: [way("password")] });
  await o.reading(rene);
  await o.work();
  rene.account.ways.push(way("webauthn", "Stranger"));
  await o.reading(rene);
  await o.work();
  assert.deepEqual(await o.said(rene.wire), [["authenticator.added", "allowed", "unexpected"]]);
});
test("a first passkey and an app are never expected from the console", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", {
    ways: [way("password"), way("otp", "Phone")],
  });
  await o.reading(rene);
  await o.work();
  // Somebody has the password and a code of the app, and says that the passkey is theirs.
  rene.account.ways.push(way("webauthn", "Stranger"));
  await o.reading(rene, { enrolled: "true" });
  await o.work();
  rene.account.ways.push(way("otp", "Another phone"));
  await o.reading(rene, { enrolled: "true" });
  await o.work();
  assert.deepEqual(await o.said(rene.wire), [
    ["authenticator.added", "allowed", "expected"],
    ["authenticator.added", "allowed", "unexpected"],
    ["authenticator.added", "allowed", "unexpected"],
  ]);
  const news = await o.f.mails(rene.email, "staff.authenticator_changed");
  assert.deepEqual(
    news.map((m) => m.values.change),
    ["Passkey added", "Authenticator app added"],
  );
  for (const { id } of (await o.copyOf(rene)).slice(1))
    assert.equal((await o.open(external("atr", id)))[0]?.kind, "factor_unknown");
});
test("what somebody has when they come is theirs, and what they get later needs a reason", async (t) => {
  const o = await office(t);
  const ago = (minutes: number, label: string) => ({
    ...way("webauthn", label),
    createdDate: Date.now() - minutes * 60000,
  });
  const came = async (minutes: number, ...ways: Held["ways"]) => {
    const who = await o.somebody(["release_manager"], "Rene Release", { ways });
    await o.f.beyond(
      "UPDATE platform.users SET created_at=now()-$2*interval '1 minute' WHERE id=$1",
      [who.id, minutes],
    );
    return who;
  };
  const results = async (who: Colleague) => (await o.said(who.wire)).map((r) => r[2]);
  // Nobody has looked at them before. One passkey is older than their account here, and one is not.
  const rene = await came(60, ago(20, "Stranger"), ago(600, "Laptop"));
  await o.reading(rene);
  await o.work();
  assert.deepEqual(await results(rene), ["expected", "unexpected"]);
  // Two that they brought along use up no visit from the console, so the third one has its reason.
  const sam = await came(10, ago(15, "Laptop"), ago(14, "Phone"), ago(1, "Tablet"));
  await o.reading(sam, { enrolled: "true" });
  await o.work();
  assert.deepEqual(await results(sam), ["expected", "expected", "expected"]);
  // Two at once from one visit: one of them is somebody else's.
  sam.account.ways.push(way("webauthn", "Key"), way("webauthn", "Stranger"));
  await o.reading(sam, { enrolled: "true" });
  await o.work();
  assert.deepEqual((await results(sam)).slice(3), ["expected", "unexpected"]);
});
test("a reading that began before something was removed is asked for again", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", {
    ways: [way("password"), way("webauthn", "Laptop"), way("webauthn", "Old laptop")],
  });
  await o.reading(rene);
  await o.work();
  const old = (await o.copyOf(rene)).find((k) => k.label === "Old laptop")!;
  await o.reading(rene);
  const { credentials, ...rest } = { credentials: "/credentials", once: true };
  let once = rest.once;
  o.staff.state.changing = async (what) => {
    if (!once || !what.startsWith("GET") || !what.endsWith(credentials)) return;
    once = false;
    // The reading is on its way. Meanwhile the factor goes, here and at the provider.
    const kept = [...rene.account.ways];
    const url = "/admin/v1/me/authenticators/" + external("atr", old.id);
    const r = await rene.as("DELETE", url);
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
    await o.work();
    assert.equal((await o.copyOf(rene)).length, 1);
    // What the reading brings back is how things were before.
    rene.account.ways = kept;
    setTimeout(() => (rene.account.ways = kept.filter((w) => w.id !== old.ref)), 0);
  };
  await o.work();
  o.staff.state.changing = undefined;
  rene.account.ways = rene.account.ways.filter((w) => w.id !== old.ref);
  await o.work();
  assert.deepEqual(
    (await o.copyOf(rene)).map((k) => k.label),
    ["Laptop"],
  );
  assert.deepEqual((await o.said(rene.wire)).slice(2), [
    ["authenticator.removed", "allowed", "expected"],
  ]);
  assert.deepEqual(
    await o.f.mails(rene.email, "staff.authenticator_changed").then((m) => m.length),
    1,
  );
});
test("everybody who has an account is looked at once an hour", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways: [way("password")] });
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 0 });
  const age = (who: Colleague) =>
    o.f.beyond(
      "UPDATE platform.users SET factors_asked_at=now()-interval '61 minutes' WHERE id=$1",
      [who.id],
    );
  await age(rene);
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  assert.deepEqual(
    (await o.jobsOf(rene.wire)).map((j) => [j.kind, j.state]),
    [["read_factors", "done"]],
  );
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 0 });
  // Nobody asks about somebody who is suspended.
  await o.done(`/staff/${rene.wire}/suspend`);
  await o.work();
  await age(rene);
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 0 });
});
test("a customer's account follows what was decided about it", async (t) => {
  const o = await office(t);
  const ama = await o.customer(),
    { at, account } = ama;
  await o.done(at + "/disable");
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  assert.deepEqual([account.enabled, account.ended], [false, 1]);
  const back = await o.agreed(at + "/reinstate");
  await o.work();
  assert.deepEqual([account.enabled, await o.stateOf(back.approval)], [true, "executed"]);
  await o.done(at + "/sessions/revoke");
  await o.work();
  assert.deepEqual([account.ended, account.ways.length, account.connected.length], [2, 3, 2]);
  const { asked, accounts } = o.customers.directory;
  asked.length = 0;
  const reset = await o.agreed(at + "/mfa/reset");
  assert.equal((await o.knownOf(ama)).closed, true, "AgentForge does not wait for the provider");
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  // The account is gone with everything that belonged to it, and she has a new one with her name and
  // address. The way back is the link that she asks for herself on the sign-in page.
  assert.equal(accounts.has(account.id), false);
  const [{ id: subject, ...made }, ...more] = o.customers.directory.at(ama.email) as [Held];
  assert.deepEqual(
    [made, more],
    [
      {
        username: ama.email,
        email: ama.email,
        firstName: "Ama",
        lastName: "Mensah",
        emailVerified: false,
        enabled: true,
        ways: [],
        connected: [],
        links: [],
        ended: 0,
      },
      [],
    ],
  );
  assert.deepEqual(await o.knownOf(ama), { subject, closed: false, former: [account.id] });
  assert.deepEqual(asked, [
    // First nobody gets in any more.
    "PUT users :id",
    "POST users :id logout",
    "GET users :id",
    "GET users :id federated-identity",
    "POST users",
    "GET users :id",
    "DELETE users :id",
    // Last of all the new one gets the address and is switched on.
    "GET users :id",
    "PUT users :id",
  ]);
  assert.equal(await o.stateOf(reset.approval), "executed");
  assert.deepEqual(await o.said(ama.wire), [
    ["provider.account_disabled", "allowed", "disabled"],
    ["provider.account_enabled", "allowed", "enabled"],
    ["provider.sessions_ended", "allowed", "ended"],
    ["provider.factors_reset", "allowed", "replaced"],
  ]);
  const [entry] = await o.f.beyond(
    `SELECT details FROM platform.audit_events WHERE target=$1 AND action='provider.factors_reset'`,
    [ama.wire],
  );
  assert.deepEqual(entry!.details, {
    operation: "reset_factors",
    result: "replaced",
    former_account: account.id,
    new_account: subject,
    connected_accounts: ["github", "google"],
  });
  // She hears of each decision, and nothing of what the relay does.
  const told = await o.f.mails(ama.email);
  assert.deepEqual([...new Set(told.map((m) => m.template))], ["account.security_intervention"]);
  // The staff realm was never asked about a customer.
  assert.deepEqual(o.staff.directory.asked, []);
  const seen = await o.owner.as("GET", "/admin/v1/approvals/" + reset.approval);
  assert.deepEqual(
    seen.json.changes.map((c: { field: string; to: string }) => [c.field, c.to]),
    [
      ["password", "removed"],
      ["second_factor", "removed"],
      ["connected_accounts", "removed"],
    ],
  );
});
test("whoever is disabled can be reset, hears of it and comes back with nothing from before", async (t) => {
  const o = await office(t);
  const ama = await o.customer();
  await o.done(ama.at + "/disable");
  await o.agreed(ama.at + "/mfa/reset");
  await o.work();
  const [made] = o.customers.directory.at(ama.email);
  assert.deepEqual([made!.enabled, made!.ways, made!.connected], [false, [], []]);
  assert.notEqual(made!.id, ama.account.id);
  const said = (await o.f.mails(ama.email)).map((m) => m.values.next_step as string);
  assert.equal(
    said.at(-1),
    "The account stays disabled. We write to you as soon as you can use it again.",
  );
  // This is the moment to give the account the right address, if the one from before was not hers.
  made!.email = made!.username = "new." + ama.email;
  await o.agreed(ama.at + "/reinstate");
  await o.work();
  assert.deepEqual([made!.enabled, made!.ways, made!.email], [true, [], "new." + ama.email]);
  assert.deepEqual(await o.knownOf(ama), {
    subject: made!.id,
    closed: false,
    former: [ama.account.id],
  });
});
test("whoever comes back before a reset is done is not told that they can sign in", async (t) => {
  const o = await office(t);
  const ama = await o.customer(),
    { account } = ama;
  const next = async () => (await o.f.mails(ama.email)).at(-1)!.values.next_step as string;
  await o.done(ama.at + "/disable");
  await o.agreed(ama.at + "/mfa/reset");
  account.email = account.username = "somebody.else." + ama.email;
  // The disabling is done, and the reset fails.
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 1 });
  await o.agreed(ama.at + "/reinstate");
  await o.work();
  assert.match(await next(), /^You cannot sign in yet, .* contact AgentForge support/);
  assert.deepEqual(await o.knownOf(ama), { subject: account.id, closed: true, former: [] });
  // The next reset succeeds, and from then on the usual sentence is true.
  account.email = account.username = ama.email;
  await o.agreed(ama.at + "/mfa/reset");
  await o.work();
  assert.equal((await o.knownOf(ama)).closed, false);
  await o.done(ama.at + "/disable");
  await o.agreed(ama.at + "/reinstate");
  assert.match(await next(), /^You can sign in again\. /);
});
test("an address that somebody changes after the decision does not get the account", async (t) => {
  const o = await office(t);
  const ama = await o.customer(),
    { account } = ama;
  const reset = await o.agreed(ama.at + "/mfa/reset");
  // A page or a link from before was still good at the provider for this one moment.
  account.email = account.username = "somebody.else." + ama.email;
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
  assert.deepEqual([account.enabled, account.ended], [false, 1]);
  assert.deepEqual(await o.knownOf(ama), { subject: account.id, closed: true, former: [] });
  assert.equal(await o.stateOf(reset.approval), "approved");
  assert.deepEqual(await o.open(ama.wire), [
    {
      kind: "provider_work_failed",
      details: { operation: "reset_factors", code: "address_changed" },
    },
  ]);
  // Somebody has found out which address is hers and has put it back.
  account.email = account.username = ama.email;
  await o.agreed(ama.at + "/mfa/reset");
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  const [made, ...more] = o.customers.directory.at(ama.email);
  assert.deepEqual([made!.enabled, made!.connected, more], [true, [], []]);
  assert.notEqual(made!.id, account.id);
  assert.deepEqual(await o.open(ama.wire), []);
});
test("a lost connection never leaves a customer with the account from before", async (t) => {
  const o = await office(t);
  const { accounts } = o.customers.directory;
  const halves = { "both are there": 0, "only the new one is there": 0 };
  const tried = await o.everywhere(
    async () => {
      const ama = await o.customer();
      return { ama, ...(await o.agreed(ama.at + "/mfa/reset")) };
    },
    async ({ ama, approval }, broken) => {
      const [made, ...more] = o.customers.directory.at(ama.email);
      assert.deepEqual(more, [], broken);
      assert.deepEqual(
        [made?.enabled, made?.ways, made?.connected, made?.firstName],
        [true, [], [], "Ama"],
        broken,
      );
      assert.equal(accounts.has(ama.account.id), false, broken);
      assert.deepEqual(
        await o.knownOf(ama),
        { subject: made!.id, closed: false, former: [ama.account.id] },
        broken,
      );
      assert.equal(await o.stateOf(approval), "executed", broken);
      assert.deepEqual(
        await o.said(ama.wire),
        [["provider.factors_reset", "allowed", "replaced"]],
        broken,
      );
    },
    // Half done, it lets nobody in.
    async ({ ama }, broken) => {
      const { closed } = await o.knownOf(ama);
      const [job] = await o.jobsOf(ama.wire);
      assert.equal(closed, job!.state !== "done", broken);
      const former = accounts.get(ama.account.id);
      const others = [...accounts.values()].filter(
        (a) => a !== former && a.email.startsWith(ama.email),
      );
      assert.ok(others.length <= 1, broken);
      const [other] = others;
      // The one from before is switched off before anything else happens, and never comes back.
      if (former?.enabled) assert.deepEqual([former.ended, other], [0, undefined], broken);
      if (other && former) {
        halves["both are there"]++;
        assert.deepEqual([former.enabled, other.enabled], [false, false], broken);
      }
      // The new one is switched on last of all, and it has nothing with which somebody could sign in.
      if (other && !former && closed) halves["only the new one is there"]++;
      if (other) assert.deepEqual([other.ways, other.connected], [[], []], broken);
    },
  );
  assert.ok(tried.database >= 20 && tried.provider >= 18, JSON.stringify(tried));
  assert.ok(
    Object.values(halves).every((n) => n > 0),
    JSON.stringify(halves),
  );
  // Nothing is left of an attempt that was given up.
  const waiting = [...accounts.values()].filter((a) => a.email.endsWith(".invalid"));
  assert.deepEqual(waiting, []);
  await o.f.trail();
});
test("somebody who takes the address in between does not get the customer's place", async (t) => {
  const o = await office(t);
  const ama = await o.customer();
  const { directory, state } = o.customers;
  // The one moment in which nobody has the address: the account from before is gone, and the new one does
  // not have it yet.
  let stranger: Held | undefined;
  state.changing = (what) => {
    if (what.startsWith("PUT ") && !directory.at(ama.email).length)
      stranger = directory.put({ email: ama.email, emailVerified: false, ways: [way("password")] });
  };
  await o.agreed(ama.at + "/mfa/reset");
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
  state.changing = undefined;
  // She is nobody else, and nobody gets in as her until somebody has looked at it.
  const { subject, closed, former } = await o.knownOf(ama);
  assert.deepEqual([closed, former], [true, [ama.account.id]]);
  assert.notEqual(subject, stranger!.id);
  assert.equal(directory.accounts.get(subject)!.enabled, false);
  const [finding] = await o.open(ama.wire);
  assert.deepEqual(finding, {
    kind: "provider_work_failed",
    details: { operation: "reset_factors", code: "taken" },
  });
  directory.accounts.delete(stranger!.id);
  // Decided again, it works, and the address is hers and not the one that stood in for it.
  await o.agreed(ama.at + "/mfa/reset");
  assert.deepEqual(await o.work(), { done: 1, retried: 0, failed: 0 });
  const [made, ...more] = directory.at(ama.email);
  assert.deepEqual([made!.enabled, made!.ways, more], [true, [], []]);
  assert.deepEqual(await o.knownOf(ama), {
    subject: made!.id,
    closed: false,
    former: [ama.account.id, subject],
  });
  assert.deepEqual(await o.open(ama.wire), []);
});
test("the relay changes whose account it is only for a customer whose reset it works on", async (t) => {
  const o = await office(t);
  const ama = await o.customer(),
    kofi = await o.customer();
  const change = async (who: Pick<Person, "id">) =>
    (
      await o.relay.query(
        "UPDATE control.users SET subject=$2,sessions_from=now() WHERE id=$1 RETURNING id",
        [who.id, randomUUID()],
      )
    ).rowCount;
  const remember = (who: Pick<Person, "id">, job: string) =>
    o.relay.query(
      `INSERT INTO control.former_accounts (issuer,subject,user_id,job_id,connected)
 VALUES ($1,$2,$3,$4,'{}')`,
      [customersRealm, randomUUID(), who.id, job],
    );
  // What these two may not even ask has no plan.
  const [relay, app] = [uncounted(pool(worker)), uncounted(pool(cfg))];
  t.after(() => Promise.all([relay.end(), app.end()]));
  const refused = { code: "42501" };
  const newest = async (who: Pick<Person, "id">) =>
    (
      await o.f.beyond(
        "SELECT id FROM platform.provider_jobs WHERE subject_id=$1 ORDER BY id DESC LIMIT 1",
        [who.id],
      )
    )[0]!.id as string;
  // Other work about her opens nothing, and the relay cannot ask itself for a reset.
  await o.done(ama.at + "/sessions/revoke");
  assert.equal(await change(ama), 0);
  await assert.rejects(remember(ama, await newest(ama)), refused);
  await assert.rejects(
    relay.query(
      `INSERT INTO platform.provider_jobs (id,realm,kind,subject_id,correlation_id,created_at,available_at)
 VALUES ($1,'customers','reset_factors',$2,'req_test',now(),now())`,
      [uuid(), ama.id],
    ),
    refused,
  );
  await o.work();
  await o.agreed(ama.at + "/mfa/reset");
  const reset = await newest(ama);
  await assert.rejects(remember(kofi, reset), refused);
  assert.deepEqual([await change(kofi), await change(ama)], [0, 1]);
  // The customer API sees only the one that somebody presents, and not whose it was.
  await o.f.beyond("UPDATE control.users SET subject=$2 WHERE id=$1 RETURNING 1", [
    ama.id,
    ama.account.id,
  ]);
  await o.work();
  const seen = (login: string) =>
    transaction(o.c.db, async (tx) => {
      await tx.query("SELECT set_config('app.login',$1,true)", [login]);
      return (await tx.query("SELECT issuer,subject FROM control.former_accounts")).rows;
    });
  const hers = { issuer: customersRealm, subject: ama.account.id };
  assert.deepEqual(await seen(`${hers.issuer} ${hers.subject}`), [hers]);
  assert.deepEqual(await seen(`${hers.issuer} ${kofi.account.id}`), []);
  assert.deepEqual(await seen(""), []);
  await assert.rejects(app.query("SELECT user_id FROM control.former_accounts"), refused);
  // What was written down stays as it is, whoever asks.
  for (const change of [
    "UPDATE control.former_accounts SET replaced_at=now()",
    "DELETE FROM control.former_accounts",
  ]) {
    for (const db of [relay, app]) await assert.rejects(db.query(change), refused);
    await assert.rejects(o.f.root.query(change), { code: "AF003" });
  }
});
// The whole way of an attacker who has connected an account of their own, with the provider and both APIs.
test("after a reset the account from before is nobody, and the new one is the same person", async (t) => {
  const f = await bureau();
  const idp = await issuer({ ...clients, operator: own.customers.operator });
  const c = await setup({ issuer: idp });
  const relay = pool(worker);
  t.after(async () => {
    await relay.end();
    await Promise.all([f.close(), c.close()]);
  });
  const log = sink(() => undefined);
  const operator = new Operator({ issuer: idp.url, timeout: 2000 }, own.customers.operator, log);
  const messages = new Messages(new Mailer(new Vault(own.mailSecrets), own.webOrigin));
  const side = { issuer: idp.url, operator };
  const jobs = new Jobs(
    relay,
    worker,
    { staff: { ...side, console: own.staff.console }, customers: side },
    messages,
    log,
  );
  const guard = await f.colleague(["super_administrator"], "Sam Super"),
    owner = await f.colleague(["platform_owner"], "Petra Owner");
  const ama = account({ name: "Ama Mensah" });
  const former = idp.directory.put({ id: ama.sub, email: ama.email, connected: ["github"] });
  const { page } = await new Browser(c, idp).signIn(ama);
  const user = page.json.user.id as string;
  // Somebody else signs in with the GitHub account that they have connected, here and on a command line.
  const elsewhere = async () => {
    const session = idp.session(ama, { second: true });
    return { session, token: await idp.access(session, "forge-cli") };
  };
  const refused = async (
    { session, token }: Awaited<ReturnType<typeof elsewhere>>,
    when: string,
  ) => {
    assert.equal(
      (await c.ask(token, "GET", "/api/v1/auth/session")).code,
      "auth.session_revoked",
      when,
    );
    const b = new Browser(c, idp);
    const start = await b.ask("GET", "/api/v1/auth/login");
    await b.ask("GET", idp.visit(String(start.headers.location), session).url);
    assert.equal(b.session, undefined, when);
  };
  const before = await elsewhere();
  assert.equal((await c.ask(before.token, "GET", "/api/v1/auth/session")).status, 200);
  const asked = await guard.as("POST", `/admin/v1/users/${user}/mfa/reset`, { body: { reason } });
  const agreed = `/admin/v1/approvals/${asked.json.approval_id}/approve`;
  assert.equal((await owner.as("POST", agreed, { body: {} })).json.state, "approved");
  await refused(before, "a session from before");
  // The provider has not heard of it yet, so it still lets them in. AgentForge does not.
  idp.clock.pass(2);
  await refused(await elsewhere(), "a sign-in before the provider has done its part");
  while (await jobs.step());
  assert.deepEqual([jobs.metrics.done, jobs.metrics.failed], [1, 0]);
  assert.equal(idp.directory.accounts.has(former.id), false);
  // A token of the account from before is good for some minutes more, wherever it came from. It opens
  // nothing, and it makes nobody new either.
  idp.clock.pass(2);
  await refused(before, "a token from before the reset");
  await refused(await elsewhere(), "a token of the account from before");
  const people = await f
    .beyond("SELECT count(*)::int AS n FROM control.users WHERE subject=$1", [former.id])
    .then(([row]) => row!.n);
  assert.equal(people, 0);
  // Whoever has the address is the person from before, with everything that was theirs.
  const [made] = idp.directory.at(ama.email);
  const back = await new Browser(c, idp).signIn({ ...ama, sub: made!.id });
  assert.deepEqual([back.page.status, back.page.json.user.id], [200, user]);
});
test("nothing happens without the approval that asked for it", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release", { ways: [way("password")] }),
    simon = await o.somebody(["release_manager"], "Simon Security", { ways: [way("password")] });
  const { approval } = await o.agreed(`/staff/${rene.wire}/authenticators/reset`);
  const job = (kind: string, who: Colleague, behind: string | null) =>
    o.f.beyond(
      `INSERT INTO platform.provider_jobs (id,realm,kind,subject_id,approval_id,correlation_id,created_at,
 available_at) VALUES ($1,'staff',$2,$3,$4,'req_test',now(),now())`,
      [uuid(), kind, who.id, behind && internal("apr", behind)],
    );
  // Without one, with one that nobody has agreed to, with the one of somebody else, and with one about
  // something else.
  const asking = await o.chief.as("POST", `/admin/v1/staff/${simon.wire}/authenticators/reset`, {
    body: { reason },
  });
  assert.equal(asking.json.outcome, "proposed", JSON.stringify(asking.json));
  await job("reset_factors", simon, asking.json.approval_id);
  await job("reset_factors", simon, null);
  await job("reset_factors", simon, approval);
  await job("enable", rene, approval);
  await job("set_up", simon, approval);
  const asked = o.staff.directory.asked.length;
  assert.deepEqual(await o.work(), { done: 2, retried: 0, failed: 5 });
  assert.equal(simon.account.ways.length, 1);
  assert.deepEqual(
    o.staff.directory.asked.slice(asked),
    [
      // The account from before goes, and a new one takes its place.
      "PUT users :id",
      "POST users :id logout",
      "GET users :id",
      "DELETE users :id",
      "GET users",
      "POST users",
      // Before a link goes out: nobody who has a passkey gets one, and the address is no longer proven.
      "GET users :id credentials",
      "PUT users :id",
      "PUT users :id execute-actions-email",
    ],
    "Only what was approved",
  );
  for (const { code, state } of await o.jobsOf(simon.wire))
    assert.deepEqual([state, code], ["failed", "approval_void"]);
  // One finding for all of it, which names the last one.
  const [finding, ...more] = await o.open(simon.wire);
  assert.deepEqual(
    [finding!.kind, finding!.details.code, more],
    ["provider_work_failed", "approval_void", []],
  );
  assert.deepEqual(o.accountOf(rene.email).ways, []);
});
test("an account that the provider has lost stops the work that needs it", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release");
  o.staff.directory.accounts.delete(rene.account.id);
  // Whatever should end is over, and somebody has to look at the rest.
  await o.done(`/staff/${rene.wire}/sessions/revoke`);
  await o.done(`/staff/${rene.wire}/suspend`);
  assert.deepEqual(await o.work(), { done: 2, retried: 0, failed: 0 });
  await o.agreed(`/staff/${rene.wire}/reinstate`);
  assert.deepEqual(await o.work(), { done: 0, retried: 0, failed: 1 });
  // A reset does not need it, because it makes a new one.
  const reset = await o.agreed(`/staff/${rene.wire}/authenticators/reset`);
  assert.deepEqual(await o.work(), { done: 2, retried: 0, failed: 0 });
  assert.equal(await o.stateOf(reset.approval), "executed");
  assert.equal(await o.knownAs(rene.wire), o.accountOf(rene.email).id);
  assert.deepEqual(await o.said(rene.wire), [
    ["provider.sessions_ended", "allowed", "absent"],
    ["provider.account_disabled", "allowed", "absent"],
    ["provider.account_enabled", "failed", "absent"],
    ["provider.factors_reset", "allowed", "replaced"],
    ["provider.link_sent", "allowed", "sent"],
  ]);
});
test("a worker for another realm touches nobody", async (t) => {
  const o = await office(t);
  const rene = await o.somebody(["release_manager"], "Rene Release");
  await o.f.beyond("UPDATE platform.users SET issuer='https://elsewhere.test/realm' WHERE id=$1", [
    rene.id,
  ]);
  await o.done(`/staff/${rene.wire}/suspend`);
  assert.deepEqual(await o.work(), { done: 0, retried: 1, failed: 0 });
  assert.deepEqual([rene.account.enabled, o.staff.directory.asked], [true, []]);
});
