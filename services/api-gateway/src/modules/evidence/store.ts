// The only way to evidence. It is kept by another component with its own checks, its own record of
// custody and its own right to refuse. This service states who asks, for which case and under which
// decision, and shows nothing that the store did not release.
import type { Principal } from "../../common/auth";
import type { Trace } from "../../vault/client";
import type { CaseScope } from "./scopes";
export interface Attested {
  // One request keeps its ID when it is tried again. Every attempt is decided anew.
  readonly access_id: string;
  readonly attempt: number;
  readonly tenant_id: string;
  readonly case_id: string;
  readonly scope: CaseScope;
  readonly principal: Principal;
  readonly decision_id: string;
  readonly policy_version: string;
  // Why the case may look at evidence at all. The person asking cannot choose it.
  readonly purpose: string;
  readonly correlation_id: string;
}
export interface Listing<T> {
  readonly items: readonly T[];
  // Null at the end and only there. A page may be shorter than its limit before the end.
  readonly next_cursor: string | null;
}
// What the store gave out, with its own custody record of having done so.
export interface Released<T> {
  readonly custody_id: string;
  readonly evidence_ids: readonly string[];
  // The accesses that a custody history names.
  readonly accesses?: readonly string[];
  readonly value: T;
  // How the call ended, where the store is another process.
  readonly trace?: Trace;
}
export type Page = { readonly limit: number; readonly cursor: string | null };
export type EvidenceQuery = Page & {
  readonly source_ids: readonly string[] | null;
  readonly event_types: readonly string[] | null;
  // By the time the store received a record, as in the scope of the case.
  readonly ingested_from: string | null;
  readonly ingested_until: string | null;
};
// An evidence envelope, version 1. The contract describes all of it; these are the members that
// this service itself looks at.
export interface Envelope {
  readonly evidence_id: string;
  readonly raw_object_ref: string | null;
  readonly [member: string]: unknown;
}
export interface TimelineEntry {
  readonly kind: string;
  readonly evidence_id: string | null;
  readonly source_id: string | null;
  readonly event_type: string | null;
  readonly lane: string | null;
  readonly earliest: string | null;
  readonly latest: string | null;
  readonly time_basis: string | null;
  readonly order_basis: string | null;
  readonly unordered_group: number | null;
}
export interface CustodyEntry {
  readonly id: string;
  readonly recorded_at: string;
  readonly action: string;
  readonly phase: string | null;
  readonly actor: { readonly type: string; readonly id: string };
  readonly access_id: string | null;
  readonly purpose: string | null;
  readonly reason: string | null;
  readonly evidence_count: number | null;
  readonly entry_hash: string;
}
export interface Verdict {
  readonly verdict: "pass" | "fail" | "incomplete";
  readonly summary: {
    readonly verified: number;
    readonly warning: number;
    readonly unverifiable: number;
    readonly failed: number;
  };
  readonly report_digest: string;
}
// refused: the store would not answer. failed: it could not. unknown: it may have released
// something, and nobody can tell.
export type Ending = "refused" | "failed" | "unknown";
export class StoreFailure extends Error {
  constructor(
    // Written down and logged. A caller never sees it.
    readonly code: string,
    readonly ending: Ending,
    // How the call ended, and the store's own record of its refusal.
    readonly trace?: Trace,
    readonly custody_id: string | null = null,
  ) {
    super(code);
  }
}
export interface ForensicStore {
  // The name of the store, where it is another process that has to be told what this service knows.
  readonly vault?: string;
  list(at: Attested, query: EvidenceQuery): Promise<Released<Listing<Envelope>>>;
  get(at: Attested, query: { readonly evidence_id: string }): Promise<Released<Envelope>>;
  // The whole record as well. Only the reference is shown; the rest is compared with the case.
  raw(at: Attested, query: { readonly evidence_id: string }): Promise<Released<Envelope>>;
  timeline(at: Attested, query: Page): Promise<Released<Listing<TimelineEntry>>>;
  // Without an evidence ID: everything recorded about the case.
  custody(
    at: Attested,
    query: Page & { readonly evidence_id: string | null },
  ): Promise<Released<Listing<CustodyEntry>>>;
  verify(
    at: Attested,
    query: { readonly evidence_ids: readonly string[] | null },
  ): Promise<Released<Verdict>>;
}
// Stands where no evidence store is connected. It answers nothing at all, so a missing store can
// never look like a case without evidence.
const absent = () => Promise.reject(new StoreFailure("store_unavailable", "failed"));
export const unavailable: ForensicStore = {
  list: absent,
  get: absent,
  raw: absent,
  timeline: absent,
  custody: absent,
  verify: absent,
};
