# 3B: OIDC identity, tenancy, authorization and evidence API

| Field | Value |
|---|---|
| ID | 3B |
| Title | OIDC identity, tenancy, authorization, evidence API |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 3 overview and exit gate](03-identity-control-plane.md) |
| Prerequisites | 3A merged. 2A evidence envelope contracts merged. 2B ingestion and custody merged for live evidence queries (otherwise that part is Blocked and fixture-backed only). |
| Estimated sessions | 3 to 4 (1: identity provider, token validation, users, sessions; 2: tenancy, organizations, projects, membership, service identities; 3: authorization matrix, cross-tenant suite, MFA step-up, entitlement seam; 4: evidence API and case access) |
| Environment class | Local macOS with Docker Compose (PostgreSQL, NATS, identity provider); hosted Linux CI. No Linux lab. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS.
- No paid resources, no hosted identity tenants, no public deployment, no real customer IdP federation.
- No real secrets or real personal data. Synthetic users only (for example `alice@example.test`; `.test` is a reserved TLD). Development client secrets and TOTP seeds are generated locally into ignored files.
- No fabricated results. Record actual outputs, exit codes and commit SHAs.
- Do not install software or pull new images without Daniel's approval.

## 1. Objective and outcome

Add real identity and authorization to the 3A foundation and expose the evidence API with case-scoped access. When 3B is done:

- The API validates OIDC access tokens from Keycloak (or another provider approved by ADR) and rejects every malformed, expired, wrongly-issued, wrong-audience or wrong-algorithm token with typed errors.
- Users, tenants, organizations, projects, memberships, invitations and service identities exist with explicit migrations and RLS.
- Authorization is a deterministic TypeScript decision function driven by a versioned permission matrix with RBAC roles at organization, project and case scope and ABAC conditions (tenant state, environment class, MFA freshness, case membership, grant expiry, separation of duties, no self-elevation).
- An exhaustive permission matrix test suite and a cross-tenant suite covering every OpenAPI operation pass.
- Login (authorization code with PKCE), refresh with rotation, logout, session revocation, service identity (client credentials) and MFA step-up flows are tested.
- The evidence API serves case-scoped, read-only queries over Phase 2 evidence, records every access as a custody/access record, and supports an export request and approval workflow with separation of duties.
- Entitlement seams exist for Phase 14C, server-authoritative, with only a manual development provider.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3A["3A API foundation"] --> S1["3B.1 IdP container, token validation, users, sessions"]
  S1 --> S2["3B.2 Tenancy, orgs, projects, membership, invitations, service identities"]
  S2 --> S3["3B.3 Authorization matrix, ABAC, MFA step-up, entitlement seam"]
  P2A["2A Evidence envelope contracts"] --> S4["3B.4 Evidence API and case access"]
  P2B["2B Ingestion, vault, custody"] -.->|"live data"| S4
  P2C["2C Timeline and verifier"] -.->|"timeline, verification, export primitive"| S4
  S3 --> S4
  S4 --> GATE{"Phase 3 exit gate"}
