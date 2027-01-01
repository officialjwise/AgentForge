// The authorization decision. It is a pure function of its input: no clock, no database, no
// network. Callers load the facts, and the same facts always give the same decision.
import source from "@agentforge/contracts/authz/permission-matrix.v1.json";
export const conditions = [
  // About a request to agree to a step: whoever asked or can agree; whoever can agree; whoever asked; and a
  // second factor that was just used, if the request wants one.
  "approval_mfa",
  "approval_party",
  "approval_requester",
  "approval_role",
  "approver_not_requester",
  "case_member",
  "handover_party",
  "managed_organization",
  "mfa_for_privileged_role",
  "mfa_fresh_15m",
  "no_self_elevation",
  "personal_owner",
  "personal_owner_gone",
  "production_change",
  "project_visible",
] as const;
export type Condition = (typeof conditions)[number];
export type Action = keyof typeof source.actions;
// The same names as in the matrix, as types. load() refuses a matrix that differs.
export const roleNames = {
  organization: ["org_owner", "org_admin", "security_admin", "billing_admin", "auditor", "member"],
  project: ["project_admin", "project_maintainer", "project_developer", "project_viewer"],
  // The last one belongs to the owner of a personal workspace, in the cases of that workspace.
  case: ["case_lead", "case_investigator", "case_viewer", "case_personal"],
} as const;
export type OrganizationRole = (typeof roleNames.organization)[number];
export type ProjectRole = (typeof roleNames.project)[number];
export type CaseRole = (typeof roleNames.case)[number];
export type Rule = {
  readonly allow: readonly string[];
  readonly conditions: readonly Condition[];
  readonly record: "always" | "denied";
};
export type Matrix = {
  readonly policy_version: string;
  readonly roles: Readonly<Record<"organization" | "project" | "case", readonly string[]>>;
  readonly privileged_roles: readonly string[];
  readonly grantable: Readonly<Record<string, readonly string[]>>;
  readonly service_actions: readonly string[];
  readonly actions: Readonly<Record<string, Rule>>;
};
// An unknown role, condition or action stops the process. A typing mistake must never read as
// a silent denial, and even less as a permission.
export function load(input: unknown): Matrix {
  const m = input as Matrix;
  const roles = new Set(Object.values(m.roles).flat());
  if (JSON.stringify(m.roles) !== JSON.stringify(roleNames)) throw Error("Matrix: roles");
  const known = (list: readonly string[], at: string) => {
    for (const r of list) if (!roles.has(r)) throw Error(`Matrix: unknown role ${r} in ${at}`);
    if (new Set(list).size !== list.length) throw Error("Matrix: repeated role in " + at);
  };
  if (!/^authz-\d{4}\.\d+$/.test(m.policy_version)) throw Error("Matrix: policy_version");
  known(m.privileged_roles, "privileged_roles");
  for (const [role, list] of Object.entries(m.grantable)) {
    known([role], "grantable");
    known(list, "grantable." + role);
  }
  for (const [action, rule] of Object.entries(m.actions)) {
    if (!/^[a-z_]+(\.[a-z_]+)+$/.test(action)) throw Error("Matrix: action name " + action);
    if (!rule.allow.length) throw Error("Matrix: nobody may " + action);
    known(rule.allow, action);
    for (const c of rule.conditions)
      if (!conditions.includes(c))
        throw Error(`Matrix: unknown condition ${String(c)} in ${action}`);
    if (!["always", "denied"].includes(rule.record)) throw Error("Matrix: record in " + action);
  }
  for (const a of m.service_actions)
    if (!m.actions[a]) throw Error("Matrix: unknown service action " + a);
  return m;
}
export const matrix = load(source);
export type Grant = {
  readonly role: string;
  readonly valid_from: number;
  readonly valid_until: number | null;
};
export type Facts = {
  readonly now: number;
  readonly principal: { readonly type: "user" | "service"; readonly id: string };
  readonly tenant_active: boolean;
  // Who governs the organization: one person alone, or people with roles. Any other value has the
  // rights of neither.
  readonly governance: "personal" | "managed";
  readonly grants: readonly Grant[];
  // Seconds since the epoch at which this session last proved a second factor.
  readonly mfa_at?: number | undefined;
  // Whose session must have proved a second factor at some point: holders of a privileged role
  // before they change anything, or everyone before they see anything.
  readonly mfa_required: "privileged_roles" | "everyone";
  readonly mfa_max_age: number;
  readonly service_actions?: readonly string[] | undefined;
  readonly project?: { readonly visibility: "organization" | "private" } | undefined;
  readonly environment_class?: string | undefined;
  readonly requested_by?: string | undefined;
  // The request to agree to a step that an action is about.
  readonly approval?:
    | {
        // Everybody who counts as having asked. If nobody does, nobody can do anything with it.
        readonly asked_by: readonly string[];
        readonly approver_role: readonly string[];
        readonly mfa: boolean;
      }
    | undefined;
  // About cases from before the organization was managed: where the person is now whose personal
  // workspace it was.
  readonly personal_owner?: "caller" | "member" | "gone" | undefined;
  // The person an action is about, and every role it would give or take away.
  readonly target?:
    { readonly principal_id?: string | undefined; readonly roles: readonly string[] } | undefined;
  // The addressed thing does not exist. Conditions about it are skipped, so the caller learns
  // that it is missing only when they would have been allowed to act on it.
  readonly missing?: boolean | undefined;
};
export type Reason =
  | "allowed"
  | "approver_is_requester"
  | "case_membership_required"
  | "grant_expired"
  | "mfa_required"
  | "no_grant"
  | "not_personal_owner"
  | "personal_owner_present"
  | "personal_workspace"
  | "role_not_grantable"
  | "role_not_permitted"
  | "self_change"
  | "service_not_permitted"
  | "tenant_suspended";
