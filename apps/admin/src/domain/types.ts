import type { RoleId } from "./roles";

/** Synthetic staff principal. Display data only; no credential of any kind. */
export interface Principal {
  id: string;
  name: string;
  email: string;
  roles: RoleId[];
  status: "active" | "invited" | "suspended";
  /** Grant expiry per role, ISO UTC, when time-bound. */
  grantExpiry?: Partial<Record<RoleId, string>>;
  /** Origin of the grants, as 3C records it. */
  origin: "bootstrap" | "api";
  authenticator: "virtual passkey (preview)" | "not enrolled";
  lastActive?: string;
}

/** Approval request states, as 3C section 9 names them. */
export type ApprovalState =
  | "proposed"
  | "cooling_off"
  | "approved"
  | "executed"
  | "cancelled"
  | "rejected"
  | "expired"
  | "refused_no_independent_approver";

export type ApprovalKind =
  | "role_grant"
  | "config_change"
  | "config_rollback"
  | "finance_adjustment"
  | "plan_definition"
  | "rollout_stage"
  | "rollout_activate"
  | "rollout_rollback"
  | "release_promotion"
  | "org_reinstate"
  | "audit_export"
  | "tool_pin"
  | "capacity_raise"
  | "data_export"
  | "model_reenable"
  | "agent_manifest"
  | "break_glass";

export interface ApprovalTarget {
  kind:
    | "principal"
    | "config"
    | "organization"
    | "adjustment"
    | "plan"
    | "rollout"
    | "release"
    | "export"
    | "tool"
    | "pool"
    | "model"
    | "agent"
    | "break_glass";
  id: string;
  label: string;
}

export interface Approval {
  id: string;
  kind: ApprovalKind;
  row: number;
  cls: "B" | "C";
  title: string;
  summary: string;
  proposerId: string;
  approverId?: string;
  state: ApprovalState;
  mode: "dual" | "single_operator";
  reason: string;
  createdAt: string;
  decidedAt?: string;
  decisionReason?: string;
  target: ApprovalTarget;
  /** Old and new values shown before a sensitive change. Never content. */
  change?: { field: string; before: string; after: string }[];
  /** Kind-specific reference the effect needs when the approval executes. */
  ref?: Record<string, string>;
}

export type AuditOutcome =
  | "allowed"
  | "denied"
  | "executed"
  | "proposed"
  | "approved"
  | "rejected"
  | "refused"
  | "cancelled"
  | "viewed";

export interface AuditEntry {
  id: string;
  seq: number;
  at: string;
  actorId: string;
  roleInEffect: string;
  action: string;
  row: number | null;
  cls: string;
  outcome: AuditOutcome;
  /** Typed decision code (preview). */
  code: string;
  reason?: string;
  target: string;
  approvalId?: string;
  before?: string;
  after?: string;
  correlationId: string;
}

export interface Organization {
  id: string;
  name: string;
  plan: string;
  seats: number;
  status: "active" | "suspended" | "trial";
  region: string;
  createdAt: string;
  suspension?: { at: string; by: string; reason: string };
}

export type ConsentState = "pending" | "granted" | "denied" | "expired" | "revoked";

export interface ConsentRequest {
  id: string;
  ticketId: string;
  orgId: string;
  purpose: string;
  scope: string;
  requestedBy: string;
  requestedAt: string;
  state: ConsentState;
  decidedAt?: string;
  decidedBy?: string;
  /** Expiry is a tenant-chosen value on a real grant; the preview shows the state only. */
  expiryNote?: string;
}

export interface Ticket {
  id: string;
  orgId: string;
  subject: string;
  priority: "urgent" | "high" | "normal" | "low";
  state: "new" | "open" | "waiting_on_customer" | "resolved";
  openedAt: string;
  assigneeId?: string;
  requestedAction?: {
    row: number;
    label: string;
    state: "requested" | "routed" | "done" | "declined";
  };
  diagnostics: { label: string; value: string }[];
}

/**
 * A break-glass request (row 28, class C). Its maximum duration is an owner decision (OD-19) with
 * no value, so an approved request is never issued in the preview: 3C refuses issuance until the
 * owner sets the maximum. The console has no content viewer either way.
 */
export interface BreakGlassRequest {
  id: string;
  orgId: string;
  scope: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  approvalId: string;
  state: "awaiting_approval" | "blocked_no_maximum" | "rejected" | "cancelled" | "refused";
}
