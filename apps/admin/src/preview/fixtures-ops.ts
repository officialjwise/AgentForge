import type { ConfigEntry } from "@/domain/config";

/**
 * Synthetic operational records for panels whose services do not exist yet (fleet 4D/9C-5,
 * security 5A/8A, AI operations 6A/7B, releases 14D, finance 14C). Each screen that shows them
 * states the owning phase and that nothing here is a measurement. Only src/preview imports this.
 */

export const CONFIG: ConfigEntry[] = [
  {
    key: "admin.approvals.coolingOff.duration",
    group: "Approvals and access",
    type: "duration",
    safeDefault: null,
    ownerRole: "platform_owner",
    scopes: ["platform"],
    source: "unset",
    description: "Cooling-off period for class B actions under governed single-operator mode.",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    openDecision: "OD-17",
    lock: "Owner decision OD-17: no built-in value. Set before production activation.",
    revisions: [],
  },
  {
    key: "admin.breakGlass.maxDuration",
    group: "Approvals and access",
    type: "duration",
    safeDefault: null,
    ownerRole: "platform_owner",
    scopes: ["platform"],
    source: "unset",
    description: "Maximum duration of a break-glass grant; no automatic renewal.",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    openDecision: "OD-19",
    lock: "Owner decision OD-19: no built-in value. Set before production activation.",
    revisions: [],
  },
  {
    key: "admin.recovery.waitingPeriod",
    group: "Approvals and access",
    type: "duration",
    safeDefault: null,
    ownerRole: "platform_owner",
    scopes: ["platform"],
    source: "unset",
    description:
      "Waiting period of governed recovery. Recovery cannot be started from the console.",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    openDecision: "OD-18",
    lock: "Owner decision OD-18, and recovery is configured outside the console.",
    revisions: [],
  },
  {
    key: "finance.adjustments.highRiskThreshold",
    group: "Approvals and access",
    type: "integer",
    unit: "XTS",
    min: 0,
    max: 1000000,
    safeDefault: null,
    ownerRole: "platform_owner",
    scopes: ["platform"],
    source: "unset",
    description:
      "Single and aggregate amount above which an adjustment is class C. Until set, every adjustment is at least class B.",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    openDecision: "OD-21",
    lock: "Owner decision OD-21: thresholds and the aggregate window are not approved.",
    revisions: [],
  },
  {
    key: "managed.admission.enabled",
    group: "Managed execution",
    type: "boolean",
    safeDefault: "false",
    ownerRole: "infra_admin",
    scopes: ["platform", "organization"],
    source: "default",
    description:
      "Whether new managed runs are admitted. Stopping is protective (class A); resuming is routine.",
    row: 22,
    tightenRow: 21,
    broadenRow: 22,
    restrictiveOrder: ["false", "true"],
    changeEffect: "immediate",
    securitySensitive: false,
    revisions: [
      {
        rev: 1,
        value: "false",
        at: "2026-12-01T09:05:00Z",
        actorId: "stf-owner",
        reason: "Managed execution is not available before the 9C gate.",
        state: "active",
      },
    ],
  },
  {
    key: "managed.spending.limit.platform",
    group: "Managed execution",
    type: "integer",
    unit: "XTS per period",
    min: 0,
    max: 500000,
    safeDefault: "0",
    ownerRole: "finance_admin",
    scopes: ["platform"],
    source: "platform",
    description:
      "Aggregate spending limit for managed compute. Lowering is protective (class A); raising needs approval (class B).",
    row: 20,
    tightenRow: 19,
    broadenRow: 20,
    changeEffect: "immediate",
    securitySensitive: false,
    revisions: [
      {
        rev: 1,
        value: "0",
        at: "2026-12-01T09:05:00Z",
        actorId: "stf-owner",
        reason: "Default-restricted until thresholds are approved.",
        state: "superseded",
      },
      {
        rev: 2,
        value: "2500",
        at: "2026-12-12T10:00:00Z",
        actorId: "stf-fin",
        reason: "Synthetic validation budget for simulator work.",
        approvalId: "APR-1031",
        state: "active",
      },
    ],
  },
  {
    key: "security.policy.egress.default",
    group: "Security policy",
    type: "enum",
    allowed: ["deny", "allowlist", "open"],
    safeDefault: "deny",
    ownerRole: "security_admin",
    scopes: ["platform", "organization"],
    source: "platform",
    description:
      "Default egress policy for agent workspaces. Tightening is class A; broadening is class C.",
    row: 36,
    tightenRow: 35,
    broadenRow: 36,
    restrictiveOrder: ["deny", "allowlist", "open"],
    changeEffect: "next_run",
    securitySensitive: true,
    revisions: [
      {
        rev: 1,
        value: "allowlist",
        at: "2026-12-01T09:05:00Z",
        actorId: "stf-owner",
        reason: "Initial default from the bootstrap configuration.",
        state: "superseded",
      },
      {
        rev: 2,
        value: "deny",
        at: "2026-12-19T10:00:00Z",
        actorId: "stf-sec",
        reason: "Tightened after abuse case AB-0031.",
        state: "active",
      },
    ],
  },
  {
    key: "security.policy.toolApproval.required",
    group: "Security policy",
    type: "boolean",
    safeDefault: "true",
    ownerRole: "security_admin",
    scopes: ["platform"],
    source: "default",
    description: "Tools must be pinned and approved before agents can call them.",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    lock: "Mandatory approvals are a protected control. This cannot be switched off.",
    revisions: [],
  },
  {
    key: "flags.console.announcementBanner",
    group: "Feature flags",
    type: "boolean",
    safeDefault: "false",
    ownerRole: "super_admin",
    scopes: ["platform", "environment"],
    source: "platform",
    description: "Shows the platform announcement banner on customer surfaces.",
    row: 43,
    changeEffect: "immediate",
    securitySensitive: false,
    revisions: [
      {
        rev: 1,
        value: "false",
        at: "2026-12-05T12:00:00Z",
        actorId: "stf-super",
        reason: "Default off.",
        state: "active",
      },
    ],
  },
  {
    key: "flags.agents.browserTool",
    group: "Feature flags",
    type: "boolean",
    safeDefault: "false",
    ownerRole: "ai_ops_admin",
    scopes: ["platform", "organization"],
    source: "default",
    description:
      "Makes the headless browser tool available to agents. Security-sensitive: needs Security approval.",
    row: 44,
    changeEffect: "next_run",
    securitySensitive: true,
    revisions: [],
  },
  {
    key: "flags.releases.nightlyChannel",
    group: "Feature flags",
    type: "boolean",
    safeDefault: "false",
    ownerRole: "release_manager",
    scopes: ["platform"],
    source: "platform",
    description: "Publishes release metadata to the nightly channel.",
    row: 43,
    changeEffect: "immediate",
    securitySensitive: false,
    revisions: [
      {
        rev: 1,
        value: "false",
        at: "2026-12-05T12:00:00Z",
        actorId: "stf-rel",
        reason: "Default off.",
        state: "superseded",
      },
      {
        rev: 2,
        value: "true",
        at: "2026-12-14T09:30:00Z",
        actorId: "stf-rel",
        reason: "Nightly metadata for internal testing.",
        state: "active",
      },
    ],
  },
  {
    key: "ui.tables.defaultPageSize",
    group: "Interface defaults",
    type: "enum",
    allowed: ["10", "25", "50", "100"],
    safeDefault: "25",
    ownerRole: "super_admin",
    scopes: ["platform", "personal"],
    source: "default",
    description: "Default rows per page in console tables; staff may override for themselves.",
    row: 43,
    changeEffect: "next_session",
    securitySensitive: false,
    revisions: [],
  },
  {
    key: "support.diagnostics.bundleSchema",
    group: "Support",
    type: "enum",
    allowed: ["v1", "v2"],
    safeDefault: "v1",
    ownerRole: "support_agent",
    scopes: ["platform"],
    source: "platform",
    description: "Fixed, redacted schema used for diagnostics bundles (never a route to content).",
    row: null,
    changeEffect: "immediate",
    securitySensitive: true,
    openDecision: "OD-33",
    revisions: [
      {
        rev: 1,
        value: "v1",
        at: "2026-12-05T12:00:00Z",
        actorId: "stf-super",
        reason: "Initial schema.",
        state: "active",
      },
    ],
  },
  {
    key: "ai.routing.defaultProfile",
    group: "AI operations",
    type: "version_ref",
    safeDefault: null,
    ownerRole: "ai_ops_admin",
    scopes: ["platform"],
    source: "platform",
    description:
      "Active routing profile version. Changed only by governed activation of a reviewed version.",
    row: 11,
    changeEffect: "next_run",
    securitySensitive: true,
    revisions: [
      {
        rev: 7,
        value: "routing-default v7",
        at: "2026-12-09T10:00:00Z",
        actorId: "stf-ai",
        reason: "Activated after evaluation EV-0088.",
        approvalId: "APR-1022",
        state: "active",
      },
    ],
  },
  {
    key: "ai.provider.alpha.credential",
    group: "AI operations",
    type: "secret",
    safeDefault: null,
    ownerRole: "security_admin",
    scopes: ["platform"],
    source: "platform",
    description:
      "Provider credential reference in the secret store. Write or rotate only; the value is never readable.",
    row: 14,
    changeEffect: "immediate",
    securitySensitive: true,
    revisions: [
      {
        rev: 3,
        value: "secret-ref://provider-alpha (rotated 2026-12-02)",
        at: "2026-12-02T08:00:00Z",
        actorId: "stf-sec",
        reason: "Scheduled rotation.",
        state: "active",
      },
    ],
  },
];

