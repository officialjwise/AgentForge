# ADR-0047: The administration entry point and its governance

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. |
| Date | 2026-12-23. Decisions 3, 7, 13, 15, 16, 18 and 19 changed on 2026-12-24, after an independent security review and the owner's written decision of that day (DEC-1D-296, recorded in coordination records not yet published). Decision 14 changed after further written decisions of the owner about resets, of the same day, first for staff and then for customers (for customers DEC-1D-301, recorded in the same place) |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3C Claude Code session |
| Finalize in | Phase 3 gate review. Phase 3E-4 connects the first screens of the console to it, Phase 11C the rest |
| Related | [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) (two entry points), [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md) (roles, classes, recovery) and [ADR-0018](ADR-0018-platform-configuration-and-versioned-activation.md) (configuration): this record says how they are built; [ADR-0035](ADR-0035-sessions-sign-in-and-online-checks.md) (sessions); [ADR-0043](ADR-0043-one-registry-for-operations.md) (operations); [ADR-0046](ADR-0046-transactional-email-and-operational-retention.md) (e-mail); [platform administration](../security/platform-administration.md); [prompt 03c](../../prompts/03c-platform-administration-foundation.md); FR-IDN-009, FR-ADM-001 to FR-ADM-030, NFR-ADM-001 to NFR-ADM-006 |

## Context

ADR-0016 and ADR-0017 say what the platform's administration is: a second entry point of the same code base, nine roles, four classes of action, one way to act alone, a trail that nobody can rewrite unnoticed. They leave open how the parts work together. This record fills that in for the API. The screens in `apps/admin` ([ADR-0036](ADR-0036-staff-console-foundation-and-preview-isolation.md)) still show example data. Nothing connects them to this API yet.

Three questions decided most of the design:

- What still holds when a part is away: the identity provider, the message broker, the relay process?
- What can somebody do who has taken over one process?
- What does a person who is still alone get to do, and what ends that?

## Decision

### Processes and sign-in

1. **Two APIs from one code base, and no third service.** The administration API has a realm, cookies, secrets, a database role, a port and a contract of its own. Work that no request waits for runs in the relay process, which exists already. Bootstrap and recovery are commands. An import check keeps the two apart: the administration cannot use a module of the customers' API, and nothing else uses the administration, except that the relay process starts its worker.

2. **Staff sign in with the same code as customers, in the staff realm.** Only a browser session of the console counts. No access token opens the administration, whichever realm issued it. A sign-in counts as phishing-resistant only if the provider reports the level `phr` and a WebAuthn key (`hwk`); the accepted values stand in a [contract](../../packages/contracts/authz/staff-authenticators.v1.json). `STAFF_FACTOR` can lower this to an authenticator app on a developer's computer. In staging and production the process does not start with it.

3. **Only a link adds a first passkey.** Whoever has found out a password, or a password and a code, could otherwise add a passkey of their own and be let in with it. So the staff realm refuses an account without a passkey and says what to do. The link follows an approved invitation or an approved reset. For the two people whom nobody on the platform can invite, the first owner and whoever a recovery is for, the administrator of the realm sends it. Further passkeys are added from the console, after one that is there already was used. The realm asks for the passkey itself, so a request that asks for less changes nothing, and Keycloak's own applications are switched off for staff.

4. **A change is never older than its proof.** Every change needs a second factor within the step-up window (a setting, five minutes unless changed), and the identity provider confirmed the session at most 30 seconds ago. While the provider is away, the rest of the access token's life counts instead, at most five minutes. After that, administration stops. It never continues on an old answer.

### Deciding

5. **Every operation names its action in the matrix, and the class belongs to the action.** The [matrix](../../packages/contracts/authz/platform-matrix.v1.json) is the only source. An operation can name several actions, and the server picks one by what is asked: a stricter setting is class A, a wider one is class C. The process does not start if an operation that can change something names no such action. Three operations are exempt by name: `signOutStaff`, `endMyStaffSession` and `receiveStaffLogout`. They only end somebody's own access, so they ask for no second factor, and the trail records them. A fourth, `previewPlatformSetting`, takes a body and changes nothing. What counts as `routine` is a list by name too.

