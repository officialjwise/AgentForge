// Requests to take a copy of evidence out. One person asks, another one decides, and the decision
// counts for exactly this request, this scope and a short time. Nothing here produces the copy:
// the evidence store does that, and cannot yet.
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Infer } from "../../api/schema";
import type { Access, Loader, Scope } from "../../authz/access";
import { matrix } from "../../authz/engine";
import { held, holders } from "../../authz/grants";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { limits } from "../../config/config";
import { exportable } from "./scopes";
import type {
  approveExport,
  cancelExport,
  exportStatus,
  getExport,
  listExports,
  rejectExport,
  requestExport,
} from "./operations";
interface Row {
  id: string;
  status: Infer<typeof exportStatus>;
  scope_revision: number;
  evidence_ids: string[] | null;
  redaction_profile: "standard";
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
// What the table cannot know by itself: whether the case has another scope since, and whether time
// is up. $2 is the number of the current scope.
const requests = `SELECT * FROM (SELECT e.id,CASE
  WHEN e.status IN ('rejected','cancelled') THEN e.status
  WHEN e.scope_revision<>$2 THEN 'superseded'
  WHEN e.expires_at<=now() THEN 'expired' ELSE e.status END AS status,
 e.scope_revision,e.evidence_ids,e.redaction_profile,e.reason,e.requested_by,
 coalesce(r.display_name,r.name) AS requester,e.requested_at,e.expires_at,e.decided_by,
 coalesce(d.display_name,d.name) AS decider,e.decided_at,e.decision_reason
 FROM control.evidence_export_requests e
 LEFT JOIN control.users r ON r.id=e.requested_by LEFT JOIN control.users d ON d.id=e.decided_by
 WHERE e.case_id=$1) x`;
async function find(s: Scope, id: string) {
  const { rows } = await s.tx.query<Row>(requests + " WHERE id=$3", [
    s.case.id,
    s.case.scope_revision,
    id,
  ]);
  return rows[0];
}
const person = (id: string, name: string | null) => ({ user_id: external("usr", id), name });
// Whoever could approve a request in this case now, if it were not their own.
const approvers = (s: Scope) =>
  holders(s.tx, matrix.actions["evidence.export.approve"]!.allow, {
    organization: s.organization.id,
    case: s.case.id,
  });
const wire = (r: Row, able: readonly string[]) => ({
  id: external("exp", r.id),
  status: r.status,
  scope_revision: r.scope_revision,
  evidence_ids: r.evidence_ids,
  redaction_profile: r.redaction_profile,
  reason: r.reason,
  requested_by: person(r.requested_by, r.requester),
  requested_at: r.requested_at.toISOString(),
  expires_at: r.expires_at.toISOString(),
  decided_by: r.decided_by === null ? null : person(r.decided_by, r.decider),
  decided_at: r.decided_at?.toISOString() ?? null,
  decision_reason: r.decision_reason,
  approver_available:
    r.status === "pending_approval" ? able.some((id) => id !== r.requested_by) : null,
  bundle_status: "unavailable" as const,
});
const view = async (s: Scope, id: string) => wire((await find(s, id))!, await approvers(s));
// Why a request can no longer be decided.
function standing({ status }: Row, ...allowed: Row["status"][]) {
  if (allowed.includes(status)) return;
  if (status === "superseded") throw refuse("resource.conflict", "scope_changed");
  if (status === "expired") throw refuse("resource.conflict", "request_expired");
  throw refuse("resource.conflict", "already_decided");
}
export class Exports {
  constructor(private readonly access: Access) {}
  request(call: Call<typeof requestExport>) {
    const { evidence_ids, redaction_profile = "standard", reason } = call.body;
    return this.access.run(call, async (s) => {
      exportable(s);
      if (s.case.status === "closed") throw refuse("resource.conflict", "case_closed");
      const id = uuid();
      const { rowCount } = await s.tx.query(
        `INSERT INTO control.evidence_export_requests (id,tenant_id,case_id,scope_revision,
 evidence_ids,redaction_profile,reason,requested_by,expires_at)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,now()+interval '7 days'
 WHERE (SELECT count(*) FROM control.evidence_export_requests WHERE case_id=$3
  AND status='pending_approval' AND scope_revision=$4 AND expires_at>now())<$9`,
        [
          id,
          s.tenant,
          s.case.id,
          s.case.scope_revision,
          evidence_ids ? [...evidence_ids].sort() : null,
          redaction_profile,
          reason,
          s.actor,
          limits.pendingExports,
        ],
      );
      if (!rowCount) throw new Problem("quota.exceeded");
      const export_id = external("exp", id),
        { case_id } = call.params;
      await s.audit("evidence.export_requested", "case", case_id, {
        export_id,
        scope_revision: s.case.scope_revision,
      });
      await s.emit("evidence.export.requested", case_id, {
        organization_id: external("org", s.organization.id),
        case_id,
        export_id,
        requested_by: external("usr", s.actor),
      });
      return view(s, id);
    });
  }
  list(call: Call<typeof listExports>) {
    return this.access.run(call, async (s) => {
      const able = await approvers(s);
      return paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row>(
              requests +
                ` WHERE ($3::uuid IS NULL OR id>$3) AND ($5::text IS NULL OR status=$5)
 ORDER BY id LIMIT $4`,
              [s.case.id, s.case.scope_revision, after, limit, call.query.status],
            )
          ).rows,
        (r) => r.id,
        (r) => wire(r, able),
      );
    });
  }
  get(call: Call<typeof getExport>) {
    const id = internal("exp", call.params.export_id);
    return this.access.run(call, async (s) => {
      const row = id && (await find(s, id));
      if (!row) throw new Problem("resource.not_found");
      return wire(row, await approvers(s));
    });
  }
  approve(call: Call<typeof approveExport>) {
    const id = internal("exp", call.params.export_id);
    return this.access.run(
      call,
      async (s) => {
        exportable(s);
        const row = await this.locked(s, id!);
        standing(row, "pending_approval");
        // An approval must not reach somebody who has left the case in the meantime.
        const asker = await held(s.tx, {
          scope_type: "case",
          scope_id: s.case.id,
          principal: row.requested_by,
        });
        if (asker?.role !== "case_lead" && asker?.role !== "case_investigator")
          throw refuse("resource.conflict", "requester_left");
        const approval = uuid();
        await this.decide(s, id!, "approved", null, approval);
        const { case_id, export_id } = call.params,
          requested_by = external("usr", row.requested_by);
        await s.audit("evidence.export_approved", "case", case_id, {
          export_id,
          requested_by,
          approval_id: external("apr", approval),
          scope_revision: row.scope_revision,
        });
        await s.emit("evidence.export.approved", case_id, {
          organization_id: external("org", s.organization.id),
          case_id,
          export_id,
          requested_by,
          approved_by: external("usr", s.actor),
        });
        return view(s, id!);
      },
      this.asked(id),
    );
  }
  reject(call: Call<typeof rejectExport>) {
    const id = internal("exp", call.params.export_id);
    return this.access.run(
      call,
      async (s) => {
        standing(await this.locked(s, id!), "pending_approval");
        await this.decide(s, id!, "rejected", call.body.reason, null);
        await s.audit("evidence.export_rejected", "case", call.params.case_id, {
          export_id: call.params.export_id,
        });
        return view(s, id!);
      },
      this.asked(id),
    );
  }
  cancel(call: Call<typeof cancelExport>) {
    const id = internal("exp", call.params.export_id);
    return this.access.run(
      call,
      async (s) => {
        const row = await this.locked(s, id!);
        if (row.requested_by !== s.actor) throw new Problem("auth.forbidden");
        standing(row, "pending_approval", "approved");
        await this.decide(s, id!, "cancelled", null, null);
        await s.audit("evidence.export_cancelled", "case", call.params.case_id, {
          export_id: call.params.export_id,
          from: row.status,
        });
        return view(s, id!);
      },
      this.asked(id),
    );
  }
  // Takes back every open request in the organization. Whoever works on a case later asks again.
  async withdrawAll(s: Scope) {
    const { rowCount } = await s.tx.query(
      `UPDATE control.evidence_export_requests SET status='cancelled',decided_by=$2,decided_at=now(),
 decision_id=$3,policy_version=$4 WHERE status='pending_approval' AND expires_at>now()
  AND case_id IN (SELECT id FROM control.cases WHERE organization_id=$1)`,
      [s.organization.id, s.actor, s.decisionId, s.decision.policy_version],
    );
    return rowCount ?? 0;
  }
  // One decision at a time. Whoever comes second sees what the first one decided. The case is held
  // as well, so its scope cannot change underneath a decision.
  private async locked(s: Scope, id: string) {
    const { rows } = await s.tx.query<{ scope_revision: number }>(
      "SELECT scope_revision FROM control.cases WHERE id=$1 FOR UPDATE",
      [s.case.id],
    );
    s.case = { ...s.case, ...rows[0]! };
    return (await find(s, id))!;
  }
  private async decide(
    s: Scope,
    id: string,
    status: "approved" | "rejected" | "cancelled",
    reason: string | null,
    approval: string | null,
  ) {
    await s.tx.query(
      `UPDATE control.evidence_export_requests SET status=$2,decided_by=$3,decided_at=now(),
 decision_reason=$4,approval_id=$5,decision_id=$6,policy_version=$7,
 expires_at=CASE WHEN $2='approved' THEN now()+interval '24 hours' ELSE expires_at END WHERE id=$1`,
      [id, status, s.actor, reason, approval, s.decisionId, s.decision.policy_version],
    );
  }
  private asked(id: string | undefined): Loader {
    return async (s) => {
      const row = id && (await find(s, id));
      return row ? { requested_by: row.requested_by } : undefined;
    };
  }
}
