# ADR-0052: Reading evidence through the vault

| Field | Value |
|---|---|
| Status | Accepted (2026-12-29) for development only. It comes back to the owner before any vault runs outside a developer's computer |
| Approval basis | The owner's written decision, 2026-12-29 (DEC-1D-308, recorded in coordination records not yet published), after the review of the [Phase 3 gate report](../planning/handoffs/2026-12-29-phase-3-gate.md#132-the-adrs-of-section-9). It covers this record as it was on that day, and closes no open owner decision. How long its records are kept stays open (OD-08). The addition to decision 17 was accepted separately, for development only (the owner's written decision, 2026-12-29, DEC-1D-309, recorded in coordination records not yet published). |
| Date | 2026-12-25 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3 gate review, after the first reads from the real vault process. Every number in it is provisional until then |
| Related | [ADR-0045](ADR-0045-cases-and-access-to-evidence.md) (what the API records around a read); [ADR-0040](ADR-0040-development-evidence-vault.md), section 12; [the access contract](../../packages/contracts/evidence-access/evidence-access-v1.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-007 |

## Context

The API knows who may ask for the evidence of a case, and records every request before and after it ([ADR-0045](ADR-0045-cases-and-access-to-evidence.md)). The vault is on `main` since 2026-12-25. Its contract says how a service asks it: one signed request, one answer, and a custody record before anything is released. What was missing is the part in between, on the side of the API.

Three things make it harder than a call to another service:

- An answer can be lost after the vault released it. Nobody may then claim that nothing was released, or that all went well.
- The vault can be slow, busy or stopped, and the caller must be able to tell that from a case without evidence.
- The vault's command `forge-evidence access` verifies every log of an organization for each request. The contract forbids that. The process that stays open and has verified before is `forge-accessd` ([ADR-0040](ADR-0040-development-evidence-vault.md), section 12.7). It was built after the API's side. A test tried the two together for the first time on 2026-12-28.

This record is about the client in the API and, from decision 13 on, about how the vault learns what each case may look at. Both were built and tested against a made-up vault, and then in [one test against the real process](../evidence/phase-3b/README.md#with-the-real-vault-2026-12-28). The settings have no vault by default. On a workstation one command connects one with made-up data (decision 21).

## Decision

1. **One call is one run of the vault's own client program.** The API starts it from a fixed path, without a shell, with an empty environment and in a group of its own. The signed request goes in through standard input, and at most one document of 1 MiB comes out. The program talks to the vault over a local socket. The API opens no file of the vault and knows no path in it.

2. **Four records stand around every answer, in this order:** the attempt in the API's database, the release in the vault's custody ledger, the end of the release in the same ledger, and the outcome in the API's database. An answer is shown only after the fourth. If any of them is missing, nothing is shown. An answer without the ID of its custody record is thrown away, also when everything else about it is right.

3. **An answer is used whole or not at all.** It has to pass all five rules of section 6 of the contract: exit code and document agree, the document is valid, it answers this request, each record in it is a valid envelope, and a read names its custody record. The API then asks its own database again whether this person may still see the answer, and compares each record of evidence with the case. A code that this version does not know is a refusal and never a success.

   The entries of a custody history cannot be compared like that, because they name neither a case nor an organization. The API throws the history away when an access in it was, by the API's own records, for another case of the same organization. For every other entry it relies on the vault alone. The contract says that the vault never returns a record of another case.

4. **Every other end has one of three names.** *Refused*: the vault, or the API before it asked, said no. *Failed*: the vault could not serve, or was not reached. *Unknown*: something was asked, and what came back says nothing for certain, for example because the program was stopped. The caller sees 503 `evidence.store_unavailable` in all three cases, apart from the three answers that ADR-0045 names. The exact code, the way the program ended and the time it took stay in the outcome.

5. **A call is never repeated by the API.** The vault may have released something although nobody received it, so a second call is a new access with records of its own. The person asks again.

6. **The vault is told what nobody knows.** An unknown outcome leaves a task in the same transaction. After 18 seconds, when the call is certainly over, a job tells the vault with a signed statement (`custody.record_outcome`) that nobody knows how the release ended. It tries three times, a minute apart. A try is counted and written down before the vault is asked, and its end afterwards. So a stop in the middle uses it up and leaves a try without an end, which says that nobody knows how it ended. If the vault could not be reached or no place was free, nothing was said: that is on record as *unsent* with the reason, and the number is given back. While nobody listens, none begins and the task stays. When the API stops, it finishes the task it has begun and leaves the others for the next start. If the vault knows the outcome already, the vault's record stands.

7. **Limits, and none is raised to hide that something is slow.**

   | Limit | Value | Why |
   |---|---|---|
   | One call | 8 s, then the program and everything it started are ended | A person waits for it. The vault's own limit has to be shorter, so that a slow read normally ends as a refusal on record |
   | Calls at the same time | 4, and 1 for each organization | One organization can never take every place. Not measured yet |
   | Waiting for a place | 1 s | A call that starts late only becomes late inside the vault |
   | Life of a request | 10 s, once | The longest that the vault accepts by default |

8. **No read without a vault that says it is verified.** The API asks the vault about itself once a minute. It sends no read when it has heard nothing for 150 seconds, when the vault has another name or a longer limit than the API, when the vault serves nobody, or when the organization was not fully verified within the last 26 hours. The 26 hours are one day between two full verifications, and two hours for one that is late. The time alone is not enough: the vault goes on giving it for an organization that it has closed since. So the vault also has to call the organization `ready`. Any other word, an unknown one or none means that nothing is read. In between, the vault checks everything that is in an answer for that answer. Damage to a record that nobody reads can therefore stay unnoticed for about a day.

9. **Each service has a key of its own.** It signs requests to the vault and nothing else. The file has to belong to the user of the process and be closed to everybody else, or the API does not start. `pnpm evidence:keys` makes the keys for a workstation and never replaces one that is there.

10. **On a workstation only.** With the settings of staging or production the API refuses to start when a vault is named. Where a vault runs there, and who keeps its keys, is not decided.

11. **The API works without the vault.** It starts and goes on with everything else, also when the client program is missing or damaged, and finds a vault that comes back by itself.

12. **Only a vault process that stays open counts as connected.** Reads through the command that verifies everything for each request are tests. They do not close the evidence part of the Phase 3 gate.

13. **The staff see how the vault is, and nobody's name.** Each time the customer API has asked the vault about itself, it writes the answer into one row of its database: whether the vault can be used, whether it takes statements, how many organizations are not read, because nobody has verified them lately or the vault refuses them, and since when the one that waits longest has been waiting. The administration shows that, and how many questions got no answer in the last 24 hours. It has no way to the vault, no key for it, and no right to see the accesses. Which organizations are meant stands in the vault's own state, on the machine where it runs. After 150 seconds without a new look the row counts for nothing, and the vault is shown as down.

The vault releases evidence only for a scope that it knows itself. So it has to learn every scope, and both sides have to agree:

14. **The relay tells the vault, not the API.** It has a service ID and a key of its own there, so the vault's ledger shows that the relay registered a scope. A change of a scope and the note that there is something to tell are written in one transaction, so none is forgotten, also when the vault is away for long.

15. **Every revision goes to the vault, in order, and no evidence is read until the newest one is confirmed.** A narrower scope therefore counts at once: from the moment of the change nothing is read until the vault has it too. A wider one counts only after the vault's yes. A closed case is sent as closed, never as revoked, because nothing can follow a revocation. A yes counts when the digest in it is the one that this side calculates.

16. **The database keeps the relay to that.** Its role can set a revision as confirmed only while an answer of the same vault that says so is on record. It cannot read the title, the description or who changed a scope and why. The role of the API cannot set a confirmation at all. It learns whether the newest scope is confirmed, and nothing else about how a case stands at the vault.

17. **Both sides are compared once a day and whenever the relay starts.** When they disagree, the case stops: its confirmation is taken back, nothing is sent any more, and an error goes to the log. It counts as a disagreement when the vault knows a revision that does not exist here, has lost one that it had confirmed, has another digest for one, has a conflict on record, or does not know the case. A read that is under way at that moment shows nothing. (Added on 2026-12-29, after the acceptance of this record, up to the end of this decision; accepted by the owner on the same day, for development only.) An organization that the vault has never known is no disagreement: its cases wait, and the vault is asked again once a day, when the relay starts, and after each change of the scope of the case. That holds only for the registration of a scope, and only while no earlier answer of this vault shows that it knew the organization. An earlier answer that records are not intact (`vault_unverified`) counts as such a sign too: somebody may have put an older copy in place since. That answer can mean the whole vault, so a case may stop although nothing is wrong. If the vault loses an organization before its first confirmed answer about it, nothing here shows that, and the relay logs only a warning.

18. **Nothing is repaired by the program.** Which side is right is for a person to find out. A program that sends its own version again would cover up that somebody changed the other one. [How a person goes on](../operations/control-plane-operations.md#cases-on-which-the-evidence-vault-disagrees) is on the operations page.

19. **A try that was not dealt with is made again**, later each time and without an end, because the vault takes the same revision twice. Each question is on record here before the vault hears of it, with its number and its ID, and the answer afterwards. This counts for comparisons too, also when they find nothing new, because the vault keeps no record of a call that it refused with `lock_timeout`. When the relay is stopped in between, or when its database is away as the answer comes, the question stays on record without an answer, and that says that nobody knows how it ended. What cannot be written down is not asked. A case for which the relay cannot prepare a request waits in the same way, so it never holds up the others; then its number is missing, and the log says why. While nobody listens, none is counted. When the settings name another vault, everything that the former one confirmed is void, and the new one hears each case from its first revision.

20. **The relay asks the vault whose the sources of a case are.** It does so once the vault has confirmed the newest scope ([ADR-0057](ADR-0057-confirming-the-sources-of-a-case.md)). An answer counts only for the same vault, revision and digest, and only if it names exactly the sources of that scope. The answer for each source stays on record, and the database lets the relay set the sources of a revision as confirmed only while such an answer is there and none of them is missing in it. A new scope, a stopped case and another vault make that void.

    In a personal workspace nothing is read before that, because one person alone has named the sources ([ADR-0048](ADR-0048-personal-workspaces.md), decision 5). In every other organization the answer changes nothing. While a source is missing, the relay asks again once a day and whenever it starts. A vault that does not know the question refuses it and writes that down, so the relay then asks once a day for all cases together. It keeps that in memory only, so each start of the relay adds one refusal.

    A source that the vault had confirmed for any case of the organization and does not confirm any more is an error in the log, `security.evidence_source_lost`. It does not stop the case. In a personal workspace the case that was asked about shows nothing until all of its sources are confirmed. A case whose scope and sources were confirmed before stays readable, because the relay does not ask about the same scope again. So a loss shows only with the next question: after a change of a scope, or in a new case.

21. **One command connects a vault on a workstation, and the vault stays.** `pnpm evidence:vault start` makes it outside of the repository, fills it with signed, made-up records for the organizations of the example data, enrolls the API and the relay, each with its own key, and writes the settings of the gateway. Before it serves, and at every later start, it has to be the vault that was made there, its data has to be marked as made up, and it has to know exactly these two services with these keys and no source that nobody added with the command. A second start enrolls nothing and deletes nothing. The vault opens no network port. Removing it takes what the command has made and nothing else. Decision 10 stays: with the settings of staging or production no vault is accepted.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Speak the protocol of the socket directly, without a program in between | Two programs would have to agree on a protocol that is not part of the contract. The client program is written and tested together with the vault. Starting it costs time, which has to be measured |
| Read the vault's files, or load its library into the API | Past every custody record, and with the rights to change evidence |
| Repeat a call that ended badly | The ledger would show two releases for one request, and nobody could say which one was seen |
| Count an answer without a custody record as good and complete the record later | An access without a trace is what the record exists to prevent |
| Ask the vault to verify everything before each answer | The time grows with the vault, and the contract forbids it |
| Write the outcome as "failed" when the program had to be stopped | It would say that nothing was released, which nobody knows |
| Let the administration ask the vault itself | A second program with a way to the vault and a key for it, only to show four numbers |
| Give up a task when the vault is away for long | The vault's ledger would keep a release without an end, and nobody would look at it |
| Let the API register a scope while the person waits | The person who changes a case would wait for the vault, and could not change it at all while the vault is away |
| Send only the newest revision | The vault refuses gaps, and its record would not show what was allowed in between |
| Write down only how a try ended | A try is lost when the process is stopped before that, or when its database is away. The vault may have refused it without a record of its own, so nobody would know of it |
| Go on reading with the former scope until the vault has the new one | Somebody who was just excluded would still see evidence |
| Find the open cases with a query over all cases | It has to join two tables, and a change that is committed late can be overlooked. A row for each case is written with the change itself |

## Consequences

### Positive

- For each read, the API's record and the vault's record can be compared by the ID of the access, in both directions.
- A vault that hangs, dies, lies or answers for somebody else is tested, and each of these ends with the same clear refusal.
- The API's part can be tested without the vault, with the contract's own examples.
- A scope that somebody changes in only one of the two databases is found within a day, and until then the vault still refuses what its own scope does not cover.

### Negative and risks

- **The vault leaves the decision about people to the API.** It checks the signature of the service and compares the request with what is registered for the case. Who may see which case, and whether the person exists, is decided by the API alone. Whoever takes over the API can therefore ask for every case of every organization. Before anything is released, a custody record is written.
- **On a workstation the API and the vault run as the same user.** The API's process could read the vault's files. The ledger proves something only once the vault has a user of its own.
- One place for each organization means that two people of one organization wait for each other, and after a second the later one is refused.
- A read starts one more process and writes to two ledgers. With the real process, 95 of 100 lists took 62 ms or less on one Mac, with 11,000 records for each organization ([measurements](../evidence/phase-3b/README.md#measurements)). How it is with a vault that has been in use for long is open (DC-EVD-040 in the [register](../planning/deferred-capabilities.md)).
- When the third try fails too, the vault's ledger keeps a release without an end from the API. The vault's own recovery closes such a release as not known, and the API's record shows the three tries.
- **After each change of a scope a case shows no evidence for a moment**, and as long as the vault or the relay is away. That is the price of decision 14.
- While the vault listens and goes on refusing, each case that waits writes two rows for each try, the question and the answer: with a longest pause of 5 minutes (`RETRY_CAP_S`) up to 384 tries a day. The daily comparison writes two rows for each case as well. Nothing removes them yet.
- One relay asks about one case after the other, for all organizations together. Many changes in one organization delay the new scopes of the others, and nothing is read for their cases until then. This was not measured (DC-EVD-039 in the [register](../planning/deferred-capabilities.md)).
- A case that has stopped stays closed until a person looks at it. There is no page and no command for it yet, only the log and a statement for the administrator of the database, which leaves no entry in an audit trail.
- For the first registration of a case the vault checks that no other organization has the same case ID. With many organizations that takes longer; it was not measured.
- The made-up vault behaves as its author understood the contract. The first test with the real process found one misunderstanding: the vault gives the time of its last verification also for an organization that it refuses, and the API took that time for a yes. Nothing was released, and it is corrected. The test covers only what it asks, so there can be others.

## Follow-ups

| Item | When |
|---|---|
| A panel for the state of the vault in the staff console. The API has it; the console does not ask for it yet | With the next change of the console |
| Show the number of stopped cases to the staff, next to the state of the vault | A later change, before staging |
| A command or a page with which a person lets a stopped case go on, with an entry in the audit trail | Before staging |
| First reads from the real process with made-up data: crashes, restarts, wrong organizations, closed cases, and the custody of one case while another case and another organization have entries | Done in a test on 2026-12-28, with a vault made for that run. The API killed or without its database was tried with the made-up vault only |
| Look at the number of places and the limits again. They stay as they are for development with made-up data on one Mac (a written decision of 28 December 2026, taken under the owner's authority, recorded in coordination records not yet published). A list took about 60 ms, so somebody who has to wait for the place of their organization waits for much less than the second that is allowed, and the vault takes one question of an organization at a time anyway | Before staging, with DC-EVD-039 and DC-EVD-040 |
| Decide whether an old last answer of the vault to anybody stops reads as well. Its state names the moment | Decided with the same decision: it does not. That moment only says when somebody last asked. A vault that nobody asked for a weekend would be closed, and the read that could open it again would be refused. What has to be fresh is what decision 8 asks for: its word, its state and its full verification |
| A user of its own for the vault, custody of the keys, where it runs | Before staging |
| An operation of the contract that confirms the sources of a personal workspace | Built: decision 20 and [ADR-0057](ADR-0057-confirming-the-sources-of-a-case.md) |
| Ask about the sources in the daily comparison as well. A loss then shows within a day, also when no scope changes | Before staging |
| What a vault outside of a workstation needs (DC-EVD-043 in the [register](../planning/deferred-capabilities.md)) | Before staging |
| Let a case wait, and not stop, while the vault does not know its organization yet (DC-EVD-044) | Built: decision 17 |
| Ask once a day for each organization that the vault does not know, and not for each of its cases. Every question leaves a line in the vault's log of refusals, which has a size limit | Before staging |
| Show the customer and the staff that a case waits, and why (DC-EVD-045) | Before staging |

## Owner decisions pending

- Acceptance of this record.
- How long the outcomes, the statements and the questions and answers about scopes are kept (OD-08).

## References

- [`src/vault`](../../services/api-gateway/src/vault), [`connected.ts`](../../services/api-gateway/src/modules/evidence/connected.ts), [`statements.ts`](../../services/api-gateway/src/modules/evidence/statements.ts)
- [Migration 0025](../../services/api-gateway/migrations/0025_reading_through_the_vault.sql), [migration 0026](../../services/api-gateway/migrations/0026_state_of_the_evidence_store.sql), [migration 0027](../../services/api-gateway/migrations/0027_scopes_at_the_evidence_store.sql), [migration 0028](../../services/api-gateway/migrations/0028_questions_before_answers.sql), [migration 0029](../../services/api-gateway/migrations/0029_sources_at_the_evidence_store.sql)
- The vault of a workstation: [`vault.mjs`](../../infrastructure/environment/vault.mjs) and [how to use it](../setup/local-development.md#an-evidence-vault)
- Tests: [`integration/vault.test.ts`](../../services/api-gateway/test/integration/vault.test.ts), [`integration/scopes.test.ts`](../../services/api-gateway/test/integration/scopes.test.ts), [`unit/vault.ts`](../../services/api-gateway/test/unit/vault.ts), [`administration/overview.test.ts`](../../services/api-gateway/test/administration/overview.test.ts), the [made-up vault](../../services/api-gateway/test/fake-vault.mjs), and [`kept.test.mjs`](../../infrastructure/environment/kept.test.mjs) with the real one
