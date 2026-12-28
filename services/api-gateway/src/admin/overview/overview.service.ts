import type { PoolClient } from "pg";
import type { Call } from "../../api/http";
import { current } from "../../db/migrate";
import type { Readiness } from "../../health/health.controller";
import { silence, type Kind } from "../../health/signs";
import { paused } from "../../settings/features";
import type { Desk } from "../authz/desk";
import { allowed, rules } from "../authz/engine";
import { decidingRoles } from "../authz/operators";
import * as port from "../ports/figures";
import { figures, phases, queueTitles, services, type Figure, type Service } from "./catalogue";
import type { Control } from "./controls";
import type { getEvidenceHealth, getOverview, listControls, listServices } from "./operations";
type State = "working" | "degraded" | "down" | "not_connected" | "planned";
interface Health {
  readonly state: State;
  readonly note?: string;
  readonly kind?: Kind;
  readonly queues?: readonly port.Queue[];
}
const minute = 60000;
const silent = "None of its processes was heard of in the last 90 seconds.";
const behind = "Something has waited for more than ten minutes.";
// In seconds. The customer API looks at the evidence store once a minute.
const unheard = 150;
// How long something may wait before the overview calls the service late.
const late = 10 * minute;
const titled = <T extends object, V>(of: T, value: (key: keyof T) => V) =>
  (Object.keys(of) as (keyof T)[]).map((key) => ({ key, ...of[key], value: value(key) }));
