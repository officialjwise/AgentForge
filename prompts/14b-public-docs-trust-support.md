# 14B: Public documentation, trust center, status page and support workflow

## 1. Header

| Field | Value |
|---|---|
| ID | 14B |
| Title | Public docs site, trust center, status page and support workflow |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Public docs subset, trust claims, subprocessors, support commitments and status hosting are owner decisions. |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): the staff interface is the Platform Administration Console of 11C on the 3C API; support access uses the delegated-access contract |
| Parent phase | [Phase 14 overview and exit gate](14-commercial-saas-launch.md) (also read it) |
| Prerequisites | Phase 3 (identity, tenancy), Phase 10A (monitoring, synthetic probes), Phase 11A (component library), Phase 3C (administration API, delegated access) and Phase 11C (Platform Administration Console, `apps/admin`), hardened in Phase 13 M9; Phase 13 M10 (runbooks); [ADR-0012](../docs/adr/ADR-0012-public-documentation-boundary.md) |
| Estimated session count | 3 to 4 (S1 docs site and projection pipeline; S2 references, examples and search; S3 trust center and status page; S4 support workflow and validation). Estimate, not a commitment. |
| Environment class | Local macOS (primary); hosted CI for docs build, link and example checks. No Linux lab. |

## 2. Objective and outcome

Implement the "Customer documentation and operations" requirements of CLAUDE.md section 1: versioned quickstarts, IDE, CLI and extension setup, API, SDK and MCP references, supported models and backends, cloud setup, troubleshooting, security, privacy and forensic coverage limits, release notes and examples, with working search and navigation, validated examples and links, redaction of sensitive internal details, and publication of only an approved public-doc subset. Add a trust center that states only verified claims, a status page that "reports real monitored component health and dated incidents, not invented uptime", and a support workflow.

Outcome when done:

1. `apps/docs-site` builds an approved projection of `docs/public`, never of the private repository, with versioned content, search, navigation and validated links and examples. The build fails on boundary violations.
2. A claims registry backs every trust statement with internal evidence references and owner approval; the build fails on unapproved or expired claims.
3. A status page shows component health from real monitoring, dated incidents and an honest "monitoring not yet operational" state when data is missing.
4. A support workflow lets authenticated customers open and follow tickets in the customer portal and lets unauthenticated visitors use an approved contact path; support staff access tenant data only with consent and audit.
5. None of this is publicly deployed until the owner approves (14E).

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    ADR12["ADR-0012 public docs boundary"] --> S1["S1: docs site and projection pipeline"]
    C11A["11A: component library"] --> S1
    S1 --> S2["S2: references, examples, search, versions"]
    CON["packages/contracts public OpenAPI subset"] --> S2
    REL["12C and 14D release metadata"] --> S2
    S2 --> S3["S3: trust center and status page"]
    OBS["10A monitoring and probes"] --> S3
    S3 --> S4["S4: support workflow and validation"]
    IDN["3: identity and tenancy"] --> S4
    ADM["3C API and 11C console (hardened in 13 M9)"] --> S4
    S4 --> A14["14A wiring"]
    S4 --> E14["14E"]
