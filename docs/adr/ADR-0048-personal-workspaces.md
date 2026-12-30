# ADR-0048: Personal workspaces

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. The questions under "Owner decisions pending" stay open. |
| Date | 2026-12-23 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions). The owner asked for this exception and set its limits in writing on 2026-12-22; the entry in [decisions.md](../planning/decisions.md) follows with the coordination records. The design was proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3B gate review. The part that needs the evidence vault is confirmed when Phase 2B is connected |
| Related | [ADR-0042](ADR-0042-organizations-roles-and-permission-matrix.md) (roles and permissions); [ADR-0045](ADR-0045-cases-and-access-to-evidence.md) (cases and evidence); FR-IDN-007, FR-IDN-010 |

## Context

Evidence can be read only by somebody whom another person has let into a case (ADR-0045). A developer who works alone has nobody to do that, so they could not read the evidence of their own machine.

The rule itself has to stay. In an organization it keeps an owner from quietly reading evidence that may concern them. An exception for "organizations with one member" would be a way around it: an owner would only have to remove everybody else.

So the exception needs a place of its own, and a way to grow into a team without opening what was private before.

## Decision

1. **A personal workspace is an organization that one person governs alone.** A record in the database says so, and nothing else does: not the number of members, not a plan, not a claim in a token, not a field in a request. An organization without this record is managed. All organizations that existed before are managed, and a managed one can never become personal.

2. **The server creates it.** `PUT /me/personal-workspace` returns the caller's workspace and creates it the first time. It takes no input. The email address has to be confirmed. There is one for each account and one for each confirmed address, so an account that is deleted and created again does not get a second one. After a conversion (decision 6) the same person can open a new one. It is another organization with nothing in it, and it gives no way back to the former cases.

3. **Nobody else can come in.** Inviting, adding people and giving roles are refused with `policy.denied` and the reason `personal_workspace`, whatever the caller's role is.

4. **What the owner can do in their own cases.** The system adds them to each case they open, with the role `case_personal`. The audit trail shows this as an act of the system. Nobody can give this role or ask for it, and it counts only in a personal workspace.

   | They can | They cannot |
   |---|---|
   | List their cases, read who is in them | Rename or close a case, or change its scope |
   | Read evidence metadata, timelines, custody records | Read raw evidence |
   | Ask for a verification | Change, delete or hold evidence |
   | Ask for an export | Approve one. Nobody can, and the answer says so: `approver_available` is false |

   All of it needs a second factor. Metadata, timelines, custody records and verifications also need [the evidence vault](ADR-0052-reading-evidence-through-the-vault.md).

5. **Only their own evidence.** A case covers whole sources and begins no earlier than the workspace. Until the vault has confirmed that every named source belongs to this tenant, no evidence can be read. A source belongs to it once it was enrolled there, also after its enrollment was suspended or revoked. What a stolen machine recorded before is still needed.

6. **It can become a managed organization, once and for good.** `POST /orgs/{org_id}/convert` needs a recent second factor. In the same transaction the personal case roles end and open export requests are withdrawn. Only afterwards can somebody be invited. Cases, scopes, access records and custody history stay as they are.

7. **Cases from the personal time close with it, for everybody.** That includes the former owner, new owners and administrators. For all normal requests these cases do not exist. One of them opens through a handover, which takes two people:

   | Step | Who |
   |---|---|
   | Ask, give a reason and name who will lead the case | The former owner. If they are gone, an owner of the organization |
   | Approve or refuse, within 7 days | A security administrator who neither asked nor will lead the case |

   Both need a recent second factor. After the approval the named person leads the case, and the rules for every managed case apply. Its scope stays what was approved. Whoever wants to see more of that time opens another case, which needs a handover of its own.

   Until then, `GET /orgs/{org_id}/historical-cases` lists the closed cases for the former owner, the owners and the security administrators. Title and scope are visible to the former owner, and while a request is open to those who have to decide.

8. **Late evidence does not slip through.** A machine that was offline can deliver a record from the personal time after the change. A case that was not handed over leaves such records out and says how many. It goes by the record's own times, each less the error that its source states. A record that has none is left out as well.

