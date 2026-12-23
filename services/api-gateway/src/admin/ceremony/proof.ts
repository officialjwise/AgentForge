// Somebody proves to a command line who they are (RFC 8628): they open an address in any browser,
// compare a code and use their passkey there. The command sees neither a password nor a passkey, and
// what it gets is worth nothing at the administration API, which takes no token.
import authenticators from "@agentforge/contracts/authz/staff-authenticators.v1.json";
import * as oidc from "openid-client";
import type { Logger } from "pino";
import type { Ceremonies } from "../../config/config";
import { KeySet } from "../../identity/keys";
import { Connection, type Client } from "../../identity/provider";
import { Tokens } from "../../identity/tokens";
import type { Prove } from "./ceremony";
export interface Invitation {
  // Where to go. The code is in it already and has to be the same there.
  readonly address: string;
  readonly code: string;
  readonly minutes: number;
}
export class Unproven extends Error {}
// A passkey that was used this long before the command asked still counts, because the provider does
// not ask twice within a minute.
const before = 60;
// The provider can be slow to answer while it waits for the person. The code stays good, so the command
// asks again and less often (RFC 8628, section 3.5).
async function granted(
  c: oidc.Configuration,
  started: oidc.DeviceAuthorizationResponse,
  verifier: string,
  now: () => number,
) {
  const end = now() + started.expires_in * 1000;
  for (let interval = started.interval ?? 5; ; interval = Math.min(interval * 2, 30))
    try {
      const asked = { ...started, interval };
      return await oidc.pollDeviceAuthorizationGrant(c, asked, { code_verifier: verifier });
    } catch (e) {
      const slow = e instanceof oidc.ClientError && e.code === "OAUTH_TIMEOUT";
      if (!slow || now() >= end) throw e;
    }
}
export function prover(
  id: Pick<Ceremonies, "issuer" | "audience" | "client" | "timeout">,
  log: Logger,
  invite: (to: Invitation) => void,
  now: () => number = Date.now,
): Prove {
  const connection = new Connection(id, log);
  // Nothing on this side has a secret: whoever can run the command could read it.
  const client: Client = { id: id.client, auth: oidc.None() };
  const tokens = new Tokens(
    { ...id, webClient: id.client, resistant: authenticators.phishing_resistant },
    new KeySet(connection.keys, now),
    now,
  );
  return async () => {
    const begun = Math.floor(now() / 1000);
    const verifier = oidc.randomPKCECodeVerifier();
    const token = await connection.ask(client, async (c) => {
      const started = await oidc.initiateDeviceAuthorization(c, {
        scope: "openid",
        acr_values: "phr",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
      });
      invite({
        address: started.verification_uri_complete ?? started.verification_uri,
        code: started.user_code,
        minutes: Math.floor(started.expires_in / 60),
      });
      return granted(c, started, verifier, now);
    });
    const claims = await tokens.access(token.access_token);
    if (claims.client !== id.client) throw new Unproven("The provider named another client");
    if (claims.acr !== "phr" || !claims.mfaAt || claims.mfaAt < begun - before)
      throw new Unproven(
        "This takes a passkey or a security key, used just now. If you have only just added one, wait a minute, run the command again and use it.",
      );
    if (!claims.email || !claims.emailVerified)
      throw new Unproven("The account has no confirmed address");
    return {
      subject: claims.subject,
      email: claims.email,
      name: claims.name ?? null,
      at: new Date(claims.mfaAt * 1000),
    };
  };
}
