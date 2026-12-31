// Requests to agree to a step, without a database: when one still covers its step, what the two other messages
// of a program have to look like, what surely is a secret, and when nothing is shown to an approver.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import type { Question } from "@agentforge/contracts/policy/v1";
import {
  actions,
  binding,
  canonical,
  contentHash,
  prepare,
  shown,
  type Call,
  type Json,
} from "@agentforge/policy-engine";
import { standings, type Approval } from "../../src/authz/access";
import { Vault } from "../../src/common/crypto";
import { external, internal } from "../../src/common/ids";
import { utc } from "../../src/common/time";
import { contentsOf, documentOf } from "../../src/modules/approvals/request";
import { endingIn, lookIn } from "../../src/policy/question";
import {
  covers,
  endable,
  opening,
  termsOf,
  whyOver,
  type Request,
} from "../../src/policy/requests";
import { hasSecret } from "../../src/policy/secrets";
import { Pace } from "../../src/policy/turns";
const text = (value: unknown) => canonical(value, { depth: 60, bytes: 1024 * 1024, values: 1e5 });
const suffix = () => external("evt").slice(3);
const opened = new Date(Date.UTC(2027, 0, 2, 3, 4, 5)),
  ends = new Date(opened.getTime() + 300_000);
const content = { command: { argv: ["make", "deploy"] } };
const question = {
  schema_version: "1.0",
  question_id: "qst" + suffix(),
  ask: "may_this_be",
  action: "run.create",
  tenant_id: external("tnt"),
  project_id: external("prj"),
  principal_id: external("usr"),
  resource: { type: "workspace", id: "wsp" + suffix() },
  request_hash: contentHash(actions["run.create"].hash_tag!, text(content)),
  starts: "program",
  run_id: "run" + suffix(),
  attempt_id: "att" + suffix(),
  content,
} as unknown as Question;
function callOf(q: Question): Call {
  const call = prepare({
    action: q.action,
    request_hash: q.request_hash,
    starts: "program",
    tenant: { id: q.tenant_id, state: "active", kind: "managed" },
    project_id: q.project_id,
    subject: { type: "user", principal_id: q.principal_id },
    mode: "agent",
    resources: [{ ...q.resource, tenant_id: q.tenant_id }],
    environment: "none",
    run: { run_id: q.run_id!, attempt_id: q.attempt_id! },
    budget: "not_tracked",
  });
  if ("refused" in call) throw Error(call.refused);
  return call;
}
const call = callOf(question);
const terms = {
  call_hash: binding(call).hash,
  approver_role: ["org_owner", "project_admin"],
  approver_count: 1,
  require_mfa_fresh: false,
  seconds: 300,
};
const seen = shown(call, content, [{ code: "staging", reason: "Somebody else has to look." }]);
const made = opening(question, external("pdc"), terms, seen, opened, ends, utc);
// The row as the customer API reads it.
const row: Approval = {
  id: internal("apr", made.request.approval_id)!,
  tenant_id: internal("tnt", question.tenant_id)!,
  project_id: internal("prj", question.project_id!)!,
  action: question.action,
  run_id: question.run_id!,
  attempt_id: question.attempt_id!,
  call_hash: made.request.call_hash,
  shown_hash: made.request.shown_hash,
  request: made.text,
  hash: made.hash,
  asked_by: [internal("usr", question.principal_id)!],
  approver_role: terms.approver_role,
  approver_count: 1,
  require_mfa_fresh: false,
  opened_at: opened,
  expires_at: ends,
  status: "open",
};

test("a request says exactly what its columns say, or nobody sees it", () => {
  assert.deepEqual(documentOf(row), made.request);
  const other = external("usr");
  const changes: Readonly<Record<string, Partial<Approval>>> = {
    "another request": { id: internal("apr", external("apr"))! },
    "another organization": { tenant_id: internal("tnt", external("tnt"))! },
    "another project": { project_id: null },
    "another call": { call_hash: made.request.shown_hash },
    "another content": { shown_hash: made.request.call_hash },
    "somebody else asked": { asked_by: [internal("usr", other)!] },
    "somebody else asked as well": { asked_by: [...row.asked_by, internal("usr", other)!] },
    "nobody asked": { asked_by: [] },
    "another role": { approver_role: ["org_owner"] },
    "more people": { approver_count: 2 },
    "a second factor": { require_mfa_fresh: true },
    "a later end": { expires_at: new Date(ends.getTime() + 1) },
    "an earlier beginning": { opened_at: new Date(opened.getTime() - 1) },
    "another fingerprint": { hash: made.request.call_hash },
    "another text": { request: made.text.replace(question.principal_id, other) },
    "another spelling": { request: " " + made.text },
    "no text": { request: "" },
  };
  for (const [what, change] of Object.entries(changes))
    assert.equal(documentOf({ ...row, ...change }), undefined, what);
});

