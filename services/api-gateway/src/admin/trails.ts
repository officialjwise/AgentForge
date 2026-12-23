// What a decision of the platform leaves in the trail of the organization or the person it concerns.
// It is written here together with the decision. The relay process copies it over, and a unique
// index refuses a second copy.
import type { PoolClient } from "pg";
import type { Action } from "./authz/engine";
// The decisions about customers. Each leaves at least one record for them, and the relay process reports
// one that has none.
export const concerning: ReadonlySet<string> = new Set<Action>([
  "organization.suspend",
  "organization.reinstate",
  "user.disable",
  "user.reinstate",
  "user.sessions.revoke",
  "user.mfa.reset",
  "data_request.open",
  "support.access.request",
  "support.access.end",
  "support.access.emergency",
]);
export interface TrailRecord {
  readonly kind: "tenant" | "account";
  // Internal ID of the tenant or the person.
  readonly subject: string;
  readonly action: string;
  readonly target_type: string;
  readonly target: string;
  readonly details?: Readonly<Record<string, unknown>>;
  // Later than now only where the law forbids to tell at once.
  readonly from?: Date;
}
export async function record(
  tx: PoolClient,
  audit: string,
  records: readonly TrailRecord[],
  now: Date,
) {
  for (const r of records)
    await tx.query(
      `INSERT INTO platform.trail_records (audit_id,kind,subject_id,action,target_type,target,details,
 created_at,available_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        audit,
        r.kind,
        r.subject,
        r.action,
        r.target_type,
        r.target,
        r.details ?? {},
        now,
        r.from ?? now,
      ],
    );
}
