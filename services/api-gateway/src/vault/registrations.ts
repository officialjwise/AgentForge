// Tells the evidence store what each case may look at. Every revision of a scope goes there in order,
// and only what the store has confirmed counts: until then nothing is read for the case. Runs in the
// relay process, with a key of its own. Once a day, and whenever the process starts, both sides are
// compared. When they disagree, the case stops. This never repairs anything: which of the two is right
// is for a person to decide. Each request is on record before the store hears of it, because the store may
// refuse it without a trace. One without an answer says that nobody knows how it ended.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { trace } from "../common/errors/problem";
import { external, uuid } from "../common/ids";
import { retrySeconds } from "../common/retry";
import type { Config } from "../config/config";
import { scoped, transaction } from "../db/transaction";
import type { EvidenceVault, Outcome } from "./client";
import { scopeDigest, type Json } from "./document";
import { caseScope, type Terms } from "./scope";
interface Of {
  readonly id: string;
  readonly tenant_id: string;
}
interface Scope extends Terms {
  readonly decision_id: string;
  readonly policy_version: string;
}
interface Task extends Of {
  // Names this request on both sides.
  readonly request: string;
  readonly operation: "case_scope.register" | "case_scope.get";
  // What the store had confirmed when this began.
  readonly confirmed: number | null;
  readonly tries: number;
  readonly scope: Scope;
  readonly document: Json;
  readonly digest: string;
}
// What the store says it holds.
interface Held {
  readonly version: string;
  readonly digest: string;
}
interface Answer {
  // It says nothing about the scope: the request was not dealt with, or nobody knows.
  readonly failed: boolean;
  readonly held: Held | null;
  readonly version: string | null;
  readonly code: string | null;
  readonly conflict: string | null;
  readonly custody_id: string | null;
}
type Ended = keyof Registrations["metrics"];
// How this service names a difference that it found itself. The contract has none of these.
export const differences = {
  // It holds a revision that does not exist here, or no longer one that it had confirmed.
  ahead: "vault_ahead",
  behind: "vault_behind",
  digest: "scope_digest_differs",
} as const;
// Refusals that say what the store holds. Every other one says that this request was not dealt with.
const disagreements: readonly string[] = [
  "case_not_registered",
  "not_found",
  "scope_conflict",
  "scope_revoked",
  "scope_stale",
  "scope_version_unregistered",
];
// Longer than any call. If the process stops in between, somebody else goes on after that.
const lease = "30 seconds";
const again = "1 day";
// What an answer says about the scope.
function heard(outcome: Outcome): Answer {
  const none = { failed: false, held: null, version: null, conflict: null };
  if (!outcome.served) {
    const { code, custody_id, registered } = outcome;
    return disagreements.includes(code)
      ? { ...none, version: registered, code, custody_id }
      : { ...none, failed: true, code, custody_id };
  }
  const { registered, open_conflict } = outcome.result as {
    readonly registered: { readonly scope_version: string; readonly scope_digest: string };
    readonly open_conflict?: { readonly conflict_id: string } | null;
  };
  const held = { version: registered.scope_version, digest: registered.scope_digest };
  return {
    ...none,
    held,
    version: held.version,
    code: open_conflict ? "scope_conflict" : null,
    conflict: open_conflict?.conflict_id ?? null,
    custody_id: outcome.custody_id,
  };
}
export class Registrations {
  readonly metrics = { confirmed: 0, compared: 0, stopped: 0, failed: 0, late: 0 };
  // By the clock of the database, which writes the times that are compared with it.
  private since: Date | undefined;
  constructor(
    private readonly db: Pool,
    private readonly cfg: Pick<Config, "retries" | "retryBase" | "retryCap">,
    private readonly vault: EvidenceVault,
    // As which this process speaks. It never speaks for a person.
    private readonly service: string,
    private readonly log: Logger,
  ) {}
  // One request to the store. Says whether there may be more to do.
  async step() {
    // While nobody listens, no try is used up. Everything waits.
    if (!this.vault.listens) return false;
    const of = await this.next();
    if (!of) return false;
    let task: Task | undefined;
    try {
      task = await this.within(of, (tx) => this.begin(tx, of));
    } catch (e) {
      // Its try was undone with the rest. Without a pause it would come first again every time, and no
      // other case would ever be next. If the database is away, this fails as well.
      await this.within(of, (tx) => this.postpone(tx, of));
      this.metrics.failed++;
      const case_id = external("case", of.id);
      this.log.error({ event: "evidence.scope_not_prepared", case_id, ...trace(e) });
      return true;
    }
    // Somebody else was faster.
    if (!task) return true;
    const outcome = await this.ask(task),
      answer = heard(outcome);
    const ended = await this.within(of, (tx) => this.end(tx, task, answer));
    this.metrics[ended]++;
    const about = {
      case_id: external("case", of.id),
      request_id: external("acc", task.request),
      operation: task.operation,
      revision: task.scope.revision,
      held_version: answer.version,
    };
    if (ended === "stopped") this.log.error({ event: "security.evidence_scope_differs", ...about });
    if (ended === "confirmed") this.log.info({ event: "evidence.scope_confirmed", ...about });
    return true;
  }
  private within<T>({ tenant_id }: Of, fn: (tx: PoolClient) => Promise<T>) {
    return scoped(this.db, this.cfg, { tenant: tenant_id }, fn);
  }
  // Changes first. Comparing what was confirmed before this process began has time.
  private next() {
    return transaction(this.db, async (tx) => {
      this.since ??= (await tx.query<{ now: Date }>("SELECT now()")).rows[0]!.now;
      const columns = "SELECT case_id AS id,tenant_id FROM control.vault_cases WHERE ";
      const { rows } = await tx.query<Of>(
        columns + "stopped_at IS NULL AND due_at<=now() ORDER BY due_at LIMIT 1",
      );
      if (rows[0]) return rows[0];
      const { rows: old } = await tx.query<Of>(
        columns + "stopped_at IS NULL AND tries=0 AND compared_at<$1 ORDER BY compared_at LIMIT 1",
        [this.since],
      );
      return old[0];
    });
  }
  // The case before its place in the queue: whoever changes a scope locks them in this order too.
  private async lock(tx: PoolClient, { id }: Of) {
    const { rows } = await tx.query<{ newest: number; confirmed: number | null }>(
      `SELECT scope_revision AS newest,registered_revision AS confirmed FROM control.cases
 WHERE id=$1 FOR NO KEY UPDATE`,
      [id],
    );
    return rows[0]!;
  }
  // Counts a try and keeps everybody else away from the case meanwhile. Nothing if somebody was faster.
  private async take(tx: PoolClient, { id }: Of) {
    const { rows } = await tx.query<{ vault_id: string | null; tries: number }>(
      `UPDATE control.vault_cases SET tries=tries+1,due_at=now()+$2::interval
 WHERE case_id=$1 AND stopped_at IS NULL AND (due_at<=now() OR (tries=0 AND compared_at<$3))
 RETURNING vault_id,tries`,
      [id, lease, this.since],
    );
    return rows[0];
  }
  private async pause(tx: PoolClient, { id }: Of, tries: number) {
    await tx.query(
      "UPDATE control.vault_cases SET due_at=now()+$2*interval '1 second' WHERE case_id=$1",
      [id, retrySeconds(tries, this.cfg.retryCap)],
    );
  }
  private async postpone(tx: PoolClient, of: Of) {
    const row = await this.take(tx, of);
    if (row) await this.pause(tx, of, row.tries);
  }
  private async begin(tx: PoolClient, of: Of): Promise<Task | undefined> {
    const { newest, confirmed: before } = await this.lock(tx, of);
    const row = await this.take(tx, of);
    if (!row) return;
    const same = row.vault_id === this.vault.id;
    if (!same) {
      // Whatever was confirmed was confirmed by another store. This one hears everything from the start.
      await this.confirm(tx, of, null);
      await tx.query(
        "UPDATE control.vault_cases SET vault_id=$2,compared_at=NULL WHERE case_id=$1",
        [of.id, this.vault.id],
      );
    }
    const confirmed = same ? before : null,
      waits = confirmed === null || confirmed < newest,
      scope = await this.scope(tx, of, waits ? (confirmed ?? 0) + 1 : confirmed);
    const task: Task = {
      ...{ ...of, request: uuid() },
      ...{ operation: waits ? "case_scope.register" : "case_scope.get", confirmed },
      ...{ tries: row.tries, scope, ...this.written(of, scope) },
    };
    await tx.query(
      `INSERT INTO control.vault_case_requests (request_id,tenant_id,case_id,vault_id,operation,try,
 revision,digest) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        ...[task.request, task.tenant_id, task.id, this.vault.id, task.operation, task.tries],
        ...[scope.revision, task.digest],
      ],
    );
    return task;
  }
  private async scope(tx: PoolClient, { id }: Of, revision: number) {
    const { rows } = await tx.query<Scope>(
      `SELECT revision,status,purpose,source_ids,ingested_from,ingested_until,evidence_ranges,
 decision_id,policy_version FROM control.case_scopes WHERE case_id=$1 AND revision=$2`,
      [id, revision],
    );
    return rows[0]!;
  }
  private written(of: Of, scope: Terms) {
    const document = caseScope(external("tnt", of.tenant_id), external("case", of.id), scope);
    return { document, digest: scopeDigest(document) };
  }
  // The decision is the one that allowed the change. The store records it with the scope.
  private ask({ id, tenant_id, request, operation, scope, document, digest }: Task) {
    const access_id = external("acc", request);
    return this.vault.ask({
      operation,
      tenant_id: external("tnt", tenant_id),
      case_id: external("case", id),
      scope_version: String(scope.revision),
      scope_digest: digest,
      principal: {
        type: "service",
        id: this.service,
        session_ref: null,
        client_id: "agentforge-relay",
        auth_time_utc: null,
        mfa: null,
      },
      decision: {
        decision_id: scope.decision_id,
        policy_version: scope.policy_version,
        approval_id: null,
      },
      purpose: scope.purpose,
      reason: null,
      correlation_id: external("req"),
      access_id,
      idempotency_key: access_id,
      attempt: 1,
      query: operation === "case_scope.get" ? {} : { case_scope: document, resolution: null },
    });
  }
  private async end(tx: PoolClient, task: Task, answer: Answer): Promise<Ended> {
    const { newest, confirmed } = await this.lock(tx, task),
      { failed, held } = answer,
      code = answer.code ?? (await this.difference(tx, task, held!, newest));
    // On record whatever has happened to the case meanwhile. The store may have no trace of it.
    await this.record(tx, task, answer, code);
    const { rows } = await tx.query<{ vault_id: string; stopped: boolean }>(
      `SELECT vault_id,stopped_at IS NOT NULL AS stopped FROM control.vault_cases
 WHERE case_id=$1 FOR UPDATE`,
      [task.id],
    );
    const { vault_id, stopped } = rows[0]!;
    // While this one waited, another one has stopped the case, or serves another store.
    if (stopped || vault_id !== this.vault.id) return "late";
    if (failed) {
      // The store takes the same revision twice, so asking again does no harm.
      await this.pause(tx, task, task.tries);
      return "failed";
    }
    if (code) {
      await tx.query(
        "UPDATE control.vault_cases SET stopped_at=now(),stopped_code=$2 WHERE case_id=$1",
        [task.id, code],
      );
      await this.confirm(tx, task, null);
      return "stopped";
    }
    const version = Number(held!.version),
      ours = Math.max(version, confirmed ?? 0);
    await tx.query(
      `UPDATE control.vault_cases SET tries=0,compared_at=now(),
 due_at=now()+CASE WHEN $2 THEN interval '0' ELSE $3::interval END WHERE case_id=$1`,
      [task.id, ours < newest, again],
    );
    if (version <= (confirmed ?? 0)) return "compared";
    await this.confirm(tx, task, version);
    return "confirmed";
  }
  // The store answers a revision that is sent again with the newest one, so it can hold any of ours.
  private async difference(tx: PoolClient, task: Task, held: Held, newest: number) {
    const version = BigInt(held.version);
    if (version > newest) return differences.ahead;
    if (version < (task.confirmed ?? 1)) return differences.behind;
    const { digest } =
      Number(version) === task.scope.revision
        ? task
        : this.written(task, await this.scope(tx, task, Number(version)));
    return digest === held.digest ? null : differences.digest;
  }
  private async record(tx: PoolClient, task: Task, answer: Answer, code: string | null) {
    const result = answer.failed ? "failed" : code ? "differs" : "confirmed";
    await tx.query(
      `INSERT INTO control.vault_case_answers (request_id,tenant_id,case_id,vault_id,result,code,
 held_version,held_digest,conflict_id,custody_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        ...[task.request, task.tenant_id, task.id, this.vault.id, result, code],
        ...[answer.version, answer.held?.digest ?? null, answer.conflict, answer.custody_id],
      ],
    );
  }
  private async confirm(tx: PoolClient, { id }: Of, revision: number | null) {
    await tx.query("UPDATE control.cases SET registered_revision=$2 WHERE id=$1", [id, revision]);
  }
}
