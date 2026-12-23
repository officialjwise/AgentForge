// The periods that only the owner of the platform decides: how long somebody who acts alone waits, how
// long a recovery waits, and how long an emergency access lasts at most. They come with the settings of
// the deployment. Nobody changes them here, and without one everything that needs it is refused.
//
// A process writes down what it was given before anything relies on it. Every value is a revision of its
// own with an entry in the audit trail, so it stays known which period counted when.
import type { PoolClient } from "pg";
import { context } from "../common/correlation/context";
import { uuid } from "../common/ids";
import type { Staff } from "../config/config";
import { scoped } from "../db/transaction";
import { append, type Fact } from "./audit";
import { governing, type Desk } from "./authz/desk";
import { version } from "./authz/engine";
const texts = {
  cooling_off: {
    title: "Waiting period for acting alone",
    effect:
      "How long a change that one person makes alone is held back. Until the owner of the platform sets it for the deployment, such a change is refused.",
  },
  emergency_access: {
    title: "Longest emergency access",
    effect:
      "How long access lasts at most that no customer has agreed to. Until the owner of the platform sets it for the deployment, there is none.",
  },
  recovery_wait: {
    title: "Waiting period of a recovery",
    effect:
      "How long a recovery waits before somebody can complete it. Only the commands of a recovery know it, so it stands here once one of them was used. Without it no recovery begins.",
  },
} as const;
export type Period = keyof typeof texts;
export const periods = Object.keys(texts) as [Period, ...Period[]];
interface Adoption {
  readonly key: Period;
  readonly revision: number;
  // Null: the value was taken away.
  readonly minutes: number | null;
  readonly adopted_at: Date;
}
// What was written down last about each of them.
export async function adoptions(tx: PoolClient): Promise<ReadonlyMap<Period, Adoption>> {
  const { rows } = await tx.query<Adoption>(
    `SELECT d.key,d.revision,d.minutes,d.adopted_at FROM unnest($1::text[]) k,LATERAL (
  SELECT o.key,o.revision,o.minutes,o.adopted_at FROM platform.owner_decisions o WHERE o.key=k
  ORDER BY o.revision DESC LIMIT 1) d`,
    [periods],
  );
  return new Map(rows.map((r) => [r.key, r]));
}
// Writes down a value that differs from the last one. The caller holds the lock of the governance.
export async function adopt(
  tx: PoolClient,
  by: Pick<Fact, "actor_type" | "actor_id">,
  key: Period,
  given: number | undefined,
  now: Date,
  correlation: string,
) {
  const last = (await adoptions(tx)).get(key),
    from = last?.minutes ?? null,
    to = given ?? null;
  if (from === to) return;
  const revision = (last?.revision ?? 0) + 1,
    audit = uuid();
  await tx.query(
    `INSERT INTO platform.owner_decisions (key,revision,minutes,adopted_at,audit_id)
 VALUES ($1,$2,$3,$4,$5)`,
    [key, revision, to, now, audit],
  );
  const text = (minutes: number | null) => (minutes === null ? null : String(minutes));
  await append(
    tx,
    {
      ...by,
      action: "owner_decision.adopt",
      outcome: "allowed",
      policy_version: version,
      target_type: "owner_decision",
      target: key,
      details: { revision, changes: [{ field: "minutes", from: text(from), to: text(to) }] },
      correlation_id: correlation,
    },
    now,
    audit,
  );
}
type Given = Staff["decided"];
const own = ["cooling_off", "emergency_access"] as const satisfies readonly (keyof Given)[];
const deployment = { actor_type: "system", actor_id: "deployment" } as const;
// What the administration process was given.
export class Decisions {
  private announced = false;
  constructor(
    private readonly desk: Desk,
    private readonly given: Given,
  ) {}
  // For a question that nothing rests on yet.
  minutes(key: keyof Given) {
    return this.given[key];
  }
  // For whatever rests on it from now on.
  async rely(tx: PoolClient, key: keyof Given, now: Date, correlation: string) {
    await adopt(tx, deployment, key, this.given[key], now, correlation);
    return this.given[key];
  }
  // At the start of the program, and once a minute until it worked.
  async announce() {
    if (this.announced) return;
    const { db, cfg } = this.desk;
    const { request_id } = context({});
    await scoped(db, cfg, {}, async (tx) => {
      await tx.query(governing);
      const now = await this.desk.moment(tx);
      for (const key of own) await this.rely(tx, key, now, request_id);
    });
    this.announced = true;
  }
  // As the console shows them.
  async view(tx: PoolClient) {
    const written = await adoptions(tx);
    return periods.map((name) => {
      const last = written.get(name);
      const value = name === "recovery_wait" ? (last?.minutes ?? null) : (this.given[name] ?? null);
      // Nothing has relied on a value that was not written down yet.
      const known = value !== null && last?.minutes === value ? last : undefined;
      return {
        name,
        ...texts[name],
        unit: "minutes" as const,
        value,
        revision: known?.revision ?? null,
        adopted_at: known?.adopted_at.toISOString() ?? null,
      };
    });
  }
}
