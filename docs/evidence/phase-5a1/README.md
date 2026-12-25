# Phase 5A.1 evidence

What was checked for the policy engine, with which result, and what was not checked. What it does is in the [README of the package](../../../packages/policy-engine/README.md). Why it is built like this is in [ADR-0049](../../adr/ADR-0049-policy-rules-and-evaluation.md) and [ADR-0050](../../adr/ADR-0050-canonical-form-and-fingerprint-of-a-call.md).

**State on 2026-12-25.** The engine is a library. Nothing calls it, so it stops nobody and enforces nothing. All organizations, people, tools and files in the tests are made up. The [scope](../../../prompts/05-forgemcp-git-infrastructure.md#21-entry-exception-for-5a1-only) has no database, no API and no network, so no test has one. A session that did not write the rules [reviewed them](#review). The owner has not accepted them.

## Results

Run on 2026-12-25, from 01:18 to 01:20 UTC, at commit `404a643bc61ba9a8a7cf0f179895f99fdf4f1451`. What was committed after that changes documents only. The computer was a MacBook with an Apple M2 and 8 GB of memory: macOS 26.5.1, Node.js 22.23.5.

| Command | What it checks | Exit | Result |
|---|---|---|---|
| `pnpm --filter @agentforge/policy-engine typecheck` | Types | 0 | No error |
| `pnpm --filter @agentforge/policy-engine test` | Everything below | 0 | 73 tests passed, none failed or skipped, in 9 seconds |
| `THOROUGH=10 pnpm --filter @agentforge/policy-engine test` | The same, with ten times as many made-up calls and rules | 0 | 73 tests passed, none failed or skipped, in 54 seconds |
| `npx vitest run --maxWorkers=2 test/policy.test.ts` in `packages/contracts` | Schemas, the default rules against them, and the fixed vectors of the fingerprint, computed a second time without the engine | 0 | 34 tests passed |

| Requirement | How it was tested | Where |
|---|---|---|
| 5A-F01: the same call and the same rules always give the same decision | The same call twice, while the clock and chance are replaced by functions that fail. The rules and the resources in another order. The source files are searched for a clock, chance, files and the network | `evaluate.test.ts`, `purity.test.ts` |
| 5A-F02: no rule means no, and a denial always wins | Made-up rules and calls. The eight denials are also judged beside a rule that opens everything | `evaluate.test.ts`, `rules.test.ts` |
| 5A-F03: the facts that a rule can use, without the presence of an approval (5A.2) | A second, plain evaluator gives the same decision for made-up rules and calls. Knowing less never allows more | `evaluate.test.ts`, `call.test.ts` |
| 5A-F04: obligations | Two rules together give the strictest value of each obligation. A bundle with an unknown obligation is refused | `evaluate.test.ts`, `bundle.test.ts` |
| 5A-F05: bundles, only the part of the library | A bundle that could hide a mistake is refused. An organization's bundle can only make things stricter. The hash is in every decision | `bundle.test.ts`, `evaluate.test.ts` |
| 5A-F06: the fingerprint of a call | It covers exactly what the prompt lists. The numbers and the example of RFC 8785, and vectors of our own | `binding.test.ts`, `canonical.test.ts` |
| 5A-N01: 95 of 100 decisions below 5 ms | [Measured](#how-long-a-decision-takes) | `measure.ts` |
| 5A-N02: the order of members changes nothing, any other change does | 10,000 made-up calls in every run, 100,000 in the thorough one | `binding.test.ts` |

## The default rules against the documents

What the approved documents say stands a second time in `rules.test.ts`, in another form and written independently of the rules. In one point both ask for less than the documents: for a push, an installation or a protected file, a person may agree alone ([ADR-0049](../../adr/ADR-0049-policy-rules-and-evaluation.md), item 9). The test compares both for every combination of the facts, 74,592 in all. A second table there has an example for each rule, with the effect and the reasons that belong to it.

A test that never fails proves little. So each value of each rule was changed on its own, 904 changes in all, and the decisions were compared with the original for 167,184 kinds of calls:

| What the change did | Changes |
|---|---|
| The engine refused to load the rules | 172 |
| At least one decision was different | 485 |
| Only the reasons were different, because a second rule says the same | 60 |
| Nothing was different for any of these calls | 187 |

- **Of the 485, all but one were noticed by the tests.** The one: a budget that is used up also stops the start of a run. The rule was right, but no test looked. One does now.
- **Of the 60, 55 are noticed now.** Two new tests judge the denials beside a rule that opens everything, and the opening rules without the denials. The other five let a rule that asks for approval apply in more places. In each of them, another rule already asks for at least as much or denies, so nothing opens.
- The 187 are for the most part single entries in the lists of protected files and of files with secrets. These calls have one file of each kind only. Another test has an example for every entry of both lists.

The script that makes these changes is not part of the repository.

## Mistakes planted in the engine

In a copy, one mistake at a time was planted in the engine: a condition turned around, a limit moved by one, a check left out. Then the tests of that part ran. There were 195 mistakes, and the tests noticed every one.

It was not so at first. On 2026-12-24, 20 of them went unnoticed. The tests for these were added then, and all 195 were planted again on 2026-12-25 at commit `404a643bc61ba9a8a7cf0f179895f99fdf4f1451`. Two more changes were left out, because they only make the engine slower. As with the rules, the script is not part of the repository.

## How long a decision takes

`pnpm --filter @agentforge/policy-engine measure`, on the same computer, on 2026-12-25 at 01:19 UTC, with the editor open. Milliseconds. 5A-N01 asks for less than 5 for 95 of 100.

| What | Times | Call | Half | 95 of 100 | 99 of 100 | Slowest |
|---|---|---|---|---|---|---|
| The default rules (5A-N01) | 10,000 | Reads a file | 0.006 | 0.009 | 0.017 | 0.904 |
|  | 10,000 | Writes 500 files | 0.263 | 0.323 | 0.427 | 1.474 |
|  | 10,000 | The same, long paths | 0.815 | 0.916 | 0.999 | 22.425 |
|  | 10,000 | Starts a run | 0.004 | 0.004 | 0.005 | 0.155 |
|  | 10,000 | Pushes a branch | 0.005 | 0.009 | 0.011 | 0.204 |
|  | 10,000 | Deploys to production | 0.005 | 0.007 | 0.012 | 0.182 |
| The same, with a full bundle of an organization | 2,000 | Reads a file | 0.068 | 0.083 | 0.172 | 0.391 |
|  | 2,000 | Writes 500 files | 0.569 | 0.737 | 0.955 | 25.471 |
|  | 2,000 | The same, long paths | 1.686 | 1.882 | 1.975 | 2.763 |
|  | 2,000 | Starts a run | 0.079 | 0.097 | 0.171 | 0.988 |
|  | 2,000 | Pushes a branch | 0.073 | 0.105 | 0.186 | 0.435 |
|  | 2,000 | Deploys to production | 0.061 | 0.073 | 0.146 | 0.203 |
| Made to be slow | 20 | Deep folders | 24.049 | 28.641 | 29.489 | 29.489 |
|  | 20 | Long names | 85.262 | 85.707 | 86.098 | 86.098 |

Checking the facts before the decision takes up to 1.0 ms for 95 of 100 calls, and making the fingerprint after it up to 0.21 ms. Both are slowest for the call with 500 files.

This is the second of two measurements. In both, another small program of this project ran for a part of the time: for 11 seconds in the first, a minute earlier, and for the last 5 seconds in the second. The cases run in the order of the table, so by their number and length the default rules were done before those 5 seconds. Both measurements agree: no value for 95 of 100 by the default rules differs by more than 0.002 ms. The largest difference is in "Deep folders", with 24.0 ms in the first and 28.6 ms in the second.

"A full bundle of an organization" is as large as the engine accepts: 500 rules, and 300 names and stars in the globs. The last two rows are rules and names of files that were made to be slow, the slowest that we found. On a busy computer, on 2026-12-24, the slowest of them took 0.23 s. Nobody can store such rules before 5A.2, which has to keep organizations from slowing each other down.

## Found on the way

| What | Why it matters | Now |
|---|---|---|
| In staging and production, reading was denied in every mode except Agent | The documents allow it with an approval | Both rules cover Ask, Plan, Edit, Agent and Security |
| Tests with made-up values did not wait for their result | They would have passed whatever they found | Every one waits. The check with planted mistakes ran after that |
| One decision could take seconds with globs that were made for it | One organization could slow the others down | Another way to compare names, and a limit for names and stars |

All three were corrected before the first commit.

## Review

On 2026-12-25 a session that did not write the library compared the default rules at commit `c2f41f4bb4850d4a61602529ed605f8453f2c945` with the phase prompts. It also read the evaluator, the paths, the canonical form and the fingerprint. It read neither the tests nor the code that checks tools, and only skimmed the code that loads bundles and prepares calls. It found nothing critical or high, two points of medium weight and two small ones:

| Point | Answer |
|---|---|
| For a push, an installation or a protected file, a person may agree alone, and the text did not say that this departs from the documents | Said in ADR-0049, item 9, and in the threat model (P-10). The rules stay as they are until the owner decides |
| Files like `.npmrc`, `gradle.properties` or `.config/gh/hosts.yml` can hold a token, and a model could read them | 20 entries added to the files with secrets, which nobody reads or writes |
| Some files that steer tools were not protected, for example `.claude/` and `.pre-commit-config.yaml` | 10 entries added to the protected files |
| Forensics permits a side effect that no rule opens | A comment says what it is for |

## Not checked

- **Enforcement.** Storing decisions, asking people, one-time numbers and the check right before the call come with 5A.2, and the gateway with 5A.3 and 5A.4.
- **The obligations.** The engine names them. That a caller fulfils them can only be tested with a caller.
- **Whether the facts are true.** The caller has to read them from its own records.
- **Links.** That a harmless name does not lead to a protected file is checked by the workspace of Phase 4.
- **The fingerprint with a real run.** The hash of a run's description comes from 4A. Until that is merged, the fingerprint is a draft.
- **Another computer.** Hosted CI repeats the tests on Linux x86-64 when there is a pull request. It does not repeat the measurement.
- **The owner's decision** about who may agree to what.
- **Agreeing to one's own call.** The rules permit it in the three cases named above, so no test refuses it.
