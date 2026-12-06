# ADR-0001: Record architecture decisions

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code Phase 0A session |
| Approval basis | [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0 requires ADRs for material decisions (section 0 "How Claude Code must work", section 4 version and licensing rule, section 12 architecture standard). This record applies that requirement; it adds no new owner decision. |
| Related | [ADR index and process](README.md); [ADR-0002](ADR-0002-website-first-sequencing.md); [`docs/planning/decisions.md`](../planning/decisions.md); [`CONTRIBUTING.md`](../../CONTRIBUTING.md); [`prompts/SESSION-PROTOCOL.md`](../../prompts/SESSION-PROTOCOL.md) |

## Context

AgentForge is built in many short Claude Code sessions, one phase or subphase at a time. A fresh session has no conversational memory: everything it needs must be in Git. Decisions about versions, licenses, stack choices, module boundaries and new deployable services are easy to lose or reverse by accident if they live only in chat, pull request comments or a session handoff.

`CLAUDE.md` asks for an ADR in several places:

- Section 0: create ADRs as implementation proceeds and keep them synchronized with code.
- Section 1: `services/billing` exists only if a separate service is justified by an ADR.
- Section 3: dependencies between phases and modules can be refined through an ADR.
- Section 4: record version selection and licensing decisions in ADRs.
- Section 10: a separate Code - OSS checkout, submodule or vendor strategy only after an ADR and licensing review.
- Section 12: an ADR for every material decision.

The repository needs one agreed format, location, numbering scheme and lifecycle so that every session writes and reads decisions the same way.

## Decision

Use lightweight architecture decision records in the style described by Michael Nygard: short, numbered documents that state the context, the decision and its consequences.

### 1. Location and naming

- ADRs live in `docs/adr/`. The index and process summary is [`docs/adr/README.md`](README.md).
- File name: `ADR-NNNN-short-kebab-title.md`, with a four-digit, zero-padded number that is never reused.
- Numbers are taken in order from the "next free number" line in the index, in the same pull request that adds the ADR.

### 2. When an ADR is required

An ADR is required for a material decision, including:

- choosing or replacing a language, framework, runtime, database, message transport or other stack component;
- selecting or changing a pinned major version of a framework or toolchain, or a version policy;
- adopting a dependency whose license is copyleft, restrictive or paid, or any licensing or upstream strategy (owner approval is still required, see [`CLAUDE.md`](../../CLAUDE.md) section 4);
- creating a new deployable service or splitting a logical module out of an existing one;
- changing a trust boundary, an evidence or integrity rule, a public contract's compatibility policy, or a data-retention rule;
- changing phase sequencing or a phase dependency.

Routine work does not need an ADR: patch and minor dependency updates inside an accepted major version, bug fixes, refactors that keep boundaries, and content changes. Those are recorded in the pull request, the changelog and the session handoff. Smaller owner decisions and open questions are tracked in [`docs/planning/decisions.md`](../planning/decisions.md).

### 3. Lifecycle and statuses

| Status | Meaning |
|---|---|
| Proposed | Drafted and under discussion. Implementation may prepare for it but must not treat it as settled. May be edited freely. |
| Accepted | The decision holds. Owner approval is recorded in the "Approval basis" row. |
| Superseded | Replaced by a later ADR. The Status row names the superseding ADR, which links back. |
| Deprecated | No longer applies and is not replaced (for example the component it governed was removed). |
| Rejected | Considered and declined. Kept so the reasoning is not lost. |

A status may carry a short qualifier in parentheses, as existing records do (for example "Proposed (owner decisions pending)").

### 4. Approval

- An agent session may write and merge a **Proposed** ADR.
- An ADR becomes **Accepted** only with owner approval, recorded in its "Approval basis" row. Acceptable evidence is one of: an explicit owner decision in `CLAUDE.md`, an owner approval recorded in [`docs/planning/decisions.md`](../planning/decisions.md) with its date, or an owner review of the pull request that changes the status. The row names which one applies.
- No session marks an ADR Accepted on its own judgment.

### 5. Immutability

- Once Accepted, an ADR's content does not change. Only these edits are allowed: the Status row (to Superseded or Deprecated, with links), repair of a broken relative link, and a typo fix that does not change meaning. Each such edit is noted in the pull request.
- A changed decision gets a new ADR. The new ADR states which ADR it supersedes (wholly or in part), and the old ADR's Status row links to the new one. Links go both ways.

### 6. Template

New ADRs use the structure below, which matches ADR-0006 to ADR-0012. Sections that do not apply are kept with "None".

```markdown
# ADR-NNNN: Title in sentence case

| Field | Value |
|---|---|
| Status | Proposed |
| Date | YYYY-MM-DD |
| Deciders | Daniel Amoako Kodua (product owner); proposed by <session or person> |
| Finalize in | Phase <id> (what must be true to accept) |
| Related | Links to CLAUDE.md sections, other ADRs, SRS IDs, planning documents |

## Context

Forces, constraints and facts, each traceable to code, configuration or an owner document.

## Decision

What is decided, stated so that a later session can check compliance.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|

## Consequences

### Positive

### Negative and risks

## Follow-ups

Concrete actions with the phase that owns them.

## Owner decisions pending

Decisions this ADR depends on but does not make. "None" if there are none.

## References

Primary sources only (CLAUDE.md sections, official documentation URLs).
```

When an ADR is accepted, replace the "Finalize in" row with an "Approval basis" row that records how the owner approved it.

### 7. Facts and honesty rules

- Every version, date and setting in an ADR is read from the repository (manifests, lockfiles, configuration) or from official documentation at the time of writing. Nothing is filled in from memory.
- Undecided points are written as "Open: owner decision" and listed under "Owner decisions pending", never presented as decided.
- An ADR does not claim that something is implemented or tested. Implementation status lives in [`docs/planning/implementation-status.md`](../planning/implementation-status.md) and phase evidence.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Decisions recorded only in pull request descriptions | Hard to find later; not versioned with the code they govern; a fresh session cannot discover them reliably. |
| One long, editable architecture document | Loses the history of why a decision changed; edits overwrite earlier reasoning. `ARCHITECTURE.md` remains the summary, ADRs hold the decisions. |
| Heavier templates (for example MADR with every optional section) | More overhead than the project needs now; the chosen template covers the same essentials. |
| An external wiki or issue tracker | Not versioned with the code and not available to sessions that only read the repository. |

## Consequences

### Positive

- Every session can find the reasoning behind a choice and the owner decisions it still depends on.
- Superseding instead of editing preserves history, which matters for a product built around provenance.

### Negative and risks

- Writing ADRs takes time in each phase. Mitigation: a short template and a clear "when required" list.
- The index can drift from the files. Mitigation: update the index in the same pull request; reviewers check it.
- Two sessions working in parallel could take the same number. Mitigation: the later pull request renumbers before merge.

## Follow-ups

- Every phase: add ADRs required by its prompt, using the next free number in [the index](README.md).
- Phase 0B: decide whether a CI check validates ADR file names, required sections and index entries.

## Owner decisions pending

None.

## References

- [`CLAUDE.md`](../../CLAUDE.md) sections 0, 1, 3, 4, 10 and 12
- Michael Nygard, "Documenting Architecture Decisions" (2011): https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions
