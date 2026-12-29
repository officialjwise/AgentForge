// Tells the evidence store what each case may look at. Every revision of a scope goes there in order,
// and only what the store has confirmed counts: until then nothing is read for the case. Runs in the
// relay process, with a key of its own. Once a day, and whenever the process starts, both sides are
// compared. When they disagree, the case stops. This never repairs anything: which of the two is right
// is for a person to decide. Each request is on record before the store hears of it, because the store may
// refuse it without a trace. One without an answer says that nobody knows how it ended.
//
// Once the store has confirmed a scope, it is asked which of the sources belong to this organization. In a
// personal workspace nothing is read before it has said so of every one, because one person named them and
// nobody else looked at them. Elsewhere a missing one changes nothing.
//
// A store that does not know an organization yet disagrees with nobody. Its cases wait until somebody has
// enrolled a source of it there.
import { isDeepStrictEqual } from "node:util";
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { trace } from "../common/errors/problem";
import { external, uuid } from "../common/ids";
import { retrySeconds } from "../common/retry";
import type { Config } from "../config/config";
import { scoped, transaction } from "../db/transaction";
import { own, type EvidenceVault, type Outcome } from "./client";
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
const sourcesOf = "case_scope.confirm_sources";
// To a registration the store says this only when it does not know the organization. A case that belongs to
// another one is `not_found`.
const nowhere = "case_not_registered";
// The store cannot show that the records of an organization are intact, or its own.
const broken = "vault_unverified";
interface Task extends Of {
  // Names this request on both sides.
  readonly request: string;
  readonly operation: "case_scope.register" | "case_scope.get" | typeof sourcesOf;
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
interface Sources {
  readonly enrolled: readonly string[];
  readonly missing: readonly string[];
}
interface Answer {
  // It says nothing about the scope: the request was not dealt with, or nobody knows.
  readonly failed: boolean;
  readonly held: Held | null;
  readonly version: string | null;
  readonly code: string | null;
  readonly conflict: string | null;
  readonly custody_id: string | null;
  // Which of the sources belong to the organization, if it was asked that.
  readonly sources: Sources | null;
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
  nowhere,
  "not_found",
  "scope_conflict",
  "scope_revoked",
  "scope_stale",
  "scope_version_unregistered",
];
// Longer than any call. If the process stops in between, somebody else goes on after that.
const lease = "30 seconds";
const again = "1 day";
// A case whose organization the store did not know when it was last asked, before this process began. No other
// one has no try, no comparison and a turn that is still to come.
const waits = "tries=0 AND compared_at IS NULL AND due_at<$1::timestamptz+$2::interval";
const day = 86400_000;
// What an answer says about the scope.
function heard(outcome: Outcome, scope: Scope): Answer {
  const none = { failed: false, held: null, version: null, conflict: null, sources: null };
  if (!outcome.served) {
    const { code, custody_id, registered } = outcome;
    return disagreements.includes(code)
      ? { ...none, version: registered, code, custody_id }
      : { ...none, failed: true, code, custody_id };
  }
  const { registered, open_conflict, sources } = outcome.result as {
    readonly registered: { readonly scope_version: string; readonly scope_digest: string };
    readonly open_conflict?: { readonly conflict_id: string } | null;
    readonly sources?: readonly { readonly source_id: string; readonly enrolled: boolean }[];
  };
  // An answer about other sources than these says nothing. Above all it is not a no.
  if (sources && !isDeepStrictEqual(names(sources), scope.source_ids))
    return { ...none, failed: true, code: own.unusable, custody_id: outcome.custody_id };
  const held = { version: registered.scope_version, digest: registered.scope_digest };
  return {
    ...none,
    held,
    version: held.version,
    code: open_conflict ? "scope_conflict" : null,
    conflict: open_conflict?.conflict_id ?? null,
    custody_id: outcome.custody_id,
    sources: sources
      ? {
          enrolled: names(sources.filter((s) => s.enrolled)),
          missing: names(sources.filter((s) => !s.enrolled)),
        }
      : null,
  };
}
const names = (sources: readonly { readonly source_id: string }[]) =>
  sources.map((s) => s.source_id);
export class Registrations {
  readonly metrics = { confirmed: 0, sourced: 0, compared: 0, stopped: 0, failed: 0, late: 0 };
  // By the clock of the database, which writes the times that are compared with it.
  private since: Date | undefined;
  // Until when the store is not asked about sources, because it does not know that question. It writes each
  // refusal down, and its records are limited, so one refusal a day has to be enough for all cases.
  private spared = 0;
  constructor(
    private readonly db: Pool,
    private readonly cfg: Pick<Config, "retries" | "retryBase" | "retryCap">,
    private readonly vault: EvidenceVault,
    // As which this process speaks. It never speaks for a person.
    private readonly service: string,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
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
      answer = heard(outcome, task.scope);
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
    if (ended === "sourced") this.log.info({ event: "evidence.sources_confirmed", ...about });
    const missing = answer.sources?.missing.length;
    if (missing) this.log.warn({ event: "evidence.sources_not_enrolled", ...about, missing });
    if (task.operation === sourcesOf && answer.code === "operation_unsupported") {
      this.spared = this.now() + day;
      this.log.warn({ event: "evidence.sources_not_supported", ...about });
    }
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
      if (old[0]) return old[0];
      const { rows: waiting } = await tx.query<Of>(
        columns + `stopped_at IS NULL AND ${waits} ORDER BY due_at LIMIT 1`,
        [this.since, again],
      );
      return waiting[0];
    });
  }
  // The case before its place in the queue: whoever changes a scope locks them in this order too.
  private async lock(tx: PoolClient, { id }: Of) {
    const { rows } = await tx.query<{
      newest: number;
      confirmed: number | null;
      sourced: number | null;
    }>(
      `SELECT scope_revision AS newest,registered_revision AS confirmed,
 sources_verified_revision AS sourced FROM control.cases WHERE id=$1 FOR NO KEY UPDATE`,
      [id],
    );
    return rows[0]!;
  }
  // Counts a try and keeps everybody else away from the case meanwhile. Nothing if somebody was faster.
  private async take(tx: PoolClient, { id }: Of) {
    const { rows } = await tx.query<{ vault_id: string | null; tries: number }>(
      `UPDATE control.vault_cases SET tries=tries+1,due_at=now()+$4::interval
 WHERE case_id=$3 AND stopped_at IS NULL AND (due_at<=now() OR (tries=0 AND compared_at<$1) OR (${waits}))
 RETURNING vault_id,tries`,
      [this.since, again, id, lease],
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
    const { newest, confirmed: before, sourced } = await this.lock(tx, of);
    const row = await this.take(tx, of);
    if (!row) return;
    const same = row.vault_id === this.vault.id;
    if (!same) {
      // Whatever was confirmed was confirmed by another store. This one hears everything from the start.
      await this.forget(tx, of);
      await tx.query(
        "UPDATE control.vault_cases SET vault_id=$2,compared_at=NULL WHERE case_id=$1",
        [of.id, this.vault.id],
      );
    }
    const confirmed = same ? before : null,
      waits = confirmed === null || confirmed < newest,
      scope = await this.scope(tx, of, waits ? (confirmed ?? 0) + 1 : confirmed),
      written = this.written(of, scope);
    const operation = waits
      ? "case_scope.register"
      : this.wants(sourced, confirmed) && (await this.holds(tx, of, scope, written.digest))
        ? sourcesOf
        : "case_scope.get";
    const task: Task = {
      ...{ ...of, request: uuid(), operation, confirmed },
      ...{ tries: row.tries, scope, ...written },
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
  private wants(sourced: number | null, confirmed: number) {
    return sourced !== confirmed && this.now() >= this.spared;
  }
  // The question about the sources names a scope, and the store closes a case when it holds that revision
  // with another digest. So it is asked only with one that it has confirmed itself. Otherwise both sides are
  // compared, which changes nothing there.
  private async holds(tx: PoolClient, { id }: Of, { revision }: Scope, digest: string) {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM control.vault_case_answers WHERE case_id=$1 AND held_version=$2 AND vault_id=$3
 AND held_digest=$4 AND result='confirmed' LIMIT 1`,
      [id, String(revision), this.vault.id, digest],
    );
    return !!rowCount;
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
      query: operation === "case_scope.register" ? { case_scope: document, resolution: null } : {},
    });
  }
  private async end(tx: PoolClient, task: Task, answer: Answer): Promise<Ended> {
    const { newest, confirmed, sourced } = await this.lock(tx, task),
      { held, sources } = answer,
      unknown = await this.unknown(tx, task, answer),
      failed = answer.failed || unknown,
      code = answer.code ?? (await this.difference(tx, task, held!, newest));
    if (sources?.missing.length) await this.suspect(tx, task, sources.missing);
    // On record whatever has happened to the case meanwhile. The store may have no trace of it.
    await this.record(tx, task, { ...answer, failed }, code);
    const { rows } = await tx.query<{ vault_id: string; stopped: boolean }>(
      `SELECT vault_id,stopped_at IS NOT NULL AS stopped FROM control.vault_cases
 WHERE case_id=$1 FOR UPDATE`,
      [task.id],
    );
    const { vault_id, stopped } = rows[0]!;
    // While this one waited, another one has stopped the case, or serves another store.
    if (stopped || vault_id !== this.vault.id) return "late";
    if (unknown) {
      // Each question leaves a line in the records of the store, which are limited. So one a day.
      await tx.query(
        "UPDATE control.vault_cases SET tries=0,due_at=now()+$2::interval WHERE case_id=$1",
        [task.id, again],
      );
      return "failed";
    }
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
      await this.forget(tx, task);
      return "stopped";
    }
    // The next question comes in a day, but the one about the sources right after a scope is confirmed.
    const version = Number(held!.version),
      ours = Math.max(version, confirmed ?? 0),
      asks = task.operation !== sourcesOf && this.wants(sourced, ours);
    await tx.query(
      `UPDATE control.vault_cases SET tries=0,compared_at=now(),
 due_at=now()+CASE WHEN $2 THEN interval '0' ELSE $3::interval END WHERE case_id=$1`,
      [task.id, ours < newest || asks, again],
    );
    if (sources && !sources.missing.length && version > (sourced ?? 0)) {
      await tx.query("UPDATE control.cases SET sources_verified_revision=$2 WHERE id=$1", [
        ...[task.id, version],
      ]);
      return "sourced";
    }
    if (version <= (confirmed ?? 0)) return "compared";
    await tx.query("UPDATE control.cases SET registered_revision=$2 WHERE id=$1", [
      ...[task.id, version],
    ]);
    return "confirmed";
  }
  // Whether the store simply does not know this organization yet. If one of its answers, about whichever case,
  // shows that it knew it, then it has lost something, and that is a disagreement. So does an answer that its
  // records are not intact, because somebody may have put an older copy in place since. It can mean the whole
  // store as well. Then a case may stop although nothing is wrong, as it may when two answers cross, and never
  // the reverse. Looked up before this answer is on record, by the cases, because the answers have no index
  // by organization.
  private async unknown(tx: PoolClient, task: Task, { code }: Answer) {
    if (task.operation !== "case_scope.register" || code !== nowhere) return false;
    const { rowCount } = await tx.query(
      `SELECT 1 FROM control.cases c JOIN control.vault_case_answers a ON a.case_id=c.id
 WHERE c.tenant_id=$1 AND a.vault_id=$2 AND (a.result='confirmed' OR (a.result='differs' AND a.code<>$3)
  OR (a.result='failed' AND a.code=$4)) LIMIT 1`,
      [task.tenant_id, this.vault.id, nowhere, broken],
    );
    if (rowCount) return false;
    const case_id = external("case", task.id),
      request_id = external("acc", task.request);
    this.log.warn({ event: "evidence.organization_not_enrolled", case_id, request_id });
    return true;
  }
  // Whatever belonged to an organization once belongs to it for good. If the same store says otherwise
  // later, about whichever case, somebody may have put an older copy of its records in place. That is for a
  // person to look at.
  private async suspect(tx: PoolClient, task: Task, missing: readonly string[]) {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM control.vault_case_answers WHERE tenant_id=$1 AND vault_id=$2
 AND sources_enrolled && $3::text[] LIMIT 1`,
      [task.tenant_id, this.vault.id, missing],
    );
    if (!rowCount) return;
    const case_id = external("case", task.id),
      request_id = external("acc", task.request);
    this.log.error({ event: "security.evidence_source_lost", case_id, request_id });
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
 held_version,held_digest,conflict_id,custody_id,sources_enrolled,sources_missing)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        ...[task.request, task.tenant_id, task.id, this.vault.id, result, code],
        ...[answer.version, answer.held?.digest ?? null, answer.conflict, answer.custody_id],
        ...[answer.sources?.enrolled ?? null, answer.sources?.missing ?? null],
      ],
    );
  }
  private async forget(tx: PoolClient, { id }: Of) {
    await tx.query(
      "UPDATE control.cases SET registered_revision=NULL,sources_verified_revision=NULL WHERE id=$1",
      [id],
    );
  }
}
