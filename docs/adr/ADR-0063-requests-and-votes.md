# ADR-0063: Requests for an agreement, and votes

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-31 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 5A.2 Claude Code session |
| Finalize in | Phase 5A gate review |
| Related | [ADR-0061](ADR-0061-decisions-approvals-and-permissions.md) (decisions, approvals and permissions); [ADR-0062](ADR-0062-entry-point-for-programs.md) (the process that answers programs); [ADR-0059](ADR-0059-settling-a-run-with-an-unknown-outcome.md) (settling a run); [ADR-0049](ADR-0049-policy-rules-and-evaluation.md) (rules); [exchange-v1.md](../../packages/contracts/policy/exchange-v1.md); [prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md) (5A-F07, 5A-F19, 5A-N03, 5A-N04); FR-POL-002, FR-POL-003, FR-POL-005 |

## Context

A rule can say that somebody has to agree to a step before it happens. Until now the answer to such a step was always no, because nobody could be asked.

Two processes take part. The process "policy" talks to programs and knows the rules. The customer API talks to people and knows their sessions. Neither should be able to do the other's part: whoever takes over one of them should not get an agreement out of it alone. That is the aim. For the customer API it is not reached (see the risks).

People change their minds, two of them answer at the same moment, somebody loses a role while they vote, and a run is cancelled while its request is open. An approver has to see what they agree to. That can hold confidential things, and it should not stay in the database for longer than it is needed.

## Decision

1. **The policy process opens a request, and people vote in the customer API.** The policy process can write no vote. The customer API can open no request, change none and end none. The database enforces both with the rights of the two roles.

2. **Asking comes first, and it is a record of its own.** A signed-in person asks for one exact step in the customer API. It writes down who asked, in which session, for what, and whether they had just used a second factor (`asked.v1`). It says who asked and never that the step is allowed.

   | What is asked for | Who can | What else |
   |---|---|---|
   | To start or to resume a run, or to create a workspace (`step.ask`) | Organization owner and administrator; project administrator, maintainer and developer | The project is active |
   | To settle a run whose result nobody knows (`step.settle`) | Organization owner and administrator; project administrator and maintainer | A second factor from the last 15 minutes. It works in an archived project too, and for a run of one's own |
   | To open a folder of a computer (`step.folder`) | Organization owner and administrator | A second factor from the last 15 minutes |

   **`step.settle` settles nothing by itself.** It only records that this person asked for it. The broker then asks "now", and states the result in its own database if it gets a permission (ADR-0059).

3. **A record ends early rather than late.** It is good for 5 minutes at most, and never longer than the browser session in which the person asked. One person has at most about 100 open records in an organization.

4. **One record gives one request.** The process opens it when a program asks "may this be?" and the rules want somebody to agree. The run has to have a name, its records have to be writable as evidence, and the content must hold nothing that surely is a secret. The request ends with the record, so approvers have 5 minutes at most, also if the rule gives an hour. After a refusal the person asks again, which is a new record.

5. **"Whoever asked" is a list of persons, and an empty list is a no.** Nobody on it can agree or refuse, in whatever organization role. Today it holds the person who asked. The person behind an agent and both persons after a handoff will be added with those features. If the list were empty, nobody could agree.

6. **Only a signed-in person votes.** They need a role that the request names, in the organization or in the project of the request. A role in another project counts for nothing. If the request wants a fresh second factor, they need that too. Programs and agents have no operation for it, and a vote has to name a user and a session of theirs that is alive.

7. **A vote is a row, and it is never changed.** Somebody agrees, refuses with a reason, or takes back what they asked for. One person counts once. Whoever has agreed can still refuse, and **one refusal wins** until the agreement is used. Each vote names the fingerprint of the request, so it is about what the voter was shown.

8. **How a request stands is worked out and not stored.** Refused, taken back, agreed, over: all of these follow from the votes and the time. Only three ends are written, once: `outdated`, `run_ended` and `used`. One function of the database works the state out. It has the rights of a role of its own, so that it sees every vote and says the same to everybody.

9. **The table judges each vote once more.** Before a vote is stored, a trigger locks the request, reads its state by the clock of the database, and refuses a vote after the end, a vote by somebody who asked, taking back by somebody who did not, and an agreement without the second factor. What cannot be judged is refused. **It does not check everything.** Whether the voter has a role that the request names, whether their account is active, and whether they have just used their second factor: for these three the API alone vouches. With the next part the policy process looks at role and account again before an agreement gives a permission.

10. **Locks have one order**: the record, the request, then the organization and everything below it (`exchange-v1.md`, section 7). A vote reads role, account and session only after its locks. So a role that is taken away at the same moment either counts already or has to wait.