```

Verify before starting:

- [docs/public/README.md](../docs/public/README.md) and the current contents of `docs/public/` (expected to be an empty projection at first); [docs/commerce/public-docs-boundary.md](../docs/commerce/public-docs-boundary.md) and ADR-0012 decisions.
- Public OpenAPI subset: whether `packages/contracts` marks public operations (for example an `x-public` extension) or needs that marker added.
- Capability registries for supported models (Phase 6A model gateway) and backends (Phase 4A/4D) and whether they expose a verification date.
- 10A probes and component health metrics; incident tooling from Phase 13 M10.
- Administration API and delegated-access contract from Phase 3C, console from Phase 11C, hardening status from Phase 13 M9; customer portal status from 14C (support UI lives in the portal).
- Owner decisions in [docs/planning/decisions.md](../docs/planning/decisions.md): docs hosting, status page hosting, support tooling (owned module or third-party helpdesk), email notifications provider, security contact address, subprocessors list.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (customer documentation and operations; architecture and sequencing: "Public docs are an approved projection of `docs/public`, not the private repository"), section 8 (forensic coverage limits, privacy) and section 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 14 overview](14-commercial-saas-launch.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0012](../docs/adr/ADR-0012-public-documentation-boundary.md), [ADR-0004](../docs/adr/ADR-0004-public-website-stack.md), [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md).
5. [docs/commerce/public-docs-boundary.md](../docs/commerce/public-docs-boundary.md), [customer-journey.md](../docs/commerce/customer-journey.md), [docs/public/README.md](../docs/public/README.md), [SECURITY.md](../SECURITY.md), [docs/api/conventions.md](../docs/api/conventions.md).
6. SRS sections `DOC`, `OBS`, `SEC`, `PRV`, `IDN` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Prompts [10a-observability.md](10a-observability.md), [13-enterprise-hardening-release.md](13-enterprise-hardening-release.md) (M7, M9, M10), [14a](14a-public-website-design.md), [14c](14c-commerce-account-entitlements.md), [14d](14d-download-release-distribution.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| S1, S2 docs site, references, search | `sonnet`, effort `high` | Well-scoped documentation tooling |
| S3 trust and status | `opus`, effort `high` | Claims integrity and monitoring semantics |
| S4 support workflow | `opus`, effort `high` | Tenant data access, consent, privacy |

Lower-cost alternative: `sonnet` at `medium` for content edits within the approved pipeline. Escalation triggers: boundary-check bypass, any trust claim without evidence, support access design changes: `opus` at `xhigh`.

Start: `claude --model sonnet --effort high` or `claude --model opus --effort high`; in session `/model <alias>`, `/effort <level>`, `/effort status`. `sonnet` needs Claude Code v2.1.284 or later, `opus` v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify, pin, no `latest`) |
|---|---|---|
| Docs site | Local macOS, CI | Next.js App Router with MDX (consistent with CLAUDE.md "Next.js/TypeScript/React and shared UI tokens"), static generation where possible, `@agentforge/ui` |
| Search | Build-time static index | Candidates: Pagefind (MIT) or FlexSearch (Apache-2.0); verify license and version; no hosted third-party search without owner approval |
| Reference generation | Local, CI | OpenAPI-based generator for the public subset; TypeScript and Python SDK doc generators consistent with those packages |
| Example validation | Local, CI | Extract tagged examples and run them against the local stack with mocked providers or recorded fixtures (labeled) |
| Status publisher | Local stack, approved staging | Reads ForgeObserve; writes static status output |
| Support module | Local stack | Control-plane module with Phase 3 authorization |
| Linux lab, Coolify VPS | Not used | Lab reserved for native Linux validation; VPS excluded |

**Hard boundaries:** no Coolify VPS access; no paid resources (hosting, email, helpdesk, status services) without owner approval; no public deployment; no invented uptime, incidents, certifications, customers or security contacts; no real secrets; no private repository content in public builds; no fabricated results.

## 7. Scope and explicit exclusions

In scope: docs site, projection and boundary pipeline, versioning, references, examples, search, trust center and claims registry, status page and publisher, support module and portal integration points, contact path for anonymous visitors (only to an approved destination).

Excluded: writing marketing pages (14A); billing support logic (14C provides billing data views; tickets may reference them); compliance certifications; public deployment; third-party helpdesk or status vendors without owner approval; email sending without an approved provider (in-portal notifications only until then).

## 8. Architecture and module boundaries

```mermaid
flowchart LR
    PRIV["Private repository docs"] -.->|"never included"| X["Excluded"]
    PUB["docs/public approved pages"] --> PROJ["Projection and boundary checks"]
    CLAIMS["Claims registry"] --> PROJ
    OAPI["Public OpenAPI subset"] --> REFS["Reference generation"]
    REFS --> PROJ
    PROJ --> SITE["apps/docs-site static build"]
    OBS["ForgeObserve probes and health"] --> PUBLISHER["Status publisher"]
    INC["Incident records via operator admin"] --> PUBLISHER
    PUBLISHER --> STATUS["Static status output"]
    PORTAL["Customer portal support UI"] --> SUP["Support module in control plane"]
    CONTACT["Approved anonymous contact path"] --> SUP
    OPS["Platform Administration Console (apps/admin) with delegated access"] --> SUP