export const POOLS = [
  {
    id: "pool-arm64-std-a",
    arch: "arm64",
    profile: "standard",
    region: "region-synthetic-1",
    workers: 6,
    ready: 5,
    draining: 1,
    ceiling: 12,
    cordoned: false,
  },
  {
    id: "pool-arm64-large-a",
    arch: "arm64",
    profile: "large",
    region: "region-synthetic-1",
    workers: 2,
    ready: 2,
    draining: 0,
    ceiling: 4,
    cordoned: false,
  },
  {
    id: "pool-x86-std-b",
    arch: "x86-64",
    profile: "standard",
    region: "region-synthetic-2",
    workers: 0,
    ready: 0,
    draining: 0,
    ceiling: 4,
    cordoned: true,
  },
];

export const WORKERS = [
  {
    id: "wkr-a-01",
    pool: "pool-arm64-std-a",
    state: "ready",
    enrollment: "verified",
    collector: "healthy",
    heartbeat: "12 s ago",
  },
  {
    id: "wkr-a-02",
    pool: "pool-arm64-std-a",
    state: "ready",
    enrollment: "verified",
    collector: "healthy",
    heartbeat: "9 s ago",
  },
  {
    id: "wkr-a-03",
    pool: "pool-arm64-std-a",
    state: "draining",
    enrollment: "verified",
    collector: "degraded",
    heartbeat: "41 s ago",
  },
  {
    id: "wkr-a-04",
    pool: "pool-arm64-std-a",
    state: "ready",
    enrollment: "verified",
    collector: "healthy",
    heartbeat: "7 s ago",
  },
  {
    id: "wkr-a-05",
    pool: "pool-arm64-std-a",
    state: "ready",
    enrollment: "verified",
    collector: "unknown",
    heartbeat: "no heartbeat",
  },
  {
    id: "wkr-a-06",
    pool: "pool-arm64-std-a",
    state: "ready",
    enrollment: "pending",
    collector: "not started",
    heartbeat: "—",
  },
  {
    id: "wkr-l-01",
    pool: "pool-arm64-large-a",
    state: "ready",
    enrollment: "verified",
    collector: "healthy",
    heartbeat: "5 s ago",
  },
  {
    id: "wkr-l-02",
    pool: "pool-arm64-large-a",
    state: "ready",
    enrollment: "verified",
    collector: "healthy",
    heartbeat: "14 s ago",
  },
] as const;