```

Verify before starting:

- 3A is merged: `services/api-gateway` exists, `db:migrate` works, outbox and idempotency tests pass on `main`.
- `packages/contracts/errors/error-codes.v1.json`, the OpenAPI snapshot and the event envelope schema exist.
- 2A outputs: evidence envelope schema and canonicalization rules in `packages/contracts` (inspect exact paths).
- 2B and 2C outputs: how evidence and custody records are stored and queried (gRPC service, read-only PostgreSQL schema or views, or library). Record the actual interface. Never write evidence tables from TypeScript.
- `docs/adr/` for any identity-provider ADR from 0B; the next free ADR number.
- Docker engine works locally and there is memory headroom for the identity provider container (section 5).

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) (sections 1 account and commerce, 3, 8, 9 enterprise readiness, 12), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md), [Phase 3 overview](03-identity-control-plane.md), [3A prompt](03a-api-foundation-persistence.md), [docs/api/conventions.md](../docs/api/conventions.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [docs/commerce/entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md), SRS IDN, EVD, FOR, SEC, PRV and COM sections in [SRS-AF-001](../docs/srs/SRS-AF-001.md), and the Phase 2 prompts [02a](02a-evidence-envelope-integrity.md), [02b](02b-ingestion-vault-custody.md), [02c](02c-provenance-timeline-verifier.md).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high`; `xhigh` for session 3 (authorization model) |
| Reason | Security-critical design: token validation, tenant isolation, separation of duties and evidence access. |
| Lower-cost alternative | `sonnet` at `high` for repetitive CRUD endpoints and test generation once the authorization design is merged. |
| Escalation triggers | A cross-tenant test fails in a way the design does not explain; ambiguity in case scoping; the identity provider behaves differently from documentation: switch to `fable` (`/model fable`, explicit selection, may bill to usage credits) for a focused design review. |
| Start | `claude --model opus --effort high`; in session `/model opus`, `/effort high`, `/effort status`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm availability in your `/model` picker; plan entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Component | Environment | Verify at implementation time |
|---|---|---|
| Identity provider | Local Docker Compose profile `identity` | Keycloak supported release, image pinned by digest (ARM64 available), dev-mode start only locally; memory limit 1 GiB; JVM heap option names from current docs |
| JWT and JWKS validation | Local, CI | Candidate `jose` (MIT); algorithm allowlist support |
| OIDC relying-party test client | Local, CI | Candidate `openid-client` (MIT) for discovery, PKCE, refresh, client credentials, device grant |
| Browser-driven login in integration tests | Local | Playwright (already used by `apps/website`) drives the IdP login page for authorization code with PKCE |
| In-process test issuer | Local, CI | Generates keys at test start, serves JWKS on loopback, mints tokens with arbitrary claims for negative and ABAC tests |
| PostgreSQL, NATS | Docker Compose, CI | From 3A |
| Linux lab | Not used | Not applicable |

Memory budget on the 8 GiB Mac: PostgreSQL 512 MiB, NATS 256 MiB, identity provider 1 GiB; total under 2 GiB. Start the identity provider only for tests that need it. Do not run it while the Linux lab VM is running a build.

CI: hosted runners run the in-process issuer suites on every PR. Real identity-provider flow tests run in CI only if the container fits runner limits and starts reliably; otherwise run them locally and label CI as NOT RUN for those cases.

## 6. Scope and explicit exclusions

In scope: identity provider compose profile and realm import with synthetic users and clients; token validation; JIT user provisioning; sessions and revocation; back-channel logout endpoint (if the provider supports it); tenants, organizations, projects, project environments, memberships, invitations; service identities; roles, grants, permission matrix, ABAC conditions; MFA step-up challenge; cross-tenant suite; entitlement interface and manual development provider; cases, case membership, evidence query endpoints, custody/access records, verification requests, export request and approval workflow; audit forwarding seam to 2B.

Excluded: payment, checkout, invoices, metering (14C); SCIM (seam only); real enterprise SSO federation (seam only: per-organization IdP configuration table and domain verification placeholder); IdP admin API automation for service identity rotation (record as later decision); CLI login UX and keychain storage (6F); Forge Web BFF session cookies (11A, seam documented); evidence mutation or deletion endpoints (never for agents; ingestion belongs to 2B); signed report generation (8B); any UI.

## 7. Architecture and module boundaries

```mermaid
sequenceDiagram
  participant CLI as "Test client (PKCE)"
  participant IDP as "OIDC provider"
  participant API as "api-gateway"
  participant DB as "PostgreSQL (RLS)"
  participant FOR as "Phase 2 forensic store"
  CLI->>IDP: "authorization code + PKCE (S256), loopback redirect"
  IDP-->>CLI: "access token (aud=forge-api), refresh token (rotating)"
  CLI->>API: "GET /v1/orgs/{org}/cases/{case}/evidence (Bearer)"
  API->>API: "validate iss, aud, alg, exp, nbf, sid not revoked"
  API->>DB: "load principal, memberships, grants (tenant from resource + membership)"
  API->>API: "authorize(principal, evidence.read_metadata, case, ctx) -> decision"
  API->>FOR: "case-scoped read-only query"
  API->>DB: "append access record + audit entry + outbox event (one transaction)"
  API-->>CLI: "redacted page + next_cursor + correlation_id"
```

