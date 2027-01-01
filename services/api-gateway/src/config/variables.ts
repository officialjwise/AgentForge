// Every environment variable the control plane reads. The configuration, the generated templates,
// the guide in docs/setup and the drift check all come from this table, so a variable cannot be
// read without being documented here.
export const stages = ["development", "test", "staging", "production"] as const;
export type Stage = (typeof stages)[number];
// migrate: every command that somebody with access to the deployment runs, ceremonies included.
export type Service = "api" | "admin" | "relay" | "policy" | "migrate" | "compose";
export type Group =
  | "Process"
  | "HTTP"
  | "Database"
  | "Messaging"
  | "Email"
  | "Secrets"
  | "Sign-in"
  | "Administration"
  | "Evidence"
  | "Tuning";
interface Meta {
  readonly about: string;
  readonly group: Group;
  readonly services: readonly Service[];
  // default: a safe built-in value. local: the built-in value suits a workstation only, so staging
  // and production must set it. generated: `pnpm setup:dev` creates it. owner: only Daniel has it.
  // decision: nobody has decided on a value yet, so there is none anywhere, and what depends on it
  // stays switched off.
  readonly source: "default" | "local" | "generated" | "owner" | "decision";
  readonly optional?: true;
}
interface Optional {
  readonly optional: true;
}
interface Integer extends Meta {
  readonly kind: "integer";
  readonly default?: number;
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
    | "secret"
    | "password"
    | "key"
    | "verifier"
    | "origin"
    | "issuer"
    | "name"
    | "names"
    | "host"
    | "address"
    | "addresses"
    | "id"
    | "path";
  readonly default?: string;
}
interface Flag extends Meta {
  readonly kind: "flag";
  readonly default: boolean;
}
export type Variable = Integer | Choice<string> | Choices<string> | Text | Flag;
const api: readonly Service[] = ["api"];
const admin: readonly Service[] = ["admin"];
// The process that programs ask whether a step may happen.
const policy: readonly Service[] = ["policy"];
// The processes that answer requests of people. Each reads the value for itself.
const servers: readonly Service[] = ["api", "admin"];
const relay: readonly Service[] = ["relay"];
// The two processes that talk to the evidence store, each with a key of its own.
const readers: readonly Service[] = ["api", "relay"];
const everywhere: readonly Service[] = ["api", "admin", "relay", "policy", "migrate"];
const integer = (
  group: Group,
  services: readonly Service[],
  value: number,
  max: number,
  about: string,
): Integer & { readonly default: number } => ({
  kind: "integer",
  group,
  services,
  default: value,
  max,
  about,
  source: "default",
});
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
const key = (
  about: string,
  group: Group = "Sign-in",
  services = api,
): Text & { readonly kind: "key" } => ({
  kind: "key",
  group,
  services,
  about,
  source: "generated",
});
// One of the values that belong together: all of them are needed once a store is chosen.
const connection = (kind: "id" | "path", about: string, services = readers) =>
  ({ kind, group: "Evidence", services, about, source: "local", optional: true }) as const;
