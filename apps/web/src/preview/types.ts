/**
 * Types of the full-workspace fixture preview. These describe the synthetic data the preview screens
 * render. They are NOT API contracts: no generated SDK exists yet for organizations, projects,
 * tasks, billing or evidence (see docs in apps/web/docs/workspace-preview.md, "Missing contracts").
 * When an owning service publishes its contract, the screen switches to that type through `src/data`.
 */

export type PreviewRole = "owner" | "admin" | "member" | "billing" | "security";
export type IsoTime = string;

export interface Organization {
  id: string;
  slug: string;
  name: string;
  planId: PlanId;
  region: string;
  createdAt: IsoTime;
  /** A brand-new organization shows first-time empty states everywhere. */
  isNew: boolean;
  /**
   * `personal`: one person governs it alone; nobody can be invited (the API's `governance`).
   * `managed`: an organization with members and roles.
   */
  governance: "personal" | "managed";
  /**
   * The API's `status`. While it is not `active` the API refuses everything in the organization
   * with `tenant.suspended` (state S3). Absent means active. The API gives no deletion date.
   */
  status?: "active" | "suspended" | "pending_deletion";
  /** When a personal workspace was turned into this managed organization. It cannot be undone. */
  convertedAt?: IsoTime;
  /** Who governed it alone before the conversion. */
  formerOwnerId?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  title: string;
  timezone: string;
}

export interface Membership {
  orgId: string;
  userId: string;
  role: PreviewRole;
  joinedAt: IsoTime;
  lastActiveAt: IsoTime | null;
}

export interface Team {
  id: string;
  orgId: string;
  name: string;
  description: string;
  memberIds: string[];
}

export type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";
export interface Invitation {
  id: string;
  orgId: string;
  email: string;
  role: PreviewRole;
  invitedBy: string;
  sentAt: IsoTime;
  expiresAt: IsoTime;
  status: InvitationStatus;
  /** Set when the invitation is addressed to the signed-in preview user. */
  token?: string;
  resentCount: number;
}

export type ConnectionState = "connected" | "not_connected" | "error" | "pending";
export interface Integration {
  id: string;
  orgId: string;
  provider: "github" | "slack" | "linear" | "notion";
  name: string;
  state: ConnectionState;
  detail: string;
  scopes: string[];
  account: string | null;
  connectedAt: IsoTime | null;
  connectedBy: string | null;
}

export type ProjectStatus = "active" | "needs-attention" | "archived";
export interface Project {
  id: string;
  orgId: string;
  slug: string;
  name: string;
  description: string;
  status: ProjectStatus;
  visibility: "private" | "organization";
  ownerId: string;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface Branch {
  name: string;
  headSha: string;
  updatedAt: IsoTime;
  ahead: number;
  behind: number;
  protected: boolean;
}

export interface Repository {
  id: string;
  orgId: string;
  projectId: string;
  fullName: string;
  provider: "github";
  language: string;
  defaultBranch: string;
  branches: Branch[];
  connection: ConnectionState;
  connectionDetail: string;
  lastSyncAt: IsoTime | null;
}

export interface Agent {
  id: string;
  name: string;
  summary: string;
  responsibilities: string[];
  authority: string;
  tools: string[];
  defaultModel: string;
  /** Only the software engineer agent is part of the first runtime (Phase 6). */
  availability: "first_runtime" | "later_phase";
  phase: string;
}

export type TaskStatus =
  | "queued"
  | "planning"
  | "awaiting_approval"
  | "running"
  | "verifying"
  | "completed"
  | "failed"
  | "cancelled"
  | "needs_attention";

export type PermissionMode = "ask" | "plan" | "edit" | "agent";
export type Effort = "low" | "medium" | "high";

export interface TaskStep {
  label: string;
  status: "done" | "active" | "pending" | "failed" | "skipped";
  detail?: string;
}

export interface OutputLine {
  at: IsoTime;
  kind: "plan" | "tool" | "output" | "result" | "note";
  text: string;
}

export interface Task {
  id: string;
  orgId: string;
  projectId: string;
  repoId: string | null;
  branch: string | null;
  title: string;
  prompt: string;
  agentId: string;
  model: string;
  effort: Effort;
  permissionMode: PermissionMode;
  status: TaskStatus;
  createdBy: string;
  createdAt: IsoTime;
  updatedAt: IsoTime;
  attempt: number;
  steps: TaskStep[];
  output: OutputLine[];
  conversationId: string;
  changeId: string | null;
  testRunIds: string[];
  evidenceIds: string[];
  usage: { inputTokens: number; outputTokens: number };
  /** True for tasks created in this browser session; they never run anything. */
  createdInPreview?: boolean;
}

export interface Message {
  id: string;
  author: "user" | "agent" | "system";
  authorName: string;
  at: IsoTime;
  kind: "text" | "plan" | "approval" | "result";
  body: string;
  links?: { label: string; href: string }[];
}

export interface Conversation {
  id: string;
  orgId: string;
  projectId: string;
  taskId: string | null;
  title: string;
  updatedAt: IsoTime;
  messages: Message[];
}

export interface DiffLine {
  kind: "context" | "add" | "del";
  old: number | null;
  new: number | null;
  text: string;
}
export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "deleted";
  additions: number;
  deletions: number;
  hunks: { header: string; lines: DiffLine[] }[];
}

