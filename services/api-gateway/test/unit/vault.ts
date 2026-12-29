// The client of the evidence store: what it signs, what it accepts and how each call ends. The examples of
// the contract say what is right. The program that is asked here is made up (test/fake-vault.mjs).
import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test, { after } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { evidence as settings } from "../../src/config/config";
import { external } from "../../src/common/ids";
import { judge, type Answer } from "../../src/vault/answer";
import { EvidenceVault, own, type Outcome } from "../../src/vault/client";
import { exitOf, isRequest } from "../../src/vault/contract";
import {
  canonical,
  digest,
  framed,
  NotADocument,
  read,
  scopeDigest,
  type Json,
} from "../../src/vault/document";
import { openKey, raw, signer } from "../../src/vault/keys";
import { Places } from "../../src/vault/places";
import { run } from "../../src/vault/program";
import { signed, utc, type Question } from "../../src/vault/request";
import { caseScope } from "../../src/vault/scope";
import { stateOf } from "../../src/vault/state";
import { Watch } from "../../src/vault/watch";
import { fixture, sink } from "../fixtures";
import { fakeVault, type Behaviour, type FakeVault } from "../vault";
const fixtures = "../../packages/contracts/fixtures/";
const load = <T = Json>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const each = <T>(folder: string, ending = ".json") =>
  readdirSync(fixtures + folder)
    .filter((name) => name.endsWith(ending))
    .map((name) => [basename(name, ending), load<T>(fixtures + folder + "/" + name)] as const);
const bytes = (text: string) => Buffer.from(text);
const line = (value: unknown) => bytes(canonical(value as Json) + "\n");
const { error_codes: codes } = load<{ error_codes: Record<string, { exit_code: number }> }>(
  "../../packages/contracts/schemas/evidence-access/error-codes.json",
);
const { operations } = load<{ operations: object }>(
  "../../packages/contracts/schemas/evidence-access/operations.json",
);
const nothing = mkdtempSync(join(tmpdir(), "vault-keys-"));
const vaults: FakeVault[] = [];
const fake = () => {
  const made = fakeVault();
  vaults.push(made);
  return made;
};
after(() => {
  for (const v of vaults) v.end();
  rmSync(nothing, { recursive: true, force: true });
});

test("a document has one spelling, and a digest that says of what", () => {
  const folder = fixtures + "evidence/canonical/";
  const names = readdirSync(folder)
    .filter((name) => name.endsWith(".input.json"))
    .map((name) => basename(name, ".input.json"));
  assert.ok(names.length >= 15);
  for (const name of names) {
    const value = read(readFileSync(folder + name + ".input.json"));
    assert.equal(canonical(value), readFileSync(folder + name + ".canonical", "utf8"), name);
    const { hashes } = load<{ hashes: { tag: string; hash: string }[] }>(
      folder + name + ".hashes.json",
    );
    for (const { tag, hash } of hashes) assert.equal(digest(tag, value), hash, name);
  }
  // Moving a letter from the tag into the text gives other bytes.
  assert.notDeepEqual(framed("ab", "c"), framed("a", "bc"));
});

test("what two readers could understand differently is not a document", () => {
  interface Bad {
    readonly input_base64url?: string;
    readonly input_repeat?: {
      readonly prefix: string;
      readonly unit: string;
      readonly count: number;
      readonly suffix: string;
    };
  }
  const bad = each<Bad>("evidence/negative");
  assert.ok(bad.length >= 22);
  for (const [name, { input_base64url: encoded, input_repeat: long }] of bad) {
    const input = long
      ? bytes(long.prefix + long.unit.repeat(long.count) + long.suffix)
      : Buffer.from(encoded!, "base64url");
    assert.throws(() => read(input), NotADocument, name);
  }
  for (const text of ["", " ", "nul", "[1]x", '{"a"}', '"', '"\\', "[", "-", '{"a":1,"a":2}'])
    assert.throws(() => read(bytes(text)), NotADocument, text);
  // One name may be used again in another object, and also as a value.
  const twice = '{"a":{"a":"a"},"b":["a",{"a":1},"a"]}';
  assert.equal(canonical(read(bytes(twice))), twice);
  for (const value of [1.5, 2 ** 53, NaN, "\ud800", "x".repeat(65537)])
    assert.throws(() => canonical([value]), NotADocument);
  let deep: Json = 0;
  for (let i = 0; i < 33; i++) deep = [deep];
  assert.throws(() => canonical(deep), NotADocument);
  assert.throws(() => canonical({ a: undefined } as never), NotADocument);
});

// The keys of the examples are made from their labels, so everybody can make them.
const example = (label: string) => {
  const seed = createHash("sha256")
    .update("agentforge/evidence/test-key/v1/" + label)
    .digest();
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" });
};
interface Vector {
  readonly signing_key_label: string;
  readonly canonical_request: string;
  readonly document: Json;
}
type Wire = Question & {
  readonly service_id: string;
  readonly audience: string;
  readonly nonce: string;
  readonly issued_at_utc: string;
};
function asked(text: string) {
  const { audience, service_id, nonce, issued_at_utc, ...rest } = read(
    bytes(text),
  ) as unknown as Wire;
  const known = [
    ...["operation", "tenant_id", "case_id", "scope_version", "scope_digest", "principal"],
    ...["decision", "purpose", "reason", "correlation_id", "access_id", "idempotency_key"],
    ...["attempt", "query"],
  ];
  const question = Object.fromEntries(
    Object.entries(rest).filter(([name]) => known.includes(name)),
  ) as unknown as Question;
  return { audience, service_id, nonce, issued_at_utc, question };
}
test("a request is, byte for byte, the one that the contract gives as an example", () => {
  const vectors = each<Vector>("evidence-access/access-request/valid");
  assert.ok(vectors.length >= 12);
  for (const [name, v] of vectors) {
    const { audience, service_id, nonce, issued_at_utc, question } = asked(v.canonical_request);
    const made = signed(
      audience,
      signer(service_id, example(v.signing_key_label)),
      question,
      Date.parse(issued_at_utc),
      Buffer.from(nonce, "base64url"),
    );
    assert.equal(made.toString(), canonical(v.document), name);
  }
});

