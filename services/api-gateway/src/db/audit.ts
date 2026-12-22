import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
export interface Entry {
  tenant_id: string;
  seq: string;
  actor_id: string;
  action: string;
  target_id: string;
  correlation_id: string;
  occurred_at: Date;
  prev_hash: Buffer | null;
}
export function digest(e: Entry) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "control.audit.v1",
        e.tenant_id,
        e.seq,
        e.actor_id,
        e.action,
        e.target_id,
        e.correlation_id,
        e.occurred_at,
        e.prev_hash?.toString("hex") ?? null,
      ]),
    )
    .digest();
}
export function verify(rows: (Entry & { entry_hash: Buffer })[]) {
  return rows.every(
    (r, i) =>
      r.seq === String(i + 1) &&
      r.tenant_id === rows[0]?.tenant_id &&
      (r.prev_hash?.toString("hex") ?? null) ===
        (rows[i - 1]?.entry_hash.toString("hex") ?? null) &&
      digest(r).equals(r.entry_hash),
  );
}
export async function audit(
  tx: PoolClient,
  id: string,
  actor: string,
  request: string,
  action: string,
) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [id]);
  const last = (
    await tx.query<{ seq: string; entry_hash: Buffer }>(
      "SELECT seq,entry_hash FROM control.audit_events WHERE tenant_id=$1 ORDER BY seq DESC LIMIT 1",
      [id],
    )
  ).rows[0];
  const entry = {
    tenant_id: id,
    seq: String(BigInt(last?.seq ?? 0) + 1n),
    actor_id: actor,
    action,
    target_id: id,
    correlation_id: request,
    occurred_at: new Date(),
    prev_hash: last?.entry_hash ?? null,
  };
  await tx.query(
    "INSERT INTO control.audit_events (tenant_id,seq,actor_id,action,target_id,correlation_id,occurred_at,prev_hash,entry_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [id, entry.seq, actor, action, id, request, entry.occurred_at, entry.prev_hash, digest(entry)],
  );
}
