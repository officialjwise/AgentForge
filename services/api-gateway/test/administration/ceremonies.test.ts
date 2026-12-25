// The two ceremonies: the first owner of a platform, and the recovery of a lost one. Everything about
// them is synthetic here. The keys are made for one run and are gone with it, and nobody signs in
// outside of this process.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { CompactSign } from "jose";
import { operations } from "../../src/admin/app.module";
import { Bootstrap } from "../../src/admin/ceremony/bootstrap";
import { Ceremony, type Proven, type Why } from "../../src/admin/ceremony/ceremony";
import { prover, Unproven } from "../../src/admin/ceremony/proof";
import { Recoveries, roleOf } from "../../src/admin/ceremony/recovery";
import { fingerprint, open, sign } from "../../src/admin/ceremony/request";
import { Messages } from "../../src/admin/mail";
import { secretive } from "../../src/admin/trail/document";
import { Vault } from "../../src/common/crypto";
import { external, internal, uuid } from "../../src/common/ids";
import { ceremonies, configuration } from "../../src/config/config";
import { pool } from "../../src/db/transaction";
import { Cancelled, Expired } from "../../src/identity/provider";
import { Mailer } from "../../src/mail/queue";
import { sink } from "../fixtures";
import { uncounted } from "../integration/plans";
import { setup, waitFor } from "../integration/setup";
import { account, issuer, type Account, type Issuer, type Session } from "../issuer";
import { bureau, firstDay, id, parties, type Bureau, type Colleague } from "./staff";
const reason = "The platform starts with one person";
const minute = 60000;
const settings = ceremonies(process.env);
const nobodyAsks = (): Promise<Proven> => assert.fail("Nobody should have been asked");
type Decided = ConstructorParameters<typeof Recoveries>[1];

async function platform(t: TestContext) {
  const f = await bureau({ decided: { cooling_off: 45 } });
  const db = pool(configuration(process.env, "owner"));
  t.after(async () => {
    await db.end();
    await f.close();
  });
  await firstDay(f);
  const vault = new Vault(settings.mailSecrets);
  const messages = new Messages(
    new Mailer(vault, settings.webOrigin),
    "https://customers.example.test",
  );
  const ahead = () => (f.clock.now() - Date.now()) / 1000;
  const of = (name: "bootstrap" | "recovery") =>
    new Ceremony(name, db, id.issuer, messages, vault, ahead);
  const { privateKey: key, publicKey: anchor } = generateKeyPairSync("ed25519");
  // People outside of the staff who hear of every recovery.
  const contacts = ["advisor", "keys"].map((n) => `${n}.${randomUUID()}@contacts.example.test`);
  const recovery = (decided: Partial<Decided>) =>
    new Recoveries(of("recovery"), {
      anchor: undefined,
      wait: undefined,
      contacts: undefined,
      ...decided,
    });
  // What somebody signs, away from the platform.
  const request = (
    who: Pick<Colleague, "email">,
    changes: Partial<Parameters<typeof sign>[1]> = {},
    now = f.clock.now(),
  ) =>
    sign(
      key,
      {
        issuer: id.issuer,
        outcome: "owner",
        person: who.email,
        replaces: null,
        reason: "The only owner lost both of their security keys",
        ...changes,
      },
      { now },
    );
  return {
    f,
    db,
    messages,
    ahead,
    key,
    anchor,
    contacts,
    request,
    bootstrap: new Bootstrap(of("bootstrap"), 30),
    recovery: recovery({ anchor, wait: 120, contacts }),
    deciding: recovery,
  };
}
type Platform = Awaited<ReturnType<typeof platform>>;
// The passkey of somebody whom the platform knows already.
async function passkey({ f }: Pick<Platform, "f">, who: Colleague) {
  const [row] = await f.beyond("SELECT subject FROM platform.users WHERE id=$1", [who.id]);
  const { email, name } = who;
  return () =>
    Promise.resolve<Proven>({ subject: row!.subject, email, name, at: new Date(f.clock.now()) });
}
const refused = (work: Promise<unknown>, code: Why) => assert.rejects(work, { code });
const rolesOf = async (f: Bureau, person: string) =>
  (
    await f.root.query<{ role: string }>(
      "SELECT role FROM platform.role_grants WHERE user_id=$1 AND revoked_at IS NULL ORDER BY role",
      [person],
    )
  ).rows.map((r) => r.role);
// Everything that both schemas contain, as one digest for each table.
async function everything(f: Bureau) {
  const { rows } = await f.root.query<{ name: string }>(
    `SELECT table_schema||'.'||table_name AS name FROM information_schema.tables
 WHERE table_schema IN ('control','platform') AND table_type='BASE TABLE' ORDER BY 1`,
  );
  const found: Record<string, string> = {};
  for (const { name } of rows) {
    const { rows: one } = await f.root.query<{ digest: string }>(
      `SELECT count(*)||' '||coalesce(md5(string_agg(md5(t::text),'' ORDER BY md5(t::text))),'') AS digest
 FROM ${name} t`,
    );
    found[name] = one[0]!.digest;
  }
  return found;
}
const brief = (e: Awaited<ReturnType<Bureau["trail"]>>[number]) => [
  e.actor_type,
  e.actor_id,
  e.action,
  e.outcome,
  e.code,
];

test("the first owner is appointed once, with a token and a passkey", async (t) => {
  const { f, bootstrap } = await platform(t);
  // They had signed in before, which gave them nothing.
  const esi = await f.colleague([], "Esi Founder");
  assert.equal((await esi.as("GET", "/admin/v1/staff")).code, "auth.forbidden");
  const from = await f.last();
  const former = await bootstrap.prepare(esi.email, [], reason);
  const more = ["finance_administrator", "super_administrator"];
  const made = await bootstrap.prepare(esi.email.toUpperCase(), more, reason);
  assert.match(made.token, /^afb_[\w-]{43}$/);
  const roles = ["platform_owner", "super_administrator", "finance_administrator"];
  assert.deepEqual(made.roles, roles);
  // The newest token is the only one, and only its digest is there.
  const kept = await f.beyond("SELECT * FROM platform.bootstrap_tokens");
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.token_hash.length, 32);
  assert.equal(kept[0]!.expires_at.getTime() - kept[0]!.created_at.getTime(), 30 * minute);
  await refused(bootstrap.complete(former.token, nobodyAsks), "token_unknown");

  const prove = await passkey({ f }, esi);
  const { person } = await bootstrap.complete(made.token, prove);
  assert.equal(person.id, esi.id);
  const grants = await f.beyond(
    `SELECT role,origin,granted_by,approved_by,expires_at,reason FROM platform.role_grants
 WHERE user_id=$1 ORDER BY role`,
    [esi.id],
  );
  assert.deepEqual(
    grants,
    [...roles].sort().map((role) => ({
      role,
      origin: "bootstrap",
      granted_by: null,
      approved_by: null,
      expires_at: null,
      reason,
    })),
  );
  // Whoever had this person's session before must not find more in it now.
  const [session] = await f.beyond("SELECT revoked_at FROM platform.auth_sessions WHERE id=$1", [
    esi.principal.session,
  ]);
  assert.ok(session!.revoked_at);

  // Every attempt is in the trail, and no token is.
  const entries = await f.trail(from);
  assert.deepEqual(entries.map(brief), [
    ["ceremony", "bootstrap", "bootstrap.prepare", "allowed", null],
    ["ceremony", "bootstrap", "bootstrap.prepare", "allowed", null],
    ["ceremony", "bootstrap", "bootstrap.complete", "denied", "token_unknown"],
    ["ceremony", "bootstrap", "bootstrap.complete", "allowed", null],
  ]);
  const done = entries.at(-1)!;
  assert.deepEqual(done.details, { roles, sessions_ended: 1 });
  assert.deepEqual([done.target_id, done.acr, done.reason], [esi.wire, "phr", reason]);
  assert.deepEqual(entries[1]!.details, { roles, minutes: 30 });
  assert.ok(!/afb_|@/.test(JSON.stringify(entries)), "Neither a token nor an address");
  // It waits to become evidence.
  assert.deepEqual(
    await f.beyond(
      "SELECT kind,submitted_at FROM platform.evidence_submissions WHERE audit_id=$1",
      [internal("pae", done.id)],
    ),
    [{ kind: "bootstrap", submitted_at: null }],
  );
  // Somebody else has to look at it one day. The founder cannot do it.
  const { json } = await esi.as("GET", "/admin/v1/reviews?state=open&limit=100");
  const review = json.data.find((r: any) => r.audit_id === done.id);
  assert.deepEqual(
    [review.kind, review.action, review.actor.staff_id, review.can_complete],
    ["exception", "bootstrap.complete", esi.wire, false],
  );
  const own = await esi.as("POST", `/admin/v1/reviews/${review.id}/complete`, {
    body: { result: "in_order", note: "I appointed myself" },
  });
  assert.deepEqual([own.code, own.json.reason], ["policy.separation_of_duties", "own_action"]);
  const access = await esi.as("GET", "/admin/v1/access-review");
  const marks = access.json.data
    .filter((a: any) => a.staff.staff_id === esi.wire)
    .map((a: any) => a.marks);
  assert.ok(marks.length === 3 && marks.every((m: string[]) => m.includes("exception")));

  // Never again, not even when nobody holds the role any more.
  await refused(bootstrap.complete(made.token, nobodyAsks), "bootstrap_done");
  await refused(bootstrap.prepare(esi.email, [], reason), "bootstrap_done");
  await f.empty();
  await refused(bootstrap.prepare(esi.email, [], reason), "bootstrap_done");
  const readiness = await (
    await f.colleague(["platform_auditor"])
  ).as("GET", "/admin/v1/governance/readiness");
  assert.ok(readiness.json.bootstrapped_at);
  assert.deepEqual(readiness.json.owners, { active: 0, with_passkey: 0, with_two_passkeys: 0 });
});

