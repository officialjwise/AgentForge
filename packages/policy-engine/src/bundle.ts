// Reads a bundle of rules. Whatever could hide a mistake is refused here, before the bundle judges anything.
import schema from "@agentforge/contracts/policy/bundle.v1.schema.json" with { type: "json" };
import type { Bundle, Rule, When } from "@agentforge/contracts/policy/v1";
import { actions } from "./actions.ts";
import { forBundles, forTheirs, Refused, sha256, step } from "./canonical.ts";
import { reader } from "./check.ts";
import { glob, size, type Glob } from "./paths.ts";
// What the engine finds by itself. No rule may look like one of these.
export const engineCodes = [
  "invalid_call",
  "mode_does_not_permit",
  "no_matching_rule",
  "no_possible_approver",
  "person_needed",
  "personal_workspace",
  "tenant_mismatch",
  "tenant_suspended",
  "too_much_work",
  "unknown_action",
] as const;
export type EngineCode = (typeof engineCodes)[number];
export interface ReadRule {
  readonly rule: Rule;
  readonly paths: readonly Glob[] | undefined;
  readonly except: readonly Glob[];
  readonly branches: readonly Glob[] | undefined;
}
export interface LoadedBundle {
  readonly bundle: Bundle;
  readonly hash: string;
}
const read = reader<Bundle>(schema);
// Everything in the globs is compared with every file of a call. This refuses most of what would be slow
// when the bundle is read. What is left is counted in every decision (work.ts).
const mostInGlobs = { platform: 1000, tenant: 300 } as const;
const rules = new WeakMap<LoadedBundle, readonly ReadRule[]>();
// Without one of these an opening rule would grow by itself with the next mode or the next kind of tool.
const named = ["actions", "subjects", "modes", "risks", "resources", "environments"] as const;
const grave = {
  risks: ["destructive", "credential_use"],
  environments: ["staging", "production"],
} as const;
const about = <T extends string>(list: readonly T[] | undefined, some: readonly T[]) =>
  !!list?.some((x) => some.includes(x));
const isGrave = (w: When) =>
  about(w.risks, grave.risks) || about(w.environments, grave.environments);
// A rule that can never hold protects nothing, and nobody would notice.
function neverHolds(w: When) {
  const about = w.actions?.map((a) => actions[a]);
  // An action of the runtime has one risk and one kind of thing, and only some of them start a program.
  const action = about?.every(
    (a) =>
      (a.risk && w.risks && !w.risks.includes(a.risk)) ||
      (a.starts === false && w.starts) ||
      (a.person_only && w.subjects && !w.subjects.includes("user")),
  );
  const branch =
    (w.branches ?? w.branch_names) && w.resources && !w.resources.includes("repository");
  return !!action || !!branch;
}
function inspect(rule: Rule, platform: boolean): string | undefined {
  const { effect, when, obligations: o = {} } = rule;
  if ((engineCodes as readonly string[]).includes(rule.id)) return "rule_id_reserved";
  if (neverHolds(when)) return "rule_never_holds";
  if (effect === "deny") return rule.obligations && "obligations_of_a_denial";
  if (platform && named.some((n) => !when[n])) return "rule_too_open";
  const approval = [
    o.approver_role,
    o.approver_count,
    o.separation_of_duties,
    o.approval_valid_seconds,
  ];
  if (effect === "allow") {
    if (approval.some((x) => x !== undefined)) return "approval_without_need";
    // These always take somebody's word, whatever a bundle says.
    if (isGrave(when) || about(when.risks, ["external_side_effect"])) return "never_simply_allowed";
    // A name is no proof of what is behind it.
    if (when.paths || when.branch_names || when.resource_ids) return "allowed_by_name";
    return;
  }
  return approval.includes(undefined) ? "approval_incomplete" : undefined;
}
export function loadBundle(value: unknown): LoadedBundle {
  // Only what the text says in the end counts. This decides beforehand how much of it is read.
  const claimed = Object(value) as { readonly scope?: unknown };
  const { text, value: bundle } = read(
    value,
    claimed.scope === "platform" ? forBundles : forTheirs,
  );
  if (bundle.scope !== "platform" && Buffer.byteLength(text) > forTheirs.bytes)
    throw new Refused("too_large");
  const ids = new Set<string>();
  let inGlobs = 0;
  const all = bundle.rules.map((rule, i): ReadRule => {
    const at = step("/rules", i);
    const problem = ids.has(rule.id) ? "rule_twice" : inspect(rule, bundle.scope === "platform");
    if (problem) throw new Refused(problem, at);
    ids.add(rule.id);
    const parsed = (name: "paths" | "except_paths" | "branch_names") =>
      rule.when[name]?.map((text, n) => {
        const parts = glob(text),
          here = step(step(at + "/when", name), n);
        if (!parts) throw new Refused("glob_invalid", here);
        inGlobs += size(parts);
        if (inGlobs > mostInGlobs[bundle.scope]) throw new Refused("too_many_globs", here);
        return parts;
      });
    return {
      rule,
      paths: parsed("paths"),
      except: parsed("except_paths") ?? [],
      branches: parsed("branch_names"),
    };
  });
  const loaded = Object.freeze({ bundle, hash: sha256(text) });
  rules.set(loaded, all);
  return loaded;
}
export const rulesOf = (loaded: LoadedBundle) => rules.get(loaded);
