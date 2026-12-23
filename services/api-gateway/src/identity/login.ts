// Starting and finishing a sign-in in the browser: authorization code with PKCE. What one attempt
// must remember travels in a sealed cookie of its own, so two open tabs do not disturb each other
// and a callback that this browser did not start is refused.
import type { Logger } from "pino";
import { cookie, expired } from "../common/cookies";
import { token, type Vault } from "../common/crypto";
import type { Context } from "../common/correlation/context";
import { invalidField, Problem, trace } from "../common/errors/problem";
import type { KeySet } from "./keys";
import { Cancelled, Expired, Refused, type Provider } from "./provider";
import type { Realm } from "./realm";
import { Again, type Sessions } from "./sessions";
export interface Attempt {
  // Where the browser goes afterwards, on the web application's own origin.
  readonly to: string;
  readonly parameters: Readonly<Record<string, string>>;
  // The sign-in is worth nothing without a second factor.
  readonly second?: boolean;
  // Something to do at the provider on the way, such as changing the password.
  readonly action?: string | undefined;
  readonly again?: boolean;
}
interface Pending extends Attempt {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly at: number;
}
interface Browser {
  readonly jar: ReadonlyMap<string, string>;
  readonly agent: string | undefined;
  readonly ctx: Context;
}
export type Failure =
  "cancelled" | "expired" | "unavailable" | "account_disabled" | "registration_closed" | "failed";
export interface Step {
  readonly location: string;
  readonly cookies: readonly string[];
}
// As long as the link in a verification email works.
const lifetime = 3600;
const attempts = 4;
// A path on the application's own origin. Everything a browser could read as another address is
// refused, and so are the APIs themselves.
const programs = /^\/(\/|(api|admin\/v1|support\/v1)(\/|$))/i;
export function localPath(value: string | undefined, origin: string) {
  if (value === undefined) return "/";
  if (value.length <= 1024 && /^\/(?![/\\])[^\\\u0000-\u0020\u007f]*$/.test(value)) {
    const url = new URL(value, origin);
    if (url.origin === origin && !programs.test(url.pathname))
      return url.pathname + url.search + url.hash;
  }
  throw invalidField("/return");
}
export class Login {
  constructor(
    private readonly realm: Realm,
    private readonly provider: Provider,
    private readonly keys: Pick<KeySet, "reachable">,
    private readonly sessions: Sessions,
    private readonly vault: Vault,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}
  async begin(attempt: Attempt, jar: Browser["jar"]): Promise<Step> {
    const pending: Pending = {
      ...attempt,
      state: token(),
      nonce: token(),
      verifier: token(),
      at: Math.floor(this.now() / 1000),
    };
    let url: URL;
    try {
      // The provider's addresses are remembered, so having one does not mean that anybody answers there.
      if (!(await this.keys.reachable())) throw new Problem("dependency.unavailable");
      url = await this.provider.authorize(pending, attempt.parameters);
    } catch (e) {
      return this.fail(e instanceof Problem ? "unavailable" : "failed", attempt.to);
    }
    const sealed = this.vault.seal("login", pending.state, pending).toString("base64url");
    const { login } = this.realm.cookies;
    // Attempts that were never finished do not pile up in the browser.
    const open = [...jar.keys()].filter((name) => name.startsWith(login));
    return {
      location: url.href,
      cookies: [
        cookie(login + pending.state.slice(0, 8), sealed, lifetime),
        ...open.slice(0, Math.max(0, open.length + 1 - attempts)).map(expired),
      ],
    };
  }
  async finish(query: string, browser: Browser): Promise<Step> {
    const asked = new URLSearchParams(query);
    const state = asked.get("state") ?? "";
    const name = this.realm.cookies.login + state.slice(0, 8);
    const sealed = browser.jar.get(name);
    const used = sealed === undefined ? [] : [expired(name)];
    const pending =
      sealed && this.vault.open<Pending>("login", state, Buffer.from(sealed, "base64url"));
    const over = !pending || this.now() / 1000 - pending.at > lifetime;
    try {
      // A tab that waited for a confirmed email address comes back after another tab has finished the
      // same attempt. Whoever is signed in by now goes on to the application. Nothing else changes.
      if (over)
        return (await this.sessions.live(browser.jar.get(this.realm.cookies.session)))
          ? { location: new URL("/", this.realm.webOrigin).href, cookies: used }
          : this.fail("expired", "/", used);
      const grant = await this.provider.exchange(query, pending);
      const status = asked.get("kc_action_status");
      const { value } = await this.sessions.begin(grant, pending.nonce, browser, {
        second: !!pending.second,
        did: status === "success" ? pending.action : undefined,
      });
      const { session } = this.realm.cookies;
      await this.sessions.replace(browser.jar.get(session));
      const to = new URL(pending.to, this.realm.webOrigin);
      if (pending.action) {
        to.searchParams.set("action", pending.action);
        to.searchParams.set(
          "action_status",
          status === "success" ? "completed" : status === "cancelled" ? "cancelled" : "failed",
        );
      }
      return { location: to.href, cookies: [cookie(session, value), ...used] };
    } catch (e) {
      if (e instanceof Again && pending && !pending.again) {
        const { to, parameters, second, action } = pending;
        const step = await this.begin(
          {
            to,
            parameters: { ...parameters, prompt: "login" },
            ...(second ? { second } : {}),
            action,
            again: true,
          },
          browser.jar,
        );
        return { ...step, cookies: [...step.cookies, ...used] };
      }
      return this.fail(this.reason(e, browser.ctx), over ? "/" : pending.to, used);
    }
  }
  fail(error: Failure, to: string, cookies: readonly string[] = []): Step {
    const url = new URL(this.realm.paths.signIn, this.realm.webOrigin);
    url.searchParams.set("error", error);
    if (to !== "/") url.searchParams.set("return", to);
    return { location: url.href, cookies };
  }
  private reason(e: unknown, ctx: Context): Failure {
    if (e instanceof Cancelled) return "cancelled";
    if (e instanceof Expired) return "expired";
    if (e instanceof Problem) {
      if (e.extra.reason === "account_disabled") return "account_disabled";
      if (e.code === "dependency.unavailable") return "unavailable";
    }
    this.log.warn({
      event: "identity.sign_in_failed",
      request_id: ctx.request_id,
      kind: e instanceof Refused ? "refused" : e instanceof Again ? "stale" : "error",
      ...trace(e),
    });
    return "failed";
  }
}
