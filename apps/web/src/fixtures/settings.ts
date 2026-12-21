/**
 * The synthetic settings registry (design section 2). Each entry carries what the design requires of
 * a registry row that the UI needs: key, description, type, units, allowed values or bounds, safe
 * default, owner, permitted scopes, who may write at each scope, change effect, and any entitlement
 * or platform layer. Organization-layer VALUES are per organization and live in the preview data
 * (`orgSettings`); personal values for the four display preferences live in browser storage.
 * The real registry comes from the 3A contract (3D-3). `validateRegistry` checks this one in tests.
 */
import type { PreviewRole } from "@/preview/types";

export type Scope = "platform" | "organization" | "user";
export type SettingEffect = "immediately" | "next-session" | "next-run";
export type WriterRole = PreviewRole;
export type SettingSection = "general" | "models" | "notifications" | "security" | "api" | "interface";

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
}

const allRoles: readonly WriterRole[] = ["owner", "admin", "member", "billing", "security"];
const orgAdmins: readonly WriterRole[] = ["owner", "admin"];

export const settingRegistry: readonly SettingDef[] = [
  /* Personal display preferences (account → Preferences). Stored in this browser. */
  { key: "ui.theme", section: "interface", label: "Theme", description: "Colour scheme of the workspace. System follows the operating system.", type: "enum", allowed: ["dark", "light", "system"], labels: { dark: "Dark", light: "Light", system: "System" }, default: "dark", owner: "web", permittedScopes: ["user"], writers: { user: allRoles }, effect: "immediately", layers: {} },
  { key: "ui.density", section: "interface", label: "Density", description: "Row height and spacing of tables, forms and panels.", type: "enum", allowed: ["comfortable", "compact"], labels: { comfortable: "Comfortable", compact: "Compact" }, default: "comfortable", owner: "web", permittedScopes: ["user"], writers: { user: allRoles }, effect: "immediately", layers: {} },
  { key: "ui.sidebar.collapsed", section: "interface", label: "Collapse the sidebar", description: "Show the navigation as an icon rail on wide screens.", type: "boolean", default: false, owner: "web", permittedScopes: ["user"], writers: { user: allRoles }, effect: "immediately", layers: {} },

  /* General */
  { key: "tables.defaultPageSize", section: "general", label: "Rows per page", description: "How many rows a table shows before it paginates. Members may choose fewer for themselves.", type: "integer", unit: "rows", allowed: [10, 25, 50], default: 10, owner: "web", permittedScopes: ["organization", "user"], writers: { organization: orgAdmins, user: allRoles }, effect: "immediately", layers: {},
    restriction: { scope: "organization", max: 25, reason: "Your organization limits tables to 25 rows per page." } },
  { key: "org.defaultProjectVisibility", section: "general", label: "Default project visibility", description: "Visibility of new projects. Existing projects keep their own setting.", type: "enum", allowed: ["private", "organization"], labels: { private: "Private", organization: "Organization" }, default: "private", owner: "control-plane", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "immediately", layers: {} },
  { key: "org.invitations.expiryDays", section: "general", label: "Invitation expiry", description: "How long a member invitation stays valid before it must be sent again.", type: "integer", unit: "days", bounds: { min: 1, max: 30 }, default: 7, owner: "identity", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "next-session", layers: {},
    restriction: { scope: "platform", max: 14, reason: "The platform allows invitations to stay valid for at most 14 days." } },

  /* Models */
  { key: "models.default.profile", section: "models", label: "Default model profile", description: "The model profile a new task starts with. Profiles are approved by the organization.", type: "enum", allowed: ["anthropic-balanced", "anthropic-deep", "google-balanced"], labels: { "anthropic-balanced": "Anthropic · balanced (sample)", "anthropic-deep": "Anthropic · deep reasoning (sample)", "google-balanced": "Google · balanced (sample)" }, default: "anthropic-balanced", owner: "model-gateway", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "next-run", layers: {} },
  { key: "models.default.effort", section: "models", label: "Default effort", description: "How much reasoning a new task uses by default. Higher effort costs more.", type: "enum", allowed: ["low", "medium", "high"], labels: { low: "Low", medium: "Medium", high: "High" }, default: "medium", owner: "model-gateway", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "next-run", layers: {} },
  { key: "models.fallback.enabled", section: "models", label: "Allow provider fallback", description: "Let a run switch to the secondary provider when the primary is unavailable. A switch is always shown in the run and audited.", type: "boolean", default: true, owner: "model-gateway", permittedScopes: ["organization"], writers: { organization: ["owner"] }, effect: "next-run", layers: {} },
  { key: "agents.maxConcurrentRuns", section: "models", label: "Concurrent agent runs", description: "Runs that may execute at the same time in this organization.", type: "integer", unit: "runs", bounds: { min: 0, max: 20 }, zeroMeans: "0 pauses all new runs", default: 5, owner: "agent-runtime", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "next-run", layers: {},
    restriction: { scope: "platform", max: 10, reason: "The platform allows at most 10 concurrent runs per organization during the pilot." } },

  /* Notifications */
  { key: "notifications.approvals.enabled", section: "notifications", label: "Approval requests", description: "Notify reviewers when an agent or a person asks for approval.", type: "boolean", default: true, owner: "notifications", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "immediately", layers: {} },
  { key: "notifications.digest.hourUtc", section: "notifications", label: "Daily digest time", description: "Hour of day (UTC) the daily activity digest is sent.", type: "integer", unit: "hour (UTC)", bounds: { min: 0, max: 23 }, zeroMeans: "0 is midnight UTC", default: 8, owner: "notifications", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "immediately", layers: {} },
  { key: "notifications.findings.minSeverity", section: "notifications", label: "Finding alerts from", description: "Lowest severity of a security finding that notifies the security team.", type: "enum", allowed: ["critical", "high", "medium", "low"], labels: { critical: "Critical", high: "High", medium: "Medium", low: "Low" }, default: "high", owner: "notifications", permittedScopes: ["organization"], writers: { organization: ["owner", "admin", "security"] }, effect: "immediately", layers: {} },

  /* Security */
  { key: "security.mfa.required", section: "security", label: "Require multi-factor authentication", description: "Members must use MFA at the identity provider to open this organization.", type: "boolean", default: false, owner: "identity", permittedScopes: ["organization"], writers: { organization: ["owner"] }, effect: "next-session", layers: {} },
  { key: "security.sso.enforced", section: "security", label: "Enforce single sign-on", description: "Members sign in only through your organization's identity provider.", type: "boolean", default: false, owner: "identity", permittedScopes: ["organization"], writers: { organization: ["owner"] }, effect: "next-session", layers: {},
    entitlement: { key: "sso", plans: ["enterprise"], reason: "Single sign-on is part of the Enterprise plan." } },
  { key: "security.session.maxIdleMinutes", section: "security", label: "Idle sign-out", description: "Minutes of inactivity before a session ends. Set by the platform for every organization.", type: "integer", unit: "minutes", bounds: { min: 5, max: 480 }, default: 60, owner: "identity", permittedScopes: ["platform"], writers: {}, effect: "next-session", layers: { platform: { value: 60, locked: true } } },

  /* API access */
  { key: "api.keys.maxLifetimeDays", section: "api", label: "Maximum key lifetime", description: "The longest expiry a new API key may have.", type: "integer", unit: "days", bounds: { min: 1, max: 365 }, default: 90, owner: "identity", permittedScopes: ["organization"], writers: { organization: orgAdmins }, effect: "immediately", layers: {} },
  { key: "api.keys.requireExpiry", section: "api", label: "Require an expiry date", description: "New API keys must expire. Keys without an expiry cannot be created.", type: "boolean", default: true, owner: "identity", permittedScopes: ["organization"], writers: { organization: ["owner"] }, effect: "immediately", layers: {} },
];

/** Fixed safety rules. They are shown so people know they exist; no switch can turn them off. */
export const safetyInvariants: readonly { title: string; detail: string }[] = [
  { title: "Tenant isolation", detail: "Data, queues and caches are scoped to one organization. No setting disables this." },
  { title: "Evidence integrity", detail: "Evidence records are append-only; no person or agent can edit or delete them." },
  { title: "Approval for production changes", detail: "Deployments to protected environments always need an approval." },
  { title: "Audit protection", detail: "Administrative changes are always recorded, including rejected ones." },
  { title: "Secrets stay in the secret store", detail: "Secret values are never returned as settings or shown in the browser." },
];