test("somebody who was never here becomes the first owner", async (t) => {
  const { f, bootstrap } = await platform(t);
  const email = "ama.first@staff.example.test";
  const { token } = await bootstrap.prepare(email, [], reason);
  const prove = () =>
    Promise.resolve({ subject: token.slice(4, 30), email, name: "Ama First", at: new Date() });
  const { person } = await bootstrap.complete(token, prove);
  const [row] = await f.beyond(
    `SELECT issuer,email,email_verified,name,status,first_signed_in_at IS NOT NULL AS known
 FROM platform.users WHERE id=$1`,
    [person.id],
  );
  assert.deepEqual(row, {
    issuer: id.issuer,
    email,
    email_verified: true,
    name: "Ama First",
    status: "active",
    known: true,
  });
  assert.deepEqual(await rolesOf(f, person.id), ["platform_owner"]);
});

test("what a token does not do", async (t) => {
  const { f, bootstrap } = await platform(t);
  const esi = await f.colleague([], "Esi Founder");
  const prove = await passkey({ f }, esi);
  const prepare = (roles: readonly string[] = []) => bootstrap.prepare(esi.email, roles, reason);
  await t.test("it is worth nothing when it is too old", async () => {
    const { token } = await prepare();
    f.clock.pass(30 * 60 - 1);
    // Trying it does not use it up.
    assert.deepEqual((await bootstrap.complete(token, prove, true)).roles, ["platform_owner"]);
    f.clock.pass(2);
    await refused(bootstrap.complete(token, prove), "token_expired");
    // Nobody has to look for a passkey for a token that is worth nothing.
    await f.beyond(
      `UPDATE platform.bootstrap_tokens SET created_at=now()-interval '2 hours',
 expires_at=now()-interval '1 hour'`,
    );
    await refused(bootstrap.complete(token, nobodyAsks), "token_expired");
    for (const wrong of ["", "afb_" + "x".repeat(43), token + "x"])
      await refused(bootstrap.complete(wrong, nobodyAsks), "token_unknown");
  });
  await t.test("it is worth nothing to anybody else", async () => {
    const { token } = await prepare();
    const otto = await f.colleague([], "Otto Other");
    const before = await everything(f);
    await refused(bootstrap.complete(token, await passkey({ f }, otto)), "person_mismatch");
    // Somebody who was never here leaves no account behind either.
    const stranger = { subject: randomUUID(), email: "eve@staff.example.test", name: "Eve" };
    const found = () => Promise.resolve({ ...stranger, at: new Date(f.clock.now()) });
    await refused(bootstrap.complete(token, found), "person_mismatch");
    const after = await everything(f);
    assert.deepEqual(
      Object.keys(after).filter((table) => after[table] !== before[table]),
      ["platform.audit_events"],
    );
    assert.deepEqual((await bootstrap.complete(token, prove, true)).person.id, esi.id);
    // One that was prepared without a name was never for anybody.
    await assert.rejects(
      f.root.query("UPDATE platform.bootstrap_tokens SET person=NULL"),
      /for_somebody/,
    );
  });
  await t.test("it gives no roles that nobody may hold together", async () => {
    for (const roles of [["platform_auditor"], ["super_administrator", "platform_auditor"]])
      await refused(prepare(roles), "role_conflict");
    await assert.rejects(prepare(["king"]), /No such role: king/);
    const all = ["super_administrator", "infrastructure_administrator", "security_administrator"];
    const more = ["finance_administrator", "ai_operations_administrator", "release_manager"];
    const { roles } = await prepare([...all, ...more, "customer_support_agent"]);
    assert.equal(roles.length, 8);
  });
  await t.test("it does not help a suspended account", async () => {
    const { token } = await prepare();
    await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [esi.id]);
    await refused(bootstrap.complete(token, prove), "account_disabled");
    await f.beyond("UPDATE platform.users SET status='active' WHERE id=$1", [esi.id]);
    assert.deepEqual(await rolesOf(f, esi.id), []);
  });
  await t.test("shown twice at the same moment, it appoints once", async () => {
    const { token } = await prepare();
    const both = await Promise.allSettled([
      bootstrap.complete(token, prove),
      bootstrap.complete(token, prove),
    ]);
    const failed = both.filter((r) => r.status === "rejected");
    assert.deepEqual(
      failed.map((r) => r.reason.code),
      ["bootstrap_done"],
    );
    const { rows } = await f.root.query(
      "SELECT 1 FROM platform.role_grants WHERE role='platform_owner'",
    );
    assert.equal(rows.length, 1);
  });
});

test("a dry run tries everything and leaves nothing behind", async (t) => {
  const p = await platform(t);
  const { f, bootstrap, recovery, request } = p;
  const esi = await f.colleague([], "Esi Founder"),
    ama = await f.colleague([], "Ama Next");
  const same = async (work: () => Promise<unknown>) => {
    const before = await everything(f);
    await work();
    assert.deepEqual(await everything(f), before);
  };
  const prepare = (roles: string[], dry = true) => bootstrap.prepare(esi.email, roles, reason, dry);
  await same(() => prepare(["super_administrator"]));
  await same(() => refused(prepare(["platform_auditor"]), "role_conflict"));
  const { token } = await prepare([], false);
  const prove = await passkey(p, esi),
    next = await passkey(p, ama);
  await same(() => bootstrap.complete(token, prove, true));
  await bootstrap.complete(token, prove);
  await same(() => refused(bootstrap.complete(token, nobodyAsks, true), "bootstrap_done"));
  const text = await request(ama, { replaces: esi.email });
  await same(() => recovery.request(text, next, true));
  await same(() => refused(recovery.request("nothing", nobodyAsks, true), "signature_invalid"));
  await recovery.request(text, next);
  await same(() => refused(recovery.complete(nobodyAsks, true), "recovery_waiting"));
  await same(() => recovery.cancel("Only to see whether it could be stopped", true));
  f.clock.pass(120 * 60);
  await same(() => recovery.complete(next, true));
  await recovery.complete(next);
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
});

test("a recovery begins only with the right signature, and only when somebody has decided how", async (t) => {
  const p = await platform(t);
  const { f, key, anchor, contacts, recovery, deciding, request } = p;
  const ama = await f.colleague([], "Ama Next");
  const text = await request(ama);
  const payload = JSON.parse(Buffer.from(text.split(".")[1]!, "base64url").toString());
  const typ = "agentforge-recovery+jws";
  const signed = (value: unknown, header: Record<string, unknown> = {}, by: any = key) =>
    new CompactSign(Buffer.from(typeof value === "string" ? value : JSON.stringify(value)))
      .setProtectedHeader({ alg: "EdDSA", typ, ...header })
      .sign(by);
  const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const parts = text.split(".");
  const now = f.clock.now(),
    at = (hours: number) => new Date(now + hours * 60 * minute).toISOString();
  const cases: [string, string, Why][] = [
    ["no signature at all", "somebody said so", "signature_invalid"],
    [
      "another key",
      await signed(payload, {}, generateKeyPairSync("ed25519").privateKey),
      "signature_invalid",
    ],
    [
      "changed afterwards",
      [parts[0], encoded({ ...payload, person: "eve@staff.example.test" }), parts[2]].join("."),
      "signature_invalid",
    ],
    ["unsigned", [encoded({ alg: "none", typ }), parts[1], ""].join("."), "signature_invalid"],
    [
      "the public half used as a password",
      await signed(payload, { alg: "HS256" }, anchor.export({ format: "der", type: "spki" })),
      "signature_invalid",
    ],
    ["signed for something else", await signed(payload, { typ: "JWT" }), "signature_invalid"],
    ["no document", await signed("[1,2"), "signature_invalid"],
    ["an unknown member", await signed({ ...payload, role: "all" }), "signature_invalid"],
    [
      "the place of an owner for something less",
      await signed({ ...payload, outcome: "operations", replaces: "a@staff.example.test" }),
      "signature_invalid",
    ],
    ["another outcome", await signed({ ...payload, outcome: "everything" }), "signature_invalid"],
    ["without a reason", await signed({ ...payload, reason: "" }), "signature_invalid"],
    [
      "another platform",
      await request(ama, { issuer: "https://login.example.test/realms/staff" }),
      "other_platform",
    ],
    ["too old", await request(ama, {}, now - 25 * 60 * minute), "request_expired"],
    ["not yet", await request(ama, {}, now + 5 * minute), "request_expired"],
    [
      "for longer than a week",
      await signed({ ...payload, issued_at: at(-1), expires_at: at(7 * 24) }),
      "request_expired",
    ],
  ];
  const from = await f.last();
  for (const [what, given, code] of cases)
    await assert.rejects(recovery.request(given, nobodyAsks), { code }, what);
  // Nobody has decided about the waiting period, the key or who hears of it.
  const undecided = [
    {},
    { anchor, wait: 120 },
    { anchor, contacts },
    { wait: 120, contacts },
    { anchor, wait: 120, contacts: [] },
  ];
  for (const decided of undecided)
    await refused(deciding(decided).request(text, nobodyAsks), "owner_decision_pending");
  const entries = await f.trail(from);
  assert.deepEqual(
    entries.map((e) => e.code),
    [...cases.map(([, , code]) => code), ...undecided.map(() => "owner_decision_pending")],
  );
  for (const e of entries)
    assert.deepEqual(
      [e.actor_type, e.actor_id, e.action, e.outcome, e.target_id],
      ["ceremony", "recovery", "recovery.request", "denied", "recovery"],
    );
  assert.equal((await f.root.query("SELECT 1 FROM platform.recoveries")).rows.length, 0);
  // Nothing is signed that nobody would accept.
  const asked = { ...payload, issuer: id.issuer };
  for (const [changes, hours] of [
    [{ person: "nobody" }, 24],
    [{ reason: "short" }, 24],
    [{}, 169],
    [{}, 0],
  ] as const) {
    const { issuer: from, outcome, person, replaces, reason: why } = { ...asked, ...changes };
    await assert.rejects(
      sign(key, { issuer: from, outcome, person, replaces, reason: why }, { hours }),
      /Not a request/,
    );
  }
  // The same day a request that is in order begins one.
  await recovery.request(text, await passkey(p, ama));
});

