# ADR-0027 Control plane HTTP boundary

Proposed, 2026-12-21. Daniel reviews before acceptance.

Use Node 22 LTS and Nest with the Fastify adapter. Prefer schema-first OpenAPI 3.1 with Ajv 2020 validation over reflection-derived DTOs so unknown properties fail and the schema can be reviewed directly. Compile decorators with tsc and exercise the compiled code with node:test. Use Pino with an allowlist and no automatic request serialization. Keep synthetic authentication outside the production compilation.

Conventions §§3–5 take precedence per the Phase 3 overview. Use dotted codes, server-generated X-Request-Id, prefixed UUIDv7 IDs, 16–128 character keys and /api/v1. Offer /v1 and /healthz as equivalent paths alongside /livez. Keep the envelope and subject versioning of §4 with an additional tenant token for filtering. Revisit subject cardinality after measurements. A broker outage closes readiness while writes can still commit locally and accumulate in PostgreSQL. Operators must monitor relay lag and storage before allowing sustained writes.
