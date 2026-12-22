import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { Authenticator, Principal } from "../src/common/auth";
import { external, uuid } from "../src/common/ids";
import type { Environment } from "../src/config/config";
const secret = () => randomBytes(32).toString("hex");
const key = () =>
  generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "der" })
    .toString("base64url");
// Generated for every run. Nothing here opens anything.
export const fixture = {
  NODE_ENV: "test",
  TEST_AUTH: "1",
  CURSOR_SECRET: secret(),
  SESSION_SECRET: secret(),
  MAIL_SECRET: secret(),
  OIDC_CLIENT_KEY: key(),
  OIDC_API_KEY: key(),
  OIDC_REGISTRAR_KEY: key(),
  PG_APP_PASSWORD: secret(),
  NATS_APP_PASSWORD: secret(),
  PG_PORT: "1",
  NATS_PORT: "1",
  TIMEOUT_MS: "250",
};
export const now = () => Math.floor(Date.now() / 1000);
export const user = (extra: Partial<Principal> = {}): Principal => ({
  type: "user",
  id: uuid(),
  client: "forge-web",
  via: "bearer",
  sessionRef: external("sid"),
  authTime: now(),
  ...extra,
});
export const service = (extra: Partial<Principal> = {}): Principal => ({
  type: "service",
  id: uuid(),
  client: "svc-fixture",
  via: "bearer",
  ...extra,
});
export const provisioner = service({ provision: true });
// Accepts "Bearer <name>" for the names it was given. The product's start-up code refuses
// TEST_AUTH, so this can only run inside a test.
export function authenticator(
  env: Environment,
  known: ReadonlyMap<string, Principal> = new Map([["synthetic", provisioner]]),
): Authenticator {
  if (env.NODE_ENV !== "test" || env.TEST_AUTH !== "1") throw Error("Synthetic principal disabled");
  return {
    async authenticate(req) {
      return known.get(/^Bearer ([\w-]+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
    },
  };
}