6. **Deciding, doing and recording are one transaction, and changes happen one after another.** A request that can change something takes one lock for the whole platform. This is what makes "at least one owner" and "nobody changes their own grants" hold when two people act at the same moment. An owner who was invited and has never signed in does not count as the one who stays, because nobody could act in that role yet. If the entry in the trail cannot be written, nothing happens.

7. **An approval is a stored request with exactly what it will do.** It runs once, in the transaction of the last decision or of the timer. Before that, everything is looked at again: whether the person who asked still may, whether the target is still what it was, whether both roles still count. If not, the request is closed as cancelled. The same request cannot be open twice, whoever asks and whatever the reason is. An emergency access is for the person who asks, so two people can each ask for one. Nobody decides about their own request, or about one that benefits them. Where a mistake would weigh most, the database checks it again: a role given by colleagues and an emergency access each need the approval that carries them, and it counts once. That stops a mistake in the code. It does not stop a process that was taken over, because the administration writes its approvals itself.

8. **Acting alone is counted for each action, and it ends for good.** It ends for an action when a second person who may decide about it has signed in for the first time. An invitation alone does not end it. From then on a request waits for a second person. If there is none any more, it is refused. Only the governed recovery brings the mode back.

9. **Three periods have no value in the code.** They are the cooling-off period, the longest emergency access and the waiting period of a recovery. The values come from the configuration of the process ([owner-decided](ADR-0017-platform-identity-roles-and-privileged-access.md) and configurable, no built-in default). Without a value the action is refused with `owner_decision_pending`, in every stage. A new value becomes a numbered revision with an entry in the trail before anything relies on it. If the cooling-off value is taken away, waiting requests are cancelled. Basis: the owner's written decision, 2026-12-23 (DEC-1D-186, recorded in coordination records not yet published).

### Recording

10. **The trail contains refusals and reads as well as changes.** It records every decision about an action of the matrix, with the roles that counted and the policy version. Looking at one's own account is not recorded. Neither is a request that is malformed, names something that does not exist or relies on an outdated revision: it decides nothing and changes nothing, and the log has it.

11. **A customer's own trail gets a copy through a queue.** The copy is ordered in the transaction of the action. The relay process writes it and notes the delivery in one transaction, and a unique index refuses a second one. A comparison looks for copies that are missing or late. What a customer decided about support access stands in the customer's trail, not in the platform's.

12. **The head of the chain goes to a file outside the database, once a minute.** `pnpm audit:verify` checks an exported trail without any of our services, alone or against that file. Nothing repairs or shortens the file. On a developer's computer the file lies next to the database, so it shows the procedure and is not an independent witness. The production target is open (OD-07).

13. **What is out of order becomes a finding.** An altered chain, a disagreement with the anchors, a missing copy or an authenticator that nobody registered here stays open until a person has closed it with a note, and nobody closes what was found about themselves. Something that is only late closes by itself. So does an emergency access of which nobody at the customer could be told, once somebody was.

### Acting on others

14. **Only the relay process uses the identity provider's administration.** The API stores the work in the transaction of the decision. The relay carries it out with one client per realm that may manage people and nothing else, and repeats it until it works. A suspension does not wait for that: our database refuses the person from the next request on. If the provider refuses for good, a finding says so. Whoever is reset, staff or customer, gets a new account at the provider, and the one from before is deleted. Until that is done nobody can sign in as this person. The person here stays the same, with their roles and their history. For customers our database also remembers every account that a reset replaced, so a token of one is refused as ended and never makes a new person. The administration can read since when a customer's sign-ins count, and only a reset that is done opens an account that a reset has closed.

