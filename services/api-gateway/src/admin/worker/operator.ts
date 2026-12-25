// Changes accounts at the identity provider, through its administration interface and with a client of
// its own for each realm. Only the relay process has the keys of these clients.
import type { KeyObject } from "node:crypto";
import * as oidc from "openid-client";
import type { Logger } from "pino";
import { Problem } from "../../common/errors/problem";
import { clientOf, Connection, type Client } from "../../identity/provider";
// The provider understood and will not do it, so asking again is useless.
export class Declined extends Error {
  constructor(readonly status: number) {
    super("Declined");
  }
}
export interface Account {
  readonly id: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
  readonly enabled?: boolean;
}
// Something with which somebody signs in: a password, a passkey, an authenticator app and so on.
export interface Factor {
  readonly id: string;
  readonly type: string;
  readonly userLabel?: string;
  // Milliseconds.
  readonly createdDate?: number;
}
export interface Newcomer {
  readonly email: string;
  readonly name: string;
}
// How long a link works with which somebody sets up how they sign in, in minutes. It lets in a passkey,
// so the platform says this with every link and does not leave it to a setting of the realm.
export const linkMinutes = 240;
type Method = "GET" | "POST" | "PUT" | "DELETE";
export type Hands = ReturnType<Operator["during"]>;
export class Operator extends Connection {
  private readonly self: Client;
  private readonly base: string;
  // Measured with a clock that nobody can set back.
  private held: { readonly token: string; readonly until: number } | undefined;
  constructor(
    realm: { readonly issuer: string; readonly timeout: number },
    client: { readonly id: string; readonly key: KeyObject },
    log: Logger,
  ) {
    super(realm, log);
    this.self = clientOf(client.id, client.key);
    this.base = realm.issuer.replace("/realms/", "/admin/realms/");
  }
  private async token() {
    if (this.held && performance.now() < this.held.until) return this.held.token;
    const made = await this.ask(this.self, (c) => oidc.clientCredentialsGrant(c));
    const usable = (made.expires_in ?? 60) - 30;
    this.held = { token: made.access_token, until: performance.now() + usable * 1000 };
    return made.access_token;
  }
  // An answer that says nothing about the account: our own credential, too many requests, an outage.
  private unavailable(status: number) {
    this.log.warn({ event: "identity.operator_failed", client: this.self.id, status });
    return new Problem("dependency.unavailable");
  }
  // Nothing comes back when the provider does not know the account.
  private async send(turn: AbortSignal, method: Method, path: string, body?: unknown) {
    for (let again = true; ; again = false) {
      turn.throwIfAborted();
      const token = await this.token();
      const response = await this.ask(this.self, () =>
        this.request(this.base + path, {
          method,
          redirect: "manual",
          headers: {
            accept: "application/json",
            authorization: "Bearer " + token,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.any([turn, AbortSignal.timeout(this.realm.timeout)]),
        }),
      );
      const { status } = response;
      if (status >= 200 && status < 300) return response;
      if (status === 404) return undefined;
      // Keycloak has been restarted with other keys, or somebody ended the client's session.
      this.held = status === 401 ? undefined : this.held;
      if (status === 401 && again) continue;
      if (status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status))
        throw new Declined(status);
      throw this.unavailable(status);
    }
  }
  // What one piece of work can do. Once its turn is over nothing more is sent: by then somebody else
  // may have taken the work, and a later decision may have been carried out.
  during(turn: AbortSignal) {
    const send = (method: Method, path: string, body?: unknown) =>
      this.send(turn, method, path, body);
    const at = (id: string, ...rest: readonly string[]) =>
      ["/users", ...[id, ...rest].map(encodeURIComponent)].join("/");
    const read = async <T>(path: string) =>
      (await (await send("GET", path))?.json()) as T | undefined;
    return {
      account: (id: string) => read<Account>(at(id)),
      // The account with this address, whoever created it.
      async byAddress(email: string) {
        const address = email.toLowerCase();
        const query = { email: address, exact: "true", briefRepresentation: "true" };
        const all = await read<Account[]>("/users?" + new URLSearchParams(query));
        // A provider that did not understand the question would answer with somebody else.
        return all?.find((a) => a.email?.toLowerCase() === address);
      },
      // Nothing comes back when the address or the name is taken.
      async create({ email, name }: Newcomer, enabled = true) {
        const [first, ...rest] = name.trim().split(/\s+/);
        try {
          const made = await send("POST", "/users", {
            username: email,
            email,
            firstName: first,
            lastName: rest.join(" "),
            enabled,
            emailVerified: false,
          });
          return made?.headers.get("location")?.split("/").at(-1);
        } catch (e) {
          if (e instanceof Declined && e.status === 409) return undefined;
          throw e;
        }
      },
      // Each of these says whether there is such an account.
      enable: async (id: string, enabled: boolean) => !!(await send("PUT", at(id), { enabled })),
      endSessions: async (id: string) => !!(await send("POST", at(id, "logout"))),
      // Deletes the account with everything that belongs to it.
      drop: async (id: string) => !!(await send("DELETE", at(id))),
      // A link by email, with which somebody chooses a password and registers a passkey. Following it
      // proves that the address is theirs, and until then it counts as unproven, whatever was so before.
      // The page at the end leads to the client named here.
      async setUp(id: string, client: string) {
        await send("PUT", at(id), { emailVerified: false });
        const lifespan = String(linkMinutes * 60);
        const query = new URLSearchParams({ client_id: client, lifespan });
        return !!(await send("PUT", at(id, "execute-actions-email") + "?" + query, [
          "VERIFY_EMAIL",
          "UPDATE_PASSWORD",
          "webauthn-register",
        ]));
      },
      credentials: (id: string) => read<Factor[]>(at(id, "credentials")),
      remove: async (id: string, factor: string) =>
        !!(await send("DELETE", at(id, "credentials", factor))),
    };
  }
}