```

- **`apps/docs-site`** reads only `docs/public/**` (and generated references). A projection step validates front matter and boundary rules before MDX compilation; the site has no runtime dependency on authenticated APIs.
- **Claims registry** lives under `docs/public/trust/` with public statements; internal evidence references point to private records and are stripped from the public build.
- **Status publisher** runs separately from the main platform so the status output remains available when the platform is degraded (hosting is an owner decision; until then local or staging only). It never computes uptime without recorded data.
- **Support module** is a bounded control-plane module (no new service unless an ADR justifies it) using Phase 3 authorization; the portal hosts customer UI; the Platform Administration Console (`apps/admin`, Phase 11C) hosts staff UI as panels added by this subphase.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-DOC-*`, `NFR-DOC-*`, `FR-OBS-*`, `FR-SEC-*`, `NFR-PRV-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 14B-F01 | Projection: only pages with front matter `status: approved` and `audience: public` are built; required fields validated (section 10) |
| 14B-F02 | Boundary checks fail the build on: links to repository paths outside `docs/public`, references to internal documents (constitution, prompts, planning, handoffs), internal hostnames, private IP ranges, secret-like patterns, personal data patterns, unapproved claims, images without provenance |
| 14B-F03 | Versioned docs per product release line (version list from release metadata), version switcher, "latest" canonical, banners for older versions |
| 14B-F04 | Content set: getting started; quickstarts for Forge IDE, CLI and extension setup; concepts (lifecycle, modes, approvals, evidence and coverage); API reference from the public OpenAPI subset; SDK references; MCP server and tool reference with permissions; supported models and backends generated from capability registries with verification dates; cloud setup; troubleshooting; security and privacy; forensic coverage limits stated honestly (observed hooks, unsupported environments, uncertainty, no legal admissibility claims); release notes from 14D; tested examples |
| 14B-F05 | Search: static index of approved pages only; keyboard-accessible dialog; results show version |
| 14B-F06 | Link validation (internal anchors, external allowlist) and example validation (tagged code blocks executed or schema-validated); failures fail CI |
| 14B-F07 | Trust center: pages generated from the claims registry by category (data protection, access control, evidence integrity, tenancy, subprocessors, vulnerability disclosure, availability, certifications); each statement shows its last review date; no certification claims without an independent audit report referenced internally |
| 14B-F08 | Status page: components (website, docs, customer portal, Forge Web, API, managed execution backends, model gateway including upstream provider dependency, downloads and updates, billing), states (operational, degraded, partial outage, major outage, maintenance, no data), active and past incidents with dated updates, data freshness timestamp, "monitoring not yet operational" when no data source is live |
| 14B-F09 | Uptime figures only when computed from recorded monitoring data over a stated window with methodology; hidden until the owner-approved minimum window of data exists |
| 14B-F10 | Incident authoring through the Platform Administration Console by on-call roles, with review before publication and immutable history of updates |
| 14B-F11 | Support tickets: create, view, comment, close for authenticated customers in the portal; categories (technical, billing, account, security, data request); attachments with size and type limits and malware scanning hook; secret-pattern detection that warns before submission |
| 14B-F12 | Support staff workflow: triage, assignment, internal notes, status transitions; tenant data access only through a time-bound customer consent grant, fully audited; security reports routed per [SECURITY.md](../SECURITY.md); data export and deletion requests routed to the 14C account workflow |
| 14B-F13 | Anonymous contact path only to an approved destination with privacy notice, consent, retention statement and abuse protection; otherwise the explanatory state remains |
| 14B-F14 | Response-time targets displayed only if owner-approved, labeled as targets, not guarantees |
| 14B-F15 | Support access to tenant content uses only the 3C delegated-access contract: the customer issues a consent grant (purpose, resource scope, expiry) from the portal and can revoke it; the Customer Support Agent role reads under their own staff identity through the tenant-data path, read-only, validated per request; no customer credential is issued and no customer is impersonated; diagnostics bundles and support exports use fixed operational-metadata schemas (FR-ADM-012, FR-ADM-029) |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 14B-N01 | WCAG 2.2 AA target on docs, trust and status pages and the support UI: zero serious or critical axe violations; keyboard search and navigation | Automated plus manual |
| 14B-N02 | Docs build fails on every boundary fixture violation (negative tests) | CI |
| 14B-N03 | Zero broken internal links; all tagged examples pass | CI |
| 14B-N04 | Status output remains served when the platform stack is stopped (local test) | Local |
| 14B-N05 | Status data freshness shown; stale data beyond the threshold switches components to "no data" | Unit and integration |
| 14B-N06 | Support module: zero cross-tenant ticket access; every staff access to tenant data has a consent grant and audit record | Tests |
| 14B-N07 | Docs pages meet the performance budget in [docs/design/performance-budget.md](../docs/design/performance-budget.md) (docs section to be added); measured values recorded | Measured |

## 10. Contracts, domain models, serialization and versioning

Docs page front matter:

```yaml
title: "Install the Forge CLI"
status: approved            # draft | in_review | approved | retired
audience: public
product: cli                # ide | cli | extension | platform | api
versions: ["<release line>"]
owner: "<role>"
approved_by: "<owner approval record ID>"
approved_at: "<ISO 8601 date>"
last_verified_at: "<ISO 8601 date>"
claims: []                  # claim IDs referenced on this page
examples: ["cli-install-verify"]
```

Claims registry entry (public build strips `evidence_refs`):

```yaml
- claim_id: "evidence-hash-sha256"
  category: "evidence-integrity"
  statement: "<public sentence, owner approved>"
  evidence_refs: ["<internal test report or ADR reference>"]
  verified_at: "<date>"
  verified_by: "<role>"
  approved_by: "<owner approval record ID>"
  approved_at: "<date>"
  review_by: "<date>"
  status: approved          # draft | approved | expired | withdrawn
```

The examples above show structure only; they are not approved content.

Status model: `Component { id, name, description, dependsOn[] }`, `ComponentState { componentId, state, source, observedAt }`, `Incident { id, title, components[], impact, status (investigating, identified, monitoring, resolved), updates[{ at, text, author_role }], startedAt, resolvedAt }`. Published output is versioned JSON plus static HTML.

Support model: `Ticket { id, tenantId (server-derived), requesterId, category, severity, subject, status, createdAt, updatedAt, assignee?, consentGrantId? }`, `TicketMessage { id, ticketId, authorType (customer, staff, system), body, attachments[], createdAt }`, `ConsentGrant { id, tenantId, grantedBy, scope, expiresAt, revokedAt? }`. Ticket states: `new`, `triaged`, `waiting_on_customer`, `waiting_on_agentforge`, `resolved`, `closed`. Contracts live in `packages/contracts`; migrations follow CLAUDE.md section 12.

Versioning: front matter schema and claims schema carry versions; the projection rejects unknown major versions. Docs versions follow release lines from 14D; retired versions stay available with a banner unless the owner decides otherwise.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Fake incident or status update | Incident authoring only by authorized on-call roles with review; publisher signs or checksums output | Authorization tests |
| T | Unapproved content slips into public docs | Projection only from approved front matter; PR review; boundary checks | Negative fixtures |
| R | Disputed support access to tenant data | Consent grants and audit records | Audit tests |
| I | Internal details, secrets or personal data in docs, tickets or status | Boundary checks, secret-pattern warnings, attachment scanning, redaction, least-privilege staff roles | Fixtures with canary secrets |
| D | Search index or contact form abuse | Static search; rate limits and abuse checks on contact | Abuse tests |
| E | Staff exceed role; customer accesses another tenant's tickets | Tenant-scoped authorization, staff roles from Phase 3C | Cross-tenant tests |

Privacy: support data minimized and retained per Phase 13 M8 policy; contact submissions only with consent; no third-party scripts on docs or status pages without owner approval.

## 12. Evidence, audit and forensic impacts

- Claims registry entries link to internal evidence (gate handoffs, test reports, audits); expiry forces re-verification.
- Incident records and their updates are immutable history with author roles and timestamps; they can be correlated with ForgeObserve data and, where relevant, forensic cases.
- Support access grants, staff data access, ticket transitions and data-request routing are audited.
- Public forensic documentation states coverage limits and uncertainty consistent with CLAUDE.md section 8 and never claims legal admissibility.

## 13. Ordered implementation steps and file layout

1. **S1:** ADR updates (docs stack, hosting proposal, search choice); scaffold `apps/docs-site`; projection and boundary checker with negative fixtures; navigation and layout using `@agentforge/ui`.
2. **S2:** public OpenAPI marker and reference generation; SDK and MCP references; capability-registry-driven models and backends pages; versioning; example extraction and test harness; search index.
3. **S3:** claims registry and trust pages; status model, publisher and static output; incident authoring integration in the operator console.
4. **S4:** support module (contracts, migrations, authorization, consent grants, attachments, audit); portal integration points for 14C; anonymous contact path if approved; full validation and evidence.

```text
apps/docs-site/
  package.json                  # @agentforge/docs-site
  next.config.ts
  app/[version]/[...slug]/page.tsx
  src/projection/{frontmatter.ts,boundary.ts,claims.ts}
  src/search/build-index.ts
  src/references/{openapi.ts,sdk.ts,mcp.ts,capabilities.ts}
  tests/{projection,boundary-negative,links,examples,a11y}/
docs/public/
  README.md                     # existing
  getting-started/  quickstarts/  concepts/  reference/  security/  troubleshooting/  release-notes/  trust/claims.yaml  assets/
tools/status-publisher/         # or the location chosen in the ADR
services/<control-plane>/src/support/   # placement per actual Phase 3 module layout
tests/examples/                 # extracted example harness
```

Match actual repository layout for the control-plane module; do not create a new service without an ADR.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Projection errors are aggregated and reported with file and line; the build fails rather than skipping content silently.
- Example runs use bounded timeouts; flaky examples are fixed, not retried until green.
- Status publisher: missing or stale sources produce "no data"; publication is atomic (write, verify, switch); the last good output stays served on publisher failure, with its timestamp visible.
- Support: ticket creation and messages use idempotency keys; attachment uploads are resumable or atomic; concurrent staff updates use version checks; consent grants expire automatically.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Front matter and claims validation, boundary rules (positive and negative fixtures), status state mapping, uptime computation on fixture data, ticket state machine, consent grant expiry | Mock |
| Integration | Reference generation from the real public OpenAPI subset; example harness against the local stack with mocked providers; status publisher reading ForgeObserve; support module with Phase 3 authorization | Live local stack (labeled) |
| End-to-end | Docs navigation, version switch, search; trust pages; status page with platform stopped; portal ticket lifecycle; staff triage with consent; anonymous contact (if approved) | Live local stack |
| Security | Cross-tenant tickets, staff role limits, consent bypass attempts, secret canaries in tickets and docs, attachment type and size limits | Live local stack |
| Accessibility | axe on docs, trust, status and support UI; keyboard search | Local |
| Links and examples | Full link check; all tagged examples | CI |

## 16. Reproducible commands

```bash
pnpm --filter @agentforge/docs-site dev            # (new) proposed port 3300; confirm free
pnpm --filter @agentforge/docs-site build          # (new) runs projection and boundary checks
pnpm --filter @agentforge/docs-site test           # (new)
pnpm --filter @agentforge/docs-site test:links     # (new)
pnpm --filter @agentforge/docs-site test:examples  # (new) needs the local stack
pnpm test:support                                  # (new) support module suites
node tools/status-publisher/publish.mjs --source local --out .status-out   # placeholder
```

## 17. CI, documentation and traceability updates (same change)

- CI: docs build with boundary checks and negative fixtures, link check, example tests that can run with fixtures, search index build, support module tests, status publisher unit tests.
- Docs: ADR-0012 status and ADR updates; [docs/public/README.md](../docs/public/README.md) (contribution and approval process); [docs/commerce/public-docs-boundary.md](../docs/commerce/public-docs-boundary.md); runbook updates for incident publication; [SECURITY.md](../SECURITY.md) (public disclosure process if approved); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-14/14b/`.
- Traceability: `DOC`, `OBS`, `SEC`, `PRV` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Docs site builds only approved `docs/public` content; all negative boundary fixtures fail the build as intended.
- [ ] Versioned quickstarts, references, models and backends pages, troubleshooting, security and coverage-limits pages exist as approved content or are listed as pending owner approval.
- [ ] Search, links and examples PASS.
- [ ] Trust center generated from the claims registry; no claim without evidence and owner approval.
- [ ] Status page shows real monitored data or "monitoring not yet operational"; stays available with the platform stopped; no invented uptime.
- [ ] Support workflow with tenant isolation, consent-gated staff access and audit PASS.
- [ ] Accessibility and performance results recorded.
- [ ] Docs, traceability, evidence and handoff updated; no public deployment.

## 19. Review, rollback and known limitations

Review: owner approval of public content, claims, subprocessors and support commitments; security review of support access and boundary checks. Rollback: revert PRs; unpublish pages by setting status to `retired` through review; status publisher can be paused while the last output stays served. Known limitations: hosting decisions pending, email notifications pending a provider, uptime hidden until enough data exists.

## 20. Git delivery

Branch: `feat/docs-site-trust-status` (or per session step). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. No public deployment, paid services or Coolify VPS access. Stop at the end of 14B.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-14b-docs-trust-status-support.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md): pages approved versus pending, boundary and example results, claims registry state, status data sources and their operational state, support workflow results, owner decisions pending, PR URLs and merge SHAs, recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/14-commercial-saas-launch.md and prompts/14b-public-docs-trust-support.md completely. Execute only 14B (next incomplete session step recorded in docs/planning/current.md): build the docs site as an approved projection of docs/public with boundary, link and example checks, the claims-backed trust center, the real-data status page and the support workflow, record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. No public deployment.