test("a lost owner is replaced after everybody was told and the waiting period is over", async (t) => {
  const p = await platform(t);
  const { f, key, anchor, contacts, recovery, request } = p;
  const petra = await f.colleague(["platform_owner", "super_administrator"], "Petra Lost"),
    sam = await f.colleague(["security_administrator"], "Selma Security"),
    ama = await f.colleague([], "Ama Next"),
    nana = await f.colleague(["release_manager"], "Nana Gone"),
    kofi = await f.colleague([], "Kofi New"),
    eve = await f.colleague([], "Eve Other");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [nana.id]);
  await f.beyond("UPDATE platform.users SET first_signed_in_at=NULL WHERE id=$1", [kofi.id]);
  // Something that the lost owner had asked for.
  const open = await petra.as("POST", `/admin/v1/staff/${kofi.wire}/grants`, {
    body: { role: "release_manager", reason: "Kofi takes over the releases" },
  });
  assert.equal(open.json.outcome, "held");
  // Something that a customer let them read.
  const c = await setup();
  t.after(() => c.close());
  const olivia = await c.person("Olivia Owner"),
    org = await c.organization(olivia),
    access = uuid();
  await f.beyond(
    `INSERT INTO control.support_grants (id,tenant_id,organization_id,kind,state,scope_type,staff_id,
 staff_name,purpose,minutes,requested_at,lapses_at,decided_by,decided_at,expires_at)
 VALUES ($1,$2,$3,'consent','active','organization',$4,'Petra Lost','To look at a failed build',4320,
  now(),now()+interval '1 day',$5,now(),now()+interval '3 days') RETURNING id`,
    [access, org.tenant, org.uuid, petra.id, olivia.id],
  );
  const from = await f.last();

  const text = await request(ama, { replaces: petra.email });
  const next = await passkey(p, ama);
  // Whoever signs in has to be the person whom the request names.
  await refused(recovery.request(text, await passkey(p, eve)), "person_mismatch");
  const begun = await recovery.request(text, next);
  assert.match(begun.id, /^rcv_/);
  assert.equal(begun.lapses.getTime() - begun.effective.getTime(), 72 * 60 * minute);
  // Nothing has changed yet, for either of them.
  assert.deepEqual(await rolesOf(f, ama.id), []);
  assert.deepEqual(await rolesOf(f, petra.id), ["platform_owner", "super_administrator"]);
  // Everybody hears of it who can still be reached, the lost owner as well.
  for (const who of [petra, sam, ama, eve]) {
    const [mail, ...more] = await f.mails(who.email, "staff.recovery");
    assert.equal(more.length, 0);
    assert.deepEqual(mail!.values, {
      outcome: `Ama Next becomes Platform Owner, and the account ${petra.email} is suspended`,
      reason: "The only owner lost both of their security keys",
      effective_at: begun.effective.toISOString(),
      link: id.webOrigin + "/recovery",
    });
  }
  for (const who of [nana, kofi])
    assert.deepEqual(await f.mails(who.email, "staff.recovery"), [], who.name);
  // The people outside whom the owner of the platform named hear the same, without an address that
  // they could not open.
  for (const address of contacts) {
    const [mail, ...more] = await f.mails(address, "staff.recovery");
    assert.equal(more.length, 0);
    assert.deepEqual(Object.keys(mail!.values).sort(), ["effective_at", "outcome", "reason"]);
    assert.equal(mail!.values.effective_at, begun.effective.toISOString());
  }
  // The console shows it. Only an owner can stop it.
  const shown = async (who: Colleague) =>
    (await who.as("GET", "/admin/v1/recoveries")).json.data.find((r: any) => r.id === begun.id);
  const { requested_at, effective_at, lapses_at, ...rest } = await shown(petra);
  assert.deepEqual(rest, {
    id: begun.id,
    outcome: "owner",
    role: "platform_owner",
    person: { staff_id: ama.wire, name: "Ama Next" },
    replaces: { staff_id: petra.wire, name: "Petra Lost" },
    reason: "The only owner lost both of their security keys",
    anchor: fingerprint(anchor),
    state: "waiting",
    closed_at: null,
    cancelled_by: null,
    can_cancel: true,
  });
  assert.deepEqual([effective_at, lapses_at].map(Date.parse), [
    begun.effective.getTime(),
    begun.lapses.getTime(),
  ]);
  assert.equal(Date.parse(effective_at) - Date.parse(requested_at), 120 * minute);
  assert.equal((await shown(sam)).can_cancel, false);

  // One at a time, and not before its time.
  await refused(recovery.request(await request(eve), await passkey(p, eve)), "already_requested");
  await refused(recovery.complete(nobodyAsks), "recovery_waiting");
  f.clock.pass(120 * 60 - 5);
  await refused(recovery.complete(nobodyAsks), "recovery_waiting");
  f.clock.pass(6);
  assert.equal((await shown(sam)).state, "due");
  await refused(recovery.complete(await passkey(p, eve)), "person_mismatch");

  const done = await recovery.complete(next);
  assert.equal(done.person.id, ama.id);
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
  const [grant] = await f.beyond(
    `SELECT id,origin,granted_by,approved_by,expires_at FROM platform.role_grants
 WHERE user_id=$1`,
    [ama.id],
  );
  assert.deepEqual(
    [grant!.origin, grant!.granted_by, grant!.approved_by, grant!.expires_at],
    ["recovery", null, null, null],
  );
  // The lost account is over: suspended, signed out, and nothing goes on in its name.
  const [lost] = await f.beyond(
    `SELECT u.status,s.revoke_reason,w.end_reason,a.state,a.close_reason,j.kind,j.realm
 FROM platform.users u JOIN platform.auth_sessions s ON s.user_id=u.id
 JOIN platform.web_sessions w ON w.user_id=u.id JOIN platform.approvals a ON a.requested_by=u.id
 JOIN platform.provider_jobs j ON j.subject_id=u.id WHERE u.id=$1`,
    [petra.id],
  );
  assert.deepEqual(lost, {
    status: "disabled",
    revoke_reason: "account_disabled",
    end_reason: "account_disabled",
    state: "cancelled",
    close_reason: "requester_left",
    kind: "disable",
    realm: "staff",
  });
  const entries = await f.trail(from);
  assert.deepEqual(entries.map(brief), [
    ["ceremony", "recovery", "recovery.request", "denied", "person_mismatch"],
    // The waiting period that this recovery relies on, and its key and contacts.
    ["ceremony", "recovery", "owner_decision.adopt", "allowed", null],
    ["ceremony", "recovery", "owner_decision.adopt", "allowed", null],
    ["ceremony", "recovery", "recovery.request", "allowed", null],
    // Whoever looked at the list in between.
    ["staff", petra.wire, "recovery.read", "allowed", null],
    ["staff", sam.wire, "recovery.read", "allowed", null],
    ["ceremony", "recovery", "recovery.request", "denied", "already_requested"],
    ["ceremony", "recovery", "recovery.complete", "denied", "recovery_waiting"],
    ["ceremony", "recovery", "recovery.complete", "denied", "recovery_waiting"],
    ["staff", sam.wire, "recovery.read", "allowed", null],
    ["ceremony", "recovery", "recovery.complete", "denied", "person_mismatch"],
    ["ceremony", "recovery", "recovery.complete", "allowed", null],
  ]);
  const [, adopted, , asked] = entries;
  assert.deepEqual(
    [adopted!.target_id, adopted!.details],
    ["recovery_wait", { revision: 1, changes: [{ field: "minutes", from: null, to: "120" }] }],
  );
  assert.deepEqual(asked!.details, {
    kind: "owner",
    role: "platform_owner",
    requested_by: ama.wire,
    replaces: petra.wire,
    minutes: 120,
    held_until: begun.effective.toISOString(),
  });
  const last = entries.at(-1)!;
  assert.deepEqual(
    [last.target_id, last.reason],
    [begun.id, "The only owner lost both of their security keys"],
  );
  assert.deepEqual(last.details, {
    kind: "owner",
    requested_by: ama.wire,
    sessions_ended: 1,
    role: "platform_owner",
    grant_id: external("sga", grant!.id),
    replaces: petra.wire,
    requests_withdrawn: 1,
    accesses_ended: 1,
  });
  const audit = internal("pae", last.id);
  // The customer finds it in their own trail. The command cannot write to them.
  assert.deepEqual(
    await f.beyond(
      "SELECT kind,subject_id,action,target,details FROM platform.trail_records WHERE audit_id=$1",
      [audit],
    ),
    [
      {
        kind: "tenant",
        subject_id: org.tenant,
        action: "support.access_ended",
        target: external("sup", access),
        details: { reason: "This member of staff no longer has access to the platform" },
      },
    ],
  );
  assert.deepEqual(await f.mails(olivia.email, "access.privileged"), []);
  assert.deepEqual(
    await f.beyond(
      `SELECT r.kind,r.actor_id,e.kind AS evidence,e.submitted_at FROM platform.reviews r
 JOIN platform.evidence_submissions e USING (audit_id) WHERE audit_id=$1`,
      [audit],
    ),
    [{ kind: "recovery", actor_id: ama.id, evidence: "recovery", submitted_at: null }],
  );
  const [told] = await f.mails(ama.email, "staff.role_changed");
  assert.deepEqual([told!.values.former_role, told!.values.role], ["None", "Platform Owner"]);
  assert.equal((await shown(ama)).state, "completed");

  // It happened once. The same request does not work again, nor does another signature under it.
  await refused(recovery.complete(nobodyAsks), "nothing_open");
  const again = await new CompactSign(Buffer.from(text.split(".")[1]!, "base64url"))
    .setProtectedHeader({ typ: "agentforge-recovery+jws", kid: "second", alg: "EdDSA" })
    .sign(key);
  assert.notEqual(again, text);
  for (const used of [text, again]) await refused(recovery.request(used, next), "request_used");
});

