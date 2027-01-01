// The process that programs ask whether a step may happen, without a database: who may ask, what a question
// has to look like, whose turn it is, and what never leaves it. What it decides is tried against the database
// in test/integration/steps.test.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { FastifyRequest } from "fastify";
import { SignJWT } from "jose";
import type { Pool, PoolClient } from "pg";
import askers from "@agentforge/contracts/policy/askers.v1.json";
import table from "@agentforge/contracts/policy/actions.v1.json";
import reviewed from "@agentforge/contracts/policy/bundles/platform-default.v1.json";
import { canonical, loadBundle } from "@agentforge/policy-engine";
import { delegatedOperations, operations as customers } from "../../src/app.module";
import { operations as staff } from "../../src/admin/app.module";
import type { Operation } from "../../src/api/operation";
import { administration, configuration, judging } from "../../src/config/config";
import { external } from "../../src/common/ids";
import { utc as time } from "../../src/common/time";
import { createPolicy } from "../../src/policy/app.module";
import { undecided } from "../../src/policy/evidence";
import { operations } from "../../src/policy/operations";
import { activate, addProgram, endProgram } from "../../src/policy/owner.main";
import { audience, digest, kind, Programs } from "../../src/policy/programs";
import { ordered, questionIn, room, textOf } from "../../src/policy/question";
import { worst } from "../../src/policy/questions.service";
import type { Standing } from "../../src/policy/records";
import { Rules } from "../../src/policy/rules";
import { Bill, Full, shares, Turns, type Shares } from "../../src/policy/turns";
import { fixture, sink } from "../fixtures";
const text = (value: unknown) =>
  canonical(value, { depth: 60, bytes: 4 * 1024 * 1024, values: 1e6 });
const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { x: publicKey.export({ format: "jwk" }).x!, key: privateKey };
};
// A list of programs with one line, or without any.
const list = (row?: object) =>
  ({
    connect: async () => ({
      query: async (sql: string) =>
        sql === "COMMIT"
          ? { command: "COMMIT" }
          : { rows: row && sql.includes("policy.programs") ? [row] : [] },
      release() {},
    }),
  }) as unknown as Pool;
const retry = { retries: 0 } as unknown as ConstructorParameters<typeof Programs>[1];
const suffix = () => external("evt").slice(3);
const question = {
  schema_version: "1.0",
  question_id: "qst" + suffix(),
  ask: "now",
  action: "run.create",
  tenant_id: external("tnt"),
  project_id: external("prj"),
  principal_id: external("usr"),
  resource: { type: "workspace", id: "wsp" + suffix() },
  request_hash: "sha256:" + "0".repeat(64),
  starts: "program",
  run_id: "run" + suffix(),
  attempt_id: "att" + suffix(),
  asked_id: external("ask"),
};
interface Token {
  readonly claims?: Readonly<Record<string, unknown>>;
  readonly header?: Readonly<Record<string, string>>;
}
const id = external("svc");
const at = Date.UTC(2027, 0, 2, 3, 4, 5);
function token(key: KeyObject, body: string, { claims = {}, header = {} }: Token = {}) {
  const all = { iss: id, aud: audience, iat: at / 1000, body: digest(body), ...claims };
  return new SignJWT(
    Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as typeof all,
  )
    .setProtectedHeader({ alg: "EdDSA", typ: kind, ...header })
    .sign(key);
}
const request = (authorization: string | undefined, rawBody?: string) =>
  ({
    headers: authorization === undefined ? {} : { authorization },
    ...(rawBody === undefined ? {} : { rawBody: Buffer.from(rawBody) }),
  }) as unknown as FastifyRequest;

