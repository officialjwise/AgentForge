import type { PoolClient } from "pg";
import { Problem, refuse } from "../../common/errors/problem";
import { internal } from "../../common/ids";
import type { Handler } from "../governance";
export const outcomes = ["owner", "operations", "single_operator"] as const;
export type Outcome = (typeof outcomes)[number];
export interface Recovery {
  readonly id: string;
  readonly outcome: Outcome;
  // The outcome names it. Nobody can ask for another one.
  readonly role: string | null;
  readonly user_id: string;
  // An owner whose account is lost.
  readonly replaces: string | null;
  readonly anchor: string;
  readonly reason: string;
  readonly requested_at: Date;
  readonly effective_at: Date;
  readonly lapses_at: Date;
  readonly cancelled_at: Date | null;
  readonly cancelled_by: string | null;
  readonly lapsed_at: Date | null;
  readonly completed_at: Date | null;
}
export const recoveryColumns = `r.id,r.outcome,r.role,r.user_id,r.replaces,r.anchor,r.reason,r.requested_at,
 r.effective_at,r.lapses_at,r.cancelled_at,r.cancelled_by,r.lapsed_at,r.completed_at`;
type State = "waiting" | "due" | "completed" | "cancelled" | "lapsed";
export function stateOf(r: Recovery, now: Date): State {
  if (r.completed_at) return "completed";
  if (r.cancelled_at) return "cancelled";
  if (r.lapsed_at || r.lapses_at <= now) return "lapsed";
  return r.effective_at <= now ? "due" : "waiting";
}
async function recoveryOf(tx: PoolClient, id: string | undefined) {
  const { rows } = await tx.query<Recovery>(
    `SELECT ${recoveryColumns} FROM platform.recoveries r WHERE r.id=$1`,
    [id],
  );
  return rows[0];
}
const stop: Handler<{ readonly recovery_id: string }> = {
  kind: "recovery.cancel",
  title: "Stop a recovery",
  action: "recovery.cancel",
  async prepare({ tx, now }, { recovery_id }) {
    const found = await recoveryOf(tx, internal("rcv", recovery_id));
    if (!found) throw new Problem("resource.not_found");
    const state = stateOf(found, now);
    if (state === "lapsed") throw refuse("resource.conflict", "request_expired");
    if (state !== "waiting" && state !== "due") throw refuse("resource.conflict", "already_done");
    return {
      target: { type: "recovery", id: recovery_id },
      state: [],
      changes: [{ field: "state", from: state, to: "cancelled" }],
    };
  },
  async apply({ tx, now, requester }, { recovery_id }) {
    await tx.query("UPDATE platform.recoveries SET cancelled_at=$2,cancelled_by=$3 WHERE id=$1", [
      internal("rcv", recovery_id),
      now,
      requester,
    ]);
    return {};
  },
};
export const recoveryHandlers = [stop] as Handler<never>[];
