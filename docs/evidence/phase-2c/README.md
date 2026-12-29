# Phase 2C evidence: the offline verifier, the alteration suite, signing in the collector, the graph and the timeline

What was run for Phase 2C, where, and with which result. Last updated 2026-12-28.

**Phase 2C is not complete and not accepted.** The offline verifier, its alteration suite and signing in the collector exist. The provenance graph (FR-FOR-007) and the timeline (FR-FOR-008) are built and tested on macOS arm64 (section 5) and, in the hosted jobs, on Linux x86-64 with GCC and Clang (section 7). The design is [ADR-0053](../../adr/ADR-0053-offline-verifier-and-trust-file.md) and [ADR-0055](../../adr/ADR-0055-provenance-graph-and-timeline.md). How to use the program is in [its README](../../../native/forge-forensics/verifier/README.md).

## 1. Environment

MacBook Pro M2, 8 GiB, macOS, `arm64`. Apple clang for the build, Clang 18 for `clang-format` and `clang-tidy`. Debug build, `dev` preset, two build jobs, two tests at a time. The Mac was shared with other work. All data is synthetic and all keys are test keys.

AddressSanitizer and ThreadSanitizer do not work on this Mac (REC-0B-08). They run in the hosted jobs.

## 2. Results on the Mac

**First run**, 2026-12-26 from 02:12Z to 02:29Z, on a working tree that was not committed yet:

| Check | Result |
|---|---|
| Build of everything | PASS |
| New tests of the verifier and of signing, the fuzz seeds and the golden vectors | 103 passed, 0 failed |
| All tests of the vault and of evidence integrity, without the crash matrix. The new tests of the verifier are among them | 646 passed, 0 failed |
| Contract tests (`packages/contracts`, vitest) | 783 passed, 0 failed |
| `clang-tidy` 18 on the new source files | 32 findings, corrected afterwards |

What changed after that run: the corrections of these findings, a shorter network check with the same patterns, one more test (a batch whose manifest names no collector), and a correction in the schema reader of the vault: a pattern counts as a 64-bit number only when the whole text is one, so that the names of scopes in a report can be checked against the contract.

An independent review by reading then found gaps in the verifier and in the signer. They were closed, each with a test: a ledger that ends before a kept checkpoint, a narrower scope signed with the export key, times that do not follow from the signed event, the vault's own findings, arrival times that contradict each other, a new key after a lost one, and a rotation while the collector runs. A second review added the expected export to the trust file, and found that the record of the vault's own failed check never reaches a bundle, which is now stated as a limit (ADR-0053, section 4).

**Second run: FAIL.** 2026-12-26 from 07:52Z to 08:13Z, on the committed code, `8d5b9d78`. The Mac was on battery and did not sleep.

| Check | Result |
|---|---|
| Build of everything | PASS |
| New tests of the verifier and of signing, the fuzz seeds and the golden vectors | 131 passed, **3 failed** |
| All native tests without the crash matrix. The new tests are among them | 1,614 passed, 2 skipped, the same **3 failed** |
| Contract tests (`packages/contracts`, vitest) and `tsc` | 786 passed, 0 failed; `tsc` PASS |
| `clang-tidy` 18 on the changed source files | **6 findings** |

The three tests were written after the first run and had never run: `ATimeChangedInOneLedgerIsReported`, `ASilentCollectorIsReported` and `AnOriginalIsNotWithheldForNothing`. By reading, the fault is in the tests: a change of 30 seconds where the verifier allows a minute, a collector that had never sent a heartbeat, and a wrong number of batches in a manifest that the test signs itself. The tests and the six findings were corrected in `2caed45a`.

**Third run: PASS**, 2026-12-26 from 08:39Z to 08:47Z, on the committed code, `d507e95f`. Later commits of this branch change documents, five test files, the white space of two schemas and the options of one fuzz harness in `ci.yml`, all because of the hosted runs (section 7). The correction after the review run below came later. The merges of main `a7f7df47` and of #95 (`48016caf`) brought no change under `native/`. The Mac was on mains power and did not sleep. The build continued from that of the second run, so only the changed files were compiled.

| Check | Result |
|---|---|
| Build | PASS |
| New tests of the verifier and of signing, the fuzz seeds and the golden vectors | 134 passed, 0 failed |
| All native tests without the crash matrix. The new tests are among them | 1,617 passed, 0 failed, 2 skipped |
| Contract tests (`packages/contracts`, vitest) and `tsc` | 786 passed, 0 failed; `tsc` PASS |
| `clang-tidy` 18 on the 6 source files that changed since `8d5b9d78` | No finding |

