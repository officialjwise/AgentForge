# 14C: Commerce, customer portal, subscriptions and server-authoritative entitlements

## 1. Header

| Field | Value |
|---|---|
| ID | 14C |
| Title | Customer portal, sandbox checkout, signed webhooks, subscription state machine, entitlements, metering, spend limits, seats and billing RBAC |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Payment provider, merchant model, Ghana-based business settlement eligibility, prices, currencies, taxes, trials, grace periods, refunds and legal policies are owner decisions (with legal and tax review). |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): the staff interface is the 11C console; financial adjustment thresholds; subscription state feeds the 9C-1 enforcement points; trial compute limits |
| Parent phase | [Phase 14 overview and exit gate](14-commercial-saas-launch.md) (also read it) |
| Prerequisites | Phase 3 (OIDC, tenancy, authorization, entitlement seams); Phase 6A (model usage and budgets); Phase 4C (runtime quotas); Phase 10A (usage telemetry); Phase 11A (component library, BFF pattern); Phase 13 M8 (quotas, spend-limit seam) and M9 (admin controls hardened); Phase 3C and Phase 11C (administration API and console); Phase 9C-1 where managed execution is offered (pre-commercial entitlements and reservations); [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md); [docs/commerce/entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md) |
| Estimated session count | 4 to 6 (S1 domain, ADR update, fake provider; S2 webhooks, inbox, state machine, reconciliation; S3 entitlements, metering, spend limits, seats; S4 customer portal; S5 provider sandbox adapter after owner authorization; S6 validation). Estimate, not a commitment. |
| Environment class | Local macOS (primary). Provider sandbox only after the owner selects a provider and authorizes sandbox account creation. No Linux lab. |

## 2. Objective and outcome

Implement the "Account and commerce" scope of CLAUDE.md section 1: onboarding, shared OIDC identity across website, account portal, IDE, CLI and cloud, secure browser-based desktop authorization, organization invites and seats, plan selection, trials where approved, checkout, renewal, invoices and receipts, cancellation, downgrade, failed-payment recovery, refunds and support workflow, and account and data deletion. Use payment-provider hosted or tokenized checkout and sandbox tests; never store raw card details. Implement signed webhooks, replay protection, idempotent durable processing, reconciliation, subscription state transitions, server-authoritative entitlements, metered model and compute usage, hard spending limits, seat lifecycle, grace periods and tenant-scoped billing RBAC. Never trust client claims, equate payment with authorization, or grant paid entitlements solely from a redirect. No real charges or payment account creation without explicit authorization.

Outcome when done:

1. A provider-neutral billing and entitlements module in the control plane (a separate `services/billing` only if ADR-0010 justifies it) with a deterministic local fake provider and, once authorized, a sandbox adapter for the owner-selected provider.
2. `apps/customer-portal` with account, organization, members and seats, plan selection, hosted checkout, subscription management, invoices and receipts (provider-hosted), usage and limits, spend limits, connected environments (read-only), support tickets (from 14B), data export and account deletion.
3. Entitlements decided server-side and enforced at every consumption point; usage metered idempotently; hard spend limits enforced before consumption.
4. Failure, duplicate, reordered, replayed and tampered inputs are tested and handled.
5. All of it runs in sandbox mode with synthetic identities; no live billing.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    ADR10["ADR-0010 and entitlements-and-billing.md"] --> S1["S1: domain model, migrations, fake provider"]
    IDN["3: OIDC, tenancy, authorization"] --> S1
    S1 --> S2["S2: webhooks, inbox, state machine, reconciliation"]
    S2 --> S3["S3: entitlements, metering, spend limits, seats"]
    MG["6A: model usage events"] --> S3
    RT["4C: runtime quotas"] --> S3
    Q13["13 M8: quota and spend-limit seam"] --> S3
    S3 --> S4["S4: customer portal"]
    UI["11A: components and BFF pattern"] --> S4
    SUP["14B: support module"] --> S4
    OWN["Owner: provider selected, sandbox authorized"] --> S5["S5: provider sandbox adapter"]
    S2 --> S5
    S4 --> S6["S6: validation and evidence"]
    S5 --> S6
    S6 --> E14["14E"]
