import type { BadgeTone } from "@agentforge/ui/react";
import type { CaseHandover, CaseMember, CaseScope, CaseSummary } from "@/api/cases";
import { UNSAFE_TEXT } from "./text-rules";

/** Words for the live Investigations pages, from the contract's own names. */

export const CASE_PURPOSES: Readonly<Record<CaseSummary["purpose"], string>> = {
  incident_investigation: "Incident investigation",
  policy_review: "Policy review",
  compliance_audit: "Compliance audit",
  legal_matter: "Legal matter",
  operational_analysis: "Operational analysis",
  exercise: "Exercise",
};

export const CASE_ROLES: Readonly<Record<CaseMember["role"], string>> = {
  case_lead: "Lead",
  case_investigator: "Investigator",
  case_viewer: "Viewer",
  case_personal: "Personal workspace owner",
};

/** The longest reason the contract takes. */
export const CASE_REASON_MAX = 512;

/** A reason as it is sent: one line, because the contract takes no line breaks. */
export function caseReason(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** What is wrong with a reason before it is sent, or null. */
export function caseReasonError(value: string): string | null {
  const reason = caseReason(value);
  if (reason === "") return "Give a reason.";
  if (reason.length > CASE_REASON_MAX) return `Use at most ${CASE_REASON_MAX} characters.`;
  if (UNSAFE_TEXT.test(reason)) return "Remove the characters that can’t be shown.";
  return null;
}

/** A moment to the minute, in UTC and saying so, since a scope's bounds are exact. */
export function utcMinute(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const text = d.toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
}

/** Which period a scope covers, by when the evidence arrived. An open end is said, not guessed. */
export function scopePeriod(scope: Pick<CaseScope, "ingested_from" | "ingested_until">): string {
  const { ingested_from: from, ingested_until: until } = scope;
  if (from && until) return `From ${utcMinute(from)} until ${utcMinute(until)}`;
  if (from) return `From ${utcMinute(from)}, with no end`;
  if (until) return `Until ${utcMinute(until)}, with no start`;
  return "No limit in time";
}

/** How an old case's newest request stands. */
export const HANDOVER_STATUS: Readonly<
  Record<CaseHandover["status"], { label: string; tone: BadgeTone }>
> = {
  pending: { label: "Waiting for a decision", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  replaced: { label: "Replaced by a newer request", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};
