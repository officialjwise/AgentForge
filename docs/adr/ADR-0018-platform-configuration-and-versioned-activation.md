# ADR-0018: Platform configuration and versioned activation

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. The part about prompts, models and agents is accepted as a design: it is not built yet, and it is tested in Phases 6 and 7 |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. The owner had approved the direction on 2026-12-08 (DEC-PAM-31). What to build of the proposal workflow stays open (OD-33). |
| Implementation | 2026-12-23: Phase 3C builds decision 4, typed settings and feature flags with numbered revisions ([ADR-0047](ADR-0047-administration-entry-point.md), decision 17). Nothing exists yet for prompts, models, routing or agents |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 3C (configuration and flags); Phase 6A (model and routing activation); Phase 7B (agent manifests and the proposal workflow) |
| Related | CLAUDE.md section 5; [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md); [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md); SRS FR-ADM-016, FR-ADM-017, FR-ADM-019, FR-ADM-020, FR-ADM-027, FR-ADM-028; threat model TH-19; [decisions.md](../planning/decisions.md) DEC-PAM-31 |

## Context

Prompts, model configurations, routing profiles and agent manifests decide what AgentForge's agents may do and where customer data is sent. The constitution requires them to be versioned (section 5) and makes model fallback to a different provider a visible, policy-approved event. In this repository they are reviewed files: a change goes through a pull request, tests and evaluation.

An administration console invites a different habit: edit the live value in a form. A prompt changed that way has no review, no evaluation and no link to the code that depends on it, and a compromised staff session could rewrite agent behaviour for every tenant.

Operators still need to act quickly: disable a failing model, roll back a bad version, stage a rollout.

## Decision

1. **The repository is the source of versions.** Prompts, model configurations, routing profiles, tool schemas and agent manifests are authored, reviewed and versioned in the repository and released as immutable, content-addressed versions. The console never edits one in place.
2. **The console changes which version is active.** For each of these objects an operator can stage an approved version to a scope (percentage, plan or named tenant set), activate it, disable it and roll back to an earlier approved version. Every change records the version identity and content hash, the actor, the reason and the approval.
3. **Action classes apply.** Disabling a model, provider or agent version and rolling back to the previous approved version are class A protective actions. Activating a version that does not broaden anything is class B. Activating a provider that changes where data flows, or an agent version that widens tool permissions, is class C and needs the Security Administrator as an approver.
4. **Operational configuration is typed and versioned.** Platform settings and feature flags have a schema, a default, an owner role, an action label and a history. A value that fails its schema is rejected. Every change is a new configuration revision; rollback restores a revision, it does not edit one.
5. **Secrets are not configuration.** A secret is written or rotated through the secret store and is never readable through the console (class D to read).
6. **A governed proposal workflow is to be evaluated, not assumed.** An operator may draft a proposed change to a prompt or manifest in the console; the draft becomes a reviewable change that goes through the same review, tests and evaluation as any other version before it can be activated. Whether this is built, and in which phase, is decided after Phase 7B has real evaluation suites (FR-ADM-027, priority Should; OD-33).
7. **Runs record what they used.** Each run records the versions and hashes of the prompt, model configuration, routing profile and agent manifest in force, so an investigation can tie behaviour to a reviewed version.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Edit live prompts and manifests in the console | No review, no evaluation, no reproducibility; a staff-session compromise changes agent behaviour for every tenant |
| Configuration only by redeploying | Too slow for protective action; an operator must be able to disable a failing model without a release |
| A third-party feature-flag service | A new subprocessor holding operational state, and a paid dependency, before any measured need; revisit only with an owner decision |
| Environment variables for operational settings | No history, no approval, no per-scope rollout, and a restart for every change |
| Store prompts in the database as the source of truth | Splits the reviewed history from the code that depends on it; the database copy becomes the one nobody reviewed |

## Consequences

### Positive

- Every active prompt, model configuration and manifest is a version that was reviewed and can be named by hash.
- Rollback is an activation of a known version, not an edit under pressure.
- An investigator can state which reviewed version produced an observed behaviour.

### Negative and risks

- A wording fix to a prompt needs a release of a new version; there is no shortcut. This is intended.
- The set of approved versions must be distributed to the control plane before it can be activated; a version that was never released cannot be selected, even in an emergency. The protective path is disable and roll back.
- Staged rollout by scope adds state that must be visible; a console panel that hides which tenants are on which version would be worse than no rollout.
- The proposal workflow, if built, is a new path into review and must not become a way around it.

## Follow-ups

- Phase 3C: configuration schema, revisions, flags, action labels.
- Phase 6A: model and provider activation, disable and rollback; recording of versions per invocation.
- Phase 7B: agent manifest activation; decision on the proposal workflow.
- Phase 11C: panels for activation state and history.

## Owner decisions pending

- OD-33: whether to build the governed proposal workflow and its scope (after Phase 7B evidence).
- Acceptance of this ADR.

## References

- CLAUDE.md section 5 (model gateway; "version prompts and tool schemas"; visible, policy-approved fallback).
- [docs/security/platform-administration.md](../security/platform-administration.md), sections 4 and 6.
