import type { FastifyRequest } from "fastify";
// Who is calling, as proved by a token or a browser session. It says nothing about what the
// caller may do: roles and memberships are read from the database for every request.
export interface Principal {
  readonly type: "user" | "service";
  // The internal ID of the user or the service identity.
  readonly id: string;
  readonly client: string;
  readonly via: "bearer" | "cookie";
  // The user's session with the identity provider, as an internal ID. Services have none.
  readonly session?: string;
  // Opaque and keyed: safe for the audit trail, useless for finding the session itself.
  readonly sessionRef?: string;
  // Seconds since the epoch.
  readonly authTime?: number;
  readonly mfaAt?: number;
  readonly acr?: string;
  // The value an unsafe browser request must repeat in X-CSRF-Token.
  readonly csrf?: string;
  // The browser session, as an internal ID.
  readonly webSession?: string;
  // May create an empty tenant. True only for the configured provisioning client.
  readonly provision?: boolean;
}
export abstract class Authenticator {
  // Undefined means that no credential was presented. A credential that fails throws a Problem.
  // Fresh asks the identity provider again instead of relying on an answer from a moment ago.
  abstract authenticate(request: FastifyRequest, fresh?: boolean): Promise<Principal | undefined>;
}