15. **Support reads through the customers' API, with a ticket.** The administration has no right to read what belongs to customers, so it cannot show it either. It issues a ticket for one access, and five read-only operations under `/support/v1` of the customers' process accept it. Each request asks the database what the ticket is worth, reads inside that one organization and writes down that it did, in one transaction. The ticket ends with the access, with the role under which it was issued, when the person is suspended or with the staff session, also when nobody used that for too long. Cases, evidence, people and secrets have no such operation.

16. **Emergency access is narrower than consent.** It opens one organization, one kind of content (the organization, its teams or its projects) and one purpose. It is class C, so nobody can approve it alone. The customer is told at once. When no message can be sent to anybody there, that is a finding, and the platform keeps trying. A documented legal obligation can delay the message for at most 90 days, and somebody else has to review the delay.

17. **A setting is defined in the code, and its values are revisions.** Its definition says its type, its bounds and which direction is stricter. Going back adds the former value as the newest revision. Limits that also bind customers are read by their process with the next request. Nothing that decides who may do what depends on a feature flag; an import check refuses it.

### First owner and recovery

18. **No HTTP operation starts a bootstrap or a recovery.** Both are commands with the rights of the database's owner. Bootstrap makes a token for one named person that works once and for a short time; only its hash is stored. The person then shows a passkey at the identity provider. It refuses as soon as the platform has ever had an owner.

