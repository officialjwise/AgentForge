# ADR-0043: One registry for the operations of the API

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review |
| Related | [ADR-0027](ADR-0027-control-plane-http.md) (HTTP conventions); [ADR-0029](ADR-0029-typescript-client.md) (generated client); [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md); [API conventions](../api/conventions.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-001, NFR-IDN-001, NFR-IDN-002 |

## Context

Phase 3A had six operations. Phase 3B brings the API to 100, and Phase 3C adds 5 for customers, 74 for staff and 5 for support access. Each one needs a route, input checks, an authorization rule, a published schema, documented errors, a client method, tests for foreign tenants and an entry in the Postman collection. Kept in separate places, these drift apart, and the place that is forgotten is a security hole: a route without a check, or an operation nobody tests across tenants.

## Decision

1. **One description per operation.** Each module lists its operations in `operations.ts`: method, path, who may call it, the action in the permission matrix, input and output schemas, status, errors and flags such as `idempotent`, `revision` or `exclusive`. A handler is bound to one with `@Op(operation)`.

2. **Everything else is derived from it.**

   | Derived | How |
   |---|---|
   | Routes and request checks | One pipeline: caller, limits, CSRF, input, idempotency, then the handler |
   | Authorization | The action named in the description is decided before the handler's work runs |
   | OpenAPI document and TypeScript client | Generated; CI fails when the committed files differ |
   | Documented errors | Computed from the flags. In tests, an answer with an error or a member that is not documented fails |
   | Tests across tenants | Generated for every operation that names an organization; CI fails when one is missing |
   | Postman collections | Generated in the last part of Phase 3 |

3. **It refuses to start.** The process checks the list before it serves anything: duplicate routes, an operation inside an organization without an action, a public operation with one, a `GET` with effects, or a staff operation that changes something without a label from the platform matrix.

4. **Published operations stay compatible.** CI compares the document with the one on `main`. Removing or narrowing something fails; adding optional members does not. An operation that nothing can fill yet, such as the evidence timeline, is marked `x-agentforge-provisional` and may still change. A stable one never becomes provisional again.

5. **The code that decides is separate from the code that works.** Controllers cannot import the database, a module cannot import another module, and only the application's own file puts them together. A check in the lint step enforces this.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Decorators of `@nestjs/swagger` on classes | The schema would describe the classes and not what is checked, and the authorization rule would stay somewhere else |
| Writing OpenAPI by hand and generating the server | The document has no place for authorization, limits or idempotency, which are the parts that must not be forgotten |
| tRPC or GraphQL | The command line, the extension and customers need a plain, versioned HTTP API (ADR-0027) |

## Consequences

### Positive

- A new operation cannot be added without an authorization rule, a schema and a cross-tenant test.
- Postman, the client and the documentation cannot describe an operation that does not exist.

### Negative and risks

- The registry, its schemas and the request pipeline are our own code, about 600 lines. A mistake in it affects every operation, so it has its own tests and checks at start.
- Developers have to learn it before they add an endpoint. [The gateway's guide](../../services/api-gateway/README.md) explains it with an example.

## Follow-ups

| Item | Where |
|---|---|
| The administration API uses the same registry with its own list | Done in Phase 3C ([ADR-0047](ADR-0047-administration-entry-point.md)) |
| Postman collections and a comparison of routes, documents and collections | End of Phase 3 |

## Owner decisions pending

None beyond acceptance of this record.

## References

- [`operation.ts`](../../services/api-gateway/src/api/operation.ts), [`http.ts`](../../services/api-gateway/src/api/http.ts)
- [OpenAPI document](../../packages/contracts/openapi/control-plane.v1.json)