const iso = (at: Date | null | undefined) => at?.toISOString() ?? null;
// Nothing here says which organization it is about. That is in the store's own state and in its log.
function standing(
  store: port.Store | undefined,
  alone: boolean,
): Health & { readonly state: Exclude<State, "planned"> } {
  if (!store) return { state: "not_connected" };
  if (store.missing)
    return { state: "down", note: "Nobody can tell. The tables do not fit this release." };
  if (alone)
    return { state: "down", note: "The customer API asks it, and the customer API is down." };
  if (store.unheard)
    return { state: "down", note: "Nobody has looked at it in the last two and a half minutes." };
  if (!store.usable)
    return {
      state: "down",
      note: "It does not answer, it is not the one that was set up, it gives itself more time than the customer API waits, or it serves nobody.",
    };
  if (store.unverified)
    return {
      state: "degraded",
      note: "It has not verified every organization lately, or it refuses one. Nothing is read for those.",
    };
  if (!store.listens)
    return { state: "degraded", note: "It does not take what the customer API has to tell it." };
  return { state: "working" };
}
async function own(tx: PoolClient, now: Date) {
  const { rows } = await tx.query<{
    staff: number;
    invited: number;
    suspended: number;
    owners: number;
    waiting: number;
    held: number;
    reviews: number;
    accepted: number;
    blocked: number;
    findings: number;
    evidence: number;
    entries: string;
    anchored: string | null;
  }>(
    `SELECT /* census */ s.*,o.*,a.*,r.*,d.*,f.*,e.*,t.*,x.* FROM
 (SELECT count(*) FILTER (WHERE status='active' AND first_signed_in_at IS NOT NULL)::int AS staff,
   count(*) FILTER (WHERE status='active' AND first_signed_in_at IS NULL)::int AS invited,
   count(*) FILTER (WHERE status<>'active')::int AS suspended FROM platform.users) s,
 (SELECT count(*)::int AS owners FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
  WHERE g.role='platform_owner' AND g.revoked_at IS NULL AND u.status='active'
   AND u.first_signed_in_at IS NOT NULL) o,
 (SELECT count(*) FILTER (WHERE state='proposed')::int AS waiting,
   count(*) FILTER (WHERE state='cooling_off')::int AS held
  FROM platform.approvals WHERE closed_at IS NULL AND expires_at>$1) a,
 (SELECT count(*)::int AS reviews FROM platform.reviews WHERE reviewed_at IS NULL) r,
 (SELECT count(*) FILTER (WHERE state='accepted')::int AS accepted,
   count(*) FILTER (WHERE state='blocked')::int AS blocked FROM platform.data_requests) d,
 (SELECT count(*)::int AS findings FROM platform.findings WHERE resolved_at IS NULL) f,
 (SELECT count(*)::int AS evidence FROM platform.evidence_submissions WHERE submitted_at IS NULL) e,
 (SELECT coalesce(max(seq),0) AS entries FROM platform.audit_events) t,
 (SELECT max(seq) AS anchored FROM platform.audit_anchors) x`,
    [now],
  );
  return rows[0]!;
}
async function count(tx: PoolClient, now: Date): Promise<Readonly<Record<Figure, number | null>>> {
  const c = await port.census(tx, now),
    p = await own(tx, now);
  return {
    "organizations.active": c.organizations,
    "organizations.suspended": c.suspended,
    "workspaces.personal": c.personal,
    "users.active": c.people,
    "users.disabled": c.disabled,
    "users.new": c.joined,
    "staff.active": p.staff,
    "staff.invited": p.invited,
    "staff.suspended": p.suspended,
    "staff.owners": p.owners,
    "approvals.waiting": p.waiting,
    "approvals.held": p.held,
    "reviews.waiting": p.reviews,
    "support.requested": c.requested,
    "support.active": c.open,
    "support.emergency": c.emergencies,
    "data_requests.accepted": p.accepted,
    "data_requests.blocked": p.blocked,
    "findings.open": p.findings,
    "audit.entries": Number(p.entries),
    "audit.unanchored": p.anchored === null ? null : Number(p.entries) - Number(p.anchored),
    "evidence.waiting": p.evidence,
    "notices.current": c.notices,
  };
}
export class OverviewService {
  private counted:
    { readonly at: Date; readonly numbers: Awaited<ReturnType<typeof count>> } | undefined;
  constructor(
    private readonly desk: Desk,
    private readonly checks: Readiness,
    private readonly controls: readonly Control[],
  ) {}
  overview(call: Call<typeof getOverview>) {
    return this.desk.run(call, async (d) => {
      // Everybody on the staff can ask, and the answer reads whole tables. Once a minute is enough.
      if (!this.counted || d.now.getTime() - this.counted.at.getTime() >= minute)
        this.counted = { at: d.now, numbers: await count(d.tx, d.now) };
      const { at, numbers } = this.counted;
      return {
        counted_at: at.toISOString(),
        changes_paused: await paused(d.tx),
        figures: titled(figures, (key) => numbers[key]),
      };
    });
  }
  async services(call: Call<typeof listServices>) {
    // Asked before the transaction begins: an identity provider that does not answer must not keep a
    // connection to the database.
    const unknown = await this.checks.degraded();
    return this.desk.run(call, async (d) => {
      const alive = await port.running(d.tx, silence);
      const waiting = new Map((await port.queues(d.tx)).map((q) => [q.queue, q]));
      const lost = (kind: Kind) => !alive.get(kind)?.running;
      const slow = (queues: readonly port.Queue[]) =>
        queues.some((q) => {
          const since = waiting.get(q)?.since;
          return !!since && d.now.getTime() - since.getTime() > late;
        });
      const carried = ["events", "trail_records", "support_reads", "identity_work"] as const;
      const found: Readonly<Partial<Record<Service, Health>>> = {
        customer_api: lost("customer_api")
          ? { state: "down", kind: "customer_api", note: silent }
          : { state: "working", kind: "customer_api" },
        // It is answering.
        administration: { state: "working", kind: "administration" },
        relay: {
          kind: "relay",
          queues: carried,
          ...(lost("relay")
            ? { state: "down", note: silent }
            : slow(carried)
              ? { state: "degraded", note: behind }
              : { state: "working" }),
        },
        database: (await current(d.tx).catch(() => false))
          ? { state: "working" }
          : { state: "degraded", note: "Its tables do not fit this release." },
        staff_identity: unknown.length
          ? {
              state: "down",
              note: "It does not answer. Nobody can sign in or confirm who they are.",
            }
          : { state: "working" },
        mail: {
          queues: ["mail"],
          ...(lost("relay")
            ? { state: "down", note: "The relay delivers it, and the relay is down." }
            : slow(["mail"])
              ? { state: "degraded", note: behind }
              : { state: "working" }),
        },
        evidence_store: standing(await port.evidenceStore(d.tx, unheard), lost("customer_api")),
      };
      return {
        checked_at: d.now.toISOString(),
        services: (Object.keys(services) as Service[]).map((key) => {
          const { state, note, kind, queues = [] }: Health = found[key] ?? { state: "planned" };
          const seen = kind && alive.get(kind);
          return {
            key,
            title: services[key],
            state,
            note: note ?? null,
            // The one that answers counts, whatever it has written down.
            processes: kind
              ? Math.max(seen?.running ?? 0, kind === "administration" ? 1 : 0)
              : null,
            seen_at: iso(seen?.seen_at),
            queues: queues.map((q) => ({
              key: q,
              title: queueTitles[q],
              waiting: waiting.get(q)?.waiting ?? 0,
              since: iso(waiting.get(q)?.since),
              failed: waiting.get(q)?.failed ?? 0,
            })),
            phase:
              key in phases && /^(planned|not_connected)$/.test(state)
                ? phases[key as keyof typeof phases]
                : null,
          };
        }),
      };
    });
  }
  protective(call: Call<typeof listControls>) {
    return this.desk.run(call, (d) =>
      Promise.resolve({
        controls: this.controls.map(({ reversal, ...c }) => ({
          ...c,
          roles: decidingRoles(c.action),
          can_execute: !!allowed(c.action, d.roles, ["execute"]),
          reversal: reversal && {
            ...reversal,
            class: rules[reversal.action].class,
            roles: decidingRoles(reversal.action),
          },
        })),
      }),
    );
  }
  evidence(call: Call<typeof getEvidenceHealth>) {
    return this.desk.run(call, async (d) => {
      const { rows: submissions } = await d.tx.query<{
        waiting: number;
        since: Date | null;
        submitted: number;
      }>(
        `SELECT /* census */ count(*) FILTER (WHERE submitted_at IS NULL)::int AS waiting,
 min(created_at) FILTER (WHERE submitted_at IS NULL) AS since,
 count(submitted_at)::int AS submitted FROM platform.evidence_submissions`,
      );
      const { rows: heads } = await d.tx.query<{
        entries: string;
        anchored: string | null;
        anchored_at: Date | null;
      }>(
        `SELECT coalesce((SELECT seq FROM platform.audit_events ORDER BY seq DESC LIMIT 1),0) AS entries,
 a.seq AS anchored,a.anchored_at FROM (SELECT 1) one LEFT JOIN LATERAL
 (SELECT seq,anchored_at FROM platform.audit_anchors ORDER BY seq DESC LIMIT 1) a ON true`,
      );
      const [{ waiting, since, submitted }, head] = [submissions[0]!, heads[0]!];
      const anchored = head.anchored === null ? null : Number(head.anchored);
      const alive = await port.running(d.tx, silence),
        store = await port.evidenceStore(d.tx, unheard),
        { state } = standing(store, !alive.get("customer_api")?.running);
      // What was heard last says nothing any more when the store is down.
      const known = state === "down" ? undefined : store;
      return {
        checked_at: d.now.toISOString(),
        store: {
          state,
          ingestion_lag: null,
          last_verified_at: iso(known?.verified_at),
          coverage: null,
          unverified: known?.unverified ?? null,
          unanswered_last_day: store?.unanswered ?? null,
        },
        submissions: { waiting, since: iso(since), submitted },
        anchor: {
          last_sequence: anchored,
          anchored_at: iso(head.anchored_at),
          entries_since: anchored === null ? null : Number(head.entries) - anchored,
        },
      };
    });
  }
}
