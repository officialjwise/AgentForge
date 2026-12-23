# Phase 2B evidence: the development evidence vault

What was run for Phase 2B, where, and with which result. Last updated 2026-12-23.

**The vault is implemented for development. The phase is not complete and not accepted.** Everything in sections 2 to 9 ran on one Mac, with synthetic data and test keys. **Nothing of the vault has run on Linux, on x86-64 or under a sanitizer yet.** Nothing here shows what a real loss of power does to a real disk.

The wire protocol is unchanged: transport 1.0, with the same messages, fields and limits as before. The design is [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), adopted for development only; its section 15 lists where the code does not follow it yet. How to use the vault is in the [module's README](../../../native/forge-forensics/README.md). The contracts and pure rules came first and have [a record of their own](foundation.md), with their hosted runs, fuzzing and deliberate mistakes.

## 1. Environment

MacBook Pro M2, 8 GiB, macOS 26.5.1, `arm64`, internal APFS volume. Apple clang 17 for the build; Clang 18 for `clang-format`, `clang-tidy` and libFuzzer. The Mac was shared with other work, so times are not those of an idle machine.

AddressSanitizer and ThreadSanitizer do not work on this Mac (REC-0B-08). The CI workflow of this branch has jobs for Linux, GCC 13, both sanitizers, the crash matrix and the fuzz harness of the vault. They run with the pull request.

## 2. Results

Tested commit: `e343411a9e26b1b74850efd339561ccd5aca57b9`. Debug build, `dev` preset.

| Check | Result |
|---|---|
| Vault library, without the crash matrix (`forge_forensics_tests`) | 337 passed, 0 failed |
| Crash matrix (label `crash-matrix`) | 31 passed, 0 failed |
| Command line (`forge_evidence_tool_tests`) | 27 passed, 0 failed |
| Ingestion service in memory (`forge_ingestion_tests`) | 39 passed, 0 failed |
| Ingestion service over TLS on the loopback address (`forge_ingestion_loopback_tests`) | 12 passed, 0 failed |
| Shared tooling (`forge_forensics_tooling_tests`) | 6 passed, 0 failed |
| All native tests of the repository, without the crash matrix (`ctest`), on `34a66e6a`, which adds only the merge of `main` | 1,447 passed, 2 skipped by design, 0 failed (1,449) |
| Golden vectors of the access interface, the logs and the export bundle | PASS: the generators reproduce the committed files |
| `clang-tidy` 18 on the sources of the component | PASS, no finding. In several passes: each source file was read after its last change, not all of them at this commit |
| `clang-format` 18; native portability script | PASS |
| Seeds of the fuzz harness: written again and compared; replayed | PASS: 13 seeds, no difference |
| libFuzzer with UBSan on the batch readers, 120 s | PASS: section 11 |
| Linux, x86-64, GCC 13, AddressSanitizer, ThreadSanitizer | NOT RUN |

**The programs together**, on the same commit, with real files and processes: a vault was made; five signed batches were ingested; the same batch again was a duplicate; a batch under a wrong collector was refused; `forge-ingestd` took five unsigned batches over TLS and ended cleanly on SIGTERM; the ledgers verified; a case was listed, read and followed; a request for the other tenant was refused; a hold stopped a disposition; a redacted and a full bundle were written. Every command ended with the exit status it should have. On copies of the vault, a changed, a removed and a moved custody entry were each found.

**`kill -9` of the real service**, on the vault of that run: `forge-ingestd` was ended with SIGKILL five times while a client sent batches over TLS. The client had counted 104 answers. After the next start the ledgers verified and held the 10 batches from before and 105 new ones: every answered batch, and one that was stored and not answered yet.

## 3. Acceptance criteria of prompt 02b, section 18

"Local" means: passed on this Mac, not yet elsewhere.

| Criterion | State |
|---|---|
| 1. Codec extraction with unchanged behaviour | Local and in hosted CI, 17 of 17 jobs on `f0bd3d4`. Merged with the foundation ([#34](https://github.com/officialjwise/AgentForge/pull/34), `116a943`) |
| 2. Durable acknowledgements, byte-identical originals, envelopes that reference them | Local: `IngestorTest.AnAcceptedBatchIsStoredAsItArrived`, `EveryRecordHasOneEnvelopeThatLeadsBackToIt`, `TheOrderIsObjectsThenLedgerThenCustody`; `IngestLoopbackTest` |
| 3. Every rejection reason, with a typed reason and an audit record | Local: section 5 |
| 4. Duplicates, conflicts, equivocation, gaps, late fills, epoch links, missing heartbeats | Local: section 6 |
| 5. Crash matrix on macOS and Linux | Local on macOS: section 4. **Open:** Linux |
| 6. Custody for every operation; tampering is found | Local: section 7 |
| 7. Isolation matrix; a hold blocks a disposition; tombstone | Local: section 8 |
| 8. Full and redacted bundles that verify with the library of 2A | Local: section 9 |
| 9. Sanitizers, fuzzing, benchmarks | **Open:** benchmarks. Fuzzing with UBSan on the Mac: section 11. **Open:** the other sanitizers, which need Linux |
| 10. Documents updated, pull request merged | Documents: done in this change. **Open:** the pull request of the vault |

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

**NOT RUN yet.** The program `forge-vault-bench` exists and was tried with 20 batches. The series that the prompt asks for (100, 1,000 and 10,000 batches of 100 records, three times each) follows in a later commit of this pull request, with the time it takes to open a vault of each size.

## 11. Fuzzing and deliberate mistakes

**Fuzzing of the batch readers** (`fuzz_batch_decoder`), libFuzzer with UndefinedBehaviorSanitizer on the Mac, without UBSan's `function` check: 120 s from the 13 seeds, 491,968 inputs, 0 findings. NOT RUN with AddressSanitizer, which needs Linux; CI does that for a bounded time.

**Deliberate mistakes.** One at a time, put into the source, tested and taken out again, to see whether a test notices:

| Part | Mistakes | Noticed |
|---|---|---|
| Access, holds, retention, disposition | 35 | 34. One has no effect on any result |
| Export | 34 | 33. One is a second flush of a log that is already flushed |

Seven of these were missed at first because a test was missing or too weak. The tests were added, and a repeat noticed all seven. These are chosen mistakes, not all possible ones.

## 12. Compatibility of the three wider answers

`forge-ingestd` uses only the published answers of transport 1.0 unless it is started for evaluation ([ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 14). Both sets of rules were tested against the sensor's own sender, over TLS: an unacceptable batch, a contradiction, a range that is held in part, and a vault that takes signed batches only (`IngestSenderRulesTest`, `IngestSignedOnlyTest`).

With the published rules the collector keeps a batch that it cannot be told about, and the batch holds up its stream until a person looks at it. In one case the collector gives its copy up after all: when the batch contradicts numbers that the vault already holds. The vault then has the contradiction in its ledger and a copy in the quarantine, while the quota of the quarantine lasts.

No collector in this repository knows the wider meanings, so none was tested with them.

## 13. Not run, and known limits

| Item | State |
|---|---|
| Everything on Linux, x86-64 and GCC 13; both sanitizers; fuzzing with AddressSanitizer | NOT RUN. Needs the pull request |
| A real loss of power; a real full disk below the vault's own quota | NOT RUN |
| Two certificates from one authority for one collector name | NOT RUN. Tested with two authorities, because the test PKI does not keep the key of its authority |
| The error path of a certificate whose key cannot be hashed | NOT RUN on the server's side |
| An independent review of the order of ingestion and of the integrity rules, which the owner asked for | NOT RUN |
| One access request reads and verifies every log of its tenant, twice, and the two logs of the vault as a whole. It reads no other tenant's logs | A deviation from the merged access contract, which forbids it (ADR-0040, section 15). The API is not connected to the vault until it is solved. How long it takes: section 10 |
| The custody records in a bundle, also a redacted one, name actors and reasons as they were given | By design for now, and said in the contract, the command's help and the README. For the independent review |

## 14. How to repeat it

```bash
cmake --preset dev && cmake --build --preset dev --parallel 1
ctest --preset dev -R 'Forensics|Ingest' -LE '^crash-matrix$'
ctest --preset dev -L '^crash-matrix$'
cmake --preset bench && cmake --build --preset bench --parallel 1 --target forge_vault_bench
build/bench/native/forge-forensics/bench/forge-vault-bench --directory "$HOME/vault-bench" --batches 1000
```
