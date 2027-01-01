// Requests to agree to a step of the runtime. The process for decisions opens them. Here somebody who asked or
// can agree sees them, and says something about them. A vote is about exactly what the voter was shown.
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import {
  about,
  approvals,
  type Access,
  type Approval,
  type Scope,
  type Standing,
} from "../../authz/access";
import { authorize, fresh, matrix } from "../../authz/engine";
import type { Vault } from "../../common/crypto";
import { Problem, refuse, type Detail } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { contentsOf, documentOf } from "./request";
import type {
  agreeToStep,
  getStepApproval,
  listStepApprovals,
  refuseStep,
  withdrawApproval,
} from "./operations";
type Choice = "agree" | "refuse" | "withdraw";
interface Vote {
  readonly user_id: string;
  readonly choice: Choice;
  readonly reason: string | null;
  readonly voted_at: Date;
}
type Names = ReadonlyMap<string, string | null>;
// Why nothing can be said about it any more.
const over: Readonly<Record<Exclude<Standing, "open" | "agreed">, Detail>> = {
  refused: "already_decided",
  withdrawn: "already_decided",
  used: "already_decided",
  ended: "request_expired",
  run_ended: "request_over",
  outdated: "request_over",
};
const past: Readonly<Record<Choice, string>> = {
  agree: "approval.agreed",
  refuse: "approval.refused",
  withdraw: "approval.withdrawn",
};
const alive = (a: Approval) => a.status === "open" || a.status === "agreed";
const summary = (a: Approval, names: Names) => ({
  id: external("apr", a.id),
  status: a.status,
  action: a.action,
  project_id: a.project_id && external("prj", a.project_id),
  asked_by: a.asked_by.map((id) => person(id, names)),
  expires_at: documentOf(a)?.expires_at ?? null,
});
const person = (id: string, names: Names) => ({
  user_id: external("usr", id),
  name: names.get(id) ?? null,
});
async function namesOf(s: Scope, ids: readonly string[]): Promise<Names> {
  const { rows } = await s.tx.query<{ id: string; name: string | null }>(
    "SELECT id,coalesce(display_name,name) AS name FROM control.users WHERE id=ANY($1)",
    [ids],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}
export class Approvals {
  constructor(
    private readonly access: Access,
    // Opens what the process for decisions has sealed.
    private readonly vault: Vault,
  ) {}
  // Exactly the requests that getStepApproval would show, in the same words: whoever asked, and whoever has one of
  // the roles in the organization or in the project of the request.
  list(call: Call<typeof listStepApprovals>) {
    return this.access.run(call, async (s) => {
      let names: Names = new Map();
      const fetch = async (after: string | undefined, limit: number) => {
        const { rows } = await s.tx.query<Approval>(
          approvals +
            ` WHERE ($2=ANY(a.asked_by) OR EXISTS (SELECT 1 FROM control.role_grants g
  WHERE g.organization_id=$1 AND g.principal_id=$2 AND g.role=ANY(a.approver_role) AND g.revoked_at IS NULL
   AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
   AND (g.scope_type='organization' OR g.scope_type='project' AND g.scope_id=a.project_id)))
 AND ($3::uuid IS NULL OR a.id>$3) AND ($5::text IS NULL OR a.status=$5)
 AND ($5 IS NULL OR $5 NOT IN ('open','agreed') OR a.expires_at>statement_timestamp())
 ORDER BY a.id LIMIT $4`,
          [s.organization.id, s.actor, after, limit, call.query.status],
        );
        names = await namesOf(s, [...new Set(rows.flatMap((r) => r.asked_by))]);
        return rows;
      };
      return paginate(
        this.access.cfg,
        call,
        fetch,
        (a) => a.id,
        (a) => summary(a, names),
      );
    });
  }
  get(call: Call<typeof getStepApproval>) {
    return this.access.run(call, async (s) => {
      const a = s.approval;
      await s.audit("approval.read", "approval", call.params.approval_id, about(a));
      const { rows: votes } = await s.tx.query<Vote>(
        `SELECT user_id,choice,reason,voted_at FROM policy.votes WHERE approval_id=$1 AND tenant_id=$2
 ORDER BY voted_at,id`,
        [a.id, s.tenant],
      );
      const names = await namesOf(s, [...a.asked_by, ...votes.map((v) => v.user_id)]),
        document = documentOf(a),
        shown = alive(a) && document ? await this.contents(s) : undefined;
      const readable = shown !== undefined;
      return {
        ...summary(a, names),
        run_id: a.run_id,
        attempt_id: a.attempt_id,
        request_hash: a.hash,
        opened_at: document?.opened_at ?? null,
        terms: document
          ? {
              approver_role: [...document.approver_role],
              approver_count: document.approver_count,
              require_mfa_fresh: document.require_mfa_fresh,
            }
          : null,
        content_status: readable
          ? ("available" as const)
          : document && !alive(a)
            ? ("deleted" as const)
            : ("unreadable" as const),
        call: shown?.call ?? null,
        content: shown?.content ?? null,
        reasons: [...(shown?.reasons ?? [])],
        notes: [...(shown?.notes ?? [])],
        votes: votes.map((v) => ({
          by: person(v.user_id, names),
          choice: v.choice,
          reason: v.reason,
          voted_at: v.voted_at.toISOString(),
        })),
        you_can: this.possible(s, votes, readable),
      };
    });
  }
  agree(call: Call<typeof agreeToStep>) {
    return this.access.run(call, async (s) => {
      this.votable(s, call.body.request_hash);
      if (!documentOf(s.approval) || !(await this.contents(s)))
        throw refuse("resource.conflict", "content_unavailable");
      return this.vote(s, "agree");
    });
  }
  refuse(call: Call<typeof refuseStep>) {
    return this.access.run(call, (s) => {
      this.votable(s, call.body.request_hash);
      return this.vote(s, "refuse", call.body.reason);
    });
  }
  withdraw(call: Call<typeof withdrawApproval>) {
    return this.access.run(call, (s) => {
      this.votable(s, s.approval.hash);
      return this.vote(s, "withdraw");
    });
  }
  // A vote is about a request that is not over, and about what the voter was shown.
  private votable({ approval: a }: Scope, seen: string) {
    if (a.status !== "open" && a.status !== "agreed")
      throw refuse("resource.conflict", over[a.status]);
    if (seen !== a.hash) throw refuse("resource.conflict", "request_changed");
  }
  private async contents(s: Scope) {
    const { rows } = await s.tx.query<{ sealed: Buffer }>(
      "SELECT sealed FROM policy.shown WHERE approval_id=$1 AND tenant_id=$2",
      [s.approval.id, s.tenant],
    );
    return rows[0] && contentsOf(this.vault, s.approval, rows[0].sealed);
  }
  // The request, the organization and the caller's roles are held already (Access, "votes"). The table judges
  // once more by itself whether this vote counts.
  private async vote(s: Scope, choice: Choice, reason: string | null = null) {
    const { approval: a, call } = s,
      { session, sessionRef } = call.principal;
    if (!session || !sessionRef) throw new Problem("auth.unauthenticated");
    const mfa_fresh = fresh(s.facts);
    const { rowCount } = await s.tx
      .query(
        `INSERT INTO policy.votes (id,tenant_id,approval_id,request_hash,user_id,choice,reason,session_id,
 session_ref,mfa_fresh,decision_id,policy_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
 ON CONFLICT DO NOTHING`,
        [
          uuid(),
          s.tenant,
          a.id,
          a.hash,
          s.actor,
          choice,
          reason,
          session,
          sessionRef,
          mfa_fresh,
          internal("pdc", s.decisionId),
          s.decision.policy_version,
        ],
      )
      .catch((e: unknown) => {
        // Its time ran out since it was read.
        if ((e as { code?: string }).code === "AF007")
          throw refuse("resource.conflict", "request_expired");
        throw e;
      });
    if (!rowCount) throw refuse("resource.conflict", "already_voted");
    if (choice !== "agree")
      await s.tx.query("DELETE FROM policy.shown WHERE approval_id=$1 AND tenant_id=$2", [
        a.id,
        s.tenant,
      ]);
    const { rows } = await s.tx.query<Approval>(approvals + " WHERE a.id=$2", [
      s.organization.id,
      a.id,
    ]);
    const now = rows[0]!;
    await s.audit(past[choice], "approval", external("apr", a.id), {
      ...about(now),
      status: now.status,
      mfa_fresh,
    });
    // It is kept to answer the same request again, so it never contains what the approver was shown.
    return summary(now, await namesOf(s, now.asked_by));
  }
  private possible(s: Scope, votes: readonly Vote[], readable: boolean) {
    if (!alive(s.approval)) return [];
    const said = (c: Choice) => votes.some((v) => v.user_id === s.actor && v.choice === c);
    return (["agree", "refuse", "withdraw"] as const).filter((choice) => {
      if (said(choice) || (choice === "agree" && !readable)) return false;
      const { effect, reason_code } = authorize(matrix, "approval." + choice, s.facts);
      // Whoever only has to prove their second factor again is still shown the way.
      return effect === "allow" || reason_code === "mfa_required";
    });
  }
}