test("a program signs exactly the text that it sends", async () => {
  const own = pair(),
    other = pair(),
    body = text(question);
  const programs = new Programs(list({ public_key: own.x }), retry, () => at);
  const asks = async (bearer: string, sent: string | undefined = body) =>
    programs.authenticate(request("Bearer " + bearer, sent));
  assert.deepEqual(await asks(await token(own.key, body)), {
    type: "service",
    id,
    client: id,
    via: "bearer",
  });
  assert.equal(await programs.authenticate(request(undefined, body)), undefined);
  // A minute, and five seconds for clocks that differ.
  for (const seconds of [-64, 4])
    assert.ok(await asks(await token(own.key, body, { claims: { iat: at / 1000 + seconds } })));
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = encode({ iss: id, aud: audience, iat: at / 1000, body: digest(body) });
  const shared = encode({ alg: "HS256", typ: kind }) + "." + claims;
  const refused: Readonly<Record<string, string>> = {
    "another key": await token(other.key, body),
    "another text": await token(own.key, body + " "),
    "no text at all": await token(own.key, body, { claims: { body: undefined } }),
    "a list instead of a text": await token(own.key, body, { claims: { body: [digest(body)] } }),
    "for somebody else": await token(own.key, body, { claims: { aud: "forge-api" } }),
    "for nobody": await token(own.key, body, { claims: { aud: undefined } }),
    "another name for the way of signing": await token(own.key, body, {
      header: { alg: "Ed25519" },
    }),
    "another kind of token": await token(own.key, body, { header: { typ: "JWT" } }),
    "too old": await token(own.key, body, { claims: { iat: at / 1000 - 67 } }),
    "from the future": await token(own.key, body, { claims: { iat: at / 1000 + 7 } }),
    "without a time": await token(own.key, body, { claims: { iat: undefined } }),
    "already over": await token(own.key, body, { claims: { exp: at / 1000 - 10 } }),
    "no program": await token(own.key, body, { claims: { iss: "forge-web" } }),
    "without a signature": encode({ alg: "none", typ: kind }) + "." + claims + ".",
    "signed with the public key":
      shared + "." + createHmac("sha256", own.x).update(shared).digest("base64url"),
    "too long": await token(own.key, body, { claims: { more: "a".repeat(2048) } }),
  };
  const same = { code: "auth.unauthenticated" };
  for (const [why, bearer] of Object.entries(refused))
    await assert.rejects(asks(bearer), same, why);
  // Only a JSON body arrives with its text. Any other kind gets the answer that all our APIs give to it.
  await assert.rejects(programs.authenticate(request("Bearer " + (await token(own.key, body)))), {
    code: "request.unsupported_media_type",
  });
  await assert.rejects(programs.authenticate(request("Basic YTpi", body)), same);
  // Who is not in the list, or has ended, gets the same answer.
  const nobody = new Programs(list(), retry, () => at);
  await assert.rejects(
    nobody.authenticate(request("Bearer " + (await token(own.key, body)), body)),
    same,
  );
});

test("a question is taken only in its one spelling", () => {
  const good = text(question),
    invalid = {
      schema_version: "1.0",
      question_id: question.question_id,
      outcome: "refused",
      code: "question_invalid",
    };
  const read = (sent: string) => questionIn(sent, JSON.parse(sent));
  assert.deepEqual(read(good), { question, hash: digest(good) });
  const twice = good.replace('"ask":"now"', '"ask":"may_this_be","ask":"now"');
  assert.notEqual(twice, good);
  for (const sent of [
    // The JSON reader keeps the last of two, another reader may keep the first.
    twice,
    " " + good,
    good + "\n",
    JSON.stringify(question, null, 1),
    JSON.stringify(Object.fromEntries(Object.entries(question).reverse())),
    good.replace("run.create", "run\\u002ecreate"),
    text({ ...question, more: 1 }),
    text({ ...question, action: "tool.invoke" }),
    text({ ...question, ask: "may_this_be" }),
    text({ ...question, content: {} }),
  ])
    assert.deepEqual(read(sent), invalid, sent.slice(0, 80));
  // Bytes that are no UTF-8, and a mark for the order of the bytes. Others could read another text out of them.
  const bytes = Buffer.from(text({ ...question, ask: "may_this_be", content: { a: "?" } })),
    value = (sent: Buffer) => questionIn(textOf(sent), JSON.parse(sent.toString("utf8")));
  assert.ok("question" in value(bytes));
  const mark = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]);
  assert.deepEqual(questionIn(textOf(mark), JSON.parse(bytes.toString("utf8"))), invalid);
  bytes[bytes.indexOf("?")] = 0xff;
  assert.deepEqual(value(bytes), invalid);
  // More than a question can hold is refused as well, and not looked through to its end.
  let deep: unknown = 1;
  for (let i = 0; i < 40; i++) deep = [deep];
  assert.deepEqual(read(text({ ...question, ask: "may_this_be", content: deep })), invalid);
  // What does not even say which question it is gets no answer to one.
  for (const sent of ["null", "[]", "1", '"a"', "{}", text({ ...question, question_id: "qst_1" })])
    assert.throws(() => read(sent), { code: "request.validation_failed" }, sent.slice(0, 80));
  assert.deepEqual(room, { depth: 34, bytes: 512 * 1024, values: 40_000 });
  assert.equal(
    JSON.stringify(
      ordered({ outcome: "refused", question_id: "a", code: "not_found", schema_version: "1.0" }),
    ),
    '{"code":"not_found","outcome":"refused","question_id":"a","schema_version":"1.0"}',
  );
});