/** A synthetic series, labelled on screen; percent of pool ceiling allocated, hourly. */
export const ALLOCATION_SERIES = [
  { hour: "00:00", value: 33 },
  { hour: "02:00", value: 30 },
  { hour: "04:00", value: 28 },
  { hour: "06:00", value: 41 },
  { hour: "08:00", value: 58 },
  { hour: "10:00", value: 66 },
  { hour: "12:00", value: 71 },
  { hour: "14:00", value: 63 },
  { hour: "16:00", value: 55 },
  { hour: "18:00", value: 47 },
  { hour: "20:00", value: 39 },
  { hour: "22:00", value: 35 },
];

export interface IncidentEvent {
  at: string;
  actorId: string | null;
  kind: "detected" | "note" | "action" | "status";
  text: string;
}
export interface Incident {
  id: string;
  title: string;
  severity: "sev1" | "sev2" | "sev3";
  state: "investigating" | "mitigated" | "resolved";
  pool: string;
  openedAt: string;
  timeline: IncidentEvent[];
}

export const INCIDENTS: Incident[] = [
  {
    id: "INC-0142",
    title: "Worker enrollment latency on pool-arm64-std-a",
    severity: "sev3",
    state: "investigating",
    pool: "pool-arm64-std-a",
    openedAt: "2026-12-21T06:52:00Z",
    timeline: [
      {
        at: "2026-12-21T06:52:00Z",
        actorId: null,
        kind: "detected",
        text: "Alert rule enrollment-latency fired for pool-arm64-std-a (synthetic).",
      },
      {
        at: "2026-12-21T07:05:00Z",
        actorId: "stf-infra",
        kind: "note",
        text: "wkr-a-06 has been pending enrollment for longer than the other workers.",
      },
      {
        at: "2026-12-21T07:18:00Z",
        actorId: "stf-infra",
        kind: "action",
        text: "Drained wkr-a-03 after a degraded collector report.",
      },
    ],
  },
  {
    id: "INC-0139",
    title: "Collector heartbeat gaps after image update",
    severity: "sev2",
    state: "resolved",
    pool: "pool-arm64-large-a",
    openedAt: "2026-12-17T11:30:00Z",
    timeline: [
      {
        at: "2026-12-17T11:30:00Z",
        actorId: null,
        kind: "detected",
        text: "Heartbeat absence on two workers (synthetic).",
      },
      {
        at: "2026-12-17T12:10:00Z",
        actorId: "stf-infra",
        kind: "action",
        text: "Rolled the pool back to the previous image digest.",
      },
      {
        at: "2026-12-17T13:00:00Z",
        actorId: "stf-infra",
        kind: "status",
        text: "Resolved. Coverage gap recorded for the affected window.",
      },
    ],
  },
];

