// The sessions behind every request. Each token names a session at the identity provider; a browser
// session sits on top of one and keeps its tokens here, sealed, so no token ever reaches a page.
// Table names carry no schema: the search path decides whose sessions these are.
import { setTimeout as delay } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import type { Principal } from "../common/auth";
import type { Context } from "../common/correlation/context";
import { sha256, token, type Vault } from "../common/crypto";
import { Problem, refuse } from "../common/errors/problem";
import { uuid } from "../common/ids";
import { scoped, see, type Retry } from "../db/transaction";
import { device } from "./device";
import type { Online } from "./online";
import { Refused, type Grant, type Provider } from "./provider";
import type { Realm } from "./realm";
import type { Claims, Logout, Tokens } from "./tokens";
export type Ending =
  | "signed_out"
  | "user_revoked"
  | "provider_logout"
  | "refresh_refused"
  | "account_disabled"
  | "administrator";
export interface Started {
  readonly user: string;
  readonly session: string;
  readonly client: string;
  readonly second: boolean;
}
// Something that a person did at the provider on their way here, such as registering a passkey.
export interface Acted {
  readonly user: string;
  readonly action: string;
}
export interface Ended {
  readonly user: string;
  readonly session: string;
  readonly client: string;
  readonly reason: Ending;
}
// Seconds.
export interface Lifetimes {
  readonly idle: number;
  readonly absolute: number;
}
// A person whose confirmed address was replaced, with the former one.
export interface Moved {
  readonly user: string;
  readonly email: string;
  readonly name: string | null;
  readonly time_zone: string | null;
}
// What the application does with these facts. Everything runs in the transaction of the change.
export interface Observer {
  created(tx: PoolClient, ctx: Context, user: string): Promise<void>;
  moved(tx: PoolClient, ctx: Context, m: Moved): Promise<void>;
  started(tx: PoolClient, ctx: Context, s: Started): Promise<void>;
  ended(tx: PoolClient, ctx: Context, s: Ended): Promise<void>;
  acted?(tx: PoolClient, ctx: Context, a: Acted): Promise<void>;
  lifetimes(tx: PoolClient): Promise<Lifetimes>;
}
// The provider still knows this browser, but the person has to prove again who they are.
export class Again extends Error {}
interface Held {
  readonly access: string;
  readonly refresh: string;
  readonly sid: string;
  readonly subject: string;
}
interface Known {
  readonly person: string;
  readonly status: string;
  readonly session: string | null;
  readonly refused: boolean | null;
  readonly current: boolean | null;
}
interface Web {
  readonly id: string;
  readonly person: string;
  readonly session: string;
  readonly tokens: Buffer | null;
  readonly access_expires_at: Date;
  readonly auth_time: number;
  readonly mfa_at: number | null;
  readonly acr: string | null;
  readonly end_reason: string | null;
  readonly unused: number;
  readonly over: boolean;
}
type Visitor = { readonly agent: string | undefined; readonly ctx: Context };
const minute = 60;
const endings: ReadonlySet<string> = new Set([
  "signed_out",
  "user_revoked",
  "provider_logout",
  "refresh_refused",
  "account_disabled",
  "administrator",
]);
const unknown = () => new Problem("auth.unauthenticated");
const revoked = () => new Problem("auth.session_revoked");
const disabled = () => refuse("auth.session_revoked", "account_disabled");
// Names a session in audit and custody records without helping anyone to find or use it.
export const reference = (vault: Vault, session: string) => vault.mac("session-ref", session);
export class Sessions {
  constructor(
    private readonly db: Pool,
    private readonly retry: Retry,
    private readonly realm: Realm,
    private readonly vault: Vault,
    private readonly provider: Provider,
    private readonly tokens: Tokens,
    private readonly online: Online,
    private readonly observer: Observer,
    private readonly now: () => number = Date.now,
  ) {}
  // A request with an access token, such as the command line's.
  async bearer(value: string, c: Claims, sid: string, { agent, ctx }: Visitor, fresh: boolean) {
    if (!this.realm.userClients.includes(c.client)) throw unknown();
    const known = await this.known(c, sid);
    if (known && known.status !== "active") throw disabled();
    if (known?.refused) throw revoked();
    const at = known?.session ? { person: known.person, session: known.session } : undefined;
    await this.honoured(value, fresh, at, ctx);
    const found =
      at && known?.current
        ? at
        : await scoped(this.db, this.retry, {}, async (tx) => {
            const person = await this.person(tx, c, ctx);
            return { person, session: await this.attach(tx, person, c, sid, { agent, ctx }) };
          });
    return this.principal(found, "bearer", c.client, c);
  }
  // A request with the browser's cookie.
  async browser(value: string, ctx: Context, fresh: boolean): Promise<Principal> {
    if (!/^[\w-]{43}$/.test(value)) throw unknown();
    let web = await this.look(sha256(value));
    let held = this.open(web);
    if (web.access_expires_at.getTime() - this.now() < minute * 1000)
      ({ web, held } = await this.renew(value, web, held, ctx));
    await this.honoured(held.access, fresh, web, ctx);
    const times = {
      authTime: web.auth_time,
      mfaAt: web.mfa_at ?? undefined,
      acr: web.acr ?? undefined,
    };
    return {
      ...this.principal(web, "cookie", this.realm.webClient, times),
      csrf: this.vault.mac("csrf", value),
      webSession: web.id,
    };
  }
  // Whether this browser is signed in already.
  async live(value: string | undefined) {
    if (!value) return false;
    try {
      return !!(await this.look(sha256(value)));
    } catch (e) {
      if (e instanceof Problem) return false;
      throw e;
    }
  }
  // After a sign-in at the provider. The browser gets a new value every time, so a value planted
  // before a sign-in or a second factor is worth nothing afterwards.
  async begin(
    grant: Grant,
    nonce: string,
    { agent, ctx }: Visitor,
    { second = false, did }: { readonly second?: boolean; readonly did?: string | undefined } = {},
  ) {
    const c = await this.tokens.access(grant.access),
      i = await this.tokens.identity(grant.id ?? "", nonce);
    const { sid, authTime } = c;
    if (!sid || !authTime || sid !== i.sid || c.subject !== i.subject) throw new Refused();
    const { demand } = this.realm;
    if (c.client !== this.realm.webClient || ((second || demand) && !c.mfaAt)) throw new Refused();
    // The provider refuses whoever has no passkey. One that lets them through is not set up as it has to
    // be, and asking a second time would only offer them another way in.
    if (demand === "phr" && c.acr !== "phr") throw new Refused();
    const value = token(),
      id = uuid();
    const held: Held = { ...grant, sid, subject: c.subject };
    const made = await scoped(this.db, this.retry, {}, async (tx) => {
      const person = await this.person(tx, c, ctx);
      const { idle, absolute } = await this.observer.lifetimes(tx);
      const { rows } = await tx.query<{ stale: boolean }>(
        `SELECT coalesce(u.sessions_from>=to_timestamp($3),false)
  OR coalesce(s.revoked_at IS NOT NULL AND greatest(s.revoked_at,s.auth_time)>=to_timestamp($3),false)
  OR coalesce(s.last_seen_at>to_timestamp($3) AND s.last_seen_at<now()-$4*interval '1 second',false)
  AS stale
 FROM users u LEFT JOIN auth_sessions s ON s.issuer=$1 AND s.sid_hash=$2 WHERE u.id=$5`,
        [this.realm.issuer, sha256(sid), authTime, idle, person],
      );
      // The provider's own session can outlive the limits an organization has set.
      if (rows[0]?.stale || authTime + absolute <= this.now() / 1000) throw new Again();
      const session = await this.attach(tx, person, c, sid, { agent, ctx });
      await tx.query(
        `INSERT INTO web_sessions (id,token_hash,session_id,user_id,tokens,access_expires_at,auth_time,
  mfa_at,acr,idle_seconds,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7),to_timestamp($8),$9,$10,to_timestamp($7+$11))`,
        [
          id,
          sha256(value),
          session,
          person,
          this.vault.seal("web-session", id, held),
          new Date(c.expiresAt * 1000),
          authTime,
          c.mfaAt ?? null,
          c.acr ?? null,
          idle,
          absolute,
        ],
      );
      if (did) await this.observer.acted?.(tx, ctx, { user: person, action: did });
      return { person, session };
    });
    return { value, ...made };
  }
  // The browser holds a new session now, so its former value stops working.
  async replace(former: string | undefined) {
    if (!former) return;
    await scoped(this.db, this.retry, { handle: sha256(former).toString("hex") }, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id,set_config('app.actor_id',user_id::text,true) FROM web_sessions
 WHERE token_hash=$1 AND ended_at IS NULL`,
        [sha256(former)],
      );
      if (rows[0]) await this.drop(tx, rows[0].id, "replaced");
    });
  }
  // Ends sessions together with every browser session on top of them. It returns the refresh tokens
  // with which the caller says goodbye to the provider after the commit. Without a list it ends
  // every session that can still be alive: the provider itself ends each one after 12 hours.
  // all: also those that this side has never seen. The person has to sign in again for the next one.
  async close(
    tx: PoolClient,
    person: string,
    which: {
      readonly only?: readonly string[];
      readonly except?: string | undefined;
      readonly before?: number;
      readonly all?: true;
    },
    reason: Ending,
    ctx: Context,
  ) {
    if (which.all)
      // An account that the administration has closed stays closed.
      await tx.query(
        "UPDATE users SET sessions_from=greatest(sessions_from,clock_timestamp()) WHERE id=$1",
        [person],
      );
    const { rows } = await tx.query<{ id: string; client_id: string }>(
      `UPDATE auth_sessions SET revoked_at=now(),revoke_reason=$2
 WHERE user_id=$1 AND revoked_at IS NULL AND ($3::uuid[] IS NULL OR id=ANY($3))
  AND ($4::uuid IS NULL OR id<>$4)
  AND ($5::float8 IS NULL OR auth_time<=to_timestamp($5))
  AND ($3::uuid[] IS NOT NULL OR first_seen_at>now()-interval '13 hours')
 RETURNING id,client_id`,
      [person, reason, which.only ?? null, which.except ?? null, which.before ?? null],
    );
    const ids = rows.map((r) => r.id);
    const { rows: browsers } = await tx.query<{ id: string; tokens: Buffer | null }>(
      `SELECT id,tokens FROM web_sessions
 WHERE user_id=$1 AND session_id=ANY($2) AND ended_at IS NULL FOR UPDATE`,
      [person, ids],
    );
    await tx.query(
      `UPDATE web_sessions SET ended_at=now(),end_reason=$2,tokens=NULL,refreshing_until=NULL
 WHERE id=ANY($1)`,
      [browsers.map((b) => b.id), reason],
    );
    for (const { id: session, client_id: client } of rows)
      await this.observer.ended(tx, ctx, { user: person, session, client, reason });
    return {
      ended: ids,
      refresh: browsers.flatMap((b) => this.unseal(b.id, b.tokens)?.refresh ?? []),
    };
  }
  // Asks the provider whether the session behind a token still exists.
  async honoured(
    value: string,
    fresh: boolean,
    at?: { readonly person: string; readonly session: string },
    ctx?: Context,
  ) {
    const active = fresh ? await this.online.fresh(value) : await this.online.active(value);
    if (active !== false) return;
    if (at && ctx) await this.finish(at, "provider_logout", ctx);
    throw revoked();
  }
  // True when the provider confirmed the end of every session. Here they are over in any case.
  async farewell(refresh: readonly string[]) {
    const told = refresh
      .slice(0, 20)
      .map((t) => this.provider.endSession(t).catch(() => false as const));
    return (await Promise.all(told)).every(Boolean);
  }
  // The provider says that a session is over (back-channel logout).
  async logout({ sid, subject, issuedAt }: Logout, ctx: Context) {
    const { issuer } = this.realm;
    const visible = sid
      ? { handle: sha256(sid).toString("hex") }
      : { login: issuer + " " + subject! };
    await scoped(this.db, this.retry, visible, async (tx) => {
      const { rows } = await tx.query<{ person: string; session: string | null }>(
        sid
          ? "SELECT user_id AS person,id AS session FROM auth_sessions WHERE issuer=$1 AND sid_hash=$2"
          : "SELECT id AS person,NULL AS session FROM users WHERE issuer=$1 AND subject=$2",
        [issuer, sid ? sha256(sid) : subject],
      );
      const found = rows[0];
      if (!found) return;
      await see(tx, { actor: found.person });
      // Without a session ID it means every session that existed when the notice was written.
      const which = found.session ? { only: [found.session] } : { before: issuedAt };
      await this.close(tx, found.person, which, "provider_logout", ctx);
    });
  }
  private principal(
    at: { readonly person: string; readonly session: string },
    via: Principal["via"],
    client: string,
    c: Pick<Claims, "authTime" | "mfaAt" | "acr">,
  ): Principal {
    return {
      type: "user",
      id: at.person,
      client,
      via,
      session: at.session,
      sessionRef: reference(this.vault, at.session),
      ...(c.authTime === undefined ? {} : { authTime: c.authTime }),
      ...(c.mfaAt === undefined ? {} : { mfaAt: c.mfaAt }),
      ...(c.acr === undefined ? {} : { acr: c.acr }),
    };
  }
  // The usual case: one read and nothing to write. Current is false when the write path has to
  // run, for example because the person signed in again after a revocation.
  private known(c: Claims, sid: string) {
    const hash = sha256(sid),
      { issuer } = this.realm;
    const visible = { login: issuer + " " + c.subject, handle: hash.toString("hex") };
    return scoped(this.db, this.retry, visible, async (tx) => {
      const { rows } = await tx.query<Known>(
        `SELECT u.id AS person,u.status,s.id AS session,
 coalesce(u.sessions_from>=to_timestamp($5),false) OR s.user_id<>u.id
  OR (s.revoked_at IS NOT NULL AND greatest(s.revoked_at,s.auth_time)>=to_timestamp($5))
  OR coalesce(s.not_before>to_timestamp($4),false) AS refused,
 s.revoked_at IS NULL AND s.last_seen_at>now()-interval '1 minute' AND $6=ANY(s.clients)
  AND s.auth_time>=to_timestamp($5) AND (u.updated_at>=to_timestamp($4) OR (u.email,u.email_verified,u.name) IS NOT DISTINCT FROM ($7,$8,$9))
  AS current
 FROM users u LEFT JOIN auth_sessions s ON s.issuer=u.issuer AND s.sid_hash=$3
 WHERE u.issuer=$1 AND u.subject=$2`,
        [issuer, c.subject, hash, c.issuedAt, c.authTime ?? 0, c.client, ...profile(c)],
      );
      return rows[0];
    });
  }
  // Finds the person a token names and creates them the first time.
  private async person(tx: PoolClient, c: Claims, ctx: Context) {
    const { issuer } = this.realm;
    await see(tx, { login: issuer + " " + c.subject });
    const { rows: made } = await tx.query<{ id: string }>(
      `INSERT INTO users (id,issuer,subject,email,email_verified,name,updated_at)
 VALUES ($1,$2,$3,$4,$5,$6,greatest(now(),to_timestamp($7)))
 ON CONFLICT (issuer,subject) DO NOTHING RETURNING id`,
      [uuid(), issuer, c.subject, ...profile(c), c.issuedAt],
    );
    if (made[0]) {
      // This account at the provider was somebody's until a reset replaced it. What it still has a token
      // for brings nobody new into being here.
      const { rowCount: former } = await tx.query(
        "SELECT 1 FROM former_accounts WHERE issuer=$1 AND subject=$2",
        [issuer, c.subject],
      );
      if (former) throw revoked();
      await see(tx, { actor: made[0].id });
      await this.observer.created(tx, ctx, made[0].id);
      return made[0].id;
    }
    const { rows } = await tx.query<{ id: string; status: string }>(
      "SELECT id,status FROM users WHERE issuer=$1 AND subject=$2",
      [issuer, c.subject],
    );
    // It was replaced in this moment.
    if (!rows[0]) throw revoked();
    if (rows[0].status !== "active") throw disabled();
    await see(tx, { actor: rows[0].id });
    await this.follow(tx, rows[0].id, c, ctx);
    return rows[0].id;
  }
  // The provider owns name and email. A token issued after the last change updates them, an older
  // one does not. The time of the change is never earlier than the token that brought it, so a
  // provider whose clock runs ahead of ours cannot bring a former address back.
  private async follow(tx: PoolClient, user: string, c: Claims, ctx: Context) {
    const { rows } = await tx.query<
      Pick<Moved, "name" | "time_zone"> & { email: string | null; verified: boolean }
    >(
      `SELECT email,email_verified AS verified,coalesce(display_name,$5) AS name,time_zone
 FROM users WHERE id=$1 AND updated_at<to_timestamp($2)
  AND (email,email_verified,name) IS DISTINCT FROM ($3,$4,$5) FOR UPDATE`,
      [user, c.issuedAt, ...profile(c)],
    );
    if (!rows[0]) return;
    await tx.query(
      `UPDATE users SET email=$2,email_verified=$3,name=$4,revision=revision+1,
 updated_at=greatest(now(),to_timestamp($5)) WHERE id=$1`,
      [user, ...profile(c), c.issuedAt],
    );
    const { email, verified, ...to } = rows[0];
    if (email && verified && email.toLowerCase() !== c.email?.toLowerCase())
      await this.observer.moved(tx, ctx, { user, email, ...to });
  }
  // Records the provider session a token names. A revoked one comes back only when the person has
  // signed in again since: later than the end by our clock, and later than the last sign-in by the
  // provider's. Tokens from before that sign-in stay refused.
  private async attach(
    tx: PoolClient,
    person: string,
    c: Claims,
    sid: string,
    { agent, ctx }: Visitor,
  ) {
    const key = [this.realm.issuer, sha256(sid)] as const;
    const started = (session: string) =>
      this.observer.started(tx, ctx, {
        user: person,
        session,
        client: c.client,
        second: c.mfaAt !== undefined,
      });
    // One that began before all of them were ended is not even written down.
    const { rows: made } = await tx.query<{ id: string }>(
      `INSERT INTO auth_sessions (issuer,sid_hash,id,user_id,client_id,clients,device,mfa_at,auth_time)
 SELECT $1::text,$2::bytea,$3::uuid,u.id,$5::text,ARRAY[$5::text],$6::text,to_timestamp($7),to_timestamp($8)
 FROM users u WHERE u.id=$4 AND (u.sessions_from IS NULL OR u.sessions_from<to_timestamp($8))
 ON CONFLICT (issuer,sid_hash) DO NOTHING RETURNING id`,
      [...key, uuid(), person, c.client, device(agent), c.mfaAt ?? null, c.authTime ?? 0],
    );
    if (made[0]) {
      await started(made[0].id);
      return made[0].id;
    }
    const { rows } = await tx.query<{ id: string; revoked: boolean; refused: boolean }>(
      `SELECT s.id,s.revoked_at IS NOT NULL AS revoked,
 s.user_id<>u.id OR (s.revoked_at IS NOT NULL AND greatest(s.revoked_at,s.auth_time)>=to_timestamp($3))
  OR coalesce(s.not_before>to_timestamp($4),false)
  OR coalesce(u.sessions_from>=to_timestamp($3),false) AS refused
 FROM auth_sessions s JOIN users u ON u.id=$5 WHERE s.issuer=$1 AND s.sid_hash=$2 FOR UPDATE OF s`,
      [...key, c.authTime ?? 0, c.issuedAt, person],
    );
    const found = rows[0];
    if (!found || found.refused) throw revoked();
    await tx.query(
      `UPDATE auth_sessions SET last_seen_at=now(),mfa_at=greatest(mfa_at,to_timestamp($2)),
 auth_time=greatest(auth_time,to_timestamp($4)),
 clients=CASE WHEN $3=ANY(clients) OR cardinality(clients)>=8 THEN clients ELSE clients||$3 END,
 not_before=CASE WHEN revoked_at IS NULL THEN not_before ELSE to_timestamp($4) END,
 revoked_at=NULL,revoke_reason=NULL WHERE id=$1`,
      [found.id, c.mfaAt ?? null, c.client, c.authTime ?? 0],
    );
    if (found.revoked) await started(found.id);
    return found.id;
  }
  // Reads a browser session and keeps its clock. The limits of the person's organizations are read
  // at most once a minute, so a stricter one takes effect within a minute.
  private async look(hash: Buffer): Promise<Web> {
    const visible = { handle: hash.toString("hex") };
    const web = await scoped(this.db, this.retry, visible, async (tx) => {
      const { rows } = await tx.query<Web>(
        `SELECT id,user_id AS person,session_id AS session,tokens,access_expires_at,acr,end_reason,
 extract(epoch FROM auth_time)::float8 AS auth_time,extract(epoch FROM mfa_at)::float8 AS mfa_at,
 extract(epoch FROM now()-last_used_at)::float8 AS unused,expires_at<=now() AS over,
 set_config('app.actor_id',user_id::text,true) FROM web_sessions WHERE token_hash=$1`,
        [hash],
      );
      const w = rows[0];
      if (!w || w.end_reason) return w;
      const { rows: behind } = await tx.query<{ status: string; revoked: boolean }>(
        `SELECT u.status,
 s.revoked_at IS NOT NULL OR coalesce(u.sessions_from>=to_timestamp($3),false) AS revoked
 FROM users u JOIN auth_sessions s ON s.user_id=u.id WHERE u.id=$1 AND s.id=$2`,
        [w.person, w.session, w.auth_time],
      );
      if (behind[0]?.status !== "active") return { ...w, end_reason: "account_disabled" };
      if (behind[0].revoked) return { ...w, end_reason: "user_revoked" };
      let { over } = w;
      if (!over && w.unused >= minute) {
        const { idle, absolute } = await this.observer.lifetimes(tx);
        over = w.unused >= idle || w.auth_time + absolute <= this.now() / 1000;
        if (!over) {
          await tx.query("UPDATE auth_sessions SET last_seen_at=now() WHERE id=$1", [w.session]);
          await tx.query(
            `UPDATE web_sessions SET last_used_at=now(),idle_seconds=$2,
 expires_at=auth_time+$3*interval '1 second' WHERE id=$1`,
            [w.id, idle, absolute],
          );
        }
      }
      if (!over) return w;
      await this.drop(tx, w.id, "expired");
      return { ...w, end_reason: "expired" };
    });
    if (web?.end_reason === "account_disabled") throw disabled();
    if (web?.end_reason && endings.has(web.end_reason)) throw revoked();
    if (!web || web.end_reason) throw unknown();
    return web;
  }
  private drop(tx: PoolClient, id: string, reason: "replaced" | "expired") {
    return tx.query(
      `UPDATE web_sessions SET ended_at=now(),end_reason=$2,tokens=NULL,refreshing_until=NULL
 WHERE id=$1 AND ended_at IS NULL`,
      [id, reason],
    );
  }
  private unseal(id: string, tokens: Buffer | null) {
    return tokens ? this.vault.open<Held>("web-session", id, tokens) : undefined;
  }
  private open(web: Web) {
    const held = this.unseal(web.id, web.tokens);
    // Sealed with a secret that is no longer configured.
    if (!held) throw unknown();
    return held;
  }
  private async finish(
    { person, session }: { readonly person: string; readonly session: string },
    reason: Ending,
    ctx: Context,
  ) {
    await scoped(this.db, this.retry, { actor: person }, (tx) =>
      this.close(tx, person, { only: [session] }, reason, ctx),
    );
  }
  // Trades the refresh token for new tokens. The provider accepts each refresh token once, so only
  // one request may do it: it holds a short lease, and the others use what is there or wait.
  private async renew(value: string, web: Web, held: Held, ctx: Context) {
    const own = { actor: web.person };
    const usable = () => web.access_expires_at.getTime() - this.now() > 5000;
    const { rowCount } = await scoped(this.db, this.retry, own, (tx) =>
      tx.query(
        `UPDATE web_sessions SET refreshing_until=now()+interval '10 seconds'
 WHERE id=$1 AND ended_at IS NULL AND date_trunc('milliseconds',access_expires_at)=$2
  AND (refreshing_until IS NULL OR refreshing_until<now())`,
        [web.id, web.access_expires_at],
      ),
    );
    if (!rowCount) {
      if (usable()) return { web, held };
      for (let i = 0; i < 30; i++) {
        await delay(100);
        const next = await this.look(sha256(value));
        if (next.access_expires_at > web.access_expires_at)
          return { web: next, held: this.open(next) };
      }
      throw new Problem("dependency.unavailable");
    }
    let grant: Grant;
    try {
      grant = await this.provider.refresh(held.refresh);
    } catch (e) {
      if (e instanceof Refused) {
        await this.finish(web, "refresh_refused", ctx);
        throw revoked();
      }
      // Nobody can tell whether the provider used the token. The lease runs out by itself.
      if (usable()) return { web, held };
      throw e;
    }
    const c = await this.tokens.access(grant.access);
    if (c.sid !== held.sid || c.subject !== held.subject) {
      await this.finish(web, "refresh_refused", ctx);
      throw revoked();
    }
    const next: Held = { ...grant, sid: held.sid, subject: held.subject };
    const { rows } = await scoped(this.db, this.retry, own, async (tx) => {
      await this.follow(tx, web.person, c, ctx);
      return tx.query<Pick<Web, "access_expires_at" | "auth_time" | "mfa_at" | "acr">>(
        `UPDATE web_sessions SET tokens=$2,access_expires_at=$3,auth_time=coalesce(to_timestamp($4),auth_time),
 mfa_at=to_timestamp($5),acr=$6,refreshing_until=NULL WHERE id=$1 AND ended_at IS NULL
 RETURNING access_expires_at,acr,extract(epoch FROM auth_time)::float8 AS auth_time,
  extract(epoch FROM mfa_at)::float8 AS mfa_at`,
        [
          web.id,
          this.vault.seal("web-session", web.id, next),
          new Date(c.expiresAt * 1000),
          c.authTime ?? null,
          c.mfaAt ?? null,
          c.acr ?? null,
        ],
      );
    });
    if (!rows[0]) {
      // The session ended while the provider was answering, so the new tokens must die as well.
      await this.farewell([grant.refresh]);
      throw revoked();
    }
    return { web: { ...web, ...rows[0] }, held: next };
  }
}
const profile = (c: Claims) => [c.email ?? null, c.emailVerified, c.name ?? null] as const;
