# Phase 5A.1 evidence

What was checked for the policy engine, with which result, and what was not checked. What it does is in the [README of the package](../../../packages/policy-engine/README.md). Why it is built like this is in [ADR-0049](../../adr/ADR-0049-policy-rules-and-evaluation.md) and [ADR-0050](../../adr/ADR-0050-canonical-form-and-fingerprint-of-a-call.md).

**State on 2026-12-25.** The engine is a library. Nothing calls it, so it stops nobody and enforces nothing. All organizations, people, tools and files in the tests are made up. The [scope](../../../prompts/05-forgemcp-git-infrastructure.md#21-entry-exception-for-5a1-only) has no database, no API and no network, so no test has one. A session that did not write the rules [reviewed them](#review). The owner has not accepted them.

## Results

Run on 2026-12-25, from 04:53 to 04:56 UTC, after the [review](#review), at commit `803f6de729cd3159cdc598ec17dd19dba8fda946`. What was committed after that changes documents only. The same commands had passed at 01:18 UTC, at commit `404a643bc61ba9a8a7cf0f179895f99fdf4f1451`, with the lists of files from before the review. The computer was a MacBook with an Apple M2 and 8 GB of memory: macOS 26.5.1, Node.js 22.23.5.

| Command | What it checks | Exit | Result |
|---|---|---|---|
| `pnpm --filter @agentforge/policy-engine typecheck` | Types | 0 | No error |
| `pnpm --filter @agentforge/policy-engine test` | Everything below | 0 | 73 tests passed, none failed or skipped, in 9 seconds |
| `THOROUGH=10 pnpm --filter @agentforge/policy-engine test` | The same, with ten times as many made-up calls and rules | 0 | 73 tests passed, none failed or skipped, in 53 seconds |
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

This was done before the review, at commit `404a643b`. After the review the two lists changed, and nothing else in the rules: both are longer, and `.npmrc` and `.yarnrc*` moved to the files with secrets. So each entry of the lists was taken out on its own again, at commit `803f6de7`: 56 of the protected files, 56 of the files with secrets and the five exceptions to these. The test of the lists noticed all 117.

The scripts that make these changes are not part of the repository.

## Mistakes planted in the engine

In a copy, one mistake at a time was planted in the engine: a condition turned around, a limit moved by one, a check left out. Then the tests of that part ran. There were 195 mistakes, and the tests noticed every one.

It was not so at first. On 2026-12-24, 20 of them went unnoticed. The tests for these were added then, and all 195 were planted again on 2026-12-25 at commit `404a643bc61ba9a8a7cf0f179895f99fdf4f1451`. Since then the engine has got one more comment and no other change. Two more changes were left out, because they only make the engine slower. As with the rules, the script is not part of the repository.

## How long a decision takes

`pnpm --filter @agentforge/policy-engine measure`, on the same computer, on 2026-12-25 at 04:53 UTC, at commit `803f6de7`, with the editor open. Milliseconds. 5A-N01 asks for less than 5 for 95 of 100.

| What | Times | Call | Half | 95 of 100 | 99 of 100 | Slowest |
|---|---|---|---|---|---|---|
| The default rules (5A-N01) | 10,000 | Reads a file | 0.006 | 0.010 | 0.015 | 0.567 |
|  | 10,000 | Writes 500 files | 0.272 | 0.386 | 0.519 | 2.714 |
|  | 10,000 | The same, long paths | 0.898 | 0.988 | 1.070 | 28.999 |
|  | 10,000 | Starts a run | 0.004 | 0.004 | 0.005 | 0.137 |
|  | 10,000 | Pushes a branch | 0.005 | 0.009 | 0.009 | 0.235 |
|  | 10,000 | Deploys to production | 0.005 | 0.006 | 0.007 | 0.378 |
| The same, with a full bundle of an organization | 2,000 | Reads a file | 0.066 | 0.079 | 0.162 | 0.376 |
|  | 2,000 | Writes 500 files | 0.565 | 0.716 | 0.742 | 1.000 |
|  | 2,000 | The same, long paths | 1.747 | 1.927 | 1.952 | 2.087 |
|  | 2,000 | Starts a run | 0.078 | 0.095 | 0.166 | 0.236 |
|  | 2,000 | Pushes a branch | 0.070 | 0.077 | 0.140 | 0.213 |
|  | 2,000 | Deploys to production | 0.060 | 0.062 | 0.143 | 0.193 |
| Made to be slow | 20 | Deep folders | 23.146 | 23.681 | 27.473 | 27.473 |
|  | 20 | Long names | 82.942 | 84.014 | 84.624 | 84.624 |

Checking the facts before the decision takes up to 0.93 ms for 95 of 100 calls, and making the fingerprint after it up to 0.21 ms. Both are slowest for the call with 500 files.

The same was measured at 01:19 UTC with the shorter lists from before the review, at commit `404a643b`. There, 95 of 100 decisions by the default rules took at most 0.916 ms, and now at most 0.988 ms. The largest difference is in "Deep folders", with 28.6 ms then and 23.7 ms now.

"A full bundle of an organization" is as large as the engine accepts: 500 rules, and 300 names and stars in the globs. The last two rows are rules and names of files that were made to be slow, the slowest that we found. On a busy computer, on 2026-12-24, the slowest of them took 0.23 s. Nobody can store such rules before 5A.2, which has to keep organizations from slowing each other down.

## Found on the way

| What | Why it matters | Now |
|---|---|---|
| In staging and production, reading was denied in every mode except Agent | The documents allow it with an approval | Both rules cover Ask, Plan, Edit, Agent and Security |
| Tests with made-up values did not wait for their result | They would have passed whatever they found | Every one waits. The check with planted mistakes ran after that |
| One decision could take seconds with globs that were made for it | One organization could slow the others down | Another way to compare names, and a limit for names and stars |

All three were corrected before the first commit.

The first run of hosted CI on the pull request, at commit `c2f41f4b`, failed in one of 17 checks ("Control plane and versioned contracts"). A test of the environment files found two names in the tests of this package that no list described: the variable `THOROUGH`, and `EXAMPLE` in the name of a file, `.env.EXAMPLE`. The first is described now, and the second is written `.env.Example`. Nothing in the rules or in the engine was changed for this.

### A test that could fail by chance

On 2026-12-25, after the merge, hosted CI failed on another pull request ([run 51767177129](https://github.com/officialjwise/AgentForge/actions/runs/51767177129), job "Website and tokens") in a test of this package that the pull request had not touched, "agrees with a second evaluator on random rules and calls". The comparison itself held for all 4,000 made-up calls. What failed was the check after it, that each outcome comes up often enough for the comparison to mean something: `allow: 194`, and more than 200 were asked for.

The cause was the check, not the engine. The made-up calls lead to "allow" in 5.3 of 100 cases on average, and the check asked for more than 5. Every run drew new calls, and the message did not say which. Measured with 40 seeds of 4,000 calls each, on the Mac:

| Outcome | Average | Lowest | Highest | Asked for before | Asked for now |
|---|---|---|---|---|---|
| Allow | 210 | 188 | 240 | 200 | 106 |
| Somebody has to agree | 603 | 550 | 665 | 200 | 302 |
| Denied | 3,187 | 3,128 | 3,236 | 200 | 1,594 |
| Not denied, with a bundle of an organization | 254 | 227 | 281 | 200 | 126 |
| Knowing less changed the outcome (another test) | 452 | 413 | 487 | 200 | 226 |

"Allow" was below 200 with 9 of the 40 seeds, so the test failed in about one of five runs without any mistake in the code. Both comparisons held with every seed.

Now an ordinary run always tries the same calls, and each outcome has to come up at least half as often as measured. That is stricter than before for three of the five and looser for two. With `THOROUGH` above 1 the calls are new each time, and a failure names the seed that repeats it. To see that the check still works, "allow" and the change of the outcome were made rare in a copy of the test: it failed for both, with 63 and 2 of 4,000. The price is that hosted CI no longer tries new calls by itself. The thorough run does, and it belongs before a change of the engine or of the rules.

### A speed test that failed on a busy computer

On 2026-12-25 hosted CI failed twice in "decides by the default rules in less than 5 ms", in the job "Website and tokens": on a pull request that changes documents only ([run 51785959331, first attempt](https://github.com/officialjwise/AgentForge/actions/runs/51785959331/attempts/1)), and on `main` ([run 51793659111, first attempt](https://github.com/officialjwise/AgentForge/actions/runs/51793659111/attempts/1)). For the call with 500 files and long paths, half of the decisions took at least 6.75 and 6.78 ms. On the MacBook they take 0.9 ms. Both runs passed at the second attempt, with nothing changed.

The test went by the clock while tests of other packages ran on the same computer. In six runs that passed, with the same engine, it needed 2.6 to 3.8 s for all six calls. In the two that failed it needed 5.2 and 5.4 s for the first three.

Now both speed tests count the time in which a processor worked for the test, including the collection of memory. This time stands still while other programs have their turn. The limits (5 ms and 2 s), the calls, how often each is judged and the use of the middle value are the same as before. `pnpm measure`, which stands for 5A-N01, still goes by the clock.

To see that the tests still find a slow engine, `evaluate()` was made slower on purpose. This ran on the MacBook on 2026-12-25 from 14:51 to 14:53 UTC, at commit `4a51fce1e1ccd3e2a8857b21294b8f7a26c546fc`; what was committed after that changes documents only.

| Engine | Limit of 5 ms | Limit of 2 s for what is made to be slow |
|---|---|---|
| As it is, twice, with all 73 tests | Passed: 1.00 and 0.98 ms for the long paths | Passed |
| 8 times slower | **Failed**: 7.54 ms for the long paths | Passed |
| 30 times slower | **Failed**: 8.71 ms, already for 500 files with short paths | **Failed**: 2,535 ms for the long names |
| Waits 6 ms in every decision | Passed: 2.62 ms, but 9.86 ms by the clock | Passed |

- **These two tests do not find a wait.** An engine that waits for something would pass both, and only `pnpm measure` would show the time. The engine has nothing to wait for: `purity.test.ts` searches its source for files, the network and clocks. An independent review of this change suggested to add `Atomics` and `SharedArrayBuffer`, with which the planted engine waited. With them, the source check fails for that engine. Before, it passed.
- **Four times slower is not found on this computer** (3.97 ms), and was not found by the clock either (3.99 ms). It takes about five times.
- **The failure itself could not be repeated here.** With 16 busy programs on the 8 processors of the MacBook, half of the decisions still took 1.00 ms at most, by the clock too. Only with the engine 8 times slower did the two differ: 7.84 ms of work, 20.22 ms by the clock. Whether the change is enough on hosted CI, its own runs have to show. The log of every run now names both times for each call.

## Added on 2026-12-30: slower rules were found later

"The slowest that we found" above was not the slowest there is. On 30 December 2026, before the next part began to use the engine, we looked again: with rules whose characters stand for several others (one "…" is compared as three dots), and with long names of ordinary dots. At commit `066d8bd56663903d72112ce246a074a079f0df54`, on the same computer, the middle of 5 decisions took:

| What | Milliseconds |
|---|---|
| An organization's rules with "⁗" (four signs in one) in their globs | 1,176 |
| The same with "…" | 906 |
| The default rules only, 16 names of files with 4,070 ordinary dots each | 11.5 |
| The same, with a first letter that is not ASCII | 11.3 |

There were four causes:

- The limits counted the text as it is written, and not as it is compared.
- The name of a branch was brought into the form in which it is compared again for each glob.
- A glob could have more parts than the engine can count once its characters were replaced. Then it could mean files that it does not name, and miss files that a rule is meant to protect.
- The search for a piece of a glob, such as `.env`, stopped at every character that is the same as the first one of the piece. In a name full of dots it stopped thousands of times.

Neither the tests nor the reviews of Phase 5A.1 had found this. Nothing called the engine and nobody could store rules, so nobody was exposed.

[PR #127](https://github.com/officialjwise/AgentForge/pull/127) (`ada1fd5de2eee06da2ec5a0951137c885b046c45`) corrects all four. Every limit holds before and after the characters are replaced, a name is brought into the form for comparing once, the search begins at the rarest character of a piece, and the work for a decision is counted before it is done. [The page of Phase 5A.2](../phase-5a2/README.md) has the tests.

The rows of 5A-N01 above were measured with ordinary names and stand as measured. They say how long 95 of 100 decisions take, not how long the slowest can take. 5A-N01 was not measured again with these names yet.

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
- **The time on another computer.** Hosted CI runs the tests on Linux x86-64, where all 73 passed at `c2f41f4b`. It does not repeat the measurement.
- **The owner's decision** about who may agree to what.
- **Agreeing to one's own call.** The rules permit it in the three cases named above, so no test refuses it.
