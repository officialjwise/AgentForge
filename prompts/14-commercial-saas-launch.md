# Phase 14: Commercial SaaS and public launch readiness (phase overview and exit gate)

## 1. Header

| Field | Value |
|---|---|
| ID | 14 |
| Title | Commercial SaaS and public launch readiness (phase overview and exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Pricing, legal, tax, payment provider, domain, compliance claims and any public launch are owner decisions (with legal review where applicable). |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | None (this is the phase overview) |
| Subphases | [14A: Integrate and refresh the existing 0A website](14a-public-website-design.md), [14B: Public docs, trust, status, support](14b-public-docs-trust-support.md), [14C: Commerce, customer portal, entitlements](14c-commerce-account-entitlements.md), [14D: Signed downloads, release channels, updates](14d-download-release-distribution.md), [14E: End-to-end commercial launch readiness](14e-commercial-launch-readiness.md) |
| Prerequisites | Phases 3, 9, 11, 12 and 13 (gates passed or open items listed as blockers); 14A may start after 11A |
| Estimated session count | 14A: 2 to 3. 14B: 3 to 4. 14C: 4 to 6. 14D: 2 to 4. 14E: 2 to 3. Estimates, not commitments. |
| Environment class | Local macOS (primary). Payment provider sandbox only after owner authorization; local fake provider before that. Hosted CI. AWS staging from Phase 9 only with approved budget. No Linux lab; never the Coolify VPS. |

This file owns the Phase 14 exit gate and shared context. Implementation happens in 14A to 14E.

## 2. Objective and outcome

Phase 14 delivers the full commercialization journey defined in CLAUDE.md section 1 ("Commercial SaaS ecosystem, public website and distribution"): integrate and refresh the existing Phase 0A website, versioned documentation, status, trust and support, a customer portal, sandbox checkout with subscriptions and server-side entitlements, metering and spending limits, signed download and update distribution, and an approved launch plan. CLAUDE.md is explicit that the public website built in Phase 0A "is not evidence that any of these backends already exist"; Phase 14 reconnects it to real identity, subscriptions, metering, signed downloads, approved docs, status and support, updates concept demonstrations with verified product assets, and completes the launch gates.

When Phase 14 is complete:

1. The existing `apps/website` (not a second site) shows verified product assets and accurate availability, and its sign-in, download, docs, status, support, contact, pricing and early-access entry points lead to real, approved destinations in a sandbox configuration.
2. `apps/docs-site` publishes an approved projection of `docs/public` with versioned quickstarts, references, search and validated examples; a trust center states only verified claims; a status page reports real monitored health; a support workflow exists.
3. `apps/customer-portal` and a bounded billing and entitlements module deliver plans, hosted sandbox checkout, signed webhooks with replay protection, idempotent processing, reconciliation, a subscription state machine, server-authoritative entitlements, metering, hard spend limits, seats, grace periods and billing RBAC.
4. Signed downloads with OS and architecture selection, channels, checksums, SBOM and license notices, update manifests, rollback and revocation exist for every claimed target.
5. The sandbox acquisition-to-install-to-billing journey is verified end to end with real test evidence; commercial and legal approvals are documented; and nothing is launched publicly without explicit owner approval.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    W11A["11A: shared components"] --> A["14A: integrate and refresh 0A website"]
    P3["3: identity and entitlement seams"] --> C["14C: commerce and entitlements"]
    P13["13: quotas, admin controls, hardening"] --> C
    P10A["10A: monitoring and usage telemetry"] --> B["14B: docs, trust, status, support"]
    P10A --> C
    P3 --> B
    P12C["12C: signed builds and manifests"] --> D["14D: downloads and distribution"]
    P9A["9A: provenance and signing"] --> D
    P11B["11B: VSIX"] --> D
    P6F["6F: CLI"] --> D
    B --> A
    C --> A
    D --> A
    A --> E["14E: launch readiness"]
    B --> E
    C --> E
    D --> E
    E --> GATE["Phase 14 exit gate"]
```

14A starts with integration work that needs only 11A (shared components, asset refresh plan, content audit) and finishes wiring once 14B, 14C and 14D provide real destinations. 14B, 14C and 14D can run in parallel after their own prerequisites.

Verify before any Phase 14 session:

| Prerequisite | How to verify | If missing |
|---|---|---|
| `apps/website` from 0A and its evidence | Read `apps/website/README.md`, route list, content and status model, [docs/evidence/phase-0a/README.md](../docs/evidence/phase-0a/README.md) | Stop; 14A depends on it |
| Commerce planning docs | [docs/commerce/site-map.md](../docs/commerce/site-map.md), [customer-journey.md](../docs/commerce/customer-journey.md), [entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md), [release-distribution.md](../docs/commerce/release-distribution.md), [public-docs-boundary.md](../docs/commerce/public-docs-boundary.md) | Record gaps; update in the subphase |
| ADRs | [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md), [ADR-0012](../docs/adr/ADR-0012-public-documentation-boundary.md) status and open owner decisions | Owner decisions pending are blockers for the dependent steps |
| Identity | Phase 3 OIDC supports the website sign-in redirect, portal, Forge Web, IDE, extension and CLI clients | 14A identity wiring and 14C blocked |
| Phase 13 gate | Quotas, admin controls, runbooks, staged release evidence | 14E blocked |

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (commercial SaaS ecosystem, public website and customer journey, distribution and updates, account and commerce, customer documentation and operations, architecture and sequencing, the Phase 0A brief including its acceptance gate and later-integration paragraph), sections 11 and 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [00a-public-website-first.md](00a-public-website-first.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. ADR-0002, ADR-0004, ADR-0005, ADR-0010, ADR-0011, ADR-0012 via [docs/adr/README.md](../docs/adr/README.md).
5. All `docs/commerce/` and `docs/design/` documents; [docs/public/README.md](../docs/public/README.md).
6. SRS sections `WEB`, `COM`, `DOC`, `REL`, `IDN`, `SEC`, `PRV` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Prompts [11](11-web-vscode-extension.md), [12](12-forgeide.md), [12c](12c-signed-builds-updates.md), [13](13-enterprise-hardening-release.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason | Lower-cost alternative | Escalation |
|---|---|---|---|---|
| Gate verification | `opus`, effort `high` | Cross-surface commercial journey, security and release evidence | `sonnet` at `high` for documentation reconciliation | Any entitlement bypass, payment-event handling flaw or cross-tenant billing access: `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits) or `opus` at `xhigh` |

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker; plan entitlements are not assumed. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Work | Environment | Notes |
|---|---|---|
| Website, docs site, customer portal, billing module | Local macOS | Next.js/TypeScript/React with shared tokens per CLAUDE.md; pnpm workspace |
| Payment flows | Local fake provider adapter first; provider sandbox only after the owner selects a provider and authorizes creating a sandbox account | No real charges, no live mode |
| Status monitoring | ForgeObserve (10A) on local stack or approved staging | No invented uptime |
| Release artifacts | 12C pipeline; approved private storage | No public channel without approval |
| Linux lab | Not used | Reserved for native Linux validation |
| Coolify VPS | Never | Excluded |

