# Phase 1A evidence: ForgeSensor portable core

This file records what was actually run for Phase 1A, where it ran and what it returned. Every number below is copied from real command output on 2026-12-07. Each row names its environment: the Mac, the lab (`agentforge-lab`) or hosted CI. No row is a live kernel result: Phase 1A has no BPF program, and every sensor event in these runs is synthetic (`source_kind` `synthetic_fixture`).

Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)).

## 1. Environments

| Item | Mac | Lab (`agentforge-lab`) |
|---|---|---|
| Role | Authoring and portable builds; the authoritative working copy | Native Linux validation, non-root only |
| Operating system | macOS 26.5.1 (build 25F80), `arm64`, Apple M2, 8 cores, 8 GiB | Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, about 2 GiB (VirtualBox guest on the same Mac) |
| Compilers | Apple Clang 17.0.0 (clang-1700.3.19.1) | GCC 13.3.0, Clang 18.1.3 |
| Build tools | CMake 4.0.3, Ninja 1.13.2 | CMake 3.28.3, Ninja 1.11.1 |
| Format and lint | Homebrew LLVM 18.1.8 (`clang-format`, `clang-tidy`), ShellCheck, gitleaks | Not installed, by decision (DEC-0B-06) |
| vcpkg | `~/vcpkg` at baseline `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31` | Same baseline |
| Node.js and pnpm | 22.23.5 (`nvm use`), 10.28.0 | Not used |
| User | Daniel's account | `officialjwise`, uid 1000; no sudo used |

Hosted CI (GitHub Actions) did not run any job: **BLOCKED** by the GitHub organization billing restriction (REC-0B-12). See section 8.

## 2. Commits

Branch `feat/forgesensor-portable-core`, cut from `chore/phase-0b-engineering-foundation` at `fbe8326`.

| Commit | Content | Why it exists |
|---|---|---|
| `2706095` | The Phase 1A implementation: sensor core, mock library, tests, fuzz, bench, contracts, CI, license policy | |
| `ab8ec9c` | Rename two `hash` locals | Lab `ci-linux` with GCC 13 failed on `2706095` with `-Wshadow` (REC-1A-03) |
| `28b36bb` | Allocation test in its own executable, full allocator replacement; portability check also exempts `ebpf/` | Lab `asan` failed on `ab8ec9c`: 160 of 164 tests with `alloc-dealloc-mismatch` (REC-1A-06) |
| `0cf91a5` | Allocation test left out of ThreadSanitizer builds | Lab `tsan` build of `28b36bb` failed to link: TSan's runtime defines `operator new` (REC-1A-06). **Last code commit** |
| Documentation commit | Documentation and records only | No source, build, test, contract, script or workflow file changes after `0cf91a5`; the only file under `native/` that changes is `native/forge-sensor/README.md` (checked with `git diff --stat 0cf91a5 HEAD`) |

## 3. Mac results

