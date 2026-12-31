import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApprovalRequest, Way } from "@agentforge/contracts/policy/v1";
import bindings from "../../contracts/fixtures/policy/binding.v1.json" with { type: "json" };
import given from "../../contracts/fixtures/policy/approval.v1.json" with { type: "json" };
import specs from "../../contracts/fixtures/runtime/run-spec/vectors.v1.json" with { type: "json" };
import {
  approval,
  asking,
  binding,
  canonical,
  contentHash,
  contentOf,
  prepare,
  shown,
  type Facts,
} from "../src/index.ts";
import { create, environment, id, invoke, made, repository, steps, thing } from "./samples.ts";

test("gives what a person asked for the fingerprint of the contract", () => {
  assert.ok(given.asked.length >= 10);
  for (const { name, text, hash } of given.asked) {
    const { facts } = bindings.cases.find((c) => c.name === name)!;
    assert.deepEqual(asking(made(facts as unknown as Facts)), { text, hash }, name);
  }
});
test("what a person asked for is the same before and after the run has a name", () => {
  const same = (a: Facts, b: Facts) => assert.equal(asking(made(a)).hash, asking(made(b)).hash);
  same(create({ run: null }), create());
  same(create(), create({ run: { run_id: id("run", 2), attempt_id: id("att", 2) } }));
  const { run_id } = create().run!;
  same(steps["run.resume"]({ run: { run_id, attempt_id: null } }), steps["run.resume"]());
  // The other steps are about a run that exists when the person asks, or about none.
  for (const change of [
    { run: { run_id: id("run", 2), attempt_id: id("att") } },
    { run: { run_id: id("run"), attempt_id: id("att", 2) } },
  ])
    assert.notEqual(
      asking(made(steps["run.settle"]())).hash,
      asking(made(steps["run.settle"](change))).hash,
    );
  assert.notEqual(
    asking(made(steps["run.resume"]())).hash,
    asking(made(steps["run.resume"]({ run: { run_id: id("run", 2), attempt_id: id("att", 2) } })))
      .hash,
  );
});
test("one changed part is something that the person did not ask for", () => {
  const at = (name: string, guarded = false) => ({
    resources: [thing("workspace"), repository({ name, protected: guarded })],
  });
  const base = { ...at("main"), environment: environment("test") };
  const changes: Partial<Facts>[] = [
    {
      tenant: { ...create().tenant, id: id("tnt", 2) },
      resources: [{ ...thing("workspace"), tenant_id: id("tnt", 2) }],
    },
    { project_id: id("prj", 2) },
    { subject: { type: "user", principal_id: id("usr", 2) } },
    { subject: { type: "agent", principal_id: id("usr") } },
    { subject: { type: "unknown", principal_id: id("usr") } },
    { request_hash: "sha256:" + "1".repeat(64) },
    { starts: "shell" },
    { resources: [thing("workspace", 2), repository({ name: "main", protected: false })] },
    at("main2"),
    at("main", true),
    { resources: [thing("workspace")] },
    { environment: "none" },
    { environment: environment("development") },
    { environment: { class: "test", id: id("env", 2) } },
  ];
  const person = { subject: { type: "user", principal_id: id("usr") } } as const;
  const all = [{}, ...changes].map((c) => asking(made(create({ ...person, ...base, ...c }))).hash);
  assert.equal(new Set(all).size, all.length);
  const resumed = (n: number) =>
    asking(made(steps["run.resume"]({ previous_attempt_id: id("att", n) }))).hash;
  assert.notEqual(resumed(3), resumed(4));
  // It is no fingerprint of a call, so nobody can take one for the other.
  assert.notEqual(
    asking(made(steps["run.settle"]())).hash,
    binding(made(steps["run.settle"]())).hash,
  );
});
test("makes the hash of the runtime over the same content", () => {
  assert.ok(specs.valid.length >= 5);
  for (const { name, canonical, spec_hash } of specs.valid)
    assert.equal(contentHash(specs.tag, canonical), spec_hash, name);
  const seen = new Set<Way>();
  for (const { name, projection, spec_hash } of specs.valid) {
    const { mode: starts = "program" } = projection.command as { readonly mode?: Way };
    seen.add(starts);
    const read = (way: Way) =>
      contentOf(made(create({ request_hash: spec_hash, starts: way })), projection);
    assert.deepEqual(read(starts), projection, name);
    if (starts !== "program")
      assert.throws(() => read("program"), { message: "content_differs at /starts" }, name);
  }
  assert.deepEqual([...seen].sort(), ["program", "shell"]);
});
const [one] = specs.valid,
  about = (change: Partial<Facts> = {}) =>
    made(create({ request_hash: one!.spec_hash, ...change })),
  why = [{ code: "staging", reason: "Somebody else has to agree." }];