```

Verify before starting:

- ADR-0010 status, decisions and open questions; [docs/commerce/entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md) (plan hypotheses, entitlement keys, metering model); [docs/commerce/customer-journey.md](../docs/commerce/customer-journey.md).
- Phase 3: identity provider clients (portal, Forge Web, IDE, CLI, extension), organization and membership model, invite flow, authorization engine, entitlement seam (interface or stub) and audit pipeline.
- Phase 6A and 4C: where token and compute budgets are enforced today and how usage is recorded; Phase 13 M8 quota definitions and spend-limit seam.
- Outbox/inbox utilities and NATS subjects from Phase 3; idempotency conventions in [docs/api/conventions.md](../docs/api/conventions.md).
- Owner decisions in [docs/planning/decisions.md](../docs/planning/decisions.md). If the provider is not selected or sandbox account creation is not authorized, S5 is **Blocked**; all other steps proceed with the fake provider and are labeled as such.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (account and commerce, customer documentation and operations, architecture and sequencing), section 3 (outbox/inbox, idempotent consumers, no exactly-once claims), section 5 (cost quotas and budgets), section 9 (usage limits, billing hooks), section 12 (API and database standards).
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 14 overview](14-commercial-saas-launch.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) and [docs/commerce/entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md) (primary references for this subphase); [customer-journey.md](../docs/commerce/customer-journey.md); [site-map.md](../docs/commerce/site-map.md).
5. [docs/api/conventions.md](../docs/api/conventions.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md).
6. SRS sections `COM`, `IDN`, `SEC`, `PRV`, `ENT` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Prompts [03-identity-control-plane.md](03-identity-control-plane.md), [03b](03b-identity-authorization-evidence-api.md), [06a-model-gateway.md](06a-model-gateway.md), [04c](04c-container-isolation-egress.md), [13](13-enterprise-hardening-release.md) (M8, M9), [11a](11a-design-system-forge-web.md), [14b](14b-public-docs-trust-support.md).
8. The selected provider's official documentation (webhook signatures, idempotency, test mode, hosted checkout, customer portal, tax features) read at implementation time with access dates, only after the owner selects the provider.

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| S1, S2 domain, webhooks, state machine | `opus`, effort `xhigh` | Security-critical correctness: ordering, idempotency, replay, entitlement integrity |
| S3 entitlements, metering, spend limits | `opus`, effort `xhigh` | Concurrency and enforcement across services |
| S4 portal | `opus`, effort `high` | BFF, step-up, RBAC in UI flows |
| S5 provider adapter | `opus`, effort `high` | Provider-specific signature and API details |
| S6 validation | `opus`, effort `high` | Adversarial testing |

Lower-cost alternative: `sonnet` at `high` for portal presentational work after S4 flows are merged. Escalation: design review of the state machine, webhook pipeline and spend-limit reservations with `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits) if available to you; any entitlement bypass or cross-tenant finding triggers that review.

Start: `claude --model opus --effort xhigh` (S1 to S3) or `--effort high`; in session `/model opus`, `/effort xhigh`, `/effort status`. Settings files accept effort up to `xhigh`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify, pin, no `latest`) |
|---|---|---|
| Billing module | Local macOS | TypeScript strict in the Phase 3 control-plane stack (NestJS with Fastify adapter per CLAUDE.md), PostgreSQL migrations, outbox/inbox, NATS JetStream |
| Fake provider | Local macOS, CI | Owned deterministic adapter with scenario scripts; test webhook secret generated per test run |
| Provider sandbox | Local macOS | Only after owner authorization; sandbox keys in ignored local configuration or the secret manager; never in the repository, client bundles, logs or chat |
| Customer portal | Local macOS | Next.js App Router, React 19, `@agentforge/ui`, BFF pattern from 11A |
| Property tests | Local, CI | fast-check (verify) for state-machine invariants |
| Linux lab, Coolify VPS | Not used | Lab reserved for native Linux validation; VPS excluded |

**Hard boundaries:** no Coolify VPS access; no paid resources; no live mode, real charges, real cards or payment account creation without explicit owner authorization; no raw card data ever touches AgentForge systems; no real secrets in the repository or client code; synthetic identities only; no fabricated prices, taxes or results.

## 7. Scope and explicit exclusions

In scope: sections 2 and 9.

