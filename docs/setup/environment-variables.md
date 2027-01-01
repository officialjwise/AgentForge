# Environment variables

Every setting that AgentForge reads from its environment: what it means, where its value comes from and which process needs it. The tables below and the `.env.*.example` files are generated from the code, so they cannot fall behind it.

To set up a machine, you need none of this: `pnpm setup:dev` creates every value that local development needs. See [Local development](local-development.md). What only the owner can obtain is in the [owner credentials checklist](owner-credentials-checklist.md).

## Where the values are

| Place | What it holds | Made by |
|---|---|---|
| `.env` | The control plane, its database and its message broker | `pnpm setup:dev` |
| `~/.agentforge/identity/identity.env` | Keycloak, the mail catcher and your administrator account | `pnpm setup:dev`, or `pnpm identity:start` alone |
| `.env.test` | The disposable stack for tests | `pnpm backend:test` |
| `~/.agentforge/decisions.env` | Values that the owner has decided for development machines and that are not public. `pnpm setup:dev` adds them to `.env` | You, with the values from the owner |
| `.env.pgadmin`, `.env.pgpass` | The optional database viewer | `node infrastructure/docker/pgadmin.mjs` |

Git ignores all of them, and only your user account can read them. The commands add what is missing and never replace a value that exists. A variable that is set in the shell wins over the file, except in `pnpm backend:test`.

## Templates

| File | Use |
|---|---|
| `.env.example` | What `pnpm setup:dev` copies to `.env` |
| `.env.development.example` | Everything that can be changed on a development machine, with its built-in value |
| `.env.test.example` | What `pnpm backend:test` copies to `.env.test` |
| `.env.staging.example` | What a staging server has to be given |
| `.env.production.example` | What a production server has to be given |

The last two are lists for a secret manager. Do not fill them in and keep the result in a file. Nothing is deployed today, and PostgreSQL and NATS can only be reached on the same machine until hosting is built in Phase 9.

## What a process refuses

Each process checks all of its settings before it opens a port or a connection. If something is wrong, it names every variable concerned, never a value, and stops with exit code 1:

```text
Invalid configuration for SESSION_SECRET, OIDC_ISSUER. See docs/setup/environment-variables.md
```

It refuses:

- a value that is missing or has the wrong form
- two secrets or keys that are the same
- `TEST_AUTH`, except in a test
- in development and test: a mail server on another machine
- in staging and production: an address without `https`, a mail server without encryption, and every built-in value that only suits a development machine

`pnpm env:check` tells you the same without starting anything, and whether Google sign-in, GitHub sign-in and email delivery are ready. `pnpm env:check --file <path>` checks another file, and `pnpm env:check --environment` checks the variables that are already set, for example in a container.

## Owner decisions

A variable whose source is "Owner decision" has no built-in value on any stage. Without it, the process starts and refuses what depends on it, with the reason `owner_decision_pending`. `pnpm env:check` lists the ones that are missing.

The three durations have a value for development. It is not in this repository, because the values for production are still open and nobody should take one for the other. The owner hands it out in a file. Save it as `~/.agentforge/decisions.env`, readable by you only, and run `pnpm setup:dev`:

```text
COOLING_OFF_MINUTES=<minutes>
EMERGENCY_ACCESS_MINUTES=<minutes>
RECOVERY_WAIT_MINUTES=<minutes>
```

Changing the file later does not change an existing `.env`. To try what happens without a value, leave its line in `.env` empty.

Every value that a process relies on is also written to the database, with a revision and the time, and to the administration's audit trail. The administration console shows it.

## Stages

| Stage | `NODE_ENV` | `AF_STAGE` |
|---|---|---|
| Development | `development`, or unset | unset |
| Test | `test` | unset |
| Staging | `production` | `staging` |
| Production | `production` | `production`, or unset |

## Replacing a secret

| Secret | What happens |
|---|---|
| `SESSION_SECRET` | Move the old value to `SESSION_SECRET_PREVIOUS`, set a new one and restart the API. People stay signed in. Remove the old value after 12 hours, the longest a session lasts. |
| `MAIL_SECRET` | The same with `MAIL_SECRET_PREVIOUS`, for the API and the relay. Remove the old value once the emails that were waiting are delivered. |
| `APPROVAL_SECRET` | Move the old value to `APPROVAL_SECRET_PREVIOUS`, set a new one and restart the API. Then restart the process for decisions. Remove the old value after five minutes, the longest a request lasts. In the other order nobody can agree to new requests until the API has started again. |
| `CURSOR_SECRET` | Set a new one and restart the API. A list that someone is paging through has to be started again. |

