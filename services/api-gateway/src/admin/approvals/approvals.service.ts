import type { PoolClient } from "pg";
import type { Call } from "../../api/http";
import type { Operation } from "../../api/operation";
import { paginate } from "../../api/paging";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { Denied, type Desk, type Duty, type Held } from "../authz/desk";
import { actions, allowed, apart, type Role } from "../authz/engine";
import { decidingRoles } from "../authz/operators";
import type { Change, Governance, Request, Review, Verdict } from "../governance";
import { last, start } from "../ports/customers";
import { colleagueOf, wireGrant } from "../staff/people";
import type {
  approve,
  cancel,
  completeReview,
  getApproval,
  listApprovals,
  listReviews,
  reject,
  reviewAccess,
} from "./operations";
interface Row extends Request {
  readonly target_label: string | null;
  readonly changes: Change[];
  readonly requested_role: Role;
  readonly requested_at: Date;
  readonly decided_by: string | null;
  readonly decided_role: Role | null;
  readonly decided_at: Date | null;
  readonly decision_reason: string | null;
  readonly closed_at: Date | null;
  readonly close_reason: string | null;
  readonly executed_at: Date | null;
  readonly requester: string | null;
  readonly decider: string | null;
  readonly subject: string | null;
}
const columns = `a.id,a.kind,a.action,a.class,a.mode,a.state,a.target_type,a.target,a.target_label,
 a.tenant_id,a.subject_id,a.changes,a.reason,a.requested_by,a.requested_role,a.requested_at,a.expires_at,
 a.cooling_off_until,a.decided_by,a.decided_role,a.decided_at,a.decision_reason,a.closed_at,
 a.close_reason,a.executed_at,coalesce(r.display_name,r.name) AS requester,
 coalesce(d.display_name,d.name) AS decider,coalesce(s.display_name,s.name) AS subject`;
const joined = `platform.approvals a JOIN platform.users r ON r.id=a.requested_by
 LEFT JOIN platform.users d ON d.id=a.decided_by LEFT JOIN platform.users s ON s.id=a.subject_id`;
interface ReviewRow {
  readonly id: string;
  readonly kind: Review | "recovery";
  readonly action: string;
  readonly audit_id: string;
  readonly approval_id: string | null;
  readonly target_type: string;
  readonly target: string;
  readonly tenant_id: string | null;
  readonly actor_id: string | null;
  readonly actor: string | null;
  readonly created_at: Date;
  readonly reviewed_by: string | null;
  readonly reviewer: string | null;
  readonly reviewed_at: Date | null;
  readonly result: "in_order" | "follow_up" | null;
  readonly note: string | null;
}
const reviewColumns = `v.id,v.kind,v.action,v.audit_id,v.approval_id,v.target_type,v.target,v.tenant_id,
 v.actor_id,coalesce(a.display_name,a.name) AS actor,v.created_at,v.reviewed_by,
 coalesce(b.display_name,b.name) AS reviewer,v.reviewed_at,v.result,v.note`;
const reviewed = `platform.reviews v LEFT JOIN platform.users a ON a.id=v.actor_id
 LEFT JOIN platform.users b ON b.id=v.reviewed_by`;
