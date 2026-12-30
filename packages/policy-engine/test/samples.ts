// Made-up calls for the tests. None of the IDs belongs to anybody.
import assert from "node:assert/strict";
import standard from "@agentforge/contracts/policy/bundles/platform-default.v1.json" with { type: "json" };
import type {
  Bundle,
  Decision,
  Effect,
  EnvironmentClass,
  Risk,
} from "@agentforge/contracts/policy/v1";
import {
  evaluate,
  loadBundle,
  pinTool,
  prepare,
  type Branch,
  type Call,
  type Facts,
  type LoadedBundle,
  type PathUse,
  type PinnedTool,
  type Refusal,
  type Resource,
} from "../src/index.ts";
const thorough = Number(process.env.THOROUGH ?? 1);
// How often a test with made-up values runs, and with which ones. An ordinary run always tries the same
// ones, so it fails when the code changed and never by chance. THOROUGH=10 tries ten times as many, and new
// ones each time. To repeat a failure from there, put the seed that it names in place of Date.now().
export const runs = (times: number) => ({
  numRuns: times * thorough,
  seed: thorough > 1 ? Date.now() % 2 ** 31 : 20261225,
});
// A comparison says little about something that hardly ever comes up. The shares are what the generators gave
// on average with 40 seeds. Less than half of a share is never chance: the generators or the engine changed.
export function oftenEnough<What extends string>(
  seen: Record<What, number>,
  shares: Record<What, number>,
  { numRuns, seed }: ReturnType<typeof runs>,
) {
  for (const what in shares)
    assert.ok(
      seen[what] > (numRuns * shares[what]) / 2,
      `${what}: ${seen[what]} of ${numRuns}, usually ${shares[what] * 100} in 100, seed ${seed}`,
    );
}
export const id = (prefix: string, n = 1) => prefix + "_" + String(n).padStart(26, "0");
export const tnt = id("tnt");
export const bundle = standard as unknown as Bundle;
export const rules = loadBundle(bundle);

const known = new Map<string, PinnedTool>();
// One tool for every risk and every way to speak about files.
export function tool(
  risk: Risk,
  paths: PathUse = risk === "process_exec" ? "unknown" : "none",
  starts: PinnedTool["starts"] = risk === "process_exec" ? "program" : "none",
) {
  const tool_name = risk + "." + paths + "." + starts;
  const files = {
    type: "array",
    maxItems: 1000,
    items: { type: "string", format: "workspace-path" },
  };
  const made =
    known.get(tool_name) ??
    pinTool({
      server_id: id("mcp"),
      server_version: "1.0.0",
      tool_name,
      risk,
      paths,
      starts,
      input_schema: {
        type: "object",
        properties: {
          note: { type: "string" },
          ...(paths === "named" || paths === "below" ? { files } : {}),
        },
      },
    });
  known.set(tool_name, made);
  return made;
}
export const environment = (kind: EnvironmentClass) => ({ class: kind, id: id("env") });
export const thing = (type: Exclude<Resource["type"], "repository">, n = 1): Resource => {
  const prefix = {
    workspace: "wsp",
    database: "dbs",
    case: "case",
    external: "ext",
    project: "prj",
    backend: "bke",
  }[type];
  return { type, id: id(prefix, n), tenant_id: tnt };
};
export const repository = (
  branch: Branch = { name: "forge/task-1", protected: false },
  n = 1,
): Resource => ({ type: "repository", id: id("rep", n), tenant_id: tnt, branch });

const common = {
  tenant: { id: tnt, state: "active", kind: "managed" },
  project_id: id("prj"),
  subject: { type: "agent", principal_id: id("usr") },
  mode: "agent",
  resources: [thing("workspace")],
  environment: "none",
  run: { run_id: id("run"), attempt_id: id("att") },
  budget: "within",
} as const;
// Somebody's agent reads one file of its workspace, unless the test says something else.
export const invoke = (change: Partial<Facts> = {}): Facts => ({
  action: "tool.invoke",
  tool: tool("read_only", "named"),
  arguments: { files: ["src/a.ts"] },
  ...common,
  ...change,
});
export const create = (change: Partial<Facts> = {}): Facts => ({
  action: "run.create",
  request_hash: "sha256:" + "0".repeat(64),
  starts: "program",
  ...common,
  ...change,
});
// The other steps of the runtime. For two of them it takes a person.
const person = { mode: "edit", subject: { type: "user", principal_id: id("usr") } } as const;
const request_hash = "sha256:" + "0".repeat(64);
export const steps = {
  "run.create": create,
  "run.resume": (change: Partial<Facts> = {}) =>
    create({
      action: "run.resume",
      run: { run_id: id("run"), attempt_id: id("att", 2) },
      previous_attempt_id: id("att"),
      ...change,
    }),
  "run.settle": (change: Partial<Facts> = {}): Facts => ({
    action: "run.settle",
    request_hash,
    ...common,
    ...person,
    ...change,
  }),
  "workspace.create": (change: Partial<Facts> = {}): Facts => ({
    action: "workspace.create",
    request_hash,
    ...common,
    run: null,
    resources: [thing("project")],
    ...change,
  }),
  "folder.open": (change: Partial<Facts> = {}): Facts => ({
    action: "folder.open",
    request_hash,
    ...common,
    ...person,
    project_id: null,
    run: null,
    resources: [thing("backend")],
    ...change,
  }),
} as const;
export function made(facts: Facts): Call {
  const call = prepare(facts);
  if ("refused" in call) throw Error(call.refused + " at " + call.at);
  return call;
}
export const refused = (facts: unknown): Refusal => {
  const call = prepare(facts as Facts);
  if (!("refused" in call)) throw Error("not refused");
  return call;
};
export const decide = (facts: Facts, tenant?: LoadedBundle, platform = rules): Decision =>
  evaluate(made(facts), platform, tenant);
// "protected_files" certainly has a part, "protected_files?" only may have one.
export const codes = ({ reasons }: Decision) =>
  reasons.map(({ code, certain }) => code + (certain ? "" : "?"));

const rank: Record<Effect, number> = { allow: 0, require_approval: 1, deny: 2 };
// Whether the first decision allows nothing that the second one does not.
export function noWeaker(a: Decision, b: Decision) {
  const x = a.obligations,
    y = b.obligations;
  if (a.effect === "deny") return true;
  const flags = ["redact_output", "dry_run_only", "require_mfa_fresh"] as const;
  return (
    rank[a.effect] >= rank[b.effect] &&
    flags.every((f) => !y[f] || !!x[f]) &&
    (x.max_output_bytes ?? Infinity) <= (y.max_output_bytes ?? Infinity) &&
    (x.egress_policy === "none" || y.egress_policy === "declared") &&
    (b.effect === "allow" ||
      (x.approver_role!.every((r) => y.approver_role!.includes(r)) &&
        x.approver_count! >= y.approver_count! &&
        x.approval_valid_seconds! <= y.approval_valid_seconds!)) &&
    (a.high_risk || !b.high_risk)
  );
}