**Hard boundaries (restated):** no access of any kind to the Coolify VPS; no paid resources; no domain purchase; no live billing, real charges or payment account creation without explicit owner authorization; no public deployment, DNS change, search-indexing switch, public channel or public launch; no real secrets (provider sandbox keys only in ignored local configuration or a secret manager, never in the repository or client bundles); synthetic identities and fixtures only; no fabricated results, prices, customers, testimonials, certifications or uptime.

## 7. Scope and explicit exclusions

In scope: sections 2 and 13, split across subphases.

Owner decisions that gate parts of Phase 14 (record in [docs/planning/decisions.md](../docs/planning/decisions.md); never invent values): plan tiers (Free, Pro, Teams, Enterprise are working hypotheses), prices, currencies, quotas, trial availability and duration, taxes, merchant and payment provider and its eligibility for a Ghana-based business and settlement, jurisdiction and governing law, legal policies (terms, privacy, refunds, acceptable use, data processing), production domain and canonical origin, public docs subset, trust-center claims, subprocessors list, support channels and commitments, status page hosting, analytics and consent approach, signing certificates and declared platforms, launch date and communications.

Excluded: public launch itself; live billing; domain purchase; compliance certification claims without independent audit; storing raw card data; a second competing website; `services/billing` as a separate service unless an ADR justifies it.

## 8. Phase-wide architecture and module boundaries

