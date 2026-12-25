import type { Entitlement } from "@/api/entitlements";

/**
 * How one of the server's entitlements reads in Usage, with the approved panel's six cases kept
 * apart: a measured count (zero included), unknown usage, unavailable usage, an unlimited allowance,
 * one that is not configured, and one the plan doesn't include. Only a measurement is written as a
 * number of things used, so unknown or unavailable usage never reads as zero, and an unknown limit
 * never reads as none or unlimited.
 */

/** Words for the keys the server sends today; another key is shown by its key. */
export const ENTITLEMENT_LABELS: Readonly<Record<string, string>> = {
  seats: "Seats",
  projects: "Projects",
  service_identities: "Service identities",
  cases: "Cases",
};

export function entitlementLabel(e: Pick<Entitlement, "key">): string {
  return ENTITLEMENT_LABELS[e.key] ?? e.key;
}

export type UsageState =
  "ok" | "exceeded" | "not_included" | "unknown" | "unavailable" | "not_configured";

export const USAGE_STATE_LABELS: Readonly<Record<UsageState, string>> = {
  ok: "Within limit",
  exceeded: "Over limit",
  not_included: "Not in plan",
  unknown: "Unknown",
  unavailable: "Unavailable",
  not_configured: "Not configured",
};

export interface UsageView {
  /** A meter only when a measured count meets a numeric limit. */
  meter: { value: number; max: number; text: string } | null;
  value: string;
  /** What the value means, when it is not a count against a limit. */
  note: string | null;
  /** How far a measured count is over its limit; 0 otherwise. */
  over: number;
  state: UsageState;
}

const fmt = (n: number) => n.toLocaleString("en");
const withUnit = (n: number, unit: string) => `${fmt(n)} ${unit}`;
const UNKNOWN_LIMIT = "The plan doesn’t report a limit. Unknown is not none and not unlimited.";

function limitNote(kind: Entitlement["limit_kind"]): string | null {
  switch (kind) {
    case "unlimited":
      return "No limit on this plan.";
    case "not_configured":
      return "No limit is set for this organization.";
    case "unknown":
      return UNKNOWN_LIMIT;
    default:
      return null;
  }
}

export function describeUsage(e: Entitlement): UsageView {
  if (e.limit_kind === "not_included") {
    return {
      meter: null,
      value: "Not in plan",
      note: "Not part of the current plan.",
      over: 0,
      state: "not_included",
    };
  }
  if (e.kind === "feature") {
    return { meter: null, value: "Included", note: null, over: 0, state: "ok" };
  }
  // A measurement: the only case written as a count. 0 here is a measured zero.
  if (e.reading === "measured" && e.used !== null) {
    if (e.limit_kind === "limited" && e.limit !== null) {
      const over = e.used > e.limit ? e.used - e.limit : 0;
      const text = `${fmt(e.used)} of ${withUnit(e.limit, e.unit)}`;
      return {
        meter: {
          value: Math.min(e.used, e.limit),
          max: e.limit,
          text: over ? `${text}, ${fmt(over)} over` : text,
        },
        value: over ? `${text}, ${fmt(over)} over` : text,
        note: null,
        over,
        state: over ? "exceeded" : "ok",
      };
    }
    const kind = e.limit_kind === "limited" ? "unknown" : e.limit_kind;
    return {
      meter: null,
      value: withUnit(e.used, e.unit),
      note: limitNote(kind),
      over: 0,
      state: kind === "not_configured" ? "not_configured" : kind === "unknown" ? "unknown" : "ok",
    };
  }
  if (e.reading === "unavailable") {
    return {
      meter: null,
      value: "Unavailable, not zero",
      note: "The measurement can’t be read right now.",
      over: 0,
      state: "unavailable",
    };
  }
  if (e.reading === "unknown" || e.reading === "measured") {
    return {
      meter: null,
      value: "Unknown, not zero",
      note: "No measurement has been reported.",
      over: 0,
      state: "unknown",
    };
  }
  // Not metered: the allowance itself is the value.
  switch (e.limit_kind) {
    case "limited":
      return e.limit !== null
        ? { meter: null, value: withUnit(e.limit, e.unit), note: null, over: 0, state: "ok" }
        : { meter: null, value: "Unknown", note: UNKNOWN_LIMIT, over: 0, state: "unknown" };
    case "unlimited":
      return { meter: null, value: "Unlimited", note: null, over: 0, state: "ok" };
    case "not_configured":
      return {
        meter: null,
        value: "Not configured",
        note: "No value is set for this organization.",
        over: 0,
        state: "not_configured",
      };
    default:
      return { meter: null, value: "Unknown", note: UNKNOWN_LIMIT, over: 0, state: "unknown" };
  }
}
