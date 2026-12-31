# ADR-0062: An entry point for programs that ask whether a step may happen

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-30; decisions 2, 4, 5, 6 and 12, the open points and the follow-ups changed on 2026-12-31 with [ADR-0063](ADR-0063-requests-and-votes.md) |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 5A.2 Claude Code session |
| Finalize in | Phase 5A gate review |
| Related | [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md) (one codebase, two entry points; this record adds a third); [ADR-0061](ADR-0061-decisions-approvals-and-permissions.md) (decisions and permissions); [ADR-0063](ADR-0063-requests-and-votes.md) (requests and votes); [ADR-0049](ADR-0049-policy-rules-and-evaluation.md) (rules); [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md) (runtime); [exchange-v1.md](../../packages/contracts/policy/exchange-v1.md); [prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md); FR-POL-001 to FR-POL-005, NFR-POL-001 |

## Context

The runtime broker has to ask whether a step may happen, and the answer depends on what the control plane knows: the organization, the project, the roles of a person, their session, the active rules. The policy engine is a library without a database. Something has to read these records, judge, write down the answer and give a permission.

Three places are possible: the broker itself, the customer API, or a process of its own. The broker has a database of its own and is written in Go. The customer API is open to browsers and holds the secrets of sessions and cursors.

One question can also be expensive. An organization can have many rules, and all organizations share one thread. Whoever has slow rules, or many organizations, must not make the others wait.

## Decision

1. **A third entry point of the control plane.** The process "policy" is the same codebase as the customer API and the administration API, with a port, a database role, a password and a way of signing in of its own. It listens on this machine only. No session, no cookie and no token of a person opens it. This amends decisions 3 and 4 of ADR-0016, which know two entry points.

2. **It holds two secrets: its database password, and `APPROVAL_SECRET`.** With the second one it seals what an approver is shown, and the customer API opens it (ADR-0063). It cannot open a session, seal a cursor, send an email or publish an event. It does not start without both, and the other processes start without knowing the password.

3. **A program signs each question with a key of its own.** The list of programs has the public half (Ed25519), the actions about which the program can ask, and whether it may also act for nobody. A token is good for one text and for 60 seconds. There is no shared secret and no token to steal from the database. Only somebody with access to the deployment changes the list.

4. **The contract is a document with JSON schemas, not an OpenAPI file.** There are three operations: the question, how a request stands, and that an attempt is over. Their readers are programs in several languages, and each text has one spelling. An OpenAPI file could not say that. The two public OpenAPI files stay as they are.

5. **Its database role reads what a decision depends on and changes none of it.** Column grants leave out every address, name, token and digest. Row policies show one organization and one person at a time. The role adds questions, decisions, permissions, requests, ended attempts and its own entries of the audit trail. It changes two things, each of them once: it uses up the record that a person asked, and it writes the end of a request. It deletes one thing: what an approver was shown, and only when the request is over. It can read votes and add none.

6. **A function takes the locks, with a role of its own.** PostgreSQL lets nobody lock a row who could not change it. So `policy.hold` belongs to `af_policy_hold`. Nobody signs in as that role, and it belongs to no other. It sees only the columns that the locks need, of one organization and one person, and its policies refuse every new version of a row. So the function could not change one even by mistake. It takes the locks in the order of the contract and does nothing else, and only `af_policy` may call it. The same role has two more functions (ADR-0063). `policy.hold_request` locks one request for the customer API, which cannot change one either. `policy.state_of` says how a request stands. For that the role also reads the votes, so it no longer only locks: of each vote it sees the organization, the request and the choice, and not who cast it. The owner of the tables can hand functions to this role, because a migration has to, and gets none of its rights by that.

7. **One transaction, one moment.** After the locks, one statement reads every fact together with the time of the database. The answer leaves only when everything is committed. A permission is counted from the time before that statement.

8. **A question is answered once.** Its ID, the hash of its text and the answer are stored. The same question from the same program gets the same answer for 60 seconds, with the seconds of a permission counted again. Anything else under the same ID is refused.

