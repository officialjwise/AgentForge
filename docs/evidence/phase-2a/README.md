# Phase 2A evidence: evidence envelope and integrity engine

This file records what was run for Phase 2A, where it ran and what it returned. Every number is copied from real command output of 2026-12-21. Sections 1 to 6 are the record of the original implementation and are kept as written, with its commits and outcomes. Section 7 is the review of the same day: what it found, what it corrected, and what was rerun on which tree. Section 8 is the second round, after the owner's decisions of the same day (DEC-1D-134, DEC-1D-135). Section 9 is the Linux lab run of 2026-12-22 on the publication candidate, and the owner's decision on it. Section 10 is hosted CI on the pull request and on `main`, the same day. Section 11 is the corrective change of 2026-12-23 for gaps found after the merge. Where they differ, the later section is the later statement. Everything in sections 1 to 8 is a **portable test** on one Mac. Section 9 is a local Linux result on one ARM64 guest. Section 10 is a hosted x86-64 Linux result. Section 11 is a portable test on the same Mac. Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)).

**What this evidence shows and what it does not.** The library, the contracts and an independent TypeScript implementation agree byte for byte on every golden vector, on this Mac and on Linux x86-64 in hosted CI (section 10). On Linux ARM64 in the lab the library alone was run against the vectors; the contract tests were not, because the guest has no Node (section 9). Every negative vector is rejected with its documented code, and the chain, checkpoint and policy scenarios give their documented outcomes. It does not show:

- sanitizer-clean behaviour beyond the scope sections 9 and 10 state. The sanitizers are blocked on this Mac, and one sanitizer step of the lab run failed (9.3, 9.7);
- any property of stored, ingested or anchored evidence (2B and later).

A verified record shows that its content matches what its source signed. It does not show that the source told the truth (threat model R-01, R-02).

**Records cited in the Phase 2A files.** Decisions above DEC-1D-95, and register entries that the published register does not hold (among them DC-SEN-049 and DC-VAL-007), are recorded in coordination records not yet published. This applies to this file and also to the files that carry no note of their own: `native/evidence-integrity/` (its README and `envelope.hpp`), the envelope schema with its pinned 1.0 copy (DEC-1D-120 and DEC-1D-135 in field descriptions) and the contract test `evidence-vectors.test.ts`.

## 1. Environment

| Item | Value |
|---|---|
| Machine | Apple M2, 8 logical CPUs, 8 GiB, macOS 26.5.1 (25F80), `arm64` |
| Compilers | Apple clang 17.0.0 (clang-1700.3.19.1) for the presets; Homebrew clang 18.1.8 for `clang-format`, `clang-tidy` and the local libFuzzer build |
| Build tools | CMake 4.0.3, Ninja 1.13.2, vcpkg manifest mode (`VCPKG_ROOT=$HOME/vcpkg`), OpenSSL from the existing manifest (no dependency added) |
| Node | Node 22.23.5, pnpm 10.28.0; `node_modules` installed with `pnpm install --frozen-lockfile --offline` from the existing lockfile (no lockfile change) |
| Load | Shared with other sessions. The 1-minute load average was 6.26 during the benchmarks; one build job at a time |

## 2. Commits

Branch `feat/2a-evidence-envelope`, from `c3edd9b`, local only.

| Commit | Content |
|---|---|
| `a74461f` | Library, `anchor_local`, test support, the `add_subdirectory` line in `native/CMakeLists.txt`, unit tests |
| `c226440` | Golden vectors (128 files), fuzz harnesses and seed corpus (68 inputs), benchmarks, property and security tests |
| `d23d9c1` | Evidence JSON Schemas, released 1.0 snapshots, drift pins, package exports, TypeScript cross-check |
| `46c5bf3` | clang-tidy 18 clean-up (refactors only; generated fixtures unchanged) |
| `5379b42` | `evidence-fuzz-smoke` CI job; one duplicated CMake option removed |
| `cb9e2b0` | ADR-0024 to ADR-0026, the module README, this file |

The review's commits are listed in section 7.2.

**Directory digests.** These are Git tree IDs, identical at `c226440`, `d23d9c1`, `46c5bf3` and `5379b42`. Reproduce with `git rev-parse <commit>:<path>`.

| Path | Tree ID |
|---|---|
| `packages/contracts/fixtures/evidence` | `c71a8e8bc2cd3e6834abb01639adedfe22ca2f47` |
| `native/evidence-integrity/fuzz/corpus` | `c706a28fdbbef0e96b63daf2b503a780954fbf28` |

## 3. Results

| Check | Command | Commit | Exit | Result |
|---|---|---|---|---|
| Native build and tests | `cmake --preset dev`, `cmake --build build/dev --parallel 1 --target evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof`, `ctest --preset dev -R '^EvidenceIntegrity\.'` | `5379b42` | 0, 0, 0 | **PASS**, 78 of 78 (portable label) |
| Golden vectors match the generator | `EvidenceIntegrity.GoldenVectors.MatchGenerator` (in the run above) | `5379b42` | 0 | **PASS**, fixtures and corpus byte-identical |
| Corpus replay | `EvidenceIntegrity.FuzzCorpusReplay.*` (in the run above, no sanitizer) | `5379b42` | 0 | **PASS** |
| Contracts and TypeScript cross-check | `pnpm exec vitest run` in `packages/contracts` | `5379b42` | 0 | **PASS**, 237 of 237 in 10 files |
| Contracts typecheck | `pnpm run typecheck` in `packages/contracts` | `5379b42` | 0 | **PASS** |
| Formatting (repository) | `node_modules/.bin/prettier --check .` | the final tree | 0 | **PASS**. The repository's `.prettierignore` excludes every Markdown file, so this check, here and in sections 7.4 and 8.4, covers the source, schema and configuration files and not these documents (wording corrected on 2026-12-22; the result is unchanged) |
| Native formatting | `clang-format --dry-run --Werror` (18.1.8) on every evidence C++ file | `46c5bf3` | 0 | **PASS** |
| Static analysis | `clang-tidy -p build/dev --quiet --extra-arg=-isysroot…/MacOSX15.sdk` (18.1.8) on 28 files from `build/dev` and the benchmark from `build/bench` | `46c5bf3` | 0 | **PASS**: 66 distinct findings fixed, 0 left |
| Portability script | `bash scripts/check-native-portability.sh` | `5379b42` | 0 | **PASS** (it covers ForgeSensor only; see the handoff) |
| Licenses | `node scripts/check-licenses.mjs --vcpkg-installed build/dev/vcpkg_installed` | `5379b42` | 0 | **PASS**, 6 of 6 packages allowed |
| Secret scan | The CI pattern scan (`git grep -nIE`) on tracked files and the new docs | `5379b42` | 1 (no match) | **PASS**, no matches and no allowlist. Test keys are derived from public labels; no key file exists |
| ASan and UBSan | `cmake --preset asan`, `cmake --build build/asan --parallel 2 --target evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof`, then in `build/asan`: `ctest -R '^EvidenceIntegrity\.' --output-on-failure --timeout 600` | `d23d9c1` | 0, 0, not 0 | **BLOCKED**: builds, but test discovery times out. A sample shows ASan deadlocking on its own lock during start-up, inside dyld, before `main` (macOS 26.5.1, REC-0B-08) |
| TSan concurrency test | `ctest --preset tsan -R 'EvidenceIntegrity.*Concurrent'` | | | **BLOCKED** (REC-0B-08), not attempted |
| Linux CI: build, tests, sanitizers, fuzz smoke | `native-*`, `evidence-fuzz-smoke` jobs | | | **NOT RUN**: no push in this session. Once pushed, the existing jobs pick up the evidence tests (`ci-linux`, the ASan and TSan matrix, and `native-fuzz-smoke`, which builds and runs every test under ASan and UBSan) |
| CI workflow lint | `actionlint` | | | **NOT RUN** (not installed). The YAML parses and prettier passes |
| Lab or live tests | | | | **NOT APPLICABLE** to 2A |

