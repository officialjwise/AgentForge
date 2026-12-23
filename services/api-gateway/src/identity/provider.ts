// Every request to the identity provider. A failure is one of three things: the provider said no
// (Refused), the person changed their mind (Cancelled), or it could not be asked, which is a
// Problem that says so and never a sign-out.
import { createPublicKey, type KeyObject } from "node:crypto";
import type { JSONWebKeySet } from "jose";
import * as oidc from "openid-client";
import type { Logger } from "pino";
import { sha256 } from "../common/crypto";
import { Problem, trace } from "../common/errors/problem";
import type { Realm } from "./realm";
export class Refused extends Error {}
export class Cancelled extends Error {}
export class Expired extends Error {}
export interface Grant {
  readonly access: string;
  readonly refresh: string;
  readonly id: string | undefined;
}
export interface Checks {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
}
export interface Client {
  readonly id: string;
  readonly auth: oidc.ClientAuth;
}
// Finding the endpoints and the public keys takes no client. The library wants a name for one.
const nobody: Client = { id: "nobody", auth: oidc.None() };
const largest = 1024 * 1024;
// The provider stores the public half of a key under its RFC 7638 name.
export const thumbprint = (key: { crv?: string; kty?: string; x?: string; y?: string }) => {
  const { crv, kty, x, y } = key;
  return sha256(JSON.stringify({ crv, kty, x, y })).toString("base64url");
};
export const clientOf = (id: string, key: KeyObject): Client => ({
  id,
  auth: oidc.PrivateKeyJwt({
    key: key.toCryptoKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]),
    kid: thumbprint(createPublicKey(key).export({ format: "jwk" })),
  }),
});
// Reads an answer up to a limit, so a broken or hostile endpoint cannot fill the memory.
async function bounded(response: Response) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let part; reader && !(part = await reader.read()).done;) {
    size += part.value.byteLength;
    if (size > largest) {
      void reader.cancel();
      throw Error("The answer is too large");
    }
    parts.push(part.value);
  }
  const { status, headers } = response;
  return new Response(size ? Buffer.concat(parts) : null, { status, headers });
}
// One client or several of one issuer: where its endpoints are, how it is asked, and its public keys.
export class Connection {
  private readonly known = new Map<string, oidc.Configuration>();
  private server: Promise<oidc.ServerMetadata> | undefined;
  constructor(
    protected readonly realm: Pick<Realm, "issuer" | "timeout">,
    protected readonly log: Logger,
  ) {}
  // Keys and tokens travel encrypted, whatever address the provider names for them. The one
  // exception is an issuer on this machine, which the configuration allows in development only.
  protected readonly request: oidc.CustomFetch = async (url, options) => {
    const { protocol, origin } = new URL(url);
    if (protocol !== "https:" && origin !== new URL(this.realm.issuer).origin)
      throw Error("Not encrypted");
    return bounded(await fetch(url, options as RequestInit));
  };
  readonly keys = () =>
    this.ask(nobody, async (c) => {
      const { jwks_uri } = c.serverMetadata();
      const response = await this.request(jwks_uri!, {
        method: "GET",
        redirect: "manual",
        headers: { accept: "application/json" },
        body: undefined,
        signal: AbortSignal.timeout(this.realm.timeout),
      });
      if (response.status !== 200) throw Error("No keys");
      return (await response.json()) as JSONWebKeySet;
    });
  private discover() {
    const { issuer, timeout } = this.realm;
    this.server ??= oidc
      .discovery(new URL(issuer), nobody.id, undefined, nobody.auth, {
        timeout: timeout / 1000,
        [oidc.customFetch]: this.request,
        ...(this.plain ? { execute: [oidc.allowInsecureRequests] } : {}),
      })
      .then((c) => c.serverMetadata())
      .catch((e: unknown) => {
        this.server = undefined;
        throw e;
      });
    return this.server;
  }
  // The configuration allows HTTP only for an issuer on this machine, and never when deployed.
  private get plain() {
    return this.realm.issuer.startsWith("http://");
  }
  async configuration(client: Client) {
    let c = this.known.get(client.id);
    if (!c) {
      c = new oidc.Configuration(
        await this.discover(),
        client.id,
        { [oidc.clockTolerance]: 60 },
        client.auth,
      );
      c.timeout = this.realm.timeout / 1000;
      c[oidc.customFetch] = this.request;
      if (this.plain) oidc.allowInsecureRequests(c);
      this.known.set(client.id, c);
    }
    return c;
  }
  async ask<T>(client: Client, fn: (c: oidc.Configuration) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.configuration(client));
    } catch (e) {
      const { error, error_description } = e as { error?: unknown; error_description?: unknown };
      if (e instanceof oidc.AuthorizationResponseError) {
        // Keycloak's answer when its own sign-in page was open for too long.
        if (error_description === "authentication_expired") throw new Expired();
        if (error === "access_denied") throw new Cancelled();
        if (error !== "server_error" && error !== "temporarily_unavailable") throw new Refused();
      } else if (e instanceof oidc.ResponseBodyError) {
        if (error === "invalid_grant") throw new Refused();
        // The two ends of a sign-in on another device (RFC 8628, section 3.5).
        if (error === "access_denied") throw new Cancelled();
        if (error === "expired_token") throw new Expired();
      } else if (e instanceof oidc.ClientError && e.code === "OAUTH_INVALID_RESPONSE") {
        throw new Refused();
      }
      this.log.warn({
        event: "identity.provider_failed",
        client: client.id,
        // A standard error code, never the description, which can contain input.
        answer: typeof error === "string" && /^[a-z_]{1,40}$/.test(error) ? error : undefined,
        ...trace(e),
      });
      throw new Problem("dependency.unavailable");
    }
  }
}
export class Provider extends Connection {
  private readonly web: Client;
  private readonly api: Client;
  constructor(
    protected override readonly realm: Realm,
    log: Logger,
  ) {
    super(realm, log);
    this.web = clientOf(realm.webClient, realm.clientKey);
    this.api = clientOf(realm.audience, realm.apiKey);
  }
  get callback() {
    return this.realm.webOrigin + this.realm.paths.callback;
  }
  // Where to send the browser. The verifier stays here and only its digest travels.
  authorize(checks: Checks, parameters: Record<string, string>) {
    return this.ask(this.web, async (c) =>
      oidc.buildAuthorizationUrl(c, {
        scope: "openid",
        ...parameters,
        redirect_uri: this.callback,
        state: checks.state,
        nonce: checks.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(checks.verifier),
        code_challenge_method: "S256",
      }),
    );
  }
  exchange(query: string, checks: Checks): Promise<Grant> {
    return this.ask(this.web, async (c) =>
      grantOf(
        await oidc.authorizationCodeGrant(c, new URL(this.callback + "?" + query), {
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          pkceCodeVerifier: checks.verifier,
          idTokenExpected: true,
        }),
      ),
    );
  }
  refresh(token: string): Promise<Grant> {
    return this.ask(this.web, async (c) => grantOf(await oidc.refreshTokenGrant(c, token)));
  }
  // RFC 7662. The provider answers only a client that the token was made for.
  active(token: string) {
    return this.ask(
      this.api,
      async (c) =>
        (await oidc.tokenIntrospection(c, token, { token_type_hint: "access_token" })).active,
    );
  }
  // Ends the whole session at the provider, so the next sign-in asks again. Keycloak accepts the
  // refresh token as proof, which keeps every token out of the browser.
  endSession(refresh: string) {
    return this.ask(this.web, async (c) => {
      const server = c.serverMetadata();
      const body = new URLSearchParams({ client_id: this.web.id, refresh_token: refresh }),
        headers = new Headers({ accept: "application/json" }),
        sent: Record<string, string> = {};
      await this.web.auth(server, { client_id: this.web.id }, body, headers);
      headers.forEach((value, name) => (sent[name] = value));
      const { status } = await this.request(server.end_session_endpoint!, {
        method: "POST",
        redirect: "manual",
        headers: sent,
        body,
        signal: AbortSignal.timeout(this.realm.timeout),
      });
      return status === 200 || status === 204;
    });
  }
  // The way out when the provider could not be told directly. It asks the person to confirm.
  signOutUrl() {
    return this.ask(
      this.web,
      async (c) =>
        oidc.buildEndSessionUrl(c, {
          post_logout_redirect_uri: this.realm.webOrigin + this.realm.paths.signedOut,
        }).href,
    );
  }
}
function grantOf(r: { access_token: string; refresh_token?: string; id_token?: string }): Grant {
  if (!r.refresh_token) throw Error("No refresh token");
  return { access: r.access_token, refresh: r.refresh_token, id: r.id_token };
}