Modules inside `services/api-gateway/src/modules/`:

```text
identity/        token validation, JWKS cache, user provisioning, sessions, back-channel logout
tenancy/         tenants (from 3A), organizations, projects, environments, memberships, invitations
service-identity/ service principals mapped to IdP clients
authz/           permission matrix loader, decision function, condition evaluators, decision logging
entitlements/    EntitlementProvider interface, ManualDevProvider, enforcement helpers
evidence/        cases, case members, evidence queries, timeline, custody/access records, exports
```

Rules: `authz` is a pure library (no I/O inside `authorize`); controllers call a single `AuthorizationService.require(action, resource)` helper that loads inputs, calls `authorize`, logs decisions for consequential actions, and throws typed errors. `evidence` reads Phase 2 data only through a `ForensicStoreClient` interface with two implementations: `LiveForensicStoreClient` (actual 2B/2C interface) and `FixtureForensicStoreClient` (test fixtures, clearly labeled). Phase 5A's tool-action policy engine reuses `Principal`, `ResourceRef` and decision types from `packages/contracts/authz`, not internals.

## 8. Requirements

Map to concrete IDs (FR-IDN-*, NFR-IDN-*, FR-EVD-*, FR-FOR-*, FR-SEC-*, FR-PRV-*, FR-COM-*) in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

Functional:

| Local ID | Requirement |
|---|---|
| 3B-F01 | Access tokens are validated for: exact `iss`; `aud` contains the configured API audience; `exp`, `nbf`, `iat` with at most 60 seconds skew; `alg` in an asymmetric allowlist (no `none`, no HMAC for user tokens); signature by a JWKS key matched by `kid`; authorized party (`azp` or `client_id`) in the registered client list; ID tokens rejected as access tokens. |
| 3B-F02 | JWKS is fetched from the discovered `jwks_uri` over HTTPS (loopback HTTP allowed only for the local dev provider), cached, refreshed on unknown `kid` at most once per 30 seconds. |
| 3B-F03 | Users are provisioned just in time by (`iss`, `sub`); token claims never create memberships or roles. Email and display name are stored only if needed and never logged. |
| 3B-F04 | Sessions: the `sid` claim maps to `auth_sessions`; `POST /v1/sessions/current/revoke` and back-channel logout mark sessions revoked; tokens with a revoked `sid` fail with `SESSION_REVOKED` within 60 seconds. |
| 3B-F05 | Tenancy: organizations belong to exactly one tenant; projects belong to one organization; project environments carry a class (`development`, `test`, `staging`, `production`). All tenant-scoped tables have `tenant_id`, RLS and composite foreign keys that include `tenant_id`. |
| 3B-F06 | Tenant is derived from the resource in the route plus the principal's membership, never from headers, body fields or token custom claims. |
| 3B-F07 | Invitations: single-use, 256-bit random token stored as SHA-256 hash, 7-day expiry, bound to organization, role and invited email; acceptance requires an authenticated user and passes seat entitlement checks. |
| 3B-F08 | Service identities: tenant-scoped principals mapped to IdP confidential clients (client credentials grant; `private_key_jwt` preferred over shared secrets where the provider supports it), with kind (`runtime_worker`, `collector`, `automation`, `integration`, `internal`), explicit allowed actions and status; disabled identities are rejected. |
| 3B-F09 | Authorization: `authorize(principal, action, resource, context)` returns `{effect, reason_code, policy_version, obligations}`; deny by default; driven by `packages/contracts/authz/permission-matrix.v1.yaml`. |
| 3B-F10 | ABAC conditions: tenant active; grant not expired; resource environment class (production-affecting actions require `project_admin` and fresh MFA); case membership for evidence; MFA freshness (`auth_time` within 15 minutes and `acr`/`amr` indicating MFA, mapping configured per provider); separation of duties (approver is not requester); no self-elevation (cannot grant a role to self or grant a role above own highest role). |
| 3B-F11 | MFA step-up: actions requiring fresh MFA return 401 `MFA_STEP_UP_REQUIRED` with a `WWW-Authenticate` challenge following RFC 9470 (`insufficient_user_authentication`, `acr_values`, `max_age`). |
| 3B-F12 | Foreign-tenant resources return 404 `RESOURCE_NOT_FOUND`; in-tenant forbidden actions return 403 `PERMISSION_DENIED` with `reason_code`. |
| 3B-F13 | SSO seam: `organization_identity_providers` table (type, issuer, status `planned`, domain verification state) and documented flow; no live federation. SCIM: documented seam only. |
| 3B-F14 | Entitlements: `EntitlementProvider.get(tenantId)` returns features, quotas, seat limit, opaque `plan_code`, source and validity; only source `manual_dev` is implemented; `billing_provider` is reserved for 14C. Enforcement at membership creation (seats) returns `ENTITLEMENT_LIMIT_REACHED`. Clients cannot set entitlements. |
| 3B-F15 | Cases: create (requires `case.create`), read, list (only cases where the principal is a member or holds `security_admin`), manage members (case lead or security admin, separation of duties applies). A case has a scope (time range, source IDs, workload or run IDs, explicit evidence links). |
| 3B-F16 | Evidence queries (read-only): list evidence in case scope with filters and cursor pagination; get evidence metadata, verification status and redaction indicators; raw object reference only with `evidence.read_raw` and fresh MFA; case timeline and custody log from Phase 2 interfaces. |
| 3B-F17 | Every evidence read creates an access record (actor, case, evidence IDs or query hash, time, correlation ID, purpose) in the custody path and an audit entry, in the same transaction as the outbox event. If the access record cannot be written, the read fails closed. |
| 3B-F18 | Verification: `POST /v1/orgs/{org}/cases/{case}/verifications` requests a verification run via the 2C verifier interface and records the result; it never modifies evidence. |
| 3B-F19 | Export: request creates `pending_approval`; approval requires `evidence.export.approve`, fresh MFA and a different principal; approved export is generated by the 2C redacted export primitive if available, otherwise the step is Blocked and documented. No direct unapproved export path. |
| 3B-F20 | No endpoint mutates or deletes evidence records. A test enumerates OpenAPI operations under `/evidence` and asserts only GET plus the verification and export-request POSTs exist. |

Nonfunctional (measure and record):

| Local ID | Target |
|---|---|
| 3B-N01 | Token validation p95 under 5 ms with warm JWKS cache (10,000 validations, in-process). |
| 3B-N02 | `authorize` p95 under 2 ms with inputs loaded (10,000 evaluations). |
| 3B-N03 | Session revocation effective within 60 seconds (revocation cache TTL at most 30 seconds); test proves it with a controllable clock. |
| 3B-N04 | Permission matrix suite is exhaustive: every role against every action, plus each condition toggled; report the actual generated case count. |
| 3B-N05 | 100 percent of OpenAPI operations have a cross-tenant negative test; CI script fails otherwise. |
| 3B-N06 | Evidence list p95 under 200 ms on a 10,000-record fixture set locally; page size maximum 100. |
| 3B-N07 | Identity provider outage: tokens signed by cached keys keep validating; unknown `kid` fails closed; readiness reports identity as degraded without exposing configuration. |
| 3B-N08 | Logs contain no tokens, refresh tokens, invitation tokens, client secrets, TOTP seeds, emails or Authorization headers (redaction test). |

## 9. Contracts, domain model, serialization and versioning

Tables (schema `control`; all tenant-scoped tables use RLS from 3A and include `tenant_id` in composite keys):