### Fuzzing (Mac, libFuzzer without sanitizers)

The fuzz preset is Linux-only, and ASan is blocked here, so the harnesses were built directly with Homebrew clang 18.1.8 using `-fsanitize=fuzzer` and no sanitizer:

```bash
clang++ -std=c++20 -O1 -g -fsanitize=fuzzer -isysroot …/MacOSX15.sdk -Inative/evidence-integrity/include \
  -Ibuild/dev/vcpkg_installed/arm64-osx/include native/evidence-integrity/src/*.cpp \
  native/evidence-integrity/fuzz/fuzz_<harness>.cpp build/dev/vcpkg_installed/arm64-osx/lib/libcrypto.a -o fuzz_<harness>
fuzz_<harness> -max_total_time=600 -rss_limit_mb=1024 -timeout=10 -print_final_stats=1 <scratch corpus> native/evidence-integrity/fuzz/corpus/<dir>
```

They were built at 16:54Z from the sources at `46c5bf3`, which are unchanged at `5379b42`. Neither run wrote a crash, leak, timeout or out-of-memory artifact. A crash or failed assertion would have stopped the run, but out-of-bounds reads that do not crash go undetected without ASan. New inputs went to a scratch directory, not into the checked-in corpus.

| Harness | Duration | Executions | Exec/s | Seed inputs | Final corpus | Peak RSS | Exit | Result |
|---|---|---|---|---|---|---|---|---|
| `fuzz_json_parser` (parse, canonicalize, reparse, compare) | 600 s, 16:54:47Z to 17:04:48Z | 34,651,186 | 57,655 | 50 | 2,139 | 40 MB | 0 | **PASS** without sanitizers |
| `fuzz_merkle_proof` (decode, verify, re-encode) | 600 s, 17:04:48Z to 17:14:49Z | 35,407,267 | 58,913 | 18 | 1,892 | 39 MB | 0 | **PASS** without sanitizers |

The prompt's gate needs 10-minute fuzz runs **with ASan and UBSan** and passing sanitizer jobs. That stays **open** until it runs on Linux (CI or an authorized lab session).

## 4. Benchmarks (portable, not targets)

`cmake --preset bench`, `cmake --build build/bench --target evidence_integrity_bench`, then `build/bench/native/evidence-integrity/bench/evidence_integrity_bench --benchmark_repetitions=3 --benchmark_report_aggregates_only=true`. The build was Release with Apple clang 17, at `d23d9c1` (16:32Z). That is before the clang-tidy clean-up of `46c5bf3`, which restructured functions without changing an algorithm or a fixture byte; the numbers were not remeasured. The Mac was shared with other sessions (load average 6.26). Thread affinity could not be set, so Google Benchmark's frequency estimate is unreliable. The table gives means of 3 repetitions. No target is asserted (prompt section 9).

| Benchmark | Mean CPU time | Throughput |
|---|---|---|
| Canonicalize and hash, 1 KiB document | 7,176 ns | 139.7 MiB/s |
| Canonicalize and hash, 16 KiB document | 97,067 ns | 161.2 MiB/s |
| Parse, canonicalize and hash, 1 KiB | 14,460 ns | 69.3 MiB/s |
| Parse, canonicalize and hash, 16 KiB | 223,840 ns | 70.0 MiB/s |
| Merkle root, 1,000 leaves | 890,914 ns | |
| Ed25519 sign | 39,981 ns | |
| Ed25519 verify | 126,782 ns | |

## 5. Acceptance criteria (prompt section 18)

| Criterion | Status |
|---|---|
| Schemas exist, validate their fixtures and pass the drift check | **PASS** on the Mac (`contract-compat.test.ts`, `evidence-vectors.test.ts`) |
| Golden vectors identical on macOS, Linux CI and TypeScript | **Partial**: macOS and TypeScript PASS; Linux **NOT RUN** |
| Every negative vector rejected with its code | **PASS** (C++; the TypeScript side covers positive vectors and schema negatives only) |
| Metadata validated by the per-type sensor schema; the registry stays open | **PASS** (`event-types.json`; registry-openness test) |
| Rotation and revocation outcomes | **PASS** (`fixtures/evidence/policy`, `PolicyTest`, `Keys`) |
| Chain scenarios: insertion, deletion, reordering, duplicates, equivocation | **PASS** (`fixtures/evidence/chains`, `RecordChain`, `ManifestChain`, `Checkpoint`) |
| Fuzz targets ran for their documented time; ASan, UBSan and TSan pass | **Open**: 10-minute Mac runs without sanitizers (section 3); sanitizers **BLOCKED** here, Linux **NOT RUN** |
| Benchmarks recorded with methodology | **PASS** (section 4) |
| Shared docs updated; PR merged | **NOT RUN**: shared records belong to the coordinator (handoff, "For the coordinator"). No PR (DEC-1D-116) |

## 6. Limitations

- Mac only. No result here holds for Linux or x86-64 until CI runs.
- The clock fields are provisional (DEC-1D-120; [ADR-0026](../../adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md) section 3).
- `LocalFileAnchorSink` is not independent.
- Policy v1 is Ed25519 only, and production KMS support is unverified (9B).
- The review (section 7) made eight findings, R1 to R8, four of them defects in the library's behaviour, and corrected all eight; its Linux and hosted CI checks are as open as the original ones. The procedure for the lab is in [linux-validation-runbook.md](linux-validation-runbook.md).
- The TypeScript cross-check does not include a strict parser. Phase 3B needs one before TypeScript code canonicalizes untrusted input ([ADR-0024](../../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md)).

## 7. Review of 2026-12-21

A second pass over the implementation at `cb9e2b0`, in the same worktree and on the same Mac. Every finding was first written as a test; the tests were run before any correction and their output kept in [review/failing-before-fix.txt](review/failing-before-fix.txt) (five tests, four failed, exit 1). No golden vector, protocol, policy outcome or severity was changed to make a test pass: the fixture and corpus tree IDs of section 2 are the same at the final commit.

### 7.1 Requirement-to-test map

Requirement numbers are those of the prompt, section 9 unless stated. Suite names are GoogleTest suites under `EvidenceIntegrity.`; fixtures are under `packages/contracts/fixtures/evidence/`.

| Requirement | C++ tests | Golden vectors | Recomputed in TypeScript |
|---|---|---|---|
| 1. Canonical bytes, limits, strict input | `Parser` (4), `Canonical` (7), `JsonValue`, `Property`, `Security` | `canonical/` (45 files, with the RFC 8785 section 3.2.3 sorting example), `negative/` (22) | Canonical bytes of every case. Negative vectors are C++ only: `JSON.parse` cannot reject them |
| 2. Tagged hashing | `TaggedHash` (3) | `canonical/*.hashes.json` | Yes |
| 3. Source record | `SourceRecord` (7) | `canonical/source-record-*` | Yes, with the schema |
| 4. Merkle root and proofs | `Merkle` (4), `Property`, fuzz harness | `merkle/` (8) | Yes, with its own tree code |
| 5. Batch manifest | `Batch` (5), `ManifestChain` (4) | `signing/batch-manifest.json`, `chains/` | Hash, root, signature; manifest chain walk since the review |
| 6. Signatures | `Ed25519` (3) | `signing/` (RFC 8032 section 7.1 vectors) | Yes, through `node:crypto`, signatures reproduced exactly |
| 7. Keys | `Keys` (4) | `signing/`, `policy/` trust records | Key IDs |
| 8. Verification policy v1 | `PolicyTest` (6) | `policy/` (13) | Since the review: own evaluation of all 13, and a hand-written outcome table |
| 9. Chains | `RecordChain` (5), `ManifestChain` (4) | `chains/` (11) | Since the review: own walk of all 11, and a hand-written verdict table |
| 10. Checkpoints | `Checkpoint` (2) | `signing/checkpoint.json` | Hash and signature. Checkpoint consistency is C++ only |
| 11. Results and verdicts | `Verdict` (2), `Report` | every `expected_report` | Counts and verdict rule |
| 12. IDs | `Ids` (3) | envelope fixtures | Schema patterns only |
| Section 10: envelope, who asserts each field, nulls | `Envelope` (2) | `envelope/valid` (12), `envelope/invalid` (14) | Schema, metadata schema per event type, record fields, content hash, batch; unknown-versus-zero tests since the review |
| Anchors are dependent unless stated | `LocalFileAnchorTest` (4), `PolicyTest` | `policy/` contexts | Since the review: a dependent anchor proves nothing unless the policy allows it |
| Concurrency | `VerificationConcurrent` (1) | | |