export interface Change {
  id: string;
  orgId: string;
  projectId: string;
  repoId: string;
  taskId: string | null;
  title: string;
  branch: string;
  base: string;
  status: "open" | "merged" | "closed" | "draft";
  author: string;
  createdAt: IsoTime;
  files: ChangedFile[];
  reviewId: string | null;
  testRunIds: string[];
}

export type ReviewStatus = "awaiting" | "approved" | "changes_requested";
export interface ReviewComment {
  id: string;
  author: string;
  at: IsoTime;
  body: string;
  path?: string;
  line?: number;
  resolved: boolean;
}
export interface Review {
  id: string;
  orgId: string;
  changeId: string;
  status: ReviewStatus;
  reviewers: string[];
  requestedAt: IsoTime;
  comments: ReviewComment[];
  decisions: {
    by: string;
    decision: ReviewStatus;
    at: IsoTime;
    note: string;
    simulated?: boolean;
  }[];
}

export interface TestCase {
  name: string;
  status: "passed" | "failed" | "skipped";
  durationMs: number;
  failure?: { message: string; detail: string };
}
export interface TestSuite {
  name: string;
  framework: string;
  cases: TestCase[];
}
export interface TestRun {
  id: string;
  orgId: string;
  projectId: string;
  changeId: string | null;
  taskId: string | null;
  label: string;
  trigger: string;
  status: "passed" | "failed";
  startedAt: IsoTime;
  durationMs: number;
  suites: TestSuite[];
  /** A rerun requested in the preview replays recorded fixture results; nothing executed. */
  simulated?: boolean;
}

export interface EnvVariable {
  key: string;
  /** Secret values are never present in the preview, only the fact that one is set. */
  value: string | null;
  secret: boolean;
  source: "project" | "environment" | "secret store";
}
export interface Environment {
  id: string;
  orgId: string;
  projectId: string;
  name: string;
  tier: "development" | "staging" | "production";
  status: "healthy" | "degraded" | "unknown" | "stopped";
  url: string;
  region: string;
  autoDeploy: boolean;
  protected: boolean;
  currentDeploymentId: string | null;
  variables: EnvVariable[];
  updatedAt: IsoTime;
}

export type Severity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "triaged" | "accepted_risk" | "false_positive" | "fixed";
export interface Finding {
  id: string;
  orgId: string;
  projectId: string;
  title: string;
  severity: Severity;
  status: FindingStatus;
  source: "secret scan" | "dependency scan" | "static analysis" | "runtime rule";
  location: string;
  detectedAt: IsoTime;
  assigneeId: string | null;
  description: string;
  remediation: string;
  investigationId: string | null;
  history: { at: IsoTime; by: string; action: string; note: string }[];
}

export interface Investigation {
  id: string;
  orgId: string;
  title: string;
  status: "open" | "closed";
  /** Case-scoped: only case members see detail, whatever their organization role. */
  restricted: boolean;
  /**
   * The API's `scope_confirmed`: false until the evidence store has confirmed the case's latest
   * scope. Evidence stays unavailable until then (state S9). Absent means confirmed.
   */
  scopeConfirmed?: boolean;
  caseMemberIds: string[];
  openedAt: IsoTime;
  openedBy: string;
  summary: string;
  findingIds: string[];
  evidenceIds: string[];
  hypotheses: { text: string; confidence: "low" | "medium" | "high"; evidenceIds: string[] }[];
  notes: { at: IsoTime; by: string; body: string }[];
  accessRequested?: boolean;
}

