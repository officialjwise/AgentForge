# 3A: TypeScript API foundation, PostgreSQL, contracts and outbox

| Field | Value |
|---|---|
| ID | 3A |
| Title | TypeScript API foundation, PostgreSQL migrations, contracts, outbox |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 3 overview and exit gate](03-identity-control-plane.md) |
| Prerequisites | 0B merged (CI, root docs, contracts directory conventions). No dependency on Phase 1 or 2 code. |
| Estimated sessions | 2 to 3 (session 1: skeleton, errors, correlation, logging, health, compose; session 2: migrations, idempotency, outbox, relay; session 3 if needed: contracts, generated client, CI) |
| Environment class | Local macOS with Docker Compose services; hosted Linux CI for checks. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. It is excluded from AgentForge.
- No paid resources, cloud provisioning, public deployment or live services outside the Mac and CI.
- No real secrets. Local development passwords are generated into an ignored `.env`; `.env.example` holds placeholders only.
- No fabricated results. Record actual commands, exit codes and outputs.
- Do not install software (Docker engine, images, global tools) without Daniel's approval.

## 1. Objective and outcome

Build the control-plane foundation that every later API module uses. When 3A is done:

- `services/api-gateway` (package `@agentforge/api-gateway`) is a NestJS application on the Fastify adapter, TypeScript strict, starting locally against PostgreSQL and NATS JetStream from Docker Compose.
- PostgreSQL schema changes are explicit, reviewed SQL migrations with a documented forward-fix or rollback plan, applied by one migration runner chosen in an ADR.
- Errors are typed with a stable `code`, every response carries a correlation ID, logs are structured JSON with redaction, and list endpoints use cursor pagination.
- Side-effecting POST endpoints honour `Idempotency-Key`.
- A transactional outbox writes domain events in the same transaction as state changes; a relay publishes them to NATS JetStream with deduplication headers; consumers use an inbox table. Relay crash tests show no lost events (duplicates are possible and handled).
- `/healthz` (liveness) and `/readyz` (readiness: database reachable, migrations current, NATS connected) work and fail closed.
- The OpenAPI document is generated, committed as a versioned snapshot in `packages/contracts`, and a typed client is generated into `packages/sdk-typescript`; CI detects drift.
- A minimal `tenants` resource proves the patterns end to end behind an authentication seam that 3B replaces with OIDC.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P0B["0B Foundation: CI, docs, contracts conventions"] --> S1["3A.1 Skeleton, errors, correlation, logging, health"]
  S1 --> S2["3A.2 Compose services and migrations"]
  S2 --> S3["3A.3 Idempotency and tenants resource"]
  S3 --> S4["3A.4 Outbox, relay, inbox"]
  S4 --> S5["3A.5 OpenAPI snapshot, generated client, CI"]
  S5 --> P3B["3B Identity, authorization, evidence API"]