| Check | Command | Commit | Exit | Result | Real output |
|---|---|---|---|---|---|
| Clean `dev` sequence (NFR-SEN-004) | `rm -rf build/dev && cmake --preset dev && cmake --build --preset dev && ctest --preset dev` | `0cf91a5` | 0 | PASS | 164 of 164; 0 `warning:` lines; 67 s |
| `bench` preset build and its tests | `cmake --preset bench && cmake --build --preset bench && ctest --test-dir build/bench` | `0cf91a5` | 0 | PASS | 164 of 164; 0 `warning:` lines |
| clang-tidy 18, every native `.cpp` (39 files) | `git ls-files -co --exclude-standard -z 'native/*.cpp' \| xargs -0 -n 1 -P 2 clang-tidy -p build/bench --quiet` plus the two macOS `--extra-arg-before` options (`DEVELOPMENT.md` 11.2) | working tree of `2706095` | 1, then 0 | FAIL, then PASS | First full run: 10 findings, all in the new bench sources (unused range-for variable, `auto *` qualification); fixed before `2706095`. Files changed later (`ids.cpp`, `allocation_test.cpp`) re-checked: 0 findings |
| clang-format 18 | `git ls-files -co --exclude-standard -z 'native/*.cpp' 'native/*.hpp' \| xargs -0 clang-format --dry-run --Werror` | `0cf91a5` | 0 | PASS | No diff |
| Portability check (NFR-SEN-007) | `bash scripts/check-native-portability.sh` | `0cf91a5` | 0 | PASS | "no operating-system headers in portable ForgeSensor sources". In a scratch repository a planted `#include <unistd.h>` in `src/` was reported (exit 1) and planted headers under `ebpf/` and `linux/` were ignored |
| `pnpm check` (format, lint, typecheck, tests, website build) | `nvm use && pnpm check` | `0cf91a5` code, rerun on the final documentation tree | 0 | PASS | `packages/ui` 40, `packages/contracts` 90 (3 files), `apps/website` 24 tests |
| License checker tests | `node --test scripts/tests/check-licenses.test.mjs` | `2706095` | 0 | PASS | 10 of 10 |
| Native license check (FR-SEC-004) | `node scripts/check-licenses.mjs --vcpkg-installed build/bench/vcpkg_installed` | `2706095` | 0 | PASS | 5 packages checked, 5 allowed: benchmark (Apache-2.0), gtest, nlohmann-json, vcpkg-cmake, vcpkg-cmake-config |
| Environment script tests (0B, unchanged) | `bash scripts/tests/verify-ebpf-env.test.sh` | `0cf91a5` | 0 | PASS | 181 passed, 0 failed, 0 skipped |
| ShellCheck | `shellcheck scripts/check-native-portability.sh` | `0cf91a5` | 0 | PASS | No finding |
| Workflow syntax | `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml'))"` | `0cf91a5` | 0 | PASS | Parses; 11 jobs including `native-fuzz-smoke` and `native-bench-build`. `actionlint` NOT RUN (not installed) |
| Secret scan of the staged implementation | `gitleaks git --pre-commit --staged --redact` and the CI pattern scan (`git grep --cached`) | `2706095` | 0, 1 | PASS | gitleaks "no leaks found"; pattern scan no match. A full-directory gitleaks run found 17 generic-key hits, all in the ignored Next.js build output `apps/website/.next` (generated preview keys), none in tracked or committed files |
| Mac sanitizers, rechecked once (REC-0B-08) | hello-world built with `xcrun clang++ -fsanitize=address` and `-fsanitize=thread` | not repository code | 137, 139 | BLOCKED | ASan hello-world hung and was killed after 20 s; TSan hello-world ended with SIGSEGV. Unchanged since 0B, so `ctest --preset asan` and `tsan` were not attempted on the Mac |

## 4. Lab results

**Source transfer.** For each commit, the Mac pushed the exact SHA into the lab's bare repository (`GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" git push -q agentforge-lab:src/AgentForge.git "<sha>:refs/heads/feat/forgesensor-portable-core"`) and the lab checkout fetched it, detached at that SHA. Every run checked the SHA and a clean `git status` first. No GitHub credential is on the guest.

**VM state.** `VBoxManage list runningvms` showed nothing at the start of the session, so the session started the existing VM headless (`VBoxManage startvm agentforge-lab --type headless`, exit 0); BatchMode SSH answered on the second attempt. Inventory before the runs: `agentforge-lab`, `aarch64`, `6.8.0-155-generic`, 1.6 GiB available, 24 GB disk free.

**Earlier runs that found defects.**

