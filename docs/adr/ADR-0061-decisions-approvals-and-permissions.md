# ADR-0061: Decisions, approvals and permissions

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-30 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 5A.2 Claude Code session |
| Finalize in | Phase 5A gate review |
| Related | [ADR-0049](ADR-0049-policy-rules-and-evaluation.md) (rules); [ADR-0050](ADR-0050-canonical-form-and-fingerprint-of-a-call.md) (fingerprint of a call); [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md) and [ADR-0059](ADR-0059-settling-a-run-with-an-unknown-outcome.md) (runtime); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md) (5A-F06 to F09, 5A-N03, 5A-N04); FR-POL-001 to FR-POL-005, NFR-POL-001, FR-LIF-012 |

## Context

The policy engine of Phase 5A.1 says yes, no or "somebody has to agree" about one exact call. Nothing asks it yet. Phase 5A.2 stores its answers, lets people agree, and gives a program a permission to act. The runtime broker is the first program that will need one.

Between the question and the act, time passes. Somebody loses a role, an organization is suspended, a branch becomes protected, or a run waits for a free place. A program may crash after it got its answer. Two programs may use one agreement at the same moment. And the program that asks is not the one that should say who wanted the step.

This record covers the contracts. The database, the entry point for programs and the customer API follow in parts of their own.

## Decision

1. **Two questions.** "May this be?" uses up nothing, and its answer is never enough to act. "Now" comes right before the step, judges everything again and can give a permission. One question for both would either use up an agreement for a run that is still waiting, or let a run start on an old answer.

2. **A permission is for one step, once, for 60 seconds at most.** It names the program, the organization, the project, the person, the action, the thing, the hash of the content, and for a run the run and the attempt. There is no permission for a run without a name, because it would fit every run. So a run is stored first and asked about afterwards.

3. **A program does not say who asked.** Its question has no member for that, nor for the mode, the roles or the state of an organization. That a person asked is shown by a record that the customer API writes for one step (`asked.v1`). Without a record nobody knows who asked, and then nothing is opened. Neither "person" nor "agent" would be a safe guess: the first opens what only a person may ask for, and the second hides that nobody looked. The question names for whom the step is done, and the service only compares that with the record. The record also has the environment that the person named. The service takes the class of it from the records of the project. **Because the person chooses it, the environment protects nothing by itself.** What has to keep a run away from staging is that it gets no credential and no network for it, and the network is open until Phase 4C closes it.

4. **Nobody agrees to their own request, whatever a rule says.** The format of the rules has no way to say otherwise, and the engine adds it to every agreement. As having asked count the person of the run, the person behind an agent, whoever made the call, and both persons after a handoff (FR-LIF-012). This is about persons and not about memberships. In a personal workspace nobody else is there, so what needs an agreement is denied.

5. **A vote is about a fingerprint.** The request for an approval has one of its own. It covers the call, what the approver was shown, who may agree, how many, who counts as having asked, the end, and a number made by chance. ADR-0050 left this open.

6. **What is shown is what is carried out.** The service makes the hash of the runtime again out of the content that it shows, and refuses if the two differ. It refuses as well if the content starts a program in another way than the call says. The input of a run is the exception: only its length and hash are in the content. The approver is told so, and is also told that nobody has checked what a program does. An interpreter such as `python` can do everything that a shell can.

7. **Ends are fixed when they are written, and nothing moves them.** The record that a person asked is good for 5 minutes, a permission for 60 seconds, an agreement for as long as its rule says. The earliest one counts. A run whose permission is over is refused with a code of its own, and nothing has started. Whoever wants it asks again. An open request never outlasts the record, so today somebody who has to agree has less than 5 minutes. The record also ends with the session of the person: whoever signs out takes back what they asked for. If an answer got lost and the same question comes again, it gets the same end and not another 60 seconds.

8. **The engine judges every step of the runtime.** Starting and resuming a run, settling one, creating a workspace and opening a folder each have a fixed risk and one kind of thing they are about ([`actions.v1.json`](../../packages/contracts/policy/actions.v1.json)). A rule can tell apart whether a program, a shell or a terminal is started. A rule that says nothing about it opens a program only, and holds back all three. No default rule opens a shell or a terminal, so both are denied.

9. **Settling a run and opening a folder take a person**, in the mode `edit`, with a second factor that was just used. The engine asks for all of this by itself, whatever a rule says. An agent that acts for this person cannot do it, and neither can a program.

