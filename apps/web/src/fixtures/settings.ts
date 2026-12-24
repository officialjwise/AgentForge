/**
 * The synthetic settings registry (design section 2). Each entry carries what the design requires of
 * a registry row that the UI needs: key, description, type, units, allowed values or bounds, safe
 * default, owner, permitted scopes, who may write at each scope, change effect, and any entitlement
 * or platform layer. Organization-layer VALUES are per organization and live in the preview data
 * (`orgSettings`); personal values for the four display preferences live in browser storage.
 * The real registry comes from the 3A contract (3D-3). `validateRegistry` checks this one in tests.
 */
import { PREF_COPY } from "@/lib/prefs-copy";
import type { PreviewRole } from "@/preview/types";

export type Scope = "platform" | "organization" | "user";
export type SettingEffect = "immediately" | "next-session" | "next-run";
export type WriterRole = PreviewRole;
export type SettingSection =
  | "general"
  | "models"
  | "notifications"
  | "security"
  | "api"
  | "interface"
  | "personal-notifications"
  | "personal-models";

/**
 * Where a value is kept. `device`: this browser's localStorage (the four approved display
 * preferences only). `account`: your account, simulated in this tab until the 3A settings API exists.
 * `organization`: the organization layer, simulated per organization in this tab. `platform`: set by
 * AgentForge for every organization; nobody here can change it.
 */
export type Persistence = "device" | "account" | "organization" | "platform";

export interface SettingDef {
  key: string;
  section: SettingSection;
  label: string;
  description: string;
  type: "enum" | "boolean" | "integer";
  unit?: string;
  /** Allowed values for enum and integer-choice settings. */
  allowed?: readonly (string | number | boolean)[];
  /** Labels for enum values. */
  labels?: Record<string, string>;
  /** Inclusive bounds for free integer settings. */
  bounds?: { min: number; max: number };
  /** Meaning of the value 0 when zero is valid, so it is never shown as "empty". */
  zeroMeans?: string;
  default: string | number | boolean;
  owner: string;
  permittedScopes: readonly Scope[];
  /** Roles that may write at each permitted scope. A scope with no entry is read-only for everyone. */
  writers: Partial<Record<Scope, readonly WriterRole[]>>;
  effect: SettingEffect;
  /** Values currently set per layer. The organization layer is filled in per organization at runtime. */
  layers: {
    platform?: { value: string | number | boolean; locked?: boolean };
    organization?: { value: string | number | boolean; locked?: boolean };
  };
  /** A restrictive upper bound set by a higher-priority scope. */
  restriction?: { scope: "platform" | "organization"; max: number; reason: string };
  /** The plan entitlement this setting needs; without it the control is unavailable. */
  entitlement?: { key: string; plans: readonly string[]; reason: string };
  /** Where each scope's value is kept (see Persistence). */
  persistence: Partial<Record<Scope, Persistence>>;
  /** Other words people use for it, for settings search. */
  keywords?: readonly string[];
}

const allRoles: readonly WriterRole[] = ["owner", "admin", "member", "billing", "security"];
const orgAdmins: readonly WriterRole[] = ["owner", "admin"];
/** `setting.write.security` on the server: an owner or a security analyst. */
const securityWriters: readonly WriterRole[] = ["owner", "security"];