| Commit | Step | Exit | Result | Real output |
|---|---|---|---|---|
| `2706095` | `ci-linux`, GCC 13.3.0 | 1 | FAIL | `src/ids.cpp:111:17: error: declaration of 'hash' shadows a member of 'std::hash<agentforge::sensor::BootId>' [-Werror=shadow]` (and line 120) |
| `ab8ec9c` | `ci-linux`, GCC 13.3.0 | 0 | PASS | 164 of 164; 0 warnings |
| `ab8ec9c` | `ci-linux`, Clang 18.1.3 | 0 | PASS | 164 of 164; 0 warnings |
| `ab8ec9c` | `asan`, Clang 18.1.3 | 8 | FAIL | 160 of 164 failed: `AddressSanitizer: alloc-dealloc-mismatch (operator new vs free)` from the allocation test's `operator delete`; the 4 corpus tests passed |
| `28b36bb` | `asan`, Clang 18.1.3 | 0 | PASS | 164 of 164; 0 sanitizer reports |
| `28b36bb` | `tsan`, Clang 18.1.3 | 1 | FAIL | Link error: `multiple definition of 'operator new(unsigned long)'` and nine more forms, first defined in `libclang_rt.tsan_cxx-aarch64.a` |

**Final run on `0cf91a5`.** One SSH session ran a script from the Mac's scratch directory (`ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'timeout 10800 bash -s' < lab-1a.sh`). It refused to run unless the host was `agentforge-lab`, the user was not root, and the checkout was clean at the exact SHA. It exported `VCPKG_ROOT=$HOME/vcpkg VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1`, removed each `build/<preset>` first, built with `--parallel 1`, bounded every step with `timeout`, and ran sanitizer and fuzz processes under `setarch "$(uname -m)" -R`. It ran from 17:39:12 to 17:53:17 UTC; the Mac ran no build during the window except one clean `dev` build before the lab reached its benchmark step.

| Step | Compiler | Exit | Result | Real output | Time |
|---|---|---|---|---|---|
| `ci-linux` (warnings as errors) | GCC 13.3.0 | 0 | PASS | 164 of 164; 0 `warning:` lines | 74 s |
| `ci-linux` | Clang 18.1.3 | 0 | PASS | 164 of 164; 0 warnings | 87 s |
| `linux-integration` (eBPF prerequisite check, no BPF target) | GCC 13.3.0 | 0 | PASS | 164 of 164; 0 warnings | 138 s |
| `asan` (AddressSanitizer and UBSan), `setarch -R` | Clang 18.1.3 | 0 | PASS | 164 of 164; 0 sanitizer reports | 68 s |
| `tsan` (ThreadSanitizer), `setarch -R` | Clang 18.1.3 | 0 | PASS | 163 of 163 (allocation test not built under TSan); 0 sanitizer reports | 61 s |
| `fuzz` preset suite (ASan, UBSan, fuzzer instrumentation), `setarch -R` | Clang 18.1.3 | 0 | PASS | 164 of 164; 0 sanitizer reports | 94 s |
| libFuzzer runs, 60 s each | Clang 18.1.3 | 0, 0, 0 | PASS | Section 5 | 184 s |
| `bench` preset build and its tests | GCC 13.3.0 | 0 | PASS | 164 of 164; 0 warnings | 101 s |
| `forge_sensor_bench`, 5 repetitions | GCC 13.3.0 | 0 | PASS | Section 6 | 37 s |
| `scripts/verify-ebpf-env.sh` (read-only default mode) | | 0 | PASS | `portable_build_ready: available`, `ebpf_build_ready: available`, `ebpf_live_ready: not_verified` |  |

Times include configure, build and test; configure restored GoogleTest and nlohmann-json from the vcpkg binary cache, and the `bench` configure built Google Benchmark 1.10.0 from source once. The golden stream test passed in every configuration, so the pipeline output is byte-identical to the Mac's (NFR-SEN-010). Guest memory available: 1.6 GiB at start and end. Disk: 4.3 GB used at start, 4.8 GB at end (23 GB free).

## 5. Fuzzing

Lab, `0cf91a5`, `fuzz` preset (Clang 18.1.3, libFuzzer, ASan and UBSan), each harness under `setarch "$(uname -m)" -R` with `-max_total_time=60 -rss_limit_mb=1024 -timeout=10 -print_final_stats=1`, a fresh scratch directory as the first corpus argument (so new inputs never land in the checkout) and `-artifact_prefix` in the log directory outside the checkout.