export interface MaintenanceWindow {
  id: string;
  scope: string;
  state: "requested" | "active" | "ended";
  requestedBy: string;
  at: string;
  reason: string;
  incidentId?: string;
}
export const MAINTENANCE: MaintenanceWindow[] = [
  {
    id: "MNT-0012",
    scope: "pool-arm64-large-a",
    state: "ended",
    requestedBy: "stf-infra",
    at: "2026-12-17T12:05:00Z",
    reason: "Image rollback during INC-0139.",
    incidentId: "INC-0139",
  },
];

export const TOOLS = [
  {
    id: "tool-gh-pr",
    name: "github.create_pull_request",
    server: "mcp-github",
    version: "1.4.2",
    digest: "sha256:91fb…3d42",
    state: "drifted" as const,
  },
  {
    id: "tool-fs-read",
    name: "workspace.read_file",
    server: "mcp-filesystem",
    version: "1.2.0",
    digest: "sha256:0a77…be10",
    state: "approved" as const,
  },
  {
    id: "tool-pg-q",
    name: "postgres.query_readonly",
    server: "mcp-postgres",
    version: "0.9.1",
    digest: "sha256:44c0…1e9a",
    state: "approved" as const,
  },
  {
    id: "tool-k8s-apply",
    name: "kubernetes.apply",
    server: "mcp-kubernetes",
    version: "0.3.0",
    digest: "sha256:c3d1…7720",
    state: "not_approved" as const,
  },
];