const someone = {
  type: "user",
  id: external("usr"),
  session_ref: "s".repeat(43),
  client_id: "forge-web",
  auth_time_utc: "2026-03-01T11:30:00Z",
  mfa: { fresh: true, method_class: "otp" },
} as const;
const source = "synthetic-collector-0001";
const terms = {
  revision: 1,
  status: "open",
  purpose: "incident_investigation",
  source_ids: [source],
  ingested_from: null,
  ingested_until: null,
  evidence_ranges: null,
} as const;
const everything = {
  limit: 50,
  cursor: null,
  source_ids: null,
  event_types: null,
  ingest_from_utc: null,
  ingest_until_utc: null,
};
function question(changes: Partial<Question> = {}): Question {
  const { tenant_id = external("tnt"), case_id = external("case") } = changes,
    access_id = external("acc");
  return {
    operation: "evidence.list",
    tenant_id,
    case_id,
    scope_version: "1",
    scope_digest: scopeDigest(caseScope(tenant_id, case_id, terms)),
    principal: someone,
    decision: {
      decision_id: external("pdc"),
      policy_version: "authz-2026.3",
      approval_id: null,
    },
    purpose: terms.purpose,
    reason: null,
    correlation_id: external("req"),
    access_id,
    idempotency_key: access_id,
    attempt: 1,
    query: everything,
    ...changes,
  };
}
const mine = signer(external("svc"), generateKeyPairSync("ed25519").privateKey);

test("a request is worth something for ten seconds, once, and never leaves in another shape", () => {
  const q = question(),
    at = Date.parse("2026-03-01T12:00:00.250Z");
  const one = JSON.parse(signed("vault-a", mine, q, at).toString()) as {
    request: Record<string, unknown>;
  };
  assert.equal(one.request.issued_at_utc, "2026-03-01T12:00:00.25Z");
  assert.equal(one.request.expires_at_utc, "2026-03-01T12:00:10.25Z");
  const two = JSON.parse(signed("vault-a", mine, q, at).toString()) as typeof one;
  assert.notEqual(one.request.nonce, two.request.nonce);
  // A service without a session, an address in place of an ID, a member too many, too much of it.
  const wrong: Partial<Question>[] = [
    { principal: { ...someone, id: "ama@example.test" } },
    { principal: { ...someone, session_ref: "short" } },
    { purpose: "Because I say so" },
    { query: { ...everything, everything: true } },
    { query: { ...everything, limit: 100000 } },
    { operation: "evidence.get" },
    { attempt: 0 },
    { more: 1 } as never,
  ];
  for (const w of wrong) assert.throws(() => signed("vault-a", mine, question(w), at), Error);
  const many = Array.from({ length: 4000 }, () => ({
    first_evidence_id: external("evd"),
    last_evidence_id: external("evd"),
  }));
  const wide = caseScope(q.tenant_id, q.case_id, { ...terms, evidence_ranges: many });
  const much = { case_scope: wide, resolution: null };
  assert.throws(() =>
    signed("vault-a", mine, question({ operation: "case_scope.register", query: much }), at),
  );
  assert.equal(isRequest(JSON.parse(signed("vault-a", mine, q, at).toString()) as Json), true);
});

interface Example {
  readonly response: { readonly [member: string]: Json };
}
// The operations whose answer has to be about the scope that was sent.
const names = ["case_scope.register", "case_scope.confirm_sources"];
// The request that an example answers.
const about = ({ response: r }: Example, changes: Partial<Question> = {}) => {
  const registered = (r.result as { registered?: Record<string, string> } | null)?.registered;
  return question({
    // Nobody can have asked for an operation that the contract does not have.
    operation: (Object.hasOwn(operations, String(r.operation))
      ? r.operation
      : "evidence.get") as Question["operation"],
    ...(r.access_id ? { access_id: r.access_id as string, attempt: r.attempt as number } : {}),
    ...(names.includes(String(r.operation)) && registered
      ? { scope_version: registered.scope_version!, scope_digest: registered.scope_digest! }
      : {}),
    query: {},
    ...changes,
  });
};
const answers = (folder: string) => each<Example>("evidence-access/access-response/" + folder);
const code = ({ response: r }: Example) => (r.error as { code: string } | null)?.code;
const why = (a: Answer) => (a.kind === "unusable" ? a.why : a.kind);