export type Decision = {
  readonly effect: "allow" | "deny";
  readonly reason_code: Reason;
  readonly policy_version: string;
  readonly obligations: readonly string[];
};
// Roles that see every project, private ones included.
export const oversight = ["org_owner", "org_admin", "security_admin", "auditor"];
// Roles that see which cases from the time of a personal workspace are still closed.
const guardians = ["org_owner", "security_admin"];
// Whether the caller proved a second factor a moment ago.
export const fresh = ({ now, mfa_at, mfa_max_age }: Facts) =>
  mfa_at !== undefined && mfa_at <= now + 60 && now - mfa_at <= mfa_max_age;
export function authorize(m: Matrix, action: string, f: Facts): Decision {
  const decide = (reason_code: Reason, obligations: string[] = []): Decision => ({
    effect: reason_code === "allowed" ? "allow" : "deny",
    reason_code,
    policy_version: m.policy_version,
    obligations,
  });
  const rule = m.actions[action];
  if (!rule) throw Error("Unknown action " + action);
  const valid = f.grants.filter(
    (g) => g.valid_from <= f.now && (g.valid_until === null || f.now < g.valid_until),
  );
  const held = new Set(valid.map((g) => g.role));
  if (f.governance !== "personal") held.delete("case_personal");
  if (f.principal.type === "service") {
    if (!f.tenant_active) return decide("tenant_suspended");
    return decide(
      m.service_actions.includes(action) &&
        f.service_actions?.includes(action) &&
        f.project?.visibility !== "private"
        ? "allowed"
        : "service_not_permitted",
    );
  }
  // Membership first: someone outside the organization learns nothing, not even its status.
  if (!valid.length) return decide(f.grants.length ? "grant_expired" : "no_grant");
  if (!f.tenant_active) return decide("tenant_suspended");
  // Nobody can do these alone, whatever their role.
  if (rule.conditions.includes("managed_organization") && f.governance !== "managed")
    return decide("personal_workspace");
  const roles = rule.allow.filter((r) => held.has(r));
  if (!roles.length)
    return decide(
      rule.conditions.includes("case_member") ? "case_membership_required" : "role_not_permitted",
    );
  const strict =
    f.mfa_required === "everyone" ||
    (rule.record === "always" && roles.every((r) => m.privileged_roles.includes(r)));
  if (strict && f.mfa_at === undefined) return decide("mfa_required");
  const asked = f.approval?.asked_by ?? [],
    can_agree = asked.length > 0 && f.approval!.approver_role.some((r) => held.has(r));
  for (const c of rule.conditions) {
    if (c === "project_visible") {
      if (
        f.project?.visibility === "private" &&
        ![...held].some((r) => oversight.includes(r) || m.roles.project.includes(r))
      )
        return decide("role_not_permitted");
    } else if (c === "case_member") {
      if (![...held].some((r) => m.roles.case.includes(r)))
        return decide("case_membership_required");
    } else if (c === "approver_not_requester") {
      const all = rule.conditions.includes("approval_role")
        ? asked
        : f.requested_by === undefined
          ? []
          : [f.requested_by];
      if (!f.missing && (!all.length || all.includes(f.principal.id)))
        return decide("approver_is_requester");
    } else if (c === "approval_role") {
      if (!f.missing && !can_agree) return decide("role_not_permitted");
    } else if (c === "approval_requester") {
      if (!f.missing && !asked.includes(f.principal.id)) return decide("role_not_permitted");
    } else if (c === "approval_party") {
      if (!f.missing && !can_agree && !asked.includes(f.principal.id))
        return decide("role_not_permitted");
    } else if (c === "personal_owner") {
      if (!f.missing && f.personal_owner !== "caller") return decide("not_personal_owner");
    } else if (c === "personal_owner_gone") {
      if (!f.missing && f.personal_owner !== "gone") return decide("personal_owner_present");
    } else if (c === "handover_party") {
      if (f.personal_owner !== "caller" && !guardians.some((r) => held.has(r)))
        return decide("role_not_permitted");
    } else if (c === "no_self_elevation") {
      if (!f.target) continue;
      if (f.target.principal_id === f.principal.id) return decide("self_change");
      const may = new Set([...held].flatMap((r) => m.grantable[r] ?? []));
      if (f.target.roles.some((r) => !may.has(r))) return decide("role_not_grantable");
    }
  }
  // Freshness is judged last, so nobody is sent to sign in again for something they may not do.
  for (const c of rule.conditions) {
    const needed =
      c === "mfa_fresh_15m" ||
      (c === "approval_mfa" && !f.missing && f.approval?.mfa !== false) ||
      (c === "mfa_for_privileged_role" &&
        f.target?.roles.some((r) => m.privileged_roles.includes(r))) ||
      (c === "production_change" && f.environment_class === "production");
    if (
      c === "production_change" &&
      f.environment_class === "production" &&
      !["org_owner", "org_admin", "project_admin"].some((r) => held.has(r))
    )
      return decide("role_not_permitted");
    if (needed && !fresh(f)) return decide("mfa_required");
  }
  return decide("allowed", action === "evidence.read_metadata" ? ["redact"] : []);
}
// What a role may do before most conditions are considered. For display only. Left out is what can
// never succeed in this organization, because one person governs it alone or never did.
export function permissions(
  m: Matrix,
  roles: readonly string[],
  { governance, personal_owner }: Pick<Facts, "governance" | "personal_owner">,
) {
  const converted = governance === "managed" && personal_owner !== undefined,
    own = personal_owner === "caller",
    held = roles.filter((r) => governance === "personal" || r !== "case_personal");
  const possible = (action: string) => {
    const asked = (c: Condition) => m.actions[action]!.conditions.includes(c);
    if (asked("managed_organization")) return governance === "managed";
    if (action === "organization.convert") return governance === "personal";
    // Nobody else is there who could agree, so no request is ever opened.
    if (action.startsWith("approval.")) return governance === "managed";
    if (!action.startsWith("case.handover.")) return true;
    if (asked("personal_owner")) return converted && own;
    if (asked("personal_owner_gone")) return converted && !own;
    if (asked("handover_party"))
      return converted && (own || guardians.some((r) => held.includes(r)));
    return converted;
  };
  return Object.keys(m.actions)
    .filter((a) => m.actions[a]!.allow.some((r) => held.includes(r)) && possible(a))
    .sort();
}
