# Phase 5A.2 evidence, third part

What was checked for requests and votes, with which result, and what was not checked. Why it is built like this is in [ADR-0063](../../adr/ADR-0063-requests-and-votes.md), the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md). The [first](README.md) and the [second part](second-part.md) have pages of their own.

**State: tested. The pull request says who reviewed it and when it was merged.** No program asks yet, and outside of tests nobody is asked to agree to anything. An agreement gives no permission: that is the fourth part. All organizations, people and programs in the tests are made up. The owner has not accepted it.

## Results

Everything ran on 31 December 2026, between 15:21 and 15:44 UTC, at commit `c70aaff0e8c0f3d0243649054e7d91f0fb949f04`, on one MacBook (Apple M2, 8 GB), with Node 22.23.5 and PostgreSQL 17 and NATS in Docker. **`integration` is the exception.** One of its test files was corrected after a hosted run (see [below](#the-hosted-run-that-failed-in-one-test)), so the whole suite ran again on 1 January 2027, between 01:50 and 01:53 UTC, at commit `60ddf3e0d83ac8c3454a97927ebb37c9c4387aa9`. The other suites were not repeated, because nothing but that file changed and none of them uses it. Formatting, lint and type checks did run again.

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
| A backup with a request and a vote can be restored (80 tables, 73,275 rows, both compared) | `integration/restore.ts` | Passed |

The complete suites passed as well:

| Suite | Tests |
|---|---|
| Gateway, without a database | 194 |
| Gateway, `integration` | 547 |
| Gateway, `administration` | 194 |
| Local environment, and the tests of the Postman collections | 36 |
| Scripts of the gateway: compatible contracts, one license, separation of the callers | 9 |
| Contracts | 915 |
| Policy engine | 193 |
| Web app, unit tests | 586 |
| `identity`, `journeys`, `live` and `seed`, with a real Keycloak | 25, 53, 51 and 12 |
| A restart of Keycloak | 4 |
| Postman collections | 338 requests of customers and 256 of staff, none failed |
| Isolation of organizations | 609 cases for 117 operations |
| Audit coverage | 62 operations, no entry missing |

`crash` and `outages` passed too, and so did formatting, lint, type checks and the checks of the contracts and the collections. The tests of the staff console, the website, the shared design and the emails passed as well. No test was skipped or cancelled.

**Two parts of the hosted jobs were missing in the runs before the pull request, and they should have been there.** Of the web app only one test file had run, `live-people.test.tsx`, because this part changes it. The stages that need the identity provider, `identity`, `journeys`, `live`, `seed` and `postman`, had not run at all. The hosted jobs found what both would have shown (see below). All of them are in the results above.

### The Postman run opens a request itself

104 of 112 customer operations succeeded against the running programs (4 of them about a request that only this run opens). Seven more succeeded with the synthetic evidence store only, and one is only refused, with the reason on [its page](../../../postman/execution-customer.md).

Outside of tests no request opens yet. So that somebody has a request to agree to, the run asks as a program, and the application for decisions runs inside the test program. Its code, its rules and the signature are the real ones. **A stand-in says that the records of the step can be written as evidence.** The four operations about such a request, `getStepApproval`, `agreeToStep`, `refuseStep` and `withdrawApproval`, are counted on a line of their own.

- **With a stand-in that says no, no request opens, and the run fails.** That was tried at the same commit: `No request opened: 200 evidence_unavailable` at both steps in which max asks, 2 failed requests, and exit code 1.
- **A guard keeps the stand-in from running elsewhere by mistake.** The function `questioned` in `postman/programs.mjs` refuses anything but the disposable stack of the tests, by the name of the stack and two settings of the test runner. A test shows each of the three. No setting reaches the place of the stand-in: the process for decisions passes nothing to it, and neither it nor one of the two APIs starts with the switch of the tests.

## Other runs

They ran on other states of this part, on 31 December 2026. None of them counts for the code as it is now, and none was repeated without a change.

| Time (UTC) | What ran | What failed, and why |
|---|---|---|
| Until 03:35 | Whole suites | 6 tests of `integration` and 5 of `administration`: lists of tables, rights and operations did not know the new part yet. `isolation` and `restore` stopped at once |
| 04:07 | 13 files with database tests | **One failure was right:** everybody could execute the two new trigger functions. PostgreSQL runs them only as triggers, so it did no harm, and migration 0031 takes the right away now. The other failures, in three files, were mistakes in the tests |
| 04:21 | Whole suites | **One failure was right:** two operations had names that the administration uses already. They are now called `listStepApprovals` and `getStepApproval`. Four tests of `integration`, and `restore`, had mistakes of their own |
| 04:38 | Whole suites | `restore`: its approver was invented, and people sign in for real there |
| 04:56 | Whole suites | Nothing. The first round of planted mistakes followed |
| 05:39 | Whole suites, at `111862853e7b1acad6e1831d88715d272ed5c211` | Nothing. The second round followed |
| 06:02 | Whole suites, at `f3345040223a7450c7cfc4dcff44ac8c5de4a74a` | Nothing. The third round followed, and then two independent reviewers read the code. **One of them found a mistake:** if the list of those who asked had an empty place, the table did not notice a vote by somebody who may not cast it. Nothing writes such a list, and the table refuses the vote now |
| 06:28 | Whole suites, at `6e6b66c8035d2a41583b9defab69950ec3969bba` | Nothing. The fourth round followed |
| 06:40 | Hosted jobs of the pull request, for the first time, at `af7f78b8032cb38189d5f0a5e0a0362b4d03e94a` | 19 of 21 passed. **Both failures were right.** `problems.test.ts` of the web app: a vote can be refused for four reasons that are new in the interface, and the web app had no words for them. And the stage `postman`: for six of the seven new operations there was neither a request that succeeds against the running programs nor a reason why not. Both are corrected |
| 15:06 | `postman`, and the same with a stand-in that says no, with the new collections before they were committed | Nothing. The second run failed, as it has to |
| After 15:45 | Hosted jobs of the pull request, for the second time, at `8ace7e866a7e158c067736309ee1ce8cc0bb3779` | 20 of 21 passed. One test of `integration` failed, because of a mistake in the test. The next section says more |

### The hosted run that failed in one test

In `a vote that waited until the time was over does not count`, a vote waits for a lock that the test holds until the time of the request is over. The answer has to be `request_expired`. In the hosted run it was `dependency.unavailable`.

**The cause is in the test.** It went on as soon as exactly one session waited for its lock. Two test files run at a time, and each of them locks all tables for a moment when it ends. With such a second session the test saw two, and kept its lock until the time limit of the API cancelled the vote.

- **Shown:** the old test fails in the same way, with the same answer, when a second session locks the tables just after the vote was sent. It also fails when the second session has the tables first. The corrected test passes in both cases. Each ran once, as part of the whole file.
- **Inferred:** that this is what happened in the hosted run. Its log does not name the sessions that waited. The times fit: the test took about one second longer than in the other runs, and the test file beside it lost two seconds at its end.
- **Corrected:** three tests of this file counted the sessions that waited, and one of them took the first for the vote. They now recognize the session that they mean. Whoever locks the table of votes takes the turn of the other files first. No limit and no expected result is different. Reading the other test files that wait for a lock showed no other place with this mistake.
- **New test:** a vote that the time limit cancels leaves nothing behind, both while it waits to be written and after it was written. No vote is stored and nothing is added to the audit trail, the content stays, the request stays open, and the same request can be sent again with the same key.

## Mistakes planted in the code

One check, one lock, one right or one rule of a table is taken out at a time, and a test has to notice.

- **First round, 178 mistakes:** 146 noticed, 32 not. The code and the migration were right in all 32. For 21 of them there was no test, or one that could not notice. One of these tests had passed for the wrong reason: PostgreSQL gives the same error code when an isolation level is set too late. One mistake was planted without the test that covers it. Ten were not noticed because another check covers them.
- **Second round**, with the new tests: all 22 noticed, and three pairs of checks that cover each other, each pair taken out together.
- **Third round**, at `f3345040223a7450c7cfc4dcff44ac8c5de4a74a`: the other five pairs. All five noticed. The pair of the relay was in the first round.
- **Fourth round**, at `6e6b66c8035d2a41583b9defab69950ec3969bba`: the old comparison, which let a vote pass if the list had an empty place, and the checks around it. All noticed, apart from the one for a request that is not there, which others cover.

**All in all, tests noticed 169 of 179.** The gateway, its migrations and the policy packages have not changed since the fourth round. The other ten are checks that stand there twice, and both stay:

- The browser session in which somebody asks belongs to them: in the statement and in the row policy of the table.
- The same for the session in which somebody votes: in the row policy for votes and in the one for sessions.
- The list of open requests leaves out what is over: by the time and by the state.
- Reading a request leaves an entry in the audit trail: the service writes it, and the access check writes one if the service did not.
- A request of a project belongs to the organization in the address: in the statement, in the row policies of requests and projects, and because an organization has a tenant of its own.
- A program that has ended is not heard: when its signature is checked, and once more in the transaction.
- The relay deletes only content whose time is over: in its statement and in its row policy. These are two of the ten.
- A request is held only in its own organization: in the function and in the row policy.
- A vote for a request that is not there is refused: because there is no row, and because its state is unknown. Since the comparison was corrected there is a third reason: nobody stands in a list that is not there.

With both checks of a pair taken out, or all three, a test notices, for each of them. For three pairs that says less than it seems, because the test meets the loss of the second check at another place first: a vote after the end (the list), the role that holds a request (holding), and a list that ends with an error, because nobody can tell the state of a foreign request (the project).

**A fifth round, for the Postman run**, at the commit in the results: 15 mistakes in its report, in the list of the four operations and in the guard, all 15 noticed. Among them: a request of the four that was refused, not sent or answered wrongly, and counts as a success anyway.

**A sixth round, for the new test**, with the corrected test file before it was committed: a vote that is written outside the transaction of its entry in the trail, and a cancelled statement that is not reported as `dependency.unavailable`. The test that failed in the hosted run got one too: the database does not look whether the request is over. All three noticed. The first had to be planted again, at `60ddf3e0d83ac8c3454a97927ebb37c9c4387aa9`, because in its first form it broke every vote. The second time only the new test failed, and it also failed without its look at the lock, because a vote was stored.

## Not checked

- **The hosted jobs do not build the web app (`apps/web`) and do not run its browser tests.** They lint it, check its types and run its unit tests. Both ran on 31 December, between 16:22 and 16:29 UTC, on the same computer at `8ace7e866a7e158c067736309ee1ce8cc0bb3779`: two builds, 9 tests of the build that is meant for the real API, and 438 browser tests of the preview. None failed, and 4 browser tests were skipped. Nothing in `apps/web` has changed since.
- **Not run here, because this part changes nothing there:** the build and the browser tests of the website, the check of the dependencies for known weaknesses, the license inventory, the runtime and the native code. The hosted jobs run them.
- **The runtime broker.** It does not ask yet.
- **A permission with an agreement**, and that it is used up once. The fourth part brings it.
- **Whether an approver understands what they see.** There is no page for it, and nobody has tried it.
- **More than one process for decisions.** How often a program can ask about a request is counted in one.
- **A restart of the database while requests are open.**
- **How long an answer takes.** That needs a quiet computer on its charger.