```text
users(id, issuer, subject, email NULL, display_name NULL, status, created_at)          UNIQUE(issuer, subject)
auth_sessions(sid, user_id, issuer, first_seen_at, last_seen_at, revoked_at NULL, revoke_reason NULL)
organizations(id, tenant_id, slug, name, status, created_at)
projects(id, tenant_id, organization_id, slug, name, status, created_at)
project_environments(id, tenant_id, project_id, name, class, created_at)
role_grants(id, tenant_id, principal_type, principal_id, role, scope_type, scope_id,
            granted_by, valid_from, valid_until NULL, revoked_at NULL)
invitations(id, tenant_id, organization_id, email, role, token_hash, expires_at, status, created_by)
service_identities(id, tenant_id, name, kind, idp_client_id, allowed_actions text[], status, created_by)
organization_identity_providers(id, tenant_id, organization_id, type, issuer, status, domain_state)
tenant_entitlements(tenant_id, plan_code, features jsonb, quotas jsonb, seat_limit, source,
                    valid_from, valid_until NULL, updated_by)
cases(id, tenant_id, organization_id, title, status, scope jsonb, created_by, created_at)
case_members(tenant_id, case_id, principal_type, principal_id, case_role, granted_by, created_at)
evidence_export_requests(id, tenant_id, case_id, requested_by, scope jsonb, redaction_profile,
                         status, approved_by NULL, approved_at NULL, result_ref NULL)
evidence_access_records(id, tenant_id, case_id, actor_type, actor_id, purpose, query_hash,
                        evidence_ids uuid[] NULL, correlation_id, occurred_at)   -- append-only
```

Roles (initial, versioned in the matrix file): organization scope `org_owner`, `org_admin`, `security_admin`, `billing_admin` (14C seam), `auditor`, `member`; project scope `project_admin`, `project_maintainer`, `project_developer`, `project_viewer`; case scope `case_lead`, `case_investigator`, `case_viewer`; service roles per service identity kind.

Permission matrix format:

```yaml
version: 1
policy_version: "authz-2026.1"        # bump on any change; recorded in decisions
actions:
  project.update:
    allow: [org_owner, org_admin, project_admin, project_maintainer]
    conditions: [tenant_active, grant_valid]
  role.grant:
    allow: [org_owner, org_admin, project_admin]
    conditions: [tenant_active, grant_valid, no_self_elevation]
  evidence.read_metadata:
    allow: [case_lead, case_investigator, case_viewer]
    conditions: [tenant_active, case_member]
  evidence.read_raw:
    allow: [case_lead, case_investigator]
    conditions: [tenant_active, case_member, mfa_fresh_15m]
  evidence.export.approve:
    allow: [case_lead, security_admin]
    conditions: [tenant_active, case_member_or_security_admin, mfa_fresh_15m, approver_not_requester]
  entitlement.read:
    allow: [org_owner, org_admin, billing_admin]
    conditions: [tenant_active]
```

Principal contract (`packages/contracts/authz/principal.v1.schema.json`): `{ type: user|service, id, issuer, tenant_memberships[], session_id, auth_time, mfa: {fresh: bool, method_class}, client_id }`. Decision contract: `{ decision_id, effect, reason_code, policy_version, action, resource, obligations[] }`. Phase 5A extends decisions with `require_approval`; keep the type open for that addition without breaking `v1` consumers (documented enum extension rule).

Error codes appended to the registry: `SESSION_REVOKED`, `MFA_STEP_UP_REQUIRED`, `TENANT_SUSPENDED`, `ENTITLEMENT_LIMIT_REACHED`, `SEPARATION_OF_DUTIES_VIOLATION`, `SELF_ELEVATION_DENIED`, `INVITATION_INVALID`, `EXPORT_APPROVAL_REQUIRED`, `FORENSIC_STORE_UNAVAILABLE`.

Events (JSON Schemas, `v1`): `organization.created`, `membership.granted`, `membership.revoked`, `role.granted`, `role.revoked`, `service_identity.created`, `service_identity.disabled`, `session.revoked`, `case.created`, `case.member.added`, `evidence.accessed`, `evidence.export.requested`, `evidence.export.approved`, `entitlement.changed`.

