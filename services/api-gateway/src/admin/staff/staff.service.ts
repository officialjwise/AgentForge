import type { Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import { Problem } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { held, type Desk } from "../authz/desk";
import type { Role } from "../authz/engine";
import type { Governance } from "../governance";
import { start } from "../ports/customers";
import type {
  getStaff,
  grantRole,
  inviteStaff,
  listMyAuthenticators,
  listStaff,
  reinstateStaff,
  removeMyAuthenticator,
  resetAuthenticators,
  revokeRole,
  revokeStaffSessions,
  suspendStaff,
} from "./operations";
import { colleagueOf, memberColumns, memberOf, wireGrant, type Member } from "./people";
interface Factor {
  readonly id: string;
  readonly kind: "passkey" | "authenticator_app";
  readonly label: string | null;
  readonly added_at: Date;
  readonly removal_asked_at: Date | null;
}
const factorColumns = "id,kind,label,added_at,removal_asked_at";
const wireFactor = (f: Factor) => ({
  id: external("atr", f.id),
  kind: f.kind,
  label: f.label,
  added_at: f.added_at.toISOString(),
  being_removed: f.removal_asked_at !== null,
});
const wire = (m: Member) => ({
  id: external("stf", m.id),
  name: m.name,
  email: m.email,
  status: m.status === "active" ? ("active" as const) : ("suspended" as const),
  invited: m.first_signed_in_at === null,
  last_signed_in_at: m.last_signed_in_at?.toISOString() ?? null,
  created_at: m.created_at.toISOString(),
});
export class StaffService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
  ) {}
  list(call: Call<typeof listStaff>) {
    const { role, status, q } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<Member>(
              `SELECT ${memberColumns} FROM platform.users u WHERE u.id>$1
 AND ($2::text IS NULL OR u.status=$2)
 AND ($3::text IS NULL OR u.email ILIKE $3 OR coalesce(u.display_name,u.name) ILIKE $3)
 AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id=u.id
  AND g.role=$4 AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>$5)))
 ORDER BY u.id LIMIT $6`,
              [
                after ?? start,
                status === undefined ? null : status === "active" ? "active" : "disabled",
                q === undefined ? null : contains(q),
                role ?? null,
                d.now,
                limit,
              ],
            )
          ).rows,
        (m) => m.id,
        async (m) => ({ ...wire(m), roles: (await held(d.tx, m.id, d.now)).map(wireGrant) }),
      ),
    );
  }
  read(call: Call<typeof getStaff>) {
    return this.desk.run(call, async (d) => {
      const id = internal("stf", call.params.staff_id);
      const member = id && (await memberOf(d.tx, id));
      if (!member) throw new Problem("resource.not_found");
      const { rows: former } = await d.tx.query<{
        role: Role;
        granted_at: Date;
        ended_at: Date;
        by: string | null;
        name: string | null;
        revoke_reason: string | null;
      }>(
        `SELECT g.role,g.granted_at,least(g.revoked_at,g.expires_at) AS ended_at,g.revoked_by AS by,
 coalesce(b.display_name,b.name) AS name,g.revoke_reason FROM platform.role_grants g
 LEFT JOIN platform.users b ON b.id=g.revoked_by
 WHERE g.user_id=$1 AND (g.revoked_at IS NOT NULL OR g.expires_at<=$2) ORDER BY g.id DESC LIMIT 100`,
        [member.id, d.now],
      );
      const { rows: about } = await d.tx.query<{
        invited_by: string | null;
        inviter: string | null;
        sessions: number;
        work: string | null;
      }>(
        `SELECT u.invited_by,coalesce(i.display_name,i.name) AS inviter,
 (SELECT count(*)::int FROM platform.web_sessions w WHERE w.user_id=u.id AND w.ended_at IS NULL
  AND w.expires_at>now()) AS sessions,
 (SELECT j.state FROM platform.provider_jobs j WHERE j.subject_id=u.id AND j.kind='create'
  ORDER BY j.id DESC LIMIT 1) AS work
 FROM platform.users u LEFT JOIN platform.users i ON i.id=u.invited_by WHERE u.id=$1`,
        [member.id],
      );
      const { invited_by, inviter, sessions, work } = about[0]!;
      const { rows: factors } = await d.tx.query<Factor>(
        `SELECT ${factorColumns} FROM platform.authenticators WHERE user_id=$1 AND removed_at IS NULL
 ORDER BY added_at,id LIMIT 50`,
        [member.id],
      );
      return {
        ...wire(member),
        invited_by: invited_by ? colleagueOf(invited_by, inviter) : null,
        roles: (await held(d.tx, member.id, d.now)).map(wireGrant),
        former_roles: former.map((f) => ({
          role: f.role,
          granted_at: f.granted_at.toISOString(),
          ended_at: f.ended_at.toISOString(),
          ended_by: f.by ? colleagueOf(f.by, f.name) : null,
          reason: f.by ? f.revoke_reason : null,
        })),
        authenticators: factors.map(wireFactor),
        active_sessions: sessions,
        account:
          member.subject !== null
            ? ("ready" as const)
            : work === "failed"
              ? ("failed" as const)
              : ("being_prepared" as const),
      };
    });
  }
  invite(call: Call<typeof inviteStaff>) {
    const { reason: _, ...asked } = call.body;
    return this.governance.request(call, "staff.invite", {
      ...asked,
      email: asked.email.toLowerCase(),
      // The account exists from the approval on, and everything until then already names it.
      staff_id: external("stf", uuid()),
    });
  }
  grant(call: Call<typeof grantRole>) {
    const { reason: _, ...asked } = call.body;
    return this.governance.request(call, "staff.grant", { ...call.params, ...asked });
  }
  revoke(call: Call<typeof revokeRole>) {
    return this.governance.request(call, "staff.grant.revoke", call.params);
  }
  suspend(call: Call<typeof suspendStaff>) {
    return this.governance.request(call, "staff.suspend", call.params);
  }
  reinstate(call: Call<typeof reinstateStaff>) {
    return this.governance.request(call, "staff.reinstate", call.params);
  }
  endSessions(call: Call<typeof revokeStaffSessions>) {
    return this.governance.request(call, "staff.sessions.revoke", call.params);
  }
  resetAuthenticators(call: Call<typeof resetAuthenticators>) {
    return this.governance.request(call, "staff.authenticators.reset", call.params);
  }
  mine(call: Call<typeof listMyAuthenticators>) {
    return this.desk.own(call, async (d) => {
      const { rows } = await d.tx.query<Factor>(
        `SELECT ${factorColumns} FROM platform.authenticators WHERE user_id=$1 AND removed_at IS NULL
 ORDER BY added_at,id LIMIT 50`,
        [d.actor],
      );
      return { data: rows.map(wireFactor) };
    });
  }
  removeMine(call: Call<typeof removeMyAuthenticator>) {
    return this.governance.request(call, "authenticator.remove", call.params);
  }
}
