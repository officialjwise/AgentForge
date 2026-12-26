# ADR-0052: Reading evidence through the vault

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-25 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3B Claude Code session |
| Finalize in | Phase 3 gate review, after the first reads from the real vault process. Every number in it is provisional until then |
| Related | [ADR-0045](ADR-0045-cases-and-access-to-evidence.md) (what the API records around a read); [ADR-0040](ADR-0040-development-evidence-vault.md), section 12; [the access contract](../../packages/contracts/evidence-access/evidence-access-v1.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md); FR-IDN-007 |

## Context

The API knows who may ask for the evidence of a case, and records every request before and after it ([ADR-0045](ADR-0045-cases-and-access-to-evidence.md)). The vault is on `main` since 2026-12-25. Its contract says how a service asks it: one signed request, one answer, and a custody record before anything is released. What was missing is the part in between, on the side of the API.

Three things make it harder than a call to another service:

- An answer can be lost after the vault released it. Nobody may then claim that nothing was released, or that all went well.
- The vault can be slow, busy or stopped, and the caller must be able to tell that from a case without evidence.
- The command that the vault has today verifies every log of an organization for each request. The contract forbids that. A process that stays open and has verified before is being built. It is not on `main`.

This record is about the client in the API. It was built and tested against a made-up vault. **No real vault is connected**, and the settings have none by default.

## Decision

1. **One call is one run of the vault's own client program.** The API starts it from a fixed path, without a shell, with an empty environment and in a group of its own. The signed request goes in through standard input, and at most one document of 1 MiB comes out. The program talks to the vault over a local socket. The API opens no file of the vault and knows no path in it.

2. **Four records stand around every answer, in this order:** the attempt in the API's database, the release in the vault's custody ledger, the end of the release in the same ledger, and the outcome in the API's database. An answer is shown only after the fourth. If any of them is missing, nothing is shown. An answer without the ID of its custody record is thrown away, also when everything else about it is right.

3. **An answer is used whole or not at all.** It has to pass all five rules of section 6 of the contract: exit code and document agree, the document is valid, it answers this request, each record in it is a valid envelope, and a read names its custody record. The API then asks its own database again whether this person may still see the answer, and compares each record of evidence with the case. A code that this version does not know is a refusal and never a success.

   The entries of a custody history cannot be compared like that, because they name neither a case nor an organization. The API throws the history away when an access in it was, by the API's own records, for another case of the same organization. For every other entry it relies on the vault alone. The contract says that the vault never returns a record of another case.

4. **Every other end has one of three names.** *Refused*: the vault, or the API before it asked, said no. *Failed*: the vault could not serve, or was not reached. *Unknown*: something was asked, and what came back says nothing for certain, for example because the program was stopped. The caller sees 503 `evidence.store_unavailable` in all three cases, apart from the three answers that ADR-0045 names. The exact code, the way the program ended and the time it took stay in the outcome.

5. **A call is never repeated by the API.** The vault may have released something although nobody received it, so a second call is a new access with records of its own. The person asks again.

6. **The vault is told what nobody knows.** An unknown outcome leaves a task in the same transaction. After 18 seconds, when the call is certainly over, a job tells the vault with a signed statement (`custody.record_outcome`) that nobody knows how the release ended. It tries three times, a minute apart. A try is counted before it begins, so a stop in the middle uses it up. If the vault could not be reached or no place was free, nothing was said, and the try is given back. While nobody listens, none begins and the task stays. When the API stops, it finishes the task it has begun and leaves the others for the next start. If the vault knows the outcome already, the vault's record stands.

7. **Limits, and none is raised to hide that something is slow.**

   | Limit | Value | Why |
   |---|---|---|
   | One call | 8 s, then the program and everything it started are ended | A person waits for it. The vault's own limit has to be shorter, so that a slow read normally ends as a refusal on record |
   | Calls at the same time | 4, and 1 for each organization | One organization can never take every place. Not measured yet |
   | Waiting for a place | 1 s | A call that starts late only becomes late inside the vault |
   | Life of a request | 10 s, once | The longest that the vault accepts by default |