Owner decisions (record in [docs/planning/decisions.md](../docs/planning/decisions.md); use configuration placeholders, never invented values): payment provider and merchant model (processor or merchant of record), eligibility for a Ghana-based business and settlement, plan tiers (Free, Pro, Teams, Enterprise are hypotheses), prices and currencies, trial availability and duration, tax handling, grace period lengths, proration, refund policy, seat rules (pending invites, downgrade below used seats), offline entitlement grace for desktop clients, billing record retention, cooling-off period for account deletion, dual-control requirements for manual overrides.

Excluded: live billing; storing card data; building our own payment page; tax calculation logic invented by us; public pricing publication (14A after approval); enterprise contract negotiation tooling beyond manual, audited enterprise grants; `services/billing` as a separate deployable without ADR justification.

## 8. Architecture and module boundaries

```mermaid
sequenceDiagram
    participant U as Customer browser
    participant P as Customer portal BFF
    participant B as Billing module
    participant X as Payment provider sandbox
    participant W as Webhook endpoint
    participant Q as Inbox worker
    participant E as Entitlement service
    U->>P: Choose plan ID
    P->>B: Create checkout for tenant and plan ID with idempotency key
    B->>B: Validate plan is purchasable, price from server catalog
    B->>X: Create hosted checkout session
    X-->>B: Session reference
    B-->>P: Redirect URL
    P-->>U: Redirect to hosted checkout
    U->>X: Pay with test card on provider page
    X-->>U: Redirect to success URL
    U->>P: Success page polls subscription state
    X->>W: Signed webhook event
    W->>W: Verify signature, timestamp window, dedupe event ID
    W->>B: Persist raw event to inbox, then acknowledge
    Q->>X: Fetch current object state
    Q->>B: Apply validated state transition
    B->>E: Recompute entitlement grants
    E-->>P: Subscription active, entitlements granted
```

Boundaries:

- **Billing module** (in the control plane per ADR-0010): plan catalog, billing accounts, subscriptions, provider event inbox, invoice mirror, reconciliation, seats, spend limits, usage aggregation, billing RBAC. It owns its tables; other modules access it only through its API and events.
- **Entitlement service** (same module or a sibling module): pure decision function over current grants plus usage, exposed as an internal API used by enforcement points; emits entitlement-changed events.
- **Enforcement points** stay in their owning modules (run creation, model gateway pre-authorization, runtime workspace creation, concurrency limits, storage, invites, feature gates, optional download gating) and call the entitlement API. They fail closed for paid features when the decision service is unavailable, and degrade explicitly (logged) for free-tier features.
- **Provider adapter** behind `PaymentProviderAdapter`; the fake adapter is the default in development and CI.
- **Customer portal** (`apps/customer-portal`) is a client using the BFF pattern; it never decides entitlements.
- **Platform Administration Console** (`apps/admin`, Phase 11C, on the 3C API) hosts reconciliation review and audited manual grants as panels added by this subphase.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-COM-*`, `NFR-COM-*`, `FR-IDN-*`, `NFR-SEC-*`, `NFR-PRV-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 14C-F01 | Versioned plan catalog: plan versions immutable once published; prices only from owner-approved configuration; public catalog view for 14A |
| 14C-F02 | Onboarding: sign up through shared OIDC, create organization, default plan per owner decision, invites |
| 14C-F03 | Hosted or tokenized checkout only; server creates the session from the server catalog; the client sends only a plan ID and seat quantity; the success redirect never grants entitlements |
| 14C-F04 | Webhook endpoint: raw body preserved; provider signature verified with constant-time comparison; timestamp tolerance window (default 300 s, configurable); event ID uniqueness; inbox persisted in the same transaction before acknowledgment; support for two active signing secrets during rotation |
| 14C-F05 | Inbox worker: fetch-on-notify (read the current provider object) or provider object versions to resolve ordering; stale events never regress state; illegal transitions recorded as discrepancies; bounded retries with backoff; dead-letter queue with operator view |
| 14C-F06 | Subscription state machine (section 10) with transitions only from verified provider facts, scheduled jobs (grace expiry) or audited admin actions |
| 14C-F07 | Reconciliation job: compares provider customers, subscriptions, invoices and refunds with local records on a schedule; auto-applies only through the normal event path; flags other discrepancies for operator review |
| 14C-F08 | Entitlement decisions: `decide(tenant, feature, quantity)` returns allowed, limit, remaining, reason and decision ID; grants derive from plan version, trial, enterprise grant or audited override with expiry |
| 14C-F09 | Enforcement at run creation, model invocation (reservation before the provider call), workspace creation and compute, concurrency, storage, seats on invite acceptance, feature gates, and downloads if the owner gates them |
| 14C-F10 | Metering: usage events (model tokens by model, compute seconds by size class, storage, runs) with idempotency keys derived from source event IDs; aggregation per tenant and period; integer minor units and exact decimal rates, never floating point for money; usage reported to the provider only if the owner chooses metered billing, idempotently |
| 14C-F11 | Hard spending limits: reserve, then commit or release; atomic reservation against remaining budget; denial with `budget_exceeded`; running work pauses at the next safe checkpoint when the limit is reached; soft threshold notifications at owner-approved percentages |
| 14C-F12 | Seats: quantity from the subscription; invite acceptance requires an available seat; removal frees a seat; downgrade below used seats follows the owner's rule; proration provider-side |
| 14C-F13 | Grace periods: `past_due` keeps entitlements during grace; expiry moves to `suspended` (paid features off, data retained per policy, read access kept); recovery returns to `active` |
| 14C-F14 | Downgrade and cancellation at period end by default; reactivation before period end; over-quota after downgrade blocks new consumption without deleting data |
| 14C-F15 | Invoices and receipts: provider-hosted documents linked; minimal local mirror; refunds handled provider-side through the support workflow and mirrored |
| 14C-F16 | Billing RBAC: tenant-scoped `billing_admin` and `billing_viewer` roles separate from engineering roles; step-up authentication for plan change, cancellation, spend-limit and payment-method changes |
| 14C-F17 | Customer portal: account, organization, members and seats, plan and subscription, checkout, invoices, usage and limits, spend limits, connected environments (read-only), support tickets (14B), data export, account and data deletion |
| 14C-F18 | Account and data deletion: re-authentication, export offer, legal hold check, owner-approved cooling-off, orchestrated deletion across services with a verification report, retention of billing records as legally required, custody records for any evidence disposition |
| 14C-F19 | Desktop and CLI authorization uses the shared OIDC flow through the system browser; desktop clients may receive a short-lived signed entitlement snapshot for display and owner-approved offline grace only; servers never accept it for consumption |
| 14C-F20 | Reconciliation panels in the Platform Administration Console and audited manual grants with reason and expiry, for the Finance Administrator role, under the approval rules of 14C-F21 |
| 14C-F21 | Financial adjustments (refunds, credits, entitlement overrides): approval by owner-set thresholds applied to a single adjustment and to the aggregate per tenant and per actor over a window, so that repeated small adjustments cannot avoid the threshold; until thresholds are approved (OD-21) no role has unrestricted authority, every adjustment needs approval, and a high-risk adjustment needs a genuinely independent approver (class C, never self-approved); every adjustment is audited, attributable, idempotent and reconciled with the payment provider and the billing ledger (FR-COM-013) |
| 14C-F22 | Subscription state supplies the entitlement, quota and spending-limit enforcement points that 9C-1 already enforces for operator-assigned entitlements; 14C adds no second enforcement path. Trial or evaluation managed compute is a limited entitlement with hard compute and token limits, concurrency limits, expiry, rate limiting and account abuse controls; unlimited or unrestricted recurring free managed compute is never offered; limit values and the final Free plan are owner decisions (OD-26) (FR-MEX-029, FR-COM-014) |
| 14C-F23 | Cost and margin: revenue from the billing ledger is set against the provider cost ledger of 9C-5; margin by plan and tenant is visible only to the roles the platform matrix lists (FR-COM-012) |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 14C-N01 | Zero entitlement grants without a verified provider fact, scheduled rule or audited admin action | Property tests and audit queries |
| 14C-N02 | Duplicate webhook deliveries produce exactly one state effect; reordered deliveries converge to the provider's final state | Property tests |
| 14C-N03 | Spend limits: under 100 concurrent reservation attempts, committed spend never exceeds the limit | Concurrency test |
| 14C-N04 | Webhook endpoint acknowledges only after durable inbox write; p95 acknowledgment time recorded on the local stack | Measured |
| 14C-N05 | Zero cross-tenant reads or writes of billing data | Isolation tests |
| 14C-N06 | No card data or provider secrets in logs, database, client bundles or analytics | Scans and log review |
| 14C-N07 | Portal meets WCAG 2.2 AA targets with zero serious or critical axe violations | Automated plus manual |
| 14C-N08 | Money arithmetic uses integer minor units or exact decimals in every code path | Lint rule or tests |