**Independence of the TypeScript reference.** At `cb9e2b0` it computed canonical bytes, hashes, Merkle roots, key IDs and signatures with its own code, and compared them with the fixtures. For the chain and policy scenarios it did not compute anything: it validated the generator's expected reports against the schema and checked their count arithmetic. Since the review it computes the items and the verdict itself and compares `(check, subject, status, reason)`; the `detail` text is not compared. What is still taken from the C++ side without recomputation: the negative vectors, checkpoint consistency, and the order of report items.

### 7.2 Findings and corrections

| ID | Requirement | Where | Observable result at `cb9e2b0` | Impact | Correction, commit |
|---|---|---|---|---|---|
| R1 | Section 10: metadata is source-asserted; ADR-0026: a reader checks it | `check_envelope_against_record` | An envelope with altered `metadata` gave three verified items and verdict pass | Ingestion could store or serve metadata the source never signed | Canonical comparison with the record's `event`; `4d67f43` |
| R2 | 9.1: document limit 1 MiB | `canonicalize` | A built value above 1 MiB was canonicalized | A hashed or signed document that no strict reader accepts | Limit applied to built values; reports exempt through `canonicalize_unbounded`; `bcc6ed2` |
| R3 | 9.8, and the owner's rule that revocation takes precedence | `historical_outcome` | A retired or expired key revoked later gave warning `key_revoked_later` for evidence anchored after its deadline; without the revocation the same evidence was unverifiable | A revocation improved an outcome | Revocation decided first, never better than without it; `d1f9a58` |
| R4 | 9.11: incomplete is "nothing failed, something unverifiable or a gap" | `decide_verdict` | A declared gap with `allow_warnings` true gave pass | Known-lost records could pass | Any gap gives incomplete; `48e8eec` |
| R5 | Section 10: every field says who asserts it | `envelope.v1` descriptions | `time_uncertainty_ms` and its reason were both source-asserted, though two reasons are ingestion's | A 2B implementer would only copy them | Descriptions corrected; `a578dcf` |
| R6 | Nulls mean unknown, never guessed | `envelope.v1` rules | A null event time could carry a numeric bound | A contradictory record validated | Schema rule; `a578dcf` |
| R7 | Accuracy of the first handoff | `retire_key` | The handoff said the grace has no built-in default; the function defaulted to 24 hours | A wrong statement about key policy | Default argument removed; `d1f9a58` |
| R8 | The TypeScript reference is independent | `evidence-vectors.test.ts` | Chain and policy outcomes were not recomputed (7.1) | Two implementations agreeing was claimed more broadly than shown | Own chain walk, policy evaluation and verdict; `a578dcf` |

R1 to R4 have C++ tests that failed before the correction. R5 to R8 are contract and test corrections. One existing TypeScript test changed with R6: it had stated a 5 ms bound on a fixture whose event time is null, and now states an event time first.

Review commits, on top of `cb9e2b0`, local only:

| Commit | Content |
|---|---|
| `cadcaac` | The failing output, before any correction |
| `4d67f43` | R1 |
| `bcc6ed2` | R2 |
| `d1f9a58` | R3, R7, the grace boundary tests |
| `48e8eec` | R4, the report schema's rule text and pin |
| `a578dcf` | R5, R6, R8, the envelope schema and pin |
| `b656629` | ADR-0024 to ADR-0026 amended |
| after it | This section, the Linux runbook, the module README, the handoff for Session 1 |

Found and not changed, because they are not defects of this library: a loss marker whose declared range contains records that are present (a contradiction for 2B to report); a sensor event with a null `observed_time_utc`, which the envelope requires; where the sensor's time bound belongs. The last two are open points in ADR-0026 section 4A.

### 7.3 The earlier tested revisions against the final tree

| From | To the reviewed code (`a578dcf`) | Does the earlier result still describe the code? |
|---|---|---|
| `d23d9c1` (benchmarks at 16:32Z; the ASan attempt at 16:28Z) | `46c5bf3`: clang-tidy refactors in 19 files, including the benchmark source (12 lines added, 7 removed), no algorithm or fixture byte changed. `5379b42`: one CMake line and the CI job. `cb9e2b0`: documents. The review: `canonicalize` gains one size comparison; `check_envelope_against_record` canonicalizes two more values; `historical_outcome` and `decide_verdict` reordered | The benchmark numbers describe `d23d9c1` only. They were not remeasured and are not carried forward: the canonicalize path they time has changed, by one comparison. The ASan outcome is about the Mac's runtime, not the code |
| `46c5bf3` (the libFuzzer build; clang-format and clang-tidy) | Four source files and four headers changed by the review | The two fuzz runs describe the sources at `46c5bf3`. The parser and the Merkle code they exercise are unchanged since; `canonical.cpp`, which the JSON harness also calls, changed. They were not rerun |
| `5379b42` (78 native tests, 237 contract tests, licenses, portability, secret scan) | Documents, the review's corrections and tests | Superseded by 7.4 |

### 7.4 Checks rerun on the reviewed tree

Tree: commit `a578dcf` (root tree `git rev-parse a578dcf^{tree}`; no source, schema, fixture or test changes after it: the later commits change documents only, the module README among them). Same Mac and toolchain as section 1.

| Check | Command | Exit | Result |
|---|---|---|---|
| Native build and tests | `cmake --build build/dev --parallel 2 --target evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof`, `ctest --preset dev -R '^EvidenceIntegrity\.'` | 0, 0 | **PASS**, 83 of 83 (78 earlier and 5 new) |
| Golden vectors | `evidence_vectors --check packages/contracts native/evidence-integrity/fuzz/corpus` | 0 | **PASS**: `128 fixture files and 68 corpus files match` |
| Golden vectors, regenerated | `evidence_vectors --write` into a scratch tree, then per-file SHA-256 lists compared | 0 | **PASS**: 128 and 68 files identical. Digest of the fixture list `1a124c9c…a522`, of the corpus list `b5a206af…cf75` (full values in the runbook, step 4) |
| Contracts and TypeScript reference | `pnpm exec vitest run` in `packages/contracts` | 0 | **PASS**, 243 of 243 in 10 files (237 earlier and 6 new) |
| Contracts typecheck | `pnpm run typecheck` | 0 | **PASS** |
| Formatting | `node_modules/.bin/prettier --check .` | 0 | **PASS** |
| Native formatting | `clang-format --dry-run --Werror` (18.1.8) on the 51 evidence C++ files | 0 | **PASS** |
| Static analysis | `clang-tidy` (18.1.8, as in section 3) on the 8 changed translation units | 0 | **PASS**, after two findings in the rewritten `historical_outcome` were fixed (complexity, a `const` blocking a move). The other 21 files were not re-analysed |
| Portability script, licenses | As in section 3 | 0, 0 | **PASS** |
| Secret scan | The CI pattern on tracked files | 1 (no match) | **PASS** |
| Intermediate commits | | | **NOT RUN**: only the final tree was built and tested, not each of the six commits on its own |
| Benchmarks | | | **NOT RUN** in the review (7.3) |
| Fuzzing | | | **NOT RUN** in the review (7.3) |