9. **Each organization and each person has a share.** A question takes a place before it takes a connection of the database. Organizations take turns, and none of them alone gets more than half of the places. The time of the thread is counted for each organization, for each person and for everybody together: reading the question, loading the rules, preparing the call and judging. A used-up share gives `too_many_questions`, which is a no and never "somebody has to agree". The person counts only once the record shows who it is, so nobody can use up the share of somebody else.

10. **What the program names is remembered.** The runs, workspaces and backends of the runtime are in another database. The first question about one of them says to which organization and project it belongs, and every later one has to say the same. This does not prove that the first one was right: the program is trusted for its own records.

11. **Rules become active through a command.** `pnpm setup:dev` and `pnpm db:migrate` make the reviewed rules of the release count. A version never changes its content, and nothing goes back to an older one. Changing rules through the administration, with a second person, comes with Phase 5A.3.

12. **Whether something can be written as evidence is answered with no.** The owner has not decided what counts as written. There is no setting for it. Only a test can put another answer there. So today a step that puts much at stake is refused, also one to which somebody would have to agree. Outside of tests nobody is asked for that reason.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| The broker judges by itself, with the engine or a copy of it in Go | It would need the roles, sessions and rules of the control plane, and a second engine that has to say the same |
| The customer API answers the programs as well | A process that browsers reach would hold the right to give permissions. One flaw there would open the runtime |
| A shared secret or a Keycloak client for each program | A secret can be copied from either side. With Keycloak, no step could start while the sign-in service is away |
| mTLS on the machine | It proves which program connects, not which text it sent. It needs certificates and their renewal. It can come on top when the process runs on another machine |
| The function runs with the rights of the tables' owner | PostgreSQL joins the policies of a role with OR. New ones for the owner would widen what every other function of the owner sees, and could combine with its older ones to a change that none of them allows |
| A role that may change the rows, so that it can lock them | Then a flaw in this process could give somebody a role or end a suspension |
| SERIALIZABLE instead of locks | It would refuse at the end instead of waiting, and the reason would be hard to say. The other writers would have to use it as well |

## Consequences

### Positive

- A flaw in the customer API gives no permission, and a flaw in this process changes no role, no project and no session.
- A question that comes twice, a crash in between and a lost answer have one outcome.
- Slow rules cost the organization that has them.

### Negative

- One more process, one more role and two more secrets. `pnpm setup:dev` adds them to an existing `.env`.
- The migration adds row policies to nine older tables. It gives up after one second if one of them is in use.
- Everybody shares the counters of one process. With a second one, each would count for itself.
- The limit on requests in a minute has no shares for organizations. A program that asks for all of them can use it up with many small questions of one. Nothing is allowed by that, but the others wait.
- The process has to be signed in to before the JSON of a question is looked at, but the framework has parsed the text by then. The size limit applies before that.

### Shown by tests

The locks hold, the audit trail verifies with entries of both kinds, and the rights of the older roles stay as they were ([evidence](../evidence/phase-5a2/second-part.md)). All of it ran on one computer, with made-up data.

### What this does not do

- It gives no protection against somebody who controls the program that asks. Such a program can start something without asking. What it says about its own records is believed.
- A program that ends keeps the permissions that it already has, for 60 seconds at most.
- The overview of the administration does not show this process yet.
- The command that adds or ends a program and makes rules count writes down when, and not who.

## Follow-ups

| What | When |
|---|---|
| Requests and votes | Built with [ADR-0063](ADR-0063-requests-and-votes.md) |
| Only a permission takes the record of a step without an attempt | Built with ADR-0063 |
| A record that ends no later than its browser session | Built with ADR-0063 |
| Permissions with an agreement | Next part of Phase 5A.2 |
| The runtime broker asks this process | Last part of Phase 5A.2, before any real run uses it |
| Shares of the requests in a minute, here or in the broker | Together with the broker's part |
| Who added a program or made rules count | Before staging |
| Rules of an organization, new versions of the platform's rules | Phase 5A.3 |
| Shared counters, and a sign of life in the overview | Before a second process runs |

## References

- PostgreSQL 17, [explicit locking](https://www.postgresql.org/docs/17/explicit-locking.html) and [row security policies](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)
- [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519) (JWT), [RFC 8037](https://www.rfc-editor.org/rfc/rfc8037) (EdDSA in JOSE), [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (canonical JSON)
