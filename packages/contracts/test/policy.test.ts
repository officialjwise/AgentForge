import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import type {
  Action,
  ApproverRole,
  Asked,
  Bundle,
  Decision,
  Effect,
  Ending,
  EndingAnswer,
  EnvironmentClass,
  Look,
  LookAnswer,
  Mode,
  Obligations,
  Question,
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
ajv.addSchema(read("policy/common.v1.schema.json"));
const isQuestion = ajv.compile<Question>(read("policy/question.v1.schema.json"));
const isAsked = ajv.compile<Asked>(read("policy/asked.v1.schema.json"));
const isEnding = ajv.compile<Ending>(read("policy/ending.v1.schema.json"));
const isLook = ajv.compile<Look>(read("policy/look.v1.schema.json"));
const isNoted = ajv.compile<EndingAnswer>({
  $ref: "urn:agentforge:contracts:policy:ending:v1#/$defs/answer",
});
const isSeen = ajv.compile<LookAnswer>({
  $ref: "urn:agentforge:contracts:policy:look:v1#/$defs/answer",
});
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
    readonly project: string;
    readonly previous_attempt: boolean;
    readonly mode: Mode | null;
    readonly hash_tag: string | null;
  }
  const { actions }: { readonly actions: Readonly<Record<Action, About>> } =
    read("policy/actions.v1.json");
  it("has every action", () => {
    expect(Object.keys(actions).sort()).toEqual(lists.actions);
  });
  // The broker's own words, out of its source.
  const broker = (file: string) =>
    readFileSync(
      fileURLToPath(new URL("../../../services/sandbox-manager/internal/" + file, import.meta.url)),
      "utf8",
    );
  it("names what the runtime broker really asks about", () => {
    // It may know fewer of them than this table.
    const asked = [
      ...broker("policy/policy.go").matchAll(/ Action = "(runtime\.[a-z]+\.[a-z]+)"/g),
    ].map((m) => m[1]);
    expect(asked.length).toBeGreaterThanOrEqual(4);
    expect(Object.values(actions).flatMap((a) => a.runtime ?? [])).toEqual(
      expect.arrayContaining(asked),
    );
  });
  it("makes the hash of a content as the runtime broker does", () => {
    const run = /^const SpecTag = "(.+)"$/m.exec(broker("domain/spec.go"))?.[1];
    expect(run).toMatch(/^agentforge\//);
    expect(broker("policy/policy.go")).toContain('canon.Hash("agentforge/"+string(a)+"/v1", c)');
    for (const { runtime, starts, hash_tag } of Object.values(actions))
      if (runtime) expect(hash_tag).toBe(starts ? run : `agentforge/${runtime}/v1`);
  });
  it.each(Object.entries(actions))("%s fits together", (name, about) => {
    // Only a tool says these itself.
    const { runtime, resource, risk, starts, mode, hash_tag } = about;
    const open = [runtime, resource, risk, starts, mode, hash_tag].map((x) => x === null);
    expect(new Set(open).size).toBe(1);
    expect(open[0]).toBe(name === "tool.invoke");
    // Whoever starts a program can touch every file of the workspace.
    if (about.starts) expect(about.risk).toBe("process_exec");
    if (about.risk) expect(lists.risks).toContain(about.risk);
    if (about.resource) expect(lists.resources).toContain(about.resource);
    if (mode) expect(lists.modes).toContain(mode);
    // Whoever has to be a person is one in this mode only.
    if (about.person_only) expect(mode).toBe("edit");
    expect(["always", "never", "optional"]).toContain(about.project);
    if (resource === "project") expect(about.project).toBe("always");
    // There is no attempt before the first one.
    if (about.previous_attempt) expect(about.run).toBe("attempt_for_permission");
    expect(["always", "for_permission", "attempt_for_permission", "never", "optional"]).toContain(
      about.run,
    );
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
      "project_id",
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

const id = (prefix: string, n = 1) => prefix + "_" + String(n).padStart(26, "0");
const without = (value: object, ...names: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => !names.includes(name)));
describe("question.v1", () => {
  const run = {
    schema_version: "1.0",
    question_id: id("qst"),
    ask: "now",
    action: "run.create",
    tenant_id: id("tnt"),
    project_id: id("prj"),
    principal_id: id("usr"),
    resource: { type: "workspace", id: id("wsp") },
    request_hash: "sha256:" + "0".repeat(64),
    starts: "program",
    run_id: id("run"),
    attempt_id: id("att"),
    asked_id: id("ask"),
  };
  const first = { ...without(run, "run_id", "attempt_id"), ask: "may_this_be", content: {} };
  const resumed = { ...run, action: "run.resume", previous_attempt_id: id("att", 2) };
  const settled = { ...without(run, "starts"), action: "run.settle" };
  const bare = without(run, "starts", "run_id", "attempt_id");
  const space = {
    ...bare,
    action: "workspace.create",
    resource: { type: "project", id: id("prj") },
  };
  const folder = {
    ...bare,
    action: "folder.open",
    project_id: null,
    resource: { type: "backend", id: id("bke") },
  };
  it.each<[string, object]>([
    ["right before a run", run],
    [
      "for a program that acts for nobody",
      { ...without(run, "asked_id"), principal_id: id("svc") },
    ],
    ["before the run has a name", first],
    [
      "before the new attempt has one",
      { ...without(resumed, "attempt_id"), ask: "may_this_be", content: {} },
    ],
    ["right before a run is resumed", resumed],
    ["about settling a run", settled],
    ["about a workspace", space],
    ["about a folder", folder],
  ])("accepts one %s", (_, question) => {
    expect(isQuestion(question), ajv.errorsText(isQuestion.errors)).toBe(true);
  });
  it.each<[string, object]>([
    // What a program can never say about itself or about anybody else.
    ["says in which mode it is judged", { ...run, mode: "agent" }],
    ["says who asked", { ...run, principal_type: "user" }],
    ["says that a person asked", { ...run, asked_by_person: true }],
    ["says how the organization is", { ...run, tenant: { state: "active" } }],
    ["says which role somebody has", { ...run, role: "org_owner" }],
    ["says how much is at stake", { ...run, risk: "read_only" }],
    ["names an environment", { ...run, environment_id: id("env") }],
    ["asks something else", { ...run, ask: "please" }],
    ["asks about a tool", { ...run, action: "tool.invoke" }],
    ["uses the words of the runtime", { ...run, action: "runtime.run.start" }],
    ["wants a permission for a run without a name", without(run, "run_id", "attempt_id")],
    ["wants one for a run without an attempt", without(run, "attempt_id")],
    ["wants one for an attempt without a run", without(run, "run_id")],
    ["wants one to resume a run without the new attempt", without(resumed, "attempt_id")],
    ["resumes without the attempt before", without(resumed, "previous_attempt_id")],
    ["begins with an attempt before", { ...run, previous_attempt_id: id("att", 2) }],
    ["does not say how the program is started", without(run, "starts")],
    ["starts something by settling", { ...settled, starts: "program" }],
    ["settles a run and does not say which attempt", without(settled, "attempt_id")],
    ["creates a workspace for a run", { ...space, run_id: id("run"), attempt_id: id("att") }],
    ["has no project", { ...run, project_id: null }],
    ["opens a folder for a project", { ...folder, project_id: id("prj") }],
    ["is about another kind of thing", { ...run, resource: space.resource }],
    [
      "has the ID of another kind of thing",
      { ...run, resource: { type: "workspace", id: id("prj") } },
    ],
    ["does not say what it is about when it asks whether it may be", without(first, "content")],
    ["brings the content again right before the step", { ...run, content: {} }],
    ["has an ID that is none", { ...run, question_id: "1" }],
  ])("refuses one that %s", (_, question) => {
    expect(isQuestion(question)).toBe(false);
  });
});
describe("asked.v1", () => {
  const asked = {
    schema_version: "1.0",
    asked_id: id("ask"),
    tenant_id: id("tnt"),
    principal_id: id("usr"),
    environment_id: id("env"),
    session_ref: "a".repeat(43),
    mfa_fresh: false,
    asked_at: "2027-01-04T10:00:00.25Z",
    expires_at: "2027-01-04T10:05:00.25Z",
    asked_hash: "sha256:" + "0".repeat(64),
  };
  it("accepts a record that a person asked", () => {
    expect(isAsked(asked), ajv.errorsText(isAsked.errors)).toBe(true);
    expect(isAsked({ ...asked, environment_id: null })).toBe(true);
  });
  it.each<[string, object]>([
    ["a program as the person", { ...asked, principal_id: id("svc") }],
    ["the ID of a session", { ...asked, session_ref: id("ses") }],
    ["a record without an end", without(asked, "expires_at")],
    ["silence about the second factor", without(asked, "mfa_fresh")],
    ["silence about the environment", without(asked, "environment_id")],
    ["only the class of an environment", { ...asked, environment_id: "staging" }],
    ["a second text for the same moment", { ...asked, asked_at: "2027-01-04T10:00:00.250Z" }],
    ["a member that nobody knows", { ...asked, approved: true }],
  ])("refuses %s", (_, record) => {
    expect(isAsked(record)).toBe(false);
  });
});
describe("ending.v1 and look.v1", () => {
  const ending = {
    schema_version: "1.0",
    tenant_id: id("tnt"),
    run_id: id("run"),
    attempt_id: id("att"),
  };
  const look = { schema_version: "1.0", tenant_id: id("tnt"), approval_id: id("apr") };
  const open = {
    schema_version: "1.0",
    approval_id: id("apr"),
    outcome: "open",
    expires_at: "2027-01-04T10:15:00Z",
  };
  const refused = { ...without(open, "expires_at"), outcome: "refused", code: "approval_refused" };
  it("accepts both messages and their answers", () => {
    expect(isEnding(ending), ajv.errorsText(isEnding.errors)).toBe(true);
    expect(isLook(look), ajv.errorsText(isLook.errors)).toBe(true);
    for (const outcome of ["noted", "not_found"])
      expect(isNoted({ schema_version: "1.0", attempt_id: id("att"), outcome })).toBe(true);
    for (const seen of [open, { ...open, outcome: "agreed" }, refused])
      expect(isSeen(seen), ajv.errorsText(isSeen.errors)).toBe(true);
  });
  it.each<[string, object]>([
    ["no run", without(ending, "run_id")],
    ["no attempt", without(ending, "attempt_id")],
    ["no organization", without(ending, "tenant_id")],
    ["a reason, which nobody asked for", { ...ending, reason: "The machine is gone." }],
  ])("refuses an ending with %s", (_, message) => {
    expect(isEnding(message)).toBe(false);
  });
  it.each<[string, object]>([
    ["no organization", without(look, "tenant_id")],
    ["the ID of a question", { ...look, approval_id: id("qst") }],
    ["a content", { ...look, content: {} }],
  ])("refuses a look with %s", (_, message) => {
    expect(isLook(message)).toBe(false);
  });
  it.each<[string, object]>([
    ["a yes without its end", without(open, "expires_at")],
    ["a no without its reason", without(refused, "code")],
    ["a no that looks like time is left", { ...refused, expires_at: open.expires_at }],
    ["a permission", { ...open, outcome: "permission" }],
    ["who has voted", { ...open, votes: 1 }],
  ])("refuses an answer with %s", (_, answer) => {
    expect(isSeen(answer)).toBe(false);
  });
});
describe("ends.v1 and refusals.v1", () => {
  it("nothing that is used up lasts longer than what it came out of", () => {
    const { seconds }: { seconds: Readonly<Record<string, number>> } = read("policy/ends.v1.json");
    expect(seconds).toEqual({
      asked: 300,
      permission: 60,
      same_question: 60,
      most_waiting: 600,
      most_approval: 86400,
      between_looks: 5,
    });
    const { maximum } = obligations.properties.approval_valid_seconds as { maximum?: number };
    expect(maximum).toBe(seconds.most_approval);
    const permission: { properties: { seconds_left: { maximum: number } } } = read(
      "policy/permission.v1.schema.json",
    );
    expect(permission.properties.seconds_left.maximum).toBe(seconds.permission);
  });
  it("each refusal says what it means and what helps", () => {
    const { refusals }: { refusals: Readonly<Record<string, { means: string; again: string }>> } =
      read("policy/refusals.v1.json");
    for (const [code, { means, again }] of Object.entries(refusals)) {
      expect(code).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
      expect(means).toMatch(/\.$/);
      expect(["later", "person", "never"]).toContain(again);
    }
    // Whatever is used up or over never comes back by asking again.
    for (const code of [
      "asked_used",
      "asked_ended",
      "approval_used",
      "approval_ended",
      "permission_ended",
    ])
      expect(refusals[code]?.again).toBe("person");
    // Asking again does not give anybody a role.
    expect(refusals.person_not_permitted?.again).toBe("never");
  });
});
describe("askers.v1", () => {
  type Roles = Readonly<Record<"organization" | "project", readonly string[]>>;
  const { actions }: { actions: Readonly<Record<string, Roles>> } = read("policy/askers.v1.json");
  const known: { actions: Readonly<Record<string, { runtime: string | null; project: string }>> } =
    read("policy/actions.v1.json");
  it("says for every step of the runtime who can ask for it, and for nothing else", () => {
    const steps = Object.entries(known.actions).filter(([, a]) => a.runtime !== null);
    expect(Object.keys(actions).sort()).toEqual(steps.map(([name]) => name).sort());
  });
  it("names only roles that exist, and never one that only looks on", () => {
    const { roles }: { roles: Roles } = read("authz/permission-matrix.v1.json");
    for (const [name, { organization, project }] of Object.entries(actions)) {
      for (const role of organization) expect(roles.organization, name).toContain(role);
      for (const role of project) expect(roles.project, name).toContain(role);
      expect(organization, name).toEqual(["org_owner", "org_admin"]);
      expect(project, name).not.toContain("project_viewer");
      // What belongs to no project has no role of one.
      if (known.actions[name]?.project === "never") expect(project, name).toEqual([]);
    }
  });
  it("whoever may settle a run may do more than start one", () => {
    expect(actions["run.settle"]?.project).toEqual(["project_admin", "project_maintainer"]);
    expect(actions["run.create"]?.project).toContain("project_developer");
  });
});
