import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import type {
  Action,
  ApproverRole,
  Bundle,
  Decision,
  Effect,
  EnvironmentClass,
  Mode,
  Obligations,
  ResourceType,
  Risk,
  Subject,
  Way,
  When,
} from "../policy/v1";
import { canonicalJson, type Json } from "./support/schema-compat";

// The rules by which the policy engine judges a call, what it answers, and the fingerprint of a call
// (5A-F02 to 5A-F06). Draft: nothing enforces these decisions yet.

const read = (path: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL("../" + path, import.meta.url)), "utf8")) as never;
const sha256 = (text: string) =>
  "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
interface Words {
  readonly properties: Readonly<Record<string, { readonly items?: { readonly enum?: string[] } }>>;
}
const bundleSchema: { readonly $defs: Readonly<Record<"rule" | "when" | "obligations", Words>> } =
  read("policy/bundle.v1.schema.json");
const { rule, when, obligations } = bundleSchema.$defs;
const ajv = new Ajv2020({ allErrors: true, strictTypes: false });
const isBundle = ajv.compile<Bundle>(bundleSchema);
const isDecision = ajv.compile<Decision>(read("policy/decision.v1.schema.json"));
const platform: Bundle = read("policy/bundles/platform-default.v1.json");

describe("bundle.v1", () => {
  it("accepts the platform's default rules", () => {
    expect(isBundle(platform), ajv.errorsText(isBundle.errors)).toBe(true);
    expect(platform.scope).toBe("platform");
  });
  it("gives an organization no way to allow anything", () => {
    const theirs = { ...platform, scope: "tenant", tenant_id: "tnt_" + "0".repeat(26) };
    const strict = platform.rules.filter((r) => r.effect !== "allow");
    expect(isBundle(theirs)).toBe(false);
    expect(isBundle({ ...theirs, rules: strict }), ajv.errorsText(isBundle.errors)).toBe(true);
    expect(isBundle({ ...platform, scope: "tenant", rules: strict })).toBe(false);
  });
});

// Every list has all values of its type and no other one, or this file does not compile.
const values = <T extends string>(all: Readonly<Record<T, true>>) => Object.keys(all).sort();
const environments = { development: true, test: true, staging: true, production: true } as const;
const lists = {
  actions: values<Action>({
    "tool.invoke": true,
    "run.create": true,
    "run.resume": true,
    "run.settle": true,
    "workspace.create": true,
    "folder.open": true,
  }),
  subjects: values<Subject>({ user: true, agent: true, service: true }),
  modes: values<Mode>({
    ask: true,
    plan: true,
    edit: true,
    agent: true,
    autonomous: true,
    security: true,
    forensics: true,
  }),
  risks: values<Risk>({
    read_only: true,
    workspace_write: true,
    process_exec: true,
    external_side_effect: true,
    destructive: true,
    credential_use: true,
    evidence_read: true,
  }),
  resources: values<ResourceType>({
    workspace: true,
    repository: true,
    database: true,
    case: true,
    external: true,
    project: true,
    backend: true,
  }),
  starts: values<Way>({ program: true, shell: true, terminal: true }),
  environments: values<EnvironmentClass | "none">({ none: true, ...environments }),
};
const approvers = values<ApproverRole>({
  project_maintainer: true,
  project_admin: true,
  security_admin: true,
  org_admin: true,
  org_owner: true,
});
const known = (words: Words, name: string) =>
  [...(words.properties[name]?.items?.enum ?? [])].sort();