export const settingRegistry: readonly SettingDef[] = [
  /* Personal display preferences (account → Preferences). Stored in this browser. */
  {
    key: "ui.theme",
    section: "interface",
    label: PREF_COPY["ui.theme"].label,
    description: PREF_COPY["ui.theme"].description,
    type: "enum",
    allowed: ["dark", "light", "system"],
    labels: { dark: "Dark", light: "Light", system: "System" },
    default: "dark",
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "device" },
    keywords: ["dark mode", "light mode", "colour", "color", "theme"],
    layers: {},
  },
  {
    key: "ui.density",
    section: "interface",
    label: PREF_COPY["ui.density"].label,
    description: PREF_COPY["ui.density"].description,
    type: "enum",
    allowed: ["comfortable", "compact"],
    labels: { comfortable: "Comfortable", compact: "Compact" },
    default: "comfortable",
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "device" },
    keywords: ["compact", "spacing", "row height"],
    layers: {},
  },
  {
    key: "ui.sidebar.collapsed",
    section: "interface",
    label: PREF_COPY["ui.sidebar.collapsed"].label,
    description: PREF_COPY["ui.sidebar.collapsed"].description,
    type: "boolean",
    default: false,
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "device" },
    keywords: ["navigation", "rail", "menu"],
    layers: {},
  },

  /* Personal notifications and coding defaults (Settings → Notifications, Models). Kept for your account; simulated in this tab. */
  {
    key: "notifications.me.approvals",
    section: "personal-notifications",
    label: "Approval requests for me",
    description: "Email you when a plan or a review waits for your decision.",
    type: "boolean",
    default: true,
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["email", "approval", "review"],
    layers: {},
  },
  {
    key: "notifications.me.mentions",
    section: "personal-notifications",
    label: "Mentions",
    description: "Email you when someone mentions you in a conversation or review.",
    type: "boolean",
    default: true,
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["email", "mention", "comment"],
    layers: {},
  },
  {
    key: "notifications.me.digest",
    section: "personal-notifications",
    label: "Activity digest",
    description:
      "A summary of the organization's activity, sent at the organization's digest time.",
    type: "enum",
    allowed: ["daily", "weekly", "off"],
    labels: { daily: "Daily", weekly: "Weekly", off: "Off" },
    default: "daily",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["summary", "email", "weekly"],
    layers: {},
  },
  /* Per category (design draft): where updates reach you. Mandatory messages are not here: they always reach you. */
  {
    key: "notifications.me.category.organization",
    section: "personal-notifications",
    label: "Organization and members",
    description: "Invitations accepted, roles changed, teams and projects you were added to.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "both",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["members", "invitations", "roles", "teams"],
    layers: {},
  },
  {
    key: "notifications.me.category.agentRuns",
    section: "personal-notifications",
    label: "Agent runs",
    description: "A task completes, fails, waits for your input or reaches its budget.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "both",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["agent", "task", "run", "budget"],
    layers: {},
  },
  {
    key: "notifications.me.category.code",
    section: "personal-notifications",
    label: "Code, tests and reviews",
    description: "Changes ready for review, review requests, tests that pass or fail.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "both",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["pull request", "review", "tests", "changes"],
    layers: {},
  },
  {
    key: "notifications.me.category.deployments",
    section: "personal-notifications",
    label: "Deployments",
    description: "Deployments that succeed, fail or roll back, and environment changes.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "app",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["deploy", "rollback", "environment"],
    layers: {},
  },
  {
    key: "notifications.me.category.security",
    section: "personal-notifications",
    label: "Security findings and cases",
    description:
      "New findings at or above your organization's alert level, and case activity you can see.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "both",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["findings", "investigation", "case", "evidence"],
    layers: {},
  },
  {
    key: "notifications.me.category.billing",
    section: "personal-notifications",
    label: "Billing and usage",
    description:
      "Receipts, renewals and usage thresholds. Only owners and billing managers receive these.",
    type: "enum",
    allowed: ["both", "app", "off"],
    labels: { both: "Email and in app", app: "In app only", off: "Off" },
    default: "both",
    owner: "notifications",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "immediately",
    persistence: { user: "account" },
    keywords: ["billing", "invoice", "usage", "payment"],
    layers: {},
  },
  {
    key: "coding.me.permissionMode",
    section: "personal-models",
    label: "Starting permission mode",
    description: "How much a new task may do before it asks you. You can change it on each task.",
    type: "enum",
    allowed: ["ask", "plan", "edit", "agent"],
    labels: { ask: "Ask", plan: "Plan", edit: "Edit", agent: "Agent" },
    default: "plan",
    owner: "web",
    permittedScopes: ["user"],
    writers: { user: allRoles },
    effect: "next-run",
    persistence: { user: "account" },
    keywords: ["permission", "autonomy", "mode", "coding preferences"],
    layers: {},
  },

  /* General */
  {
    key: "tables.defaultPageSize",
    section: "general",
    label: "Rows per page",
    description:
      "How many rows a table shows before it paginates. Members may choose fewer for themselves.",
    type: "integer",
    unit: "rows",
    allowed: [10, 25, 50],
    default: 10,
    owner: "web",
    permittedScopes: ["organization", "user"],
    writers: { organization: orgAdmins, user: allRoles },
    effect: "immediately",
    persistence: { organization: "organization", user: "device" },
    keywords: ["rows", "table", "pagination", "page size"],
    layers: {},
    restriction: {
      scope: "organization",
      max: 25,
      reason: "Your organization limits tables to 25 rows per page.",
    },
  },
  {
    key: "org.defaultProjectVisibility",
    section: "general",
    label: "Default project visibility",
    description: "Visibility of new projects. Existing projects keep their own setting.",
    type: "enum",
    allowed: ["private", "organization"],
    labels: { private: "Private", organization: "Organization" },
    default: "private",
    owner: "control-plane",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["private", "public", "projects"],
    layers: {},
  },
  {
    key: "invitation.expiry",
    section: "general",
    label: "Invitation expiry",
    description: "Days until an invitation can no longer be accepted.",
    type: "integer",
    unit: "days",
    bounds: { min: 1, max: 7 },
    default: 7,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["invite", "expire"],
    layers: {},
    restriction: {
      scope: "platform",
      max: 7,
      reason: "The platform allows at most 7 days. An organization can only choose fewer.",
    },
  },

  /* Models */
  {
    key: "models.default.profile",
    section: "models",
    label: "Default model profile",
    description:
      "The model profile a new task starts with. Profiles are approved by the organization.",
    type: "enum",
    allowed: ["anthropic-balanced", "anthropic-deep", "google-balanced"],
    labels: {
      "anthropic-balanced": "Anthropic · balanced (sample)",
      "anthropic-deep": "Anthropic · deep reasoning (sample)",
      "google-balanced": "Google · balanced (sample)",
    },
    default: "anthropic-balanced",
    owner: "model-gateway",
    permittedScopes: ["organization", "user"],
    writers: { organization: orgAdmins, user: allRoles },
    effect: "next-run",
    persistence: { organization: "organization", user: "account" },
    keywords: ["model", "provider", "anthropic", "google"],
    layers: {},
  },
  {
    key: "models.default.effort",
    section: "models",
    label: "Default effort",
    description: "How much reasoning a new task uses by default. Higher effort costs more.",
    type: "enum",
    allowed: ["low", "medium", "high"],
    labels: { low: "Low", medium: "Medium", high: "High" },
    default: "medium",
    owner: "model-gateway",
    permittedScopes: ["organization", "user"],
    writers: { organization: orgAdmins, user: allRoles },
    effect: "next-run",
    persistence: { organization: "organization", user: "account" },
    keywords: ["reasoning", "thinking"],
    layers: {},
  },
  {
    key: "models.fallback.enabled",
    section: "models",
    label: "Allow provider fallback",
    description:
      "Let a run switch to the secondary provider when the primary is unavailable. A switch is always shown in the run and audited.",
    type: "boolean",
    default: true,
    owner: "model-gateway",
    permittedScopes: ["organization"],
    writers: { organization: ["owner"] },
    effect: "next-run",
    persistence: { organization: "organization" },
    keywords: ["provider", "failover", "backup"],
    layers: {},
  },
  {
    key: "agents.maxConcurrentRuns",
    section: "models",
    label: "Concurrent agent runs",
    description: "Runs that may execute at the same time in this organization.",
    type: "integer",
    unit: "runs",
    bounds: { min: 0, max: 20 },
    zeroMeans: "0 pauses all new runs",
    default: 5,
    owner: "agent-runtime",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "next-run",
    persistence: { organization: "organization" },
    keywords: ["parallel", "concurrency", "limit", "runs"],
    layers: {},
    restriction: {
      scope: "platform",
      max: 10,
      reason: "The platform allows at most 10 concurrent runs per organization during the pilot.",
    },
  },

  /* Notifications */
  {
    key: "notifications.approvals.enabled",
    section: "notifications",
    label: "Approval requests",
    description: "Notify reviewers when an agent or a person asks for approval.",
    type: "boolean",
    default: true,
    owner: "notifications",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["approval", "review request"],
    layers: {},
  },
  {
    key: "notifications.digest.hourUtc",
    section: "notifications",
    label: "Daily digest time",
    description: "Hour of day (UTC) the daily activity digest is sent.",
    type: "integer",
    unit: "hour (UTC)",
    bounds: { min: 0, max: 23 },
    zeroMeans: "0 is midnight UTC",
    default: 8,
    owner: "notifications",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["digest", "summary", "daily", "time"],
    layers: {},
  },
  {
    key: "notifications.findings.minSeverity",
    section: "notifications",
    label: "Finding alerts from",
    description: "Lowest severity of a security finding that notifies the security team.",
    type: "enum",
    allowed: ["critical", "high", "medium", "low"],
    labels: { critical: "Critical", high: "High", medium: "Medium", low: "Low" },
    default: "high",
    owner: "notifications",
    permittedScopes: ["organization"],
    writers: { organization: ["owner", "admin", "security"] },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["security alerts", "severity"],
    layers: {},
  },

  /* Security: the server's four security settings. Each is restrict_only: an organization can
     only make the platform's rule stricter. Changing one needs an owner or a security analyst
     with a recent second factor. */
  {
    key: "auth.mfa.requirement",
    section: "security",
    label: "Second factor required for",
    description:
      "Who must use a second factor. Privileged roles always need one before they change anything.",
    type: "enum",
    allowed: ["privileged_roles", "everyone"],
    labels: { privileged_roles: "Privileged roles", everyone: "Everyone" },
    default: "privileged_roles",
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: securityWriters },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["mfa", "2fa", "two-factor", "second factor"],
    layers: {},
  },
  {
    key: "auth.session.absolute_lifetime",
    section: "security",
    label: "Longest session",
    description: "Hours until a browser session ends, however active it is.",
    type: "integer",
    unit: "hours",
    bounds: { min: 1, max: 12 },
    default: 12,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: securityWriters },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["session length", "sign-out", "lifetime"],
    layers: {},
    restriction: {
      scope: "platform",
      max: 12,
      reason: "The platform allows at most 12 hours. An organization can only choose fewer.",
    },
  },
  {
    key: "auth.session.idle_timeout",
    section: "security",
    label: "Idle sign-out",
    description: "Minutes without activity until a browser session ends.",
    type: "integer",
    unit: "minutes",
    bounds: { min: 5, max: 30 },
    default: 30,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: securityWriters },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["timeout", "idle", "inactivity"],
    layers: {},
    restriction: {
      scope: "platform",
      max: 30,
      reason: "The platform allows at most 30 minutes. An organization can only choose fewer.",
    },
  },
  {
    key: "auth.step_up.max_age",
    section: "security",
    label: "Second factor counts as fresh for",
    description: "Minutes for which a second factor counts as fresh for a sensitive action.",
    type: "integer",
    unit: "minutes",
    bounds: { min: 1, max: 15 },
    default: 15,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: securityWriters },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["step-up", "confirm", "sensitive action", "reauthenticate"],
    layers: {},
    restriction: {
      scope: "platform",
      max: 15,
      reason: "The platform allows at most 15 minutes. An organization can only choose fewer.",
    },
  },

  /* API access */
  {
    key: "api.keys.maxLifetimeDays",
    section: "api",
    label: "Maximum key lifetime",
    description: "The longest expiry a new API key may have.",
    type: "integer",
    unit: "days",
    bounds: { min: 1, max: 365 },
    default: 90,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: orgAdmins },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["expiry", "token lifetime"],
    layers: {},
  },
  {
    key: "api.keys.requireExpiry",
    section: "api",
    label: "Require an expiry date",
    description: "New API keys must expire. Keys without an expiry cannot be created.",
    type: "boolean",
    default: true,
    owner: "identity",
    permittedScopes: ["organization"],
    writers: { organization: ["owner"] },
    effect: "immediately",
    persistence: { organization: "organization" },
    keywords: ["expiry", "never expire"],
    layers: {},
  },
];

/** Fixed safety rules. They are shown so people know they exist; no switch can turn them off. */
export const safetyInvariants: readonly { title: string; detail: string }[] = [
  {
    title: "Tenant isolation",
    detail: "Data, queues and caches are scoped to one organization. No setting disables this.",
  },
  {
    title: "Evidence integrity",
    detail: "Evidence records are append-only; no person or agent can edit or delete them.",
  },
  {
    title: "Approval for production changes",
    detail: "Deployments to protected environments always need an approval.",
  },
  {
    title: "Audit protection",
    detail: "Administrative changes are always recorded, including rejected ones.",
  },
  {
    title: "Secrets stay in the secret store",
    detail: "Secret values are never returned as settings or shown in the browser.",
  },
];
