// Cases that reach back into the time when an organization was one person's workspace. They are closed
// to everybody, owners and that person included. One of them opens when that person asks for it, or an
// owner once that person is gone, and somebody else agrees. It opens with the scope it has and for the
// lead who was named, and is an ordinary case from then on.
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Infer } from "../../api/schema";
import type { Access, Loader, Scope } from "../../authz/access";
import { matrix } from "../../authz/engine";
import { assign, holders, memberRole } from "../../authz/grants";
import { invalidField, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import type {
  approveCaseHandover,
  caseHandover,
  listHistoricalCases,
  rejectCaseHandover,
  requestCaseHandover,
  requestCaseRecovery,
} from "./operations";
import { newestScopes, wireScope, type ScopeRow } from "./scopes";
interface Handover {
  id: string;
  status: Infer<typeof caseHandover>["status"];
  recovery: boolean;
  lead_id: string;
  lead: string | null;
  reason: string;
  requested_by: string;
  requester: string | null;
  requested_at: Date;
  expires_at: Date;
  decided_by: string | null;
  decider: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
}
type Listed = Omit<Handover, "id"> & {
  id: string | null;
  case_id: string;
  title: string;
  created_at: Date;
};
const columns = `h.id,CASE WHEN h.status='pending' AND h.expires_at<=now() THEN 'expired'
  ELSE h.status END AS status,h.recovery,h.lead_id,coalesce(l.display_name,l.name) AS lead,h.reason,
 h.requested_by,coalesce(r.display_name,r.name) AS requester,h.requested_at,h.expires_at,
 h.decided_by,coalesce(d.display_name,d.name) AS decider,h.decided_at,h.decision_reason`;
const people = ` LEFT JOIN control.users l ON l.id=h.lead_id LEFT JOIN control.users r ON r.id=h.requested_by
 LEFT JOIN control.users d ON d.id=h.decided_by`;
async function find(s: Scope, id: string) {
  const { rows } = await s.tx.query<Handover>(
    "SELECT " +
      columns +
      " FROM control.case_handovers h" +
      people +
      " WHERE h.case_id=$1 AND h.id=$2",
    [s.case.id, id],
  );
  return rows[0];
}
// Whoever could decide about a handover now, if it did not concern them.
const deciders = (s: Scope) =>
  holders(s.tx, matrix.actions["case.handover.decide"]!.allow, { organization: s.organization.id });
const person = (id: string, name: string | null) => ({ user_id: external("usr", id), name });
const wire = (h: Handover, able: readonly string[]) => ({
  id: external("hov", h.id),
  status: h.status,
  recovery: h.recovery,
  lead: person(h.lead_id, h.lead),
  reason: h.reason,
  requested_by: person(h.requested_by, h.requester),
  requested_at: h.requested_at.toISOString(),
  expires_at: h.expires_at.toISOString(),
  decided_by: h.decided_by === null ? null : person(h.decided_by, h.decider),
  decided_at: h.decided_at?.toISOString() ?? null,
  decision_reason: h.decision_reason,
  approver_available:
    h.status === "pending" ? able.some((id) => id !== h.requested_by && id !== h.lead_id) : null,
});
const view = async (s: Scope, id: string) => wire((await find(s, id))!, await deciders(s));
export class Handovers {
  constructor(private readonly access: Access) {}
  list(call: Call<typeof listHistoricalCases>) {
    return this.access.run(call, async (s) => {
      const able = await deciders(s);
      const former = s.organization.personal_owner === s.actor,
        decides = s.roles.includes("security_admin");
      let scopes = new Map<string, ScopeRow>();
      return paginate(
        this.access.cfg,
        call,
        async (after, limit) => {
          const { rows } = await s.tx.query<Listed>(
            "SELECT c.id AS case_id,c.title,c.created_at," +
              columns +
              ` FROM control.cases c LEFT JOIN LATERAL (SELECT * FROM control.case_handovers x
  WHERE x.case_id=c.id ORDER BY x.id DESC LIMIT 1) h ON true` +
              people +
              ` WHERE c.organization_id=$1 AND ($2::uuid IS NULL OR c.id>$2) AND control.sealed(c.id)
 ORDER BY c.id LIMIT $3`,
            [s.organization.id, after, limit],
          );
          scopes = await newestScopes(
            s,
            rows.map((r) => r.case_id),
          );
          return rows;
        },
        (r) => r.case_id,
        (r) => {
          // What the case is about is shown to those who need it to ask or to decide.
          const told =
            former || (r.status === "pending" && (decides || r.requested_by === s.actor));
          return {
            id: external("case", r.case_id),
            created_at: r.created_at.toISOString(),
            title: told ? r.title : null,
            scope: told ? wireScope(scopes.get(r.case_id)!) : null,
            handover: r.id === null ? null : wire({ ...r, id: r.id }, able),
          };
        },
      );
    });
  }
  request(call: Call<typeof requestCaseHandover>) {
    return this.ask(call, false);
  }
  recover(call: Call<typeof requestCaseRecovery>) {
    return this.ask(call, true);
  }
  private ask(
    call: Call<typeof requestCaseHandover> | Call<typeof requestCaseRecovery>,
    recovery: boolean,
  ) {
    const { lead_id, reason } = call.body,
      lead = internal("usr", lead_id);
    return this.access.run(call as Call<typeof requestCaseHandover>, async (s) => {
      if (!(await this.hold(s))) throw refuse("resource.conflict", "already_decided");
      if (!lead || !(await memberRole(s.tx, s.organization.id, lead)))
        throw invalidField("/lead_id");
      const { rowCount: replaced } = await this.close(s, "replaced", null);
      const id = uuid();
      await s.tx.query(
        `INSERT INTO control.case_handovers (id,tenant_id,case_id,recovery,lead_id,reason,requested_by)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, s.tenant, s.case.id, recovery, lead, reason, s.actor],
      );
      const handover_id = external("hov", id),
        { case_id } = call.params;
      await s.audit("case.handover_requested", "case", case_id, {
        handover_id,
        recovery,
        lead_id,
        scope_revision: s.case.scope_revision,
        replaced: !!replaced,
      });
      await s.emit("case.handover.requested", case_id, {
        organization_id: external("org", s.organization.id),
        case_id,
        handover_id,
        recovery,
        lead_id,
        requested_by: external("usr", s.actor),
      });
      return view(s, id);
    });
  }
  approve(call: Call<typeof approveCaseHandover>) {
    const id = internal("hov", call.params.handover_id);
    return this.access.run(
      call,
      async (s) => {
        const h = await this.open(s, id!);
        await this.entitled(s, h);
        await this.close(s, "approved", null);
        const { case_id, handover_id } = call.params,
          organization_id = external("org", s.organization.id),
          lead_id = external("usr", h.lead_id),
          requested_by = external("usr", h.requested_by),
          me = external("usr", s.actor),
          role = "case_lead";
        // The database takes nobody into the case before the line above.
        await assign(
          s.tx,
          {
            scope_type: "case",
            scope_id: s.case.id,
            principal: h.lead_id,
            tenant: s.tenant,
            organization: s.organization.id,
          },
          role,
          s.actor,
        );
        await s.audit("case.handover_approved", "case", case_id, {
          handover_id,
          recovery: h.recovery,
          requested_by,
          lead_id,
          scope_revision: s.case.scope_revision,
        });
        await s.emit("case.handover.approved", case_id, {
          organization_id,
          case_id,
          handover_id,
          recovery: h.recovery,
          lead_id,
          requested_by,
          approved_by: me,
        });
        await s.emit("role.granted", organization_id, {
          organization_id,
          user_id: lead_id,
          role,
          scope_type: "case",
          scope_id: case_id,
          granted_by: me,
        });
        await s.emit("case.member.added", case_id, {
          organization_id,
          case_id,
          user_id: lead_id,
          role,
          added_by: me,
        });
        return view(s, id!);
      },
      this.about(id),
    );
  }
  reject(call: Call<typeof rejectCaseHandover>) {
    const id = internal("hov", call.params.handover_id);
    return this.access.run(
      call,
      async (s) => {
        const h = await this.open(s, id!);
        await this.close(s, "rejected", call.body.reason);
        await s.audit("case.handover_rejected", "case", call.params.case_id, {
          handover_id: call.params.handover_id,
          requested_by: external("usr", h.requested_by),
        });
        return view(s, id!);
      },
      this.about(id),
    );
  }
  // One request or decision about a case at a time. Tells whether the case is still closed.
  private async hold(s: Scope) {
    await s.tx.query("SELECT 1 FROM control.cases WHERE id=$1 FOR UPDATE", [s.case.id]);
    const { rows } = await s.tx.query<{ sealed: boolean }>("SELECT control.sealed($1) AS sealed", [
      s.case.id,
    ]);
    return rows[0]!.sealed;
  }
  private async open(s: Scope, id: string) {
    await this.hold(s);
    const h = (await find(s, id))!;
    if (h.status === "expired") throw refuse("resource.conflict", "request_expired");
    if (h.status !== "pending") throw refuse("resource.conflict", "already_decided");
    return h;
  }
  // Up to a week has passed since somebody asked. What let them ask has to be true still.
  private async entitled(s: Scope, h: Handover) {
    const role = (user: string) => memberRole(s.tx, s.organization.id, user);
    const asker = await role(h.requested_by);
    if (h.recovery ? asker !== "org_owner" : !asker)
      throw refuse("resource.conflict", "requester_left");
    if (h.recovery && (await role(s.organization.personal_owner!)))
      throw refuse("resource.conflict", "personal_owner_present");
    if (!(await role(h.lead_id))) throw refuse("resource.conflict", "lead_left");
  }
  private close(s: Scope, status: "approved" | "rejected" | "replaced", reason: string | null) {
    return s.tx.query(
      `UPDATE control.case_handovers SET status=$2,decided_by=$3,decided_at=now(),decision_reason=$4,
 decision_id=$5,policy_version=$6 WHERE case_id=$1 AND status='pending'`,
      [s.case.id, status, s.actor, reason, s.decisionId, s.decision.policy_version],
    );
  }
  // Neither the person who asked nor the one who would lead the case can decide.
  private about(id: string | undefined): Loader {
    return async (s) => {
      const h = id && (await find(s, id));
      return h
        ? {
            requested_by: h.requested_by,
            target: { principal_id: h.lead_id, roles: ["case_lead"] },
          }
        : undefined;
    };
  }
}