## Adding or changing a variable

1. Describe it in `services/api-gateway/src/config/variables.ts` if the control plane reads it, or else in `infrastructure/environment/register.mjs`.
2. Run `pnpm env:templates`. It writes the templates and the tables below.

CI runs `pnpm env:templates --check`. It fails when one of these files is out of date, when code reads a variable that nobody described, and when a description has outlived its variable.

## All variables

<!-- generated: tables -->

### Process

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `NODE_ENV` | Node.js mode. Staging and production both run with production. | development, test, production | `development` | API, Administration, Relay, Decisions, Commands | On a server | You, for each server |
| `AF_STAGE` | Deployment stage. It selects the event subjects and the safety rules. Defaults to NODE_ENV. | development, test, staging, production |  | API, Administration, Relay, Decisions, Commands | No | You, for each server |

### HTTP

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `API_PORT` | Loopback port of the customer API. | 1 to 65535 | `3001` | API | No | Built in |
| `POLICY_PORT` | Loopback port on which programs of the platform ask whether a step may happen. | 1 to 65535 | `3003` | Decisions | No | Built in |
| `WEB_ORIGIN` | Origin of the customer web application, which proxies /api to the customer API. It decides the sign-in callback address, the accepted Origin header and the links in emails to customers. | Scheme, host and port, without a path. `https` on a server | `http://localhost:3200` | API, Administration | On a server | You, for each server |
| `BODY_BYTES` | Largest accepted request body, in bytes. | 1 to 1048576 | `1048576` | API, Administration | No | Built in |
| `RATE_PER_MINUTE` | Requests per minute for the whole process. | 1 to 1000000 | `6000` | API, Administration, Decisions | No | Built in |
| `CALLER_RATE_PER_MINUTE` | Requests per minute for one signed-in caller. | 1 to 100000 | `600` | API, Administration | No | Built in |
| `VISITOR_RATE_PER_MINUTE` | Requests per minute from one address to the routes that work without a session. | 1 to 100000 | `60` | API, Administration | No | Built in |
| `TRUST_PROXY` | Whether X-Forwarded-For is believed when the request comes from this machine. Set loopback only when the web server is the only process that can reach the API port. | none, loopback | `none` | API, Administration | No | Built in |

### Database

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `PG_PORT` | Loopback port of PostgreSQL. | 1 to 65535 | `55432` | API, Administration, Relay, Decisions, Commands, Containers | No | Built in |
| `PG_BOOTSTRAP_PASSWORD` | Superuser password of the local container. The container start-up and the integration tests use it, the gateway never does. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PG_OWNER_PASSWORD` | Password of af_owner, which owns the schema and runs migrations. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Commands, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PG_APP_PASSWORD` | Password of af_app, the customer API's database role. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PG_RELAY_PASSWORD` | Password of af_relay, the event relay's database role. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Relay, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PG_ADMIN_PASSWORD` | Password of af_admin, the administration API's database role. It cannot read customers' content. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PG_POLICY_PASSWORD` | Password of af_policy, the database role of the process that decides about steps. It can change nothing that belongs to customers. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Decisions, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `DB_POOL` | Database connections per process. | 1 to 50 | `5` | API, Administration, Relay, Decisions, Commands | No | Built in |
| `DB_RETRIES` | Retries after a serialization failure or deadlock. | 1 to 3 | `3` | API, Administration, Relay, Decisions, Commands | No | Built in |
| `RETRY_BASE_MS` | First retry delay, in milliseconds. | 1 to 100 | `20` | API, Administration, Relay, Decisions, Commands | No | Built in |

