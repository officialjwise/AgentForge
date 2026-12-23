# ADR-0029: Private TypeScript client generated from the control plane OpenAPI document

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) within the documented Phase 3A scope. The packages stay private to this workspace; publishing them externally is not authorized |
| Approval basis | Daniel's written approval, 2026-12-22, given after his review of the isolated validation at `fffa330` and ahead of the update of pull request #18. The entry in [decisions.md](../planning/decisions.md) follows with the coordination records |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3A Claude Code sessions |
| Finalize in | Phase 3A, before the first merge of the control plane. The package scope and registry are revisited before anything is consumed outside this repository |
| Related | [ADR-0003](ADR-0003-monorepo-and-package-management.md) (pnpm workspaces, no public packages); [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) (separate staff sessions); [ADR-0027](ADR-0027-control-plane-http.md); [Phase 3A API notes](../api/phase-3a.md); CLAUDE.md sections 4 and 12 |

## Context

CLAUDE.md asks for OpenAPI with generated typed clients. The CLI, Forge Web, the extension, the customer portal and the administration console will all call the control plane. Handwritten clients drift from the server, and a generator that needs a Java toolchain adds a heavy build dependency on an 8 GiB development machine. CLAUDE.md also forbids publishing proprietary packages. Packages must stay private, and registry configuration is the owner's.

## Decision

1. **Generator.** openapi-typescript 7.13.0 generates path and component types from `packages/contracts/openapi/control-plane.v1.json` into `packages/sdk-typescript/src/generated/control-plane.v1.ts`. openapi-fetch 0.17.0 binds those types to `fetch`. No request or response model is written by hand.
2. **Drift check.** `pnpm contracts:check` regenerates both the snapshot and the client from the reviewed schema source, and fails on any difference. CI runs it in the control-plane job, together with a compatibility check against the base branch.
3. **Transport and origin come from the consumer.** The SDK holds no base URL, credentials or session. Each consumer supplies its own `fetch`, origin and authentication. A staff session (Phase 3C and 11C) and a customer session therefore never share a client instance.
4. **Private workspace package.** `@agentforge/sdk-typescript` and `@agentforge/contracts` are `private: true` and are consumed only through `workspace:` specifiers. No registry is configured and nothing is published. Whether the `@agentforge` scope is available on a public registry has not been verified: the names are unpublished, and the scope's ownership is unknown. The scope is only a workspace name.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| OpenAPI Generator (Java) | Needs a JVM in every build and CI job, and generates more code than the API needs |
| Orval or another generator with built-in clients | Adds a coupling to one HTTP or query library that not every consumer wants |
| Handwritten client | Drifts from the schema, and drift cannot be checked mechanically |
| Publishing to GitHub Packages or a private npm registry now | CLAUDE.md forbids publishing without the owner's decision, and every current consumer is in this repository |

## Consequences

### Positive

- Client types are a mechanical function of the reviewed schema, and CI rejects drift.
- The SDK carries no credentials, so it cannot leak them or mix customer and staff sessions.
- The generator is a small JavaScript dev dependency (MIT) with no JVM.

### Negative and risks

- openapi-typescript 7.13.0 needs TypeScript 5.9 to satisfy its peer range. The SDK workspace pins 5.9, while other workspaces keep their own versions, so the repository carries two TypeScript lines.
- openapi-fetch is a pre-1.0 package, so a minor upgrade can break the API. Upgrades are reviewed as contract changes.
- If the repository ever consumes a package from a public registry under the same scope, dependency confusion is possible. While packages are workspace-only that cannot happen. A registry decision has to come first.

## Follow-ups

- Before any consumer outside this repository: an owner decision on package scope, registry and access (CLAUDE.md section 4), and verification of scope ownership.
- Phase 3B: regenerate the client for identity routes. Authenticated requests are tested through a consumer-supplied `fetch`.
- Phase 3C (2026-12-23): the clients for staff are a package of their own, `packages/sdk-administration`, generated in the same way, so customer code cannot contain them ([ADR-0047](ADR-0047-administration-entry-point.md)).

## Owner decisions pending

- The package scope and the private registry, before any external consumer.

## References

- openapi-typescript: https://openapi-ts.dev/
- openapi-fetch: https://openapi-ts.dev/openapi-fetch/
