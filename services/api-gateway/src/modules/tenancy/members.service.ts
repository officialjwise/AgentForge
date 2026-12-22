import { Problem } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import { unchanged, type Access, type Loader, type Scope } from "../../authz/access";
import { matrix, type OrganizationRole } from "../../authz/engine";
import { assign, held, keepOwner, lockOrganization, owners } from "../../authz/grants";
import type { Mailer } from "../../mail/queue";
import type {
  getMember,
  leaveOrganization,
  listMembers,
  removeMember,
  updateMember,
} from "./operations";
interface Row {
  user_id: string;
  name: string | null;
  email: string | null;
  role: OrganizationRole;
  revision: number;
  since: Date;
  teams: { id: string; name: string }[];
}
const columns = `u.id AS user_id,coalesce(u.display_name,u.name) AS name,u.email,g.role,g.revision,g.since,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name),'[]')
  FROM control.team_members m JOIN control.teams t ON t.id=m.team_id
  WHERE m.user_id=u.id AND t.organization_id=g.organization_id) AS teams
 FROM control.role_grants g JOIN control.users u ON u.id=g.principal_id
 WHERE g.scope_type='organization' AND g.scope_id=$1 AND g.revoked_at IS NULL
  AND (g.valid_until IS NULL OR g.valid_until>now())`;
const wire = (s: Scope) => (r: Row) => ({
  user_id: external("usr", r.user_id),
  name: r.name,
  email: r.email,
  role: r.role,
  teams: r.teams.map((t) => ({ id: external("team", t.id), name: t.name })),
  joined_at: r.since.toISOString(),
  revision: r.revision,
  is_you: r.user_id === s.actor,
});
const place = (s: Scope, principal: string) =>
  ({ scope_type: "organization", scope_id: s.organization.id, principal }) as const;