```mermaid
flowchart LR
    V["Visitor"] --> SITE["apps/website: public site"]
    SITE --> DOCS["apps/docs-site"]
    SITE --> STAT["Status page"]
    SITE --> PORTAL["apps/customer-portal"]
    SITE --> RELAPI["Public release metadata endpoint"]
    PORTAL --> IDP["Shared OIDC identity"]
    APPW["apps/web: Forge Web"] --> IDP
    CLIENTS["Forge IDE, extension, CLI"] --> IDP
    PORTAL --> BILL["Billing and entitlements module"]
    BILL --> PSP["Payment provider hosted checkout"]
    PSP -->|"signed webhooks"| BILL
    BILL --> ENTS["Entitlement decisions"]
    ENTS --> CP["Control plane enforcement points"]
    RELAPI --> ART["Approved artifact storage"]
    STAT --> OBS["ForgeObserve monitoring"]
```

Rules:

- The public website, docs site and status page are separate deployables from the authenticated apps and from billing. Public surfaces call only explicitly public, read-only endpoints (plan catalog, release metadata, status) designed for anonymous access with rate limits.
- Public content never includes customer data, internal hostnames, private engineering documentation or unapproved claims.
- Billing is a bounded control-plane module by default (ADR-0010); a separate `services/billing` exists only if an ADR justifies it.
- Entitlements are decided server-side; clients never assert their own plan, seats or limits.
- Release metadata and artifacts come from the 12C pipeline; the website renders metadata, it does not host binaries.
- Shared OIDC identity across website sign-in, portal, Forge Web, IDE, extension and CLI, with secure browser-based desktop authorization.

## 9. Functional and nonfunctional requirements (phase level)

Detailed tables live in the subphases (areas `WEB`, `DOC`, `COM`, `REL`, `IDN`, `SEC`, `PRV`).

| Ref | Requirement | Verification |
|---|---|---|
| 14-P1 | One public website (the 0A site) integrated with real destinations | 14A route audit |
| 14-P2 | Every public claim maps to verified evidence and owner approval | Claims registry check (14B) |
| 14-P3 | No entitlement is granted from a redirect or a client claim; only from verified provider events or authorized admin actions | 14C tests |
| 14-P4 | Every downloadable artifact is signed, checksummed and verified on its claimed target | 14D matrix |
| 14-P5 | WCAG 2.2 AA target across public surfaces and portal, including mobile | Automated and manual results |
| 14-P6 | Sandbox journey verified end to end with real evidence | 14E |

## 10. Contracts and versioning (phase level)

Shared contracts in `packages/contracts`: plan catalog (public subset), entitlement decision API, usage and meter events, release metadata (shared with 12C manifests), status component and incident model, support ticket model, claims registry format. Public endpoints are versioned (`/v1/public/...` or as decided in [docs/api/conventions.md](../docs/api/conventions.md)) and backward compatible for clients in the field.

## 11. Security, privacy and trust boundaries (phase level)

| STRIDE | Threat | Control |
|---|---|---|
| S | Forged payment webhooks | Provider signature verification, timestamp tolerance, event ID dedupe |
| T | Client tampering with plan, price, seats or limits | Server-authoritative catalog and entitlements; hosted checkout |
| R | Disputed charges or cancellations | Durable provider event log, reconciliation, audit |
| I | Cross-tenant billing data; public pages leaking internals | Tenant-scoped billing RBAC; public-docs boundary checks |
| D | Abuse of public endpoints and contact forms | Rate limits, privacy-respecting abuse controls |
| E | Billing admin of one tenant acting on another; support staff overreach | Tenant-scoped roles; consent-based, audited support access |

Privacy: no external analytics or trackers without owner approval and consent management; no raw card data; minimal personal data in support and billing; account and data deletion with legal hold handling.

## 12. Evidence, audit and forensic impacts

Payment provider events, entitlement changes, seat changes, spend-limit enforcement, release publications and revocations, status incidents, support access to tenant data and content approvals are audited records with actor, time, reason and references. These are business and security audit records; they are kept distinct from forensic evidence but follow the same immutability expectations where applicable.

## 13. Ordered implementation (subphase order)

1. 14A part 1: content and asset audit of the existing site, refresh plan, shared components adoption.
2. 14B, 14C, 14D in parallel as prerequisites allow.
3. 14A part 2: wire real destinations, replace concept previews with verified assets, re-run full validation.
4. 14E: end-to-end sandbox journey, owner gates, launch checklist; stop before any public launch.

## 14. Error handling and recovery (phase level)

Public surfaces degrade gracefully (status page reachable when other services fail; download page shows "temporarily unavailable" instead of broken links). Billing processing is durable and idempotent with reconciliation as the backstop. Releases roll back through manifests. Every failure state has user-facing copy that is accurate and does not claim success.

