# ADR-0057: The vault confirms the sources of a case

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. |
| Date | 2026-12-28 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions), who asked for it on 2026-12-28; proposed by the Phase 2B Claude Code session |
| Finalize in | Phase 3 gate review, after the first confirmations by a real vault process |
| Related | [ADR-0048](ADR-0048-personal-workspaces.md), decision 5 (what "belongs" means); [ADR-0052](ADR-0052-reading-evidence-through-the-vault.md) (how the API and the relay ask); [ADR-0040](ADR-0040-development-evidence-vault.md), sections 3 and 12; [the access contract](../../packages/contracts/evidence-access/evidence-access-v1.md), section 5; FR-EVD-002 |

## Context

A case names its evidence sources. A personal workspace shows no evidence until the vault has confirmed that every source its case names belongs to this organization (ADR-0048, decision 5). The first version of the access contract had no question for that.

The vault can answer it. Its registry says which collector belongs to which organization and which sources it may send. But the registry's state holds only the newest enrollment of each collector, and "belongs" means enrolled now or once.

## Decision

1. **One new operation, `case_scope.confirm_sources`.** The control plane names a case, a scope version and its digest. The vault answers with the registered version and digest and, for exactly the sources of that version, `enrolled`: true or false.

2. **True means that some version of an enrollment of a collector of this organization listed the source.** The status plays no part: a suspended, revoked or replaced enrollment counts. False means that no enrollment of this organization ever did.

3. **True does not mean "only here".** Two organizations may enroll the same source name. Each gets true, and each still sees only its own records, because the organization of a record comes from the enrollment of the collector that sent it.

4. **The answer never points at another organization.** The vault looks only at the enrollments of the case's organization. A source of somebody else and one that nobody has get the same answer, and the records of the question are the same too.

5. **The scope has to be the registered one, exactly.** The checks are those of a read: version, digest, purpose, no revocation, no open conflict. So a confirmation always belongs to one version of the scope. The control plane has to ask again after each change.

6. **"Now or once" comes from the registry log.** The registry's state gets a set of organization and source. Every accepted enrollment of a collector adds to it, and nothing takes away. The state is built from the whole signed log at every start, so the set is the same after a restart. The vault's files do not change, and a vault that exists already answers for its earlier enrollments as well.

7. **An answer leaves no custody record**, like `case_scope.get`. It holds no evidence and nothing about any record, and it can be worked out again at any time from the signed registry log. A refusal is recorded as for every other operation. The control plane keeps what it was told, with the ID of the question.

8. **The contract grows by a minor version.** Request and response get the schemas 1.1, with one definition each. No document that exists changes. A vault that does not know the operation answers `operation_unsupported`, and the workspace stays closed.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Refuse to register a scope with a source that is not enrolled | A source can be enrolled after the case was opened, and managed organizations register such scopes today. It would change an operation that is in use |
| Add the answer to `case_scope.get` | A program that knows version 1.0 refuses an answer with an unknown member. And that operation compares nothing, so the answer would not belong to one version of the scope |
| Take only the newest enrollments | A source would stop belonging to its organization when its machine is stolen and revoked, which is when its evidence is needed most |
| Say "belongs" when the vault holds a record of the source | A new source would have to send something first, and the question would then say something about evidence |
| Let the caller send a list of names | The vault would answer questions about names that no case holds |
| Write a custody record for each answer | The relay asks often, and the custody ledger would fill with entries that show no access to evidence |

## Consequences

### Positive

- A personal workspace can show its evidence as soon as the vault confirms its sources, without a person who decides it.
- The rule sits where the enrollments are. The control plane does not keep a second list of them.

### Negative and risks

- **True stays for good in the same vault**, also when a source was enrolled by mistake and taken out again. That follows from decision 2. There is no way back.
- That holds as long as the registry log is whole. If somebody replaced it with an older copy, a true could turn into a false. So the control plane treats a true that became false as an alarm, not as a change.
- **A question can stop a case.** If it names the registered version with another digest, the vault records a conflict and refuses every read of the case until a person resolves it. That is the rule for every operation that compares the scope.
- The answer is about enrollments. It does not say that the source has sent anything, or that the machine behind the name is the right one.
- The set grows with every source that was ever enrolled and is held in memory. An enrollment has at most 256 sources.

## Follow-ups

| Item | When |
|---|---|
| The relay asks, keeps the answer and opens the workspace only when every source is true | Phase 3B, next change |
| Show it with a real vault: a personal workspace with its own evidence, and none while one source is not confirmed | Phase 3 gate |

## Owner decisions pending

- Acceptance of this record.

## References

- [`access.cpp`](../../native/forge-forensics/src/access.cpp), [`registry.cpp`](../../native/forge-forensics/src/registry.cpp)