test("a time is written in one way", () => {
  for (const [ms, said] of [
    [0, "2027-01-02T03:04:05Z"],
    [120, "2027-01-02T03:04:05.12Z"],
    [7, "2027-01-02T03:04:05.007Z"],
    // The zeros of the seconds stay.
    [-5000, "2027-01-02T03:04:00Z"],
    [-4900, "2027-01-02T03:04:00.1Z"],
  ] as const)
    assert.equal(time(new Date(at + ms)), said);
});

test("the strictest state counts, and one that nobody knows is no better", () => {
  for (const [all, counts] of [
    [["active"], "active"],
    [["active", "active"], "active"],
    [["active", "suspended"], "suspended"],
    [["suspended", "active"], "suspended"],
    [["pending_deletion", "active", "suspended"], "pending_deletion"],
    [["active", "frozen"], "pending_deletion"],
    [[], "pending_deletion"],
  ] as const)
    assert.equal(worst(all as readonly Standing[]), counts, all.join());
});

// Places, lines and shares with a clock that the test moves.
function turns(of: Partial<Shares> = {}) {
  let now = at;
  const all = new Turns({ ...shares(5, 1000), ...of }, () => now);
  return { all, later: (ms: number) => void (now += ms) };
}
// The order in which places are given.
async function order(all: Turns, names: readonly string[]) {
  const got: string[] = [],
    leave: (() => void)[] = [];
  const asked = names.map((name) =>
    all.take(name).then((done) => {
      got.push(name);
      leave.push(done);
    }),
  );
  await delay(5);
  return { got, leave, asked };
}
test("organizations take turns, and none has all places", async () => {
  // Five connections are four places, two of them for one organization.
  const { all } = turns();
  const { got, leave, asked } = await order(all, ["a", "a", "a", "a", "a", "b", "b", "c", "c"]);
  assert.deepEqual(got, ["a", "a", "b", "b"]);
  // The first one has waited longest. After that it goes to the end, although more of it are waiting.
  for (const expected of ["a", "c"]) {
    const before = got.length;
    leave.shift()!();
    await delay(5);
    assert.deepEqual(got.slice(before), [expected]);
  }
  while (leave.length) {
    leave.shift()!();
    await delay(1);
  }
  await Promise.all(asked);
  assert.equal(got.length, 9);
});
test("a line has an end, and so has the patience of whoever stands in it", async () => {
  const { all } = turns({ places: 1, waiting: 2, patience: 30 });
  const first = await all.take("a");
  const waiting = [all.take("a"), all.take("a")].map((p) => p.then(String, (e: unknown) => e));
  // Whoever finds the line full does not stand in it first.
  const full = all.take("a").then(String, (e: unknown) => e);
  assert.ok((await Promise.race([full, delay(10)])) instanceof Full);
  // Another organization has a line of its own.
  const other = all.take("b").then(
    (done) => done,
    (e: unknown) => e,
  );
  assert.ok((await Promise.all(waiting)).every((e) => e instanceof Full));
  assert.ok((await other) instanceof Full);
  // Giving a place back twice does not make two of it.
  first();
  first();
  const second = await all.take("a");
  await assert.rejects(all.take("a"), Full);
  // That one is held back by its own share already. Another organization would get the second place.
  await assert.rejects(all.take("b"), Full);
  second();
  (await all.take("b"))();
});
test("whoever has used up a share waits, and nobody else does", async () => {
  const { all, later } = turns({ organization: 100, person: 60, everybody: 1000 });
  all.charge(61, "a", "ama");
  all.check("a");
  assert.throws(() => all.check("a", "ama"), Full);
  // The same person in another organization is still the same person.
  assert.throws(() => all.check("b", "ama"), Full);
  all.check("a", "kofi");
  all.charge(40, "a", "kofi");
  assert.throws(() => all.check("a"), Full);
  await assert.rejects(all.take("a"), Full);
  (await all.take("b"))();
  later(60_000);
  all.check("a", "ama");
  // Many organizations and persons together have a share as well, and so has what is no question at all.
  for (let i = 0; i < 20; i++) all.charge(45, "o" + i, "p" + i);
  all.check("new", "somebody");
  all.charge(101);
  assert.throws(() => all.check("new", "somebody"), Full);
  later(60_000);
  all.check("new", "somebody");
  const bill = new Bill();
  assert.throws(() =>
    bill.time(() => {
      const until = performance.now() + 5;
      while (performance.now() < until);
      throw Error("also counts");
    }),
  );
  assert.ok(bill.milliseconds >= 5);
});

