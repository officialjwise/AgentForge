# Phase 2C evidence: the offline verifier, the alteration suite, signing in the collector, the graph and the timeline

What was run for Phase 2C, where, and with which result. Last updated 2026-12-26.

**Phase 2C is not complete and not accepted.** The offline verifier, its alteration suite and signing in the collector exist. The provenance graph (FR-FOR-007) and the timeline (FR-FOR-008) are written and not built or run yet (section 5). The design is [ADR-0053](../../adr/ADR-0053-offline-verifier-and-trust-file.md) and [ADR-0055](../../adr/ADR-0055-provenance-graph-and-timeline.md). How to use the program is in [its README](../../../native/forge-forensics/verifier/README.md).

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

**Third run: PASS**, 2026-12-26 from 08:39Z to 08:47Z, on the committed code, `d507e95f`. Later commits of this branch change documents, and five test files after the first hosted run (section 5). The merge of main `a7f7df47` brought no change under `native/` or `packages/`. The Mac was on mains power and did not sleep. The build continued from that of the second run, so only the changed files were compiled.

| Check | Result |
|---|---|
| Build | PASS |
| New tests of the verifier and of signing, the fuzz seeds and the golden vectors | 134 passed, 0 failed |
| All native tests without the crash matrix. The new tests are among them | 1,617 passed, 0 failed, 2 skipped |
| Contract tests (`packages/contracts`, vitest) and `tsc` | 786 passed, 0 failed; `tsc` PASS |
| `clang-tidy` 18 on the 6 source files that changed since `8d5b9d78` | No finding |

The two skipped tests belong to the sensor and read records of lab runs that are not in the repository. They were skipped in the second run too. The other 31 of the 37 changed source files had no `clang-tidy` finding in the second run and have not changed since. The hosted job checks all of them, and its first run found one thing that no run on the Mac had found (section 5).

## 3. The alteration suite

`packages/contracts/fixtures/evidence-verify/alterations.json` has 51 cases. The expected verdict is the one with warnings allowed, so what is found is found under every policy.

| Verdict | Cases |
|---|---|
| `fail` | 42 |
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
| The verifier's tests in a Linux network namespace without an interface | NOT RUN: it is a step of the hosted jobs |

The finished program contains socket functions of the cryptographic library, which nothing here calls (ADR-0053, section 1).

## 5. The graph and the timeline

| Check | Result |
|---|---|
| Syntax of the engine, the two commands and their tests | PASS on the Mac, one file at a time |
| The two contracts compile in strict mode | PASS on the Mac |
| Build and tests of the engine (`Provenance.*`), of the connection to the verifier and of the two commands | NOT RUN |
| Contract tests with the two contracts | NOT RUN |
| Tests that add a manifest, a record, an envelope, a proof or a receipt to a good bundle and expect all its records to stay verified; and that a changed receipt or a broken ledger proves no time for a key that has ended | NOT RUN |
| Golden documents for the contracts | Not made yet: they come from the first real run |

## 6. Blocked and not run

| Item | State |
|---|---|
| Live signed delivery from the sensor to the vault | BLOCKED: transport 1.0 has no place for a signature. Signed batches leave the sensor as files, and a test takes them from there through the vault to a verdict (`SensorToVerdictTest`), with synthetic events |
| End-to-end run with live ForgeSensor events in the lab (FR-FOR-009) | BLOCKED by the item above |
| Hosted jobs: Linux x86-64 with GCC 13 and Clang 18, sanitizers, libFuzzer, `clang-tidy` | First run: **FAIL**, 2026-12-27, [run 52172343964](https://github.com/officialjwise/AgentForge/actions/runs/52172343964) on `4ee39270`. Three jobs failed, for the two causes below. The other jobs had not all finished when this was written. The corrected code has not run yet |
| Linux arm64 | NOT RUN |
| Time and memory for large bundles (NFR-FOR-003) | NOT RUN |

**What the first hosted run found.** All of it is in test files, and none of it showed on the Mac.

| Failed job | Cause | Correction |
|---|---|---|
| Native Linux (gcc-13); Native eBPF compile (x86-64, compile-only) | The tests do not compile. `batch_signer_test.cpp` and `signed_file_sink_test.cpp` leave out fields of a structure (`missing-field-initializers`), and the hosted jobs treat that warning as an error. The Apple compiler on the Mac did not report it | Every field is given. Clang 18 with the project's warnings, syntax only, then reported nothing in the 37 changed source files. The build stopped there, so the tests and later checks of these two jobs did not run |
| Native lint (clang-tidy 18, shard 3 of 4) | `performance-inefficient-vector-operation` in `alteration_test.cpp`, line 305 | The capacity is reserved there and in two loops of the same form, which were found by reading |
