// Gives every service identity its own client at the identity provider, through OpenID Connect
// dynamic registration. The registrar can create clients and nothing else: removing one takes the
// token that the provider issued together with it.
import { createPublicKey, type KeyObject } from "node:crypto";
import * as oidc from "openid-client";
import { invalidField } from "../common/errors/problem";
import { clientOf, thumbprint, type Client, type Provider } from "./provider";
export interface PublicKey {
  readonly kty: "EC";
  readonly crv: "P-256";
  readonly x: string;
  readonly y: string;
}
export interface Ticket {
  readonly address: string;
  readonly token: string;
}
export interface Registered {
  readonly client: string;
  // Null for a client that proves itself with its own key.
  readonly secret: string | null;
  readonly ticket: Ticket;
}
// Refuses coordinates that are no point on the curve before anything is stored or sent.
export function usable(key: PublicKey, pointer: string) {
  try {
    createPublicKey({ key: { ...key }, format: "jwk" });
  } catch {
    throw invalidField(pointer);
  }
}
export class Registrar {
  private readonly self: Client;
  constructor(
    { registrarClient, registrarKey }: { registrarClient: string; registrarKey: KeyObject },
    private readonly provider: Provider,
  ) {
    this.self = clientOf(registrarClient, registrarKey);
  }
  register(name: string, key?: PublicKey): Promise<Registered> {
    return this.provider.ask(this.self, async (c) => {
      const { access_token } = await oidc.clientCredentialsGrant(c);
      const answer = await oidc.fetchProtectedResource(
        c,
        access_token,
        new URL(c.serverMetadata().registration_endpoint!),
        "POST",
        JSON.stringify({
          client_name: name,
          grant_types: ["client_credentials"],
          response_types: [],
          redirect_uris: [],
          ...(key
            ? {
                token_endpoint_auth_method: "private_key_jwt",
                token_endpoint_auth_signing_alg: "ES256",
                jwks: { keys: [{ ...key, use: "sig", alg: "ES256", kid: thumbprint(key) }] },
              }
            : { token_endpoint_auth_method: "client_secret_basic" }),
        }),
        new Headers({ accept: "application/json", "content-type": "application/json" }),
      );
      if (answer.status !== 201) throw Error("Not registered");
      const made = (await answer.json()) as Record<string, unknown>;
      const text = (member: string) => {
        const value = made[member];
        if (typeof value !== "string" || !value) throw Error("Incomplete registration");
        return value;
      };
      return {
        client: text("client_id"),
        secret: key ? null : text("client_secret"),
        ticket: {
          address: text("registration_client_uri"),
          token: text("registration_access_token"),
        },
      };
    });
  }
  // Tidying up. Nothing depends on it, because a client without a row here is refused anyway, so a
  // failure is logged and otherwise ignored.
  async remove({ address, token }: Ticket) {
    await this.provider
      .ask(this.self, async (c) => {
        const { status } = await oidc.fetchProtectedResource(c, token, new URL(address), "DELETE");
        if (status !== 204) throw Error("Not removed");
      })
      .catch(() => undefined);
  }
}