test("reading rules counts for whoever has them, and wrong ones judge nothing", async () => {
  const theirs = {
    schema_version: "1.0",
    bundle_id: "theirs",
    version: 1,
    scope: "tenant",
    tenant_id: question.tenant_id,
    rules: Array.from({ length: 300 }, (_, i) => ({
      id: "rule_" + i,
      reason: "Never applies.",
      effect: "deny",
      when: { modes: ["ask"], resource_ids: ["wsp" + suffix(), "wsp" + suffix()] },
    })),
  };
  const row = (value: object, platform: boolean) => ({
    platform,
    hash: loadBundle(value).hash,
    bundle: text(value),
  });
  const [ours, own] = [row(reviewed, true), row(theirs, false)];
  // The database leaves out the text of what the process knows already.
  const asked: string[][] = [];
  const active = (rules: Rules, bill: Bill, ...rows: (typeof ours)[]) =>
    rules.active(
      {
        query: async (_: string, [known]: [string[]]) => {
          asked.push(known);
          return { rows: rows.map((r) => (known.includes(r.hash) ? { ...r, bundle: null } : r)) };
        },
      } as unknown as PoolClient,
      bill,
    );
  const rules = new Rules(),
    [first, second] = [new Bill(), new Bill()];
  const found = await active(rules, first, own, ours);
  assert.equal(found.platform.bundle.bundle_id, reviewed.bundle_id);
  assert.equal(found.tenant?.bundle.bundle_id, "theirs");
  assert.ok(first.milliseconds > 0);
  // Read once for each version, and counted once.
  await active(rules, second, own, ours);
  assert.equal(second.milliseconds, 0);
  assert.deepEqual(asked, [[], [ours.hash, own.hash]]);
  // Without rules of the platform there is no answer, whatever an organization has.
  await assert.rejects(active(new Rules(), new Bill(), own), { code: "service.unavailable" });
  for (const wrong of [
    [{ ...ours, hash: own.hash }],
    [{ ...own, platform: true }],
    [ours, { ...ours, platform: false }],
  ])
    await assert.rejects(active(new Rules(), new Bill(), ...wrong), /not what they were/);
});

test("only what a program sends to this process is read as it was sent", () => {
  const all: readonly Operation[] = [...customers, ...delegatedOperations, ...staff, ...operations];
  assert.ok(all.length > 100);
  // Whoever adds one here reads its text without the checks that every other body goes through.
  assert.deepEqual(
    all.filter((o) => o.raw).map((o) => o.id),
    ["askAboutStep", "askHowRequestStands", "sayAttemptIsOver"],
  );
  // They take half of what the others take, and theirs is what it was.
  assert.equal(judging(fixture).body, 512 * 1024);
  assert.equal(configuration(fixture).body, 1024 * 1024);
  assert.equal(administration(fixture).body, 1024 * 1024);
});