9. **No copy of evidence leaves an organization that began as a personal workspace.** Asking for an export and approving one are refused with `resource.conflict` and the reason `historical_evidence`. That holds for every case, also for one that was handed over and for one that was opened later. A bundle would have to leave out the same late records, and the vault cannot do that yet: it knows the times of arrival, not the times that a source states. It cannot recognize such an organization either, so the API and the database refuse. Turning a request down and withdrawing it stay possible. The refusal ends when the vault knows the limit from decision 8.

10. **The database holds the rules too.** Policies on the tables refuse a second member, a role or an invitation in a personal workspace, a scope that reaches back too far, an access to a closed case, an export after a conversion, a second conversion and a way back. An error in the application cannot undo them.

Whether an answer may be shown is checked a second time when the vault has answered, for every organization ([ADR-0045](ADR-0045-cases-and-access-to-evidence.md), decision 3). Somebody who loses the right in between gets nothing.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Owners of an organization with one member may read evidence | Removing the others would be enough to get access to everything recorded about them |
| A waiting period, or a permanent mark on the access | It delays or documents the same bypass, and does not prevent it |
| The person who converts says which cases stay open | They would decide alone about something that others are going to rely on |
| Delete the personal history, or keep it closed for ever | Evidence and custody records must survive, and a legitimate case may need them later |
| A separate tenant for the managed organization | Possible today without converting anything: create an organization and keep the workspace. For somebody who wants to take their projects and machines along, nothing can be moved between tenants |

## Consequences

### Positive

- Somebody who works alone can use cases and evidence, and no existing organization got more rights.
- The step to a team is safe in both directions: the history is not lost, and nobody gets it by joining.
- Every step is on record: who asked, who decided, for which scope, and when the system itself acted.

### Negative and risks

- **Two accounts are not proof of two people.** Somebody can register a second address, invite it and approve their own handover. The record shows both accounts, not that they belong to one person. The same holds for every approval in the product.
- The limit of one workspace counts addresses. Somebody with two confirmed addresses can have two accounts and two workspaces. They cannot see each other's evidence.
- An address that one person gives up and another takes over cannot get a workspace again as long as the first one exists.
- After the change, an owner can remove the former owner and then ask in their place. A second person still has to approve, and both steps are on record.
- The audit trail of the personal time becomes the trail of the organization. It names cases and actions by ID, no evidence.
- The time of the change is compared with times that the vault and the sources state. A source whose clock was ahead can date a late record after the change. Where it states how far its times may be off, that counts. Where it states nothing, its time is taken as it is.
- A team that began as a personal workspace cannot export evidence, not even from a case that has nothing to do with that time. Nobody loses anything today, because no bundle can be created yet. It has to end before exports are offered.

## Follow-ups

| Item | Where |
|---|---|
| Confirm with the vault which sources belong to a tenant | Built on 2026-12-28: [ADR-0057](ADR-0057-confirming-the-sources-of-a-case.md) and [ADR-0052](ADR-0052-reading-evidence-through-the-vault.md), decision 20 |
| Teach the vault the limit for late records, so that pages are full and bundles respect it. Then remove the refusal of decision 9 from the API and from the database | Joint slice of Phases 2B and 3B |
| A digest of the address remains after an account is deleted. Decide for how long | With account deletion, [OD-08](../srs/SRS-AF-001.md#14-open-owner-decisions) |

## Owner decisions pending

- Acceptance of this record.
- May a personal owner read raw evidence of their own? Today: no.
- May they rename and close their own cases? Today: no. An open case counts towards the plan, so a full plan can only be emptied by converting the workspace.
- May somebody open a new personal workspace after a conversion? Today: yes, one at a time.
- A report about their own activity could replace the export that nobody can approve. It is noted as a possible feature and not planned.
- Who may connect a machine to a personal workspace, and how is that checked?
- Should the former owner get an email when somebody else asks to open a case from their time? Today: no.

## References

- [Migration 0015](../../services/api-gateway/migrations/0015_personal_workspaces.sql), [migration 0021](../../services/api-gateway/migrations/0021_exports_after_a_conversion.sql)
- [`organizations.service.ts`](../../services/api-gateway/src/modules/tenancy/organizations.service.ts), [`handovers.service.ts`](../../services/api-gateway/src/modules/evidence/handovers.service.ts), [`scopes.ts`](../../services/api-gateway/src/modules/evidence/scopes.ts)
- [Tests](../../services/api-gateway/test/integration/personal.test.ts)
