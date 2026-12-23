// Every environment variable the control plane reads. The configuration, the generated templates,
// the guide in docs/setup and the drift check all come from this table, so a variable cannot be
// read without being documented here.
export const stages = ["development", "test", "staging", "production"] as const;
export type Stage = (typeof stages)[number];
export type Service = "api" | "relay" | "migrate" | "compose";
export type Group =
  "Process" | "HTTP" | "Database" | "Messaging" | "Email" | "Secrets" | "Sign-in" | "Tuning";
interface Meta {
  readonly about: string;
  readonly group: Group;
  readonly services: readonly Service[];
  // default: a safe built-in value. local: the built-in value suits a workstation only, so staging
  // and production must set it. generated: `pnpm setup:dev` creates it. owner: only Daniel has it.
  readonly source: "default" | "local" | "generated" | "owner";
  readonly optional?: true;
}
interface Integer extends Meta {
  readonly kind: "integer";
  readonly default: number;
  readonly min?: number;
  readonly max: number;
}
interface Choice<V extends string> extends Meta {
  readonly kind: "choice";
  readonly values: readonly V[];
  readonly default?: V;
}
interface Choices<V extends string> extends Meta {
  readonly kind: "choices";
  readonly values: readonly V[];
  readonly default: string;
}
interface Text extends Meta {
  // password: from somebody else's system, so of any shape.
  readonly kind:
    "secret" | "password" | "key" | "origin" | "issuer" | "name" | "names" | "host" | "address";
  readonly default?: string;
}
interface Flag extends Meta {
  readonly kind: "flag";
  readonly default: boolean;
}
export type Variable = Integer | Choice<string> | Choices<string> | Text | Flag;
const api: readonly Service[] = ["api"];
const relay: readonly Service[] = ["relay"];
const everywhere: readonly Service[] = ["api", "relay", "migrate"];
const integer = (
  group: Group,
  services: readonly Service[],
  value: number,
  max: number,
  about: string,
): Integer => ({ kind: "integer", group, services, default: value, max, about, source: "default" });
const secret = (
  group: Group,
  services: readonly Service[],
  about: string,
): Text & { readonly kind: "secret" } => ({
  kind: "secret",
  group,
  services,
  about,
  source: "generated",
});
const key = (about: string): Text & { readonly kind: "key" } => ({
  kind: "key",
  group: "Sign-in",
  services: api,
  about,
  source: "generated",
});
export const variables = {
  NODE_ENV: {
    kind: "choice",
    group: "Process",
    services: everywhere,
    values: ["development", "test", "production"],
    default: "development",
    about: "Node.js mode. Staging and production both run with production.",
    source: "local",
  } as Choice<"development" | "test" | "production">,
  AF_STAGE: {
    kind: "choice",
    group: "Process",
    services: everywhere,
    values: stages,
    about:
      "Deployment stage. It selects the event subjects and the safety rules. Defaults to NODE_ENV.",
    source: "local",
    optional: true,
  } as Choice<Stage>,
  API_PORT: integer("HTTP", api, 3001, 65535, "Loopback port of the customer API."),
  WEB_ORIGIN: {
    kind: "origin",
    group: "HTTP",
    services: api,
    default: "http://localhost:3200",
    about:
      "Origin of the customer web application, which proxies /api to this service. It decides the sign-in callback address, the accepted Origin header and the links in emails.",
    source: "local",
  },
  BODY_BYTES: integer("HTTP", api, 1048576, 1048576, "Largest accepted request body, in bytes."),
  RATE_PER_MINUTE: integer(
    "HTTP",
    api,
    6000,
    1000000,
    "Requests per minute for the whole process.",
  ),
  CALLER_RATE_PER_MINUTE: integer(
    "HTTP",
    api,
    600,
    100000,
    "Requests per minute for one signed-in caller.",
  ),
  VISITOR_RATE_PER_MINUTE: integer(
    "HTTP",
    api,
    60,
    100000,
    "Requests per minute from one address to the routes that work without a session.",
  ),
  TRUST_PROXY: {
    kind: "choice",
    group: "HTTP",
    services: api,
    values: ["none", "loopback"],
    default: "none",
    about:
      "Whether X-Forwarded-For is believed when the request comes from this machine. Set loopback only when the web server is the only process that can reach the API port.",
    source: "default",
  } as Choice<"none" | "loopback">,
  PG_PORT: integer(
    "Database",
    [...everywhere, "compose"],
    55432,
    65535,
    "Loopback port of PostgreSQL.",
  ),
  PG_BOOTSTRAP_PASSWORD: secret(
    "Database",
    ["compose"],
    "Superuser password of the local container. The container start-up and the integration tests use it, the gateway never does.",
  ),
  PG_OWNER_PASSWORD: secret(
    "Database",
    ["migrate", "compose"],
    "Password of af_owner, which owns the schema and runs migrations.",
  ),
  PG_APP_PASSWORD: secret(
    "Database",
    ["api", "compose"],
    "Password of af_app, the customer API's database role.",
  ),
  PG_RELAY_PASSWORD: secret(
    "Database",
    ["relay", "compose"],
    "Password of af_relay, the event relay's database role.",
  ),
  DB_POOL: integer("Database", everywhere, 5, 50, "Database connections per process."),
  DB_RETRIES: integer(
    "Database",
    everywhere,
    3,
    3,
    "Retries after a serialization failure or deadlock.",
  ),
  RETRY_BASE_MS: integer("Database", everywhere, 20, 100, "First retry delay, in milliseconds."),
  NATS_PORT: integer(
    "Messaging",
    [...everywhere, "compose"],
    54222,
    65535,
    "Loopback port of NATS.",
  ),
  NATS_OWNER_PASSWORD: secret(
    "Messaging",
    ["migrate", "compose"],
    "Password of the NATS user that creates the event stream.",
  ),
  NATS_APP_PASSWORD: secret(
    "Messaging",
    ["api", "compose"],
    "Password of the NATS user that only checks readiness.",
  ),
  NATS_RELAY_PASSWORD: secret(
    "Messaging",
    ["relay", "compose"],
    "Password of the NATS user that publishes events.",
  ),
  RELAY_POLL_MS: integer(
    "Messaging",
    relay,
    250,
    60000,
    "Pause between polls of an empty outbox, in milliseconds.",
  ),
  RELAY_BATCH: integer("Messaging", relay, 50, 500, "Events published before the relay pauses."),
  RELAY_ATTEMPTS: integer(
    "Messaging",
    relay,
    10,
    100,
    "Publish attempts before an event is dead-lettered.",
  ),
  RETRY_CAP_S: integer(
    "Messaging",
    relay,
    300,
    86400,
    "Longest pause between publish attempts, in seconds.",
  ),
  DUPLICATE_WINDOW_S: integer(
    "Messaging",
    ["migrate"],
    120,
    86400,
    "JetStream duplicate window, in seconds.",
  ),
  STREAM_BYTES: integer(
    "Messaging",
    ["migrate"],
    268435456,
    512000000,
    "Largest size of the event stream, in bytes.",
  ),
  STREAM_AGE_S: integer(
    "Messaging",
    ["migrate"],
    1209600,
    2592000,
    "How long the event stream keeps an event, in seconds. A consumer that was away for longer has to read the current state from the API.",
  ),
  MAIL_DELIVERY: {
    kind: "choice",
    group: "Email",
    services: relay,
    values: ["smtp", "off"],
    default: "smtp",
    about:
      "Whether the relay process delivers queued emails. While it is off they wait, and one whose link has expired is never sent.",
    source: "default",
  } as Choice<"smtp" | "off">,
  SMTP_HOST: {
    kind: "host",
    group: "Email",
    services: relay,
    default: "localhost",
    about:
      "Mail server. Development and test accept only a server on this machine, so nothing can leave it.",
    source: "local",
  },
  SMTP_PORT: {
    ...integer(
      "Email",
      relay,
      51025,
      65535,
      "Port of the mail server. Usually 587, or 465 for tls.",
    ),
    source: "local",
  },
  SMTP_SECURITY: {
    kind: "choice",
    group: "Email",
    services: relay,
    values: ["none", "starttls", "tls"],
    default: "none",
    about:
      "Encryption of the connection to the mail server: starttls or tls. Only development and test accept none.",
    source: "local",
  } as Choice<"none" | "starttls" | "tls">,
  SMTP_USER: {
    kind: "password",
    group: "Email",
    services: relay,
    about: "User name at the mail server. Leave both this and SMTP_PASSWORD out if it needs none.",
    source: "owner",
    optional: true,
  },
  SMTP_PASSWORD: {
    kind: "password",
    group: "Email",
    services: relay,
    about: "Password or access key at the mail server.",
    source: "owner",
    optional: true,
  },
  MAIL_FROM: {
    kind: "address",
    group: "Email",
    services: relay,
    default: "no-reply@agentforge.test",
    about: "Sender address. Its domain must be one the mail server may send for.",
    source: "local",
  },
  MAIL_REPLY_TO: {
    kind: "address",
    group: "Email",
    services: relay,
    about: "Address for answers, such as a support mailbox. Without it, answers go to MAIL_FROM.",
    source: "owner",
    optional: true,
  },
  TIMEOUT_MS: integer(
    "Tuning",
    everywhere,
    2000,
    5000,
    "Limit for one database, broker or identity-provider call, in milliseconds.",
  ),
  SHUTDOWN_MS: integer(
    "Tuning",
    everywhere,
    10000,
    10000,
    "Time a stopping process gives open requests, in milliseconds.",
  ),
  CURSOR_TTL_S: integer("Tuning", api, 900, 86400, "Lifetime of a pagination cursor, in seconds."),
  IDEMPOTENCY_TTL_S: integer(
    "Tuning",
    api,
    86400,
    604800,
    "How long a repeated request returns the stored answer, in seconds.",
  ),
  CURSOR_SECRET: secret("Secrets", api, "Signs pagination cursors."),
  SESSION_SECRET: secret(
    "Secrets",
    api,
    "Protects browser sessions: sign-in state, CSRF tokens and the stored provider tokens.",
  ),
  SESSION_SECRET_PREVIOUS: {
    ...secret(
      "Secrets",
      api,
      "The former SESSION_SECRET during a rotation. Values sealed with it can still be opened.",
    ),
    source: "default",
    optional: true,
  },
  MAIL_SECRET: secret(
    "Secrets",
    ["api", "relay"],
    "Seals queued emails. The API writes them and the relay process reads them.",
  ),
  MAIL_SECRET_PREVIOUS: {
    ...secret(
      "Secrets",
      ["api", "relay"],
      "The former MAIL_SECRET during a rotation, until the messages sealed with it are delivered.",
    ),
    source: "default",
    optional: true,
  },
  OIDC_ISSUER: {
    kind: "issuer",
    group: "Sign-in",
    services: api,
    default: "http://localhost:58080/realms/agentforge-customer",
    about: "Issuer of the customer realm. Tokens from any other issuer are refused.",
    source: "local",
  },
  OIDC_AUDIENCE: {
    kind: "name",
    group: "Sign-in",
    services: api,
    default: "forge-api",
    about:
      "Audience every access token must carry. It is also the client that asks whether a token is still active.",
    source: "default",
  },
  OIDC_WEB_CLIENT_ID: {
    kind: "name",
    group: "Sign-in",
    services: api,
    default: "forge-web",
    about: "Client the API uses to sign people in from the web application.",
    source: "default",
  },
  OIDC_USER_CLIENTS: {
    kind: "names",
    group: "Sign-in",
    services: api,
    default: "forge-web,forge-cli",
    about: "Clients whose tokens may act for a person.",
    source: "default",
  },
  OIDC_CLIENT_KEY: key(
    "Private key of the web client (EC P-256, PKCS#8, base64url). The identity provider stores only the public key.",
  ),
  OIDC_API_KEY: key(
    "Private key of the API's own client, used to ask whether a token is still active.",
  ),
  OIDC_REGISTRAR_CLIENT_ID: {
    kind: "name",
    group: "Sign-in",
    services: api,
    default: "forge-client-registrar",
    about:
      "Client that may register one identity-provider client per service identity, and nothing else.",
    source: "default",
  },
  OIDC_REGISTRAR_KEY: key("Private key of the registrar client."),
  AUTH_PROVIDERS: {
    kind: "choices",
    group: "Sign-in",
    services: api,
    values: ["password", "google", "github"],
    default: "password",
    about:
      "Sign-in methods the application offers. Add google or github only after that provider is configured in the identity provider.",
    source: "default",
  } as Choices<"password" | "google" | "github">,
  AUTH_SELF_REGISTRATION: {
    kind: "flag",
    group: "Sign-in",
    services: api,
    default: true,
    about: "Whether the application offers registration. The identity provider has its own switch.",
    source: "default",
  },
  PROVISIONER_CLIENT_ID: {
    kind: "name",
    group: "Sign-in",
    services: api,
    about:
      "Service client that may create an empty tenant through POST /api/v1/tenants. Unset means nobody can.",
    source: "default",
    optional: true,
  },
} as const satisfies Record<string, Variable>;
export type Name = keyof typeof variables;
