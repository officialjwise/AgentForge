import type { Entitlement } from "@/preview/types";

/**
 * How one entitlement reads in Usage. Six cases stay distinct: a measured zero, unknown usage,
 * unavailable usage, an unlimited allowance, one that is not configured, and one the plan does not
 * include. Only a measurement is ever written as a number, so unknown or unavailable usage is never
 * shown as zero, and an unknown allowance is never shown as none or unlimited.
 */
export interface EntitlementView {
  /** A meter only when a measured value meets a numeric limit. */
  meter: { value: number; max: number; text: string } | null;
  /** The value as written beside the label. */
  value: string;
  /** A sentence saying what the value means, when it is not a measurement against a limit. */
  note: string | null;
  /** How far a measured value is over its limit; 0 otherwise. */
  over: number;
  status: { value: Entitlement["state"]; label: string };
}

export const STATE_LABEL: Record<Entitlement["state"], string> = {
  ok: "Within limit",
  near_limit: "Near limit",
  exceeded: "Over limit",
  not_included: "Not in plan",
  unknown: "Unknown",
  unavailable: "Unavailable",
  not_configured: "Not configured",
};

const fmt = (n: number) => n.toLocaleString("en");
const withUnit = (n: number, unit: string) => (unit ? `${fmt(n)} ${unit}` : fmt(n));

function limitNote(kind: Entitlement["limitKind"]): string | null {
  switch (kind) {
    case "unlimited":
      return "No limit on this plan.";
    case "not_configured":
      return "No limit is set for this organization.";
    case "unknown":
      return "The limit is not reported.";
    default:
      return null;
  }
}

/**
 * Seats in use against a plan's seat limit, for a plan change. Only a measured count is compared:
 * an unknown count is reported as unchecked, never taken as zero (which would let a downgrade pass).
 */
export function seatCheck(
  seats: Entitlement | undefined,
  seatLimit: number | null,
): { used: number | null; over: boolean; unchecked: boolean } {
  const used = seats && seats.reading === "measured" ? seats.used : null;
  if (seatLimit === null) return { used, over: false, unchecked: false };
  return used === null
    ? { used, over: false, unchecked: true }
    : { used, over: used > seatLimit, unchecked: false };
}

export function describeEntitlement(e: Entitlement): EntitlementView {
  const status = { value: e.state, label: STATE_LABEL[e.state] };

  if (e.kind === "feature" || e.limitKind === "not_included") {
    const included = e.limitKind !== "not_included" && e.state !== "not_included";
    return included
      ? {
          meter: null,
          value: "Included",
          note: null,
          over: 0,
          status: { value: "ok", label: "Included" },
        }
      : {
          meter: null,
          value: "Not in plan",
          note: "Not part of the current plan.",
          over: 0,
          status: { value: "not_included", label: STATE_LABEL.not_included },
        };
  }

  // A measurement: the only case that is written as a number. 0 here is a measured zero.
  if (e.reading === "measured" && e.used !== null) {
    if (e.limitKind === "limited" && e.limit !== null) {
      const over = e.used > e.limit ? e.used - e.limit : 0;
      const text = `${fmt(e.used)} of ${withUnit(e.limit, e.unit)}`;
      return {
        meter: {
          value: Math.min(e.used, e.limit),
          max: e.limit,
          text: over ? `${text}, ${fmt(over)} over` : text,
        },
        value: text,
        note: null,
        over,
        status,
      };
    }
    return {
      meter: null,
      value: withUnit(e.used, e.unit),
      note: limitNote(e.limitKind === "limited" ? "unknown" : e.limitKind),
      over: 0,
      status,
    };
  }

  if (e.reading === "unavailable") {
    return {
      meter: null,
      value: "Unavailable, not zero",
      note: "The measurement can't be read right now.",
      over: 0,
      status,
    };
  }
  // Metered usage with nothing reported, or a "measured" record that carries no value.
  if (e.reading === "unknown" || e.reading === "measured") {
    return {
      meter: null,
      value: "Unknown, not zero",
      note: "No measurement has been reported for this period.",
      over: 0,
      status,
    };
  }

  // Nothing to measure (a retention period, a cap): the allowance itself is the value.
  switch (e.limitKind) {
    case "limited":
      return e.limit !== null
        ? { meter: null, value: withUnit(e.limit, e.unit), note: null, over: 0, status }
        : {
            meter: null,
            value: "Unknown",
            note: "This plan does not report a value. Unknown is not none and not unlimited.",
            over: 0,
            status,
          };
    case "unlimited":
      return { meter: null, value: "Unlimited", note: null, over: 0, status };
    case "not_configured":
      return {
        meter: null,
        value: "Not configured",
        note: "No value is set for this organization.",
        over: 0,
        status,
      };
    default:
      return {
        meter: null,
        value: "Unknown",
        note: "This plan does not report a value. Unknown is not none and not unlimited.",
        over: 0,
        status,
      };
  }
}