const iso = (at: Date | null) => at?.toISOString() ?? null;
// The requests that somebody may know of: all of them for whoever oversees the platform, otherwise
// their own and those that one of their roles decides about.
const insight = (d: Duty) => ({
  all: !!allowed("approval.read", d.roles, ["read"]),
  deciding: actions.filter((action) => decidingRoles(action).some((r) => d.roles.includes(r))),
});
// Open requests about one thing, as far as the caller may know of them.
export async function openAbout(d: Duty, target: string) {
  const { all, deciding } = insight(d);
  const { rows } = await d.tx.query<{ id: string }>(
    `SELECT id FROM platform.approvals WHERE target=$1 AND closed_at IS NULL
 AND ($2 OR requested_by=$3 OR action=ANY($4)) ORDER BY id LIMIT 100`,
    [target, all, d.actor, deciding],
  );
  return rows.map((r) => external("apr", r.id));
}
const soon = 14 * 86400000;
export class ApprovalsService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
  ) {}
  private wire(d: Duty, a: Row) {
    return {
      id: external("apr", a.id),
      kind: a.kind,
      title: this.governance.title(a.kind),
      action: a.action,
      class: a.class as "routine" | "A" | "B" | "C",
      mode: a.mode,
      state: a.state,
      target: { type: a.target_type, id: a.target, label: a.target_label },
      tenant_id: a.tenant_id && external("tnt", a.tenant_id),
      subject: a.subject_id ? colleagueOf(a.subject_id, a.subject) : null,
      changes: a.changes,
      reason: a.reason,
      requested_by: colleagueOf(a.requested_by, a.requester),
      requested_role: a.requested_role,
      requested_at: a.requested_at.toISOString(),
      expires_at: a.expires_at.toISOString(),
      held_until: iso(a.cooling_off_until),
      decided_by: a.decided_by ? colleagueOf(a.decided_by, a.decider) : null,
      decided_role: a.decided_role,
      decided_at: iso(a.decided_at),
      decision_reason: a.decision_reason,
      closed_at: iso(a.closed_at),
      close_reason: a.close_reason,
      executed_at: iso(a.executed_at),
      can: this.governance.can(d, a),
    };
  }
  private async find(tx: PoolClient, id: string) {
    const { rows } = await tx.query<Row>(`SELECT ${columns} FROM ${joined} WHERE a.id=$1`, [id]);
    return rows[0];
  }
  list(call: Call<typeof listApprovals>) {
    const { state, view = "all" } = call.query;
    return this.desk.run(call, (d) => {
      const { all, deciding } = insight(d);
      return paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<Row>(
              `SELECT ${columns} FROM ${joined} WHERE a.id<$1
 AND ($2 OR a.requested_by=$3 OR a.action=ANY($4)) AND ($5::text IS NULL OR a.state=$5)
 AND CASE $6 WHEN 'mine' THEN a.requested_by=$3
  WHEN 'to_decide' THEN a.state=ANY('{proposed,cooling_off}') AND a.expires_at>$7 AND a.action=ANY($4)
   AND a.requested_by<>$3 AND a.subject_id IS DISTINCT FROM $3 ELSE true END
 ORDER BY a.id DESC LIMIT $8`,
              [after ?? last, all, d.actor, deciding, state ?? null, view, d.now, limit],
            )
          ).rows,
        (a) => a.id,
        (a) => this.wire(d, a),
      );
    });
  }
  read(call: Call<typeof getApproval>) {
    return this.desk.run(call, async (d) => {
      const id = internal("apr", call.params.approval_id);
      const found = id && (await this.find(d.tx, id));
      if (!found || !this.governance.visible(d, found)) throw new Problem("resource.not_found");
      return this.wire(d, found);
    });
  }
  private settle<O extends Operation>(
    call: Call<O>,
    approval_id: string,
    verdict: Verdict,
    comment: string | undefined,
  ) {
    return this.desk.run(
      call,
      async (d) => {
        const id = internal("apr", approval_id);
        if (!id) throw new Problem("resource.not_found");
        const done = await this.governance.settle(d, id, verdict, comment ?? null);
        return done instanceof Denied ? done : this.wire(d, (await this.find(d.tx, done))!);
      },
      // An auditor has no say in requests and only takes back what they asked for.
      { wanted: verdict === "cancel" ? ["approve", "propose"] : ["approve"] },
    );
  }
  approve(call: Call<typeof approve>) {
    return this.settle(call, call.params.approval_id, "approve", call.body.comment);
  }
  reject(call: Call<typeof reject>) {
    return this.settle(call, call.params.approval_id, "reject", call.body.reason);
  }
  cancel(call: Call<typeof cancel>) {
    return this.settle(call, call.params.approval_id, "cancel", call.body.comment);
  }
  private wireReview(d: Duty, v: ReviewRow) {
    return {
      id: external("rvw", v.id),
      kind: v.kind,
      action: v.action,
      target: { type: v.target_type, id: v.target },
      tenant_id: v.tenant_id && external("tnt", v.tenant_id),
      audit_id: external("pae", v.audit_id),
      approval_id: v.approval_id && external("apr", v.approval_id),
      actor: v.actor_id ? colleagueOf(v.actor_id, v.actor) : null,
      created_at: v.created_at.toISOString(),
      reviewed_by: v.reviewed_by ? colleagueOf(v.reviewed_by, v.reviewer) : null,
      reviewed_at: iso(v.reviewed_at),
      result: v.result,
      note: v.note,
      can_complete:
        !v.reviewed_at &&
        v.actor_id !== d.actor &&
        !!allowed("review.complete", d.roles, ["change"]),
    };
  }
  reviews(call: Call<typeof listReviews>) {
    const { state = "open" } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<ReviewRow>(
              `SELECT ${reviewColumns} FROM ${reviewed} WHERE v.id<$1 AND (v.reviewed_at IS NULL)=$2
 ORDER BY v.id DESC LIMIT $3`,
              [after ?? last, state === "open", limit],
            )
          ).rows,
        (v) => v.id,
        (v) => this.wireReview(d, v),
      ),
    );
  }
  complete(call: Call<typeof completeReview>) {
    const { result, note } = call.body;
    return this.desk.run(
      call,
      async (d) => {
        const id = internal("rvw", call.params.review_id);
        const find = async () =>
          (
            await d.tx.query<ReviewRow>(`SELECT ${reviewColumns} FROM ${reviewed} WHERE v.id=$1`, [
              id,
            ])
          ).rows[0];
        const v = await find();
        if (!v) throw new Problem("resource.not_found");
        const target = { type: v.target_type, id: v.target, tenant: v.tenant_id };
        const authority = external("rvw", v.id);
        if (v.actor_id === d.actor)
          return d.refuse(target, refuse("policy.separation_of_duties", "own_action"), {
            authority,
            reason: note,
          });
        if (v.reviewed_at) throw refuse("resource.conflict", "already_done");
        await d.tx.query(
          "UPDATE platform.reviews SET reviewed_by=$2,reviewed_at=$3,result=$4,note=$5 WHERE id=$1",
          [v.id, d.actor, d.now, result, note],
        );
        await d.audit(target, {
          outcome: "allowed",
          authority,
          reason: note,
          details: { kind: v.kind, result, reviewed: external("pae", v.audit_id) },
        });
        return this.wireReview(d, (await find())!);
      },
      { wanted: ["change"] },
    );
  }
  access(call: Call<typeof reviewAccess>) {
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<
              Held & {
                user_id: string;
                name: string | null;
                status: "active" | "disabled";
                first_signed_in_at: Date | null;
                last_signed_in_at: Date | null;
                granted_by: string | null;
                grantor: string | null;
                approved_by: string | null;
                approver: string | null;
                reason: string;
                roles: string[];
              }
            >(
              `SELECT g.id,g.role,g.origin,g.granted_at,g.expires_at,g.reason,g.user_id,
 coalesce(u.display_name,u.name) AS name,u.status,u.first_signed_in_at,u.last_signed_in_at,g.granted_by,
 coalesce(b.display_name,b.name) AS grantor,g.approved_by,coalesce(a.display_name,a.name) AS approver,
 ARRAY(SELECT o.role FROM platform.role_grants o WHERE o.user_id=g.user_id AND o.revoked_at IS NULL
  AND (o.expires_at IS NULL OR o.expires_at>$2)) AS roles
 FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
 LEFT JOIN platform.users b ON b.id=g.granted_by LEFT JOIN platform.users a ON a.id=g.approved_by
 WHERE g.id>$1 AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>$2)
 ORDER BY g.id LIMIT $3`,
              [after ?? start, d.now, limit],
            )
          ).rows,
        (g) => g.id,
        (g) => ({
          grant: wireGrant(g),
          staff: colleagueOf(g.user_id, g.name),
          status: g.status === "active" ? ("active" as const) : ("suspended" as const),
          granted_by: g.granted_by ? colleagueOf(g.granted_by, g.grantor) : null,
          approved_by: g.approved_by ? colleagueOf(g.approved_by, g.approver) : null,
          reason: g.reason,
          last_signed_in_at: iso(g.last_signed_in_at),
          marks: (
            [
              ["exception", g.origin !== "api"],
              ["held_together", apart(g.roles, g.role as Role)],
              ["never_signed_in", !g.first_signed_in_at],
              ["suspended", g.status !== "active"],
              ["ends_soon", !!g.expires_at && g.expires_at.getTime() - d.now.getTime() < soon],
            ] as const
          ).flatMap(([mark, applies]) => (applies ? [mark] : [])),
        }),
      ),
    );
  }
}