test("an answer is used only when every rule of the contract holds", async (t) => {
  await t.test("the good examples", () => {
    const good = answers("valid");
    assert.ok(good.length >= 14);
    for (const [name, e] of good) {
      const said = code(e);
      const a = judge(said ? exitOf(said)! : 0, line(e.response), about(e));
      assert.equal(a.kind, said ? "refused" : "served", name + ": " + why(a));
      assert.equal(a.custody_id, e.response.custody_id, name);
      if (a.kind === "served") assert.deepEqual(a.result, e.response.result, name);
      else assert.deepEqual([a.code, a.known], [said, true]);
    }
  });
  await t.test("the bad examples", () => {
    const bad = answers("invalid");
    assert.ok(bad.length >= 9);
    for (const [name, e] of bad)
      for (const exit of [0, 3])
        assert.equal(judge(exit, line(e.response), about(e)).kind, "unusable", name);
  });
  const good = Object.fromEntries(answers("valid"));
  const one = good["evidence-get"]!,
    list = good["evidence-list"]!,
    scope = good["case-scope-register"]!,
    stale = good["refused-scope-stale"]!,
    stranger = good["refused-not-authenticated"]!;
  const text = canonical(one.response);
  await t.test("one document, one line feed and nothing else", () => {
    const q = about(one);
    for (const [name, output] of Object.entries({
      nothing: "",
      "no line feed": text,
      half: text.slice(0, text.length / 2),
      "half and a line feed": text.slice(0, text.length / 2) + "\n",
      "two of them": text + "\n" + text + "\n",
      "something in front": " " + text + "\n",
      "something behind": text + "\nok\n",
      "a list": "[" + text + "]\n",
      "a name twice": text.replace("{", '{"status":"served",') + "\n",
    }))
      assert.equal(judge(0, bytes(output), q).kind, "unusable", name);
  });
  await t.test("the exit code says the same as the document", () => {
    for (const exit of [1, 2, 3, 4, 5, 9])
      assert.equal(why(judge(exit, line(one.response), about(one))), "exit_code");
    for (const exit of [0, 1, 2, 4, 5])
      assert.equal(why(judge(exit, line(stale.response), about(stale))), "exit_code");
  });
  await t.test("every code of the contract with its own exit code, and no other", () => {
    assert.ok(Object.keys(codes).length >= 20);
    for (const [name, { exit_code }] of Object.entries(codes)) {
      const response = { ...stale.response, error: { code: name, registered_scope_version: null } };
      for (const exit of [0, 1, 2, 3, 4, 5]) {
        const a = judge(exit, line(response), about(stale));
        assert.equal(a.kind, exit === exit_code ? "refused" : "unusable", `${name} with ${exit}`);
      }
    }
  });
  await t.test("a code from a later contract is a refusal and never a success", () => {
    const response = {
      ...stale.response,
      error: { code: "from_the_future", registered_scope_version: null },
    };
    const kinds = [0, 1, 2, 3, 4, 5, 6].map((exit) => {
      const a = judge(exit, line(response), about(stale));
      return a.kind === "refused" ? a.known : a.kind;
    });
    const no = "unusable";
    assert.deepEqual(kinds, [no, no, no, false, false, false, no]);
    // Words that every object has are not codes of the contract either.
    for (const name of ["constructor", "__proto__", "toString"])
      assert.equal(exitOf(name), undefined);
  });
  await t.test("it answers this request", () => {
    for (const other of [
      { access_id: external("acc") },
      { attempt: 2 },
      { operation: "evidence.list" },
    ] as const) {
      assert.equal(why(judge(0, line(one.response), about(one, other))), "another_request");
      assert.equal(why(judge(3, line(stale.response), about(stale, other))), "another_request");
    }
    // Who was not recognized is told nothing about the request, and all of it or none is missing.
    assert.equal(judge(3, line(stranger.response), about(stranger)).kind, "refused");
    const partly = { ...stranger.response, attempt: 1 };
    assert.equal(why(judge(3, line(partly), about(stranger))), "another_request");
  });
  await t.test("no more records than were asked for", () => {
    const { items } = list.response.result as { items: Json[] };
    const with_limit = (limit: number) => about(list, { query: { ...everything, limit } });
    assert.equal(judge(0, line(list.response), with_limit(items.length)).kind, "served");
    const result = { ...(list.response.result as object), items: [...items, ...items] };
    const more = { ...list.response, result } as Json;
    const a = judge(0, line(more), with_limit(items.length));
    assert.equal(why(a), "more_than_asked");
  });
  await t.test("the scope that was sent, unless it was an old one", () => {
    const { registered } = scope.response.result as { registered: Record<string, string> };
    const older = String(BigInt(registered.scope_version!) - 1n),
      newer = String(BigInt(registered.scope_version!) + 1n);
    const with_scope = (changes: Partial<Question>) =>
      why(judge(0, line(scope.response), about(scope, changes)));
    assert.equal(with_scope({}), "served");
    assert.equal(with_scope({ scope_version: older }), "served");
    assert.equal(with_scope({ scope_version: newer }), "another_scope");
    assert.equal(with_scope({ scope_digest: "sha256:" + "0".repeat(64) }), "another_scope");
  });
  await t.test("whose the sources are, for exactly the scope that was sent", () => {
    const sources = good["case-scope-confirm-sources"]!;
    const { registered } = sources.response.result as { registered: Record<string, string> };
    const next = (n: bigint) => String(BigInt(registered.scope_version!) + n);
    const asked = (changes: Partial<Question>) =>
      why(judge(0, line(sources.response), about(sources, changes)));
    assert.equal(asked({}), "served");
    for (const scope_version of [next(-1n), next(1n)])
      assert.equal(asked({ scope_version }), "another_scope");
    assert.equal(asked({ scope_digest: "sha256:" + "0".repeat(64) }), "another_scope");
  });
});

test("what the store says about itself", () => {
  const tenant = external("tnt");
  const at = "2026-03-01T12:00:00.5Z",
    wordless = { tenant_id: tenant, verified_at_utc: at, more: 1 },
    one = { ...wordless, state: "ready" };
  const silent = {
    vault_id: "vault-a",
    time_limit_seconds: 6,
    serves: "reads_and_statements",
    tenants: [one],
  };
  const said = { ...silent, state: "ready" };
  const state = (changes: object = {}) => stateOf(line({ ...said, ...changes }));
  assert.deepEqual(state(), {
    vault: "vault-a",
    limit: 6000,
    listens: true,
    word: "ready",
    verified: new Map([[tenant, Date.parse("2026-03-01T12:00:00.500Z")]]),
    refused: new Set(),
  });
  assert.equal(state({ serves: "reads" })!.listens, false);
  assert.equal(state({ tenants: [{ ...one, verified_at_utc: null }] })!.verified.get(tenant), null);
  // It gives the time of the last verification with every word. Only "ready" makes it count.
  for (const word of ["refusing", "verifying", "resting", "", null, 1]) {
    const { verified, refused } = state({ tenants: [{ ...one, state: word }] })!;
    assert.deepEqual([...verified], [[tenant, null]], String(word));
    assert.deepEqual([...refused], word === "refusing" ? [tenant] : [], String(word));
  }
  const { verified, refused } = state({ tenants: [wordless] })!;
  assert.deepEqual([[...verified], [...refused]], [[[tenant, null]], []]);
  const again = { ...one, verifying_again_since_utc: "2026-03-02T12:00:00Z" };
  assert.equal(state({ tenants: [again] })!.verified.get(tenant), Date.parse(at));
  assert.equal(state({ state: "refusing" })!.word, "refusing");
  assert.equal(stateOf(line(silent))!.word, undefined);
  // It says only this until its first look at itself is over.
  assert.equal(stateOf(bytes('{"state":"verifying"}\n')), undefined);
  for (const wrong of [
    { vault_id: 1 },
    { time_limit_seconds: "6" },
    { tenants: {} },
    { tenants: [1] },
    { tenants: [{ tenant_id: tenant, state: "ready" }] },
    { tenants: [{ ...one, verified_at_utc: "yesterday" }] },
  ])
    assert.equal(state(wrong), undefined, JSON.stringify(wrong));
  for (const text of ["", "ready", "[]\n", "null\n"]) assert.equal(stateOf(bytes(text)), undefined);
});

test("no organization takes the place of another", async () => {
  const places = new Places(2, 1);
  const a = await places.take("a", 0);
  assert.ok(a);
  assert.equal(await places.take("a", 20), undefined);
  const b = await places.take("b", 0);
  assert.ok(b);
  assert.equal(await places.take("c", 20), undefined);
  // The second of a waits for the first one. c can begin as soon as anybody leaves.
  const order: string[] = [];
  const next = (name: string) =>
    places.take(name, 5000).then((leave) => {
      order.push(name);
      return leave!;
    });
  const again = next("a"),
    third = next("c");
  b();
  // Leaving twice frees one place only.
  b();
  (await third)();
  assert.deepEqual(order, ["c"]);
  a();
  (await again)();
  assert.deepEqual(order, ["c", "a"]);
  assert.ok(await places.take("a", 0));
  assert.ok(await places.take("b", 0));
  assert.equal(await places.take("c", 0), undefined);
});

