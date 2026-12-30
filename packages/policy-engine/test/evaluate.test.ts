// What a decision is, whatever the rules say: made-up rules and calls, compared with a second evaluator that
// says the same in the plainest way, and with each other.
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  Action,
  Bundle,
  Decision,
  Obligations,
  Rule,
  When,
} from "@agentforge/contracts/policy/v1";
import bundleSchema from "@agentforge/contracts/policy/bundle.v1.schema.json" with { type: "json" };
import decisionSchema from "@agentforge/contracts/policy/decision.v1.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import * as fc from "fast-check";
import { atStake } from "../src/evaluate.ts";
import {
  evaluate,
  loadBundle,
  Refused,
  type Call,
  type Facts,
  type Resource,
} from "../src/index.ts";
import {
  bundle,
  codes,
  create,
  decide,
  environment,
  id,
  invoke,
  made,
  noWeaker,
  oftenEnough,
  refused,
  repository,
  rules,
  runs,
  steps,
  thing,
  tnt,
  tool,
} from "./samples.ts";
const isDecision = new Ajv2020({ strictTypes: false })
  .addSchema(bundleSchema)
  .compile<Decision>(decisionSchema);

// A small world in which rules and calls meet often.
const some = <const T>(...all: T[]) => fc.subarray(all, { minLength: 1 });
// An opening rule has six conditions that all have to fit, so each of them leaves out one value at most.
const most = <const T>(...all: T[]) => fc.subarray(all, { minLength: all.length - 1 });
const risks = [
  "read_only",
  "workspace_write",
  "process_exec",
  "external_side_effect",
  "destructive",
] as const;
const files = ["src/a", "src/b/c", "docs/a", "x", "secret/a"];
const globs = ["**", "src/**", "**/a", "docs/*", "x", "secret/**", "*/b/*", "s*c/**"];
const parts = {
  actions: fc.constantFrom<Action[]>(["tool.invoke"], ["tool.invoke", "run.create"]),
  subjects: some("user", "agent"),
  modes: some("edit", "agent"),
  risks: some(...risks),
  resources: some("workspace", "repository", "database"),
  environments: some("none", "test", "production"),
  resource_ids: some(id("wsp"), id("rep"), id("rep", 2), id("dbs")),
  branches: some("protected", "unprotected"),
  branch_names: some("main", "forge/*", "**"),
  budgets: some("within", "exhausted", "not_tracked"),
  starts: some("program", "shell"),
  paths: some(...globs),
  except_paths: some(...globs),
};
const few = fc
  .subarray(Object.keys(parts) as (keyof typeof parts)[], { minLength: 1, maxLength: 3 })
  .chain(
    (names) =>
      fc.record(
        Object.fromEntries(
          names
            .filter((name) => name !== "except_paths" || names.includes("paths"))
            .map((name) => [name, parts[name] as fc.Arbitrary<unknown>]),
        ),
      ) as fc.Arbitrary<When>,
  );