The two skipped tests belong to the sensor and read records of lab runs that are not in the repository. They were skipped in the second run too. The other 31 of the 37 changed source files had no `clang-tidy` finding in the second run and have not changed since. The hosted job checks all of them, and its first run found one thing that no run on the Mac had found (section 7).

**Review run: FAIL.** 2026-12-28 from 00:05:04Z to 00:10:03Z, on the committed code, `4effb648`, by a separate review session on the same Mac, which did not sleep. The 90 tests of the verifier and of the reviewer passed. Random edits, up to 16 in one bundle, then found a fault **in the verifier**. Four seeds ran: three stopped at it, in rounds 103, 682 and 1,837, and the fourth ran 1,866 rounds without a finding.

- **What passed.** A second copy of a checkpoint after the good one, with a changed `key_id`, `alg` or `value` in its signature, in a bundle signed again with the vault's export key. With `--allow-warnings` the verdict was `pass`, with the warning `duplicate`. With the changed copy before the good one it was `fail`.
- **Cause.** The hash of a checkpoint does not cover its signature. The verifier looked checkpoints up by that hash and checked the signature of the first copy only.
- **What it could hide.** No evidence. The good copy was checked, and the attacker needs the export key. But a bundle with a broken signature in it must not pass.
- **How far it goes.** The reviewer changed every field of the lines in an export of a whole case, in place and in a copy before and after it: 1,362 bundles, one change in each. No other signed statement passed. Exports of a part of a case and redacted exports were not in this search. The fifth run below covers all three.
- **Correction.** Every copy is checked, and a repeated checkpoint fails. By reading, the same was done for what a vault writes once and the verifier accepted twice without a failure: a receipt, a key record, a source record, and the arrival of a commit.
- **A second fault, found the same night in the same commit.** With `--allow-local-anchors` the time in an anchor receipt decides whether evidence is older than the end of a key. The export key alone could set that time back, and then the signatures of a revoked key counted: `fail` became `pass`. The option is off unless the reader asks for it. Now the time in the signed checkpoint counts when it is the later one (ADR-0053, section 5).

The run stopped at the first fault, so the reviewer's two planted faults did not count in it. They count in the fifth run.

**Fourth run: FAIL, by one new test.** 2026-12-28 from 00:47Z to 00:56Z, on the committed code with both corrections, `9b912b64`, built from nothing. The Mac was on mains power and did not sleep.

| Check | Result |
|---|---|
| Build of everything | PASS |
| New tests of the verifier and of signing, the fuzz seeds and the golden vectors | 137 passed, **1 failed** |
| All native tests without the crash matrix. The new tests are among them | 1,620 passed, 2 skipped, the same **1 failed** |
| Contract tests (`packages/contracts`, vitest) and `tsc` | PASS |
| `clang-tidy` 18 on the 5 source files that changed since `4effb648` | No finding |
| Control: the changed and new tests on the verifier of `4effb648`, where they must fail | 4 failed as they should. The fifth was the test below, which does not count in this run |

The failed test is `ARepeatedSourceRecordFails`. The fault is in the test: its helper counted the batches of an export without originals as none, so the changed bundle could not be signed again. The test now uses the helper that leaves the counts alone. It passed in the fifth run.

**Fifth run: PASS**, by the review session on the same Mac, 2026-12-28 from 01:19:55Z to 01:29:54Z, on the committed code, `602c5c47`, which differs from `9b912b64` in that one test and this file. The Mac did not sleep. The whole native list and the contract tests did not run again: their results are those of the fourth run.

| Check | Result |
|---|---|
| Tests of the verifier and of signing, the fuzz seeds and the golden vectors | 138 passed, 0 failed, 0 skipped |
| Control: the five changed and new tests on the verifier of `4effb648`, where they must fail | 5 of 5 failed. `ARepeatedSourceRecordFails` now fails for the right reason: the old verifier says `pass` |
| `clang-tidy` 18 on `alteration_test.cpp` | No finding |
| The reviewer's own cases | 14 passed |
| Every field changed once, in place and in a copy before and after the line, in a bundle signed again | 3,330 bundles: 1,422 from an export of a whole case, 1,014 from a part of a case, 894 from a redacted export. No changed signed statement passed, and no redacted bundle passed |
| Random edits, six seeds of 60 s, two of them on a part of a case | 17,054 rounds. 247 passed: in 174 no statement was changed, in 73 only statements that nobody signs (anchor receipts, key records) |
| The three rounds that found the first fault | They fail now |
| Two planted faults: a file hash that is not compared, and an extra source record that is not reported | Both noticed, each for its own reason |

