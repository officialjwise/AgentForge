// Answers whether a step may happen. Everything is judged and written down in one transaction, and the
// answer leaves only after that (exchange-v1.md, section 7).
import type { Logger } from "pino";
import type { Pool, PoolClient } from "pg";
import table from "@agentforge/contracts/policy/askers.v1.json";
import ends from "@agentforge/contracts/policy/ends.v1.json";
import type {
  Answer,
  Decision,
  Obligations,
  Permission,
  Question,
  RuntimeAction,
  Step,
} from "@agentforge/contracts/policy/v1";
import {
  actions,
  asking,
  binding,
  contentOf,
  evaluate,
  prepare,
  Refused,
  type Call,
  type Facts,
  type Json,
} from "@agentforge/policy-engine";
import type { Context } from "../common/correlation/context";
import type { Vault } from "../common/crypto";
import { Problem } from "../common/errors/problem";
import { external, internal, uuid } from "../common/ids";
import { utc as time } from "../common/time";
import { append } from "../db/audit";
import { scoped, see, type Retry } from "../db/transaction";
import type { Evidence } from "./evidence";
import { ordered, questionIn, refused, type Asking, type Refusal } from "./question";
import {
  askedOf,
  belongs,
  programOf,
  stateOf,
  type Asked,
  type Program,
  type Standing,
  type State,
} from "./records";
import {
  covers,
  end,
  endable,
  holdAttempt,
  holdRequest,
  isOver,
  open,
  opening,
  requestAt,
  show,
  termsOf,
  whyOver,
  type Opening,
  type Request,
} from "./requests";
import type { Active, Rules } from "./rules";
import { hasSecret } from "./secrets";
import { Bill, Full, type Turns } from "./turns";
const askers: Readonly<
  Record<RuntimeAction, Readonly<Record<"organization" | "project", readonly string[]>>>
> = table.actions;
const { seconds } = ends;
interface Decided {
  readonly id: string;
  readonly call: Call;
  readonly decision: Decision;
  // Whether its records can be written as evidence at this moment.
  readonly evidence: boolean;
}
// Ends the judging, not the transaction: a refusal is written down like every other answer.
class No extends Error {
  constructor(
    readonly code: Refusal,
    readonly decided?: Decided,
  ) {
    super(code);
  }
}
interface Judged {
  readonly answer: Answer;
  readonly decided?: Decided;
  readonly permission?: { readonly id: string; readonly given: Date; readonly ends: Date };
  readonly opening?: Opening;
}
type Needed = Extract<Answer, { readonly outcome: "needs_approval" }>["approval"];
interface Given {
  readonly answer: Answer;
  // The database's time at a moment of this process. Nothing that happens after it makes an end later.
  readonly now: Date;
  readonly at: number;
}
interface Known {
  readonly tenant: string;
  readonly program: Program;
  readonly asking: Asking;
  readonly ctx: Context;
}
// What one try has found out so far. The next one begins with nothing.
interface Found {
  asked?: Asked;
  state?: State;
  request?: Request;
  at: number;
}
const grade: readonly Standing[] = ["active", "suspended", "pending_deletion"];
// A state that is not in this list counts like the last one.
export const worst = (all: readonly Standing[]) =>
  grade.filter((g) => all.some((s) => s === g || !grade.includes(s))).at(-1) ?? "pending_deletion";
