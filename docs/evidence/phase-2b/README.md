# Phase 2B evidence: the development evidence vault

What was run for Phase 2B, where, and with which result. Last updated 2026-12-28.

**The vault is implemented for development, and Phase 2B is accepted for development only since 2026-12-25, at `8cfd26a5`.** [Terms, and what is missing](../../planning/current.md#accepted-for-development-only). An independent review of commit `18409103` found nothing critical or high; what was changed after it, and what was run on the changed commit, is in section 15. The same reviewer then checked these changes and found the vault ready to merge for development (section 16). What was done with its nine low findings is in section 17. Pull request #39 was merged on 2026-12-25. Sections 2 to 9 ran on one Mac, with synthetic data and test keys. The hosted jobs of the pull request ran the same tests on Linux x86-64 with GCC 13 and Clang 18, under AddressSanitizer and ThreadSanitizer, and passed (section 2). Nothing here shows what a real loss of power does to a real disk.

The wire protocol is unchanged: transport 1.0, with the same messages, fields and limits as before. The design is [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), adopted for development only; its section 15 lists where the code does not follow it yet. How to use the vault is in the [module's README](../../../native/forge-forensics/README.md). The contracts and pure rules came first and have [a record of their own](foundation.md), with their hosted runs, fuzzing and deliberate mistakes.

## 1. Environment

MacBook Pro M2, 8 GiB, macOS 26.5.1, `arm64`, internal APFS volume. Apple clang 17 for the build; Clang 18 for `clang-format`, `clang-tidy` and libFuzzer. The Mac was shared with other work, so times are not those of an idle machine.

AddressSanitizer and ThreadSanitizer do not work on this Mac (REC-0B-08). They run in the hosted jobs of the pull request, on Linux x86-64: GCC 13, Clang 18, both sanitizers, the crash matrix under AddressSanitizer and the fuzz harness of the vault.

## 2. Results

Tested commit: `efe728c036e5b5a9ba5f469a1348c42b9a488ace`. Its code of the product is that of `ba81fd85ea766a6c94c774ef777f673dbb6ff333`, the last commit that changes it. The commits between the two change documents, tests and test tooling; three of them merge `main`, which brought no change to native code.

**On the Mac**, Debug build, `dev` preset:

| Check | Result | On commit |
|---|---|---|
| Vault library, without the crash matrix (`forge_forensics_tests`) | 354 passed, 0 failed | `efe728c0` |
| Command line (`forge_evidence_tool_tests`) | 31 passed, 0 failed | `efe728c0` |
| Ingestion service in memory (`forge_ingestion_tests`) | 41 passed, 0 failed | `efe728c0` |
| Ingestion service over TLS on the loopback address (`forge_ingestion_loopback_tests`) | 12 passed, 0 failed | `efe728c0` |
| Shared tooling (`forge_forensics_tooling_tests`) | 6 passed, 0 failed | `efe728c0` |
| Golden vectors of the envelope, the access interface, the logs and the export bundle | 4 of 4: the generators reproduce the committed files | `ba81fd85` |
| `clang-tidy` 18 | No finding on the five source files that the commits `804006f0` to `ba81fd85` change, nor on the five test and tooling sources that `a9fd917a` and `efe728c0` change. The others were read after their last change, in several passes | `ba81fd85`, `efe728c0` |
| `clang-format` 18; native portability script | PASS | `efe728c0` |
| Kills of the real service at random points | Section 4A | programs of `8cbff66b` (run 5) and of `ba81fd85` (run 6) |
| Crash matrix (label `crash-matrix`) | 31 passed, 0 failed | `efe728c0` |
| All native tests of the repository, with the crash matrix (`ctest`, two at a time) | 1,489 tests: 1,487 passed, 2 skipped by design, 0 failed. Not run again on the Mac after the 15 tests of `a9fd917a` and `efe728c0` were added; those are in the rows above, and the hosted jobs run everything | `ba81fd85` |
| Seeds of the fuzz harness: written again and compared; replayed | PASS: 13 seeds, no difference | `e343411` |
| libFuzzer with UBSan on the batch readers, 120 s | PASS: section 11 | `e343411` |

Between `e343411` and `8cbff66b` the code of the product changed in these ways: default values for members that Linux compilers asked for, a lock in a test double, a contract version of the export manifest, and the time limit of an access call, which now counts from the receipt of the request.

Between `8cbff66b` and `ba81fd85` it changed in two ways: the access command takes its time limit at its start (`--time-limit-seconds`, 1 to 30), and the wait for a lock is part of that limit (ADR-0040, section 13); and the command line has a second entry point that takes its clock and its other sources from the caller, which one test uses. The Mac results on `ba81fd85` were run on 2026-12-23 between 21:05Z and 21:17Z.

Since `ba81fd85` the code of the product has not changed. `a9fd917a` and `efe728c0` add 15 tests and one option of the test file system, after the deliberate mistakes of section 11. The Mac results on `efe728c0` were run on 2026-12-24 between 01:42Z and 01:51Z.

**Hosted**, run 51493217096 on `22a86fd8`, on 2026-12-24 from 02:38Z to 02:58Z: **20 of 20 jobs passed at the first attempt.** `22a86fd8` is `efe728c0` with documents and a merge of `main` at `fddf3a1e` on top, so its code of the product is that of `ba81fd85` and its tests are those of `efe728c0`. GitHub tested the merge of that commit with `main` at `fddf3a1e`. The commits after `22a86fd8` change documents and merge `main`; the pull request shows the run on its current head.

| Hosted job (Linux x86-64) | Result | Time |
|---|---|---|
| Control plane and versioned contracts | success | 4 min 04 s |
| Evidence fuzz smoke (libFuzzer, 60 s per harness) | success | 8 min 40 s |
| Identity provider journeys | success | 4 min 04 s |
| License inventory | success | 0 min 18 s |
| Native Linux (clang-18) | success | 14 min 11 s |
| Native Linux (gcc-13) | success | 11 min 47 s |
| Native benchmarks (build and smoke run) | success | 5 min 10 s |
| Native eBPF compile (x86-64, compile-only) | success | 10 min 53 s |
| Native format (clang-format 18) | success | 0 min 55 s |
| Native fuzz smoke (libFuzzer, 60 s per harness) | success | 20 min 04 s |
| Native lint (clang-tidy 18, shard 1 of 4) | success | 19 min 29 s |
| Native lint (clang-tidy 18, shard 2 of 4) | success | 11 min 38 s |
| Native lint (clang-tidy 18, shard 3 of 4) | success | 17 min 49 s |
| Native lint (clang-tidy 18, shard 4 of 4) | success | 15 min 49 s |
| Native sanitizers (asan) | success | 13 min 25 s |
| Native sanitizers (tsan) | success | 10 min 47 s |
| Secret scan | success | 0 min 08 s |
| Vault crash matrix (asan) | success | 7 min 39 s |
| Verify-eBPF-env script | success | 0 min 39 s |
| Website and tokens | success | 5 min 12 s |

**The hosted run before it**, 51453304575 on `c755b9f7`, on 2026-12-23 from 22:28Z: 20 of 20 jobs passed, one of them only on its second attempt. There the job "Control plane and versioned contracts" failed in the first attempt. Its two contract steps passed. In its backend suites, one test of the control plane's administration suite ended with PostgreSQL's error "deadlock detected" in a hook that closes the test's data; 160 tests of that suite passed and 1 failed. That code is on `main` and this pull request does not change it; its owner found the cause in a test helper and recorded it for a later change. The failed job was run again once, with that cause on record, and passed; its log has no deadlock. The other 19 jobs passed in the first attempt, among them every job that builds or tests the vault. In the run on `22a86fd8` that job passed at once.

Earlier: run 51385006169 on `8cbff66b`: 20 of 20 passed. So did run 51403758491 on `4244b614`. The two first hosted runs of this pull request: on `ec80296`, four jobs failed (members without a default value, which GCC and Clang on Linux refuse, and a race in a test double that ThreadSanitizer found) and the fuzz job ran into its time limit, because it also ran the crash matrix; on `7005732`, with these corrected and the crash matrix left to its own job, 20 of 20 passed.

**The programs together**, on `e343411`, with real files and processes: a vault was made; five signed batches were ingested; the same batch again was a duplicate; a batch under a wrong collector was refused; `forge-ingestd` took five unsigned batches over TLS and ended cleanly on SIGTERM; the ledgers verified; a case was listed, read and followed; a request for the other tenant was refused; a hold stopped a disposition; a redacted and a full bundle were written. Every command ended with the exit status it should have. On copies of the vault, a changed, a removed and a moved custody entry were each found. Run again on 2026-12-23 at 22:16Z with the Debug programs of `ba81fd85`, with the same steps and the same result: 34 commands, each with the exit status it should have, and the service ended cleanly. That run also asked for a time limit outside its range (refused as wrong usage, exit status 2) and held a lock against a command (section 10).

## 3. Acceptance criteria of prompt 02b, section 18

"Local" means: passed on this Mac. Criteria 2 to 8 also passed in the hosted jobs on Linux, which run the same tests (section 2).

| Criterion | State |
|---|---|
| 1. Codec extraction with unchanged behaviour | Local and in hosted CI, 17 of 17 jobs on `f0bd3d4`. Merged with the foundation ([#34](https://github.com/officialjwise/AgentForge/pull/34), `116a943`) |
| 2. Durable acknowledgements, byte-identical originals, envelopes that reference them | Local: `IngestorTest.AnAcceptedBatchIsStoredAsItArrived`, `EveryRecordHasOneEnvelopeThatLeadsBackToIt`, `TheOrderIsObjectsThenLedgerThenCustody`; `IngestLoopbackTest` |
| 3. Every rejection reason, with a typed reason and an audit record | Local: section 5 |
| 4. Duplicates, conflicts, equivocation, gaps, late fills, epoch links, missing heartbeats | Local: section 6 |
| 5. Crash matrix on macOS and Linux | Local on macOS: section 4. On Linux under AddressSanitizer: the hosted job, section 2. Kills of the real service: section 4A |
| 6. Custody for every operation; tampering is found | Local: section 7 |
| 7. Isolation matrix; a hold blocks a disposition; tombstone | Local: section 8 |
| 8. Full and redacted bundles that verify with the library of 2A | Local: section 9 |
| 9. Sanitizers, fuzzing, benchmarks | AddressSanitizer and ThreadSanitizer: the hosted jobs, section 2. Fuzzing: section 11. The throughput benchmarks and the time to open at 100, 1,000 and 10,000 batches: section 10, measured on the Mac only; on `e0b92f91` at 100 and 1,000 batches only, on battery. **Open:** whether the measured times to open are acceptable is the owner's decision with the design of ADR-0040, section 15 |
| 10. Documents updated, pull request merged | Documents: done in this change. The pull request of the vault, [#39](https://github.com/officialjwise/AgentForge/pull/39), was merged on 2026-12-25 at 05:20Z as `3bc977a1`, under the owner's authorization of the night before, after the independent reviewer had confirmed its final commit `56ee4384` (section 16). The merge accepts nothing: the phase is the owner's to accept |

## 4. Crash matrix

A scenario of seven submissions (new batches, one late, one again, one contradiction, one stranger) and a checkpoint is stopped at every file operation, started again, and all batches are sent again. After every stop these hold: every batch that was answered is there once, unchanged, at its old place, with its custody record; nothing is there twice; what recovery moved is kept and recorded; the logs verify; the second sending completes the rest; and a further start finds nothing to do.

| How it stops | Test |
|---|---|
| Before the write, in the middle of it, before its last byte, after it; the process ends | `StopAnywhereTest`, model of the file system |
| The same, and the power fails: nothing kept that was not flushed, or 100 or 1,700 bytes of it | `StopAnywhereTest`, model |
| The operation returns an error and the program goes on | `StopAnywhereTest`, model |
| Recovery itself stops at each of its operations | `RecoveryPartsTest.AStoppedRecoveryIsContinued`, model |
| A commit is cut at each of its bytes | `RecoveryPartsTest.ACommitCutAnywhereAbortsItsBatchOrCompletesIt`, model |
| **A real child process ends with `_exit()`** at every file operation of three batches, a refusal and a checkpoint, on real files | `ProcessDeathTest` (93 stops) |
| An export, a disposition, a removal and the registration of a case stop at every operation | `StoppedExportTest`, `StoppedDispositionTest`, `RetainedCopyTest.AStoppedRemovalLeavesTheCopyOrNothing`, `AccessTest.AStoppedRegistrationIsThereOrNot`, model |

The points that the prompt names, and the operations at which the matrix stops there:

| Point of the prompt | Stop | After the restart |
|---|---|---|
| Original written, not flushed | flush of the original | No batch. The unfinished file is counted |
| Original flushed | its move into place, or the flush of its directory | No batch. The object is listed as an orphan, and the resend uses it |
| Some envelope entries written | middle of the write to the ledger | The damaged end is moved and recorded, the batch is aborted, the resend is accepted |
| Before `batch_commit` | the same write, cut at each byte of the commit | The same |
| Commit written, not flushed | flush of the ledger | The batch is there and was not answered; the resend is a duplicate |
| Ledger flushed, no custody record | write to the custody ledger | Recovery writes the record and says that it did; the resend is a duplicate |
| Custody record written, not answered | flush of the custody ledger, or the next operation | The resend is a duplicate |
| After the answer | every later operation | The batch is at the place that the answer named |

`WhatWasAnsweredSurvivesALossOfPower` (library) and `IngestServiceTest.WhatIsAcknowledgedSurvivesALossOfPower` (service) hold every answer against the model's loss of power. **The model is no disk.** Durability against a real loss of power rests on the documented flush of the platform and is not demonstrated.

## 4A. Kills of the real service at random points

`native/forge-forensics/tests/kill/kill_points.py` starts the real `forge-ingestd` on a new vault with synthetic data and ends it with SIGKILL at a random point, again and again: in a quarter of the rounds while it starts and repairs, otherwise while a client sends batches over TLS, up to 16 at a time. One stream goes on across the kills. The points come from a seed, so a run can be repeated, though not to the microsecond.

**This shows what survives the kill of a process. It shows nothing about a loss of power**, where bytes that were written and not flushed are gone.

What is checked:

1. After a kill no verification says "fail".
2. When the service names what it holds of a stream, that is at least everything it answered.
3. No batch is refused.
4. Every stream is closed against a service that is not killed: it names at least everything answered, takes one more batch and ends cleanly.
5. At the end the vault verifies with "pass", with objects and custody, and holds exactly the batches its streams were closed with.
6. After every kill the ledger is read as a file, without any program of the vault: every answered batch has its entry and its commit entry, and the entry of a batch answered earlier is still at the same position with the same hash.

Check 6 is the one that cannot be talked round. The others rest on what the service says and on counts, and the client goes on from the number the service names. A batch that was lost and then sent again would look the same to them as a batch that stayed. An entry that is written again has another hash.

**The script was changed four times on the day, each time after a result. All runs are listed. Runs 1 to 4 do not count. Run 5 was the first complete one; runs 6, 7 and 8 repeat it with the same script: run 6 on the code that the independent review read, run 7 on the code after the corrections that followed it, run 8 on the code after the two corrections of section 17.**

| Run | Script | Seeds | Result |
|---|---|---|---|
| 1 | First version. Not under version control | 20261223 | **A breach was reported** in the first vault, at round 20: "held 0, answered before were 20". Attributed to the script: see below |
| 2 | Rule revised after run 1. Not under version control | 20261223 and 1701 complete; 424242 stopped by the author in its fourth vault; 7 not started | 478 kills without a breach **under a rule that was changed after a result**. Not counted |
| 3 | `72637d40`: checks 1 to 5 | 20261223 complete; 1701 stopped by the author in its first vault; four not started | 213 kills without a breach. Not counted: these checks could miss a stream that was lost and sent again, which the owner asked about |
| 4 | `0f8004dd`: checks 1 to 6 | 20261223 stopped by the breach in its sixth vault; five not started | **A breach was reported** at the end of that vault: "235 batches were followed in the ledger, the streams were closed with 240". Attributed to the script: see below |
| 5 | `110f4b34`: checks 1 to 6, corrected | 20261223, 1701, 424242, 7, 31337 and 99: all six complete, none stopped | **No breach.** 48 vaults, 1,200 kills: 311 while starting, 889 while a client was sending |
| 6 | `110f4b34`, unchanged | The same six: all complete, none stopped | **No breach.** 48 vaults, 1,200 kills: 311 while starting, 889 while a client was sending |
| 7, first start | `110f4b34`, unchanged | 20261223 begun; how far it came is not known | Cut off on 2026-12-24 when the Mac was shut down because of heat. The log was lost with it. Not counted. It ran on `59e93827` |
| 7 | `110f4b34`, unchanged | The same six: all complete, none stopped | **No breach.** 48 vaults, 1,200 kills: 307 while starting, 893 while a client was sending |
| 8, first start | `110f4b34`, unchanged | None started | Stopped after 10 seconds, at 15:04Z on 2026-12-25, before any kill. The author's private script checks first that the build is complete, and that check was wrong: it could never pass. One line of that private script was changed; the kill test itself was not |
| 8 | `110f4b34`, unchanged | The same six: all complete, none stopped | **No breach.** 48 vaults, 1,200 kills: 307 while starting, 893 while a client was sending |

Runs 3 to 5 used the programs built from `8cbff66b`. The three later commits change only the script. Run 6 used the programs built from the code of `ba81fd85`, with the checkout at `efe728c0`, on 2026-12-24 from 02:04Z.

**Run 8 in numbers.** On the programs and the checkout of `e0b92f91`, 2026-12-25, 15:04Z to 15:58Z, with three minutes' rest between two seeds. The service had answered 9,714 batches before it was killed. At the closings the vaults held 10,168: those, 129 that were stored but not answered yet when the kill came, and the 325 batches of the closings themselves. All 10,168 were followed in the ledger files, in 133 streams. Of the 1,200 kills, 604 were followed at once by a verification: 559 said "pass" and 45 "incomplete"; none said "fail". In 22 rounds the kill came before the client had connected, and in 11 the client learned nothing from the service. The Mac went on battery at 15:19Z, during the rest after the second seed, and the seeds after that took longer (section 10). The whole run took 54 minutes, run 7 took 46.

**Run 7 in numbers.** On the programs and the checkout of `f34be329`, 2026-12-25, 00:22Z to 01:08Z, with three minutes' rest between two seeds. The service had answered 10,723 batches before it was killed. At the closings the vaults held 11,190: those, 148 that were stored but not answered yet when the kill came, and the 319 batches of the closings themselves. All 11,190 were followed in the ledger files, in 127 streams. Of the 1,200 kills, 593 were followed at once by a verification: 547 said "pass" and 46 "incomplete"; none said "fail". In 16 rounds the kill came before the client had connected, and in 7 the client learned nothing from the service.

**Run 6 in numbers.** The service had answered 10,442 batches before it was killed. At the closings the vaults held 10,910: those, 145 that were stored but not answered yet when the kill came, and the 323 batches of the closings themselves. All 10,910 were followed in the ledger files, in 131 streams. Of the 1,200 kills, 600 were followed at once by a verification: 552 said "pass" and 48 "incomplete"; none said "fail". In 14 rounds the kill came before the client had connected, and in 9 the client learned nothing from the service. The seeds are those of run 5. Where a kill falls also depends on the timing of the machine, so the counts differ from run 5.

**Run 5 in numbers.** The service had answered 9,376 batches before it was killed. At the closings the vaults held 9,835: those, 132 that were stored but not answered yet when the kill came, and the 327 batches of the closings themselves. All 9,835 were followed in the ledger files, in 135 streams. Of the 1,200 kills, 603 were followed at once by a verification: 557 said "pass" and 46 "incomplete", which is the state before the next start repairs it; none said "fail". In 23 rounds the kill came before the client had connected, and in 12 the client learned nothing from the service; check 6 decided those rounds as well. Debug build on the Mac, five records in a batch, full flush.

**The fault of run 1.** The test client reports what the service holds of a stream as `held_before`, and reports `null` in two cases: the service was killed before it had greeted the client, or the greeting names nothing held. The first script read `null` as 0 and compared it with what had been answered (`before = int(report["held_before"] or 0)`, then `if before < held`). It reported the four batches of the third stream, records 1 to 20, as lost. They were not:

- The ledger of the kept vault has the four batches at positions 213, 221, 228 and 235, each with its commit entry, written between 16:47:51 and 16:47:54 UTC, before the round that reported the loss. Nothing was written after them.
- The vault holds 34 batches in three streams, and 7 + 23 + 4 = 34 had been answered.
- The service, started on a copy of the kept vault and asked for that stream, named 20 records held.

Not recorded by the first script: the client's report of that round, and how long after the start the kill came. So "the kill came before the greeting" is a conclusion from the three points above, not an observation.

The kept vault, the logs of all runs and the scripts of runs 1 and 2 are kept outside the repository for the independent review. The script of run 1 is reconstructed from the author's session record. The independent review was asked whether any of the changes can hide a loss. Its answer of 2026-12-24: not a loss of entries, because the ledger is read as a file after every kill. One small gap remains: a round without a welcome cannot be told from a wrong welcome ([DC-EVD-025](../../planning/deferred-capabilities.md)).

**The fault of run 4.** The last stream of that vault was never reached by a client before it was closed, because the round before was a kill during the start. The closing itself began the stream, and the script did not keep the stream's number, so check 6 did not follow its five batches: 240 − 235. The ledger file of the kept vault, read as a file, has five streams with 108 + 6 + 102 + 19 + 5 = 240 batches, each without a gap and each batch with its commit entry. The case was repeated on purpose with one round: the script of run 4 reports it, the corrected one does not. The correction keeps the stream's number at the closing. The count that reported it is unchanged.

**An earlier, smaller run** on `e343411`, by hand: the service was ended with SIGKILL five times while a client sent batches. The client had counted 104 answers; after the next start the ledgers verified and held those and one more that was stored and not answered yet.

**Self-tests of the script**, both with the expected exit status 1, repeated with the script of run 5:

| Self-test | What it does | Result |
|---|---|---|
| `--self-test-rollback` | After a round with answers, the vault, its anchors and its keys are put back to before that round: a loss without a trace, which still verifies | Reported at the next reading of the ledger |
| `--self-test-resend` | The same, and then the lost batches are sent again to a service that is not killed, and nobody looks at the answers. This is the case that checks 1 to 5 cannot see | Checks 1 to 5 passed to the end of the vault; check 6 reported the batches as written again, at the same positions with other hashes |

## 5. Refusals

`ReasonsTest.EveryOneIsGivenAndRecorded` gives each of the 24 reasons of `rejection-reasons.json` once. Each time it checks the typed reason, one audit record with the hash and size of what arrived, the tenant it belongs to, a copy only where the contract asks for one, and that nothing reached the ledger. The test fails when the registry has a reason it does not show.

| Group | Reasons |
|---|---|
| Who submits | `unknown_collector`, `collector_suspended`, `collector_revoked`, `collector_id_mismatch`, `source_not_owned`, `tenant_field_in_payload` |
| The key | `key_unknown`, `key_not_owned`, `key_wrong_purpose`, `key_retired_after_grace`, `key_revoked`, `test_key_rejected` |
| The batch; a copy is kept | `signature_invalid`, `merkle_mismatch`, `content_hash_mismatch`, `chain_break_in_batch`, `equivocation`, `batch_conflict` |
| The batch; hash and size only | `schema_invalid`, `sequence_range_mismatch` |
| The vault | `unsigned_batch_rejected`, `vault_full`, `internal_error` |
| The transport | `frame_too_large`, in `IngestServiceTest.AFrameThatIsTooLargeEndsTheSession` |

Two of them could not occur until this test was written. A batch signed under one of the vault's own keys was answered `key_not_owned`; it is `key_wrong_purpose` now. An error of the vault's own program had no audit record; it has one now, with `internal_error`. `test_key_rejected` is tested at the check itself, because a vault that forbids test keys never enrolls one.

Under a flood, refusals are counted into summaries: `IngestorTest.AFloodOfRefusalsIsCountedAndSummarized`, `RejectionLogTest.AFloodOfOneKindIsCountedAndHidesNoOther`.

## 6. What the ledger says about a stream

| Event | Entry | Test (`IngestorTest`, if not named) |
|---|---|---|
| A batch again | `duplicate_received` | `ABatchSentAgainIsADuplicateAndStoresNothing` |
| Held numbers in another batch, same content | `range_restated` | `AHeldRangeInAnotherBatchIsRestated` |
| One identifier with other content; two records for one number | `conflict_detected` | `OneIdentifierWithOtherContentIsAConflictWithACopy`, `TwoRecordsForOneSequenceAreEquivocation`, `ALateBatchWithAnotherChainIsAConflict` |
| Missing numbers, and their late arrival | `gap_detected`, `gap_filled` | `AGapIsRecordedAndALateBatchFillsIt`, `AFillThatCoversPartOfAGapLeavesTheRest` |
| A signed statement of a loss | `loss_declared`; the gap stays and is explained | `ASignedStatementExplainsAGapAndDoesNotFillIt`, `AStatementThatCoversPartOfAGapDoesNotExplainIt` |
| An unsigned statement of a loss | recorded, explains nothing | `AnUnsignedStatementExplainsNothing` |
| A new epoch | `epoch_linked`, `epoch_link_missing`, `epoch_reused` | `AnEpochThatNamesTheHeldEndIsLinked`, `AnEpochIsLinkedLateWhenTheEndArrivesLate`, `AnEpochWithoutAUsableLinkSaysWhy`, `ASecondRunUnderOneEpochIsRecordedAndGetsNoCoverage` |
| Silence, and its end | `heartbeat_missing`, `heartbeat_resumed` | `HeartbeatTest.ASilentStreamIsRecordedOnceAndItsReturnToo` |

A collector that cannot state a loss leaves an open gap, and the gap stays visible as unexplained. No statement makes a stream complete.

## 7. Custody

| Operation | Custody record | Test |
|---|---|---|
| A batch is stored | `acquisition` | `IngestorTest.EveryStoredArrivalHasOneCustodyRecord` |
| A batch was stored and the program stopped | `acquisition`, with the basis `recovery` | `RecoveryTest.ABatchWithoutItsCustodyRecordGetsOneThatSaysSo` |
| A read, and how it ended | `access`: attempted, then completed, failed or not known; or refused | `AccessTest.TheCustodyRecordSaysWhoAskedForWhatAndWhatTheyWereGiven`, `AnAbandonedReleaseIsClosedAsNotKnown` |
| An export | `export`, with the hash of the manifest | `ExportTest.TheRecordComesBeforeTheBundle`, `AFailedWriteIsRecordedAsOne` |
| A case | `case_scope_registered`, `case_scope_conflict` | `AccessTest`, `CustodyStateTest.ScopeVersionsFollowEachOther` |
| A hold | `hold_placed`, `hold_released` | `RetentionTest.TwoHoldsEndOneByOne` |
| A disposition, also a refused one | `disposition` | `DispositionTest.AnOriginalIsRemovedAfterItsTwoRecords`, `ARefusalIsRecordedAndRemovesNothing` |
| A copy is removed | `retained_copy_removed` | `RetainedCopyTest` |
| An enrollment or a key changes | `enrollment_change`, `key_change` | `EnrollmentTest`, `RecoveryTest.AnInterruptedEnrollmentGetsItsCustodyRecords` |
| A verification | `verification` | `VerificationTest.EverythingThatArrivedIsReadAndCounted` |
| A redacted bundle is made | `derivative_creation`, before the `export` record | `ExportTest.ARedactedBundleHoldsNoneOfTheRemovedValues`; no such record when nothing was derived |

Without a custody record nothing is given out and nothing is removed: `AccessTest.WithoutACustodyRecordNothingIsReleased`. A changed, removed or moved entry is found: `EvidenceToolTest.ACustodyEntryThatIsChangedRemovedOrMovedIsFound`. Entries cut off the end are found with a checkpoint that was kept elsewhere: `CheckpointTest.RecordsRemovedFromTheOtherLogsAreFound`.

## 8. Isolation, holds and disposition

`IsolationTest`: two tenants with two collectors each. The names of the sources, the epochs, the sequence numbers and the batch identifiers are equal in both tenants. Every attempt runs in both directions, and the files of the other tenant are compared byte by byte before and after.

| Attempt | Result |
|---|---|
| Each of the 12 pairs of collectors: another's batch, another's key, another's source | Refused with `collector_id_mismatch`, `key_not_owned`, `source_not_owned`. The refusal is recorded with who tried |
| List, read and history in the other tenant's case | Refused like a case that does not exist |
| Read and history of each of the other tenant's records, in the own case | Refused like a record that does not exist |
| A signed request put to the other tenant's store | Refused, nothing recorded there. The check was added with this test |
| Registering the other tenant's case identifier | `not_found`, and the operator is told |
| A case whose scope names exactly the other tenant's records | Registered, and empty |
| A hold on the other tenant's case | Refused |
| A hold in one tenant, a disposition of the batch with the same identifier in the other | The hold blocks the first (`evidence_held`) and does not touch the second |
| A full and a redacted bundle of the other tenant's case, or with one of its records | Refused, no file written |
| The own bundles | No identifier of the other tenant, its case, its collectors or its records in any file |

A hold blocks a disposition until the last hold has ended (`DispositionTest.AHoldStopsItUntilTheLastOneEnds`). A disposition leaves a custody record and a tombstone, both verified by `VerificationTest.ADisposedOriginalIsCountedAndItsEnvelopesStayVerified`. The envelopes stay: this is not erasure.

## 9. Export bundles

The tests read every bundle with a reader of their own, which uses the library of 2A and the contract schemas and no code of the vault's writer: signature of the manifest, hash and size of each file, chain of each excerpt with its elided entries, signed checkpoints, inclusion proof of each record, and the key of each signature.

| Bundle | Test |
|---|---|
| Full: the case and nothing else | `ExportTest.AFullBundleIsTheCaseAndNothingElse` |
| Redacted: none of the removed values in any file | `ExportTest.ARedactedBundleHoldsNoneOfTheRemovedValues`, `EveryKindOfEventCanBeRedacted`, `WhatThePolicyDoesNotNameIsLeftOut` |
| Chosen records | `ExportTest.ChosenRecordsShowNothingOfTheirNeighbours` |
| A batch only partly in the case; a disposed original. The manifest names each of them with the reason | `ExportTest.ABatchThatIsPartlyInTheScopeIsWithheld`, `ADisposedOriginalIsWithheldAndItsTombstoneShown`; `ExportManifests.WithheldBatchesAreNamedCompletelyOrNotAtAll` |
| None at all, when the vault is not marked as one for development | `EvidenceToolTest.AVaultThatIsNotForDevelopmentIsNotOpenedOrExported` |

Two sample bundles of the end-to-end run in section 2, made from 5 batches with 100 synthetic records. The bundles are not in Git:

| Sample | Files | Manifest hash |
|---|---|---|
| Redacted | 10 | `sha256:c7053d7d6377b279b7925786d9070953fcfa7ba37930456e647b903c8229f3d7` |
| Full | 15 | `sha256:d6162e86b1e4479106ed98136a50e4f962c2d39427ba5e9a2d33067c394c959d` |

**Found while it was built.** The hash of an unsigned batch's bytes, and the hash of an envelope, have no random part. In a redacted bundle they would let a reader confirm a guess about a removed value. Ledger entries with such a hash are elided, except in a full bundle that holds the bytes themselves (`ExportTest.TheHashOfAnUnsignedBatchIsShownOnlyWithItsBytes`).

## 10. Benchmarks

**Throughput of ingestion** with `forge-vault-bench`, on 2026-12-24 between 03:37Z and 04:45Z, same machine, same Release build of `22a86fd8`. Batches of 100 records, one tenant, one stream, a new vault for every repetition. "Loopback" is the code of `forge-ingestd` behind TLS 1.3 on 127.0.0.1 with unsigned batches of transport 1.0; its time per batch runs from before the batch is written until its durable acknowledgement is read. "Signed" takes signed batch files through the library, as `forge-evidence ingest` reads them; its time is the time to decode, verify and store a batch, without a network.

| Case | Flush | Batches | Repetitions | Records per second | Time per batch: p50 | p95 | p99 | Median of the first tenth and of the last tenth | Stored | Opening the vault again |
|---|---|---|---|---|---|---|---|---|---|---|
| loopback | full | 100 | 3 | 1,730, 1,836, 1,723 | 56, 54, 55 ms | 72, 64, 80 ms | 86, 74, 145 ms | 59 and 55 ms; 59 and 54 ms; 62 and 43 ms | 35 MB | 0.41 s, 0.40 s, 0.39 s |
| signed | full | 100 | 3 | 1,482, 1,830, 1,753 | 58, 53, 56 ms | 106, 61, 61 ms | 125, 63, 62 ms | 64 and 56 ms; 54 and 58 ms; 57 and 57 ms | 40 MB | 0.39 s, 0.39 s, 0.39 s |
| loopback | full | 1,000 | 3 | 1,847, 1,797, 1,835 | 53, 54, 54 ms | 68, 73, 70 ms | 79, 99, 82 ms | 54 and 54 ms; 58 and 54 ms; 56 and 49 ms | 353 MB | 3.64 s, 3.64 s, 3.63 s |
| signed | full | 1,000 | 3 | 1,828, 1,787, 1,844 | 53, 53, 52 ms | 60, 63, 60 ms | 65, 99, 65 ms | 57 and 52 ms; 56 and 52 ms; 56 and 47 ms | 398 MB | 3.67 s, 3.61 s, 3.65 s |
| loopback | without the full flush | 1,000 | 3 | 10,144, 10,525, 9,963 | 9, 9, 9 ms | 12, 11, 13 ms | 19, 16, 22 ms | 9 and 9 ms; 9 and 9 ms; 10 and 10 ms | 353 MB | 3.66 s, 3.66 s, 3.59 s |
| loopback | full | 10,000 | 3 | 1,981, 1,823, 1,844 | 48, 52, 53 ms | 66, 73, 70 ms | 109, 150, 85 ms | 54 and 46 ms; 52 and 53 ms; 54 and 52 ms | 3.54 GB | 39.51 s, 36.55 s, 36.70 s |
| signed | full | 10,000 | 3 | 1,800, 1,821, 1,828 | 53, 53, 52 ms | 61, 61, 61 ms | 73, 73, 72 ms | 53 and 52 ms; 52 and 51 ms; 50 and 51 ms | 3.98 GB | 36.67 s, 37.04 s, 36.94 s |

One-minute load average at the start of the series: 2.78, 3.62, 3.16, 2.21, 2.69, 3.99, 2.66; memory pressure level 2. With the full flush every repetition, signed or not and at every size, stored between 1,482 and 1,981 records per second, with a median of 48 to 58 ms for a batch of 100 records. A batch near the end of a run of 10,000 was not slower than one at its start (at most 1.02 times the median of the first tenth). Without the full flush the same run of 1,000 batches stored 9,963 to 10,525 records per second, 5.6 times as many, so most of a batch's time is the flush to the disk; in that mode a loss of power can lose evidence that was acknowledged, and it is not the default. "Opening the vault again" is the time the benchmark needs to open the filled vault and its ingestor once more in the same process; it took about as long as a `query` in the table of the times to open.

**Time to open a tenant**, measured on 2026-12-24 between 03:04Z and 03:37Z. Mac (arm64, APFS), Release build of `22a86fd8`, whose code of the product is that of `ba81fd85`. One tenant; unsigned batches of 100 records stored through `forge-ingestd` with the full flush; each command a new process; three runs each. No other session built or tested on the machine; an editor, five idle development containers and an idle virtual machine were running. One-minute load average 2.0 to 7.5 at the first timing of each size, memory pressure level 2.

| Batches | Size of the vault | Time to fill it | `vault status`: the tenant's logs read and verified once | `query`: twice, the path of an access request | `custody verify` | `ledger verify`: every object read |
|---|---|---|---|---|---|---|
| 100 | 35 MB | 6 s | 0.19 s, 0.19 s, 0.19 s | 0.40 s, 0.40 s, 0.43 s | 0.22 s, 0.21 s, 0.20 s | 0.69 s |
| 1,000 | 352 MB | 51 s | 1.79 s, 1.91 s, 1.82 s | 3.67 s, 3.97 s, 3.71 s | 1.77 s, 1.81 s, 1.79 s | 7.19 s |
| 10,000 | 3.52 GB | 537 s | 18.0 s, 18.0 s, 17.9 s | 37.2 s, 37.1 s, 36.9 s | 17.8 s, 18.0 s, 17.9 s | 68.5 s |

**How it grows.** From 100 to 1,000 batches the time to open grew 9.6 times and the time of a query 9.2 times; from 1,000 to 10,000 batches 9.8 times and 9.8 times. Filling took 8.6 times and 10.5 times as long. So between these sizes the times grow in step with the number of batches: ten times the batches took about ten times as long, to fill, to open and to verify. Nothing is claimed here about larger vaults or other machines.

**The 10,000 batches needed a larger quota.** A development vault has a default quota of 2 GiB, and 10,000 batches of this size take 3.52 GB. For this size the quota was raised to 8 GiB (8,589,934,592 bytes) with `forge-evidence policy set` before the filling, which is the vault's own way to change it; the repository's benchmark sets 64 GiB for the same reason. The sizes of 100 and 1,000 batches ran with the default.

**What happened at the default quota.** The first try at 10,000 batches, with the default quota, stopped at 03:12:14Z after 365 s: the test client ended with exit status 5, "a batch was refused or not answered". The measuring script threw the client's report away and removed the vault, as it did at every end, so that try was not observed further. The script was changed to keep both, and the same filling was run again (03:14:05Z to 03:20:14Z). It showed: 6,098 batches accepted; then 100 batches in a row refused, which the collector's side sees as `storage_unavailable`; then the service closed the session with `server_busy: too many batches in a row were refused`. `vault status` afterwards: storage level `critical`, 2,147,256,834 of 2,147,483,648 bytes used, 6,098 batches with 609,800 records, no conflict and no open gap, and 100 refusals with the reason `vault_full`, 10 listed and 90 summarized. `ledger verify`: verdict `pass`, 6,098 originals, no problem, nothing disposed. So every accepted batch was held, the full vault refused and removed nothing, and the service ended cleanly on SIGTERM. That the vault's reason `vault_full` reaches a collector of transport 1.0 as `storage_unavailable` is noted for the independent review.

**Three queries at the same time for one tenant** (two rounds each):

| Batches | Result |
|---|---|
| 100 | Round 1: 3 answered, after 0.41 s, 0.83 s, 1.28 s. Round 2: 3 answered, after 0.81 s, 0.83 s, 1.24 s |
| 1,000 | Round 1: 2 answered, after 3.82 s, 7.56 s; 1 refused after 5.03 s with exit status 4 and `lock_timeout` on standard error. Round 2: 2 answered, after 3.92 s, 7.64 s; 1 refused after 5.03 s with exit status 4 and `lock_timeout` on standard error |
| 10,000 | Round 1: 1 answered, after 37.6 s; 2 refused after 5.06 s, 5.07 s with exit status 4 and `lock_timeout` on standard error. Round 2: 1 answered, after 37.2 s; 2 refused after 5.05 s, 5.06 s with exit status 4 and `lock_timeout` on standard error |

Exit status 4 is the command line's status for "the vault cannot be opened, read or written now". A command waits at most 5 seconds for the tenant's lock and then ends with `lock_timeout`, which is a refusal code of the access contract. A refused query wrote nothing on standard output and one line on standard error. No query was answered as a success wrongly.

**The earlier measurement**, on 2026-12-23 between 18:44Z and 18:51Z, with the Release build of `49daaf88` (code of the product of `8cbff66b`) and the machine under load (one-minute load average 6 to 11): at 100 batches `vault status` took 0.32 s to 0.42 s and a query 0.73 s to 0.76 s; at 1,000 batches 3.1 s to 3.2 s and 6.3 s to 8.3 s; of three queries at once at 1,000 batches one was answered and two were refused after 5.03 s. The tables above replace it: they are on the final code and a quieter machine. The two measurements differ in the code of the product and in the load of the machine; which of the two made the difference was not examined. Seen since: they differ in the power source as well (next paragraph).

**Measured again on `e0b92f91`, on battery**, on 2026-12-25 between 11:34Z and 11:45Z, after the two corrections of section 17. Same machine, Release build, 100 and 1,000 batches. This time the Mac ran on its battery, and macOS had its low power mode on; that was seen only after the run. By the log of macOS it ran on the charger during the measurements of 2026-12-24 and on battery during the one of 2026-12-23. **10,000 batches were not measured on this commit. The repeat on mains power has not been run.**

| Case | Flush | Batches | Repetitions | Records per second | Time per batch: p50 | p95 | p99 | Median of the first tenth and of the last tenth | Stored | Opening the vault again |
|---|---|---|---|---|---|---|---|---|---|---|
| loopback | full | 100 | 3 | 1,789, 1,813, 1,897 | 54, 54, 52 ms | 72, 67, 61 ms | 84, 80, 79 ms | 56 and 55 ms; 52 and 56 ms; 52 and 54 ms | 35 MB | 0.64 s, 0.64 s, 0.63 s |
| signed | full | 100 | 3 | 1,791, 1,283, 1,688 | 54, 61, 53 ms | 61, 110, 72 ms | 68, 311, 113 ms | 55 and 59 ms; 58 and 56 ms; 55 and 51 ms | 40 MB | 0.65 s, 0.65 s, 0.64 s |
| loopback | full | 1,000 | 3 | 1,871, 1,691, 1,688 | 52, 53, 54 ms | 67, 79, 81 ms | 78, 187, 197 ms | 53 and 52 ms; 55 and 51 ms; 54 and 54 ms | 353 to 354 MB | 6.11 s, 6.49 s, 6.11 s |
| signed | full | 1,000 | 3 | 1,726, 1,816, 1,779 | 53, 53, 54 ms | 64, 60, 61 ms | 149, 65, 67 ms | 54 and 53 ms; 54 and 54 ms; 54 and 53 ms | 398 MB | 6.17 s, 6.22 s, 6.27 s |

| Batches | Size of the vault | Time to fill it | `vault status` | `query` | `custody verify` | `ledger verify` |
|---|---|---|---|---|---|---|
| 100 | 35 MB | 6 s | 0.32 s, 0.32 s, 0.33 s | 0.67 s, 0.68 s, 0.67 s | 0.33 s, 0.34 s, 0.37 s | 1.22 s |
| 1,000 | 352 MB | 58 s | 3.16 s, 3.02 s, 3.05 s | 6.50 s, 6.39 s, 6.19 s | 3.01 s, 3.01 s, 3.11 s | 11.44 s |

Three queries at the same time for one tenant, at 100 batches: Round 1: 3 answered, after 0.68 s, 1.34 s, 2.00 s. Round 2: 3 answered, after 1.33 s, 1.99 s, 1.99 s. At 1,000 batches: Round 1: 1 answered, after 6.25 s; 2 refused after 5.03 s, 5.04 s. Round 2: 1 answered, after 6.19 s; 2 refused after 5.03 s, 5.04 s, each with exit status 4, `lock_timeout` on standard error and nothing on standard output. One-minute load average at the start of the series: 3.39, 3.47, 3.53, 4.21; memory pressure level 2.

- **Storing** was about as fast as on 2026-12-24, with a median of 52 to 61 ms for a batch. The second repetition of "signed, 100" was slower than the others (1,283 records per second); why was not examined.
- **Reading and verifying** took about 1.6 to 1.8 times as long as on 2026-12-24. The code behind `vault status`, `query`, `custody verify` and `ledger verify` is the same in `22a86fd8` and `e0b92f91`, so the corrections do not explain it. The low power mode fits: the measurement of 2026-12-23, also on battery, gave similar times. So does run 8 of the kill test, with the same programs from start to end: its first two seeds, on external power, took 313 s and 296 s, about as long as in run 7 (320 s and 317 s); the four after the Mac went on battery took 1.4 to 1.5 times as long as in run 7. That is not proof for the times in this table; the repeat on mains power would show it.
- **What it means for an access call:** on battery one query of 1,000 batches took longer than the 6 seconds that a call from the API gets. Derived, and not measured with `access` itself: such a call would then be refused for a tenant of more than roughly 900 such batches, not 1,500.

**What a caller receives when a lock is not free**, run on 2026-12-23 at 22:16Z with the Debug programs of `ba81fd85`, on a new small vault, while another process held the lock:

| Command | Lock held | Exit status, after | Standard output | Standard error |
|---|---|---|---|---|
| `query`, the command for a person | The tenant's, for 9 s | 4, after 5.06 s | Empty. A `query` that the access rules refuse writes a refusal document; one that cannot open its tenant, as here, writes only the line on standard error | `forge-evidence: lock_timeout: another writer holds the lock:` and the path of the lock |
| `access --time-limit-seconds 2`, the command for the API | The registry's, for 8 s | 4, after 5.11 s | A response document: `"status":"refused"` with `"error":{"code":"lock_timeout"}`; the identifiers of the request are null, because the vault could not be opened to authenticate it | The same line |

Both commands were answered normally once the lock was free. So the API's command always answered with a document, and the person's command answered a lock that was not free with its exit status and one line of text, not with a document. The `access` command with the tenant's lock held was not run as a process of its own, because that needs a signed request, which no program of the repository makes from the command line. The test `AccessCommandTest.TheWaitForTheTenantsLockIsPartOfTheTimeLimit` covers it through the tool's entry point with real files: a refusal document with `lock_timeout`, exit status 4, an unchanged custody ledger, and a free lock afterwards. The second row also shows a limit: the call took 5.11 s under a limit of 2 seconds (section 13).

The measuring script for the times to open is not part of the repository. It was changed twice after a result. On 2026-12-23 the first try at 1,000 batches stopped with an error in the script, because the script treated a query that did not end with status 0 as its own failure, and wrote no result; the script now records such a query. On 2026-12-24 the first try at 10,000 batches stopped at the default quota, as told above, and the script had removed what would have shown why; it now keeps the client's report and the vault when a filling fails, and it can raise the quota. Neither try counts, and each size was measured again from its start with a new vault.

What this means for section 15 of ADR-0040: on this machine, with no other build or test running, a single query takes about 0.4 s at 100 batches of this size, 3.7 s to 4.0 s at 1,000 and 37 s at 10,000, and a second request for the same tenant that arrives meanwhile waits up to 5 seconds for the lock and is refused if it does not get it. An access call takes the same path, and its time limit is at most 30 seconds, 6 seconds when the API calls it. Derived from these numbers, and not measured with `access` itself: with a limit of 6 seconds an access call would be refused for a tenant of more than roughly 1,500 such batches, and with the highest limit of 30 seconds for a tenant of more than roughly 8,000. The deviation recorded there is measured now; it is not solved.

## 11. Fuzzing and deliberate mistakes

**Fuzzing of the batch readers** (`fuzz_batch_decoder`), libFuzzer with UndefinedBehaviorSanitizer on the Mac, without UBSan's `function` check: 120 s from the 13 seeds, 491,968 inputs, 0 findings. With AddressSanitizer it runs in the hosted job "Evidence fuzz smoke", 60 s for each harness, which passed on `8cbff66b` (section 2).

**Deliberate mistakes.** One at a time, put into the source, tested and taken out again, to see whether a test notices:

| Part | Mistakes | Noticed |
|---|---|---|
| Access, holds, retention, disposition | 35 | 34. One has no effect on any result |
| Export | 34 | 33. One is a second flush of a log that is already flushed |

Seven of these were missed at first because a test was missing or too weak. The tests were added, and a repeat noticed all seven.

**Third campaign: ingestion, the object store, the logs, recovery, placement, the service and the time limit** (2026-12-23 and 2026-12-24, in a throwaway copy of the repository; the real checkout never holds a mistake). 83 chosen mistakes, each put into the source alone, judged by the library suite, the service's suites and the part of the crash matrix that covers ingestion and recovery, and taken out again.

| Pass | Commit of the copy | Tried | Noticed | Not noticed |
|---|---|---|---|---|
| First, stopped after three for another session's work | `e54fa6cf` | 3 | 1 | 2 |
| Whole campaign | `a9fd917a`, which adds tests for those 2 | 83 | 67 | 16 |
| Repeat of the 16 | `efe728c0`, which adds tests for 15 of them | 16 | 15 | 1 |

The 16 that the suite did not notice on `a9fd917a`, each read against the code afterwards. None of them showed a defect of the product: in every case the product has the safeguard and no test looked at it.

| Mistake put in | What the product does | Why no test noticed | Test added in `efe728c0` |
|---|---|---|---|
| The registry is not read again at the start of a batch | Reads it, so a collector that another process enrolled is served at its first batch | The existing test enrolls in the same process | `IngestorTest.ACollectorEnrolledByAnotherProcessIsServedAtItsFirstBatch` |
| The directory of an object that is already in place is not flushed | Flushes it before the ledger names the batch | The crash matrix resumes after a process death, not after a loss of power | `IngestorTest.AnObjectLeftWithoutItsDirectoryFlushIsDurableOnceItsBatchIsAccepted` |
| A log does not stop itself after a flush that failed | Stops, and refuses every later append and flush | **The test file system hid it:** its file refuses everything after a failure, which is stricter than a real disk, so the existing test passed either way | `SegmentedLogTest.AfterAFailedFlushTheLogStopsThoughTheFileGoesOn`, with a new option of the test file system that leaves the file usable |
| A log appends without checking that its file is as long as it knows | Refuses with `log_changed` and writes nothing | No test wrote behind a log that had not read the other writer's entries | `SegmentedLogTest.AnAppendBehindAnotherWritersEntriesIsRefusedAndWritesNothing` |
| Recovery does not flush the custody log before it acts | Flushes it first | A later entry of recovery flushes the file anyway; only the order was at stake, and no test looked at it | `RecoveryTest.TheCustodyLogIsFlushedBeforeRecoveryWritesAnything` |
| Recovery does not read the batch as received again before it confirms a batch without a custody record | Reads it, and blocks the tenant when the bytes are not those of its address | No test damaged an object of a batch in that state | `RecoveryTest.ABatchWithoutItsCustodyRecordIsNotConfirmedWhenAnObjectIsDamaged` |
| The same for the batch's envelopes | The same | The same | The same test, second case |
| A damaged end of a log is cut off although keeping it failed | Cuts only after the end is kept | No test made the keeping fail | `RecoveryTest.AnEndThatCannotBeKeptIsNotCutOff` |
| A kept end that is already there is not flushed again | Flushes it | No result depends on it: an end gets its name only after its file was flushed | None. Recorded as not noticed |
| A kept end that is already there is not compared with the end about to be cut | Compares, and blocks the tenant when the bytes differ | No test put other bytes under the kept name | `RecoveryTest.AnEndIsNotCutOffWhenItsKeptCopyHasOtherBytes` |
| An object of another size counts as present at the start | Counts it as missing and blocks the tenant | A test removed an object; none shortened one | `RecoveryTest.AnObjectOfAnotherSizeBlocksTheTenant` |
| A batch in a hole of the held chain is taken although the record above the hole names the record below it | Refuses it with `chain_break_in_batch` | No test offered such a batch. **This one guards a rule of integrity** | `IngestorTest.ARecordBetweenTwoRecordsThatTheChainLinksIsRefused` |
| The ledger does not say that a second run used an epoch, for a batch that is taken | Writes one `epoch_reused` entry | The existing test only had a second run that was refused | `IngestorTest.AnAcceptedBatchOfASecondRunUnderOneEpochIsNamedInTheLedger` |
| The service's writer drops what is queued when it is told to stop | Runs it first | No test stopped the writer with work waiting. Nothing answered would be lost either way | `IngestServiceTest.TheWriterRunsWhatIsQueuedBeforeItEndsAndTakesNothingAfterwards` |
| The writer takes a job after it was told to stop | Refuses it, and the session answers that the vault is unavailable | No test handed over a job after the stop | The same test |
| The writer does its upkeep only when no job waits | Does it between jobs as well | No test kept the queue full across an upkeep interval | `IngestServiceTest.TheWriterDoesItsUpkeepWhileJobsKeepComing` |

What this shows about the tests, beyond the single cases: the crash matrix stops the process at every operation and starts again, but it does not damage files behind the vault's back and does not make recovery's own writes fail, so the defensive checks of recovery were where most gaps lay; and a test double that is stricter than a real disk can hide a missing safeguard.

Two of the new tests failed on their first run on the unchanged product, each for a fault of the test and not of the product, and were corrected before they were committed: a first check of the flush order used one process, where nothing is left to flush (`a9fd917a`); the test of the record between two links built the record after the hole with a number that did not match its place, so the batch above the hole was refused as invalid and the record between had a place (`efe728c0`). The independent review was asked to check both attributions. One fits the code. The other it could not check, because the first version of that test is in no commit it could read.

The 67 mistakes that the suite noticed on `a9fd917a` were not run again on `efe728c0`, which changes tests and test tooling only.

**What pins the two flushes before a duplicate is answered.** The test of `a9fd917a` for a duplicate of a batch that its writer never flushed checks two things: the order of the flushes, and that a loss of power afterwards changes no file. With the order check taken out in the copy, the test still passes when the flush of the ledger is removed, and fails when the flush of the custody log is removed. So the comparison after the loss of power alone does not notice a missing flush of the ledger; only the order check does. The reason: the entry that records the duplicate is appended to the ledger and flushes its file anyway, so for the ledger only the order of the flushes is at stake.

The tests were written with the mistakes known, by the author of the vault. The independent review was asked to check the readings. It checked fourteen of the sixteen and disagreed with none; the other two it did not check beyond the author's reasoning. It ran 28 deliberate mistakes, 22 of them chosen before it read this list, and the tests noticed 24. It agrees that no result depends on the one that is left in the table above. The other three were gaps in the tests and have tests since then (section 15). These are chosen mistakes, not all possible ones.

## 12. Compatibility of the three wider answers

`forge-ingestd` uses only the published answers of transport 1.0 unless it is started for evaluation ([ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 14). Both sets of rules were tested against the sensor's own sender, over TLS: an unacceptable batch, a contradiction, a range that is held in part, and a vault that takes signed batches only (`IngestSenderRulesTest`, `IngestSignedOnlyTest`).

With the published rules the collector keeps a batch that it cannot be told about, and the batch holds up its stream until a person looks at it. In one case the collector gives its copy up after all: when the batch contradicts numbers that the vault already holds. The vault then has the contradiction in its ledger and a copy in the quarantine, while the quota of the quarantine lasts.

No collector in this repository knows the wider meanings, so none was tested with them.

## 13. Not run, and known limits

| Item | State |
|---|---|
| A real kernel or machine other than the hosted runners and this Mac; the crash matrix under ThreadSanitizer | NOT RUN. The crash matrix runs in one thread |
| A real loss of power; a real full disk below the vault's own quota | NOT RUN. The kills of section 4A do not show what a loss of power does: a killed process loses nothing that it had written |
| Two certificates from one authority for one collector name | NOT RUN. Tested with two authorities, because the test PKI does not keep the key of its authority |
| The error path of a certificate whose key cannot be hashed | NOT RUN on the server's side |
| An independent review of the order of ingestion and of the integrity rules, which the owner asked for | Done on 2026-12-24 on commit `18409103` by a separate, read-only session: no critical and no high finding (section 15). On 2026-12-25 the same reviewer checked the corrections made after it: nothing critical, high or medium is open (section 16) |
| The benchmarks ran on one Mac only, with other programs idle beside them, each size from one vault | A known limit. No number here is a capacity claim. Nothing was measured on Linux, on another disk, with several tenants or streams at once, or with batches of another size |
| The benchmarks on `e0b92f91` with the Mac on mains power, and at 10,000 batches on that commit | NOT RUN. The numbers for 10,000 batches are those of `22a86fd8` |
| The time to open a tenant grows in step with the number of its batches (section 10) | A known limit, the measured side of the deviation of ADR-0040, section 15. At 10,000 batches of 100 records a query took 37 s on this Mac. Derived, and not measured with `access` itself: an access call with the API's limit of 6 seconds would be refused for a tenant of more than roughly 1,500 such batches, and with the highest limit of 30 seconds for more than roughly 8,000. With the Mac on battery a query at 1,000 batches took 6.2 s to 6.5 s, so there the first number is roughly 900. For the owner, with the design of ADR-0040, section 15 |
| A development vault with the default quota of 2 GiB holds about 6,100 batches of 100 records | A known limit of the default, observed once (section 10). The quota is raised with `forge-evidence policy set`. A full vault refuses and removes nothing |
| One of the 83 deliberate mistakes of the third campaign is noticed by no test: a second flush of a kept end of a log | By the author's reading no result depends on it (section 11). The 67 mistakes that were noticed on `a9fd917a` were not run again on `efe728c0` |
| The test file system refuses every use of a file after a failed write or flush, which is stricter than a real disk | A known limit of the tests. It hid one missing check of a safeguard, which now has a test (section 11). Other places where the test file system is stricter than a real disk were not searched for; for the independent review |
| One access request reads and verifies every log of its tenant, twice, and the two logs of the vault as a whole. It reads no other tenant's logs | A deviation from the merged access contract, which forbids it (ADR-0040, section 15). The API is not connected to the vault until it is solved. How long it takes: section 10 |
| Requests for one tenant at the same time wait for each other's lock. Measured with three queries at once (section 10): at 100 batches all three were answered; at 1,000 batches two were answered and one ended after 5.03 s with exit status 4 and nothing on standard output; at 10,000 batches one was answered and two were refused in the same way | A known limit. A command waits at most 5 seconds for its tenant's lock, and an access call no longer than its own time limit; it is then refused with `lock_timeout` and releases nothing. What the caller receives is in section 10 |
| An access call that never gets its lock leaves no custody record in the vault, because writing the record needs that lock | A known limit, **accepted by the owner for development only**, because nothing is released (DEC-1D-258 and DEC-1D-260, recorded in coordination records not yet published). Production needs a new decision from him, and the point must be resolved before production ([DC-EVD-018](../../planning/deferred-capabilities.md)). The caller receives a refusal document. Before the API is connected to a real vault, the API must record every such refused attempt on its own side; the same entry says how far that is built |
| The time limit of an access call starts when the request is read. The vault is opened before that, and there the registry's lock keeps its usual wait of up to 5 seconds | A known limit. Measured once: with the registry's lock held by another process, a call with a limit of 2 seconds was refused after 5.11 s (section 10). Not changed; for the owner and the independent review |
| The custody records in a bundle, also a redacted one, name actors and reasons as they were given | By design for now, and said in the contract, the command's help and the README. The independent review made it finding F2; since then every manifest says it too (section 15) |

## 14. How to repeat it

```bash
cmake --preset dev && cmake --build --preset dev --parallel 1
ctest --preset dev -R 'Forensics|Ingest' -LE '^crash-matrix$'
ctest --preset dev -L '^crash-matrix$'
# Kills of the real service (section 4A). The work directory must be outside every Git working tree.
python3 -I native/forge-forensics/tests/kill/kill_points.py --build-dir build/dev/native \
  --work-dir "$HOME/vault-kill" --seed 20261223 --out kill.jsonl
cmake --preset bench && cmake --build --preset bench --parallel 1 --target forge_vault_bench
build/bench/native/forge-forensics/bench/forge-vault-bench --directory "$HOME/vault-bench" --batches 1000
```

## 15. After the independent review (2026-12-24)

A separate, read-only session reviewed the vault at commit `18409103` on 2026-12-24. It read the code, built it in a clone of its own, ran the existing tests, one seed of the kill test and a campaign of deliberate mistakes of its own choosing. Its record is kept with the private evidence. Its result: **no critical and no high finding, and no way found to lose, change or wrongly acknowledge evidence.** It recommended "ready after fixes". This section says what was changed afterwards and what was run on the changed commit. The whole review was not repeated on the changed commit. The reviewer's check of the changes came on 2026-12-25, before the merge, and is in section 16.

The owner decided the open points of the review the same day (DEC-1D-300, recorded in coordination records not yet published): fix F1 and F15 together with a power-loss test after a restart; mark in a form a program can read what a bundle does not redact, and warn at export, for development only; a scope may be narrowed or revoked during a hold, and the hold keeps protecting all its evidence; fix the small low findings and list the rest.

**What the review found and what was done.** The commits of this branch after `18409103` are `8a7d3617`, `3232da85`, `23de7559`, `09a2af92`, `ab48cb2c`, `50c8011f`, `73f3a64f`, `dffd3514`, `a24676e2`, `59e93827`, the merge of main `eb73364c` (it changes nothing under `native/`), and then `8a2118f4`, `a2829c69` and `f34be329`. The last with code of the product is `8a2118f4`. The first ten were written with Claude Fable 5.2, the merge and what follows it with Claude Opus 5.6. The independent review was not made by the session that wrote them.

| Finding | What it is | What was done |
|---|---|---|
| F1, medium | While another program held one tenant's lock, the service's one writer thread waited up to 5 s for it in every round of upkeep and for every batch of that tenant, and the batches of all other tenants waited behind it | **Fixed** (`8a7d3617`). The service waits a quarter of a second for a batch or a HELLO, then answers "come back" and leaves the tenant alone for three quarters of a second; upkeep tries a lock once. `forge-evidence ingest` waits as before |
| F15, low | A tenant whose lock was held while the service started stayed blocked until the next start | **Fixed with F1** (`8a7d3617`). The tenant is left unopened, and its next batch, its next HELLO or the next round of upkeep opens it. Still open ([DC-EVD-031](../../planning/deferred-capabilities.md)): until then its bytes are not counted in the size of the vault, and the start still waits 5 s for each held lock |
| No test noticed the removal of a flush before a HELLO answer | A gap in the tests, not a fault of the code | **Three tests added** (`3232da85`) under the crash-matrix label, and a HELLO twin of the duplicate test (`8a7d3617`): what a HELLO calls held survives a loss of power; a first batch answered after a restart survives it; and the walk the reviewer asked for, which stops, restarts, answers a resend and then loses power at every changing operation. **Two more** (`a2829c69`) do the same where a log begins a new segment, with segments of 4,096 bytes |
| F2, medium | A bundle marked "redacted" carries its custody records and the manifest's own names in full | **Marked, not removed** (`ab48cb2c`, `50c8011f`). Export manifest 1.2 has `not_redacted` and `schema_minor`, both optional; the vault writes them into every manifest; `forge-evidence export` warns on standard error at every export and names the parts in its answer. For development with synthetic data only. Removing the names is required before any other use ([DC-EVD-028](../../planning/deferred-capabilities.md)) |
| F14, low, a decision | A case's scope can be narrowed, closed or revoked while a hold is in force | **Decided by the owner: it may, and the hold keeps protecting everything.** The code already did that. A test now shows it (`73f3a64f`): after each of the three changes and after a restart every batch is still held and cannot be disposed of |
| F13, low | A vault in the weaker flush mode still tells a collector `durable: true` | **Fixed in part** (`dffd3514`). `forge-ingestd` refuses such a vault unless it is started with `--serve-process-crash-only`. With that option the answer to the collector is unchanged ([DC-EVD-026](../../planning/deferred-capabilities.md)) |
| F11, low | A full vault looks like a passing outage to a collector | **A log line added** (`a24676e2`): the service's log says once that a tenant or the vault is full, and once that it is over. The answer to the collector is that of transport 1.0 and is unchanged |
| F9, low, against a claim | A manifest that names withheld batches does not pass the released 1.0 schema | **Document corrected**, and since 1.2 a manifest names its minor version and a reader refuses a later one than it knows ([DC-EVD-030](../../planning/deferred-capabilities.md)) |
| F5, low, against a claim | "A late call leaves one `release_refused` record" held for one of two cases | **Document and a comment corrected.** The third case, an answer that left and is recorded as failed, is open ([DC-EVD-020](../../planning/deferred-capabilities.md)) |
| F3, low | Registering a case reads every tenant's custody ledger | **Document corrected** ([DC-EVD-029](../../planning/deferred-capabilities.md)) |
| F7, low | A session could wait for ever for the answer to a batch whose job ended in an exception | **Fixed** (`8a2118f4`). The session gets an ERROR `internal_error` and ends, the collector sends the batch again, and the log says `job_failed`. The same for the answer to a HELLO was corrected on 2026-12-25 (section 17). Open ([DC-EVD-022](../../planning/deferred-capabilities.md)): what the state above the log does after such an exception is not tested |
| F4, F6, F8, F10, F12, note N3 | Low: the time limit is checked for reads only; a move into place is two steps on a real disk; quotas are counted by each process; the newest custody record can go as a torn end; the kill test cannot tell "no welcome" from "a welcome that names nothing"; two clocks in one call | **Not changed.** One register entry each: DC-EVD-019, DC-EVD-021, DC-EVD-023 to DC-EVD-025 and DC-EVD-027 |

**What a reader of bundles must know.** The released schemas of 1.0 and 1.1 are unchanged, their vectors keep their bytes, and the reader of this repository reads all three versions. Every bundle the vault writes from now on carries the two new members, so it needs a 1.2 reader: the released 1.0 and 1.1 schemas allow no other member and do not pass it.

**Run on the changed commit** `f34be329`, on the Mac of section 1, Debug build, on 2026-12-25, 00:07Z to 00:12Z, the kill test after it. A first run on `59e93827` in the afternoon of 2026-12-24 was cut off when the Mac was shut down because of heat. Its output was lost, so it does not count, and neither does the kill test that had begun with it. The commit that adds this section changes documents only.

| Check | Result |
|---|---|
| All native tests except the crash matrix (`ctest --preset dev -LE '^crash-matrix$' -j 2`) | **PASS**: 1,487 passed, 0 failed, 2 skipped by design (they need logs of the Linux lab) |
| Crash matrix (`ctest --preset dev -L '^crash-matrix$' -j 2`), now with the five tests of `AnswerAfterAStopTest` | **PASS**: 36 of 36 |
| Vectors of the export contract (`evidence_export_vectors --check`) | **PASS**: 69 files and 90 corpus files match |
| Contract tests (`vitest run --maxWorkers=1` in `packages/contracts`) and typecheck | **PASS**: 656 of 656; typecheck exit 0 |
| `clang-tidy` 18 on the changed sources; `clang-format` 18; portability script; gitleaks on every staged set | **PASS**. `clang-tidy` and `clang-format` are clean on the sources that `8a2118f4` and `a2829c69` change, and on those of the ten commits before the merge, where two points of style were changed first. The portability script passes on `f34be329`. gitleaks found nothing in any commit |
| Kill test, six seeds, script unchanged | **PASS**: run 7 of section 4A. All six seeds complete, none stopped: 48 vaults, 1,200 kills, no breach |
| Hosted jobs | **NOT RUN** at the time of writing. Since then: run 51699649039 on `5ce82d8e`, which is `f34be329` with this section and a merge of `main` at `c4b497fe` on top; `native/` and `scripts/` are unchanged: **20 of 20 jobs passed at the first attempt**, on 2026-12-25 from 01:11Z to 01:31Z |
| Benchmarks of section 10 | **NOT RUN** on this commit. The numbers of section 10 are those of `22a86fd8` |
| The reviewer's experiment with two tenants, a held lock and the real programs | **NOT RUN** again by the author. The fix is shown by tests in memory, at the level of the ingestor and of the service. The reviewer ran the experiment again (section 16) |
| Linux, sanitizers | **NOT RUN** locally; they run in the hosted jobs |

**The new tests, each with its fix taken out again.** Nineteen deliberate mistakes, one change each, were put into the code of the fixes, the named tests were run, and each mistake was undone; the difference of the worktree to its commit was the same before and after. All nineteen were noticed. A twentieth, which removed a small guard object from the correction of F7, was not: the guard turned out to be redundant, because an outbox that has ended waits for no answer. It was removed from the code, and everything was built and run again.

| Mistake | Noticed by |
|---|---|
| The brief wait for a lock is the usual wait again | Three ingestor tests and one service test on a held lock |
| A tenant whose lock is held at the start is blocked again | Two ingestor tests and one service test |
| Upkeep no longer opens an unopened tenant; a tenant opened later is not watched | `ATenantWhoseLockWasHeldAtTheStartIsOpenedByTheNextRoundOfUpkeep`, each time |
| The flush of the custody ledger, of the evidence ledger, or of a log's directory before a HELLO answer is removed (three mistakes) | The two probes of `AnswerAfterAStopTest` and the HELLO twin. The walk over every operation did **not** notice the first and the third: it adds breadth, it does not pin these flushes. The third was put in once more after the tests with small segments were written, and both of those notice it |
| The export answer names another member | `AnExportIsWrittenToANewDirectory` |
| The vault writes no `not_redacted`; the vault writes no `schema_minor` | The test reader of bundles, in 20 and 20 tests of export |
| The command no longer warns | `AnExportIsWrittenToANewDirectory` |
| The reader takes names out of order; the reader takes a later minor version | `WhatNoRedactionTouchedIsNamedInOrderOrNotAtAll` and `AMinorVersionIsOneThatThisReaderKnows`, and the generator's check of the refused vectors each time |
| A hold protects only what the newest scope names | `AHoldKeepsEverythingWhenItsCaseIsNarrowedClosedOrRevoked` and `ANarrowerScopeTakesNothingOutOfAHold` |
| The service serves a vault in the weaker mode without being told | `AVaultThatFlushesLessIsServedOnlyWhenToldTo` (first as a time-out of the test; the test was then changed so that it fails with a message, and the mistake was run again) |
| The session is not ended after an exception in a batch's job | `ASessionWhoseBatchEndedInAnExceptionEndsAndTheBatchComesAgain`, as a time-out: the session waits for ever, which was the fault |
| A refusal for want of room is not remembered; room is not noticed again; the log repeats the line at every round | `AFullVaultIsSaidInTheLogOnceAndAgainWhenItIsOver`, each time |

**Not covered by the fix of F1.** The registry's lock and the lock of the log of refusals without a tenant keep the usual wait of 5 seconds in the service. A batch that meets its tenant's lock held for more than a quarter of a second is now refused where it waited before, and comes again.

**Not done from the review.** The fixes of the low findings listed as "not changed" above; the end of the second verification pass at opening. The process that stays open is on a branch of its own and is not part of this pull request.

## 16. The reviewer's check of the corrections, and the merge (2026-12-25)

The session that made the independent review checked the corrections of section 15 before the merge. It wrote none of the vault and none of the corrections. The first review ran on Claude Fable 5.2; the owner had asked for a Fable model. This check ran on Claude Opus 5.6, which the owner set for it. The last of the corrections, from the merge of main `eb73364c` on, were written on the same model by another session. During the night of the check, the author's session opened the reviewer's private check list. Its general part had been written before the commit under review was pushed. The 15 new mistakes and the reviewer's own attack tests were chosen after the push, and the code of the vault has not changed since. The author's session reports that it changed nothing because of what it read.

**Its answer: ready to merge as a vault for development with synthetic data.** It was given first for `5ce82d8e`, and at 05:19Z for `56ee4384`, the commit that was merged. By the reviewer's rule an answer holds for one named commit only. It accepts nothing for Phase 2B and says nothing about production.

| What | Result |
|---|---|
| The corrections of F1, F15, F7, F11 and F13, the mark and the warning of F2, and the owner's decision on F14 | Confirmed. For F7 one case was left over: see the findings below |
| Its own build of `5ce82d8e` on a Mac, in a clone of its own | 515 of 515 tests of the vault passed |
| One seed of the kill test on that build | 200 kills, 8 vaults, no breach. The reviewer also recomputed run 7 of section 4A from its log and came to the same numbers |
| The experiment with two tenants, a held lock and the real programs | 60 batches of the other tenant took 3.46 s with the lock held and 3.97 s without. At `18409103` they had taken 18.2 s |
| 21 deliberate mistakes: 15 new, 6 repeated from the first review | 15 noticed, 6 not. All 6 repeated ones are noticed now, three of which no test had noticed before. The 6 not noticed are all new ones: the code is right today, but no test of this repository would have noticed the change |
| Hosted run 51699649039 on `5ce82d8e` | 20 of 20 jobs passed at the first attempt |

**`56ee4384` is `5ce82d8e` with main at `7f76992d` merged in.** The merge had conflicts in three documents and changed no code of the vault: `native/`, `scripts/`, `cmake/`, `.github/` and the root build files are the same objects in both. The reviewer built and ran nothing on this commit and relied on that. Hosted run 51724929523 on it passed 20 of 20 jobs. One of them, "Native Linux (gcc-13)", passed at its second attempt; its first was cancelled after 30 minutes while tools were still being installed, before anything was built.

**Findings of this check: nine, all low or notes.** None of them can lose, change or wrongly acknowledge evidence, and none had to be fixed before the merge. One says that the correction of F7 is not complete. The others are about one tenant that slows the others in rarer cases, what is recorded while a lock is held, one check in the reader of bundles, missing tests, the service's log, and wording. They are **open** at the commit that adds this section. What was done with each of them is in section 17.

**The merge.** Pull request #39 was merged on 2026-12-25 at 05:20:25Z as `3bc977a1`, whose tree is that of `56ee4384`. Hosted run 51731067690 on that merge passed 20 of 20 jobs at the first attempt.

**Not shown by this check.** A real loss of power and a real full disk were not tried, and the crash matrix did not run under ThreadSanitizer. The benchmarks of section 10 were not run again on the corrected code. Linux was tested by the hosted jobs only.

## 17. What followed from the reviewer's check (2026-12-25)

The check of section 16 left nine findings open, all low or notes. This section says what was done with each. The change was written with Claude Opus 5.6 by the author's session, after pull request #39 was merged. It is reviewed by the session that made the check, before it is merged. That session read `e0b92f91` on 2026-12-25 and asked for no change of code. It found that ADR-0040 and DC-EVD-032 said too little about which programs keep two of the vault's locks, and for how long; both are corrected. It also found that no test would notice a start that reads the log of refusals without its lock; that test is registered in DC-EVD-032 and not written.

| Finding | What it is | What was done |
|---|---|---|
| G1 | The correction of F7 was not complete. A session could still wait for ever for the answer to its HELLO when the writer's job for it ended in an exception | **Fixed.** Only the job holds the promise of an answer now, so the wait ends with the job. The session gets an error and ends, the service goes on, and the collector comes again. One new test ([DC-EVD-022](../../planning/deferred-capabilities.md)) |
| G2 | A program that opened the vault kept the lock of the log of refusals without a tenant until it had opened all tenants, and the service waited for that lock the usual 5 seconds | **Half fixed.** The lock is given back as soon as that log is read. One new test. Open: the service's own wait for this lock is not shorter. A refusal that cannot be written at once would need a bounded place to wait in, because the contract's summaries count something else ([DC-EVD-032](../../planning/deferred-capabilities.md)). It has to be settled before the vault process that stays open is merged |
| G3 | A large tenant that is opened after the start holds up the others while it is read | **Stated** in ADR-0040 and [DC-EVD-031](../../planning/deferred-capabilities.md). Not changed |
| G4 | No test of this repository noticed six of the reviewer's mistakes in the code that opens a tenant later and in the waits for locks | **Five tests added**; they notice all six (below) |
| G5 | The service's log does not say what a later opening repaired, nor which tenants were never opened | Registered ([DC-EVD-033](../../planning/deferred-capabilities.md)) |
| G6, G7 | ADR-0040 did not say that the waits of several held tenants add up, nor what a held lock costs the records of refusals and of signs of life | **Stated** in ADR-0040 |
| G8 | The reader of bundles accepts a manifest of version 1.2 that does not name what is not redacted | Registered ([DC-EVD-034](../../planning/deferred-capabilities.md)). The vault always writes both members |
| G9 | Records that spoke of the review as something to come | Corrected with pull request [#69](https://github.com/officialjwise/AgentForge/pull/69) |

**Run on the Mac of section 1**, Debug build, on 2026-12-25 from 09:45Z to 09:57Z. The run was made before the change was committed; the files under `native/` are those of the commits `58b112d0` and `8f0c755a`, compared by checksum. The merge of `main` at `ac540631` after them changes nothing under `native/`.

| Check | Result |
|---|---|
| All native tests except the crash matrix | **PASS**: 1,493 passed, 0 failed, 2 skipped by design (they need logs of the Linux lab) |
| Crash matrix, now with six tests of `AnswerAfterAStopTest` | **PASS**: 37 of 37 |
| `clang-tidy` 18 and `clang-format` 18 on the five changed sources; portability script | **PASS**, no finding. `clang-tidy` ran on `ingestor_test.cpp` in this run; the other four files had no finding in the call of 07:21Z and have not changed since |
| Nine deliberate mistakes, each taken out again | **All nine noticed**, by the tests named below. The checksum of the change was the same after each of them |
| Kill test, six seeds, on `e0b92f91` | **PASS**: no breach in 48 vaults and 1,200 kills, all six seeds complete, none stopped (run 8 in section 4A). A first start ended in the author's own check of the build, before any kill |
| Benchmarks of section 10, on `e0b92f91` | **RUN on battery** at 100 and 1,000 batches: storing about as fast as before, reading took about 1.6 to 1.8 times as long (section 10). **NOT RUN**: 10,000 batches on this commit, and the repeat on mains power |
| Hosted jobs, with Linux and the sanitizers | Run 51766847615 on `e0b92f91`: **20 of 20 jobs passed at the first attempt** |

**Two earlier calls of this run stopped, and both are named here.**

- The first, from 07:21Z to 07:31Z, ended with exit 8, which means that a check failed and the mistakes were not begun. The check was `clang-tidy`: a new test copied a string where it should have moved it. All tests had passed. The test was corrected; no product code and no rule was changed.
- The second, from 07:32Z to 07:34Z, ended with exit 7, which means that a deliberate mistake could not be taken out again. Six of the nine had been put in by then, and all six were noticed. The private tool looked for a text that stood in the file three times. The file was restored from Git, and the tool now keeps a copy of each file and compares checksums. The run in the table above began again with the first mistake.

| Deliberate mistake | Noticed by |
|---|---|
| A HELLO for a tenant that is not free is answered with "nothing held" instead of an error (reviewer) | `AHelloForATenantThatIsNotFreeIsAnErrorAndNeverNothingHeld` |
| A later opening that finds damage does not close the tenant (reviewer) | `DamageBehindALockThatWasHeldAtTheStartClosesTheTenantWhenItIsOpened` |
| A later opening skips recovery (reviewer) | `ATenantThatIsOpenedLaterIsRecoveredAndFlushedAsAtAStart`, in the crash matrix |
| The shortened wait stays in force afterwards (reviewer) | `AHelloForATenantThatIsNotFreeIsAnErrorAndNeverNothingHeld` |
| The last upkeep before a stop does not wait for a lock (reviewer; two places, one mistake each) | `TheLastUpkeepWaitsForATenantThatIsNotFree` |
| The check for silent streams waits for a lock again (reviewer) | `TheCheckForSilentStreamsDoesNotWaitForATenantThatIsNotFree` |
| The session keeps the promise of the answer to a HELLO beside the job (G1) | `ASessionWhoseHelloEndedInAnExceptionEndsAndTheCollectorComesAgain`, as a time-out: the session waits for ever, which was the fault |
| The lock of the log of refusals is kept while the tenants are opened (G2) | `AStartDoesNotKeepTheLogWithoutATenantWhileItOpensTheTenants` |

The tests were written with the mistakes known. The reviewer had written tests of its own for the first three; these were adapted, not copied.

## 18. The vault process that stays open (`forge-accessd`)

This section belongs to the pull request that adds `forge-accessd` ([ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 12.7). It is for development with made-up data. The code was written with Claude Opus 5.6 by the author's session, apart from its first draft. The review was made by another session, which wrote none of it. The owner ordered on 2026-12-25 that it is merged when that session says "ready" of the exact commit (recorded in coordination records not yet published).

All results are from the Mac of section 1 (M2, macOS 26.5.1), Debug build, with synthetic data. Every run of the checks below is listed, also the ones that failed or stopped. The commits named in this section are those of the working branch, which is not published. **What is in the pull request under `native/` and `packages/contracts` is byte for byte that of `9f0b8eda`**, so its results hold for the pull request. `e50c1688` is `ee0a6625` with four more tests: three came with `3c5ca474`, one with `e50c1688`. `b3156975` is `e50c1688` with one correction of the product, about time that runs out while the vault is opened (below), and three more tests. `35d42692` is that code together with the offline checker of pull request #90 as it was then (`4effb648`). `4b9e34a8` is `35d42692` with the corrected checker (`602c5c47`) and six more tests. `9f0b8eda` is `4b9e34a8` with one test corrected and two more, all in one test file. No other file of the product differs between the three. Results of an earlier commit are marked with that commit.

### The reviewer's ten conditions

| # | Condition | Shown by |
|---|---|---|
| 1 | What is read again is compared with the hash that was verified | `ALineThatIsNoLongerTheVerifiedOneIsFoundWhenItIsReadAgain`, `ALineThatWasNeverVerifiedIsNotTakenForAVerifiedOne`, `AForgedCustodyRecordInAnOlderFileIsNotServedEither`, `AForgedRecordInTheNewestCustodyFileStopsACallThatDoesNotReadIt`, `AForgedCustodyRecordIsNotServedThoughTheFileLooksUntouched`, `AChangedEntryOfABatchIsNotServedThoughTheFileLooksUntouched`, `AChangedEvidenceFileThatACallReadsStopsTheTenantUntilTheNextStart` |
| 2 | The process says what "intact" covers | ADR-0040, section 12.7; the state names the time of the last full verification (`AScheduledVerificationCountsFromWhenItBegan`) |
| 3 | A tenant that was closed because of a change stays closed until a restart | `AVerifiedEntryThatChangedStopsTheTenantUntilTheNextStart`, `DamageThatIsFoundAtTheStartStopsTheTenantUntilTheNextOne`, `AStoredObjectThatChangedBeforeTheStartStopsItsTenant`, `ACustodyLogThatCouldNotBeWrittenStopsTheTenantUntilTheNextStart`, `AForgedRegistryEntryEndsTheServiceForEveryTenant` |
| 4 | No long wait on the thread that serves | `AHeldLockIsAnsweredLongBeforeTheTimeLimit`, `AHeldRegistryLockBetweenTwoCallsHoldsUpNobody`, `TheHeldLockOfATenantThatIsTriedAgainHoldsUpNobody`, `TheNoteOfACallerTurnedAwayHoldsUpNobody` |
| 5 | The daily verification runs in slices, and reads everything again | Seven tests `AScheduledVerification…`, `EveryPartOfALargeSegmentIsReadAgain` |
| 6 | The socket is local and private, the caller's user is checked, sizes are bounded, and no caller can end the service | `LocalSocketTest`, `AnotherLocalUserIsTurnedAwayBeforeItsRequestCounts`, `ARequestThatIsTooLongIsRefusedByItsHeader`, `CallersThatLeaveBeforeTheyAreTakenDoNotEndTheService`, `TheSocketMustNotLieInTheVault` |
| 7 | The access contract does not change | No file of `packages/contracts` differs; `TheServiceAnswersAsTheCommandForOneCallDoes` |
| 8 | The time in the queue counts | `TheTimeARequestWaitedForItsTurnCounts`, `WhoWaitsBehindOthersIsAnsweredWithinItsOwnTime`, `WhatIsSentIsAReleaseOnlyWhenItHoldsAnAnswer` |
| 9 | The order of the custody records stays | `AStoppedReadIsOnRecordWheneverAByteOfItLeft`, `AReleaseIsNeverRecordedAsCompletedAfterTheTimeLimit`, `AnOutcomeThatWasStatedFirstIsTheOnlyOne`, `ACallerWhoLeftBeforeItsAnswerIsOnRecordAsAFailedRelease`, `AChangeJustBeforeTheReleaseIsFoundAndNothingLeaves`, `AnAnswerThatIsReadyTooLateIsWithheldAndTheRecordSaysSo`, `AnAttemptWhoseOutcomeMetAHeldLockIsClosedLaterAsNotKnown` |
| 10 | A kill test with reads under way, and a test that changes an old entry | `tests/kill/kill_reads.py` (below); the tests of condition 1 |

**Stops, restarts and loss of power.** A read, the upkeep and the three statements are each stopped at every file operation, and what was not flushed is forgotten (`AStoppedReadIsOnRecordWheneverAByteOfItLeft`, `AStoppedUpkeepLeavesOneOutcomeForTheAttempt`, `AStoppedRegistrationThroughTheServiceIsThereOrNot` and two more). The loss of power in these tests is **simulated**. A real loss of power is **not demonstrated**.

### What was found on the way

These faults existed only on the branch of this pull request. No merged version had them. The last one was also in the first public version of this pull request (`a917d155`).

| Found by | Fault | What was done |
|---|---|---|
| The first build after several commits that were written without a compiler | The process ended itself after a finding in the registry's log. And the client hid the refusal of a request that was too long | Corrected; a test for each |
| The first run of the queue test | A call that ran over its time limit got no answer at all, because the service sent nothing after the limit. That broke the owner's rule that a caller always gets a clear refusal and never an empty answer | Only the document of a release is held to the limit now. A refusal, which releases nothing, may leave up to one second later |
| The independent review of 2026-12-26 | On macOS, a caller that connected and left before it was taken ended the service. Nothing was served until a person started it again; no evidence was in danger | Such a connection is dropped and the next caller is taken |
| The same review | Three waits for a lock between two calls could last 5 seconds and hold up every caller: the registry's lock, the lock of a tenant that is tried again, the lock of the log in which a caller that was turned away is noted | A quarter of a second at most, as for a call |
| The same review | A caller whom the system did not name was noted as user 0, the administrator. And a registry lock held at the start closed the service until a restart | Noted as not known. The start is put off and begins again |
| The same review, second reading | When the log of refusals without a tenant could not take a refusal (a request that nobody signed, one that was sent twice, one for an unknown tenant), nothing said that the record was missing | The service's own output says so (`refusal_not_recorded`). The command `forge-evidence access` still does not |
| A test run on a slowed machine | The note of a caller that was turned away was dropped without a word when the service was stopped first, or when the queue was full. The callers had their refusals and nothing was released | The notes that wait are written before the process ends. A note without a place is said to be missing in the service's own output (`NoNoteOfACallerTurnedAwayIsLostInSilence`) |
| The first run of the crash matrix on this code | The time limit of `forge-evidence access` also covers the opening of the vault. When the time ran out at one of four files, the caller was told something else: that VAULT_FORMAT, the keystore or a kept end is wrong, or that the anchor failed. The call was refused either way, nothing was released and nothing in the vault was changed by it, but the reason was false | Each of the four places now passes on that the time ran out. What a read did find keeps its name. Tests: `WhereverTheTimeOfAnOpeningRunsOutTheCallerHearsThatItDid`, `TimeThatRanOutIsNeverTakenForADamagedFile`, `DamageThatWasFoundIsNeverCalledTimeThatRanOut` |

**The four failing Linux jobs of `a917d155`: cause and proof.** Linux was not the cause. The same eight tests fail on the Mac with the same code, and every job shows the same 16 failed checks, at the same line, with the same two messages: `vault_format_invalid: VAULT_FORMAT` and `keystore_invalid: keystore.json is unreadable`. The test ends the time of a call at every look at the disk and asks that the reason given is the time. The product gave another reason at four files (last row of the table above). On `a917d155` each of its eight parts stopped after two failures, so it showed only two of the four. It now reports every one, and what it asks has not changed. The product was corrected; no test was weakened, skipped or only run again.

| The eight tests | Before: `a917d155`, code of `e50c1688` | After: code of `b3156975`, in the pull request at `58ee8ff7` |
|---|---|---|
| The Mac | **FAIL**: 8 of 8 | **PASS**: 8 of 8 passed |
| Linux, gcc-13 | **FAIL**: 8 of 8 | **PASS**: 8 of 8 passed |
| Linux, clang-18 | **FAIL**: 8 of 8 | **PASS**: 8 of 8 passed |
| eBPF compile job | **FAIL**: 8 of 8 | **PASS**: 8 of 8 passed |
| Crash matrix under AddressSanitizer | **FAIL**: 8 of 8 | **PASS**: 8 of 8 passed |

Some steps still say something else, or nothing, when a read fails. No program limits the time of their reads today, or the call is refused either way. Whoever adds such a limit has to look at each:

- `TenantStore::write_checkpoint()`, when it reads the newest anchor, and `ObjectStore::confirm_existing()` give the failed read a name of their own.
- `TenantStore::refresh()` notes time that ran out as trouble of the log of refusals, and goes on.
- `without_custody()` in `access.cpp` answers `custody_unavailable`.
- `record_without_tenant()` in `access_door.cpp` only says that nothing was recorded.

**Four gaps in the tests.** The reviewer planted 16 mistakes of its own in `ee0a6625`. Four of them no test of this repository noticed. The product was not at fault, and it passes the tests that were added for them:

| Mistake in the code | Now noticed by |
|---|---|
| The verdict of the full verification at the start is ignored, so a tenant with a changed stored object is served | `AStoredObjectThatChangedBeforeTheStartStopsItsTenant` |
| A custody log that could not be written is no reason to close the tenant until the next start | `ACustodyLogThatCouldNotBeWrittenStopsTheTenantUntilTheNextStart` |
| Recovery does not run a second time when another writer left half a line right after the first | `AnEndThatAnotherWriterLeftAfterTheRecoveryIsRepairedAtTheSameStart` |
| A failed write to the caller's socket counts as success, so a caller who had left is on record as served | `ACallerWhoLeftBeforeItsAnswerIsOnRecordAsAFailedRelease` |

The author planted the same four mistakes with the new tests in place. Each time the test named here failed, and no other test of the service.

**Four more gaps.** The first run of the author's own planted mistakes, on `35d42692`, found four of 42 that no test noticed. Nobody had planted them before. The product was right in each place and did not change; the tests were missing, and one mistake was planted wrongly:

| Mistake in the code | Why no test noticed it | Now noticed by |
|---|---|---|
| A line that is read again is not compared with its verified hash | The planted text was wrong: the next line of the code put the comparison back. It now removes the comparison | `ALineThatIsNoLongerTheVerifiedOneIsFoundWhenItIsReadAgain`, `AChangedEntryOfABatchIsNotServedThoughTheFileLooksUntouched`; and see the next paragraph |
| A line of a segment that was never verified counts as a verified one (the old text of the mistake above, kept as one of its own) | No test read such a line | `ALineThatWasNeverVerifiedIsNotTakenForAVerifiedOne` |
| The state gives the end of the daily verification as its time, not the beginning | No time passed in the test while the verification ran | `AScheduledVerificationCountsFromWhenItBegan` |
| The daily verification does not read the logs again | The test forged a custody record. That was still found, by the look after the verification had written its own record, so after it was on record that all is well. A forged ledger entry or refusal was not looked for | `AScheduledVerificationFindsAForgedLedgerEntryThatNothingElseReads`, `AScheduledVerificationFindsAForgedRefusalThatNothingElseReads`; `AScheduledVerificationFindsAForgedRecordThatNoCallRead` now asks that nothing was on record first |
| The length of a request is not bounded | A request that is too long was refused all the same, but only after all of it had been read | `ARequestThatIsTooLongIsRefusedByItsHeader` |

The search for more of the same kind found one more gap before anybody planted it: in every test a segment of a log was smaller than the part of 1 MiB that is read at a time, so no test showed that a change behind the first part is found. `EveryPartOfALargeSegmentIsReadAgain` shows it, and two mistakes were added for it.

**A test that passed for the wrong reason.** The next run, on `4b9e34a8`, noticed all 45 mistakes, but it ended with exit 1: of the three tests that have to notice the first mistake of the table, one did not, `AForgedCustodyRecordIsNotServedThoughTheFileLooksUntouched`. It asked for the history of a case. That answer holds only records that name the case, and the forged record, an acquisition, names none. So the call never read it. The call was refused by another check, the look at the files: every call adds its outcome to the newest custody file, so the next look reads that file again. Behind this was a real gap. A custody file that is full does not change any more, and no look reads it again; between two full verifications only the comparison with the verified hash protects a call there, and no test of the service showed it. The product has that comparison and did not change. Now:

| What is forged | What has to find it | Test |
|---|---|---|
| A record that the call reads, and no look can see the change | The read itself: one refusal is on record and no attempt | `AForgedCustodyRecordIsNotServedThoughTheFileLooksUntouched`, corrected |
| The same in a custody file that is full | The read itself, as above | `AForgedCustodyRecordInAnOlderFileIsNotServedEither` |
| A record in the newest custody file that the call does not read | The look at the files: nothing is begun | `AForgedRecordInTheNewestCustodyFileStopsACallThatDoesNotReadIt` |

Two mistakes were added: the look leaves the custody files out, and that together with the first mistake. With the look alone gone, the first two tests must still pass, and the run checks that.

On `9f0b8eda` all 47 mistakes are noticed, the first one by all four tests that have to notice it (below).

### What ran

| Check | Commit | Result |
|---|---|---|
| First build and run of the vault's tests | `ccc8939b`, with one include repaired | **FAIL**: 506 of 516 passed. The ten failures are repaired in `43b3135e` |
| All native tests except the crash matrix | `d2dcd674` | **FAIL**: 1,606 passed, 1 failed (the queue test above), 2 skipped by design |
| The same | `8ef90d9d` | **PASS**: 1,608 passed, 0 failed, 2 skipped by design (they need logs of the Linux lab) |
| The same | `acbc032c` | **FAIL**: 1,618 passed, 2 failed, 2 skipped by design. The two were new tests whose helper never stepped in; the product was not at fault. Corrected in `2ebc180b` |
| The same | `2ebc180b` | **NOT COUNTED**: 1,603 passed, 17 failed, 2 skipped by design. The Mac slept during the run, which gave 16 timeouts. One failure was real: a dropped note (above), corrected in `1e7c1a20` |
| The same | `81a8eee6` | **PASS**: 1,621 passed, 0 failed, 2 skipped by design |
| The same | `65e45b0e` | **PASS**: 1,621 passed, 0 failed, 2 skipped by design |
| The same | `ee0a6625` | **PASS**: 1,621 passed, 0 failed, 2 skipped by design |
| The test program of the service, with the first three new tests | `3c5ca474` | **PASS**: 90 of 90 |
| The same, with all four | `e50c1688` | **PASS**: 91 of 91 |
| All native tests except the crash matrix | `e50c1688` | **PASS**: 1,625 passed, 0 failed, 2 skipped by design |
| The same | `35d42692` | **PASS**: 1,749 passed, 0 failed, 2 skipped by design. 78 of them belong to the offline checker of #90 as it was before its correction, and do not count for it |
| The same | `4b9e34a8` | **PASS**: 1,759 passed, 0 failed, 2 skipped by design |
| The same | `9f0b8eda` | **PASS**: 1,761 passed, 0 failed, 2 skipped by design |
| Tests around the correction, the three new ones among them: 51 of the library and all 35 of the command | `b3156975` | **PASS**: 86 of 86 |
| The reviewer's own build: a selection of the tests, 10 tests of its own, and its 16 mistakes, first try | `ee0a6625` | **STOPPED** after the tests, not counted: 174 of 175 passed. A test of the reviewer had not put a changed file back |
| The same, repeated | `ee0a6625` | Tests **PASS**: 175 of 175 (165 of this repository, 10 of the reviewer). Mistakes **FAIL**: four of the 16 were noticed by no test of this repository (above) |
| The reviewer's own build: a selection of the tests, 13 tests of its own, and its 16 mistakes | `3c5ca474` | **PASS**: 182 of 182 (169 of this repository, 13 of the reviewer), and all 16 mistakes noticed. One of them only a test of the reviewer noticed; the test for it is in `e50c1688` |
| `kill_reads.py`, self-test | `8ef90d9d` | **PASS**: it ends with exit 1, as it has to |
| `kill_reads.py`, short seed 901 | `8ef90d9d` | **STOPPED** in its first vault, not counted (below) |
| `kill_reads.py`, self-test (the custody ledger cut back) | `81a8eee6` | **PASS**: it ends with exit 1, for the planned reason |
| `kill_reads.py`, short seed 901 | `81a8eee6` | **STOPPED**, not counted (below) |
| `kill_reads.py`, both self-tests | `65e45b0e` | **FAIL**: a function of the script was missing. One ended for the wrong reason, the other did not end by itself (below). Seed 901 was not run |
| `kill_reads.py`, both self-tests | `a09bab07` | **PASS**: each ends with exit 1, for the planned reason |
| `kill_reads.py`, short seed 901 | `a09bab07` | **PASS**: 10 kills, 76 requests, 121 batches stored meanwhile. A completed release without a status did not occur in it |
| `kill_reads.py`, both self-tests and short seed 901 | `ee0a6625` | **PASS**: the self-tests as before; the seed is complete, with 10 kills, 76 requests and 117 batches stored meanwhile. A completed release without a status did not occur in it either |
| `kill_reads.py`, both self-tests and short seed 901 | `35d42692` | **PASS**: the self-tests as before; the seed is complete |
| The same | `4b9e34a8` | **PASS**: the self-tests as before; the seed is complete, with 10 kills, 68 requests and 119 batches stored meanwhile. A completed release without a status did not occur in it. The commit after it changes one test file, which this script does not use |
| `kill_reads.py`, six full seeds | `9f0b8eda` | **PASS**: six complete seeds, 600 kills in 24 vaults, 3,374 requests, 3,385 batches stored meanwhile, no breach and no stop |
| Crash matrix, its first run on this code | `e50c1688` | **FAIL**: 37 of 45 passed. The eight are the eight parts of one test, `AStoppedRecoveryAtTheTimeLimitOfACallIsContinued`. The cause is the last fault above |
| The same, with a first correction of three of the four places | `e50c1688` with changes that were not committed | **FAIL**: 38 of 45 passed. The fourth place, the anchor, was found by this run |
| The same, with all four | `b3156975` | **PASS**: 45 of 45. It ran just before the commit, on the same content |
| The same | `35d42692` | **PASS**: 45 of 45 |
| The same | `4b9e34a8` | **PASS**: 45 of 45 |
| The same | `9f0b8eda` | **PASS**: 45 of 45 |
| Deliberate mistakes of the author | `e50c1688` | **NOT RUN**: the script did not start, because of a leftover of an earlier trial |
| Deliberate mistakes of the author in the correction, each taken out again: one for each of the four places, and one that calls real damage time that ran out | `b3156975` | **PASS**: all five noticed |
| All 42 of the author, the first run in which they were planted | `35d42692` | **FAIL**: 38 noticed, four noticed by no test (above) |
| All 45, with the corrected one, three more and the six new tests | `4b9e34a8` | **FAIL**: each was noticed by a test, but the first mistake of the table above by only two of the three tests that have to notice it |
| All 47, with two more, the corrected test and the two new ones | `9f0b8eda` | **PASS**: 47 of 47 noticed, the first mistake of the table above by all four of its tests |
| The reviewer's own check of this code | `9f0b8eda` | **PASS**: 224 of 224 tests, 17 of them the reviewer's own, which also pass with Guard Malloc; 32 of 32 planted mistakes noticed, one of them by a crash of the test program and 31 by failed tests. An earlier attempt of the same check stopped at a fault in one of the reviewer's own tests and does not count |
| `clang-tidy` 18, two files at a time | `81a8eee6` | **STOPPED** after 9 of 36 files, because the Mac ran short of memory. The findings in these files are corrected in `9cbb7eb5` |
| `clang-tidy` 18, the 36 changed source files, one at a time | `a09bab07` | **FAIL**: 7 findings in 4 files, about style and the length of a function. The other 32 files have none. Corrected in `ee0a6625` |
| `clang-tidy` 18, the 4 corrected files | `ee0a6625` | **PASS**: no finding. The other 32 files and all headers are those of `a09bab07` |
| `clang-tidy` 18, the two test files with the four new tests | `3c5ca474`, `e50c1688` | **PASS**: no finding |
| `clang-tidy` 18, the ten source files of the correction | `b3156975` | **PASS**: no finding. The other 32 changed files are as they were when they were checked above |
| `clang-tidy` 18, the four test files with the six new tests | `4b9e34a8` | **PASS**: no finding |
| `clang-tidy` 18, the test file with the corrected test and the two new ones | `9f0b8eda` | **PASS**: no finding |
| `clang-format` 18; native portability script | `ee0a6625`, `e50c1688`, `b3156975`, `4b9e34a8`, `9f0b8eda` | **PASS** |
| Hosted jobs with Linux, AddressSanitizer and ThreadSanitizer. The two sanitizers do not work on this Mac (REC-0B-08), so only these jobs show them | `a917d155` of the pull request, with the code of `e50c1688` | **FAIL**: run 52178393508. Four jobs failed, each on the same eight tests as the crash matrix above and on no other: Linux with gcc-13 and with clang-18 (8 of 1,684), the eBPF compile job (8 of 1,694), and the crash matrix under AddressSanitizer (8 of 45). Sixteen jobs passed, among them the other tests under AddressSanitizer and under ThreadSanitizer. The native fuzz job was **CANCELLED** at its limit of 30 minutes, which is not a pass: all its tests had passed and five of its six fuzz programs had finished without a finding. The sixth, `spool_segment`, was stopped after 25 seconds, so it is not measured on this commit |
| The same | `58ee8ff7` of the pull request, with the code of `b3156975` | **PASS**: run 52190029074, all 21 jobs. Linux with gcc-13 and with clang-18: 1,685 passed, 0 failed, 2 skipped by design, on each. The eBPF compile job: 1,695 passed, 0 failed, 2 skipped. The crash matrix under AddressSanitizer: 45 of 45. The native fuzz job took 18 minutes and 39 seconds, with three of its six programs at a time and 60 seconds for each; all six ended without a finding |
| The same | `d87e4cdf` and `c229f4ec` of the pull request, both with the code of `9f0b8eda`. `c229f4ec` only gives four jobs 45 minutes instead of 30 | **PASS**: runs 52210418026 and 52216604422, all 21 jobs in each, with the same counts. Linux with gcc-13 and with clang-18: 1,818 passed, 0 failed, 2 skipped by design, on each. The eBPF compile job: 1,828 passed, 0 failed, 2 skipped. The tests under AddressSanitizer: 1,771 passed, 0 failed, 2 skipped. Under ThreadSanitizer: 1,769 passed, 0 failed, 2 skipped. The crash matrix under AddressSanitizer: 45 of 45. All six native fuzz programs ended without a finding |

### The kill test with reads under way

`native/forge-forensics/tests/kill/kill_reads.py` runs the real `forge-ingestd` and the real `forge-accessd` on one vault, kills `forge-accessd` with SIGKILL at random points while readers ask and batches arrive, and sometimes kills a reader first. The nine checks are described at the top of the script. **It shows what survives the kill of a process, not a loss of power.**

**The rule was changed once after a result.** Seed 901, on `8ef90d9d`, stopped in its first vault, because the program that stores batches ended with an error. The cause, concluded from the times, the code and the ledger, was the script: `forge-accessd` held the tenant's lock for 0.26 seconds while it verified at its start, `forge-ingestd` waits a quarter of a second and then tells a collector to come back, and the script took that answer for a breach. The report of the storing client was not kept, so this is a conclusion and not an observation. The script now sends the same batch again, as a collector does (`620f3947`). It also checks that nothing of a refused batch is held, that the batch is taken within a minute, and that the service's own log gives a held lock as the only reason (`51dfb2ff`). The reviewer read the new rule and found that it cannot hide a loss. The stopped run is not counted.

**The rule was changed a second time after a result.** Seed 901, on `81a8eee6`, stopped because a release was on record as completed and the reader had nothing. The cause, concluded from the code and the records, with which the reviewer agrees: the kill came after the record `release_completed` and before the last byte, the status. `forge-accessd call` passes a document on only when the status came, so it printed nothing. The whole document had left the service, and nothing in the vault was wrong. The script could not see this, because it only saw what the program printed. Since `9cbb7eb5` and `65e45b0e` two of every three readers speak to the socket themselves and keep every byte. For them the rule is stricter than before: a completed release means that every byte of the document arrived. Only a missing status is accepted, and only when the service was killed while that request was open. The six runs count only when both cases were met in them at least once: an answer that arrived in part, and a completed release without a status.

**A mistake in the script itself.** On `65e45b0e` both self-tests failed, because a function that only the path after a failed check needs had been lost when the script was rearranged. A failed check would have stopped the run without giving the reason. Corrected in `a09bab07`, which changes no rule: the reason is now written before anything else happens. No run of the script from before that commit is counted.

Two limits of the script:

- An answer that did not arrive whole counts as served when it announced more than 4,096 bytes. No refusal is that long and no list of evidence that short, and every whole answer is held against this.
- The two self-tests plant one fault each, for the first and the third check. For the other seven there is no planted fault.

**The six full seeds passed on `9f0b8eda`.** Every seed is complete, and both cases that have to occur did: an answer that arrived in part (105 times) and a completed release without a status (8 times).

| Seed | Kills | Requests | Answers that arrived whole | in part | Completed without a status | Batches stored meanwhile | Batches turned away and sent again | Longest time until a batch was taken |
|---|---|---|---|---|---|---|---|---|
| 20261223 | 100 | 560 | 234 | 13 | 2 | 600 | 3 | 8.59 s |
| 1701 | 100 | 572 | 227 | 15 | 1 | 560 | 5 | 7.155 s |
| 424242 | 100 | 571 | 208 | 16 | 0 | 557 | 7 | 6.022 s |
| 7 | 100 | 554 | 217 | 19 | 1 | 554 | 7 | 6.369 s |
| 31337 | 100 | 579 | 215 | 20 | 3 | 556 | 8 | 4.849 s |
| 99 | 100 | 538 | 211 | 22 | 1 | 558 | 7 | 6.048 s |

### How fast it is

**NOT MEASURED.** The owner's target is that a whole request takes under 2 seconds at 10,000 batches. No time is claimed until it is measured on this code at 100, 1,000 and 10,000 batches. Section 10 has the times of the command, which opens the vault for each request.

### Not run, and not covered

- The times.
- A real loss of power.
- More than one machine; Linux only in the hosted jobs.
- A vault process under a user of its own. The process and its caller run as the same user.
- What ADR-0040 lists in section 12.7 under "What is not covered" and "Limits of this version".
- Refusals that leave no record in the vault: [DC-EVD-018](../../planning/deferred-capabilities.md) and [DC-EVD-032](../../planning/deferred-capabilities.md).

## 19. Confirming the sources of a case

This section belongs to the pull request that adds `case_scope.confirm_sources` ([ADR-0057](../../adr/ADR-0057-confirming-the-sources-of-a-case.md), access contract 1.1). It is for development with made-up data. The code was written with Claude Opus 5.6 by the author's session. Another session reviews it before the merge.

| What has to hold | Shown by |
|---|---|
| True for a source of this organization, false for any other name, for exactly the sources of the newest scope version | `TheVaultSaysWhichSourcesOfTheCaseBelongToTheTenant` |
| A source of another organization is answered like one that nobody has, in the answer and in the records | `ASourceOfAnotherTenantIsAnsweredLikeOneThatNobodyHas` |
| Two organizations can have a source of the same name | `TwoTenantsCanHaveASourceOfTheSameName` |
| Suspended, replaced and revoked enrollments count, also after a restart with a simulated loss of power | `ASourceThatWasEnrolledOnceStaysWithTheTenant`, `ASourceStaysWithTheTenantThatEnrolledIt` |
| A refused enrollment and a service add no source | `AnEnrollmentThatIsRefusedAddsNoSource`, `AServiceBringsNoSource` |
| Another version, an unknown version, another purpose, an unknown case and a revoked scope are refused and recorded | `TheSourcesAreConfirmedForTheRegisteredScopeAlone` |
| Another digest for the registered version stops the case | `AQuestionWithAnotherDigestStopsTheCase` |
| The open vault process sees an enrollment made by another process at the next call, and after a restart | `TheSourcesOfACaseAreConfirmedAndANewEnrollmentCountsAtTheNextCall` |
| Without a case neither the vault's own tool nor a service gets an answer | `NobodyIsToldAboutSourcesWithoutACase`, `AServiceAsksAboutTheSourcesOfACaseOnly` |
| The question has no parameters: a member in its query is refused | `TheQuestionAboutTheSourcesOfACaseHasNoParameters` |

### What ran

On the Mac of section 1, Debug build, synthetic data. Since `9df7649a` one comment has changed in the product under `native/`, and nothing else.

| Check | Commit | Result |
|---|---|---|
| All native tests except the crash matrix | `45f68657` | **PASS**: 1,774 passed, 0 failed, 2 skipped by design (they need logs of the Linux lab). Thirteen tests are new |
| Crash matrix | `45f68657` | **PASS**: 45 of 45 |
| Kill test with reads: both self-tests and seed 901 | `45f68657` | **PASS**: both self-tests found the fault that was put in, each for its own reason, and seed 901 completed without a finding. It shows survival of killed processes, not of a loss of power |
| Two short trials with a throwaway vault | `45f68657` | **PASS**: 18 of 18 checks of damage and repair; a short run of the open process with 5 batches ended as expected |
| Ten deliberate mistakes, each taken out again | `2143d643` | **All ten noticed** (below). The closing run without a mistake passed 37 of 37 tests |
| `clang-tidy` 18 on the nine changed sources, and again on the two that changed afterwards | `34966253`, `2143d643`, `45f68657` | **PASS** in the end: nine of nine without a finding on `34966253`; two findings of style on `2143d643`; none on `45f68657` |
| `clang-format` 18 and the portability script | `34966253` | **PASS** |
| Contract tests (TypeScript) | `9df7649a` | **PASS**: 793 of 793 |
| Hosted jobs, with Linux and the sanitizers | `9df7649a` | 21 of 21 jobs passed |

The branch then took in `main` at `3132ac8f`. That merge changes nothing in the code or the tests of the vault. It brings the provenance graph and the timeline, which are built together with this change for the first time there. The hosted jobs of the pull request check that; the local runs above were made before it.

**Three runs did not pass, and all are named here.** None found a fault of the product.

- On `34966253`, on 2026-12-28 from 23:47Z to 23:55Z. A new test expected no custody record for a refused question without a case, but the vault writes one. No text said where such a refusal goes. [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 12.5, says it now, and the test asks for the record. In the same run one of the ten mistakes was not noticed, because the private script had not rebuilt the tool whose check notices it. The script does that now, and a direct test was added.
- On `2143d643`, on 2026-12-29 from 00:22Z to 00:26Z. `clang-tidy` found two faults of style in one new test. They are corrected in `45f68657`.
- On `45f68657`, on 2026-12-29 from 00:37Z to 00:45Z. The kill test did not start, because a helper script was missing in the private folder. Everything else in that run passed and is in the table. The kill test then ran by itself on the same commit, from 00:46Z to 00:47Z.

| Deliberate mistake | Noticed by |
|---|---|
| Only the sources of the newest enrollment count | `ASourceThatWasEnrolledOnceStaysWithTheTenant`, `ASourceStaysWithTheTenantThatEnrolledIt` |
| A source of any tenant counts | `ASourceOfAnotherTenantIsAnsweredLikeOneThatNobodyHas`, `ASourceStaysWithTheTenantThatEnrolledIt` |
| The scope of the question is not compared with the registered one | `TheSourcesAreConfirmedForTheRegisteredScopeAlone`, `AQuestionWithAnotherDigestStopsTheCase` |
| The sources are remembered before the enrollment is checked | `AnEnrollmentThatIsRefusedAddsNoSource` |
| A service may be enrolled with sources, and they count | `AServiceBringsNoSource` |
| A question without a case is not refused first | `NobodyIsToldAboutSourcesWithoutACase` |
| A vault that serves reads only refuses the question | `TheVaultSaysWhichSourcesOfTheCaseBelongToTheTenant`, `TheSourcesOfACaseAreConfirmedAndANewEnrollmentCountsAtTheNextCall` |
| A member in the empty query is overlooked | `TheQuestionAboutTheSourcesOfACaseHasNoParameters`, and the check of the signed vectors |
| A source without an enrollment is left out of the answer | `TheVaultSaysWhichSourcesOfTheCaseBelongToTheTenant`, `ASourceOfAnotherTenantIsAnsweredLikeOneThatNobodyHas` |
| The sources of a revoked collector are forgotten | `ASourceThatWasEnrolledOnceStaysWithTheTenant`, `ASourceStaysWithTheTenantThatEnrolledIt`, `TheSourcesOfACaseAreConfirmedAndANewEnrollmentCountsAtTheNextCall` |

The tests were written with the mistakes known.

### Not run, and not covered

- The operation with the control plane and a real vault process. That is part of the next change.
- Benchmarks on this code. The set of sources is held in memory and grows with every source that was ever enrolled.
- A real loss of power.
- A registry log that was replaced by an older copy. No test does that here. The contract tells the caller to treat a true that became false as an alarm.