A changed receipt can still pass. What it says about time no longer reaches further back than the signed checkpoint.

## 3. The alteration suite

`packages/contracts/fixtures/evidence-verify/alterations.json` has 55 cases. The expected verdict is the one with warnings allowed, so what is found is found under every policy.

| Verdict | Cases |
|---|---|
| `fail` | 46 |
| `incomplete` | 6: checkpoints removed; receipts removed; a batch whose entries were replaced by their hashes in both ledgers; a narrower scope whose registration was elided; a bundle that ends before a pinned checkpoint; a loss at the source, which is no alteration |
| `pass` | 3: `newest-batch-elided-with-custody`, `ledger-cut-with-checkpoints`, `time-backdated-by-vault` |

**The three that pass are real limits.** They pass only with `--allow-warnings`, as an honest bundle does.

- The holder of the export key alone can leave the newest records off. Their ledger entries are shown as elided, or the bundle ends at an earlier checkpoint. It then looks like an honest export. A pinned later checkpoint makes the second form `incomplete` and does not help against the first. **Both give `fail` when the trust file names the hash of the expected export** (`newest-batch-elided-with-custody-expected`, `ledger-cut-with-checkpoints-expected`).
- A vault can change a statement of its own in both of its ledgers with its own keys, here the time of an arrival. It is found when the reader pinned a checkpoint (`time-backdated-by-vault-pinned`), and when only one ledger was changed the report warns.

Two further tests go beyond the list: 300 random edits, the same ones every time, none of which may break a promise of the verifier, and one changed byte at about 25 places in every file, each of which gives `fail`.

## 4. No network

| Check | Result |
|---|---|
| None of our libraries behind the verifier refers to a network function (`Forensics.Verify.CallsNoNetworkFunction`) | PASS on the Mac |
| The same check finds them in the TLS library of the sensor (`TheNetworkCheckFindsOne`) | PASS on the Mac |
| The verifier's tests in a Linux network namespace without an interface | PASS in both Linux builds, 76 tests each, hosted run 3 (section 7) |

The finished program contains socket functions of the cryptographic library, which nothing here calls (ADR-0053, section 1).

## 5. The graph and the timeline

| Check | Result |
|---|---|
| Syntax of the engine, the two commands and their tests | PASS on the Mac, one file at a time |
| The two contracts compile in strict mode | PASS on the Mac |
| First build and test run, on `c251d3ae` | **FAIL**, see below |
| Contract tests with the two contracts, in the same run | PASS, 786 tests |
| Second run, on the corrected `87a635fd` | **FAIL** by one contract test; all native tests passed, see below |
| Samples for the contracts: graph, drawing and timeline of four bundles in `packages/contracts/fixtures/evidence-provenance/` | Made by `SampleDocumentsTest` with the program's own code, from made-up events and a vault whose clock, keys and numbers are always the same. The test compares them byte for byte, so every platform that runs it has to write the same. It says in its first lines how to make them again |

**First run: FAIL.** 2026-12-28 from 10:10Z to 10:21Z, on the committed code, `c251d3ae`, on the Mac of section 1, which did not sleep. The build passed. Of 1,852 native tests 1,846 passed, 4 failed and 2 were skipped, which need records of earlier lab runs. `clang-tidy` 18 had 23 findings in the 19 source files that differ from main.

| Failed test | Cause |
|---|---|
| `GraphTest.UnverifiableRecordsChangeNothingThatRestsOnVerifiedOnes` | **A fault in the graph.** When verified records named a process only as a parent, an unverified record could still set `has_unresolved_workload` on it, and the node counted as verified. Now verified records alone decide this as soon as one of them names the process. `AnUnverifiedRecordSaysNothingAboutTheWorkloadOfAVerifiedParent` is new |
| `ProvenanceInputTest.AMissingOriginalDoesNotSpeakAgainstItsRecords` | The test expected too much. In an export of whole batches only the original has what the source signed, so without it the four records of the batch cannot be proven. The code excluded them, and ADR-0055 now says so. The test is split in two: `WithoutTheirOriginalRecordsAreNotProven` and `AWrongWordAboutAnOriginalDoesNotSpeakAgainstItsRecords` |
| `ProvenanceInputTest.ARemovedRecordIsNotOutsideTheExport` | A mistake in the test: it signed the changed bundle with a wrong count of batches |
| `ProvenanceInputTest.AnExcludedStatementOfALossExplainsNothing` | A mistake in the test: its made-up event had another number than its record, and the vault refused it |

