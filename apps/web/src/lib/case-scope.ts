import type { CaseScope, NewCase } from "@/api/cases";
import { describeProblem, type Problem } from "./problems";

/**
 * What a case may look at, as somebody types it: checked by the contract's own rules before it is
 * sent, and turned into the request. The API still decides.
 */

export type CasePurpose = CaseScope["purpose"];
type Terms = NewCase["scope"];

export interface ScopeDraft {
  purpose: CasePurpose | "";
  /** Identifiers, one per line. Commas and spaces work as well. */
  sources: string;
  /** `YYYY-MM-DDTHH:MM` in UTC, as a date field holds it, or empty for no limit. */
  from: string;
  until: string;
}
export type ScopeErrors = Partial<Record<keyof ScopeDraft, string>>;
/** The fields in the order they are on the page, so the first wrong one gets the focus. */
export const SCOPE_FIELDS = ["purpose", "sources", "from", "until"] as const;

export const CASE_SOURCES_MAX = 100;
const SOURCE = /^[A-Za-z0-9._:-]{1,128}$/;
const MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export const EMPTY_SCOPE: ScopeDraft = { purpose: "", sources: "", from: "", until: "" };

/** The identifiers in the text, each once and in the order typed. */
export function sourceIds(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

const minuteOf = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");

export function scopeDraft(scope: CaseScope): ScopeDraft {
  return {
    purpose: scope.purpose,
    sources: scope.source_ids.join("\n"),
    from: minuteOf(scope.ingested_from),
    until: minuteOf(scope.ingested_until),
  };
}

/**
 * A bound as it is sent. The field shows whole minutes, so a bound nobody changed goes back exactly
 * as it was read: otherwise saving would move it, and with it what the case may look at.
 */
function bound(text: string, before: string | null | undefined): string | null {
  if (before && text === minuteOf(before)) return before;
  return text ? `${text}:00Z` : null;
}

/** The scope as sent. Single records the scope was limited to stay, since the form can't show them. */
export function scopeTerms(draft: ScopeDraft, before: CaseScope | null = null): Terms {
  return {
    purpose: draft.purpose as CasePurpose,
    source_ids: sourceIds(draft.sources),
    ingested_from: bound(draft.from, before?.ingested_from),
    ingested_until: bound(draft.until, before?.ingested_until),
    ...(before?.evidence_ranges ? { evidence_ranges: before.evidence_ranges } : {}),
  };
}

export function validateScope(draft: ScopeDraft, before: CaseScope | null = null): ScopeErrors {
  const errors: ScopeErrors = {};
  if (!draft.purpose) errors.purpose = "Choose a purpose.";
  const ids = sourceIds(draft.sources);
  const wrong = ids.find((s) => !SOURCE.test(s));
  if (ids.length === 0) errors.sources = "Enter at least one evidence source.";
  else if (wrong)
    errors.sources = `“${wrong.slice(0, 40)}${wrong.length > 40 ? "…" : ""}” can’t be a source. Use letters, numbers, dots, colons, hyphens and underscores, up to 128.`;
  else if (ids.length > CASE_SOURCES_MAX)
    errors.sources = `Use at most ${CASE_SOURCES_MAX} sources. There are ${ids.length}.`;
  for (const field of ["from", "until"] as const)
    if (draft[field] && !MINUTE.test(draft[field])) errors[field] = "Enter a date and a time.";
  if (!errors.from && !errors.until) {
    const { ingested_from: from, ingested_until: until } = scopeTerms(draft, before);
    if (from && until && Date.parse(until) <= Date.parse(from))
      errors.until = "This must be after the start.";
  }
  return errors;
}

/** Whether the draft would change anything: the order of the sources doesn't count. */
export function scopeChanged(draft: ScopeDraft, scope: CaseScope): boolean {
  const next = scopeTerms(draft, scope);
  const sorted = (ids: readonly string[]) => [...ids].sort().join("\n");
  return (
    next.purpose !== scope.purpose ||
    sorted(next.source_ids) !== sorted(scope.source_ids) ||
    next.ingested_from !== scope.ingested_from ||
    next.ingested_until !== scope.ingested_until
  );
}

/** The draft on top of a newer scope: what the person had not changed takes the newer value. */
export function rebaseScope(draft: ScopeDraft, before: CaseScope, after: CaseScope): ScopeDraft {
  const was = scopeDraft(before);
  const now = scopeDraft(after);
  return {
    purpose: draft.purpose === was.purpose ? now.purpose : draft.purpose,
    sources: draft.sources === was.sources ? now.sources : draft.sources,
    from: draft.from === was.from ? now.from : draft.from,
    until: draft.until === was.until ? now.until : draft.until,
  };
}

/** The fields of the scope the server refused, by the pointers it gives. `at` is where it sits. */
export function scopeFieldErrors(problem: Problem, at = ""): ScopeErrors {
  if (problem.code !== "request.validation_failed") return {};
  const errors: ScopeErrors = {};
  for (const { pointer } of describeProblem(problem).fields) {
    if (pointer.startsWith(`${at}/purpose`)) errors.purpose = "This purpose can’t be accepted.";
    if (pointer.startsWith(`${at}/source_ids`)) errors.sources = "These sources can’t be accepted.";
    if (pointer.startsWith(`${at}/ingested_from`)) errors.from = "This start can’t be accepted.";
    if (pointer.startsWith(`${at}/ingested_until`)) errors.until = "This end can’t be accepted.";
  }
  return errors;
}