test("every step of the runtime has somebody who can ask for it", () => {
  const known = Object.entries(table.actions).filter(([, a]) => a.runtime !== null);
  assert.deepEqual(Object.keys(askers.actions).sort(), known.map(([name]) => name).sort());
});

test("what a question says never stands in a log line, whatever becomes of it", async (t) => {
  const lines: string[] = [];
  const app = await createPolicy(judging(fixture), { log: sink((line) => void lines.push(line)) });
  t.after(() => app.close());
  const mark = "mark-" + randomBytes(12).toString("hex");
  const own = pair();
  const ask = async (payload: string, headers: Record<string, string> = {}) => {
    const {
      statusCode,
      json,
      headers: got,
    } = await app.inject({
      method: "POST",
      url: "/policy/v1/questions",
      headers: { "content-type": "application/json", ...headers },
      payload,
    });
    return { statusCode, code: json().code as string, type: got["content-type"], body: json() };
  };
  const body = text({ ...question, ask: "may_this_be", content: { a: mark } }),
    bearer = { authorization: "Bearer " + (await token(own.key, body)) };
  const found = [
    await ask(body),
    await ask(body, { authorization: mark }),
    // No database, so nobody can say which program this is. That is no answer to the question.
    await ask(body, bearer),
    await ask(body.slice(1), bearer),
    await ask(text({ ...question, content: mark.repeat(20_000) }), bearer),
  ];
  assert.deepEqual(
    found.map(({ statusCode, code }) => [statusCode, code]),
    [
      [401, "auth.unauthenticated"],
      [401, "auth.unauthenticated"],
      [502, "dependency.unavailable"],
      [400, "request.malformed"],
      [413, "request.too_large"],
    ],
  );
  await delay(20);
  assert.ok(lines.length >= found.length);
  for (const line of [...lines, ...found.map((f) => JSON.stringify(f.body))])
    assert.ok(!line.includes(mark) && !line.includes(bearer.authorization), line.slice(0, 200));
});

test("nothing can be written as evidence until the owner has decided what that means", async () => {
  assert.equal(await undecided.writable(), false);
});

test("the process does not start without its two secrets, and never with a test sign-in", () => {
  const start = (file: string, env: NodeJS.ProcessEnv) => {
    const { status, stderr } = spawnSync(process.execPath, ["coverage/src/" + file], {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
      timeout: 20_000,
    });
    return { status, stderr };
  };
  const { TEST_AUTH: _, PG_POLICY_PASSWORD: password, ...without } = fixture;
  const missing = start("policy/main.js", without);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /PG_POLICY_PASSWORD/);
  assert.match(missing.stderr, /docs\/setup\//);
  // It needs this one to seal what an approver is shown. The customer API needs it to open that.
  const { APPROVAL_SECRET: sealing, ...unsealed } = { ...without, PG_POLICY_PASSWORD: password };
  for (const file of ["policy/main.js", "main.js"]) {
    const { status, stderr } = start(file, unsealed);
    assert.equal(status, 1, file);
    assert.match(stderr, /APPROVAL_SECRET/);
    assert.match(stderr, /pnpm setup:dev/);
    assert.ok(!stderr.includes(password) && !stderr.includes(sealing), file);
  }
  const synthetic = start("policy/main.js", { ...fixture });
  assert.equal(synthetic.status, 1);
  assert.match(synthetic.stderr, /TEST_AUTH/);
  assert.ok(!(missing.stderr + synthetic.stderr).includes(password));
});

test("the list of programs takes only what a program can be", async () => {
  const none = {} as Pool,
    { x: key } = pair();
  const good = { name: "broker", key, actions: ["run.create"] };
  for (const [change, why] of [
    [{ actions: [] }, /--actions names some of run\.create, /],
    [{ actions: ["tool.invoke"] }, /--actions/],
    [{ actions: ["run.create", "__proto__"] }, /--actions/],
    [{ name: "Broker" }, /small letters/],
    [{ key: key.slice(1) }, /--key/],
    [{ key: "!" + key.slice(1) }, /--key/],
  ] as const)
    await assert.rejects(addProgram(none, { ...good, ...change }), why);
  await assert.rejects(endProgram(none, "broker"), /svc_/);
  await assert.rejects(activate(none, {}), /./);
});
