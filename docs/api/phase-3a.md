# Control plane v1

> **A record of Phase 3A, as merged on 2026-12-22.** Phase 3B changed parts of it: the API signs people in and answers inside organizations, and the setup commands are other ones. Current pages: [Customer API](customer-api.md), [gateway guide](../../services/api-gateway/README.md) and [Local development](../setup/local-development.md).

## Local runbook

Use Node 22 and pnpm 10.28.0. Work from the repository root. Keep Docker local, serialize builds and stop the lab VM first. Generate local credentials once. The generator refuses to replace an existing file. Never paste credentials, rendered Compose configuration or request bodies into reports.

```sh
pnpm install --frozen-lockfile
node infrastructure/docker/env.mjs
docker compose --env-file .env -f infrastructure/docker/compose.dev.yaml up -d --wait
pnpm contracts:check
cd services/api-gateway
pnpm db:migrate
pnpm db:status
pnpm stream:setup
pnpm test
pnpm test:integration
pnpm test:relay-crash
pnpm bench
pnpm bench:idle
pnpm test:outages
node --test ../../infrastructure/docker/nats-config.test.mjs
```

Use an isolated Compose project with the default project name. Outage tests stop and restart its two containers. The crash test terminates only its own relay child. Stop standalone relay processes before either test. The fixtures append synthetic tenants. Never point these commands at an existing database or a remote Docker context. The NATS configuration test uses fixed synthetic values in a Compose project of its own, which it removes.

From services/api-gateway, run `pnpm dev` and `pnpm relay` in separate terminals. The server binds to 127.0.0.1 on API_PORT (3001 by default). /healthz and /livez are public liveness aliases. /readyz requires PostgreSQL, exact migration checksums and JetStream stream information. Failed checks return only their names. The standalone server denies all tenant operations pending 3B. The test suite alone injects synthetic principals. A tenant creation never grants membership. Integration tests grant the generated ID to their in-memory test principal explicitly.

### Browser viewer