const all = <R, E>(risks: fc.Arbitrary<R>, environments: fc.Arbitrary<E>) => {
  const { actions, subjects, modes } = parts;
  const resources = most("workspace", "repository", "database");
  const starts = fc.option(some("program", "shell"), { nil: undefined, freq: 1 });
  return fc
    .record({ actions, subjects, modes, resources, risks, environments, starts })
    .map(({ starts, ...when }) => ({ ...when, ...(starts ? { starts } : {}) }));
};
const extras = {
  redact_output: fc.constant(true as const),
  require_mfa_fresh: fc.constant(true as const),
  max_output_bytes: fc.integer({ min: 1, max: 4 }),
  egress_policy: fc.constantFrom("none" as const, "declared" as const),
};
const agreement = {
  approver_role: some("project_admin", "org_admin", "org_owner", "security_admin"),
  approver_count: fc.integer({ min: 1, max: 3 }),
  separation_of_duties: fc.constant(true as const),
  approval_valid_seconds: fc.integer({ min: 60, max: 63 }),
};
const needed = Object.keys(agreement) as (keyof typeof agreement)[];
const approval = fc.record({ ...agreement, ...extras }, { requiredKeys: needed });
type Draft = Omit<Rule, "id" | "reason">;
const asking = (when: When, obligations: Obligations): Draft => ({
  effect: "require_approval",
  when,
  obligations,
});
const denies = few.map((when): Draft => ({ effect: "deny", when }));
const opens = fc.oneof(
  fc
    .tuple(
      all(most("read_only", "workspace_write", "process_exec"), most("none", "test")),
      fc.record(extras, { requiredKeys: [] }),
    )
    .map(([when, o]): Draft => ({
      effect: "allow",
      when,
      ...(Object.keys(o).length ? { obligations: o as Obligations } : {}),
    })),
  fc
    .tuple(all(most(...risks), most("none", "test", "production")), approval)
    .map(([when, o]) => asking(when, o as Obligations)),
);
const load = (drafts: readonly Draft[], scope: Bundle["scope"] = "platform") => {
  const named = drafts.map((d, i) => ({ id: scope + "_" + i, reason: "Because.", ...d }));
  const tenant_id = scope === "tenant" ? { tenant_id: tnt } : {};
  try {
    return loadBundle({
      schema_version: "1.0",
      bundle_id: "b",
      version: 1,
      scope,
      ...tenant_id,
      rules: named,
    });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    // The tests of the bundles are about what one must not say.
    return fc.pre(false) as never;
  }
};
const platforms = fc
  .tuple(fc.array(opens, { minLength: 2, maxLength: 6 }), fc.array(denies, { maxLength: 1 }))
  .map((both) => both.flat());
const ours = fc.array(
  fc.oneof(
    denies,
    fc.tuple(few, approval).map(([when, o]) => asking(when, o as Obligations)),
  ),
  { minLength: 1, maxLength: 3 },
);
// Every other call has rules of its organization.
const maybeOurs = fc.option(ours, { nil: undefined, freq: 2 });

const things: fc.Arbitrary<Resource> = fc.oneof(
  fc.constant(thing("workspace")),
  fc.constant(thing("database")),
  fc
    .tuple(
      fc.constantFrom("none" as const, "main", "forge/x"),
      fc.boolean(),
      fc.integer({ min: 1, max: 2 }),
    )
    .map(([name, guarded, n]) =>
      repository(name === "none" ? name : { name, protected: guarded }, n),
    ),
);
// A branch is protected or not, so nobody can name the same one in both ways.
const which = (r: Resource) =>
  JSON.stringify([
    r.id,
    r.type === "repository" && (typeof r.branch === "string" ? r.branch : [r.branch.name]),
  ]);
interface Known {
  readonly facts: Facts;
  readonly files: readonly string[];
}
const calls: fc.Arbitrary<Known> = fc
  .record({
    run: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
    risk: fc.constantFrom(...risks, ...risks.slice(0, 3)),
    files: fc.subarray(files),
    resources: fc.uniqueArray(things, { minLength: 1, maxLength: 3, selector: which }),
    subject: fc.constantFrom("user" as const, "agent" as const),
    mode: fc.constantFrom("agent" as const, "agent" as const, "agent" as const, "edit" as const),
    place: fc.constantFrom(
      "none" as const,
      "none" as const,
      "test" as const,
      "production" as const,
    ),
    budget: fc.constantFrom("within" as const, "not_tracked" as const, "exhausted" as const),
    kind: fc.constantFrom("managed" as const, "managed" as const, "personal" as const),
    way: fc.constantFrom(
      "program" as const,
      "program" as const,
      "shell" as const,
      "terminal" as const,
    ),
  })
  .map(({ run, risk, files, place, subject, kind, way, ...c }) => {
    const common = {
      ...c,
      subject: { type: subject, principal_id: id("usr") },
      environment: place === "none" ? place : environment(place),
      tenant: { id: tnt, state: "active" as const, kind },
    };
    const named = files.length && risk !== "process_exec";
    const others = c.resources.filter((r) => r.type !== "workspace");
    const facts = run
      ? create({ ...common, starts: way, resources: [thing("workspace"), ...others] })
      : invoke({
          ...common,
          tool: tool(risk, named ? "named" : undefined, risk === "process_exec" ? way : undefined),
          arguments: named ? { files } : {},
        });
    return { facts, files };
  });

