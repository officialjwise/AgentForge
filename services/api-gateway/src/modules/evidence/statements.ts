// What the evidence store has to be told: that nobody knows how one of its releases ended. It accepts
// this only from the service that asked, so the customer API says it, with its own key. The task is
// written together with the unknown outcome and stays until it is done, also when the process stops.
// Each try is on record before the store hears of it, because the store may refuse it without a trace.
// One without an end says that nobody knows how it ended.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { trace } from "../../common/errors/problem";
import { external, uuid } from "../../common/ids";
import { scoped, type Retry } from "../../db/transaction";
import { own, type EvidenceVault, type Outcome } from "../../vault/client";
import { scopeDigest } from "../../vault/document";
import { utc } from "../../vault/request";
import { caseScope } from "../../vault/scope";
import type { CaseScope } from "./scopes";
interface Of {
  readonly tenant_id: string;
  readonly access_id: string;
  readonly attempt: number;
}
// The store would complete a release that is still running after somebody has said how it ended. So this
// waits until a signed request can no longer begin (10 s), what has begun is over (6 s), and 2 s more.
export const soon = "18 seconds";
// Between two tries. A store that is busy or restarting gets time to come back.
const pause = "1 minute";
const most = 3;
export async function owe(tx: PoolClient, of: Of, code: string, wait: string) {
  await tx.query(
    `INSERT INTO control.vault_statements_due (tenant_id,access_id,attempt,statement_id,code,due_at)
 VALUES ($1,$2,$3,$4,$5,now()+$6::interval)`,
    [of.tenant_id, of.access_id, of.attempt, uuid(), code, wait],
  );
}
interface Task extends Of {
  // Names this try on our side alone.
  readonly request: string;
  readonly statement_id: string;
  readonly code: string;
  readonly observed_at: Date;
  readonly tries: number;
}
interface About extends CaseScope {
  readonly case_id: string;
  readonly vault_id: string;
  readonly decision_id: string;
  readonly policy_version: string;
  readonly correlation_id: string;
}
// unsent: the store has certainly heard nothing.
type Result = "recorded" | "stood" | "absent" | "failed" | "unsent";
interface Told {
  readonly result: Result;
  readonly code: string | null;
  readonly custody_id: string | null;
  readonly trace: Outcome["trace"];
}
// The access was one of another store than this service is connected to now.
const elsewhere: Told = {
  result: "unsent",
  code: "another_vault",
  custody_id: null,
  trace: { end: "not_started", exit: null, duration_ms: 0 },
};
// Nobody was there, or every place was taken. That is no try, and there is another one later.
const free: readonly string[] = [own.unreachable, own.busy];
function heard(outcome: Outcome): Told {
  const { trace } = outcome;
  if (outcome.served) {
    const { appended, recorded_custody_id: custody_id } = outcome.result as {
      readonly appended: boolean;
      readonly recorded_custody_id: string;
    };
    return { result: appended ? "recorded" : "stood", code: null, custody_id, trace };
  }
  // It knows no such access of this service, so it released nothing for it.
  if (outcome.code === "not_found")
    return { result: "absent", code: null, custody_id: null, trace };
  const { code } = outcome,
    result = free.includes(code) || code === own.unsigned ? "unsent" : "failed";
  return { result, code, custody_id: null, trace };
}
export class Statements {
  private running: Promise<void> | undefined;
  private stopping = false;
  constructor(
    private readonly db: Pool,
    private readonly retry: Retry,
    private readonly vault: EvidenceVault,
    // As which this service speaks for itself.
    private readonly service: string,
    private readonly log: Logger,
  ) {}
  // One pass at a time in this process. Another process may take some of the tasks.
  tell() {
    return (this.running ??= this.pass().finally(() => (this.running = undefined)));
  }
  // What has begun may finish, and nothing else begins. The other tasks stay.
  async stop() {
    this.stopping = true;
    await this.running;
  }
  private async pass() {
    // While nobody listens, nothing is tried. The tasks stay.
    if (this.stopping || !this.vault.listens) return;
    const { rows } = await this.db.query<Of>(
      `SELECT tenant_id,access_id,attempt FROM control.vault_statements_due
 WHERE due_at<=now() ORDER BY due_at LIMIT 20`,
    );
    for (const of of rows) {
      if (this.stopping) return;
      try {
        await this.one(of);
      } catch (e) {
        const access_id = external("acc", of.access_id);
        this.log.error({ event: "evidence.statement_open", access_id, ...trace(e) });
      }
    }
  }
  private within<T>({ tenant_id }: Of, fn: (tx: PoolClient) => Promise<T>) {
    return scoped(this.db, this.retry, { tenant: tenant_id }, fn);
  }
  private async one(of: Of) {
    const begun = await this.within(of, (tx) => this.begin(tx, of));
    if (!begun) return;
    const { task, about } = begun;
    // Nobody knows how the last try ended, and there is none left. It stays on record like that.
    if (!about) return this.report(task, "failed", "interrupted");
    const told = about.vault_id === this.vault.id ? heard(await this.ask(task, about)) : elsewhere;
    if (await this.within(of, (tx) => this.end(tx, task, told)))
      this.report(task, told.result, told.code);
  }
  private report({ access_id, attempt, tries }: Task, result: Result, code: string | null) {
    this.log[code === null ? "info" : "error"]({
      event: "evidence.statement",
      access_id: external("acc", access_id),
      attempt,
      try: tries,
      result,
      code,
    });
  }
  // A try is counted and written down before the store is asked. So a stop in between uses it up, leaves
  // its trace, and cannot make this service repeat itself for ever.
  private async begin(tx: PoolClient, of: Of) {
    const { rows } = await tx.query<Omit<Task, "request">>(
      `SELECT tenant_id,access_id,attempt,statement_id,code,observed_at,tries
 FROM control.vault_statements_due WHERE access_id=$1 AND attempt=$2 AND due_at<=now() FOR UPDATE`,
      [of.access_id, of.attempt],
    );
    const [due] = rows;
    if (!due) return;
    const request = uuid();
    if (due.tries >= most) {
      await this.done(tx, of);
      return { task: { ...due, request } };
    }
    const tries = due.tries + 1,
      about = await this.about(tx, of);
    await tx.query(
      `UPDATE control.vault_statements_due SET tries=$3,due_at=now()+$4::interval
 WHERE access_id=$1 AND attempt=$2`,
      [of.access_id, of.attempt, tries, pause],
    );
    await tx.query(
      `INSERT INTO control.vault_statement_requests (request_id,tenant_id,access_id,attempt,try,
 statement_id,vault_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        ...[request, due.tenant_id, due.access_id, due.attempt, tries],
        ...[due.statement_id, about.vault_id],
      ],
    );
    return { task: { ...due, tries, request }, about };
  }
  private async about(tx: PoolClient, { access_id, attempt }: Of) {
    const { rows } = await tx.query<About>(
      `SELECT r.case_id,r.vault_id,r.decision_id,r.policy_version,r.correlation_id,s.revision,s.status,
 s.purpose,s.source_ids,s.ingested_from,s.ingested_until,s.evidence_ranges
 FROM control.evidence_access_records r
 JOIN control.case_scopes s ON s.case_id=r.case_id AND s.revision=r.scope_revision
 WHERE r.access_id=$1 AND r.attempt=$2`,
      [access_id, attempt],
    );
    return rows[0]!;
  }
  // The service speaks for itself here. It names the decision that had allowed the access.
  private ask(t: Task, a: About) {
    const tenant_id = external("tnt", t.tenant_id),
      case_id = external("case", a.case_id),
      access_id = external("acc", t.statement_id);
    return this.vault.ask({
      operation: "custody.record_outcome",
      tenant_id,
      case_id,
      scope_version: String(a.revision),
      scope_digest: scopeDigest(caseScope(tenant_id, case_id, a)),
      principal: {
        type: "service",
        id: this.service,
        session_ref: null,
        client_id: "agentforge-api",
        auth_time_utc: null,
        mfa: null,
      },
      decision: {
        decision_id: a.decision_id,
        policy_version: a.policy_version,
        approval_id: null,
      },
      purpose: a.purpose,
      reason: null,
      correlation_id: a.correlation_id,
      access_id,
      idempotency_key: access_id,
      attempt: t.tries,
      query: {
        target_access_id: external("acc", t.access_id),
        target_attempt: t.attempt,
        phase: "outcome_indeterminate",
        outcome_code: t.code,
        observed_at_utc: utc(t.observed_at.getTime()),
      },
    });
  }
  // Says whether this try counts.
  private async end(tx: PoolClient, t: Task, told: Told) {
    const { result, code, custody_id, trace } = told;
    await tx.query(
      `INSERT INTO control.vault_statements (request_id,tenant_id,access_id,attempt,result,code,
 custody_id,process_end,process_exit,duration_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        ...[t.request, t.tenant_id, t.access_id, t.attempt, result, code],
        ...[custody_id, trace.end, trace.exit, trace.duration_ms],
      ],
    );
    if (code !== null && free.includes(code)) {
      await this.giveBack(tx, t);
      return false;
    }
    if (code === null || t.tries >= most) await this.done(tx, t);
    return true;
  }
  // Unless somebody has counted another one meanwhile. The next try is not before the pause is over.
  private async giveBack(tx: PoolClient, { access_id, attempt, tries }: Task) {
    await tx.query(
      `UPDATE control.vault_statements_due SET tries=tries-1
 WHERE access_id=$1 AND attempt=$2 AND tries=$3`,
      [access_id, attempt, tries],
    );
  }
  private async done(tx: PoolClient, { access_id, attempt }: Of) {
    await tx.query("DELETE FROM control.vault_statements_due WHERE access_id=$1 AND attempt=$2", [
      access_id,
      attempt,
    ]);
  }
}
