# ADR-0045: Cases and access to evidence

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. The part about evidence comes back to the owner before any vault runs outside a developer's computer |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. The part that needs the evidence vault is confirmed when Phase 2B is connected |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) and [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) (evidence); [ADR-0028](ADR-0028-control-plane-postgres.md); [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md); [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md), requirements 3B-F15 to F20; [ADR-0048](ADR-0048-personal-workspaces.md) (the exception for personal workspaces); FR-IDN-007 |

## Context

Evidence may be read only by people who work on a case, for the purpose of that case, and every access must be on record (FR-IDN-007). Two components are involved. The API knows people, roles and cases. The evidence vault (Phase 2B) keeps the evidence and a custody record that nobody can rewrite. They have separate databases, so no transaction spans both.

When this was written, the vault was not on `main`. Phase 3B therefore built everything on the API's side against an interface and answers "unavailable" where the vault is missing. The vault is on `main` since 2026-12-25; how the API asks it is in [ADR-0052](ADR-0052-reading-evidence-through-the-vault.md).

## Decision

1. **Each side owns its own part.**

   | The API owns | The vault owns |
   |---|---|
   | The case: title, description, status, members | The evidence and whether it verifies |
   | Which evidence the case may look at, and why | The scope it has confirmed, and enforces by itself |
   | Who asked, and the decision that allowed it | The custody record of what it released |
   | Requests for exports and their approval | Retention and holds |

   The API has no operation that changes or deletes evidence, places a hold or edits a custody record. A test lists every operation under these paths and fails if one appears.

2. **A case has a scope with numbered revisions.** It names a purpose from a fixed list, at least one evidence source and, if wanted, a time window and ranges of evidence IDs. All conditions apply together. A change needs a reason and a fresh second factor and adds a revision; none is ever rewritten. Until the vault has confirmed the newest revision, no evidence of the case can be read.

3. **Reading takes two transactions.** The first records who asks for what, in which session, under which decision and scope. Only then is the vault asked. The second records how it ended, together with the audit entry and the event. Only then is anything shown. If either record cannot be written, nothing is shown.

   Before the second one is written, the API asks its own database again whether the caller may still see the answer, and compares the evidence in it with the case. Somebody who lost their role in between gets nothing. If the vault released something that does not belong to the case, nothing is shown, an operator is alerted, and the case stays closed to further reading until its scope is confirmed anew.

   The phase prompt asked for one transaction. One is not possible when the vault has to be asked in between, and a single one afterwards would lose an access if the process stopped at the wrong moment.

4. **An interrupted access is closed as "unknown".** Whether the vault released something cannot be known here, so the record says so instead of guessing. A job does this after five minutes. A late answer to such a request is thrown away.

5. **Unavailable never looks like empty.** An access that gets no usable answer from the vault ends with 503 `evidence.store_unavailable`, not with an empty list. The caller learns three other things only: the case is closed (409), the record does not exist in this case (404), the page cursor is no longer valid (422). The exact reason is in the access record and the log. Lists say whether they are complete; today they answer `not_reported`.

6. **Evidence is shown as it was recorded.** Names and values come from the evidence envelope contract, with provenance, coverage gaps and time uncertainty. Two members are left out: the tenant, and the reference to a raw object. That reference has an operation of its own, for leads and investigators with a fresh second factor. This is how the obligation `redact` of the permission matrix is met.

7. **Membership is given, not taken.** Owners and security administrators can open a case. Only a security administrator or a lead of the case adds people, and nobody adds themselves. Whoever is not a member cannot read its evidence, whatever their role in the organization. A security administrator sees the case and its members, not its evidence. The only exception is the owner of a personal workspace ([ADR-0048](ADR-0048-personal-workspaces.md)).

8. **A closed case shows no evidence.** Its custody history stays readable. Reopening needs a reason and a fresh second factor.