test("any owner stops a recovery, and one that nobody completes is over", async (t) => {
  const p = await platform(t);
  const { f, recovery, request } = p;
  const petra = await f.colleague(["platform_owner"], "Petra Here"),
    ama = await f.colleague([], "Ama Next");
  const next = await passkey(p, ama);
  const stop = (who: Colleague, which: string) =>
    who.as("POST", `/admin/v1/recoveries/${which}/cancel`, {
      body: { reason: "Nobody has lost anything, I have both keys" },
    });
  const first = await recovery.request(await request(ama), next);
  // Until the last moment.
  f.clock.pass(121 * 60);
  assert.equal((await stop(petra, first.id)).status, 200);
  await refused(recovery.complete(nobodyAsks), "nothing_open");
  assert.deepEqual(await rolesOf(f, ama.id), []);

  const second = await recovery.request(await request(ama), next);
  f.clock.pass((120 + 72 * 60) * 60 + 1);
  await refused(recovery.complete(nobodyAsks), "recovery_lapsed");
  assert.equal((await stop(petra, second.id)).json.reason, "request_expired");
  // The next one needs another signature, and writes down that the former one is over.
  const third = await recovery.request(await request(ama), next);
  const rows = await f.beyond("SELECT id,lapsed_at,cancelled_by FROM platform.recoveries");
  const byId = Object.fromEntries(rows.map((r) => [external("rcv", r.id), r]));
  assert.equal(byId[first.id]!.cancelled_by, petra.id);
  assert.ok(byId[second.id]!.lapsed_at);
  assert.equal(byId[third.id]!.lapsed_at, null);

  // Stopped and completed at the same moment: one of the two happens.
  f.clock.pass(121 * 60);
  const [completed, stopped] = await Promise.allSettled([
    recovery.complete(next),
    stop(petra, third.id),
  ]);
  const { status } = (stopped as PromiseFulfilledResult<any>).value;
  const [row] = await f.beyond("SELECT * FROM platform.recoveries WHERE id=$1", [
    internal("rcv", third.id),
  ]);
  if (completed.status === "fulfilled") {
    assert.equal(status, 409);
    assert.ok(row!.completed_at && !row!.cancelled_at);
    assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
  } else {
    assert.equal(status, 200);
    assert.ok(row!.cancelled_at && !row!.completed_at);
    assert.deepEqual(await rolesOf(f, ama.id), []);
  }
});

test("whom a recovery does not appoint", async (t) => {
  const p = await platform(t);
  const { f, recovery, request } = p;
  const petra = await f.colleague(["platform_owner"], "Petra Here"),
    pavel = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    ama = await f.colleague([], "Ama Next");
  const ask = async (who: Colleague, changes: Parameters<typeof request>[1], code: Why) =>
    refused(recovery.request(await request(who, changes), await passkey(p, who)), code);
  await ask(petra, {}, "already_owner");
  await ask(pavel, {}, "role_conflict");
  await ask(ama, { replaces: pavel.email }, "replaced_unknown");
  await ask(ama, { replaces: ama.email }, "replaced_unknown");
  await ask(ama, { replaces: "nobody@staff.example.test" }, "replaced_unknown");
  await ask(ama, { outcome: "single_operator" }, "not_an_owner");
  await ask(petra, { outcome: "single_operator" }, "nothing_to_restore");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [ama.id]);
  await ask(ama, {}, "account_disabled");
  await f.beyond("UPDATE platform.users SET status='active' WHERE id=$1", [ama.id]);
  // What was in order at the beginning can have changed until the end.
  const next = await passkey(p, ama);
  await recovery.request(await request(ama, { replaces: petra.email }), next);
  f.clock.pass(121 * 60);
  const [grant] = await f.beyond(
    `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_at)
 VALUES (gen_random_uuid(),$1,'platform_auditor','bootstrap','Synthetic staff of a test',now())
 RETURNING id`,
    [ama.id],
  );
  await refused(recovery.complete(next), "role_conflict");
  await f.beyond(
    "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of the test' WHERE id=$1",
    [grant!.id],
  );
  // The lost account may be suspended already. That is no reason to stop.
  const otto = await f.colleague(["platform_owner"], "Otto Owner");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [petra.id]);
  assert.equal((await recovery.complete(next)).person.id, ama.id);
  assert.deepEqual(await rolesOf(f, otto.id), ["platform_owner"]);
  assert.equal((await f.trail()).at(-1)!.details.replaces, undefined);
});

test("an owner whom nobody can ask for anything gets the operations back by a recovery of its own", async (t) => {
  const p = await platform(t);
  const { f, contacts, recovery, request } = p;
  const petra = await f.colleague(["platform_owner", "super_administrator"], "Petra Lost"),
    otto = await f.colleague(["platform_owner"], "Otto Leaves"),
    selma = await f.colleague(["security_administrator"], "Selma Security"),
    ama = await f.colleague([], "Ama Next"),
    fiona = await f.colleague([], "Fiona Finance");
  const next = await passkey(p, ama);
  const operations = { outcome: "operations" } as const;
  const appoint = (role = "finance_administrator", expires_at?: string) =>
    ama.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
      body: { role, expires_at, reason: "Fiona looks after the invoices" },
    });
  const readiness = async () => {
    const { json } = await selma.as("GET", "/admin/v1/governance/readiness");
    const { proposers, deciders, alone } = json.actions.find(
      (a: any) => a.action === "staff.appoint",
    );
    return { proposers, deciders, alone };
  };
  // Otto was the second owner for a while, which ended deciding alone. Then Petra lost all passkeys.
  const two = await petra.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
    body: { role: "release_manager", reason: "Fiona looks after the releases" },
  });
  assert.equal(two.json.outcome, "proposed");
  const gone = await selma.as("POST", `/admin/v1/staff/${otto.wire}/suspend`, {
    body: { reason: "Otto has left the company" },
  });
  assert.equal(gone.json.outcome, "executed");
  // Whoever signs both at once would have decided once about two roles.
  const [first, together] = await Promise.all([
    request(ama, { replaces: petra.email }),
    request(ama, operations),
  ]);
  await recovery.request(first, next);
  f.clock.pass(121 * 60);
  const before = await request(ama, operations);
  const { role } = await recovery.complete(next);
  assert.equal(role, "platform_owner");
  // Two clocks can differ by as much as the last one of these is late.
  for (const signed of [together, before, await request(ama, operations)])
    await refused(recovery.request(signed, next), "signed_too_early");
  // One recovery gave one role. Ama could agree to an appointment now, and nobody can ask for one.
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
  assert.equal((await appoint()).code, "auth.forbidden");
  assert.deepEqual(await readiness(), { proposers: 0, deciders: 1, alone: "ended" });

  f.clock.pass(120);
  const from = await f.last();
  const begun = await recovery.request(await request(ama, operations), next);
  // It waits as long as the first one did, and everybody hears of it again.
  assert.equal(begun.effective.getTime() - f.clock.now() > 119 * minute, true);
  for (const address of [ama.email, selma.email, ...contacts]) {
    const mails = await f.mails(address, "staff.recovery");
    assert.deepEqual(
      mails.map((m) => m.values.outcome),
      [
        `Ama Next becomes Platform Owner, and the account ${petra.email} is suspended`,
        "Ama Next becomes Super Administrator for a limited time",
      ],
      address,
    );
  }
  const [shown] = (await selma.as("GET", "/admin/v1/recoveries")).json.data;
  assert.deepEqual(
    [shown.id, shown.outcome, shown.role, shown.replaces, shown.state],
    [begun.id, "operations", "super_administrator", null, "waiting"],
  );
  f.clock.pass(120 * 60 - 5);
  await refused(recovery.complete(nobodyAsks), "recovery_waiting");
  f.clock.pass(6);
  const done = await recovery.complete(next);
  assert.deepEqual([done.outcome, done.role], ["operations", "super_administrator"]);
  const grants = await f.beyond(
    `SELECT id,role,origin,granted_by,approved_by,expires_at,
 extract(epoch FROM expires_at-granted_at)/86400 AS days FROM platform.role_grants
 WHERE user_id=$1 AND revoked_at IS NULL ORDER BY role`,
    [ama.id],
  );
  assert.deepEqual(
    grants.map((g) => [g.role, g.origin, g.granted_by, g.approved_by, g.days && Number(g.days)]),
    [
      ["platform_owner", "recovery", null, null, null],
      ["super_administrator", "recovery", null, null, 90],
    ],
  );
  const entries = (await f.trail(from)).filter((e) => e.actor_type === "ceremony");
  assert.deepEqual(
    entries.map((e) => [e.action, e.outcome, e.code]),
    [
      ["recovery.request", "allowed", null],
      ["recovery.complete", "denied", "recovery_waiting"],
      ["recovery.complete", "allowed", null],
    ],
  );
  const last = entries.at(-1)!;
  assert.deepEqual(last.details, {
    kind: "operations",
    requested_by: ama.wire,
    // The first recovery has ended what was open.
    sessions_ended: 0,
    role: "super_administrator",
    grant_id: external("sga", grants[1]!.id),
    expires_at: grants[1]!.expires_at.toISOString(),
  });
  assert.deepEqual(
    await f.beyond(
      `SELECT r.kind,r.actor_id,e.kind AS evidence FROM platform.reviews r
 JOIN platform.evidence_submissions e USING (audit_id) WHERE audit_id=$1`,
      [internal("pae", last.id)],
    ),
    [{ kind: "recovery", actor_id: ama.id, evidence: "recovery" }],
  );
  const told = await f.mails(ama.email, "staff.role_changed");
  assert.deepEqual(told.map((m) => m.values.role).sort(), [
    "Platform Owner",
    "Platform Owner, Super Administrator",
  ]);

  // It did not let anybody decide alone. That is the third kind of recovery.
  assert.deepEqual(await readiness(), { proposers: 1, deciders: 1, alone: "ended" });
  const alone = await appoint();
  assert.deepEqual([alone.code, alone.json.reason], ["policy.denied", "single_operator_ended"]);
  await recovery.request(await request(ama, { outcome: "single_operator" }), next);
  f.clock.pass(121 * 60);
  await recovery.complete(next);
  const held = await appoint();
  assert.equal(held.json.outcome, "held", JSON.stringify(held.json));

  // Two roles are still one person, who never agrees to what they asked for themselves.
  const approve = (id: string) => ama.as("POST", `/admin/v1/approvals/${id}/approve`, { body: {} });
  const own = await approve(held.json.approval_id);
  assert.deepEqual([own.code, own.json.reason], ["policy.separation_of_duties", "own_request"]);
  const month = new Date(f.clock.now() + 30 * 24 * 60 * minute).toISOString();
  const elevated = await appoint("security_administrator", month);
  assert.deepEqual(
    [elevated.code, elevated.json.reason],
    ["policy.denied", "no_independent_approver"],
  );
  await f.colleague(["platform_owner"], "Olu Second");
  const waiting = await appoint("security_administrator", month);
  assert.equal(waiting.json.outcome, "proposed");
  assert.equal((await approve(waiting.json.approval_id)).json.reason, "own_request");
  const self = await ama.as("POST", `/admin/v1/staff/${ama.wire}/grants`, {
    body: { role: "release_manager", reason: "I could do that as well" },
  });
  assert.equal(self.code, "policy.self_elevation");
  // Nothing of it leads to what belongs to customers.
  const organization_id = external("org");
  const content = [
    ["access", { organization_id, purpose: "To see how they are doing", minutes: 60 }],
    ["emergency-access", { organization_id, resource: "projects", minutes: 60, reason }],
  ] as const;
  for (const [path, body] of content)
    assert.equal(
      (await ama.as("POST", "/admin/v1/support/" + path, { body })).code,
      "auth.forbidden",
      path,
    );
});