const node = process.execPath;
const script = (text: string, input = "", limit = 10_000) =>
  run(node, ["-e", text], bytes(input), limit);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
// A process that was ended is gone once the system has cleared it away.
async function gone(pids: readonly number[]) {
  for (let i = 0; i < 100 && pids.some(alive); i++) await delay(20);
  return !pids.some(alive);
}
// Programs that cannot be started. Node reports the first two with an event and throws for the others.
function broken() {
  const put = (name: string, content: string | Buffer, mode = 0o700) => {
    writeFileSync(join(nothing, name), content, { mode });
    return join(nothing, name);
  };
  const all: [string, string][] = [
    ["not there", join(nothing, "absent")],
    ["closed", put("closed", "", 0o600)],
    ["a path through a file", join(put("plain", ""), "client")],
    ["an interpreter that cannot be one", put("interpreter", "#!/dev/null/node\n")],
    ["a name that is too long", join(nothing, "x".repeat(300))],
  ];
  // The C library of Linux gives a file that it does not recognize to a shell. That is a start, and the
  // call then ends in one of the other ways.
  if (process.platform === "darwin") all.push(["damaged", put("damaged", Buffer.alloc(512))]);
  return all;
}
test("a program is run once, with nothing of ours in it, and is over when the call is", async (t) => {
  await t.test("what it said and how it ended", async () => {
    const echo = await script("process.stdin.pipe(process.stdout)", "é".repeat(200_000));
    assert.deepEqual([echo.end, echo.exit, echo.overflow], ["exited", 0, false]);
    assert.equal(echo.output.toString(), "é".repeat(200_000));
    const five = await script("process.exit(5)", "x".repeat(200_000));
    assert.deepEqual([five.end, five.exit, five.output.length], ["exited", 5, 0]);
    const killed = await script('process.kill(process.pid,"SIGTERM")');
    assert.deepEqual([killed.end, killed.exit], ["signal", null]);
  });
  await t.test("one that cannot be started is an end like any other", async () => {
    for (const [name, program] of broken()) {
      const { end, exit, duration_ms, output } = await run(program, [], undefined, 1000);
      assert.deepEqual([end, exit, duration_ms, output.length], ["not_started", null, 0, 0], name);
    }
  });
  await t.test("it sees no setting and no folder of this process", async () => {
    const { output } = await script("console.log(JSON.stringify([process.env,process.cwd()]))");
    const [env, cwd] = JSON.parse(output.toString()) as [Record<string, string>, string];
    assert.equal(cwd, "/");
    assert.ok(process.env.PATH);
    // macOS adds one of its own to every process.
    assert.deepEqual(
      Object.keys(env).filter((name) => !name.startsWith("__CF")),
      [],
    );
  });
  const family =
    'const c=require("child_process").spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:["ignore","inherit","ignore"]});process.stdout.write(process.pid+" "+c.pid+"\\n");';
  const pids = (output: Buffer) => output.toString().trim().split(" ").map(Number);
  await t.test("at the limit it ends with everything it started", async () => {
    const r = await script(family + "setTimeout(()=>{},60000)", "", 1500);
    assert.deepEqual([r.end, r.exit], ["our_limit", null]);
    assert.ok(r.duration_ms >= 1490 && r.duration_ms < 9000, String(r.duration_ms));
    assert.equal(pids(r.output).length, 2);
    assert.ok(await gone(pids(r.output)));
  });
  await t.test("something it left behind does not hold the call", async () => {
    const r = await script(family + "process.exitCode=0;c.unref()");
    assert.deepEqual([r.end, r.exit], ["exited", 0]);
    assert.ok(r.duration_ms < 9000, String(r.duration_ms));
    assert.ok(await gone(pids(r.output)));
  });
  await t.test("more than an answer may have is nothing", async () => {
    const r = await script('setInterval(()=>process.stdout.write("x".repeat(65536)),0)');
    assert.deepEqual([r.overflow, r.output.length], [true, 0]);
    assert.ok(r.duration_ms < 9000, String(r.duration_ms));
  });
});

// The whole way, with a program that behaves as the client of the vault does.
const limits = { call: 4000, place: 150 };
function client(v: FakeVault, changes: object = {}, now?: () => number) {
  const lines: string[] = [];
  const vault = new EvidenceVault(
    v.connection,
    sink((l) => lines.push(l)),
    { ...limits, ...changes },
    now,
  );
  return { vault, lines };
}
const envelope = (evidence_id: string, tenant_id: string) => ({
  ...load<{ [member: string]: Json }>(fixtures + "evidence/envelope/valid/process.envelope.json"),
  evidence_id,
  tenant_id,
});
// An organization with a case, one record of evidence and a scope that the vault knows.
function place(v: FakeVault) {
  const tenant_id = external("tnt"),
    case_id = external("case"),
    evidence_id = external("evd");
  const scope = caseScope(tenant_id, case_id, terms) as never as Parameters<
    FakeVault["register"]
  >[0];
  v.register({ ...scope, digest: scopeDigest(scope as never) });
  v.hold(tenant_id, envelope(evidence_id, tenant_id));
  v.verify(tenant_id);
  return { tenant_id, case_id, evidence_id };
}
const ending = (o: Outcome) =>
  o.served ? "served" : `${o.ending} ${o.code} ${o.trace.end} ${o.trace.exit}`;

