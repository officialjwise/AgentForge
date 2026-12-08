# ADR-0022: Provider cost attribution and reconciliation

| Field | Value |
|---|---|
| Status | Proposed (direction approved by the owner on 2026-12-08, DEC-PAM-18, DEC-PAM-33; acceptance of this record is the owner's; thresholds and all prices are open, OD-21, OD-27) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 9C (slice 9C-5) for the ledger and reconciliation; Phase 14C for customer billing |
| Related | CLAUDE.md sections 1 (account and commerce), 5 and 9; [ADR-0010](ADR-0010-commerce-entitlements-and-billing-boundary.md); [ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md); SRS FR-COM-012, FR-COM-013, FR-MEX-019, FR-OBS-004, NFR-MEX-004, NFR-MEX-005, ASM-016; [managed execution architecture](../architecture/managed-execution.md) section 15; threat model TH-24, R-16; [decisions.md](../planning/decisions.md) |

## Context

ADR-0010 defines what a customer is charged. Nothing defined what a run costs the company. Without that, a plan can lose money on every run and nobody would see it until the provider's invoice.

Three properties of provider cost matter:

- It is billed by the provider's rules, not by run duration. On-Demand Linux instances are billed per second with a 60-second minimum, and the billable lifetime of a worker includes boot, preparation, the wait for evidence acknowledgment and teardown.
- Much of it is not caused by any one run: the control plane, the database, NAT, idle capacity, failed provisioning, evidence retention.
- The authoritative figure, the provider's bill, arrives late and aggregated.

The cost model itself, with prices and margin analysis, is an internal planning document and is not published while the repository is public (DEC-PAM-24). This ADR decides the mechanism only.

## Decision

1. **A provider cost ledger.** The platform keeps an append-only ledger of provider cost: compute by worker lifetime, storage, network, model provider usage and shared services. It is separate from the customer billing ledger of ADR-0010. Cost is not price.
2. **Metered worker lifetime is distinct from run duration.** The supervisor and provisioner record the billable lifetime of each worker from the provider's own start and termination records, and separately the run's duration. Both are kept (FR-MEX-019).
3. **Every cost line has one classification.** `attributed` (to a run, and through it to a tenant and plan), `overhead` with a named category (control plane, idle capacity, failed provisioning, evidence, network, storage), or `unattributed`. The unattributed share is reported; it is never spread silently across tenants (NFR-MEX-004).
4. **Failed provisioning is platform cost.** A worker that never ran a customer's workload is overhead, not a customer charge.
5. **Reconciliation with the provider's bill.** The ledger is reconciled with the provider's billing export on a schedule. A difference beyond a tolerance raises an alert and is investigated; the tolerance is set after measurement (OD-27). The bill corrects the ledger; it never drives a real-time admission decision ([ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md)).
6. **Model provider cost is attributed the same way.** Token usage recorded by the model gateway (Phase 6A) is priced from the provider's published or contracted rates in configuration, not from constants in code, and enters the same ledger.
7. **Resource tags carry identity, not content.** Workers and volumes are tagged with opaque run and pool identifiers so the provider's export can be joined to the ledger. No tenant name, repository name or personal data is put in a provider tag.
8. **Financial adjustments are restricted by default.** Until the owner sets thresholds (OD-21), no role has unrestricted authority to issue credits, refunds or entitlement overrides: every adjustment needs approval, and a high-risk adjustment needs genuinely independent approval (class C). Adjustments are attributable, idempotent and reconcilable, and thresholds apply to the aggregate over a window per tenant and per actor, so that repeated small adjustments cannot pass under them (FR-COM-013).
9. **The capacity and cost model has a required content.** It distinguishes gross host capacity from available workload capacity and includes CPU and memory reservations, sensor and evidence-spool overhead, failed and retried provisioning, provisioning and teardown occupancy, peak against mean concurrency, idle or warm capacity, storage and checkpoint retention, network and NAT, database and control-plane cost, evidence ingestion, verification and retention, model provider charges, taxes and relevant operating expenses, with uncertainty and sensitivity analysis. Each input is either measured, with date and method, or labelled an assumption (NFR-MEX-005).
10. **Unverified hypotheses stay labelled.** That model cost exceeds compute cost for most runs is an unverified hypothesis (ASM-016) until Phase 6 measurements. The model does not depend on startup credits (OD-32).
11. **No price, quota or host specification is set by this decision.**

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Use the customer billing ledger for cost as well | Mixes what was charged with what was spent; margins cannot be computed and a billing bug would corrupt cost data |
| Derive cost from run duration times an hourly rate | Ignores minimum billing, boot and teardown occupancy, failed provisioning and shared services; systematically understates cost |
| Rely on the provider's cost tools alone | No link to run, tenant or plan; arrives late; cannot show unattributed share |
| Spread overhead evenly across tenants | Hides which plans and behaviours cause cost, and hides unattributed spend |
| Tenant identifiers in provider tags | Leaks customer identity into a third party's billing data |
| Let Finance adjust freely until thresholds exist | The interval before thresholds is exactly when a mistake or a compromised account costs most |

## Consequences

### Positive

- Cost per run, per tenant and per plan is known from measurement before a price is set.
- Overhead and unattributed spend are visible numbers that can be driven down.
- Financial adjustments have an aggregate control from the first day.

### Negative and risks

- A second ledger and a reconciler are more to build and operate.
- Attribution is only as good as the joins between provider records and run identity; a worker that loses its tag becomes unattributed cost.
- Until thresholds are approved, ordinary adjustments need more approvals than a mature operation would require.
- The ledger lags the truth by the provider's billing delay; the stated overshoot bound (NFR-MEX-006), not the ledger, is the spending control.

## Follow-ups

- Phase 6A: token usage and model cost into the ledger.
- Phase 9C-1: metrics emitted (FR-OBS-004). Phase 9C-5: ledger, reconciliation, dashboards on the Phase 10A stack.
- Phase 14C: customer billing reads usage, not cost; margins are computed from both.
- Keep the internal capacity and cost model current with measured inputs; publish only what the owner approves.

## Owner decisions pending

- OD-21: financial thresholds, the aggregate window, the high-risk definition.
- OD-27: reconciliation and unattributed-share tolerances.
- OD-23, OD-26: profile and trial values that the model informs.
- OD-32: startup credit applications.
- Acceptance of this ADR.

## References

- AWS EC2 On-Demand billing: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-on-demand-instances.html
- [ADR-0010](ADR-0010-commerce-entitlements-and-billing-boundary.md).
- [docs/commerce/entitlements-and-billing.md](../commerce/entitlements-and-billing.md).
