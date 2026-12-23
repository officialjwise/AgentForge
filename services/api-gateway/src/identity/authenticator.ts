// Turns the credential of a request into a principal: an access token in the Authorization header,
// or the browser's session cookie.
import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { Authenticator, type Principal } from "../common/auth";
import { cookies, expired } from "../common/cookies";
import { Problem } from "../common/errors/problem";
import { scoped, type Retry } from "../db/transaction";
import type { Realm } from "./realm";
import type { Sessions } from "./sessions";
import type { Claims, Tokens } from "./tokens";
export type ServiceLookup = (client: string) => Promise<Principal | undefined>;
export class IdentityAuthenticator extends Authenticator {
  constructor(
    private readonly realm: Realm,
    private readonly tokens: Tokens,
    private readonly sessions: Sessions,
    private readonly services: ServiceLookup,
  ) {
    super();
  }
  async authenticate(req: FastifyRequest, fresh = false): Promise<Principal | undefined> {
    const { authorization } = req.headers;
    const ctx = req.correlation;
    if (authorization !== undefined) {
      const value = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization)?.[1];
      if (!value) throw new Problem("auth.unauthenticated");
      const claims = await this.tokens.access(value);
      const agent = req.headers["user-agent"];
      return claims.sid
        ? this.sessions.bearer(value, claims, claims.sid, { agent, ctx }, fresh)
        : this.service(value, claims, fresh);
    }
    const name = this.realm.cookies.session;
    const value = cookies(req).get(name);
    if (value === undefined) return;
    try {
      return await this.sessions.browser(value, ctx, fresh);
    } catch (e) {
      // The browser keeps the cookie during an outage, and drops it when the session is over.
      if (e instanceof Problem && e.code.startsWith("auth.")) req.staleCookies = [expired(name)];
      throw e;
    }
  }
  // A token without a session belongs to a program. It is worth something only if that program is
  // registered here and switched on.
  private async service(value: string, claims: Claims, fresh: boolean) {
    const found = await this.services(claims.client);
    if (!found) throw new Problem("auth.unauthenticated");
    await this.sessions.honoured(value, fresh);
    return found;
  }
}
// The services of customers. The provisioning client is not one: it belongs to the platform, so it
// has no row and gets a stable ID from its name.
export function customerServices(
  db: Pool,
  retry: Retry,
  { issuer, provisioner }: { readonly issuer: string; readonly provisioner: string | undefined },
): ServiceLookup {
  const principal = (id: string, client: string, provision: boolean): Principal => ({
    type: "service",
    id,
    client,
    via: "bearer",
    ...(provision ? { provision } : {}),
  });
  return async (client) => {
    if (client === provisioner) return principal(derived(issuer + " " + client), client, true);
    const { rows } = await scoped(db, retry, { login: client }, (tx) =>
      tx.query<{ id: string }>(
        "SELECT id FROM control.service_identities WHERE idp_client_id=$1 AND status='active'",
        [client],
      ),
    );
    return rows[0] && principal(rows[0].id, client, false);
  };
}
// RFC 9562 version 8: a UUID made from a name.
export function derived(name: string) {
  const b = createHash("sha256").update(name).digest().subarray(0, 16);
  b[6] = 0x80 | (b[6]! & 15);
  b[8] = 0x80 | (b[8]! & 63);
  return b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