export type EvidenceSource =
  "agent tool log" | "git provider" | "ci system" | "runtime sensor" | "cloud audit";
export interface Evidence {
  id: string;
  orgId: string;
  investigationId: string | null;
  title: string;
  source: EvidenceSource;
  collectedAt: IsoTime | null;
  timeUncertaintyMs: number | null;
  /** Synthetic digest. Nothing in the preview is real evidence or verifiable. */
  digest: string;
  verification: "unavailable" | "not_requested";
  custody: { at: IsoTime; actor: string; action: string; note: string }[];
  gaps: string[];
  redaction: string;
  taskId: string | null;
  available: boolean;
}

export interface TimelineEvent {
  id: string;
  orgId: string;
  investigationId: string | null;
  at: IsoTime | null;
  uncertaintyMs: number | null;
  ordering: "observed" | "inferred" | "unknown";
  source: EvidenceSource;
  actor: string;
  summary: string;
  evidenceId: string | null;
  relation: "observed" | "corroborated" | "inferred" | "unknown";
}

export interface Deployment {
  id: string;
  orgId: string;
  projectId: string;
  environmentId: string;
  version: string;
  commit: string;
  status: "succeeded" | "failed" | "in_progress" | "rolled_back";
  startedAt: IsoTime;
  finishedAt: IsoTime | null;
  triggeredBy: string;
  changeId: string | null;
  notes: string;
  simulated?: boolean;
}

export interface LogLine {
  id: string;
  orgId: string;
  environmentId: string;
  at: IsoTime;
  level: "debug" | "info" | "warn" | "error";
  service: string;
  message: string;
}

export type TimeRange = "1h" | "24h" | "7d";
export interface MetricPanel {
  id: string;
  orgId: string;
  environmentId: string;
  title: string;
  unit: string;
  state: "ok" | "stale" | "unavailable" | "zero";
  staleSince?: IsoTime;
  reason?: string;
  series: Record<TimeRange, number[]>;
}

export type PlanId = "free" | "pro" | "teams" | "enterprise";
export interface Plan {
  id: PlanId;
  name: string;
  samplePrice: string;
  summary: string;
  seats: string;
  /** Members the plan allows; null when unlimited. Read by plan-change checks, never hardcoded in a screen. */
  seatLimit: number | null;
  features: string[];
}
export interface Subscription {
  orgId: string;
  planId: PlanId;
  status: "active" | "trialing" | "past_due";
  seatsIncluded: number;
  renewsAt: IsoTime;
  pendingChange: { planId: PlanId; effectiveAt: IsoTime } | null;
}
/**
 * What is known about consumption. `used` is a number only for `measured`, where 0 is a real, measured
 * zero. `unknown`: nothing was reported. `unavailable`: a measurement exists but cannot be read now.
 * `not_metered`: the entitlement has no consumption (a retention period, a feature).
 */
export type UsageReading = "measured" | "unknown" | "unavailable" | "not_metered";
/**
 * What is known about the limit. `limit` is a number only for `limited`. `not_configured`: the
 * organization has not set one. `not_included`: the plan does not include it.
 */
export type LimitKind = "limited" | "unlimited" | "not_configured" | "unknown" | "not_included";
export interface Entitlement {
  orgId: string;
  key: string;
  label: string;
  unit: string;
  limit: number | null;
  limitKind: LimitKind;
  used: number | null;
  reading: UsageReading;
  state:
    | "ok"
    | "near_limit"
    | "exceeded"
    | "not_included"
    | "unknown"
    | "unavailable"
    | "not_configured";
  /** `metered`: measured usage against a limit that resets. `allowance`: a fixed allowance such as seats. `feature`: included or not. */
  kind: "metered" | "allowance" | "feature";
  /** When a metered limit resets; null for allowances and features. */
  resetsAt: IsoTime | null;
}
export interface UsageRecord {
  orgId: string;
  period: string;
  projectId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  computeMinutes: number;
  sampleAmount: number;
}
export interface InvoiceLine {
  description: string;
  quantity: number;
  unit: string;
  sampleAmount: number;
}
export interface Invoice {
  id: string;
  orgId: string;
  number: string;
  issuedAt: IsoTime;
  periodStart: IsoTime;
  periodEnd: IsoTime;
  status: "paid" | "open" | "void";
  lines: InvoiceLine[];
  paymentMethodId: string | null;
}
export interface PaymentMethod {
  id: string;
  orgId: string;
  label: string;
  last4: string;
  expires: string;
  isDefault: boolean;
}

