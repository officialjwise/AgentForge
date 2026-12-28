// Every request for evidence takes two transactions. The first writes down who asks for what and the
// decision that allows it; only then is the evidence store asked. The second writes down how it
// ended; only then is anything shown. If either cannot be written, nothing is shown. The two stores
// share no transaction, so an attempt that was interrupted in between is closed as unknown later.
import type { PoolClient } from "pg";
import type { Logger } from "pino";
import type { Call } from "../../api/http";
import type { Operation } from "../../api/operation";
import type { Access, Scope } from "../../authz/access";
import { context } from "../../common/correlation/context";
import { canonical, sha256 } from "../../common/crypto";
import { invalidField, Problem, refuse, trace } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { append } from "../../db/audit";
import { scoped } from "../../db/transaction";
import { emit } from "../../outbox/writer";
import { earlier, fits, newestScope, shownSince, type CaseScope, type Shown } from "./scopes";
import { owe, soon } from "./statements";
import { StoreFailure, type Attested, type ForensicStore, type Released } from "./store";
export interface Plan<Q> {
  readonly operation: string;
  readonly query: Q;
  // Reading how evidence was handled does not end with the case. Reading evidence does.
  readonly whileClosed?: boolean;
  // The only records that the answer may be about.
  readonly only?: readonly string[] | null;
}
interface Begun<Q> extends Plan<Q> {
  readonly s: Scope;
  readonly at: Attested;
  readonly id: string;
  readonly attempt: number;
  readonly hash: Buffer;
  // Why the store is not asked at all.
  readonly refusal: StoreFailure | undefined;
  // Records that may be from before this moment are left out.
  readonly since: Date | null;
}
// A caller can do something about a few refusals. Every other one means that nothing can be said
// about the evidence now; its code stays in the record and in the log. Whoever lost the right to ask
// is told what every later request will tell them.
function answerTo({ code }: StoreFailure) {
  if (code === "case_closed") return refuse("resource.conflict", "case_closed");
  if (code === "not_found" || code === ended || code === early)
    return new Problem("resource.not_found");
  if (code === "cursor_invalid") return invalidField("/cursor");
  return new Problem("evidence.store_unavailable");
}
const interrupted = "5 minutes";
// The store released something that does not belong to the case, or that it did not record.
const outside = "outside_case";
// The caller's right to see the answer ended before there was one.
const ended = "access_ended";
// It may be from the time when the organization was somebody's personal workspace.
const early = "personal_time";
export class Accesses {
  constructor(
    private readonly access: Access,
    private readonly store: ForensicStore,
    private readonly log: Logger,
  ) {}
  async ask<O extends Operation, Q extends object, T, W>(
    call: Call<O>,
    plan: (scope: CaseScope) => Plan<Q>,
    send: (store: ForensicStore, at: Attested, query: Q) => Promise<Released<T>>,
    // The records in the answer, to be compared with the case.
    shown: (value: T, query: Q) => readonly Shown[],
    // Turns what the store released into the answer, while the outcome is being written. The answer
    // has to leave out some of the records.
    finish: (
      released: Released<T>,
      begun: Begun<Q>,
      without: ReadonlySet<string>,
    ) => W | Promise<W>,
  ): Promise<W> {
    const { body: begun } = await this.access.run(call, (s) => this.begin(s, plan));
    let released: Released<T> | undefined,
      refused = begun.refusal;
    if (!refused)
      try {
        released = await send(this.store, begun.at, begun.query);
      } catch (e) {
        refused = this.failed(e, begun);
      }
    const { failure, answer } = await this.access.complete(begun.s, async () => {
      const records = refused ? [] : shown(released!.value, begun.query),
        without = begun.since ? earlier(begun.since, records) : new Set<string>();
      const failure =
        refused ??
        (await this.objection(begun, released!, records)) ??
        // Asked for by its ID, a record that would be left out does not exist.
        (begun.only?.some((id) => without.has(id))
          ? new StoreFailure(early, "refused")
          : undefined);
      await this.end(begun, released, failure, without);
      return { failure, answer: failure ? undefined : await finish(released!, begun, without) };
    });
    if (failure) throw answerTo(failure);
    return answer as W;
  }
  // Why something that the store released is not shown after all. The request took time: whoever
  // lost the right to see the answer meanwhile does not get it. The store's record of the release
  // stays as it is, and ours says that nothing was shown.
  private async objection<Q>(
    { s, at, operation, only, whileClosed }: Begun<Q>,
    { evidence_ids, custody_id, accesses = [] }: Released<unknown>,
    shown: readonly Shown[],
  ) {
    const now = await this.access.still(s);
    if (!now) return new StoreFailure(ended, "refused");
    if (now.status === "closed" && !whileClosed) return new StoreFailure("case_closed", "refused");
    if (now.scope_revision !== at.scope.revision)
      return new StoreFailure("scope_changed", "refused");
    // Since the store was asked, both sides turned out to disagree about the scope.
    if (now.registered_revision !== now.scope_revision)
      return new StoreFailure("scope_unconfirmed", "refused");
    const right = fits(at.tenant_id, at.scope, evidence_ids, shown, only);
    if (right && !(await elsewhere(s, accesses))) return;
    this.log.error({
      event: "security.evidence_outside_case",
      request_id: at.correlation_id,
      access_id: at.access_id,
      case_id: at.case_id,
      custody_id,
      operation,
    });
    return new StoreFailure(outside, "failed");
  }
  private async begin<Q extends object>(s: Scope, plan: (scope: CaseScope) => Plan<Q>) {
    const scope = await newestScope(s),
      { operation, query, whileClosed = false, only = null } = plan(scope);
    const id = uuid(),
      attempt = 1,
      { principal, ctx } = s.call;
    const hash = sha256(canonical(["agentforge/control/v1/evidence-query", operation, query]));
    await s.tx.query(
      `INSERT INTO control.evidence_access_records (tenant_id,access_id,attempt,case_id,
 scope_revision,operation,query,query_hash,purpose,actor_type,actor_id,client_id,session_ref,mfa_at,
 decision_id,policy_version,correlation_id,vault_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,to_timestamp($14),$15,$16,$17,$18)`,
      [
        s.tenant,
        id,
        attempt,
        s.case.id,
        scope.revision,
        operation,
        query,
        hash,
        scope.purpose,
        principal.type,
        principal.id,
        principal.client,
        principal.sessionRef ?? null,
        principal.mfaAt ?? null,
        s.decisionId,
        s.decision.policy_version,
        ctx.request_id,
        this.store.vault ?? null,
      ],
    );
    await s.tx.query(
      "INSERT INTO control.evidence_access_open (tenant_id,access_id,attempt) VALUES ($1,$2,$3)",
      [s.tenant, id, attempt],
    );
    s.later();
    const at: Attested = {
      access_id: external("acc", id),
      attempt,
      tenant_id: external("tnt", s.tenant),
      case_id: external("case", s.case.id),
      scope,
      principal,
      decision_id: s.decisionId,
      policy_version: s.decision.policy_version,
      purpose: scope.purpose,
      correlation_id: ctx.request_id,
    };
    const reason = await this.reasonNotToAsk(s, scope, whileClosed),
      refusal = reason && new StoreFailure(reason, "refused");
    const begun = { s, at, id, attempt, operation, query, whileClosed, only, hash, refusal };
    return { ...begun, since: shownSince(s, scope) } as Begun<Q>;
  }
  private async reasonNotToAsk(s: Scope, { revision }: CaseScope, whileClosed: boolean) {
    if (s.case.status === "closed" && !whileClosed) return "case_closed";
    if (s.case.registered_revision !== revision) return "scope_unconfirmed";
    // In a personal workspace one person named the sources and nobody else looked at them.
    if (s.personal && s.case.sources_verified_revision !== revision) return "sources_unverified";
    // After a release that did not belong to the case, nothing more until its scope is confirmed anew.
    const { rowCount } = await s.tx.query(
      `SELECT 1 FROM control.evidence_access_outcomes o JOIN control.evidence_access_records r
 ON r.access_id=o.access_id AND r.attempt=o.attempt
 WHERE o.code='outside_case' AND r.case_id=$1 AND r.scope_revision=$2 LIMIT 1`,
      [s.case.id, revision],
    );
    return rowCount ? "scope_distrusted" : undefined;
  }
  // What the store did not explain itself could mean anything, a release included.
  private failed(e: unknown, { at, operation }: Pick<Begun<object>, "at" | "operation">) {
    if (e instanceof StoreFailure) return e;
    this.log.error({
      event: "evidence.store_error",
      request_id: at.correlation_id,
      access_id: at.access_id,
      operation,
      ...trace(e),
    });
    return new StoreFailure("unexpected_error", "unknown");
  }
  private async end<Q>(
    { s, at, id, attempt, operation, hash }: Begun<Q>,
    released: Released<unknown> | undefined,
    failure: StoreFailure | undefined,
    without: ReadonlySet<string>,
  ) {
    // Somebody has closed this attempt as interrupted already, so nothing may be shown any more.
    if (!(await settle(s.tx, id, attempt))) throw new Problem("evidence.store_unavailable");
    const outcome = failure?.ending ?? "completed",
      ids = failure ? [] : released!.evidence_ids.filter((id) => !without.has(id)),
      trace = released?.trace ?? failure?.trace;
    await s.tx.query(
      `INSERT INTO control.evidence_access_outcomes
 (tenant_id,access_id,attempt,outcome,code,record_count,evidence_ids,custody_id,refusal_custody_id,
 process_end,process_exit,duration_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        s.tenant,
        id,
        attempt,
        outcome,
        failure?.code ?? null,
        ids.length,
        ids,
        released?.custody_id ?? null,
        // What the store wrote down about its own refusal. Ours has none, and is not one of the store.
        failure?.custody_id ?? null,
        trace?.end ?? null,
        trace?.exit ?? null,
        trace?.duration_ms ?? null,
      ],
    );
    if (outcome === "unknown" && this.store.vault)
      await owe(s.tx, { tenant_id: s.tenant, access_id: id, attempt }, failure!.code, soon);
    await s.audit("evidence.accessed", "case", at.case_id, {
      access_id: at.access_id,
      operation,
      outcome,
      record_count: ids.length,
      ...(!failure && without.size && { withheld_count: without.size }),
      scope_revision: at.scope.revision,
      governance: s.personal ? "personal" : "managed",
    });
    await s.emit("evidence.accessed", at.case_id, {
      organization_id: external("org", s.organization.id),
      case_id: at.case_id,
      access_id: at.access_id,
      actor_id: external(s.call.principal.type === "user" ? "usr" : "svc", s.actor),
      operation,
      outcome,
      record_count: ids.length,
      query_hash: "sha256:" + hash.toString("hex"),
      decision_id: at.decision_id,
    });
    if (failure)
      this.log.warn({
        event: "evidence.not_released",
        request_id: at.correlation_id,
        access_id: at.access_id,
        operation,
        outcome,
        reason: failure.code,
      });
  }
  // Closes the attempts that nobody finished, in whichever organization they were made. It does not
  // guess: whether the store released anything is not known here.
  async closeInterrupted() {
    const { db, cfg } = this.access;
    const { rows } = await db.query<Open>(
      `SELECT tenant_id,access_id,attempt FROM control.evidence_access_open
 WHERE since<now()-$1::interval ORDER BY since LIMIT 100`,
      [interrupted],
    );
    for (const open of rows) {
      const access_id = external("acc", open.access_id);
      try {
        await scoped(db, cfg, { tenant: open.tenant_id }, async (tx) => {
          if (await settle(tx, open.access_id, open.attempt)) await closed(tx, open);
        });
        this.log.warn({ event: "evidence.interrupted", access_id });
      } catch (e) {
        this.log.error({ event: "evidence.interrupted_open", access_id, ...trace(e) });
      }
    }
  }
}
interface Open {
  tenant_id: string;
  access_id: string;
  attempt: number;
}
// Whether one of them was for another case, by our own records. The entries of a custody history name
// no case, so this is all that can be noticed here. What another organization or another service asked
// for is not among the records that this transaction sees.
async function elsewhere(s: Scope, accesses: readonly string[]) {
  const ids = accesses.map((id) => internal("acc", id)).filter((id) => id !== undefined);
  if (!ids.length) return false;
  const { rowCount } = await s.tx.query(
    `SELECT 1 FROM control.evidence_access_records WHERE access_id=ANY($1) AND case_id<>$2 LIMIT 1`,
    [ids, s.case.id],
  );
  return rowCount !== 0;
}
// Only one of the two ends an attempt: the request itself or the job that finds it abandoned.
async function settle(tx: PoolClient, id: string, attempt: number) {
  const { rowCount } = await tx.query(
    "DELETE FROM control.evidence_access_open WHERE access_id=$1 AND attempt=$2",
    [id, attempt],
  );
  return rowCount === 1;
}
async function closed(tx: PoolClient, { tenant_id, access_id, attempt }: Open) {
  const { rows } = await tx.query<{
    organization_id: string;
    case_id: string;
    operation: string;
    query_hash: Buffer;
    actor_type: "user" | "service";
    actor_id: string;
    decision_id: string;
    policy_version: string;
    correlation_id: string;
    scope_revision: number;
    vault_id: string | null;
  }>(
    `SELECT c.organization_id,r.vault_id,r.case_id,r.operation,r.query_hash,r.actor_type,r.actor_id,r.decision_id,
 r.policy_version,r.correlation_id,r.scope_revision FROM control.evidence_access_records r
 JOIN control.cases c ON c.id=r.case_id WHERE r.access_id=$1 AND r.attempt=$2`,
    [access_id, attempt],
  );
  const r = rows[0]!,
    outcome = "unknown",
    case_id = external("case", r.case_id),
    actor_id = external(r.actor_type === "user" ? "usr" : "svc", r.actor_id);
  const about = { access_id: external("acc", access_id), operation: r.operation, outcome };
  await tx.query(
    `INSERT INTO control.evidence_access_outcomes (tenant_id,access_id,attempt,outcome,code)
 VALUES ($1,$2,$3,$4,'interrupted')`,
    [tenant_id, access_id, attempt, outcome],
  );
  // The store finished with it long ago, if it was asked at all.
  if (r.vault_id) await owe(tx, { tenant_id, access_id, attempt }, "interrupted", "0 seconds");
  await append(tx, tenant_id, {
    actor_type: "system",
    actor_id: "evidence-access",
    client_id: null,
    session_ref: null,
    action: "evidence.access_interrupted",
    outcome: "allowed",
    reason_code: null,
    policy_version: r.policy_version,
    decision_id: r.decision_id,
    target_type: "case",
    target: case_id,
    details: { ...about, asked_by: actor_id, scope_revision: r.scope_revision },
    correlation_id: r.correlation_id,
  });
  await emit(
    tx,
    tenant_id,
    { ...context({}), request_id: r.correlation_id },
    "evidence.accessed",
    case_id,
    {
      ...about,
      organization_id: external("org", r.organization_id),
      case_id,
      actor_id,
      record_count: 0,
      query_hash: "sha256:" + r.query_hash.toString("hex"),
      decision_id: r.decision_id,
    },
  );
}