19. **A recovery needs a signature from outside.** The platform knows only the public half of an Ed25519 key. A signed request names the platform, the person and one of three outcomes: the owner's role, the Super Administrator's role if nobody can propose an appointment any more, or acting alone. It then waits. The staff and the registered contacts are told at once, and one contact at least is somebody outside of the staff. It can be cancelled by a command or by an owner. The key and the contacts come with the command, so another key or other contacts are written down, and the staff and the former contacts hear of it. That nobody was told does not stop a recovery yet. This changes before staging ([DC-ADM-011](../planning/deferred-capabilities.md#33-platform-administration-dc-adm)). At the end the person shows a passkey, everything is checked again, and exactly one outcome takes effect: one grant for one person, or acting alone. Basis for the second outcome: ADR-0017, decision 8, as amended on 2026-12-23.

### Contracts

20. **Three contracts, two client packages.** The customers' contract and client contain no operation, address or cookie of the staff. The administration and the support path have contracts of their own and share the package `@agentforge/sdk-administration`, which only the console may use. Tests check both.

21. **What does not exist yet says so.** The overview lists parts of later phases with their phase and shows no number for them. Evidence health says "not available" for the vault. A request to delete a customer's data is stored and stays blocked, because nobody can check legal holds yet.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| A worker process of its own for the administration | One more thing to deploy and watch. The relay already runs queues, and its database role gets only the rights it needs |
| Calling the identity provider inside the request | An outage of the provider would hold up a suspension, or leave the two sides different |
| Serializable transactions instead of one lock | Every change would need a retry, and the invariants would be harder to test. Staff changes are few |
| Approving through a link in an e-mail | Whoever reads somebody's mailbox could approve in their name |
| Default values for the three periods | A value that nobody decided would look decided |
| Reading customers' content in the administration API | Its database role would need the right to read every customer |
| Anchors in the same database | Whoever can rewrite the trail could rewrite them too |
| Recovery through the console | It would depend on the session, the roles and the process that may just have been lost |
| Removing everything from the account of somebody who is reset, and keeping the account | It was built that way at first. A page of the provider that is already open belongs to the account, and it can add something again after the removal, for a customer also a connected Google or GitHub account. Waiting until such pages are over would keep the person out as well. For customers both were tried against the same attacks on 2026-12-25: on a cleaned account the page behind a link that was already open still took a new password ([evidence](../evidence/phase-3c/README.md#a-customers-reset)) |
| A workflow engine for approvals | A table and a timer are enough here. ADR-0006 plans Temporal for long workflows of agents |

## Consequences

### Positive

- Taking over the customers' process gives no right to change the platform's tables, and none of its keys. A test does this with the real database roles.
- A suspension works while the identity provider is away.
- One person can run the platform today, and every decision taken alone is marked as such and waits for a review by somebody else.
- Support sees nothing that the customer's own trail does not show, except during a documented legal delay.

### Negative and risks

- **The relay process holds two keys that can manage people at the identity provider.** Whoever takes it over could register an authenticator for a member of staff and then sign in as them. It has no open port, and it works only from decisions stored in the database. A new authenticator causes a message, and one that nobody asked for becomes a finding. But the same process sends the message and makes the comparison, so this helps against a stolen key and not against a process that was taken over. It is residual risk R-21 in the [threat model](../security/threat-model.md).
- **`hwk` says that a WebAuthn key was used, not that it sits in hardware.** The provider does not check who made the key. Which authenticators staff must use is open (OD-17).
- **With one operator, class C is not available.** The founder cannot appoint a second owner, Super Administrator or Security Administrator in the API, because each needs an independent approver. The way out is a recovery that names the second person as an owner. A customer who needs a new second factor waits until there are two people.
- Changes by staff wait for each other. This is intended, and it would be felt only with many of them at the same time.
- A renewal at the provider that times out can cost somebody their session, because a refresh token works once. They sign in again.
- An anchor shows that something was changed. It neither prevents it nor says what stood there before (R-18).

## Follow-ups

| Item | Where |
|---|---|
| Private access to the administration API and the console | OD-20, before any staging environment |
| An independent target for the anchors | OD-07 |
| Which authenticators count, and whether their maker is checked | OD-17, before production |
| Whether the work at the identity provider gets a process and an identity of its own (R-21) | Before production, with the deployment design |
| Evidence health from the vault, and the check of legal holds before deleting | When the evidence vault is connected |
| Financial actions and their thresholds | OD-21, Phase 14C |
| How long the record of replaced accounts of customers is kept | With the retention periods, before production |
| A command that releases undelivered events with an entry in the trail | Before production; until then it takes an operator with database access ([conventions](../api/conventions.md), section 4.6) |

## Owner decisions pending

Acceptance of this record. The approved records left room in these places, and the session decided them as follows:

- Acting alone is counted for each action of the matrix, not for the platform as a whole (decision 8).
- An elevated role (Owner, Super or Security Administrator) is class C, and so is a further role for somebody who has one. Another first role is class B.
- An elevated role other than Owner has an end, 90 days at most unless the setting is changed. An owner's role and the roles of the bootstrap have none; they stay on the list for the regular review.
- Letting a customer's account back in is class B.
- The delay of a customer's notification is at most 90 days (decision 16).
- A reset also removes the password, for customers and staff. Whoever knew only the password cannot use the moment.
- A customer who is reset gets a new account at the identity provider (decision 14). The owner decided that a reset removes connected accounts, ends every session and tells the customer. That it takes a new account to do this is the session's choice. Nobody gets in while the work is under way, and a disabled customer can be reset without being let in.
- An invitation takes over an existing account in the staff realm only if nobody can sign in with it.
- Whoever approved an emergency access may also write its later review; only the person who asked for it may not. In a team of two nobody else could. With more people the platform could ask for a third person.

## References

- [`src/admin`](../../services/api-gateway/src/admin): [`authz/engine.ts`](../../services/api-gateway/src/admin/authz/engine.ts) (matrix), [`authz/desk.ts`](../../services/api-gateway/src/admin/authz/desk.ts) (one transaction), [`governance.ts`](../../services/api-gateway/src/admin/governance.ts) (approvals), [`decisions.ts`](../../services/api-gateway/src/admin/decisions.ts) (periods), [`worker`](../../services/api-gateway/src/admin/worker) (relay process), [`ceremony`](../../services/api-gateway/src/admin/ceremony) (bootstrap, recovery)
- [`src/modules/delegated`](../../services/api-gateway/src/modules/delegated): the support path
- RFC 8628 (device authorization, for the ceremonies), RFC 7515 and RFC 8037 (signed recovery request), RFC 9470 (step-up answers)