Routes (illustrative; follow conventions): `/v1/me`, `/v1/sessions/current/revoke`, `/v1/auth/backchannel-logout`, `/v1/orgs`, `/v1/orgs/{org_id}/members`, `/v1/orgs/{org_id}/invitations`, `/v1/invitations/{token}/accept`, `/v1/orgs/{org_id}/projects`, `/v1/projects/{project_id}/environments`, `/v1/orgs/{org_id}/service-identities`, `/v1/orgs/{org_id}/entitlements`, `/v1/orgs/{org_id}/cases`, `/v1/orgs/{org_id}/cases/{case_id}/members`, `.../evidence`, `.../evidence/{evidence_id}`, `.../timeline`, `.../custody`, `.../verifications`, `.../exports`, `.../exports/{export_id}/approve`.

Identity provider configuration as code: `infrastructure/docker/keycloak/realm-agentforge-dev.json` (or provider equivalent) with realm, clients (`forge-api` audience, `forge-cli-dev` public with PKCE S256 and loopback redirects, `svc-dev-runtime` confidential), short access-token lifetime (5 minutes), refresh token rotation with reuse detection enabled, conditional OTP flow for the MFA test user, and synthetic users. No secrets in the file: a bootstrap script generates client secrets and TOTP seeds into an ignored file.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control and verifying test |
|---|---|---|
| Spoofing | `alg: none`, HS256 with public key as secret, wrong `iss`, wrong `aud`, ID token presented as access token, expired token, future `nbf` | Negative tests with the in-process issuer for each case |
| Spoofing | Service identity token used for user-only actions | Matrix denies; test |
| Spoofing | Unknown `kid` flood forcing JWKS refetch | Refresh rate limit test |
| Tampering | Tenant switched through header, body or cursor | Tenant derived from route and membership; RLS; tests |
| Tampering | Invitation token reuse or guessing | Hashed single-use 256-bit tokens, expiry, rate-limited acceptance; tests |
| Repudiation | Role change or export approval disputed | Audit hash chain entries with decision ID and correlation ID; test reads chain and verifies |
| Information disclosure | Cross-tenant read; case outside membership; enumeration through 403 versus 404 | Cross-tenant suite over every operation; case-scope tests |
| Information disclosure | Raw evidence shown to observers | `evidence.read_raw` requires investigator roles and fresh MFA; redaction obligations applied |
| Denial of service | Large evidence queries | Mandatory pagination, time-range bounds, query timeout |
| Elevation | Self-elevation, approving own export, agent identities approving work | `no_self_elevation`, `approver_not_requester` conditions; service identities cannot hold approval roles; tests |
| Elevation | Compromised identity provider | Residual risk documented; issuer pinning; audit; separation of duties limits blast radius |

Privacy: minimize personal data (IDs over names), store emails only for invitations and display, encrypt at rest through the database platform later (document), no personal data in logs or events (events carry IDs). Evidence API applies redaction obligations from the decision before returning data.

## 11. Evidence, audit and forensic impacts

- New evidence-relevant records: identity decisions for consequential actions, role grants, session revocations, case membership changes, evidence access records, export requests and approvals.
- Access records are written append-only and forwarded through the outbox to the 2B custody path (`evidence.accessed.v1`). If 2B exposes a custody append interface, implement the consumer; otherwise the consumer is Blocked and the gap is recorded (records remain in `evidence_access_records`).
- Control-plane identity is a correlated signal, not proof of OS execution; the evidence API must display provenance confidence and coverage indicators from Phase 2 data unchanged.
- No AI agent identity receives evidence write, delete or export-approval capability.

## 12. Ordered implementation steps

