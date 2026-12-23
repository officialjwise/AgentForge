import { Reply, type Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { cookies, expired } from "../../common/cookies";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { localPath, type Login, type Step } from "../../identity/login";
import type { Provider } from "../../identity/provider";
import type { Realm } from "../../identity/realm";
import type { Sessions } from "../../identity/sessions";
import type { Tokens } from "../../identity/tokens";
import type { Desk } from "../authz/desk";
import { abilities, version } from "../authz/engine";
import { setting } from "../settings";
import type {
  endMySession,
  finishSignIn,
  getMe,
  getSession,
  listMySessions,
  receiveLogout,
  signOut,
  startSignIn,
} from "./operations";
const go = ({ location, cookies: set }: Step) => new Reply(undefined, { location, cookies: set });
const instant = (seconds: number) => new Date(seconds * 1000).toISOString();
const levels = ["pwd", "mfa", "phr"] as const;
export class StaffSession {
  constructor(
    private readonly realm: Realm,
    private readonly login: Login,
    private readonly sessions: Sessions,
    private readonly tokens: Tokens,
    private readonly provider: Provider,
    private readonly desk: Desk,
  ) {}
  async start({ query: { return: to, action }, request }: Call<typeof startSignIn>) {
    const parameters = {
      acr_values: this.desk.acr,
      ...(action ? { kc_action: "webauthn-register" } : {}),
    };
    return go(
      await this.login.begin(
        { to: localPath(to, this.realm.webOrigin), parameters, action, second: true },
        cookies(request),
      ),
    );
  }
  async finish({ request, ctx }: Call<typeof finishSignIn>) {
    const browser = { jar: cookies(request), agent: request.headers["user-agent"], ctx };
    return go(await this.login.finish(request.url.split("?")[1] ?? "", browser));
  }
  session(call: Call<typeof getSession>) {
    return this.desk.own(call, async (d) => {
      const { principal } = call;
      const { rows } = await d.tx.query<{ expires_at: Date; idle_seconds: number }>(
        "SELECT expires_at,idle_seconds FROM platform.web_sessions WHERE id=$1 AND user_id=$2",
        [principal.webSession, d.actor],
      );
      const { expires_at, idle_seconds } = rows[0]!;
      const { factorAt, window } = d.asked;
      return {
        staff: { id: external("stf", d.actor), name: d.person.name, email: d.person.email },
        csrf_token: principal.csrf!,
        signed_in_at: instant(principal.authTime!),
        acr: levels.find((l) => l === principal.acr) ?? null,
        step_up: {
          acr: this.desk.acr,
          window_seconds: window,
          fresh_until: factorAt === undefined ? null : instant(factorAt + window),
        },
        expires_at: expires_at.toISOString(),
        idle_timeout_seconds: idle_seconds,
      };
    });
  }
  async notified({ body, ctx }: Call<typeof receiveLogout>) {
    let notice;
    try {
      notice = await this.tokens.logout((body as { logout_token: string }).logout_token);
    } catch (e) {
      // The specification asks for 400 here, not for a challenge to sign in.
      throw e instanceof Problem && e.code === "auth.unauthenticated"
        ? new Problem("request.malformed")
        : e;
    }
    await this.sessions.logout(notice, ctx);
  }
  async leave(call: Call<typeof signOut>) {
    const session = call.principal.session!;
    const { body } = await this.desk.own(call, (d) =>
      this.sessions.close(d.tx, d.actor, { only: [session] }, "signed_out", call.ctx),
    );
    const told = body.refresh.length > 0 && (await this.sessions.farewell(body.refresh));
    return new Reply(
      { end_session_url: told ? null : await this.provider.signOutUrl().catch(() => null) },
      { cookies: [expired(this.realm.cookies.session)] },
    );
  }
  me(call: Call<typeof getMe>) {
    return this.desk.own(call, async (d) => {
      const { rows } = await d.tx.query<{ created_at: Date }>(
        "SELECT created_at FROM platform.users WHERE id=$1",
        [d.actor],
      );
      return {
        id: external("stf", d.actor),
        name: d.person.name,
        email: d.person.email,
        roles: d.grants.map((g) => ({
          id: external("sga", g.id),
          role: g.role,
          origin: g.origin,
          granted_at: g.granted_at.toISOString(),
          expires_at: g.expires_at?.toISOString() ?? null,
        })),
        abilities: abilities(d.roles),
        policy_version: version,
        created_at: rows[0]!.created_at.toISOString(),
      };
    });
  }
  // Only sessions that can still be alive under the limits of this moment. The longest time counts from
  // when somebody last said who they are.
  list(call: Call<typeof listMySessions>) {
    return this.desk.own(call, async (d) => {
      const idle = await setting(d.tx, "staff.auth.session_idle"),
        absolute = await setting(d.tx, "staff.auth.session_absolute");
      return paginate(
        this.desk.cfg,
        call,
        async (after, limit) =>
          (
            await d.tx.query<{
              id: string;
              device: string | null;
              first_seen_at: Date;
              last_seen_at: Date;
            }>(
              `SELECT id,device,first_seen_at,last_seen_at FROM platform.auth_sessions
 WHERE user_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id>$2)
  AND last_seen_at>now()-$4*interval '1 minute' AND auth_time>now()-$5*interval '1 hour'
 ORDER BY id LIMIT $3`,
              [d.actor, after, limit, idle, absolute],
            )
          ).rows,
        (r) => r.id,
        (r) => ({
          id: external("ses", r.id),
          device: r.device,
          signed_in_at: r.first_seen_at.toISOString(),
          last_active_at: r.last_seen_at.toISOString(),
          current: r.id === call.principal.session,
        }),
      );
    });
  }
  async end(call: Call<typeof endMySession>) {
    await this.desk.own(call, async (d) => {
      const id = internal("ses", call.params.session_id);
      if (id && id === call.principal.session) throw refuse("resource.conflict", "current_session");
      const which = { only: id ? [id] : [] };
      const done = await this.sessions.close(d.tx, d.actor, which, "user_revoked", call.ctx);
      if (!done.ended.length) throw new Problem("resource.not_found");
      d.after.push(async () => void (await this.sessions.farewell(done.refresh)));
    });
  }
}