const room = { depth: 32, bytes: 256 * 1024, values: 20_000 };
test("shows nobody anything but what is carried out", () => {
  const { projection } = one!;
  const refuse = (call: ReturnType<typeof about>, content: unknown, message: string) =>
    assert.throws(() => shown(call, content, why), { message });
  refuse(about(), { ...projection, trust: "untrusted" }, "content_differs at /content");
  refuse(about(), {}, "content_differs at /content");
  refuse(about(), undefined, "not_json at /content");
  // The same content for another action is something else.
  const step = made(steps["workspace.create"]({ request_hash: one!.spec_hash }));
  refuse(step, projection, "content_differs at /content");
  const { shown: seen } = shown(about(), projection, why);
  assert.deepEqual(seen.content, projection);
  assert.deepEqual(seen.call, JSON.parse(binding(about()).text));
  assert.ok(Object.isFrozen(seen.content));
});
test('nobody reads "program" above a script', () => {
  const { projection } = one!,
    { command } = projection;
  const starting = (
    said: object,
    starts: Way,
    step: "run.create" | "run.resume" = "run.create",
  ) => {
    const content = { ...projection, command: { ...command, ...said } };
    const request_hash = contentHash(specs.tag, canonical(content, room));
    return () => contentOf(made(steps[step]({ request_hash, starts })), content);
  };
  const script = { mode: "shell", shell: "/bin/sh", script: "true", argv: [] };
  starting({}, "program")();
  starting(script, "shell")();
  starting(script, "shell", "run.resume")();
  const no: [object, Way][] = [
    [script, "program"],
    [script, "terminal"],
    [{}, "shell"],
    [{}, "terminal"],
    // Whatever the runtime calls something new, it is none of these until both agree on it.
    ...(["program", "shell", "terminal"] as const).flatMap((way): [object, Way][] => [
      [{ mode: "something_new" }, way],
      [{ mode: null }, way],
    ]),
  ];
  for (const [said, starts] of no)
    for (const step of ["run.create", "run.resume"] as const)
      assert.throws(
        starting(said, starts, step),
        { message: "content_differs at /starts" },
        JSON.stringify([said, starts]),
      );
});
test("the arguments of a tool stand in the call, and its content nowhere else", () => {
  const call = made(invoke());
  assert.throws(() => contentOf(call, {}), { message: "content_not_possible at /content" });
  const { shown: seen } = shown(call, undefined, why);
  assert.equal(seen.content, null);
  assert.deepEqual(seen.notes, []);
});
test("gives every request of the contract the fingerprint that stands there", () => {
  for (const { name, call, shown: seen, shown_hash, request, text, hash } of given.requests) {
    const { arguments: args, starts, resources } = call;
    const prepared = made(
      create({
        subject: { type: "user", principal_id: call.principal_id },
        request_hash: args.request_hash,
        starts: starts as "shell",
        resources: resources as Facts["resources"],
      }),
    );
    assert.equal(binding(prepared).hash, request.call_hash, name);
    const made_ = shown(prepared, seen.content, seen.reasons);
    assert.deepEqual(made_.shown, seen, name);
    assert.equal(made_.hash, shown_hash, name);
    assert.deepEqual(approval(request as ApprovalRequest), { text, hash }, name);
  }
});
const request = given.requests[0]!.request as ApprovalRequest;
test("every part of a request changes its fingerprint", () => {
  const changes: Partial<ApprovalRequest>[] = [
    { approval_id: id("apr", 2) },
    { decision_id: id("pdc", 2) },
    { tenant_id: id("tnt", 2) },
    { project_id: null },
    { call_hash: "sha256:" + "1".repeat(64) },
    { shown_hash: "sha256:" + "1".repeat(64) },
    { asked_by: [id("usr")] },
    { approver_role: ["org_owner"] },
    { approver_count: 2 },
    { require_mfa_fresh: false },
    { opened_at: "2027-01-04T10:00:00.001Z" },
    { expires_at: "2027-01-04T10:05:00.001Z" },
    { nonce: "f".repeat(32) },
  ];
  const all = [{}, ...changes].map((c) => approval({ ...request, ...c }).hash);
  assert.equal(new Set(all).size, all.length);
  // Everything but these two, which are always the same.
  const changed = new Set(changes.flatMap((c) => Object.keys(c)));
  const fixed = Object.keys(request).filter((name) => !changed.has(name));
  assert.deepEqual(fixed.sort(), ["domain", "separation_of_duties"]);
});
test("refuses a request that leaves something open", () => {
  const cases: [object, string][] = [
    [{ asked_by: [] }, "invalid_value at /asked_by"],
    // Twice the same person, or the same persons in another order: a second text for the same request.
    [{ asked_by: [id("usr"), id("usr")] }, "invalid_value at /asked_by"],
    [{ asked_by: [id("usr", 2), id("usr")] }, "not_sorted at /asked_by"],
    [{ asked_by: [id("svc")] }, "invalid_value at /asked_by/0"],
    [{ approver_role: [] }, "invalid_value at /approver_role"],
    [{ approver_count: 0 }, "invalid_value at /approver_count"],
    [{ separation_of_duties: false }, "invalid_value at /separation_of_duties"],
    [{ nonce: "0" }, "invalid_value at /nonce"],
    // One moment has one text.
    [{ expires_at: "2027-01-04T10:05:00.000Z" }, "invalid_value at /expires_at"],
    [{ expires_at: "2027-01-04T11:05:00+01:00" }, "invalid_value at /expires_at"],
    [{ note: "please" }, "unknown_member at /note"],
  ];
  for (const [change, message] of cases)
    assert.throws(() => approval({ ...request, ...change } as ApprovalRequest), { message });
  for (const name of Object.keys(request)) {
    const { [name as "nonce"]: _, ...without } = request;
    assert.throws(() => approval(without as ApprovalRequest), {
      message: "missing_member at /" + name,
    });
  }
});
test("only a prepared call can be asked for", () => {
  assert.throws(() => asking(prepare({} as Facts) as ReturnType<typeof about>), {
    message: "invalid_call",
  });
});
