// What the two ceremonies share. A ceremony is a command that somebody with access to the deployment
// runs, with the database password of the tables' owner. No process that answers requests can do what
// is done here. Every attempt is in the audit trail, the refused ones as well.
import type { Pool, PoolClient } from "pg";
import { context, type Context } from "../../common/correlation/context";
import type { Vault } from "../../common/crypto";
import { external, uuid } from "../../common/ids";
import { transaction } from "../../db/transaction";
import { append } from "../audit";
import { governing, type Target } from "../authz/desk";
import { version, type Role } from "../authz/engine";
import type { Messages } from "../mail";
import { record, type TrailRecord } from "../trails";
export const refusals = {
  bootstrap_done: "The platform has an owner. The bootstrap works only once.",
  role_conflict: "These roles cannot be held by the same person.",
  token_unknown: "This is not the token of a bootstrap, or it was used before.",
  token_expired: "The token is too old. Prepare another one.",
  account_disabled: "This account is suspended.",
  owner_decision_pending:
    "Nobody has decided how long a recovery waits, who may ask for one and who hears of it (RECOVERY_WAIT_MINUTES, RECOVERY_ANCHOR, RECOVERY_CONTACTS).",
  signature_invalid: "The request was not signed with the key in RECOVERY_ANCHOR, or was changed.",
  other_platform: "The request was signed for another platform.",
  request_expired: "The request is too old.",
  request_used: "This request was used before. Another recovery needs another signature.",
  contacts_are_staff:
    "Everybody in RECOVERY_CONTACTS belongs to the staff, or did once. Name at least one person outside of it.",
  already_requested: "Another recovery is under way.",
  anchor_replaced:
    "The request was signed with a key that no longer counts. Cancel the recovery and ask for another one.",
  already_owner: "This person is an owner already.",
  owner_first: "Nobody could approve an appointment. Recover an owner first.",
  still_operated: "Somebody can ask for an appointment, so there is nothing to recover.",
  signed_too_early:
    "The request was signed before the last recovery of an owner was completed, or within a minute after it. It needs a new signature.",
  not_an_owner: "Only an owner can be allowed to decide alone.",
  nothing_to_restore: "No action takes two people only because there were two once.",
  replaced_unknown: "Nobody else with this address is an active owner.",
  person_mismatch: "Somebody else has signed in than the person it is for.",
  nothing_open: "No recovery is under way.",
  recovery_waiting: "The waiting period is not over.",
  recovery_lapsed: "Nobody completed the recovery in time. Another one needs another signature.",
} as const;
export type Why = keyof typeof refusals;
export class Refusal extends Error {
  constructor(readonly code: Why) {
    super(refusals[code]);
  }
}
// Somebody who has just shown a passkey to the identity provider of the staff.
export interface Proven {
  readonly subject: string;
  readonly email: string;
  readonly name: string | null;
  readonly at: Date;
}
export type Prove = () => Promise<Proven>;
export interface Step {
  readonly tx: PoolClient;
  readonly now: Date;
  readonly ctx: Context;
  // ID of the audit entry that this step ends with.
  readonly audit: string;
}
export interface Done<T> {
  readonly value: T;
  readonly target: Target;
  readonly details: Readonly<Record<string, unknown>>;
  // Who gained something that nobody of the staff approved. It becomes evidence, and somebody else
  // has to look at it.
  readonly gained?: string;
  // What it means for customers, for their own audit trails.
  readonly records?: readonly TrailRecord[];
}
interface About {
  readonly reason?: string;
  readonly proven?: Proven | undefined;
  // Tries everything and leaves nothing behind, not even in the trail.
  readonly dry?: boolean;
}
class Rehearsed {
  constructor(readonly value: unknown) {}
}
export class Ceremony {
  constructor(
    private readonly name: "bootstrap" | "recovery",
    readonly db: Pool,
    // Where the staff sign in.
    readonly issuer: string,
    readonly messages: Messages,
    // Seals what only a ceremony reads again.
    readonly vault: Vault,
    // The database's clock counts. This many seconds a test is ahead of it.
    private readonly ahead: () => number = () => 0,
  ) {}
  // For questions that no decision rests on.
  now() {
    return new Date(Date.now() + this.ahead() * 1000);
  }
  // For everything else.
  async moment(tx: PoolClient) {
    const { rows } = await tx.query<{ now: Date }>("SELECT now()+$1*interval '1 second' AS now", [
      this.ahead(),
    ]);
    return rows[0]!.now;
  }
  async perform<T>(
    action: string,
    { reason, proven, dry = false }: About,
    fn: (step: Step) => Promise<Done<T>>,
  ): Promise<T> {
    const attempt = async (tx: PoolClient) => {
      // One change of the platform's government at a time, as in the administration process.
      await tx.query(governing);
      const step: Step = { tx, now: await this.moment(tx), ctx: context({}), audit: uuid() };
      const about = {
        actor_type: "ceremony" as const,
        actor_id: this.name,
        action: this.name + "." + action,
        policy_version: version,
        reason: reason ?? null,
        authenticated_at: proven?.at ?? null,
        acr: proven ? "phr" : null,
        correlation_id: step.ctx.request_id,
      };
      await tx.query("SAVEPOINT attempt");
      try {
        const { value, target, details, gained, records = [] } = await fn(step);
        if (gained) await this.exception(step, about.action, target, gained);
        await append(
          tx,
          { ...about, outcome: "allowed", target_type: target.type, target: target.id, details },
          step.now,
          step.audit,
        );
        await record(tx, step.audit, records, step.now);
        return { value };
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        await tx.query("ROLLBACK TO SAVEPOINT attempt");
        const nothing = { target_type: "platform", target: this.name };
        await append(tx, { ...about, ...nothing, outcome: "denied", code: e.code }, step.now);
        return { refusal: e };
      }
    };
    const result = await transaction(this.db, async (tx) => {
      const found = await attempt(tx);
      if (dry) throw new Rehearsed(found);
      return found;
    }).catch((e: unknown) => {
      if (e instanceof Rehearsed) return e.value as Awaited<ReturnType<typeof attempt>>;
      throw e;
    });
    if ("refusal" in result) throw result.refusal;
    return result.value;
  }
  private async exception(s: Step, action: string, target: Target, person: string) {
    await s.tx.query(
      `INSERT INTO platform.reviews (id,kind,action,audit_id,target_type,target,actor_id,created_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        uuid(),
        this.name === "bootstrap" ? "exception" : "recovery",
        action,
        s.audit,
        target.type,
        target.id,
        person,
        s.now,
      ],
    );
    await s.tx.query(
      "INSERT INTO platform.evidence_submissions (audit_id,kind,created_at) VALUES ($1,$2,$3)",
      [s.audit, this.name, s.now],
    );
  }
}
export interface Account {
  readonly id: string;
  readonly status: "active" | "disabled";
  readonly name: string | null;
  readonly email: string | null;
}
// The account of whoever proved who they are, made now if they have never been here.
export async function accountOf({ tx, now }: Step, issuer: string, p: Proven): Promise<Account> {
  const { rows } = await tx.query<Account>(
    `INSERT INTO platform.users (id,issuer,subject,email,email_verified,name,first_signed_in_at,created_at,
 updated_at) VALUES ($1,$2,$3,$4,true,$5,$6,$6,$6)
 ON CONFLICT (issuer,subject) DO UPDATE SET
  first_signed_in_at=coalesce(users.first_signed_in_at,excluded.first_signed_in_at)
 RETURNING id,status,coalesce(display_name,name) AS name,email`,
    [uuid(), issuer, p.subject, p.email, p.name, now],
  );
  return rows[0]!;
}
// A role that no colleague gave. The table refuses any other origin from here.
export async function give(
  { tx, now }: Step,
  person: string,
  role: Role,
  origin: "bootstrap" | "recovery",
  reason: string,
  expires: Date | null = null,
) {
  // Somebody holds a role once at a time, and one that has run out still stands there.
  await tx.query(
    `UPDATE platform.role_grants SET revoked_at=$3,revoke_reason='expired'
 WHERE user_id=$1 AND role=$2 AND revoked_at IS NULL AND expires_at<=$3`,
    [person, role, now],
  );
  const id = uuid();
  await tx.query(
    `INSERT INTO platform.role_grants (id,user_id,role,origin,reason,granted_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, person, role, origin, reason, now, expires],
  );
  return id;
}
// Whoever had a session of this person before must not find more in it now.
export async function endSessions({ tx }: Step, person: string, reason: string) {
  await tx.query("UPDATE platform.users SET sessions_from=clock_timestamp() WHERE id=$1", [person]);
  await tx.query(
    `UPDATE platform.web_sessions SET ended_at=now(),end_reason=$2,tokens=NULL,refreshing_until=NULL
 WHERE user_id=$1 AND ended_at IS NULL`,
    [person, reason],
  );
  const { rowCount } = await tx.query(
    `UPDATE platform.auth_sessions SET revoked_at=now(),revoke_reason=$2
 WHERE user_id=$1 AND revoked_at IS NULL`,
    [person, reason],
  );
  return rowCount ?? 0;
}
export const staffTarget = (id: string): Target => ({ type: "staff", id: external("stf", id) });