test("a read is served after its custody record was written", async () => {
  const v = fake();
  v.change({ limit: 3 });
  const { tenant_id, case_id, evidence_id } = place(v),
    { vault, lines } = client(v);
  await vault.look();
  const list = question({ tenant_id, case_id });
  const all = await vault.ask(list);
  assert.ok(all.served, JSON.stringify(all) + lines.join(""));
  const [first, second, ...rest] = v.ledger();
  assert.deepEqual(rest, []);
  assert.deepEqual([first!.phase, second!.phase], ["release_attempted", "release_completed"]);
  assert.equal(all.custody_id, first!.custody_id);
  assert.deepEqual(first!.evidence_ids, [evidence_id]);
  assert.deepEqual(
    [first!.access_id, first!.decision_id, first!.principal.id],
    [list.access_id, list.decision.decision_id, someone.id],
  );
  const get = question({
    ...{ tenant_id, case_id, operation: "evidence.get" },
    query: { evidence_id },
  });
  const found = await vault.ask(get);
  assert.ok(found.served);
  const { item } = found.result as { item: { envelope: { evidence_id: string } } };
  assert.equal(item.envelope.evidence_id, evidence_id);
  // Another one does not exist, and the vault has written that down as well.
  const none = await vault.ask({
    ...get,
    access_id: external("acc"),
    query: { evidence_id: external("evd") },
  });
  assert.equal(ending(none), "refused not_found exited 3");
  assert.equal(none.custody_id, v.ledger().at(-1)!.custody_id);
  assert.equal(v.ledger().at(-1)!.phase, "release_refused");
  // The same document once more would be worth nothing. This service never sends one again.
  assert.equal(v.received().length, 3);
});

test("before anything is asked, the store has to be there, the right one and verified", async () => {
  const v = fake();
  v.change({ limit: 3 });
  const { tenant_id, case_id } = place(v),
    q = question({ tenant_id, case_id });
  const hour = 3600_000;
  const cases: [string, object, string][] = [
    ["nobody there", { absent: true }, own.unreachable],
    ["another one", { vault_id: "vault-test-0002" }, own.unreachable],
    ["one that takes longer than this service waits", { limit: 4 }, own.unreachable],
    ["one that says too little", { status: "nonsense" }, own.unreachable],
    ["one that is still verifying itself", { state: "verifying" }, own.unreachable],
    ["one that refuses everybody", { state: "refusing" }, own.unreachable],
    ["one with a word that nobody knows", { state: "resting" }, own.unreachable],
    ["it refuses this organization", { words: { [tenant_id]: "refusing" } }, own.closed],
    ["it verifies this organization", { words: { [tenant_id]: "verifying" } }, own.stale],
    ["an unknown word for it", { words: { [tenant_id]: "resting" } }, own.stale],
    ["no word for it", { words: { [tenant_id]: null } }, own.stale],
    ["not verified since it was started", { verified: { [tenant_id]: null } }, own.stale],
    ["it does not know the organization", { verified: {} }, own.stale],
    ["verified too long ago", { verified: { [tenant_id]: Date.now() - 27 * hour } }, own.stale],
    ["verified in the future", { verified: { [tenant_id]: Date.now() + hour } }, own.stale],
  ];
  const usual = {
    absent: false,
    vault_id: v.connection.vault,
    limit: 3,
    status: "",
    state: "ready",
    words: {},
    verified: { [tenant_id]: Date.now() },
  };
  for (const [name, change, reason] of cases) {
    v.change({ ...usual, ...change });
    const { vault, lines } = client(v);
    await vault.look();
    assert.equal(ending(await vault.ask(q)), `failed ${reason} not_started null`, name);
    assert.match(lines.at(-1)!, /evidence\.vault_call/);
    await vault.stop();
  }
  assert.deepEqual(v.received(), []);
  // Nobody has asked it yet.
  v.change(usual);
  assert.equal(ending(await client(v).vault.ask(q)), `failed ${own.unreachable} not_started null`);
  // It is served while its last word is fresh, and not after that.
  let clock = Date.now();
  const { vault } = client(v, { stale: 1000, again: 1e9 }, () => clock);
  await vault.look();
  assert.ok(vault.listens);
  assert.ok((await vault.ask(q)).served);
  clock += 1001;
  assert.equal(ending(await vault.ask(q)), `failed ${own.unreachable} not_started null`);
  assert.equal(vault.listens, false);
  assert.equal(v.received().length, 1);
  // One that only reads can be asked, but is told nothing.
  v.change({ serves: "reads" });
  const reads = client(v).vault;
  await reads.look();
  assert.equal(reads.listens, false);
  assert.ok((await reads.ask(question({ tenant_id, case_id }))).served);
});

test("what it says about itself for the staff is numbers and moments", async () => {
  const v = fake();
  v.change({ limit: 3 });
  let clock = Date.now();
  const hour = 3600_000,
    second = Math.floor(clock / 1000) * 1000,
    [one, two] = [external("tnt"), external("tnt")];
  const { vault } = client(v, { stale: 1000 }, () => clock);
  const nothing = { usable: false, listens: false, unverified: null, verified_at: null };
  assert.deepEqual(vault.report(), nothing, "Nobody has looked yet");
  const cases: [string, Record<string, unknown>, object][] = [
    ["it holds nothing", { verified: {} }, { unverified: 0, verified_at: null }],
    [
      "all verified, and the oldest counts",
      { verified: { [one]: second, [two]: second - 25 * hour } },
      { unverified: 0, verified_at: new Date(second - 25 * hour) },
    ],
    [
      "one too long ago",
      { verified: { [one]: second, [two]: second - 27 * hour } },
      { unverified: 1, verified_at: new Date(second - 27 * hour) },
    ],
    [
      "one never since it was started",
      { verified: { [one]: second, [two]: null } },
      { unverified: 1, verified_at: null },
    ],
    ["one in the future", { verified: { [one]: second + hour } }, { unverified: 1 }],
    ["it only reads", { verified: { [one]: second }, serves: "reads" }, { listens: false }],
    ["another one", { vault_id: "vault-test-0002" }, nothing],
  ];
  for (const [name, change, expected] of cases) {
    v.change(change);
    await vault.look();
    const report = vault.report();
    assert.deepEqual({ ...report, ...expected }, report, name);
    assert.ok(!JSON.stringify(report).includes("tnt_"), name);
    assert.deepEqual(Object.keys(report).sort(), Object.keys(nothing).sort(), name);
  }
  // When it stops answering, its last word counts for as long as it is fresh, as it does for a read.
  v.change({ vault_id: v.connection.vault });
  await vault.look();
  v.change({ absent: true });
  await vault.look();
  assert.ok(vault.report().usable);
  clock += 1001;
  await vault.look();
  assert.deepEqual(vault.report(), nothing);
});

