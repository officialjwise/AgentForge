import { matrixRow, verbsFor, verbsOf, type Verb } from "./matrix";
import { ROLES, type RoleId } from "./roles";
import type { Approval, Principal } from "./types";

/**
 * Simulated decisions for the isolated fixture preview. These mirror the rules of
 * docs/security/platform-administration.md (matrix section 6, action classes section 4,
 * separation of duty section 5) so the preview can show why something is unavailable. They are
 * NOT enforcement: the administration API (3C) decides every request on the server, and a browser
 * result never counts as evidence that the server refuses or allows anything.
 */

export type DecisionCode =
  | "allowed"
  | "role_not_permitted"
  | "self_approval_prohibited"
  | "self_grant_prohibited"
  | "action_prohibited"
  | "independent_approver_unavailable"
  | "single_operator_cooling_off"
  | "role_conflict"
  | "principal_inactive"
  | "consent_missing"
  | "consent_expired"
  | "consent_denied"
  | "stale_revision"
  | "invalid_value"
  | "reason_required"
  | "not_in_matrix"
  | "governed_activation_only"
  | "secret_never_readable"
  | "protected_control"
  | "owner_decision_pending";

export interface Decision {
  ok: boolean;
  code: DecisionCode;
  /** Plain explanation for the person. */
  message: string;
  /** Matrix row the decision rests on, if any. */
  row?: number;
}

export const CODE_TEXT: Record<DecisionCode, string> = {
  allowed: "Allowed",
  role_not_permitted: "Your roles hold no permission for this action",
  self_approval_prohibited: "You cannot approve your own proposal (class D)",
  self_grant_prohibited: "You cannot grant or widen your own authority (class D)",
  action_prohibited: "Prohibited in every configuration (class D)",
  independent_approver_unavailable:
    "No genuinely independent approver is available (class C never falls back to self-approval)",
  single_operator_cooling_off: "Single-operator mode: cooling-off period applies",
  role_conflict: "The role combination is not allowed",
  principal_inactive: "The principal is not active",
  consent_missing: "No live consent grant",
  consent_expired: "The consent grant expired",
  consent_denied: "The tenant denied consent",
  stale_revision: "The value changed since you started editing",
  invalid_value: "The value is not valid",
  reason_required: "A reason is required",
  not_in_matrix: "No matrix row defines this action yet",
  governed_activation_only: "Only governed activation of a reviewed version is allowed",
  secret_never_readable: "Secrets are write or rotate only; never readable",
  protected_control: "Protected control: no setting can disable it",
  owner_decision_pending: "The value is an open owner decision; it cannot be set here",
};

export function rolesText(roles: readonly RoleId[]): string {
  return roles.map((r) => ROLES[r].label).join(", ") || "no role";
}

const ok = (row?: number): Decision => ({
  ok: true,
  code: "allowed",
  message: "Allowed by the matrix (simulated).",
  row,
});

function deny(code: DecisionCode, message: string, row?: number): Decision {
  return { ok: false, code, message, row };
}

/** Can the principal see a panel or row at all (any verb, including own-records-only read)? */
export function canRead(principal: Principal, row: number): boolean {
  return verbsFor(principal.roles, row).size > 0;
}

/** Which verb the action needs for a given class when the actor initiates it. */
function initiatingVerb(cls: string): Verb[] {
  // "rot" is the execute verb for credential rotation (row 14).
  if (cls === "A") return ["X", "rot"];
  if (cls === "routine") return ["W"];
  if (cls === "B" || cls === "C" || cls === "B or C²") return ["P"];
  if (cls === "consent") return ["K"];
  if (cls === "read") return ["R", "own"];
  return [];
}

/** Decision for initiating an action on a row: execute (A), change (routine) or propose (B, C). */
export function decideInitiate(principal: Principal, row: number): Decision {
  const m = matrixRow(row);
  if (principal.status !== "active")
    return deny("principal_inactive", "Only an active staff principal can act.", row);
  if (m.cls === "D" || m.cls === "D to read") {
    return deny(
      "action_prohibited",
      `Row ${row}, "${m.action}", is class D: refused in every configuration, for every role.`,
      row,
    );
  }
  const held = verbsFor(principal.roles, row);
  const needed = initiatingVerb(m.cls);
  if (needed.some((v) => held.has(v))) return ok(row);
  const holders = Object.entries(m.cells)
    .filter(([, cell]) => needed.some((v) => verbsOf(cell).has(v)))
    .map(([role]) => ROLES[role as RoleId].label);
  const verbWord =
    m.cls === "A"
      ? row === 14
        ? "rotate"
        : "execute"
      : m.cls === "routine"
        ? "change"
        : m.cls === "consent"
          ? "use with consent"
          : "propose";
  return deny(
    "role_not_permitted",
    `Row ${row}, "${m.action}": ${rolesText(principal.roles)} cannot ${verbWord} this. ${holders.length ? `Held by: ${holders.join(", ")}.` : "No role holds it."}`,
    row,
  );
}

