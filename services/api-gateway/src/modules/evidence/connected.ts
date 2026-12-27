// Evidence through the store's own process. This turns a request of the API into one of the contract
// (evidence-access-v1.md) and a whole answer back. It decides nothing: whether the person may ask was
// decided before, and whether the answer may be shown is decided after.
import { external } from "../../common/ids";
import type { EvidenceVault } from "../../vault/client";
import type { Operation } from "../../vault/contract";
import { scopeDigest, type Json } from "../../vault/document";
import { utc, type Asker } from "../../vault/request";
import { caseScope } from "../../vault/scope";
import {
  StoreFailure,
  type Attested,
  type CustodyEntry,
  type Envelope,
  type ForensicStore,
  type Released,
} from "./store";
// Within which a second factor counts as given just now, as in the permission matrix.
const recently = 15 * 60;
function asker({ principal: p }: Attested): Asker {
  const user = p.type === "user";
  return {
    type: p.type,
    id: external(user ? "usr" : "svc", p.id),
    session_ref: (user && p.sessionRef) || null,
    client_id: p.client,
    auth_time_utc: p.authTime === undefined ? null : utc(p.authTime * 1000),
    mfa:
      p.mfaAt === undefined
        ? null
        : {
            fresh: Date.now() / 1000 - p.mfaAt <= recently,
            method_class: p.acr === "phr" ? "phishing_resistant" : "otp",
          },
  };
}
interface Item {
  readonly envelope: Envelope;
}
interface Entry {
  readonly custody_id: string;
  readonly recorded_at_utc: string;
  readonly action: string;
  readonly phase: string | null;
  readonly actor: { readonly type: string; readonly id: string };
  readonly access_id: string | null;
  readonly purpose: string | null;
  readonly reason: string | null;
  readonly evidence_count: number | null;
  readonly entry_hash: string;
}
const recorded = (e: Entry): CustodyEntry => ({
  id: e.custody_id,
  recorded_at: e.recorded_at_utc,
  action: e.action,
  phase: e.phase,
  actor: { type: e.actor.type, id: e.actor.id },
  access_id: e.access_id,
  purpose: e.purpose,
  reason: e.reason,
  evidence_count: e.evidence_count,
  entry_hash: e.entry_hash,
});
// Comes with the timeline and the verifier. Nothing is asked until then.
const later = () => Promise.reject(new StoreFailure("operation_unsupported", "refused"));
export function connected(vault: EvidenceVault): ForensicStore {
  async function ask<R, T>(
    at: Attested,
    operation: Operation,
    query: { readonly [name: string]: Json },
    read: (result: R) => Pick<Released<T>, "value" | "evidence_ids" | "accesses">,
  ): Promise<Released<T>> {
    const { tenant_id, case_id, access_id, attempt, scope, purpose, correlation_id } = at;
    const outcome = await vault.ask({
      operation,
      tenant_id,
      case_id,
      scope_version: String(scope.revision),
      scope_digest: scopeDigest(caseScope(tenant_id, case_id, scope)),
      principal: asker(at),
      decision: {
        decision_id: at.decision_id,
        policy_version: at.policy_version,
        approval_id: null,
      },
      purpose,
      reason: null,
      correlation_id,
      access_id,
      idempotency_key: access_id,
      attempt,
      query,
    });
    const { trace, custody_id } = outcome;
    if (!outcome.served) throw new StoreFailure(outcome.code, outcome.ending, trace, custody_id);
    // The answer was refused already if a read came without the record of its release.
    return { ...read(outcome.result as R), custody_id: custody_id!, trace };
  }
  const one = (at: Attested, { evidence_id }: { readonly evidence_id: string }) =>
    ask(at, "evidence.get", { evidence_id }, ({ item }: { readonly item: Item }) => ({
      value: item.envelope,
      evidence_ids: [item.envelope.evidence_id],
    }));
  const moment = (at: string | null) => at && utc(Date.parse(at));
  const sorted = (list: readonly string[] | null) => list && [...new Set(list)].sort();
  return {
    vault: vault.id,
    list: (at, q) =>
      ask(
        at,
        "evidence.list",
        {
          limit: q.limit,
          cursor: q.cursor,
          source_ids: sorted(q.source_ids),
          event_types: sorted(q.event_types),
          ingest_from_utc: moment(q.ingested_from),
          ingest_until_utc: moment(q.ingested_until),
        },
        (r: { readonly items: readonly Item[]; readonly next_cursor: string | null }) => {
          const items = r.items.map((i) => i.envelope);
          return {
            value: { items, next_cursor: r.next_cursor },
            evidence_ids: items.map((e) => e.evidence_id),
          };
        },
      ),
    get: one,
    // The contract knows one way to read a record. Which of the two was asked for is in our own record.
    raw: one,
    custody: (at, { limit, cursor, evidence_id }) =>
      ask(
        at,
        "custody.history",
        { limit, cursor, evidence_id },
        (r: { readonly entries: readonly Entry[]; readonly next_cursor: string | null }) => ({
          value: { items: r.entries.map(recorded), next_cursor: r.next_cursor },
          evidence_ids: [],
          accesses: r.entries.map((e) => e.access_id).filter((id) => id !== null),
        }),
      ),
    timeline: later,
    verify: later,
  };
}
