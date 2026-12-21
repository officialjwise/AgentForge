/**
 * The nine platform roles (docs/security/platform-administration.md section 3). Role identifiers are
 * this console's display keys; 3C defines the authoritative identifiers in its matrix source, and
 * the handoff records the mapping when it exists.
 */
export const ROLE_IDS = [
  "platform_owner",
  "super_admin",
  "infra_admin",
  "security_admin",
  "finance_admin",
  "ai_ops_admin",
  "release_manager",
  "support_agent",
  "platform_auditor",
] as const;

export type RoleId = (typeof ROLE_IDS)[number];

export interface RoleInfo {
  id: RoleId;
  label: string;
  short: string;
  purpose: string;
  cannot: string;
}

export const ROLES: Record<RoleId, RoleInfo> = {
  platform_owner: {
    id: "platform_owner",
    label: "Platform Owner",
    short: "Owner",
    purpose:
      "Business governance: final approver of grants, broadening changes, prices and plans; holder of bootstrap and recovery.",
    cannot:
      "Perform operational actions without the corresponding role; read tenant content, evidence or secrets; approve their own request.",
  },
  super_admin: {
    id: "super_admin",
    label: "Super Administrator",
    short: "Super",
    purpose: "Staff accounts, role proposals, general configuration.",
    cannot:
      "Grant a role to themselves; approve their own request; make financial adjustments; touch evidence.",
  },
  infra_admin: {
    id: "infra_admin",
    label: "Infrastructure Administrator",
    short: "Infra",
    purpose: "Fleet, pools, capacity, maintenance, operational incidents.",
    cannot: "Change billing or security policy; reach the evidence account; read tenant content.",
  },
  security_admin: {
    id: "security_admin",
    label: "Security Administrator",
    short: "Security",
    purpose:
      "Platform policy defaults, tool-registry approval, detections, abuse handling, security incidents.",
    cannot: "Change capacity or billing; approve their own break-glass; write evidence.",
  },
  finance_admin: {
    id: "finance_admin",
    label: "Finance Administrator",
    short: "Finance",
    purpose: "Plans, entitlements, refunds, credits, reconciliation, cost and margin.",
    cannot: "Change roles or model routing; read tenant content.",
  },
  ai_ops_admin: {
    id: "ai_ops_admin",
    label: "AI Operations Administrator",
    short: "AI Ops",
    purpose: "Activation and rollout of reviewed model, routing and agent versions; evaluations.",
    cannot:
      "Read provider keys; edit a prompt or manifest in place; widen an agent's permissions without Security approval.",
  },
  release_manager: {
    id: "release_manager",
    label: "Release Manager",
    short: "Release",
    purpose: "Release metadata, channels, rollouts, revocation.",
    cannot: "Read signing keys; promote to a stable channel without approval.",
  },
  support_agent: {
    id: "support_agent",
    label: "Customer Support Agent",
    short: "Support",
    purpose: "Tickets, diagnostics, customer-requested actions.",
    cannot: "Read tenant content without a live consent grant; change a plan or issue a refund.",
  },
  platform_auditor: {
    id: "platform_auditor",
    label: "Platform Auditor",
    short: "Auditor",
    purpose: "Read-only review of the audit trail, grants and approvals.",
    cannot: "Change anything; hold a mutating role at the same time.",
  },
};

/**
 * Grant-time role-pair constraints (section 5). The Auditor excludes every mutating role, never
 * waived. Finance and Super are not held together, except as a recorded bootstrap exception.
 */
export interface RoleConflict {
  roles: [RoleId, RoleId];
  rule: string;
  waivable: "never" | "bootstrap_exception";
}

export function roleConflicts(held: readonly RoleId[], adding: RoleId): RoleConflict[] {
  const all = new Set<RoleId>([...held, adding]);
  const out: RoleConflict[] = [];
  if (all.has("platform_auditor") && all.size > 1) {
    const other = [...all].find((r) => r !== "platform_auditor") as RoleId;
    out.push({
      roles: ["platform_auditor", other],
      rule: "The Platform Auditor excludes every mutating role.",
      waivable: "never",
    });
  }
  if (all.has("finance_admin") && all.has("super_admin")) {
    out.push({
      roles: ["finance_admin", "super_admin"],
      rule: "Finance Administrator and Super Administrator are not held together.",
      waivable: "bootstrap_exception",
    });
  }
  return out;
}
