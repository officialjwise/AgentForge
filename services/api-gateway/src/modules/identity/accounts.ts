// What the customer application does when somebody arrives, signs in or is signed out: it writes the
// person's own audit trail, tells other services, and applies their organizations' session rules.
import type { PoolClient } from "pg";
import type { Context } from "../../common/correlation/context";
import type { Vault } from "../../common/crypto";
import { external } from "../../common/ids";
import { appendAccount } from "../../db/audit";
import {
  reference,
  type Ended,
  type Moved,
  type Observer,
  type Started,
} from "../../identity/sessions";
import type { Mailer } from "../../mail/queue";
import { emit } from "../../outbox/writer";
import { boundKeys, effective, type Bounds } from "../../settings/registry";
const idle = "auth.session.idle_timeout",
  absolute = "auth.session.absolute_lifetime";
export class Accounts implements Observer {
  constructor(
    private readonly vault: Vault,
    private readonly mail: Mailer,
  ) {}
  async created(tx: PoolClient, ctx: Context, user: string) {
    await this.write(tx, ctx, user, "account.created", { user });
    await this.mail.notify(tx, user, {
      template: "account.welcome",
      event: "created",
      values: { link: this.mail.to("") },
    });
  }
  // The former address learns that it no longer belongs to the account, in case somebody else made
  // the change. The identity provider has already asked the new address.
  async moved(tx: PoolClient, ctx: Context, { user, email, name, time_zone }: Moved) {
    await this.write(tx, ctx, user, "account.email_changed", { user });
    await this.mail.send(tx, {
      template: "account.email_changed",
      to: { email, name, time_zone },
      user,
      event: ctx.request_id,
      values: { time: new Date().toISOString() },
    });
  }
  started(tx: PoolClient, ctx: Context, { user, session, client, second }: Started) {
    return this.write(
      tx,
      ctx,
      user,
      "session.started",
      { session, client },
      { second_factor: second },
    );
  }
  async ended(tx: PoolClient, ctx: Context, { user, session, client, reason }: Ended) {
    await this.write(tx, ctx, user, "session.ended", { session, client }, { reason });
    const user_id = external("usr", user);
    await emit(tx, null, ctx, "session.revoked", user_id, {
      user_id,
      session_id: external("ses", session),
      reason,
    });
  }
  async replaced(tx: PoolClient, issuer: string, subject: string) {
    const { rowCount } = await tx.query(
      "SELECT 1 FROM control.former_accounts WHERE issuer=$1 AND subject=$2",
      [issuer, subject],
    );
    return !!rowCount;
  }
  // The strictest rule among the person's organizations, and never looser than the platform's.
  async lifetimes(tx: PoolClient) {
    const { rows } = await tx.query<{ key: string; value: unknown }>(
      `SELECT DISTINCT ON (r.organization_id,r.key) r.key,r.value
 FROM control.role_grants g JOIN control.setting_revisions r ON r.organization_id=g.organization_id
 WHERE g.principal_id=control.actor() AND g.scope_type='organization' AND g.revoked_at IS NULL
  AND r.key IN ($1,$2) ORDER BY r.organization_id,r.key,r.revision DESC`,
      [idle, absolute],
    );
    const { rows: limits } = await tx.query<{ bounds: Bounds }>(
      `SELECT jsonb_object_agg(key,value) AS bounds FROM control.platform_settings WHERE key=ANY($1)`,
      [boundKeys],
    );
    const { bounds } = limits[0]!;
    const least = (key: typeof idle | typeof absolute) =>
      Math.min(
        ...[undefined, ...rows.filter((r) => r.key === key).map((r) => r.value)].map((v) =>
          effective(key, v, bounds),
        ),
      );
    return { idle: least(idle) * 60, absolute: least(absolute) * 3600 };
  }
  private write(
    tx: PoolClient,
    ctx: Context,
    user: string,
    action: string,
    about: { user: string } | { session: string; client: string },
    details: Record<string, unknown> = {},
  ) {
    const session = "session" in about ? about : undefined;
    return appendAccount(tx, user, {
      action,
      client_id: session?.client ?? null,
      session_ref: session ? reference(this.vault, session.session) : null,
      target_type: session ? "session" : "user",
      target: session ? external("ses", session.session) : external("usr", user),
      details,
      correlation_id: ctx.request_id,
    });
  }
}
