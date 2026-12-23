import type { PoolClient } from "pg";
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
// The table has no schema in its name: the search path of the process decides whose keys these are.
export async function once<T>(
  tx: PoolClient,
  scope: string,
  key: string,
  hash: Buffer,
  ttl: number,
  create: () => Promise<T>,
  status = 201,
  // An answer that must not be repeated leaves the key free for another attempt.
  keep: (body: T) => boolean = () => true,
) {
  await tx.query("SELECT set_config('app.replay_scope',$1,true)", [scope]);
  const lock = await tx.query<{ ok: boolean }>(
    "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) ok",
    [JSON.stringify([scope, key])],
  );
  if (!lock.rows[0]?.ok) throw new Problem("idempotency.in_progress");
  const values = [scope, key];
  await tx.query(
    "DELETE FROM idempotency_keys WHERE scope_key=$1 AND idem_key=$2 AND expires_at<=now()",
    values,
  );
  const existing = await tx.query<{ request_hash: Buffer; response_body: T }>(
    "SELECT request_hash,response_body FROM idempotency_keys WHERE scope_key=$1 AND idem_key=$2",
    values,
  );
  const previous = existing.rows[0];
  if (previous) {
    if (!previous.request_hash.equals(hash)) throw new Problem("idempotency.key_reused");
    return { body: previous.response_body, replayed: true };
  }
  const body = await create();
  if (!keep(body)) return { body, replayed: false };
  await tx.query(
    "INSERT INTO idempotency_keys VALUES ($1,$2,$3,$6,$4,clock_timestamp()+$5*interval '1 second')",
    [...values, hash, JSON.stringify(body ?? null), ttl, status],
  );
  return { body, replayed: false };
}
