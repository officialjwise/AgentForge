// Judges one call by the rules. The same call and the same rules always give the same decision: there is no
// clock, no chance and nothing from outside in here.
//
// Something about a call can be unknown, for example which files a program touches. A rule that holds back
// counts as soon as it may apply. A rule that opens counts only when it surely applies.
import type {
  ApproverRole,
  Decision,
  Mode,
  Obligations,
  Reason,
  Risk,
  Rule,
} from "@agentforge/contracts/policy/v1";
import { rulesOf, type EngineCode, type LoadedBundle, type ReadRule } from "./bundle.ts";
import { isCall, isRefusal, type Call, type Refusal, type Resource } from "./call.ts";
import { means, meansBelow, meansExactly, name, nearTo } from "./paths.ts";
// Changes whenever the same call and the same rules could be judged differently.
export const evaluator = "1";
// The most that a mode ever permits. No bundle goes beyond it.
const reads = ["read_only"] as const;
export const modes: Readonly<Record<Mode, readonly Risk[]>> = {
  ask: reads,
  plan: reads,
  edit: [...reads, "workspace_write"],
  agent: [
    ...reads,
    "workspace_write",
    "process_exec",
    "external_side_effect",
    "destructive",
    "credential_use",
  ],
  // Working without a person who looks on needs rules of its own, and there are none yet.
  autonomous: [],
  // Nothing tells the scanners of this mode from other programs yet. They come with Phase 8.
  security: reads,
  // Asking for a copy of evidence is a side effect. No default rule opens it yet.
  forensics: ["evidence_read", "external_side_effect"],
};
const roles: readonly ApproverRole[] = [
  "project_maintainer",
  "project_admin",
  "security_admin",
  "org_admin",
  "org_owner",
];

// Whether something holds: no, perhaps, yes.
type Fit = 0 | 1 | 2;
const one = <T>(list: readonly T[] | undefined, value: T): Fit =>
  !list || list.includes(value) ? 2 : 0;
// The files belong to the call and not to one resource: what is read in the workspace can go anywhere.
function files(call: Call) {
  const { paths } = call;
  if (typeof paths === "string") return (): Fit => (paths === "none" ? 0 : 1);
  const names = paths.list.map(name),
    near = nearTo(names);
  return ({ paths: globs = [], except }: ReadRule): Fit => {
    const some = near(globs);
    let fit: Fit = 0;
    for (const n of names) {
      if (some.some((g) => means(g, n)) && !except.some((g) => meansExactly(g, n))) return 2;
      if (!fit && paths.use === "below" && globs.some((g) => meansBelow(g, n))) fit = 1;
    }
    return fit;
  };
}
function branch({ rule: { when }, branches }: ReadRule, r: Resource): Fit {
  if (!when.branches && !branches) return 2;
  if (r.type !== "repository" || r.branch === "none") return 0;
  if (r.branch === "unknown") return 1;
  const { name: text, protected: guarded } = r.branch;
  if (!one(when.branches, guarded ? "protected" : "unprotected")) return 0;
  return !branches || branches.some((g) => means(g, name(text))) ? 2 : 0;
}
interface Found {
  readonly rule: Rule;
  readonly source: "platform" | "tenant";
  readonly fit: Fit;
}
type Judge = (r: Resource) => readonly Found[];
function judge(call: Call, all: readonly (ReadRule & Pick<Found, "source">)[]): Judge {
  const { action, subject, mode, risk, environment, budget } = call;
  const about = files(call);
  const where =
    environment === "none" ? "none" : environment === "unknown" ? undefined : environment.class;
  // What is the same for every resource. Most rules end here.
  const left = all.flatMap((read) => {
    const w = read.rule.when;
    const fit = Math.min(
      one(w.actions, action),
      one(w.subjects, subject.type),
      one(w.modes, mode),
      one(w.risks, risk),
      w.environments && !where ? 1 : where ? one(w.environments, where) : 2,
      w.budgets && budget === "unknown" ? 1 : budget === "unknown" ? 2 : one(w.budgets, budget),
    ) as Fit;
    if (!fit || (w.resources && !call.resources.some((r) => w.resources!.includes(r.type))))
      return [];
    const touches = read.paths ? about(read) : 2;
    return touches ? [{ read, fit: Math.min(fit, touches) as Fit }] : [];
  });
  return (r) =>
    left.flatMap(({ read, fit }) => {
      const { resources, resource_ids } = read.rule.when;
      const here = Math.min(
        fit,
        one(resources, r.type),
        one(resource_ids, r.id),
        branch(read, r),
      ) as Fit;
      return here ? [{ rule: read.rule, source: read.source, fit: here }] : [];
    });
}