| Harness | Seed corpus | Exit | Runs | Rate | Coverage at end | New inputs (scratch, discarded) | Crashes, leaks, timeouts | Result |
|---|---|---|---|---|---|---|---|---|
| `fuzz_raw_event_parser` | `corpus/raw_event`, 10 files | 0 | 1 478 784 | 24 242/s | cov 1623, ft 2512 | 202 | 0 | PASS |
| `fuzz_config_loader` | `corpus/config`, 4 files | 0 | 363 661 | 5 961/s | cov 3844, ft 14955 | 1393 | 0 | PASS |
| `fuzz_fixture_loader` | `corpus/fixture`, 3 files | 0 | 235 757 | 3 864/s | cov 3892, ft 17889 | 1498 | 0 | PASS |

Peak memory was 443 to 505 MB per run. The checkout stayed clean (`git status --short` empty after the run). The checked-in corpus is generated by `forge_sensor_corpus_generator` and checked by `FuzzCorpus.MatchesGenerator`; the `FuzzCorpusReplay.*` tests replay it on every platform, including the Mac. These are 60-second smoke runs, not a fuzzing campaign: longer runs are worth doing before the 1B parser sees kernel records.

## 6. Benchmarks

**What they are.** Portable microbenchmarks of the 1A code (NFR-SEN-009): parsing one raw record, rejecting a bad record, parsing plus normalizing, rendering one event as contract JSON, queue push and pop, a producer and a consumer thread through the queue, and the whole pipeline from the mock source to a counting sink. They measure the portable core on the machine that ran them. They are **not** sensor performance claims: there is no kernel path, ring buffer, real workload or transport yet, and NFR-SEN-001 (CPU, memory, latency percentiles and drops of the real sensor) stays with Phase 1B to 1D.

**Method.** `bench` preset (Release, Google Benchmark 1.10.0), `forge_sensor_bench --benchmark_repetitions=5 --benchmark_report_aggregates_only=true --benchmark_out=<file> --benchmark_out_format=json`. Tables show the median of 5 repetitions and the coefficient of variation (CV) of real time. `ParseAndNormalize` also reports per-item p50, p99 and maximum from `steady_clock` samples; on macOS that clock ticks in about 41.67 ns steps, so its p50 and p99 are quantized. The pipeline benchmark runs the 14-record fixture repeated 1000 or 10000 times through a queue of 4096 with `block_with_timeout`, and reports events per second and lost events.