11. **What the approver sees is sealed for the time of the request.** The content is encrypted with AES-256-GCM for this one request, with a key out of `APPROVAL_SECRET`. The two processes know this secret and no other one does. Neither starts without it, and it must not be equal to another secret. The policy process cannot read back from the database what it has sealed.

    The API makes both hashes again before it shows anything: the one of the content, and the one of the request out of its columns. **If one of them differs, or the content cannot be opened, nothing of it is shown and nobody can agree.** Refusing and taking back still work.

12. **After the end the content goes, and the rest stays.** Whoever ends the request deletes the content in the same transaction. If only its time ends it, the relay deletes it within a minute, as long as the relay runs. The request, its fingerprints, every vote with its reason, who voted and when, and the end stay. An approver who looks later sees these, and `deleted` instead of the content. **There is no period for these records yet.** Nothing deletes them until the owner decides how long such records are kept (OD-08).

13. **Only those who asked or can agree see a request.** Everybody else gets the same answer as for a request that does not exist, also an owner whom the rule does not name. Auditors have the trail: reading a request and each vote stand there with the ID of the request, the step, what it is about, the fingerprints and who did what. Later answers to a program, and the end of a run, name the request and do not repeat all of it. The list shows neither call nor content, so only refused reading of the list is recorded. Reading one request is always recorded.

14. **A program that waits has two more messages.** One asks how its request stands and writes nothing. The other says that an attempt to start or to resume a run is over. That ends the request, and the attempt gets no other one. Neither gives anybody more than they had.

15. **During a pause of the platform people can still say no.** Asking and agreeing wait until the pause is over. Refusing and taking back work.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| People vote in the policy process | It would need the sessions of people and an entrance for browsers. One flaw there could both ask and agree |
| The customer API opens the requests | It would need the rules and the engine, and could make up what somebody is asked |
| The state as a column that each vote changes | Two votes at the same moment could overwrite each other, and the API would need the right to change a request |
| A pair of keys, so that the policy process could only seal | It would protect against somebody who has both that process and a copy of the database, for up to five minutes of content. The process sees the content of every question anyway |
| The content only by its hash | Nobody can agree to something that they cannot see |
| Keeping the content for later questions | It can hold confidential things. The fingerprint shows later whether a content is the one that was agreed to |
| A request that lasts longer than the record | A run could start on something that somebody wanted long ago (ADR-0061) |
| A refusal that others can outvote | Whoever knows a reason against a step would have to convince the others within minutes |

## Consequences

### Positive

- A flaw in the policy process gives no agreement by itself, because it cannot vote. The customer API cannot open, change or use up a request. It can vote for others, though (see below).
- Two people who answer at the same moment, a role that is taken away and a run that is cancelled have one outcome each.
- What somebody agreed to can be shown later by its fingerprints, without keeping the content.

### Negative and risks

- **Whoever takes over the customer API can make up every agreement to an open request.** The database only wants a session that is alive, of the person in whose name the vote is. It does not look at roles. So the vote can be in the name of anybody who is signed in, also of somebody without the role or from outside the organization, and the API's word counts for the second factor. The trail helps to notice it and does not prevent it (ADR-0061). With the next part, role and account are looked at again before an agreement gives a permission. After that, votes in the name of people who have the role and are signed in are still possible.
- **5 minutes are short.** Nobody is told by email that they are asked. That comes later.
- Somebody can agree while the person who asked has signed out already. The request looks open until its time is over. Nothing comes of it, because "now" refuses.
- The content of a request whose time is over stays, sealed, while the relay is stopped. Nobody is shown it.
- A password or another secret without a known form is not recognized. The approver sees it, and the description of the operation says so.
- One more secret. `pnpm setup:dev` adds it to an existing `.env` and changes no other value.
- The limit on open records is counted without a lock, so many questions at the same moment can go beyond it by a few.
- The policy process has two secrets now instead of one.

### What this does not do

- **An agreement gives no permission yet.** Until the next part "now" answers `approval_missing` when enough people have agreed.
- Outside of tests no request is opened, because the owner has not decided what counts as written evidence (ADR-0062, item 12).
- There is no page for approvers. The operations are in the customer API.

## Follow-ups

| What | When |
|---|---|
| A permission with an agreement, which is used up once. Approvers count only if their account and role still do | Next part of Phase 5A.2 |
| The runtime broker asks, waits and says that a run is over | Last part of Phase 5A.2 |
| Shares of organizations in the requests of a minute, looks included | Together with the broker's part |
| A page for approvers, and emails to them | Later, with the web workspace |
| How long requests, votes and the ends of attempts are kept | With OD-08 |
| The person behind an agent, and both persons after a handoff | Phase 6 and FR-LIF-012 |

## References

- PostgreSQL 17, [row security policies](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) and [explicit locking](https://www.postgresql.org/docs/17/explicit-locking.html)
- NIST SP 800-38D, [Galois/Counter Mode](https://doi.org/10.6028/NIST.SP.800-38D)
