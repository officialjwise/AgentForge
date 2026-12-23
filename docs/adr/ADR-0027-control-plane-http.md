# ADR-0027: Control plane HTTP boundary, conventions and event subjects

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) within the documented Phase 3A scope. OD-03, the documentation origin, stays open. The event subject layout (decision 7) keeps its review point; Phase 3B measured it and proposes to keep the layout ([evidence](../evidence/phase-3b/README.md)) |
| Approval basis | Daniel's written approval, 2026-12-22, given after his review of the isolated validation at `fffa330` and ahead of the update of pull request #18. The entry in [decisions.md](../planning/decisions.md) follows with the coordination records |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3A Claude Code sessions |
| Finalize in | Phase 3A, before the first merge of the control plane. The event subject layout (decision 7) is revisited before Phase 3B adds a second event type or a consumer filters per tenant |
| Related | [ADR-0003](ADR-0003-monorepo-and-package-management.md) (Node.js line for services); [ADR-0006](ADR-0006-polyglot-stack.md) (NestJS with Fastify); [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) (two entry points); [ADR-0028](ADR-0028-control-plane-postgres.md); [ADR-0029](ADR-0029-typescript-client.md); [API conventions](../api/conventions.md) sections 3, 4.3, 5 and 10; [Phase 3A API notes](../api/phase-3a.md); [prompt 03a](../../prompts/03a-api-foundation-persistence.md) |

## Context

Phase 3A builds the first network service, the control-plane gateway. Its HTTP choices become the template for the evidence API (2B), identity (3B), platform administration (3C) and every later service. ADR-0006 named NestJS with the Fastify adapter, and left both a spike and the choice of Node.js line to Phase 3A. The API conventions fix most wire rules but leave five points open to Phase 3A (conventions section 10):

- field casing;
- the ID library;
- idempotency retention and body size;
- tenant IDs in event subjects;
- the pinned IETF draft revisions.

Forces:

- The service handles tenant data, so unknown input must fail rather than pass through.
- The schema is a reviewed contract: clients, drift checks and the SDK depend on it.
- Logs must never carry tokens, bodies or other tenants' data.
- The broker can fail independently of the database. Writes must not be lost or duplicated when it does.
- A route alias doubles every contract, test and idempotency scope, so each alias needs a reason.

## Decision

1. **Runtime and framework.** Node.js 22 LTS (pinned in [`.nvmrc`](../../.nvmrc)) with NestJS 12.7.4 and the Fastify 5.12.10 adapter. `tsc` compiles the decorators, and `node:test` runs the tests against the compiled output.

2. **Schema-first validation.** The OpenAPI 3.1 document is written by hand. Ajv 8.20.0 compiles it in JSON Schema 2020-12 strict mode, and unknown properties are rejected. DTOs are not derived from reflection. The document is exported to `packages/contracts/openapi/control-plane.v1.json`, and a drift check compares the export with the reviewed source.

3. **Paths.**
   - Tenant operations are served only under `/api/v1` (conventions section 3.1): `GET /api/v1/tenants`, `POST /api/v1/tenants` and `GET /api/v1/tenants/{tenant_id}`. Nothing is served under `/v1`.
   - Health endpoints are unversioned: `/livez` and `/readyz` (conventions section 3.14).
   - `/healthz` is a liveness alias for orchestrators that probe that name. It takes no key, no authentication and no dependency check.

4. **Errors.** Errors are Problem Details (RFC 9457). The `code` member is the client contract and takes dotted values from the registry in `packages/contracts` (conventions section 3.6).
   - `type` is `about:blank` and `title` is the HTTP status phrase, which RFC 9457 section 4.2.1 allows when the type adds no meaning beyond the status.
   - Problem type URIs wait for the owner to choose the documentation origin (OD-03); no domain is invented.

5. **Correlation, IDs and idempotency.**
   - The server generates `X-Request-Id` and uses it as `correlation_id`. A client-supplied hint is logged only if it is a syntactically valid UUID or ULID.
   - IDs are TypeID-style prefixed UUIDv7 values such as `tnt_` (conventions section 5). JSON fields are `snake_case`.
   - `Idempotency-Key` takes 16 to 128 visible ASCII characters and is scoped by tenant, principal and route.
   - The default retry window is 24 hours and the default request-body cap is 1 MiB. Both are deploy-time inputs.
   - The reference revisions are draft-ietf-httpapi-idempotency-key-header-09 and draft-ietf-httpapi-ratelimit-headers-12. Structured-field parsing and the optional RateLimit headers are not claimed.