**Review by reading.** The reviewer found three more points in the correction, before it ran: the drawing did not mark a relation that rests only on unverified records, two types had one name, about which GCC warns, and the kinds of source were counted without the standing. All three were corrected before the second run.

**Second run: FAIL.** 2026-12-28 from 10:44Z to 10:56Z, on the committed code, `87a635fd`, on the same Mac, which did not sleep.

| Check | Result |
|---|---|
| Build with 2 jobs | PASS |
| All native tests | PASS: 1,855 of 1,857, 2 skipped as before |
| `clang-tidy` 18 on the 19 source files that differ from main | No finding |
| Control: the correction of the workload undone | Exactly the two tests that are meant for it failed, for the expected reason |
| Control: the mark of unverified relations in the drawing undone | Exactly the two tests that are meant for it failed, for the expected reason |
| Contract tests | **FAIL:** 785 passed, 1 failed. The two new contracts had been changed, and the test still held the checksums of their earlier text. Neither contract is on `main` yet |

**Third run: PASS, and the samples it made showed four faults.** 2026-12-28 from 12:07Z to 12:10Z, on the committed code, `5af5c6c1`, on the same Mac, which did not sleep. It built with 2 jobs, made the 12 samples, and ran with them the 198 native tests of the engine, the verifier and the stored inputs (all passed), the contract tests (812 passed), the type check and `clang-tidy` 18 on the new test (no finding). It did not run the other native tests.

The author had written down what the samples should say, from ADR-0055 and the made-up events, before they existed, and then read the 12 files. No test had failed on these faults:

| What the samples said | What is right | How it was found |
|---|---|---|
| The endpoint of a connection that failed stood in the graph and in the drawing, without any relation | A failed attempt reached nothing, as a failed file call uses nothing. Only the timeline shows it | Reading |
| A path that was left out was called relative to the working directory | Nobody can see that of a hidden path: null | Reading |
| In a redacted export the workload of the process was called unresolved | It had been found in the map of the sensor, and the redaction took it out. The record still says so, and it no longer counts as unresolved. One that was found only through `/proc` still does, because a redacted record does not tell it from one that was not found | Reading |
| In a redacted export the other end of a connection was called unknown | `remote_side_redacted`: the record does not show it, and it may not show either whether the sensor knew it | A search for more faults of this kind, through every field that the redaction takes out |

None of them made an unverified record count as a verified one. Each has a test on the engine and one through the whole path, from the records in a bundle to the documents. The 12 samples of this run were not kept. They are made again by the corrected program, and none is changed by hand.

**Fourth run: PASS.** 2026-12-28 from 14:25:37Z to 14:31:58Z, on the committed code, `b030b073`, on the same Mac, on battery, which did not sleep. The corrections and their text had been read by the reviewer before.

| Check | Result |
|---|---|
| Build with 2 jobs | PASS |
| The 12 samples made by the program | Made. Before they were in place the four sample tests failed only because there was no sample |
| All native tests without the crash matrix, with the samples in place | 1,861 passed, 0 failed, 2 skipped as before |
| Contract tests and `tsc` | 817 passed, 0 failed; `tsc` PASS |
| `clang-tidy` 18 on the 4 source files that changed since the third run | No finding |
| Control: what the redaction took out read as unknown again | Exactly `GraphTest.WhatRedactionTookOutIsNotCalledUnknown` failed |
| Control: the endpoint of a failed attempt kept again | Exactly `GraphTest.AFailedAttemptLeavesNoEndpoint` failed |

**Reading of the samples.** The author read each of the 12 files of the third run: `untouched` and all four drawings line by line, `redacted` the same way except for parts that repeat for every record, which a script compared, and the JSON documents of `altered` and `mixed` as every difference from `untouched`, listed by a script. Then the author read every difference between those files and the 12 files of this run. Only what the four corrections are about had changed: the lone endpoint is gone from the graph and the drawing of `untouched`, `altered` and `mixed`; hidden paths have no `relative_to`; the process of `redacted` does not count as unresolved, and its connections have the reason `remote_side_redacted`. The four timelines and the drawing of `redacted` are the same, byte for byte. `altered` differs from `untouched` only in the verdict and its findings. Everything else is as the author had written down beforehand.