test("an organization that the store has closed is not called verified", async () => {
  const v = fake();
  v.change({ limit: 3 });
  const [closed, open] = [place(v), place(v)],
    { vault, lines } = client(v);
  const ask = async (p: typeof closed) =>
    ending(await vault.ask(question({ tenant_id: p.tenant_id, case_id: p.case_id })));
  const errors = () => lines.filter((l) => l.includes("evidence.vault_refuses"));
  await vault.look();
  assert.deepEqual([vault.report().unverified, errors()], [0, []]);
  // It finds something wrong with one organization while it runs, and goes on naming the time at which
  // all was well.
  v.word(closed.tenant_id, "refusing");
  await vault.look();
  const { usable, unverified, verified_at } = vault.report();
  assert.deepEqual([usable, unverified, verified_at], [true, 1, null]);
  assert.equal(await ask(closed), "failed vault_refuses_organization not_started null");
  assert.equal(await ask(open), "served");
  assert.equal(v.received().length, 1);
  // Somebody has to hear of it, but not from this log which organization it is.
  assert.equal(errors().length, 1);
  assert.match(errors()[0]!, /"level":50.*"organizations":1/);
  assert.ok(!lines.join("").includes(closed.tenant_id));
  // A word that this version does not know, or none, is no reason to ask either.
  for (const word of ["resting", null]) {
    v.word(closed.tenant_id, word);
    await vault.look();
    assert.equal(vault.report().unverified, 1, String(word));
    assert.equal(await ask(closed), "failed vault_verification_missing not_started null");
  }
  assert.equal(errors().length, 1);
  // When it says "ready" again, reads go on, and nothing has to be started again. So they do while it
  // verifies everything anew, as it does every day.
  v.word(closed.tenant_id, "ready");
  v.change({ again: { [closed.tenant_id]: Date.now() - 1000 } });
  await vault.look();
  assert.equal(vault.report().unverified, 0);
  assert.equal(await ask(closed), "served");
});

test("a store that serves nobody is not a store that works", async () => {
  const v = fake();
  v.change({ limit: 3 });
  place(v);
  const { vault, lines } = client(v);
  const cases = [
    ["verifying", "it_is_verifying"],
    ["refusing", "it_serves_nobody"],
    ["resting", "it_serves_nobody"],
  ] as const;
  for (const [state, problem] of cases) {
    v.change({ state: "ready" });
    await vault.look();
    assert.deepEqual([vault.report().usable, vault.listens], [true, true]);
    v.change({ state });
    await vault.look();
    assert.deepEqual([vault.report().usable, vault.listens], [false, false], state);
    assert.match(lines.at(-1)!, new RegExp(`evidence\\.vault_unfit.*"${problem}"`));
  }
});

test("a state that cannot be written down stops nothing", async () => {
  const v = fake();
  v.change({ limit: 3 });
  const { tenant_id, case_id } = place(v),
    { vault, lines } = client(v);
  const log = sink((l) => lines.push(l)),
    // The database is away.
    db = { query: () => Promise.reject(Error("secret of the database")) } as never;
  const watch = new Watch(db, vault, log);
  await watch.start();
  assert.match(lines.at(-1)!, /evidence\.state_not_noted/);
  assert.doesNotMatch(lines.at(-1)!, /secret/);
  assert.ok((await vault.ask(question({ tenant_id, case_id }))).served);
  await watch.stop();
  const n = lines.length;
  await new Watch(db, undefined, log).start();
  assert.match(lines[n]!, /evidence\.state_not_noted/);
});

test("after a refusal it looks again, and finds a store that came back", async () => {
  const v = fake();
  v.change({ limit: 3, absent: true });
  const { tenant_id, case_id } = place(v),
    { vault } = client(v, { again: 0 });
  await vault.start();
  v.change({ absent: false });
  assert.equal((await vault.ask(question({ tenant_id, case_id }))).served, false);
  await vault.look();
  assert.ok((await vault.ask(question({ tenant_id, case_id }))).served);
  await vault.stop();
});

