# Phase 2A evidence: evidence envelope and integrity engine

This file records what was run for Phase 2A, where it ran and what it returned. Every number is copied from real command output of 2026-12-21. Everything here is a **portable test** on one Mac. Nothing ran on Linux, in the lab or in hosted CI, and nothing has been pushed (DEC-1D-116). Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)).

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
| next commit | ADR-0024 to ADR-0026, the module README, this file |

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
- The TypeScript cross-check does not include a strict parser. Phase 3B needs one before TypeScript code canonicalizes untrusted input ([ADR-0024](../../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md)).
