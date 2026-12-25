// The first owner (FR-ADM-010). Somebody with access to the deployment prepares a token for one person, who
// shows it together with their passkey. It works once in the life of a platform.
import type { PoolClient } from "pg";
import { sha256, token } from "../../common/crypto";
import { apart, isRole, roles as catalogue, type Role } from "../authz/engine";
import { endAlone } from "../authz/operators";
import {
  accountOf,
  endSessions,
  give,
  Refusal,
  staffTarget,
  type Ceremony,
  type Prove,
  type Step,
} from "./ceremony";
const owner: Role = "platform_owner";
// Finance and super administration are held apart everywhere else. A sole founder may declare both, and
// it stays on the list of what somebody has to look at.
const together: ReadonlySet<string> = new Set(["finance_administrator", "super_administrator"]);
// The owner, and what a sole founder needs besides it. In the order of the catalogue.
export function declared(names: readonly string[]): readonly Role[] {
  const asked = new Set<string>([owner, ...names]);
  for (const name of asked) if (!isRole(name)) throw Error("No such role: " + name);
  const chosen = catalogue.filter((r) => asked.has(r));
  for (const role of chosen) {
    const others = chosen.filter((r) => !(together.has(role) && together.has(r)));
    if (apart(others, role)) throw new Refusal("role_conflict");
  }
  return chosen;
}
// Once there was an owner there always is one, so this looks at every grant, also at ended ones.
async function unowned(tx: PoolClient) {
  const { rows } = await tx.query(
    "SELECT 1 FROM platform.role_grants WHERE role='platform_owner' LIMIT 1",
  );
  if (rows.length) throw new Refusal("bootstrap_done");
}
interface Prepared {
  readonly id: string;
  // The address with which they sign in.
  readonly person: string;
  readonly roles: Role[];
  readonly reason: string;
  readonly expires_at: Date;
}
export class Bootstrap {
  constructor(
    private readonly ceremony: Ceremony,
    // How long a token can be used, in minutes.
    private readonly minutes: number,
  ) {}
  prepare(person: string, names: readonly string[], reason: string, dry = false) {
    return this.ceremony.perform("prepare", { reason, dry }, async ({ tx, now, audit }) => {
      const roles = declared(names);
      await unowned(tx);
      const secret = "afb_" + token();
      const expires = new Date(now.getTime() + this.minutes * 60000);
      // Only the newest token is worth anything.
      await tx.query("DELETE FROM platform.bootstrap_tokens WHERE redeemed_at IS NULL");
      await tx.query(
        `INSERT INTO platform.bootstrap_tokens (id,token_hash,person,roles,reason,created_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [audit, sha256(secret), person, roles, reason, now, expires],
      );
      return {
        value: { token: secret, roles, expires },
        target: { type: "platform", id: "bootstrap" },
        details: { roles, minutes: this.minutes },
      };
    });
  }
  async complete(secret: string, prove: Prove, dry = false) {
    // Nobody has to look for their passkey when the token is worth nothing.
    const known = await this.ceremony.db.query<Pick<Prepared, "reason">>(
      `SELECT reason FROM platform.bootstrap_tokens
 WHERE token_hash=$1 AND redeemed_at IS NULL AND expires_at>now()`,
      [sha256(secret)],
    );
    const { reason } = known.rows[0] ?? {};
    const proven = reason ? await prove() : undefined;
    return this.ceremony.perform(
      "complete",
      { ...(reason ? { reason } : {}), proven, dry },
      async (s) => {
        await unowned(s.tx);
        const { id, person: named, roles, reason: why } = await this.prepared(s, secret);
        if (!proven) throw new Refusal("token_unknown");
        // Whoever found the token gets nothing with an account of their own, and it still works.
        if (proven.email.toLowerCase() !== named.toLowerCase())
          throw new Refusal("person_mismatch");
        const person = await accountOf(s, this.ceremony.issuer, proven);
        if (person.status !== "active") throw new Refusal("account_disabled");
        for (const role of roles) await give(s, person.id, role, "bootstrap", why);
        await s.tx.query(
          "UPDATE platform.bootstrap_tokens SET redeemed_at=$2,redeemed_by=$3 WHERE id=$1",
          [id, s.now, person.id],
        );
        const sessions_ended = await endSessions(s, person.id, "administrator");
        await endAlone(s.tx, s.now, s.ctx.request_id);
        return {
          value: { person, roles },
          target: staffTarget(person.id),
          details: { roles, sessions_ended },
          gained: person.id,
        };
      },
    );
  }
  private async prepared({ tx, now }: Step, secret: string) {
    const { rows } = await tx.query<Prepared>(
      `SELECT id,person,roles,reason,expires_at FROM platform.bootstrap_tokens
 WHERE token_hash=$1 AND redeemed_at IS NULL FOR UPDATE`,
      [sha256(secret)],
    );
    const found = rows[0];
    if (!found) throw new Refusal("token_unknown");
    if (found.expires_at <= now) throw new Refusal("token_expired");
    return found;
  }
}