// The second evaluator. It knows no "perhaps", so everything about the call has to be known, and it takes
// every name as it is written.
const like = (glob: string) =>
  RegExp(
    "^" +
      glob
        .replaceAll("**/", "\u0001")
        .replaceAll("/**", "\u0002")
        .replaceAll("**", "\u0003")
        .replaceAll("*", "[^/]*")
        .replaceAll("\u0001", "(?:[^/]+/)*")
        .replaceAll("\u0002", "(?:/[^/]+)*")
        .replaceAll("\u0003", ".+") +
      "$",
  );
const any = (globs: readonly string[] | undefined, text: string) =>
  !!globs?.some((g) => like(g).test(text));
function holds(call: Call, { when: w }: Rule, r: Resource) {
  const has = <T>(list: readonly T[] | undefined, value: T) => !list || list.includes(value);
  const branch = r.type === "repository" && typeof r.branch === "object" ? r.branch : undefined;
  const named = typeof call.paths === "object" ? call.paths.list : [];
  const { environment: place, budget, starts: way } = call;
  assert.ok(place !== "unknown" && budget !== "unknown" && way !== "unknown");
  return (
    has(w.actions, call.action) &&
    (!w.starts || (way !== "none" && w.starts.includes(way))) &&
    has<unknown>(w.subjects, call.subject.type) &&
    has(w.modes, call.mode) &&
    has(w.risks, call.risk) &&
    has(w.resources, r.type) &&
    has(w.resource_ids, r.id) &&
    has(w.environments, place === "none" ? place : place.class) &&
    has(w.budgets, budget) &&
    (!w.branches ||
      (!!branch && has(w.branches, branch.protected ? "protected" : "unprotected"))) &&
    (!w.branch_names || (!!branch && any(w.branch_names, branch.name))) &&
    (!w.paths || named.some((file) => any(w.paths, file) && !any(w.except_paths, file)))
  );
}
function plainly(call: Call, platform: Bundle, tenant?: Bundle): Partial<Decision> {
  const found = call.resources.map((r) => ({
    platform: platform.rules.filter((rule) => holds(call, rule, r)),
    tenant: (tenant?.rules ?? []).filter((rule) => holds(call, rule, r)),
  }));
  const all = [...new Set(found.flatMap((f) => [...f.platform, ...f.tenant]))];
  const denied = { effect: "deny", obligations: {}, high_risk: true } as const;
  // A rule that says nothing about how a program starts opens nothing but a program.
  const opens = (r: Rule) =>
    call.starts === "none" ||
    call.starts === "program" ||
    !!r.when.starts?.some((way) => way === call.starts);
  const permitted = { edit: ["read_only", "workspace_write"], agent: risks } as Record<
    string,
    readonly string[]
  >;
  if (!permitted[call.mode]!.includes(call.risk)) return denied;
  if (all.some((r) => r.effect === "deny")) return denied;
  if (found.some((f) => !f.platform.some(opens))) return denied;
  const said = all.map((r) => r.obligations ?? {});
  const asked = said.filter((o) => o.approver_role);
  const who = ["project_admin", "security_admin", "org_admin", "org_owner"].filter((role) =>
    asked.every((o) => (o.approver_role as readonly string[]).includes(role)),
  );
  if (asked.length && (!who.length || call.tenant.kind === "personal")) return denied;
  const bytes = said.flatMap((o) => o.max_output_bytes ?? []);
  const open = found.every(
    (f) =>
      f.platform.some((r) => opens(r) && r.obligations?.egress_policy === "declared") &&
      ![...f.platform, ...f.tenant].some((r) => r.obligations?.egress_policy === "none"),
  );
  const place = typeof call.environment === "object" ? call.environment.class : "";
  return {
    effect: asked.length ? "require_approval" : "allow",
    high_risk:
      asked.length > 0 ||
      ["external_side_effect", "destructive"].includes(call.risk) ||
      place === "production",
    obligations: {
      ...(said.some((o) => o.redact_output) ? { redact_output: true } : {}),
      ...(said.some((o) => o.require_mfa_fresh) ? { require_mfa_fresh: true } : {}),
      ...(bytes.length ? { max_output_bytes: Math.min(...bytes) } : {}),
      egress_policy: open ? "declared" : "none",
      ...(asked.length
        ? {
            approver_role: who,
            approver_count: Math.max(...asked.map((o) => o.approver_count!)),
            separation_of_duties: true,
            approval_valid_seconds: Math.min(...asked.map((o) => o.approval_valid_seconds!)),
          }
        : {}),
    } as Decision["obligations"],
  };
}
test("agrees with a second evaluator on random rules and calls", async () => {
  const seen = { allow: 0, require_approval: 0, deny: 0, "not denied by the organization": 0 };
  const often = runs(4000);
  await fc.assert(
    fc.property(platforms, maybeOurs, calls, (drafts, more, { facts }) => {
      const call = made(facts),
        platform = load(drafts),
        tenant = more && load(more, "tenant");
      // Nobody knows which files a program touches. The next test is about that.
      const about = ({ when: { paths, risks } }: Draft) =>
        paths && (!risks || risks.includes(call.risk));
      fc.pre(call.paths !== "unknown" || ![...drafts, ...(more ?? [])].some(about));
      const decision = evaluate(call, platform, tenant);
      const { effect, obligations, high_risk } = decision;
      assert.deepEqual(
        { effect, obligations, high_risk },
        plainly(call, platform.bundle, tenant?.bundle),
      );
      assert.ok(isDecision(decision), JSON.stringify(isDecision.errors));
      seen[effect]++;
      if (tenant && effect !== "deny") seen["not denied by the organization"]++;
    }),
    often,
  );
  const shares = {
    allow: 0.053,
    require_approval: 0.151,
    deny: 0.797,
    "not denied by the organization": 0.063,
  };
  oftenEnough(seen, shares, often);
});

