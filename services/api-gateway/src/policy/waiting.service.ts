// For a program that waits until somebody has agreed: how a request stands, and that an attempt is over. It
// can end a request with that, and never open one or agree to it.
import type { Logger } from "pino";
import type { Pool, PoolClient } from "pg";
import ends from "@agentforge/contracts/policy/ends.v1.json";
import type { Ending, EndingAnswer, Look, LookAnswer } from "@agentforge/contracts/policy/v1";
import type { Context } from "../common/correlation/context";
import { Problem } from "../common/errors/problem";
import { external, internal } from "../common/ids";
import { utc as time } from "../common/time";
import { append } from "../db/audit";
import { scoped, type Retry } from "../db/transaction";
import { endingIn, lookIn, type Refusal } from "./question";
import { programOf } from "./records";
import { end, holdAttempt, whyOver, type Standing } from "./requests";
import { Bill, Full, Pace, type Turns } from "./turns";
export class Waiting {
  private readonly pace: Pace;
  constructor(
    private readonly db: Pool,
    private readonly retry: Retry,
    private readonly turns: Turns,
    private readonly log: Logger,
    now: () => number,
  ) {
    // One second less than the contract says, because a timer is never exact.
    this.pace = new Pace((ends.seconds.between_looks - 1) * 1000, now);
  }
  async look(program: string, text: string | undefined, value: unknown): Promise<LookAnswer> {
    const bill = new Bill(),
      { tenant_id, approval_id } = bill.time(() => lookIn(text, value));
    const no = (code: Refusal): LookAnswer => ({
      schema_version: "1.0",
      approval_id,
      outcome: "refused",
      code,
    });
    const tenant = internal("tnt", tenant_id),
      id = internal("apr", approval_id);
    if (this.pace.early(program + " " + approval_id)) return no("too_many_questions");
    if (!tenant || !id) return no("not_found");
    try {
      const found = await this.turn(tenant, program, bill, async (tx) => {
        const { rows } = await tx.query<{ state: Standing; expires_at: Date }>(
          `SELECT policy.state_of(id,clock_timestamp()) AS state,expires_at FROM policy.approvals
 WHERE id=$1 AND program_id=$2 AND tenant_id=control.scope()`,
          [id, program],
        );
        return rows[0];
      });
      if (!found) return no("not_found");
      const { state, expires_at } = found;
      if (state !== "open" && state !== "agreed") return no(whyOver(state) ?? "approval_ended");
      return {
        schema_version: "1.0",
        approval_id,
        outcome: state,
        expires_at: time(expires_at),
      };
    } catch (e) {
      if (e instanceof Full) return no("too_many_questions");
      throw e;
    }
  }
  async over(
    program: string,
    text: string | undefined,
    value: unknown,
    ctx: Context,
  ): Promise<EndingAnswer> {
    const bill = new Bill(),
      ending = bill.time(() => endingIn(text, value)),
      { attempt_id } = ending;
    const tenant = internal("tnt", ending.tenant_id);
    let outcome: EndingAnswer["outcome"] = "not_found";
    try {
      if (tenant)
        outcome = await this.turn(tenant, program, bill, (tx) =>
          this.note(tx, tenant, program, ending, ctx),
        );
    } catch (e) {
      // This message has no "later" of its own. Whoever sends it sends it again.
      if (e instanceof Full) throw new Problem("service.unavailable");
      throw e;
    }
    this.log.info({ event: "policy.attempt_over", program, attempt_id, outcome });
    return { schema_version: "1.0", attempt_id, outcome };
  }
  private async note(
    tx: PoolClient,
    tenant: string,
    program: string,
    { run_id, attempt_id }: Ending,
    ctx: Context,
  ): Promise<EndingAnswer["outcome"]> {
    await holdAttempt(tx, attempt_id);
    const { rowCount: known } = await tx.query(
      `SELECT 1 FROM policy.things t WHERE t.id=$1 AND t.tenant_id=control.scope() AND t.part_of=$2
 AND EXISTS (SELECT 1 FROM policy.questions q WHERE q.attempt_id=t.id AND q.program_id=$3
  AND q.tenant_id=control.scope() AND q.action IN ('run.create','run.resume'))`,
      [attempt_id, run_id, program],
    );
    if (!known) return "not_found";
    const { rows: held } = await tx.query<{ id: string }>(
      `SELECT id FROM policy.approvals WHERE attempt_id=$1 AND program_id=$2 AND tenant_id=control.scope()
 AND action IN ('run.create','run.resume') AND closed_as IS NULL ORDER BY id FOR UPDATE`,
      [attempt_id, program],
    );
    await tx.query(
      `INSERT INTO policy.endings (tenant_id,attempt_id,run_id,program_id) VALUES ($1,$2,$3,$4)
 ON CONFLICT DO NOTHING`,
      [tenant, attempt_id, run_id, program],
    );
    // After the lock, so that a vote from a moment ago counts.
    const { rows: alive } = await tx.query<{ id: string; hash: string }>(
      `SELECT id,hash FROM policy.approvals WHERE id=ANY($1) AND tenant_id=control.scope()
 AND policy.state_of(id,clock_timestamp()) IN ('open','agreed') ORDER BY id`,
      [held.map(({ id }) => id)],
    );
    for (const { id, hash } of alive) {
      await end(tx, id, "run_ended");
      await append(tx, tenant, {
        actor_type: "service",
        actor_id: program,
        client_id: null,
        session_ref: null,
        action: "policy.request_ended",
        outcome: "allowed",
        reason_code: "run_ended",
        policy_version: null,
        decision_id: null,
        target_type: "approval",
        target: external("apr", id),
        details: { run_id, attempt_id, request_hash: hash },
        correlation_id: ctx.request_id,
      });
    }
    return "noted";
  }
  // One place, one transaction in one organization, and only for a program that is still in the list.
  private async turn<T>(
    tenant: string,
    program: string,
    bill: Bill,
    work: (tx: PoolClient) => Promise<T>,
  ) {
    let leave = () => {};
    try {
      leave = await this.turns.take(tenant);
      return await scoped(this.db, this.retry, { tenant }, async (tx) => {
        if (!(await programOf(tx, program))) throw new Problem("auth.unauthenticated");
        return work(tx);
      });
    } finally {
      this.turns.charge(bill.milliseconds, tenant);
      leave();
    }
  }
}
