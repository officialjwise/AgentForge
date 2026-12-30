# Phase 3: Identity and control plane (phase overview and exit gate)

| Field | Value |
|---|---|
| ID | 3 |
| Title | Identity and control plane (overview, shared context, exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): subphase 3C added inside the Phase 3 gate; amended 2026-12-24 (DEC-1D-269, recorded in coordination records not yet published): evidence timelines and verification reports belong to the 2C gate (section 17); amended 2026-12-27 (a written decision of 27 December 2026, taken under the owner's authority, recorded in coordination records not yet published): the file of an approved export belongs to the 2C gate too (section 17) |
| Parent | Build order, CLAUDE.md section 11 |
| Subphases | [3A](03a-api-foundation-persistence.md) API foundation and persistence; [3B](03b-identity-authorization-evidence-api.md) identity, authorization and evidence API; [3C](03c-platform-administration-foundation.md) platform administration foundation (API only) |
| Prerequisites | 0B merged. 3A can start after 0B. 3B evidence API needs 2A contracts merged; live evidence queries need 2B. Evidence timelines and verification reports need 2C and are verified at the 2C gate, not here (section 17). |
| Estimated sessions | 3A: 2 to 3; 3B: 3 to 4; 3C: 4; phase gate verification: 1 |
| Environment class | Local macOS (Docker Compose for PostgreSQL, NATS and the identity provider). No Linux lab required. Cloud sessions only for documentation edits. |

## Binding boundaries (restated for every session)

- No access of any kind to the existing Hostinger KVM 4 VPS. It is a Coolify production host and is excluded from AgentForge: no SSH, probing, installation, deployment, Docker socket use or telemetry collection.
- No paid resources, cloud provisioning, public deployment, domain purchase or live billing.
- No real secrets in Git, chat, logs, fixtures or screenshots. Use synthetic identities, generated local development credentials in ignored files, and `.env.example` placeholders only.
- No fabricated results. Test counts, CI states, benchmarks, PR URLs and merge SHAs are recorded only from actual output.
- Do not install software (Docker engine, Keycloak images, Node toolchains) without Daniel's approval. Report missing tools as blockers.

## 1. Objective and outcome

Phase 3 delivers the minimal enterprise control plane that every later module depends on: a strict TypeScript API (NestJS with the Fastify adapter), PostgreSQL with explicit reviewed migrations, versioned OpenAPI contracts with generated typed clients, typed stable errors, correlation IDs, a transactional outbox to NATS JetStream, health and readiness, OIDC identity, tenants, organizations, projects and membership, service identities, deterministic RBAC/ABAC authorization, and the evidence API with case-scoped access.

When Phase 3 is done, the following is true and demonstrated by real test output:

1. A request without valid identity is rejected with a typed error and a correlation ID; a valid OIDC access token issued by the approved provider is validated for issuer, audience, signature, algorithm and time.
2. Every resource is tenant-scoped at API, storage (PostgreSQL row-level security plus application scoping), queue (NATS subject and envelope checks) and cache boundaries. Cross-tenant access attempts fail for every operation in the OpenAPI document.
3. An exhaustive permission matrix (every role against every action) is generated from a versioned data file and tested.
4. Session, refresh and logout flows work against the identity provider and revoked sessions stop working within the configured bound.
5. Contracts are versioned (`/v1` routes, OpenAPI snapshot, event JSON Schemas) and CI detects drift and breaking changes.
6. Logs are structured and redacted; tests prove that tokens, cookies, secrets and Authorization headers never reach log output.
7. The evidence API serves case-scoped, read-only queries over evidence produced by Phase 2, with every access recorded as a custody/access record.
8. Entitlement seams exist for Phase 14C without any payment code.

## 2. Phase dependency graph and repository prerequisites

```mermaid
flowchart LR
  P0B["0B Engineering foundation"] --> P3A["3A API foundation and persistence"]
  P3A --> P3B["3B Identity, authorization, evidence API"]
  P2A["2A Evidence envelope and integrity"] --> P3B
  P2B["2B Ingestion, vault, custody"] -.->|"live evidence data"| P3B
  P3B --> P3C["3C Platform administration foundation"]
  P3C --> G3{"Phase 3 exit gate"}
  G3 --> P4["4 ForgeRuntime"]
  G3 --> P5["5 ForgeMCP and Git (needs 3 and 4A)"]
  G3 --> P9["9 ForgeDeploy"]
  G3 --> P10["10 ForgeObserve"]
  G3 --> P11["11 Forge Web and extension"]
  G3 --> P14C["14C Commerce and entitlements"]
```

Verify, do not assume, before any Phase 3 work:

- `git status`, current branch and `git log --oneline -20`; confirm 0B is merged into `main`.
- `docs/planning/current.md`, `docs/planning/implementation-status.md` and the latest file in `docs/planning/handoffs/` report 0B (and, for 3B, 2A) as merged with evidence.
- `docs/api/conventions.md` exists and defines REST, error, event and versioning conventions. Phase 3 implements those conventions; if they are missing or contradict this prompt, record the conflict in `docs/planning/decisions.md` and follow the conventions document unless it weakens security.
- `docs/adr/README.md` lists ADR-0006 (polyglot stack) and ADR-0007 (evidence semantics) with their actual status.
- For 3B: `packages/contracts` contains the evidence envelope schema produced by 2A; `native/forge-forensics` exposes a documented query or storage interface (inspect what 2B and 2C actually delivered).
- Tooling: `node --version` (22 LTS line), `pnpm --version` (10.28.0 pinned via `packageManager`), `docker version` and `docker compose version`. Docker engine availability on the Mac is not verified; see the owner decision in section 19.

## 3. Mandatory reading

1. [CLAUDE.md](../CLAUDE.md) completely, especially sections 3, 4 (local-first policy), 8, 9, 11 and 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md).
3. [docs/planning/current.md](../docs/planning/current.md), [docs/planning/implementation-status.md](../docs/planning/implementation-status.md), [docs/planning/decisions.md](../docs/planning/decisions.md) and the latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [docs/srs/SRS-AF-001.md](../docs/srs/SRS-AF-001.md) sections for IDN, EVD, SEC, PRV and COM areas; [docs/traceability/matrix.md](../docs/traceability/matrix.md).
5. [docs/api/conventions.md](../docs/api/conventions.md), [docs/architecture/overview.md](../docs/architecture/overview.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md), [docs/architecture/module-map.md](../docs/architecture/module-map.md), [docs/security/threat-model.md](../docs/security/threat-model.md).
6. ADRs: [ADR-0003](../docs/adr/ADR-0003-monorepo-and-package-management.md), [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md), [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md).
7. Prior prompts: [00-engineering-foundation.md](00-engineering-foundation.md), [02-forgeforensics.md](02-forgeforensics.md), [02a-evidence-envelope-integrity.md](02a-evidence-envelope-integrity.md), [02b-ingestion-vault-custody.md](02b-ingestion-vault-custody.md).

