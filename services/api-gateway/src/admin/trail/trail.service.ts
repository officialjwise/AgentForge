import type { Logger } from "pino";
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { instant } from "../../common/time";
import { columns, firstBroken, publish, type Row } from "../audit";
import type { Desk, Duty } from "../authz/desk";
import type { Governance } from "../governance";
import { last, organization } from "../ports/customers";
import { colleagueOf } from "../staff/people";
import { compose, type Anchor } from "./document";
import type {
  closeFinding,
  downloadExport,
  getEntry,
  listEntries,
  listExports,
  listFindings,
  requestExport,
  verifyTrail,
} from "./operations";
interface ExportRow {
  readonly id: string;
  readonly approval_id: string;
  readonly first_seq: string;
  readonly last_seq: string;
  readonly with_reasons: boolean;
  readonly requested_by: string;
  readonly name: string | null;
  readonly approved_at: Date;
  readonly expires_at: Date;
}
const exportColumns = `x.id,x.approval_id,x.first_seq,x.last_seq,x.with_reasons,x.requested_by,
 coalesce(u.display_name,u.name) AS name,x.approved_at,x.expires_at`;
interface FindingRow {
  readonly id: string;
  readonly kind:
    | "chain_broken"
    | "anchor_differs"
    | "anchor_overdue"
    | "record_missing"
    | "record_overdue"
    | "factor_unknown"
    | "provider_work_failed"
    | "customer_not_told";
  readonly target: string;
  readonly found_at: Date;
  readonly resolved_at: Date | null;
  readonly details: Record<string, unknown>;
}
const findingColumns = "id,kind,target,found_at,resolved_at,details";
const text = (hash: Buffer) => "sha256:" + hash.toString("hex");
const sealed = (r: Row) => ({ ...publish(r), entry_hash: text(r.entry_hash) });
const link = (r: Row) => ({ sequence: Number(r.seq), entry_hash: text(r.entry_hash) });
const wireFinding = (f: FindingRow) => ({
  id: external("fnd", f.id),
  kind: f.kind,
  target_id: f.target,
  found_at: f.found_at.toISOString(),
  closed_at: f.resolved_at?.toISOString() ?? null,
  details: f.details,
});
// The bigint after the last possible entry, so every list has a bound.
const beyond = "9223372036854775807";
export class TrailService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
    private readonly log: Logger,
  ) {}
  // What the actors are called now.
  private async names(d: Duty, rows: readonly Row[]) {
    const ids = [...new Set(rows.map((r) => r.actor_id))].flatMap((a) => internal("stf", a) ?? []);
    const { rows: found } = await d.tx.query<{ id: string; name: string | null }>(
      "SELECT id,coalesce(display_name,name) AS name FROM platform.users WHERE id=ANY($1::uuid[])",
      [ids],
    );
    return new Map(found.map((r) => [external("stf", r.id), r.name]));
  }
  // Roles without the whole trail see what they did themselves.
  private only(d: Duty) {
    return d.decision?.verb === "own" ? external("stf", d.actor) : null;
  }
  list(call: Call<typeof listEntries>) {
    const { query: q } = call;
    const from = q.from ? instant(q.from, "/from") : null,
      to = q.to ? instant(q.to, "/to") : null;
    return this.desk.run(call, async (d) => {
      const own = this.only(d);
      const about =
        q.organization_id && (await organization(d.tx, internal("org", q.organization_id)!));
      let known = new Map<string, string | null>();
      return paginate(
        this.desk.cfg,
        call,
        async (after, limit) => {
          if (q.organization_id && !about) return [];
          const { rows } = await d.tx.query<Row>(
            `SELECT ${columns} FROM platform.audit_events WHERE seq<$1
 AND ($3::text IS NULL OR actor_id=$3) AND ($4::text IS NULL OR actor_id=$4)
 AND ($5::text IS NULL OR action=$5 OR starts_with(action,$5||'.'))
 AND ($6::text IS NULL OR outcome=$6) AND ($7::text IS NULL OR target=$7)
 AND ($8::uuid IS NULL OR tenant_id=$8) AND ($9::text IS NULL OR authority=$9)
 AND ($10::timestamptz IS NULL OR occurred_at>=$10) AND ($11::timestamptz IS NULL OR occurred_at<$11)
 ORDER BY seq DESC LIMIT $2`,
            [
              after ?? beyond,
              limit,
              own,
              q.actor_id ?? null,
              q.action ?? null,
              q.outcome ?? null,
              q.target_id ?? null,
              about ? about.tenant_id : null,
              q.authority ?? null,
              from,
              to,
            ],
          );
          known = await this.names(d, rows);
          return rows;
        },
        (r) => r.seq,
        (r) => ({ ...sealed(r), actor_name: known.get(r.actor_id) ?? null }),
      );
    });
  }
  read(call: Call<typeof getEntry>) {
    return this.desk.run(call, async (d) => {
      const { rows } = await d.tx.query<Row>(
        `SELECT ${columns} FROM platform.audit_events WHERE id=$1`,
        [internal("pae", call.params.audit_id)],
      );
      const own = this.only(d);
      const [found] = rows;
      if (!found || (own && found.actor_id !== own)) throw new Problem("resource.not_found");
      return {
        ...sealed(found),
        actor_name: (await this.names(d, rows)).get(found.actor_id) ?? null,
      };
    });
  }
  private async anchors(d: Duty, after: number, until: number, limit: number) {
    const { rows } = await d.tx.query<{ seq: string; entry_hash: Buffer; anchored_at: Date }>(
      `SELECT seq,entry_hash,anchored_at FROM platform.audit_anchors WHERE seq>$1 AND seq<=$2
 ORDER BY seq LIMIT $3`,
      [after, until, limit],
    );
    return rows.map((r): Anchor => ({
      sequence: Number(r.seq),
      entry_hash: text(r.entry_hash),
      anchored_at: r.anchored_at.toISOString(),
    }));
  }
  verify(call: Call<typeof verifyTrail>) {
    const { after, after_hash, limit = 1000 } = call.query;
    if ((after === undefined) !== (after_hash === undefined))
      throw new Problem("request.validation_failed", [
        { pointer: after ? "/after_hash" : "/after", code: "required" },
      ]);
    return this.desk.run(call, async (d) => {
      const { rows: newest } = await d.tx.query<Row>(
        `SELECT ${columns} FROM platform.audit_events ORDER BY seq DESC LIMIT 1`,
      );
      const head = newest[0]!;
      const { rows: begin } = await d.tx.query<Row>(
        `SELECT ${columns} FROM platform.audit_events WHERE seq=$1`,
        [after ?? 0],
      );
      const start = begin[0] && link(begin[0]);
      const lost = after !== undefined && start?.entry_hash !== after_hash;
      const { rows } = lost
        ? { rows: [] }
        : await d.tx.query<Row>(
            `SELECT ${columns} FROM platform.audit_events WHERE seq>$1 AND seq<=$2 ORDER BY seq LIMIT $3`,
            [after ?? 0, head.seq, limit],
          );
      const broken = lost ? after : firstBroken(rows.map(sealed), start);
      const good =
        broken === undefined ? rows : rows.slice(0, Math.max(0, broken - (after ?? 0) - 1));
      const end = good.at(-1),
        at = end ? link(end) : lost ? undefined : start;
      const anchors = await this.anchors(d, after ?? 0, at?.sequence ?? 0, 1000);
      const hashes = new Map(good.map((r) => [Number(r.seq), text(r.entry_hash)]));
      const other = anchors.find((a) => hashes.get(a.sequence) !== a.entry_hash);
      if (broken !== undefined || other)
        this.log.error({
          event: "security.platform_audit_chain_broken",
          request_id: call.ctx.request_id,
          sequence: broken ?? other!.sequence,
          anchor: !!other,
        });
      const newestAnchor = anchors.at(-1);
      return {
        valid: broken === undefined && !other,
        checked: good.length,
        last: at ?? null,
        first_invalid_sequence: broken ?? null,
        complete: broken === undefined && at?.sequence === Number(head.seq),
        head: link(head),
        anchors: {
          state: other
            ? ("differ" as const)
            : newestAnchor
              ? ("agree" as const)
              : ("none" as const),
          checked: anchors.length,
          first_difference: other?.sequence ?? null,
          last: newestAnchor
            ? { sequence: newestAnchor.sequence, anchored_at: newestAnchor.anchored_at }
            : null,
        },
      };
    });
  }
  request(call: Call<typeof requestExport>) {
    const { reason: _, ...range } = call.body;
    return this.governance.request(call, "audit.export", {
      ...range,
      export_id: external("aex", uuid()),
    });
  }
  exports(call: Call<typeof listExports>) {
    return this.desk.run(
      call,
      (d) =>
        paginate(
          this.desk.cfg,
          call,
          async (after, limit) =>
            (
              await d.tx.query<ExportRow>(
                `SELECT ${exportColumns} FROM platform.audit_exports x JOIN platform.users u
 ON u.id=x.requested_by WHERE x.id<$1 ORDER BY x.id DESC LIMIT $2`,
                [after ?? last, limit],
              )
            ).rows,
          (x) => x.id,
          (x) => ({
            id: external("aex", x.id),
            first_sequence: Number(x.first_seq),
            last_sequence: Number(x.last_seq),
            with_reasons: x.with_reasons,
            requested_by: colleagueOf(x.requested_by, x.name),
            approval_id: external("apr", x.approval_id),
            approved_at: x.approved_at.toISOString(),
            expires_at: x.expires_at.toISOString(),
            available: x.expires_at > d.now,
          }),
        ),
      { looking: true },
    );
  }
  // The document is made from the trail as it is, so nothing that could be fetched later lies around.
  download(call: Call<typeof downloadExport>) {
    return this.desk.run(call, async (d) => {
      const { rows } = await d.tx.query<ExportRow>(
        `SELECT ${exportColumns} FROM platform.audit_exports x JOIN platform.users u ON u.id=x.requested_by
 WHERE x.id=$1`,
        [internal("aex", call.params.export_id)],
      );
      const [x] = rows;
      if (!x) throw new Problem("resource.not_found");
      const target = { type: "audit_export", id: call.params.export_id };
      const authority = external("apr", x.approval_id);
      if (x.expires_at <= d.now)
        return d.refuse(target, refuse("approval.invalid", "grant_expired"), { authority });
      const first = Number(x.first_seq),
        until = Number(x.last_seq);
      const { rows: entries } = await d.tx.query<Row>(
        `SELECT ${columns} FROM platform.audit_events WHERE seq>=$1 AND seq<=$2 ORDER BY seq`,
        [first, until],
      );
      const document = compose(
        {
          export_id: call.params.export_id,
          created_at: d.now.toISOString(),
          with_reasons: x.with_reasons,
        },
        entries.map(sealed),
        await this.anchors(d, first - 1, until, until - first + 1),
      );
      await d.audit(target, { outcome: "allowed", authority });
      return document;
    });
  }
  findings(call: Call<typeof listFindings>) {
    const { state = null } = call.query;
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<FindingRow>(
              `SELECT ${findingColumns} FROM platform.findings WHERE id<$1
 AND ($3::text IS NULL OR (resolved_at IS NULL)=($3='open')) ORDER BY id DESC LIMIT $2`,
              [after ?? last, limit, state],
            )
          ).rows,
        (f) => f.id,
        wireFinding,
      ),
    );
  }
  close(call: Call<typeof closeFinding>) {
    const { note } = call.body;
    return this.desk.run(
      call,
      async (d) => {
        const { rows } = await d.tx.query<FindingRow>(
          `SELECT ${findingColumns} FROM platform.findings WHERE id=$1 FOR UPDATE`,
          [internal("fnd", call.params.finding_id)],
        );
        const [f] = rows;
        if (!f) throw new Problem("resource.not_found");
        const target = { type: "finding", id: call.params.finding_id };
        // Whoever has taken over an account could otherwise close what was found about it.
        const self = external("stf", d.actor);
        if (f.target === self || f.details.staff_id === self)
          return d.refuse(target, refuse("policy.separation_of_duties", "own_action"), {
            reason: note,
          });
        if (f.resolved_at) throw refuse("resource.conflict", "already_done");
        await d.tx.query("UPDATE platform.findings SET resolved_at=$2 WHERE id=$1", [f.id, d.now]);
        await d.audit(target, { outcome: "allowed", reason: note, details: { kind: f.kind } });
        return wireFinding({ ...f, resolved_at: d.now });
      },
      { wanted: ["change"] },
    );
  }
}