export const SECURITY_EVENTS = [
  {
    id: "SEC-5521",
    at: "2026-12-21T08:02:00Z",
    rule: "policy.denied.egress",
    severity: "medium",
    org: "org-kestrel",
    summary: "Repeated egress denials from one workspace (metadata only)",
    state: "open" as const,
  },
  {
    id: "SEC-5519",
    at: "2026-12-21T05:40:00Z",
    rule: "auth.staff.stepup_failed",
    severity: "low",
    org: null,
    summary: "Two failed step-up attempts on a staff account (synthetic)",
    state: "open" as const,
  },
  {
    id: "SEC-5507",
    at: "2026-12-18T13:55:00Z",
    rule: "abuse.compute.pattern",
    severity: "high",
    org: "org-orbit",
    summary: "Abuse case AB-0031 opened after review, not from a single heuristic",
    state: "closed" as const,
  },
];

export const ABUSE_CASES = [
  {
    id: "AB-0031",
    org: "org-orbit",
    opened: "2026-12-18T13:55:00Z",
    state: "contained" as const,
    containment: "Organization suspended (class A, reversible)",
    reviewer: "stf-sec",
  },
  {
    id: "AB-0034",
    org: "org-kestrel",
    opened: "2026-12-21T08:10:00Z",
    state: "triage" as const,
    containment: "None yet",
    reviewer: null,
  },
];

/** Plan definitions are hypotheses; no price is recorded anywhere in the preview (owner and legal gate). */
export const PLANS = [
  {
    id: "plan-free",
    name: "Free (hypothesis)",
    seatPrice: null,
    status: "draft" as const,
    revision: 1,
  },
  {
    id: "plan-pro",
    name: "Pro (hypothesis)",
    seatPrice: null,
    status: "draft" as const,
    revision: 2,
  },
  {
    id: "plan-teams",
    name: "Teams (hypothesis)",
    seatPrice: null,
    status: "in_review" as const,
    revision: 2,
  },
  {
    id: "plan-enterprise",
    name: "Enterprise (hypothesis)",
    seatPrice: null,
    status: "draft" as const,
    revision: 1,
  },
];

export const SUBSCRIPTIONS = [
  {
    org: "org-northwind",
    plan: "Teams (hypothesis)",
    seats: 42,
    state: "active",
    renews: "2027-01-01",
  },
  {
    org: "org-lumen",
    plan: "Enterprise (hypothesis)",
    seats: 180,
    state: "active",
    renews: "2027-07-14",
  },
  {
    org: "org-harbor",
    plan: "Pro (hypothesis)",
    seats: 6,
    state: "trialing",
    renews: "2027-01-01",
  },
  {
    org: "org-kestrel",
    plan: "Teams (hypothesis)",
    seats: 23,
    state: "past_due",
    renews: "2026-12-20",
  },
  { org: "org-orbit", plan: "Teams (hypothesis)", seats: 15, state: "suspended", renews: "—" },
];

