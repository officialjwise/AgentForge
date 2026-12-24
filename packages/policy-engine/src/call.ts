// One exact call, made once out of facts and never changed after that. The decision and the fingerprint
// come from the same call, so they cannot be about two different things.
import type {
  Action,
  EnvironmentClass,
  Mode,
  ResourceType,
  Risk,
  Subject,
} from "@agentforge/contracts/policy/v1";
import { canonical, frozen, Refused, step, type Json, type Limits } from "./canonical.ts";
import { id, only, reader } from "./check.ts";
import { plain } from "./paths.ts";
import { checkOf, type PinnedTool } from "./tool.ts";
export type Branch =
  | { readonly name: string; readonly protected: boolean }
  // No branch has to do with it, or nobody knows which one.
  | "none"
  | "unknown";
export type Resource =
  | {
      readonly type: "repository";
      readonly id: string;
      readonly tenant_id: string;
      readonly branch: Branch;
    }
  | {
      readonly type: Exclude<ResourceType, "repository">;
      readonly id: string;
      readonly tenant_id: string;
    };
// Whoever asks states these from their own records, and never from what the model or the client says.
export interface Facts {
  readonly action: Action;
  // For tool.invoke.
  readonly tool?: PinnedTool;
  readonly arguments?: unknown;
  // For run.create: the fingerprint of the run's specification. Nobody works it out again here.
  readonly spec_hash?: string;
  readonly tenant: {
    readonly id: string;
    readonly state: "active" | "suspended" | "pending_deletion";
    readonly kind: "managed" | "personal";
  };
  // An agent acts for the person who started its run.
  readonly subject: { readonly type: Subject; readonly principal_id: string };
  readonly mode: Mode;
  readonly resources: readonly Resource[];
  readonly environment:
    { readonly class: EnvironmentClass; readonly id: string } | "none" | "unknown";
  readonly run: { readonly run_id: string; readonly attempt_id: string } | null;
  readonly budget: "within" | "exhausted" | "not_tracked" | "unknown";
}
export interface Call extends Omit<Facts, "tool" | "arguments" | "spec_hash"> {
  readonly risk: Risk;
  readonly tool: Pick<
    PinnedTool,
    "server_id" | "server_version" | "tool_name" | "schema_sha256"
  > | null;
  // Checked, with the defaults of the schema. Exactly this goes to the tool, and nothing else.
  readonly arguments: Json;
  readonly paths:
    { readonly use: "named" | "below"; readonly list: readonly string[] } | "none" | "unknown";
}
// It names no value, because arguments can hold secrets.
export interface Refusal {
  readonly refused: string;
  readonly at: string;
}
const actions: readonly string[] = ["tool.invoke", "run.create"];
const place = { id: id("[a-z]{3,4}"), tenant_id: id("tnt") };
const branch = {
  anyOf: [
    only({
      name: { type: "string", minLength: 1, maxLength: 255 },
      protected: { type: "boolean" },
    }),
    { enum: ["none", "unknown"] },
  ],
};
const room: Limits = { depth: 8, bytes: 128 * 1024 };
const read = reader<Omit<Facts, "tool" | "arguments">>(
  only(
    {
      action: { type: "string", pattern: "^[a-z_]+(\\.[a-z_]+)+$", maxLength: 100 },
      spec_hash: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
      tenant: only({
        id: id("tnt"),
        state: { enum: ["active", "suspended", "pending_deletion"] },
        kind: { enum: ["managed", "personal"] },
      }),
      subject: {
        anyOf: [
          only({ type: { enum: ["user", "agent"] }, principal_id: id("usr") }),
          only({ type: { const: "service" }, principal_id: id("svc") }),
        ],
      },
      mode: { enum: ["ask", "plan", "edit", "agent", "autonomous", "security", "forensics"] },
      resources: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        items: {
          anyOf: [
            only({ type: { const: "repository" }, ...place, branch }),
            only({ type: { const: "workspace" }, ...place, id: id("wsp") }),
            only({ type: { const: "case" }, ...place, id: id("case") }),
            only({ type: { enum: ["database", "external"] }, ...place }),
          ],
        },
      },
      environment: {
        anyOf: [
          only({
            class: { enum: ["development", "test", "staging", "production"] },
            id: id("env"),
          }),
          { enum: ["none", "unknown"] },
        ],
      },
      run: { anyOf: [only({ run_id: id("run"), attempt_id: id("att") }), { type: "null" }] },
      budget: { enum: ["within", "exhausted", "not_tracked", "unknown"] },
    },
    ["spec_hash"],
  ),
  room,
);
// As the Git provider names it, without "refs/heads/". The rules know no other spelling.
const branchName = (name: string) =>
  plain(name) && !/[ ~^?*[]|@\{/.test(name) && !/^(?:-|refs\/|@$)/.test(name);
// The same for the files: how many, and how long all of their paths are together.
const mostPaths = 500,
  longestPaths = 64 * 1024;

function make(facts: Facts): Call {
  const { tool, arguments: given, ...rest } = Object(facts) as Facts;
  const { spec_hash, action, resources, ...others } = read(rest).value;
  if (!actions.includes(action)) throw new Refused("unknown_action", "/action");
  const keys = new Set<string>();
  const sorted = resources
    .map((r, i) => {
      const about = "branch" in r ? r.branch : null,
        at = step("/resources", i);
      const name = typeof about === "object" && about ? about.name : null;
      if (name !== null && !branchName(name))
        throw new Refused("branch_not_plain", at + "/branch/name");
      const key = JSON.stringify([r.type, r.id, name ?? about, name !== null]);
      if (keys.has(key)) throw new Refused("resource_twice", at);
      keys.add(key);
      return { r, text: canonical(r, room) };
    })
    .sort((a, b) => (a.text < b.text ? -1 : 1))
    .map(({ r }) => r);
  const common = { ...others, resources: Object.freeze(sorted) };
  if (action === "run.create") {
    if (tool !== undefined || given !== undefined)
      throw new Refused("unknown_member", tool === undefined ? "/arguments" : "/tool");
    if (!spec_hash) throw new Refused("missing_member", "/spec_hash");
    // A run is there to run programs.
    const risk = "process_exec";
    return {
      ...common,
      action,
      risk,
      tool: null,
      arguments: frozen(canonical({ spec_hash }, room)),
      paths: "unknown",
    };
  }
  if (spec_hash !== undefined) throw new Refused("unknown_member", "/spec_hash");
  const check = checkOf(tool);
  if (!tool || !check) throw new Refused("tool_not_pinned", "/tool");
  const { arguments: checked, paths } = check(given);
  if (paths.length > mostPaths || paths.join("").length > longestPaths)
    throw new Refused("too_many_paths", "/arguments");
  const { server_id, server_version, tool_name, schema_sha256, risk, paths: use } = tool;
  return {
    ...common,
    action,
    risk,
    tool: Object.freeze({ server_id, server_version, tool_name, schema_sha256 }),
    arguments: checked,
    // A tool that is about files and is told none decides by itself.
    paths:
      use === "none" || use === "unknown"
        ? use
        : paths.length
          ? Object.freeze({ use, list: Object.freeze(paths) })
          : "unknown",
  };
}
const calls = new WeakSet<object>(),
  refusals = new WeakSet<object>();
export function prepare(facts: Facts): Call | Refusal {
  try {
    const call = Object.freeze(make(facts));
    calls.add(call);
    return call;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    const refusal = Object.freeze({ refused: e.code, at: e.at });
    refusals.add(refusal);
    return refusal;
  }
}
const isIn = (known: WeakSet<object>, x: unknown) =>
  typeof x === "object" && x !== null && known.has(x);
export const isCall = (x: unknown): x is Call => isIn(calls, x);
export const isRefusal = (x: unknown): x is Refusal => isIn(refusals, x);
