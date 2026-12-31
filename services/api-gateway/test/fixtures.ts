import { generateKeyPairSync, randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import type { Authenticator, Principal } from "../src/common/auth";
import { uuid } from "../src/common/ids";
import { logger } from "../src/common/logging";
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
  APPROVAL_SECRET: secret(),
  OIDC_CLIENT_KEY: key(),
  OIDC_API_KEY: key(),
  OIDC_REGISTRAR_KEY: key(),
  OIDC_OPERATOR_KEY: key(),
  STAFF_SESSION_SECRET: secret(),
  STAFF_CURSOR_SECRET: secret(),
  STAFF_MAIL_SECRET: secret(),
  STAFF_OIDC_CLIENT_KEY: key(),
  STAFF_OIDC_API_KEY: key(),
  STAFF_OIDC_OPERATOR_KEY: key(),
  PG_ADMIN_PASSWORD: secret(),
  PG_APP_PASSWORD: secret(),
  PG_POLICY_PASSWORD: secret(),
  NATS_APP_PASSWORD: secret(),
  PG_PORT: "1",
  NATS_PORT: "1",
  // Nobody answers there, whatever runs on this machine.
  OIDC_ISSUER: "http://127.0.0.1:1/realms/none",
  STAFF_OIDC_ISSUER: "http://127.0.0.1:1/realms/none-of-staff",
  TIMEOUT_MS: "250",
};
// The product's logger, writing its lines to a function.
export const sink = (write: (line: string) => void) =>
  logger(
    new Writable({
      write(chunk, _encoding, done) {
        write(String(chunk));
        done();
      },
    }),
  );
export const quiet = sink(() => undefined);
export const now = () => Math.floor(Date.now() / 1000);
export const user = (extra: Partial<Principal> = {}): Principal => ({
  type: "user",
  id: uuid(),
  client: "forge-web",
  via: "bearer",
  // In the form that sessions.ts gives it.
  sessionRef: randomBytes(32).toString("base64url"),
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