export const INVOICES = [
  {
    id: "INV-2026-1201",
    org: "org-northwind",
    period: "2026-11",
    amount: "1734.50",
    state: "paid",
  },
  { id: "INV-2026-1202", org: "org-lumen", period: "2026-11", amount: "9612.25", state: "paid" },
  {
    id: "INV-2026-1203",
    org: "org-kestrel",
    period: "2026-11",
    amount: "873.10",
    state: "payment_failed",
  },
  { id: "INV-2026-1204", org: "org-orbit", period: "2026-11", amount: "588.40", state: "void" },
];

export interface Adjustment {
  id: string;
  org: string;
  kind: "credit" | "refund";
  amount: string;
  state: "proposed" | "approved" | "rejected" | "posted";
  approvalId?: string;
  reconciled: boolean;
}
export const ADJUSTMENTS: Adjustment[] = [
  {
    id: "ADJ-0207",
    org: "org-northwind",
    kind: "credit",
    amount: "120.00",
    state: "proposed",
    approvalId: "APR-1053",
    reconciled: false,
  },
  {
    id: "ADJ-0198",
    org: "org-lumen",
    kind: "refund",
    amount: "300.00",
    state: "posted",
    reconciled: true,
  },
];

/** Synthetic period figures in XTS. Revenue and margin are visible to Owner, Finance and Auditor only. */
export const PERIODS = [
  { period: "2026-10", revenue: 10450, infraCost: 2310, modelCost: 3180, otherCost: 900 },
  { period: "2026-11", revenue: 12580, infraCost: 2640, modelCost: 3720, otherCost: 950 },
  { period: "2026-12", revenue: 13220, infraCost: 2810, modelCost: 4060, otherCost: 980 },
];

export const MODELS = [
  {
    id: "mdl-alpha-large",
    provider: "Provider Alpha (synthetic)",
    model: "alpha-large",
    state: "active" as const,
    dataRegion: "region-synthetic-1",
  },
  {
    id: "mdl-alpha-fast",
    provider: "Provider Alpha (synthetic)",
    model: "alpha-fast",
    state: "active" as const,
    dataRegion: "region-synthetic-1",
  },
  {
    id: "mdl-beta-pro",
    provider: "Provider Beta (synthetic)",
    model: "beta-pro",
    state: "disabled" as const,
    dataRegion: "region-synthetic-2",
  },
];

export const ROUTING_VERSIONS = [
  { version: "v7", state: "active" as const, digest: "sha256:5d0e…11aa", reviewed: "EV-0088" },
  { version: "v8", state: "candidate" as const, digest: "sha256:e4a9…7b03", reviewed: "EV-0093" },
  { version: "v6", state: "superseded" as const, digest: "sha256:aa12…9f40", reviewed: "EV-0071" },
];

export const EVALUATIONS = [
  {
    id: "EV-0093",
    subject: "routing-default v8",
    suite: "synthetic-repos-core",
    passed: 47,
    failed: 3,
    policyViolations: 0,
    reviewedBy: null as string | null,
  },
  {
    id: "EV-0088",
    subject: "routing-default v7",
    suite: "synthetic-repos-core",
    passed: 45,
    failed: 5,
    policyViolations: 0,
    reviewedBy: "stf-ai" as string | null,
  },
];

export interface Rollout {
  id: string;
  subject: string;
  from: string;
  to: string;
  stage:
    | "draft"
    | "awaiting_stage"
    | "staged"
    | "awaiting_activation"
    | "active"
    | "awaiting_rollback"
    | "rolled_back";
  evaluationId: string;
  history: { at: string; actorId: string; text: string }[];
}
export const ROLLOUTS: Rollout[] = [
  {
    id: "RO-0021",
    subject: "routing-default",
    from: "v7",
    to: "v8",
    stage: "draft",
    evaluationId: "EV-0093",
    history: [{ at: "2026-12-20T14:00:00Z", actorId: "stf-ai", text: "Rollout drafted for v8." }],
  },
];