// A period that only the owner decides. The limit is what the column in the database can hold, the same
// for every one of them. It catches a wrong unit and is no statement about which values are allowed.
const undecided = (about: string, services = admin): Integer & Optional => ({
  kind: "integer",
  group: "Administration",
  services,
  min: 1,
  max: 32767,
  about,
  source: "decision",
  optional: true,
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
  POLICY_PORT: integer(
    "HTTP",
    policy,
    3003,
    65535,
    "Loopback port on which programs of the platform ask whether a step may happen.",
  ),
  WEB_ORIGIN: {
    kind: "origin",
    group: "HTTP",
    services: ["api", "admin"],
    default: "http://localhost:3200",
    about:
      "Origin of the customer web application, which proxies /api to the customer API. It decides the sign-in callback address, the accepted Origin header and the links in emails to customers.",
    source: "local",
  },
  BODY_BYTES: integer(
    "HTTP",
    servers,
    1048576,
    1048576,
    "Largest accepted request body, in bytes.",
  ),
  RATE_PER_MINUTE: integer(
    "HTTP",
    [...servers, "policy"],
    6000,
    1000000,
    "Requests per minute for the whole process.",
  ),
  CALLER_RATE_PER_MINUTE: integer(
    "HTTP",
    servers,
    600,
    100000,
    "Requests per minute for one signed-in caller.",
  ),
  VISITOR_RATE_PER_MINUTE: integer(
    "HTTP",
    servers,
    60,
    100000,
    "Requests per minute from one address to the routes that work without a session.",
  ),
  TRUST_PROXY: {
    kind: "choice",
    group: "HTTP",
    services: servers,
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
  PG_ADMIN_PASSWORD: secret(
    "Database",
    ["admin", "compose"],
    "Password of af_admin, the administration API's database role. It cannot read customers' content.",
  ),
  PG_POLICY_PASSWORD: secret(
    "Database",
    ["policy", "compose"],
    "Password of af_policy, the database role of the process that decides about steps. It can change nothing that belongs to customers.",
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
    ["api", "admin", "relay", "migrate", "compose"],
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
  CURSOR_TTL_S: integer(
    "Tuning",
    servers,
    900,
    86400,
    "Lifetime of a pagination cursor, in seconds.",
  ),
  IDEMPOTENCY_TTL_S: integer(
    "Tuning",
    servers,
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
  APPROVAL_SECRET: secret(
    "Secrets",
    ["api", "policy"],
    "Seals what an approver is shown. The process for decisions writes it and the API reads it.",
  ),
  APPROVAL_SECRET_PREVIOUS: {
    ...secret(
      "Secrets",
      api,
      "The former APPROVAL_SECRET during a rotation, until the requests sealed with it are over.",
    ),
    source: "default",
    optional: true,
  },
  OIDC_ISSUER: {
    kind: "issuer",
    group: "Sign-in",
    services: ["api", "admin", "relay"],
    default: "http://localhost:58080/realms/agentforge-customer",
    about:
      "Issuer of the customer realm. The customer API refuses tokens from any other issuer, and the administration API refuses to start with the same one.",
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
  OIDC_OPERATOR_CLIENT_ID: {
    kind: "name",
    group: "Sign-in",
    services: relay,
    default: "forge-identity-operator",
    about:
      "Client with which the relay process carries out approved work on customers' accounts at the identity provider: ending sessions, disabling, resetting second factors.",
    source: "default",
  },
  OIDC_OPERATOR_KEY: key("Private key of the client in OIDC_OPERATOR_CLIENT_ID.", "Sign-in", relay),
  PROVISIONER_CLIENT_ID: {
    kind: "name",
    group: "Sign-in",
    services: api,
    about:
      "Service client that may create an empty tenant through POST /api/v1/tenants. Unset means nobody can.",
    source: "default",
    optional: true,
  },
  ADMIN_PORT: integer(
    "Administration",
    admin,
    3002,
    65535,
    "Loopback port of the administration API.",
  ),
  ADMIN_ORIGIN: {
    kind: "origin",
    group: "Administration",
    services: ["admin", "relay", "migrate"],
    default: "http://127.0.0.1:3302",
    about:
      "Origin of the staff console, which proxies /admin/v1 to the administration API. It decides the sign-in callback address, the accepted Origin header and the links in emails to staff. Its host must not be the customers' one, because a browser sends its cookies to every port of a host.",
    source: "local",
  },
  STAFF_OIDC_ISSUER: {
    kind: "issuer",
    group: "Administration",
    services: ["admin", "relay", "migrate"],
    default: "http://localhost:58080/realms/agentforge-staff",
    about: "Issuer of the staff realm. It has to be another one than the customers'.",
    source: "local",
  },
  STAFF_OIDC_AUDIENCE: {
    kind: "name",
    group: "Administration",
    services: ["admin", "migrate"],
    default: "forge-admin-api",
    about: "Audience every staff token must carry, and the client that asks about their state.",
    source: "default",
  },
  STAFF_OIDC_CLIENT_ID: {
    kind: "name",
    group: "Administration",
    services: ["admin", "relay"],
    default: "forge-admin-console",
    about:
      "Client the administration API uses to sign staff in from the console. A link with which somebody sets up their account leads there in the end.",
    source: "default",
  },
  STAFF_OIDC_CLIENT_KEY: key(
    "Private key of the staff console's client (EC P-256, PKCS#8, base64url).",
    "Administration",
    admin,
  ),
  STAFF_OIDC_API_KEY: key(
    "Private key of the administration API's own client, used to ask whether a token is still active.",
    "Administration",
    admin,
  ),
  STAFF_OIDC_CEREMONY_CLIENT_ID: {
    kind: "name",
    group: "Administration",
    services: ["migrate"],
    default: "forge-admin-ceremony",
    about:
      "Public client with which somebody proves who they are in a ceremony on the command line.",
    source: "default",
  },
  STAFF_OIDC_OPERATOR_CLIENT_ID: {
    kind: "name",
    group: "Administration",
    services: relay,
    default: "forge-staff-operator",
    about:
      "Client with which the relay process carries out approved work on staff accounts at the identity provider.",
    source: "default",
  },
  STAFF_OIDC_OPERATOR_KEY: key(
    "Private key of the client in STAFF_OIDC_OPERATOR_CLIENT_ID.",
    "Administration",
    relay,
  ),
  STAFF_FACTOR: {
    kind: "choice",
    group: "Administration",
    services: admin,
    values: ["phishing_resistant", "second_factor"],
    default: "phishing_resistant",
    about:
      "What staff need to sign in and to confirm a change. phishing_resistant: a passkey or a security key. second_factor also takes a code from an authenticator app, and only development and test accept it.",
    source: "default",
  } as Choice<"phishing_resistant" | "second_factor">,
  STAFF_SESSION_SECRET: secret(
    "Administration",
    admin,
    "Protects the browser sessions of staff, as SESSION_SECRET does for customers.",
  ),
  STAFF_SESSION_SECRET_PREVIOUS: {
    ...secret(
      "Administration",
      admin,
      "The former STAFF_SESSION_SECRET during a rotation. Values sealed with it can still be opened.",
    ),
    source: "default",
    optional: true,
  },
  STAFF_CURSOR_SECRET: secret(
    "Administration",
    admin,
    "Signs pagination cursors of the administration API.",
  ),
  STAFF_MAIL_SECRET: secret(
    "Administration",
    ["admin", "relay", "migrate"],
    "Seals the emails that the administration API queues. The customer API cannot open them.",
  ),
  STAFF_MAIL_SECRET_PREVIOUS: {
    ...secret(
      "Administration",
      ["admin", "relay", "migrate"],
      "The former STAFF_MAIL_SECRET during a rotation.",
    ),
    source: "default",
    optional: true,
  },
  AUDIT_ANCHOR_FILE: {
    kind: "path",
    group: "Administration",
    services: relay,
    about:
      "File outside the database to which the relay process adds the head of the platform's audit chain. Without it nothing is anchored, and the console says so. Where production keeps its anchors is open (OD-07).",
    source: "decision",
    optional: true,
  },
  RECOVERY_ANCHOR: {
    kind: "verifier",
    group: "Administration",
    services: ["migrate"],
    about:
      "Public key of whoever may ask for a recovery (Ed25519, SPKI, base64url). The private key never comes near this system. Who holds it is open (OD-18).",
    source: "decision",
    optional: true,
  },
  BOOTSTRAP_MINUTES: integer(
    "Administration",
    ["migrate"],
    30,
    1440,
    "How long the token of the owner bootstrap can be used, in minutes.",
  ),
  COOLING_OFF_MINUTES: undecided(
    "How long a request waits that its own requester may carry out because nobody else could approve it, in minutes. Without a value such a request is refused. The value for production is open (OD-17).",
  ),
  EMERGENCY_ACCESS_MINUTES: undecided(
    "Longest emergency access to a customer's content, in minutes. Without a value there is none. The value for production is open (OD-19).",
  ),
  RECOVERY_WAIT_MINUTES: undecided(
    "How long a recovery of the platform's administration waits before it takes effect, in minutes. Without a value no recovery can start. The value for production is open (OD-18).",
    ["migrate"],
  ),
  RECOVERY_CONTACTS: {
    kind: "addresses",
    group: "Administration",
    services: ["migrate"],
    about:
      "People outside of the staff who hear of every recovery besides them, so nobody who holds a staff account can keep it quiet. At least one has to be somebody who never belonged to the staff. Without one no recovery can start. Who they are is open (OD-18).",
    source: "decision",
    optional: true,
  },
  EVIDENCE_STORE: {
    kind: "choice",
    group: "Evidence",
    services: readers,
    values: ["none", "command"],
    default: "none",
    about:
      "Where evidence is read from. none: nowhere, and every request for evidence is refused. command: through the client program of a vault on this machine. Local development only, with made-up data. The values below are needed then.",
    source: "default",
  } as Choice<"none" | "command">,
  EVIDENCE_COMMAND: connection("path", "The client program of the vault."),
  EVIDENCE_SOCKET: connection("path", "The local socket on which the vault listens."),
  EVIDENCE_VAULT_ID: connection(
    "id",
    "The name of the vault. A request for one vault is worthless for another.",
  ),
  EVIDENCE_SERVICE_ID: connection(
    "id",
    "As which service the vault knows the customer API (svc_...).",
    api,
  ),
  EVIDENCE_KEY_FILE: connection(
    "path",
    "The private key that signs requests to the vault. A file that only the user of the process can read. `pnpm evidence:keys` makes one.",
    api,
  ),
  EVIDENCE_RELAY_SERVICE_ID: connection(
    "id",
    "As which service the vault knows the relay process, which tells it what each case may look at (svc_...).",
    relay,
  ),
  EVIDENCE_RELAY_KEY_FILE: connection(
    "path",
    "The private key of the relay process for its requests to the vault. Never the one of the customer API.",
    relay,
  ),
} as const satisfies Record<string, Variable>;
export type Name = keyof typeof variables;
