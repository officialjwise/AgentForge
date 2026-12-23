// The audit trail of the platform: one chain of digests over every decision, allowed or denied. The
// digest covers the entry as it is published, with the reason and the details as digests of their
// own. An export can leave those two out and still be checked by somebody who has only the export.
import type { PoolClient } from "pg";
import { canonical, sha256 } from "../common/crypto";
import { external, uuid } from "../common/ids";
export type Outcome =
  | "allowed"
  | "denied"
  | "proposed"
  | "held"
  | "approved"
  | "rejected"
  | "cancelled"
  | "expired"
  | "failed";
// staff and unknown have the ID of an account, system and ceremony the name of what acted.
export type ActorType = "staff" | "system" | "ceremony" | "unknown";
export interface Fact {
  readonly actor_type: ActorType;
  readonly actor_id: string;
  readonly role?: string | null;
  readonly session_ref?: string | null;
  readonly authenticated_at?: Date | null;
  readonly acr?: string | null;
  readonly action: string;
  readonly class?: string | null;
  readonly outcome: Outcome;
  readonly code?: string | null;
  readonly policy_version?: string | null;
  readonly target_type: string;
  readonly target: string;
  // Internal ID of the tenant that it concerns.
  readonly tenant?: string | null;
  // The approval or the access grant behind it.
  readonly authority?: string | null;
  readonly reason?: string | null;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly correlation_id: string;
}
export interface Row {
  id: string;
  seq: string;
  occurred_at: Date;
  actor_type: ActorType;
  actor_id: string;
  role: string | null;
  session_ref: string | null;
  authenticated_at: Date | null;
  acr: string | null;
  action: string;
  class: string | null;
  outcome: Outcome;
  code: string | null;
  policy_version: string | null;
  target_type: string;
  target: string;
  tenant_id: string | null;
  authority: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  correlation_id: string;
  prev_hash: Buffer | null;
  entry_hash: Buffer;
}
export const columns = `id,seq,occurred_at,actor_type,actor_id,role,session_ref,authenticated_at,acr,action,
 class,outcome,code,policy_version,target_type,target,tenant_id,authority,reason,details,correlation_id,
 prev_hash,entry_hash`;
const hex = (hash: Buffer | null) => hash && "sha256:" + hash.toString("hex");
const digestOf = (value: string) => "sha256:" + sha256(value).toString("hex");
// An entry as the API and the exports show it.
export const publish = (r: Omit<Row, "entry_hash">) => ({
  id: external("pae", r.id),
  sequence: Number(r.seq),
  occurred_at: r.occurred_at.toISOString(),
  actor_type: r.actor_type,
  actor_id: r.actor_id,
  role: r.role,
  session_ref: r.session_ref,
  authenticated_at: r.authenticated_at?.toISOString() ?? null,
  acr: r.acr,
  action: r.action,
  class: r.class,
  outcome: r.outcome,
  code: r.code,
  policy_version: r.policy_version,
  target_type: r.target_type,
  target_id: r.target,
  tenant_id: r.tenant_id && external("tnt", r.tenant_id),
  authority: r.authority,
  reason: r.reason,
  details: r.details,
  correlation_id: r.correlation_id,
  previous_hash: hex(r.prev_hash),
});
export type Published = ReturnType<typeof publish>;
// What the digest covers. An export may carry the two digests instead of what they were made from.
export type Checked = Omit<Published, "reason" | "details"> &
  (
    | Pick<Published, "reason" | "details">
    | { readonly reason_digest: string | null; readonly details_digest: string }
  );
