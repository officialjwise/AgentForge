# ADR-0010: Commerce, entitlements and billing boundary

| Field | Value |
|---|---|
| Status | Proposed (owner decisions pending) |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner); legal and tax reviewers to be appointed; proposed by the Claude Code initialization session |
| Finalize in | Phase 3B (entitlement seam), Phase 14C (commerce implementation) |
| Related | [`docs/commerce/entitlements-and-billing.md`](../commerce/entitlements-and-billing.md); [`docs/commerce/customer-journey.md`](../commerce/customer-journey.md); [API conventions](../api/conventions.md); [threat model section 6.11](../security/threat-model.md#611-commerce-and-entitlements); [SRS-AF-001](../srs/SRS-AF-001.md) FR-COM-*, FR-IDN-008, FR-OBS-003, FR-PRV-005, NFR-COM-*, CON-004, CON-015 |

## Context

AgentForge is a commercial SaaS and downloadable product. `CLAUDE.md` requires plan selection, trials where approved, checkout, renewal, invoices and receipts, cancellation, downgrade, failed-payment recovery, refunds and support workflow, account and data deletion, organization invites and seats, metered model and compute usage, hard spending limits, grace periods and tenant-scoped billing RBAC. It also states that `services/billing` should exist only if a separate service is justified by an ADR; otherwise billing is a bounded control-plane module.

Facts and constraints:

- Free, Pro, Teams and Enterprise are working hypotheses. Prices, currencies, quotas, trial duration, taxes, merchant or payment provider, jurisdiction and legal policies require owner approval and provider eligibility review, including whether a provider supports settlement for a Ghana-based business (CON-015).
- No real charges or payment account creation in development without explicit authorization; sandbox tests only (CON-004).
- Raw card details must never be stored; hosted or tokenized checkout is mandatory.
- Payment is not authorization. Entitlements are server-authoritative and never granted from client claims or redirects alone.

## Decision

### 1. Placement: bounded control-plane module by default

Commerce is implemented as a bounded module inside the TypeScript control plane (Phase 3 foundation), with its own schema namespace, its own internal API and events, and no direct table access from other modules. Other modules call the entitlement interface introduced in Phase 3B (FR-IDN-008) and consume commerce events through the outbox.

A separate `services/billing` deployable is created only if a later ADR shows a concrete need, for example: independent scaling of webhook or metering throughput measured in Phase 14C; a separate compliance or access boundary required by the chosen provider or legal review; or a separate release cadence. Until then the module boundary keeps that option open without a premature service.

### 2. Responsibilities

| Inside the commerce module | Outside it |
|---|---|
| Plan catalog (versioned), subscriptions, seats, entitlements, usage aggregation, spend limits, invoices and receipts references, reconciliation, provider adapter, billing audit | Identity and RBAC (control plane), usage event production (model gateway, runtime, ForgeObserve), customer portal UI (`apps/customer-portal`), website pricing pages (`apps/website`), card data and payment processing (provider) |

### 3. Provider integration

- **Hosted or tokenized checkout only.** The customer pays on the provider's hosted page or through provider-tokenized fields. AgentForge never receives, stores or logs card numbers (FR-COM-002).
- **Provider adapter.** A provider-neutral interface (customer, checkout session, subscription, invoice, refund, usage report, webhook verification) with one adapter for the chosen provider and a sandbox-backed test double. No provider is selected by this ADR.
- **Environment binding.** Sandbox keys only in non-production; configuration refuses live-mode keys outside production; live keys require explicit owner authorization (FR-COM-010).

### 4. Webhooks and state

- Signature verification over the raw body, timestamp tolerance, deduplication by provider event ID in an inbox table, persist before acknowledging, asynchronous idempotent processing (FR-COM-003).
- Reordered or missing events are handled by fetching the authoritative object from the provider API before applying a transition, and by scheduled reconciliation (FR-COM-004, FR-COM-006).
- The subscription state machine is defined in [`docs/commerce/entitlements-and-billing.md`](../commerce/entitlements-and-billing.md); transitions are explicit and audited.

### 5. Entitlements

- Entitlements are computed server-side from plan version, subscription state, seat assignment and approved overrides. They are the only authority for paid features (FR-COM-005).
- A checkout redirect shows a "processing" state; entitlements change only after verified provider state.
- Payment never bypasses RBAC: a paid seat still needs the right role to perform an action.
- Data access for export is not removed by billing state alone; suspension restricts paid features, not a customer's ability to export their own data, subject to legal review.

### 6. Metering and spend limits

- Usage records (model tokens, compute time) are produced with idempotency keys by the model gateway and runtime and aggregated per billing period (FR-OBS-003, FR-COM-007).
- Hard spending limits are enforced before cost is incurred, using a reservation step before a model or compute call and settlement after it. Exceeding a limit blocks new work with `spend_limit.reached`; in-flight runs stop at the next step boundary according to policy.

### 7. Seats, grace periods and billing RBAC

- Seats: invite, accept, assign, remove; assignment cannot exceed purchased quantity; removal revokes access at the next request.
- Grace periods: duration is an owner decision; during grace, paid features continue with notices; after grace, paid features are suspended and data is preserved per retention policy.
- Billing roles (for example billing administrator and billing viewer) are separate from engineering roles; engineering roles cannot change billing; every billing action is audited (FR-COM-009).
- The internal administration surface (release metadata, support, reconciliation) uses least privilege and full audit (FR-COM-010).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Separate `services/billing` from day one | No measured need yet; adds deployment and contract overhead. Kept as an option behind a future ADR. |
| Client-side entitlement checks (feature flags in the app) | Trivially bypassed; violates server-authority requirement. |
| Grant entitlements on checkout redirect | Redirects can be forged or replayed; payment state must be verified from the provider. |
| Build an own payment form and process cards | Increases PCI scope and risk; hosted checkout is mandated. |
| Choose a provider now | Provider eligibility, including Ghana-based settlement, merchant-of-record versus processor model, tax handling and terms are unresolved owner decisions. |

## Consequences

### Positive

- Commerce logic stays testable and isolated without an early service.
- Entitlement checks are uniform across web, CLI, IDE and API.
- Sandbox-first development prevents accidental charges.

### Negative and risks

- The whole commercial gate depends on finding an eligible provider (ASM-006). If none is found, Phase 14C checkout is BLOCKED.
- Provider-specific semantics (proration, tax, dunning) leak into the adapter and need careful test coverage.
- Reconciliation and metering add background jobs and operational monitoring.

## Follow-ups

- Phase 3B: entitlement-check interface with a test double; billing roles reserved in the RBAC model.
- Phase 10A: usage telemetry with idempotent usage records.
- Phase 14C: provider adapter, webhook inbox, state machine, entitlements, metering, spend limits, seats, portal, admin surface, test matrix in the planning document.
- Phase 14E: end-to-end sandbox journey and launch approval.

## Owner decisions pending

- Payment provider selection and model (merchant of record or payment processor), after eligibility review for a Ghana-based business and its settlement options.
- Merchant jurisdiction, tax handling and invoicing requirements (with legal and tax review).
- Prices, currencies, quotas, trial availability and duration, discounts.
- Grace period length, refund policy, cancellation and downgrade timing.
- Whether usage-based billing is offered, and which usage dimensions are billable.
- Hard spend limit defaults per plan.

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Account and commerce", "Architecture and sequencing")
- Owner-provided master initialization prompt, Revision 2.0, section 5
