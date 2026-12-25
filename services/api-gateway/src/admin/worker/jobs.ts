// Carries out at the identity provider what was decided about an account. On this side a decision counts
// at once; this makes the provider say the same. Every piece of work can be repeated: it looks at how
// things are before it changes them, and a worker that was too slow neither sends nor writes anything.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { Problem } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { retrySeconds } from "../../common/retry";
import type { Config } from "../../config/config";
import { transaction } from "../../db/transaction";
import { append } from "../audit";
import type { Messages } from "../mail";
import { ask, type JobKind } from "../work";
import { found } from "../findings";
import {
  addressOf,
  Declined,
  linkMinutes,
  type Factor,
  type Hands,
  type Operator,
} from "./operator";
export interface Side {
  readonly issuer: string;
  readonly operator: Operator;
}
export interface Sides {
  // The console's client, to which the page behind a link leads in the end.
  readonly staff: Side & { readonly console: string };
  readonly customers: Side;
}
interface Claimed {
  readonly id: string;
  readonly realm: "staff" | "customers";
  readonly kind: JobKind;
  readonly subject_id: string;
  readonly parameters: Readonly<Record<string, string>>;
  readonly approval_id: string | null;
  readonly correlation_id: string;
  readonly attempts: number;
  readonly claimed_at: Date;
}
interface Person {
  readonly issuer: string;
  readonly subject: string | null;
  readonly email: string | null;
  readonly name: string | null;
  readonly status: string;
}
interface Done {
  readonly result: string;
  // Nothing was left to do, and the result says why.
  readonly cancelled?: boolean;
  // The account at the provider, where it was not known before.
  readonly subject?: string;
  // The person needs a link with which they set up how they sign in.
  readonly link?: boolean;
  // That link went out.
  readonly sent?: boolean;
  readonly factors?: readonly Factor[];
  // Somebody has followed the last link that went to their address.
  readonly proven?: boolean;
  readonly gone?: "all" | { readonly id: string };
  // A member of staff: the account from before, which is deleted.
  readonly former?: string;
  // A customer: the same, and the one that took its place.
  readonly replaced?: Former & { readonly by: string };
}
interface Former {
  readonly subject: string;
  // The providers at which the person had connected an account.
  readonly connected: readonly string[];
}
interface Known {
  readonly id: string;
  readonly provider_ref: string;
  readonly kind: Kind;
  readonly label: string | null;
  readonly removal_asked_at: Date | null;
  readonly removed_at: Date | null;
}
interface Change {
  readonly id: string;
  readonly kind: Kind;
  readonly label: string | null;
  readonly what: "added" | "removed";
  // The person or the administration asked for it, or it was there before the person came here.
  readonly expected: boolean;
}
type Kind = "passkey" | "authenticator_app";
// A person has to look at it. Trying again would end the same way.
class Final extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
// What the trail calls it. Removing and reading say what became of each factor instead.
const actions: Partial<Record<JobKind, string>> = {
  create: "provider.account_created",
  enable: "provider.account_enabled",
  disable: "provider.account_disabled",
  end_sessions: "provider.sessions_ended",
  reset_factors: "provider.factors_reset",
  set_up: "provider.link_sent",
};
const kinds: Readonly<Record<string, Kind>> = {
  webauthn: "passkey",
  "webauthn-passwordless": "passkey",
  otp: "authenticator_app",
};
const passkey = (f: Factor) => kinds[f.type] === "passkey";
const names: Readonly<Record<Kind, string>> = {
  passkey: "Passkey",
  authenticator_app: "Authenticator app",
};
// Nothing of this happens without the approval that asked for it.
const behind: Partial<Record<JobKind, readonly string[]>> = {
  create: ["staff.invite"],
  enable: ["staff.reinstate", "user.reinstate"],
  reset_factors: ["staff.authenticators.reset", "user.mfa.reset"],
  set_up: ["staff.invite", "staff.reinstate", "staff.authenticators.reset"],
};
// How long one piece of work may send requests, and how long nobody else takes it.
const turn = 30,
  lease = turn + 15;
