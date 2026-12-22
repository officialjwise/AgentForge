// What a case may look at, and why. Every change is a new numbered revision and none is ever
// rewritten. The evidence store keeps its own copy and enforces it; until it has confirmed the
// newest revision it gives out nothing.
import { invalidField } from "../../common/errors/problem";
import { external } from "../../common/ids";
import { instant } from "../../common/time";
import type { Scope } from "../../authz/access";
import type { Infer } from "../../api/schema";
import type { scopeInput } from "./operations";
export interface EvidenceRange {
  readonly first_evidence_id: string;
  readonly last_evidence_id: string;
}
export interface CaseScope {
  readonly revision: number;
  readonly status: "open" | "closed";
  readonly purpose: string;
  readonly source_ids: readonly string[];
  readonly ingested_from: Date | null;
  readonly ingested_until: Date | null;
  readonly evidence_ranges: readonly EvidenceRange[] | null;
}
export interface ScopeRow extends CaseScope {
  readonly reason: string | null;
  readonly changed_by: string;
  readonly changer: string | null;
  readonly created_at: Date;
}
export type Terms = Omit<CaseScope, "revision" | "status">;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
// The same scope is always written the same way: sources and ranges in order, nothing twice.
export function terms(input: Infer<typeof scopeInput>, at = ""): Terms {
  const { purpose, ingested_from, ingested_until } = input;
  const from = ingested_from ? instant(ingested_from, at + "/ingested_from") : null,
    until = ingested_until ? instant(ingested_until, at + "/ingested_until") : null;
  if (from && until && until <= from) throw invalidField(at + "/ingested_until");
  const ranges = input.evidence_ranges?.map((r, i) => {
    if (order(r.first_evidence_id, r.last_evidence_id) > 0)
      throw invalidField(at + "/evidence_ranges/" + i + "/last_evidence_id");
    return r;
  });
  ranges?.sort((a, b) => order(a.first_evidence_id, b.first_evidence_id));
  if (ranges?.some((r, i) => i && order(ranges[i - 1]!.last_evidence_id, r.first_evidence_id) >= 0))
    throw invalidField(at + "/evidence_ranges");
  return {
    purpose,
    source_ids: [...input.source_ids].sort(order),
    ingested_from: from,
    ingested_until: until,
    evidence_ranges: ranges ?? null,
  };
}
const columns = `s.revision,s.status,s.purpose,s.source_ids,s.ingested_from,s.ingested_until,
 s.evidence_ranges,s.reason,s.changed_by,coalesce(u.display_name,u.name) AS changer,s.created_at
 FROM control.case_scopes s LEFT JOIN control.users u ON u.id=s.changed_by WHERE s.case_id=$1`;
export async function newestScope(s: Scope) {
  const { rows } = await s.tx.query<ScopeRow>(
    "SELECT " + columns + " ORDER BY s.revision DESC LIMIT 1",
    [s.case.id],
  );
  return rows[0]!;
}
export async function scopeRevisions(s: Scope, before: string | undefined, limit: number) {
  const { rows } = await s.tx.query<ScopeRow>(
    "SELECT " +
      columns +
      " AND ($2::integer IS NULL OR s.revision<$2) ORDER BY s.revision DESC LIMIT $3",
    [s.case.id, before, limit],
  );
  return rows;
}
export async function appendScope(
  s: Scope,
  id: string,
  { revision, status, ...t }: CaseScope,
  reason: string | null,
) {
  await s.tx.query(
    `INSERT INTO control.case_scopes (tenant_id,case_id,revision,status,purpose,source_ids,
 ingested_from,ingested_until,evidence_ranges,reason,changed_by,decision_id,policy_version)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      s.tenant,
      id,
      revision,
      status,
      t.purpose,
      t.source_ids,
      t.ingested_from,
      t.ingested_until,
      t.evidence_ranges && JSON.stringify(t.evidence_ranges),
      reason,
      s.actor,
      s.decisionId,
      s.decision.policy_version,
    ],
  );
}
export const wireScope = (r: ScopeRow) => ({
  revision: r.revision,
  status: r.status,
  purpose: r.purpose as Infer<typeof scopeInput>["purpose"],
  source_ids: [...r.source_ids],
  ingested_from: r.ingested_from?.toISOString() ?? null,
  ingested_until: r.ingested_until?.toISOString() ?? null,
  evidence_ranges: r.evidence_ranges && [...r.evidence_ranges],
  reason: r.reason,
  changed_by: { user_id: external("usr", r.changed_by), name: r.changer },
  changed_at: r.created_at.toISOString(),
});