**Mac** (Apple M2, macOS 26.5.1, Apple Clang 17, Release; load average 6.0, 9.6, 12.0 at the start; Daniel's other applications were running). Code: the working tree committed as `2706095`; the library changes after it rename two local variables and do not touch the benchmarked paths. JSON with the host name redacted: [`mac-bench.json`](mac-bench.json).

| Benchmark | Median real time | CV | Throughput (median) | Notes |
|---|---|---|---|---|
| `ParseExec` | 36.7 ns | 0.85 % | 27.3 M records/s | 360-byte exec record |
| `ParseRejectBadMagic` | 1.93 ns | 0.98 % | 521 M records/s | Rejected at the first check |
| `ParseAndNormalize` | 189 ns | 0.18 % | 5.32 M records/s | p50 167 ns, p99 208 ns, max 29.5 µs (CV of max 30 %) |
| `NormalizeToJson` | 2123 ns | 2.84 % | 474 k events/s | Contract JSON text |
| `QueuePushPop` | 21.0 ns | 2.80 % | 48.4 M items/s | One thread |
| `QueueProducerConsumer/1` | 85.0 ns | 18.60 % | 11.8 M items/s | Two threads, batch 1; noisy |
| `QueueProducerConsumer/64` | 2892 ns per batch | 7.96 % | 20.1 M items/s | |
| `QueueProducerConsumer/256` | 8221 ns per batch | 0.84 % | 20.2 M items/s | |
| `PipelineMockToCountingSink/1000` | 13.3 ms | 0.60 % | 1.05 M events/s | 14 000 events; 0 lost |
| `PipelineMockToCountingSink/10000` | 130 ms | 4.89 % | 1.07 M events/s | 140 000 events; 0 lost |

An earlier full run under heavier load (load average about 13) gave the same picture with slower numbers (for example `ParseAndNormalize` 246 ns, pipeline 0.91 M events/s); it is superseded by the table above and not committed.

**Lab** (`agentforge-lab`: VirtualBox guest with 2 vCPUs on the same M2 Mac, Ubuntu 24.04.5 `aarch64`, GCC 13.3.0, Release; load average 1.22, 1.10, 0.79 at the start; ASLR off as reported by the library). Commit `0cf91a5`. JSON: [`lab-bench.json`](lab-bench.json). Virtualization overhead and the host's own load are part of these numbers.

| Benchmark | Median real time | CV | Throughput (median) | Notes |
|---|---|---|---|---|
| `ParseExec` | 59.2 ns | 14.18 % | 16.9 M records/s | Noisy in the guest |
| `ParseRejectBadMagic` | 1.77 ns | 0.13 % | 564 M records/s | |
| `ParseAndNormalize` | 331 ns | 0.30 % | 3.02 M records/s | p50 292 ns, p99 333 ns, max 32.6 µs (CV of max 27 %) |
| `NormalizeToJson` | 971 ns | 0.34 % | 1.03 M events/s | Faster than the Mac: different standard library (libstdc++) and number formatting |
| `QueuePushPop` | 13.1 ns | 7.43 % | 76.1 M items/s | |
| `QueueProducerConsumer/1` | 273 ns | 4.12 % | 3.66 M items/s | Two threads on 2 vCPUs |
| `QueueProducerConsumer/64` | 3339 ns per batch | 0.47 % | 18.4 M items/s | |
| `QueueProducerConsumer/256` | 12941 ns per batch | 0.65 % | 17.1 M items/s | |
| `PipelineMockToCountingSink/1000` | 20.3 ms | 0.49 % | 689 k events/s | 0 lost |
| `PipelineMockToCountingSink/10000` | 204 ms | 0.36 % | 685 k events/s | 0 lost |

**Reading them.** Both machines ran the whole pipeline with 0 lost events at a queue capacity of 4096. Parse and normalize stay below 0.4 µs per record on both. None of this predicts the sensor's cost on a real kernel path; Phase 1B to 1D measure that (NFR-SEN-001).

## 7. Contracts

- Process event 1.1 and health 1.0 are frozen as `schemas/sensor/released/process-event.v1.1.schema.json` and `released/health.v1.0.schema.json`, pinned in `contract-compat.test.ts` (SHA-256 `1289e47d…0dda` and `cdbb61a5…623b`). The 1.0 snapshot is unchanged.
- The golden stream `fixtures/sensor/normalized/mock-stream.v1.jsonl` (14 records, `schema_version` 1.1) is byte-identical to the pipeline output on the Mac (Apple Clang) and in the lab (GCC 13 and Clang 18), and Vitest validates every line against the schema (NFR-SEN-010).
- A 1.0 record that uses a 1.1 field is rejected as `unknown_field` by both readers (`fixtures/sensor/invalid/v1-1-field-in-v1-0-record.jsonl`, DEC-1A-07).

## 8. Hosted CI

**BLOCKED: GitHub organization billing restriction** (REC-0B-12). No job has run for this branch, so there is no CI result, passing or failing. The new jobs (`native-fuzz-smoke`, `native-bench-build`) and the changed ones (`native-lint` now configures with benchmarks so clang-tidy sees the bench sources; `native-format` runs the portability check) are untested on GitHub. `libclang-rt-18-dev`, which the fuzz job installs, is the package that ships `libclang_rt.fuzzer-aarch64.a` in the lab (`dpkg -S`), so the package name is right for Ubuntu 24.04.

## 9. Not run, blocked and not applicable

| Item | Label | Reason |
|---|---|---|
| Hosted CI, including x86-64 Linux builds and the macOS job | BLOCKED | Billing restriction (REC-0B-12) |
| Mac `asan` and `tsan` | BLOCKED | macOS 26.5.1 sanitizer runtime fault, rechecked this session (section 3) |
| Mac fuzzing | NOT APPLICABLE | Apple Clang has no libFuzzer; the `fuzz` preset is Linux-only. Corpus replay runs on the Mac in every `ctest` |
| `actionlint` | NOT RUN | Not installed; no installation without approval |
| `release` preset on the Mac | NOT RUN separately | The `bench` preset is `release` plus benchmarks and ran the same 164 tests |
| Live kernel tests | NOT APPLICABLE | No BPF program in 1A |
| `--generate-vmlinux` | NOT RUN | Phase 1B, needs owner authorization |

## 10. Lab cleanup checklist

- [x] No BPF program or link was built, loaded or attached; none exists in this repository.
- [x] No `sudo`, no privileged step and no package installed. vcpkg built Google Benchmark 1.10.0 into the lab's build tree and binary cache, as `vcpkg.json` declares for the `bench` preset.
- [x] No snapshot was created, restored or deleted.
- [x] No temporary credential was created; the guest holds no GitHub credential.
- [x] No workload, cgroup or spool was created. Fuzz scratch directories were removed after each run; no crash artifact was written. What remains is build output (`~/src/AgentForge/build`, 810 MB), the vcpkg tree and cache, and the logs in `~/lab-runs/` (3.6 MB: `2706095`, `ab8ec9c`, `28b36bb` and `0cf91a5`). Only this sanitized summary and the benchmark JSON are in Git.
- [x] Guest memory and disk recorded after the run (section 4).
- [ ] VM powered off: **not done**. The session started the VM and left it running; powering it off is Daniel's decision (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`).

## 11. Reproduce

```bash
# Mac, from the repository root
nvm use && pnpm install --frozen-lockfile && pnpm check
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev && cmake --build --preset dev && ctest --preset dev
cmake --preset bench && cmake --build --preset bench
./build/bench/native/forge-sensor/bench/forge_sensor_bench --benchmark_repetitions=5 --benchmark_report_aggregates_only=true
bash scripts/check-native-portability.sh

# Lab: push the exact commit, then build and test it (DEVELOPMENT.md 11.5, linux-validation.md 7 and 11)
SHA=$(git rev-parse HEAD)
GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" \
  git push -q agentforge-lab:src/AgentForge.git "${SHA}:refs/heads/feat/forgesensor-portable-core"
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "cd ~/src/AgentForge && git fetch -q origin feat/forgesensor-portable-core && git checkout -q --detach ${SHA} && git status --short"
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  'cd ~/src/AgentForge && export VCPKG_ROOT="$HOME/vcpkg" VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1 && rm -rf build/tsan && timeout 3600 sh -c "CC=clang-18 CXX=clang++-18 cmake --preset tsan && cmake --build --preset tsan --parallel 1 && setarch \"\$(uname -m)\" -R ctest --preset tsan"; echo "exit=$?"'
```

## Addendum: hosted CI after the repository transfer (2026-12-07)

This record is unchanged above. Hosted CI, recorded here as BLOCKED by the organization billing restriction, ran after the repository moved to `officialjwise/AgentForge` (ADR-0013). PR #5 passed all 13 jobs, including `native-fuzz-smoke` and `native-bench-build`, on head `f1bba3e` (run 47897259361), after `main` (PR #3 and PR #4) was merged into it, and merged as `844ccf4`. Details: [migration handoff](../../planning/handoffs/2026-12-07-repository-migration-reconciliation.md), section 3.
