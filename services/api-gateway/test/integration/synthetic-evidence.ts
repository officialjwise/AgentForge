// An evidence store inside the test process, holding the synthetic envelopes that the evidence
// contract publishes as examples. It exists only for tests: the start-up code brings no store, and
// no setting of the product selects this one. Changing an envelope breaks its hash and its
// signature, which nothing here claims to check.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { external } from "../../src/common/ids";
import type { CaseScope } from "../../src/modules/evidence/scopes";
import {
  StoreFailure,
  type Attested,
  type Envelope,
  type EvidenceQuery,
  type ForensicStore,
  type Listing,
  type Page,
  type Released,
} from "../../src/modules/evidence/store";
const examples = ["process", "file", "network", "lifecycle", "process-bounded-time"].map(
  (name) =>
    JSON.parse(
      readFileSync(
        `../../packages/contracts/fixtures/evidence/envelope/valid/${name}.envelope.json`,
        "utf8",
      ),
    ) as Envelope,
);
export const source = "synthetic-collector-0001";
// The beginning of the time span that a time and its error describe.
const first = (time: unknown, error: unknown) =>
  time === null ? null : new Date(Date.parse(String(time)) - Number(error ?? 0)).toISOString();
export interface Asked {
  readonly operation: keyof ForensicStore;
  readonly at: Attested;
  readonly query: object;
}
export type SyntheticStore = ReturnType<typeof syntheticStore>;
export function syntheticStore() {
  const held = new Map<string, Envelope[]>();
  const asked: Asked[] = [];
  const state = {
    // Runs once a request has arrived and before the answer. It may fail in place of the store.
    during: undefined as ((asked: Asked) => unknown) | undefined,
  };
  function add(tenant_id: string, changes: Partial<Envelope> = {}) {
    const all = held.get(tenant_id) ?? [];
    held.set(tenant_id, all);
    const record: Envelope = {
      ...examples[all.length % examples.length]!,
      tenant_id,
      evidence_id: external("evd"),
      source_sequence: String(all.length + 1),
      ...changes,
    };
    all.push(record);
    return record;
  }
  // The store enforces the scope itself. It is not enough that the caller stays inside it.
  function visible({ tenant_id, scope }: Attested) {
    const inside = ({ source_id, evidence_id, ingest_time_utc }: Envelope, s: CaseScope) => {
      const at = Date.parse(String(ingest_time_utc));
      return (
        s.source_ids.includes(String(source_id)) &&
        (!s.ingested_from || at >= s.ingested_from.getTime()) &&
        (!s.ingested_until || at < s.ingested_until.getTime()) &&
        (!s.evidence_ranges ||
          s.evidence_ranges.some(
            (r) => r.first_evidence_id <= evidence_id && evidence_id <= r.last_evidence_id,
          ))
      );
    };
    return (held.get(tenant_id) ?? []).filter((e) => inside(e, scope));
  }
  function paged<T>(all: readonly T[], { limit, cursor }: Page): Listing<T> {
    const from = cursor ? Number(Buffer.from(cursor, "base64url").toString()) : 0;
    if (!Number.isInteger(from)) throw new StoreFailure("cursor_invalid", "refused");
    const next = from + limit;
    return {
      items: all.slice(from, next),
      next_cursor: next < all.length ? Buffer.from(String(next)).toString("base64url") : null,
    };
  }
  const answer =
    <Q extends object, T>(
      operation: keyof ForensicStore,
      find: (at: Attested, query: Q) => { value: T; ids?: string[] },
    ) =>
    async (at: Attested, query: Q): Promise<Released<T>> => {
      const request = { operation, at, query };
      asked.push(request);
      await state.during?.(request);
      const { value, ids = [] } = find(at, query);
      return { custody_id: "cus_" + external("evd").slice(4), evidence_ids: ids, value };
    };
  const one = (at: Attested, id: string) => {
    const found = visible(at).find((e) => e.evidence_id === id);
    if (!found) throw new StoreFailure("not_found", "refused");
    return found;
  };
  const all = (items: readonly Envelope[]) => items.map((e) => e.evidence_id);
  const store: ForensicStore = {
    list: answer("list", (at, q: EvidenceQuery) => {
      const matching = visible(at).filter((e) => {
        const time = Date.parse(String(e.ingest_time_utc));
        return (
          (!q.source_ids || q.source_ids.includes(String(e.source_id))) &&
          (!q.event_types || q.event_types.includes(String(e.event_type))) &&
          (!q.ingested_from || time >= Date.parse(q.ingested_from)) &&
          (!q.ingested_until || time < Date.parse(q.ingested_until))
        );
      });
      const value = paged(matching, q);
      return { value, ids: all(value.items) };
    }),
    get: answer("get", (at, { evidence_id }: { evidence_id: string }) => ({
      value: one(at, evidence_id),
      ids: [evidence_id],
    })),
    raw: answer("raw", (at, { evidence_id }: { evidence_id: string }) => ({
      value: one(at, evidence_id),
      ids: [evidence_id],
    })),
    timeline: answer("timeline", (at, q: Page) => {
      const { items, next_cursor } = paged(visible(at), q);
      const entries = items.map((e) => ({
        kind: "evidence",
        evidence_id: e.evidence_id,
        source_id: String(e.source_id),
        event_type: String(e.event_type),
        lane: String(e.source_id),
        earliest:
          first(e.event_time_utc, e.time_uncertainty_ms) ??
          first(e.observed_time_utc, e.observed_time_uncertainty_ms),
        latest: null,
        time_basis: "observed",
        order_basis: "sequence",
        unordered_group: null,
      }));
      return { value: { items: entries, next_cursor }, ids: all(items) };
    }),
    custody: answer("custody", (at, q: Page & { evidence_id: string | null }) => {
      const records = visible(at).filter((e) => !q.evidence_id || e.evidence_id === q.evidence_id);
      const { items, next_cursor } = paged(records, q);
      const entries = items.map((e) => ({
        id: "cus_" + e.evidence_id.slice(4),
        recorded_at: String(e.ingest_time_utc),
        action: "acquisition",
        phase: null,
        actor: { type: "vault", id: "synthetic-vault" },
        access_id: null,
        purpose: null,
        reason: null,
        evidence_count: 1,
        entry_hash: "sha256:" + randomBytes(32).toString("hex"),
      }));
      return { value: { items: entries, next_cursor } };
    }),
    verify: answer("verify", (at, { evidence_ids }: { evidence_ids: readonly string[] | null }) => {
      const some = evidence_ids ? evidence_ids.map((id) => one(at, id)) : visible(at);
      return {
        value: {
          verdict: "incomplete" as const,
          summary: { verified: some.length, warning: 0, unverifiable: 1, failed: 0 },
          report_digest: "sha256:" + randomBytes(32).toString("hex"),
        },
        ids: all(some).slice(0, 100),
      };
    }),
  };
  return Object.assign(store, { add, asked, state });
}