test("what an approver is shown is what the request names", () => {
  const vault = new Vault([randomBytes(32).toString("base64url")]),
    id = made.request.approval_id;
  const sealed = vault.seal("approval", id, seen.shown);
  assert.deepEqual(contentsOf(vault, row, sealed), seen.shown);
  const another = { ...seen.shown, content: { command: { argv: ["make", "clean"] } } };
  const changed = Buffer.from(sealed);
  changed[changed.length - 1]! ^= 1;
  const wrong: Readonly<Record<string, [Vault, Approval, Buffer]>> = {
    "another secret": [new Vault([randomBytes(32).toString("base64url")]), row, sealed],
    "sealed for another request": [vault, row, vault.seal("approval", external("apr"), seen.shown)],
    "sealed for something else": [vault, row, vault.seal("mail", id, seen.shown)],
    "one bit": [vault, row, changed],
    nothing: [vault, row, Buffer.alloc(0)],
    "another content": [vault, row, vault.seal("approval", id, another)],
    "another call": [vault, { ...row, call_hash: row.shown_hash }, sealed],
  };
  for (const [what, args] of Object.entries(wrong))
    assert.equal(contentsOf(...args), undefined, what);
});

test("a request covers its step only while nothing about it has changed", () => {
  const { id, call_hash, shown_hash, approver_role, approver_count, require_mfa_fresh } = row;
  const terms_of = { call_hash, approver_role, approver_count, require_mfa_fresh, seconds: 300 };
  const r: Request = {
    ...{ id, call_hash, shown_hash, approver_role, approver_count, require_mfa_fresh },
    state: "open",
    opened_at: opened,
    expires_at: ends,
  };
  assert.ok(covers(r, terms_of));
  assert.ok(covers(r, terms_of, shown_hash));
  // The rule may give more time now. The end of this request stays where it is.
  assert.ok(covers(r, { ...terms_of, seconds: 900 }));
  for (const [what, change] of Object.entries({
    "another call": { call_hash: shown_hash },
    "a role more": { approver_role: [...approver_role, "security_admin"] },
    "a role less": { approver_role: ["org_owner"] },
    "more people": { approver_count: 2 },
    "a second factor": { require_mfa_fresh: true },
    "less time": { seconds: 299 },
  }))
    assert.ok(!covers(r, { ...terms_of, ...change }), what);
  assert.ok(!covers(r, terms_of, call_hash), "another content");
});

test("only a request that is open or agreed is not over", () => {
  assert.deepEqual(
    standings.filter((s) => whyOver(s) === undefined),
    ["open", "agreed"],
  );
  assert.deepEqual(
    standings.flatMap((s) => whyOver(s) ?? []),
    [
      "approval_refused",
      "approval_withdrawn",
      "approval_ended",
      "approval_withdrawn",
      "approval_outdated",
      "approval_used",
    ],
  );
  assert.deepEqual(Object.keys(actions).filter(endable), ["run.create", "run.resume"]);
});

test("somebody has to agree only if the rules say who, how many and for how long", () => {
  const all = {
    approver_role: ["org_owner"],
    approver_count: 1,
    approval_valid_seconds: 900,
  };
  const of = (obligations: object) =>
    termsOf(call, { obligations } as unknown as Parameters<typeof termsOf>[1]);
  assert.deepEqual(of(all), {
    call_hash: binding(call).hash,
    approver_role: ["org_owner"],
    approver_count: 1,
    require_mfa_fresh: false,
    seconds: 900,
  });
  assert.equal(of({ ...all, require_mfa_fresh: true }).require_mfa_fresh, true);
  for (const missing of Object.keys(all))
    assert.throws(() => of({ ...all, [missing]: undefined }), /without its terms/, missing);
  assert.throws(() => of({ ...all, approver_role: [] }), /without its terms/);
  assert.throws(() => of({ ...all, approver_count: 0 }), /without its terms/);
});