## 4. Claude Code model and effort (for the phase gate session)

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | The gate session reviews cross-tenant isolation, authorization and contract stability across both subphases; mistakes here propagate to every later phase. |
| Lower-cost alternative | `sonnet` at `high` when the gate run is mechanical and both subphases already have green evidence. |
| Escalation triggers | Any cross-tenant leak, an authorization decision that cannot be explained from the matrix, or a contract break: switch to `fable` (selected explicitly with `/model fable`, may bill to usage credits) for the review only. |
| Start | `claude --model opus --effort high`, or in session `/model opus` then `/effort high`; check with `/effort status`. |

`opus` needs Claude Code v2.1.280 or later (`claude --version`, `claude update`). Do not assume plan entitlements; Daniel confirms availability in his own `/model` picker. If [MODEL-STRATEGY.md](MODEL-STRATEGY.md) has newer verified guidance, it wins. These choices concern the Claude Code sessions that build AgentForge, not AgentForge's own runtime model providers (Phase 6A).

## 5. Environment and tooling matrix

| Work | Where | Notes |
|---|---|---|
| TypeScript API, migrations, unit tests | Local macOS | Node.js 22 LTS line, pnpm 10.28.0; verify versions at session start |
| PostgreSQL, NATS JetStream, identity provider | Local macOS, Docker Compose | Ports bound to `127.0.0.1` only; memory limits per section 7; never run concurrently with the Linux lab VM and a full IDE build |
| CI | GitHub-hosted Linux runners | Service containers pinned by digest; no privileged steps |
| Linux lab (`agentforge-lab`) | Not required | Phase 3 has no kernel-dependent work |
| Coolify VPS | Never | Excluded |

