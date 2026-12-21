import type { RoleId } from "@/domain/roles";
import type { Approval, AuditEntry, ConsentRequest, Organization, Principal, Ticket } from "@/domain/types";

/**
 * The isolated fixture preview's synthetic dataset. Every value here is invented for visual review
 * and is labelled as such on screen. Nothing is a measurement, a real price, a real tenant or a real
 * person. Staff use the reserved example.test domain. Amounts use ISO 4217 "XTS", the code reserved
 * for testing, so no figure can be read as a price. Durations that are owner decisions (OD-17 to
 * OD-19, OD-21) have no value here at all.
 *
 * Only src/preview imports this module. The integrated build aliases the preview runtime away.
 */

export const FIXTURE_SNAPSHOT: string = "2026-12-21T09:00:00Z";
export const TEST_CURRENCY: string = "XTS";

export const STAFF: Principal[] = [
  { id: "stf-owner", name: "Nadia Osei", email: "n.osei@staff.example.test", roles: ["platform_owner"], status: "active", origin: "bootstrap", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T08:41:00Z" },
  { id: "stf-super", name: "Theo Lindqvist", email: "t.lindqvist@staff.example.test", roles: ["super_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T08:12:00Z" },
  { id: "stf-infra", name: "Priya Raman", email: "p.raman@staff.example.test", roles: ["infra_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T08:55:00Z" },
  { id: "stf-sec", name: "Jonas Weber", email: "j.weber@staff.example.test", roles: ["security_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T08:30:00Z" },
  { id: "stf-fin", name: "Mira Castell", email: "m.castell@staff.example.test", roles: ["finance_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-20T17:04:00Z" },
  { id: "stf-ai", name: "Kenji Watanabe", email: "k.watanabe@staff.example.test", roles: ["ai_ops_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T07:58:00Z" },
  { id: "stf-rel", name: "Lena Duarte", email: "l.duarte@staff.example.test", roles: ["release_manager"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-20T19:22:00Z" },
  { id: "stf-sup", name: "Samuel Adjei", email: "s.adjei@staff.example.test", roles: ["support_agent"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-21T08:50:00Z" },
  { id: "stf-aud", name: "Ruth Okafor", email: "r.okafor@staff.example.test", roles: ["platform_auditor"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-19T15:10:00Z" },
  { id: "stf-sec2", name: "Elena Park", email: "e.park@staff.example.test", roles: ["security_admin"], status: "active", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-12-20T16:40:00Z", grantExpiry: { security_admin: "2027-03-31T00:00:00Z" } },
  { id: "stf-rel2", name: "Ivo Petrov", email: "i.petrov@staff.example.test", roles: ["release_manager"], status: "suspended", origin: "api", authenticator: "virtual passkey (preview)", lastActive: "2026-11-30T10:00:00Z" },
  { id: "stf-new", name: "Grace Liu", email: "g.liu@staff.example.test", roles: [], status: "invited", origin: "api", authenticator: "not enrolled" },
];

/** The nine preview personas, one per role, in matrix column order. */
export const PERSONAS: { role: RoleId; principalId: string; primaryTask: string }[] = [
  { role: "platform_owner", principalId: "stf-owner", primaryTask: "Decide pending governance proposals" },
  { role: "super_admin", principalId: "stf-super", primaryTask: "Manage staff accounts and role proposals" },
  { role: "infra_admin", principalId: "stf-infra", primaryTask: "Keep pools healthy and resolve incidents" },
  { role: "security_admin", principalId: "stf-sec", primaryTask: "Triage security events and review privileged access" },
  { role: "finance_admin", principalId: "stf-fin", primaryTask: "Reconcile the ledger and process adjustments" },
  { role: "ai_ops_admin", principalId: "stf-ai", primaryTask: "Review evaluations and roll out reviewed versions" },
  { role: "release_manager", principalId: "stf-rel", primaryTask: "Move releases through channels" },
  { role: "support_agent", principalId: "stf-sup", primaryTask: "Work the support queue within consent" },
  { role: "platform_auditor", principalId: "stf-aud", primaryTask: "Inspect the audit trail, grants and approvals" },
];

export const ORGANIZATIONS: Organization[] = [
  { id: "org-northwind", name: "Northwind Labs", plan: "Teams (hypothesis)", seats: 42, status: "active", region: "region-synthetic-1", createdAt: "2026-09-02T10:00:00Z" },
  { id: "org-lumen", name: "Lumen Grid Systems", plan: "Enterprise (hypothesis)", seats: 180, status: "active", region: "region-synthetic-1", createdAt: "2026-07-14T10:00:00Z" },
  { id: "org-harbor", name: "Harbor Pine Studio", plan: "Pro (hypothesis)", seats: 6, status: "trial", region: "region-synthetic-2", createdAt: "2026-12-01T10:00:00Z" },
  { id: "org-kestrel", name: "Kestrel Freight Analytics with an intentionally long organization name", plan: "Teams (hypothesis)", seats: 23, status: "active", region: "region-synthetic-2", createdAt: "2026-10-20T10:00:00Z" },
  { id: "org-orbit", name: "Orbitwise Education", plan: "Teams (hypothesis)", seats: 15, status: "suspended", region: "region-synthetic-1", createdAt: "2026-08-08T10:00:00Z", suspension: { at: "2026-12-18T14:20:00Z", by: "stf-sec", reason: "Abuse case AB-0031: sustained policy violation confirmed by review" } },
];

export const APPROVALS: Approval[] = [
  {
    id: "APR-1042", kind: "role_grant", row: 8, cls: "C", title: "Grant Security Administrator to Elena Park, time-bound",
    summary: "Second Security Administrator so that class B security approvals have an independent approver.",
    proposerId: "stf-super", state: "approved", mode: "dual", approverId: "stf-owner", reason: "Security approvals need a second eligible person; time-bound until the quarterly access review.",
    createdAt: "2026-12-15T10:02:00Z", decidedAt: "2026-12-15T13:40:00Z", decisionReason: "Independent approver available; expiry set.",
    target: { kind: "principal", id: "stf-sec2", label: "Elena Park" }, change: [{ field: "Roles", before: "none", after: "Security Administrator (expires 2027-03-31)" }], ref: { principalId: "stf-sec2", role: "security_admin" },
  },
  {
    id: "APR-1051", kind: "plan_definition", row: 31, cls: "B", title: "Teams plan definition, revision 3",
    summary: "Adds a seat-based managed-run quota to the Teams working hypothesis. No price or quota amount is recorded: both are owner and legal decisions.",
    proposerId: "stf-fin", state: "proposed", mode: "dual", reason: "Align the Teams hypothesis with the per-seat quota model under review.",
    createdAt: "2026-12-20T15:10:00Z", target: { kind: "plan", id: "plan-teams", label: "Teams (hypothesis)" },
    change: [{ field: "Managed-run quota", before: "not part of the plan", after: "per seat, amount unset (owner decision)" }, { field: "Price", before: "not recorded", after: "not recorded" }],
    ref: { planId: "plan-teams" },
  },
  {
    id: "APR-1053", kind: "finance_adjustment", row: 33, cls: "B", title: "Credit 120.00 XTS to Northwind Labs",
    summary: "Service credit for a failed managed-run batch (synthetic). Thresholds for high-risk adjustments are open (OD-21), so this is at least class B.",
    proposerId: "stf-fin", state: "proposed", mode: "dual", reason: "Ticket SUP-2031: batch of managed runs failed before admission; credit agreed with the customer.",
    createdAt: "2026-12-21T07:30:00Z", target: { kind: "adjustment", id: "ADJ-0207", label: "ADJ-0207 · Northwind Labs" },
    change: [{ field: "Account balance (synthetic)", before: "0.00 XTS", after: "-120.00 XTS (credit)" }], ref: { adjustmentId: "ADJ-0207" },
  },
  {
    id: "APR-1055", kind: "release_promotion", row: 40, cls: "B", title: "Promote 0.9.0-preview.3 to stable",
    summary: "Release metadata only. No signed artifacts exist yet; nothing would be distributed.",
    proposerId: "stf-rel", state: "proposed", mode: "dual", reason: "Preview channel soak complete with no open regressions (synthetic).",
    createdAt: "2026-12-20T18:00:00Z", target: { kind: "release", id: "rel-0.9.0-preview.3", label: "0.9.0-preview.3" },
    change: [{ field: "Channel", before: "preview", after: "stable" }], ref: { releaseId: "rel-0.9.0-preview.3" },
  },
  {
    id: "APR-1056", kind: "tool_pin", row: 37, cls: "B", title: "Re-approve drifted tool github.create_pull_request",
    summary: "The pinned schema digest changed upstream; re-approval needed before agents can call it.",
    proposerId: "stf-sec2", state: "proposed", mode: "dual", reason: "Schema change reviewed: one optional field added, no new capability.",
    createdAt: "2026-12-21T06:45:00Z", target: { kind: "tool", id: "tool-gh-pr", label: "github.create_pull_request" },
    change: [{ field: "Schema digest", before: "sha256:7c1e…a019", after: "sha256:91fb…3d42" }], ref: { toolId: "tool-gh-pr" },
  },
  {
    id: "APR-1049", kind: "capacity_raise", row: 20, cls: "B", title: "Raise ceiling of pool-arm64-std-a from 12 to 16 workers",
    summary: "Synthetic capacity request; no fleet exists.",
    proposerId: "stf-infra", state: "rejected", mode: "dual", approverId: "stf-fin", reason: "Queue wait above target during the synthetic load window.",
    createdAt: "2026-12-18T09:00:00Z", decidedAt: "2026-12-18T11:20:00Z", decisionReason: "Spending limit for the period would be exceeded; revisit next period.",
    target: { kind: "pool", id: "pool-arm64-std-a", label: "pool-arm64-std-a" }, change: [{ field: "Ceiling", before: "12 workers", after: "16 workers" }], ref: { poolId: "pool-arm64-std-a" },
  },
];

const A = (seq: number, at: string, actorId: string, roleInEffect: string, action: string, row: number | null, cls: string, outcome: AuditEntry["outcome"], code: string, target: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id: `AUD-${String(seq).padStart(5, "0")}`, seq, at, actorId, roleInEffect, action, row, cls, outcome, code, target, correlationId: `cor-${(seq * 7919).toString(16).padStart(6, "0")}`, ...extra,
});

export const AUDIT: AuditEntry[] = [
  A(1, "2026-12-01T09:00:00Z", "stf-owner", "bootstrap", "Owner bootstrap ceremony redeemed", 51, "ceremony", "executed", "allowed", "Platform Owner grant", { reason: "Initial owner; declared operational role set: none" }),
  A(2, "2026-12-10T11:04:00Z", "stf-super", "Super Administrator", "Proposed grant", 7, "B", "proposed", "allowed", "Samuel Adjei · Customer Support Agent", { reason: "Support coverage for the pilot window" }),
  A(3, "2026-12-10T12:30:00Z", "stf-owner", "Platform Owner", "Approved grant", 7, "B", "approved", "allowed", "Samuel Adjei · Customer Support Agent"),
  A(4, "2026-12-15T10:02:00Z", "stf-super", "Super Administrator", "Proposed grant", 8, "C", "proposed", "allowed", "Elena Park · Security Administrator", { approvalId: "APR-1042", reason: "Second security approver" }),
  A(5, "2026-12-15T13:40:00Z", "stf-owner", "Platform Owner", "Approved grant", 8, "C", "approved", "allowed", "Elena Park · Security Administrator", { approvalId: "APR-1042", before: "roles: none", after: "roles: Security Administrator (expires 2027-03-31)" }),
  A(6, "2026-12-16T08:15:00Z", "stf-super", "Super Administrator", "Attempted to approve own proposal", 9, "D", "denied", "self_approval_prohibited", "APR-1042"),
  A(7, "2026-12-18T09:00:00Z", "stf-infra", "Infrastructure Administrator", "Proposed capacity raise", 20, "B", "proposed", "allowed", "pool-arm64-std-a", { approvalId: "APR-1049" }),
  A(8, "2026-12-18T11:20:00Z", "stf-fin", "Finance Administrator", "Rejected capacity raise", 20, "B", "rejected", "allowed", "pool-arm64-std-a", { approvalId: "APR-1049", reason: "Spending limit for the period would be exceeded" }),
  A(9, "2026-12-18T14:20:00Z", "stf-sec", "Security Administrator", "Suspended organization", 3, "A", "executed", "allowed", "Orbitwise Education", { reason: "Abuse case AB-0031", before: "status: active", after: "status: suspended" }),
  A(10, "2026-12-19T10:00:00Z", "stf-sec", "Security Administrator", "Tightened policy default", 35, "A", "executed", "allowed", "security.policy.egress.default", { before: "allowlist", after: "deny" }),
  A(11, "2026-12-20T15:10:00Z", "stf-fin", "Finance Administrator", "Proposed plan definition", 31, "B", "proposed", "allowed", "Teams (hypothesis) rev 3", { approvalId: "APR-1051" }),
  A(12, "2026-12-20T16:02:00Z", "stf-sup", "Customer Support Agent", "Attempted diagnostics content view", 27, "consent", "denied", "consent_missing", "Ticket SUP-2027 · Lumen Grid Systems"),
  A(13, "2026-12-20T18:00:00Z", "stf-rel", "Release Manager", "Proposed stable promotion", 40, "B", "proposed", "allowed", "0.9.0-preview.3", { approvalId: "APR-1055" }),
  A(14, "2026-12-21T06:45:00Z", "stf-sec2", "Security Administrator", "Proposed tool re-approval", 37, "B", "proposed", "allowed", "github.create_pull_request", { approvalId: "APR-1056" }),
  A(15, "2026-12-21T07:30:00Z", "stf-fin", "Finance Administrator", "Proposed credit", 33, "B", "proposed", "allowed", "ADJ-0207 · Northwind Labs", { approvalId: "APR-1053" }),
];

export const CONSENTS: ConsentRequest[] = [
  { id: "CNS-0310", ticketId: "SUP-2027", orgId: "org-lumen", purpose: "Investigate a failing run reported by the customer", scope: "One run: run-8f21 (read-only)", requestedBy: "stf-sup", requestedAt: "2026-12-20T16:05:00Z", state: "pending", expiryNote: "Expiry is chosen by the tenant when it grants" },
  { id: "CNS-0302", ticketId: "SUP-2019", orgId: "org-northwind", purpose: "Review a workspace configuration error", scope: "One workspace: ws-2a07 (read-only)", requestedBy: "stf-sup", requestedAt: "2026-12-17T09:30:00Z", state: "expired", decidedAt: "2026-12-18T09:30:00Z", expiryNote: "Granted for a bounded window; lapsed without renewal" },
];

export const TICKETS: Ticket[] = [
  { id: "SUP-2031", orgId: "org-northwind", subject: "Batch of managed runs failed before admission", priority: "high", state: "open", openedAt: "2026-12-21T06:10:00Z", assigneeId: "stf-sup", diagnostics: [{ label: "Run states", value: "8 failed at admission, 0 started" }, { label: "Error code", value: "ADMISSION_RESERVATION_CONFLICT (synthetic)" }, { label: "Correlation", value: "cor-9a31c2" }] },
  { id: "SUP-2027", orgId: "org-lumen", subject: "Run run-8f21 stops after the test step", priority: "normal", state: "waiting_on_customer", openedAt: "2026-12-20T15:40:00Z", assigneeId: "stf-sup", diagnostics: [{ label: "Run state", value: "failed after 6 of 9 steps" }, { label: "Exit status of the failing step", value: "1" }, { label: "Duration", value: "4 min 12 s" }] },
  { id: "SUP-2033", orgId: "org-kestrel", subject: "Tenant owner asks to disable a departed user and revoke sessions", priority: "urgent", state: "new", openedAt: "2026-12-21T08:20:00Z", requestedAction: { row: 5, label: "Disable user u-7710 and revoke sessions", state: "requested" }, diagnostics: [{ label: "User", value: "u-7710 (identifier only)" }, { label: "Active sessions", value: "3" }] },
  { id: "SUP-2034", orgId: "org-harbor", subject: "Trial workspace will not open after plan change", priority: "low", state: "new", openedAt: "2026-12-21T08:48:00Z", diagnostics: [{ label: "Plan state", value: "trial" }, { label: "Last error code", value: "ENTITLEMENT_NOT_FOUND (synthetic)" }] },
];