10. **What puts much at stake says so.** A decision has the member `high_risk`. It is true for an external side effect, anything destructive, the use of a credential, reading evidence, staging, production, an environment that nobody knows, and every call to which somebody has to agree. Such a call happens only if its records can be written as evidence (FR-POL-005). Until the owner says what counts as written, the service refuses all of these outside of tests. **Settling a run and opening a folder are not on this list, by choice.** Nothing starts through either of them, and a workspace would stay blocked for as long as the evidence store is away. Their record says that the evidence store was away. This choice is about development, tests and calls without an environment. In staging, in production and in an environment that nobody knows, everything is on the list, and no default rule opens these two steps there. So a workspace that waits for somebody to settle its run stays blocked there, until there is a rule for it.

11. **Every program that reads an answer passes the same cases** ([`answers.v1.json`](../../packages/contracts/fixtures/policy/answers.v1.json)). An outcome, a member, a value or an obligation that a reader does not know is a no. What a program has to make sure of itself stands in the permission as an obligation with its value, for example that the network is closed. It holds that against what the backend has shown, never against what the run asks for.

12. **Locks, in one order.** "Now" locks what it relies on, reads the time after that, and judges again. Whoever takes away a role or suspends an organization either was first or has to wait. The roles are locked as well and not only the persons, because taking a role away changes no row of the person. [`exchange-v1.md`](../../packages/contracts/policy/exchange-v1.md) has the order and the steps.

13. **The work for one decision is counted.** Decisions of all organizations share one thread. Reading a bundle, a schema and arguments, and comparing globs with names, have limits that hold before and after characters are folded. The rules of the platform and those of an organization have a count each. A decision that would go beyond it is a denial with the reason `too_much_work`, never a request for an agreement. ADR-0049, item 12, has the limits.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| One question, whose answer is good until the run starts | An agreement would cover a run that waits for hours, with roles that nobody has any more |
| A signed token that the program checks by itself | Taking away a role would not reach a token that is already out, and "used once" needs a database anyway |
| The strictest isolation level of the database instead of locks | It notices only transactions that use it too, and the ones that take a role away do not |
| Giving an agreement back when the run did not start | Nobody can prove that nothing has started |
| A longer record that a person asked, so that others have more time to agree | A run could then start on something that somebody wanted long ago. The end stays short until the owner says otherwise |
| Letting the program say that a person asked | Whoever takes over the program could open what only a person may ask for |

## Consequences

### Positive

- What somebody agreed to, what they saw and what is carried out are tied together by hashes, and each can be worked out again later.
- A program that is written in another language can be held to the same cases.
- A question that comes twice, a crash after the answer and a lost answer never give two permissions.

### Negative and risks

- If somebody else has to agree, they have less than 5 minutes after the person asked.
- Who works alone can do nothing that needs an agreement. ADR-0049, item 9, has the open question.
- Somebody who names another environment than the one they mean, or none, avoids the agreement that staging or production asks for.
- Whoever takes over the customer API could write votes and records in the name of a person. The audit trail helps to notice it and does not prevent it.
- Somebody can agree to a run without knowing what its input does. The note says so and does not prevent it.
- A short content can be guessed and tried out against its hash, also after the content was deleted.
- If a run fails to start after it got its permission, the agreement is used up, and somebody has to agree again.

## Follow-ups

- Phase 5A.2: the schema of the database, the entry point for programs (an ADR of its own), requests and votes in the customer API, and the permission itself.
- Phase 5A.2, last part: the broker asks this service. Until then it reads development decisions from files, in development and test only.
- Phase 5A.3: tool calls inside a run. The record of a run does not cover them, so before Phase 6 each needs one of its own, or nobody knows who asked and it is denied. Schemas with regular expressions stay refused until something checks them that always ends in time.
- Phase 6: the server's own record of an agent's run. Until it exists, no real call is the call of an agent.

## Owner decisions pending

- Whether a person may agree alone to what their own agent asks for (ADR-0049, item 9). Until then nobody does.
- What counts as "the records can be written as evidence" before a production evidence store exists. Until then every call with `high_risk` is refused outside of tests.
- Whether real local runs go on with development decisions until Phase 4C can close the network. Until then they end when the broker asks this service.

## References

- [Asking whether a step may happen](../../packages/contracts/policy/exchange-v1.md), the protocol
- [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), JSON Canonicalization Scheme
- [PostgreSQL 17, explicit locking](https://www.postgresql.org/docs/17/explicit-locking.html)
