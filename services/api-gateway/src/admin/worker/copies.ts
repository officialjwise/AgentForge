// Carries what the platform decided to the trail of the organization or the person it concerns, and
// what support read to the trail of the platform. The copy and the note that it was made are one
// transaction, and a unique index refuses a second copy, so each arrives once whatever fails between.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { external } from "../../common/ids";
import { retrySeconds } from "../../common/retry";
import type { Config } from "../../config/config";
import { append as appendTenant, appendAccount } from "../../db/audit";
import { see, transaction } from "../../db/transaction";
import { append, type Row } from "../audit";
import { record } from "../trails";
interface Waiting extends Pick<
  Row,
  | "occurred_at"
  | "actor_id"
  | "session_ref"
  | "outcome"
  | "code"
  | "policy_version"
  | "correlation_id"
> {
  readonly audit_id: string;
  readonly kind: "tenant" | "account";
  readonly subject_id: string;
  readonly action: string;
  readonly target_type: string;
  readonly target: string;
  readonly details: Record<string, unknown>;
  readonly attempts: number;
}
interface Read {
  readonly id: string;
  readonly tenant_id: string;
  readonly grant_id: string;
  readonly staff_id: string;
  readonly session_ref: string;
  readonly operation: string;
  readonly target_type: string;
  readonly target: string;
  readonly outcome: "allowed" | "denied";
  readonly code: string | null;
  readonly correlation_id: string;
  readonly read_at: Date;
}
const same = "audit_id=$1 AND kind=$2 AND subject_id=$3";
export class Copies {
  readonly metrics = { delivered: 0, retried: 0, reads: 0 };
  constructor(
    private readonly db: Pool,
    private readonly cfg: Pick<Config, "retryCap">,
    private readonly log: Logger,
  ) {}
  // One of each, so that a long queue of the one does not hold up the other.
  async step() {
    const record = await this.record();
    const read = await this.read();
    return record || read;
  }
  private async record() {
    let taken: Waiting | undefined;
    try {
      await transaction(this.db, async (tx) => {
        const { rows } = await tx.query<Waiting>(
          `SELECT r.audit_id,r.kind,r.subject_id,r.action,r.target_type,r.target,r.details,r.attempts,
 e.occurred_at,e.actor_id,e.session_ref,e.outcome,e.code,e.policy_version,e.correlation_id
 FROM platform.trail_records r JOIN platform.audit_events e ON e.id=r.audit_id
 WHERE r.delivered_at IS NULL AND r.available_at<=now()
 ORDER BY r.available_at,r.audit_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
        );
        [taken] = rows;
        if (!taken) return;
        await this.copy(tx, taken);
        await tx.query(
          `UPDATE platform.trail_records SET delivered_at=now(),last_error_code=NULL WHERE ${same}`,
          [taken.audit_id, taken.kind, taken.subject_id],
        );
      });
    } catch (e) {
      // Without a row there is no database. The caller waits and asks again.
      if (!taken) throw e;
      await this.again(taken, (e as { code?: string }).code ?? "failed");
      return true;
    }
    if (taken) this.metrics.delivered++;
    return !!taken;
  }
  private async copy(tx: PoolClient, r: Waiting) {
    const platform_record = external("pae", r.audit_id);
    const { action, target_type, target, session_ref, correlation_id } = r;
    const about = { action, target_type, target, session_ref, correlation_id, client_id: null };
    const details = { ...r.details, platform_record, happened_at: r.occurred_at.toISOString() };
    if (r.kind === "account") {
      await see(tx, { actor: r.subject_id });
      const { rowCount } = await tx.query(
        "SELECT 1 FROM control.account_events WHERE user_id=$1 AND details ? 'platform_record' AND details->>'platform_record'=$2",
        [r.subject_id, platform_record],
      );
      if (!rowCount) await appendAccount(tx, r.subject_id, { ...about, details });
      return;
    }
    await see(tx, { tenant: r.subject_id });
    const { rowCount } = await tx.query(
      "SELECT 1 FROM control.audit_events WHERE tenant_id=$1 AND actor_type='platform' AND details->>'platform_record'=$2",
      [r.subject_id, platform_record],
    );
    if (!rowCount)
      await appendTenant(tx, r.subject_id, {
        ...about,
        details,
        actor_type: "platform",
        actor_id: r.actor_id,
        // Only a refused read of support is a refusal. Everything else here has happened.
        outcome: r.outcome === "denied" ? "denied" : "allowed",
        reason_code: r.code ?? "allowed",
        policy_version: r.policy_version,
        decision_id: null,
      });
  }
  // It is never given up. The comparison reports what does not arrive.
  private async again(r: Waiting, code: string) {
    const attempts = r.attempts + 1;
    const { rowCount } = await this.db.query(
      `UPDATE platform.trail_records SET attempts=$4,last_error_code=$5,
 available_at=now()+$6*interval '1 second' WHERE ${same} AND delivered_at IS NULL`,
      [
        r.audit_id,
        r.kind,
        r.subject_id,
        attempts,
        code.slice(0, 60),
        retrySeconds(attempts, this.cfg.retryCap),
      ],
    );
    // It was the answer to the COMMIT that got lost, not the work.
    if (!rowCount) return void this.metrics.delivered++;
    this.metrics.retried++;
    this.log.warn({ event: "trail_records.retried", last_error_code: code });
  }
  private async read() {
    const copied = await transaction(this.db, async (tx) => {
      const { rows } = await tx.query<Read>(
        `SELECT id,tenant_id,grant_id,staff_id,session_ref,operation,target_type,target,outcome,code,
 correlation_id,read_at FROM control.support_reads
 WHERE copied_at IS NULL AND read_at<=now() ORDER BY read_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`,
      );
      const [r] = rows;
      if (!r) return false;
      const { rows: grants } = await tx.query<{ tell_at: Date | null }>(
        "SELECT tell_at FROM control.support_grants WHERE id=$1",
        [r.grant_id],
      );
      const { tell_at } = grants[0]!;
      const access = external("sup", r.grant_id);
      const { operation, target_type, target } = r;
      await tx.query("UPDATE control.support_reads SET copied_at=now() WHERE id=$1", [r.id]);
      const entry = await append(
        tx,
        {
          actor_type: "staff",
          actor_id: external("stf", r.staff_id),
          session_ref: r.session_ref,
          action: "support.read",
          outcome: r.outcome,
          code: r.code,
          target_type,
          target,
          tenant: r.tenant_id,
          authority: access,
          details: { operation },
          correlation_id: r.correlation_id,
        },
        r.read_at,
      );
      // The customer API has told the customer at once, unless they may not know yet.
      if (tell_at && tell_at > r.read_at)
        await record(
          tx,
          entry,
          [
            {
              kind: "tenant",
              subject: r.tenant_id,
              action: "support.read",
              target_type,
              target,
              details: { operation, access },
              from: tell_at,
            },
          ],
          new Date(),
        );
      return true;
    });
    if (copied) this.metrics.reads++;
    return copied;
  }
}
