import type { Call } from "../../api/http";
import type { Operation } from "../../api/operation";
import { paginate, position } from "../../api/paging";
import type { Infer } from "../../api/schema";
import type { Access, Scope } from "../../authz/access";
import { invalidField, Problem } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { instant } from "../../common/time";
import type { Accesses, Plan } from "./accesses";
import { full, summary } from "./envelope";
import type {
  getEvidence,
  getRawEvidence,
  getVerification,
  listCustody,
  listEvidence,
  listTimeline,
  listVerifications,
  requestVerification,
  verification,
} from "./operations";
import type { Shown } from "./scopes";
import type { Envelope, EvidenceQuery, Listing } from "./store";
const moment = (value: string | undefined, pointer: string) =>
  value === undefined ? null : instant(value, pointer).toISOString();
const unreported = { completeness: "not_reported" } as const;
const said = (value: unknown) => (typeof value === "string" ? value : null);
// The earliest moment that a time allows, together with the error its source admits. A source that
// states no error is taken at its word.
const since = (time: unknown, error: unknown) => {
  const at = Date.parse(said(time) ?? "");
  return Number.isNaN(at) ? null : at - (typeof error === "number" ? error : 0);
};
const origin = (e: Envelope): Shown => ({
  evidence_id: e.evidence_id,
  tenant_id: said(e.tenant_id),
  source_id: said(e.source_id),
  ingest_time_utc: said(e.ingest_time_utc),
  own_times: [
    since(e.event_time_utc, e.time_uncertainty_ms),
    since(e.observed_time_utc, e.observed_time_uncertainty_ms),
  ],
});
interface Row {
  access_id: string;
  scope_revision: number;
  evidence_ids: string[] | null;
  requested_by: string;
  requester: string | null;
  requested_at: Date;
  outcome: string | null;
  finished_at: Date | null;
  verdict: "pass" | "fail" | "incomplete" | null;
  summary: Infer<typeof verification>["summary"];
  report_digest: string | null;
}
// The latest attempt of every request to check evidence. The request is the record: one that never
// got an answer is listed as well.
const checks = `SELECT r.access_id,r.scope_revision,r.query->'evidence_ids' AS evidence_ids,
 r.actor_id AS requested_by,coalesce(u.display_name,u.name) AS requester,r.requested_at,
 o.outcome,o.finished_at,v.verdict,v.summary,v.report_digest
 FROM (SELECT DISTINCT ON (access_id) * FROM control.evidence_access_records
  WHERE case_id=$1 AND operation='evidence.verify' AND ($2::uuid IS NULL OR access_id>$2)
   AND ($4::uuid IS NULL OR access_id=$4) ORDER BY access_id,attempt DESC LIMIT $3) r
 LEFT JOIN control.evidence_access_outcomes o ON o.access_id=r.access_id AND o.attempt=r.attempt
 LEFT JOIN control.evidence_verifications v ON v.access_id=r.access_id AND v.attempt=r.attempt
 LEFT JOIN control.users u ON u.id=r.actor_id ORDER BY r.access_id`;
const find = async (s: Scope, after: string | undefined, limit: number, id?: string) =>
  (await s.tx.query<Row>(checks, [s.case.id, after, limit, id])).rows;
const wire = (r: Row) =>
  ({
    id: external("vrf", r.access_id),
    status: r.outcome === null ? "running" : r.verdict ? "completed" : "failed",
    scope_revision: r.scope_revision,
    evidence_ids: r.evidence_ids,
    verdict: r.verdict,
    summary: r.summary,
    report_digest: r.report_digest,
    requested_by: { user_id: external("usr", r.requested_by), name: r.requester },
    requested_at: r.requested_at.toISOString(),
    finished_at: r.finished_at?.toISOString() ?? null,
  }) as const;
