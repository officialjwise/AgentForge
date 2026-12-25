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
  readonly firstName?: string;
  readonly lastName?: string;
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
// An address belongs to one account at a time. The one that takes over has this in place of it until the
// other one is gone. No mail can ever reach it, and the real address can be read from it.
const waiting = /\.[0-9a-f]{32}\.invalid$/;
const real = (email: string) => email.replace(waiting, "").toLowerCase();
const placeholder = (email: string, work: string) =>
  `${real(email)}.${work.replaceAll("-", "")}.invalid`;
export const addressOf = ({ email }: Account) => (email ? real(email) : undefined);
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
    // Nothing is taken when the address or the name belongs to somebody else.
    const unlessTaken = async <T>(asked: Promise<T>) => {
      try {
        return await asked;
      } catch (e) {
        if (e instanceof Declined && e.status === 409) return "taken";
        throw e;
      }
    };
    const make = async (email: string, rest: object) => {
      const body = { username: email, email, ...rest, emailVerified: false };
      const made = await unlessTaken(send("POST", "/users", body));
      return made === "taken" ? undefined : made?.headers.get("location")?.split("/").at(-1);
    };
    const account = (id: string) => read<Account>(at(id));
    // The account with this address, whoever created it.
    const byAddress = async (email: string) => {
      const address = email.toLowerCase();
      const query = { email: address, exact: "true", briefRepresentation: "true" };
      const all = await read<Account[]>("/users?" + new URLSearchParams(query));
      // A provider that did not understand the question would answer with somebody else.
      return all?.find((a) => a.email?.toLowerCase() === address);
    };
    return {
      account,
      byAddress,
      // Nothing comes back when the address or the name is taken.
      async create({ email, name }: Newcomer, enabled = true) {
        const [firstName, ...rest] = name.trim().split(/\s+/);
        return make(email, { firstName, lastName: rest.join(" "), enabled });
      },
      // An account with the same name that is switched off, and with a placeholder for the address. It gets
      // nothing else from the one before: somebody may have asked there for another address, and the provider
      // keeps that as an attribute. After an answer that got lost, the same work finds the one that it made.
      async successor({ email, firstName, lastName }: Account, work: string) {
        if (!email) return undefined;
        const held = placeholder(email, work);
        const made = await make(held, { firstName, lastName, enabled: false });
        return made ? account(made) : byAddress(held);
      },
      // Puts the address in the place of the placeholder. Nobody has proven yet that it is theirs, so the
      // provider asks for that when they come back. After an answer that got lost there is nothing to change.
      async release(id: string, enabled: boolean) {
        const held = (await account(id))?.email;
        if (!held) return undefined;
        const email = real(held);
        const address = email === held ? {} : { username: email, email, emailVerified: false };
        return unlessTaken(send("PUT", at(id), { ...address, enabled }).then((done) => !!done));
      },
      // Deletes the account with everything that belongs to it.
      drop: async (id: string) => !!(await send("DELETE", at(id))),
      // Each of these says whether there is such an account.
      enable: async (id: string, enabled: boolean) => !!(await send("PUT", at(id), { enabled })),
      endSessions: async (id: string) => !!(await send("POST", at(id, "logout"))),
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
      // The providers at which somebody has an account that signs in to this one, such as Google.
      async connected(id: string) {
        const all = await read<{ identityProvider: string }[]>(at(id, "federated-identity"));
        return all?.map((a) => a.identityProvider).sort();
      },
    };
  }
}