```

Inspect before starting and record what you find:

- `pnpm-workspace.yaml` currently lists `apps/*` and `packages/*`. Adding `services/*` is part of this slice; confirm no other workspace pattern exists.
- Root `package.json` scripts (`check`, `lint`, `typecheck`, `test`) and how they recurse; add new scripts without breaking the website.
- `.github/workflows/ci.yml` job structure, pinned action SHAs and token permissions.
- `docs/api/conventions.md` content (error envelope, field casing, ID format, pagination, versioning, event envelope). Implement it; do not silently diverge.
- `packages/contracts` layout created in 0B (if any) and existing JSON Schema conventions.
- `docs/adr/README.md` for the next free ADR number.
- Tool availability: `node --version`, `pnpm --version`, `docker version`, `docker compose version`. If Docker is unavailable, complete unit-level work, mark integration tests BLOCKED and ask Daniel about the engine decision.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) (sections 3, 4, 9, 12 in particular), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), the latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md), [Phase 3 overview](03-identity-control-plane.md), [docs/api/conventions.md](../docs/api/conventions.md), [docs/architecture/module-map.md](../docs/architecture/module-map.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [ADR-0003](../docs/adr/ADR-0003-monorepo-and-package-management.md), [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md), SRS sections for IDN, SEC and PRV in [SRS-AF-001](../docs/srs/SRS-AF-001.md), and [00-engineering-foundation.md](00-engineering-foundation.md).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Outbox correctness, transaction boundaries, migration design and RLS groundwork are foundational distributed-systems work that later phases inherit. |
| Lower-cost alternative | `sonnet` at `high` for session 3 (contracts, client generation, CI wiring), or `opusplan` (Opus plans, Sonnet executes). |
| Escalation triggers | Lost or duplicated-without-detection events in relay crash tests, transaction isolation anomalies, migration lock problems: stay on `opus` and raise effort to `xhigh`. |
| Start | `claude --model opus --effort high`, or `/model opus` and `/effort high` in session. |

`opus` requires Claude Code v2.1.280+. Confirm model availability in your own `/model` picker; plan entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if it has newer verified guidance.

## 5. Environment and tooling matrix

| Component | Environment | Verify at implementation time |
|---|---|---|
| Node.js, pnpm, TypeScript strict | Local macOS, CI | Node 22 LTS line, pnpm 10.28.0 (pinned) |
| NestJS core and `@nestjs/platform-fastify` | Local, CI | Current supported major; Fastify adapter compatibility with chosen validation and OpenAPI packages |
| OpenAPI generation | Local, CI | `@nestjs/swagger` Fastify support, or schema-first alternative per ADR |
| Typed client generation | Local, CI | Candidates: `openapi-typescript` with `openapi-fetch`, or `@hey-api/openapi-ts`; choose in ADR, record license |
| PostgreSQL | Docker Compose locally, CI service container | Currently supported major version; image pinned by digest (multi-arch, ARM64 for the Mac) |
| NATS with JetStream | Docker Compose, CI service container | Supported server release; `-js` enabled; image pinned by digest |
| DB driver and query layer | Local, CI | Candidates: `pg` with Kysely (typed SQL builder); avoid ORMs that hide migrations |
| Migration runner | Local, CI | Candidates: `node-pg-migrate`, Kysely migrator with plain SQL, or `dbmate`; must support plain reviewed SQL, locking and status |
| Logging | Local, CI | Fastify's `pino` logger with redaction paths |
| Linux lab | Not used | Not applicable |

Docker Compose resource budget on the 8 GiB Mac: PostgreSQL limited to 512 MiB, NATS to 256 MiB; total compose footprint for 3A under 1 GiB. Bind all ports to `127.0.0.1`. Do not run these services while the Linux lab VM or other heavy builds run unless measured memory pressure allows it.

## 6. Scope and explicit exclusions

In scope: application skeleton and module structure; configuration with validation; error model and filter; correlation and trace context; structured redacted logging; request limits; cursor pagination helper; idempotency store; migrations and runner; tenancy root table with row-level security scaffolding; minimal `tenants` resource; transactional outbox, relay, inbox; health and readiness; OpenAPI snapshot; generated TypeScript client; Docker Compose for PostgreSQL and NATS; CI job; documentation and ADRs.

Excluded: OIDC and any real authentication (3B), users, organizations, memberships, roles and authorization (3B), evidence API (3B), the identity provider container (3B), rate limiting implementation beyond documented defaults and a hook (record as known limitation if not done), Redis (add only with measured need and ADR), Temporal, gRPC services (Phase 4 introduces runtime gRPC), any UI, deployment manifests beyond local compose.

The 3A authentication seam is a test-only authenticator. It must refuse to start unless `NODE_ENV=test` and an explicit flag are both set, and it must never be bundled into a production build path. It is not a bypass; 3B replaces it.

## 7. Architecture and module boundaries

```mermaid
flowchart TD
  REQ["HTTP request"] --> HOOK["onRequest hook: correlation ID, trace context, request limits"]
  HOOK --> GUARD["AuthGuard (3A: test authenticator seam; 3B: OIDC)"]
  GUARD --> CTRL["Controller (validated DTO)"]
  CTRL --> SVC["Application service"]
  SVC --> TX["Transaction helper: SET LOCAL app.tenant_id"]
  TX --> REPO["Repository (Kysely)"]
  TX --> OBW["Outbox writer (same transaction)"]
  REPO --> PG[("PostgreSQL")]
  OBW --> PG
  RELAY["Outbox relay worker"] -->|"SELECT ... FOR UPDATE SKIP LOCKED"| PG
  RELAY -->|"publish with Nats-Msg-Id"| NATS[("JetStream stream AF_EVENTS_V1")]
  NATS --> CONS["Consumers with inbox table"]
  SVC -->|"error"| FILTER["Problem filter: stable code + correlation_id"]
```

Target file layout (create only what this slice needs):

```text
services/api-gateway/
  package.json                     # @agentforge/api-gateway, private
  tsconfig.json                    # extends root strict config
  src/main.ts                      # NestFactory with FastifyAdapter, body limit, graceful shutdown
  src/app.module.ts
  src/config/config.schema.ts      # validated env (fails fast on missing values)
  src/common/errors/error-codes.ts # imports registry from @agentforge/contracts
  src/common/errors/api-error.ts
  src/common/errors/problem.filter.ts
  src/common/correlation/correlation.hook.ts
  src/common/correlation/request-context.ts   # AsyncLocalStorage
  src/common/logging/logger.ts     # pino options, redaction paths
  src/common/pagination/cursor.ts
  src/common/idempotency/idempotency.service.ts
  src/common/auth/auth.guard.ts    # interface + test authenticator (3A)
  src/db/pool.ts
  src/db/transaction.ts            # withTenantTransaction(tenantId, fn)
  src/db/types.ts                  # generated or hand-written Kysely types
  src/outbox/outbox.writer.ts
  src/outbox/outbox.relay.ts
  src/outbox/inbox.ts
  src/messaging/nats.client.ts
  src/health/health.controller.ts
  src/modules/tenancy/tenants.controller.ts
  src/modules/tenancy/tenants.service.ts
  src/modules/tenancy/tenants.repository.ts
  migrations/0001_control_schema_foundation.sql
  migrations/0002_tenants_and_rls.sql
  migrations/0003_outbox_inbox_idempotency_audit.sql
  migrations/README.md             # conventions, forward-fix policy
  scripts/openapi-export.ts        # writes snapshot to packages/contracts
  test/unit/...
  test/integration/...             # real PostgreSQL and NATS
packages/contracts/
  openapi/control-plane.v1.json    # generated, committed, reviewed
  errors/error-codes.v1.json       # stable registry
  events/envelope.v1.schema.json
  events/tenant.created.v1.schema.json
packages/sdk-typescript/
  package.json                     # @agentforge/sdk-typescript
  src/generated/                   # generated client, do not edit by hand
infrastructure/docker/compose.dev.yaml
.env.example                       # placeholders only
```

Boundaries: controllers do not touch the database; repositories do not publish messages; only the outbox writer creates events and only inside a transaction; the relay is a separate process entry point (`node dist/outbox/relay.main.js`) that can run in the same container locally. Import rules (ESLint `no-restricted-imports` or equivalent) prevent `modules/*` from importing each other's internals.

## 8. Requirements

Map each item to concrete SRS IDs (FR-IDN-*, NFR-IDN-*, FR-SEC-*, FR-PRV-*) and record them in [docs/traceability/matrix.md](../docs/traceability/matrix.md). Add missing IDs to the SRS in the same PR.

Functional:

| Local ID | Requirement |
|---|---|
| 3A-F01 | All routes are under `/v1`. Unknown routes return `RESOURCE_NOT_FOUND` with correlation ID. |
| 3A-F02 | Request bodies are validated strictly: unknown properties rejected, types enforced, string lengths bounded. Violations return `VALIDATION_FAILED` with JSON pointers. |
| 3A-F03 | Every response includes the correlation ID header defined in conventions (for example `X-Correlation-Id`). An incoming value is accepted only if it matches the allowed format (UUID or ULID, at most 128 characters); otherwise a new one is generated. W3C `traceparent` is parsed and propagated. Neither is used for authorization. |
| 3A-F04 | Errors use the envelope in `docs/api/conventions.md`; default: RFC 9457 problem details with `type` (`about:blank` until an error-type URI base is approved), `title`, `status`, stable `code`, `correlation_id`, optional `errors[]`. Clients branch on `code` only. |
| 3A-F05 | Collections use opaque cursor pagination (`limit` default 25, maximum 100; `next_cursor` null at end). Cursors are signed or encoded so they cannot be used to change tenant scope. |
| 3A-F06 | POST endpoints with side effects accept `Idempotency-Key` (1 to 128 visible characters). Same key and same request hash returns the stored response; same key with a different hash returns `IDEMPOTENCY_KEY_REUSED` (422); a concurrent in-flight duplicate returns `IDEMPOTENCY_IN_PROGRESS` (409). Keys expire after 24 hours (configurable). |
| 3A-F07 | `GET /healthz` returns 200 when the process is alive, with no dependency checks. `GET /readyz` returns 200 only when PostgreSQL answers, the latest migration is applied and NATS JetStream is connected; otherwise 503 `NOT_READY` with per-dependency status, no secrets. |
| 3A-F08 | `tenants` resource: `POST /v1/tenants`, `GET /v1/tenants/{tenant_id}`, `GET /v1/tenants`. Creation writes `tenant.created.v1` to the outbox in the same transaction. |
| 3A-F09 | Outbox relay publishes unpublished events in `available_at` order, sets the JetStream message ID header to the event ID, marks rows published only after a positive publish acknowledgement, retries with backoff, and dead-letters after 10 failed attempts (configurable). |
| 3A-F10 | Consumers record processed event IDs in `inbox_processed` within the same transaction as their effects and skip duplicates. |
| 3A-F11 | Append-only `audit_events` table with per-tenant hash chain (`prev_hash`, `entry_hash`) records administrative actions with actor, action, target, correlation ID and timestamp. The application database role has no UPDATE or DELETE privilege on it. |
| 3A-F12 | Configuration is validated at startup; missing or malformed required values stop the process with a clear message that never prints secret values. |
| 3A-F13 | Graceful shutdown: stop accepting requests, finish in-flight requests within 10 seconds, stop the relay after its current batch, close pools. |

Nonfunctional (targets to measure and record; never report them as met without measurement):

| Local ID | Target and verification |
|---|---|
| 3A-N01 | `GET /healthz` p95 under 20 ms and `GET /v1/tenants/{id}` p95 under 50 ms on the Mac with local PostgreSQL, 1,000 sequential requests after warm-up. Record p50/p95/p99, hardware and method. |
| 3A-N02 | Default body limit 1 MiB; larger bodies return `PAYLOAD_TOO_LARGE` (413). Test proves it. |
| 3A-N03 | Outbox publish lag p95 under 2 seconds at 100 events per second locally with a 250 ms poll interval. Record measured values. |
| 3A-N04 | Relay crash test: kill the relay process with SIGKILL during publishing 1,000 events, restart, verify all 1,000 event IDs are present in the stream (duplicates allowed, detected by message ID or inbox). |
| 3A-N05 | Migrations apply from an empty database in under 10 seconds locally; `migrate status` reports clean; every migration has a header comment with purpose, lock impact and forward-fix or rollback plan. |
| 3A-N06 | API process idle RSS under 250 MiB on the Mac (measured with `ps`); compose services stay within their memory limits during tests. |
| 3A-N07 | Redaction: a test sends requests with `Authorization`, `Cookie`, `Set-Cookie`, and body fields named `password`, `secret`, `token`, `client_secret`; captured log output contains none of the values. |
| 3A-N08 | Startup to ready under 10 seconds locally with services already running. |
| 3A-N09 | Unit coverage for `common/errors`, `common/correlation`, `common/idempotency`, `outbox`: report actual numbers; target at least 85 percent line coverage for these modules, and list uncovered branches. |

## 9. Contracts, domain model, serialization and versioning

Database (illustrative; finalize in migrations and review):

```sql
-- 0002: tenancy root with row-level security scaffolding
CREATE SCHEMA IF NOT EXISTS control;
CREATE TABLE control.tenants (
  id uuid PRIMARY KEY,                       -- UUIDv7 generated by the application
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  status text NOT NULL CHECK (status IN ('active','suspended','pending_deletion')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- tenant-scoped tables carry tenant_id and a policy such as:
-- ALTER TABLE control.x ENABLE ROW LEVEL SECURITY; ALTER TABLE control.x FORCE ROW LEVEL SECURITY;
-- CREATE POLICY tenant_isolation ON control.x
--   USING (tenant_id = current_setting('app.tenant_id')::uuid)
--   WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- 0003: outbox, inbox, idempotency, audit
CREATE TABLE control.outbox_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES control.tenants(id),
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  aggregate_version bigint NOT NULL,
  event_type text NOT NULL,                  -- for example tenant.created
  schema_version int NOT NULL,
  payload jsonb NOT NULL,
  headers jsonb NOT NULL,                    -- correlation_id, causation_id, traceparent
  occurred_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error_code text,
  dead_lettered_at timestamptz
);
CREATE INDEX outbox_pending ON control.outbox_events (available_at)
  WHERE published_at IS NULL AND dead_lettered_at IS NULL;
CREATE TABLE control.inbox_processed (
  consumer text NOT NULL, event_id uuid NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
CREATE TABLE control.idempotency_keys (
  scope_key text NOT NULL,                   -- tenant and principal derived server-side
  idem_key text NOT NULL,
  method text NOT NULL, route text NOT NULL,
  request_hash bytea NOT NULL,               -- SHA-256 of canonical request
  state text NOT NULL CHECK (state IN ('in_progress','completed')),
  response_status int, response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope_key, idem_key)
);
CREATE TABLE control.audit_events (
  id uuid PRIMARY KEY, tenant_id uuid REFERENCES control.tenants(id),
  seq bigint NOT NULL, actor_type text NOT NULL, actor_id text NOT NULL,
  action text NOT NULL, target_type text NOT NULL, target_id text,
  correlation_id text NOT NULL, details jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  prev_hash bytea, entry_hash bytea NOT NULL,
  UNIQUE (tenant_id, seq)
);
```

Database roles: a migration owner role (used only by the runner) and a separate application role that is not the table owner, so `FORCE ROW LEVEL SECURITY` applies. The application role has `SELECT, INSERT` on `audit_events` and no `UPDATE`/`DELETE`. Development credentials come from the ignored `.env`.

Tenant transaction helper: every tenant-scoped operation runs inside `withTenantTransaction(tenantId, fn)`, which opens a transaction and executes `SELECT set_config('app.tenant_id', $1, true)` (transaction-local). Platform-level operations that legitimately span tenants (relay, tenant creation) use an explicit, separately reviewed code path and are listed in the module map.

Event envelope (JSON Schema `events/envelope.v1.schema.json`; field names follow conventions):

```json
{
  "event_id": "uuid",
  "event_type": "tenant.created",
  "schema_version": 1,
  "tenant_id": "uuid",
  "occurred_at": "RFC 3339 UTC",
  "producer": "api-gateway",
  "correlation_id": "string",
  "causation_id": "string or null",
  "traceparent": "W3C trace context or null",
  "aggregate": { "type": "tenant", "id": "uuid", "version": 1 },
  "payload": {}
}
```

NATS: stream `AF_EVENTS_V1` with subjects `af.v1.t.<tenant_id>.<aggregate_type>.<event_type>`; consumers verify that the envelope `tenant_id` equals the subject tenant and drop mismatches with a security log entry. JetStream duplicate window configured (for example 2 minutes) and documented as a mitigation, not exactly-once delivery. Domain events are operational records, not forensic evidence.

Versioning rules: OpenAPI snapshot `packages/contracts/openapi/control-plane.v1.json` is regenerated by `pnpm contracts:export` and committed. CI fails if the regenerated snapshot differs (drift) and if a breaking change is detected against `main` (candidate tool: `oasdiff`, verify license and availability; otherwise a scripted comparison for removed paths, removed fields, narrowed types). Event schemas are immutable once merged; changes create `*.v2.schema.json`. Error codes are append-only in `errors/error-codes.v1.json`.

Initial error code registry: `VALIDATION_FAILED`, `AUTHENTICATION_REQUIRED`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `PERMISSION_DENIED`, `RESOURCE_NOT_FOUND`, `CONFLICT`, `PRECONDITION_FAILED`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `DEPENDENCY_UNAVAILABLE`, `NOT_READY`, `INTERNAL_ERROR`. 3B appends identity and authorization codes.

## 10. Security, privacy and trust boundaries

Trust boundaries: client to API (untrusted input), API to PostgreSQL (application role, RLS), API and relay to NATS (credentials per component, subject permissions), local developer to compose services (loopback only).

| STRIDE | Threat in this slice | Control and verifying test |
|---|---|---|
| Spoofing | Test authenticator enabled outside tests | Startup guard test: process exits non-zero when flag set without `NODE_ENV=test`; production build excludes it |
| Tampering | Tenant switched via body, header or cursor | Tenant from principal only; cursor integrity check; RLS test with mismatched `app.tenant_id` returns zero rows and rejects inserts |
| Tampering | Audit rows edited | Application role lacks UPDATE/DELETE (test expects permission error); hash chain verification test detects a modified row inserted by the owner role |
| Repudiation | Missing correlation in logs | Test asserts every request log line contains the correlation ID |
| Information disclosure | Secrets in logs or error details | Redaction test (3A-N07); `INTERNAL_ERROR` responses contain no stack traces or SQL |
| Information disclosure | Readiness leaks connection strings | Test asserts readiness body contains only component names and states |
| Denial of service | Large bodies, deep JSON, unbounded pages | Body limit, maximum page size, validation depth limits; tests |
| Elevation | SQL injection | Parameterized queries only (Kysely or `pg` parameters); lint rule or review check against string-built SQL |

Privacy: store only identifiers and minimal metadata; no personal data in 3A beyond tenant display names. Logs carry IDs, not names or emails.

## 11. Evidence, audit and forensic impacts

- The audit log is tamper-evident (hash chain), not proof against a database superuser; state this limitation in the threat model. Phase 2B can later receive audit entries as signed control-plane evidence through an outbox consumer; 3A defines the event type `audit.recorded.v1` but does not forward until 3B/2B contracts align.
- Correlation ID and `traceparent` are copied into outbox headers so later evidence correlation can link API actions to runtime and Git activity.
- No evidence is created or modified in 3A.

## 12. Ordered implementation steps

1. Inspect repository, tooling and conventions (section 2). Write a short plan in the session and in `docs/planning/current.md`.
2. Write ADRs (next free numbers) for: control-plane API stack (NestJS with Fastify, validation approach, OpenAPI generation), migration runner and query layer, typed client generator. Status Proposed until reviewed; record licenses.
3. Add `services/*` to `pnpm-workspace.yaml`; scaffold `services/api-gateway` with strict tsconfig, lint and test scripts (Vitest is already used in the repo; confirm it works with NestJS decorators, otherwise record the choice in the ADR).
4. Implement config validation, request context (AsyncLocalStorage), correlation hook, pino logger with redaction paths, problem filter, error registry import, body limits, graceful shutdown. Unit tests first.
5. Create `infrastructure/docker/compose.dev.yaml` with PostgreSQL and NATS (JetStream), healthchecks, memory limits, loopback port bindings, named volumes; `.env.example` with placeholders and a documented command to generate local passwords into `.env` (ignored).
6. Implement migrations 0001 to 0003, roles, RLS scaffolding, and the runner scripts `db:migrate`, `db:status`, `db:reset` (local only; refuses non-local hosts).
7. Implement transaction helper, idempotency service, cursor pagination, tenants resource and test authenticator seam.
8. Implement outbox writer, relay process, NATS client, inbox helper, dead-letter handling and metrics counters (published, retried, dead-lettered, lag).
9. Implement `/healthz` and `/readyz`.
10. Export OpenAPI snapshot, generate `@agentforge/sdk-typescript`, add `contracts:export` and `contracts:check` root scripts.
11. Write integration tests against real containers, the relay crash test and the measurement scripts for 3A-N01, N03, N06.
12. Add the CI job, update docs and traceability, run `pnpm check` and the integration suite, open the PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Unknown errors map to `INTERNAL_ERROR` (500) with correlation ID; details only in redacted logs.
- Database serialization or deadlock errors inside idempotent internal operations retry up to 3 times with jittered backoff; client-visible side effects are protected by `Idempotency-Key`.
- Idempotency flow: insert key row as `in_progress` in its own transaction; execute; store response and set `completed` in the business transaction; on crash, an `in_progress` row older than 60 seconds may be reclaimed only if the business transaction did not commit (verified by checking the aggregate), otherwise the stored outcome is reconstructed. Document the chosen approach and test it.
- Relay concurrency: multiple relay instances are safe through `FOR UPDATE SKIP LOCKED`; per-aggregate ordering is not guaranteed across instances, so consumers use `aggregate.version` to detect out-of-order events.
- Backoff: `available_at = now() + min(2^attempts seconds, 300 seconds)` with jitter; dead-letter after 10 attempts, emit a metric and a structured error log with `last_error_code`.
- NATS unavailable: API writes continue (events queue in outbox); readiness reports degraded NATS as not ready so orchestrators stop routing new traffic; document this trade-off in the ADR.
- PostgreSQL unavailable: readiness 503; requests fail with `DEPENDENCY_UNAVAILABLE`.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Error mapping, problem envelope shape, correlation acceptance/rejection, traceparent parsing, cursor encode/decode/tamper, idempotency state transitions, config validation, redaction, hash chain computation | Local, no containers |
| Integration | Migrations from empty, RLS isolation (two synthetic tenants), audit privilege denial, idempotency replay and conflict, tenants CRUD, outbox write in same transaction (rollback leaves no event), relay publish and ack, inbox dedupe, readiness transitions when containers are stopped | Local Docker Compose and CI service containers |
| Failure | Relay SIGKILL test (3A-N04), NATS stop/start during publish, PostgreSQL restart | Local Docker Compose |
| Contract | OpenAPI snapshot drift, breaking-change check, event payload validation against JSON Schemas, generated client compiles and calls tenants endpoints in an integration test | Local and CI |
| Security | Test authenticator startup guard, oversize body, unknown fields, SQL injection strings in inputs, cursor tenant tampering | Local and CI |
| Property | Cursor round trip and idempotency hash canonicalization with a property-based library (candidate: `fast-check`, MIT; verify) | Local |

Fixtures: synthetic tenants `tenant-alpha` and `tenant-beta` with generated UUIDs; no real names or emails.

## 15. Reproducible commands (placeholders until scripts exist; confirm names in `package.json`)

```bash
pnpm install --frozen-lockfile
cp .env.example .env    # then generate local-only passwords as documented in DEVELOPMENT.md
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml ps
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway db:status
pnpm --filter @agentforge/api-gateway test
pnpm --filter @agentforge/api-gateway test:integration
pnpm --filter @agentforge/api-gateway test:relay-crash
pnpm --filter @agentforge/api-gateway dev            # API on 127.0.0.1, port per config
curl -sS -i http://127.0.0.1:<port>/healthz
curl -sS -i http://127.0.0.1:<port>/readyz
pnpm contracts:export && pnpm contracts:check
pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml down -v   # cleanup
```

## 16. CI, documentation and traceability updates (same PR)

- `.github/workflows/ci.yml`: add a `control-plane` job with least-privilege `permissions`, pinned action SHAs, PostgreSQL and NATS service containers pinned by digest, steps for install, lint, typecheck, unit, migrations from empty, integration, contract drift, and the existing secret scan. Do not weaken existing website jobs.
- Docs: `docs/api/conventions.md` (only refinements discovered during implementation, with decision record), `docs/architecture/module-map.md` (api-gateway modules, ownership, import rules), `docs/security/threat-model.md` (3A rows), `DEVELOPMENT.md` (compose services, memory budget, cleanup), `docs/operations/environment-matrix.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, `docs/planning/current.md`, ADRs and `docs/adr/README.md`.

## 17. Acceptance criteria and definition of done

- [ ] 3A-F01 to 3A-F13 implemented with passing tests; outputs recorded.
- [ ] 3A-N01 to 3A-N09 measured and recorded with method and hardware; any missed target listed as a known limitation, not hidden.
- [ ] Relay crash test passes: all event IDs present after restart.
- [ ] RLS test proves tenant isolation at the database layer with the non-owner application role.
- [ ] OpenAPI snapshot and generated client committed; `contracts:check` passes in CI.
- [ ] Test authenticator cannot start outside test configuration (test proves it).
- [ ] Compose services bound to loopback with memory limits; cleanup command documented and tested.
- [ ] ADRs written; docs, traceability, changelog and status updated; no secrets committed (secret scan passes).
- [ ] CI green on the PR head SHA; PR merged under the delivery policy or blocker reported.

## 18. Review, rollback and known limitations

- Review focus: transaction boundaries around outbox writes, RLS policies and role ownership, idempotency races, redaction completeness, migration lock impact.
- Rollback: revert PR; migrations 0001 to 0003 are additive on an empty schema; for local environments `db:reset` recreates the database. No production data exists.
- Known limitations to record: no real authentication until 3B; rate limiting only documented; single-region local setup; outbox ordering is per relay batch, not global; audit hash chain is tamper-evident only against the application role, not a database superuser.

## 19. Owner decisions to surface

Docker engine choice on the Mac (Docker Desktop licensing terms versus an alternative engine) is to be decided (owner); do not install anything without approval. Package scope and private registry for generated clients remain to be decided (owner); keep packages `private: true`.

## 20. Git delivery

Branch `feat/control-plane-api-foundation` from current `main`. Use [.github/pull_request_template.md](../.github/pull_request_template.md) with requirement IDs, commands and results by environment. Delivery policy: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify merged state and record the merge SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks. If blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 3A boundary.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<YYYY-MM-DD>-phase-3a-api-foundation.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include: files changed, ADRs and decisions, requirement IDs implemented, every command with exit code and environment, measured NFR values, failures and blocked items, security and evidence impacts, PR URL, merge SHA, and the next prompt ([3B](03b-identity-authorization-evidence-api.md)) with recommended model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/03-identity-control-plane.md and prompts/03a-api-foundation-persistence.md completely. Execute only 3A (NestJS/Fastify API foundation, PostgreSQL migrations, typed errors, correlation IDs, outbox, health, OpenAPI contracts and generated client) using local Docker Compose services, validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 3A boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