1. Inspect prerequisites (section 2) and write the plan into `docs/planning/current.md`.
2. ADR: identity provider choice (Keycloak versus other approved OIDC provider; licensing, ARM64 images, memory footprint, MFA, back-channel logout, device grant, token exchange support) and token strategy (lifetimes, rotation, audience). Status Proposed with owner decision.
3. Add compose profile `identity`, realm configuration, bootstrap script for local secrets, `DEVELOPMENT.md` instructions.
4. Implement `identity` module: discovery, JWKS cache, validator with negative-test matrix, JIT users, sessions, revocation cache, back-channel logout, `/v1/me`.
5. Migrations for tenancy, memberships, grants, invitations, service identities, SSO seam, entitlements; RLS on each table; composite foreign keys including `tenant_id`.
6. Implement tenancy and service-identity endpoints with idempotency and outbox events.
7. Implement `authz`: matrix loader with schema validation, condition evaluators, `authorize`, `AuthorizationService.require`, decision logging; generate matrix tests.
8. Implement MFA step-up challenge and the entitlement provider and seat enforcement.
9. Implement the cross-tenant suite and the CI coverage script over the OpenAPI snapshot.
10. Implement `evidence`: `ForensicStoreClient` interface, live client against the actual 2B/2C interface, fixture client, cases, members, queries, timeline, custody, verifications, exports with approval, access records.
11. Remove the 3A test authenticator from all non-test wiring (keep only in tests if still used); prove with a test.
12. Real identity-provider flow tests with Playwright-driven PKCE login, refresh rotation and reuse rejection, logout, client credentials, device grant (if supported).
13. Regenerate OpenAPI snapshot and client, update docs, traceability, threat model, run all checks, open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- JWKS fetch failures: keep last good keys; exponential backoff; unknown `kid` fails closed with `TOKEN_INVALID`.
- Forensic store unavailable: evidence endpoints return 503 `FORENSIC_STORE_UNAVAILABLE`; no partial pages pretending completeness.
- Concurrency: role grants and seat counting run in a serializable transaction or with a row lock on the organization to prevent over-allocation; membership uniqueness constraints prevent duplicates.
- Idempotency: invitations, case creation, export requests and approvals require `Idempotency-Key`; approval is single-use (state transition guarded by `WHERE status = 'pending_approval'`).
- Revocation cache: per-process LRU with TTL at most 30 seconds; correctness bound documented (3B-N03).
- Performance: load principal grants once per request with a single indexed query; indexes verified with `EXPLAIN` output recorded in the PR for membership, grant and evidence access queries.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Token validator negative matrix; condition evaluators; `authorize` purity (same input same output); matrix loader rejects unknown roles or actions | Local mock (in-process issuer) |
| Generated matrix | Every role x action, each condition toggled; separation of duties; no self-elevation | Local and CI |
| Integration | RLS on all new tables; membership, invitations, seat limits; service identity with client credentials; session revocation timing with fake clock; audit chain verification | Local Docker Compose and CI service containers |
| Cross-tenant | For every OpenAPI operation: tenant A principal against tenant B resource returns 404; list endpoints never include B rows; NATS consumer drops mismatched tenant envelopes | Local and CI; coverage script enforced |
| Identity provider flows | Playwright-driven PKCE login with synthetic user; refresh; reuse of rotated refresh token rejected; logout and back-channel logout; MFA step-up path with generated TOTP seed; device grant if supported | Local identity provider container (label "real IdP, synthetic users") |
| Evidence | Case scoping; raw access needs fresh MFA; access record written per read and read fails if record write fails; export approval by different principal; no mutation endpoints | Fixture-backed (label) and live against 2B if merged (label) |
| Security | Log redaction (3B-N08); enumeration resistance; oversized filters; injection strings in filters | Local and CI |
| Property | Matrix evaluation monotonicity checks (removing a role never grants more); canonical query hash stability | Local |