/** Decision for approving another person's proposal. */
export function decideApprove(principal: Principal, approval: Approval): Decision {
  if (principal.status !== "active")
    return deny("principal_inactive", "Only an active staff principal can approve.", approval.row);
  if (approval.proposerId === principal.id) {
    return deny(
      "self_approval_prohibited",
      "Matrix row 9 (class D): nobody approves their own proposal, in any mode.",
      9,
    );
  }
  if (approval.kind === "role_grant" && approval.ref?.principalId === principal.id) {
    return deny(
      "self_grant_prohibited",
      "Matrix row 9 (class D): nobody approves a grant to themselves.",
      9,
    );
  }
  if (!verbsFor(principal.roles, approval.row).has("A")) {
    const m = matrixRow(approval.row);
    const approvers = Object.entries(m.cells)
      .filter(([, cell]) => verbsOf(cell).has("A"))
      .map(([role]) => ROLES[role as RoleId].label);
    return deny(
      "role_not_permitted",
      `Row ${approval.row}: ${rolesText(principal.roles)} cannot approve this. Approvers: ${approvers.join(", ") || "none"}.`,
      approval.row,
    );
  }
  return ok(approval.row);
}

/** Staff who could approve a proposal on this row, excluding the proposer. */
export function eligibleApprovers(
  row: number,
  proposerId: string,
  staff: readonly Principal[],
): Principal[] {
  return staff.filter(
    (p) => p.id !== proposerId && p.status === "active" && verbsFor(p.roles, row).has("A"),
  );
}

export type ApproverPool = "dual" | "single_operator";

/**
 * The state a new proposal enters. Class C with no independent approver is refused; class B with no
 * second approver enters single-operator mode, whose cooling-off period has no configured value yet
 * (OD-17), so the preview holds it in cooling_off and never completes it.
 */
export function initialProposalState(
  cls: "B" | "C",
  row: number,
  proposerId: string,
  staff: readonly Principal[],
  pool: ApproverPool,
): { state: Approval["state"]; mode: Approval["mode"]; decision: Decision } {
  const others = pool === "single_operator" ? [] : eligibleApprovers(row, proposerId, staff);
  if (others.length > 0) {
    return { state: "proposed", mode: "dual", decision: ok(row) };
  }
  if (cls === "C") {
    return {
      state: "refused_no_independent_approver",
      mode: "dual",
      decision: deny(
        "independent_approver_unavailable",
        `Class C (row ${row}) needs a genuinely independent second person. None is available, and class C never falls back to self-approval.`,
        row,
      ),
    };
  }
  return {
    state: "cooling_off",
    mode: "single_operator",
    decision: {
      ok: true,
      code: "single_operator_cooling_off",
      message:
        "No second approver is available, so this class B proposal entered governed single-operator mode: a reason, a cooling-off period, out-of-band notification, cancellation and a retrospective review. The cooling-off duration is an owner decision (OD-17) with no built-in value, so the preview holds it here.",
      row,
    },
  };
}

/** Validates a grant at proposal time: no self-grant, role-pair constraints, inactive targets. */
export function decideGrant(proposer: Principal, target: Principal, role: RoleId): Decision {
  if (target.id === proposer.id)
    return deny(
      "self_grant_prohibited",
      "Matrix row 9 (class D): nobody grants a role to themselves.",
      9,
    );
  if (target.roles.includes(role))
    return deny("invalid_value", `${target.name} already holds ${ROLES[role].label}.`);
  if (target.status === "suspended")
    return deny("principal_inactive", `${target.name} is suspended; a grant cannot be proposed.`);
  if (
    target.roles.includes("platform_auditor") ||
    (role === "platform_auditor" && target.roles.length > 0)
  ) {
    return deny(
      "role_conflict",
      "The Platform Auditor excludes every mutating role (never waived).",
    );
  }
  if (
    (role === "finance_admin" && target.roles.includes("super_admin")) ||
    (role === "super_admin" && target.roles.includes("finance_admin"))
  ) {
    return deny(
      "role_conflict",
      "Finance Administrator and Super Administrator are not held together. The only exception is a declared bootstrap role set, recorded for review.",
    );
  }
  return ok();
}

/** Row a role grant falls under: row 8 for Owner, Super or Security; row 7 for the rest. */
export function grantRow(role: RoleId): 7 | 8 {
  return role === "platform_owner" || role === "super_admin" || role === "security_admin" ? 8 : 7;
}

export function reasonError(reason: string): string | undefined {
  const t = reason.trim();
  if (t.length === 0) return "Enter a reason. It is recorded in the audit trail.";
  if (t.length < 12)
    return "Give a reason of at least 12 characters so a reviewer can understand it.";
  if (t.length > 500) return "Keep the reason under 500 characters.";
  return undefined;
}
