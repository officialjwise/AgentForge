// Work at the identity provider. The administration process holds no credential that could do it: it
// writes down what was decided, and the relay process carries it out with a client of its own.
import type { PoolClient } from "pg";
import { uuid } from "../common/ids";
export type JobKind =
  | "create"
  | "enable"
  | "disable"
  | "end_sessions"
  | "reset_factors"
  | "set_up"
  | "remove_factor"
  | "read_factors";
export interface Job {
  readonly realm: "staff" | "customers";
  readonly kind: JobKind;
  // Internal ID of the member of staff or the customer.
  readonly subject: string;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly approval?: string | undefined;
  readonly correlation: string;
}
export async function ask(tx: PoolClient, job: Job, now: Date) {
  await tx.query(
    `INSERT INTO platform.provider_jobs (id,realm,kind,subject_id,parameters,approval_id,correlation_id,
 created_at,available_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
    [
      uuid(),
      job.realm,
      job.kind,
      job.subject,
      job.parameters ?? {},
      job.approval ?? null,
      job.correlation,
      now,
    ],
  );
}
