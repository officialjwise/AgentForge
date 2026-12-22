import type { RoleId } from "./roles";

/**
 * The shape of a platform configuration entry as the console needs it (design section 2, ADR-0018
 * Proposed). 3A owns the registry contract and 3C the administration of it; when they exist this
 * type is replaced by the generated contract and the handoff records any field that differs.
 */
export type ConfigType = "boolean" | "integer" | "enum" | "duration" | "secret" | "version_ref";
export type ConfigScope = "platform" | "environment" | "organization" | "personal";
export type ChangeEffect = "immediate" | "next_run" | "restart" | "next_session";
export type ConfigSource = "default" | "platform" | "environment" | "unset";

export interface ConfigRevision {
  rev: number;
  value: string | null;
  at: string;
  actorId: string;
  reason: string;
  approvalId?: string;
  state: "active" | "superseded" | "proposed" | "rejected";
  /** Set on a revision that restored an earlier one. */
  rollbackOf?: number;
}

export interface ConfigEntry {
  key: string;
  description: string;
  group:
    | "Approvals and access"
    | "Managed execution"
    | "Security policy"
    | "Feature flags"
    | "AI operations"
    | "Interface defaults"
    | "Support";
  type: ConfigType;
  unit?: string;
  /** Allowed values for enums; bounds for integers. */
  allowed?: readonly string[];
  min?: number;
  max?: number;
  /** Safe default; null means none is built in (owner decision required). */
  safeDefault: string | null;
  ownerRole: RoleId;
  scopes: ConfigScope[];
  /** Which scope currently supplies the effective value. */
  source: ConfigSource;
  /** Locked: lower scopes cannot override; editing is blocked with the reason. */
  lock?: string;
  /** Matrix row that governs a change; null when no row defines it yet (OD-33). */
  row: number | null;
  /** For keys whose broadening and tightening differ (policy defaults, limits). */
  tightenRow?: number;
  broadenRow?: number;
  /** Ordering used to decide tighten vs broaden, most restrictive first. */
  restrictiveOrder?: readonly string[];
  changeEffect: ChangeEffect;
  securitySensitive: boolean;
  openDecision?: string;
  revisions: ConfigRevision[];
}

export function activeRevision(entry: ConfigEntry): ConfigRevision | undefined {
  return entry.revisions.find((r) => r.state === "active");
}

export function effectiveValue(entry: ConfigEntry): string | null {
  return activeRevision(entry)?.value ?? entry.safeDefault;
}

/** Validates a proposed value against the entry's type and bounds. Returns an error or undefined. */
export function validateValue(entry: ConfigEntry, raw: string): string | undefined {
  const value = raw.trim();
  if (entry.type === "secret")
    return "Secret values are never entered or shown here. Rotate them through the secret store.";
  if (entry.type === "version_ref")
    return "Activate a reviewed version from AI operations; versions are not typed in.";
  if (value === "") return "Enter a value.";
  if (entry.type === "boolean" && value !== "true" && value !== "false")
    return "Choose true or false.";
  if (entry.type === "enum" && entry.allowed && !entry.allowed.includes(value))
    return `Choose one of: ${entry.allowed.join(", ")}.`;
  if (entry.type === "integer") {
    if (!/^-?\d+$/.test(value)) return "Enter a whole number.";
    const n = Number(value);
    if (entry.min !== undefined && n < entry.min)
      return `The minimum is ${entry.min}${entry.unit ? ` ${entry.unit}` : ""}.`;
    if (entry.max !== undefined && n > entry.max)
      return `The maximum is ${entry.max}${entry.unit ? ` ${entry.unit}` : ""}.`;
  }
  if (entry.type === "duration")
    return "This duration is an owner decision and cannot be set from the console yet.";
  if (value === effectiveValue(entry)) return "That is already the effective value.";
  return undefined;
}

/** Whether a change from `from` to `to` tightens (more restrictive) or broadens. */
export function direction(
  entry: ConfigEntry,
  from: string | null,
  to: string,
): "tighten" | "broaden" | "neutral" {
  if (entry.restrictiveOrder && from !== null) {
    const a = entry.restrictiveOrder.indexOf(from);
    const b = entry.restrictiveOrder.indexOf(to);
    if (a >= 0 && b >= 0) return b < a ? "tighten" : b > a ? "broaden" : "neutral";
  }
  if (entry.type === "integer" && from !== null && entry.tightenRow) {
    return Number(to) < Number(from) ? "tighten" : "broaden";
  }
  return "neutral";
}

/** The matrix row governing a change to this entry in this direction. */
export function governingRow(entry: ConfigEntry, from: string | null, to: string): number | null {
  const dir = direction(entry, from, to);
  if (dir === "tighten" && entry.tightenRow) return entry.tightenRow;
  if (dir === "broaden" && entry.broadenRow) return entry.broadenRow;
  return entry.row;
}

/**
 * Fixed safety rules: not settings. Shown so nobody looks for a switch (design section 2: no switch
 * may disable tenant isolation, evidence integrity, mandatory approvals or audit protection).
 */
export const PROTECTED_CONTROLS = [
  {
    id: "tenant-isolation",
    label: "Tenant isolation",
    detail:
      "Every query and grant is tenant-scoped at the API, storage, queue and cache boundaries.",
  },
  {
    id: "evidence-integrity",
    label: "Evidence integrity",
    detail: "No administration identity can modify or delete evidence (matrix rows 29 and 52).",
  },
  {
    id: "mandatory-approvals",
    label: "Mandatory approvals",
    detail:
      "Class B and C actions always need their approval; class C never falls back to self-approval.",
  },
  {
    id: "audit-protection",
    label: "Audit protection",
    detail:
      "Every administration decision is recorded; the trail cannot be disabled or rewritten (row 52).",
  },
] as const;