test("the operations come back only as long as nobody can ask", async (t) => {
  const p = await platform(t);
  const { f, recovery, request } = p;
  const ama = await f.colleague(["platform_owner"], "Ama Owner"),
    pavel = await f.colleague(["platform_auditor"], "Pavel Auditor"),
    fiona = await f.colleague(["finance_administrator"], "Fiona Finance"),
    kofi = await f.colleague([], "Kofi New");
  const next = await passkey(p, ama);
  const asks = async (who: Colleague, dry = false) =>
    recovery.request(await request(who, { outcome: "operations" }), await passkey(p, who), dry);
  const grantOf = (who: Colleague) =>
    f.beyond(
      "SELECT id,revoked_at,revoke_reason FROM platform.role_grants WHERE user_id=$1 AND role=$2 ORDER BY granted_at,id",
      [who.id, "super_administrator"],
    );
  await refused(asks(pavel), "role_conflict");
  await refused(asks(fiona), "role_conflict");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [kofi.id]);
  await refused(asks(kofi), "account_disabled");
  await f.beyond("UPDATE platform.users SET status='active' WHERE id=$1", [kofi.id]);
  // It need not be the owner. Whoever holds the key names the person.
  await asks(kofi, true);
  // Somebody who can ask is reason enough to go the usual way.
  const sam = await f.colleague(["super_administrator"], "Sam Super");
  for (const who of [ama, kofi, sam]) await refused(asks(who), "still_operated");
  // Somebody who was invited and never came, who is suspended or whose role has run out cannot ask.
  const away: [string, string][] = [
    ["users SET first_signed_in_at=NULL", "users SET first_signed_in_at=now()"],
    ["users SET status='disabled'", "users SET status='active'"],
    [
      "role_grants SET granted_at=now()-interval '9 days',expires_at=now()-interval '1 second'",
      "role_grants SET expires_at=NULL",
    ],
  ];
  for (const [without, back] of away) {
    const where = without.startsWith("users") ? " WHERE id=$1" : " WHERE user_id=$1";
    await f.beyond("UPDATE platform." + without + where, [sam.id]);
    await asks(ama, true);
    await f.beyond("UPDATE platform." + back + where, [sam.id]);
    await refused(asks(ama), "still_operated");
  }
  const [former] = await grantOf(sam);
  const leave = () =>
    f.beyond(
      "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='End of a test' WHERE id=$1",
      [former!.id],
    );
  await leave();

  // What was true at the beginning has to be true at the end.
  await asks(ama);
  f.clock.pass(121 * 60);
  const olu = await f.colleague(["super_administrator"], "Olu Returns");
  await refused(recovery.complete(next), "still_operated");
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [olu.id]);
  await recovery.complete(next);
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner", "super_administrator"]);

  // The role ends. Whoever has appointed nobody by then needs another recovery, which gives it anew.
  await refused(asks(ama), "still_operated");
  await f.beyond(
    `UPDATE platform.role_grants SET granted_at=now()-interval '90 days',
 expires_at=now()-interval '1 second' WHERE user_id=$1 AND role='super_administrator'`,
    [ama.id],
  );
  await asks(ama);
  f.clock.pass(121 * 60);
  await recovery.complete(next);
  const both = await grantOf(ama);
  assert.deepEqual(
    both.map((g) => g.revoke_reason),
    ["expired", null],
  );
  // Without an owner nobody could agree to anything, so that comes first.
  await f.empty();
  await refused(asks(kofi), "owner_first");
});

test("the outcome names the role, and it is the only one that could ask", () => {
  // From the matrix itself: if it ever lets somebody else propose an appointment, this has to be
  // decided anew.
  const file = readFileSync(
    require.resolve("@agentforge/contracts/authz/platform-matrix.v1.json"),
    "utf8",
  );
  const { rows, actions } = JSON.parse(file);
  const { cells } = rows.find((r: any) => r.row === actions["staff.appoint"].row);
  const asking = Object.keys(cells).filter((r) => cells[r].includes("propose"));
  assert.deepEqual(asking, [roleOf.operations]);
  assert.deepEqual(roleOf, {
    owner: "platform_owner",
    operations: "super_administrator",
    single_operator: null,
  });
});

test("whoever runs the deployment can stop a recovery as well", async (t) => {
  const p = await platform(t);
  const { f, recovery, request } = p;
  // The only owner would gain by it. If nobody else could stop it, they would decide about themselves.
  const ama = await f.colleague(["platform_owner"], "Ama Owner");
  const next = await passkey(p, ama);
  const why = "The advisor did not agree to this";
  await refused(recovery.cancel(why), "nothing_open");
  const text = await request(ama, { outcome: "operations" });
  const begun = await recovery.request(text, next);
  const from = await f.last();
  assert.deepEqual(await recovery.cancel(why), { id: begun.id });
  const [entry] = await f.trail(from);
  assert.deepEqual(
    [...brief(entry!), entry!.target_id, entry!.reason],
    ["ceremony", "recovery", "recovery.cancel", "allowed", null, begun.id, why],
  );
  assert.deepEqual(entry!.details, {
    kind: "operations",
    requested_by: ama.wire,
    changes: [{ field: "state", from: "waiting", to: "cancelled" }],
  });
  const [shown] = (await ama.as("GET", "/admin/v1/recoveries")).json.data;
  assert.deepEqual(
    [shown.id, shown.state, shown.cancelled_by, shown.can_cancel],
    [begun.id, "cancelled", null, false],
  );
  assert.ok(shown.closed_at);
  f.clock.pass(121 * 60);
  await refused(recovery.complete(nobodyAsks), "nothing_open");
  await refused(recovery.request(text, next), "request_used");
  // Until the last moment, and not after it.
  await recovery.request(await request(ama, { outcome: "operations" }), next);
  f.clock.pass(121 * 60);
  await recovery.cancel(why);
  await recovery.request(await request(ama, { outcome: "operations" }), next);
  f.clock.pass((120 + 72 * 60) * 60 + 1);
  await refused(recovery.cancel(why), "recovery_lapsed");
  assert.deepEqual(await rolesOf(f, ama.id), ["platform_owner"]);
});

