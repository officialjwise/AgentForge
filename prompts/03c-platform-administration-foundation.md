# 3C: Platform administration foundation

| Field | Value |
|---|---|
| ID | 3C |
| Title | Platform administration foundation: staff identity, roles, approvals, audit, tenant administration, configuration, delegated access |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-08 (planning amendment DEC-PAM-01 to DEC-PAM-36; SRS-AF-001 version 0.8) |
| Parent phase | [Phase 3 overview and exit gate](03-identity-control-plane.md). 3C is inside the Phase 3 gate (DEC-PAM-09) |
| Prerequisites | 3A merged. 3B merged (identity provider, grant model, permission matrix, ABAC conditions, MFA step-up, audit chain, outbox). |
| Estimated sessions | 4 (1: staff realm, administration entry point, restricted database role, platform scope; 2: role matrix, action labels, approvals, single-operator mode, bootstrap, recovery; 3: platform audit chain, anchoring, tenant-trail reconciliation, tenant administration, configuration and flags, protective-control framework; 4: delegated access, break-glass, exports, authenticator controls, governance views, gate evidence) |
| Environment class | Local macOS with Docker Compose (PostgreSQL, NATS, identity provider); hosted Linux CI. No Linux lab. No cloud. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS.
- No paid resources, no hosted identity tenant, no VPN or access-proxy subscription, no hardware security keys, no public deployment.
- No real secrets, no real personal data, no real recovery material. Synthetic staff only (for example `owner@staff.example.test`). Development authenticators are virtual (software WebAuthn authenticators in tests); recovery anchors used in tests are generated per test run into ignored files and destroyed.
- The real custody arrangement for the recovery anchor is an owner decision (OD-18) and is never written into the repository.
- 3C is API first. Do not build a graphical administration interface; that is Phase 11C.
- No fabricated results. Record actual outputs, exit codes and commit SHAs.
- Do not install software or pull new images without Daniel's approval.

## 1. Objective and outcome

Give the platform a defined, least-privilege way to be operated, before any later phase needs "a platform administrator". When 3C is done:

- Platform staff authenticate in a staff-only realm with its own client, sessions and token audience. Customer tokens are rejected by the administration API and staff tokens by every customer API.
- An administration entry point of the existing control plane runs as a separate process with its own identity, database role, secrets and network binding. The customer process cannot reach it.
- The nine platform roles are enforced through a versioned, deny-by-default matrix, generated from one source and tested cell by cell.
- Every mutating administration action is labelled `routine` or class A, B, C or D, and the approval engine enforces what each label means, including governed single-operator mode.
- The one-time bootstrap ceremony and the governed recovery procedure exist and are tested, including their two invariants.
- Every administrative decision is in a hash-chained platform audit trail that is anchored outside the administration plane and reconciled with tenant audit trails.
- Tenant administration (suspend, reinstate, disable user, revoke sessions), versioned configuration and flags, and the protective-control framework work through the API.
- Delegated access and break-glass exist as primitives on the tenant-data path, with negative tests for expiry, scope and revocation.
- No platform role, Platform Owner included, can read tenant content, evidence or secrets; a negative database test proves it for every such table.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3B["3B Identity, tenancy, authorization, evidence API"] --> S1["3C.1 Staff realm, administration entry point, database role, platform scope"]
  S1 --> S2["3C.2 Role matrix, action labels, approvals, single-operator mode, bootstrap, recovery"]
  S2 --> S3["3C.3 Platform audit and anchoring, tenant administration, configuration, protective controls"]
  S3 --> S4["3C.4 Delegated access, break-glass, exports, authenticator controls, governance views"]
  S4 --> GATE{"Phase 3 exit gate"}
  S4 -.->|"defines the roles and approval records used by"| P5A["5A policy broadening approval"]
  S4 -.->|"administration API consumed by"| P11C["11C console"]