test("every other end of a call gives nothing, and says how sure that is", async (t) => {
  const v = fake();
  v.change({ limit: 3 });
  const { tenant_id, case_id, evidence_id } = place(v),
    { vault, lines } = client(v);
  await vault.look();
  const ends: [string, Behaviour, string][] = [
    ["it ends without a word", { exits: 1 }, "unknown call_ended exited 1"],
    ["success without an answer", { exits: 0 }, "unknown answer_unusable exited 0"],
    ["it reached nobody", { exits: 2 }, "failed vault_unreachable exited 2"],
    ["it reached nobody and talks", { exits: 2, says: "{}\n" }, "unknown answer_unusable exited 2"],
    ["a refusal without a document", { exits: 3 }, "unknown answer_unusable exited 3"],
    ["a failure without a document", { exits: 4 }, "unknown answer_unusable exited 4"],
    ["an error without a document", { exits: 5 }, "unknown answer_unusable exited 5"],
    ["an exit code that nobody knows", { exits: 9 }, "unknown answer_unusable exited 9"],
    ["ended from outside", { dies: true }, "unknown call_ended signal null"],
    ["half of an answer", { breaks: "half" }, "unknown answer_unusable exited 0"],
    ["two answers", { breaks: "twice" }, "unknown answer_unusable exited 0"],
    ["too much", { breaks: "too_much" }, "unknown answer_unusable signal null"],
    ["ended after a whole answer", { breaks: "dies" }, "unknown call_ended signal null"],
    ["ended after its last record", { breaks: "dies_after" }, "unknown call_ended signal null"],
    ["a whole answer after its limit", { breaks: "late" }, "unknown call_ended exited 1"],
    ["a whole answer and a failure", { ends: 4 }, "unknown answer_unusable exited 4"],
    [
      "the answer to somebody else",
      { instead: { access_id: external("acc") } },
      "unknown answer_unusable exited 0",
    ],
    ["no custody record", { instead: { custody_id: null } }, "unknown answer_unusable exited 0"],
    ["busy inside", { refuses: "lock_timeout" }, "failed lock_timeout exited 4"],
    ["too slow inside", { refuses: "limit_exceeded" }, "failed limit_exceeded exited 4"],
    [
      "custody not written",
      { refuses: "custody_unavailable" },
      "failed custody_unavailable exited 4",
    ],
    ["replayed", { refuses: "request_replayed" }, "refused request_replayed exited 3"],
    [
      "not recognized",
      { refuses: "caller_not_authenticated" },
      "refused caller_not_authenticated exited 3",
    ],
    ["a new refusal", { refuses: "from_the_future" }, "refused unregistered_code exited 3"],
    ["a new failure", { refuses: "from_the_future", exit: 5 }, "failed unregistered_code exited 5"],
  ];
  for (const [name, behaviour, expected] of ends)
    await t.test(name, async () => {
      v.behave(behaviour);
      lines.length = 0;
      const before = v.received().length,
        o = await vault.ask(question({ tenant_id, case_id }));
      assert.equal(ending(o), expected);
      assert.ok(!("result" in o));
      assert.equal(v.received().length, before + 1);
      // One line for whoever operates it, and nothing in it about evidence.
      const [said, ...more] = lines;
      assert.deepEqual(more, []);
      assert.match(said!, /evidence\.vault_call/);
      assert.ok(!said!.includes(evidence_id));
    });
  await t.test(
    "an organization that could not be verified stays closed until a restart",
    async () => {
      v.behave({ refuses: "vault_unverified" });
      const ask = async () => ending(await vault.ask(question({ tenant_id, case_id })));
      assert.equal(await ask(), "failed vault_unverified exited 4");
      v.behave();
      assert.equal(await ask(), "failed vault_unverified exited 4");
      v.restart();
      assert.equal(await ask(), "served");
    },
  );
  await t.test("a request that does not fit the contract is not sent", async () => {
    const before = v.received().length;
    const o = await vault.ask(question({ tenant_id, case_id, purpose: "No!" }));
    assert.equal(ending(o), "failed request_not_signed not_started null");
    assert.equal(v.received().length, before);
  });
  await t.test("a program that cannot be started, from the beginning or later", async () => {
    v.behave();
    const before = v.received().length,
      q = question({ tenant_id, case_id }),
      unreachable = "failed vault_unreachable not_started null";
    for (const [name, program] of broken()) {
      const connection = { ...v.connection },
        said: string[] = [];
      const other = new EvidenceVault(
        connection,
        sink((l) => said.push(l)),
        limits,
      );
      Object.assign(connection, { program });
      await other.start();
      assert.match(said.join(""), /"evidence\.vault_unfit".*"no_answer".*"not_started"/, name);
      assert.equal(ending(await other.ask(q)), unreachable, name);
      // Somebody replaces it while the service runs. The last word of the vault is still fresh.
      Object.assign(connection, { program: v.connection.program });
      await other.look();
      assert.ok(other.listens, name);
      Object.assign(connection, { program });
      assert.equal(ending(await other.ask(q)), unreachable, name);
      await other.look();
      assert.equal(ending(await other.ask(q)), unreachable, name);
      await other.stop();
    }
    assert.equal(v.received().length, before);
    // One that the system starts although it is damaged gives nothing either.
    writeFileSync(join(nothing, "garbage"), Buffer.alloc(512), { mode: 0o700 });
    const connection = { ...v.connection };
    const other = new EvidenceVault(
      connection,
      sink(() => undefined),
      limits,
    );
    await other.look();
    Object.assign(connection, { program: join(nothing, "garbage") });
    assert.equal((await other.ask(q)).served, false);
    await other.look();
  });
});

test("a store that hangs is left, and does not hold up another organization", async () => {
  const v = fake();
  v.change({ limit: 2 });
  const slow = place(v),
    quick = place(v),
    { vault } = client(v, { call: 3000 });
  await vault.look();
  v.behave({ about: slow.tenant_id, hangs: true });
  const at = ({ tenant_id, case_id }: typeof slow) => question({ tenant_id, case_id });
  const waiting = vault.ask(at(slow));
  const [second, other] = await Promise.all([vault.ask(at(slow)), vault.ask(at(quick))]);
  assert.equal(ending(second), "refused vault_busy not_started null");
  assert.equal(ending(other), "served");
  assert.equal(ending(await waiting), "unknown call_stopped our_limit null");
  assert.equal(v.pids().length, 2);
  assert.ok(await gone(v.pids()), "something is still running");
  // Its place is free again.
  v.behave();
  assert.equal(ending(await vault.ask(at(slow))), "served");
});

test("what leaves this service and what it logs names nobody and opens nothing", async () => {
  const v = fake();
  v.change({ limit: 3 });
  const { tenant_id, case_id } = place(v),
    { vault, lines } = client(v);
  await vault.look();
  await vault.ask(question({ tenant_id, case_id }));
  v.behave({ refuses: "vault_unverified" });
  await vault.ask(question({ tenant_id, case_id }));
  const { key, id } = v.connection.signer;
  const secret = key.export({ format: "jwk" }).d!;
  const sent = JSON.stringify(v.received()),
    logged = lines.join("");
  assert.equal(v.received().length, 2);
  for (const text of [sent, logged]) {
    assert.ok(!text.includes(secret));
    assert.doesNotMatch(text, /@|BEGIN|Bearer|eyJ/);
  }
  assert.ok(sent.includes(someone.session_ref) && sent.includes(id));
  for (const text of [someone.session_ref, someone.id, tenant_id, case_id, v.connection.socket])
    assert.ok(!logged.includes(text), text);
  // What the contract asks for and nothing else.
  assert.deepEqual(Object.keys(v.received()[0]!).sort(), ["request", "signature"]);
});

test("a key that somebody else could know is not used", () => {
  const pem = (key: KeyObject) => key.export({ format: "pem", type: "pkcs8" }) as string;
  const at = join(nothing, "key.pem"),
    { privateKey } = generateKeyPairSync("ed25519"),
    service = external("svc");
  writeFileSync(at, pem(privateKey), { mode: 0o600 });
  assert.equal(openKey(service, at).id, signer(service, privateKey).id);
  assert.match(openKey(service, at).id, /^kid_[0-9a-f]{64}$/);
  for (const mode of [0o640, 0o604, 0o660]) {
    chmodSync(at, mode);
    assert.throws(() => openKey(service, at), /^Error: Not a private file$/);
  }
  chmodSync(at, 0o600);
  symlinkSync(at, join(nothing, "link.pem"));
  assert.throws(() => openKey(service, join(nothing, "link.pem")));
  assert.throws(() => openKey(service, join(nothing, "absent.pem")));
  assert.throws(() => openKey(service, nothing));
  writeFileSync(at, pem(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey));
  assert.throws(() => openKey(service, at), /^Error: Not a key$/);
  writeFileSync(at, "x".repeat(5000));
  assert.throws(() => openKey(service, at), /^Error: Not a private file$/);
  // The names of the test keys in the contract are computed as here.
  const { keys } = load<{ keys: { label: string; key_id: string; public_key: string }[] }>(
    fixtures + "evidence-access/access-request/keys.json",
  );
  for (const k of keys) {
    const known = example(k.label);
    assert.equal(raw(known).toString("base64url"), k.public_key);
    assert.equal(signer(service, known).id, k.key_id);
  }
});

