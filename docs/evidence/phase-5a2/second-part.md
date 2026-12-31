# Phase 5A.2 evidence, second part

What was checked for the process that answers whether a step may happen, with which result, and what was not checked. Why it is built like this is in [ADR-0062](../../adr/ADR-0062-entry-point-for-programs.md), the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md). The first part has [a page of its own](README.md).

**State: tested, reviewed and merged ([PR #133](https://github.com/officialjwise/AgentForge/pull/133)).** Nothing asks this process yet, so it stops nobody. All organizations, people and programs in the tests are made up. The owner has not accepted it.

## Results

Everything ran on 31 December 2026 at commit `30ce6c88187c618c9f9ca69fa5dd3b5cee6f122e`, on one MacBook (Apple M2, 8 GB), with Node 22.23.5 and PostgreSQL 17 and NATS in Docker.

| What has to be shown | Where | Result |
|---|---|---|
| Who asked, for what, with which role and in which session. One wrong thing at a time | `integration/steps.test.ts` | Passed |
| Whoever changes a fact waits for the answer, and a question waits for a change that is under way | `integration/steps.test.ts` | Passed |
| 5A-N04: fifty questions at the same moment give one permission | `integration/steps.test.ts` | Passed |
| 5A-N03: nothing that was allowed once can be played again | `integration/steps.test.ts` | Passed |
| One organization with slow rules, and a person with many organizations | `integration/steps.test.ts` | Passed |
| The audit trail verifies with entries of the customer API and of this process | `integration/steps.test.ts` | Passed |
| The rights of the four older database roles are the same before and after migration 0030 | `integration/migrations.test.ts` | Passed |
| Migration 0030 gives up when a table is in use, survives a lost connection and can be run again | `integration/migrations.test.ts` | Passed |
| What the two new database roles can see and change, column by column | `administration/boundary.test.ts` | Passed |
| A backup with these tables can be restored (76 tables, 63,494 rows, both compared) | `integration/restore.ts` | Passed |
| Reading a question, preparing the call, judging it and reading the rules are each counted | `integration/steps.test.ts` | Passed |
| Signing in, the text of a question, turns and shares, what never stands in a log | `unit/policy.ts` | Passed, 14 tests |

The complete suites passed as well, because this part changes files that they use:

| Suite | Tests |
|---|---|
| Gateway, without a database | 184 |
| Gateway, `integration`, 73 of them in `steps.test.ts` | 467 |
| Gateway, `administration` | 194 |
| Local environment | 42 |
| Contracts | 902 |
| Isolation of organizations | 567 cases for 110 operations |
| Audit coverage | 62 operations, no entry missing |

`crash` and `outages` passed too. No test was skipped. Three runs before this one do not count. Two were stopped, because the computer ran out of memory while other programs ran beside them. In the second of these a test of the administration, "staff sign in", had failed: its first connection to the database timed out. It passed in both later runs. In the third run one unit test failed, "nobody is waited for beyond the time, however often something comes": its client was still sending when the server ended the connection, as it should, and the test did not expect the error that a client gets then. The test is corrected; what it expects of the server is unchanged.

## Mistakes planted in the code

One check, one lock, one right or one rule of a table is taken out at a time, and a test has to notice.

- **First round**, at `d9a65ce0`: 160 mistakes planted, 149 noticed. In all eleven other cases the process was right. Six checks had no test. One mistake was noticed only as an error outside a test, which does not count here. Two mistakes were planted in a way that changed nothing or that stopped the process from starting. Two were not noticed because another check covers them.
- **Second round**, at `30ce6c88`: tests now notice nine of the eleven. All eleven, 13 others that the changed tests have to notice, and four new ones were planted. The code of the process is the same as in the first round.

**All in all, a test noticed 162 of 164.** The other two checks stand there twice, and both stay:

- A step that is about to happen never waits for an agreement. Two other conditions cover this: such a question about a run always names its attempt, and for no other step can anybody be asked to agree.
- A step about a project is about the project that the question names. The policy engine refuses any other call.

With both checks of a pair taken out, a test notices.

## Not checked

- **The runtime broker.** It does not ask this process yet.
- **An agreement.** Nobody could be asked for one with this part, so a step that needs one was refused.
- **Asking again for a step without an attempt after a no.** With this part the record that the person asked stayed with the first question. The [third part](third-part.md) changed that.
- **A question with bytes that are no UTF-8.** The process reads them as a replacement character instead of refusing the text. The signature covers the bytes as they came. The third part refuses them, with a test.
- **A browser session that runs out** while something that the person asked for in it is still good. Since the third part such a record ends with the session.
- **More than one process.** The turns and shares are counted in one.
- **How long an answer takes.** That needs a quiet computer on its charger.
