// Compares what belongs together, once a minute: the chain of the platform's trail with itself and with
// its anchors, and what was decided about customers with what stands in their own trails. The newest
// entry is looked at every time. The rest of the trail is gone through in turns, from the beginning again
// when the end is reached.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { external, internal } from "../../common/ids";
import { see, transaction } from "../../db/transaction";
import { columns, flaws, publish, type Head, type Row } from "../audit";
import { concerning } from "../trails";
import { found, settled, type Finding } from "../findings";
const minute = 60000;
const batch = 1000,
  batches = 5;
// One change can put every entry after it out of order. The first ones say enough.
const enough = 20;
const text = (hash: Buffer) => "sha256:" + hash.toString("hex");
const link = (r: Pick<Row, "seq" | "entry_hash">): Head => ({
  sequence: Number(r.seq),
  entry_hash: text(r.entry_hash),
});
interface Copied {
  readonly audit_id: string;
  readonly kind: "tenant" | "account";
  readonly subject_id: string;
  readonly delivered: boolean;
}
export class Checks {
  readonly metrics = { entries: 0, findings: 0 };
  private next = 0;
  // Up to where the present round has come, and the newest entry of the last time.
  private at: Head | undefined;
  private newest: Head | undefined;
  constructor(
    private readonly db: Pool,
    private readonly log: Logger,
  ) {}
  async step() {
    if (Date.now() < this.next) return false;
    this.next = Date.now() + minute;
    return (await this.compare()) > 0;
  }
  // Says how much is new.
  async compare() {
    const before = this.metrics.findings;
    await this.head();
    for (let i = 0; i < batches && (await this.stretch()); i++);
    await this.waiting();
    return this.metrics.findings - before;
  }
  private async report(tx: PoolClient, finding: Finding) {
    if (await found(tx, this.log, finding)) this.metrics.findings++;
  }
  // An entry that was the newest a minute ago is still there. A trail that was cut is whole in itself.
  private async head() {
    this.newest = await transaction(this.db, async (tx) => {
      if (this.newest) {
        const { sequence, entry_hash: outside } = this.newest;
        const { rows } = await tx.query<Pick<Row, "entry_hash">>(
          "SELECT entry_hash FROM platform.audit_events WHERE seq=$1",
          [sequence],
        );
        const inside = rows[0] ? text(rows[0].entry_hash) : null;
        if (inside !== outside)
          await this.report(tx, {
            kind: "chain_broken",
            target: String(sequence),
            details: { problem: inside ? "rewritten" : "gone", before: outside, now: inside },
          });
      }
      const { rows } = await tx.query<Pick<Row, "seq" | "entry_hash">>(
        "SELECT seq,entry_hash FROM platform.audit_events ORDER BY seq DESC LIMIT 1",
      );
      const last = rows[0] && link(rows[0]);
      // Anchored entries behind the end were there once.
      const { rows: behind } = await tx.query<{ seq: string; entry_hash: Buffer }>(
        "SELECT seq,entry_hash FROM platform.audit_anchors WHERE seq>$1 ORDER BY seq DESC LIMIT 1",
        [last?.sequence ?? 0],
      );
      if (behind[0]) await this.differs(tx, behind[0], undefined);
      return last;
    });
  }
  private differs(tx: PoolClient, a: Pick<Row, "seq" | "entry_hash">, inside: string | undefined) {
    return this.report(tx, {
      kind: "anchor_differs",
      target: a.seq,
      details: {
        problem: inside ? "other_digest" : "entry_gone",
        outside: text(a.entry_hash),
        inside: inside ?? null,
      },
    });
  }
  // Says whether there is more after it.
  private async stretch() {
    const { rows, on } = await transaction(this.db, async (tx) => {
      const { rows } = await tx.query<Row>(
        `SELECT ${columns} FROM platform.audit_events WHERE seq>$1 ORDER BY seq LIMIT $2`,
        [this.at?.sequence ?? 0, batch],
      );
      const entries = rows.map((r) => ({ ...publish(r), entry_hash: text(r.entry_hash) }));
      let count = 0;
      for (const { sequence, problem } of flaws(entries, this.at)) {
        if (++count > enough) break;
        await this.report(tx, {
          kind: "chain_broken",
          target: String(sequence),
          details: {
            problem,
            now: entries.find((e) => e.sequence === sequence)?.entry_hash ?? null,
          },
        });
      }
      await this.anchored(tx, rows);
      await this.arrived(tx, rows);
      return { rows, on: rows.length === batch };
    });
    this.metrics.entries += rows.length;
    this.at = on ? link(rows.at(-1)!) : undefined;
    return on;
  }
  private async anchored(tx: PoolClient, rows: readonly Row[]) {
    const last = rows.at(-1);
    if (!last) return;
    const { rows: anchors } = await tx.query<{ seq: string; entry_hash: Buffer }>(
      "SELECT seq,entry_hash FROM platform.audit_anchors WHERE seq>$1 AND seq<=$2 ORDER BY seq",
      [this.at?.sequence ?? 0, last.seq],
    );
    const inside = new Map(rows.map((r) => [r.seq, text(r.entry_hash)]));
    for (const a of anchors)
      if (inside.get(a.seq) !== text(a.entry_hash)) await this.differs(tx, a, inside.get(a.seq));
  }
  // Every decision about a customer has a record, and every record that was delivered is there.
  private async arrived(tx: PoolClient, rows: readonly Row[]) {
    const { rows: records } = await tx.query<Copied>(
      `SELECT audit_id,kind,subject_id,delivered_at IS NOT NULL AS delivered
 FROM platform.trail_records WHERE audit_id=ANY($1)`,
      [rows.map((r) => r.id)],
    );
    const missing = (audit: string, problem: string, kind: string | null) =>
      this.report(tx, {
        kind: "record_missing",
        target: external("pae", audit),
        details: { problem, kind },
      });
    const recorded = new Set(records.map((r) => r.audit_id));
    for (const r of rows)
      if (
        concerning.has(r.action) &&
        (r.outcome === "allowed" || r.outcome === "approved") &&
        !recorded.has(r.id)
      )
        await missing(r.id, "never_written", null);
    const subjects = new Map<string, Copied[]>();
    for (const r of records)
      if (r.delivered) {
        const key = r.kind + r.subject_id;
        subjects.set(key, [...(subjects.get(key) ?? []), r]);
      }
    for (const copies of subjects.values()) {
      const { kind, subject_id } = copies[0]!;
      const ids = copies.map((r) => external("pae", r.audit_id));
      const there = new Set(await this.standing(tx, kind, subject_id, ids));
      for (const [i, r] of copies.entries())
        if (!there.has(ids[i]!)) await missing(r.audit_id, "gone", kind);
    }
  }
  // Which of these the trail of a tenant or a person has.
  private async standing(tx: PoolClient, kind: Copied["kind"], subject: string, ids: string[]) {
    await see(tx, kind === "tenant" ? { tenant: subject } : { actor: subject });
    const { rows } =
      kind === "tenant"
        ? await tx.query<{ id: string }>(
            `SELECT details->>'platform_record' AS id FROM control.audit_events
 WHERE tenant_id=$1 AND actor_type='platform' AND details->>'platform_record'=ANY($2)`,
            [subject, ids],
          )
        : await tx.query<{ id: string }>(
            `SELECT details->>'platform_record' AS id FROM control.account_events
 WHERE user_id=$1 AND details ? 'platform_record' AND details->>'platform_record'=ANY($2)`,
            [subject, ids],
          );
    return rows.map((r) => r.id);
  }
  // What should have arrived ten minutes ago. It is reported while it waits and settled once it is there.
  private async waiting() {
    await transaction(this.db, async (tx) => {
      const { rows: open } = await tx.query<{ target: string }>(
        "SELECT target FROM platform.findings WHERE kind='record_overdue' AND resolved_at IS NULL",
      );
      const named = (prefix: "pae" | "sup") =>
        open.flatMap(({ target }) => internal(prefix, target) ?? []);
      const { rows: records } = await tx.query<{ id: string }>(
        `SELECT DISTINCT audit_id AS id FROM platform.trail_records
 WHERE delivered_at IS NULL AND audit_id=ANY($1)`,
        [named("pae")],
      );
      const { rows: reads } = await tx.query<{ id: string }>(
        `SELECT DISTINCT grant_id AS id FROM control.support_reads
 WHERE copied_at IS NULL AND grant_id=ANY($1)`,
        [named("sup")],
      );
      const still = new Set([
        ...records.map((r) => external("pae", r.id)),
        ...reads.map((r) => external("sup", r.id)),
      ]);
      await settled(
        tx,
        "record_overdue",
        open.flatMap(({ target }) => (still.has(target) ? [] : [target])),
      );
      // One that failed is tried again within minutes, so what waits for a later date is not looked at.
      const { rows: late } = await tx.query<{ id: string; attempts: number }>(
        `SELECT audit_id AS id,attempts FROM platform.trail_records
 WHERE delivered_at IS NULL AND available_at<now()+interval '1 hour'
  AND (attempts>=8 OR available_at<now()-interval '10 minutes') ORDER BY available_at LIMIT 100`,
      );
      for (const { id, attempts } of late)
        await this.report(tx, {
          kind: "record_overdue",
          target: external("pae", id),
          details: { problem: "not_delivered", attempts },
        });
      const { rows: unread } = await tx.query<{ id: string }>(
        `SELECT DISTINCT grant_id AS id FROM (SELECT grant_id FROM control.support_reads
 WHERE copied_at IS NULL AND read_at<now()-interval '10 minutes' ORDER BY read_at LIMIT 100) s`,
      );
      for (const { id } of unread)
        await this.report(tx, {
          kind: "record_overdue",
          target: external("sup", id),
          details: { problem: "reads_not_copied" },
        });
    });
  }
}