test("the command that makes the keys keeps what is there and shows nothing private", () => {
  const command = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      node,
      ["coverage/src/vault/keys.main.js", ...args],
      { encoding: "utf8" },
    );
    return { status, stdout, stderr };
  };
  const to = join(nothing, "made", "here");
  const first = command("--directory", to);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readdirSync(to).sort(), [
    "api.pem",
    "api.public.json",
    "relay.pem",
    "relay.public.json",
  ]);
  for (const name of readdirSync(to)) assert.equal(statSync(join(to, name)).mode & 0o777, 0o600);
  assert.equal(statSync(to).mode & 0o777, 0o700);
  const keys = ["api.pem", "relay.pem"].map((name) => readFileSync(join(to, name), "utf8"));
  for (const key of keys) {
    const { d } = createPrivateKey(key).export({ format: "jwk" });
    assert.ok(!first.stdout.includes(d!) && !first.stdout.includes("PRIVATE"));
  }
  const api = load<{ service_id: string; key_id: string; test_only: boolean }>(
    join(to, "api.public.json"),
  );
  assert.ok(api.test_only);
  assert.equal(openKey(api.service_id, join(to, "api.pem")).id, api.key_id);
  assert.match(first.stdout, new RegExp("EVIDENCE_SERVICE_ID=" + api.service_id));
  const relay = load<{ service_id: string }>(join(to, "relay.public.json"));
  assert.notEqual(relay.service_id, api.service_id);
  assert.match(first.stdout, new RegExp("EVIDENCE_RELAY_SERVICE_ID=" + relay.service_id));
  assert.match(first.stdout, /^EVIDENCE_RELAY_KEY_FILE=.*relay\.pem$/m);
  const second = command("--directory", to);
  assert.equal(second.status, 0);
  assert.match(second.stdout, /Customer API: kept/);
  assert.equal(readFileSync(join(to, "api.pem"), "utf8"), keys[0]);
  // Half of a pair, somebody else's key, a folder that others can read, the repository, other words.
  rmSync(join(to, "relay.public.json"));
  assert.equal(command("--directory", to).status, 1);
  writeFileSync(join(to, "api.pem"), keys[1]!);
  assert.match(command("--directory", to).stderr, /describes another key/);
  const open = join(nothing, "open");
  mkdirSync(open, { mode: 0o755 });
  chmodSync(open, 0o755);
  assert.match(command("--directory", open).stderr, /Others can read/);
  assert.deepEqual(readdirSync(open), []);
  assert.match(command("--directory", process.cwd() + "/coverage/keys").stderr, /repository/);
  for (const args of [
    ["here"],
    ["--directory"],
    ["--directory", "relative"],
    ["--directory", to, "x"],
  ])
    assert.match(command(...args).stderr, /^Usage/);
});

test("the settings name a vault completely, on a workstation only, or not at all", () => {
  const at = join(nothing, "settings.pem");
  writeFileSync(
    at,
    generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }),
    {
      mode: 0o600,
    },
  );
  const all = {
    ...fixture,
    EVIDENCE_STORE: "command",
    EVIDENCE_COMMAND: "/opt/vault/client",
    EVIDENCE_SOCKET: "/tmp/vault.sock",
    EVIDENCE_VAULT_ID: "vault-local",
    EVIDENCE_SERVICE_ID: external("svc"),
    EVIDENCE_KEY_FILE: at,
  };
  assert.equal(settings(fixture), undefined);
  assert.equal(settings({ ...all, EVIDENCE_STORE: "none" }), undefined);
  const found = settings(all)!;
  assert.deepEqual(
    [found.program, found.socket, found.vault, found.signer.service],
    ["/opt/vault/client", "/tmp/vault.sock", "vault-local", all.EVIDENCE_SERVICE_ID],
  );
  const refused = (changes: object, name: string) =>
    assert.throws(() => settings({ ...all, ...changes }), new RegExp(name));
  for (const name of Object.keys(all).filter((n) => /^EVIDENCE_(?!STORE)/.test(n))) {
    const { [name]: _, ...rest } = all as Record<string, string>;
    assert.throws(() => settings(rest), new RegExp(name));
  }
  refused({ EVIDENCE_COMMAND: "client" }, "EVIDENCE_COMMAND");
  refused({ EVIDENCE_SERVICE_ID: "api" }, "EVIDENCE_SERVICE_ID");
  refused({ EVIDENCE_KEY_FILE: join(nothing, "none.pem") }, "EVIDENCE_KEY_FILE");
  refused({ SHUTDOWN_MS: "9000" }, "SHUTDOWN_MS");
  refused({ EVIDENCE_STORE: "directory" }, "EVIDENCE_STORE");
  // A server never reads a made-up vault, whatever else is set.
  refused({ NODE_ENV: "production", TEST_AUTH: undefined }, "EVIDENCE_STORE");
  // The relay is a service of its own. The settings of the API do not make it one.
  assert.throws(() => settings(all, "relay"), /EVIDENCE_RELAY_SERVICE_ID, EVIDENCE_RELAY_KEY_FILE/);
  const own = {
    ...all,
    EVIDENCE_RELAY_SERVICE_ID: external("svc"),
    EVIDENCE_RELAY_KEY_FILE: at,
    // It finishes what it does before it ends, however long that is.
    SHUTDOWN_MS: "9000",
  };
  assert.equal(settings(own, "relay")!.signer.service, own.EVIDENCE_RELAY_SERVICE_ID);
  assert.equal(settings({ ...own, EVIDENCE_STORE: "none" }, "relay"), undefined);
  assert.throws(
    () => settings({ ...own, EVIDENCE_RELAY_KEY_FILE: join(nothing, "none.pem") }, "relay"),
    /EVIDENCE_RELAY_KEY_FILE/,
  );
});

test("a moment is written as the contract writes it", () => {
  assert.equal(utc(Date.parse("2026-03-01T12:00:00.000Z")), "2026-03-01T12:00:00Z");
  assert.equal(utc(Date.parse("2026-03-01T12:00:10.120Z")), "2026-03-01T12:00:10.12Z");
  assert.equal(utc(Date.parse("2026-03-01T10:00:00.001Z")), "2026-03-01T10:00:00.001Z");
});
