import { Reply, type Call } from "../../api/http";
import type { Access } from "../../authz/access";
import { cookies, expired } from "../../common/cookies";
import { Problem } from "../../common/errors/problem";
import { external } from "../../common/ids";
import type { Identity } from "../../config/config";
import { localPath, type Login, type Step } from "../../identity/login";
import type { Provider } from "../../identity/provider";
import type { Realm } from "../../identity/realm";
import type { Sessions } from "../../identity/sessions";
import type { Tokens } from "../../identity/tokens";
import {
  actions,
  type finishSignIn,
  type getSession,
  type receiveLogout,
  type signOut,
  type startSignIn,
} from "./operations";
const go = ({ location, cookies: set }: Step) => new Reply(undefined, { location, cookies: set });
const instant = (seconds: number | undefined) =>
  seconds === undefined ? null : new Date(seconds * 1000).toISOString();
export class SignIn {
  constructor(
    private readonly id: Pick<Identity, "methods" | "selfRegistration">,
    private readonly realm: Realm,
    private readonly login: Login,
    private readonly sessions: Sessions,
    private readonly tokens: Tokens,
    private readonly provider: Provider,
    private readonly access: Access,
  ) {}
  methods() {
    const offered = (["password", "google", "github"] as const).map((id) => ({
      id,
      available: this.id.methods.includes(id),
    }));
    // Company single sign-on has a place in the contract and no implementation yet.
    return {
      methods: [...offered, { id: "sso" as const, available: false }],
      self_registration: this.id.selfRegistration,
    };
  }
  async start({ query, request }: Call<typeof startSignIn>) {
    const { login_hint, provider, prompt, acr, action } = query;
    const to = localPath(query.return, this.realm.webOrigin);
    if (prompt === "create" && !this.id.selfRegistration)
      return go(this.login.fail("registration_closed", to));
    const outside =
      provider ??
      (action === "link_google" ? "google" : action === "link_github" ? "github" : undefined);
    if (outside && !this.id.methods.includes(outside))
      return go(this.login.fail("unavailable", to));
    const parameters = {
      ...(login_hint ? { login_hint } : {}),
      ...(prompt ? { prompt } : {}),
      ...(acr ? { acr_values: acr } : {}),
      ...(provider ? { kc_idp_hint: provider } : {}),
      ...(action ? { kc_action: actions[action] } : {}),
    };
    return go(
      await this.login.begin(
        { to, parameters, action, ...(acr ? { second: true } : {}) },
        cookies(request),
      ),
    );
  }
  async finish({ request, ctx }: Call<typeof finishSignIn>) {
    const browser = { jar: cookies(request), agent: request.headers["user-agent"], ctx };
    return go(await this.login.finish(request.url.split("?")[1] ?? "", browser));
  }
  session(call: Call<typeof getSession>) {
    return this.access.own(call, async (s) => {
      const { principal } = call;
      const { rows } = await s.tx.query<{
        name: string | null;
        display_name: string | null;
        email: string | null;
        email_verified: boolean;
        expires_at: Date | null;
        idle_seconds: number | null;
      }>(
        `SELECT u.name,u.display_name,u.email,u.email_verified,w.expires_at,w.idle_seconds
 FROM control.users u LEFT JOIN control.web_sessions w ON w.id=$2 AND w.user_id=u.id WHERE u.id=$1`,
        [s.actor, principal.webSession ?? null],
      );
      const { expires_at, idle_seconds, ...user } = rows[0]!;
      return {
        user: { id: external("usr", s.actor), ...user },
        csrf_token: principal.csrf ?? null,
        signed_in_at: instant(principal.authTime),
        second_factor_at: instant(principal.mfaAt),
        expires_at: expires_at?.toISOString() ?? null,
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
    const { session, via } = call.principal;
    const { body } = await this.access.own(call, async (s) =>
      session
        ? this.sessions.close(s.tx, s.actor, { only: [session] }, "signed_out", call.ctx)
        : { refresh: [] },
    );
    const told = body.refresh.length > 0 && (await this.sessions.farewell(body.refresh));
    // A program ends its session at the provider itself, with the refresh token that only it has.
    const end_session_url =
      told || via === "bearer" ? null : await this.provider.signOutUrl().catch(() => null);
    const { session: name, others } = this.realm.cookies;
    return new Reply(
      { end_session_url },
      { cookies: via === "cookie" ? [name, ...others].map(expired) : [] },
    );
  }
}
