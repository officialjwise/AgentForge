# Phase 2A evidence: evidence envelope and integrity engine

This file records what was run for Phase 2A, where it ran and what it returned. Every number is copied from real command output of 2026-12-21. Sections 1 to 6 are the record of the original implementation and are kept as written, with its commits and outcomes. Section 7 is the review of the same day: what it found, what it corrected, and what was rerun on which tree. Where the two differ, section 7 is the later statement. Everything here is a **portable test** on one Mac. Nothing ran on Linux, in the lab or in hosted CI, and nothing has been pushed (DEC-1D-116). Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)).

**What this evidence shows and what it does not.** The library, the contracts and an independent TypeScript implementation agree byte for byte on every golden vector on this Mac. Every negative vector is rejected with its documented code, and the chain, checkpoint and policy scenarios give their documented outcomes. It does not show:

- the same on Linux or x86-64 (NFR-FOR-001 needs Linux CI);
- sanitizer-clean behaviour, which is blocked on this Mac;
- any property of stored, ingested or anchored evidence (2B and later).

A verified record shows that its content matches what its source signed. It does not show that the source told the truth (threat model R-01, R-02).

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
| Formatting (repository) | `node_modules/.bin/prettier --check .` | the final tree, including these docs | 0 | **PASS** |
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

