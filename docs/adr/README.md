# Architecture decision records

| Field | Value |
|---|---|
| Status | Living index. Update it in the same pull request that adds an ADR or changes an ADR's status. |
| Last updated | 2026-12-31 (Phase 5A.2: ADR-0063, Proposed, added; ADR-0062 changed with it). Earlier, 2026-12-30 (Phase 4B: ADR-0060, Proposed, added). Earlier, 2026-12-30 (Phase 5A.2: ADR-0061, Proposed, added; ADR-0049 and ADR-0050 changed with it). Earlier, 2026-12-30 (Phase 4B: ADR-0059, Proposed, added). Earlier, 2026-12-29 (Phase 4B: ADR-0054, Proposed, added and no longer listed as reserved; earlier the same day, the owner accepted ADR-0018, ADR-0035, ADR-0042 to ADR-0048, ADR-0052 and ADR-0057 for development only). Earlier, 2026-12-23 (Phase 1E-2: ADR-0031 and ADR-0032 added, Accepted within the architectural and privacy design scope, and no longer listed as reserved; earlier the same day, Phase 3C: ADR-0047, Proposed, added; ADR-0016 to ADR-0018 say what is built; earlier the same day, Phase 3B: ADR-0034, Accepted for local development, ADR-0035, ADR-0042 to ADR-0046 and ADR-0048, all Proposed, added; the next free number corrected; earlier the same day, index rows for ADR-0024 to ADR-0026, from Phase 2A, and ADR-0030 and ADR-0039, from Phase 3D, added, all Proposed, beside ADR-0036 from Phase 3E (PR #26); the next free number corrected; earlier the same day, ADR-0027 to ADR-0029 added, Accepted by the owner; earlier, 2026-12-08: ADR-0023 proposed in Phase 1D; earlier: ADR-0016 to ADR-0022 added for platform administration and managed execution, DEC-PAM-01 to DEC-PAM-36; ADR-0016, ADR-0017 and ADR-0019 Accepted by the owner, DEC-PAM-38; ADR-0018, ADR-0020, ADR-0021 and ADR-0022 Proposed) |
| Owner | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions) |
| Process | [ADR-0001](ADR-0001-record-architecture-decisions.md) |

This folder holds AgentForge's architecture decision records (ADRs): short, numbered documents that state the context of a material decision, the decision itself and its consequences. [`CLAUDE.md`](../../CLAUDE.md) is the constitution and wins over any ADR until a conflict is resolved. Smaller owner decisions and open questions are tracked in [`docs/planning/decisions.md`](../planning/decisions.md).

## Next free number

**ADR-0064** onward. ADR-0058 is used by a workstream whose branch has not merged here yet. ADR-0033 and ADR-0041 are kept for the coordinating session; ADR-0037, ADR-0038 and ADR-0056 are reserved for workstreams whose branches have not merged (recorded in coordination records not yet published). A reserved number is never reused for something else.

Prompts tell future sessions to take the next free number from this line (for example [prompt 03a](../../prompts/03a-api-foundation-persistence.md), [prompt 07a](../../prompts/07a-forgeartifacts.md), [prompt 10a](../../prompts/10a-observability.md) and [prompt 11a](../../prompts/11a-design-system-forge-web.md)). Keep it accurate:

1. Take the number shown here when you create the ADR file.
2. In the same pull request, add a row to the index table and increase this line by one.
3. If another open pull request already took the number, the later pull request renumbers before it merges.

For the Phase 11A component library: ADR-0005 is Accepted and is not amended. The 11A decision takes the next free number and links both ways with ADR-0005.

## Index

Titles, statuses and dates are read from each file's heading and metadata table.

| ADR | Title | Status | Date | Finalize or revisit in |
|---|---|---|---|---|
| [ADR-0001](ADR-0001-record-architecture-decisions.md) | Record architecture decisions | Accepted | 2026-12-06 | Not applicable |
| [ADR-0002](ADR-0002-website-first-sequencing.md) | Website-first sequencing | Accepted (owner-approved, CLAUDE.md Rev 2.0, 2026-12-06) | 2026-12-06 | Phase 14A (integration and content refresh gate) |
| [ADR-0003](ADR-0003-monorepo-and-package-management.md) | Monorepo and package management | Accepted; repository location superseded by ADR-0013 | 2026-12-06 | Phase 0B (Node.js floor), Phase 3A (Node.js line for services) |
| [ADR-0004](ADR-0004-public-website-stack.md) | Public website stack | Accepted | 2026-12-06 | Phase 14A (CSP hardening, real destinations) |
| [ADR-0005](ADR-0005-shared-design-tokens.md) | Shared design tokens | Accepted | 2026-12-06 | Phase 11A (component library ADR) |
| [ADR-0006](ADR-0006-polyglot-stack.md) | Polyglot stack and language boundaries | Proposed | 2026-12-06 | Phase 0B |
| [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) | Evidence semantics and integrity | Proposed | 2026-12-06 | Phase 0B, Phase 2A |
| [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md) | Native Linux target and validation lab | Accepted (2026-12-08) | 2026-12-06 | Phase 0B |
| [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | Proprietary licensing and Code - OSS upstream strategy | Proposed (owner and legal review required) | 2026-12-06 | Phase 0B, Phase 12A |
| [ADR-0010](ADR-0010-commerce-entitlements-and-billing-boundary.md) | Commerce, entitlements and billing boundary | Proposed (owner decisions pending) | 2026-12-06 | Phase 3B, Phase 14C |
| [ADR-0011](ADR-0011-release-distribution-and-signing.md) | Release distribution and signing | Proposed | 2026-12-06 | Phase 9A, Phase 12C, Phase 14D |
| [ADR-0012](ADR-0012-public-documentation-boundary.md) | Public documentation boundary | Proposed | 2026-12-06 | Phase 0B, Phase 14B |
| [ADR-0013](ADR-0013-repository-hosting-personal-account.md) | Repository hosting under the owner's personal GitHub account | Accepted (owner decision, 2026-12-07) | 2026-12-07 | When the plan supports branch protection (DEC-OPS-03), or if the repository moves again |
| [ADR-0014](ADR-0014-sensor-privilege-model-and-process-hooks.md) | ForgeSensor privilege model and process hooks (tp_btf, CAP_BPF and CAP_PERFMON) | Accepted (2026-12-08) | 2026-12-07 | Phase 1B owner gate review |
| [ADR-0015](ADR-0015-file-and-network-metadata-hooks.md) | ForgeSensor file and network metadata hooks, attribution and redaction (tp_btf syscall and socket-state hooks, socket map, redaction in userspace) | Accepted | 2026-12-08 | Accepted by the owner on 2026-12-08 (DEC-1C-25) for controlled live validation in the lab; license string provisional (OD-06) |
| [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) | Administration surface and API boundary | Accepted (2026-12-08, DEC-PAM-38); the access mechanism stays open (OD-20) | 2026-12-08 | Phase 3C, Phase 11C |
| [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md) | Platform identity, roles and privileged access | Accepted (2026-12-08, DEC-PAM-38; amended 2026-12-23); production durations, custody and authenticators stay open (OD-17 to OD-19) | 2026-12-08 | Phase 3C |
| [ADR-0018](ADR-0018-platform-configuration-and-versioned-activation.md) | Platform configuration and versioned activation | Accepted (2026-12-29) for development only; the part about prompts, models and agents as a design, not built yet | 2026-12-08 | Phase 6A, Phase 7B (tested in Phases 6 and 7) |
| [ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md) | Managed execution isolation and tenancy | Accepted (2026-12-08, DEC-PAM-38); no environment approved (OD-09, OD-22) | 2026-12-08 | Phase 9C |
| [ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md) | Compute profiles, admission and execution authority | Proposed (direction approved by the owner, DEC-PAM-14, DEC-PAM-25, DEC-PAM-26; acceptance pending; all values open) | 2026-12-08 | Phase 9C |
| [ADR-0021](ADR-0021-sensor-placement-and-coverage-reporting.md) | Sensor placement and coverage reporting on managed workers | Proposed (direction approved by the owner, DEC-PAM-17; acceptance pending; depends on Phase 1D and OD-30) | 2026-12-08 | Phase 9C (after 1D, 2B, 2C) |
| [ADR-0022](ADR-0022-provider-cost-attribution.md) | Provider cost attribution and reconciliation | Proposed (direction approved by the owner, DEC-PAM-18, DEC-PAM-33; acceptance pending; thresholds and prices open) | 2026-12-08 | Phase 9C, Phase 14C |
| [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) | ForgeSensor transport protocol, durable encrypted spool and OpenSSL | Proposed (Phase 1D; decisions 1, 2 and 12 approved by the owner, DEC-1D-05 to DEC-1D-07) | 2026-12-08 | Phase 1D |
| [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md) | Evidence canonicalization, tagged hashing, Merkle trees and identifiers | Proposed (Phase 2A; implemented and merged, formal acceptance open) | 2026-12-21 | Phase 2A, before Phase 2B stores any evidence |
| [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md) | Evidence signatures, key records and verification policy v1 | Proposed (Phase 2A; implemented and merged, formal acceptance open) | 2026-12-21 | Phase 2A; key custody in Phase 2C and Phase 9B |
| [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) | Evidence envelope v1, source records, chains, checkpoints and anchors | Proposed (Phase 2A; implemented and merged, formal acceptance open; the clock fields are provisional) | 2026-12-21 | Phase 2A, except the clock fields and sections 4A and 5; production anchors in Phase 9B (OD-07) |
| [ADR-0027](ADR-0027-control-plane-http.md) | Control plane HTTP boundary, conventions and event subjects | Accepted (2026-12-22); the documentation origin stays open (OD-03) | 2026-12-21 | Before Phase 3B adds a second event type (event subject layout) |
| [ADR-0028](ADR-0028-control-plane-postgres.md) | Control plane PostgreSQL access, migrations, tenant isolation and transactional delivery | Accepted (2026-12-22) | 2026-12-21 | Phase 3A |
| [ADR-0029](ADR-0029-typescript-client.md) | Private TypeScript client generated from the control plane OpenAPI document | Accepted (2026-12-22); external package publication not authorized | 2026-12-21 | Before any consumer outside this repository (package scope and registry) |
| [ADR-0030](ADR-0030-customer-web-workspace-foundation.md) | Customer web workspace foundation and shared workspace primitives | Proposed (Phase 3D; merged in PR #25, acceptance is the owner's) | 2026-12-21 | Phase 3D-3 (settings over the 3A registry contract) and Phase 3D-4 (BFF integration, CSP nonces, session handling) |
| [ADR-0031](ADR-0031-descriptor-identity.md) | ForgeSensor descriptor identity, resolved from the kernel's own descriptor table at the point of use | Accepted (2026-12-22) within the architectural and privacy design scope (DEC-1D-158, recorded in coordination records not yet published); design only | 2026-12-22 | The implementation plan of slice 1E-3, before any code |
| [ADR-0032](ADR-0032-resolved-file-identity.md) | ForgeSensor resolved file identity: device and inode through the returned descriptor of an open, under the path redaction policy | Accepted (2026-12-22) within the architectural and privacy design scope (DEC-1D-158, recorded in coordination records not yet published); design only | 2026-12-22 | The implementation plan of slice 1E-3, before any code |
| [ADR-0034](ADR-0034-identity-provider-and-token-strategy.md) | Local-development identity provider and token strategy | Accepted (2026-12-22) for local development only; superseded in part by ADR-0035 | 2026-12-22 | Before Keycloak 27 is adopted, and before any production identity hosting (OD-10) |
| [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md) | Browser sessions, sign-in and online session checks | Accepted (2026-12-29) for development only; comes back with the production sign-in service | 2026-12-22 | When the production sign-in service is chosen (OD-10) |
| [ADR-0036](ADR-0036-staff-console-foundation-and-preview-isolation.md) | Staff console foundation, fixture-preview isolation and simulated decisions | Proposed (written by the Phase 3E session; acceptance is the owner's) | 2026-12-21 | Phase 3E-4 (staff sign-in and the real administration API, after 3C), Phase 11C |
| [ADR-0039](ADR-0039-voice-interaction-customer-workspace.md) | Voice interaction in the customer workspace | Proposed (Phase 3D; merged in PR #25, acceptance is the owner's) | 2026-12-21 | Before any server-side speech, a model call from voice, or audio storage; at the latest Phase 6 and Phase 11A |
| [ADR-0040](ADR-0040-development-evidence-vault.md) | Development evidence vault: format, append-only ledgers, retention and the read contract | Accepted for the development implementation, with conditions; production acceptance is separate (Phase 2B; the development vault is implemented and on `main`, accepted for development only since 2026-12-25) | 2026-12-23 | Production choices in Phase 9B |
| [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md) | Organizations, roles and one permission matrix | Accepted (2026-12-29) for development only | 2026-12-22 | Phase 5A extends it with approvals |
| [ADR-0043](ADR-0043-one-registry-for-operations.md) | One registry for the operations of the API | Accepted (2026-12-29) for development only | 2026-12-22 | Before any use beyond development |
| [ADR-0044](ADR-0044-service-identities.md) | Service identities are clients of the identity provider | Accepted (2026-12-29) for development only; comes back with the production sign-in service | 2026-12-22 | When the production sign-in service is chosen (OD-10); first real programs in Phase 4 |
| [ADR-0045](ADR-0045-cases-and-access-to-evidence.md) | Cases and access to evidence | Accepted (2026-12-29) for development only; the part about evidence comes back before a vault runs elsewhere | 2026-12-22 | The part about evidence before any vault runs outside a developer's computer |
| [ADR-0046](ADR-0046-transactional-email-and-operational-retention.md) | Transactional email and how long operational records stay | Accepted (2026-12-29) for development only; comes back with OD-08 | 2026-12-22 | With the decision on retention (OD-08) |
| [ADR-0047](ADR-0047-administration-entry-point.md) | The administration entry point and its governance | Accepted (2026-12-29) for development only | 2026-12-23 | Phase 3E-4 and Phase 11C for the console |
| [ADR-0048](ADR-0048-personal-workspaces.md) | Personal workspaces | Accepted (2026-12-29) for development only | 2026-12-23 | Before any use beyond development |
| [ADR-0049](ADR-0049-policy-rules-and-evaluation.md) | The rules of the policy engine and how it decides | Proposed (Phase 5A.1; a library that nothing calls yet) | 2026-12-24 | Phase 5A gate review; the default rules again in 5B, 5C and 6E |
| [ADR-0050](ADR-0050-canonical-form-and-fingerprint-of-a-call.md) | The canonical form and the fingerprint of a call | Proposed (Phase 5A.1; a draft until the first program stores a fingerprint) | 2026-12-24 | Phase 5A gate review, together with the run specification of 4A |
| [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md) | Runtime RPC, module layout, run-spec hashing and local backend guarantees | Proposed (Phase 4A) | 2026-12-24 | The review of the Phase 4A pull request |
| [ADR-0052](ADR-0052-reading-evidence-through-the-vault.md) | Reading evidence through the vault | Accepted (2026-12-29) for development only; comes back before a vault runs elsewhere | 2026-12-25 | Before any vault runs outside a developer's computer |
| [ADR-0053](ADR-0053-offline-verifier-and-trust-file.md) | The offline verifier, the trust file and what a verdict means | Proposed (Phase 2C) | 2026-12-25 | Phase 2 gate review |
| [ADR-0054](ADR-0054-supervised-execution.md) | Supervised execution of commands: gate, time limit, output and results after a crash | Proposed (Phase 4B) | 2026-12-29 | Review of the first slice of Phase 4B |
| [ADR-0055](ADR-0055-provenance-graph-and-timeline.md) | The provenance graph and the timeline | Proposed (Phase 2C) | 2026-12-26 | Phase 2 gate review |
| [ADR-0057](ADR-0057-confirming-the-sources-of-a-case.md) | The vault confirms the sources of a case | Accepted (2026-12-29) for development only | 2026-12-28 | Before any use beyond development |
| [ADR-0059](ADR-0059-settling-a-run-with-an-unknown-outcome.md) | A person settles a run whose outcome nobody can determine | Proposed (Phase 4B) | 2026-12-30 | Review of the second slice of Phase 4B |
| [ADR-0060](ADR-0060-what-a-command-may-see-and-leave-behind.md) | What a command may see and leave behind | Proposed (Phase 4B) | 2026-12-30 | Review of the third slice of Phase 4B |
| [ADR-0061](ADR-0061-decisions-approvals-and-permissions.md) | Decisions, approvals and permissions | Proposed | 2026-12-30 | Phase 5A gate review |
| [ADR-0062](ADR-0062-entry-point-for-programs.md) | An entry point for programs that ask whether a step may happen | Proposed | 2026-12-30 | Phase 5A gate review |
| [ADR-0063](ADR-0063-requests-and-votes.md) | Requests for an agreement, and votes | Proposed | 2026-12-31 | Phase 5A gate review |

ADR-0003 and ADR-0034 are superseded in part, by ADR-0013 and ADR-0035. No ADR is Deprecated or Rejected.

## Statuses

| Status | Meaning |
|---|---|
| Proposed | Drafted and under discussion. Work may prepare for it, but it is not settled. It may be edited until accepted. |
| Accepted | The decision holds. The ADR records its owner approval in an "Approval basis" row. |
| Superseded | Replaced, wholly or in part, by a later ADR. The Status row names the new ADR. |
| Deprecated | No longer applies and has no replacement. |
| Rejected | Considered and declined; kept for the reasoning. |

A status may carry a short qualifier in parentheses, for example "Proposed (owner decisions pending)".

## Owner approval

- A session may write and merge a Proposed ADR. Only the owner, Daniel, accepts an ADR.
- The "Approval basis" row of an Accepted ADR says how approval was given: an explicit owner decision in `CLAUDE.md` (with its revision and section), an owner approval recorded in [`docs/planning/decisions.md`](../planning/decisions.md) with its date, or the owner's review of the pull request that changed the status.
- ADR-0001 to ADR-0005 record decisions already made in `CLAUDE.md` Revision 2.0 (2026-12-06). Where an ADR also records implementation choices made by a session under that policy (for example exact versions), the ADR says so.

## Rules

- **When an ADR is required:** stack and framework choices, major version changes, version policy, licensing and upstream strategy, a new deployable service, trust-boundary or evidence-rule changes, contract compatibility policy, data retention and phase sequencing. Details in [ADR-0001](ADR-0001-record-architecture-decisions.md), section 2.
- **Immutability:** an Accepted ADR's content does not change. Allowed edits are the Status row, broken-link repairs and meaning-preserving typo fixes.
- **Superseding links both ways:** a new ADR that replaces an older one says "Supersedes ADR-NNNN" (or "Supersedes ADR-NNNN in part: ...") in its Related row, and the older ADR's Status row changes to "Superseded by ADR-MMMM" with a link. Update both rows in this index in the same pull request.
- **Facts only:** versions, dates and settings come from the repository or official documentation. Undecided points are written as "Open: owner decision".

## Template

Copy this skeleton for a new ADR. It matches ADR-0006 to ADR-0012; the reasoning behind it is in [ADR-0001](ADR-0001-record-architecture-decisions.md), section 6.

```markdown
# ADR-NNNN: Title in sentence case

| Field | Value |
|---|---|
| Status | Proposed |
| Date | YYYY-MM-DD |
| Deciders | Daniel Amoako Kodua (product owner); proposed by <session or person> |
| Finalize in | Phase <id> |
| Related | CLAUDE.md sections, ADRs, SRS IDs, planning documents |

## Context

## Decision

## Alternatives considered

| Alternative | Why not chosen |
|---|---|

## Consequences

### Positive

### Negative and risks

## Follow-ups

## Owner decisions pending

## References
```

When the ADR is accepted, replace the "Finalize in" row with an "Approval basis" row.