test("a key that was replaced, and a waiting period that was changed", async (t) => {
  const p = await platform(t);
  const { f, anchor, contacts, recovery, deciding, request } = p;
  const ama = await f.colleague([], "Ama Next"),
    petra = await f.colleague(["platform_owner"], "Petra Owner");
  const next = await passkey(p, ama);
  const shown = async () => {
    const { owner_decisions } = (await petra.as("GET", "/admin/v1/configuration")).json;
    const { value, revision } = owner_decisions.find((o: any) => o.name === "recovery_wait");
    const { json } = await petra.as("GET", "/admin/v1/governance/readiness");
    const { decided } = json.owner_decisions.find((o: any) => o.key === "recovery_wait");
    return [value, revision, decided];
  };
  // The administration learns the period from the first command that knows it.
  assert.deepEqual(await shown(), [null, null, false]);
  const { effective } = await recovery.request(await request(ama), next);
  assert.deepEqual(await shown(), [120, 1, true]);
  // A shorter period does not hurry what waits already.
  const shorter = deciding({ anchor, wait: 1, contacts });
  await shorter.adopt();
  await shorter.adopt();
  assert.deepEqual(await shown(), [1, 2, true]);
  f.clock.pass(100 * 60);
  await refused(shorter.complete(nobodyAsks), "recovery_waiting");
  assert.equal((await recovery.current())!.effective_at.getTime(), effective.getTime());
  // Somebody has lost the recovery key. Whatever it began ends with it.
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const replaced = deciding({ anchor: publicKey, wait: 120, contacts });
  f.clock.pass(21 * 60);
  await refused(replaced.complete(nobodyAsks), "anchor_replaced");
  await refused(deciding({ wait: 120, contacts }).complete(nobodyAsks), "anchor_replaced");
  assert.deepEqual(await rolesOf(f, ama.id), []);
  await replaced.cancel("The key of this request was lost");
  await refused(replaced.request(await request(ama), next), "signature_invalid");
  const {
    issuer,
    outcome,
    person,
    replaces,
    reason: why,
  } = JSON.parse(Buffer.from((await request(ama)).split(".")[1]!, "base64url").toString());
  const again = await sign(
    privateKey,
    { issuer, outcome, person, replaces, reason: why },
    { now: f.clock.now() },
  );
  await replaced.request(again, next);
  f.clock.pass(121 * 60);
  assert.equal((await replaced.complete(next)).role, "platform_owner");
  // Taking the period away is written down like any other value.
  await deciding({ anchor: publicKey, contacts }).adopt();
  assert.deepEqual(await shown(), [null, null, false]);
  const { rows } = await f.root.query(
    "SELECT revision,minutes FROM platform.owner_decisions WHERE key='recovery_wait' ORDER BY revision",
  );
  assert.deepEqual(
    rows.map((r) => r.minutes),
    [120, 1, 120, null],
  );
});

test("another key or other contacts leave a trace, and those who would hear nothing more are told", async (t) => {
  const p = await platform(t);
  const { f, db, messages, ahead, anchor, contacts, recovery, deciding } = p;
  const petra = await f.colleague(["platform_owner"], "Petra Owner"),
    nana = await f.colleague([], "Nana Gone");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [nana.id]);
  const news = async (address: string) =>
    (await f.mails(address, "staff.recovery_changed")).map((m) => [
      m.values.change,
      m.values.link ?? null,
    ]);
  const kept = async () =>
    (
      await f.root.query<{ revision: number; anchor: string; contacts: Buffer }>(
        "SELECT revision,anchor,contacts FROM platform.recovery_settings ORDER BY revision",
      )
    ).rows;
  const from = await f.last();
  await recovery.adopt();
  await recovery.adopt();
  // The same people in another order and spelling. And one of the two alone begins no recovery.
  const same = [...contacts].reverse().map((a) => a.toUpperCase());
  await deciding({ anchor, wait: 120, contacts: [...same, contacts[0]!] }).adopt();
  await deciding({ anchor, wait: 120 }).adopt();
  await deciding({ wait: 120, contacts: ["nobody@elsewhere.example.test"] }).adopt();
  assert.equal((await kept()).length, 1);
  const link = id.webOrigin + "/recovery",
    first = ["The first key and the first contacts", link];
  assert.deepEqual(await news(petra.email), [first]);
  for (const address of contacts) assert.deepEqual(await news(address), []);

  // Somebody with access to the deployment brings a key and a friend of their own.
  const { publicKey } = generateKeyPairSync("ed25519");
  const friend = randomUUID() + "@elsewhere.example.test";
  await deciding({ anchor: publicKey, wait: 1, contacts: [friend] }).adopt();
  const both = "Another key and other contacts";
  assert.deepEqual(await news(petra.email), [first, [both, link]]);
  // The former contacts hear it as the last thing, and have nothing to open.
  for (const address of contacts) assert.deepEqual(await news(address), [[both, null]]);
  for (const address of [friend, nana.email]) assert.deepEqual(await news(address), []);
  await deciding({ anchor, wait: 120, contacts: [friend] }).adopt();
  await recovery.adopt();
  const later = ["Another key", "Other contacts"];
  assert.deepEqual(
    await news(friend),
    later.map((change) => [change, null]),
  );
  assert.deepEqual((await news(petra.email)).slice(2), [
    [later[0], link],
    [later[1], link],
  ]);

  // The trail says which key it was, and names nobody.
  const entries = (await f.trail(from)).filter((e) => e.target_id === "recovery_settings");
  const [own, other] = [fingerprint(anchor), fingerprint(publicKey)];
  const changed = entries.map((e) => e.details.changes as { field: string; from: any; to: any }[]);
  assert.deepEqual(
    changed.map((list) => list.map((c) => c.field)),
    [["key", "contacts"], ["key", "contacts"], ["key"], ["contacts"]],
  );
  assert.deepEqual(
    changed.slice(0, 3).map(([c]) => [c!.from, c!.to]),
    [
      [null, own],
      [own, other],
      [other, own],
    ],
  );
  const [begun, swapped, , back] = changed;
  assert.match(begun![1]!.to, /^hmac-sha256:[0-9a-f]{64}$/);
  assert.equal(swapped![1]!.from, begun![1]!.to);
  assert.deepEqual([back![0]!.from, back![0]!.to], [swapped![1]!.to, begun![1]!.to]);
  assert.deepEqual(
    entries.map((e) => [e.actor_id, e.details.revision, e.details.contacts]),
    [
      ["recovery", 1, 2],
      ["recovery", 2, 1],
      ["recovery", 3, 1],
      ["recovery", 4, 2],
    ],
  );
  assert.ok(!JSON.stringify(entries).includes("@"));
  assert.ok(!secretive(entries.map((e) => e.details)), "An export shows it");
  for (const { contacts: sealed } of await kept())
    assert.ok(!sealed.toString("latin1").includes("example.test"), "Nobody reads it in the table");
  for (const change of [
    "UPDATE platform.recovery_settings SET anchor='x'",
    "DELETE FROM platform.recovery_settings",
  ])
    await assert.rejects(f.root.query(change), { code: "AF003" });
  // With another secret nobody knows whether it is the same list, so it counts as another one.
  const vault = new Vault(["another secret of the same length"]);
  const decided = { anchor, wait: 120, contacts };
  await new Recoveries(
    new Ceremony("recovery", db, id.issuer, messages, vault, ahead),
    decided,
  ).adopt();
  assert.equal((await kept()).length, 5);
  assert.deepEqual((await news(petra.email)).at(-1), [later[1], link]);
});

test("a recovery takes somebody outside of the staff who hears of it", async (t) => {
  const p = await platform(t);
  const { f, anchor, contacts, deciding, request } = p;
  const petra = await f.colleague(["platform_owner"], "Petra Owner"),
    nana = await f.colleague([], "Nana Gone"),
    ama = await f.colleague([], "Ama Next");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [nana.id]);
  const text = await request(ama),
    next = await passkey(p, ama);
  const asked = (named: string[], given = text, prove = next) =>
    deciding({ anchor, wait: 120, contacts: named }).request(given, prove);
  // Whoever works here, whoever did, and the person whom it is for.
  const inside = [petra.email.toUpperCase(), nana.email, ama.email];
  await refused(asked(inside), "contacts_are_staff");
  // Somebody who comes for the first time is no witness of their own recovery either.
  const kofi = { email: "kofi.new@staff.example.test", name: "Kofi New" };
  const arrives = () =>
    Promise.resolve({ ...kofi, subject: randomUUID(), at: new Date(f.clock.now()) });
  await refused(asked([kofi.email], await request(kofi), arrives), "contacts_are_staff");
  for (const address of inside) assert.deepEqual(await f.mails(address, "staff.recovery"), []);
  const { rows } = await f.root.query("SELECT 1 FROM platform.users WHERE email=$1", [kofi.email]);
  assert.equal(rows.length, 0);
  // The request was not used up by it, and one person outside is enough.
  assert.match((await asked([...inside, contacts[0]!])).id, /^rcv_/);
  assert.equal((await f.mails(contacts[0]!, "staff.recovery")).length, 1);
});

test("a contact who belongs to the staff is told once", async (t) => {
  const p = await platform(t);
  const { f, anchor, contacts, deciding, request } = p;
  const petra = await f.colleague(["platform_owner"], "Petra Owner"),
    otto = await f.colleague([], "Otto Gone"),
    ama = await f.colleague([], "Ama Next");
  await f.beyond("UPDATE platform.users SET status='disabled' WHERE id=$1", [otto.id]);
  const named = deciding({
    anchor,
    wait: 120,
    contacts: [petra.email.toUpperCase(), otto.email, contacts[0]!],
  });
  await named.request(await request(ama), await passkey(p, ama));
  const links = async (address: string) =>
    (await f.mails(address, "staff.recovery")).map((m) => typeof m.values.link);
  assert.deepEqual(await links(petra.email), ["string"]);
  // Somebody whose account is suspended hears of it as a contact, and has nothing to open.
  assert.deepEqual(await links(otto.email), ["undefined"]);
});

