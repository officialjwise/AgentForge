// What the administration does when a member of staff arrives, signs in or is signed out. An account
// that nobody appointed is written down and can do nothing.
import type { PoolClient } from "pg";
import type { Context } from "../../common/correlation/context";
import type { Vault } from "../../common/crypto";
import { Problem } from "../../common/errors/problem";
import { external } from "../../common/ids";
import { moment } from "../../db/transaction";
import {
  reference,
  type Acted,
  type Ended,
  type Moved,
  type Observer,
  type Started,
} from "../../identity/sessions";
import { append } from "../audit";
import { governing } from "../authz/desk";
import { endAlone } from "../authz/operators";
import type { Messages } from "../mail";
import { setting } from "../settings";
import { ask } from "../work";
export class StaffAccounts implements Observer {
  constructor(
    private readonly vault: Vault,
    private readonly messages: Messages,
    private readonly now: () => number = Date.now,
  ) {}
  async created(tx: PoolClient, ctx: Context, user: string) {
    // Before the audit trail, in the same order as every change that somebody asks for.
    await tx.query(governing);
    await this.write(tx, ctx, user, "staff.account_seen", {});
  }
  // Only whoever runs the identity provider changes the address of a member of staff. The former one hears
  // of it, because it may be the only one that an intruder cannot read.
  async moved(tx: PoolClient, ctx: Context, { user, ...former }: Moved) {
    await tx.query(governing);
    await this.write(tx, ctx, user, "staff.address_changed", {});
    await this.messages.former(tx, user, former, {
      template: "staff.address_changed",
      event: ctx.request_id,
      values: { time: new Date(this.now()).toISOString() },
    });
  }
  async started(tx: PoolClient, ctx: Context, { user, session, second }: Started) {
    const { rows } = await tx.query<{ first: boolean }>(
      "SELECT first_signed_in_at IS NULL AS first FROM platform.users WHERE id=$1",
      [user],
    );
    const { first } = rows[0]!;
    if (first) await tx.query(governing);
    await tx.query(
      `UPDATE platform.users SET last_signed_in_at=now(),
 first_signed_in_at=coalesce(first_signed_in_at,now()) WHERE id=$1`,
      [user],
    );
    // Somebody has decided that their ways to sign in go, and the provider still takes the ones from before.
    // This comes after the change above, which waits for a decision that is being written at this moment.
    const { rowCount: going } = await tx.query(
      `SELECT 1 FROM platform.provider_jobs
 WHERE subject_id=$1 AND kind='reset_factors' AND state='queued' LIMIT 1`,
      [user],
    );
    if (going) throw new Problem("auth.session_revoked");
    const now = await moment(tx, this.now);
    // Somebody who has never been here decides about nothing. From now on they do.
    if (first) await endAlone(tx, now, ctx.request_id);
    // They may have a new passkey, or one less.
    await ask(
      tx,
      { realm: "staff", kind: "read_factors", subject: user, correlation: ctx.request_id },
      now,
    );
    await this.write(tx, ctx, user, "session.started", { second_factor: second }, session);
  }
  async ended(tx: PoolClient, ctx: Context, { user, session, reason }: Ended) {
    await this.write(tx, ctx, user, "session.ended", { reason }, session);
  }
  // They registered a passkey or an authenticator app on their way here, so the new one is theirs.
  async acted(tx: PoolClient, ctx: Context, { user }: Acted) {
    await ask(
      tx,
      {
        realm: "staff",
        kind: "read_factors",
        subject: user,
        parameters: { enrolled: "true" },
        correlation: ctx.request_id,
      },
      await moment(tx, this.now),
    );
  }
  async lifetimes(tx: PoolClient) {
    return {
      idle: (await setting(tx, "staff.auth.session_idle")) * 60,
      absolute: (await setting(tx, "staff.auth.session_absolute")) * 3600,
    };
  }
  private write(
    tx: PoolClient,
    ctx: Context,
    user: string,
    action: string,
    details: Record<string, unknown>,
    session?: string,
  ) {
    const who = external("stf", user);
    return append(tx, {
      actor_type: "staff",
      actor_id: who,
      session_ref: session ? reference(this.vault, session) : null,
      action,
      outcome: "allowed",
      target_type: session ? "session" : "staff",
      target: session ? external("ses", session) : who,
      details,
      correlation_id: ctx.request_id,
    });
  }
}
