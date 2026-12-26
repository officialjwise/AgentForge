// What a case may look at, as the document that the evidence store registers. Both sides compute its
// digest, so they can only agree about the same scope.
import type { Json } from "./document";
import { utc } from "./request";
export interface Terms {
  readonly revision: number;
  readonly status: "open" | "closed";
  readonly purpose: string;
  readonly source_ids: readonly string[];
  readonly ingested_from: Date | null;
  readonly ingested_until: Date | null;
  readonly evidence_ranges:
    readonly { readonly first_evidence_id: string; readonly last_evidence_id: string }[] | null;
}
const moment = (at: Date | null) => at && utc(at.getTime());
export const caseScope = (tenant_id: string, case_id: string, t: Terms): Json => ({
  case_scope_version: "1",
  tenant_id,
  case_id,
  scope_version: String(t.revision),
  status: t.status,
  purpose: t.purpose,
  scope: {
    source_ids: t.source_ids,
    ingest_from_utc: moment(t.ingested_from),
    ingest_until_utc: moment(t.ingested_until),
    evidence_ranges:
      t.evidence_ranges &&
      t.evidence_ranges.map(({ first_evidence_id, last_evidence_id }) => ({
        first_evidence_id,
        last_evidence_id,
      })),
  },
});