### Messaging

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `NATS_PORT` | Loopback port of NATS. | 1 to 65535 | `54222` | API, Administration, Relay, Commands, Containers | No | Built in |
| `NATS_OWNER_PASSWORD` | Password of the NATS user that creates the event stream. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Commands, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `NATS_APP_PASSWORD` | Password of the NATS user that only checks readiness. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `NATS_RELAY_PASSWORD` | Password of the NATS user that publishes events. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Relay, Containers | Always | `pnpm setup:dev`; on a server, your secret manager |
| `RELAY_POLL_MS` | Pause between polls of an empty outbox, in milliseconds. | 1 to 60000 | `250` | Relay | No | Built in |
| `RELAY_BATCH` | Events published before the relay pauses. | 1 to 500 | `50` | Relay | No | Built in |
| `RELAY_ATTEMPTS` | Publish attempts before an event is dead-lettered. | 1 to 100 | `10` | Relay | No | Built in |
| `RETRY_CAP_S` | Longest pause between publish attempts, in seconds. | 1 to 86400 | `300` | Relay | No | Built in |
| `DUPLICATE_WINDOW_S` | JetStream duplicate window, in seconds. | 1 to 86400 | `120` | Commands | No | Built in |
| `STREAM_BYTES` | Largest size of the event stream, in bytes. | 1 to 512000000 | `268435456` | Commands | No | Built in |
| `STREAM_AGE_S` | How long the event stream keeps an event, in seconds. A consumer that was away for longer has to read the current state from the API. | 1 to 2592000 | `1209600` | Commands | No | Built in |

### Email

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `MAIL_DELIVERY` | Whether the relay process delivers queued emails. While it is off they wait, and one whose link has expired is never sent. | smtp, off | `smtp` | Relay | No | Built in |
| `SMTP_HOST` | Mail server. Development and test accept only a server on this machine, so nothing can leave it. | Host name or IP address | `localhost` | Relay | On a server | You, for each server |
| `SMTP_PORT` | Port of the mail server. Usually 587, or 465 for tls. | 1 to 65535 | `51025` | Relay | On a server | You, for each server |
| `SMTP_SECURITY` | Encryption of the connection to the mail server: starttls or tls. Only development and test accept none. | none, starttls, tls | `none` | Relay | On a server | You, for each server |
| `SMTP_USER` | User name at the mail server. Leave both this and SMTP_PASSWORD out if it needs none. | Printable characters without spaces |  | Relay | No | Daniel |
| `SMTP_PASSWORD` | Password or access key at the mail server. | Secret. Printable characters without spaces |  | Relay | No | Daniel |
| `MAIL_FROM` | Sender address. Its domain must be one the mail server may send for. | One email address | `no-reply@agentforge.test` | Relay | On a server | You, for each server |
| `MAIL_REPLY_TO` | Address for answers, such as a support mailbox. Without it, answers go to MAIL_FROM. | One email address |  | Relay | No | Daniel |

### Tuning

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `TIMEOUT_MS` | Limit for one database, broker or identity-provider call, in milliseconds. | 1 to 5000 | `2000` | API, Administration, Relay, Decisions, Commands | No | Built in |
| `SHUTDOWN_MS` | Time a stopping process gives open requests, in milliseconds. | 1 to 10000 | `10000` | API, Administration, Relay, Decisions, Commands | No | Built in |
| `CURSOR_TTL_S` | Lifetime of a pagination cursor, in seconds. | 1 to 86400 | `900` | API, Administration | No | Built in |
| `IDEMPOTENCY_TTL_S` | How long a repeated request returns the stored answer, in seconds. | 1 to 604800 | `86400` | API, Administration | No | Built in |

### Secrets

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `CURSOR_SECRET` | Signs pagination cursors. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API | Always | `pnpm setup:dev`; on a server, your secret manager |
| `SESSION_SECRET` | Protects browser sessions: sign-in state, CSRF tokens and the stored provider tokens. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API | Always | `pnpm setup:dev`; on a server, your secret manager |
| `SESSION_SECRET_PREVIOUS` | The former SESSION_SECRET during a rotation. Values sealed with it can still be opened. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API | No | Built in |
| `MAIL_SECRET` | Seals queued emails. The API writes them and the relay process reads them. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API, Relay | Always | `pnpm setup:dev`; on a server, your secret manager |
| `MAIL_SECRET_PREVIOUS` | The former MAIL_SECRET during a rotation, until the messages sealed with it are delivered. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API, Relay | No | Built in |
| `APPROVAL_SECRET` | Seals what an approver is shown. The process for decisions writes it and the API reads it. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API, Decisions | Always | `pnpm setup:dev`; on a server, your secret manager |
| `APPROVAL_SECRET_PREVIOUS` | The former APPROVAL_SECRET during a rotation, until the requests sealed with it are over. | Secret. 32 to 128 letters, digits, `-` or `_` |  | API | No | Built in |