### 7.5 Sanitizers and fuzzing: four separate facts

| Fact | Outcome | Revision |
|---|---|---|
| ASan with UBSan on the Mac | **BLOCKED**. The build succeeds; every test executable deadlocks inside the ASan runtime during start-up, before `main` (macOS 26.5.1, REC-0B-08). No test ran, so there is no ASan result | `d23d9c1` |
| UBSan | **No result.** It exists only in the combined preset, which never reached a test. It is not "passed with ASan blocked" | `d23d9c1` |
| TSan | **BLOCKED, not attempted**, for the same known runtime problem. No TSan build was made | none |
| libFuzzer, two harnesses, 600 s each | **PASS without any sanitizer**: 34,651,186 and 35,407,267 executions, no crash artifact. Memory errors that do not crash would not have been seen | sources at `46c5bf3` |

None of these was repeated in the review, and none meets the gate's requirement, which is sanitizer-clean tests and 10 minutes of sanitizer-backed fuzzing per harness. Those run on Linux: in the lab by the runbook, when Session 1 schedules it, and in hosted CI after a push is authorized. Both are **NOT RUN**.

## 8. Second round: the owner's decisions of 2026-12-21

Daniel acknowledged the eight corrections, accepted the review within its demonstrated scope and kept formal Phase 2A acceptance open. He gave decisions on unclean stream ends, the time contract, signing and retirement, C5 and the TypeScript reference (recorded by the coordinator as DEC-1D-134 and DEC-1D-135). This section records what was implemented for them, on the same Mac and toolchain as section 1. **Phase 2A is not accepted**: Linux validation, sanitizers, integration and hosted CI are all still NOT RUN.

### 8.1 A ninth finding

| ID | Requirement | Where | Observable result at `06ca9fa` | Impact | Correction, commit |
|---|---|---|---|---|---|
| R9 | Absent data is not an integrity failure (prompt 9.11; ADR-0026 section 4) | `verify_manifest_chains`, epoch links | When the manifests supplied for the earlier epoch ended before the record that the next epoch's `previous_epoch` names, the link was reported failed `epoch_link_mismatch` | A lost or undelivered tail was reported as tampering, and the whole report failed | A gap in the earlier epoch on check `epoch_link`; a link the supplied manifests contradict still fails. `a2aeb85` |

The test was written first and run before the correction: [review/failing-before-fix-round-2.txt](review/failing-before-fix-round-2.txt) (one test, failed, exit 1; commit `3761032`).

### 8.2 What was implemented

| Decision | Implemented | Tests and vectors |
|---|---|---|
| 1. An unclean end with an unknown tail gives `incomplete` for its scope; later healthy epochs stay assessable; a failure is never downgraded | `verify_stream_ends` over a typed statement per stream; `verify_streams` with one verdict per scope (`stream:` and `continuity:`); `stream_end_unclean` gives `incomplete` under every policy; six reason codes appended (49); optional `scopes` member in the report. `a2aeb85` | `StreamEnd.*` (6), `Scopes.*` (5), `ManifestChain.AMissingTailOfTheLinkedEpochIsAbsentDataNotAMismatch`; `fixtures/evidence/streams/` (11 scenarios) recomputed in TypeScript |
| 2. `observed_time_utc` may be null; reason, provenance and monotonic time are kept; the two uncertainties are separate | Envelope schema: nullable `observed_time_utc`, new `observed_time_uncertainty_ms` and `observed_time_uncertainty_reason`, a null timestamp requires its `_time_unknown` reason; `uncertainty_ms_from_ns`; `check_envelope_times`. `441bfe8` | `Envelope.*` (4 new); two valid and seven invalid envelope vectors; TypeScript time checks |
| 3. Ed25519 baseline; 24 hours for development only; production grace deferred | No code change. Recorded in ADR-0025. `82e6206` | The existing `Keys.*` and `PolicyTest.*` tests and the 13 policy scenarios, unchanged |
| 4. C5 accepted as the design direction | No wire change. ADR-0026 sections 4B and 5 state the clean, unclean, unknown and legacy cases and map the future wire statements to the verifier's typed input. `82e6206` | The verifier's side is the `streams/` scenarios above |
| 5. A stronger TypeScript reference | A strict parser for the profile, written in the test file; every negative vector rejected with its code; limits checked at their boundaries; checkpoint scenarios recomputed with a hand-written verdict table; report item order recomputed; the reason-code registry and its append-only pin. `7026f15` | `fixtures/evidence/checkpoints/` (9), `report/order.json`, `schemas/evidence/reason-codes.json` |

Choices made here that the owner may want to review are listed in the round-2 handoff, "Decisions requested". The main ones: an end reported unclean whose final record is held is bounded and verifies; a stream with no end statement is an ordinary warning (it may still be running, and a 1.0 source cannot make one); a failed epoch link counts against the epoch that made the claim.

### 8.3 Golden vectors: what changed and why

The fixtures changed in this round, for contract reasons stated in the ADRs, and not to obtain a pass.

| Change | Files |
|---|---|
| Every earlier golden envelope gained the two observed-bound members and nothing else | 18 files, 36 inserted lines |
| New: `streams/` (11), `checkpoints/` (9), `report/order.json`, two valid envelope cases (6 files), seven invalid envelope variants | 34 files |
| Byte-identical to the first round | The other 110 files, among them all 11 chain and 13 policy scenarios |

| Path | Tree ID at the validation commit |
|---|---|
| `packages/contracts/fixtures/evidence` | `d29ce11a96ccdd1b7b5e3e47bc89b624bb4d6689` (162 generated files) |
| `native/evidence-integrity/fuzz/corpus` | `c706a28fdbbef0e96b63daf2b503a780954fbf28` (68 inputs, unchanged since `c226440`) |

Envelope 1.0 and verification report 1.0 were repinned before their first merge: `f8afc141…3437` and `37a57e3c…e808` (full values in `packages/contracts/test/contract-compat.test.ts`).

### 8.4 Checks on the final tree

Sources, schemas, fixtures and tests are those of `7026f15`; the commits after it change documents only. Run on 2026-12-21 at `82e6206` with the documents of this commit in the working tree.