Do not hardcode versions you have not verified. Pin exact versions in lockfiles and image digests once compatibility is verified; never use `latest` tags.

## 6. Scope and explicit exclusions

In scope for the phase: everything listed in section 1, split across 3A and 3B.

Excluded from Phase 3:

- Payment provider integration, checkout, invoices, metering pipelines (Phase 14C). Only the entitlement interface and a manual development provider exist.
- Forge Web UI, customer portal UI and the CLI login UX (Phases 6F, 11 and 14C). Phase 3 provides the API flows and test clients.
- SCIM provisioning (seam only), production SSO federation with real customer IdPs, real MFA devices.
- Runtime backends, MCP gateway, model gateway, policy decisions for tool actions (Phases 4 to 6). Phase 3 authorization covers API actions only; Phase 5A adds the tool-action policy engine and must reuse Phase 3's principal and tenant model.
- Any evidence mutation or deletion endpoint. Evidence is append-only and written by the Phase 2 ingestion path only.
- Deploying the API anywhere except the local Mac and CI.

## 7. Phase-wide architecture and module boundaries

```mermaid
flowchart TD
  C["Test clients / future CLI, Web, IDE"] --> API["services/api-gateway (NestJS + Fastify)"]
  IDP["OIDC provider (Keycloak or approved)"] -->|"JWKS, tokens"| API
  API --> AUTHN["identity module"]
  API --> AUTHZ["authorization module (deterministic)"]
  API --> TEN["tenancy and membership module"]
  API --> EVAPI["evidence API module (read-only)"]
  API --> OUT["outbox writer"]
  OUT --> PG[("PostgreSQL")]
  TEN --> PG
  AUTHZ --> PG
  RELAY["outbox relay"] --> PG
  RELAY --> NATS[("NATS JetStream")]
  EVAPI --> FOR["Phase 2 forensic store / query interface"]
  API --> AUD["append-only audit log"]
  AUD --> PG
```

- One deployable: `services/api-gateway` is the control-plane API (the directory name follows the CLAUDE.md layout). Identity, tenancy, authorization and evidence API code are NestJS modules inside it. `services/identity` and `services/evidence-api` are not created as separate deployables unless an ADR justifies the split (isolation, scaling or ownership).
- Shared contracts: `packages/contracts` (OpenAPI snapshot, event JSON Schemas, error code registry, permission matrix). Generated client: `packages/sdk-typescript`. A Python client for ForgeCore is generated in Phase 6 from the same OpenAPI snapshot into `packages/sdk-python`.
- Dependency direction: modules depend on `common` (errors, correlation, logging, db, pagination, idempotency) and on contracts; modules never import each other's internals. Enforce with lint import rules.
- Data ownership: the control plane owns the `control` schema (tenants, organizations, users, memberships, projects, service identities, roles, audit, outbox, idempotency). Later modules own their own schemas (`runtime`, `policy`, `harness`, `memory`) and use the migration mechanism established in 3A.
- Transport: synchronous REST for client actions and queries; NATS JetStream for durable domain events via outbox; SSE for live activity later. Do not claim exactly-once delivery.

## 8. Phase-wide requirements (areas)

