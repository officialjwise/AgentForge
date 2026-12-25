// How a change of the platform is decided. Every kind of change has a handler that says what it is
// about, what would change and how it is done. This file knows who has to agree. It does the change at
// once, keeps it as a request or refuses it, and writes down which of the three happened.
import type { PoolClient } from "pg";
import type { Call } from "../api/http";
import type { Operation } from "../api/operation";
import { context, type Context } from "../common/correlation/context";
import { canonical, sha256 } from "../common/crypto";
import { Problem, refuse, type Detail } from "../common/errors/problem";
import { external, uuid } from "../common/ids";
import { scoped } from "../db/transaction";
import { append, type Fact, type Outcome } from "./audit";
import { Denied, governing, held, type Desk, type Duty, type Target } from "./authz/desk";
import { allowed, decide, version, type Action, type Verb } from "./authz/engine";
import { deciders, decidingRoles, endAlone, endedActions } from "./authz/operators";
import type { Decisions } from "./decisions";
import type { Messages } from "./mail";
import type { settled } from "./schemas";
import { setting } from "./settings";
import { record, type TrailRecord } from "./trails";
export interface Change {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
}
export interface Plan {
  readonly target: Target & { readonly label?: string | null };
  // Whatever the decision rests on. When it differs later, the decision is worth nothing.
  readonly state: unknown;
  readonly changes?: readonly Change[];
  // Where the action depends on the target.
  readonly action?: Action;
  // The member of staff who would gain something by it.
  readonly subject?: string;
}
// A rule that the change would break, whoever agrees to it.
export class Against {
  constructor(
    readonly target: Target,
    readonly problem: Problem,
    readonly action?: Action,
  ) {}
}
export interface Work {
  readonly tx: PoolClient;
  readonly now: Date;
  readonly ctx: Context;
  // The audit entry that will describe this. What is written before it can already name it.
  readonly audit: string;
  readonly reason: string;
  readonly requester: string;
  // Somebody else, or the same person in single-operator mode. Nobody where no approval is needed.
  readonly approver: string | undefined;
  readonly approval: string | undefined;
  // Runs once everything is committed.
  readonly after: (() => void | Promise<void>)[];
}
export type Review =
  "protective_action" | "single_operator" | "emergency_access" | "legal_delay" | "exception";
export interface Applied {
  readonly details?: Readonly<Record<string, unknown>>;
  // What the organizations and people whom it concerns find in their own trail.
  readonly records?: readonly TrailRecord[];
  readonly reviews?: readonly Review[];
  readonly evidence?: "grant" | "emergency_access";
  // The identity provider still has work to do. The relay process says when that is done.
  readonly unfinished?: boolean;
}
export interface Handler<P extends object = object> {
  readonly kind: string;
  // In words, for the list of requests and for emails.
  readonly title: string;
  readonly action: Action;
  // What the server adds to the parameters by itself, such as the ID of something that exists once the
  // request is approved. Two requests that differ in nothing else ask for the same.
  readonly adds?: readonly string[];
  // It is for the person who asks and nobody else, so two people never ask for the same.
  readonly personal?: true;
  // Looks at the target and changes nothing. It runs again before a request is carried out.
  prepare(w: Work, p: P): Promise<Plan | Against>;
  apply(w: Work, p: P, plan: Plan): Promise<Applied>;
}
// What a request for a change was answered with.
export interface Settled {
  outcome: "executed" | "proposed" | "held";
  target: { type: string; id: string };
  approval_id: string | null;
  audit_id: string;
  review_id: string | null;
  held_until: string | null;
}
export type State =
  | "proposed"
  | "cooling_off"
  | "approved"
  | "executed"
  | "cancelled"
  | "rejected"
  | "expired"
  | "refused_no_independent_approver";
