// What a case may look at, and why. Every change is a new numbered revision and none is ever
// rewritten. The evidence store keeps its own copy and enforces it; until it has confirmed the
// newest revision it gives out nothing.
import { invalidField, refuse } from "../../common/errors/problem";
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
// How far back a case may look, where somebody governed the organization alone. What a personal
// workspace received belongs to its owner, so a case there begins with the workspace and covers whole
// sources: nobody has checked single records. Once other people can join, a case without a
// beginning begins with that moment.
export function bounded(s: Scope, t: Terms, at = ""): Terms {
  const { personal_since, personal_until } = s.organization;
  const floor = personal_until ?? personal_since;
  if (!floor) return t;
  if (s.personal) {
    if (t.evidence_ranges) throw invalidField(at + "/evidence_ranges");
    if (t.ingested_from && t.ingested_from < floor) throw invalidField(at + "/ingested_from");
  }
  const from = t.ingested_from ?? floor;
  if (t.ingested_until && t.ingested_until <= from) throw invalidField(at + "/ingested_until");
  return { ...t, ingested_from: from };
}
// Whether it reaches back into the time when the organization was somebody's personal workspace.
export function historical(s: Scope, { ingested_from }: Pick<Terms, "ingested_from">) {
  const until = s.organization.personal_until;
  return until !== null && (ingested_from === null || ingested_from < until);
}
// A case that nobody handed over shows nothing from that time, also not what arrived after it.
export const shownSince = (s: Scope, t: Terms) =>
  historical(s, t) ? null : s.organization.personal_until;
// Whether a copy of evidence may leave the organization at all. One that began as a personal workspace
// would have to leave out what was recorded then and arrived later, as every answer here does. The
// evidence store cannot do that in a bundle yet, and it cannot tell such an organization from another
// one, so nothing leaves it, also not from a case that was handed over.
export function exportable(s: Scope) {
  if (s.organization.personal_until !== null)
    throw refuse("resource.conflict", "historical_evidence");
}
// One record as an answer would show it. Null: the answer should say it and does not. Undefined:
// there is nothing to compare.
export interface Shown {
  readonly evidence_id: string;
  readonly tenant_id?: string | null | undefined;
  readonly source_id?: string | null | undefined;
  readonly ingest_time_utc?: string | null | undefined;
  // The earliest moments at which it can have happened and been noticed, by what its source says.
  // Null: the source does not know.
  readonly own_times: readonly (number | null)[];
}
// The records that may be from before a moment. A source that was offline delivers them later, so
// the time of arrival does not tell. One that does not know any time of its own counts as well.
export function earlier(moment: Date, shown: readonly Shown[]) {
  const early = shown.filter(({ own_times }) => {
    const known = own_times.filter((t) => t !== null);
    return !known.length || !known.every((t) => t >= moment.getTime());
  });
  return new Set(early.map((r) => r.evidence_id));
}
// Whether everything the evidence store released belongs to the case, is what was asked for, and is
// named in the store's own record of the release. The store enforces the scope itself; this notices
// if the two ever disagree about it.
export function fits(
  tenant: string,
  scope: CaseScope,
  released: readonly string[],
  shown: readonly Shown[],
  only?: readonly string[] | null,
) {
  const { source_ids, ingested_from: from, ingested_until: until, evidence_ranges: ranges } = scope;
  const wanted = (id: string) =>
    (!only || only.includes(id)) &&
    (!ranges || ranges.some((r) => r.first_evidence_id <= id && id <= r.last_evidence_id));
  const inTime = (value: string | null) => {
    const at = Date.parse(value ?? "");
    return (!from || at >= from.getTime()) && (!until || at < until.getTime());
  };
  return (
    released.every(wanted) &&
    shown.every(
      ({ evidence_id, tenant_id, source_id, ingest_time_utc }) =>
        released.includes(evidence_id) &&
        (tenant_id === undefined || tenant_id === tenant) &&
        (source_id === undefined || source_ids.includes(source_id ?? "")) &&
        (ingest_time_utc === undefined || inTime(ingest_time_utc)),
    )
  );
}
const columns = `s.revision,s.status,s.purpose,s.source_ids,s.ingested_from,s.ingested_until,
 s.evidence_ranges,s.reason,s.changed_by,coalesce(u.display_name,u.name) AS changer,s.created_at`;
const from = ` FROM control.case_scopes s LEFT JOIN control.users u ON u.id=s.changed_by
 WHERE s.case_id=`;
export async function newestScope(s: Scope) {
  const { rows } = await s.tx.query<ScopeRow>(
    "SELECT " + columns + from + "$1 ORDER BY s.revision DESC LIMIT 1",
    [s.case.id],
  );
  return rows[0]!;
}
export async function newestScopes(s: Scope, cases: readonly string[]) {
  const { rows } = await s.tx.query<ScopeRow & { case_id: string }>(
    "SELECT DISTINCT ON (s.case_id) s.case_id," +
      columns +
      from +
      "ANY($1) ORDER BY s.case_id,s.revision DESC",
    [cases],
  );
  return new Map(rows.map((r) => [r.case_id, r]));
}
export async function scopeRevisions(s: Scope, before: string | undefined, limit: number) {
  const { rows } = await s.tx.query<ScopeRow>(
    "SELECT " +
      columns +
      from +
      "$1 AND ($2::integer IS NULL OR s.revision<$2) ORDER BY s.revision DESC LIMIT $3",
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
  // The relay process tells the evidence store. It learns of this only when all of it is committed.
  await s.tx.query(
    `INSERT INTO control.vault_cases (case_id,tenant_id) VALUES ($1,$2)
 ON CONFLICT (case_id) DO UPDATE SET due_at=now()`,
    [id, s.tenant],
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
