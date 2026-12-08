# Master product vision: amendment of 2026-12-08

| Field | Value |
|---|---|
| Amends | [AgentForge_Master_Prompt.md](AgentForge_Master_Prompt.md) (Revision 2.0, 2026-12-06), which is kept verbatim (DEC-0A-16) and is not edited |
| Authority | Daniel's architecture review and product owner decisions of 2026-12-08 and his final approval of the same day, recorded as DEC-PAM-01 to DEC-PAM-44 in [decisions.md](../decisions.md) |
| Scope | Planning and requirements only. Nothing here is implemented, and it authorizes no implementation, purchase, account creation, provisioning or production change |
| Binding text | [CLAUDE.md](../../../CLAUDE.md) section 9A and [SRS-AF-001](../../srs/SRS-AF-001.md) version 0.8. This file is a summary; where it differs from them, they win |

## 1. What the amendment adds to the product

The master prompt describes a managed cloud deployment model and an internal administration surface without defining either. The amendment defines both.

1. **Platform administration.** J-Wise staff administer the platform through a separate administration plane: a privileged entry point of the control plane and a staff-only Platform Administration Console (`apps/admin`). Nine platform roles carry least privilege. No platform role, including Platform Owner, has standing access to customer content. Support uses consent-based delegated access, and emergency access is a narrowly scoped, independently authorized, time-limited break-glass grant.
2. **Managed cloud execution.** AgentForge runs customer work on infrastructure it operates. The first tenancy and isolation policy is one ephemeral provider VM per active run. A run starts only after a deterministic admission decision that checks entitlement, quota, concurrency and spending and takes a reservation. Exactly-once execution is not claimed: a run has a durable identity, each attempt holds a fenced lease, and an uncertain outcome is reconciled before any retry. Evidence coverage on a worker is reported in six separate dimensions, with gaps stated.
3. **Controlled internal use.** J-Wise may use AgentForge to help build AgentForge, in an ordinary tenant under the same controls as a customer and with no internal bypass.

## 2. How the sections of the master prompt are affected

| Master prompt topic | Effect of the amendment |
|---|---|
| Product surfaces | Adds the Platform Administration Console as a staff-only surface, separate from the public website, the customer portal and Forge Web |
| Architecture and trust boundaries | Adds the administration plane as a separately bounded part of the control plane and managed workers as part of the execution plane ([trust domains](../../architecture/trust-domains.md) section 2.1) |
| Runtime and backends | Adds the managed fleet as a backend kind with a verified tenancy and architecture in every capability report ([managed execution](../../architecture/managed-execution.md)) |
| Security and forensic readiness | Adds threats TH-14 to TH-30 and residual risks R-14 to R-19 ([threat model](../../security/threat-model.md) 1.0); a worker's evidence is untrusted until ingestion acknowledges it |
| Commerce | Adds pre-commercial entitlements for managed execution, limited trial compute, approval thresholds for financial adjustments and a provider cost ledger ([entitlements and billing](../../commerce/entitlements-and-billing.md) section 6.4) |
| Phases | Adds subphases 3C and 11C, the separately gated extension 9C and milestone DF-1 ([PHASE-INDEX.md](../../../prompts/PHASE-INDEX.md)). Phase 13 hardens and verifies the administration plane; it no longer builds it |
| Enterprise deployment models | Managed cloud stays a required model (FR-ENT-005). It counts as supported only when the 9C gate is verified |

## 3. What does not change

- Every existing requirement, security restriction, licensing decision and verified result, including the Phase 1C acceptance and its limitations.
- The build order: Phase 1D is next, then the baseline Phase 1 gate. Phase 1E is separately gated, and Phase 2A does not depend on it.
- The exclusion of the existing Coolify production server, and the rule that no paid resource, account or environment is created without Daniel's explicit approval.
- GPU execution remains a non-goal. Third-party sandbox providers are not on the default execution path.

## 4. Open decisions

OD-17 to OD-34 in the SRS stay open. ADR-0016, ADR-0017 and ADR-0019 are Accepted; ADR-0018, ADR-0020, ADR-0021 and ADR-0022 stay Proposed. Durations and limits are owner-approved, configurable values that Daniel finalizes before production activation. Prices, plans, regions and production host specifications are not decided.