export class Members {
  constructor(
    private readonly access: Access,
    private readonly mail: Mailer,
  ) {}
  list(call: Call<typeof listMembers>) {
    const { q, role } = call.query;
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row>(
              "SELECT " +
                columns +
                ` AND ($2::uuid IS NULL OR u.id>$2) AND ($4::text IS NULL OR g.role=$4)
  AND ($5::text IS NULL OR u.name ILIKE $5 OR u.display_name ILIKE $5 OR u.email ILIKE $5)
 ORDER BY u.id LIMIT $3`,
              [s.organization.id, after, limit, role, q && contains(q)],
            )
          ).rows,
        (r) => r.user_id,
        wire(s),
      ),
    );
  }
  get(call: Call<typeof getMember>) {
    return this.access.run(call, (s) => this.one(s, internal("usr", call.params.user_id)));
  }
  update(call: Call<typeof updateMember>) {
    const user = internal("usr", call.params.user_id);
    return this.access.run(
      call,
      async (s) => {
        const at = place(s, user!),
          { role } = call.body;
        const before = (await held(s.tx, at))!;
        unchanged(before.revision, call.revision);
        if (before.role === role) return this.one(s, user);
        if (before.role === "org_owner") await keepOwner(s.tx, s.organization.id, user!);
        const { id } = await assign(
          s.tx,
          { ...at, tenant: s.tenant, organization: s.organization.id },
          role,
          s.actor,
        );
        const organization_id = external("org", s.organization.id);
        const change = {
          organization_id,
          user_id: call.params.user_id,
          scope_type: "organization",
          scope_id: organization_id,
        };
        const me = external("usr", s.actor);
        await s.audit("member.role_changed", "user", call.params.user_id, {
          from: before.role,
          to: role,
          invitations_withdrawn: await this.withdraw(s, user!, matrix.grantable[role] ?? []),
        });
        await s.emit("role.revoked", organization_id, {
          ...change,
          role: before.role,
          revoked_by: me,
        });
        await s.emit("role.granted", organization_id, { ...change, role, granted_by: me });
        const values = { organization: s.organization.name, role, former_role: before.role };
        await this.mail.notify(s.tx, user!, {
          template: "member.role_changed",
          tenant: s.tenant,
          event: id,
          values: { ...values, time: new Date().toISOString() },
        });
        if (role === "org_owner" || before.role === "org_owner")
          for (const owner of await owners(s.tx, s.organization.id))
            if (owner !== user)
              await this.mail.notify(s.tx, owner, {
                template: "organization.ownership_changed",
                tenant: s.tenant,
                event: id,
                values: { ...values, time: new Date().toISOString() },
              });
        return this.one(s, user);
      },
      this.target(user, call.body.role),
    );
  }
  remove(call: Call<typeof removeMember>) {
    const user = internal("usr", call.params.user_id);
    return this.access.run(
      call,
      async (s) => {
        await this.end(s, user!, "removed");
        await this.mail.notify(s.tx, user!, {
          template: "member.removed",
          tenant: s.tenant,
          event: s.decisionId,
          values: { organization: s.organization.name, time: new Date().toISOString() },
        });
      },
      this.target(user),
    );
  }
  leave(call: Call<typeof leaveOrganization>) {
    return this.access.run(call, async (s) => {
      await lockOrganization(s.tx, s.organization.id);
      await this.end(s, s.actor, "left");
    });
  }
  // The roles a change would take away and give. Read under the lock, so they still hold when the
  // change is written.
  private target(user: string | undefined, next?: string): Loader {
    return async (s) => {
      await lockOrganization(s.tx, s.organization.id);
      const now = user && (await held(s.tx, place(s, user)));
      return now
        ? { target: { principal_id: user, roles: next ? [now.role, next] : [now.role] } }
        : undefined;
    };
  }
  // Ends every role the person has anywhere in the organization, and their team memberships.
  private async end(s: Scope, user: string, reason: "removed" | "left") {
    const now = await held(s.tx, place(s, user));
    if (!now) throw new Problem("resource.not_found");
    if (now.role === "org_owner") await keepOwner(s.tx, s.organization.id, user);
    const { rowCount: teams } = await s.tx.query(
      `DELETE FROM control.team_members WHERE user_id=$1 AND team_id IN
 (SELECT id FROM control.teams WHERE organization_id=$2)`,
      [user, s.organization.id],
    );
    const { rows } = await s.tx.query<{ scope_type: string }>(
      `UPDATE control.role_grants SET revoked_at=now(),revoked_by=$3
 WHERE principal_id=$1 AND organization_id=$2 AND revoked_at IS NULL RETURNING scope_type`,
      [user, s.organization.id, s.actor],
    );
    const organization_id = external("org", s.organization.id),
      user_id = external("usr", user);
    await s.audit("member." + reason, "user", user_id, {
      role: now.role,
      invitations_withdrawn: await this.withdraw(s, user, []),
      teams: teams ?? 0,
      projects: rows.filter((r) => r.scope_type === "project").length,
      cases: rows.filter((r) => r.scope_type === "case").length,
    });
    await s.emit("membership.revoked", organization_id, {
      organization_id,
      user_id,
      role: now.role,
      revoked_by: external("usr", s.actor),
      reason,
    });
  }
  // Invitations a person sent end when that person may no longer give the role. Otherwise a removed
  // account could still let someone in.
  private async withdraw(s: Scope, user: string, grantable: readonly string[]) {
    const { rows } = await s.tx.query<{ mail_id: string | null }>(
      `UPDATE control.invitations SET status='revoked',decided_at=now(),decided_by=$3,revision=revision+1
 WHERE organization_id=$1 AND created_by=$2 AND status='pending' AND role<>ALL($4) RETURNING mail_id`,
      [s.organization.id, user, s.actor, grantable],
    );
    for (const { mail_id } of rows) await this.mail.cancel(s.tx, mail_id);
    return rows.length;
  }
  private async one(s: Scope, user: string | undefined) {
    const { rows } = await s.tx.query<Row>("SELECT " + columns + " AND u.id=$2", [
      s.organization.id,
      user,
    ]);
    if (!rows[0]) throw new Problem("resource.not_found");
    return wire(s)(rows[0]);
  }
}