The files in `packages/contracts/fixtures/evidence-provenance/` are those of this run, unchanged. In this run the samples came from the same build, so its comparison byte for byte showed little. It was then made on commits that hold them: by the reviewer on the Mac, on `e1cc8ce0`, and by the hosted jobs on Linux x86-64, on `ea5ec357` (run 6 in section 7). All 12 files were the same each time.

**Review with own tests: PASS.** 2026-12-28 from 18:20Z to 18:28Z, on `e1cc8ce0`, on the same Mac. The 85 tests of the engine and the 133 of the verifier passed, 17 and 21 of them the reviewer's own, which are not in the repository. All 19 planted mistakes were noticed by the reviewer's own tests.

**Review with random altered bundles: PASS.** 2026-12-28 from 22:42:48Z to 22:54:34Z, on `ea5ec357`, on the same Mac, which did not sleep: Apple clang 21.0.0, Debug build, AddressSanitizer and UBSan. The number of bundles, 10,000, was fixed before the run. No rule was broken, no sanitizer reported anything, nothing crashed.

| Export | Altered bundles | Reached the graph, the drawing and the timeline |
|---|---|---|
| Full | 6,000 | 5,028 |
| With records whose batch nobody signed | 2,000 | 1,731 |
| Part of a batch | 1,000 | 818 |
| Redacted | 1,000 | 790 |
| Total | 10,000 | 8,367 |

The other 1,633 ended earlier, because no manifest could be read; none of them was a pass. 6,251 of the 10,000 were signed again after the change, 6,150 still had at least one verified record, and 65 were unchanged after their edits. Four planted mistakes were noticed, two of them on altered bundles. The other two stopped at the honest bundle and say nothing about the altered ones; one of these ran from 23:36:40Z to 23:37:13Z and replaced a fifth mistake, which was not noticed because it cannot change any output. **Limits:** four small bundles of test data, one for each kind of export, one Mac, not Linux, and the reviewer's test is not in the repository.

## 6. Blocked and not run

