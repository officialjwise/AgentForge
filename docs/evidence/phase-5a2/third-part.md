# Phase 5A.2 evidence, third part

What was checked for requests and votes, with which result, and what was not checked. Why it is built like this is in [ADR-0063](../../adr/ADR-0063-requests-and-votes.md), the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md). The [first](README.md) and the [second part](second-part.md) have pages of their own.

**State: tested. The pull request says who reviewed it and when it was merged.** No program asks yet, and outside of tests nobody is asked to agree to anything. An agreement gives no permission: that is the fourth part. All organizations, people and programs in the tests are made up. The owner has not accepted it.

## Results

Everything ran on 31 December 2026 at commit `f3345040223a7450c7cfc4dcff44ac8c5de4a74a`, on one MacBook (Apple M2, 8 GB), with Node 22.23.5 and PostgreSQL 17 and NATS in Docker.

| What has to be shown | Where | Result |
|---|---|---|
| From asking to an agreement, with a line in the audit trail for each step | `integration/approvals.test.ts` | Passed |
| Whoever asked cannot agree, whatever role they have. A person counts once | `integration/approvals.test.ts`, `integration/votes.test.ts` | Passed |
| One refusal ends a request, also after somebody has agreed | `integration/approvals.test.ts` | Passed |
| Nobody can agree to something that they were not shown | `integration/approvals.test.ts`, `unit/requests.ts` | Passed |
| Votes at the same moment, a role that is taken away meanwhile, in both orders, and a session or an account that is over before the vote | `integration/approvals.test.ts` | Passed |
| A request is there for whoever asked and whoever can agree, and for nobody else | `integration/approvals.test.ts` | Passed |
| What the database refuses by itself, whatever the two processes do | `integration/votes.test.ts` | Passed |
| A run that is over takes its request along. A program that has ended is not heard any more | `integration/approvals.test.ts` | Passed |
| The content goes when the request is over, and the rest stays | `integration/approvals.test.ts`, `integration/mail.test.ts` | Passed |
| The rights in the older tables are the same before and after migration 0031. It gives up when a table is in use, and can be run again | `integration/migrations.test.ts` | Passed |
| What each database role can see and change, column by column | `administration/boundary.test.ts` | Passed |
| During a pause of the platform people can refuse and take back, and nothing else | `administration/effects.test.ts` | Passed |
| A backup with a request and a vote can be restored (80 tables, 74,613 rows, both compared) | `integration/restore.ts` | Passed |

The complete suites passed as well:

| Suite | Tests |
|---|---|
| Gateway, without a database | 194 |
| Gateway, `integration` | 543 |
| Gateway, `administration` | 194 |
| Local environment | 43 |
| Contracts | 915 |
| Isolation of organizations | 609 cases for 117 operations |
| Audit coverage | 62 operations, no entry missing |

`crash` and `outages` passed too. No test was skipped or cancelled.

## Runs before this one

They ran on earlier states of this part, on the same morning. None of them counts, and none was repeated without a change.

| Time (UTC) | What ran | What failed, and why |
|---|---|---|
| Until 03:35 | Whole suites | 6 tests of `integration` and 5 of `administration`: lists of tables, rights and operations did not know the new part yet. `isolation` and `restore` stopped at once |
| 04:07 | 13 files with database tests | **One failure was right:** everybody could execute the two new trigger functions. PostgreSQL runs them only as triggers, so it did no harm, and migration 0031 takes the right away now. The other failures, in three files, were mistakes in the tests |
| 04:21 | Whole suites | **One failure was right:** two operations had names that the administration uses already. They are now called `listStepApprovals` and `getStepApproval`. Four tests of `integration`, and `restore`, had mistakes of their own |
| 04:38 | Whole suites | `restore`: its approver was invented, and people sign in for real there |
| 04:56 | Whole suites | Nothing. The first round of planted mistakes followed |
| 05:39 | Whole suites, at `111862853e7b1acad6e1831d88715d272ed5c211` | Nothing. The second round followed |

## Mistakes planted in the code

One check, one lock, one right or one rule of a table is taken out at a time, and a test has to notice.

- **First round, 178 mistakes:** 146 noticed, 32 not. The code and the migration were right in all 32. For 21 of them there was no test, or one that could not notice. One of these tests had passed for the wrong reason: PostgreSQL gives the same error code when an isolation level is set too late. One mistake was planted without the test that covers it. Ten were not noticed because another check covers them.
- **Second round**, with the new tests: all 22 noticed, and three pairs of checks that cover each other, each pair taken out together.
- **Third round**, at the commit above: the other five pairs. All five noticed. The pair of the relay was in the first round.

**All in all, tests noticed 168 of 178.** The other ten are checks that stand there twice, and both stay:

- The browser session in which somebody asks belongs to them: in the statement and in the row policy of the table.
- The same for the session in which somebody votes: in the row policy for votes and in the one for sessions.
- The list of open requests leaves out what is over: by the time and by the state.
- Reading a request leaves an entry in the audit trail: the service writes it, and the access check writes one if the service did not.
- A request of a project belongs to the organization in the address: in the statement, in the row policies of requests and projects, and because an organization has a tenant of its own.
- A program that has ended is not heard: when its signature is checked, and once more in the transaction.
- The relay deletes only content whose time is over: in its statement and in its row policy. These are two of the ten.
- A request is held only in its own organization: in the function and in the row policy.
- A vote for a request that is not there is refused: because there is no row, and because its state is unknown.

With both checks of a pair taken out, a test notices, for each of them. For three pairs that says less than it seems, because the test meets the loss of the second check at another place first: a vote after the end (the list), the role that holds a request (holding), and a list that ends with an error, because nobody can tell the state of a foreign request (the project).

## Not checked

- **The runtime broker.** It does not ask yet.
- **A permission with an agreement**, and that it is used up once. The fourth part brings it.
- **Whether an approver understands what they see.** There is no page for it, and nobody has tried it.
- **More than one process for decisions.** How often a program can ask about a request is counted in one.
- **A restart of the database while requests are open.**
- **How long an answer takes.** That needs a quiet computer on its charger.