test("the two other messages are taken only in their one spelling", () => {
  const ending = {
    schema_version: "1.0",
    tenant_id: question.tenant_id,
    run_id: question.run_id,
    attempt_id: question.attempt_id,
  };
  const look = {
    schema_version: "1.0",
    tenant_id: question.tenant_id,
    approval_id: made.request.approval_id,
  };
  for (const [read, message] of [
    [endingIn, ending],
    [lookIn, look],
  ] as const) {
    const good = text(message),
      parse = (sent: string) => read(sent, JSON.parse(sent));
    assert.deepEqual(parse(good), message);
    const invalid = { code: "request.validation_failed" };
    for (const sent of [
      " " + good,
      good + "\n",
      JSON.stringify(Object.fromEntries(Object.entries(message).reverse())),
      good.replace("tenant_id", "tenant\\u005fid"),
      good.replace('"schema_version":"1.0"', '"schema_version":"1.0","schema_version":"1.0"'),
      text({ ...message, more: 1 }),
      text({ ...message, tenant_id: question.project_id }),
      text({ ...message, schema_version: "1.1" }),
      ...Object.keys(message).map((k) =>
        text(Object.fromEntries(Object.entries(message).filter(([name]) => name !== k))),
      ),
      "null",
      "[]",
    ])
      assert.throws(() => parse(sent), invalid, sent.slice(0, 90));
    // Bytes that are no UTF-8 have no text.
    assert.throws(() => read(undefined, message), invalid);
  }
});

test("the same thing is asked about only so often, and others do not wait for it", () => {
  let now = 1000;
  const pace = new Pace(5000, () => now, 3);
  assert.equal(pace.early("a"), false);
  now += 4999;
  assert.equal(pace.early("a"), true);
  assert.equal(pace.early("b"), false);
  // Whoever asked too early does not wait longer for that.
  now += 1;
  assert.equal(pace.early("a"), false);
  // A clock that was set back lets everybody ask again, so nobody waits for hours.
  now -= 3_600_000;
  assert.equal(pace.early("a"), false);
  assert.equal(pace.early("a"), true);
  // It remembers so many and no more.
  for (const key of ["c", "d", "e"]) assert.equal(pace.early(key), false);
  assert.equal(pace.early("a"), false);
});

test("what surely is a secret is found, wherever it stands", () => {
  const some = (n: number) => "a1B2".repeat(n).slice(0, n);
  // Put together here, so that no text in this repository looks like one.
  const secrets = [
    ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
    ["-----BEGIN RSA", "PRIVATE KEY-----"].join(" "),
    ["-----BEGIN PGP", "PRIVATE KEY BLOCK-----"].join(" "),
    "AKIA" + "A1B2C3D4E5F6G7H8",
    "ASIA" + "A1B2C3D4E5F6G7H8",
    ...["o", "p", "r", "s", "u"].map((kind) => "gh" + kind + "_" + some(36)),
    "github" + "_pat_" + some(40),
    "glpat" + "-" + some(20),
    "sk-" + "ant-" + some(20),
    "sk-" + "proj-" + some(40),
    "sk-" + some(40),
    "AI" + "za" + some(35),
    "xox" + "b-" + some(10),
    "sk" + "_live_" + some(16),
    "rk" + "_live_" + some(16),
    "re" + "_" + some(8) + "_" + some(20),
    "npm" + "_" + some(36),
    ["eyJ" + some(20), "eyJ" + some(40), some(43)].join("."),
  ];
  for (const secret of secrets) {
    const places: Json[] = [
      secret,
      "--token=" + secret,
      { command: { argv: ["curl", "-H", "Authorization: Bearer " + secret] } },
      { command: { env: { TOKEN: secret } } },
      { command: { env: { [secret]: "1" } } },
      [[{ a: [secret] }]],
    ];
    for (const value of places) assert.ok(hasSecret(value), secret.slice(0, 12));
  }
  for (const value of [
    null,
    1,
    true,
    "",
    "make deploy",
    content,
    { NOTE: "the password is hunter2" },
    "sha256:" + "0".repeat(64),
    question.request_hash,
    "risk-" + some(12),
    "AKIA is how a key begins",
    "-----BEGIN PUBLIC KEY-----",
    external("ask"),
  ] as Json[])
    assert.ok(!hasSecret(value), JSON.stringify(value));
  // A long text takes no long time.
  const from = performance.now();
  for (const long of ["eyJ" + "a".repeat(250_000), "eyJ".repeat(80_000), "sk-".repeat(80_000)])
    assert.ok(!hasSecret(long));
  assert.ok(performance.now() - from < 1000);
});
