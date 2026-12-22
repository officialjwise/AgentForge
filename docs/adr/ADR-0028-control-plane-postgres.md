# ADR-0028: Control plane PostgreSQL access, migrations, tenant isolation and transactional delivery

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) within the documented Phase 3A scope. Delivery is at least once, with idempotent processing |
| Approval basis | Daniel's written approval, 2026-12-22, given after his review of the isolated validation at `fffa330` and ahead of the update of pull request #18. The entry in [decisions.md](../planning/decisions.md) follows with the coordination records |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3A Claude Code sessions |
| Finalize in | Phase 3A, before the first merge of the control plane |
| Related | [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) (a restricted administration database role); [ADR-0027](ADR-0027-control-plane-http.md); [API conventions](../api/conventions.md) sections 3.9, 4.5 to 4.7 and 7; [migrations README](../../services/api-gateway/migrations/README.md); [Phase 3A acceptance evidence](../evidence/phase-3a/acceptance.md); [prompt 03a](../../prompts/03a-api-foundation-persistence.md) |

## Context

The control plane is the first component to store tenant data. CLAUDE.md section 12 asks for:

- explicit, reviewed migrations with constraints;
- tenant isolation;
- transactional outbox and inbox delivery;
- idempotent side effects.

It also forbids claiming exactly-once delivery. Later phases (3B identity, 3C administration, 2B evidence, 9C admission) add tables to the same database. The access layer and the isolation pattern chosen here are the ones they extend.

Forces:

- An isolation mistake in one query must not expose another tenant.
- A crash between committing a change and storing its response must not lead to the change being applied twice on retry.
- Concurrent requests with the same idempotency key must not both execute.
- Migration history must be verifiable: an edited or missing migration has to be detected, not silently applied.

## Decision

1. **Access layer.** pg 8.23.1 with parameterized SQL and hand-written row types. No ORM, and no implicit schema synchronization.
2. **Migrations.**
   - Migrations are plain numbered, immutable SQL files. Each file states its lock impact, purpose and forward fix.
   - The runner records a checksum per file and serializes itself with `pg_advisory_xact_lock`.
   - Status and readiness reject unknown, missing or changed history.
   - Fixes are forward migrations. A deployed digest is never rewritten.
   - Reset is local only: it requires `NODE_ENV=test` and an explicit confirmation value, and nothing runs it automatically.
3. **Three roles.**
   - `af_owner` owns the schema and runs migrations.
   - `af_app` serves requests.
   - `af_relay` publishes the outbox. It may read outbox rows and update only the delivery columns: `available_at`, `published_at`, `attempts`, `last_error_code` and `dead_lettered_at`.

   Each role has its own credentials.
4. **Row-level security.** Tenant tables use `ENABLE` and `FORCE ROW LEVEL SECURITY`, with policies on `control.scope()`. The scope is bound inside each transaction (transaction-scoped settings), so a pooled connection carries no scope between requests.
5. **Tenant creation.** Creating a tenant is a platform operation. The server generates the tenant ID, and the caller cannot choose it.
6. **Idempotency.**
   - `pg_try_advisory_xact_lock` on the key's scope detects a concurrent duplicate immediately (409 `idempotency.in_progress`).
   - The stored response is written in the same transaction as the aggregate, the outbox row and the audit record. A crash therefore leaves either all of them or none.
   - No lease or reclamation is needed, so a slow request's claim cannot be stolen.
7. **Outbox, relay and inbox.**
   - Events are written to `control.outbox_events` in the same transaction as the change.
   - The relay publishes them to JetStream with the message ID as `Nats-Msg-Id`, inside the stream's duplicate window. Retries are bounded, and a row that exhausts them is dead-lettered.
   - Consumers record each processed message in `control.inbox_processed` in the same transaction as their effect.
   - Delivery is at least once with deduplication. Exactly-once is not claimed.
8. **Audit.** `control.audit_events` is an append-only, per-tenant hash chain. Appends to one tenant's chain are serialized with a transaction advisory lock. The chain is not yet anchored outside the database; that is later work (CLAUDE.md section 9A, residual risk R-18).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| An ORM with migrations generated from models (Prisma, TypeORM) | Generated SQL is reviewed indirectly, and synchronization can change a live schema. Row-level security and advisory locks would still need raw SQL |
| A query builder (Kysely, Knex) | Typed queries at the cost of another dependency. The SQL surface in Phase 3A is small enough to review directly. Can be adopted later without changing the schema |
| Tenant filtering in application code only | One missed `WHERE` clause exposes another tenant. Forced row-level security is the second line of defence |
| A schema or database per tenant | Migrations and connections scale with the number of tenants. Not justified before measured need |
| An idempotency lease row with expiry and reclamation | A stale lease must be reclaimed, and a slow live request can lose its claim. The transaction lock avoids both |
| Publish to the broker inside the request | A broker failure after commit loses the event, and a failure before commit publishes an event for a change that never happened |

## Consequences

### Positive

- Isolation is enforced twice, in the query and in the database policy. The cross-tenant tests in the acceptance evidence exercise both.
- A crash at any point leaves a state that a retry resolves without duplicating an effect. In the tests, one relay kill during 1,000 publications lost and duplicated nothing, and a kill between the broker's acknowledgement and the database commit led to a second publication but one committed effect ([evidence](../evidence/phase-3a/isolated-validation-2026-12-22.md)).
- Migration drift is visible before the service reports itself ready.
- Every later phase extends one pattern rather than inventing its own.

### Negative and risks

- Row types and the migration runner are ours to maintain and test.
- `af_relay` reads outbox rows of every tenant. It is a platform-scoped identity limited to the delivery columns, and is kept that way.
- Advisory-lock keys are hashes of a scope string, so a collision between two different scopes would serialize them unnecessarily, or report a false 409 for an idempotency key. The chance is small and the effect is unavailability, not a wrong result.
- The audit chain detects alteration only after it is anchored. Until then a privileged database user could rewrite it undetected.
- `ALTER` statements on large live tables need lock and timeout review before any non-local environment.

## Follow-ups

- Phase 3B: identity tables under the same row-level security pattern. Session and token state are covered by the same negative tests.
- Phase 3C: the administration database role with no privilege on tenant content (ADR-0016), and its negative tests.
- Before any shared environment: restore testing, migration lock review and the external anchor for the audit chain.

## Owner decisions pending

None.

## References

- PostgreSQL row security policies: https://www.postgresql.org/docs/17/ddl-rowsecurity.html
- PostgreSQL advisory locks: https://www.postgresql.org/docs/17/explicit-locking.html#ADVISORY-LOCKS
- NATS JetStream message deduplication: https://docs.nats.io/using-nats/developer/develop_jetstream/model_deep_dive#message-deduplication
