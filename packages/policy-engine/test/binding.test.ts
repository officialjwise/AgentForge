import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import * as fc from "fast-check";
import vectors from "../../contracts/fixtures/policy/binding.v1.json" with { type: "json" };
import { binding, pinTool, type Facts, type ToolDefinition } from "../src/index.ts";
import {
  create,
  environment,
  id,
  invoke,
  made,
  repository,
  runs,
  steps,
  thing,
  tool,
} from "./samples.ts";

test("gives every call of the contract the fingerprint that stands there", () => {
  assert.ok(vectors.cases.length >= 8);
  for (const { name, tool, facts, text, hash } of vectors.cases) {
    const call = made({
      ...facts,
      ...(tool ? { tool: pinTool(tool as unknown as ToolDefinition) } : {}),
    } as unknown as Facts);
    assert.deepEqual(binding(call), { text, hash }, name);
  }
});
test("holds exactly what 5A-F06 asks for", () => {
  const call = made(invoke());
  assert.deepEqual(JSON.parse(binding(call).text), {
    domain: "agentforge/approval-binding/v1",
    tenant_id: call.tenant.id,
    project_id: id("prj"),
    principal_id: call.subject.principal_id,
    principal_type: "agent",
    action: "tool.invoke",
    starts: "none",
    tool: call.tool,
    arguments: { files: ["src/a.ts"] },
    resources: [thing("workspace")],
    environment: "none",
    run_id: id("run"),
    attempt_id: id("att"),
  });
});
const typed = pinTool({
  server_id: id("mcp"),
  server_version: "1.0.0",
  tool_name: "all/kinds",
  risk: "external_side_effect",
  paths: "named",
  starts: "none",
  input_schema: {
    type: "object",
    properties: {
      text: { type: "string" },
      number: { type: "number" },
      yes: { type: "boolean" },
      files: { type: "array", items: { type: "string", format: "workspace-path" } },
      inner: { type: "object", additionalProperties: { type: "string" } },
    },
  },
});
const n = fc.integer({ min: 1, max: 1e9 });
const letters = fc.string({ minLength: 1, maxLength: 8, unit: "grapheme-ascii" });
const word = fc.stringMatching(/^[a-z]{1,8}$/);
const parts = fc.record({
  text: fc.string({ unit: "binary", maxLength: 40 }),
  number: fc.double({ noNaN: true, noDefaultInfinity: true }),
  yes: fc.boolean(),
  files: fc.uniqueArray(word, { minLength: 1, maxLength: 4 }),
  inner: fc.dictionary(letters, fc.string(), { maxKeys: 4 }),
});
const some = fc.record({
  args: parts,
  tenant: n,
  project: n,
  principal: n,
  who: fc.constantFrom("agent" as const, "user" as const, "unknown" as const),
  branch: word,
  guarded: fc.boolean(),
  things: fc.uniqueArray(n, { maxLength: 3 }),
  place: fc.constantFrom("development", "test", "staging", "production"),
  run: n,
  attempt: n,
});
type Some = typeof some extends fc.Arbitrary<infer T> ? T : never;
const facts = (s: Some, turned = false): Facts => {
  const tenant_id = id("tnt", s.tenant);
  const order = <T>(list: T[]) => (turned ? list.reverse() : list);
  const resources = [
    { ...repository({ name: s.branch, protected: s.guarded }), tenant_id },
    ...s.things.map((i) => ({ ...thing("external", i), tenant_id })),
  ];
  const mixed = (v: object) => Object.fromEntries(order(Object.entries(v)));
  return mixed({
    ...invoke(),
    tool: typed,
    arguments: mixed({ ...s.args, inner: mixed(s.args.inner) }),
    tenant: mixed({ id: tenant_id, state: "active", kind: "managed" }),
    project_id: id("prj", s.project),
    subject: { type: s.who, principal_id: id("usr", s.principal) },
    resources: order(resources),
    environment: { class: s.place, id: id("env") },
    run: mixed({ run_id: id("run", s.run), attempt_id: id("att", s.attempt) }),
  }) as unknown as Facts;
};
const hash = (f: Facts) => binding(made(f)).hash;
test("5A-N02: 10,000 calls, in any order of members, and with any one thing changed", async () => {
  // Each says how to change one thing, whatever it was before.
  const changes: ((s: Some) => Some)[] = [
    ...(["tenant", "project", "principal", "run", "attempt"] as const).map((k) => (s: Some) => ({
      ...s,
      [k]: s[k] + 1,
    })),
    (s) => ({ ...s, who: s.who === "user" ? "agent" : "user" }),
    (s) => ({ ...s, branch: s.branch + "x" }),
    (s) => ({ ...s, guarded: !s.guarded }),
    (s) => ({ ...s, things: [...s.things, 1e9 + 1] }),
    (s) => ({ ...s, place: s.place === "test" ? "staging" : "test" }),
    (s) => ({ ...s, args: { ...s.args, text: s.args.text + "\u0000" } }),
    (s) => ({ ...s, args: { ...s.args, number: s.args.number === 1 ? 1.5 : 1 } }),
    (s) => ({ ...s, args: { ...s.args, yes: !s.args.yes } }),
    (s) => ({ ...s, args: { ...s.args, files: [...s.args.files, "one/more"] } }),
    (s) => ({ ...s, args: { ...s.args, files: [s.args.files[0]!, ...s.args.files] } }),
    (s) => ({ ...s, args: { ...s.args, inner: { ...s.args.inner, "one more": "" } } }),
  ];
  const seen = new Set<number>();
  let i = 0;
  await fc.assert(
    fc.property(some, (s) => {
      const before = hash(facts(s));
      assert.equal(hash(facts(s, true)), before);
      const which = i++ % changes.length;
      seen.add(which);
      assert.notEqual(hash(facts(changes[which]!(s))), before);
    }),
    runs(10000),
  );
  assert.equal(seen.size, changes.length);
});
test("another tool, another version of it or another action is another fingerprint", () => {
  const definition = {
    server_id: id("mcp"),
    server_version: "1.0.0",
    tool_name: "note",
    risk: "read_only",
    paths: "none",
    starts: "none",
    input_schema: { type: "object", properties: { note: { type: "string" } } },
  } as const satisfies ToolDefinition;
  const of = (change: Partial<ToolDefinition>) =>
    hash(invoke({ tool: pinTool({ ...definition, ...change }), arguments: {} }));
  const all = [
    of({}),
    of({ server_id: id("mcp", 2) }),
    of({ server_version: "1.0.1" }),
    of({ tool_name: "Note" }),
    of({ input_schema: { ...definition.input_schema, description: "New." } }),
    hash(create()),
    hash(create({ request_hash: "sha256:" + "1".repeat(64) })),
    hash(create({ run: null })),
    hash(create({ project_id: id("prj", 2) })),
    hash(invoke({ project_id: null })),
    hash(create({ environment: "unknown" })),
    hash(create({ environment: environment("test") })),
    hash(create({ environment: { class: "test", id: id("env", 2) } })),
    // The same call by an agent, by its person, and by nobody of whom there is a record.
    hash(create({ subject: { type: "user", principal_id: id("usr") } })),
    hash(create({ subject: { type: "unknown", principal_id: id("usr") } })),
    hash(create({ starts: "shell" })),
    hash(create({ starts: "terminal" })),
    of({ starts: "program" }),
    of({ starts: "unknown" }),
    hash(steps["run.resume"]()),
    hash(steps["run.resume"]({ previous_attempt_id: id("att", 3) })),
    hash(steps["run.settle"]()),
    hash(steps["workspace.create"]()),
    hash(steps["folder.open"]()),
  ];
  assert.equal(new Set(all).size, all.length);
});
test("a default that the caller leaves out or writes down is the same call", () => {
  const limited = pinTool({
    server_id: id("mcp"),
    server_version: "1.0.0",
    tool_name: "list",
    risk: "read_only",
    paths: "none",
    starts: "none",
    input_schema: { type: "object", properties: { limit: { type: "integer", default: 20 } } },
  });
  const of = (given: unknown) => hash(invoke({ tool: limited, arguments: given }));
  assert.equal(of({}), of({ limit: 20 }));
  assert.equal(of({}), of(JSON.parse('{"limit":2.0e1}')));
  assert.notEqual(of({}), of({ limit: 21 }));
});
test("the hash is SHA-256 over the UTF-8 text", () => {
  const { text, hash } = binding(
    made(invoke({ tool: tool("read_only"), arguments: { note: "€ 😀" } })),
  );
  assert.equal(hash, "sha256:" + createHash("sha256").update(Buffer.from(text)).digest("hex"));
});