The optional [pgAdmin container](https://www.pgadmin.org/docs/pgadmin4/latest/container_deployment.html) is local development tooling. After migration and fixture creation, run these commands from the repository root. Skip the pull if the image is already cached.

```sh
docker pull dpage/pgadmin4:9.20.0@sha256:be5b963a2c81bef2aef121e88d0258842b9594f096d83eb95ab6b11f071e1077
node infrastructure/docker/pgadmin.mjs
```

Visit http://127.0.0.1:55050 and use PGADMIN_DEFAULT_EMAIL and PGADMIN_DEFAULT_PASSWORD from the ignored .env.pgadmin. Expand Servers → AgentForge local (read only) → Databases → agentforge → Schemas → control → Tables. Right-click tenants and select View/Edit Data → All Rows. The saved server uses .env.pgpass. If asked, the database password is PG_VIEWER_PASSWORD in .env.pgadmin.

The optional setup adds a local database login with SELECT only on migrations, tenants, outbox, inbox and audit. Its RLS policies select the session tenant, defaulting to the newest synthetic alpha tenant at setup. A SQL user can choose another synthetic scope by setting app.tenant_id. Never provision this role outside the disposable local cluster. Idempotency keys and stored responses are excluded. The UI login is distinct from database and application roles. Keep the local files with the named volumes.

To release memory without deleting data, run the following command from the root. Omit the second env file and overlay if the viewer was never configured.

```sh
docker compose --env-file .env --env-file .env.pgadmin -f infrastructure/docker/compose.dev.yaml -f infrastructure/docker/compose.pgadmin.yaml stop
```

### Security, settings and operations

- PostgreSQL 17.12 and NATS 2.12.15 use loopback ports 55432 and 54222 with 512 and 256 MiB limits. pgAdmin 9.20.0 adds up to 240 MiB. No public listener or host networking. The monitor port is internal to NATS. Docker is a trusted local boundary. Credentials and traffic are for isolated development only.
- See services/api-gateway/src/config/config.ts for bounded defaults and units. Endpoints, passwords, pool sizes, timeouts, body cap, relay limits, cursor expiry and dedupe windows are deploy-time inputs. The operational settings registry, authorization, revisions and approvals belong to later owners. The type-only contract at @agentforge/contracts/settings/v1 supports scoped values, explicit null, unset, revision conflicts, proposals and rollback as a new revision. Never expose secrets or express isolation, audit, integrity or mandatory approval as switches. UI tokens, translations, derived metrics and permissions remain separate.
- The API uses the unprivileged app role. A request selects only among server-supplied memberships. Each selected tenant gets an explicit transaction scope and an ID predicate. Listing uses a bounded series of scoped reads. Revisit that cost when 3B adds membership queries. Root provisioning uses an explicit capability, a fresh UUIDv7 scope and a replay scope bound to the principal and operation. Only the migration runner takes the database owner role. The relay sees only outbox rows across tenants. RLS covers omitted filters, but the application must protect its transaction settings against injection.
- All writes are parameterized. Control schema migrations run from the gateway directory. Review forward fixes and locks per migrations/README.md. The local-only reset path is destructive, requires two explicit test guards and is excluded from normal verification. No production rollout or backup claim.
- Logging emits an allowlist and omits request objects, headers, URLs, query parameters, bodies and exception text. Only a syntactically valid UUID or ULID client hint is logged. Preserve the server-generated X-Request-Id for support. Incoming traceparent v00 is linked to a fresh internal trace. Untrusted tracestate is discarded. Operational events carry the new trace. Audit is append-only for the app role. An unanchored chain cannot defend against a database administrator or prove completeness. Events are not forensic evidence.
- Durable publication uses AF_EVENTS_V1 and af.<environment>.control.<tenant_id>.tenant.created.v1, where the environment token is dev, test or prod (conventions §4.3), mapped from the development, test and production stages; staging is not a configurable stage yet. Separate environments need separate clusters and credentials. Publication retries use jitter and a 300 s default cap. The tenth failure parks a row for review. A two-minute broker duplicate window supplements the transactional inbox. Consumers verify topic, envelope and authorized tenant before effects. Multiple relays can reorder aggregates. Check aggregate_sequence. No exactly-once or global ordering assumption. The local stream rejects new messages at its size bound. Keep an eye on disk, lag and dead letters. Authorized replay, a retention sweeper for expired records, external audit anchoring and the evidence bridge are outside this slice.
- API changes start in the gateway schema and scripts/contracts.mjs. Run `pnpm contracts:export` and `pnpm contracts:check` from root. Review both snapshot and diff. The compatibility check is conservative, including array changes. It cannot infer semantic changes. Event schemas are immutable after merge. Frontends import controlPlane from @agentforge/sdk-typescript and inject their own baseUrl and fetch transport. Never share customer and staff session state.

### Conventions decisions for review

Use /api/v1 only; the /v1 tenant alias was removed before the first merge. Use dotted wire codes and X-Request-Id per conventions §§3.6–7. Error type is about:blank. Keys are 16–128 visible ASCII characters, with a 24-hour default retry window. Retry only retryable failures using the same key with bounded backoff. The local fixed window defaults to 6,000 requests per minute shared by all loopback routes. A 429 returns Retry-After. Reference revisions are [idempotency-09](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/) and [rate limits-12](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/). The wire key is opaque and accepts bare UUIDs. Draft structured-field parsing and optional RateLimit headers are not claimed. OAuth scopes and caller-specific rate policy require 3B.

### Direct dependency notices

All workspace packages remain private. See the lockfile and repository license inventory for transitives.

| License | Pins |
| --- | --- |
| MIT | @nestjs/common, core and platform-fastify 12.7.4, fastify 5.12.10, pino 10.4.0, ajv 8.20.0, ajv-formats 3.0.1, pg and @types/pg 8.23.1, @types/node 22.20.7, fast-check 5.0.1, openapi-typescript 7.13.0, openapi-fetch 0.17.0 |
| Apache-2.0 | @nats-io/transport-node and jetstream 3.5.0, reflect-metadata 0.2.2, rxjs 7.8.2, typescript 5.9.3 |
| Unlicense | tweetnacl 1.0.3 via @nats-io/nkeys 2.1.0, owner-approved for unmodified private gateway use only |

The generator uses TypeScript 5.9 to satisfy its peer range. Other workspaces retain their TypeScript versions. PostgreSQL and pgAdmin use the PostgreSQL License and NATS Server uses Apache-2.0. Images remain development tools and are not redistributed.