const step = (q: Question): Step => ({
  action: q.action,
  tenant_id: q.tenant_id,
  project_id: q.project_id,
  principal_id: q.principal_id,
  resource: q.resource,
  request_hash: q.request_hash,
  ...(q.starts === undefined ? {} : { starts: q.starts }),
  ...(q.run_id === undefined ? {} : { run_id: q.run_id }),
  ...(q.attempt_id === undefined ? {} : { attempt_id: q.attempt_id }),
  ...(q.previous_attempt_id === undefined ? {} : { previous_attempt_id: q.previous_attempt_id }),
});
// What the program has to see to. Without a word about the network, nothing outside is reached.
const owed = (o: Obligations): Permission["obligations"] => ({
  egress_policy: o.egress_policy ?? "none",
  ...(o.max_output_bytes === undefined ? {} : { max_output_bytes: o.max_output_bytes }),
  ...(o.redact_output ? { redact_output: true } : {}),
  ...(o.dry_run_only ? { dry_run_only: true } : {}),
});
export class Questions {
  constructor(
    private readonly db: Pool,
    private readonly retry: Retry,
    private readonly rules: Rules,
    private readonly turns: Turns,
    private readonly evidence: Evidence,
    private readonly vault: Vault,
    private readonly log: Logger,
  ) {}
  async answer(
    program: string,
    text: string | undefined,
    value: unknown,
    ctx: Context,
  ): Promise<Answer> {
    const bill = new Bill();
    const asking = bill.time(() => questionIn(text, value));
    if (!("question" in asking)) {
      this.turns.charge(bill.milliseconds);
      return this.said(program, asking);
    }
    const { question: q } = asking,
      tenant = internal("tnt", q.tenant_id);
    if (!tenant) return this.said(program, refused(q.question_id, "not_found"));
    const from = performance.now();
    let person: string | undefined,
      leave = () => {};
    try {
      leave = await this.turns.take(tenant);
      const given = await scoped(this.db, this.retry, { tenant, handle: q.question_id }, (tx) => {
        person = undefined;
        return this.once(tx, program, { tenant, asking, ctx }, bill, (id) => {
          this.turns.check(tenant, id);
          person = id;
        });
      });
      return this.said(program, this.sent(given), performance.now() - from);
    } catch (e) {
      if (!(e instanceof Full)) throw e;
      return this.said(program, refused(q.question_id, "too_many_questions"));
    } finally {
      this.turns.charge(bill.milliseconds, tenant, person);
      leave();
    }
  }
  // Counts what is left of a permission when the answer leaves.
  private sent({ answer, now, at }: Given): Answer {
    if (answer.outcome !== "permission") return answer;
    const gone = now.getTime() + performance.now() - at,
      left = Math.floor((Date.parse(answer.permission.expires_at) - gone) / 1000);
    if (left < 1) return refused(answer.question_id, "permission_ended");
    return { ...answer, permission: { ...answer.permission, seconds_left: left } };
  }
  // Every answer leaves through here, in the one spelling that a program reads.
  private said(program: string, given: Answer, ms?: number) {
    const answer = ordered(given),
      { question_id, outcome } = answer,
      code = answer.outcome === "refused" ? answer.code : undefined;
    this.log.info({ event: "policy.answered", program, question_id, outcome, code, ms });
    return answer;
  }
  private async once(
    tx: PoolClient,
    id: string,
    { tenant, asking, ctx }: Omit<Known, "program">,
    bill: Bill,
    known: (person: string) => void,
  ): Promise<Given> {
    const { question: q, hash } = asking;
    const no = (code: Refusal): Given => ({
      answer: refused(q.question_id, code),
      now: new Date(0),
      at: 0,
    });
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,3))", [q.question_id]);
    const { rows: tenants } = await tx.query("SELECT 1 FROM control.tenants WHERE id=$1", [tenant]);
    if (!tenants.length) return no("not_found");
    const program = await programOf(tx, id);
    if (!program) throw new Problem("auth.unauthenticated");
    const at = performance.now();
    const { rows } = await tx.query<{ answer: Answer; same: boolean; recent: boolean; now: Date }>(
      `SELECT answer,tenant_id=$2 AND program_id=$3 AND question_hash=$4 AS same,
 answered_at>clock_timestamp()-$5*interval '1 second' AS recent,
 date_trunc('milliseconds',clock_timestamp()) AS now FROM policy.questions WHERE id=$1`,
      [q.question_id, tenant, id, hash, seconds.same_question],
    );
    const [before] = rows;
    if (before) {
      const { answer, now, same, recent } = before;
      // A permission says by itself when it is over.
      if (same && (recent || answer.outcome === "permission")) return { answer, now, at };
      this.log.warn({ event: "policy.question_reused", program: id, question_id: q.question_id });
      return no("question_reused");
    }
    const found: Found = { at: 0 },
      all = { tenant, program, asking, ctx };
    let judged: Judged;
    try {
      judged = await this.judge(tx, all, bill, found, known);
    } catch (e) {
      if (!(e instanceof No)) throw e;
      const { code, decided } = e;
      judged = { answer: refused(q.question_id, code), ...(decided ? { decided } : {}) };
    }
    await this.keep(tx, all, found, judged);
    return { answer: judged.answer, now: found.state?.now ?? new Date(0), at: found.at };
  }
  private async judge(
    tx: PoolClient,
    { tenant, program, asking: { question: q } }: Known,
    bill: Bill,
    found: Found,
    known: (person: string) => void,
  ): Promise<Judged> {
    const about = actions[q.action],
      project = q.project_id === null ? null : internal("prj", q.project_id);
    if (!program.actions.includes(q.action) || project === undefined) throw new No("not_found");
    const attempt = endable(q.action) ? q.attempt_id : undefined;
    if (attempt !== undefined) await holdAttempt(tx, attempt);
    const asked = await this.asked(tx, q);
    let held: string | undefined;
    if (asked) {
      found.asked = asked;
      known(asked.user_id);
      await see(tx, { actor: asked.user_id });
      held = await holdRequest(tx, asked.id);
    }
    await tx.query("SELECT policy.hold($1,$2,$3,$4)", [
      project,
      asked?.environment_id ?? null,
      asked ? [asked.user_id] : [],
      asked?.session_id ?? null,
    ]);
    found.at = performance.now();
    const state = await stateOf(tx, project, asked);
    if (!state) throw new No("not_found");
    found.state = state;
    // What a run in an archived project left behind can still be settled.
    if (project && state.project !== "active" && !(state.project && q.action === "run.settle"))
      throw new No("not_found");
    if (asked?.environment_id && !state.class) throw new No("not_found");
    if (asked) this.person(q, asked, state);
    const call = bill.time(() => this.call(q, program, asked, state));
    await this.rightful(tx, q, project, asked);
    if (attempt !== undefined && (await isOver(tx, attempt, program.id)))
      throw new No("approval_withdrawn");
    const rules = await this.rules.active(tx, bill),
      { platform, tenant: theirs } = rules;
    const decision = bill.time(() => evaluate(call, platform, theirs));
    const evidence = await this.evidence.writable(),
      { question_id } = q;
    const decided: Decided = { id: external("pdc"), call, decision, evidence };
    const said = { schema_version: "1.0", question_id } as const,
      why = { decision_id: decided.id, reasons: decision.reasons };
    if (decision.effect === "deny")
      return { answer: { ...said, outcome: "denied", ...why }, decided };
    // Whoever refused or took it back is heard, also if the rules would let it through by now.
    const request = held === undefined ? undefined : await requestAt(tx, held, state.now);
    if (request) {
      found.request = request;
      const why = whyOver(request.state);
      if (why) throw new No(why, decided);
    }
    // For a step that only a person can ask for, the second factor is always about them as well. A rule that
    // wants somebody's agreement cannot move it to whoever agrees.
    const wanted =
      about.person_only ||
      (decision.effect === "allow" && decision.obligations.require_mfa_fresh === true);
    if (wanted && !asked?.mfa_fresh) throw new No("mfa_not_fresh", decided);
    if (decision.high_risk && !evidence) throw new No("evidence_unavailable", decided);
    if (decision.effect === "require_approval") {
      const needs = (approval: Needed) =>
        ({ ...said, outcome: "needs_approval", ...why, approval }) as const;
      // Nobody can agree to a run without a name.
      const named = q.attempt_id !== undefined || !about.run.endsWith("for_permission");
      if (q.ask === "may_this_be" && !named) return { answer: needs(null), decided };
      if (request) {
        await this.agreeing(tx, q, request, decided, rules, bill);
        const { id, expires_at } = request;
        const approval = {
          approval_id: external("apr", id),
          state: request.state as "open" | "agreed",
          expires_at: time(expires_at),
        };
        return { answer: needs(approval), decided };
      }
      if (!asked || q.ask === "now") throw new No("approval_missing", decided);
      const opened = this.opened(q, state, decided, rules, bill);
      const { approval_id, expires_at } = opened.request;
      return {
        answer: needs({ approval_id, state: "open", expires_at }),
        decided,
        opening: opened,
      };
    }
    if (q.ask === "may_this_be")
      return { answer: { ...said, outcome: "allowed", ...why }, decided };
    const { now } = state,
      last = now.getTime() + seconds.permission * 1000,
      over = new Date(Math.min(last, state.ends?.getTime() ?? last));
    if (over.getTime() - now.getTime() < 1000) throw new No("asked_ended", decided);
    if (asked) await this.use(tx, asked, q, now);
    // The rules have changed, and nobody has to agree any more. What the person asked for is used up.
    if (request) await end(tx, request.id, "outdated");
    const permission: Permission = {
      schema_version: "1.0",
      permission_id: external("prm"),
      question_id,
      program_id: program.id,
      decision_id: decided.id,
      approval_id: null,
      ...step(q),
      principal_type: asked ? "user" : "service",
      mode: call.mode,
      call_hash: binding(call).hash,
      obligations: owed(decision.obligations),
      given_at: time(now),
      expires_at: time(over),
      seconds_left: Math.floor((over.getTime() - now.getTime()) / 1000),
    };
    return {
      answer: { ...said, outcome: "permission", permission },
      decided,
      permission: { id: permission.permission_id, given: now, ends: over },
    };
  }
  // Whether the request that belongs to this record still covers the step. If not, it ends here, and the person
  // has to ask again. An agreement gives no permission yet: that comes with the next part.
  private async agreeing(
    tx: PoolClient,
    q: Question,
    request: Request,
    decided: Decided,
    { platform, tenant }: Active,
    bill: Bill,
  ) {
    const { call, decision } = decided;
    const same = bill.time(() => {
      const seen =
        q.ask === "now" ? undefined : show(call, q.content, decision, platform, tenant).hash;
      return covers(request, termsOf(call, decision), seen);
    });
    if (!same) {
      await end(tx, request.id, "outdated");
      throw new No("approval_outdated", decided);
    }
    if (q.ask === "now")
      throw new No(request.state === "open" ? "approval_open" : "approval_missing", decided);
  }
  // What is asked of the approvers, and until when. It never outlasts the record that the person asked.
  private opened(
    q: Question,
    { now, ends }: State,
    decided: Decided,
    { platform, tenant }: Active,
    bill: Bill,
  ) {
    const { id, call, decision } = decided,
      terms = termsOf(call, decision);
    const last = new Date(
      Math.min(now.getTime() + terms.seconds * 1000, ends?.getTime() ?? now.getTime()),
    );
    if (last.getTime() - now.getTime() < 1000) throw new No("asked_ended", decided);
    return bill.time(() => {
      const seen = show(call, q.content, decision, platform, tenant);
      if (hasSecret(seen.shown.content as Json)) throw new No("secret_in_content", decided);
      return opening(q, id, terms, seen, now, last, time);
    });
  }
  private async asked(tx: PoolClient, q: Question) {
    if (q.asked_id === undefined) return;
    const id = internal("ask", q.asked_id),
      asked = id && (await askedOf(tx, id));
    if (!asked) throw new No("not_found");
    if (external("usr", asked.user_id) !== q.principal_id) throw new No("asked_differs");
    return asked;
  }
  private person(q: Question, asked: Asked, s: State) {
    if (!s.in_organization.length) throw new No("not_found");
    const { organization, project } = askers[q.action];
    if (
      s.person !== "active" ||
      !(
        s.in_organization.some((r) => organization.includes(r)) ||
        s.in_project.some((r) => project.includes(r))
      )
    )
      throw new No("person_not_permitted");
    if (asked.used || (asked.taken_by !== null && asked.taken_by !== q.attempt_id))
      throw new No("asked_used");
    if (!s.ends || s.now >= s.ends || !s.signed_in) throw new No("asked_ended");
  }
  // Exactly what is about to happen, held against what the person asked for and against the content.
  private call(q: Question, program: Program, asked: Asked | undefined, s: State) {
    const itself = !asked && program.for_itself && q.principal_id === program.id;
    const facts: Facts = {
      action: q.action,
      request_hash: q.request_hash,
      ...(q.starts === undefined ? {} : { starts: q.starts }),
      ...(q.previous_attempt_id === undefined
        ? {}
        : { previous_attempt_id: q.previous_attempt_id }),
      tenant: {
        id: q.tenant_id,
        state: worst([s.tenant, ...s.organizations]),
        kind: s.personal ? "personal" : "managed",
      },
      project_id: q.project_id,
      subject: {
        type: asked ? "user" : itself ? "service" : "unknown",
        principal_id: q.principal_id,
      },
      mode: actions[q.action].mode ?? "ask",
      resources: [{ ...q.resource, tenant_id: q.tenant_id }],
      environment: !asked
        ? "unknown"
        : asked.environment_id && s.class
          ? { class: s.class, id: external("env", asked.environment_id) }
          : "none",
      run: q.run_id === undefined ? null : { run_id: q.run_id, attempt_id: q.attempt_id ?? null },
      budget: "not_tracked",
    };
    const call = prepare(facts);
    if ("refused" in call) throw new No("question_invalid");
    if (asked && asking(call).hash !== asked.asked_hash) throw new No("asked_differs");
    if (q.ask === "may_this_be")
      try {
        contentOf(call, q.content);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        throw new No(
          e.code === "too_large"
            ? "content_too_large"
            : e.code === "content_differs"
              ? "content_differs"
              : "question_invalid",
        );
      }
    return call;
  }
  private async rightful(
    tx: PoolClient,
    q: Question,
    project: string | null,
    asked: Asked | undefined,
  ) {
    if (!(await belongs(tx, q, project))) throw new No("not_found");
    if (asked?.taken_by === null && q.attempt_id !== undefined)
      await tx.query(
        "UPDATE policy.asked SET taken_by=$2 WHERE id=$1 AND tenant_id=control.scope()",
        [asked.id, q.attempt_id],
      );
  }
  // The conditions stand here once more, so that a mistake above changes nothing. A step without an attempt
  // takes the record only here, so a no leaves it to the next question.
  private async use(
    tx: PoolClient,
    asked: Asked,
    { attempt_id, question_id }: Question,
    now: Date,
  ) {
    const { rowCount } = await tx.query(
      `UPDATE policy.asked SET taken_by=$2,used_at=$3 WHERE id=$1 AND tenant_id=control.scope()
 AND taken_by IS NOT DISTINCT FROM $5 AND used_at IS NULL AND expires_at>$3 AND asked_hash=$4`,
      [asked.id, attempt_id ?? question_id, now, asked.asked_hash, attempt_id ?? null],
    );
    if (rowCount !== 1) throw Error("The record was used up by somebody else");
  }
  private async keep(
    tx: PoolClient,
    { tenant, program, asking: { question: q, hash }, ctx }: Known,
    { asked, state, request }: Found,
    { answer, decided, permission, opening: opened }: Judged,
  ) {
    const code = answer.outcome === "refused" ? answer.code : null;
    await tx.query(
      `INSERT INTO policy.questions
 (id,tenant_id,program_id,question_hash,ask,action,outcome,code,answer,attempt_id,answered_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp())`,
      [
        q.question_id,
        tenant,
        program.id,
        hash,
        q.ask,
        q.action,
        answer.outcome,
        code,
        JSON.stringify(answer),
        q.attempt_id ?? null,
      ],
    );
    const { id, call, decision } = decided ?? {},
      call_hash = call && binding(call).hash;
    if (id && decision)
      await tx.query(
        `INSERT INTO policy.decisions (id,tenant_id,question_id,call_hash,effect,decision,decided_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          internal("pdc", id),
          tenant,
          q.question_id,
          call_hash,
          decision.effect,
          JSON.stringify(decision),
          state!.now,
        ],
      );
    if (id && permission)
      await tx.query(
        `INSERT INTO policy.permissions
 (id,tenant_id,question_id,decision_id,asked_id,call_hash,given_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          internal("prm", permission.id),
          tenant,
          q.question_id,
          internal("pdc", id),
          asked?.id ?? null,
          call_hash,
          permission.given,
          permission.ends,
        ],
      );
    if (asked && opened) await open(tx, this.vault, q, program.id, asked.id, opened);
    const about = opened
      ? {
          approval_id: opened.request.approval_id,
          request_hash: opened.hash,
          call_hash,
          shown_hash: opened.request.shown_hash,
        }
      : request && { approval_id: external("apr", request.id) };
    await append(tx, tenant, {
      actor_type: "service",
      actor_id: program.id,
      client_id: null,
      session_ref: asked?.session_ref ?? null,
      action: "policy." + answer.outcome,
      outcome: ["allowed", "permission"].includes(answer.outcome) ? "allowed" : "denied",
      reason_code: code ?? decision?.reasons[0]?.code.slice(0, 60) ?? null,
      // The hash of the platform's rules. All of them stand in the decision.
      policy_version: decision?.bundles[0]?.hash.slice(7, 47) ?? null,
      decision_id: id ?? null,
      target_type: "runtime_step",
      target: q.run_id ?? q.resource.id,
      details: {
        ask: q.ask,
        step: q.action,
        question_id: q.question_id,
        ...(asked ? { principal_id: external("usr", asked.user_id) } : {}),
        ...(permission ? { permission_id: permission.id } : {}),
        ...about,
        ...(decided && !decided.evidence ? { evidence: "unavailable" } : {}),
      },
      correlation_id: ctx.request_id,
    });
  }
}
