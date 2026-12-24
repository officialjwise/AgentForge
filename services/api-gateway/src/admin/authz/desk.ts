// Every request of a member of staff goes through here. One transaction loads who they are and what
// they hold, decides, does the work and writes the audit entry, so none of them can exist alone.
import type { Pool, PoolClient } from "pg";
import type { Logger } from "pino";
import { Reply, type Call } from "../../api/http";
import { unsafe, type Operation } from "../../api/operation";
import { canonical, sha256 } from "../../common/crypto";
import { Problem, refuse } from "../../common/errors/problem";
import { external } from "../../common/ids";
import { once } from "../../common/idempotency/store";
import { ahead } from "../../common/time";
import type { Shared, Staff } from "../../config/config";
import { moment, scoped } from "../../db/transaction";
import { append, type Fact } from "../audit";
import { setting } from "../settings";
import {
  decide,
  reading,
  version,
  type Action,
  type Asked,
  type Decision,
  type Verb,
} from "./engine";
export interface Person {
  readonly id: string;
  readonly status: "active" | "disabled";
  readonly email: string | null;
  readonly name: string | null;
  readonly time_zone: string | null;
}
export interface Held {
  readonly id: string;
  readonly role: string;
  readonly origin: "api" | "bootstrap" | "recovery";
  readonly granted_at: Date;
  readonly expires_at: Date | null;
}
export interface Target {
  readonly type: string;
  // The public ID.
  readonly id: string;
  // Internal ID of the tenant that it concerns.
  readonly tenant?: string | null;
}
type Hook = () => void | Promise<void>;
type Outcome<T> = { readonly reply: Reply<T> } | { readonly problem: Problem };
const everything: readonly Verb[] = [
  "read",
  "change",
  "execute",
  "rotate",
  "consent",
  "approve",
  "propose",
  "own",
];
const changing = everything.filter((verb) => !reading.has(verb));
const order = ["allowed", "step_up_required", "role_not_permitted", "no_grant", "prohibited"];
export const governing = "SELECT pg_advisory_xact_lock(hashtext('agentforge.platform.governance'))";
export const staffName = "coalesce(display_name,name)";
// One request, after it was allowed.
export class Duty {
  // Runs once the work is committed.
  readonly after: Hook[] = [];
  written = 0;
  constructor(
    readonly tx: PoolClient,
    readonly call: Call,
    readonly person: Person,
    readonly grants: readonly Held[],
    readonly asked: Asked,
    // The action and the role that allowed the request. Something more specific can replace them.
    public action: Action | undefined,
    public decision: Decision | undefined,
    // The database's clock. Tests move it.
    readonly now: Date,
  ) {}
  get actor() {
    return this.person.id;
  }
  get roles() {
    return this.asked.roles;
  }
  // Who did it, as every entry of this request says it.
  who(): Pick<
    Fact,
    | "actor_type"
    | "actor_id"
    | "session_ref"
    | "authenticated_at"
    | "acr"
    | "policy_version"
    | "correlation_id"
  > {
    const { principal, ctx } = this.call;
    return {
      actor_type: "staff",
      actor_id: external("stf", this.person.id),
      session_ref: principal.sessionRef ?? null,
      authenticated_at: principal.mfaAt ? new Date(principal.mfaAt * 1000) : null,
      acr: principal.acr ?? null,
      policy_version: version,
      correlation_id: ctx.request_id,
    };
  }
  // For a rule that only the work itself could check.
  async refuse(target: Target, problem: Problem, more: Partial<Fact> = {}) {
    const code = more.code ?? problem.extra.reason ?? problem.code;
    await this.audit(target, { ...more, outcome: "denied", code });
    return new Denied(problem);
  }
  async audit(
    target: Target,
    more: Partial<Omit<Fact, "target" | "target_type" | "tenant">> & Pick<Fact, "outcome">,
    id?: string,
  ) {
    this.written++;
    return append(
      this.tx,
      {
        ...this.who(),
        action: this.action ?? this.call.op.id,
        class: this.decision?.class ?? null,
        role: this.decision?.role ?? null,
        ...more,
        target_type: target.type,
        target: target.id,
        tenant: target.tenant ?? null,
      },
      this.now,
      id,
    );
  }
}
// A refusal that was found while the work was being done. The entry about it is written and stays,
// so this is an answer inside the transaction and an error only after the commit.
export class Denied {
  constructor(readonly problem: Problem) {}
}
export interface Options {
  // Verbs of the matrix that this request is about. By default all of them for a look at something,
  // and for everything else only those that let somebody change something.
  readonly wanted?: readonly Verb[];
  // It only looks at something that the verbs would let somebody change, so the second factor does
  // not have to be recent.
  readonly looking?: boolean;
}
// The object that an address names, for an entry that nothing more specific describes.
function addressed({ op, params }: Call): Target {
  const [name, id] = Object.entries(params as Record<string, string>)[0] ?? [];
  return name && id
    ? { type: name.replace(/_id$/, ""), id: id.slice(0, 200) }
    : { type: "operation", id: op.id };
}
export class Desk {
  constructor(
    readonly db: Pool,
    readonly cfg: Shared & { readonly cursor: string },
    private readonly factor: Staff["factor"],
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}
  // The database's clock, which every decision reads.
  moment(tx: PoolClient) {
    return moment(tx, this.now);
  }
  get acr(): "phr" | "mfa" {
    return this.factor === "phishing_resistant" ? "phr" : "mfa";
  }
  // Something that concerns only the caller, such as their own sessions. Nobody else is affected and
  // no role is needed, so there is nothing to decide.
  async own<O extends Operation, T>(call: Call<O>, fn: (d: Duty) => Promise<T | Reply<T>>) {
    let after: Duty["after"] = [];
    const reply = await scoped(this.db, this.cfg, {}, async (tx) => {
      const d = await this.enter(tx, call as unknown as Call);
      ({ after } = d);
      const result = await fn(d);
      return result instanceof Reply ? result : new Reply(result);
    });
    for (const f of after) await f();
    return reply;
  }
  async run<O extends Operation, T>(
    call: Call<O>,
    fn: (d: Duty) => Promise<T | Reply<T> | Denied>,
    { wanted = unsafe(call.op.method) ? changing : everything, looking = false }: Options = {},
  ): Promise<Reply<T>> {
    const request = call as unknown as Call;
    const duties = [call.op.duty!].flat() as readonly Action[];
    let after: Duty["after"] = [];
    const outcome: Outcome<T> = await scoped(this.db, this.cfg, {}, async (tx) => {
      const look = async () => {
        const d = await this.enter(tx, request);
        const [first] = duties
          .map((action) => ({ action, decision: decide(action, wanted, d.asked, looking) }))
          .sort((a, b) => order.indexOf(a.decision.reason) - order.indexOf(b.decision.reason));
        ({ action: d.action, decision: d.decision } = first!);
        const { decision } = first!;
        return { d, decision, problem: this.refusal(decision, d.asked.window) };
      };
      let seen = await look();
      // Whatever changes something takes its turn. What was true when it began stays true until it
      // is written, so two requests can never act on each other's former state. That is why the
      // permission is looked at once more. Whoever does not have it never waits, and keeps nobody
      // else waiting.
      if (!seen.problem && unsafe(call.op.method)) {
        await tx.query(governing);
        seen = await look();
      }
      const { d, decision, problem } = seen;
      ({ after } = d);
      if (problem) {
        await d.audit(addressed(request), { outcome: "denied", code: decision.reason });
        this.log.warn({
          event: "security.staff_denied",
          request_id: call.ctx.request_id,
          operation: call.op.id,
          actor: external("stf", d.actor),
          reason: decision.reason,
        });
        return { problem };
      }
      const work = async (): Promise<Reply<T | Denied>> => {
        const result = await fn(d);
        if (!d.written) await d.audit(addressed(request), { outcome: "allowed" });
        return result instanceof Reply ? result : new Reply<T | Denied>(result);
      };
      return this.repeatable(tx, request, work);
    });
    if ("problem" in outcome) throw outcome.problem;
    if (!outcome.reply.meta.replayed) for (const f of after) await f();
    return outcome.reply;
  }
  refusal({ reason }: Decision, window: number) {
    if (reason === "allowed") return;
    if (reason === "step_up_required")
      return new Problem("auth.step_up_required", undefined, undefined, {
        challenge: { acr: this.acr, maxAge: window },
      });
    if (reason === "prohibited") return refuse("policy.denied", "prohibited");
    return new Problem("auth.forbidden");
  }
  // The key of a refused request stays free.
  private async repeatable<T>(
    tx: PoolClient,
    call: Call,
    work: () => Promise<Reply<T | Denied>>,
  ): Promise<Outcome<T>> {
    const settle = (reply: Reply<T | Denied>): Outcome<T> =>
      reply.body instanceof Denied ? { problem: reply.body.problem } : { reply: reply as Reply<T> };
    if (!call.op.idempotent) return settle(await work());
    let fresh: Reply<T | Denied> | undefined;
    const { principal, op, params, query, body, key } = call;
    const { body: answer, replayed } = await once(
      tx,
      JSON.stringify([principal.id, op.id]),
      key!,
      sha256(canonical([params, query, body])),
      this.cfg.retention,
      async () => {
        fresh = await work();
        return fresh.body;
      },
      op.status,
      (value) => !(value instanceof Denied),
    );
    return settle(fresh ? fresh.first() : new Reply(answer, { replayed }));
  }
  private async enter(tx: PoolClient, call: Call) {
    const { principal } = call;
    const { rows } = await tx.query<Person & { now: Date }>(
      `SELECT id,status,email,coalesce(display_name,name) AS name,time_zone,
 now()+$2*interval '1 second' AS now FROM platform.users WHERE id=$1`,
      [principal.id, ahead(this.now)],
    );
    const { now, ...person } = rows[0]!;
    // Between the check of the session and this moment somebody may have suspended them.
    if (person.status !== "active") throw refuse("auth.session_revoked", "account_disabled");
    const grants = await held(tx, person.id, now);
    return new Duty(
      tx,
      call,
      person,
      grants,
      {
        roles: grants.map((g) => g.role),
        now: now.getTime() / 1000,
        factorAt: this.acr === "phr" && principal.acr !== "phr" ? undefined : principal.mfaAt,
        window: (await setting(tx, "staff.auth.step_up_window")) * 60,
      },
      undefined,
      undefined,
      now,
    );
  }
}
// The roles that count at this moment.
export async function held(tx: PoolClient, person: string, now: Date) {
  const { rows } = await tx.query<Held>(
    `SELECT id,role,origin,granted_at,expires_at FROM platform.role_grants
 WHERE user_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$2) ORDER BY id`,
    [person, now],
  );
  return rows;
}