Cite and map to concrete IDs in [SRS-AF-001](../docs/srs/SRS-AF-001.md): FR-IDN-* (identity, tenancy, membership, service identities, sessions), NFR-IDN-* (latency, revocation bounds, availability of readiness), FR-EVD-* and FR-FOR-* (evidence API, case access, custody of access), FR-SEC-* (authorization, redaction, isolation), FR-PRV-* (data minimization in logs and APIs), FR-COM-* (entitlement seams only). If the SRS lacks an ID the session implements, add it to the SRS and matrix in the same PR.

## 9. Phase-wide contracts

- REST: `/v1/...` routes, strict validation, cursor pagination, `Idempotency-Key` for side-effecting POSTs, typed error `code` (never message text) and `correlation_id` in every error.
- Events: versioned JSON envelope (event ID, type, schema version, tenant ID, occurred time, producer, correlation, causation, trace context, payload). Domain events are operational records, not forensic evidence; evidence follows the 2A envelope.
- Compatibility: additive changes only within `v1`; breaking changes require a new version and a deprecation note in `CHANGELOG.md`. CI compares the OpenAPI snapshot and JSON Schemas against `main`.

## 10. Phase-wide security, privacy and threat model summary

| Threat (STRIDE) | Example | Phase 3 control |
|---|---|---|
| Spoofing | Forged JWT, `alg: none`, wrong issuer or audience | Issuer and audience pinning, algorithm allowlist, JWKS by `kid`, clock skew bound |
| Tampering | Client sends `tenant_id` in body | Tenant derived only from authenticated principal; RLS enforces it in the database |
| Repudiation | Admin changes a role and denies it | Append-only hash-chained audit log with actor, correlation ID and before/after |
| Information disclosure | Cross-tenant read, token in logs | RLS, scoped queries, 404 for foreign resources, log redaction tests |
| Denial of service | Large payloads, unbounded lists | Body limits, pagination caps, rate limits documented |
| Elevation of privilege | Member grants self `org_owner` | Deterministic authorization with separation of duties; no self-elevation |

## 11. Evidence, audit and forensic impacts

- The control plane is an evidence source: identity and authorization decisions for consequential actions, role changes, case access and export requests are recorded in the audit log and forwarded (via outbox) to Phase 2 ingestion as signed control-plane evidence once 2B provides the ingestion contract. Identity is not proof of OS execution; it is one correlated signal.
- Every evidence read through the API produces an access record in the case custody log.
- Correlation IDs and W3C trace context propagate to events so Phase 2 provenance can link API actions to later runtime and Git activity.

## 12. Subphase execution order (phase-level implementation steps)

1. Execute [3A](03a-api-foundation-persistence.md) in its own session(s). Merge when its acceptance criteria pass.
2. Execute [3B](03b-identity-authorization-evidence-api.md) after 3A is merged and 2A contracts are available.
3. Execute [3C](03c-platform-administration-foundation.md) after 3B is merged. It is API only; the console is Phase 11C.
4. Run the phase gate session (this file): re-run all gate checks on `main` at a recorded commit SHA, collect evidence in `docs/evidence/phase-3/README.md`, update status and stop.

## 13. Error handling, idempotency and recovery (phase-wide rules)

Side-effecting endpoints accept `Idempotency-Key`; replays return the stored response; key reuse with a different payload fails with `IDEMPOTENCY_KEY_REUSED`. Outbox relay retries with bounded backoff and dead-letters after a fixed attempt count. Consumers are idempotent through an inbox table. Readiness fails closed when PostgreSQL, migrations or NATS are unavailable. High-risk actions (role grants, evidence export) fail closed when the authorization or audit write fails.

## 14. Phase gate test plan

