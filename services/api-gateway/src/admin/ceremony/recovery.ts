// The governed recovery (FR-ADM-011). It begins with a signature that was made outside of the platform.
// Everybody hears of it, it can be stopped, and it takes effect after a waiting period. A recovery has one
// outcome for one person, and each outcome takes a signature and a waiting period of its own:
//   owner            The person becomes an owner.
//   operations       There is an owner, and nobody left who can propose an appointment. The person
//                    becomes a super administrator for a limited time, and nothing else.
//   single_operator  An owner may decide alone again.
// It reads nothing about customers, and no request to the administration can start it.
import type { KeyObject } from "node:crypto";
import type { PoolClient } from "pg";
import { context } from "../../common/correlation/context";
import { external } from "../../common/ids";
import { transaction } from "../../db/transaction";
import { governing, held, type Held } from "../authz/desk";
import { apart, type Role } from "../authz/engine";
import {
  alone,
  counted,
  deciders,
  endAlone,
  endedActions,
  proposingRoles,
} from "../authz/operators";
import { adopt } from "../decisions";
import { recoveryColumns, stateOf, type Outcome, type Recovery } from "../recovery/handlers";
import { setting } from "../settings";
import { leave } from "../staff/leaving";
import { titleOf } from "../staff/people";
import type { TrailRecord } from "../trails";
import {
  accountOf,
  endSessions,
  give,
  Refusal,
  type Account,
  type Ceremony,
  type Prove,
  type Proven,
  type Step,
} from "./ceremony";
import { fingerprint, open, skew, type Opened } from "./request";
// Nobody asks for a role by name. A super administrator is the only one who can propose an appointment,
// so that is the least that gets the staff out of a deadlock.
export const roleOf = {
  owner: "platform_owner",
  operations: "super_administrator",
  single_operator: null,
} as const satisfies Record<Outcome, Role | null>;
const minute = 60000;
const hour = 60 * minute;
const day = 24 * hour;
const command = { actor_type: "ceremony", actor_id: "recovery" } as const;
const wire = (r: Pick<Recovery, "id">) => ({ type: "recovery", id: external("rcv", r.id) });
const owns = (grants: readonly Held[]) => grants.some((g) => g.role === "platform_owner");
// All three are decisions of the platform's owner. Without one of them no recovery begins.
interface Decided {
  readonly anchor: KeyObject | undefined;
  readonly wait: number | undefined;
  readonly contacts: readonly string[] | undefined;
}
// What has changed at the end of one.
interface Outcomes {
  readonly grant: string | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly expires: Date | null;
  // What one person may decide alone again.
  readonly actions: readonly string[];
  readonly records: readonly TrailRecord[];
}
export class Recoveries {
  constructor(
    private readonly ceremony: Ceremony,
    private readonly decided: Decided,
  ) {}
  // The administration does not know how long a recovery waits, so every command that reaches the
  // platform writes down what it was given.
  async adopt() {
    await transaction(this.ceremony.db, async (tx) => {
      await tx.query(governing);
      await this.written(tx, await this.ceremony.moment(tx), context({}).request_id);
    });
  }
  private written(tx: PoolClient, now: Date, correlation: string) {
    return adopt(tx, command, "recovery_wait", this.decided.wait, now, correlation);
  }
  async request(text: string, prove: Prove, dry = false) {
    const { asked, wait } = await this.checked(text, dry);
    const proven = await prove();
    return this.ceremony.perform("request", { reason: asked.reason, proven, dry }, async (s) => {
      if (proven.email.toLowerCase() !== asked.person.toLowerCase())
        throw new Refusal("person_mismatch");
      const { tx, now, audit } = s;
      await tx.query(
        `UPDATE platform.recoveries SET lapsed_at=$1 WHERE cancelled_at IS NULL AND lapsed_at IS NULL
 AND completed_at IS NULL AND lapses_at<=$1`,
        [now],
      );
      const { rows: former } = await tx.query<{ used: boolean }>(
        `SELECT request_hash=$1 AS used FROM platform.recoveries WHERE request_hash=$1
 OR (cancelled_at IS NULL AND lapsed_at IS NULL AND completed_at IS NULL)`,
        [asked.digest],
      );
      if (former.some((r) => r.used)) throw new Refusal("request_used");
      if (former.length) throw new Refusal("already_requested");
      if (asked.outcome === "operations") await this.timely(s, asked);
      const person = await accountOf(s, this.ceremony.issuer, proven);
      const replaces = await this.fits(s, asked.outcome, person, asked.replaces);
      await this.written(tx, now, s.ctx.request_id);
      const effective = new Date(now.getTime() + wait * minute),
        // As long as any other decision waits for whoever has to carry it out.
        lapses = new Date(effective.getTime() + (await setting(tx, "approval.expiry")) * hour);
      const role = roleOf[asked.outcome];
      await tx.query(
        `INSERT INTO platform.recoveries (id,outcome,role,user_id,replaces,request_hash,anchor,reason,
 requested_at,effective_at,lapses_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          audit,
          asked.outcome,
          role,
          person.id,
          replaces,
          asked.digest,
          asked.anchor,
          asked.reason,
          now,
          effective,
          lapses,
        ],
      );
      const target = wire({ id: audit });
      await this.tell(s, asked, person, !!replaces, effective);
      return {
        value: { id: target.id, person, effective, lapses },
        target,
        details: {
          kind: asked.outcome,
          role: role ?? undefined,
          requested_by: external("stf", person.id),
          replaces: replaces ? external("stf", replaces) : undefined,
          minutes: wait,
          held_until: effective.toISOString(),
        },
      };
    });
  }
  async complete(prove: Prove, dry = false) {
    const found = await this.current();
    const ready = found && stateOf(found, this.ceremony.now()) === "due" && this.vouched(found);
    const proven = ready ? await prove() : undefined;
    const about = found ? { reason: found.reason } : {};
    return this.ceremony.perform("complete", { ...about, proven, dry }, async (s) => {
      const r = await this.current(s);
      if (!r) throw new Refusal("nothing_open");
      const state = stateOf(r, s.now);
      if (state === "waiting") throw new Refusal("recovery_waiting");
      if (state === "lapsed") throw new Refusal("recovery_lapsed");
      if (!this.vouched(r)) throw new Refusal("anchor_replaced");
      if (!proven) throw new Refusal("person_mismatch");
      const person = await this.same(s, r, proven);
      // Whether it still makes sense: much can have happened in the meantime.
      const lost = await this.fits(s, r.outcome, person, undefined, r.replaces);
      const before = await held(s.tx, person.id, s.now);
      const role = roleOf[r.outcome];
      const done = role ? await this.appoint(s, r, person, role, lost) : await this.restore(s, r);
      await s.tx.query("UPDATE platform.recoveries SET completed_at=$2,grant_id=$3 WHERE id=$1", [
        r.id,
        s.now,
        done.grant,
      ]);
      const sessions_ended = await endSessions(s, person.id, "administrator");
      await endAlone(s.tx, s.now, s.ctx.request_id);
      if (role) await this.changed(s, person, before);
      return {
        value: { outcome: r.outcome, role, person, actions: done.actions, expires: done.expires },
        target: wire(r),
        details: {
          kind: r.outcome,
          requested_by: external("stf", person.id),
          sessions_ended,
          ...done.details,
        },
        gained: person.id,
        records: done.records,
      };
    });
  }
  // Whoever has access to the deployment can stop it as well. Otherwise the only owner would decide
  // alone whether a recovery in their own favour goes on.
  cancel(reason: string, dry = false) {
    return this.ceremony.perform("cancel", { reason, dry }, async (s) => {
      const r = await this.current(s);
      if (!r) throw new Refusal("nothing_open");
      const state = stateOf(r, s.now);
      if (state === "lapsed") throw new Refusal("recovery_lapsed");
      await s.tx.query("UPDATE platform.recoveries SET cancelled_at=$2 WHERE id=$1", [r.id, s.now]);
      return {
        value: { id: wire(r).id },
        target: wire(r),
        details: {
          kind: r.outcome,
          requested_by: external("stf", r.user_id),
          changes: [{ field: "state", from: state, to: "cancelled" }],
        },
      };
    });
  }
  // The one that is under way, for whoever has only the command line.
  async current(s?: Step) {
    const { rows } = await (s?.tx ?? this.ceremony.db).query<Recovery>(
      `SELECT ${recoveryColumns} FROM platform.recoveries r WHERE r.cancelled_at IS NULL
 AND r.lapsed_at IS NULL AND r.completed_at IS NULL`,
    );
    return rows[0];
  }
  // Whether the key that signed it still counts. Somebody who lost their key replaces it, and what the
  // old one had started is worth nothing from then on.
  private vouched(r: Recovery) {
    const { anchor } = this.decided;
    return !!anchor && fingerprint(anchor) === r.anchor;
  }
  // Everything that does not depend on who has signed in, so nobody proves anything for nothing.
  private async checked(text: string, dry: boolean): Promise<{ asked: Opened; wait: number }> {
    const { anchor, wait, contacts } = this.decided;
    try {
      if (!anchor || !wait || !contacts?.length) throw new Refusal("owner_decision_pending");
      return {
        asked: await open(text, anchor, this.ceremony.issuer, this.ceremony.now()),
        wait,
      };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      return this.ceremony.perform("request", { dry }, () => Promise.reject(e));
    }
  }
  // Two signatures that were made together would be one decision about two roles. So the one about the
  // operations has to be made after the platform got its owner back.
  private async timely({ tx }: Step, asked: Opened) {
    const { rows } = await tx.query<{ completed_at: Date }>(
      `SELECT completed_at FROM platform.recoveries WHERE outcome='owner' AND completed_at IS NOT NULL
 ORDER BY id DESC LIMIT 1`,
    );
    const last = rows[0]?.completed_at;
    // A date that is later only by the difference between two clocks proves nothing.
    if (last && Date.parse(asked.issued_at) <= last.getTime() + skew)
      throw new Refusal("signed_too_early");
  }
  // What the outcome asks of the person, at the request and once more at the end.
  private async fits(
    s: Step,
    outcome: Outcome,
    person: Account,
    address?: string | null,
    known?: string | null,
  ) {
    if (person.status !== "active") throw new Refusal("account_disabled");
    const grants = await held(s.tx, person.id, s.now);
    if (outcome === "single_operator") {
      if (!owns(grants)) throw new Refusal("not_an_owner");
      if (!(await this.stuck(s)).length) throw new Refusal("nothing_to_restore");
      return null;
    }
    if (outcome === "operations") await this.deadlocked(s);
    else if (owns(grants)) throw new Refusal("already_owner");
    const roles = grants.map((g) => g.role);
    if (apart(roles, roleOf[outcome])) throw new Refusal("role_conflict");
    if (!address && !known) return null;
    const { rows } = await s.tx.query<{ id: string }>(
      `SELECT u.id FROM platform.users u JOIN platform.role_grants g ON g.user_id=u.id
 WHERE g.role='platform_owner' AND g.revoked_at IS NULL AND u.status='active' AND u.id<>$1
  AND (u.id=$2::uuid OR lower(u.email)=lower($3)) LIMIT 2`,
      [person.id, known ?? null, address ?? null],
    );
    // Somebody may have suspended the lost account meanwhile. Then nothing is left to do about it.
    if (known) return rows[0]?.id ?? null;
    if (rows.length !== 1) throw new Refusal("replaced_unknown");
    return rows[0]!.id;
  }
  // Somebody could approve an appointment, and nobody could ask for one. Only then is there anything to
  // recover: whoever can still ask appoints a colleague in the usual way, with two people.
  private async deadlocked({ tx, now }: Step) {
    if (!(await deciders(tx, "staff.appoint", [], now)).length) throw new Refusal("owner_first");
    if ((await counted(tx, now))("staff.appoint", proposingRoles))
      throw new Refusal("still_operated");
  }
  // Actions for which there were two people once and there are not now.
  private async stuck({ tx, now }: Step) {
    const ended = await endedActions(tx),
      people = await counted(tx, now);
    return alone.filter((a) => ended.has(a) && people(a) < 2);
  }
  private async same(s: Step, r: Recovery, proven: Proven) {
    const person = await accountOf(s, this.ceremony.issuer, proven);
    if (person.id !== r.user_id) throw new Refusal("person_mismatch");
    return person;
  }
  private async appoint(
    s: Step,
    r: Recovery,
    person: Account,
    role: Role,
    lost: string | null,
  ): Promise<Outcomes> {
    // An owner's role has no end. Every other one that nobody of the staff gave has.
    const longest = (await setting(s.tx, "staff.grant.elevated_longest")) * day;
    const expires = role === "platform_owner" ? null : new Date(s.now.getTime() + longest);
    const grant = await give(s, person.id, role, "recovery", r.reason, expires);
    const details: Record<string, unknown> = {
      role,
      grant_id: external("sga", grant),
      ...(expires ? { expires_at: expires.toISOString() } : {}),
    };
    if (!lost) return { grant, details, expires, actions: [], records: [] };
    await endSessions(s, lost, "account_disabled");
    // Messages to customers are not among the rights of this command.
    const left = await leave(s.tx, lost, s.now, s.ctx.request_id);
    Object.assign(details, left.details, { replaces: external("stf", lost) });
    return { grant, details, expires, actions: [], records: left.records };
  }
  private async restore(s: Step, r: Recovery): Promise<Outcomes> {
    const actions = await this.stuck(s);
    await s.tx.query(
      `UPDATE platform.single_operator_ends SET restored_at=$1,recovery_id=$2
 WHERE action=ANY($3) AND restored_at IS NULL`,
      [s.now, r.id, actions],
    );
    const changes = actions.map((field) => ({ field, from: "two people", to: "one person" }));
    return { grant: null, details: { changes }, expires: null, actions, records: [] };
  }
  // Every member of staff who can still be reached, whatever they may do, and the people outside whom the
  // owner of the platform named for this.
  private async tell(s: Step, asked: Opened, person: Account, replacing: boolean, effective: Date) {
    const { rows } = await s.tx.query<{ id: string; email: string | null }>(
      "SELECT id,email FROM platform.users WHERE status='active' AND first_signed_in_at IS NOT NULL",
    );
    const who = person.name ?? person.email;
    const outcome = {
      owner:
        `${who} becomes ${titleOf(roleOf.owner)}` +
        (replacing ? `, and the account ${asked.replaces} is suspended` : ""),
      operations: `${who} becomes ${titleOf(roleOf.operations)} for a limited time`,
      single_operator: `${who} may decide alone again`,
    }[asked.outcome];
    const { messages } = this.ceremony;
    const message = {
      template: "staff.recovery",
      event: s.audit,
      values: { outcome, reason: asked.reason, effective_at: effective.toISOString() },
    };
    await messages.staff(
      s.tx,
      rows.map((r) => r.id),
      { ...message, values: { ...message.values, link: messages.to("recovery") } },
    );
    // They have no account here, so there is no address that they could open.
    const known = new Set(rows.map((r) => r.email?.toLowerCase()));
    const others = this.decided.contacts!.filter((a) => !known.has(a.toLowerCase()));
    await messages.contacts(s.tx, others, message);
  }
  private async changed(s: Step, person: Account, before: readonly Held[]) {
    const names = (grants: readonly Held[]) =>
      grants.map((g) => titleOf(g.role)).join(", ") || "None";
    await this.ceremony.messages.staff(s.tx, [person.id], {
      template: "staff.role_changed",
      event: s.audit,
      values: {
        role: names(await held(s.tx, person.id, s.now)),
        former_role: names(before),
        time: s.now.toISOString(),
      },
    });
  }
}
