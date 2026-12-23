import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { canonical } from "../common/crypto";
export interface Entry {
  tenant_id: string;
  seq: string;
  actor_id: string;
  action: string;
  target_id: string | null;
  correlation_id: string;
  occurred_at: Date;
  prev_hash: Buffer | null;
}
// Format 2 adds the decision behind an entry. Phase 3A wrote format 1: those rows keep verifying, and
// nothing writes them any more.
export interface Decided extends Entry {
  format: 2;
  // platform: a member of staff, by a decision of the platform or with support access.
  actor_type: "user" | "service" | "system" | "platform";
  client_id: string | null;
  session_ref: string | null;
  outcome: "allowed" | "denied";
  reason_code: string | null;
  policy_version: string | null;
  decision_id: string | null;
  target_type: string;
  target: string;
  details: Record<string, unknown>;
}
const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest();
const previous = (e: Pick<Entry, "prev_hash">) => e.prev_hash?.toString("hex") ?? null;
export function digest(e: Entry | Decided) {
  if ("format" in e && e.format === 2)
    return sha256([
      "control.audit.v2",
      e.tenant_id,
      e.seq,
      e.actor_type,
      e.actor_id,
      e.client_id,
      e.session_ref,
      e.action,
      e.outcome,
      e.reason_code,
      e.policy_version,
      e.decision_id,
      e.target_type,
      e.target,
      canonical(e.details),
      e.correlation_id,
      e.occurred_at,
      previous(e),
    ]);
  return sha256([
    "control.audit.v1",
    e.tenant_id,
    e.seq,
    e.actor_id,
    e.action,
    e.target_id,
    e.correlation_id,
    e.occurred_at,
    previous(e),
  ]);
}
type Stored = (Entry | Decided) & { entry_hash: Buffer };
// A run of entries in ascending order. Without `after` it must start at the beginning of the chain.
export function verify(rows: Stored[], after?: { seq: string; entry_hash: Buffer }) {
  return firstBroken(rows, after) === undefined;
}
export function firstBroken(rows: Stored[], after?: { seq: string; entry_hash: Buffer }) {
  let seq = BigInt(after?.seq ?? 0),
    hash = after?.entry_hash.toString("hex") ?? null;
  for (const r of rows) {
    seq += 1n;
    if (
      r.seq !== String(seq) ||
      r.tenant_id !== rows[0]?.tenant_id ||
      previous(r) !== hash ||
      !digest(r).equals(r.entry_hash)
    )
      return r.seq;
    hash = r.entry_hash.toString("hex");
  }
  return;
}
interface Last {
  seq: string;
  entry_hash: Buffer;
}
const link = (last: Last | undefined) => ({
  seq: String(BigInt(last?.seq ?? 0) + 1n),
  prev_hash: last?.entry_hash ?? null,
  occurred_at: new Date(),
});
// One writer per chain at a time. The lock ends with the transaction.
async function head(tx: PoolClient, id: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", [id]);
  const { rows } = await tx.query<Last>(
    "SELECT seq,entry_hash FROM control.audit_events WHERE tenant_id=$1 ORDER BY seq DESC LIMIT 1",
    [id],
  );
  return rows[0];
}
export type Fact = Omit<
  Decided,
  "format" | "tenant_id" | "seq" | "target_id" | "occurred_at" | "prev_hash"
>;
export async function append(tx: PoolClient, tenant: string, fact: Fact) {
  const e: Decided = {
    ...fact,
    format: 2,
    tenant_id: tenant,
    target_id: null,
    ...link(await head(tx, tenant)),
  };
  const hash = digest(e);
  await tx.query(
    `INSERT INTO control.audit_events (tenant_id,seq,format,actor_type,actor_id,client_id,session_ref,
 action,outcome,reason_code,policy_version,decision_id,target_type,target,details,correlation_id,
 occurred_at,prev_hash,entry_hash)
 VALUES ($1,$2,2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      tenant,
      e.seq,
      e.actor_type,
      e.actor_id,
      e.client_id,
      e.session_ref,
      e.action,
      e.outcome,
      e.reason_code,
      e.policy_version,
      e.decision_id,
      e.target_type,
      e.target,
      e.details,
      e.correlation_id,
      e.occurred_at,
      e.prev_hash,
      hash,
    ],
  );
  return { sequence: e.seq, entry_hash: "sha256:" + hash.toString("hex") };
}
// What a person does outside any organization: signing out, ending a session, changing a profile.
export interface AccountFact {
  readonly action: string;
  readonly client_id: string | null;
  readonly session_ref: string | null;
  readonly target_type: string;
  readonly target: string;
  readonly details: Record<string, unknown>;
  readonly correlation_id: string;
}
export type AccountEntry = AccountFact & {
  user_id: string;
  seq: string;
  occurred_at: Date;
  prev_hash: Buffer | null;
};
export const accountDigest = (e: AccountEntry) =>
  sha256([
    "control.account_audit.v1",
    e.user_id,
    e.seq,
    e.action,
    e.client_id,
    e.session_ref,
    e.target_type,
    e.target,
    canonical(e.details),
    e.correlation_id,
    e.occurred_at,
    previous(e),
  ]);
export async function appendAccount(tx: PoolClient, user: string, fact: AccountFact) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [user]);
  const { rows } = await tx.query<Last>(
    "SELECT seq,entry_hash FROM control.account_events WHERE user_id=$1 ORDER BY seq DESC LIMIT 1",
    [user],
  );
  const e: AccountEntry = { ...fact, user_id: user, ...link(rows[0]) };
  await tx.query(
    `INSERT INTO control.account_events (user_id,seq,action,client_id,session_ref,target_type,target,
 details,correlation_id,occurred_at,prev_hash,entry_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      user,
      e.seq,
      e.action,
      e.client_id,
      e.session_ref,
      e.target_type,
      e.target,
      e.details,
      e.correlation_id,
      e.occurred_at,
      e.prev_hash,
      accountDigest(e),
    ],
  );
}
