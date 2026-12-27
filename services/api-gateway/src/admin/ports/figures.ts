// What the overview counts in the customers' tables, which processes run and how the evidence store is.
// Numbers and moments only.
import type { PoolClient } from "pg";
import type { Kind } from "../../health/signs";
// The mark tells the test of the query plans that this statement reads whole tables on purpose: it
// counts everything, and the service asks once a minute at most.
export async function census(tx: PoolClient, now: Date) {
  const { rows } = await tx.query<{
    organizations: number;
    suspended: number;
    personal: number;
    people: number;
    disabled: number;
    joined: number;
    requested: number;
    open: number;
    emergencies: number;
    notices: number;
  }>(
    `SELECT /* census */ o.*,u.*,s.*,n.* FROM
 (SELECT count(*) FILTER (WHERE t.status='active' AND w.organization_id IS NULL)::int AS organizations,
   count(*) FILTER (WHERE t.status='suspended')::int AS suspended,
   count(*) FILTER (WHERE t.status='active' AND w.organization_id IS NOT NULL)::int AS personal
  FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
  LEFT JOIN control.personal_workspaces w ON w.organization_id=o.id AND w.ended_at IS NULL) o,
 (SELECT count(*) FILTER (WHERE status='active')::int AS people,
   count(*) FILTER (WHERE status<>'active')::int AS disabled,
   count(*) FILTER (WHERE created_at>$1::timestamptz-interval '30 days')::int AS joined
  FROM control.users) u,
 (SELECT count(*) FILTER (WHERE state='requested' AND lapses_at>$1)::int AS requested,
   count(*) FILTER (WHERE state='active' AND expires_at>$1 AND kind='consent')::int AS open,
   count(*) FILTER (WHERE state='active' AND expires_at>$1 AND kind='emergency')::int AS emergencies
  FROM control.support_grants WHERE state IN ('requested','active')) s,
 (SELECT count(*)::int AS notices FROM control.notices
  WHERE withdrawn_at IS NULL AND starts_at<=$1 AND (ends_at IS NULL OR ends_at>$1)) n`,
    [now],
  );
  return rows[0]!;
}
export type Queue = "events" | "mail" | "trail_records" | "support_reads" | "identity_work";
export interface Waiting {
  readonly queue: Queue;
  readonly waiting: number;
  // When the oldest of them came.
  readonly since: Date | null;
  readonly failed: number;
}
export async function queues(tx: PoolClient): Promise<readonly Waiting[]> {
  const { rows } = await tx.query<Waiting>(
    "SELECT queue,waiting,since,failed FROM control.queues()",
  );
  return rows;
}
export interface Running {
  readonly kind: Kind;
  readonly running: number;
  readonly seen_at: Date;
}
// The processes that said within this many seconds that they run.
export async function running(tx: PoolClient, seconds: number) {
  const { rows } = await tx.query<Running>(
    `SELECT kind,count(*) FILTER (WHERE stopped_at IS NULL)::int AS running,max(seen_at) AS seen_at
 FROM control.processes WHERE seen_at>now()-$1*interval '1 second' GROUP BY kind`,
    [seconds],
  );
  return new Map(rows.map((r) => [r.kind, r]));
}
export interface Store {
  // The table for it is not there: this release runs before its migration.
  readonly missing: boolean;
  readonly usable: boolean;
  readonly listens: boolean;
  readonly unverified: number | null;
  readonly verified_at: Date | null;
  // Nobody has looked at it for this long, so nothing is known.
  readonly unheard: boolean;
  readonly unanswered: number | null;
}
const nowhere: Store = {
  missing: true,
  usable: false,
  listens: false,
  unverified: null,
  verified_at: null,
  unheard: false,
  unanswered: null,
};
// How the evidence store was when the customer API last looked at it. Undefined: none is connected.
export async function evidenceStore(tx: PoolClient, seconds: number) {
  // To ask a table that is not there would end the transaction, and with it all that the staff see.
  const { rows: tables } = await tx.query<{ there: boolean }>(
    "SELECT to_regclass('control.evidence_store_state') IS NOT NULL AS there",
  );
  if (!tables[0]!.there) return nowhere;
  const { rows } = await tx.query<Store>(
    `SELECT false AS missing,usable,listens,unverified,verified_at,looked_at<now()-$1*interval '1 second' AS unheard,
 control.unanswered_evidence_questions() AS unanswered
 FROM control.evidence_store_state WHERE one`,
    [seconds],
  );
  return rows[0];
}
