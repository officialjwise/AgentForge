import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bundle, Obligations, Rule, When } from "@agentforge/contracts/policy/v1";
import { engineCodes, evaluate, loadBundle, Refused } from "../src/index.ts";
import { bundle, id, invoke, made, rules, tnt } from "./samples.ts";
const every: When = {
  actions: ["tool.invoke"],
  subjects: ["agent"],
  modes: ["agent"],
  risks: ["read_only"],
  resources: ["workspace"],
  environments: ["none"],
};
const ask: Obligations = {
  approver_role: ["org_owner"],
  approver_count: 1,
  separation_of_duties: true,
  approval_valid_seconds: 3600,
};
type Change = Omit<Partial<Rule>, "when" | "obligations"> & {
  when?: Partial<Record<keyof When, unknown>>;
  obligations?: Partial<Record<keyof Obligations, unknown>>;
};
const rule = ({ when, ...change }: Change = {}) => ({
  id: "one",
  reason: "Because.",
  effect: "allow",
  when: { ...every, ...when },
  ...change,
});
const asks = (when: Change["when"] = {}, obligations: Change["obligations"] = {}) =>
  rule({ effect: "require_approval", when, obligations: { ...ask, ...obligations } });
const platform = (...rules: unknown[]) => ({
  schema_version: "1.0",
  bundle_id: "test",
  version: 1,
  scope: "platform",
  rules,
});
const tenant = (...rules: unknown[]) => ({
  ...platform(...rules),
  scope: "tenant",
  tenant_id: tnt,
});
const problem = (value: unknown) => {
  try {
    loadBundle(value);
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  return "nothing";
};
const without = <T extends object>(v: T, name: string) =>
  Object.fromEntries(Object.entries(v).filter(([key]) => key !== name));

test("takes bundles that say what they mean", () => {
  const deny = { ...rule({ effect: "deny" }), when: { budgets: ["exhausted"] } };
  assert.equal(problem(platform(rule())), "nothing");
  assert.equal(
    problem(platform(rule(), { ...asks(), id: "two" }, { ...deny, id: "three" })),
    "nothing",
  );
  assert.equal(problem(tenant({ ...asks(), when: { risks: ["read_only"] } })), "nothing");
  assert.equal(problem(tenant(deny)), "nothing");
});
test("refuses what its schema does not allow", () => {
  const cases: [unknown, string][] = [
    [null, "invalid_value"],
    [platform(), "invalid_value at /rules"],
    [{ ...platform(rule()), comment: "" }, "unknown_member at /comment"],
    [without(platform(rule()), "version"), "missing_member at /version"],
    [{ ...platform(rule()), schema_version: "1.1" }, "invalid_value at /schema_version"],
    [{ ...platform(rule()), version: 1.5 }, "invalid_value at /version"],
    [platform(rule({ effect: "log" as "deny" })), "invalid_value at /rules/0/effect"],
    [platform(rule({ id: "One" })), "invalid_value at /rules/0/id"],
    [platform(rule({ reason: "" })), "invalid_value at /rules/0/reason"],
    [
      platform(rule({ when: { mode: ["agent"] } as Change["when"] & object })),
      "unknown_member at /rules/0/when/mode",
    ],
    [platform(rule({ when: { modes: [] } })), "invalid_value at /rules/0/when/modes"],
    [
      platform(rule({ when: { modes: ["agent", "agent"] } })),
      "invalid_value at /rules/0/when/modes",
    ],
    [platform(rule({ when: { modes: ["Agent"] } })), "invalid_value at /rules/0/when/modes/0"],
    [
      platform({ ...rule({ effect: "deny" }), when: { except_paths: ["a"] } }),
      "missing_member at /rules/0/when/paths",
    ],
    [platform({ ...rule({ effect: "deny" }), when: {} }), "invalid_value at /rules/0/when"],
    // Nobody can write a rule for a call of which it is not known who asked.
    [
      platform({ ...rule({ effect: "deny" }), when: { subjects: ["unknown"] } }),
      "invalid_value at /rules/0/when/subjects/0",
    ],
    [
      platform({ ...rule({ effect: "deny" }), when: { starts: ["unknown"] } }),
      "invalid_value at /rules/0/when/starts/0",
    ],
    [
      platform(asks({}, { notify: "owner" } as object)),
      "unknown_member at /rules/0/obligations/notify",
    ],
    [
      platform(asks({}, { approver_role: ["auditor"] })),
      "invalid_value at /rules/0/obligations/approver_role/0",
    ],
    [
      platform(asks({}, { approval_valid_seconds: 86401 })),
      "invalid_value at /rules/0/obligations/approval_valid_seconds",
    ],
    [
      platform(asks({}, { redact_output: false })),
      "invalid_value at /rules/0/obligations/redact_output",
    ],
    [
      platform(rule({ obligations: { max_output_bytes: 0 } })),
      "invalid_value at /rules/0/obligations/max_output_bytes",
    ],
    [platform(rule({ obligations: {} })), "invalid_value at /rules/0/obligations"],
  ];
  for (const [value, message] of cases) assert.equal(problem(value), message);
});
test("an organization has no allow, and its bundle says whose it is", () => {
  assert.equal(problem(tenant(rule())), "invalid_value at /rules/0/effect");
  assert.equal(problem(without(tenant(asks()), "tenant_id")), "missing_member at /tenant_id");
  assert.equal(problem({ ...platform(rule()), tenant_id: tnt }), "invalid_value at /tenant_id");
});
test("refuses what could hide a mistake", () => {
  const cases: [unknown, string][] = [
    [platform(rule(), rule()), "rule_twice at /rules/1"],
    ...engineCodes.map((id): [unknown, string] => [
      platform(rule({ id })),
      "rule_id_reserved at /rules/0",
    ]),
    [
      platform({
        ...rule({ effect: "deny" }),
        when: { actions: ["run.create"], risks: ["read_only"] },
      }),
      "rule_never_holds at /rules/0",
    ],
    ...(
      [
        { actions: ["run.create", "run.resume"], risks: ["workspace_write"] },
        { actions: ["workspace.create"], risks: ["process_exec"] },
        { actions: ["run.settle", "folder.open"], subjects: ["agent", "service"] },
        { actions: ["workspace.create"], starts: ["shell"] },
      ] satisfies When[]
    ).map((when): [unknown, string] => [
      platform({ ...rule({ effect: "deny" }), when }),
      "rule_never_holds at /rules/0",
    ]),
    [
      platform({
        ...rule({ effect: "deny" }),
        when: { branches: ["protected"], resources: ["workspace"] },
      }),
      "rule_never_holds at /rules/0",
    ],
    [
      platform({
        ...rule({ effect: "deny" }),
        when: { branch_names: ["main"], resources: ["workspace"] },
      }),
      "rule_never_holds at /rules/0",
    ],
    [
      platform(rule({ effect: "deny", obligations: { redact_output: true } })),
      "obligations_of_a_denial at /rules/0",
    ],
    ...Object.keys(every).flatMap((name): [unknown, string][] => [
      [platform({ ...rule(), when: without(every, name) }), "rule_too_open at /rules/0"],
      [platform({ ...asks(), when: without(every, name) }), "rule_too_open at /rules/0"],
    ]),
    [platform(rule({ obligations: ask })), "approval_without_need at /rules/0"],
    ...["external_side_effect", "destructive", "credential_use"].map((risk): [unknown, string] => [
      platform(rule({ when: { risks: ["read_only", risk] } })),
      "never_simply_allowed at /rules/0",
    ]),
    ...["staging", "production"].map((place): [unknown, string] => [
      platform(rule({ when: { environments: ["none", place] } })),
      "never_simply_allowed at /rules/0",
    ]),
    [platform(rule({ when: { paths: ["docs/**"] } })), "allowed_by_name at /rules/0"],
    [
      platform(rule({ when: { resources: ["repository"], branch_names: ["docs/*"] } })),
      "allowed_by_name at /rules/0",
    ],
    [
      platform(rule({ when: { resource_ids: ["wsp_" + "0".repeat(26)] } })),
      "allowed_by_name at /rules/0",
    ],
    ...Object.keys(ask).map((name): [unknown, string] => [
      platform({ ...asks(), obligations: without(ask, name) }),
      "approval_incomplete at /rules/0",
    ]),
    [platform(rule({ effect: "require_approval" })), "approval_incomplete at /rules/0"],
    [
      platform({ ...rule({ effect: "deny" }), when: { paths: ["a", "/etc/**"] } }),
      "glob_invalid at /rules/0/when/paths/1",
    ],
    [
      platform({ ...rule({ effect: "deny" }), when: { paths: ["a"], except_paths: ["a?"] } }),
      "glob_invalid at /rules/0/when/except_paths/0",
    ],
    [
      platform({ ...rule({ effect: "deny" }), when: { branch_names: ["refs//x"] } }),
      "glob_invalid at /rules/0/when/branch_names/0",
    ],
  ];
  for (const [value, message] of cases) assert.equal(problem(value), message);
  // Nobody can write down that somebody agrees to what they asked for themselves.
  for (const alone of [platform, tenant].map((b) => b(asks({}, { separation_of_duties: false }))))
    assert.equal(problem(alone), "invalid_value at /rules/0/obligations/separation_of_duties");
  const hundred = (id: string, before: string) => ({
    ...rule({ id, effect: "deny" }),
    when: { paths: Array.from({ length: 100 }, (_, n) => before + n) },
  });
  const many = Array.from({ length: 11 }, (_, i) => hundred("r" + i, i + "-"));
  assert.equal(problem(platform(...many.slice(1))), "nothing");
  assert.equal(problem(platform(...many)), "too_many_globs at /rules/10/when/paths/0");
  assert.equal(problem(tenant(...many.slice(0, 3))), "nothing");
  assert.equal(problem(tenant(...many.slice(0, 4))), "too_many_globs at /rules/3/when/paths/0");
  // Every name in a glob counts.
  const pairs = hundred("pairs", "a/");
  assert.equal(problem(tenant(pairs, many[0])), "nothing");
  assert.equal(
    problem(tenant(pairs, ...many.slice(0, 2))),
    "too_many_globs at /rules/2/when/paths/0",
  );
  // An organization has 256 KiB and 20,000 values, and the platform 1 MiB and 50,000.
  const ids = (name: string, n: number, k: number) => ({
    ...rule({ id: name, effect: "deny" }),
    when: { resource_ids: Array.from({ length: n }, (_, i) => id("wsp", k * 100 + i)) },
  });
  const lists = (n: number) => Array.from({ length: n }, (_, k) => ids("r" + k, 100, k));
  assert.equal(problem(tenant(...lists(70))), "nothing");
  assert.match(problem(tenant(...lists(90))), /^too_large at \/rules\//);
  assert.equal(problem(platform(...lists(90))), "nothing");
  // Whoever claims to be the platform when the size is looked at is read as what it says in the end.
  let asked = 0;
  const shifty = new Proxy(tenant(...lists(90)), {
    get: (o, name) => (name === "scope" && !asked++ ? "platform" : Reflect.get(o, name)),
  });
  assert.equal(problem(shifty), "too_large");
  // A star counts like one more name.
  const stars = ["b", "c", "d", "e"].map((end) => "a*".repeat(98) + end);
  const starry = (...paths: string[]) => tenant({ ...many[0], when: { paths } });
  assert.equal(problem(starry(...stars.slice(1))), "nothing");
  assert.equal(problem(starry(...stars)), "too_many_globs at /rules/0/when/paths/3");
});
test("the hash stands for the content, whatever its spelling", () => {
  const turned = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(turned)
      : typeof v === "object" && v !== null
        ? Object.fromEntries(
            Object.entries(v)
              .reverse()
              .map(([k, x]) => [k, turned(x)]),
          )
        : v;
  assert.equal(loadBundle(turned(bundle)).hash, rules.hash);
  const [first, ...others] = bundle.rules;
  const changed = { ...bundle, rules: [{ ...first, reason: "Another one." }, ...others] };
  assert.notEqual(loadBundle(changed).hash, rules.hash);
});
test("nobody can change a bundle after it was read, or make one up", () => {
  const mine = structuredClone(bundle) as unknown as { rules: { effect: string }[] };
  const loaded = loadBundle(mine);
  mine.rules[0]!.effect = "deny";
  const call = made(invoke());
  assert.equal(evaluate(call, loaded).effect, "allow");
  assert.throws(() => ((loaded.bundle.rules as Rule[])[0] = loaded.bundle.rules[1]!), TypeError);
  assert.throws(() => ((loaded as { hash: string }).hash = "sha256:0"), TypeError);
  const forged = { bundle: { ...bundle, rules: [] } as unknown as Bundle, hash: rules.hash };
  assert.throws(() => evaluate(call, forged), TypeError);
  assert.throws(() => evaluate(call, { ...rules }), TypeError);
  assert.throws(() => evaluate(call, undefined as unknown as typeof rules), TypeError);
});
