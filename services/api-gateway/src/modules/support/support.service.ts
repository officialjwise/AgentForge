// An organization decides what the platform's support may read. The decision belongs to its owners and
// security administrators alone: the administration has no way to make it in their place.
import { paginate } from "../../api/paging";
import type { Call } from "../../api/http";
import type { Access, Loader, Scope } from "../../authz/access";
import { refuse, Problem } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { scopeText, standing, type Resource, type Term } from "../../common/support";
import type { Mailer } from "../../mail/queue";
import type {
  declineSupportAccess,
  grantSupportAccess,
  listOrganizationSupportAccess,
  revokeSupportAccess,
} from "./operations";
interface Row extends Term<"requested" | "active" | "declined" | "withdrawn" | "ended"> {
  id: string;
  kind: "consent" | "emergency";
  project_id: string | null;
  project: string | null;
  resource: Resource | null;
  staff_name: string;
  purpose: string;
  minutes: number;
  requested_at: Date;
  decided_by: string | null;
  decider: string | null;
  decided_at: Date | null;
  ended_at: Date | null;
  ended_by: "customer" | "staff" | "platform" | null;
  now: Date;
}
const columns = `g.id,g.kind,g.state,g.project_id,p.name AS project,g.resource,g.staff_name,g.purpose,g.minutes,
 g.requested_at,g.lapses_at,g.decided_by,coalesce(u.display_name,u.name) AS decider,g.decided_at,
 g.expires_at,g.ended_at,g.ended_by,now() AS now
 FROM control.support_grants g LEFT JOIN control.projects p ON p.id=g.project_id
 LEFT JOIN control.users u ON u.id=g.decided_by WHERE g.organization_id=$1`;
// Before the first key of a list with the newest first.
const last = "ffffffff-ffff-ffff-ffff-ffffffffffff";
const iso = (d: Date | null) => d?.toISOString() ?? null;
function view(r: Row, decides: boolean) {
  const state = standing(r, r.now);
  const open = decides && r.kind === "consent";
  return {
    id: external("sup", r.id),
    kind: r.kind,
    state,
    project: r.project_id ? { id: external("prj", r.project_id), name: r.project ?? "" } : null,
    resource: r.resource,
    requested_by: r.staff_name,
    purpose: r.purpose,
    minutes: r.minutes,
    requested_at: r.requested_at.toISOString(),
    lapses_at: r.lapses_at.toISOString(),
    decided_by: r.decided_by ? { user_id: external("usr", r.decided_by), name: r.decider } : null,
    decided_at: iso(r.decided_at),
    expires_at: iso(r.expires_at),
    ended_at: iso(r.ended_at),
    ended_by: r.ended_by,
    can: !open
      ? []
      : state === "requested"
        ? (["grant", "decline"] as const).slice()
        : state === "active"
          ? (["revoke"] as const).slice()
          : [],
  };
}
async function one(s: Scope, id: string) {
  const { rows } = await s.tx.query<Row>("SELECT " + columns + " AND g.id=$2", [
    s.organization.id,
    id,
  ]);
  return rows[0];
}
const decides = (s: Scope) => s.permissions().includes("support_access.decide");
export class SupportAccess {
  constructor(
    private readonly access: Access,
    private readonly mail: Mailer,
  ) {}
  list(call: Call<typeof listOrganizationSupportAccess>) {
    const { state = null } = call.query;
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (before, limit) =>
          (
            await s.tx.query<Row>(
              "SELECT " +
                columns +
                ` AND g.id<$2 AND ($3::text IS NULL OR g.state=$3) ORDER BY g.id DESC LIMIT $4`,
              [s.organization.id, before ?? last, state, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => view(r, decides(s)),
      ),
    );
  }
  private exists(wire: string): Loader {
    const id = internal("sup", wire);
    return async (s) => (id && (await one(s, id)) ? {} : undefined);
  }
  // The new state is written only if the old one still holds, so two people who decide at the same
  // moment cannot both be right.
  grant(call: Call<typeof grantSupportAccess>) {
    const id = internal("sup", call.params.grant_id)!;
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.support_grants SET state='active',decided_by=$3,decided_at=now(),
 expires_at=now()+minutes*interval '1 minute',revision=revision+1
 WHERE organization_id=$1 AND id=$2 AND state='requested' AND lapses_at>now()`,
          [s.organization.id, id, s.actor],
        );
        const now = await this.after(s, id, rowCount);
        await s.audit("support_access.granted", "support_access", call.params.grant_id, {
          minutes: now.minutes,
          scope: now.project?.id ?? "organization",
          expires_at: now.expires_at,
        });
        await this.tell(s, id, "started", now.expires_at!);
        return now;
      },
      this.exists(call.params.grant_id),
    );
  }
  decline(call: Call<typeof declineSupportAccess>) {
    const id = internal("sup", call.params.grant_id)!;
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.support_grants SET state='declined',decided_by=$3,decided_at=now(),
 revision=revision+1 WHERE organization_id=$1 AND id=$2 AND state='requested' AND lapses_at>now()`,
          [s.organization.id, id, s.actor],
        );
        const now = await this.after(s, id, rowCount);
        await s.audit("support_access.declined", "support_access", call.params.grant_id);
        return now;
      },
      this.exists(call.params.grant_id),
    );
  }
  revoke(call: Call<typeof revokeSupportAccess>) {
    const id = internal("sup", call.params.grant_id)!;
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.support_grants SET state='ended',ended_at=now(),ended_by='customer',
 revision=revision+1 WHERE organization_id=$1 AND id=$2 AND state='active' AND kind='consent'
 AND expires_at>now()`,
          [s.organization.id, id],
        );
        if (!rowCount) throw new Problem("resource.conflict");
        const now = view((await one(s, id))!, true);
        await s.audit("support_access.revoked", "support_access", call.params.grant_id);
        await this.tell(s, id, "ended", now.ended_at!);
        return now;
      },
      this.exists(call.params.grant_id),
    );
  }
  private async after(s: Scope, id: string, written: number | null) {
    const r = (await one(s, id))!;
    if (!written)
      throw refuse(
        "resource.conflict",
        standing(r, r.now) === "lapsed" ? "request_expired" : "already_decided",
      );
    return view(r, true);
  }
  // Everybody who answers for the organization hears of it, also from each other.
  private async tell(s: Scope, id: string, phase: "started" | "ended", ends_at: string) {
    const r = (await one(s, id))!;
    const { rows } = await s.tx.query<{ id: string }>(
      `SELECT DISTINCT principal_id AS id FROM control.role_grants WHERE organization_id=$1
 AND scope_type='organization' AND role=ANY('{org_owner,security_admin}') AND revoked_at IS NULL
 AND (valid_until IS NULL OR valid_until>now()) ORDER BY principal_id LIMIT 50`,
      [s.organization.id],
    );
    for (const { id: person } of rows)
      await this.mail.notify(s.tx, person, {
        template: "access.privileged",
        tenant: s.tenant,
        event: phase === "started" ? id : id + ":ended",
        values: {
          organization: s.organization.name,
          phase,
          scope: scopeText(r.project_id),
          starts_at: r.decided_at!.toISOString(),
          ends_at,
          reference: external("sup", id),
        },
      });
  }
}