6. **Logging.** Pino 10.4.0 with an allowlist. Request objects, headers, URLs, query parameters, bodies and exception text are never serialized.

7. **Event subjects.** Subjects take the form `af.<env>.control.<tenant_id>.tenant.created.v1`.
   - `<env>` is `dev`, `test` or `prod` (conventions section 4.3), mapped from the `development`, `test` and `production` stages. `staging` is not yet a configurable stage, and an unknown stage throws.
   - The tenant token sits between the domain and the event type, so a broker permission or consumer filter can select one tenant.
   - Subject cardinality has not been measured, although the convention asked for a measurement first. This layout is therefore chosen for the single Phase 3A event type, and it is revisited at the trigger in the "Finalize in" row.
   - Consumers re-check `tenant_id` against their own scope in every case.

8. **Broker outage.** Readiness closes when NATS or PostgreSQL is unreachable.
   - While NATS is down, writes still commit to PostgreSQL together with their outbox rows, and the relay delivers those rows after recovery.
   - Before allowing sustained writes during an outage, operators must watch relay lag and outbox storage.

9. **Authentication seam.** Phase 3A ships an abstract `Authenticator`. Synthetic test authentication stays out of the production build, which the import-boundary check enforces. Phase 3B supplies the OIDC implementation.

10. **One entry point for now.** Phase 3A has only the customer entry point; the administration entry point of ADR-0016 belongs to Phase 3C. Nothing in Phase 3A shares a process identity, database role or token audience with it.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Reflection-derived DTOs (class-validator, `@nestjs/swagger`) | The schema is generated from code and is hard to review. Rejecting unknown properties depends on per-class options that are easy to forget |
| Express adapter | ADR-0006 names Fastify. Fastify's schema hooks and lower overhead fit schema-first validation |
| Keep the `/v1` alias next to `/api/v1` | It doubles the contract, the SDK and the tests, and idempotency would stay safe only through a hand-written fixed scope string. It was removed before the first merge, so no client depends on it |
| A per-code problem `type` URI on a placeholder domain | It would publish a URI that resolves nowhere, and the URI would have to change once OD-03 is decided |
| Subjects without a tenant token | Per-tenant filters and quotas would need payload inspection. This remains the fallback if measurement shows a cost |
| Full stage names in subjects (`af.development…`) | It contradicts conventions section 4.3, and was replaced before the first merge |
| Fail writes while the broker is down | Every write's availability would depend on the broker. The outbox exists to decouple them |

## Consequences

### Positive

- Every later service inherits strict validation, the error registry, correlation and the logging allowlist.
- The OpenAPI file is the reviewed contract, and CI detects drift.
- One path per operation gives one idempotency scope, one SDK operation and one set of tests.
- A broker outage neither loses nor duplicates a committed write (outbox and relay, ADR-0028).

### Negative and risks

- Node.js 22 reaches end of life on 2027-04-30, according to the Node.js release schedule. The services must move to 24 or 26 before then. The repository's engines range already allows both.
- The OpenAPI document is maintained by hand, so the schema and the handlers can disagree. Contract tests cover the routes that exist; each new route needs its own.
- The tenant token makes the subject count grow with tenants times event types, and this has not been measured.
- Unless operators act, sustained writes during a broker outage grow the outbox without bound. Alerting is Phase 10 work.
- Until OD-03 is decided, `about:blank` gives clients no per-error documentation link.

## Follow-ups

- Phase 3B: an OIDC `Authenticator`, OAuth scopes in the OpenAPI `security` blocks and caller-specific rate policy.
- Phase 3C: an administration entry point with its own process, database role and audience (ADR-0016).
- Before Phase 3B's second event type: measure subject cardinality, then confirm or replace decision 7.
- Before 2027-04-30: move the services to a supported Node.js line.
- Phase 10: alerts on relay lag and outbox size.

## Owner decisions pending

- OD-03: the documentation origin for problem `type` URIs.

## References

- RFC 9457, Problem Details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457
- draft-ietf-httpapi-idempotency-key-header-09: https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/
- draft-ietf-httpapi-ratelimit-headers-12: https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/
- Node.js release schedule: https://github.com/nodejs/release#release-schedule