export class Evidence {
  constructor(
    private readonly access: Access,
    private readonly accesses: Accesses,
  ) {}
  // The store's cursor becomes ours, bound to this caller, these filters and this page size.
  private page<O extends Operation>(call: Call<O>, { next_cursor }: Listing<unknown>) {
    const request = call as unknown as Call;
    return {
      has_more: next_cursor !== null,
      next_cursor:
        next_cursor === null ? null : position(this.access.cfg, request).encode(next_cursor),
    };
  }
  list(call: Call<typeof listEvidence>) {
    const { source_id, event_type, ingested_from, ingested_until, limit } = call.query;
    const from = moment(ingested_from, "/ingested_from"),
      until = moment(ingested_until, "/ingested_until");
    if (from && until && until <= from) throw invalidField("/ingested_until");
    return this.accesses.ask(
      call,
      (scope): Plan<EvidenceQuery> => {
        // The scope of a case is no secret from its members, so a source outside it is a mistake.
        if (source_id && !scope.source_ids.includes(source_id)) throw invalidField("/source_id");
        return {
          operation: "evidence.list",
          query: {
            source_ids: source_id ? [source_id] : null,
            event_types: event_type ? [event_type] : null,
            ingested_from: from,
            ingested_until: until,
            limit,
            cursor: call.after ?? null,
          },
        };
      },
      (store, at, query) => store.list(at, query),
      ({ items }) => items.map(origin),
      ({ value }, _, without) => ({
        data: value.items.filter((e) => !without.has(e.evidence_id)).map(summary),
        withheld: without.size,
        page: this.page(call, value),
        ...unreported,
      }),
    );
  }
  get(call: Call<typeof getEvidence>) {
    const { evidence_id } = call.params;
    return this.accesses.ask(
      call,
      () => ({ operation: "evidence.get", query: { evidence_id }, only: [evidence_id] }),
      (store, at, query) => store.get(at, query),
      (envelope) => [origin(envelope)],
      ({ value }) => full(value),
    );
  }
  raw(call: Call<typeof getRawEvidence>) {
    const { evidence_id } = call.params;
    return this.accesses.ask(
      call,
      () => ({ operation: "evidence.get_raw", query: { evidence_id }, only: [evidence_id] }),
      (store, at, query) => store.raw(at, query),
      (envelope) => [origin(envelope)],
      ({ value }) => ({ evidence_id, raw_object_ref: value.raw_object_ref }),
    );
  }
  timeline(call: Call<typeof listTimeline>) {
    return this.accesses.ask(
      call,
      () => ({
        operation: "evidence.timeline",
        query: { limit: call.query.limit, cursor: call.after ?? null },
      }),
      (store, at, query) => store.timeline(at, query),
      ({ items }) =>
        items.flatMap(({ evidence_id, source_id, earliest }) =>
          evidence_id === null
            ? []
            : [{ evidence_id, source_id: source_id ?? undefined, own_times: [since(earliest, 0)] }],
        ),
      ({ value }, _, without) => ({
        data: value.items.filter((e) => e.evidence_id === null || !without.has(e.evidence_id)),
        withheld: without.size,
        page: this.page(call, value),
        ...unreported,
      }),
    );
  }
  custody(call: Call<typeof listCustody>) {
    const { evidence_id = null, limit } = call.query;
    return this.accesses.ask(
      call,
      () => ({
        operation: "custody.history",
        query: { evidence_id, limit, cursor: call.after ?? null },
        whileClosed: true,
      }),
      (store, at, query) => store.custody(at, query),
      () => [],
      ({ value }) => ({ data: [...value.items], page: this.page(call, value) }),
    );
  }
  verify(call: Call<typeof requestVerification>) {
    const { evidence_ids: some } = call.body,
      evidence_ids = some ? [...some].sort() : null;
    return this.accesses.ask(
      call,
      () => ({ operation: "evidence.verify", query: { evidence_ids }, only: evidence_ids }),
      (store, at, query) => store.verify(at, query),
      () => [],
      async ({ value }, { s, id, attempt }) => {
        await s.tx.query(
          `INSERT INTO control.evidence_verifications
 (tenant_id,access_id,attempt,verdict,summary,report_digest) VALUES ($1,$2,$3,$4,$5,$6)`,
          [s.tenant, id, attempt, value.verdict, value.summary, value.report_digest],
        );
        return wire((await find(s, undefined, 1, id))[0]!);
      },
    );
  }
  verifications(call: Call<typeof listVerifications>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        (after, limit) => find(s, after, limit),
        (r) => r.access_id,
        wire,
      ),
    );
  }
  verification(call: Call<typeof getVerification>) {
    const id = internal("vrf", call.params.verification_id);
    return this.access.run(call, async (s) => {
      const [row] = id ? await find(s, undefined, 1, id) : [];
      if (!row) throw new Problem("resource.not_found");
      return wire(row);
    });
  }
}