## 15. Reproducible commands (placeholders until scripts exist)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity up -d keycloak
pnpm --filter @agentforge/api-gateway idp:bootstrap      # generates local-only secrets into an ignored file
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway test
pnpm --filter @agentforge/api-gateway test:authz-matrix
pnpm --filter @agentforge/api-gateway test:cross-tenant
pnpm --filter @agentforge/api-gateway test:integration
pnpm --filter @agentforge/api-gateway test:idp-flows      # needs the identity profile running
pnpm --filter @agentforge/api-gateway test:evidence -- --store=fixture
pnpm --filter @agentforge/api-gateway test:evidence -- --store=live   # only if 2B is merged
pnpm contracts:export && pnpm contracts:check
pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity down -v
```

## 16. CI, documentation and traceability updates

- CI: extend the control-plane job with matrix, cross-tenant coverage script, redaction tests and in-process issuer suites; add identity-provider flow tests only if reliable on hosted runners.
- Docs: `docs/api/conventions.md` (auth errors, step-up challenge), `docs/architecture/trust-domains.md` (identity boundary, service identities), `docs/architecture/module-map.md`, `docs/security/threat-model.md` (3B rows and residual IdP risk), `docs/commerce/entitlements-and-billing.md` (seam status), `DEVELOPMENT.md` (identity profile, synthetic users), `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, ADRs.

## 17. Acceptance criteria and definition of done

- [ ] 3B-F01 to 3B-F20 implemented and tested; 3B-N01 to 3B-N08 measured and recorded.
- [ ] Exhaustive permission matrix passes; actual case count reported.
- [ ] Cross-tenant suite covers 100 percent of OpenAPI operations (script output attached).
- [ ] Real identity-provider flows pass locally (PKCE login, refresh with rotation and reuse rejection, logout, revocation bound, client credentials, MFA step-up), labeled as local container results.
- [ ] Evidence API is read-only, case-scoped, audited; live integration result recorded as PASS or BLOCKED with reason.
- [ ] Entitlement seam implemented with `manual_dev` only; no client-settable entitlements.
- [ ] Test authenticator unreachable outside tests.
- [ ] OpenAPI snapshot, client, docs, ADRs, traceability and changelog updated; secret scan clean; CI green on the head SHA; PR merged or blocker reported.

## 18. Review, rollback and known limitations

- Review focus: validator negative matrix completeness, RLS on every new table, condition logic for SoD and self-elevation, evidence access fail-closed path, absence of evidence mutation.
- Rollback: revert PR; migrations are additive; forward-fix plan per migration; local volumes can be dropped.
- Known limitations: synthetic identities only; MFA verified with generated TOTP in a local container; SSO and SCIM are seams; service identity credential rotation is manual through realm configuration; live evidence access depends on 2B; export generation depends on 2C.

## 19. Owner decisions to surface

Identity provider (Keycloak or another approved OIDC provider): to be decided (owner) via ADR. Production identity hosting and region: to be decided (owner), not before Phase 9 or 13. Role catalogue changes after review: owner approval required. Plan codes and quotas for 14C: to be decided (owner); Phase 3 uses opaque development codes only.

## 20. Git delivery

Branch `feat/identity-authorization-evidence-api`. Use the PR template with requirement IDs and results labeled by environment (in-process issuer, local identity provider container, fixture versus live evidence store). Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify merge and record SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks. If blocked, leave open and report the blocker and next action. Never report a pending PR as merged. Stop at the 3B boundary; the Phase 3 gate is a separate session.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<YYYY-MM-DD>-phase-3b-identity-authz-evidence.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record files changed, ADRs, requirement IDs, commands with exit codes by environment, matrix case count, cross-tenant coverage output, measured NFRs, blocked items (for example live evidence or export primitive), security and evidence impacts, owner decisions, PR URL and merge SHA, and the next step: the [Phase 3 gate session](03-identity-control-plane.md) with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/03-identity-control-plane.md and prompts/03b-identity-authorization-evidence-api.md completely. Execute only 3B (OIDC identity, sessions, tenancy and membership, service identities, RBAC/ABAC with permission matrix and cross-tenant tests, MFA/SSO seams, evidence API with case-scoped access, entitlement seams) using local Docker Compose services and synthetic identities, validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 3B boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