```

Verify before starting:

- 3B is merged: realm configuration, the grant model with RBAC and ABAC conditions (`approver_not_requester`, `no_self_elevation`, MFA freshness, grant expiry), the permission-matrix generator and its test suite, the audit chain and the outbox.
- How 3B stores grants, sessions and audit records, and how row-level security is applied. Record the actual tables; the restricted database role is defined against them.
- The import-boundary tooling of the repository and how 3A enforces module boundaries.
- `docs/adr/README.md` for the next free ADR number; [ADR-0016](../docs/adr/ADR-0016-administration-surface-and-api-boundary.md), [ADR-0017](../docs/adr/ADR-0017-platform-identity-roles-and-privileged-access.md) and [ADR-0018](../docs/adr/ADR-0018-platform-configuration-and-versioned-activation.md) and their current statuses.
- The identity provider's actual support for a second realm, WebAuthn and required-action policies, from its current documentation.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) (sections 1 customer documentation and operations, 3, 8, 9 enterprise readiness, 12), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), the latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md), [Phase 3 overview](03-identity-control-plane.md), [3B prompt](03b-identity-authorization-evidence-api.md), [platform administration record](../docs/security/platform-administration.md) (the authoritative role catalogue, action classes and matrix), [threat model](../docs/security/threat-model.md) (TH-14 to TH-19, R-14, R-18, section 10E), [trust domains](../docs/architecture/trust-domains.md), [SRS-AF-001](../docs/srs/SRS-AF-001.md) section 10.35 and NFR-ADM-001 to NFR-ADM-006, [decisions.md](../docs/planning/decisions.md) DEC-PAM-01 to DEC-PAM-10 and DEC-PAM-23, [deferred-capabilities.md](../docs/planning/deferred-capabilities.md) (DC-ADM entries).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high`; `xhigh` for session 2 (approval engine, single-operator mode, bootstrap, recovery) |
| Reason | Security-critical design in which a single wrong default gives one account the whole platform. |
| Lower-cost alternative | `sonnet` at `high` for generated matrix tests and repetitive endpoints after the approval engine is merged. |
| Escalation triggers | A matrix cell that the record and the code disagree on; an invariant that fails under concurrency; any design that would need a class C action to fall back to self-approval: switch to `fable` for a focused design review and surface the question to Daniel. |
| Start | `claude --model opus --effort high`; in session `/model opus`, `/effort high`, `/effort status`. |

[MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Component | Environment | Verify at implementation time |
|---|---|---|
| Staff identity realm | Local Docker Compose profile `identity` (the 3B container, second realm) | Realm isolation, WebAuthn policy, required actions and session settings from the provider's current documentation |
| Phishing-resistant authenticator in tests | Local, CI | A virtual WebAuthn authenticator (Playwright's CDP virtual authenticator or an equivalent library); no hardware |
| Administration entry point | Local second process of `services/api-gateway` (or the 3A service name actually in the repository) | Separate listen address, separate configuration and secrets file, separate database role |
| PostgreSQL roles and row-level security | Docker Compose, CI | Role without `BYPASSRLS`; explicit grants; default privileges do not leak new tables |
| In-process test issuer | Local, CI | From 3B; extended to mint staff-audience tokens for negative tests |
| Anchor target for audit chain heads | Local | A local append-only file target and the 2B development vault's submission interface if merged; the production target is OD-07 |
| Linux lab | Not used | Not applicable |

Memory budget on the 8 GiB Mac: as 3B (PostgreSQL 512 MiB, NATS 256 MiB, identity provider 1 GiB). The second API process is small; do not run the identity provider while the lab VM is building.

## 6. Scope and explicit exclusions

In scope: staff realm; platform scope in the grant model; administration entry point, database role and operator-port types; nine roles and the matrix; action labels and the approval engine; governed single-operator mode; bootstrap ceremony; governed recovery; staff authenticator controls; platform audit chain, anchoring and tenant-trail reconciliation; tenant administration; versioned configuration, flags and maintenance mode; protective-control framework; delegated-access and break-glass primitives; export schemas; governance views as API; evidence-health operator port (health only).

Excluded: any graphical console (11C); model, provider and routing activation (6A) and agent manifests (7B), for which 3C delivers only the generic versioned-activation and protective-control framework; fleet administration (4D, 9C); run and workspace operations (6B); policy defaults and tool-registry approval (5A), which consume the roles and approval records built here; support ticketing (14B); refunds, credits and plans (14C); release management (14D); the production access mechanism (OD-20), production custody (OD-18) and production authenticators (OD-17).

## 7. Architecture and module boundaries

```mermaid
flowchart TB
  subgraph CUST["Customer entry point (process A, role app_customer)"]
    CAPI["Customer API"]
    TDP["Tenant-data path: enforces delegated-access grants per request"]
  end
  subgraph ADMIN["Administration entry point (process B, role app_admin)"]
    AAPI["Administration API (own OpenAPI document)"]
    AZ["Platform authorization: matrix, conditions, action labels"]
    APR["Approval engine: classes, cooling-off, single-operator mode"]
    AUD["Platform audit chain and anchoring"]
    OPS["Operator ports: metadata and aggregate types only"]
  end
  IDP["Identity provider: customer realm | staff realm"]
  DB[("PostgreSQL: RLS; app_admin has no privilege on content, evidence or secret tables")]
  OUT["Outbox to tenant audit trail, with reconciler"]
  IDP --> CAPI
  IDP --> AAPI
  AAPI --> AZ --> APR --> OPS
  APR --> AUD
  OPS --> DB
  AUD --> OUT
  AAPI -.->|"issues and approves grants, never reads content"| TDP
  TDP --> DB
```

- One codebase, two entry points ([ADR-0016](../docs/adr/ADR-0016-administration-surface-and-api-boundary.md)). The customer process holds no administration credential.
- Administration modules import operator-port types only. A lint or import-boundary rule fails the build when an administration module imports a tenant-content type.
- Delegated access is enforced where content is served: the tenant-data path accepts a staff principal only with a live grant and validates purpose, scope and expiry on every request. The administration process never proxies content.
- Co-located modules, no new deployable service beyond the second entry point.

## 8. Requirements

Global IDs are in [SRS-AF-001](../docs/srs/SRS-AF-001.md); local IDs are for this prompt's tests and traceability.

| Local ID | Requirement | SRS |
|---|---|---|
| 3C-F01 | Staff-only realm with its own client, sessions and audience; customer token rejected by the administration API and staff token rejected by every customer operation, each with a typed error | FR-ADM-002 |
| 3C-F02 | Platform is a third grant scope; no tenant identifier, tenant role or claim confers a platform permission | FR-IDN-009 |
| 3C-F03 | Administration entry point as a separate process with distinct identity, database role, secrets, audience and network binding; own OpenAPI document and generated client | FR-ADM-018 |
| 3C-F04 | Nine-role catalogue in a versioned deny-by-default matrix generated from one source, evaluated on every administration request | FR-ADM-003 |
| 3C-F05 | Step-up with a fresh factor for every mutating action | FR-ADM-004 |
| 3C-F06 | No self-grant, self-widening or self-approval through the API; role-pair constraints at grant time; the only exceptions are `bootstrap` and `recovery`, recorded as such | FR-ADM-005 |
| 3C-F07 | Time-bound grants with expiry evaluated at decision time; staff session revocation on role change | FR-ADM-006 |
| 3C-F08 | Every mutating action carries exactly one label (`routine`, A, B, C, D) in the matrix source; the build fails for an unlabelled mutating route; listed action kinds can never be `routine` | FR-ADM-007 |
| 3C-F09 | Approval engine: class A executes at once with reason and review item; class B needs a different approver, or under single-operator mode a reason, cooling-off (configurable; no built-in production default; the owner-approved value is required before production activation, OD-17), out-of-band notification, cancellation and a retrospective-review item; class C needs a genuinely independent approver and is refused when none exists; class D is refused always | FR-ADM-007 |
| 3C-F10 | Single-operator mode ends for an action class when a second eligible approver exists and is not restored automatically when approvers decrease; class B is then refused until governed recovery restores it | FR-ADM-007, FR-ADM-011 |
| 3C-F11 | No standing access to tenant content, evidence, case data or secrets for any platform role; restricted database role; operator ports return metadata and aggregates only | FR-ADM-008 |
| 3C-F12 | Hash-chained platform audit trail for every decision, allowed or denied; chain heads anchored periodically outside the administration plane; offline verifier | FR-ADM-009, NFR-ADM-003 |
| 3C-F13 | A tenant-affecting action reaches the tenant's audit trail through the outbox with an idempotent consumer; a reconciler reports any action present in one trail and absent from the other | FR-ADM-009 |
| 3C-F14 | One-time bootstrap ceremony: deployment-level access, runs only when no Platform Owner exists, declares the initial role set, recorded in the chain; a second run is refused | FR-ADM-010 |
| 3C-F15 | Governed recovery: cannot be started from the console or administration API session; trust anchor verified; waiting period (configurable; no built-in production default; the owner-approved value is required before production activation, OD-18); out-of-band notification; cancellation; restores an owner grant or single-operator mode only; reads no tenant data | FR-ADM-011 |
| 3C-F16 | Invariants under concurrency: at least one active Platform Owner grant; nobody changes their own grants through the API | FR-ADM-005, FR-ADM-010 |
| 3C-F17 | Delegated-access contract: tenant-issued consent grant with purpose, resource scope and expiry, revocable, read-only; validated on every request at the tenant-data path under the staff principal's own identity; no customer credential issued, no impersonation | FR-ADM-012 |
| 3C-F18 | Break-glass as a class C grant on the same path: reason, independent approval, maximum duration (configurable; no built-in production default; the owner-approved value is required before production activation, OD-19), no automatic renewal, customer notification at once unless a recorded legal delay with expiry, authorized justification and review item | FR-ADM-013 |
| 3C-F19 | Suspend an organization (class A) with reason, tenant notification and no data destruction; reinstate (class B); the suspension event names the acting platform principal | FR-ADM-014 |
| 3C-F20 | Disable a user and revoke sessions (class A); reset a customer user's MFA enrollment only as class C; export and deletion requests follow the tenant's own workflow | FR-ADM-015 |
| 3C-F21 | Configuration and feature flags as immutable versioned revisions with schema, owner role and action label; a flag never expresses an authorization decision | FR-ADM-016 |
| 3C-F22 | Maintenance mode and announcements per surface or capability (Should) | FR-ADM-017 |
| 3C-F23 | Protective-control framework: a registry in which a later module registers a class A control and its governed reversal; 3C registers tenant suspension, user disable and session revocation | FR-ADM-028 |
| 3C-F24 | Exports (audit, diagnostics, support) use fixed schemas of operational metadata and are scanned for content and secret patterns before release | FR-ADM-029 |
| 3C-F25 | Staff authenticator enrollment, replacement and recovery: fresh existing factor or an approved recovery, notification to the account holder, audit | FR-ADM-030 |
| 3C-F26 | Governance views as API: approvals inbox, single-operator actions awaiting review, access review of grants, grants nearing expiry (Should) | FR-ADM-026 |
| 3C-F27 | Evidence-health operator port: vault and ingestion health only, no evidence content (Should; coverage part in 8A) | FR-ADM-024 |
| 3C-N01 | Negative database coverage: for every content, evidence and secret table the administration role is denied; a coverage script fails when a new table is not classified | NFR-ADM-001 |
| 3C-N02 | The administration entry point is not reachable from the customer process's network position or a public interface; the customer client and bundles contain no administration operation | NFR-ADM-002 |
| 3C-N03 | Every mutating administration route writes an audit record or the request fails; the trail verifies offline | NFR-ADM-003 |
| 3C-N04 | Phishing-resistant MFA required for every production staff role; a session authenticated with a weaker factor is refused for production roles | NFR-ADM-005 |
| 3C-N05 | Customer-API compromise containment: with the customer process's identity, database role and credentials, no administration action and no administration table write is possible | NFR-ADM-006 |
| 3C-N06 | Logs and audit records contain no token, secret, authenticator material or recovery material | NFR-PRV-002 |

## 9. Contracts, domain model, serialization and versioning

- **Matrix source.** One versioned file in `packages/contracts` (path decided from the 3B layout) lists actions with: identifier, label, roles and their verbs, conditions. The [platform administration record](../docs/security/platform-administration.md) section 6 is its human-readable projection; a check fails when they differ.
- **Entities (new tables, each with RLS or explicit role grants):** platform principal, platform grant (role, scope `platform`, expiry, origin `api | bootstrap | recovery`), approval request (action, label, proposer, approver, mode `dual | single_operator`, reason, cooling-off end, state), retrospective-review item, consent grant (tenant, issuer, staff principal or role, purpose, resource scope, expiry, revoked), break-glass grant (as consent grant plus approval, notification state, legal-delay record), configuration revision, flag revision, protective-control record, platform audit record, anchor record.
- **Approval request states:** `proposed → cooling_off → approved → executed`, with `cancelled`, `rejected`, `expired`, `refused_no_independent_approver`.
- **Errors (typed, stable codes):** wrong realm or audience; step-up required; self-action prohibited; approval required; independent approver unavailable; action prohibited; single-operator mode unavailable; grant expired; consent missing, out of scope, expired or revoked; bootstrap already done; recovery in waiting period.
- **Tenant suspension:** 3A defines the tenant status `suspended` and 3B the error code `TENANT_SUSPENDED`, but no earlier phase defines who sets that status. 3C defines the action, the acting platform principal, the approval record and the suspension and reinstatement events that carry them (DEC-PAM-23). The commerce-driven `suspended` subscription state of 14C is a different cause and is recorded as such.
- **OpenAPI:** a separate administration document, versioned; contract drift check in CI.
- Durations are configuration with the provisional values as defaults in development only; production values are owner decisions (OD-17 to OD-19).

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation in 3C |
|---|---|---|
| Spoofing | Customer token or forged staff token at the administration API (TH-14) | Realm, issuer, audience and algorithm validation; separate client; negative matrix |
| Spoofing | Attacker enrolls an authenticator on a staff account | Fresh existing factor or approved recovery; notification; audit (3C-F25) |
| Tampering | Privileged rewrite or truncation of the audit trail (R-18) | Hash chain; anchoring outside the administration plane; offline verifier; the limit documented |
| Repudiation | Operator denies an action | Every decision recorded with principal, reason, label and approval |
| Information disclosure | Operator or export reaches tenant content, evidence or secrets (TH-15) | Restricted database role; operator-port types; import-boundary rule; export schemas and scans |
| Information disclosure | Delegated access used beyond consent (TH-17) | Per-request validation of scope, expiry and revocation at the tenant-data path |
| Denial of service | Suspension or disable used against a legitimate tenant | Reason, notification, review item; reinstatement path; audit |
| Elevation of privilege | Self-grant, self-approval, bootstrap replay, recovery abuse (TH-16, TH-18) | Database constraints and conditions; one-time bootstrap; waiting period and cancellation; class C never self-approved |
| Elevation of privilege | Customer-API compromise reaches administration (TH-14) | Separate process, role, secrets and network binding (3C-N05) |

Personal data of staff (names, authenticator identifiers, notification addresses) is C2 and minimized. Recovery material is never logged.

## 11. Evidence, audit and forensic impacts

- The platform audit trail is an audit record, not forensic evidence. Chain heads are submitted for anchoring through the evidence submission interface when 2B is merged, or to the local anchor target otherwise; the label says which.
- No platform role gains an evidence-reader or evidence-writer identity. The evidence-health port returns counts and states only.
- A break-glass or delegated read is recorded in the tenant's audit trail and, where it touches a case, as a custody access record by the existing 3B evidence API rules.
- The statement "the chain prevents tampering" must not appear anywhere; the documented claim is tamper evidence plus external anchoring.

## 12. Ordered implementation steps

1. Read the 3B code and record the actual grant, session, audit and outbox structures.
2. Staff realm and client; staff-audience validation; cross-realm negative tests (3C-F01, 3C-F02).
3. Administration entry point, configuration, database role, default privileges, classification of every existing table; negative database coverage script (3C-F03, 3C-F11, 3C-N01, 3C-N05).
4. Matrix source with labels; generator; projection check against the record; cell-by-cell tests (3C-F04, 3C-F08).
5. Step-up, time-bound grants, grant-time constraints, invariants (3C-F05 to 3C-F07, 3C-F16).
6. Approval engine and governed single-operator mode, with a fake clock (3C-F09, 3C-F10).
7. Bootstrap ceremony and governed recovery as command-line procedures outside the API (3C-F14, 3C-F15).
8. Platform audit chain, anchoring, offline verifier, outbox consumer and reconciler (3C-F12, 3C-F13, 3C-N03).
9. Tenant administration and events; protective-control framework (3C-F19, 3C-F20, 3C-F23).
10. Configuration, flags, maintenance mode (3C-F21, 3C-F22).
11. Delegated access and break-glass on the tenant-data path (3C-F17, 3C-F18).
12. Export schemas and scans; authenticator controls; governance views; evidence-health port (3C-F24 to 3C-F27).
13. Slice threat model, documentation, traceability, gate evidence.

Stop and ask Daniel before: choosing anything that costs money; weakening any rule in the record to make a test pass; any change to the role catalogue or a class assignment.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Every mutating administration request carries an idempotency key; an approval executes its action once.
- The audit write and the action commit in one local transaction; if the audit write fails the action fails. The tenant-trail copy is eventually consistent through the outbox and is reconciled.
- The last-owner and no-self-grant invariants are enforced by constraints checked under a lock, and tested with concurrent requests.
- Cooling-off and waiting periods use the database clock and a fake clock in tests; a process restart during a period neither shortens nor loses it.
- If the anchor target is unavailable, anchoring is retried with backoff and the gap is visible in the governance view; administrative actions are not blocked by it, and the unanchored interval is reported.
- If the identity provider is unavailable, administration fails closed.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Label rules (kinds that can never be `routine`); approval state machine; condition evaluators; matrix loader rejects an unlabelled mutating action | Local mock |
| Generated matrix | Every action × nine roles × conditions; every W, X, P and A needs step-up; every cell not allowed is denied | Local and CI |
| Realm and audience | Customer token at every administration operation; staff token at every customer operation; wrong issuer, audience, algorithm | Local and CI (in-process issuer) |
| Database negative | For every table classified content, evidence or secret: the administration role is denied select, insert, update and delete; an unclassified table fails the script | Local Docker Compose and CI |
| Containment | From the customer process identity: no administration route reachable, no administration table writable | Local Docker Compose |
| Approval engine | Class A executes with review item; class B dual and single-operator paths with fake clock, cancellation and notification record; class C refused with one operator; class D refused always; no automatic restoration when approvers decrease | Local and CI |
| Bootstrap and recovery | Second bootstrap refused; recovery cannot start from an API session; cancellation during the wait; invariants under concurrency | Local Docker Compose |
| Audit | Record for every mutating route (coverage script); chain verification offline; altered, removed and truncated records detected against an anchor; reconciler detects a missing tenant-trail entry | Local and CI |
| Delegated access and break-glass | Expired, out-of-scope and revoked grants refused at the point of access; write attempts refused; notification and legal-delay record | Local; fixture-backed tenant content (label) |
| Exports | Planted source text, token and key patterns never appear in any export | Local and CI |
| Authenticator | Virtual WebAuthn enrollment and step-up; enrollment without a fresh factor refused; weaker factor refused for production roles | Local identity provider container (label "real IdP, synthetic staff, virtual authenticator") |
| Property | Removing a role never grants more; an approval can never have proposer equal to approver unless recorded as single-operator class B | Local |

## 15. Reproducible commands (placeholders until scripts exist)

```bash
pnpm install --frozen-lockfile
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity up -d keycloak
pnpm --filter @agentforge/api-gateway idp:bootstrap -- --realm staff     # local-only secrets into an ignored file
pnpm --filter @agentforge/api-gateway db:migrate
pnpm --filter @agentforge/api-gateway test:admin-matrix
pnpm --filter @agentforge/api-gateway test:admin-db-negative
pnpm --filter @agentforge/api-gateway test:admin-approvals
pnpm --filter @agentforge/api-gateway test:admin-audit
pnpm --filter @agentforge/api-gateway test:delegated-access
pnpm --filter @agentforge/api-gateway admin:bootstrap -- --dry-run       # ceremony, synthetic owner
pnpm contracts:export && pnpm contracts:check
pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml --profile identity down -v
```

## 16. CI, documentation and traceability updates

- CI: extend the control-plane job with the administration matrix, the database negative coverage script, the audit coverage script and the contract drift check for the administration OpenAPI document.
- Docs: `docs/security/platform-administration.md` (status per section, never beyond the evidence), `docs/security/threat-model.md` (3C slice section; statuses of TH-14 to TH-19 only with evidence), `docs/architecture/trust-domains.md`, `docs/architecture/module-map.md`, `docs/api/conventions.md` (administration errors), `DEVELOPMENT.md` (staff realm, synthetic staff, bootstrap dry run), `docs/operations/` runbook for bootstrap and recovery without real custody details, `CHANGELOG.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, `docs/planning/deferred-capabilities.md`, ADR statuses.

## 17. Acceptance criteria and definition of done

- [ ] Cross-realm and audience negative tests pass for every administration and customer operation (3C-F01, 3C-F02).
- [ ] The administration entry point runs as a separate process with its own database role; the containment test passes (3C-F03, 3C-N05).
- [ ] The generated matrix suite passes for every action, role and condition, and the record's matrix equals the matrix source (3C-F04, 3C-F08).
- [ ] Class A, B, C and D behave as specified, including single-operator mode, its non-restoration and the refusal of class C with one operator (3C-F09, 3C-F10).
- [ ] Bootstrap runs once; recovery is governed; both invariants hold under concurrency (3C-F14 to 3C-F16).
- [ ] The database negative coverage script passes with every table classified (3C-F11, 3C-N01).
- [ ] Every mutating route is audited; the chain verifies offline; alteration and truncation are detected against an anchor; the reconciler works (3C-F12, 3C-F13, 3C-N03).
- [ ] Delegated access and break-glass pass their negative tests at the point of access (3C-F17, 3C-F18).
- [ ] Tenant administration, configuration and the protective-control framework pass their tests; every suspension and reinstatement names its acting platform principal (3C-F19 to 3C-F23).
- [ ] Exports carry no planted content or secret (3C-F24).
- [ ] Phishing-resistant MFA is enforced for production roles with a virtual authenticator in tests (3C-F25, 3C-N04).
- [ ] No graphical interface was added. No requirement is marked Verified without evidence; Should items not built are recorded in the deferred register.
- [ ] Slice threat model, traceability, changelog and handoff are updated; R-14 and R-18 are presented to Daniel for acknowledgment.

## 18. Review, rollback and known limitations

- Review focus: default privileges of the database role; every place a label is read; the clock handling of waiting periods; the recovery procedure.
- Rollback: migrations have a forward-fix plan; the administration entry point can be switched off without affecting the customer entry point.
- Known limitations to state: with one operator, class C actions are unavailable; single-operator decisions are one person's decisions (R-14); the audit chain is tamper-evident, not tamper-proof (R-18); the production access mechanism, custody and authenticators are undecided; virtual authenticators prove the flow, not a hardware property.

## 19. Owner decisions to surface

OD-17 (cooling-off, class B list, authenticator policy), OD-18 (recovery custody and waiting period), OD-19 (break-glass duration and legal-delay procedure), OD-20 (access mechanism and realm hosting), OD-07 (external anchoring target). Acceptance of ADR-0016, ADR-0017 and ADR-0018. Acknowledgment of R-14 and R-18.

## 20. Git delivery

Branch `feat/platform-administration-foundation`. Use the PR template with requirement IDs and results labelled by environment (in-process issuer, local identity provider container with virtual authenticator, fixture-backed tenant content). Delivery policy: inspect the actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record the SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks. If blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 3C boundary.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<YYYY-MM-DD>-phase-3c-platform-administration.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record files changed, ADRs, requirement IDs, commands with exit codes by environment, matrix case count, database negative coverage output, audit coverage output, blocked items, security impacts, owner decisions, PR URL and merge SHA, and the next step: the [Phase 3 gate session](03-identity-control-plane.md).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/03-identity-control-plane.md, docs/security/platform-administration.md and prompts/03c-platform-administration-foundation.md completely. Execute only 3C (staff realm, administration entry point and restricted database role, nine-role matrix with action labels, approval engine with governed single-operator mode, bootstrap and recovery, platform audit chain with anchoring and tenant-trail reconciliation, tenant administration, versioned configuration, delegated access and break-glass primitives, export controls), API only with no graphical interface, using local Docker Compose services, synthetic staff and virtual authenticators. Validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 3C boundary for the Phase 3 gate review.