8. **No read without a vault that says it is verified.** The API asks the vault about itself once a minute. It sends no read when it has heard nothing for 150 seconds, when the vault has another name or a longer limit than the API, or when the organization was not fully verified within the last 26 hours. That is one day between two full verifications, and two hours for one that is late. In between, the vault checks everything that is in an answer for that answer. Damage to a record that nobody reads can therefore stay unnoticed for about a day.

9. **Each service has a key of its own.** It signs requests to the vault and nothing else. The file has to belong to the user of the process and be closed to everybody else, or the API does not start. `pnpm evidence:keys` makes the keys for a workstation and never replaces one that is there.

10. **On a workstation only.** With the settings of staging or production the API refuses to start when a vault is named. Where a vault runs there, and who keeps its keys, is not decided.

11. **The API works without the vault.** It starts and goes on with everything else, also when the client program is missing or damaged, and finds a vault that comes back by itself.

12. **Only a vault process that stays open counts as connected.** Reads through the command that verifies everything for each request are tests. They do not close the evidence part of the Phase 3 gate.

13. **The staff see how the vault is, and nobody's name.** Each time the customer API has asked the vault about itself, it writes the answer into one row of its database: whether the vault can be used, whether it takes statements, how many organizations nobody has verified lately, and since when the one that waits longest has been waiting. The administration shows that, and how many questions got no answer in the last 24 hours. It has no way to the vault, no key for it, and no right to see the accesses. Which organizations are meant stands in the vault's own state, on the machine where it runs. After 150 seconds without a new look the row counts for nothing, and the vault is shown as down.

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

## Consequences

### Positive

- For each read, the API's record and the vault's record can be compared by the ID of the access, in both directions.
- A vault that hangs, dies, lies or answers for somebody else is tested, and each of these ends with the same clear refusal.
- The API's part can be tested without the vault, with the contract's own examples.

### Negative and risks

- **The vault leaves the decision about people to the API.** It checks the signature of the service and compares the request with what is registered for the case. Who may see which case, and whether the person exists, is decided by the API alone. Whoever takes over the API can therefore ask for every case of every organization. Before anything is released, a custody record is written.
- **On a workstation the API and the vault run as the same user.** The API's process could read the vault's files. The ledger proves something only once the vault has a user of its own.
- One place for each organization means that two people of one organization wait for each other, and after a second the later one is refused.
- A read starts one more process and writes to two ledgers. How long that takes with the real process is not known.
- When the third try fails too, the vault's ledger keeps a release without an end from the API. The vault's own recovery closes such a release as not known, and the API's record shows the three tries.
- The made-up vault behaves as its author understood the contract. Only reads from the real process can show a common misunderstanding.

## Follow-ups

| Item | When |
|---|---|
| Register the scope of a case with the vault, and compare both sides. Until then no case can be read through a vault outside of tests | The next change |
| A panel for the state of the vault in the staff console. The API has it; the console does not ask for it yet | With the next change of the console |
| First reads from the real process with made-up data: crashes, restarts, wrong organizations, closed cases, and the custody of one case while another case and another organization have entries | When the open vault process is reviewed and on `main` |
| Measure the time of a read, then set the number of places and the limits | With the first reads |
| Decide whether an old last answer of the vault to anybody stops reads as well. Its state names the moment | With the first reads |
| A user of its own for the vault, custody of the keys, where it runs | Before staging |
| An operation of the contract with which somebody confirms the sources of a personal workspace. Its evidence stays closed until then | With the next version of the contract |

## Owner decisions pending

- Acceptance of this record.
- How long the outcomes and statements are kept (OD-08).

## References

- [`src/vault`](../../services/api-gateway/src/vault), [`connected.ts`](../../services/api-gateway/src/modules/evidence/connected.ts), [`statements.ts`](../../services/api-gateway/src/modules/evidence/statements.ts)
- [Migration 0025](../../services/api-gateway/migrations/0025_reading_through_the_vault.sql), [migration 0026](../../services/api-gateway/migrations/0026_state_of_the_evidence_store.sql)
- Tests: [`integration/vault.test.ts`](../../services/api-gateway/test/integration/vault.test.ts), [`unit/vault.ts`](../../services/api-gateway/test/unit/vault.ts), [`administration/overview.test.ts`](../../services/api-gateway/test/administration/overview.test.ts), and the [made-up vault](../../services/api-gateway/test/fake-vault.mjs)
