// One exact call, made once out of facts and never changed after that. The decision and the fingerprint
// come from the same call, so they cannot be about two different things.
import type {
  Action,
  EnvironmentClass,
  Mode,
  ResourceType,
  Risk,
  Subject,
  Way,
} from "@agentforge/contracts/policy/v1";
import { actions, isAction } from "./actions.ts";
import { canonical, frozen, Refused, step, type Json, type Limits } from "./canonical.ts";
import { id, only, reader } from "./check.ts";
import { length, name as named, type Name } from "./paths.ts";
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
  // For everything else: the hash that the runtime made over what it is about to do. For a run it is the
  // spec_hash. Nobody works it out again here.
  readonly request_hash?: string;
  // For a run: how its program is started.
  readonly starts?: Way;
  // For run.resume: the attempt that this one follows. The hash does not contain it.
  readonly previous_attempt_id?: string;
  readonly tenant: {
    readonly id: string;
    readonly state: "active" | "suspended" | "pending_deletion";
    readonly kind: "managed" | "personal";
  };
  // It decides who may agree. null: it belongs to no project, or a tool is about something else.
  readonly project_id: string | null;
  // Who asked for exactly this step. An agent acts for the person who started its run, and it is an agent
  // all the same. unknown: nobody has a record of it. Then nothing is opened.
  readonly subject: { readonly type: Subject | "unknown"; readonly principal_id: string };
  readonly mode: Mode;
  readonly resources: readonly Resource[];
  readonly environment:
    { readonly class: EnvironmentClass; readonly id: string } | "none" | "unknown";
  // The attempt is null only when a run is resumed and the new one does not exist yet.
  readonly run: { readonly run_id: string; readonly attempt_id: string | null } | null;
  readonly budget: "within" | "exhausted" | "not_tracked" | "unknown";
}
type OfTheKind = "tool" | "arguments" | "request_hash" | "starts" | "previous_attempt_id";
export interface Call extends Omit<Facts, OfTheKind> {
  readonly risk: Risk;
  // none: it starts no program.
  readonly starts: Way | "none" | "unknown";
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
const longestBranch = 255;
const place = { id: id("[a-z]{3,4}"), tenant_id: id("tnt") };
const branch = {
  anyOf: [
    only({
      name: { type: "string", minLength: 1, maxLength: longestBranch },
      protected: { type: "boolean" },
    }),
    { enum: ["none", "unknown"] },
  ],
};
const room: Limits = { depth: 8, bytes: 128 * 1024, values: 5000 };
const read = reader<Omit<Facts, "tool" | "arguments">>(
  only(
    {
      action: { type: "string", pattern: "^[a-z_]+(\\.[a-z_]+)+$", maxLength: 100 },
      request_hash: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" },
      starts: { enum: ["program", "shell", "terminal"] },
      previous_attempt_id: id("att"),
      tenant: only({
        id: id("tnt"),
        state: { enum: ["active", "suspended", "pending_deletion"] },
        kind: { enum: ["managed", "personal"] },
      }),
      project_id: { anyOf: [id("prj"), { type: "null" }] },
      subject: {
        anyOf: [
          only({ type: { enum: ["user", "agent"] }, principal_id: id("usr") }),
          only({ type: { const: "service" }, principal_id: id("svc") }),
          only({ type: { const: "unknown" }, principal_id: id("usr", "svc") }),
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
            only({ type: { const: "project" }, ...place, id: id("prj") }),
            only({ type: { const: "backend" }, ...place, id: id("bke") }),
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
      run: {
        anyOf: [
          only({ run_id: id("run"), attempt_id: { anyOf: [id("att"), { type: "null" }] } }),
          { type: "null" },
        ],
      },
      budget: { enum: ["within", "exhausted", "not_tracked", "unknown"] },
    },
    ["request_hash", "starts", "previous_attempt_id"],
  ),
);
// As the Git provider names it, without "refs/heads/". The rules know no other spelling.
function branchName(text: string) {
  const name = named(text),
    known = !/[ ~^?*[]|@\{/.test(text) && !/^(?:-|refs\/|@$)/.test(text);
  return known && name && length(name) <= longestBranch ? name : undefined;
}
// The names in the form in which the rules compare them.
export interface Names {
  readonly files: readonly Name[];
  readonly branches: ReadonlyMap<Resource, Name>;
}

function make(facts: Facts): readonly [Call, Names] {
  const { tool, arguments: given, ...rest } = Object(facts) as Facts;
  const { request_hash, starts, previous_attempt_id, action, resources, ...others } = read(
    rest,
    room,
  ).value;
  if (!isAction(action)) throw new Refused("unknown_action", "/action");
  const about = actions[action];
  const keys = new Set<string>(),
    branches = new Map<Resource, Name>();
  const sorted = resources
    .map((r, i) => {
      const branch = "branch" in r ? r.branch : null,
        at = step("/resources", i);
      const name = typeof branch === "object" && branch ? branch.name : null;
      if (name !== null) {
        const read = branchName(name);
        if (!read) throw new Refused("branch_not_plain", at + "/branch/name");
        branches.set(r, read);
      }
      const key = JSON.stringify([r.type, r.id, name ?? branch, name !== null]);
      if (keys.has(key)) throw new Refused("resource_twice", at);
      keys.add(key);
      return { r, text: canonical(r, room) };
    })
    .sort((a, b) => (a.text < b.text ? -1 : 1))
    .map(({ r }) => r);
  const common = { ...others, resources: Object.freeze(sorted) };
  // Each kind of call has members of its own, and one that is there without a reason is a mistake.
  const own = (name: string, value: unknown, wanted: boolean) => {
    if ((value !== undefined) !== wanted)
      throw new Refused(wanted ? "missing_member" : "unknown_member", step("", name));
  };
  own("request_hash", request_hash, about.runtime !== null);
  own("starts", starts, about.starts === true);
  own("previous_attempt_id", previous_attempt_id, about.previous_attempt);
  if (about.project === "always" && !common.project_id)
    throw new Refused("project_missing", "/project_id");
  if (about.project === "never" && common.project_id)
    throw new Refused("project_not_possible", "/project_id");
  // A project that something is about is the one to which it belongs.
  if (sorted.some((r) => r.type === "project" && r.id !== common.project_id))
    throw new Refused("project_contradicts", "/project_id");
  if ((about.run === "always" || about.run === "attempt_for_permission") && !common.run)
    throw new Refused("run_missing", "/run");
  if (about.run === "never" && common.run) throw new Refused("run_not_possible", "/run");
  if (common.run?.attempt_id === null && about.run !== "attempt_for_permission")
    throw new Refused("attempt_missing", "/run/attempt_id");
  if (about.risk) {
    own("tool", tool, false);
    own("arguments", given, false);
    // Exactly one of these. With a second one nobody could say which of them the hash is about.
    if (sorted.filter((r) => r.type === about.resource).length !== 1)
      throw new Refused("resource_missing", "/resources");
    if (previous_attempt_id && previous_attempt_id === common.run?.attempt_id)
      throw new Refused("attempt_twice", "/previous_attempt_id");
    const call: Call = {
      ...common,
      action,
      risk: about.risk,
      starts: starts ?? "none",
      tool: null,
      arguments: frozen(
        canonical({ request_hash, ...(previous_attempt_id ? { previous_attempt_id } : {}) }, room),
      ),
      // Nobody can tell which files a program touches. The others are about no single file.
      paths: about.starts ? "unknown" : "none",
    };
    return [call, { files: [], branches }];
  }
  const check = checkOf(tool);
  if (!tool || !check) throw new Refused("tool_not_pinned", "/tool");
  const { arguments: checked, paths: files } = check(given);
  const list = files.map((f) => f.exact.text);
  const { server_id, server_version, tool_name, schema_sha256, risk, paths: use } = tool;
  const call: Call = {
    ...common,
    action,
    risk,
    starts: tool.starts,
    tool: Object.freeze({ server_id, server_version, tool_name, schema_sha256 }),
    arguments: checked,
    // A tool that is about files and is told none decides by itself.
    paths:
      use === "none" || use === "unknown"
        ? use
        : list.length
          ? Object.freeze({ use, list: Object.freeze(list) })
          : "unknown",
  };
  return [call, { files, branches }];
}
const calls = new WeakMap<object, Names>(),
  refusals = new WeakSet<object>();
export function prepare(facts: Facts): Call | Refusal {
  try {
    const [call, names] = make(facts);
    calls.set(Object.freeze(call), names);
    return call;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    const refusal = Object.freeze({ refused: e.code, at: e.at });
    refusals.add(refusal);
    return refusal;
  }
}
const isIn = (known: Pick<WeakSet<object>, "has">, x: unknown) =>
  typeof x === "object" && x !== null && known.has(x);
export const isCall = (x: unknown): x is Call => isIn(calls, x);
export const namesOf = (call: Call) => calls.get(call)!;
// Whether somebody may get a permission for it. A run is asked about before it exists, and a permission that
// names no run would fit every one.
export const isComplete = (call: Call) =>
  !actions[call.action].run.endsWith("for_permission") || !!call.run?.attempt_id;
export const isRefusal = (x: unknown): x is Refusal => isIn(refusals, x);