9. **An export takes two people.** A lead or investigator asks with a reason. Somebody else approves, with a fresh second factor, within 7 days. The approval counts for this request and this scope, for 24 hours, and ends when the scope changes. A request cannot be approved once its author has left the case. Every open request says whether anybody could approve it now. The bundle itself comes with Phase 2B and is verified in Phase 2C, so its status is `unavailable`. An organization that began as a personal workspace cannot export yet ([ADR-0048](ADR-0048-personal-workspaces.md), decision 9).

10. **A verification is an access like any other.** The vault checks and answers with a verdict, four counts and the digest of its report. The API stores and shows them and draws no conclusion of its own.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| The API reads the evidence tables itself | It would skip the vault's checks and its custody record, and the contract of the evidence library would exist twice |
| Record the access after the answer | An access could happen without a trace |
| A distributed transaction | PostgreSQL's two-phase commit would tie both databases together, and the vault is meant to survive a compromised API |
| Show an empty list while the vault is unavailable | Somebody would conclude that there is no evidence |
| Owners can read every case | A case can concern an owner. The separation of duties would be gone |

## Consequences

### Positive

- For every access there is a record of who, when, why and under which decision, also when it was refused or interrupted.
- Both records can be compared: the API's access records and the vault's custody history share the access ID.
- The API works, and can be tested, without a vault, and cannot be mistaken for one that has evidence.

### Negative and risks

- **Connected on a workstation only.** One command makes a vault there, with made-up data ([ADR-0052](ADR-0052-reading-evidence-through-the-vault.md), decision 21). Hosted CI uses a synthetic store and a made-up vault. Reading from the real vault process, and comparing both records of each access, was done in one test only: made-up data, a throwaway vault, one Mac, no network and no loss of power. It compares IDs, numbers and sources, and not the whole content of a record ([Phase 3B evidence](../evidence/phase-3b/README.md#with-the-real-vault-2026-12-28)).
- In a managed organization with one member nobody can read evidence, because nobody can add them to a case. An owner who opens a case cannot see it either until they are let in. Somebody who works alone uses a personal workspace ([ADR-0048](ADR-0048-personal-workspaces.md)).
- A scope cannot name a workload or a run, and it cannot be "this source, or that period". A case that needs that takes wider conditions than necessary.
- The API cannot offer a list of sources. People type the identifier, and a mistyped one simply finds nothing.
- Three places have to be available at the same moment: the API's database, the vault and the identity provider for raw evidence. If one is missing, evidence cannot be read. That is intended.

## Follow-ups

| Item | Where |
|---|---|
| Connect the vault. Signed requests, the records around them and confirming scopes are built ([ADR-0052](ADR-0052-reading-evidence-through-the-vault.md)); reading from the real process and comparing the records of accesses were done in [one test](../evidence/phase-3b/README.md#with-the-real-vault-2026-12-28). A vault that stays connected is open | Joint slice of Phases 2B and 3B |
| Export bundles, and what the redaction profile `standard` removes from them | Phase 2B; verified in Phase 2C |
| Timeline and verification with real evidence. The vault's interface has neither yet | Phase 2C |
| Full case management: findings, notes, assignments, legal hold requests | Phase 8B, on top of this case |

## Owner decisions pending

- Acceptance of this record.

Answered on 2026-12-22: an organization of one person gives its owner no access to evidence, however it came to have one member. Only a personal workspace does, within the limits of [ADR-0048](ADR-0048-personal-workspaces.md).

## References

- [`accesses.ts`](../../services/api-gateway/src/modules/evidence/accesses.ts), [`store.ts`](../../services/api-gateway/src/modules/evidence/store.ts)
- Migrations [0011](../../services/api-gateway/migrations/0011_cases_and_evidence_access.sql) and [0015](../../services/api-gateway/migrations/0015_personal_workspaces.sql)
- [Evidence envelope](../../packages/contracts/schemas/evidence/envelope.v1.schema.json)