const strict = (a: Decision, b: Decision, note = "") =>
  assert.ok(noWeaker(a, b), note + "\n" + JSON.stringify(a) + "\n" + JSON.stringify(b));

test("knowing less never makes a decision weaker", async () => {
  const hide = fc.subarray(
    ["environment", "budget", "branch", "files", "below", "who", "way"] as const,
    {
      minLength: 1,
    },
  );
  const often = runs(4000);
  let changed = 0;
  await fc.assert(
    fc.property(platforms, maybeOurs, calls, hide, (drafts, more, c, hidden) => {
      const { facts, files } = c,
        platform = load(drafts),
        tenant = more && load(more, "tenant");
      const known = evaluate(made(facts), platform, tenant);
      const { risk } = facts.tool ?? { risk: "process_exec" as const };
      const free = facts.action === "tool.invoke" && risk !== "process_exec";
      const less: Facts = {
        ...facts,
        ...(hidden.includes("environment") ? { environment: "unknown" } : {}),
        ...(hidden.includes("budget") ? { budget: "unknown" } : {}),
        ...(hidden.includes("who")
          ? { subject: { type: "unknown", principal_id: id("usr") } }
          : {}),
        ...(hidden.includes("way") && facts.tool && risk === "process_exec"
          ? { tool: tool(risk, "unknown", "unknown") }
          : {}),
        ...(hidden.includes("branch")
          ? {
              resources: [
                ...new Map(
                  facts.resources
                    .map((r) =>
                      r.type === "repository" ? { ...r, branch: "unknown" as const } : r,
                    )
                    .map((r) => [r.id, r]),
                ).values(),
              ],
            }
          : {}),
        ...(free && files.length && hidden.includes("below") ? { tool: tool(risk, "below") } : {}),
        ...(free && hidden.includes("files") ? { tool: tool(risk, "unknown"), arguments: {} } : {}),
      };
      const decision = evaluate(made(less), platform, tenant);
      strict(decision, known);
      assert.ok(isDecision(decision), JSON.stringify(isDecision.errors));
      if (decision.effect !== known.effect) changed++;
    }),
    often,
  );
  oftenEnough({ changed }, { changed: 0.113 }, often);
});
test("one more denial, or a bundle of the organization, never makes a decision weaker", async () => {
  await fc.assert(
    fc.property(platforms, denies, ours, ours, calls, (drafts, no, more, evenMore, { facts }) => {
      const call = made(facts),
        platform = load(drafts);
      const before = evaluate(call, platform);
      strict(evaluate(call, load([...drafts, no])), before, "a denial");
      const tenant = evaluate(call, platform, load(more, "tenant"));
      strict(tenant, before, "the organization's rules");
      strict(
        evaluate(call, platform, load([...more, ...evenMore], "tenant")),
        tenant,
        "more of them",
      );
    }),
    runs(2000),
  );
});
test("the order of the rules says nothing, and neither does the order of the resources", async () => {
  const mixed = platforms.chain((drafts) =>
    fc.tuple(fc.constant(drafts), fc.shuffledSubarray(drafts, { minLength: drafts.length })),
  );
  await fc.assert(
    fc.property(mixed, calls, ([drafts, other], { facts }) => {
      const named = drafts.map((r, i) => ({ ...r, id: "r" + i }));
      const of = (rules: readonly Draft[]) => {
        const { effect, reasons, obligations } = evaluate(made(facts), load(rules));
        return { effect, reasons, obligations };
      };
      const before = of(named);
      assert.deepEqual(of(other.map((r) => named[drafts.indexOf(r)]!)), before);
      const turned = { ...facts, resources: [...facts.resources].reverse() };
      assert.deepEqual(evaluate(made(turned), load(drafts)), evaluate(made(facts), load(drafts)));
    }),
    runs(2000),
  );
});
test("one more resource never makes a decision weaker", async () => {
  await fc.assert(
    fc.property(platforms, calls, things, (drafts, { facts }, extra) => {
      fc.pre(!facts.resources.some((r) => which(r) === which(extra)));
      const platform = load(drafts);
      const both = evaluate(made({ ...facts, resources: [...facts.resources, extra] }), platform);
      strict(both, evaluate(made(facts), platform));
      // A run is always about a workspace, and there is only one of them.
      if (facts.tool) strict(both, evaluate(made({ ...facts, resources: [extra] }), platform));
    }),
    runs(2000),
  );
});

test("denies a call that it could not read, and one that nobody prepared", () => {
  const only = (code: string) => ({
    effect: "deny",
    reasons: [{ source: "engine", code, certain: true }],
    obligations: {},
  });
  const view = ({ effect, reasons, obligations }: Decision) => ({ effect, reasons, obligations });
  const unknown = refused(invoke({ action: "tool.delete" as "tool.invoke" }));
  assert.deepEqual(view(evaluate(unknown, rules)), only("unknown_action"));
  assert.deepEqual(view(evaluate(refused({}), rules)), only("invalid_call"));
  // It looks like a refusal, but nobody knows where it comes from.
  const forged = { refused: "unknown_action", at: "/action" };
  for (const other of [
    forged,
    { ...made(invoke()) },
    structuredClone(made(invoke())),
    {},
    null,
    "allow",
  ])
    assert.deepEqual(view(evaluate(other as Call, rules)), only("invalid_call"));
});
test("stops before the rules when the organization, the mode or a resource does not fit", () => {
  const suspended = (state: "suspended" | "pending_deletion") =>
    invoke({ tenant: { id: tnt, state, kind: "managed" } });
  assert.deepEqual(codes(decide(suspended("suspended"))), ["tenant_suspended"]);
  assert.deepEqual(codes(decide(suspended("pending_deletion"))), ["tenant_suspended"]);
  const foreign = { ...thing("workspace", 2), tenant_id: id("tnt", 2) };
  assert.deepEqual(codes(decide(invoke({ resources: [thing("workspace"), foreign] }))), [
    "tenant_mismatch",
  ]);
  assert.deepEqual(
    codes(
      decide(
        invoke({
          ...suspended("suspended"),
          mode: "ask",
          tool: tool("destructive"),
          arguments: {},
          resources: [foreign],
        }),
      ),
    ),
    ["mode_does_not_permit", "tenant_mismatch", "tenant_suspended"],
  );
});
test("the rules of another organization never judge a call, and it is denied", () => {
  const theirs = loadBundle({
    schema_version: "1.0",
    bundle_id: "theirs",
    version: 1,
    scope: "tenant",
    tenant_id: id("tnt", 2),
    rules: [{ id: "none", reason: "Because.", effect: "deny", when: { budgets: ["exhausted"] } }],
  });
  const decision = decide(invoke(), theirs);
  assert.equal(decision.effect, "deny");
  assert.deepEqual(codes(decision), ["tenant_mismatch"]);
  // It does not say so to whoever reads the decision.
  assert.deepEqual(
    decision.bundles.map((b) => b.bundle_id),
    ["platform-default"],
  );
  // A bundle in the wrong place is a mistake of the program and no decision.
  assert.throws(() => evaluate(made(invoke()), theirs), TypeError);
  assert.throws(() => evaluate(made(invoke()), rules, rules), TypeError);
});
test("names the bundles, and nobody can change a decision", () => {
  const ours = loadBundle({
    schema_version: "1.0",
    bundle_id: "ours",
    version: 7,
    scope: "tenant",
    tenant_id: tnt,
    rules: [{ id: "no_docs", reason: "Because.", effect: "deny", when: { paths: ["docs/**"] } }],
  });
  const decision = decide(invoke(), ours);
  assert.deepEqual(decision.bundles, [
    { bundle_id: "platform-default", version: bundle.version, scope: "platform", hash: rules.hash },
    { bundle_id: "ours", version: 7, scope: "tenant", hash: ours.hash },
  ]);
  const denied = decide(invoke({ arguments: { files: ["Docs/a.md"] } }), ours);
  assert.deepEqual(denied.reasons, [{ source: "tenant", code: "no_docs", certain: true }]);
  const parts = (v: unknown): unknown[] =>
    typeof v === "object" && v !== null ? [v, ...Object.values(v).flatMap(parts)] : [];
  for (const d of [decision, denied, decide(create({ environment: environment("staging") }))])
    for (const part of parts(d)) assert.ok(Object.isFrozen(part), JSON.stringify(part));
});
test("says which rules only may apply, because something is unknown", () => {
  const no = (id: string, when: When) => ({ id, reason: "Because.", effect: "deny", when });
  const ours = loadBundle({
    schema_version: "1.0",
    bundle_id: "ours",
    version: 1,
    scope: "tenant",
    tenant_id: tnt,
    rules: [
      no("no_notes", { paths: ["docs/*.md"] }),
      no("no_release", { branch_names: ["release/*"] }),
      no("no_production", { environments: ["production"] }),
      no("no_credit", { budgets: ["exhausted"] }),
    ],
  });
  const release = repository({ name: "release/1", protected: false });
  const below = { tool: tool("read_only", "below"), arguments: { files: ["docs"] } };
  const cases: [Partial<Facts>, string[]][] = [
    [{}, []],
    [{ arguments: { files: ["docs/a.md"] } }, ["no_notes"]],
    [{ tool: tool("process_exec"), arguments: {} }, ["no_notes?"]],
    [below, ["git_internals?", "secret_files?", "no_notes?"]],
    [{ resources: [release] }, ["no_release"]],
    [{ resources: [repository("unknown")] }, ["no_release?"]],
    [{ resources: [release, repository("unknown", 2)] }, ["no_release"]],
    [{ environment: environment("production") }, ["no_production"]],
    // No rule opens anything for an environment that nobody knows.
    [{ environment: "unknown" }, ["no_matching_rule?", "no_production?"]],
    [{ budget: "exhausted" }, ["budget_exhausted", "no_credit"]],
    [{ budget: "unknown" }, ["budget_exhausted?", "no_credit?"]],
  ];
  for (const [change, why] of cases) {
    const decision = decide(invoke(change), ours);
    assert.deepEqual(why.length ? codes(decision) : [], why, JSON.stringify(change));
    assert.equal(decision.effect, why.length ? "deny" : "allow");
  }
});
test("ends when a decision takes too much work, and never says yes then", () => {
  const files = Array.from({ length: 60 }, (_, i) => "a/".repeat(60) + "x" + (100 + i));
  const facts = invoke({ arguments: { files } });
  const theirs = (n: number, more: unknown[] = []) =>
    loadBundle({
      schema_version: "1.0",
      bundle_id: "ours",
      version: 1,
      scope: "tenant",
      tenant_id: tnt,
      rules: Array.from({ length: n }, (_, i) => ({
        id: "r" + i,
        reason: "Because.",
        effect: "deny",
        when: { paths: ["**/a*/".repeat(7) + "**/x*" + (i % 10) + "*x"] },
      })).concat(more as never[]),
    });
  assert.deepEqual(codes(decide(facts)), ["read_workspace"]);
  assert.equal(decide(facts, theirs(1)).effect, "allow");
  const no = decide(facts, theirs(15));
  assert.deepEqual(codes(no), ["too_much_work"]);
  assert.deepEqual([no.effect, no.obligations, no.high_risk], ["deny", {}, true]);
  // The decision still says by which rules, so that somebody can find out which of them are to blame.
  assert.equal(no.bundles.length, 2);
  // It counts and looks at no clock. So the same call always ends in the same way.
  for (let i = 0; i < 5; i++) assert.deepEqual(decide(facts, theirs(15)), no);
  const once = made(facts);
  for (let i = 0; i < 5; i++) assert.deepEqual(evaluate(once, rules, theirs(15)), no);
});
test("asks nobody when no role is left that could agree", () => {
  const by = (role: string, n: number) => ({
    id: "by_" + n,
    reason: "Because.",
    effect: "require_approval",
    when: { risks: ["external_side_effect"] },
    obligations: {
      approver_role: [role],
      approver_count: 1,
      separation_of_duties: true,
      approval_valid_seconds: 600,
    },
  });
  const ours = (...rules: unknown[]) =>
    loadBundle({
      schema_version: "1.0",
      bundle_id: "ours",
      version: 1,
      scope: "tenant",
      tenant_id: tnt,
      rules,
    });
  const push = invoke({
    tool: tool("external_side_effect"),
    arguments: {},
    resources: [repository()],
  });
  const one = decide(push, ours(by("org_owner", 1)));
  assert.equal(one.effect, "require_approval");
  assert.deepEqual(one.obligations, {
    max_output_bytes: 1048576,
    egress_policy: "declared",
    approver_role: ["org_owner"],
    approver_count: 1,
    separation_of_duties: true,
    approval_valid_seconds: 600,
  });
  assert.deepEqual(codes(decide(push, ours(by("security_admin", 1)))), [
    "no_possible_approver",
    "change_outside",
    "by_1",
  ]);
});
test("says how much is at stake, without looking at the rules", () => {
  const much = (change: Partial<Facts>) => atStake(made(invoke(change)));
  const by = (risk: (typeof risks)[number] | "credential_use" | "evidence_read") =>
    much({ tool: tool(risk), arguments: {} });
  assert.deepEqual(
    ["read_only", "workspace_write", "process_exec"].map((r) => by(r as "read_only")),
    [false, false, false],
  );
  for (const risk of [
    "external_side_effect",
    "destructive",
    "credential_use",
    "evidence_read",
  ] as const)
    assert.equal(by(risk), true, risk);
  for (const [where, expected] of [
    ["none", false],
    [environment("development"), false],
    [environment("test"), false],
    [environment("staging"), true],
    [environment("production"), true],
    ["unknown", true],
  ] as const)
    assert.equal(much({ environment: where }), expected, JSON.stringify(where));
});
test("only a person settles a run or opens a folder, and only in the mode Edit", () => {
  for (const step of ["run.settle", "folder.open"] as const) {
    const why = (change: Partial<Facts>) => codes(decide(steps[step](change)));
    assert.ok(!why({}).includes("person_needed"), step);
    assert.ok(why({ mode: "agent" }).includes("person_needed"), step);
    for (const type of ["agent", "unknown"] as const)
      assert.ok(
        why({ subject: { type, principal_id: id("usr") } }).includes("person_needed"),
        step,
      );
    assert.ok(
      why({ subject: { type: "service", principal_id: id("svc") } }).includes("person_needed"),
      step,
    );
  }
});
test("what only a person may ask for takes a fresh second factor, whatever a rule says", () => {
  const rule = (action: Action, resource: string) => ({
    id: action.replace(".", "_"),
    reason: "Because.",
    effect: "allow",
    when: {
      actions: [action],
      subjects: ["user"],
      modes: ["edit"],
      risks: ["workspace_write"],
      resources: [resource],
      environments: ["none"],
    },
  });
  const silent = loadBundle({
    schema_version: "1.0",
    bundle_id: "ours",
    version: 1,
    scope: "platform",
    rules: [
      rule("run.settle", "workspace"),
      rule("folder.open", "backend"),
      rule("workspace.create", "project"),
    ],
  });
  const person = { mode: "edit", subject: { type: "user", principal_id: id("usr") } } as const;
  const fresh = { require_mfa_fresh: true, egress_policy: "none" };
  for (const [step, obligations] of [
    ["run.settle", fresh],
    ["folder.open", fresh],
    ["workspace.create", { egress_policy: "none" }],
  ] as const) {
    const decision = decide(steps[step](person), undefined, silent);
    assert.deepEqual([decision.effect, decision.obligations], ["allow", obligations], step);
  }
});
test("a rule that says nothing about shells holds them back and does not open them", () => {
  const when = {
    actions: ["run.create"],
    subjects: ["agent"],
    modes: ["agent"],
    risks: ["process_exec"],
    resources: ["workspace"],
    environments: ["none"],
  };
  const load = (scope: "platform" | "tenant", ...rules: unknown[]) =>
    loadBundle({
      schema_version: "1.0",
      bundle_id: "ours",
      version: 1,
      scope,
      ...(scope === "tenant" ? { tenant_id: tnt } : {}),
      rules,
    });
  const allow = (more: object) => ({
    id: "opens",
    reason: "Because.",
    effect: "allow",
    when: { ...when, ...more },
  });
  const every = ["program", "shell", "terminal"] as const;
  const silent = load("platform", allow({})),
    open = load("platform", allow({ starts: every }));
  const no = load("tenant", {
    id: "no_runs",
    reason: "Because.",
    effect: "deny",
    when: { actions: ["run.create"] },
  });
  for (const starts of every) {
    const facts = create({ starts });
    assert.equal(decide(facts, undefined, open).effect, "allow", starts);
    assert.equal(decide(facts, undefined, silent).effect, starts === "program" ? "allow" : "deny");
    const denied = decide(facts, no, open);
    assert.deepEqual([denied.effect, codes(denied)], ["deny", ["no_runs"]], starts);
  }
});
test("folds nothing while it decides, because that was done once for the whole call", () => {
  const ours = loadBundle({
    schema_version: "1.0",
    bundle_id: "ours",
    version: 1,
    scope: "tenant",
    tenant_id: tnt,
    rules: [
      {
        id: "no_release",
        reason: "Because.",
        effect: "deny",
        when: { branch_names: ["\u2100/*", "gr\u00f6\u00dfe/*"] },
      },
      { id: "no_docs", reason: "Because.", effect: "deny", when: { paths: ["\ufdfa/**"] } },
    ],
  });
  const call = made(
    invoke({
      arguments: { files: ["GR\u00d6SSE/a", "\ufdfa/b"] },
      resources: [repository({ name: "GR\u00d6SSE/1", protected: false })],
    }),
  );
  const before = evaluate(call, rules, ours);
  assert.deepEqual(
    codes(before).filter((c) => c.startsWith("no_")),
    ["no_docs", "no_release"],
  );
  const { normalize } = String.prototype;
  try {
    String.prototype.normalize = () => assert.fail("folded again");
    assert.deepEqual(evaluate(call, rules, ours), before);
  } finally {
    String.prototype.normalize = normalize;
  }
});
test("needs neither a clock nor chance", () => {
  const { now } = Date,
    { random } = Math;
  const call = made(invoke());
  const before = evaluate(call, rules);
  try {
    Date.now = Math.random = () => assert.fail("asked for the time or for chance");
    assert.deepEqual(evaluate(call, rules), before);
  } finally {
    Date.now = now;
    Math.random = random;
  }
});
