// Who can decide about an action, and whether one person may still do it alone. Single-operator mode
// ends for an action at the moment when two people could decide about it. It does not come back when
// one of them leaves: only a recovery ceremony restores it (FR-ADM-007).
import type { PoolClient } from "pg";
import { uuid } from "../../common/ids";
import { append } from "../audit";
import { actions, roles, rules, version, type Action, type Class, type Verb } from "./engine";
// The verb that makes somebody a decider. Where the acting role needs nobody else, a proposal of
// somebody who may only propose waits for one who may do it.
const deciding: Readonly<Partial<Record<Class, Verb>>> = {
  routine: "change",
  A: "execute",
  B: "approve",
  C: "approve",
};
export function decidingRoles(action: Action) {
  const { class: of, cells } = rules[action];
  const verb = deciding[of];
  return verb ? roles.filter((r) => cells[r]?.includes(verb)) : [];
}
// Roles in which somebody can ask for an action that somebody else decides about.
export const proposingRoles = (action: Action) =>
  roles.filter((r) => rules[action].cells[r]?.includes("propose"));
interface Able {
  readonly id: string;
  readonly role: string;
}
// Active staff who have signed in at least once and hold one of the roles at this moment.
async function able(tx: PoolClient, wanted: readonly string[], now: Date) {
  const { rows } = await tx.query<Able>(
    `SELECT u.id,g.role FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
 WHERE g.role=ANY($1) AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>$2)
  AND u.status='active' AND u.first_signed_in_at IS NOT NULL ORDER BY u.id`,
    [wanted, now],
  );
  return rows;
}
export async function deciders(
  tx: PoolClient,
  action: Action,
  except: readonly (string | null | undefined)[],
  now: Date,
) {
  const found = await able(tx, decidingRoles(action), now);
  return [...new Set(found.map((r) => r.id))].filter((id) => !except.includes(id));
}
// How many people could decide about each action at this moment, or do something else about it.
export async function counted(tx: PoolClient, now: Date) {
  const people = await able(tx, roles, now);
  return (action: Action, rolesOf: (a: Action) => readonly string[] = decidingRoles) => {
    const who = rolesOf(action);
    return new Set(people.filter((p) => who.includes(p.role)).map((p) => p.id)).size;
  };
}
export const alone = actions.filter((a) => rules[a].class === "B");
// Ends the mode for every action that has two possible deciders now. Call it after whatever can make
// somebody one: a grant, a reinstatement, a first sign-in, a ceremony, and before relying on it.
export async function endAlone(tx: PoolClient, now: Date, correlation: string) {
  const ended = await endedActions(tx);
  const open = alone.filter((a) => !ended.has(a));
  if (!open.length) return;
  const deciders = await counted(tx, now);
  for (const action of open) {
    if (deciders(action) < 2) continue;
    await tx.query(
      "INSERT INTO platform.single_operator_ends (id,action,ended_at) VALUES ($1,$2,$3)",
      [uuid(), action, now],
    );
    // What one person had begun alone waits for the other one now.
    const { rows } = await tx.query<{ id: string }>(
      `UPDATE platform.approvals SET state='proposed',mode='dual',cooling_off_until=NULL
 WHERE closed_at IS NULL AND state='cooling_off' AND action=$1 RETURNING id`,
      [action],
    );
    await append(
      tx,
      {
        actor_type: "system",
        actor_id: "governance",
        action: "single_operator.end",
        class: rules[action].class,
        outcome: "allowed",
        policy_version: version,
        target_type: "action",
        target: action,
        details: { requests_waiting: rows.length },
        correlation_id: correlation,
      },
      now,
    );
  }
}
// The actions that take two people from now on.
export async function endedActions(tx: PoolClient): Promise<ReadonlySet<string>> {
  const { rows } = await tx.query<{ action: string }>(
    "SELECT action FROM platform.single_operator_ends WHERE action=ANY($1) AND restored_at IS NULL",
    [alone],
  );
  return new Set(rows.map((r) => r.action));
}