test("one person decides alone again only after a recovery", async (t) => {
  const p = await platform(t);
  const { f, recovery, request } = p;
  const petra = await f.colleague(["platform_owner", "super_administrator"], "Petra Alone"),
    otto = await f.colleague(["platform_owner"], "Otto Leaves"),
    fiona = await f.colleague([], "Fiona Finance");
  const appoint = () =>
    petra.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
      body: { role: "finance_administrator", reason: "Fiona looks after the invoices" },
    });
  const waiting = await appoint();
  assert.equal(waiting.json.outcome, "proposed", "There are two of them");
  await petra.as("POST", `/admin/v1/approvals/${waiting.json.approval_id}/cancel`, { body: {} });
  const gone = await petra.as("POST", `/admin/v1/staff/${otto.wire}/suspend`, {
    body: { reason: "Otto has left the company" },
  });
  assert.equal(gone.json.outcome, "executed", JSON.stringify(gone.json));
  const before = await appoint();
  assert.deepEqual([before.code, before.json.reason], ["policy.denied", "single_operator_ended"]);

  const own = await passkey(p, petra);
  await recovery.request(await request(petra, { outcome: "single_operator" }), own);
  const [mail] = await f.mails(fiona.email, "staff.recovery");
  assert.equal(mail!.values.outcome, "Petra Alone may decide alone again");
  assert.equal((await appoint()).json.reason, "single_operator_ended", "Not before its time");
  f.clock.pass(121 * 60);
  const done = await recovery.complete(own);
  assert.ok(done.actions.includes("staff.appoint"));
  // It gave no role, and it changed nothing that always takes two people.
  assert.deepEqual(await rolesOf(f, petra.id), ["platform_owner", "super_administrator"]);
  const after = await appoint();
  assert.equal(after.json.outcome, "held", JSON.stringify(after.json));
  const elevated = await petra.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
    body: {
      role: "security_administrator",
      expires_at: new Date(f.clock.now() + 30 * 24 * 60 * minute).toISOString(),
      reason: "Fiona looks after the incidents",
    },
  });
  assert.deepEqual(
    [elevated.code, elevated.json.reason],
    ["policy.denied", "no_independent_approver"],
  );
  const entry = (await f.trail()).filter((e) => e.action === "recovery.complete").at(-1)!;
  assert.deepEqual(
    (entry.details.changes as { field: string }[]).map((c) => c.field),
    done.actions,
  );
  assert.equal(entry.details.kind, "single_operator");
  // As soon as there are two again, it ends again.
  await f.colleague(["platform_owner"], "Olu Second");
  const other = await petra.as("POST", `/admin/v1/staff/${fiona.wire}/grants`, {
    body: { role: "release_manager", reason: "Fiona looks after the releases" },
  });
  assert.equal(other.json.outcome, "proposed", JSON.stringify(other.json));
});

test("nothing that answers requests can do what a ceremony does", async (t) => {
  const { f, bootstrap, recovery, request, ...p } = await platform(t);
  const ama = await f.colleague([], "Ama Next");
  await bootstrap.prepare(ama.email, [], reason);
  await recovery.request(await request(ama), await passkey({ f }, ama));
  assert.deepEqual(
    operations.filter((o) => /recover|bootstrap/.test(o.path + o.id)).map((o) => [o.method, o.id]),
    [
      ["GET", "listRecoveries"],
      ["POST", "cancelRecovery"],
    ],
  );
  const others = [
    f.db,
    uncounted(pool(configuration(process.env))),
    uncounted(pool(configuration(process.env, "relay"))),
  ] as const;
  t.after(() => Promise.all(others.slice(1).map((db) => db.end())));
  const statements: [string, unknown[]][] = [
    ["SELECT token_hash FROM platform.bootstrap_tokens", []],
    ["SELECT person FROM platform.bootstrap_tokens", []],
    [
      `INSERT INTO platform.bootstrap_tokens (id,token_hash,person,roles,reason,created_at,expires_at)
 VALUES (gen_random_uuid(),$1,$2,'{platform_owner}',$3,now(),now()+interval '1 hour')`,
      [Buffer.alloc(32), ama.email, reason],
    ],
    ["UPDATE platform.bootstrap_tokens SET person=$1", [ama.email]],
    ["SELECT contacts FROM platform.recovery_settings", []],
    [
      `INSERT INTO platform.recovery_settings (revision,anchor,contacts,adopted_at,audit_id)
 VALUES (9,'x',$1,now(),gen_random_uuid())`,
      [Buffer.alloc(32)],
    ],
    ["UPDATE platform.recovery_settings SET anchor='x'", []],
    ["DELETE FROM platform.recovery_settings", []],
    ["UPDATE platform.bootstrap_tokens SET redeemed_at=now(),redeemed_by=$1", [ama.id]],
    [
      `INSERT INTO platform.recoveries (id,outcome,user_id,request_hash,anchor,reason,requested_at,
 effective_at,lapses_at) VALUES (gen_random_uuid(),'single_operator',$1,$2,'x',$3,now(),
 now()+interval '1 second',now()+interval '1 day')`,
      [ama.id, Buffer.alloc(32), reason],
    ],
    ["UPDATE platform.recoveries SET completed_at=now()", []],
    ["UPDATE platform.recoveries SET effective_at=requested_at+interval '1 second'", []],
    ["DELETE FROM platform.recoveries", []],
    ["UPDATE platform.single_operator_ends SET restored_at=now()", []],
    ["DELETE FROM platform.single_operator_ends", []],
    ...["bootstrap", "recovery"].map((origin): [string, unknown[]] => [
      `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_at)
 VALUES (gen_random_uuid(),$1,'platform_owner',$2,$3,now())`,
      [ama.id, origin, reason],
    ]),
  ];
  for (const db of others)
    for (const [statement, values] of statements)
      await assert.rejects(db.query(statement, values), { code: "42501" }, statement);
  // Not even the ceremony itself writes a role that looks as if colleagues had agreed.
  await assert.rejects(
    p.db.query(
      `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_by,approved_by,granted_at)
 VALUES (gen_random_uuid(),$1,'platform_owner','api',$2,$1,$1,now())`,
      [ama.id, reason],
    ),
    { code: "42501" },
  );
  // Nor does a recovery write any other role than the two it is for, or an operational one for good.
  const grant = (role: string, expires: string) =>
    p.db.query(
      `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_at,expires_at)
 VALUES (gen_random_uuid(),$1,$2,'recovery',$3,now(),${expires})`,
      [ama.id, role, reason],
    );
  const day = "now()+interval '1 day'";
  for (const [role, expires] of [
    ["super_administrator", "NULL"],
    ["security_administrator", day],
    ["customer_support_agent", day],
    ["finance_administrator", day],
  ] as const)
    await assert.rejects(grant(role, expires), { code: "42501" }, role);
  // It takes nobody's role away as long as that counts.
  const sam = await f.colleague(["super_administrator"], "Sam Super");
  const taken = await p.db.query(
    "UPDATE platform.role_grants SET revoked_at=now(),revoke_reason='expired' WHERE user_id=$1",
    [sam.id],
  );
  assert.equal(taken.rowCount, 0);
});

// A person with a passkey, at the provider inside of this process.
function resistant(idp: Issuer, who: Account): Session {
  return Object.assign(idp.session(who, { second: true }), { resistant: true });
}
test("a command learns who somebody is from a passkey they used just now", async (t) => {
  const idp = await issuer(parties);
  t.after(() => idp.close());
  const lines: string[] = [];
  const log = sink((line) => lines.push(line));
  const prove = (does: (code: string, address: string) => void) =>
    prover(
      { ...settings, issuer: idp.url },
      log,
      ({ code, address, minutes }) => {
        assert.equal(address, `${idp.url}/device?user_code=${code}`);
        assert.equal(minutes, 10);
        does(code, address);
      },
      idp.clock.now,
    )();
  const ama = account({ name: "Ama Next" });
  const proven = await prove((code) => idp.confirm(code, resistant(idp, ama)));
  assert.deepEqual([proven.subject, proven.email, proven.name], [ama.sub, ama.email, "Ama Next"]);
  assert.ok(Math.abs(proven.at.getTime() - Date.now()) < 5000);
  const less = async (change: (s: Session) => void, message: RegExp) => {
    const error = await prove((code) => {
      const s = resistant(idp, account());
      change(s);
      idp.confirm(code, s);
    }).catch((e: unknown) => e);
    assert.ok(error instanceof Unproven, String(error));
    assert.match(error.message, message);
  };
  await less((s) => (s.resistant = false), /passkey/);
  await less((s) => Object.assign(s, { resistant: false, second: false }), /passkey/);
  // Somebody who walked away from their desk an hour ago is not somebody who is there now.
  await less((s) => (s.authTime -= 120), /just now/);
  await less((s) => (s.account.verified = false), /address/);
  idp.state.client = parties.web.id;
  await less(() => undefined, /another client/);
  idp.state.client = undefined;
  await assert.rejects(
    prove((code) => idp.confirm(code, "access_denied")),
    Cancelled,
  );
  await assert.rejects(
    prove((code) => idp.confirm(code, "expired_token")),
    Expired,
  );
  // While the person is still looking for their passkey, the provider does not answer for a moment.
  let over = false;
  const later = await prover(
    { ...settings, issuer: idp.url, timeout: 200 },
    log,
    ({ code }) => {
      idp.state.slow = 400;
      setTimeout(() => {
        over = true;
        idp.state.slow = 0;
        idp.confirm(code, resistant(idp, ama));
      }, 700);
    },
    idp.clock.now,
  )();
  assert.deepEqual([later.subject, over], [ama.sub, true]);
  // The token of the command opens nothing at the administration.
  const f = await bureau({ issuer: idp });
  t.after(() => f.close());
  const token = await idp.access(resistant(idp, ama), parties.device);
  const { status } = await fetch(f.baseUrl + "/admin/v1/me", {
    headers: { authorization: "Bearer " + token },
  });
  assert.equal(status, 401);
  assert.ok(!lines.join().includes(ama.email));
});