| Check | Command | Exit | Result |
|---|---|---|---|
| Native build and tests | `cmake --build build/dev --parallel 2 --target evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof`, `ctest --preset dev -R '^EvidenceIntegrity\.'` | 0, 0 | **PASS**, 99 of 99 (83 earlier and 16 new) |
| Golden vectors | `evidence_vectors --check packages/contracts native/evidence-integrity/fuzz/corpus` | 0 | **PASS**: `162 fixture files and 68 corpus files match` |
| Golden vectors, regenerated | `evidence_vectors --write` into a scratch tree, then per-file SHA-256 lists compared | 0 | **PASS**: 162 and 68 files identical. Digest of the fixture list `379e5b9c…f14a`, of the corpus list `b5a206af…cf75` (full values in the runbook, step 4) |
| Contracts and TypeScript reference | `pnpm exec vitest run` in `packages/contracts` | 0 | **PASS**, 306 of 306 in 10 files (243 earlier and 63 new) |
| Contracts typecheck | `pnpm run typecheck` | 0 | **PASS** |
| Formatting | `node_modules/.bin/prettier --check .` | 0 | **PASS** |
| Native formatting | `clang-format --dry-run --Werror` (18.1.8) on the 51 evidence C++ files | 0 | **PASS** |
| Static analysis | `clang-tidy` (18.1.8, as in section 3) on the 5 translation units changed in this round | 0 each | **PASS**, no finding (`chain.cpp`, `verification.cpp`, `envelope.cpp`, `evidence_objects_test.cpp`, `evidence_vectors.cpp`). The other files were not re-analysed |
| Portability script | `bash scripts/check-native-portability.sh` | 0 | **PASS** |
| Licenses | `node scripts/check-licenses.mjs --pnpm <inventory>` and `--vcpkg-installed build/dev/vcpkg_installed` | 0, 0 | **PASS**; no dependency was added |
| Secret scan | The CI pattern on tracked files | 1 (no match) | **PASS** |
| Merge check | `git merge-tree --write-tree HEAD <branch>` against `feat/sensor-gate-prerequisites` (`f6ac3ef`), `feat/1d-p-0` (`773fe8f`), `feat/3a-api-foundation` (`6c1aee4`), `docs/phase-1d-closeout` (`7bf038b`) and `origin/main` (`ca951cc`) | 0 each | **PASS**: no conflict |
| Intermediate commits | | | **NOT RUN** on their own. `a2aeb85`, `441bfe8` and `7026f15` were each built and tested when they were made (95, 99 and 99 native tests; 256, 269 and 306 contract tests) |
| Benchmarks | | | **NOT RUN** in this round. Section 4's numbers are for `d23d9c1` and do not cover `verify_streams` |
| Fuzzing | | | **NOT RUN** in this round. The parser and the Merkle code that the two harnesses reach did not change; the corpus is unchanged |
| ASan, UBSan, TSan | | | **BLOCKED** on the Mac, as in 7.5 |
| Linux lab, hosted CI | | | **NOT RUN**. The lab was closed (VM state `aborted`, Mac on battery), by Session 1's report |

### 8.5 Acceptance criteria after this round

Section 5 is kept as written. What changed:

| Criterion | Status now |
|---|---|
| Golden vectors identical on macOS, Linux CI and TypeScript | **Partial**, as before: macOS and TypeScript PASS on 162 files; Linux **NOT RUN** |
| Every negative vector rejected with its code | **PASS** on both sides: C++, and the strict parser in the contract tests |
| Chain scenarios | **PASS**, now with stream-end, scope and checkpoint scenarios recomputed in TypeScript |
| Fuzz targets, ASan, UBSan and TSan | **Open**, unchanged |
| Shared docs updated; PR merged | **NOT RUN**. Publication is authorized only after Linux validation succeeds and the publication checks are clean (DEC-1D-134) |

### 8.6 Limitations added or changed

- The stream-end rules were written before any wire format carries a stream-end statement. Under the 1.0 contracts every stream is `not_reported`. The typed input and its eleven scenarios are tested; the derivation from signed records (ADR-0026 section 5.3A) is design, not code.
- The two new envelope fields and the nullable observed time are provisional with the other time fields (DEC-1D-120, DC-SEN-049). Their names are not agreed with the conventions' owner.
- `check_envelope_times` knows the time members of `sensor.` events only.
- The sensor states no time bound today, so no real sensor envelope will carry an observed bound until DC-SEN-049 provides one.
- The strict parser in the contract tests is test code. Section 6's statement that 3B needs a reviewed parser before TypeScript code accepts untrusted evidence stands.
- The limits of the TypeScript reference's independence are stated at the top of `packages/contracts/test/evidence-vectors.test.ts`: both sides were written from the same documents by the same project; the hand-written tables fix verdicts and policy outcomes, not every item; item details are not recomputed; the inputs are the generator's.
- Everything in this section is a portable result on one Mac.

## 9. Linux lab run of 2026-12-22 on `d5301e0`

Session 1 ran the runbook (`linux-validation-runbook.md`) in the local lab on the publication candidate `d5301e0191f3b4d2e65c9fa47aa51bb2ac9b62cc`, under the owner's conditional authorization (DEC-1D-139). Run `20261222T002259Z-2a-validation`. This session did not run anything in the lab. It read the private copy of the run record, checked its `SHA256SUMS` (72 of 72 files; the digest of `SHA256SUMS` is `cd2454024e296e4fa70dff563a0104370b5608e40553e412816b6068e966f857`) and read the result lines below from the step logs. The raw record is kept privately by the coordinator and is not in the repository.

**One section failed.** Section 6 (ASan and UBSan) is a FAIL: three tests hit their time limits. No sanitizer reported an error anywhere. Phase 2A is not accepted, and the ASan gate has not passed.

### 9.1 Environment

| Item | Value |
|---|---|
| Host | `agentforge-lab`, a VirtualBox guest: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 1,953 MiB memory, no swap |
| Compilers | GCC 13.3.0 (`13.3.0-6ubuntu2~24.04.2`), the lab default; Clang 18.1.3 |
| Build tools | CMake 3.28.3, Ninja 1.11.1; vcpkg baseline `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31`, equal to `vcpkg.json` |
| Compiler per build tree | `ci-linux`, `asan` and `tsan`: GNU 13.3.0. `fuzz`: Clang 18.1.3. All `Debug`, one build job |
| Node | Absent |
| Package changes | The guest's unattended upgrades last changed packages on 2026-12-19 and 2026-12-21, before the run |

### 9.2 Results by step

Exit codes are from the run's `summary.tsv`.

| Section | Steps | Exit | Result |
|---|---|---|---|
| 3. Preconditions | | | **PASS, with a deviation** on disk space (9.4). Every other precondition was met |
| 4. Plain build and tests | 10, 11, 12 | 0, 0, 0 | **PASS**: `100% tests passed, 0 tests failed out of 99`, 5.56 s |
| 4. Golden vectors, checked | 13 | 0 | **PASS**: `evidence_vectors: 162 fixture files and 68 corpus files match` |
| 4. Golden vectors, regenerated | 14 and the lists | 0 | **PASS**: 162 and 68 lines; the checked-in and regenerated lists are identical. Digests of the lists: `379e5b9c…f14a` and `b5a206af…cf75`, equal to the Mac values of 8.4 and of the runbook |
| 5. Contract tests | | | **NOT RUN**: the lab has no Node toolchain |
| 6. ASan and UBSan, build | 30, 31 | 0, 0 | Built |
| 6. ASan and UBSan, tests | 32 | 8 | **FAIL**: 96 of 99 passed, 3 timed out (9.3). 0 lines with `ERROR: AddressSanitizer`, 0 with `runtime error:` |
| 6. Rerun of each failed test, once | 33 (three) | 8, 8, 8 | **FAIL** again, each on the same time limit. The failures are not flaky |
| 7. TSan, build | 40, 41 | 0, 0 | Built |
| 7. TSan, the concurrent test | 42 | 0 | **PASS**: 1 of 1, 3.50 s |
| 7. TSan, all but the vectors and replays | 43 | 0 | **PASS**: 96 of 96, 22.58 s; the slowest test 12.83 s. 0 lines with `WARNING: ThreadSanitizer` in either log |
| 8. Fuzz build and corpus replay | 50, 51, 52 | 0, 0, 0 | **PASS**: 2 of 2 replays |
| 8. `fuzz_json_parser`, 10 minutes | 53 | 0 | **PASS**: `Done 3104497 runs in 601 second(s)`, 5,165 runs per second, peak 481 MB, no artifact, 50 seeds |
| 8. `fuzz_merkle_proof`, 10 minutes | 53 | 0 | **PASS**: `Done 4338017 runs in 601 second(s)`, 7,217 runs per second, peak 500 MB, no artifact, 18 seeds |

The fuzz harnesses are built with Clang and run with ASan and UBSan.

### 9.3 The ASan failure

Step 32 ran `ctest --preset asan` on the GCC-built tree for 22 minutes 34 seconds.