export interface AgentRelease {
  id: string;
  version: string;
  state: "active" | "staged" | "draft";
  widens: boolean;
  change: string;
}
export const AGENT_RELEASES: AgentRelease[] = [
  {
    id: "agent-coder",
    version: "1.3.0",
    state: "active",
    widens: false,
    change: "Current coding agent manifest.",
  },
  {
    id: "agent-reviewer",
    version: "0.8.1",
    state: "staged",
    widens: false,
    change: "Prompt and schema revision; same tool grants.",
  },
  {
    id: "agent-devops",
    version: "0.2.0",
    state: "draft",
    widens: true,
    change: "Adds a deployment-plan tool: widens permissions.",
  },
];

/** Synthetic model usage for the AI operations preview. Not a measurement; real usage comes from the model gateway (6A). */
export const MODEL_USAGE = [
  { model: "alpha-large", runs: 412, inputMTokens: 38.2, outputMTokens: 6.1, errors: 3 },
  { model: "alpha-fast", runs: 1290, inputMTokens: 21.7, outputMTokens: 4.4, errors: 9 },
  { model: "beta-pro", runs: 0, inputMTokens: 0, outputMTokens: 0, errors: 0 },
];

export interface ReleaseRecord {
  id: string;
  version: string;
  channel: "nightly" | "preview" | "stable";
  state: "current" | "revoked" | "superseded";
  rollout: string;
  notes: string;
}
export const RELEASES: ReleaseRecord[] = [
  {
    id: "rel-0.9.0-preview.3",
    version: "0.9.0-preview.3",
    channel: "preview",
    state: "current",
    rollout: "100% of preview channel (metadata)",
    notes: "No signed artifact exists; metadata only.",
  },
  {
    id: "rel-0.9.0-nightly.41",
    version: "0.9.0-nightly.41",
    channel: "nightly",
    state: "current",
    rollout: "nightly channel (metadata)",
    notes: "Internal testing only.",
  },
  {
    id: "rel-0.8.2",
    version: "0.8.2",
    channel: "stable",
    state: "current",
    rollout: "stable channel (metadata)",
    notes: "Synthetic record.",
  },
  {
    id: "rel-0.9.0-preview.2",
    version: "0.9.0-preview.2",
    channel: "preview",
    state: "revoked",
    rollout: "revoked",
    notes: "Revoked after a regression (synthetic).",
  },
];

/*
 * Synthetic weekly and daily series for the persona dashboards (fixture preview only, labelled on
 * screen). Real series come from monitoring (10A), the incident queue (8A) and tickets (14B).
 */
export const INCIDENT_TREND = [
  { week: "W46", sev1: 0, sev2: 1, sev3: 2 },
  { week: "W47", sev1: 0, sev2: 0, sev3: 3 },
  { week: "W48", sev1: 1, sev2: 1, sev3: 1 },
  { week: "W49", sev1: 0, sev2: 2, sev3: 2 },
  { week: "W50", sev1: 0, sev2: 1, sev3: 4 },
  { week: "W51", sev1: 0, sev2: 1, sev3: 1 },
];

export const TICKET_TREND = [
  { day: "12-15", opened: 6, resolved: 5 },
  { day: "12-16", opened: 9, resolved: 7 },
  { day: "12-17", opened: 7, resolved: 8 },
  { day: "12-18", opened: 11, resolved: 9 },
  { day: "12-19", opened: 8, resolved: 10 },
  { day: "12-20", opened: 5, resolved: 6 },
  { day: "12-21", opened: 4, resolved: 2 },
];

export const SECURITY_TREND = [
  { week: "W46", events: 3, policyDenials: 14 },
  { week: "W47", events: 2, policyDenials: 11 },
  { week: "W48", events: 5, policyDenials: 19 },
  { week: "W49", events: 4, policyDenials: 16 },
  { week: "W50", events: 3, policyDenials: 22 },
  { week: "W51", events: 2, policyDenials: 9 },
];
