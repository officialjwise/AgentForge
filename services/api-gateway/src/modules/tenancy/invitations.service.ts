import type { PoolClient } from "pg";
import { Reply, type Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { actorOf, type Access, type Loader, type Own, type Scope } from "../../authz/access";
import { matrix, permissions, type OrganizationRole } from "../../authz/engine";
import { assign, held, lockOrganization } from "../../authz/grants";
import type { Principal } from "../../common/auth";
import { cookie, cookies, expired } from "../../common/cookies";
import { sha256, token, type Vault } from "../../common/crypto";
import { Problem, refuse, slowDown } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { limits } from "../../config/config";
import { append } from "../../db/audit";
import { scoped, see } from "../../db/transaction";
import { requireSeat, type EntitlementProvider } from "../../entitlements/provider";
import type { Mailer } from "../../mail/queue";
import type {
  acceptInvitation,
  createInvitation,
  declineInvitation,
  listInvitations,
  listMyInvitations,
  lookupInvitation,
  pendingInvitation,
  resendInvitation,
  revokeInvitation,
} from "./operations";
import { organizationView } from "./organizations.service";
type Stored = "pending" | "accepted" | "declined" | "revoked" | "expired";
interface Row {
  id: string;
  tenant_id: string;
  organization_id: string;
  email: string;
  role: OrganizationRole;
  status: Stored;
  created_by: string;
  inviter: string | null;
  created_at: Date;
  sent_at: Date;
  send_count: number;
  expires_at: Date;
  revision: number;
  mail_id: string | null;
  delivery: "queued" | "sent" | "failed" | "cancelled" | null;
}
type Offered = Omit<Row, "inviter" | "delivery">;
const state =
  "CASE WHEN i.status='pending' AND i.expires_at<=now() THEN 'expired' ELSE i.status END";
const own = `i.id,i.tenant_id,i.organization_id,i.email,i.role,${state} AS status,i.created_by,
 i.created_at,i.sent_at,i.send_count,i.expires_at,i.revision,i.mail_id`;
const columns = `${own},coalesce(u.display_name,u.name) AS inviter,m.status AS delivery
 FROM control.invitations i JOIN control.users u ON u.id=i.created_by
 LEFT JOIN control.mail_messages m ON m.id=i.mail_id WHERE i.organization_id=$1`;
const wire = (r: Row) => ({
  id: external("inv", r.id),
  email: r.email,
  role: r.role,
  status: r.status,
  invited_by: { user_id: external("usr", r.created_by), name: r.inviter },
  created_at: r.created_at.toISOString(),
  sent_at: r.sent_at.toISOString(),
  send_count: r.send_count,
  delivery: r.delivery === "cancelled" ? null : r.delivery,
  expires_at: r.expires_at.toISOString(),
  revision: r.revision,
});
const COOKIE = "af_invitation";
const template = "organization.invitation";
// At most this many invitations per hour reach one address, from all organizations together.
const perHour = 5;
// Why an invitation cannot be used. The visitor always sees the same "not found"; the reason goes
// into the organization's audit trail.
class Unusable extends Problem {
  constructor(
    readonly row?: Offered,
    readonly why?: string,
  ) {
    super("resource.not_found");
  }
}
export class Invitations {
  constructor(
    private readonly access: Access,
    private readonly mail: Mailer,
    private readonly entitlements: EntitlementProvider,
    private readonly vault: Vault,
  ) {}
  list(call: Call<typeof listInvitations>) {
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row>(
              "SELECT " +
                columns +
                " AND ($2::uuid IS NULL OR i.id>$2) AND ($4::text IS NULL OR " +
                state +
                "=$4) ORDER BY i.id LIMIT $3",
              [s.organization.id, after, limit, call.query.status],
            )
          ).rows,
        (r) => r.id,
        wire,
      ),
    );
  }
  create(call: Call<typeof createInvitation>) {
    const email = call.body.email.toLowerCase(),
      { role } = call.body;
    return this.access.run(
      call,
      async (s) => {
        const { rows: members } = await s.tx.query(
          `SELECT 1 FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
 WHERE g.scope_type='organization' AND g.scope_id=$1 AND g.revoked_at IS NULL
  AND lower(u.email)=$2 AND u.email_verified`,
          [s.organization.id, email],
        );
        if (members.length) throw refuse("resource.conflict", "already_member");
        await s.tx.query(
          `UPDATE control.invitations SET status='expired',decided_at=now(),revision=revision+1
 WHERE organization_id=$1 AND email=$2 AND status='pending' AND expires_at<=now()`,
          [s.organization.id, email],
        );
        const { rows } = await s.tx.query<{ same: number; pending: number }>(
          `SELECT count(*) FILTER (WHERE email=$2)::int AS same,count(*)::int AS pending
 FROM control.invitations WHERE organization_id=$1 AND status='pending'`,
          [s.organization.id, email],
        );
        if (rows[0]!.same) throw refuse("resource.conflict", "already_invited");
        if (rows[0]!.pending >= limits.pendingInvitations) throw new Problem("quota.exceeded");
        await this.seat(s);
        const id = uuid(),
          link = await this.deliver(s, id, email, role, 1);
        await s.tx.query(
          `INSERT INTO control.invitations
 (id,tenant_id,organization_id,email,role,token_hash,expires_at,created_by,mail_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            id,
            s.tenant,
            s.organization.id,
            email,
            role,
            link.hash,
            link.expires,
            s.actor,
            link.mail,
          ],
        );
        await s.audit("invitation.created", "invitation", external("inv", id), { role });
        return this.one(s, id);
      },
      async () => ({ target: { roles: [role] } }),
    );
  }
  resend(call: Call<typeof resendInvitation>) {
    const id = internal("inv", call.params.invitation_id);
    let row: Row | undefined;
    return this.access.run(
      call,
      async (s) => {
        if (row!.status !== "pending" && row!.status !== "expired")
          throw new Problem("resource.conflict");
        const early = 60 - (Date.now() - row!.sent_at.getTime()) / 1000;
        if (early > 0) throw slowDown(Math.ceil(early));
        if (row!.status === "expired") await this.seat(s);
        const count = row!.send_count + 1;
        await this.mail.cancel(s.tx, row!.mail_id);
        const link = await this.deliver(s, id!, row!.email, row!.role, count);
        await s.tx.query(
          `UPDATE control.invitations SET token_hash=$2,expires_at=$3,mail_id=$4,send_count=$5,
 sent_at=now(),revision=revision+1 WHERE id=$1`,
          [id, link.hash, link.expires, link.mail, count],
        );
        await s.audit("invitation.resent", "invitation", call.params.invitation_id, {
          send_count: count,
        });
        return this.one(s, id!);
      },
      this.target(id, (r) => (row = r)),
    );
  }
  revoke(call: Call<typeof revokeInvitation>) {
    const id = internal("inv", call.params.invitation_id);
    let row: Row | undefined;
    return this.access.run(
      call,
      async (s) => {
        if (row!.status === "accepted" || row!.status === "declined")
          throw new Problem("resource.conflict");
        const { rowCount } = await s.tx.query(
          `UPDATE control.invitations SET status='revoked',decided_at=now(),decided_by=$2,revision=revision+1
 WHERE id=$1 AND status='pending'`,
          [id, s.actor],
        );
        await this.mail.cancel(s.tx, row!.mail_id);
        await s.audit("invitation.revoked", "invitation", call.params.invitation_id, {
          changed: !!rowCount,
        });
      },
      this.target(id, (r) => (row = r)),
    );
  }
  // Works without a session, so a visitor can see who invited them before signing in. The cookie
  // carries the invitation through sign-in and replaces the token from then on.
  async lookup(call: Call<typeof lookupInvitation>) {
    const digest = sha256(call.body.token);
    const user = call.principal?.type === "user" ? call.principal : undefined;
    const { offer, seconds } = await this.recorded(call, () =>
      scoped(
        this.access.db,
        this.access.cfg,
        { handle: digest.toString("hex"), ...(user ? { actor: user.id } : {}) },
        async (tx) => {
          const row = await this.usable(tx, digest);
          return {
            offer: await this.offer(tx, row, user?.id),
            seconds: (row.expires_at.getTime() - Date.now()) / 1000,
          };
        },
      ),
    );
    const value = this.vault.seal("invitation", COOKIE, digest.toString("hex"));
    return new Reply(offer, {
      cookies: [cookie(COOKIE, value.toString("base64url"), Math.min(3600, seconds))],
    });
  }
  pending(call: Call<typeof pendingInvitation>) {
    return this.recorded(call, () =>
      this.access.own(call, async (s) => this.offer(s.tx, await this.remembered(s), s.actor)),
    );
  }
  mine(call: Call<typeof listMyInvitations>) {
    return this.access.own(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Offered>(
              "SELECT " +
                own +
                ` FROM control.invitations i WHERE i.status='pending' AND i.expires_at>now()
 AND i.email=(SELECT lower(email) FROM control.users WHERE id=$1 AND email_verified)
 AND ($2::uuid IS NULL OR i.id>$2) ORDER BY i.id LIMIT $3`,
              [s.actor, after, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => this.offer(s.tx, r, s.actor),
      ),
    );
  }
  async accept(call: Call<typeof acceptInvitation>) {
    const reply = await this.recorded(call, () =>
      this.access.own(call, async (s) => {
        const row = await this.answered(s, call.body);
        const { rows } = await s.tx.query<
          Parameters<typeof organizationView>[0] & { tenant_status: string }
        >(
          `SELECT o.id,o.tenant_id,o.slug,o.name,o.status,o.revision,o.created_at,o.updated_at,
 t.status AS tenant_status FROM control.organizations o JOIN control.tenants t ON t.id=o.tenant_id
 WHERE o.id=$1`,
          [row.organization_id],
        );
        const organization = rows[0]!;
        if (organization.status !== "active" || organization.tenant_status !== "active")
          throw new Problem("tenant.suspended");
        const at = {
          scope_type: "organization",
          scope_id: row.organization_id,
          principal: s.actor,
        } as const;
        if (await held(s.tx, at)) throw refuse("resource.conflict", "already_member");
        await requireSeat(s.tx, this.entitlements, row.tenant_id, row.organization_id, "members");
        await assign(
          s.tx,
          { ...at, tenant: row.tenant_id, organization: row.organization_id },
          row.role,
          row.created_by,
        );
        await this.close(s, row, "accepted");
        const organization_id = external("org", row.organization_id);
        await s.emit(row.tenant_id, "membership.granted", organization_id, {
          organization_id,
          user_id: external("usr", s.actor),
          role: row.role,
          granted_by: external("usr", row.created_by),
        });
        await this.mail.notify(s.tx, row.created_by, {
          template: "organization.invitation_accepted",
          tenant: row.tenant_id,
          event: row.id,
          values: {
            organization: organization.name,
            member: (await this.name(s.tx, s.actor)) ?? row.email,
            role: row.role,
            link: this.mail.to(organization.slug, "members"),
          },
        });
        return organizationView(organization, [row.role], permissions(matrix, [row.role]));
      }),
    );
    return new Reply(reply.body, { ...reply.meta, cookies: [expired(COOKIE)] });
  }
  async decline(call: Call<typeof declineInvitation>) {
    const reply = await this.recorded(call, () =>
      this.access.own(call, async (s) => {
        await this.close(s, await this.answered(s, call.body), "declined");
      }),
    );
    return new Reply(undefined, { ...reply.meta, cookies: [expired(COOKIE)] });
  }
  private async close(s: Own, row: Offered, status: "accepted" | "declined") {
    await s.tx.query(
      `UPDATE control.invitations SET status=$2,decided_at=now(),decided_by=$3,revision=revision+1
 WHERE id=$1`,
      [row.id, status, s.actor],
    );
    await this.mail.cancel(s.tx, row.mail_id);
    await s.tenantAudit(
      row.tenant_id,
      "invitation." + status,
      "invitation",
      external("inv", row.id),
      { role: row.role },
    );
  }
  private async usable(tx: PoolClient, digest: Buffer) {
    const { rows } = await tx.query<Offered>(
      "SELECT " + own + " FROM control.invitations i WHERE i.token_hash=$1",
      [digest],
    );
    const row = rows[0];
    if (row?.status !== "pending") throw new Unusable(row, row?.status);
    return row;
  }
  private remembered(s: Own) {
    const value = cookies(s.call.request).get(COOKIE);
    const hex =
      value && this.vault.open<string>("invitation", COOKIE, Buffer.from(value, "base64url"));
    if (!hex) throw new Unusable();
    return this.presented(s, Buffer.from(hex, "hex"));
  }
  private async presented(s: Own, digest: Buffer) {
    await see(s.tx, { handle: digest.toString("hex") });
    return this.usable(s.tx, digest);
  }
  // The invitation someone answers: named by its link, by its ID, or remembered from the lookup.
  // The organization is locked, and the invitation still open, when this returns.
  private async answered(s: Own, body: { token?: string; invitation_id?: string }) {
    let row: Offered | undefined;
    if (body.token !== undefined) row = await this.presented(s, sha256(body.token));
    else if (body.invitation_id === undefined) row = await this.remembered(s);
    else {
      // Row policies show a person only the invitations sent to their confirmed address.
      const { rows } = await s.tx.query<Offered>(
        "SELECT " +
          own +
          ` FROM control.invitations i WHERE i.id=$1
 AND i.email=(SELECT lower(email) FROM control.users WHERE id=$2 AND email_verified)`,
        [internal("inv", body.invitation_id), s.actor],
      );
      row = rows[0];
      if (row?.status !== "pending") throw new Unusable(row, row?.status);
    }
    const { rows: people } = await s.tx.query<{ email: string | null; email_verified: boolean }>(
      "SELECT email,email_verified FROM control.users WHERE id=$1",
      [s.actor],
    );
    const { email, email_verified } = people[0]!;
    if (email?.toLowerCase() !== row.email)
      throw refuse("auth.forbidden", "invitation_account_mismatch");
    if (!email_verified) throw refuse("auth.forbidden", "email_unverified");
    await s.enter(row.tenant_id);
    await lockOrganization(s.tx, row.organization_id);
    const { rows: again } = await s.tx.query<Offered>(
      "SELECT " + own + " FROM control.invitations i WHERE i.id=$1",
      [row.id],
    );
    if (again[0]?.status !== "pending") throw new Unusable(again[0], again[0]?.status);
    return again[0];
  }
  private async offer(tx: PoolClient, row: Offered, user: string | undefined) {
    await see(tx, { tenant: row.tenant_id });
    const { rows } = await tx.query<{
      name: string;
      slug: string;
      inviter: string | null;
      member: boolean;
    }>(
      `SELECT o.name,o.slug,coalesce(u.display_name,u.name) AS inviter,EXISTS (
  SELECT 1 FROM control.role_grants g WHERE g.scope_type='organization' AND g.scope_id=o.id
   AND g.principal_id=$2 AND g.revoked_at IS NULL) AS member
 FROM control.organizations o LEFT JOIN control.users u ON u.id=$3 WHERE o.id=$1`,
      [row.organization_id, user, row.created_by],
    );
    const { name, slug, inviter, member } = rows[0]!;
    return {
      id: external("inv", row.id),
      organization_name: name,
      inviter_name: inviter,
      role: row.role,
      email: row.email,
      expires_at: row.expires_at.toISOString(),
      member_of: member ? { id: external("org", row.organization_id), slug } : null,
    };
  }
  // Writes down why an invitation was refused, after the refused transaction was rolled back.
  private async recorded<T>(
    call: { principal: Principal | undefined; ctx: Call["ctx"]; op: Call["op"] },
    fn: () => Promise<T>,
  ) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Unusable && e.row) {
        const { row, why } = e,
          { principal } = call;
        await scoped(this.access.db, this.access.cfg, { tenant: row.tenant_id }, (tx) =>
          append(tx, row.tenant_id, {
            actor_type: principal?.type ?? "system",
            actor_id: principal ? actorOf({ principal }) : "visitor",
            client_id: principal?.client ?? null,
            session_ref: principal?.sessionRef ?? null,
            action: "invitation.refused",
            outcome: "denied",
            reason_code: "invitation_" + why,
            policy_version: null,
            decision_id: null,
            target_type: "invitation",
            target: external("inv", row.id),
            details: { operation: call.op.id },
            correlation_id: call.ctx.request_id,
          }),
        );
      }
      throw e;
    }
  }
  private seat(s: Scope) {
    return requireSeat(
      s.tx,
      this.entitlements,
      s.tenant,
      s.organization.id,
      "members_and_invitations",
    );
  }
  // Makes a new link and queues the message that carries it. The link itself is stored nowhere
  // else: the invitation keeps only its digest.
  private async deliver(s: Scope, id: string, email: string, role: string, count: number) {
    const wait = await this.mail.wait(s.tx, email, template, perHour, 3600);
    if (wait) throw slowDown(wait);
    const value = token(),
      expires = new Date(Date.now() + s.setting("invitation.expiry") * 86400000);
    const mail = await this.mail.send(s.tx, {
      template,
      to: { email },
      tenant: s.tenant,
      event: id + ":" + count,
      expires,
      values: {
        // Browsers never send what follows the "#", so the secret reaches no server's log.
        link: this.mail.to("auth", "invitation") + "#token=" + value,
        expires_at: expires.toISOString(),
        organization: s.organization.name,
        role,
        invited_by: await this.name(s.tx, s.actor),
      },
    });
    return { hash: sha256(value), expires, mail: mail ?? null };
  }
  private async name(tx: PoolClient, user: string) {
    const { rows } = await tx.query<{ name: string | null }>(
      "SELECT coalesce(display_name,name) AS name FROM control.users WHERE id=$1",
      [user],
    );
    return rows[0]?.name ?? null;
  }
  private target(id: string | undefined, found: (row: Row) => void): Loader {
    return async (s) => {
      const row = await this.find(s, id);
      if (!row) return;
      found(row);
      return { target: { roles: [row.role] } };
    };
  }
  private async find(s: Scope, id: string | undefined) {
    const { rows } = await s.tx.query<Row>("SELECT " + columns + " AND i.id=$2", [
      s.organization.id,
      id,
    ]);
    return rows[0];
  }
  private async one(s: Scope, id: string) {
    return wire((await this.find(s, id))!);
  }
}