| Test | Plain build | ASan, step 32 | ASan with only the fake stack off | TSan |
|---|---|---|---|---|
| `Property.MerkleProofsVerifyForRandomSizesUpTo4096` | 3.30 s | **timeout, 300.10 s** | 7.71 s | 12.83 s |
| `VerificationConcurrent.SharedInputsVerifyIdenticallyOnEveryThread` | 0.64 s | **timeout, 300.12 s** | 1.48 s | 3.49 s |
| `GoldenVectors.MatchGenerator` | 0.24 s | **timeout, 120.07 s** | 0.52 s | not in step 43 |
| `Merkle.EveryInclusionProofVerifiesForSizesUpTo70` | 0.58 s | 267.23 s | 1.33 s | 2.36 s |
| `Security.SaltsAreUniqueAcross100000Records` | 0.31 s | 207.46 s | 0.75 s | 1.79 s |
| `Canonical.RejectsBuiltValuesAboveTheDocumentLimit` | 0.08 s | 106.04 s | 0.22 s | 0.66 s |
| `Property.CanonicalizationIsIdempotentAndMemberOrderIndependent` | 0.01 s | 4.53 s | 0.14 s | 0.05 s |

**The cause, as far as it is established.** Session 1 ran diagnostics outside the runbook, on the kept `asan` tree, changing no file. They are diagnostics, not step results, and they do not turn step 32 into a pass.

- One option of the `asan` test preset carries the whole cost: `detect_stack_use_after_return=1`, ASan's "fake stack". On the canonicalization test the preset's options give 4,394 ms; the same options with that one set to `0` give 18 ms. Changing how allocation stack traces are captured (`malloc_context_size`, `fast_unwind_on_malloc`) changes nothing measurable. This session's first hypothesis, the allocation stack capture, was wrong.
- With only that option off, the three tests that timed out pass with exit 0 and no report (the middle column for the first two; `evidence_vectors --check` in 0.55 s for the third).
- **Supplementary run:** the whole suite on the same tree with only that option off: `100% tests passed, 0 tests failed out of 99`, 13.96 s, 0 ASan or UBSan error lines.
- The runtime is the system `libasan.so.8` that comes with GCC 13.3.0.
- An existing sensor test binary, built by ASan on 2026-12-07 and run against the same runtime, shows normal overhead with the fake stack on: 104 ms against 71 ms, and 108 ms against 99 ms. So the runtime is not slow for all code.
- Clang's ASan with the fake stack on ran the two corpus replays of step 52 in 0.03 s each. They exercise little code.

**Not established** (tracked as DC-VAL-007, recorded in coordination records not yet published). Why GCC's fake stack costs the evidence tests a factor of several hundred on this guest. Whether x86-64 shows it. Clang's ASan does not show the cost on the full suite in this guest (9.6). Guest memory and competing work are ruled out: 1,593 MiB was available and nothing else was running during the first timed-out test.

**Two defects in the runbook, both this session's** (related items of DC-VAL-007; a documents-only revision of the runbook is owed).

1. `--timeout 600` (steps 32 and 42) and `--timeout 900` (step 43) have no effect. The build gives every discovered evidence test a `TIMEOUT` property of 300 s, and 120 s to the vector and replay tests; `ctest --timeout` only sets the limit of tests that have none.
2. Sections 6 and 7 do not name a compiler, so the lab used its default, GCC. Hosted CI builds the sanitizer jobs with `clang-18`. The ASan and TSan results of sections 6 and 7 are therefore GCC results. The Clang results are section 8's and the supplementary runs of 9.6.

### 9.4 Deviations from the runbook

All are in the run's own notes.

| Deviation | Detail | Approved by |
|---|---|---|
| Disk precondition | The guest had 5,348,749,312 bytes free at the start, below the 6 GiB precondition. Steps 10 to 12 ran in that state. From step 13 on, 7,761,707,008 bytes were free, after the coordinator moved two historical build trees out of the guest | Daniel (DEC-1D-154, DEC-1D-155) |
| Build trees removed in sequence | `build/ci-linux`, `build/tsan` and `build/fuzz` were each removed after their section passed, with their size, configuration, compiler, test log, dependency log and executable digests saved first. `build/asan` is kept, because its section failed. Section 11's size line reports the saved sizes: 246,040,706, 398,101,676, 198,523,791 and 220,741,651 bytes for `ci-linux`, `asan`, `tsan` and `fuzz` | Daniel (DEC-1D-154) |
| Reruns of section 10 | Done as written. They go through `ctest`, so they hit the same limits and add no test output | In the runbook |
| Diagnostics | The option comparison, the three single-test runs, the supplementary suite and the sensor comparison of 9.3. Labelled as diagnostics in the run record | Session 1's call, within the validation authorization |

The 6 GiB precondition was a margin chosen without a Linux measurement. The four trees together measured 1.06 GB.

### 9.5 What this run shows, and what it does not

It shows, on Linux ARM64 at `d5301e0`:

- The 162 fixture files and 68 corpus files are byte-identical to what the Linux build of the generator produces, and equal to the Mac's.
- The 99 native tests pass in the plain build.
- TSan (GCC) reports nothing on the 96 tests of step 43, the concurrent test included.
- Ten minutes of fuzzing per harness under Clang's ASan and UBSan found nothing.
- ASan and UBSan (GCC) report nothing on the 96 tests that finished with the preset's options, and nothing on all 99 with the fake stack off.

It does not show:

- An ASan pass as the runbook defines it. Step 32 failed.
- Stack-use-after-return checking for the three tests that timed out.
- The sanitizer jobs of hosted CI. The supplementary runs of 9.6 use the same compiler and options on ARM64; they are not the runbook's steps and not a hosted run.
- Anything on x86-64.
- The contract tests on Linux.
- Hosted CI. NOT RUN.

Publication was conditional on a successful Linux validation. That condition is not met as written, so nothing was replayed onto the candidate and nothing was pushed. What happens next is the owner's decision. That decision is in 9.7.

### 9.6 Supplementary runs with Clang 18, as hosted CI builds the sanitizer jobs

After the runbook's sections, Session 1 built two more trees from the same clean checkout of `d5301e0` with `CC=clang-18 CXX=clang++-18`, in separate directories, and ran the test commands of steps 32 and 43 on them with the presets' own options passed by hand. No file changed. These are supplementary steps outside the runbook, proposed by this session and run on Session 1's call. They are not steps 32, 42 or 43, and step 32 stays a FAIL.

| Steps | What | Exit | Result |
|---|---|---|---|
| 60, 61 | Configure and build `build/asan-clang` with the `asan` preset; the cache shows `/usr/bin/clang++-18`, Clang 18.1.3 | 0, 0 | Built |
| 62 | The 99 evidence tests with `ASAN_OPTIONS=strict_string_checks=1:detect_stack_use_after_return=1:check_initialization_order=1:strict_init_order=1` and `UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1`, the fake stack **on** | 0 | **PASS**: `100% tests passed, 0 tests failed out of 99`, 19.07 s. 0 lines with `ERROR: AddressSanitizer`, 0 with `runtime error:`. Slowest: the Merkle property test 11.37 s, the concurrent test 2.28 s |
| 70, 71 | Configure and build `build/tsan-clang` with the `tsan` preset; Clang 18.1.3 | 0, 0 | Built |
| 72 | The 96 tests of step 43 with `TSAN_OPTIONS=halt_on_error=1:second_deadlock_stack=1` | 0 | **PASS**: `100% tests passed, 0 tests failed out of 96`, 20.87 s, the concurrent test included (3.03 s). 0 lines with `WARNING: ThreadSanitizer` |

Both trees were removed after their steps passed, with their records saved (269,214,002 and 160,330,604 bytes). The run record's `SHA256SUMS` keeps the state at the end of section 11; a second list, `SHA256SUMS.after-supplementary`, covers all 96 top-level files, and this session checked it on the private copy (96 of 96; its digest is `9eabb04ebf6e98ea352028d3a34ca40f56b2ac035a345c0a7dab0a537dc3fc44`).

