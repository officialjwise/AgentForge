import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { external } from "../../common/ids";
import type { Desk } from "../authz/desk";
import { actions, allowed, rules, type Role } from "../authz/engine";
import { counted, endedActions, proposingRoles } from "../authz/operators";
import { adoptions, periods, type Decisions } from "../decisions";
import type { Governance } from "../governance";
import { last } from "../ports/customers";
import { colleagueOf } from "../staff/people";
import { recoveryColumns, stateOf, type Recovery } from "./handlers";
import type { cancelRecovery, getReadiness, listRecoveries } from "./operations";
const iso = (at: Date | null) => at?.toISOString() ?? null;
export class RecoveryService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
    private readonly decisions: Decisions,
  ) {}
  readiness(call: Call<typeof getReadiness>) {
    return this.desk.run(call, async (d) => {
      const { rows } = await d.tx.query<{
        active: number;
        one: number;
        two: number;
        bootstrapped: Date | null;
        recovered: Date | null;
        open: boolean;
      }>(
        `SELECT /* census */ o.*,g.*,EXISTS (SELECT 1 FROM platform.recoveries WHERE cancelled_at IS NULL
  AND lapsed_at IS NULL AND completed_at IS NULL AND lapses_at>$1) AS open FROM
 (SELECT count(*)::int AS active,count(*) FILTER (WHERE keys>0)::int AS one,
   count(*) FILTER (WHERE keys>1)::int AS two FROM
  (SELECT (SELECT count(*) FROM platform.authenticators a WHERE a.user_id=u.id AND a.kind='passkey'
    AND a.removed_at IS NULL) AS keys
   FROM platform.role_grants r JOIN platform.users u ON u.id=r.user_id
   WHERE r.role='platform_owner' AND r.revoked_at IS NULL AND u.status='active'
    AND u.first_signed_in_at IS NOT NULL) k) o,
 (SELECT min(granted_at) FILTER (WHERE origin='bootstrap') AS bootstrapped,
   max(granted_at) FILTER (WHERE origin='recovery') AS recovered FROM platform.role_grants) g`,
        [d.now],
      );
      const r = rows[0]!;
      const people = await counted(d.tx, d.now),
        ended = await endedActions(d.tx),
        written = await adoptions(d.tx);
      // What a recovery waits is known here only from the commands that wrote it down.
      const decided = (key: (typeof periods)[number]) =>
        key === "recovery_wait"
          ? !!written.get(key)?.minutes
          : this.decisions.minutes(key) !== undefined;
      return {
        checked_at: d.now.toISOString(),
        owners: { active: r.active, with_passkey: r.one, with_two_passkeys: r.two },
        bootstrapped_at: iso(r.bootstrapped),
        last_recovered_at: iso(r.recovered),
        recovery_open: r.open,
        owner_decisions: periods.map((key) => ({ key, decided: decided(key) })),
        actions: actions.flatMap((action) => {
          const { class: of } = rules[action];
          if (of !== "B" && of !== "C") return [];
          const alone =
            of === "C"
              ? ("never" as const)
              : ended.has(action)
                ? ("ended" as const)
                : decided("cooling_off")
                  ? ("possible" as const)
                  : ("undecided" as const);
          const [proposers, deciders] = [people(action, proposingRoles), people(action)];
          return [{ action, class: of, proposers, deciders, alone }];
        }),
      };
    });
  }
  list(call: Call<typeof listRecoveries>) {
    return this.desk.run(call, (d) =>
      paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<
              Recovery & {
                person: string | null;
                former: string | null;
                stopper: string | null;
              }
            >(
              `SELECT ${recoveryColumns},coalesce(u.display_name,u.name) AS person,
 coalesce(f.display_name,f.name) AS former,coalesce(c.display_name,c.name) AS stopper
 FROM platform.recoveries r JOIN platform.users u ON u.id=r.user_id
 LEFT JOIN platform.users f ON f.id=r.replaces LEFT JOIN platform.users c ON c.id=r.cancelled_by
 WHERE r.id<$1 ORDER BY r.id DESC LIMIT $2`,
              [after ?? last, limit],
            )
          ).rows,
        (r) => r.id,
        (r) => {
          const state = stateOf(r, d.now);
          return {
            id: external("rcv", r.id),
            outcome: r.outcome,
            role: r.role as Role | null,
            person: colleagueOf(r.user_id, r.person),
            replaces: r.replaces ? colleagueOf(r.replaces, r.former) : null,
            reason: r.reason,
            anchor: r.anchor,
            state,
            requested_at: r.requested_at.toISOString(),
            effective_at: r.effective_at.toISOString(),
            lapses_at: r.lapses_at.toISOString(),
            closed_at: iso(r.completed_at ?? r.cancelled_at ?? r.lapsed_at),
            cancelled_by: r.cancelled_by ? colleagueOf(r.cancelled_by, r.stopper) : null,
            can_cancel:
              (state === "waiting" || state === "due") &&
              !!allowed("recovery.cancel", d.roles, ["execute"]),
          };
        },
      ),
    );
  }
  cancel(call: Call<typeof cancelRecovery>) {
    return this.governance.request(call, "recovery.cancel", {
      recovery_id: call.params.recovery_id,
    });
  }
}