describe("the types and the schema say the same", () => {
  it.each(Object.entries(lists))("%s", (name, list) => {
    expect(known(when, name)).toEqual(list);
  });
  it("roles and effects", () => {
    expect(known(obligations, "approver_role")).toEqual(approvers);
    const { enum: effects } = rule.properties.effect as { readonly enum?: string[] };
    expect([...(effects ?? [])].sort()).toEqual(
      values<Effect>({ allow: true, require_approval: true, deny: true }),
    );
  });
  it("the names of conditions and obligations", () => {
    expect(Object.keys(when.properties).sort()).toEqual(
      values<keyof When>({
        actions: true,
        subjects: true,
        modes: true,
        risks: true,
        starts: true,
        resources: true,
        resource_ids: true,
        environments: true,
        branches: true,
        branch_names: true,
        paths: true,
        except_paths: true,
        budgets: true,
      }),
    );
    expect(Object.keys(obligations.properties).sort()).toEqual(
      values<keyof Obligations>({
        redact_output: true,
        max_output_bytes: true,
        dry_run_only: true,
        egress_policy: true,
        require_mfa_fresh: true,
        approver_role: true,
        approver_count: true,
        separation_of_duties: true,
        approval_valid_seconds: true,
      }),
    );
  });
});
describe("actions.v1", () => {
  interface About {
    readonly runtime: string | null;
    readonly resource: ResourceType | null;
    readonly risk: Risk | null;
    readonly person_only: boolean;
    readonly starts: boolean | null;
    readonly run: string;
    readonly previous_attempt: boolean;
  }
  const { actions }: { readonly actions: Readonly<Record<Action, About>> } =
    read("policy/actions.v1.json");
  it("has every action", () => {
    expect(Object.keys(actions).sort()).toEqual(lists.actions);
  });
  it("names what the runtime broker really asks about", () => {
    // The broker's own words, out of its source. It may know fewer of them than this table.
    const source = readFileSync(
      fileURLToPath(
        new URL("../../../services/sandbox-manager/internal/policy/policy.go", import.meta.url),
      ),
      "utf8",
    );
    const asked = [...source.matchAll(/ Action = "(runtime\.[a-z]+\.[a-z]+)"/g)].map((m) => m[1]);
    expect(asked.length).toBeGreaterThanOrEqual(4);
    expect(Object.values(actions).flatMap((a) => a.runtime ?? [])).toEqual(
      expect.arrayContaining(asked),
    );
  });
  it.each(Object.entries(actions))("%s fits together", (name, about) => {
    // Only a tool says these itself.
    const open = [about.runtime, about.resource, about.risk, about.starts].map((x) => x === null);
    expect(new Set(open).size).toBe(1);
    expect(open[0]).toBe(name === "tool.invoke");
    // Whoever starts a program can touch every file of the workspace.
    if (about.starts) expect(about.risk).toBe("process_exec");
    if (about.risk) expect(lists.risks).toContain(about.risk);
    if (about.resource) expect(lists.resources).toContain(about.resource);
    // There is no attempt before the first one.
    if (about.previous_attempt) expect(about.run).toBe("always");
    expect(["always", "for_permission", "never", "optional"]).toContain(about.run);
  });
});
it("whoever can agree has a role that people really have", () => {
  const { roles }: { roles: Readonly<Record<string, string[]>> } = read(
    "authz/permission-matrix.v1.json",
  );
  const all = [...(roles.organization ?? []), ...(roles.project ?? [])];
  expect(approvers.filter((role) => !all.includes(role))).toEqual([]);
});

const allowed: Decision = {
  schema_version: "1.0",
  evaluator: "2",
  effect: "allow",
  reasons: [{ source: "platform", code: "read_workspace", certain: true }],
  obligations: { max_output_bytes: 1048576, egress_policy: "none" },
  high_risk: false,
  bundles: [
    {
      bundle_id: "platform-default",
      version: 1,
      scope: "platform",
      hash: "sha256:" + "0".repeat(64),
    },
  ],
};
describe("decision.v1", () => {
  it.each<[string, object]>([
    ["a call that is allowed", {}],
    [
      "one that somebody has to agree to",
      {
        effect: "require_approval",
        obligations: {
          egress_policy: "declared",
          approver_role: ["project_admin", "org_owner"],
          approver_count: 1,
          separation_of_duties: true,
          approval_valid_seconds: 900,
          require_mfa_fresh: true,
        },
      },
    ],
    [
      "one that is denied",
      {
        effect: "deny",
        reasons: [{ source: "engine", code: "no_matching_rule", certain: false }],
        obligations: {},
      },
    ],
    // A reader does not carry this out. It still can read it.
    ["an effect of a later version", { effect: "allow_once" }],
  ])("accepts %s", (_, change) => {
    expect(isDecision({ ...allowed, ...change }), ajv.errorsText(isDecision.errors)).toBe(true);
  });
  it.each<[string, object]>([
    ["no reason", { reasons: [] }],
    ["a reason that is a sentence", { reasons: [{ ...allowed.reasons[0], code: "It is fine." }] }],
    ["a reason without its certainty", { reasons: [{ source: "platform", code: "a" }] }],
    ["an obligation that nobody knows", { obligations: { notify: "owner" } }],
    [
      "somebody who agrees to what they asked for themselves",
      { obligations: { separation_of_duties: false } },
    ],
    ["silence about how much is at stake", { high_risk: undefined }],
    ["no bundle", { bundles: [] }],
    ["a bundle without its hash", { bundles: [{ ...allowed.bundles[0], hash: "" }] }],
    ["a member that nobody knows", { ttl: 60 }],
  ])("refuses %s", (_, change) => {
    expect(isDecision({ ...allowed, ...change })).toBe(false);
  });
});

interface Vector {
  readonly name: string;
  readonly tool: { readonly input_schema: Json } | null;
  readonly facts: { readonly action: string };
  readonly text: string;
  readonly hash: string;
}
describe("the fingerprint of a call", () => {
  const { cases }: { readonly cases: readonly Vector[] } = read("fixtures/policy/binding.v1.json");
  it.each(cases)("$name", ({ tool, facts, text, hash }) => {
    const said = JSON.parse(text) as Record<string, Json> & {
      readonly tool: { readonly schema_sha256: string } | null;
    };
    expect(canonicalJson(said)).toBe(text);
    expect(sha256(text)).toBe(hash);
    expect(Object.keys(said)).toEqual([
      "action",
      "arguments",
      "attempt_id",
      "domain",
      "environment",
      "principal_id",
      "principal_type",
      "resources",
      "run_id",
      "starts",
      "tenant_id",
      "tool",
    ]);
    expect(said.domain).toBe("agentforge/approval-binding/v1");
    expect(said.action).toBe(facts.action);
    expect(said.tool?.schema_sha256).toBe(
      tool ? sha256(canonicalJson(tool.input_schema)) : undefined,
    );
  });
});