What follows from them:

- With the compiler and the options of hosted CI's sanitizer jobs, ASan and UBSan report nothing on all 99 tests and TSan reports nothing on its 96, on Linux ARM64, at the unchanged candidate. Stack-use-after-return checking was on, so the three tests that timed out under GCC are covered here.
- The fake-stack cost belongs to GCC 13.3.0's ASan in this guest. Clang's ASan runs the same tests with the same option in normal time.
- That hosted CI on x86-64 will behave like Clang on ARM64 is an inference until a hosted run shows it.
- Whether these results satisfy the ASan condition for publication, with step 32 recorded as failed, is the owner's decision. This record does not claim the gate passed.

### 9.7 The owner's decision of 2026-12-22

This session put two options to Daniel after the run. Option A: keep `d5301e0` unchanged, record step 32 as failed, and accept the Clang 18 sanitizer runs as the sanitizer evidence for publication. Option B: change the candidate so that the GCC step passes, which would make a new candidate and a new run of the affected sections. Daniel approved option A (DEC-1D-156, recorded in coordination records not yet published).

What the decision fixes:

- **The tested implementation revision is `d5301e0191f3b4d2e65c9fa47aa51bb2ac9b62cc`.** Every result in this section belongs to that commit. Commits after it on the candidate branch change documents only, so the branch tip that is published is a later commit with the same library, schemas, vectors, build files and workflows. `git diff --stat d5301e0 <tip> -- . ':(exclude)docs'` prints nothing when that holds, and the publication checks test it.
- **Step 32 stays FAIL.** It is an owner-approved deviation from the validation as the runbook defined it. The outcome is not relabelled here or anywhere else.
- **The accepted sanitizer evidence, and its scope.** Step 62 (ASan and UBSan, Clang 18.1.3, `AGENTFORGE_SANITIZE=address;undefined`, the `asan` test preset's own options with the fake stack on, all 99 evidence tests, no report), step 72 (TSan, Clang 18.1.3, 96 tests, no warning), steps 42 and 43 (TSan, GCC), the two fuzz runs of step 53, and the GCC suite with the fake stack off as a supplement. The scope is what ran: Linux ARM64, one guest, at `d5301e0`. Steps 62 and 72 are supplementary steps, outside the runbook as it stood at `d5301e0`. The coordinator compared the preserved configuration of step 62 with the `asan` presets at `d5301e0` and found the same sanitizers, options and test selection as step 32.
- **DC-VAL-007 stays open.** The cause of the GCC cost is not established. The implementation is not changed to work around it. If the investigation finds a defect in the implementation, the affected validation is reopened.
- **The runbook is corrected, documents only.** Revision 3 of `linux-validation-runbook.md` builds sections 6 and 7 with Clang 18, drops the `--timeout` options and bases the disk precondition on the measured sizes. Revision 2, the text at `d5301e0`, is the one this run used. Revision 3 has not been executed as written.

What the decision does not do:

- It does not accept Phase 2A. Acceptance is the owner's, after hosted CI.
- It does not say that GCC's ASan passes, or that anything passes on x86-64 or in hosted CI. Those are NOT RUN.
- It does not change the conditions for the push (DEC-1D-139 as amended, DEC-1D-146): 3A merged into `main` first, its CI run on `main` passed, and the coordinator's confirmation that 2A is compatible with the updated `main`.

| Sanitizer evidence at `d5301e0`, Linux ARM64 | Result |
|---|---|
| ASan and UBSan, GCC 13.3.0, the runbook's step 32 | **FAIL** (three time limits, no sanitizer report); kept as recorded |
| ASan and UBSan, Clang 18.1.3, step 62 | **PASS**, 99 of 99; accepted by the owner as the ASan evidence for publication, within its scope |
| TSan, GCC 13.3.0, steps 42 and 43 | **PASS**, 1 of 1 and 96 of 96 |
| TSan, Clang 18.1.3, step 72 | **PASS**, 96 of 96 |
| Fuzzing under ASan and UBSan, Clang 18.1.3, step 53 | **PASS**, 601 s per harness, no artifact |
| Any sanitizer on x86-64; hosted CI | **NOT RUN** |

## 10. Hosted CI and the merge, 2026-12-22

Sections 1 to 9 say that hosted CI and x86-64 are NOT RUN. That was true when they were written. This section is the later statement.

**What was built.** The pull request run built GitHub's merge commit `eea4f3d`, the head `843ee81` merged with `main` at `06e379d`. Its tree, `25558ba`, is the tree of the merge commit `cdbef49` on `main`, so both runs tested the same files. The engine, the evidence schemas, the vectors, `evidence-vectors.test.ts`, `CMakePresets.json` and `vcpkg.json` have no difference between the lab-tested `d5301e0` and `cdbef49`. The other differences outside `docs/` come from Phase 3A (PR #18) and the NATS start-up fix (PR #19).

| Run | Event | Jobs | Result |
|---|---|---|---|
| [51074821660](https://github.com/officialjwise/AgentForge/actions/runs/51074821660) | Pull request #21, head `843ee81` | 15 | **PASS**, 15 of 15, first attempt |
| [51079672578](https://github.com/officialjwise/AgentForge/actions/runs/51079672578) | Push to `main`, `cdbef49` | 15 | **PASS**, 15 of 15 |

The counts below are from the job logs of the pull request run (Ubuntu 24.04 hosted runners, x86-64). "Engine tests" are the tests named `EvidenceIntegrity.*`.

| Job | Compiler | Engine tests | All native tests |
|---|---|---|---|
| Native Linux (gcc-13) | GCC 13.3.0 | **PASS**, 99 of 99 | 960 passed, 2 skipped |
| Native Linux (clang-18) | Clang 18.1.3 | **PASS**, 99 of 99 | 960 passed, 2 skipped |
| Native sanitizers (asan) | Clang 18.1.3 | **PASS**, 99 of 99 | 960 passed, 2 skipped |
| Native sanitizers (tsan) | Clang 18.1.3 | **PASS**, 99 of 99 | 958 passed, 2 skipped |
| Evidence fuzz smoke | Clang 18.1.3, ASan and UBSan | **PASS**, 383,350 and 655,310 runs, 61 s each | not applicable |
| Website and tokens (contract tests, Node) | not applicable | **PASS**, 150 of 150 in `evidence-vectors.test.ts`, 306 of 306 in `packages/contracts` | not applicable |

The two skipped tests belong to ForgeSensor. They need private lab evidence that a hosted runner does not have.

**What this adds.** On x86-64 Linux the library passes its golden-vector tests with two compilers, and the TypeScript implementation passes the same vectors, for the first time on Linux (NFR-FOR-001). The engine's tests are clean there under ASan, UBSan and TSan with Clang.

**What it does not change.**

- Step 32 of the lab run stays FAIL (sections 9.3 and 9.7). GCC's ASan was not run in hosted CI, and DC-VAL-007 stays open.
- The fuzzing is a smoke run of about a minute per harness. The 10-minute sanitized runs exist for Linux ARM64 only (step 53).
- The clock fields stay provisional (DEC-1D-120).
- Phase 2A is not formally accepted. A merge and a green CI are not the acceptance, which is the owner's. (Added 2026-12-28: since 2026-12-26 it is accepted for development only. [Terms, and what is missing](../../planning/current.md#accepted-for-development-only).)

## 11. Corrective change of 2026-12-23

A traceability review after the merge compared the requirements with the tests one by one. It found that an earlier summary had claimed too much: six requirements of Phase 2A are not met in full. The owner then accepted Phase 2A as a development baseline for Phase 2B, with these gaps open, and authorized this change (DEC-1D-180, recorded in coordination records not yet published). **That is a conditional development acceptance. It is not the final acceptance of Phase 2A.** Step 32 of the lab run stays FAIL, the clock fields stay provisional (DEC-1D-120), and the custody of production keys stays open (OD-07).

### 11.1 What was missing, and what this change does

| Requirement | Gap | This change | What stays open |
|---|---|---|---|
| FR-FOR-002 | Signatures are not verified at ingestion, because ingestion does not exist | Nothing | The sensor does not sign its own batches before Phase 2C. An unsigned batch is refused unless the vault was set up to accept it, and is then marked `unverified`. The custody of production keys is an open question that has to be settled before production; it does not block development (OD-07). Phase 2B verifies every signed batch at ingestion ([PR #39](https://github.com/officialjwise/AgentForge/pull/39), merge `3bc977a1`) (DC-EVD-010) |
| FR-EVD-001 | The field list in the [API conventions](../../api/conventions.md) section 9 did not match schema 1.0 | The list is complete, and a test compares it with the schema, null rules included | Nothing: merged on 2026-12-23 ([PR #33](https://github.com/officialjwise/AgentForge/pull/33), merge `c0dabe7a`); not formally accepted (DC-EVD-011) |
| FR-EVD-002 | The tenant is not derived from the authenticated source | Nothing | Nothing for the development vault: Phase 2B takes the tenant from the enrollment of the authenticated collector ([PR #39](https://github.com/officialjwise/AgentForge/pull/39), merge `3bc977a1`). A batch that names a tenant itself is refused, and the refusal is recorded (`ReasonsTest.EveryOneIsGivenAndRecorded`). The run with the live sensor is Phase 2C (DC-EVD-012) |
| FR-EVD-005 | No fixture populated `actor`, `workload`, `resource_refs` or a correlation ID | Two golden envelopes with their signed records and manifests: every field populated, and the workload only | Merged on 2026-12-23 ([PR #33](https://github.com/officialjwise/AgentForge/pull/33), merge `c0dabe7a`); not formally accepted (DC-EVD-013). The development vault fills these fields from what the event states: the workload from the sensor, all of them from another source, and null where the event states nothing, except `identity_resolution_method`, which then says `unknown`. The tests show it for the workload, `run_id` and `trace_id` (`EnvelopeBuilderTest.TheWorkloadIsWhatTheEventStates`, `EnvelopeBuilderTest.AnotherSourceStatesItsIdentityMembersByName`; [PR #39](https://github.com/officialjwise/AgentForge/pull/39), merge `3bc977a1`). Nothing compares a stored envelope with its event again; that belongs to the verifier of Phase 2C (DC-EVD-016) |
| FR-EVD-006 | No test showed that a raw evidence reference needs an authorization | `check_envelope_values` refuses the reference unless the caller's policy authorizes it | Phase 2B leaves raw capture out, and the authorization that a reference needs is not built. Phase 2B calls the check on every envelope before it is stored (`native/forge-forensics/src/submission.cpp`, line 523 at `913315f7`). The vault itself always writes null there, so the check is a second barrier: with a deliberate mistake in the code that writes the envelope, it refused the record. Test: `IngestorTest.ARawReferenceIsNeverTakenFromWhatASourceSays` ([PR #78](https://github.com/officialjwise/AgentForge/pull/78), merge `913315f7`) (DC-EVD-014) |
| FR-EVD-007 | Schema 1.0 accepts values that stand in for unknown | The same check refuses them when a record is accepted ([ADR-0026](../../adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md) section 1A) | Nothing for the development vault: it is the same call. Test: `IngestorTest.AValueThatStandsInForUnknownIsRefusedAndRecorded` ([PR #78](https://github.com/officialjwise/AgentForge/pull/78), merge `913315f7`) sends a stand-in for `boot_id`, `observed_time_utc` and `run_id` through ingestion. Only the library's tests cover the other fields. That is enough here, because one call checks them all (DC-EVD-015) |

The last column was updated on 2026-12-25. Everything else in this section is as of 2026-12-23, unless it names a later date.

**In plain words, on 2026-12-25,** for the six requirements whose state changed with Phase 2B. For them, nothing in Phase 2A itself is missing. No status changes with this list.

- **FR-FOR-002, signatures:** signing, changing and revoking keys, and checking every signed batch when it arrives are done; the live sensor's batches are unsigned today, so a vault takes them only when it is set up to, and marks them `unverified`, until the sensor signs them in Phase 2C; where the production keys are kept has to be decided by the owner before production and is then built in Phase 9B.
- **FR-EVD-002, whose evidence it is:** the development vault takes the tenant from the enrolled collector, and it refuses and records a batch that names a tenant itself; what is still missing is the same proof with the live sensor, in Phase 2C.
- **FR-EVD-003, source and order:** the fields exist, are checked and are filled when evidence arrives; the sensor's own link from each record to the one before it is still missing, stays null until then, and belongs to Phase 2C.
- **FR-EVD-005, who did it and in which run:** the fields exist, and the development vault fills them with what the event states and leaves the rest null, or `unknown` for the way an identity was found; what is still missing is a check that compares a stored record with its event again, in the verifier of Phase 2C.
- **FR-EVD-006, separate fields and raw evidence:** the fields are separate, and the vault never takes a reference to raw evidence from what a source says: it writes null there, and a second check refuses an envelope that names one; nothing is missing for Phase 2, which leaves raw evidence out, so the field stays null, but a later phase that wants to set it, for example Phase 8A for the redacted raw reports of its scans, needs the authorization first, and that is not built.
- **FR-EVD-007, unknown stays null:** in the development vault, a value that only stands in for "unknown" is refused and recorded when evidence arrives; nothing is missing there, and the production vault of Phase 9B has to make the same check.

No schema, no released snapshot and no earlier golden vector changed. The check is separate from decoding and from verification: a record that was signed earlier with such a value stays readable and verifiable. The compatibility assessment is in ADR-0026 section 1A.

Two further gaps were found while writing this and are registered, not fixed: DC-EVD-016 and DC-EVD-017 in the [deferred capabilities register](../../planning/deferred-capabilities.md). On 2026-12-25: the comparison of DC-EVD-016 is still missing (Phase 2C). Phase 2B makes the check of DC-EVD-017 for events of the sensor: it compares `collector_id`, `boot_id`, `stream_epoch` and the sequence. A test shows it for each of the four, in the first record of a batch (`IngestorTest.AnEventThatNamesAnotherPlaceThanItsRecordIsRefusedAndRecorded`, [PR #82](https://github.com/officialjwise/AgentForge/pull/82), merge `2b6f7799`).

### 11.2 Results

On the Mac of section 1, on the tree of the commit that adds this section, on 2026-12-23.

| Check | Result |
|---|---|
| Golden vectors regenerated, then compared | **PASS**. 169 fixture files: the earlier 162 unchanged, 7 new |
| Engine tests (`EvidenceIntegrity.*`) | **PASS**, 103 of 103 (99 before) |
| All native tests | **PASS**, 953 passed and 2 skipped of 955. The two need private lab evidence |
| Contract tests, Node | **PASS**, 399 of 399, 222 of them in `evidence-vectors.test.ts` |
| Values a receiver refuses, in both implementations | **PASS**, 62 cases: 49 refused as stand-ins, 1 refused raw reference, 12 accepted |
| Contracts typecheck, Prettier on the changed files | **PASS** |
| `clang-format`, `clang-tidy` 18 on the four changed native files | **PASS**, after six style findings were corrected |
| Native portability check, secret scan of the change | **PASS** |
| ASan, UBSan, TSan; Linux; x86-64 | **NOT RUN** here. Hosted CI on the pull request covers them |

The first run of the contract tests failed one of 399: two of the new cases had the same name. The name was corrected and the vectors were generated again.

The 62 cases are chosen examples. They show that both implementations apply the same rules to them. They do not show that every value which could stand in for unknown is recognized.
