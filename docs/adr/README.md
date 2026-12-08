# Architecture decision records

| Field | Value |
|---|---|
| Status | Living index. Update it in the same pull request that adds an ADR or changes an ADR's status. |
| Last updated | 2026-12-08 (ADR-0015 accepted) |
| Owner | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions) |
| Process | [ADR-0001](ADR-0001-record-architecture-decisions.md) |

This folder holds AgentForge's architecture decision records (ADRs): short, numbered documents that state the context of a material decision, the decision itself and its consequences. [`CLAUDE.md`](../../CLAUDE.md) is the constitution and wins over any ADR until a conflict is resolved. Smaller owner decisions and open questions are tracked in [`docs/planning/decisions.md`](../planning/decisions.md).

## Next free number

**ADR-0016.**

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

No ADR is Superseded, Deprecated or Rejected yet.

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