| Item | State |
|---|---|
| Live signed delivery from the sensor to the vault | BLOCKED: transport 1.0 has no place for a signature. Signed batches leave the sensor as files, and a test takes them from there through the vault to a verdict (`SensorToVerdictTest`), with synthetic events |
| End-to-end run with live ForgeSensor events in the lab (FR-FOR-009) | BLOCKED by the item above |
| Case timeline, verification runs and the file of an approved export through the customer API (3B-F16, F18, F19), which moved here from the Phase 3 gate | NOT STARTED. [Prompt 02c, section 18](../../../prompts/02c-provenance-timeline-verifier.md#18-acceptance-criteria-and-definition-of-done) makes them conditions of the Phase 2C gate |
| Linux arm64 | NOT RUN |
| Time and memory for large bundles (NFR-FOR-003) | NOT RUN |
| Fuzzing of the graph, the drawing and the timeline | NOT RUN with the fuzz programs, which stop at the verdict. The review found the gap. Of its 10,000 random altered bundles, 8,367 reached this code, without a fault (section 5). A later change extends the fuzz program, before the Phase 2C gate |
| Fuzzing of the verifier with altered bundles, for long enough to say something | NOT RUN. At least 20,000 inputs beyond the stored seeds are owed before the Phase 2C gate, with the program that also makes the graph, the drawing and the timeline. Today's program checks a bundle and nothing more. In run 3 the hosted job reached 138 inputs in its minute, 65 of them the stored seeds, and none had more than one edit; in run 4, with up to 16 edits, 186 inputs, in run 5, 243, and in run 6, 183, of which 66 are the start each time (section 7) |

## 7. Hosted runs

GitHub runners, Ubuntu 24.04, x86-64, 2026-12-27 and 2026-12-28. Runs 1 to 5 are of pull request #90 with the verifier, run 6 is of #109 with the graph and the timeline. Each run has 21 jobs.

| Run | Commit | Result |
|---|---|---|
| 1: [52172343964](https://github.com/officialjwise/AgentForge/actions/runs/52172343964) | `4ee39270` | **FAIL.** 4 jobs failed, 6 were cancelled by the next push, 11 passed |
| 2: [52178470677](https://github.com/officialjwise/AgentForge/actions/runs/52178470677) | `1a74ea64` | **FAIL.** 1 job failed, 18 were cancelled by the next push, 2 passed |
| 3: [52179900279](https://github.com/officialjwise/AgentForge/actions/runs/52179900279) | `ea73ccd2` | **PASS.** All 21 jobs |
| 4: [52188624270](https://github.com/officialjwise/AgentForge/actions/runs/52188624270) | `4effb648` | **PASS.** All 21 jobs, although this commit has the two faults of section 2. No hosted test looked for them then |
| 5: [52203331822](https://github.com/officialjwise/AgentForge/actions/runs/52203331822) | `a453746d` | **PASS.** All 21 jobs, on the corrected verifier. This commit was merged on 2026-12-28 as `63fcceb8` |
| 6: [52358784851](https://github.com/officialjwise/AgentForge/actions/runs/52358784851) | `ea5ec357` | **PASS.** All 21 jobs, the first run with the graph and the timeline |

**What failed in runs 1 and 2.** None of it was in the code of the verifier or of the signer, and none of it had shown on the Mac.

| Run | Failed job | Cause | Correction |
|---|---|---|---|
| 1 | Native Linux (gcc-13), Native Linux (clang-18), Native eBPF compile (x86-64, compile-only) | The tests do not compile. `batch_signer_test.cpp` and `signed_file_sink_test.cpp` leave out fields of a structure (`missing-field-initializers`), and the hosted jobs treat that warning as an error. The Apple compiler on the Mac did not report it. The tests of these three jobs did not run | Every field is given |
| 1 | Native lint (clang-tidy 18, shard 3 of 4) | `performance-inefficient-vector-operation` in `alteration_test.cpp`, line 305 | The capacity is reserved there and in two loops of the same form, which were found by reading |
| 2 | Website and tokens | Its format check: `trust.v1.schema.json` and its released copy were not formatted with Prettier. The later steps of the job did not run | Both are formatted. Only white space changed |

**What run 3 shows.**

| Job | Tests |
|---|---|
| Native Linux, GCC 13 and Clang 18 | 1,666 passed, 0 failed, 2 skipped, in each |
| AddressSanitizer and UBSan | 1,627 passed, 0 failed, 2 skipped |
| ThreadSanitizer | 1,625 passed, 0 failed, 2 skipped |
| Native eBPF compile, tests without privileges | 1,676 passed, 0 failed, 2 skipped |
| Vault crash matrix, with AddressSanitizer | 37 passed, 0 failed |
| Contract tests, in Website and tokens | 786 passed, 0 failed |
| `clang-tidy` 18, 4 shards | No finding |
| libFuzzer, `fuzz_trust_file`, 61 s | 196,379 inputs, no finding |
| libFuzzer, `fuzz_bundle_edits`, 61 s | 138 inputs, no finding |

The two skipped tests are the ones of section 2. **`fuzz_bundle_edits` shows little in run 3:** each input verifies a whole bundle, so the minute was hardly more than a replay of the 65 seeds. The length limit of libFuzzer was still 7 bytes at the end, which is one edit. The hosted job now lets this harness use up to 16 edits from the start (`-len_control=0 -max_len=97`). In run 4 it reached 186 inputs in the minute without a finding, 66 of them loaded at the start. That is still little.

**What run 6 shows.**

| Job | Tests |
|---|---|
| Native Linux, GCC 13 and Clang 18 | 1,918 passed, 0 failed, 2 skipped, in each. Among them all 68 tests of the engine and all 112 of the verifier, with the 12 samples byte for byte, and two checks that the verifier calls no network function |
| Verifier in a network namespace without an interface | 112 passed, in each of the two jobs |
| AddressSanitizer and UBSan | 1,871 passed, 0 failed, 2 skipped, no report |
| ThreadSanitizer | 1,869 passed, 0 failed, 2 skipped, no report |
| Native eBPF compile, tests without privileges | 1,928 passed, 0 failed, 2 skipped |
| Vault crash matrix, with AddressSanitizer | 45 passed, 0 failed |
| Contract tests, in Website and tokens | 817 passed, 0 failed |
| `clang-tidy` 18, 4 shards | No finding |
| libFuzzer, `fuzz_bundle_edits`, 61 s | 183 inputs, 66 of them loaded at the start, no finding. **It checks the bundle and does not make the graph or the timeline** |