export function digest(e: Checked) {
  const { reason_digest, details_digest } =
    "details_digest" in e
      ? e
      : {
          reason_digest: e.reason === null ? null : digestOf(e.reason),
          details_digest: digestOf(canonical(e.details)),
        };
  return digestOf(
    canonical([
      "agentforge.platform-audit.v1",
      e.id,
      e.sequence,
      e.occurred_at,
      e.actor_type,
      e.actor_id,
      e.role,
      e.session_ref,
      e.authenticated_at,
      e.acr,
      e.action,
      e.class,
      e.outcome,
      e.code,
      e.policy_version,
      e.target_type,
      e.target_id,
      e.tenant_id,
      e.authority,
      reason_digest,
      details_digest,
      e.correlation_id,
      e.previous_hash,
    ]),
  );
}
export interface Head {
  readonly sequence: number;
  readonly entry_hash: string;
}
export interface Flaw {
  readonly sequence: number;
  // unlinked: it does not follow the entry before it, as that one is now.
  readonly problem: "missing" | "unlinked" | "changed";
}
// Everything that does not fit in a run of entries. Without `after` the run has to start at the
// beginning of the trail. After a flaw it goes on from what is there.
export function* flaws(
  entries: Iterable<Checked & { readonly entry_hash: string }>,
  after?: Head,
): Generator<Flaw> {
  let last = after;
  for (const e of entries) {
    const sequence = (last?.sequence ?? 0) + 1;
    if (e.sequence !== sequence) yield { sequence, problem: "missing" };
    else if (e.previous_hash !== (last?.entry_hash ?? null))
      yield { sequence, problem: "unlinked" };
    if (digest(e) !== e.entry_hash) yield { sequence: e.sequence, problem: "changed" };
    last = e;
  }
}
// The sequence number of the first entry that does not fit, or undefined.
export function firstBroken(...run: Parameters<typeof flaws>) {
  for (const { sequence } of flaws(...run)) return sequence;
  return undefined;
}
// One writer at a time. The lock ends with the transaction, so write the entry as late as possible.
// What refers to it can be written before: such a caller chooses the ID.
export async function append(tx: PoolClient, fact: Fact, at = new Date(), id = uuid()) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('agentforge.platform.audit'))");
  const { rows } = await tx.query<Pick<Row, "seq" | "entry_hash">>(
    "SELECT seq,entry_hash FROM platform.audit_events ORDER BY seq DESC LIMIT 1",
  );
  const row: Omit<Row, "entry_hash"> = {
    id,
    seq: String(BigInt(rows[0]?.seq ?? 0) + 1n),
    occurred_at: at,
    actor_type: fact.actor_type,
    actor_id: fact.actor_id,
    role: fact.role ?? null,
    session_ref: fact.session_ref ?? null,
    authenticated_at: fact.authenticated_at ?? null,
    acr: fact.acr ?? null,
    action: fact.action,
    class: fact.class ?? null,
    outcome: fact.outcome,
    code: fact.code ?? null,
    policy_version: fact.policy_version ?? null,
    target_type: fact.target_type,
    target: fact.target,
    tenant_id: fact.tenant ?? null,
    authority: fact.authority ?? null,
    reason: fact.reason ?? null,
    details: { ...fact.details },
    correlation_id: fact.correlation_id,
    prev_hash: rows[0]?.entry_hash ?? null,
  };
  const entry_hash = digest(publish(row));
  await tx.query(
    `INSERT INTO platform.audit_events (id,seq,occurred_at,actor_type,actor_id,role,session_ref,
 authenticated_at,acr,action,class,outcome,code,policy_version,target_type,target,tenant_id,authority,
 reason,details,correlation_id,prev_hash,entry_hash)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
    [
      row.id,
      row.seq,
      row.occurred_at,
      row.actor_type,
      row.actor_id,
      row.role,
      row.session_ref,
      row.authenticated_at,
      row.acr,
      row.action,
      row.class,
      row.outcome,
      row.code,
      row.policy_version,
      row.target_type,
      row.target,
      row.tenant_id,
      row.authority,
      row.reason,
      row.details,
      row.correlation_id,
      row.prev_hash,
      Buffer.from(entry_hash.slice(7), "hex"),
    ],
  );
  return row.id;
}
