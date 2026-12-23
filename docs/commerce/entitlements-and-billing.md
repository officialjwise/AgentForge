# Entitlements and billing plan

| Field | Value |
|---|---|
| Status | Draft planning document. Phase 3B built the entitlement check that section 3.3 describes. Nothing else in this document is implemented. |
| Date | 2026-12-06; amended 2026-12-22 (section 3.3); amended 2026-12-08 (planning amendment DEC-PAM-01 to DEC-PAM-36: section 6.4 and CD-10 to CD-14) |
| Owner | Daniel Amoako Kodua (product owner); legal and tax review required before launch |
| Implementation phases | Phase 3B (entitlement seam and billing roles), Phase 10A (usage telemetry), Phase 9C-1 (pre-commercial entitlements, admission and reservations for managed execution), Phase 9C-5 (provider cost ledger), Phase 14C (commerce, portal, entitlements), Phase 14E (end-to-end launch readiness) |
| Decision record | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) FR-COM-001 to FR-COM-014, NFR-COM-001, NFR-COM-002, FR-IDN-008, FR-OBS-003, FR-OBS-004, FR-MEX-006, FR-MEX-008, FR-MEX-023, FR-MEX-029, CON-004, CON-015, ASM-006 |
| Related | [Customer journey](customer-journey.md), [site map](site-map.md), [release distribution](release-distribution.md), [API conventions](../api/conventions.md), [threat model section 6.11](../security/threat-model.md#611-commerce-and-entitlements) |

> No payment provider is selected, no payment account exists, and no prices are approved. Development uses sandbox fixtures only. No real charge, payment account or merchant registration happens without explicit owner authorization.

## 1. Principles

1. **Payment is not authorization.** A paid subscription makes a feature available to an organization; RBAC still decides whether a given user may use it.
2. **Server-authoritative entitlements.** Only the control plane computes entitlements. Clients (website, portal, IDE, CLI, extension) display them and never decide them.
3. **Provider state is verified, never assumed.** A checkout redirect, a client message or an unverified webhook never changes entitlements.
4. **Hosted or tokenized checkout only.** AgentForge never receives, stores or logs card numbers or security codes.
5. **Idempotent and auditable.** Every billing mutation has an idempotency key, an audit record and a correlation ID.
6. **Spend is bounded before it is incurred.** Metered work reserves budget first.
7. **No invented commercial terms.** Prices, currencies, quotas, trial lengths, grace periods, taxes and refund rules stay "to be decided (owner)" until approved.

## 2. Plan hypotheses

Free, Pro, Teams and Enterprise are working hypotheses, not approved offers. The table describes intended audience and differentiation only. Every price, currency, quota and limit is to be decided by the owner after provider eligibility and legal review.

| Plan (hypothesis) | Intended audience | Likely differentiators (to validate) | Price and currency | Quotas | Trial |
|---|---|---|---|---|---|
| Free | Individual developers evaluating AgentForge locally | Local-first workflows, limited managed usage, community-level support | To be decided (owner) | To be decided (owner) | Not applicable |
| Pro | Individual professionals | Higher model and compute allowances, managed runs, priority features | To be decided (owner) | To be decided (owner) | To be decided (owner) |
| Teams | Small and mid-size teams | Organization workspace, seats, shared projects, approvals, billing roles, audit views | To be decided (owner) | To be decided (owner) | To be decided (owner) |
| Enterprise | Organizations with security, compliance and deployment requirements | SSO, advanced RBAC, self-hosted or dedicated options, evidence retention controls, contracts and invoicing | Contract (to be decided, owner) | Contract | By agreement |

The public website may show these tiers only as planned, without prices or guarantees (FR-WEB-011).

## 3. Entitlement model

### 3.1 Entities

```mermaid
erDiagram
    ORGANIZATION ||--o{ SUBSCRIPTION : "holds"
    ORGANIZATION ||--o{ SEAT_ASSIGNMENT : "assigns"
    ORGANIZATION ||--o{ SPEND_LIMIT : "configures"
    ORGANIZATION ||--o{ ENTITLEMENT_OVERRIDE : "may receive"
    PLAN ||--o{ PLAN_VERSION : "is versioned as"
    PLAN_VERSION ||--o{ PLAN_FEATURE : "grants"
    PLAN_VERSION ||--o{ PLAN_QUOTA : "limits"
    SUBSCRIPTION }o--|| PLAN_VERSION : "references"
    SUBSCRIPTION ||--o{ SUBSCRIPTION_TRANSITION : "records"
    SUBSCRIPTION ||--o{ INVOICE_REF : "produces"
    USER ||--o{ SEAT_ASSIGNMENT : "occupies"
    ORGANIZATION ||--o{ USAGE_RECORD : "accrues"
    ORGANIZATION ||--o{ USAGE_RESERVATION : "reserves"
    PROVIDER_EVENT }o--o| SUBSCRIPTION : "updates after verification"
    ORGANIZATION ||--|| ENTITLEMENT_SNAPSHOT : "has current"

    ORGANIZATION {
        string organization_id
        string tenant_id
        string billing_status
    }
    PLAN_VERSION {
        string plan_version_id
        string plan_key
        int version
        string status
    }
    SUBSCRIPTION {
        string subscription_id
        string provider_subscription_ref
        string state
        int seat_quantity
        datetime current_period_end
        datetime grace_ends_at
    }
    ENTITLEMENT_SNAPSHOT {
        string snapshot_id
        string plan_version_id
        string subscription_state
        int revision
        datetime computed_at
    }
    USAGE_RECORD {
        string usage_record_id
        string idempotency_key
        string dimension
        decimal quantity
        datetime occurred_at
    }
    PROVIDER_EVENT {
        string provider_event_id
        string event_type
        string processing_status
        datetime received_at
    }
```

Notes:

- `PLAN_VERSION` is immutable once published. Changing a plan creates a new version; existing subscriptions keep their version until an explicit, audited migration.
- `ENTITLEMENT_OVERRIDE` covers approved exceptions (for example an enterprise contract term). Each override has an approver, reason, scope and expiry.
- `INVOICE_REF` stores provider invoice and receipt references and amounts as reported by the provider. Invoices are rendered by the provider or from provider data; AgentForge does not invent invoice numbers.
- IDs follow the prefixed UUIDv7 convention in [API conventions](../api/conventions.md).

### 3.2 Entitlement computation

```text
entitlements(org) = features(plan_version)
                    + quotas(plan_version)
                    adjusted by subscription_state (active, trialing, grace, suspended ...)
                    adjusted by approved, unexpired overrides
                    limited by organization spend limits
```

- The result is an `ENTITLEMENT_SNAPSHOT` with a monotonically increasing `revision`. Services cache snapshots for a short bounded time and invalidate on the `entitlements.changed.v1` event.
- Every protected operation checks: authenticated principal, tenant membership, RBAC permission, entitlement for the feature, and quota or spend availability. Failing checks return typed errors such as `entitlement.missing`, `quota.exceeded` or `spend_limit.reached`.
- Entitlement checks for clients go through the API; the IDE and CLI receive short-lived tokens whose claims are hints for display only and are re-checked server-side.

### 3.3 What Phase 3B built

The API asks one interface, `EntitlementProvider` in `services/api-gateway/src/entitlements/provider.ts`, what an organization may use. Phase 14C adds a provider behind it that is fed by verified billing events. The rest of the API does not change then.

- Until then there is one provider for development. It gives every new organization the plan `dev_unpriced`: all features, 25 seats, no quotas. This is not an offer, a plan or a price.
- The API asks before it creates a project, a service identity or a case, before it sends an invitation and before somebody joins. It answers `entitlement.required` when the plan lacks a feature and `entitlement.limit_reached` when the number is used up.
- `GET /api/v1/orgs/{org_id}/entitlements` shows the plan's code, its features and what is in use. No endpoint can change a plan. The database role of the API can write the first row of a new organization and change none.

Not built: plans, subscriptions, overrides, snapshots, metering, spending limits and billing events.

## 4. Subscription state machine

```mermaid
stateDiagram-v2
    [*] --> none
    none --> checkout_pending: checkout session created
    checkout_pending --> none: session expired or abandoned
    checkout_pending --> trialing: verified trial start (if trials approved)
    checkout_pending --> active: verified payment confirmation
    trialing --> active: verified first payment
    trialing --> canceled: trial ended without payment method
    active --> past_due: verified payment failure
    past_due --> active: verified recovery payment
    past_due --> grace: retry schedule exhausted
    grace --> active: verified recovery payment
    grace --> suspended: grace period ended
    suspended --> active: verified payment and reactivation
    suspended --> canceled: cancellation or retention deadline
    active --> pending_cancel: cancel at period end requested
    pending_cancel --> active: cancellation withdrawn
    pending_cancel --> canceled: period ended
    active --> active: verified upgrade, downgrade or seat change
    canceled --> [*]
```

Rules:

- A transition is applied only after the provider object has been verified (signed webhook plus, where ordering is uncertain, a fetch of the current object from the provider API).
- Transitions are stored as `SUBSCRIPTION_TRANSITION` rows with from-state, to-state, cause (provider event ID, admin action ID or scheduled job ID), actor and timestamp.
- Invalid transitions are rejected and raised for reconciliation, never forced.
- Feature availability by state:

| State | Paid features | Data access and export | Notices |
|---|---|---|---|
| `none`, `checkout_pending` | Free plan only | Yes | "Processing" after checkout redirect |
| `trialing` | Plan features within trial quotas | Yes | Trial end date |
| `active` | Plan features | Yes | None |
| `pending_cancel` | Plan features until period end | Yes | Cancellation date |
| `past_due` | Plan features | Yes | Payment problem, update payment method |
| `grace` | Plan features, possibly reduced (owner decision) | Yes | Suspension date |
| `suspended` | Free plan only; managed runs blocked | Yes, subject to legal review | Reactivation path |
| `canceled` | Free plan only | Yes until the retention deadline | Data retention and deletion dates |

- Downgrade: takes effect at period end by default (timing is an owner decision). If usage exceeds the lower plan (for example more seats than allowed), the system blocks new seat assignments and asks a billing administrator to resolve; it does not delete data or remove users silently.
- Account and data deletion follow the privacy requirements (FR-PRV-*) and legal-hold rules; billing records required by law are retained for the legally required period (to be decided with legal review).

## 5. Checkout and webhook processing

### 5.1 Checkout

1. An authenticated billing administrator selects a plan version and seat quantity in the customer portal.
2. The control plane creates a provider checkout session server-side with an idempotency key, the organization ID as a provider-side reference, and success and cancel URLs that point back to the portal.
3. The customer completes payment on the provider's hosted page.
4. The success redirect shows "Payment processing". It does not change entitlements. The portal polls the subscription status endpoint (or listens on SSE) until verified state arrives.

### 5.2 Webhook pipeline

```mermaid
sequenceDiagram
    autonumber
    participant P as Payment provider (sandbox)
    participant W as Webhook endpoint
    participant I as Inbox table
    participant J as Billing job worker
    participant A as Provider API
    participant S as Subscription and entitlements
    participant O as Outbox
    P->>W: POST event (raw body, signature header)
    W->>W: Verify signature over raw body and timestamp tolerance
    alt Invalid signature or outside tolerance
        W-->>P: 400, nothing stored except a security audit record
    else Valid
        W->>I: Insert by provider_event_id (unique)
        alt Duplicate provider_event_id
            W-->>P: 200 (already received)
        else New event
            W-->>P: 200 after durable insert
            J->>I: Claim event (lease, bounded retries)
            J->>A: Fetch current object when ordering is uncertain
            A-->>J: Authoritative subscription or invoice state
            J->>S: Apply allowed transition in one transaction
            S->>O: entitlements.changed.v1 and billing audit events
            J->>I: Mark processed or dead-lettered with reason
        end
    end
```

Rules:

- Signature verification uses the provider's documented scheme and the raw request body; parsing happens only after verification.
- The endpoint stores the event before acknowledging and does no business processing inline, so provider retries never cause double processing.
- The inbox keeps provider event ID, type, received time, signature verification result, processing status, attempts and last error. Payload storage follows data classification C2 (Confidential) and contains no card data.
- Events are processed per subscription in order of the provider object's own version or timestamp where available. An older event never overwrites newer verified state.
- Processing failures retry with backoff up to a bounded limit, then move to a dead-letter queue with an alert. Dead-lettered events are replayed only by an audited admin action.
- The webhook secret lives in the secret manager, is rotated on a schedule, and supports an overlap window during rotation.

## 6. Metering and spend limits

### 6.1 Usage dimensions (candidates)

| Dimension | Producer | Unit | Billable? |
|---|---|---|---|
| Model input and output tokens, per provider and model | Model gateway | Tokens | To be decided (owner) |
| Managed compute time | Runtime and backend broker | Seconds of workspace runtime | To be decided (owner) |
| Browser automation time | ForgeBrowser | Seconds | To be decided (owner) |
| Evidence storage | Evidence vault | Byte-days | To be decided (owner) |
| Seats | Commerce module | Assigned seats | Yes for seat-based plans (hypothesis) |

### 6.2 Recording

- Producers emit usage records with an idempotency key derived from run, step, attempt and dimension. Replays are counted once (FR-OBS-003).
- Usage records are tenant-scoped, immutable and aggregated per billing period. Corrections are new adjustment records with a reason and approver.
- Usage reported to the provider (if usage-based billing is approved) is sent with provider idempotency keys and reconciled.

### 6.3 Hard spending limits

```text
before work:  reserve(org, dimension, estimated_max_cost)
              -> denied with spend_limit.reached if reservations + settled usage > limit
after work:   settle(reservation, actual_usage); release the unused remainder
on crash:     reservations expire after a bounded time and are reconciled from usage records
```

- Limits exist per organization and optionally per project, run and user. Defaults per plan are owner decisions.
- Alerts are sent at configurable thresholds (for example 50, 80 and 100 percent of a limit; exact defaults to be decided).
- A run that reaches its limit stops at the next step boundary with state `needs_attention` and a clear message; it does not retry automatically.
- Raising a limit requires a billing administrator and is audited.

### 6.4 Managed execution: entitlements before commerce, thresholds and trial compute (planning amendment, 2026-12-08)

Nothing in this section is implemented. It records what the amendment requires of this plan; the mechanism is in [managed execution](../architecture/managed-execution.md) and [ADR-0020](../adr/ADR-0020-compute-profiles-admission-and-execution-authority.md).

- **Entitlements exist before commerce does.** Managed execution (Phase 9C) is built before Phase 14C. It therefore uses a pre-commercial entitlement record granted by an authorized platform role through the administration API: profile classes allowed, concurrency, compute and model-token limits and an expiry. It is the same server-authoritative entitlement model as section 3, with an administrative grant as its source in place of a subscription. Phase 14C adds subscriptions as a second source; it does not replace the model.
- **Admission enforces the limits.** A managed run starts only after a concurrency-safe admission decision that checks the entitlement, quotas and spending limits and takes a reservation (section 6.3 describes the reserve and settle pattern; FR-MEX-006, FR-MEX-008, FR-MEX-023 and FR-MEX-029). Internal use by J-Wise goes through the same path in an ordinary tenant, with no bypass (FR-ENT-006, CON-022).
- **Trial and evaluation compute is limited (FR-COM-014).** A trial entitlement must carry hard compute and model-token limits, a concurrency limit, an expiry, rate limiting and account abuse controls, under the platform-wide ceilings. Unlimited or unrestricted recurring free managed compute is never offered. Limit values and the final Free plan are owner decisions (OD-26).
- **Financial adjustments need approval (FR-COM-013).** Refunds, credits and entitlement overrides follow owner-set thresholds applied to single adjustments and to their aggregate per tenant and per actor over a window. Until the thresholds are approved (OD-21), no role has unrestricted authority: every adjustment needs approval, and high-risk adjustments need a genuinely independent approver.
- **Provider cost is recorded separately from price (FR-COM-012).** A ledger attributes provider cost to run, tenant and plan and is reconciled against the provider's bill ([ADR-0022](../adr/ADR-0022-provider-cost-attribution.md)). Cost and margin are visible only to the roles the permission matrix lists. Measured cost per run is an input to pricing (CD-02); no price, margin target or cost assumption is recorded in this repository.

## 7. Seats

- Seat quantity comes from the verified subscription. Assigned seats can never exceed it.
- Invites create pending memberships; accepting an invite assigns a seat only if one is free.
- Removing a user releases the seat and revokes access on the next authorization check; the user's authored work remains in the organization.
- Built in Phase 3B: an open invitation counts as a seat when another one is sent. When somebody accepts, only the members count.
- Built in Phase 3B: only projects in use and open cases count. One that is restored or reopened counts again, so it needs room in the plan like a new one.
- Seat increases take effect after verified provider confirmation; seat decreases take effect at the period end or immediately, by owner decision on proration policy.

## 8. Grace periods and failed-payment recovery

- After a verified payment failure, the subscription moves to `past_due`, notifications go to billing administrators, and the provider's retry schedule runs.
- When retries are exhausted, the subscription enters `grace` for a period set by the owner. Paid features continue (possibly reduced), with prominent notices.
- When grace ends without payment, the subscription is `suspended`: managed runs and paid features stop; data stays available for export subject to legal review and the retention policy.
- Recovery at any point returns the subscription to `active` after verified payment.

## 9. Billing RBAC

| Role (proposed) | Can do | Cannot do |
|---|---|---|
| Organization owner | Everything below; transfer ownership | Bypass audit |
| Billing administrator | Select plan, checkout, change seats, update payment method (on provider pages), view invoices, set spend limits, cancel | Change engineering roles, approve deployments |
| Billing viewer | View subscription, invoices, usage and limits | Change anything |
| Engineering roles (admin, member, reviewer and others) | Use entitled features under RBAC | View payment details or change billing |
| J-Wise support (internal admin surface) | View subscription state and reconciliation reports for a ticket, with time-bound, audited access | Change prices, see card data, impersonate without recorded consent |

Of these roles, `org_owner` and `billing_admin` exist (Phase 3B). Both can read the plan and what is in use, and so can `org_admin`. There is no billing viewer yet.

All billing actions produce audit records with actor, organization, action, before and after state, and correlation ID.

## 10. Reconciliation

- A scheduled job compares local subscriptions, seat quantities, invoices and usage totals with the provider's records (FR-COM-006).
- Discrepancies are classified (missing event, out-of-order event, manual provider change, local bug), reported to the internal admin surface, and corrected only by verified provider state or an audited admin action.
- Reconciliation runs also on demand for a single organization.

## 11. Failure cases

| Case | Expected behavior |
|---|---|
| Forged webhook (bad signature) | Rejected with 400; security audit record; no state change |
| Replayed valid webhook outside timestamp tolerance | Rejected; no state change |
| Duplicate delivery of the same event | Acknowledged; processed once |
| Events arrive out of order | Older event does not overwrite newer verified state; provider object fetched |
| Webhook delayed for hours | Portal shows "processing"; reconciliation detects and applies verified state |
| Webhook endpoint down | Provider retries; reconciliation backfills |
| User tampers with plan ID or price in the client | Server ignores client values; checkout uses server-side plan version |
| User visits success URL without paying | No entitlement change |
| Payment succeeds but job worker crashes mid-transition | Transaction rolls back; event is retried; idempotent result |
| Refund or chargeback | Verified event moves subscription per policy; audit record; support notified |
| Seat assignment races past quantity | Database constraint and transactional check reject the extra assignment |
| Usage producer retries the same record | Idempotency key deduplicates |
| Spend limit reached mid-run | Run stops at next step boundary in `needs_attention` |
| Cross-tenant request for billing data | Denied; tenant derived from authentication, not request parameters |
| Live-mode key configured outside production | Startup fails closed |
| Provider outage during checkout | Clear error; no partial subscription; retry later |

## 12. Phase 14C test matrix

All tests use synthetic identities and the provider's sandbox or a provider test double. Status values follow the repository vocabulary; every row is NOT RUN today.

| ID | Test | Type | Requirements | Result |
|---|---|---|---|---|
| BIL-T01 | Webhook with invalid signature is rejected and audited | Integration | FR-COM-003, NFR-COM-001 | NOT RUN |
| BIL-T02 | Webhook outside timestamp tolerance is rejected | Integration | FR-COM-003, NFR-COM-001 | NOT RUN |
| BIL-T03 | Duplicate webhook is processed once | Integration | FR-COM-003, NFR-COM-001 | NOT RUN |
| BIL-T04 | Reordered events end in the correct state | Integration | FR-COM-004, NFR-COM-001 | NOT RUN |
| BIL-T05 | Delayed webhook: redirect alone grants nothing; reconciliation applies state | Integration, E2E | FR-COM-005, FR-COM-006, NFR-COM-002 | NOT RUN |
| BIL-T06 | Client tampering with plan, price or seat values has no effect | E2E | FR-COM-005 | NOT RUN |
| BIL-T07 | Every allowed state transition, and rejection of invalid ones | Unit | FR-COM-004 | NOT RUN |
| BIL-T08 | Failed payment, grace, suspension and recovery | Integration | FR-COM-008 | NOT RUN |
| BIL-T09 | Upgrade, downgrade, cancel at period end, withdrawal of cancellation | Integration | FR-COM-008 | NOT RUN |
| BIL-T10 | Seat limit enforcement under concurrent assignment | Integration | FR-COM-008 | NOT RUN |
| BIL-T11 | Usage replay counted once; adjustment records audited | Integration | FR-COM-007, FR-OBS-003 | NOT RUN |
| BIL-T12 | Spend reservation blocks a run before cost is incurred | Integration | FR-COM-007 | NOT RUN |
| BIL-T13 | Billing roles: engineering roles cannot change billing; billing viewer is read-only | Integration | FR-COM-009 | NOT RUN |
| BIL-T14 | Cross-tenant billing access denied | Integration | FR-COM-009 | NOT RUN |
| BIL-T15 | No card data in logs, database or traces (pattern scan) | Inspection, Test | FR-COM-002 | NOT RUN |
| BIL-T16 | Live-mode key refused outside production | Unit | FR-COM-010 | NOT RUN |
| BIL-T17 | Reconciliation detects injected discrepancy | Integration | FR-COM-006 | NOT RUN |
| BIL-T18 | Data export and deletion honor legal hold | Integration | FR-PRV-005 | NOT RUN |
| BIL-T19 | Internal admin actions are least-privilege and audited | Integration | FR-COM-010 | NOT RUN |
| BIL-T20 | Sandbox journey: plan comparison, sign-up, test checkout, verified activation, usage and invoice views, downgrade, cancel | E2E | FR-COM-011 | NOT RUN |

## 13. Payment provider evaluation

No provider is chosen. The following are candidates for evaluation only. Their availability for a Ghana-based business, supported settlement currencies, merchant-of-record terms, tax handling and fees are **not verified** and must be checked against each provider's current official documentation and terms, with legal and tax advice.

| Candidate model | Examples to evaluate | Main question |
|---|---|---|
| Merchant of record (provider is the seller and handles sales tax and VAT) | Paddle, Lemon Squeezy | Does the provider accept a Ghana-based seller, and how are payouts settled? |
| Payment processor with local presence | Paystack, Flutterwave | Do they support international card subscriptions, recurring billing and webhooks with the needed guarantees for global customers? |
| Global payment processor | Stripe | Is a Ghana-based business eligible directly, or only through a separate legal entity, and is that acceptable to the owner? |

**Recommendation:** evaluate a merchant-of-record provider first, because it removes most global sales tax and VAT handling from a small company, then compare it with a processor that has a local presence for settlement. Make the choice before Phase 14C starts, record it in an ADR that supersedes the provider part of ADR-0010, and treat checkout as BLOCKED until an eligible provider is confirmed (ASM-006).

## 14. Open owner decisions

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| CD-01 | Payment provider and model (merchant of record or processor), after Ghana-based eligibility and settlement review (OD-11) | Evaluate merchant of record first (section 13) | Phase 14C checkout |
| CD-02 | Prices, currencies, quotas per plan | Decide after measuring real model and compute cost per typical run in Phase 6 and Phase 10 | Pricing page, checkout |
| CD-03 | Trial availability and length | Offer a trial only for Pro and Teams, with a hard spend limit | Trial flows |
| CD-04 | Grace period length and feature reduction during grace | Keep features during grace; length set with legal and support input | State machine timers |
| CD-05 | Refund, cancellation and downgrade timing; proration | Period-end changes by default; refunds handled through support | Portal flows, legal text |
| CD-06 | Usage-based billing dimensions | Start with included allowances plus hard limits; add metered overage later | Metering configuration |
| CD-07 | Default spend limits per plan | Conservative defaults that the billing administrator can raise | Spend enforcement |
| CD-08 | Tax handling and invoicing requirements | Depends on CD-01; take tax advice | Invoices |
| CD-09 | Data retention after cancellation | Align with the retention policy (OD-08) | Deletion jobs |
| CD-10 | Financial approval thresholds, the aggregate window and which adjustments are high-risk (OD-21) | Keep the default-restricted rule until measured volumes justify thresholds | Refund, credit and override flows |
| CD-11 | Which plans may use which compute profile class, and the guarantees of each class (OD-23) | Decide after the 9C measurements | Plan entitlements, pricing page |
| CD-12 | Trial and evaluation managed compute: limits, expiry and eligibility; the final Free plan (OD-26) | Small hard limits with an expiry; no recurring free managed compute | Trial flows, Free plan |
| CD-13 | Unit of storage metering and retention defaults for workspaces and checkpoints (OD-28) | Decide with the 9C-3 measurements | Storage usage dimension |
| CD-14 | Pre-commercial entitlement grants: who may grant them and their default limits (OD-23, OD-31) | Grant by an authorized platform role with approval by class; conservative defaults | Managed execution before Phase 14C |