| Check | Source | Label |
|---|---|---|
| Unit tests for errors, correlation, idempotency, outbox, token validation, authorization | 3A, 3B | Local mock |
| Integration tests with real PostgreSQL and NATS containers | 3A, 3B | Local Docker Compose and CI service containers |
| OIDC flows (login with PKCE test client, refresh, rotation, logout, revocation) | 3B | Local identity provider container with synthetic users |
| Exhaustive permission matrix | 3B | Generated from `packages/contracts/authz/permission-matrix.v1.yaml` |
| Cross-tenant suite covering every OpenAPI operation | 3B | CI check that enumerates operations |
| Log redaction tests | 3A, 3B | Local |
| OpenAPI and event schema drift and breaking-change check | 3A | CI |
| Evidence API case scoping and access custody records | 3B | Fixture-backed if 2B is incomplete (label it); live if 2B is merged |
| Platform administration: cross-realm and audience negatives, nine-role matrix with action labels, approval classes and governed single-operator mode, bootstrap and recovery invariants, database negative coverage for the administration role, audit chain with anchoring and tenant-trail reconciliation, delegated access and break-glass negatives | 3C | Local Docker Compose and CI; local identity provider with synthetic staff and virtual authenticators |

## 15. Reproducible commands (placeholders until the tools exist; confirm exact script names in `package.json`)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity up -d keycloak   # 3B
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway test
pnpm --filter @agentforge/api-gateway test:integration
pnpm --filter @agentforge/api-gateway test:authz-matrix
pnpm --filter @agentforge/api-gateway test:cross-tenant
pnpm contracts:check
pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml down -v
```

## 16. CI, documentation and traceability updates

CI gains a control-plane job (lint, typecheck, unit, integration with pinned PostgreSQL and NATS service containers, migration up from empty, contract drift, secret scan). Update `docs/api/conventions.md` (only where implementation refines it), `docs/architecture/module-map.md`, `docs/architecture/trust-domains.md`, `docs/security/threat-model.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`, `DEVELOPMENT.md` (local services), `THIRD_PARTY_NOTICES.md` (new dependencies and licenses).

## 17. Phase 3 EXIT GATE (from CLAUDE.md section 11, verbatim in substance)

Phase 3 builds a minimal TypeScript API, PostgreSQL migrations, users/organization/project membership, OIDC, service identities, authorization, typed errors, correlation IDs, contracts, outbox, and the evidence API with scoped case access. The exit gate is:

- [ ] **Cross-tenant isolation tested**: every OpenAPI operation has a passing cross-tenant negative test, plus storage-level RLS tests and queue/cache tenant checks.
- [ ] **Permission matrix tested**: exhaustive role-by-action matrix generated from the versioned data file, all cases passing, including separation-of-duties and no-self-elevation cases.
- [ ] **Refresh, session and identity flows tested**: login (authorization code with PKCE), token refresh, refresh token rotation and reuse rejection, logout, session revocation within the configured bound, service identity (client credentials) flow, MFA step-up seam.
- [ ] **Versioned contracts**: `/v1` routes, committed OpenAPI snapshot and event schemas, generated TypeScript client compiles, CI drift and breaking-change checks pass.
- [ ] **Secure logs**: redaction tests pass; no secrets, tokens, cookies or Authorization headers in logs; correlation IDs present on every log line for a request.
- [ ] Evidence API returns only case-scoped data to authorized principals; every access produces a custody/access record; no mutation or deletion endpoint exists.
- [ ] **Platform administration foundation tested (3C, DEC-PAM-09)**: staff realm and administration entry point separated from the customer API with the containment test passing; the platform role matrix and action classes pass cell by cell; class C is refused with one operator and single-operator mode is not restored automatically; bootstrap runs once and recovery is governed; no platform role, Platform Owner included, can read tenant content, evidence or secrets (database negative coverage complete); every mutating administration route is audited and the chain verifies against an anchor; delegated access and break-glass are refused when expired, out of scope or revoked. No graphical administration interface is part of this gate.
- [ ] Master prompt row 3 satisfied: TypeScript enterprise API, PostgreSQL migrations, identity and organization/project boundaries, OIDC, service identity, policy, typed errors and correlation, outbox and evidence API; authorization matrix, generated contracts and cross-tenant tests.
- [ ] Real test output recorded with commands, exit codes and commit SHA; docs and traceability updated; owner review requested.

If 2B is not merged, the evidence API part of the gate is **Blocked** (fixture-backed tests may pass, but live evidence access is not claimed). A Blocked evidence part means the gate is not passed. Phase 4A alone may still begin under the narrow entry exception in [Phase 4 overview section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only) ([DEC-1D-190, DEC-1D-200](../docs/planning/decisions.md)). The gate report then names each Blocked evidence item and confirms that 4A does not depend on it.

**Timelines and verification reports belong to the 2C gate** (DEC-1D-269, recorded in coordination records not yet published). The case timeline of 3B-F16, the verification runs and reports of 3B-F18 and the verifier interface they call come from 2C ([02c-provenance-timeline-verifier.md](02c-provenance-timeline-verifier.md)). They are verified when the 2C gate runs, on the revision it runs on, and they neither pass nor block this gate. The Phase 3 evidence item above covers case scoping, access custody records and the absence of mutation and deletion endpoints. Its live part still needs 2B. The gate report lists the timeline and verification items as "2C gate", not as Blocked.

**The file of an approved export belongs to the 2C gate too** (a written decision of 27 December 2026, taken under the owner's authority, recorded in coordination records not yet published). It needs the export primitive and the offline verifier of 2C, and is DC-EVD-035 in the [register](../docs/planning/deferred-capabilities.md). The rest of 3B-F19 stays in this gate: one person asks, a different person with a fresh second factor approves, and there is no way around that. Until the 2C gate has passed, the API makes no export file: an approved export keeps the bundle status `unavailable`, and the evidence store is not asked for one. The test "one person asks, another one decides" in `services/api-gateway/test/integration/evidence.test.ts` shows this. The gate report gives that test's result and lists the file as "2C gate", not as Blocked.

**Handing the platform's own audit records to the vault (FR-ADM-009) is not part of this gate.** It was moved to before staging by a written decision of the owner, 28 December 2026 (recorded in coordination records not yet published). It stays mandatory before staging, and only made-up data is used until then. It is DC-ADM-019 in the [register](../docs/planning/deferred-capabilities.md). The gate report names it as moved and not built, never as Passed.

## 18. Acceptance criteria and definition of done (phase)

All gate boxes above are checked with evidence on `main`; 3A, 3B and 3C acceptance criteria are met; residual risks R-14 and R-18 have been presented to Daniel; no unresolved critical security finding; ADRs for API stack, migration tool, validation approach and identity provider are Accepted or explicitly Proposed with owner decision pending; Daniel has reviewed the phase report.

## 19. Review, rollback and known limitations

- Rollback: revert merged PRs through new revert PRs (no history rewrite); migrations have documented forward-fix plans; drop local volumes with `docker compose ... down -v`.
- Known limitations to record honestly: identity provider runs locally with synthetic users only; no real MFA devices; SSO federation is a seam; entitlement provider is manual development data; evidence API depends on Phase 2 data availability.
- Owner decisions to record in `docs/planning/decisions.md`: (a) Docker engine on the Mac (Docker Desktop licensing terms versus an alternative engine), to be decided (owner); (b) Keycloak versus another approved OIDC provider, to be decided (owner) through an ADR; (c) production identity hosting, to be decided (owner), out of scope until Phase 9 or 13.

## 20. Git delivery

Branch per subphase (`feat/control-plane-api-foundation`, `feat/identity-authorization-evidence-api`) and `docs/phase-3-gate-evidence` for the gate session. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Under the standing delivery policy: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash for a coherent slice; verify merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the exact blocker and next action. Never report a pending PR as merged. Stop at the phase boundary; no automatic start of Phase 4.

## 21. Completion and handoff report

Create `docs/planning/handoffs/<YYYY-MM-DD>-phase-3-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record: commit SHA verified, each gate item with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, exact commands and exit codes, environment (local macOS, CI), open owner decisions, known limitations, PR URLs and merge SHAs, and the recommended next prompt (Phase 4 overview and 4A) with model and effort.

## 22. Session start instruction (phase gate)

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/03-identity-control-plane.md completely. Execute only the Phase 3 exit-gate verification: confirm 3A, 3B and 3C are merged, re-run every gate check on main at a recorded commit, record evidence and status, open and merge eligible in-scope documentation PRs under the delivery policy, report results and stop at the phase boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
