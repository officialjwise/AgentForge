import type { Logger } from "pino";
import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import type { Access, Scope } from "../../authz/access";
import { Problem } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { instant } from "../../common/time";
import { firstBroken, type Decided, type Entry } from "../../db/audit";
import type { listAuditEvents, verifyAuditEvents } from "./operations";
type Row = Pick<Entry, "seq" | "occurred_at" | "prev_hash" | "correlation_id" | "target_id"> &
  (
    | { [K in keyof Omit<Decided, keyof Entry | "format">]: Decided[K] }
    | { [K in keyof Omit<Decided, keyof Entry | "format">]: null }
  ) & { action: string; actor_id: string; entry_hash: Buffer };
// Which entries of the trail the check reads.
const wanted = {
  newest: "ORDER BY seq DESC LIMIT 1",
  one: "AND seq=$2",
  part: "AND seq>$2 AND seq<=$3 ORDER BY seq LIMIT $4",
} as const;
const text = (hash: Buffer) => "sha256:" + hash.toString("hex");
const link = (e: { seq: string; entry_hash: Buffer }) => ({
  sequence: e.seq,
  entry_hash: text(e.entry_hash),
});
function wire(e: Row, name: string | undefined) {
  return {
    sequence: e.seq,
    occurred_at: e.occurred_at.toISOString(),
    action: e.action,
    // The first format recorded only what was done to a tenant.
    outcome: e.outcome ?? ("allowed" as const),
    actor: { type: e.actor_type, id: e.actor_id, name: name ?? null },
    client_id: e.client_id,
    session_ref: e.session_ref,
    target: e.target
      ? { type: e.target_type, id: e.target }
      : { type: "tenant", id: external("tnt", e.target_id!) },
    details: e.details ?? {},
    reason_code: e.reason_code,
    policy_version: e.policy_version,
    decision_id: e.decision_id,
    correlation_id: e.correlation_id,
    entry_hash: text(e.entry_hash),
    previous_hash: e.prev_hash && text(e.prev_hash),
  };
}
// Which support access an entry of the platform rests on.
function accessOf({ actor_type, details }: Row) {
  const access = actor_type === "platform" ? details?.access : undefined;
  return typeof access === "string" ? internal("sup", access) : undefined;
}
// What the callers are called now. The trail itself keeps no names. Of the platform's staff the
// organization knows the name under which somebody asked for access.
async function names(s: Scope, entries: readonly Row[]) {
  const ids = new Map<string, string>();
  const accesses = new Map<string, string>();
  for (const e of entries) {
    const id = internal("usr", e.actor_id) ?? internal("svc", e.actor_id),
      access = accessOf(e);
    if (id) ids.set(id, e.actor_id);
    if (access) accesses.set(access, e.actor_id);
  }
  const { rows } = await s.tx.query<{ id: string; name: string | null }>(
    `SELECT id,coalesce(display_name,name) AS name FROM control.users WHERE id=ANY($1::uuid[])
 UNION ALL SELECT id,name FROM control.service_identities WHERE organization_id=$2 AND id=ANY($1::uuid[])
 UNION ALL SELECT id,staff_name FROM control.support_grants WHERE organization_id=$2 AND id=ANY($3::uuid[])`,
    [[...ids.keys()], s.organization.id, [...accesses.keys()]],
  );
  return new Map(rows.map((r) => [ids.get(r.id) ?? accesses.get(r.id)!, r.name ?? undefined]));
}
export class Audit {
  constructor(
    private readonly access: Access,
    private readonly log: Logger,
  ) {}
  list(call: Call<typeof listAuditEvents>) {
    const { outcome, action, actor_id, target_id, from, to } = call.query;
    const since = from && instant(from, "/from"),
      until = to && instant(to, "/to");
    return this.access.run(call, (s) => {
      let known = new Map<string, string | undefined>();
      return paginate(
        this.access.cfg,
        call,
        async (after, limit) => {
          const { rows } = await s.tx.query<Row>(
            `SELECT seq,occurred_at,action,outcome,actor_type,actor_id,client_id,session_ref,target_type,
 target,target_id,details,reason_code,policy_version,decision_id,correlation_id,entry_hash,prev_hash
 FROM control.audit_events WHERE tenant_id=$1 AND ($2::bigint IS NULL OR seq<$2)
 AND ($4::text IS NULL OR coalesce(outcome,'allowed')=$4)
 AND ($5::text IS NULL OR action=$5 OR starts_with(action,$5||'.'))
 AND ($6::text IS NULL OR actor_id=$6) AND ($7::text IS NULL OR target=$7)
 AND ($8::timestamptz IS NULL OR occurred_at>=$8) AND ($9::timestamptz IS NULL OR occurred_at<$9)
 ORDER BY seq DESC LIMIT $3`,
            [s.tenant, after, limit, outcome, action, actor_id, target_id, since, until],
          );
          known = await names(s, rows);
          return rows;
        },
        (r) => r.seq,
        (r) => wire(r, known.get(r.actor_id)),
      );
    });
  }
  verify(call: Call<typeof verifyAuditEvents>) {
    const { after, after_hash, limit } = call.query;
    if ((after === undefined) !== (after_hash === undefined))
      throw new Problem("request.validation_failed", [
        { pointer: after ? "/after_hash" : "/after", code: "required" },
      ]);
    return this.access.run(call, async (s) => {
      const read = (where: keyof typeof wanted, values: unknown[]) =>
        s.tx.query<(Entry | Decided) & { entry_hash: Buffer }>(
          `SELECT * FROM control.audit_events WHERE tenant_id=$1 ${wanted[where]}`,
          [s.tenant, ...values],
        );
      // The newest entry first. What is written while this runs belongs to the next check.
      const head = (await read("newest", [])).rows[0];
      const start = after ? (await read("one", [after])).rows[0] : undefined;
      const lost = after !== undefined && (!start || text(start.entry_hash) !== after_hash);
      const rows = head && !lost ? (await read("part", [after ?? 0, head.seq, limit])).rows : [];
      const broken = lost ? after : firstBroken(rows, start);
      const good = broken === undefined ? rows : rows.slice(0, this.before(rows, broken));
      const last = good.at(-1) ?? (lost ? undefined : start);
      if (broken !== undefined)
        this.log.error({
          event: "security.audit_chain_broken",
          request_id: call.ctx.request_id,
          organization: external("org", s.organization.id),
          sequence: broken,
        });
      return {
        valid: broken === undefined,
        checked: good.length,
        last: last ? link(last) : null,
        first_invalid_sequence: broken ?? null,
        complete: broken === undefined && last?.seq === head?.seq,
        head: head ? link(head) : null,
      };
    });
  }
  private before(rows: readonly { seq: string }[], broken: string) {
    return rows.findIndex((r) => r.seq === broken);
  }
}
