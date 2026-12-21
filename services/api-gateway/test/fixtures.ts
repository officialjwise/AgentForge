import type { Authenticator } from "../src/common/auth";
import type { Environment } from "../src/config/config";
import { randomBytes } from "node:crypto";
const key = () => randomBytes(32).toString("hex");
export const fixture = {
  NODE_ENV: "test",
  TEST_AUTH: "1",
  CURSOR_SECRET: key(),
  PG_APP_PASSWORD: key(),
  NATS_APP_PASSWORD: key(),
  PG_PORT: "1",
  NATS_PORT: "1",
  TIMEOUT_MS: "250",
};
export function authenticator(env: Environment, tenants: string[] = []): Authenticator {
  if (env.NODE_ENV !== "test" || env.TEST_AUTH !== "1") throw Error("Synthetic principal disabled");
  return {
    async authenticate(req) {
      if (req.headers.authorization === "Bearer synthetic")
        return { id: "fixture", tenants, provision: true };
      return undefined;
    },
  };
}