## 10. Contracts, domain models, serialization and versioning

Core tables (names indicative; follow Phase 3 conventions): `plans`, `plan_versions`, `billing_accounts`, `subscriptions`, `subscription_transitions`, `provider_events` (unique `provider`, `provider_event_id`; `payload_sha256`; encrypted or redacted payload; `signature_verified`; `received_at`; `processing_status`; `attempts`), `invoices_mirror`, `entitlement_grants`, `entitlement_decisions` (sampled or full per policy), `usage_events` (unique idempotency key), `usage_aggregates`, `spend_limits`, `spend_reservations`, `seats`, `billing_role_bindings`, `reconciliation_runs`, `reconciliation_discrepancies`, `deletion_requests`. Every row carries `tenant_id` derived from authenticated identity or the verified provider mapping, never from client input.

```ts
interface PaymentProviderAdapter {
  createCheckoutSession(input: { billingAccountId: string; planVersionId: string; seats: number; idempotencyKey: string; successUrl: string; cancelUrl: string }): Promise<{ sessionRef: string; redirectUrl: string }>;
  verifyWebhook(rawBody: Uint8Array, headers: Record<string, string>, now: Date): VerifiedProviderEvent | WebhookRejection;
  fetchSubscription(providerSubscriptionRef: string): Promise<ProviderSubscriptionSnapshot>;
  listForReconciliation(cursor: string | null): Promise<{ items: ProviderObjectSnapshot[]; next: string | null }>;
  createPortalSession?(billingAccountId: string): Promise<{ redirectUrl: string }>; // provider-hosted payment method updates
  reportUsage?(input: { subscriptionRef: string; meter: string; quantity: number; idempotencyKey: string }): Promise<void>;
}
```

Subscription state machine:

```mermaid
stateDiagram-v2
    [*] --> pending_checkout: checkout session created
    pending_checkout --> trialing: verified trial start
    pending_checkout --> active: verified payment
    pending_checkout --> checkout_expired: session expired
    trialing --> active: verified conversion
    trialing --> canceled: trial ended without payment
    active --> past_due: verified payment failure
    past_due --> active: verified recovery
    past_due --> suspended: grace period expired
    suspended --> active: verified recovery
    active --> cancel_scheduled: cancel at period end
    cancel_scheduled --> active: reactivated before period end
    cancel_scheduled --> canceled: period ended
    active --> canceled: verified immediate cancellation
    suspended --> canceled: verified cancellation
    canceled --> [*]
    checkout_expired --> [*]
```

Entitlement effect by state: `trialing`, `active`, `past_due` (within grace) and `cancel_scheduled` keep plan entitlements; `suspended`, `canceled` and `checkout_expired` fall back to the free baseline (if approved) with data retained per policy. Plan changes (upgrade, downgrade) are transitions of `plan_version_id` within `active`, recorded in `subscription_transitions`.

Events (outbox, versioned): `billing.subscription.changed.v1`, `billing.entitlements.changed.v1`, `billing.spend_limit.threshold_reached.v1`, `billing.seat.changed.v1`, `billing.reconciliation.discrepancy.v1`. Consumers are idempotent.

Versioning and migrations: plan versions immutable; entitlement keys versioned; schema migrations reviewed with rollback or forward-fix plans; provider API versions pinned in the adapter and recorded; webhook payload parsing tolerant of unknown fields.

## 11. Security, privacy and trust boundaries

Trust boundaries: customer browser (untrusted), portal BFF, billing module, provider (external, authenticated by signatures and API credentials), enforcement points, operator console.

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Forged webhook | Signature verification, timestamp window, secret rotation support | Invalid signature, wrong secret tests |
| S | Replay of a valid old webhook | Timestamp tolerance and event ID dedupe | Replay test |
| T | Client changes plan ID, price, seat count or tenant in requests | Server catalog and validation; tenant from session; seat limits server-side | Tampering suite |
| T | Forged entitlement snapshot from a desktop client | Server never accepts snapshots for consumption; signature checked for display only | Forged snapshot test |
| R | Disputed plan change or cancellation | Transition log with actor, source event, decision ID; provider event retained | Audit tests |
| I | Cross-tenant billing data | Tenant-scoped queries and RBAC | Isolation tests |
| I | Card data or secrets leak | Hosted checkout; no card fields; secret redaction | Scans |
| D | Webhook flood or retry storm | Rate limits, inbox dedupe, bounded workers, DLQ | Load test with fake provider |
| E | Engineering role changes billing; operator grants without approval | Separate billing roles, step-up, audited and optionally dual-controlled overrides | RBAC tests |
| E | Redirect-only activation | Success page polls server state; no activation path from redirect | Redirect-without-webhook test |