export interface ApiKey {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdBy: string;
  createdAt: IsoTime;
  expiresAt: IsoTime | null;
  lastUsedAt: IsoTime | null;
  status: "active" | "revoked" | "expired";
}

export interface UserSession {
  id: string;
  /** Shown as the server sends it ("Chrome on macOS"); null when it can't name the device. */
  device: string | null;
  /** Client identifiers (`forge-web`, `forge-cli`, later others); a command line approved in a browser is listed in that browser's session. */
  clients: string[];
  secondFactor: boolean;
  signedInAt: IsoTime;
  lastSeenAt: IsoTime;
  current: boolean;
  revoked: boolean;
}

export interface ActivityItem {
  id: string;
  orgId: string;
  at: IsoTime;
  actor: string;
  kind:
    | "project"
    | "task"
    | "change"
    | "review"
    | "test"
    | "deployment"
    | "finding"
    | "member"
    | "settings";
  summary: string;
  /** Path inside the organization, without the organization prefix. */
  href: string;
  projectId: string | null;
}

export interface Profile {
  userId: string;
  name: string;
  displayName: string;
  email: string;
  timezone: string;
  title: string;
  /** Whether the identity provider has confirmed the address. A personal workspace needs it. */
  emailVerified: boolean;
  /** The API's `revision` (sent as If-Match). A save on an older one is refused with 412 (S6). */
  revision?: number;
}

/**
 * A request to open a case from the time of a personal workspace, after it became a managed
 * organization (the API's `CaseHandover`). The former owner asks; once they are gone, an owner asks
 * in their place (`recovery`). A security analyst who neither asked nor leads decides within seven
 * days. A newer request replaces an older one (`replaced`).
 */
export interface CaseHandover {
  id: string;
  status: "pending" | "approved" | "rejected" | "replaced" | "expired";
  recovery: boolean;
  leadId: string;
  reason: string;
  requestedBy: string;
  requestedAt: IsoTime;
  expiresAt: IsoTime;
  decidedBy?: string;
  decidedAt?: IsoTime;
  /** Required when a request is rejected. */
  decisionReason?: string;
}

/**
 * A case opened while the organization was a personal workspace (the API's `HistoricalCase`). It is
 * closed since the conversion and opens again only through an approved handover.
 */
export interface HistoricalCase {
  id: string;
  orgId: string;
  title: string;
  createdAt: IsoTime;
  /** The current request, if any. */
  handover: CaseHandover | null;
}

/** The whole synthetic world. Plain JSON: it is passed from the server to the preview store. */
export interface PreviewData {
  now: IsoTime;
  currentUserId: string;
  organizations: Organization[];
  users: User[];
  memberships: Membership[];
  teams: Team[];
  invitations: Invitation[];
  integrations: Integration[];
  projects: Project[];
  repositories: Repository[];
  agents: Agent[];
  tasks: Task[];
  conversations: Conversation[];
  changes: Change[];
  reviews: Review[];
  testRuns: TestRun[];
  environments: Environment[];
  findings: Finding[];
  investigations: Investigation[];
  historicalCases: HistoricalCase[];
  evidence: Evidence[];
  timeline: TimelineEvent[];
  deployments: Deployment[];
  logs: LogLine[];
  metrics: MetricPanel[];
  plans: Plan[];
  subscriptions: Subscription[];
  entitlements: Entitlement[];
  usage: UsageRecord[];
  invoices: Invoice[];
  paymentMethods: PaymentMethod[];
  apiKeys: ApiKey[];
  sessions: UserSession[];
  activity: ActivityItem[];
  profile: Profile;
  /** Organization-layer setting values, per organization (the personal layer is browser storage). */
  orgSettings: Record<string, Record<string, string | number | boolean | null>>;
  orgSettingsRevision: Record<string, number>;
  /** The extreme long-name project, included only with ?state=stress. */
  stressProject: Project;
}