### Sign-in

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `OIDC_ISSUER` | Issuer of the customer realm. The customer API refuses tokens from any other issuer, and the administration API refuses to start with the same one. | Address of the realm. `https` on a server | `http://localhost:58080/realms/agentforge-customer` | API, Administration, Relay | On a server | You, for each server |
| `OIDC_AUDIENCE` | Audience every access token must carry. It is also the client that asks whether a token is still active. | Lowercase letters, digits and `-` | `forge-api` | API | No | Built in |
| `OIDC_WEB_CLIENT_ID` | Client the API uses to sign people in from the web application. | Lowercase letters, digits and `-` | `forge-web` | API | No | Built in |
| `OIDC_USER_CLIENTS` | Clients whose tokens may act for a person. | Such names, separated by commas | `forge-web,forge-cli` | API | No | Built in |
| `OIDC_CLIENT_KEY` | Private key of the web client (EC P-256, PKCS#8, base64url). The identity provider stores only the public key. | Secret. EC P-256 private key (PKCS#8, base64url) |  | API | Always | `pnpm setup:dev`; on a server, your secret manager |
| `OIDC_API_KEY` | Private key of the API's own client, used to ask whether a token is still active. | Secret. EC P-256 private key (PKCS#8, base64url) |  | API | Always | `pnpm setup:dev`; on a server, your secret manager |
| `OIDC_REGISTRAR_CLIENT_ID` | Client that may register one identity-provider client per service identity, and nothing else. | Lowercase letters, digits and `-` | `forge-client-registrar` | API | No | Built in |
| `OIDC_REGISTRAR_KEY` | Private key of the registrar client. | Secret. EC P-256 private key (PKCS#8, base64url) |  | API | Always | `pnpm setup:dev`; on a server, your secret manager |
| `AUTH_PROVIDERS` | Sign-in methods the application offers. Add google or github only after that provider is configured in the identity provider. | One or more of password, google, github, separated by commas | `password` | API | No | Built in |
| `AUTH_SELF_REGISTRATION` | Whether the application offers registration. The identity provider has its own switch. | true or false | `true` | API | No | Built in |
| `OIDC_OPERATOR_CLIENT_ID` | Client with which the relay process carries out approved work on customers' accounts at the identity provider: ending sessions, disabling, resetting second factors. | Lowercase letters, digits and `-` | `forge-identity-operator` | Relay | No | Built in |
| `OIDC_OPERATOR_KEY` | Private key of the client in OIDC_OPERATOR_CLIENT_ID. | Secret. EC P-256 private key (PKCS#8, base64url) |  | Relay | Always | `pnpm setup:dev`; on a server, your secret manager |
| `PROVISIONER_CLIENT_ID` | Service client that may create an empty tenant through POST /api/v1/tenants. Unset means nobody can. | Lowercase letters, digits and `-` |  | API | No | Built in |

### Administration

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `ADMIN_PORT` | Loopback port of the administration API. | 1 to 65535 | `3002` | Administration | No | Built in |
| `ADMIN_ORIGIN` | Origin of the staff console, which proxies /admin/v1 to the administration API. It decides the sign-in callback address, the accepted Origin header and the links in emails to staff. Its host must not be the customers' one, because a browser sends its cookies to every port of a host. | Scheme, host and port, without a path. `https` on a server | `http://127.0.0.1:3302` | Administration, Relay, Commands | On a server | You, for each server |
| `STAFF_OIDC_ISSUER` | Issuer of the staff realm. It has to be another one than the customers'. | Address of the realm. `https` on a server | `http://localhost:58080/realms/agentforge-staff` | Administration, Relay, Commands | On a server | You, for each server |
| `STAFF_OIDC_AUDIENCE` | Audience every staff token must carry, and the client that asks about their state. | Lowercase letters, digits and `-` | `forge-admin-api` | Administration, Commands | No | Built in |
| `STAFF_OIDC_CLIENT_ID` | Client the administration API uses to sign staff in from the console. A link with which somebody sets up their account leads there in the end. | Lowercase letters, digits and `-` | `forge-admin-console` | Administration, Relay | No | Built in |
| `STAFF_OIDC_CLIENT_KEY` | Private key of the staff console's client (EC P-256, PKCS#8, base64url). | Secret. EC P-256 private key (PKCS#8, base64url) |  | Administration | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_OIDC_API_KEY` | Private key of the administration API's own client, used to ask whether a token is still active. | Secret. EC P-256 private key (PKCS#8, base64url) |  | Administration | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_OIDC_CEREMONY_CLIENT_ID` | Public client with which somebody proves who they are in a ceremony on the command line. | Lowercase letters, digits and `-` | `forge-admin-ceremony` | Commands | No | Built in |
| `STAFF_OIDC_OPERATOR_CLIENT_ID` | Client with which the relay process carries out approved work on staff accounts at the identity provider. | Lowercase letters, digits and `-` | `forge-staff-operator` | Relay | No | Built in |
| `STAFF_OIDC_OPERATOR_KEY` | Private key of the client in STAFF_OIDC_OPERATOR_CLIENT_ID. | Secret. EC P-256 private key (PKCS#8, base64url) |  | Relay | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_FACTOR` | What staff need to sign in and to confirm a change. phishing_resistant: a passkey or a security key. second_factor also takes a code from an authenticator app, and only development and test accept it. | phishing_resistant, second_factor | `phishing_resistant` | Administration | No | Built in |
| `STAFF_SESSION_SECRET` | Protects the browser sessions of staff, as SESSION_SECRET does for customers. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_SESSION_SECRET_PREVIOUS` | The former STAFF_SESSION_SECRET during a rotation. Values sealed with it can still be opened. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration | No | Built in |
| `STAFF_CURSOR_SECRET` | Signs pagination cursors of the administration API. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_MAIL_SECRET` | Seals the emails that the administration API queues. The customer API cannot open them. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration, Relay, Commands | Always | `pnpm setup:dev`; on a server, your secret manager |
| `STAFF_MAIL_SECRET_PREVIOUS` | The former STAFF_MAIL_SECRET during a rotation. | Secret. 32 to 128 letters, digits, `-` or `_` |  | Administration, Relay, Commands | No | Built in |
| `AUDIT_ANCHOR_FILE` | File outside the database to which the relay process adds the head of the platform's audit chain. Without it nothing is anchored, and the console says so. Where production keeps its anchors is open (OD-07). | Absolute path of a file |  | Relay | No | Owner decision |
| `RECOVERY_ANCHOR` | Public key of whoever may ask for a recovery (Ed25519, SPKI, base64url). The private key never comes near this system. Who holds it is open (OD-18). | Ed25519 public key (SPKI, base64url) |  | Commands | No | Owner decision |
| `BOOTSTRAP_MINUTES` | How long the token of the owner bootstrap can be used, in minutes. | 1 to 1440 | `30` | Commands | No | Built in |
| `COOLING_OFF_MINUTES` | How long a request waits that its own requester may carry out because nobody else could approve it, in minutes. Without a value such a request is refused. The value for production is open (OD-17). | Whole minutes, set by the owner |  | Administration | No | Owner decision |
| `EMERGENCY_ACCESS_MINUTES` | Longest emergency access to a customer's content, in minutes. Without a value there is none. The value for production is open (OD-19). | Whole minutes, set by the owner |  | Administration | No | Owner decision |
| `RECOVERY_WAIT_MINUTES` | How long a recovery of the platform's administration waits before it takes effect, in minutes. Without a value no recovery can start. The value for production is open (OD-18). | Whole minutes, set by the owner |  | Commands | No | Owner decision |
| `RECOVERY_CONTACTS` | People outside of the staff who hear of every recovery besides them, so nobody who holds a staff account can keep it quiet. At least one has to be somebody who never belonged to the staff. Without one no recovery can start. Who they are is open (OD-18). | Up to 20 email addresses, separated by commas |  | Commands | No | Owner decision |

### Evidence

| Variable | What it is for | Value | Default | Read by | Needed | From |
|---|---|---|---|---|---|---|
| `EVIDENCE_STORE` | Where evidence is read from. none: nowhere, and every request for evidence is refused. command: through the client program of a vault on this machine. Local development only, with made-up data. The values below are needed then. | none, command | `none` | API, Relay | No | Built in |
| `EVIDENCE_COMMAND` | The client program of the vault. | Absolute path of a file |  | API, Relay | No | You, for each server |
| `EVIDENCE_SOCKET` | The local socket on which the vault listens. | Absolute path of a file |  | API, Relay | No | You, for each server |
| `EVIDENCE_VAULT_ID` | The name of the vault. A request for one vault is worthless for another. | 1 to 128 letters, digits, `.`, `_`, `:` or `-` |  | API, Relay | No | You, for each server |
| `EVIDENCE_SERVICE_ID` | As which service the vault knows the customer API (svc_...). | 1 to 128 letters, digits, `.`, `_`, `:` or `-` |  | API | No | You, for each server |
| `EVIDENCE_KEY_FILE` | The private key that signs requests to the vault. A file that only the user of the process can read. `pnpm evidence:keys` makes one. | Absolute path of a file |  | API | No | You, for each server |
| `EVIDENCE_RELAY_SERVICE_ID` | As which service the vault knows the relay process, which tells it what each case may look at (svc_...). | 1 to 128 letters, digits, `.`, `_`, `:` or `-` |  | Relay | No | You, for each server |
| `EVIDENCE_RELAY_KEY_FILE` | The private key of the relay process for its requests to the vault. Never the one of the customer API. | Absolute path of a file |  | Relay | No | You, for each server |

### Local services

Read by the `pnpm services:*` and `pnpm identity:*` commands and the Compose files. Set them in the shell to run a second copy beside the first one, for example `KC_PORT=58081 AF_IDENTITY_PROJECT=second pnpm identity:start`.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `COMPOSE_PROJECT_NAME` | Name of the PostgreSQL and NATS containers and their volumes. A checkout that sets its own name keeps its own data. | A Compose project name | `agentforge-dev` | Development | Built in |
| `PG_MEMORY` | Memory limit of the PostgreSQL container. 256m is enough for development. | A size such as 512m | `512m` | Development | Built in |
| `NATS_MEMORY` | Memory limit of the NATS container. 128m is enough for development. | A size such as 256m | `256m` | Development | Built in |
| `AF_IDENTITY_PROJECT` | Name of the Keycloak and mail catcher containers and their volume. | A Compose project name | `agentforge-identity` | Development | Built in |
| `AGENTFORGE_DEV_HOME` | Where a development machine keeps what belongs to no checkout: the credentials of the local identity stack, the owner's values for development and the anchors of the audit chain. | A folder | `~/.agentforge` | Development | Built in |
| `KC_PORT` | Loopback port of Keycloak: its sign-in pages and its administration console. | A port | `58080` | Development | Built in |
| `MAIL_UI_PORT` | Loopback port of the mail catcher's inbox. | A port | `58025` | Development | Built in |
| `API_ORIGIN` | Where Keycloak may send people back to when a tool calls the API directly. | An origin | `http://localhost:3001` | Development | Built in |
| `ADMIN_API_ORIGIN` | Where Keycloak may send staff back to when a tool calls the administration API directly. Its host must not be the customers' one. | An origin | `http://127.0.0.1:3002` | Development | Built in |
| `PGADMIN_PORT` | Loopback port of the optional database viewer. | A port | `55050` | Development | Built in |
| `PGADMIN_DEFAULT_EMAIL` | Sign-in name of the database viewer, in `.env.pgadmin`. | An email address |  | Development | The setup commands |
| `PGADMIN_DEFAULT_PASSWORD` | Password of the database viewer, in `.env.pgadmin`. | Secret. 64 hexadecimal digits |  | Development | The setup commands |
| `PG_VIEWER_PASSWORD` | Password of the viewer's read-only database role, in `.env.pgadmin`. | Secret. 64 hexadecimal digits |  | Development | The setup commands |
| `DOCKER_HOST` | Docker's own variable. The database viewer refuses to run while it points at another machine. | Must be unset |  | Never | Scripts |

### Credentials of the local identity stack

Kept in `~/.agentforge/identity/identity.env`, readable by you only. `pnpm identity:start` creates every value except the last five, which are yours to fill in. The gateway's `OIDC_*_KEY` and `STAFF_OIDC_*_KEY` variables hold the same keys.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `KC_DB_PASSWORD` | Password of Keycloak's database. | Secret. Random text |  | Development | The setup commands |
| `KC_PROVISIONER_ID` | Client with which the setup commands configure Keycloak. | A client name |  | Development | The setup commands |
| `KC_PROVISIONER_SECRET` | Its secret. | Secret. Random text |  | Development | The setup commands |
| `KC_ADMIN_USERNAME` | Your account in the Keycloak administration console. | A user name |  | Development | The setup commands |
| `KC_ADMIN_PASSWORD` | Its password. Read it with `pnpm identity:credentials admin --copy`. | Secret. 28 letters and digits |  | Development | The setup commands |
| `DEV_SERVICE_KEY` | Private key of a synthetic service account, for tests. | Secret. EC P-256 private key (PKCS#8, base64url) |  | Development | The setup commands |
| `DEV_PROVISIONER_KEY` | Private key of the synthetic client that may create empty tenants, for tests. | Secret. EC P-256 private key (PKCS#8, base64url) |  | Development | The setup commands |
| `KC_GOOGLE_CLIENT_ID` | Client ID of the Google OAuth client. See [Google sign-in](oauth-google.md). | From Google Cloud |  | Google sign-in | Daniel |
| `KC_GOOGLE_CLIENT_SECRET` | Its secret. | Secret. From Google Cloud |  | Google sign-in | Daniel |
| `KC_GITHUB_CLIENT_ID` | Client ID of the GitHub OAuth app. See [GitHub sign-in](oauth-github.md). | From GitHub |  | GitHub sign-in | Daniel |
| `KC_GITHUB_CLIENT_SECRET` | Its secret. | Secret. From GitHub |  | GitHub sign-in | Daniel |
| `DEV_MAIL_ADDRESSES` | Real addresses that the local mail catcher accepts as well. Without this it takes only `.test` addresses. It keeps the messages and never forwards one. | Email addresses, separated by commas |  | Trying a real Google or GitHub account | Daniel |
| `MAIL_RECIPIENTS` | What the mail catcher accepts. The commands make it from `DEV_MAIL_ADDRESSES`. | A regular expression |  | Development | Scripts |

### Keycloak's pages and messages

Read by the AgentForge themes inside the Keycloak container. The local Compose file sets the first three; a hosted Keycloak needs all that apply.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `AGENTFORGE_ENVIRONMENT_LABEL` | Shown on every sign-in page and in every message, so nobody mistakes a test for the real thing. Leave it out in production. | A short text | `Local development` | Staging | Built in |
| `AGENTFORGE_CUSTOMER_URL` | Where the customer pages lead back to. | An origin | `http://localhost:3200` | Staging and production | Built in |
| `AGENTFORGE_STAFF_URL` | Where the staff pages lead back to. | An origin | `http://127.0.0.1:3302` | Staging and production | Built in |
| `AGENTFORGE_PRIVACY_URL` | Privacy notice. Without it, the pages show no link. | An address |  | Public launch | Daniel |
| `AGENTFORGE_TERMS_URL` | Terms of service. Without it, the pages show no link. | An address |  | Public launch | Daniel |
| `AGENTFORGE_HELP_URL` | Help pages. Without it, the pages show no link. | An address |  | Public launch | Daniel |

### Web applications

None of these is a secret, and no secret belongs in a web application: browsers can read what a page is built with. A name that starts with `NEXT_PUBLIC_` ends up in the browser.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `AF_WEB_FIXTURE_PREVIEW` | Builds the customer web application with made-up data for design reviews. An integrated or deployed build refuses it. | 1 or unset |  | Build | Scripts |
| `AF_WEB_INTEGRATED` | Marks a build for real use, which can never contain the made-up data. | 1 or unset |  | Build | Scripts |
| `AF_WEB_DIST_DIR` | Output folder of that build. | A folder |  | Build | Scripts |
| `AF_WEB_TSCONFIG` | TypeScript settings of that build. | A file |  | Build | Scripts |
| `AF_ADMIN_FIXTURE_PREVIEW` | Builds the staff console with made-up data for design reviews. | 1 or unset |  | Build | Scripts |
| `NEXT_PUBLIC_AF_ADMIN_MODE` | Tells the staff console's pages which of the two builds they are. | The name of the mode |  | Build | Scripts |
| `AF_ADMIN_DIST_DIR` | Output folder of that build. | A folder |  | Build | Scripts |
| `NEXT_PUBLIC_SITE_URL` | Public address of the website. Unset, the website names no canonical address. Set it after you approve a domain. | An origin |  | Public launch | Daniel |
| `NEXT_PUBLIC_SITE_INDEXABLE` | Whether search engines may list the website. It needs `NEXT_PUBLIC_SITE_URL`. | true or false | `false` | Public launch | Daniel |
| `NEXT_TELEMETRY_DISABLED` | Keeps Next.js from sending usage data. The package scripts set it. | 1 |  | Build | Scripts |
| `VERCEL` | Present on the hosting platform. It blocks a build with made-up data. | Set by Vercel |  | Build | Scripts |

### Tests, checks and tools

Never set these for a running service. The gateway refuses to start with `TEST_AUTH`.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `TEST_AUTH` | Lets the test suites name their callers. It works only with `NODE_ENV=test`. | 1 |  | Tests | Built in |
| `CONFIRM_RESET` | Second confirmation for `db:reset`, which deletes the local control database. It also needs `NODE_ENV=test`. | disposable-agentforge |  | Tests | Built in |
| `CONTRACT_BASE` | The revision that API contracts are compared with. CI sets it. | A commit | `origin/main` | Tests | Built in |
| `CI` | Set by GitHub Actions. | true |  | CI | Scripts |
| `THOROUGH` | How many times as many made-up cases the tests of the policy engine try. | 10 | `1` | Tests | Built in |
| `AF_E2E_TARGET` | Runs the browser tests of a web application against its integrated build. | integrated or unset |  | Tests | Built in |
| `PLAYWRIGHT_BASE_URL` | Tests a web application that is already running instead of starting one. | An origin |  | Tests | Built in |
| `GALLERY_ROOT` | Where the customer web application's screenshots go, outside the repository. | A folder |  | Tests | Built in |
| `GALLERY_BEFORE` | Earlier screenshots to compare with. | A folder |  | Tests | Built in |
| `AF_ADMIN_GALLERY_DIR` | Where the staff console's screenshots go, outside the repository. | A folder |  | Tests | Built in |
| `AF_ADMIN_GALLERY_BEFORE` | Earlier screenshots to compare with. | A folder |  | Tests | Built in |
| `VAULT_ACCESSD` | The client and server program of the evidence vault, for `pnpm backend:test joint`. | An absolute path |  | Tests | Built in |
| `VAULT_CONTROL` | For `joint`: a program that takes `crash`, `stop`, `freeze`, `thaw` or `start`, does that to the vault's process and comes back when it is done. With `damage` or `mend` and an organization it changes one stored digit of that organization, or puts it back. With `lock` or `unlock` it takes the lock of that organization, or lets go of it. | An absolute path |  | Tests | Built in |
| `VAULT_FACTS` | For `joint`: what was put into the vault. Its folder, and for each of two organizations the ID, the collector, the number of records and one evidence ID. | A JSON file |  | Tests | Built in |
| `VAULT_ID` | For `joint`: the name of the vault. | A name |  | Tests | Built in |
| `VAULT_KEYS` | For `joint`: the two test keys that `pnpm evidence:keys --directory` made. The vault has to know both services and nobody else. | A folder |  | Tests | Built in |
| `VAULT_PROGRAMS` | Where the programs of the evidence vault are, if they were built somewhere else. | A folder | `build/release/native` | `pnpm evidence:vault` | Built in |
| `VAULT_ROUNDS` | For `joint`: how often the vault's process is killed while people read, and again while the relay tells it about scopes. | 3 | `10` | Tests | Built in |
| `VAULT_SOCKET` | For `joint`: the socket on which the vault listens. | An absolute path |  | Tests | Built in |
| `REMOTION_BROWSER_EXECUTABLE` | Browser that renders the product film, if it is not found by itself. | A file |  | Product film | Built in |

### Native sensor

The sensor itself reads no environment variable. Its settings are in a JSON file. These belong to its build and its tests.

| Variable | What it is for | Value | Default | Needed for | From |
|---|---|---|---|---|---|
| `CC` | C compiler for CMake. | A compiler |  | Build | Built in |
| `CXX` | C++ compiler for CMake. | A compiler |  | Build | Built in |
| `VCPKG_ROOT` | Where vcpkg is installed. | A folder |  | Build | Built in |
| `AGENTFORGE_UPDATE_GOLDEN` | Rewrites the expected test output instead of comparing with it. | 1 |  | Tests | Built in |
| `AGENTFORGE_PRIVATE_EVIDENCE` | Preserved test runs outside the repository. Without it, their checks are skipped. | A folder |  | Tests | Built in |
| `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE` | Makes those checks fail instead of being skipped. | 1 |  | Tests | Built in |
| `AGENTFORGE_VERIFY_PROC_ROOT` | Root under which `verify-ebpf-env.sh` looks for `proc`, for its own tests. | A folder | `/` | Tests | Built in |
| `AGENTFORGE_VERIFY_SYSFS_ROOT` | The same for `sys`. | A folder | `/` | Tests | Built in |
| `AGENTFORGE_VERIFY_BOOT_ROOT` | The same for `boot`. | A folder | `/` | Tests | Built in |
| `VERIFY_EBPF_ENV_BASH` | Runs that test with another version of bash. | A shell |  | Tests | Built in |

<!-- /generated -->