Privacy: store minimal billing contact data; payment details stay at the provider; retention per owner and legal policy; deletion workflow honors legal holds.

## 12. Evidence, audit and forensic impacts

Every provider event (raw payload hash, verification result), state transition, entitlement change, spend-limit enforcement, seat change, manual grant, reconciliation discrepancy and deletion step is an audit record with actor (customer, provider, scheduler, operator), time, reason and references. These records support billing disputes and security investigations; they are business audit records, separate from forensic evidence, but append-only and tamper-evident where the Phase 3 audit design provides it.

## 13. Ordered implementation steps and file layout

1. **S1:** update ADR-0010 with the module boundary, adapter interface, state machine and enforcement model; migrations; plan catalog with placeholder prices behind configuration; fake provider with scenario scripts.
2. **S2:** webhook endpoint, inbox, worker, state machine, transition log, reconciliation job and operator view, DLQ.
3. **S3:** entitlement service and enforcement integration in each owning module; metering pipeline; spend reservations; seats; grace scheduler.
4. **S4:** customer portal with BFF, step-up, all F17 pages; support UI from 14B; deletion and export flows.
5. **S5:** sandbox adapter for the owner-selected provider (only after authorization); provider-specific signature verification and API version pinning; sandbox scenario runs.
6. **S6:** full adversarial and property suites, accessibility, evidence, docs.

```text
<control-plane>/src/billing/          # actual path per Phase 3 layout
  catalog/  accounts/  subscriptions/  webhooks/  inbox/  reconciliation/  entitlements/  metering/  spend-limits/  seats/  rbac/  deletion/
  providers/{adapter.ts,fake/,<selected-provider>/}
  migrations/
  tests/{unit,property,integration,adversarial}/
apps/customer-portal/
  package.json                         # @agentforge/customer-portal
  app/(portal)/{account,organization,members,plan,checkout,invoices,usage,limits,environments,support,data}/...
  src/server/{session.ts,bff-proxy.ts,step-up.ts}
  tests/{unit,e2e,a11y}/
tests/commerce/scenarios/*.yaml        # fake provider scenarios: failure, duplicate, reorder, replay, delay
```

## 14. Error handling, retry, idempotency, concurrency and recovery

- Checkout creation uses idempotency keys per user intent; repeated requests return the same session.
- Webhooks: acknowledge only after the inbox write commits; duplicates return success without reprocessing; verification failures return an error and are logged without the payload body.
- Worker: bounded retries with exponential backoff and jitter; poison events go to DLQ with operator visibility; reprocessing from DLQ uses the same idempotent path.
- Ordering: never apply an event whose provider object version or timestamp is older than the last applied; fetch current provider state when in doubt.
- Concurrency: subscription rows use optimistic versions; seat and spend reservations use atomic conditional updates or row locks; tests cover races.
- Recovery: reconciliation repairs missed events through the normal path; manual corrections are audited grants with expiry, not direct table edits.
- Provider outage: checkout shows a clear unavailable state; existing entitlements continue from local state; reconciliation catches up later.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Catalog validation, money arithmetic, state transitions (legal and illegal), entitlement decisions, reservation logic, seat rules, grace scheduling | Mock |
| Property | fast-check over random event sequences with duplicates, reordering and delays: invariants (no grant without verified fact; duplicates idempotent; no regression from stale events; every transition audited; spend never exceeds limit) | Mock |
| Integration (fake provider) | Full flows: checkout and activation, trial, failed payment and recovery, grace expiry and suspension, cancel at period end and reactivation, downgrade with over-quota usage, seat add and remove, refunds mirrored, reconciliation discrepancy detection, DLQ handling | Fake provider (labeled) |
| Adversarial | Invalid signature, old timestamp replay, webhook before checkout record exists, redirect without webhook, client tampering with plan, price, quantity and tenant, forged entitlement snapshot, cross-tenant billing access, engineering role attempting billing changes, step-up bypass attempts | Fake provider and live local stack |
| Concurrency | 100 parallel reservations against a limit; parallel invite acceptance against the last seat | Local stack |
| Enforcement | Every enforcement point denies when entitlement is absent and allows when present; fail-closed behavior when the decision service is down | Local stack |
| Provider sandbox (S5) | The same flows against the provider's test mode with test cards | Provider sandbox (labeled), only after authorization |
| Portal E2E and accessibility | All portal pages, keyboard, axe, mobile widths | Local |
| Deletion and export | Export completeness; deletion verification report; legal hold blocks deletion of held data | Local stack |