export interface Request {
  readonly id: string;
  readonly kind: string;
  readonly action: Action;
  readonly class: string;
  readonly mode: "dual" | "single_operator";
  readonly state: State;
  readonly parameters: object;
  readonly parameters_digest: Buffer;
  readonly target_type: string;
  readonly target: string;
  readonly target_state: string;
  readonly tenant_id: string | null;
  readonly subject_id: string | null;
  readonly reason: string;
  readonly requested_by: string;
  readonly expires_at: Date;
  readonly cooling_off_until: Date | null;
}
export const requestColumns = `id,kind,action,class,mode,state,parameters,parameters_digest,target_type,
 target,target_state,tenant_id,subject_id,reason,requested_by,expires_at,cooling_off_until`;
export type Verdict = "approve" | "reject" | "cancel";
// Whoever may only look at something asks for nothing, so a request is never let in by that.
type Doing = Exclude<Verb, "read">;
const doing: readonly Doing[] = ["change", "execute", "propose"];
const digestOf = (value: unknown) => "sha256:" + sha256(canonical(value)).toString("hex");
const minute = 60000;
const hour = 60 * minute;
// Who acted, for an entry that no request of a member of staff stands behind.
const timer = { actor_type: "system", actor_id: "approval-timer" } as const;
type Actor = Pick<Fact, "actor_type" | "actor_id"> & Partial<Fact>;
export class Governance {
  private readonly handlers: ReadonlyMap<string, Handler>;
  constructor(
    private readonly desk: Desk,
    private readonly messages: Messages,
    private readonly decisions: Decisions,
    handlers: readonly Handler<never>[],
  ) {
    this.handlers = new Map(handlers.map((h) => [h.kind, h as unknown as Handler]));
    if (this.handlers.size !== handlers.length) throw Error("Two handlers of one kind");
  }
  title(kind: string) {
    return this.handlers.get(kind)?.title ?? kind;
  }
  // A request for a change, from the address to the answer.
  request<O extends Operation & { readonly response: typeof settled }>(
    call: Call<O>,
    kind: string,
    parameters: object,
    wanted: readonly Doing[] = doing,
  ) {
    const { reason } = (call.body ?? {}) as { reason?: string };
    return this.desk.run(
      call,
      (d) =>
        this.start(d, kind, parameters, reason ?? "Asked for by the person themselves", wanted),
      { wanted },
    );
  }
  // The same inside Desk.run, which has let the person in and holds the lock that keeps other changes
  // waiting.
  async start(
    d: Duty,
    kind: string,
    parameters: object,
    reason: string,
    wanted: readonly Doing[] = doing,
  ): Promise<Settled | Denied> {
    const handler = this.handlers.get(kind)!;
    const work: Work = {
      tx: d.tx,
      now: d.now,
      ctx: d.call.ctx,
      audit: uuid(),
      reason,
      requester: d.actor,
      approver: undefined,
      approval: undefined,
      after: d.after,
    };
    const plan = await handler.prepare(work, parameters);
    const { target, action = handler.action } = plan;
    d.action = action;
    d.decision = decide(action, wanted, d.asked);
    const refusal = this.desk.refusal(d.decision, d.asked.window);
    if (refusal) return d.refuse(target, refusal, { code: d.decision.reason, reason });
    if (plan instanceof Against) return d.refuse(target, plan.problem, { reason });
    if (plan.subject === d.actor)
      return d.refuse(target, refuse("policy.self_elevation", "self_grant"), { reason });
    const answer = (outcome: Settled["outcome"], more: Partial<Settled> = {}): Settled => ({
      outcome,
      target: { type: target.type, id: target.id },
      approval_id: null,
      audit_id: external("pae", work.audit),
      review_id: null,
      held_until: null,
      ...more,
    });
    if (d.decision.verb !== "propose") {
      const { reviews } = await this.carryOut(work, handler, parameters, plan, {
        ...d.who(),
        action,
        // Whoever gives up something of their own protects nobody from anybody. It has no class, and
        // nobody has to look at it afterwards.
        class: d.decision.verb === "own" ? null : d.decision.class,
        role: d.decision.role ?? null,
        outcome: "allowed",
      });
      d.written++;
      return answer("executed", { review_id: reviews[0] ? external("rvw", reviews[0]) : null });
    }
    // A change that waits for a decision, or for the identity provider. Once the work there was given up,
    // nothing waits any more, and the same can be decided again.
    const digest = sha256(canonical(parameters));
    const { rows: same } = await d.tx.query(
      `SELECT 1 FROM platform.approvals a WHERE a.closed_at IS NULL
 AND a.state=ANY('{proposed,cooling_off,approved}') AND a.kind=$1
 AND a.parameters-$2::text[]=$3::jsonb-$2::text[] AND ($4::uuid IS NULL OR a.requested_by=$4)
 AND NOT EXISTS (SELECT 1 FROM platform.provider_jobs j WHERE j.approval_id=a.id AND j.state='failed'
  OFFSET 0) LIMIT 1`,
      [kind, handler.adds ?? [], parameters, handler.personal ? d.actor : null],
    );
    if (same.length) throw refuse("resource.conflict", "already_requested");
    const of = d.decision.class;
    if (of === "B") await endAlone(d.tx, d.now, d.call.ctx.request_id);
    const others = await deciders(d.tx, action, [d.actor, plan.subject], d.now);
    const why = others.length ? undefined : await this.notAlone(d, action, of);
    const id = uuid();
    // Nobody else can decide, so it waits. For how long is written down before it counts.
    const minutes =
      others.length || why
        ? undefined
        : await this.decisions.rely(d.tx, "cooling_off", d.now, d.call.ctx.request_id);
    const held_until = minutes === undefined ? null : new Date(d.now.getTime() + minutes * minute);
    const waits = (await setting(d.tx, "approval.expiry")) * hour;
    const expires = new Date((held_until ?? d.now).getTime() + waits);
    await d.tx.query(
      `INSERT INTO platform.approvals (id,kind,action,class,mode,state,parameters,parameters_digest,changes,
 target_type,target,target_label,target_state,tenant_id,subject_id,reason,requested_by,requested_role,
 requested_at,expires_at,cooling_off_until,closed_at,close_reason,correlation_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
      [
        id,
        kind,
        action,
        of,
        held_until ? "single_operator" : "dual",
        why ? "refused_no_independent_approver" : held_until ? "cooling_off" : "proposed",
        parameters,
        digest,
        JSON.stringify(plan.changes ?? []),
        target.type,
        target.id,
        plan.target.label?.slice(0, 200) ?? null,
        digestOf(plan.state),
        target.tenant ?? null,
        plan.subject ?? null,
        reason,
        d.actor,
        d.decision.role,
        d.now,
        expires,
        held_until,
        why ? d.now : null,
        why ?? null,
        d.call.ctx.request_id,
      ],
    );
    const authority = external("apr", id);
    if (why) return d.refuse(target, refuse("policy.denied", why), { reason, authority });
    await this.announce(d, id, handler, of, held_until, expires, others);
    await d.audit(
      target,
      {
        outcome: held_until ? "held" : "proposed",
        reason,
        authority,
        details: {
          kind,
          changes: plan.changes ?? [],
          ...(held_until
            ? { mode: "single_operator", minutes, held_until: held_until.toISOString() }
            : {}),
        },
      },
      work.audit,
    );
    return answer(held_until ? "held" : "proposed", {
      approval_id: authority,
      held_until: held_until?.toISOString() ?? null,
    });
  }
  // What would become of a request for this, for showing it before somebody asks.
  async forecast(
    d: Duty,
    action: Action,
  ): Promise<{ outcome: Settled["outcome"] | "refused"; reason: Detail | null }> {
    const { verb, class: of, effect, reason } = decide(action, doing, d.asked, true);
    if (effect === "deny")
      return { outcome: "refused", reason: reason === "prohibited" ? "prohibited" : null };
    if (verb !== "propose") return { outcome: "executed", reason: null };
    if ((await deciders(d.tx, action, [d.actor], d.now)).length)
      return { outcome: "proposed", reason: null };
    const why = await this.notAlone(d, action, of);
    return { outcome: why ? "refused" : "held", reason: why ?? null };
  }
  // Nobody else can decide. Class B goes on in single-operator mode, if that still exists for the
  // action, the person could decide themselves and the owner has set a cooling-off period.
  private async notAlone(d: Duty, action: Action, of: string): Promise<Detail | undefined> {
    if (of !== "B" || !allowed(action, d.roles, ["approve"])) return "no_independent_approver";
    if ((await endedActions(d.tx)).has(action)) return "single_operator_ended";
    return this.decisions.minutes("cooling_off") === undefined
      ? "owner_decision_pending"
      : undefined;
  }
  // The people who can decide are asked. When somebody acts alone, everybody who oversees the
  // platform hears of it on another way than the console, and so does the person themselves: it may
  // not have been them.
  private async announce(
    d: Duty,
    id: string,
    { title }: Handler,
    of: string,
    held: Date | null,
    expires: Date,
    others: readonly string[],
  ) {
    const { rows } = held
      ? await d.tx.query<{ id: string }>(
          `SELECT user_id AS id FROM platform.role_grants WHERE role=ANY($1) AND revoked_at IS NULL
 AND (expires_at IS NULL OR expires_at>$2)`,
          [
            ["platform_owner", "super_administrator", "security_administrator", "platform_auditor"],
            d.now,
          ],
        )
      : { rows: [] };
    const values = {
      operation: title,
      class: of,
      requested_by: d.person.name ?? external("stf", d.actor),
      link: this.messages.to("approvals", external("apr", id)),
    };
    await this.messages.staff(
      d.tx,
      held ? [d.actor, ...rows.map((r) => r.id)] : others,
      held
        ? {
            template: "approval.held",
            event: id,
            values: { ...values, executes_at: held.toISOString() },
            expires: held,
          }
        : {
            template: "approval.requested",
            event: id,
            values: { ...values, expires_at: expires.toISOString() },
            expires,
          },
    );
  }
  // Does the work and writes down that it was done. The audit entry comes last, because its chain has
  // one writer at a time.
  private async carryOut(
    work: Work,
    handler: Handler,
    parameters: object,
    plan: Plan,
    entry: Actor & Pick<Fact, "action" | "outcome">,
  ) {
    const applied = await handler.apply(work, parameters, plan);
    const { tx, now, audit } = work;
    const { target } = plan;
    await record(tx, audit, applied.records ?? [], now);
    const kinds: Review[] = [...(applied.reviews ?? [])];
    if (entry.class === "A") kinds.unshift("protective_action");
    if (entry.details?.mode === "single_operator") kinds.unshift("single_operator");
    const reviews: string[] = [];
    for (const kind of kinds) {
      reviews.push(uuid());
      await tx.query(
        `INSERT INTO platform.reviews (id,kind,action,audit_id,approval_id,target_type,target,tenant_id,
 actor_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          reviews.at(-1),
          kind,
          entry.action,
          audit,
          work.approval ?? null,
          target.type,
          target.id,
          target.tenant ?? null,
          // Whoever carried it out. Where two decided, that is the one who asked.
          entry.class === "A" ? (work.approver ?? work.requester) : work.requester,
          now,
        ],
      );
    }
    if (applied.evidence)
      await tx.query(
        "INSERT INTO platform.evidence_submissions (audit_id,kind,created_at) VALUES ($1,$2,$3)",
        [audit, applied.evidence, now],
      );
    await append(
      tx,
      {
        policy_version: version,
        reason: work.reason,
        correlation_id: work.ctx.request_id,
        ...entry,
        target_type: target.type,
        target: target.id,
        tenant: target.tenant ?? null,
        details: {
          kind: handler.kind,
          changes: plan.changes ?? [],
          ...entry.details,
          ...applied.details,
        },
      },
      now,
      audit,
    );
    return { reviews, unfinished: applied.unfinished ?? false };
  }
  private async load(tx: PoolClient, id: string) {
    const { rows } = await tx.query<Request>(
      `SELECT ${requestColumns} FROM platform.approvals WHERE id=$1 FOR UPDATE`,
      [id],
    );
    return rows[0];
  }
  // A decision about a request, inside Desk.run. Answers with the ID of the request.
  async settle(d: Duty, id: string, verdict: Verdict, comment: string | null) {
    const { tx, now, actor } = d;
    const a = await this.load(tx, id);
    if (!a || !this.visible(d, a)) throw new Problem("resource.not_found");
    const target: Target = { type: a.target_type, id: a.target, tenant: a.tenant_id };
    const authority = external("apr", id);
    // The matrix lets every role into this operation. Here the row of the requested action decides.
    const eligible = this.decider(d, a.action);
    const stops = this.stopper(d, a);
    const acting = verdict === "cancel" ? stops : eligible;
    d.action = a.action;
    d.decision = { ...d.decision!, class: a.class as never, verb: undefined, role: acting };
    const no = (problem: Problem, code?: string) =>
      d.refuse(target, problem, { authority, reason: comment, ...(code ? { code } : {}) });
    const own = a.requested_by === actor;
    if (verdict !== "cancel") {
      if (own) return no(refuse("policy.separation_of_duties", "own_request"));
      if (a.subject_id === actor) return no(refuse("policy.self_elevation", "self_grant"));
    }
    if (verdict === "cancel" ? !own && !stops : !eligible)
      return no(new Problem("auth.forbidden"), "role_not_permitted");
    if (a.state !== "proposed" && a.state !== "cooling_off")
      throw refuse("resource.conflict", "already_decided");
    const details = { kind: a.kind, requested_by: external("stf", a.requested_by) };
    // It can no longer be decided. Closing it is part of the answer.
    const over = async (state: "expired" | "cancelled", why: Detail) => {
      await this.close(tx, a, state, now, { why });
      await d.audit(target, { outcome: state, code: why, authority, reason: comment, details });
      return new Denied(refuse("approval.invalid", why));
    };
    if (a.expires_at <= now) return over("expired", "request_expired");
    if (verdict !== "approve") {
      const state = verdict === "cancel" ? "cancelled" : "rejected";
      await this.close(tx, a, state, now, { by: actor, role: acting, comment });
      await d.audit(target, {
        outcome: state,
        authority,
        reason: comment,
        details,
      });
      if (state === "rejected") await this.tell(tx, a, "approval.rejected", d, comment);
      return id;
    }
    const work: Work = {
      tx,
      now,
      ctx: d.call.ctx,
      audit: uuid(),
      reason: a.reason,
      requester: a.requested_by,
      approver: actor,
      approval: id,
      after: d.after,
    };
    const plan = await this.still(work, a, ["propose"]);
    if (typeof plan === "string") return over("cancelled", plan);
    await this.finish(work, a, plan, {
      ...d.who(),
      action: a.action,
      class: a.class,
      role: eligible!,
      outcome: "approved",
      authority,
      details: {
        requested_by: external("stf", a.requested_by),
        ...(comment ? { comment } : {}),
      },
    });
    d.written++;
    await tx.query(`UPDATE platform.approvals SET decided_role=$2,decision_reason=$3 WHERE id=$1`, [
      id,
      eligible!,
      comment,
    ]);
    await this.tell(tx, a, "approval.approved", d, comment);
    return id;
  }
  // The role in which somebody decides about an action.
  private decider(d: Pick<Duty, "roles">, action: Action) {
    return decidingRoles(action).find((r) => d.roles.includes(r));
  }
  // The role in which somebody withdraws a request. That belongs to whoever made it, and what somebody
  // does alone can be stopped by everybody who could ask for the same.
  private stopper(
    d: Pick<Duty, "roles" | "actor">,
    a: Pick<Request, "requested_by" | "action" | "state">,
  ) {
    return a.requested_by === d.actor || a.state === "cooling_off"
      ? allowed(a.action, d.roles, ["propose", "approve", "execute", "change"])?.role
      : undefined;
  }
  // What somebody can still do about a request, for showing it. settle decides again.
  can(
    d: Pick<Duty, "roles" | "actor" | "now">,
    a: Pick<Request, "requested_by" | "subject_id" | "action" | "state" | "expires_at">,
  ): Verdict[] {
    if ((a.state !== "proposed" && a.state !== "cooling_off") || a.expires_at <= d.now) return [];
    const own = a.requested_by === d.actor;
    const decides = !own && a.subject_id !== d.actor && !!this.decider(d, a.action);
    return [
      ...(decides ? (["approve", "reject"] as const) : []),
      ...(own || this.stopper(d, a) ? (["cancel"] as const) : []),
    ];
  }
  // Who sees a request: whoever oversees the platform sees all of them, everybody else their own and
  // those that their role may decide about.
  visible(d: Pick<Duty, "roles" | "actor">, a: Pick<Request, "requested_by" | "action">) {
    return (
      !!allowed("approval.read", d.roles, ["read"]) ||
      a.requested_by === d.actor ||
      decidingRoles(a.action).some((r) => d.roles.includes(r))
    );
  }
  // Everything is looked at again before a request is carried out: the person who asked must still be
  // allowed to, and what it is about must be as it was.
  private async still(
    work: Work,
    a: Request,
    needed: readonly Verb[],
  ): Promise<Plan | "requester_left" | "target_changed"> {
    const { rows } = await work.tx.query<{ status: string }>(
      "SELECT status FROM platform.users WHERE id=$1",
      [a.requested_by],
    );
    const roles = (await held(work.tx, a.requested_by, work.now)).map((g) => g.role);
    if (rows[0]?.status !== "active" || !needed.every((verb) => allowed(a.action, roles, [verb])))
      return "requester_left";
    if (!sha256(canonical(a.parameters)).equals(a.parameters_digest)) return "target_changed";
    let plan: Plan | Against;
    try {
      plan = await this.handlers.get(a.kind)!.prepare(work, a.parameters);
    } catch (e) {
      if (e instanceof Problem) return "target_changed";
      throw e;
    }
    return plan instanceof Against ||
      (plan.action ?? this.handlers.get(a.kind)!.action) !== a.action ||
      digestOf(plan.state) !== a.target_state ||
      (plan.subject ?? null) !== a.subject_id
      ? "target_changed"
      : plan;
  }
  private async finish(
    work: Work,
    a: Request,
    plan: Plan,
    entry: Actor & Pick<Fact, "action" | "outcome">,
  ) {
    // The decision is written first: a role grant refers to it. When somebody else decides, nobody
    // acts alone any more.
    await work.tx.query(
      `UPDATE platform.approvals SET state='approved',decided_by=$2,decided_at=$3,
 mode=CASE WHEN requested_by=$2 THEN mode ELSE 'dual' END WHERE id=$1`,
      [a.id, work.approver, work.now],
    );
    const handler = this.handlers.get(a.kind)!;
    const { unfinished } = await this.carryOut(work, handler, a.parameters, plan, entry);
    if (!unfinished)
      await work.tx.query(
        "UPDATE platform.approvals SET state='executed',executed_at=$2,closed_at=$2 WHERE id=$1",
        [a.id, work.now],
      );
  }
  private async close(
    tx: PoolClient,
    a: Request,
    state: "cancelled" | "rejected" | "expired",
    now: Date,
    more: {
      readonly by?: string;
      readonly role?: string | undefined;
      readonly comment?: string | null;
      readonly why?: string;
    },
  ) {
    await tx.query(
      `UPDATE platform.approvals SET state=$2,closed_at=$3,decided_by=$4,decided_role=$5,
 decided_at=CASE WHEN $4::uuid IS NULL THEN NULL ELSE $3::timestamptz END,decision_reason=$6,
 close_reason=$7 WHERE id=$1`,
      [
        a.id,
        state,
        now,
        more.by ?? null,
        more.role ?? null,
        more.comment ?? null,
        more.why ?? null,
      ],
    );
  }
  // Tells the person who asked what became of it.
  private tell(
    tx: PoolClient,
    a: Request,
    template: "approval.approved" | "approval.rejected",
    d: Duty,
    comment: string | null,
  ) {
    return this.messages.staff(tx, [a.requested_by], {
      template,
      event: a.id,
      values: {
        operation: this.title(a.kind),
        decided_by: d.person.name ?? external("stf", d.actor),
        ...(comment ? { reason: comment } : {}),
        time: d.now.toISOString(),
        link: this.messages.to("approvals", external("apr", a.id)),
      },
    });
  }
  // Carries out what has cooled off and closes what nobody decided in time. The administration
  // process calls it every minute. The times are in the database, so a restart changes none of them.
  async due() {
    const { db, cfg } = this.desk;
    const { rows } = await scoped(db, cfg, {}, async (tx) =>
      tx.query<{ id: string }>(
        `SELECT id FROM platform.approvals WHERE closed_at IS NULL AND state=ANY('{proposed,cooling_off}')
 AND (expires_at<=$1 OR cooling_off_until<=$1) ORDER BY id LIMIT 100`,
        [await this.desk.moment(tx)],
      ),
    );
    const outcomes: Outcome[] = [];
    for (const { id } of rows) {
      const after: Work["after"] = [];
      const outcome = await scoped(db, cfg, {}, async (tx) => {
        after.length = 0;
        await tx.query(governing);
        return this.overdue(tx, id, await this.desk.moment(tx), after);
      });
      for (const f of after) await f();
      if (outcome) outcomes.push(outcome);
    }
    return outcomes;
  }
  private async overdue(tx: PoolClient, id: string, now: Date, after: Work["after"]) {
    const a = await this.load(tx, id);
    if (!a || (a.state !== "proposed" && a.state !== "cooling_off")) return;
    const ctx = context({});
    const target: Target = { type: a.target_type, id: a.target, tenant: a.tenant_id };
    const about = {
      ...timer,
      action: a.action,
      class: a.class,
      policy_version: version,
      authority: external("apr", id),
      reason: a.reason,
      correlation_id: ctx.request_id,
    };
    const details = { kind: a.kind, requested_by: external("stf", a.requested_by) };
    const end = async (state: "cancelled" | "expired", why: string) => {
      await this.close(tx, a, state, now, { why });
      await append(
        tx,
        {
          ...about,
          outcome: state,
          code: why,
          target_type: target.type,
          target: target.id,
          tenant: target.tenant ?? null,
          details,
        },
        now,
      );
      return state;
    };
    if (a.state === "cooling_off" && a.cooling_off_until! <= now && a.expires_at > now) {
      await endAlone(tx, now, ctx.request_id);
      // Somebody else can decide by now, so it waits for them.
      if ((await this.load(tx, id))!.state !== "cooling_off") return;
      // The owner of the platform has withdrawn the decision that lets anybody act alone.
      if (this.decisions.minutes("cooling_off") === undefined)
        return end("cancelled", "owner_decision_pending");
      const work: Work = {
        tx,
        now,
        ctx,
        audit: uuid(),
        reason: a.reason,
        requester: a.requested_by,
        approver: a.requested_by,
        approval: id,
        after,
      };
      const plan = await this.still(work, a, ["propose", "approve"]);
      if (typeof plan === "string") return end("cancelled", plan);
      const entry = { ...about, outcome: "approved" as const };
      await this.finish(work, a, plan, {
        ...entry,
        details: {
          ...details,
          mode: "single_operator",
          held_until: a.cooling_off_until!.toISOString(),
        },
      });
      return entry.outcome;
    }
    if (a.expires_at <= now) return end("expired", "expired");
    return;
  }
}
