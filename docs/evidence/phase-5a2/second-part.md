# Phase 5A.2 evidence, second part

What was checked for the process that answers whether a step may happen, with which result, and what was not checked. Why it is built like this is in [ADR-0062](../../adr/ADR-0062-entry-point-for-programs.md), the protocol in [`exchange-v1.md`](../../../packages/contracts/policy/exchange-v1.md). The first part has [a page of its own](README.md).

**State on 2026-12-30: written, and not tried against a database.** Nothing asks this process yet, so it stops nobody. All organizations, people and programs in the tests are made up. The owner has not accepted it.

## Results

**There is no result that counts yet.** During development the code compiled, the 182 unit tests of the gateway passed, and so did the 11 of the local environment. None of them needs a database.

| What has to be shown | Where | Result |
|---|---|---|
| Who asked, for what, with which role and in which session. One wrong thing at a time | `integration/steps.test.ts` | Not run |
| Whoever changes a fact waits for the answer, and a question waits for a change that is under way | `integration/steps.test.ts` | Not run |
| 5A-N04: fifty questions at the same moment give one permission | `integration/steps.test.ts` | Not run |
| 5A-N03: nothing that was allowed once can be played again | `integration/steps.test.ts` | Not run |
| One organization with slow rules, and a person with many organizations | `integration/steps.test.ts` | Not run |
| The audit trail verifies with entries of the customer API and of this process | `integration/steps.test.ts` | Not run |
| The rights of the four older database roles, compared before and after migration 0030 | `integration/migrations.test.ts` | Not run |
| Migration 0030 gives up when a table is in use, survives a lost connection and can be run again | `integration/migrations.test.ts` | Not run |
| What the two new database roles can see and change, column by column | `administration/boundary.test.ts` | Not run |
| A backup with these tables can be restored | `integration/restore.ts` | Not run |
| Signing in, the text of a question, turns and shares, what never stands in a log | `unit/policy.ts` | Passed during development, 13 tests |

## Mistakes planted in the code

There is a list of 154 mistakes: one check, one lock, one right or one rule of a table is taken out at a time, and a test has to notice. **None of them has been planted yet**, because nearly all of them need the database.

## Not checked

- Everything in the table above that says "Not run".
- **The runtime broker.** It does not ask this process yet.
- **An agreement.** Nobody can be asked for one, so a step that needs one is refused.
- **More than one process.** The turns and shares are counted in one.
- **How long an answer takes.** That needs a quiet computer on its charger.