## 16. Reproducible commands

```bash
pnpm --filter <control-plane-package> test -- billing        # placeholder package name from Phase 3
pnpm test:commerce                                             # (new) fake provider scenarios and property tests
pnpm test:commerce -- --scenario reordered-events              # (new)
pnpm --filter @agentforge/customer-portal dev                  # (new) proposed port 3400; confirm free
pnpm --filter @agentforge/customer-portal test:e2e             # (new)
pnpm test:commerce:sandbox                                     # (new) only after owner authorization; reads sandbox keys from ignored local config
```

## 17. CI, documentation and traceability updates (same change)

- CI: billing unit, property and fake-provider integration suites; adversarial suite; portal build, unit and accessibility; secret and card-pattern scans; no provider sandbox keys in any CI job unless the owner approves a protected environment for them.
- Docs: ADR-0010 update; [docs/commerce/entitlements-and-billing.md](../docs/commerce/entitlements-and-billing.md) (implemented state machine, entitlement keys, enforcement points, decisions pending); [customer-journey.md](../docs/commerce/customer-journey.md); runbooks for webhook backlog, reconciliation discrepancies and spend-limit incidents in `docs/operations/runbooks/`; [docs/api/conventions.md](../docs/api/conventions.md) if new error codes (`budget_exceeded`, `entitlement_missing`, `seat_unavailable`) are added; [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-14/14c/`.
- Traceability: `COM`, `IDN`, `SEC`, `PRV` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Fake provider flows PASS for checkout, trial, failure, recovery, grace, suspension, cancel, reactivate, downgrade, seats, refunds mirror and reconciliation.
- [ ] Property invariants PASS; duplicate, reordered and replayed events handled.
- [ ] No entitlement from redirects or client claims; tampering and cross-tenant tests PASS.
- [ ] Spend-limit concurrency and enforcement-point tests PASS.
- [ ] Portal complete with accessibility results recorded.
- [ ] Provider sandbox flows PASS, or S5 recorded as BLOCKED with the owner decision it waits for.
- [ ] No card data or secrets anywhere; scans PASS.
- [ ] Docs, runbooks, traceability, evidence and handoff updated; no live billing.

## 19. Review, rollback and known limitations

Review: independent security review of webhooks, state machine, entitlements and spend limits; owner review of portal flows and pending commercial decisions. Rollback: migrations with forward-fix plans; webhook processing can be paused while the inbox keeps accepting events; entitlement service can be switched to a conservative mode (free baseline only) by configuration in an incident. Known limitations: provider-specific behavior unverified until S5; taxes and pricing pending owner decisions; metered billing optional.

## 20. Git delivery

Branch: `feat/commerce-entitlements` (or per session step, for example `feat/commerce-entitlements-webhooks`). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization does not include creating payment provider accounts, live mode, real charges, paid resources or Coolify VPS access. Stop at the end of 14C.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-14c-commerce-entitlements.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md) and [decisions.md](../docs/planning/decisions.md): flows and invariants with PASS/FAIL/BLOCKED, fake versus sandbox labeling, enforcement points covered, owner decisions pending (provider, Ghana settlement eligibility, prices, taxes, trials, grace, refunds, seats rules), PR URLs and merge SHAs, recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/14-commercial-saas-launch.md and prompts/14c-commerce-account-entitlements.md completely. Execute only 14C (next incomplete session step recorded in docs/planning/current.md): implement and test the billing module, signed webhooks, state machine, reconciliation, server-authoritative entitlements, metering, spend limits, seats, billing RBAC and the customer portal using the fake provider (provider sandbox only if I have authorized it), record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. No live billing.
