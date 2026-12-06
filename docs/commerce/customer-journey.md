# Customer journey

| Field | Value |
|---|---|
| Status | Draft planning document. The Phase 0A journey exists as static explanatory pages in the local preview. The Phase 14 journey is not implemented. |
| Date | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner); legal and tax review required before launch |
| Implementation phases | Phase 0A (website, explanatory states), Phase 3B (shared identity and entitlement seam), Phase 14A (website integration), Phase 14B (docs, status, support), Phase 14C (accounts, checkout, entitlements), Phase 14D (signed downloads), Phase 14E (end-to-end launch readiness) |
| Decision records | [ADR-0002](../adr/ADR-0002-website-first-sequencing.md), [ADR-0004](../adr/ADR-0004-public-website-stack.md), [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md) |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) FR-WEB-010 to FR-WEB-014, FR-WEB-030, FR-WEB-038, FR-IDN-008, FR-COM-001 to FR-COM-011, NFR-COM-001, NFR-COM-002, FR-REL-001 to FR-REL-006, FR-DOC-001 to FR-DOC-004, CON-004, CON-015, ASM-006, ASM-007 |
| Related | [Site map](site-map.md), [entitlements and billing](entitlements-and-billing.md), [release distribution](release-distribution.md), [public docs boundary](public-docs-boundary.md), [threat model section 6.11](../security/threat-model.md#611-commerce-and-entitlements), prompts [14](../../prompts/14-commercial-saas-launch.md), [14a](../../prompts/14a-public-website-design.md), [14c](../../prompts/14c-commerce-account-entitlements.md), [14e](../../prompts/14e-commercial-launch-readiness.md) |

> No payment provider is selected, no payment account exists and no prices are approved. The website collects no personal data. Development and acceptance use synthetic identities and payment sandbox fixtures only. No real charge, payment account, merchant registration, domain purchase or public launch happens without explicit owner authorization (CON-004).

## 1. Rules for every stage

These rules come from [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Account and commerce") and [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md). They apply to the website today and to every later surface.

1. **No silent data collection.** A page either leads to a working, owner-approved destination or explains that the destination is not available yet. No page pretends a submission succeeded (FR-WEB-012, FR-WEB-013).
2. **No raw card data.** Checkout uses the payment provider's hosted or tokenized flow. AgentForge never receives, stores or logs card numbers or security codes (FR-COM-002).
3. **Never grant an entitlement from a redirect.** The checkout return page shows "Payment processing" and changes nothing. Entitlements change only after verified provider state (FR-COM-005, NFR-COM-002).
4. **Signed webhooks with replay protection.** Signature verification over the raw body, a timestamp tolerance, deduplication by provider event ID, persistence before acknowledgement, and idempotent, durable processing (FR-COM-003, NFR-COM-001).
5. **Server-authoritative entitlements.** Only the control plane computes entitlements. The website, portal, IDE, CLI and extension display them and never decide them. Client claims are never trusted.
6. **Payment is not authorization.** A paid seat still needs the right role (RBAC) to perform an action.
7. **Spend is bounded before it is incurred.** Metered model and compute work reserves budget against a hard limit first (FR-COM-007).
8. **Honest labels.** Prices, currencies, quotas, trials and guarantees appear only after owner approval. Planned capabilities and unavailable downloads are labeled as such.

## 2. The journey today (Phase 0A)

The website is a local preview. Every step below is a real static page; none of them collects data, sets a cookie or calls a backend. The theme preference is the only value the site stores, in the browser's local storage.

```mermaid
flowchart LR
    HOME["Home /"] --> PRODUCT["Product pages /product/*"]
    HOME --> PREVIEW["Lifecycle section on the home page (illustrative demo)"]
    PRODUCT --> DOCS["Concept docs /docs/*"]
    PRODUCT --> PRICING["Pricing /pricing (planned tiers, no prices)"]
    HOME --> PRICING
    PRICING --> EA["Early access /early-access (not open, explains why)"]
    HOME --> SIGNIN["Sign in /signin (no accounts yet)"]
    PRODUCT --> DL["Download /download (all targets unavailable)"]
    ENT["Enterprise /enterprise"] --> CONTACT["Contact /contact (no channel yet)"]
    EA --> CHANGELOG["Changelog /changelog"]
    CONTACT --> CHANGELOG
```

| Step | Where | What the visitor sees | Data collected |
|---|---|---|---|
| Arrive | `/` | Positioning, lifecycle story, labeled concept previews and illustrative demos, plans preview, FAQ | None |
| Learn | `/product` and six capability pages; `/docs` concept pages | Capabilities with availability labels (planned or in development); concept documentation with no install commands | None |
| Compare | `/pricing`, `#compare` | Free, Pro, Teams and Enterprise as working plans; "Pricing not yet set"; comparison of intended capabilities; a callout "No checkout, no trials, no charges" | None |
| Register interest | `/early-access` (header button and "Request early access" in the call-to-action band) | Registration is not open; no waitlist; explains that collecting email addresses before there is a product, a privacy policy in effect and a deletion process would not be fair; points to the changelog | None |
| Sign in | `/signin` | Accounts are not open; there is no form; any AgentForge sign-in page seen before an announcement should be treated as suspicious | None |
| Talk to sales | `/enterprise` ("Talk to us") then `/contact` | No contact address or form is published; channels will be announced on the changelog with a privacy notice | None |
| Install | `/download` | Planned platforms for Forge IDE, Forge CLI and the VS Code extension, each unavailable; no links, checksums or commands | None |
| Get help | `/support`, `/status` | Support opens with the first release; status lists components as "Not operated" with no uptime data | None |
| Follow | `/changelog` | Dated entries for delivered work only | None |

Route details and the phase that makes each destination real are in the [site map](site-map.md).

## 3. The target journey (Phase 14)

`CLAUDE.md` section 1 describes the commercial journey that Phase 14 must deliver: shared OIDC identity across website, account portal, IDE, CLI and cloud; secure browser-based desktop authorization; organization invites and seats; plan selection; trials where approved; checkout, renewal, invoices and receipts, cancellation, downgrade, failed-payment recovery, refunds and support workflow; and account and data deletion.

```mermaid
sequenceDiagram
    autonumber
    actor V as Visitor (synthetic identity)
    participant W as Website (apps/website)
    participant ID as Shared OIDC identity
    participant CP as Customer portal (apps/customer-portal)
    participant P as Payment provider (sandbox, hosted checkout)
    participant C as Control plane (commerce module)
    participant R as Release distribution (14D)
    participant T as Forge IDE or CLI
    V->>W: Compare plans on /pricing (owner-approved catalog only)
    W->>CP: Sign up or sign in link
    CP->>ID: OIDC authorization (PKCE)
    ID-->>CP: Session, then organization created
    V->>CP: Select plan and seats (billing administrator)
    CP->>C: Create checkout session (idempotency key)
    C->>P: Server-side session creation
    V->>P: Pay on hosted page
    P-->>CP: Redirect shows payment processing, no entitlement change
    P->>C: Signed webhook
    C->>C: Verify signature and tolerance, dedupe, persist, then process
    C->>P: Fetch authoritative object when ordering is uncertain
    C->>C: Apply allowed transition, compute entitlements, emit outbox event
    CP->>C: Poll or subscribe to subscription status
    C-->>CP: Active plan and entitlements
    V->>W: /download renders signed release metadata
    V->>R: Download artifact (short-lived signed URL if gated)
    V->>T: Verify checksum and signature, install
    T->>ID: Browser-based desktop authorization
    T->>C: Entitlement check on use
    V->>CP: Usage, limits, invoices (provider-hosted)
    V->>CP: Downgrade or cancel (period end by default)
    C->>P: Scheduled reconciliation
```

| Stage | What happens | Owner phase | Main references |
|---|---|---|---|
| Discover and compare | `/pricing` renders the public plan catalog; prices and currencies appear only if owner-approved, otherwise "pricing to be announced" | 14C catalog, 14A website (14A-F10) | FR-COM-001, FR-WEB-011 |
| Register | Sign up through shared OIDC in the customer portal; create an organization; invite members | 3B identity, 14C portal (14C-F02) | FR-IDN-004, FR-IDN-008, FR-COM-008 |
| Checkout | Billing administrator selects plan version and seats; server creates a sandbox checkout session; customer pays on the hosted page | 14C | [Entitlements and billing, section 5.1](entitlements-and-billing.md#51-checkout), FR-COM-002 |
| Verify and activate | Signed webhook processed through the inbox; transition applied only from authoritative provider state; entitlements computed server-side; `entitlements.changed.v1` emitted | 14C | [Section 5.2](entitlements-and-billing.md#52-webhook-pipeline), [section 4](entitlements-and-billing.md#4-subscription-state-machine), FR-COM-003 to FR-COM-005 |
| Download and install | `/download` shows signed release metadata, checksums, SBOM and verification steps; the client verifies the update manifest, checksum and platform signature | 14D, 14A (14A-F06) | [Release distribution](release-distribution.md), FR-REL-001 to FR-REL-005 |
| Sign in from IDE and CLI | Browser-based desktop authorization against the shared identity; tokens kept in the platform's secure storage | 3B seam, 11B, 12, 14C | FR-IDN-008, FR-EXT-002 |
| Use | Metered model and compute usage with hard spend limits enforced before cost is incurred | 10A telemetry, 14C | FR-COM-007, FR-OBS-003 |
| Account views | Portal shows account, organization, seats, subscription, invoices and receipts (provider-hosted), usage and limits, connected environments, support | 14C, 14B support | FR-COM-009, FR-DOC-004 |
| Change and recover | Upgrade, downgrade (period end by default), cancellation, failed payment (past due, grace, suspended), refunds through support | 14C | [Section 4](entitlements-and-billing.md#4-subscription-state-machine), FR-COM-008 |
| Reconcile | Scheduled and on-demand reconciliation against the provider; discrepancies reported and audited | 14C | FR-COM-006 |
| Leave | Data export and account and data deletion, subject to retention and legal hold | 14C, privacy requirements | FR-PRV-* |
| Prove it end to end | Full sandbox journey with evidence and owner approvals | 14E | FR-COM-011 |

## 4. Acceptance gate

From [`CLAUDE.md`](../../CLAUDE.md) section 1, "Acceptance gate", quoted as written:

> **Acceptance gate:** demonstrate a sandbox visitor journey from home to plan comparison to registration and test checkout, verified webhook/entitlement activation, authorized signed test download/install/sign-in, account usage and billing views, downgrade/cancel/reconciliation and entitlement enforcement. Test mobile accessibility (target WCAG 2.2 AA), keyboard and reduced motion, link/search checks, docs examples, SEO, performance, payment failure/duplicate/reordered events, cross-tenant and privilege boundaries, client tampering, update rollback, data export/deletion and support/status behavior. Use synthetic identities and payment sandbox fixtures, real test evidence, and owner approval for public commercial launch. Track missing platform signing or payment-provider eligibility as blockers, not passed tests.

Phase 14E ([prompt 14e](../../prompts/14e-commercial-launch-readiness.md)) owns the end-to-end demonstration. Each result is reported as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE. If no eligible payment provider is confirmed (ASM-006), checkout and everything after it is BLOCKED. If code-signing credentials are not obtained (ASM-007), the affected download targets stay unavailable and the signed install step is BLOCKED for them.

## 5. Gap from today to target

| Stage | Today (Phase 0A) | Target | Blocked by |
|---|---|---|---|
| Plan comparison | Planned tiers, no prices | Approved public catalog | OD-11 prices, currencies, quotas (CD-02) |
| Registration | Explanation on `/early-access` and `/signin` | OIDC sign-up and portal onboarding | Phase 3B identity, Phase 14C portal, identity provider choice (OD-10) |
| Checkout | None | Sandbox hosted checkout | Payment provider selection and eligibility (OD-11, CD-01, ASM-006) |
| Entitlement | None | Server-authoritative, webhook-driven | Phase 14C |
| Download and install | All targets unavailable | Signed artifacts with verified install, update and uninstall | Phases 9A, 12C and 14D; signing programs (OD-12, ASM-007) |
| Docs, status, support | Concept docs; explanatory status and support pages | Approved public docs, real monitored status, support workflow | Phase 14B; documentation hosting (OD-14) |
| Public availability | Local preview only, `noindex` | Indexed public site | Production origin (OD-03) and owner launch approval |

## 6. Open owner decisions

Identifiers refer to the open decisions in [SRS-AF-001 section 14](../srs/SRS-AF-001.md#14-open-owner-decisions) (OD-*) and in [entitlements and billing section 14](entitlements-and-billing.md#14-open-owner-decisions) (CD-*). None is decided by this document.

| Decision | References |
|---|---|
| Payment provider and model (merchant of record or processor), including eligibility and settlement for a Ghana-based business | OD-11, CD-01, CON-015, ASM-006 |
| Prices, currencies and quotas per plan | OD-11, CD-02 |
| Tax handling, merchant jurisdiction and invoicing requirements (with legal and tax review) | OD-11, CD-08 |
| Trial availability and length | OD-11, CD-03 |
| Grace period, refunds, cancellation and downgrade timing | CD-04, CD-05 |
| Legal texts: privacy policy, terms of service and refund policy (with legal review) | OD-04, CD-05 |
| Early-access destination, privacy notice, consent and retention | 14A-F05 |
| Production origin and indexing date | OD-03 |
| Code-signing programs, release channels and artifact storage | OD-12 |
| Documentation hosting and reviewers | OD-14 |
| Public commercial launch | Owner approval recorded in Phase 14E |