// The strictest value of each counts.
function strictest(resources: readonly (readonly Found[])[]): Obligations {
  const said = [...new Set(resources.flat().map((f) => f.rule))].map((r) => r.obligations ?? {});
  const flag = (n: "redact_output" | "dry_run_only" | "require_mfa_fresh") =>
    said.some((o) => o[n]) ? { [n]: true as const } : {};
  const numbers = (n: "max_output_bytes" | "approver_count" | "approval_valid_seconds") =>
    said.flatMap((o) => o[n] ?? []);
  const bytes = numbers("max_output_bytes"),
    counts = numbers("approver_count"),
    seconds = numbers("approval_valid_seconds");
  const lists = said.flatMap((o) => (o.approver_role ? [o.approver_role] : []));
  // This is the only one that gives something. So it takes a rule of the platform that surely applies, for
  // every resource, and no rule that may apply and says the opposite.
  const says = (f: Found, policy: "none" | "declared") =>
    f.rule.obligations?.egress_policy === policy;
  const open = resources.every(
    (found) =>
      found.some((f) => f.source === "platform" && f.fit === 2 && says(f, "declared")) &&
      !found.some((f) => says(f, "none")),
  );
  return {
    ...flag("redact_output"),
    ...flag("dry_run_only"),
    ...flag("require_mfa_fresh"),
    ...(bytes.length ? { max_output_bytes: Math.min(...bytes) } : {}),
    egress_policy: open ? "declared" : "none",
    ...(lists.length
      ? {
          approver_role: roles.filter((r) => lists.every((l) => l.includes(r))),
          approver_count: Math.max(...counts),
          separation_of_duties: said.some((o) => o.separation_of_duties),
          approval_valid_seconds: Math.min(...seconds),
        }
      : {}),
  };
}
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function reasons(found: readonly Found[]): Reason[] {
  const all = new Map<string, Reason>();
  for (const { rule, source, fit } of found) {
    const key = source + ":" + rule.id;
    all.set(key, { source, code: rule.id, certain: fit === 2 || !!all.get(key)?.certain });
  }
  return [...all.values()];
}
const named = ({ bundle: { bundle_id, version, scope }, hash }: LoadedBundle) =>
  Object.freeze({ bundle_id, version, scope, hash });

export function evaluate(
  call: Call | Refusal,
  platform: LoadedBundle,
  tenant?: LoadedBundle,
): Decision {
  const rules = rulesOf(platform),
    more = tenant && rulesOf(tenant);
  // Without the platform's rules there is no decision, so nothing may happen either.
  if (!rules || platform.bundle.scope !== "platform")
    throw TypeError("The platform's bundle is missing");
  if (tenant && (!more || tenant.bundle.scope !== "tenant"))
    throw TypeError("This is no bundle of an organization");
  const theirs = isCall(call) && tenant?.bundle.tenant_id === call.tenant.id;
  const decide = (
    effect: Decision["effect"],
    why: readonly Reason[],
    obligations: Obligations = {},
  ) =>
    Object.freeze({
      schema_version: "1.0",
      evaluator,
      effect,
      reasons: Object.freeze(
        [...why]
          .sort((a, b) => order(a.source, b.source) || order(a.code, b.code))
          .map((r) => Object.freeze(r)),
      ),
      obligations: Object.freeze(obligations),
      bundles: Object.freeze([platform, ...(tenant && theirs ? [tenant] : [])].map(named)),
    } as const);
  const own = (code: EngineCode, certain = true): Reason => ({ source: "engine", code, certain });
  if (!isCall(call))
    return decide("deny", [
      own(isRefusal(call) && call.refused === "unknown_action" ? "unknown_action" : "invalid_call"),
    ]);
  const strangers =
    (tenant && !theirs) || call.resources.some((r) => r.tenant_id !== call.tenant.id);
  const wrong = [
    ...(call.tenant.state === "active" ? [] : [own("tenant_suspended")]),
    ...(strangers ? [own("tenant_mismatch")] : []),
    ...(modes[call.mode].includes(call.risk) ? [] : [own("mode_does_not_permit")]),
  ];
  if (wrong.length) return decide("deny", wrong);

  const at = judge(call, [
    ...rules.map((r) => ({ ...r, source: "platform" as const })),
    ...(more ?? []).map((r) => ({ ...r, source: "tenant" as const })),
  ]);
  const found = call.resources.map(at);
  const opens = (f: Found) => f.source === "platform" && f.rule.effect !== "deny";
  const denied = found.flat().filter((f) => f.rule.effect === "deny");
  const closed = found.filter((all) => !all.some((f) => opens(f) && f.fit === 2));
  if (denied.length || closed.length)
    return decide("deny", [
      ...reasons(denied),
      ...(closed.length
        ? [
            own(
              "no_matching_rule",
              closed.some((all) => !all.some(opens)),
            ),
          ]
        : []),
    ]);
  // What only may apply counts here too, so that knowing less never leaves an obligation out.
  const flat = found.flat(),
    obligations = strictest(found);
  const asking = flat.filter((f) => f.rule.effect === "require_approval");
  if (!asking.length) return decide("allow", reasons(flat), obligations);
  if (!obligations.approver_role?.length)
    return decide("deny", [own("no_possible_approver"), ...reasons(asking)]);
  // Nobody else is there who could agree.
  if (call.tenant.kind === "personal" && obligations.separation_of_duties)
    return decide("deny", [own("personal_workspace"), ...reasons(asking)]);
  return decide("require_approval", reasons(flat), {
    ...obligations,
    approver_role: Object.freeze(obligations.approver_role),
  });
}
