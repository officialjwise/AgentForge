import assert from "node:assert/strict";
import { test } from "node:test";
import { binding, isComplete, prepare, type Facts } from "../src/index.ts";
import {
  create,
  environment,
  id,
  invoke,
  made,
  refused,
  repository,
  steps,
  thing,
  tnt,
  tool,
} from "./samples.ts";
const verdict = (facts: unknown) => {
  const { refused: code, at } = refused(facts);
  return code + (at && " at " + at);
};

test("refuses facts that are missing, unknown or not possible", () => {
  const request_hash = create().request_hash!;
  const branch = (name: string) => ({ resources: [repository({ name, protected: false })] });
  // Not many, but 64 KiB together.
  const long = Array.from({ length: 16 }, (_, i) => String(i).padStart(4096, "f"));
  assert.equal(made(invoke({ arguments: { files: long } })).action, "tool.invoke");
  const cases: [unknown, string][] = [
    [null, "missing_member at /action"],
    [{ ...invoke(), who: "me" }, "unknown_member at /who"],
    [{ ...invoke(), budget: undefined }, "not_json at /budget"],
    [invoke({ mode: "admin" as "agent" }), "invalid_value at /mode"],
    [invoke({ action: "tool.delete" as "tool.invoke" }), "unknown_action at /action"],
    [invoke({ action: "Tool Invoke" as "tool.invoke" }), "invalid_value at /action"],
    [
      invoke({ tenant: { id: "tnt_1", state: "active", kind: "managed" } }),
      "invalid_value at /tenant/id",
    ],
    // A person is no program, and the other way round.
    [
      invoke({ subject: { type: "service", principal_id: id("usr") } }),
      "invalid_value at /subject",
    ],
    [invoke({ subject: { type: "agent", principal_id: id("svc") } }), "invalid_value at /subject"],
    [invoke({ resources: [] }), "invalid_value at /resources"],
    [
      invoke({ resources: [{ ...thing("workspace"), branch: "none" } as Facts["resources"][0]] }),
      "invalid_value at /resources/0",
    ],
    [
      invoke({ resources: [thing("workspace"), thing("case"), thing("workspace")] }),
      "resource_twice at /resources/2",
    ],
    [invoke({ resources: [repository(), repository()] }), "resource_twice at /resources/1"],
    // The same branch cannot be protected and not protected.
    [
      invoke({
        resources: [
          repository({ name: "main", protected: false }),
          repository({ name: "main", protected: true }),
        ],
      }),
      "resource_twice at /resources/1",
    ],
    [
      invoke({ resources: [{ ...thing("workspace"), id: id("dbs") }] }),
      "invalid_value at /resources/0",
    ],
    [
      invoke({ resources: Array.from({ length: 101 }, (_, i) => thing("external", i)) }),
      "invalid_value at /resources",
    ],
    [
      invoke({ environment: { ...environment("test"), class: "prod" as "test" } }),
      "invalid_value at /environment",
    ],
    ...[
      "",
      "refs/heads/main",
      "a b",
      "a..b/",
      "-x",
      "a^",
      "a:b",
      "@",
      "a@{1}",
      "/main",
      "main/",
    ].map((name): [unknown, string] => [
      invoke(branch(name)),
      name ? "branch_not_plain at /resources/0/branch/name" : "invalid_value at /resources/0",
    ]),
    [invoke({ arguments: undefined }), "not_json at /arguments"],
    [{ ...invoke(), request_hash }, "unknown_member at /request_hash"],
    [{ ...create(), request_hash: "sha256:1" }, "invalid_value at /request_hash"],
    [{ ...create(), tool: tool("read_only") }, "unknown_member at /tool"],
    [{ ...create(), arguments: {} }, "unknown_member at /arguments"],
    [
      invoke({ arguments: { files: Array.from({ length: 501 }, (_, i) => "f" + i) } }),
      "too_many_paths at /arguments",
    ],
    [invoke({ arguments: { files: [...long, "f"] } }), "too_many_paths at /arguments"],
  ];
  for (const [facts, message] of cases) assert.equal(verdict(facts), message);
  const { request_hash: _, ...without } = create();
  assert.equal(verdict(without), "missing_member at /request_hash");
});
test("a refusal never repeats a value", () => {
  const secret = "hunter2-hunter2";
  for (const facts of [
    invoke({ arguments: { files: [], note: 1n, secret } }),
    invoke({ arguments: { files: [secret + "/.."] } }),
    invoke({ arguments: secret }),
    invoke({ resources: [repository({ name: secret + " ", protected: true })] }),
    invoke({ mode: secret as "agent" }),
  ])
    assert.ok(!JSON.stringify(refused(facts)).includes(secret));
});
test("puts everything into one order and into a form that nobody can change", () => {
  const workspace = thing("workspace"),
    other = repository({ name: "main", protected: true });
  // Two branches of one repository are two things.
  const call = made(
    invoke({
      resources: [workspace, repository("unknown"), repository(), other, thing("case")],
      arguments: { note: "x", files: ["b", "a", "b"] },
    }),
  );
  assert.deepEqual(
    call.resources.map((r) => r.type + (r.type === "repository" ? JSON.stringify(r.branch) : "")),
    [
      'repository"unknown"',
      'repository{"name":"forge/task-1","protected":false}',
      'repository{"name":"main","protected":true}',
      "case",
      "workspace",
    ],
  );
  // Neither are a branch that somebody named "none" and no branch at all.
  const none = [repository("none"), repository({ name: "none", protected: false })];
  assert.equal(made(invoke({ resources: none })).resources.length, 2);
  assert.deepEqual(call.paths, { use: "named", list: ["a", "b"] });
  assert.deepEqual(call.arguments, { files: ["b", "a", "b"], note: "x" });
  const everything = (v: unknown): unknown[] =>
    typeof v === "object" && v !== null ? [v, ...Object.values(v).flatMap(everything)] : [];
  for (const part of everything(call)) assert.ok(Object.isFrozen(part), JSON.stringify(part));
});
test("says what it knows about files", () => {
  const paths = (facts: Facts) => made(facts).paths;
  assert.deepEqual(paths(invoke({ tool: tool("read_only", "below") })), {
    use: "below",
    list: ["src/a.ts"],
  });
  // A tool that is about files and is told none decides by itself.
  assert.equal(paths(invoke({ arguments: { files: [] } })), "unknown");
  assert.equal(paths(invoke({ arguments: {} })), "unknown");
  assert.equal(paths(invoke({ tool: tool("read_only"), arguments: {} })), "none");
  assert.equal(paths(invoke({ tool: tool("process_exec"), arguments: {} })), "unknown");
  assert.equal(paths(create()), "unknown");
});
test("counts files as they are read and as they are compared", () => {
  const files = (list: string[]) => prepare(invoke({ arguments: { files: list } }));
  const many = (n: number, text: string) => Array.from({ length: n }, (_, i) => text + (100 + i));
  // 18 characters each when they are folded, and 64 KiB for all together.
  const long = "\ufdfa".repeat(200);
  assert.ok(!("refused" in files(many(18, long))));
  assert.deepEqual(files(many(19, long)), { refused: "too_many_paths", at: "/arguments" });
  assert.deepEqual(files([long + "\ufdfa".repeat(28)]), {
    refused: "path_not_plain",
    at: "/arguments/files/0",
  });
  const branch = (n: number) =>
    prepare(invoke({ resources: [repository({ name: "\ufdfa".repeat(n), protected: false })] }));
  assert.ok(!("refused" in branch(14)));
  assert.deepEqual(branch(15), {
    refused: "branch_not_plain",
    at: "/resources/0/branch/name",
  });
});
test("each step of the runtime says what it is about", () => {
  const cases: [Facts, string][] = [
    // A run is first asked about before it exists.
    [create({ run: null }), "nothing"],
    [steps["run.resume"]({ run: null }), "run_missing at /run"],
    [steps["run.settle"]({ run: null }), "run_missing at /run"],
    [steps["workspace.create"]({ run: create().run }), "run_not_possible at /run"],
    [steps["folder.open"]({ run: create().run }), "run_not_possible at /run"],
    // The project decides who may agree, so none of them is left out in silence.
    [create({ project_id: null }), "project_missing at /project_id"],
    [steps["run.settle"]({ project_id: null }), "project_missing at /project_id"],
    [steps["folder.open"]({ project_id: id("prj") }), "project_not_possible at /project_id"],
    [steps["workspace.create"]({ project_id: id("prj", 2) }), "project_contradicts at /project_id"],
    [invoke({ project_id: null }), "nothing"],
    // The new attempt can come later, and nothing else can.
    [steps["run.resume"]({ run: { run_id: id("run"), attempt_id: null } }), "nothing"],
    [
      create({ run: { run_id: id("run"), attempt_id: null } }),
      "attempt_missing at /run/attempt_id",
    ],
    [
      invoke({ run: { run_id: id("run"), attempt_id: null } }),
      "attempt_missing at /run/attempt_id",
    ],
    [
      steps["run.settle"]({ run: { run_id: id("run"), attempt_id: null } }),
      "attempt_missing at /run/attempt_id",
    ],
    // It cannot follow itself.
    [
      steps["run.resume"]({ previous_attempt_id: id("att", 2) }),
      "attempt_twice at /previous_attempt_id",
    ],
    [create({ resources: [repository()] }), "resource_missing at /resources"],
    [
      create({ resources: [thing("workspace"), thing("workspace", 2)] }),
      "resource_missing at /resources",
    ],
    [create({ resources: [thing("workspace"), repository()] }), "nothing"],
    [
      steps["workspace.create"]({ resources: [thing("workspace")] }),
      "resource_missing at /resources",
    ],
    [steps["folder.open"]({ resources: [thing("workspace")] }), "resource_missing at /resources"],
    [create({ previous_attempt_id: id("att") }), "unknown_member at /previous_attempt_id"],
    [steps["run.settle"]({ starts: "program" }), "unknown_member at /starts"],
    [invoke({ starts: "program" }), "unknown_member at /starts"],
    [create({ starts: "bash" as "shell" }), "invalid_value at /starts"],
  ];
  for (const [facts, message] of cases) {
    const call = prepare(facts);
    const said = "refused" in call ? call.refused + " at " + call.at : "nothing";
    assert.equal(said, message, facts.action);
  }
  for (const missing of ["starts", "previous_attempt_id", "request_hash"] as const) {
    const { [missing]: _, ...without } = steps["run.resume"]();
    assert.equal(verdict(without), "missing_member at /" + missing);
  }
});
test("nobody gets a permission for a run that has no name yet", () => {
  assert.equal(isComplete(made(create({ run: null }))), false);
  const early = steps["run.resume"]({ run: { run_id: id("run"), attempt_id: null } });
  assert.equal(isComplete(made(early)), false);
  for (const step of Object.values(steps)) assert.equal(isComplete(made(step())), true);
  assert.equal(isComplete(made(invoke({ run: null }))), true);
});
test("a run is judged as something that runs programs", () => {
  const call = made(create());
  assert.equal(call.risk, "process_exec");
  assert.equal(call.tool, null);
  assert.deepEqual(call.arguments, { request_hash: create().request_hash });
  assert.equal(call.starts, "program");
});
test("what is judged and what is fingerprinted come from one reading", () => {
  // Names a harmless file when it is first read, and another one after that.
  let reads = 0;
  const shifty = new Proxy([""], {
    getOwnPropertyDescriptor: (list, key) =>
      key === "length"
        ? Reflect.getOwnPropertyDescriptor(list, key)
        : {
            value: reads++ ? ".env" : "src/a.ts",
            enumerable: true,
            configurable: true,
            writable: true,
          },
  });
  const call = made(invoke({ arguments: { files: shifty } }));
  assert.deepEqual(call.arguments, { files: ["src/a.ts"] });
  assert.ok(binding(call).text.includes('"arguments":{"files":["src/a.ts"]}'));
  assert.equal(reads, 1);
});
test("only a prepared call has a fingerprint", () => {
  const call = made(invoke());
  for (const other of [{ ...call }, structuredClone(call), prepare({} as Facts), null])
    assert.throws(() => binding(other as typeof call), { message: "invalid_call" });
  assert.equal(call.tenant.id, tnt);
});