test("the commands, as somebody with access to the deployment runs them", async (t) => {
  const { f, contacts } = await platform(t);
  const idp = await issuer(parties);
  const folder = mkdtempSync(join(tmpdir(), "agentforge-ceremony-"));
  t.after(async () => {
    rmSync(folder, { recursive: true });
    await idp.close();
  });
  const { TEST_AUTH: _, ...rest } = process.env;
  for (const name of ["RECOVERY_ANCHOR", "RECOVERY_WAIT_MINUTES", "RECOVERY_CONTACTS"])
    delete rest[name];
  const env = { ...rest, STAFF_OIDC_ISSUER: idp.url, INIT_CWD: folder };
  async function run(
    args: readonly string[],
    { input = "", who, as = env }: { input?: string; who?: Account; as?: NodeJS.ProcessEnv } = {},
  ) {
    const child = spawn(process.execPath, ["dist/admin/ceremony.main.js", ...args], { env: as });
    const said = { out: "", err: "" };
    child.stdout.on("data", (part) => (said.out += String(part)));
    child.stderr.on("data", (part) => (said.err += String(part)));
    child.stdin.end(input);
    const end = once(child, "close");
    if (who) {
      await waitFor(() => Promise.resolve(/code [0-9A-F]{8}\./.test(said.err)), 10000);
      idp.confirm(/code ([0-9A-F]{8})\./.exec(said.err)![1]!, resistant(idp, who));
    }
    const [code] = await end;
    return { code, ...said };
  }
  const why = ["--reason", reason],
    who = ["--person", "ama.first@staff.example.test"];
  await t.test("a wrong call says what is possible", async () => {
    const calls = [
      [],
      ["king"],
      ["bootstrap"],
      ["bootstrap", "prepare"],
      ["bootstrap", "prepare", ...why],
      ["bootstrap", "prepare", ...why, "--person", "Ama First"],
      ["bootstrap", "prepare", ...who, "--reason", "short"],
      ["bootstrap", "prepare", ...who, ...why, "--roles", "king"],
      ["bootstrap", "prepare", ...who, ...why, "--force"],
      ["recovery", "sign", "--outcome", "everything"],
      ["recovery", "request"],
      ["recovery", "cancel"],
      ["recovery", "key"],
    ];
    for (const { code, out, err } of await Promise.all(calls.map((c) => run(c)))) {
      assert.deepEqual([code, out], [2, ""], err);
      assert.match(err, /Usage:/);
    }
  });
  const ama = account({ name: "Ama First", email: "ama.first@staff.example.test" }),
    kofi = account({ name: "Kofi Second", email: "kofi.second@staff.example.test" });
  await t.test("the first owner", async () => {
    const tried = await run(["bootstrap", "--dry-run"]);
    assert.deepEqual([tried.code, tried.out], [0, ""]);
    assert.match(tried.err, /Nothing was changed/);
    const prepare = ["bootstrap", "prepare", ...who, ...why];
    const held = await run([...prepare, "--roles", "platform_auditor"]);
    assert.deepEqual([held.code, held.out], [1, ""]);
    assert.match(held.err, /^Refused: .*\(role_conflict\)$/m);
    const made = await run([...prepare, "--roles", "super_administrator"]);
    assert.equal(made.code, 0, made.err);
    assert.match(made.out, /^afb_[\w-]{43}\n$/);
    const wrong = await run(["bootstrap", "complete"], { input: "afb_nothing\n" });
    assert.deepEqual([wrong.code, wrong.out], [1, ""]);
    assert.match(wrong.err, /token_unknown/);
    const other = await run(["bootstrap", "complete"], { input: made.out, who: kofi });
    assert.deepEqual([other.code, other.out], [1, ""]);
    assert.match(other.err, /person_mismatch/);
    const done = await run(["bootstrap", "complete"], { input: made.out, who: ama });
    assert.deepEqual([done.code, done.out], [0, ""], done.err);
    assert.match(done.err, /Ama First \(stf_\w+\) holds: Platform Owner, Super Administrator/);
    // The token is where a script can read it, and nowhere else.
    assert.ok(![made.err, wrong.err, done.err].join().includes(made.out.trim()));
    assert.equal((await run(["bootstrap", "--dry-run"])).code, 1);
  });
  await t.test("the recovery", async () => {
    // Away from the platform there are no settings at all.
    const away = { PATH: process.env.PATH, INIT_CWD: folder };
    const key = join(folder, "recovery.key");
    const phrase = "correct horse battery staple\n";
    const made = await run(["recovery", "key", "recovery.key"], { input: phrase, as: away });
    assert.equal(made.code, 0, made.err);
    assert.equal(statSync(key).mode & 0o777, 0o600);
    const kept = readFileSync(key, "utf8");
    assert.match(kept, /BEGIN ENCRYPTED PRIVATE KEY/);
    const over = await run(["recovery", "key", "recovery.key"], { as: away });
    assert.deepEqual([over.code, over.out], [1, ""]);
    assert.equal(readFileSync(key, "utf8"), kept);
    const [, anchor] = /^RECOVERY_ANCHOR=([\w-]+)\n$/.exec(made.out)!;
    const asked = [
      ...["recovery", "sign", "--key", key, "--issuer", idp.url, "--outcome", "owner"],
      ...["--person", kofi.email, "--replaces", ama.email, "--reason", "Ama lost both keys"],
    ];
    const guess = await run(asked, { input: "wrong\n", as: away });
    assert.deepEqual([guess.code, guess.out], [1, ""]);
    const signed = await run(asked, { input: phrase, as: away });
    assert.equal(signed.code, 0, signed.err);
    writeFileSync(join(folder, "request.jws"), signed.out);
    const request = ["recovery", "request", "request.jws"];
    const undecided = await run(request);
    assert.equal(undecided.code, 1);
    assert.match(undecided.err, /owner_decision_pending/);
    const decided = {
      ...env,
      RECOVERY_ANCHOR: anchor!,
      RECOVERY_WAIT_MINUTES: "120",
      RECOVERY_CONTACTS: contacts.join(","),
    };
    assert.equal(
      (await open(signed.out, ceremonies(decided).anchor!, idp.url, new Date())).person,
      kofi.email,
    );
    const begun = await run(request, { who: kofi, as: decided });
    assert.deepEqual([begun.code, begun.out], [0, ""], begun.err);
    assert.match(begun.err, /every owner can stop it/);
    const { err } = await run(["recovery", "status"], { as: decided });
    assert.match(err, /^rcv_\w+ \(owner\): waiting/);
    const early = await run(["recovery", "complete"], { as: decided });
    assert.equal(early.code, 1);
    assert.match(early.err, /recovery_waiting/);
    await f.beyond(
      `UPDATE platform.recoveries SET requested_at=requested_at-interval '2 hours',
 effective_at=effective_at-interval '2 hours',lapses_at=lapses_at-interval '2 hours'`,
    );
    const done = await run(["recovery", "complete"], { who: kofi, as: decided });
    assert.equal(done.code, 0, done.err);
    assert.match(done.err, /Kofi Second \(stf_\w+\) is Platform Owner\./);
    const { rows } = await f.root.query<{ name: string; status: string }>(
      `SELECT u.name,u.status FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
 WHERE g.role='platform_owner' AND g.revoked_at IS NULL ORDER BY g.granted_at`,
    );
    assert.deepEqual(rows, [
      { name: "Ama First", status: "disabled" },
      { name: "Kofi Second", status: "active" },
    ]);
    assert.match((await run(["recovery", "status"])).err, /No recovery is under way/);
    // Kofi can agree to an appointment, and nobody can ask for one. That takes another signature.
    const earlier = (what: string) =>
      f.beyond(
        `UPDATE platform.recoveries SET requested_at=requested_at-interval '2 hours',
 effective_at=effective_at-interval '2 hours',lapses_at=lapses_at-interval '2 hours',
 completed_at=completed_at-interval '1 minute' WHERE ${what}`,
      );
    await earlier("completed_at IS NOT NULL");
    const second = [
      ...["recovery", "sign", "--key", key, "--issuer", idp.url, "--outcome", "operations"],
      ...["--person", kofi.email, "--reason", "Nobody can propose an appointment"],
    ];
    const both = await run([...second, "--replaces", ama.email], { as: away });
    assert.deepEqual([both.code, both.out], [2, ""]);
    const start = async () => {
      const { out, code } = await run(second, { input: phrase, as: away });
      assert.equal(code, 0);
      writeFileSync(join(folder, "request.jws"), out);
      const r = await run(request, { who: kofi, as: decided });
      assert.equal(r.code, 0, r.err);
    };
    await start();
    const cancel = ["recovery", "cancel", "--reason", "The advisor did not agree"];
    assert.match((await run([...cancel, "--dry-run"], { as: decided })).err, /Nothing was changed/);
    const stopped = await run(cancel, { as: decided });
    assert.deepEqual([stopped.code, stopped.out], [0, ""]);
    assert.match(stopped.err, /^rcv_\w+ is stopped/);
    assert.equal((await run(cancel, { as: decided })).code, 1);
    await start();
    await earlier("completed_at IS NULL AND cancelled_at IS NULL");
    const whole = await run(["recovery", "complete"], { who: kofi, as: decided });
    assert.equal(whole.code, 0, whole.err);
    assert.match(whole.err, /is Super Administrator\.\nThe role ends at \d{4}-/);
    // Neither the passphrase nor the key is in anything that was said.
    const all = [made, over, guess, signed, begun, done, whole].map((r) => r.out + r.err).join();
    assert.ok(!all.includes("battery") && !all.includes("PRIVATE KEY"));
  });
  await f.trail();
});