## 15. Test plan for the exit gate

The gate is verified in 14E with the acceptance gate test list in section 18. Each subphase provides its own suites; 14E runs the end-to-end journey and aggregates evidence in `docs/evidence/phase-14/`.

## 16. Reproducible commands

Placeholders until the subphases create them:

```bash
pnpm --filter @agentforge/website test:e2e
pnpm --filter @agentforge/docs-site build          # (new, 14B)
pnpm --filter @agentforge/customer-portal test:e2e # (new, 14C)
pnpm test:commerce                                  # (new, 14C) fake provider and sandbox suites
pnpm test:journey                                   # (new, 14E) end-to-end sandbox journey
```

## 17. CI, documentation and traceability updates

CI jobs for each new app and module; link, accessibility and public-docs boundary checks; commerce test suites with the fake provider; no provider secrets in PR workflows. Update [docs/commerce/](../docs/commerce/site-map.md) documents, ADR-0010 to ADR-0012 statuses, [docs/public/README.md](../docs/public/README.md), [docs/traceability/matrix.md](../docs/traceability/matrix.md), [CHANGELOG.md](../CHANGELOG.md), [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).

## 18. Phase 14 exit gate and acceptance criteria

**Exit gate (CLAUDE.md section 11, verbatim in substance):** Sandbox acquisition-to-install-to-billing lifecycle verified, accessibility/security/release tests and documented commercial/legal approvals; no automatic public launch.

**Acceptance gate (CLAUDE.md Phase 0A section, reproduced in substance):** demonstrate a sandbox visitor journey from home to plan comparison to registration and test checkout, verified webhook and entitlement activation, authorized signed test download, install and sign-in, account usage and billing views, downgrade, cancel, reconciliation and entitlement enforcement. Test mobile accessibility (target WCAG 2.2 AA), keyboard and reduced motion, link and search checks, docs examples, SEO, performance, payment failure, duplicate and reordered events, cross-tenant and privilege boundaries, client tampering, update rollback, data export and deletion, and support and status behavior. Use synthetic identities and payment sandbox fixtures, real test evidence, and owner approval for public commercial launch. Track missing platform signing or payment-provider eligibility as blockers, not passed tests.

Gate checklist (verified in 14E):

- [ ] Journey steps each PASS with evidence, or recorded BLOCKED with the exact blocker (for example provider not yet selected, sandbox account not authorized, signing certificate missing).
- [ ] Accessibility, keyboard, reduced motion, link, search, docs-example, SEO and performance results recorded.
- [ ] Payment failure, duplicate, reordered and replayed event tests PASS.
- [ ] Cross-tenant, privilege and client-tampering tests PASS.
- [ ] Update rollback, data export and deletion, support and status behavior verified.
- [ ] Commercial, legal, tax, pricing and compliance approvals documented by the owner (or listed as open, keeping the gate open).
- [ ] Launch checklist complete; no automatic public launch, no domain purchase, no live billing without explicit owner approval.

## 19. Review, rollback and known limitations

Review: owner review of content, pricing presentation, legal drafts and launch checklist; independent security review of webhooks, entitlements and download integrity. Rollback: each subphase PR reverts independently; website wiring falls back to explanatory states; billing processing can be paused with events retained for replay; releases roll back through manifests. Known limitations: anything blocked on owner decisions or provider eligibility is recorded as Blocked, never as passed.

## 20. Git delivery

Branches: `feat/website-integration` (14A), `feat/docs-site-trust-status` (14B), `feat/commerce-entitlements` (14C), `feat/release-distribution` (14D), `chore/launch-readiness` (14E), `chore/phase-14-gate`. Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within the session scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Merging code is not launching: no production deployment, paid resources, public distribution, domain purchase, live billing, credential access or Coolify VPS access. Stop at the phase boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-phase-14-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md) and updates to [docs/planning/current.md](../docs/planning/current.md): journey matrix with PASS/FAIL/BLOCKED/NOT RUN per step and test class, owner approvals obtained and pending, evidence paths, PR URLs and merge SHAs, remaining blockers to a public launch, and the statement that no public launch occurred.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/14-commercial-saas-launch.md completely. Execute only the Phase 14 exit-gate verification (14A to 14E must already be merged): confirm the sandbox journey evidence, accessibility, security and release results and the documented owner approvals, record gaps as blockers, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. Do not launch anything publicly.
