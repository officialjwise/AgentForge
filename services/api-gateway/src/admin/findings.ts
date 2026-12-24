// What the comparisons found out of order, and customers who could not be told of an emergency. Two kinds
// of finding: what was changed or lost stays so until a person has looked at it, and what is only late
// closes by itself once it is done. That nobody could be told is both.
import type { PoolClient } from "pg";
import type { Logger } from "pino";
import { uuid } from "../common/ids";
type Lasting = "chain_broken" | "anchor_differs" | "record_missing" | "factor_unknown";
type Untold = "customer_not_told";
export type Passing = "anchor_overdue" | "record_overdue" | "provider_work_failed";
export interface Finding {
  readonly kind: Lasting | Untold | Passing;
  readonly target: string;
  readonly details: Readonly<Record<string, string | number | null>>;
}
const passing: ReadonlySet<string> = new Set<Passing>([
  "anchor_overdue",
  "record_overdue",
  "provider_work_failed",
]);
// Says whether it is new. Somebody who closed a lasting one has seen it, so the same is not reported
// again. Something else about the same target is.
export async function found(tx: PoolClient, log: Logger, { kind, target, details }: Finding) {
  const { rowCount } = await tx.query(
    `INSERT INTO platform.findings (id,kind,target,found_at,details)
 SELECT $1,$2,$3,now(),$4 WHERE NOT EXISTS (SELECT 1 FROM platform.findings
  WHERE kind=$2 AND target=$3 AND (resolved_at IS NULL OR ($5 AND details=$4::jsonb)))
 ON CONFLICT (kind,target) WHERE resolved_at IS NULL DO NOTHING`,
    [uuid(), kind, target, details, !passing.has(kind)],
  );
  if (rowCount) log.error({ event: "platform.finding", kind, target });
  return !!rowCount;
}
export async function settled(tx: PoolClient, kind: Untold | Passing, targets: readonly string[]) {
  if (targets.length)
    await tx.query(
      `UPDATE platform.findings SET resolved_at=now()
 WHERE kind=$1 AND target=ANY($2) AND resolved_at IS NULL`,
      [kind, targets],
    );
}