const late = "10 minutes";
// How far the clocks of the provider and of the database may differ.
const apart = "5 minutes";
// How long a link can lead to a passkey, in minutes. Whoever opens it at the last moment still has the
// page in front of them, for ten minutes at most.
const works = linkMinutes + 15;
const needless = (result: string): Done => ({ result, cancelled: true });
// Somebody was suspended or came back since. The later decision has work of its own.
const superseded = needless("superseded");
export class Jobs {
  readonly metrics = { done: 0, retried: 0, failed: 0 };
  // When somebody's factors may be due again.
  private next = 0;
  constructor(
    private readonly db: Pool,
    private readonly cfg: Pick<Config, "retryCap">,
    private readonly sides: Sides,
    private readonly messages: Messages,
    private readonly log: Logger,
  ) {}
  async step() {
    const job = await this.claim();
    if (!job) return this.remind();
    try {
      const signal = AbortSignal.timeout(turn * 1000);
      const { operator, issuer } = this.sides[job.realm];
      const person = await this.person(job);
      // The settings of this process are for another realm than the one this person belongs to.
      if (person.issuer !== issuer) throw new Problem("dependency.unavailable");
      const done = await this.carryOut(job, person, operator.during(signal));
      await (done instanceof Date ? this.hold(job, done) : this.finish(job, done));
    } catch (e) {
      await this.again(job, e);
    }
    return true;
  }
  // The work of one person is done in the order in which it was decided. A reading waits for everything
  // before it, and nothing waits for a reading or for a link that is held back. OFFSET 0 makes PostgreSQL
  // look at the few rows of one person instead of comparing all of them.
  private async claim() {
    const { rows } = await this.db.query<Claimed>(
      `UPDATE platform.provider_jobs SET attempts=attempts+1,available_at=now()+$1*interval '1 second'
 WHERE id=(SELECT j.id FROM platform.provider_jobs j WHERE j.state='queued' AND j.available_at<=now()
  AND NOT EXISTS (SELECT 1 FROM platform.provider_jobs e WHERE e.subject_id=j.subject_id AND e.id<j.id
   AND e.state='queued' AND (e.held_until IS NULL OR e.held_until<=now())
   AND (e.kind<>'read_factors' OR j.kind='read_factors') OFFSET 0)
  ORDER BY j.available_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,realm,kind,subject_id,parameters,approval_id,correlation_id,attempts,now() AS claimed_at`,
      [lease],
    );
    return rows[0];
  }
  // Everybody's factors are read once an hour, whether or not they sign in.
  private async remind() {
    if (performance.now() < this.next) return false;
    const asked = await transaction(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: string; now: Date }>(
        `UPDATE platform.users SET factors_asked_at=now() WHERE id=(SELECT u.id FROM platform.users u
  WHERE u.status='active' AND u.subject IS NOT NULL AND u.factors_asked_at<now()-interval '1 hour'
   AND NOT EXISTS (SELECT 1 FROM platform.provider_jobs j WHERE j.subject_id=u.id
    AND j.kind='read_factors' AND j.state='queued' OFFSET 0)
  ORDER BY u.factors_asked_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,now()`,
      );
      const [due] = rows;
      if (due)
        await ask(
          tx,
          {
            realm: "staff",
            kind: "read_factors",
            subject: due.id,
            correlation: external("req"),
          },
          due.now,
        );
      return !!due;
    });
    if (!asked) this.next = performance.now() + 60000;
    return asked;
  }
  private async person({ realm, kind, subject_id, approval_id }: Claimed) {
    const allowed = behind[kind];
    if (allowed) {
      const { rows } = await this.db.query<{ kind: string; state: string; target: string }>(
        "SELECT kind,state,target FROM platform.approvals WHERE id=$1",
        [approval_id],
      );
      const [a] = rows;
      const target = external(realm === "staff" ? "stf" : "usr", subject_id);
      const stands = a?.state === "approved" || a?.state === "executed";
      if (!a || !stands || a.target !== target || !allowed.includes(a.kind))
        throw new Final("approval_void");
    }
    const { rows } = await this.db.query<Person>(
      realm === "staff"
        ? "SELECT issuer,subject,email,name,status FROM platform.users WHERE id=$1"
        : "SELECT issuer,subject,email,NULL AS name,status FROM control.users WHERE id=$1",
      [subject_id],
    );
    if (!rows[0]) throw new Final("unknown_person");
    return rows[0];
  }
  // A date says that it cannot be done before that.
  private async carryOut(job: Claimed, p: Person, at: Hands): Promise<Done | Date> {
    const { subject } = p,
      staff = job.realm === "staff",
      active = p.status === "active";
    switch (job.kind) {
      case "create":
        return active ? this.create(p, at) : superseded;
      case "enable": {
        if (!active) return superseded;
        if (!subject) return this.create(p, at);
        if (!(await at.enable(subject, true))) throw new Final("absent");
        // Without a passkey they could not come back in.
        const none = staff && !(await at.credentials(subject))?.some(passkey);
        return { result: "enabled", link: none };
      }
      case "disable": {
        if (active) return superseded;
        // Without a known account there is none that this person ever got a link for.
        if (!subject || !(await at.enable(subject, false))) return { result: "absent" };
        await at.endSessions(subject);
        return { result: "disabled" };
      }
      case "end_sessions": {
        const there = !!subject && (await at.endSessions(subject));
        return { result: there ? "ended" : "absent" };
      }
      case "reset_factors":
        if (!staff) return this.replaceCustomer(job, p, at);
        if (!subject) return active ? this.create(p, at) : superseded;
        return this.replaceStaff(p, subject, at);
      case "set_up":
        return active ? this.link(job, subject, at) : superseded;
      case "remove_factor": {
        const id = internal("atr", job.parameters.authenticator_id ?? "");
        const { rows } = await this.db.query<Pick<Known, "provider_ref">>(
          "SELECT provider_ref FROM platform.authenticators WHERE id=$1 AND user_id=$2",
          [id, job.subject_id],
        );
        if (!id || !rows[0]) throw new Final("absent");
        // One that is not there any more is what was asked for.
        if (subject) await at.remove(subject, rows[0].provider_ref);
        return { result: "removed", gone: { id } };
      }
      case "read_factors": {
        const factors = (subject && (await at.credentials(subject))) || [];
        // Asked last: a passkey from the link is only there once the link was followed.
        const proven = !!subject && !!(await at.account(subject))?.emailVerified;
        return { result: "read", factors, proven };
      }
    }
  }
  // An account without a password and without a factor. Nobody can use it before the link was used.
  private async create(p: Person, at: Hands): Promise<Done> {
    const usable = (a: { readonly enabled?: boolean }) => {
      // Somebody switched it off at the provider, and an invitation is no decision about that.
      if (a.enabled === false) throw new Final("account_off");
    };
    const known = p.subject ? await at.account(p.subject) : undefined;
    if (known) {
      usable(known);
      return { result: "known", link: true };
    }
    // An earlier attempt may have created it without hearing the answer.
    const take = async (email: string) => {
      const there = await at.byAddress(email);
      if (!there) return;
      usable(there);
      // It belongs to somebody who uses it. They sign in, and get the role then.
      if ((await at.credentials(there.id))?.length) throw new Final("account_in_use");
      return { result: "found", subject: there.id, link: true };
    };
    const newcomer = { email: p.email!, name: p.name ?? p.email! };
    const earlier = await take(newcomer.email);
    if (earlier) return earlier;
    const made = await at.create(newcomer);
    if (made) return { result: "created", subject: made, link: true };
    const other = await take(newcomer.email);
    if (!other) throw new Final("taken");
    return other;
  }
  // A member of staff gets a new account at the provider, and the one from before is deleted. Removing
  // everything from that one is not enough. A page of the provider that is still open belongs to the
  // account, and whoever has it in front of them can add a passkey afterwards. An attempt that was
  // interrupted goes on with the new account that it finds.
  private async replaceStaff(
    { email, name, status }: Person,
    former: string,
    at: Hands,
  ): Promise<Done> {
    const active = status === "active";
    if (await at.enable(former, false)) {
      await at.endSessions(former);
      const known = (await at.account(former))?.email?.toLowerCase();
      // Two people have agreed about somebody with the address that stands here. The next link goes there.
      if (!known || known !== email?.toLowerCase()) throw new Final("address_changed");
      await at.drop(former);
    }
    const newcomer = { email: email!, name: name ?? email! };
    const there = await at.byAddress(newcomer.email);
    if (there) {
      if ((await at.credentials(there.id))?.length) throw new Final("account_in_use");
      // Somebody may have suspended them or let them back in since the attempt before.
      await at.enable(there.id, active);
    }
    const subject = there?.id ?? (await at.create(newcomer, active));
    if (!subject) throw new Final("taken");
    return { result: "replaced", subject, former, link: active, gone: "all" };
  }
  // A link lets in a passkey. So a second one waits until the first is over, and whoever has a passkey gets
  // none: with it they add another one in the console. After an answer that got lost another link goes out,
  // because the first may never have left. Only one of the two is written down, so a second passkey is found.
  private async link(job: Claimed, subject: string | null, at: Hands): Promise<Done | Date> {
    const there = subject && (await at.credentials(subject));
    if (!subject || !there) throw new Final("absent");
    if (there.some(passkey)) return needless("has_passkey");
    const { rows } = await this.db.query<{ waiting: boolean; until: Date | null }>(
      `SELECT coalesce(bool_or(j.state='queued' AND j.id<$2),false) AS waiting,
  max(j.sent_at+$3*interval '1 minute') FILTER (WHERE j.sent_at>now()-$3*interval '1 minute'
   AND NOT EXISTS (SELECT 1 FROM platform.authenticators a WHERE a.explained_by=j.id)) AS until
 FROM platform.provider_jobs j WHERE j.subject_id=$1 AND j.kind='set_up'`,
      [job.subject_id, job.id, works],
    );
    const { waiting, until } = rows[0]!;
    // An earlier decision asked for one as well, and that one is held back until it can go out.
    if (waiting) return needless("link_waiting");
    if (until) return until;
    if (!(await at.setUp(subject, this.sides.staff.console))) throw new Final("absent");
    return { result: "sent", sent: true };
  }
  // A customer gets a new account at the provider, with the same name and address and nothing else, and the
  // one from before is deleted. A page of the provider that is still open belongs to an account, and so does
  // every link, session, factor and connected account. With the account all of them are gone.
  private async replaceCustomer(
    job: Claimed,
    { issuer, subject, email, status }: Person,
    at: Hands,
  ): Promise<Done> {
    let account = subject!;
    let former = await this.former(job);
    if (!former) {
      // Nobody gets in from here on, however long the rest takes.
      if (!(await at.enable(account, false))) throw new Final("absent");
      await at.endSessions(account);
      const known = await at.account(account),
        connected = await at.connected(account);
      if (!known || !connected) throw new Final("absent");
      // Two people have agreed to give the account back to whoever has the address that AgentForge knows.
      // Somebody may have put another one there since.
      if (addressOf(known) !== email?.toLowerCase()) throw new Final("address_changed");
      const successor = await at.successor(known, job.id);
      // The one that belongs to this work is still switched off.
      if (successor?.enabled !== false) throw new Final("taken");
      former = { subject: account, connected };
      await this.swap(job, issuer, former, successor.id);
      account = successor.id;
    }
    await at.drop(former.subject);
    // Whoever is disabled in AgentForge stays switched off there too.
    const released = await at.release(account, status === "active");
    if (!released) throw new Final("absent");
    if (released === "taken") throw new Final("taken");
    return { result: "replaced", replaced: { ...former, by: account } };
  }
  // What an earlier attempt of the same work has done already.
  private async former({ id }: Claimed) {
    const { rows } = await this.db.query<Former>(
      "SELECT subject,connected FROM control.former_accounts WHERE job_id=$1",
      [id],
    );
    return rows[0];
  }
  // From here on the new account is this person, and the one from before is nobody.
  private async swap(job: Claimed, issuer: string, former: Former, account: string) {
    await transaction(this.db, async (tx) => {
      if (!(await this.ours(tx, job))) throw new Problem("dependency.unavailable");
      await tx.query(
        `INSERT INTO control.former_accounts (issuer,subject,user_id,job_id,connected)
 VALUES ($1,$2,$3,$4,$5)`,
        [issuer, former.subject, job.subject_id, job.id, former.connected],
      );
      await tx.query("UPDATE control.users SET subject=$2 WHERE id=$1", [job.subject_id, account]);
    });
  }
  // Nobody else has taken the work meanwhile, and nobody does before the end of this transaction.
  private async ours(tx: PoolClient, { id, attempts }: Claimed) {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM platform.provider_jobs WHERE id=$1 AND state='queued' AND attempts=$2 FOR UPDATE`,
      [id, attempts],
    );
    return !!rowCount;
  }
  // Another link of this person still works. This one goes out by itself once that is over.
  private async hold(job: Claimed, until: Date) {
    await transaction(this.db, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE platform.provider_jobs SET held_until=$3,available_at=$3,last_error_code=NULL
 WHERE id=$1 AND state='queued' AND attempts=$2`,
        [job.id, job.attempts, until],
      );
      if (rowCount)
        await append(tx, {
          ...this.about(job),
          action: actions[job.kind]!,
          outcome: "held",
          code: "link_open",
          details: { operation: job.kind, held_until: until.toISOString() },
        });
    });
  }
  // Writes down what happened, unless somebody else has taken the work meanwhile.
  private async finish(job: Claimed, done: Done) {
    const { realm, kind, subject_id, approval_id, correlation_id } = job;
    const staff = realm === "staff";
    const finished = await transaction(this.db, async (tx) => {
      // AgentForge lets the customer in again. This comes first, because the relay sees a customer only as
      // long as there is work about them.
      if (done.replaced) {
        if (!(await this.ours(tx, job))) return false;
        await tx.query("UPDATE control.users SET sessions_from=clock_timestamp() WHERE id=$1", [
          subject_id,
        ]);
      }
      const { rowCount } = await tx.query(
        `UPDATE platform.provider_jobs SET state='done',finished_at=now(),last_error_code=NULL,
 sent_at=CASE WHEN $3 THEN now() END WHERE id=$1 AND state='queued' AND attempts=$2`,
        [job.id, job.attempts, !!done.sent],
      );
      if (!rowCount) return false;
      // There is nothing to read in a new account yet.
      if (done.subject)
        await tx.query(
          "UPDATE platform.users SET subject=$2,factors_asked_at=now(),updated_at=now() WHERE id=$1",
          [subject_id, done.subject],
        );
      if (done.link)
        await ask(
          tx,
          {
            realm: "staff",
            kind: "set_up",
            subject: subject_id,
            approval: approval_id ?? undefined,
            correlation: correlation_id,
          },
          job.claimed_at,
        );
      const changes = [
        ...(done.factors ? await this.compare(tx, job, done.factors, !!done.proven) : []),
        ...(done.gone && staff ? await this.gone(tx, subject_id, done.gone) : []),
      ];
      if (approval_id)
        await tx.query(
          `UPDATE platform.approvals SET state='executed',executed_at=now(),closed_at=now()
 WHERE id=$1 AND state='approved' AND NOT EXISTS
  (SELECT 1 FROM platform.provider_jobs WHERE approval_id=$1 AND state<>'done')`,
          [approval_id],
        );
      await tx.query(
        `UPDATE platform.findings SET resolved_at=now() WHERE kind='provider_work_failed' AND target=$1
 AND resolved_at IS NULL AND details->>'operation'=$2`,
        [this.about(job).target, kind],
      );
      // A reset is one decision, and its link tells the person. Everything else is told one by one.
      const each = done.gone === "all" ? [] : changes;
      for (const c of each) await this.tell(tx, subject_id, c);
      // The audit trail comes last, as in every other transaction.
      const action = actions[kind];
      if (action)
        await append(tx, {
          ...this.about(job),
          action,
          ...(done.cancelled
            ? { outcome: "cancelled", code: done.result }
            : { outcome: "allowed" }),
          details: {
            operation: kind,
            result: done.result,
            ...(done.gone === "all" ? { authenticators: changes.length } : {}),
            // Afterwards nothing else says that the two belong to the same person.
            ...(done.replaced
              ? {
                  former_account: done.replaced.subject,
                  new_account: done.replaced.by,
                  connected_accounts: done.replaced.connected,
                }
              : {}),
            ...(done.former ? { former_account: done.former, new_account: done.subject } : {}),
          },
        });
      for (const c of each)
        await append(tx, {
          ...this.about(job),
          action: "authenticator." + c.what,
          outcome: "allowed",
          details: {
            authenticator_id: external("atr", c.id),
            kind: c.kind,
            result: c.expected ? "expected" : "unexpected",
          },
        });
      return true;
    });
    if (finished) this.metrics.done++;
  }
  private about({ realm, subject_id, approval_id, correlation_id }: Claimed) {
    const staff = realm === "staff";
    return {
      actor_type: "system",
      actor_id: "identity-worker",
      target_type: staff ? "staff" : "user",
      target: external(staff ? "stf" : "usr", subject_id),
      authority: approval_id && external("apr", approval_id),
      correlation_id,
    } as const;
  }
  // The copy of somebody's second factors follows the provider.
  private async compare(tx: PoolClient, job: Claimed, factors: readonly Factor[], proven: boolean) {
    const { subject_id: person } = job;
    const changes: Change[] = [];
    // Another piece of work removed factors after this reading had begun, so it is out of date.
    const { rowCount: outdated } = await tx.query(
      `SELECT 1 FROM platform.provider_jobs WHERE subject_id=$1 AND finished_at>=$2
 AND kind=ANY('{reset_factors,remove_factor}') LIMIT 1`,
      [person, job.claimed_at],
    );
    if (outdated) {
      await ask(
        tx,
        {
          realm: "staff",
          kind: "read_factors",
          subject: person,
          parameters: job.parameters,
          correlation: job.correlation_id,
        },
        job.claimed_at,
      );
      return changes;
    }
    const { rows } = await tx.query<Known>(
      `SELECT id,provider_ref,kind,label,removal_asked_at,removed_at FROM platform.authenticators
 WHERE user_id=$1 FOR UPDATE`,
      [person],
    );
    const known = new Map(rows.map((r) => [r.provider_ref, r]));
    const there = factors
      .flatMap((f) => {
        const kind = kinds[f.type];
        return kind ? [{ ...f, kind, label: f.userLabel?.trim().slice(0, 100) || null }] : [];
      })
      // The oldest first, because a passkey can only be the reason for a later one.
      .sort((a, b) => (a.createdDate ?? 0) - (b.createdDate ?? 0));
    const arrival = there.some((f) => !known.has(f.id)) ? await this.arrival(tx, job) : undefined;
    for (const { id: ref, kind, label, createdDate } of there) {
      const k = known.get(ref);
      const id = k?.id ?? uuid();
      let expected = false;
      if (k)
        await tx.query(
          `UPDATE platform.authenticators SET label=$2,seen_at=now(),removed_at=NULL,
 removal_asked_at=CASE WHEN removed_at IS NULL THEN removal_asked_at END WHERE id=$1`,
          [id, label],
        );
      else {
        const added = new Date(createdDate ?? Date.now());
        // One without a date was put in together with the account.
        const brought = !!arrival && (createdDate === undefined || added <= arrival);
        // An app has no such reason: nobody is asked to add one.
        const cause =
          kind === "passkey" && !brought ? await this.cause(tx, person, added, proven) : undefined;
        expected = brought || !!cause;
        await tx.query(
          `INSERT INTO platform.authenticators (id,user_id,provider_ref,kind,label,added_at,explained_by,
 seen_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())`,
          [id, person, ref, kind, label, added, cause ?? null],
        );
      }
      // One that was gone is back: the provider was restored from a backup, and nobody asked for that.
      if (k && !k.removed_at) continue;
      changes.push({ id, kind, label, what: "added", expected });
      if (!expected)
        await found(tx, this.log, {
          kind: "factor_unknown",
          target: external("atr", id),
          details: { staff_id: external("stf", person), kind },
        });
    }
    const refs = new Set(there.map((f) => f.id));
    for (const k of rows)
      if (!k.removed_at && !refs.has(k.provider_ref))
        changes.push(...(await this.gone(tx, person, k)));
    return changes;
  }
  // Until when somebody counts as having brought along what the first reading of them finds. Whoever
  // was sent a link came without anything.
  private async arrival(tx: PoolClient, job: Claimed) {
    const { rows } = await tx.query<{ until: Date }>(
      `SELECT u.created_at+interval '${apart}' AS until FROM platform.users u WHERE u.id=$1
 AND NOT EXISTS (SELECT 1 FROM platform.authenticators WHERE user_id=$1)
 AND NOT EXISTS (SELECT 1 FROM platform.provider_jobs WHERE subject_id=$1
  AND (sent_at IS NOT NULL OR (kind='read_factors' AND state='done' AND id<>$2)))`,
      [job.subject_id, job.id],
    );
    return rows[0]?.until;
  }
  // What a new passkey came from: a visit from the console by somebody who had one already, or a link that
  // somebody has followed. Each of these is the reason for one passkey.
  private async cause(tx: PoolClient, person: string, added: Date, proven: boolean) {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT j.id FROM platform.provider_jobs j WHERE j.subject_id=$1
 AND ((j.kind='read_factors' AND j.parameters ? 'enrolled'
   AND j.created_at BETWEEN $2::timestamptz-interval '${apart}' AND $2::timestamptz+interval '15 minutes'
   AND EXISTS (SELECT 1 FROM platform.authenticators a WHERE a.user_id=$1 AND a.kind='passkey'
    AND a.added_at<$2 AND (a.removed_at IS NULL OR a.removed_at>$2)))
  OR ($4 AND j.sent_at BETWEEN $2::timestamptz-$3*interval '1 minute'
   AND $2::timestamptz+interval '${apart}'))
 AND NOT EXISTS (SELECT 1 FROM platform.authenticators a WHERE a.explained_by=j.id)
 ORDER BY j.kind='set_up',j.id LIMIT 1`,
      [person, added, works, proven],
    );
    return rows[0]?.id;
  }
  // Says which of them were still there, so that each one is told and written down once.
  private async gone(tx: PoolClient, person: string, which: "all" | { readonly id: string }) {
    const { rows } = await tx.query<Known>(
      `UPDATE platform.authenticators SET removed_at=now()
 WHERE user_id=$1 AND removed_at IS NULL AND ($2::uuid IS NULL OR id=$2)
 RETURNING id,kind,label,removal_asked_at`,
      [person, which === "all" ? null : which.id],
    );
    return rows.map(({ id, kind, label, removal_asked_at }): Change => {
      const expected = which !== "all" && !!removal_asked_at;
      return { id, kind, label, what: "removed", expected };
    });
  }
  // The provider writes to somebody who registers a factor. This says what it cannot know.
  private async tell(tx: PoolClient, person: string, c: Change) {
    if (c.what === "added" && c.expected) return;
    await this.messages.staff(tx, [person], {
      template: "staff.authenticator_changed",
      event: c.id + ":" + c.what,
      values: {
        change: `${names[c.kind]} ${c.what}`,
        ...(c.label ? { name: c.label } : {}),
        time: new Date().toISOString(),
      },
    });
  }
  private async again(job: Claimed, e: unknown) {
    const last =
      e instanceof Final
        ? e.code
        : e instanceof Declined
          ? "declined_" + e.status
          : // The account belongs to somebody else here.
            (e as { constraint?: string }).constraint === "users_issuer_subject_key"
            ? "taken"
            : undefined;
    const code = (last ?? (e as { code?: string }).code ?? "failed").slice(0, 60);
    await transaction(this.db, async (tx) => {
      const { rows } = await tx.query<{ late: boolean }>(
        `UPDATE platform.provider_jobs SET last_error_code=$3,state=$4,
 finished_at=CASE WHEN $4='failed' THEN now() END,
 available_at=CASE WHEN $4='failed' THEN available_at ELSE now()+$5*interval '1 second' END
 WHERE id=$1 AND state='queued' AND attempts=$2 AND (held_until IS NULL OR held_until<=now())
 RETURNING coalesce(held_until,created_at)<now()-interval '${late}' AS late`,
        [
          job.id,
          job.attempts,
          code,
          last ? "failed" : "queued",
          retrySeconds(job.attempts, this.cfg.retryCap),
        ],
      );
      // Somebody else has it by now, or it was only the answer to the last commit that got lost.
      if (!rows[0]) return;
      if (last) this.metrics.failed++;
      else this.metrics.retried++;
      const event = "provider_jobs." + (last ? "failed" : "retried");
      this.log.warn({ event, kind: job.kind, last_error_code: code });
      if (!last && !rows[0].late) return;
      const about = this.about(job);
      await found(tx, this.log, {
        kind: "provider_work_failed",
        target: about.target,
        details: { operation: job.kind, code },
      });
      if (last && job.kind !== "read_factors")
        await append(tx, {
          ...about,
          action: actions[job.kind] ?? "authenticator.removed",
          outcome: "failed",
          code,
          details: { operation: job.kind },
        });
    });
  }
}
