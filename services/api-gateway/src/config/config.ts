export const defaults = {
  API_PORT: 3001,
  PG_PORT: 55432,
  NATS_PORT: 54222,
  BODY_BYTES: 1048576,
  DB_POOL: 5,
  TIMEOUT_MS: 2000,
  SHUTDOWN_MS: 10000,
  CURSOR_TTL_S: 900,
  IDEMPOTENCY_TTL_S: 86400,
  RELAY_POLL_MS: 250,
  RELAY_BATCH: 50,
  RELAY_ATTEMPTS: 10,
  RETRY_CAP_S: 300,
  DUPLICATE_WINDOW_S: 120,
  STREAM_BYTES: 268435456,
  RATE_PER_MINUTE: 6000,
  DB_RETRIES: 3,
  RETRY_BASE_MS: 20,
};
export const limits = { page: 25, maxPage: 100, keyMin: 16, keyMax: 128, slug: 63, name: 200 };
export type Environment = Record<string, string | undefined>;
export function invalid(key: string): never {
  throw new Error("Invalid configuration for " + key);
}
export function integer(env: Environment, key: keyof typeof defaults, max = 2147483647) {
  const value = env[key] ?? String(defaults[key]);
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) invalid(key);
  return Number(value);
}
export function secret(env: Environment, key: string) {
  const value = env[key];
  if (!value || !/^[A-Za-z0-9_-]{32,128}$/.test(value)) invalid(key);
  return value;
}
export function configuration(env: Environment, role: "app" | "relay" | "owner" = "app") {
  if (env.TEST_AUTH && (env.NODE_ENV !== "test" || env.TEST_AUTH !== "1")) invalid("TEST_AUTH");
  const mode = env.NODE_ENV ?? "development";
  if (!["production", "development", "test"].includes(mode)) invalid("NODE_ENV");
  const stage = env.AF_STAGE ?? mode;
  if (stage === "production" && mode !== "production") invalid("AF_STAGE");
  if (!["test", "development", "production"].includes(stage)) invalid("AF_STAGE");
  const db = {
    host: "127.0.0.1",
    port: integer(env, "PG_PORT", 65535),
    database: "agentforge",
    user: "af_" + role,
    password: secret(env, "PG_" + role.toUpperCase() + "_PASSWORD"),
    max: integer(env, "DB_POOL", 50),
    connectionTimeoutMillis: integer(env, "TIMEOUT_MS", 5000),
    statement_timeout: integer(env, "TIMEOUT_MS", 5000),
    idle_in_transaction_session_timeout: integer(env, "SHUTDOWN_MS", 10000),
  };
  return {
    db,
    stage,
    role,
    port: integer(env, "API_PORT", 65535),
    body: integer(env, "BODY_BYTES", defaults.BODY_BYTES),
    timeout: db.connectionTimeoutMillis,
    shutdown: db.idle_in_transaction_session_timeout,
    rate: integer(env, "RATE_PER_MINUTE"),
    cursor: role === "app" ? secret(env, "CURSOR_SECRET") : "",
    cursorTtl: integer(env, "CURSOR_TTL_S"),
    retention: integer(env, "IDEMPOTENCY_TTL_S"),
    nats: {
      servers: "nats://127.0.0.1:" + integer(env, "NATS_PORT", 65535),
      user: role,
      pass: secret(env, "NATS_" + role.toUpperCase() + "_PASSWORD"),
      timeout: db.connectionTimeoutMillis,
      ignoreClusterUpdates: true,
    },
    poll: integer(env, "RELAY_POLL_MS"),
    batch: integer(env, "RELAY_BATCH", 500),
    attempts: integer(env, "RELAY_ATTEMPTS", 100),
    retryCap: integer(env, "RETRY_CAP_S"),
    duplicateWindow: integer(env, "DUPLICATE_WINDOW_S", 86400),
    streamBytes: integer(env, "STREAM_BYTES", 512000000),
    retries: integer(env, "DB_RETRIES", 3),
    retryBase: integer(env, "RETRY_BASE_MS", 100),
  };
}
export type Config = ReturnType<typeof configuration>;
