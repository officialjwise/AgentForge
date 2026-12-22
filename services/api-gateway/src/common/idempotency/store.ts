import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { Problem, invalidField } from "../errors/problem";
import { limits } from "../../config/config";
export function keyOf(value: unknown) {
  if (value === undefined) throw new Problem("precondition.required");
  if (
    typeof value !== "string" ||
    value.length < limits.keyMin ||
    value.length > limits.keyMax ||
    !/^[!-~]+$/.test(value)
  )
    throw invalidField("/Idempotency-Key");
  return value;
}
// Only flat, strictly validated string DTOs enter this fingerprint.
export function fingerprint(fields: Record<string, string>) {
  return createHash("sha256")
    .update(JSON.stringify(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
    .digest();
}
export async function once<T>(
  tx: PoolClient,
  scope: string,
  key: string,
  hash: Buffer,
  ttl: number,
  create: () => Promise<T>,
) {
  await tx.query("SELECT set_config('app.replay_scope',$1,true)", [scope]);
  const lock = await tx.query<{ ok: boolean }>(
    "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) ok",
    [JSON.stringify([scope, key])],
  );
  if (!lock.rows[0]?.ok) throw new Problem("idempotency.in_progress");
  const values = [scope, key];
  await tx.query(
    "DELETE FROM control.idempotency_keys WHERE scope_key=$1 AND idem_key=$2 AND expires_at<=now()",
    values,
  );
  const existing = await tx.query<{ request_hash: Buffer; response_body: T }>(
    "SELECT request_hash,response_body FROM control.idempotency_keys WHERE scope_key=$1 AND idem_key=$2",
    values,
  );
  const previous = existing.rows[0];
  if (previous) {
    if (!previous.request_hash.equals(hash)) throw new Problem("idempotency.key_reused");
    return { body: previous.response_body, replayed: true };
  }
  const body = await create();
  await tx.query(
    "INSERT INTO control.idempotency_keys VALUES ($1,$2,$3,201,$4,clock_timestamp()+$5*interval '1 second')",
    [...values, hash, JSON.stringify(body), ttl],
  );
  return { body, replayed: false };
}
