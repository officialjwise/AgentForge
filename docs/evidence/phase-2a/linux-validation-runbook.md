# Phase 2A: Linux validation runbook

**For:** Session 1, which owns the lab and its schedule. **Written by:** the Phase 2A session, on the Mac, on 2026-12-21. **Revised:** 2026-12-22, after the first Linux run. This is revision 3 (section 12).

**Status: revision 2 was executed once; this revision has not been executed as written.** Session 1 ran revision 2, the text at commit `d5301e0`, in the lab on 2026-12-22. The results are in section 9 of the evidence record, [README.md](README.md). That run was also the first test of the runbook, and it found three defects in it. This revision corrects them and changes nothing else that produces a result:

- Sections 6 and 7 now build with Clang 18, the compiler of hosted CI's sanitizer jobs. Revision 2 named no compiler, so the lab used its default, GCC.
- The `--timeout` options of steps 32, 42 and 43 are removed. They had no effect.
- The disk precondition of section 3 is based on the sizes measured in that run.

Sections 4, 5 and 8 are as they ran, or as they were skipped, on 2026-12-22. Sections 6 and 7 in their revised form have not run. The nearest evidence is that run's supplementary steps 60 to 62 and 70 to 72: the same compiler, presets, options and tests, in separately named build trees, with the presets' sanitizer options passed by hand.

**What a run of this runbook can show.** That the 2A library builds on Ubuntu 24.04 `aarch64`, reproduces all 162 golden files byte for byte, passes its tests plainly, under ASan with UBSan and under TSan, and survives 10 minutes of sanitizer-backed fuzzing per harness. It is a **local Linux result on one ARM64 guest**. It does not replace hosted CI (section 9), and it says nothing about x86-64. The sanitizer results are Clang 18 results; the plain build of section 4 is a GCC result.

## 1. Rules for this run

- Session 1 schedules it, after the VM is recovered and when no other lab work is running. The 2A session does not start the VM, connect to it or compete for it.
- No `sudo`, no package installation, no kernel or system change, no BPF. Everything runs as the non-root user. A missing tool is recorded as **BLOCKED**; it is not installed.
- One build job (`--parallel 1`), `VCPKG_MAX_CONCURRENCY=1`. The guest has 2 vCPUs and about 1.9 GiB of memory, with no swap.
- A separate checkout and separate build directories. The sensor checkout `~/src/AgentForge` and its `build/` trees are not touched.
- A failure is recorded as it happened. No flag, timeout, test filter or sanitizer option is changed to obtain a pass (section 8).
- All data is synthetic: generated fixtures, public test-key labels, fuzz inputs. No log from this run contains a secret or personal data.

## 2. Commit identity

Run exactly one commit: the **validation commit** named in the handoff `docs/planning/handoffs/2026-12-21-phase-2a-round-2-handoff-for-session-1.md`. Do not run a branch name.

The validation commit of the run of 2026-12-22 is `d5301e0191f3b4d2e65c9fa47aa51bb2ac9b62cc`. It contains revision 2 of this runbook, not this one. Commits after it on the candidate branch change documents only, this file among them, so a later run of this revision on `d5301e0` tests the same library, schemas and vectors. The owner approved the corrections as a documents-only change that keeps revision 2 and its results as they are (DEC-1D-156, recorded in coordination records not yet published). The first revision was written against `738a4b4`, which is no longer a commit to run: the second review round changed the library, the schemas and the golden vectors after it (evidence record, section 8).

On the Mac, in the repository (Session 1 runs this; it pushes to the lab's bare repository only, never to GitHub):

```bash
SHA=<the 40-character validation commit from the handoff>
LOCAL=<the local branch that holds it, from the handoff>
BRANCH="lab/2a-validation-$(printf %s "${SHA}" | cut -c1-12)"
git merge-base --is-ancestor "${SHA}" "${LOCAL}" && echo "the commit is on the branch"
# Nothing but documents may differ between the validation commit and the branch tip:
git diff --stat "${SHA}" "${LOCAL}" -- native packages cmake CMakeLists.txt CMakePresets.json vcpkg.json .github
GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" \
  git push -q agentforge-lab:src/AgentForge.git "${SHA}:refs/heads/${BRANCH}"
```

The lab branch is named after the commit, so that a later validation of another commit is a new branch and never needs a forced update. `LOCAL` is `feat/2a-evidence-envelope` for the reviewed local history and `publish/2a-evidence-envelope` for the publication candidate; the handoff says which commit to run. The two histories carry the same 2A files, but the candidate starts from the published `main`, so they are different commits and are never mixed in one record.

In the lab, create the separate checkout as a detached Git worktree of the existing clone, so that no objects are duplicated and the sensor checkout keeps its own commit:

```bash
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab "set -eu
  cd ~/src/AgentForge && git fetch -q origin '${BRANCH}'
  test ! -e ~/src/AgentForge-2a
  git worktree add -q --detach ~/src/AgentForge-2a '${SHA}'
  cd ~/src/AgentForge-2a
  test \"\$(git rev-parse HEAD)\" = '${SHA}' && test -z \"\$(git status --short)\" && echo checkout-ok
  git rev-parse HEAD:packages/contracts/fixtures/evidence HEAD:native/evidence-integrity/fuzz/corpus"
```

Expected tree IDs (the fixtures since `7026f15`; the corpus unchanged since `c226440`):

| Path | Tree ID |
|---|---|
| `packages/contracts/fixtures/evidence` | `d29ce11a96ccdd1b7b5e3e47bc89b624bb4d6689` |
| `native/evidence-integrity/fuzz/corpus` | `c706a28fdbbef0e96b63daf2b503a780954fbf28` |

If `~/src/AgentForge-2a` already exists, stop and ask Session 1 what it is. If a tree ID differs, stop: the commit is not the one this runbook describes.

Every later command runs in the lab, in `~/src/AgentForge-2a`, in one shell that has this environment:

```bash
cd ~/src/AgentForge-2a
export VCPKG_ROOT="$HOME/vcpkg" VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1
export RUN="$HOME/agentforge-lab-runs/$(date -u +%Y%m%dT%H%M%SZ)-2a-validation"
mkdir -p "$RUN" && git rev-parse HEAD > "$RUN/commit.txt"
EVIDENCE_TARGETS="evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof"

# Runs one step, keeps its output, and records name, exit status and UTC times.
step() {
  name="$1"; shift
  start="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  "$@" > "$RUN/$name.log" 2>&1; status=$?
  printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$status" "$start" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$RUN/summary.tsv"
  echo "$name exit=$status"
  return "$status"
}
```

## 3. Preconditions (read-only)

```bash
{
  hostname; uname -m; uname -r; . /etc/os-release && echo "$PRETTY_NAME"
  free -m; df -h "$HOME"; nproc
  gcc --version | head -1; g++ --version | head -1; clang-18 --version | head -1
  cmake --version | head -1; ninja --version; git -C "$VCPKG_ROOT" rev-parse HEAD
  command -v setarch sha256sum
  ls "$(clang++-18 -print-runtime-dir)" 2>&1 | grep -E 'fuzzer|asan|ubsan' || echo "clang runtimes: not found"
  command -v node pnpm || echo "node or pnpm: not found"
  grep -E ' (install|upgrade) ' /var/log/dpkg.log | tail -20
  pgrep -fl 'cmake|ninja|ctest|vcpkg|collector|fuzz_' || echo "no build or test running"
} > "$RUN/environment.txt" 2>&1; cat "$RUN/environment.txt"
```

Continue only if all of these hold. Otherwise stop and record which did not.

| Check | Needed | If not |
|---|---|---|
| Host | `agentforge-lab`, `aarch64`, Ubuntu 24.04 | Stop: wrong target |
| Memory available | At least 1,200 MiB | Stop; try again when the guest is idle |
| Disk free in `$HOME` | At least 2 GiB. Four build trees are created. Measured in this guest on 2026-12-22 at `d5301e0`: `ci-linux` 246 MB, `asan` 269 MB and `tsan` 160 MB with Clang 18, `fuzz` 221 MB, together 0.90 GB; the run directory was 9 MB. The GCC `asan` and `tsan` trees of that run were 398 MB and 199 MB. 2 GiB is about twice the measured need; the factor is a margin, not a measurement | Stop; free space is Session 1's decision |
| Other work | No build, test or collector running | Wait |
| vcpkg baseline | Equal to `builtin-baseline` in `vcpkg.json` | Stop |
| `setarch`, `sha256sum` | Present | The sanitizer and fuzz steps (6 to 8) are **BLOCKED** without `setarch`; step 4 without `sha256sum` |
| Clang 18 and its runtimes | `clang-18` present; `libclang_rt.fuzzer` and `libclang_rt.asan` for `aarch64` listed | Sections 6, 7 and 8 are **BLOCKED**. They are not run with GCC in their place (section 6) |
| No sanitizer tree from another compiler | `build/asan` and `build/tsan` do not exist in this checkout | Stop. A tree configured earlier keeps its compiler, whatever `CC` says. Removing it is Session 1's decision |
| `node`, `pnpm` | Present, with a populated store | Step 5 is **NOT RUN** in the lab |
| `dpkg.log` | Read it. The guest's unattended upgrades changed GCC and libbpf on 2026-12-19 | Record the versions actually used; do not compare with an older run without saying so |

## 4. Plain build, native tests and the 162 golden files

Compiler: the default, GCC 13.

```bash
step 10-configure  cmake --preset ci-linux
step 11-build      cmake --build --preset ci-linux --parallel 1 --target $EVIDENCE_TARGETS
step 12-tests      ctest --preset ci-linux -R '^EvidenceIntegrity\.' --output-on-failure
grep -E 'tests passed|tests failed' "$RUN/12-tests.log"
```

Expected: `100% tests passed, 0 tests failed out of 99`. The 99 include `EvidenceIntegrity.GoldenVectors.MatchGenerator` and the two corpus replays.

Then the golden vectors on their own, three ways:

```bash
# (a) The generator compares what it builds in memory with every checked-in file.
step 13-vectors-check build/ci-linux/native/evidence-integrity/evidence_vectors \
  --check packages/contracts native/evidence-integrity/fuzz/corpus
cat "$RUN/13-vectors-check.log"

# (b) Regenerate into a scratch tree and compare per-file SHA-256 lists.
mkdir -p "$RUN/regen/contracts/fixtures" "$RUN/regen/corpus"
cp -R packages/contracts/fixtures/sensor "$RUN/regen/contracts/fixtures/"
step 14-vectors-write build/ci-linux/native/evidence-integrity/evidence_vectors \
  --write "$RUN/regen/contracts" "$RUN/regen/corpus"
list() { (cd "$1" && find . -type f \( -name '*.json' -o -name '*.canonical' \) | LC_ALL=C sort | xargs sha256sum); }
list packages/contracts/fixtures/evidence        > "$RUN/fixtures.checked-in.sha256"
list "$RUN/regen/contracts/fixtures/evidence"    > "$RUN/fixtures.regenerated.sha256"
corpus() { (cd "$1" && find . -type f ! -name .gitattributes | LC_ALL=C sort | xargs sha256sum); }
corpus native/evidence-integrity/fuzz/corpus     > "$RUN/corpus.checked-in.sha256"
corpus "$RUN/regen/corpus"                       > "$RUN/corpus.regenerated.sha256"
wc -l < "$RUN/fixtures.checked-in.sha256"; wc -l < "$RUN/corpus.checked-in.sha256"
diff "$RUN/fixtures.checked-in.sha256" "$RUN/fixtures.regenerated.sha256" && echo fixtures-identical
diff "$RUN/corpus.checked-in.sha256" "$RUN/corpus.regenerated.sha256" && echo corpus-identical

# (c) One number to compare with the Mac.
sha256sum "$RUN/fixtures.checked-in.sha256" "$RUN/corpus.checked-in.sha256"
```

Expected:

| Check | Expected |
|---|---|
| (a) | `evidence_vectors: 162 fixture files and 68 corpus files match`, exit 0 |
| (b) | 162 and 68 lines; `fixtures-identical`; `corpus-identical` |
| (c) fixtures list | `379e5b9cdea222572f8dc678d60e0fa76b97b5e95c49778a28cc4c6a4e5cf14a` (computed on the Mac from the same tree) |
| (c) corpus list | `b5a206af2d6cb626f0e988f26bb00c29ee818ec91fb7dd4902608f8e4e22cf75` |

A difference in (a) or (b) means that Linux `aarch64` and macOS `arm64` do not produce the same bytes. That is a gate failure for NFR-FOR-001. Keep both lists and the regenerated tree, and name the first differing file.

## 5. Contract tests (TypeScript), only if the lab already has Node

The TypeScript reference recomputes the vectors and the chain, stream, checkpoint and policy outcomes without the C++ library, and checks the negative vectors with its own strict parser. Run it in the lab only if `node` and `pnpm` exist and `pnpm install --frozen-lockfile --offline` succeeds from the store already on the guest. Do not download packages for it.

```bash
step 20-pnpm-install pnpm install --frozen-lockfile --offline
( cd packages/contracts && step 21-contracts-tests pnpm exec vitest run && step 22-contracts-typecheck pnpm run typecheck )
```

Expected: `Tests 306 passed (306)` in 10 files; typecheck exit 0. If Node is absent, record **NOT RUN (no Node toolchain in the lab)**. Hosted CI runs these tests on Linux in any case.

## 6. ASan and UBSan

One combined preset: a result here is a result for both sanitizers. Compiler: Clang 18, as in the `native-sanitizers` job of hosted CI.

```bash
step 30-asan-configure env CC=clang-18 CXX=clang++-18 cmake --preset asan
grep -E '^CMAKE_CXX_COMPILER:' build/asan/CMakeCache.txt | tee "$RUN/30-asan-compiler.txt"
step 31-asan-build     cmake --build --preset asan --parallel 1 --target $EVIDENCE_TARGETS
step 32-asan-tests     setarch "$(uname -m)" -R ctest --preset asan -R '^EvidenceIntegrity\.' --output-on-failure
grep -E 'tests passed|tests failed' "$RUN/32-asan-tests.log"
grep -cE 'ERROR: AddressSanitizer|runtime error:' "$RUN/32-asan-tests.log"
```

Expected: the compiler line names `clang++-18`; 99 of 99; 0 lines with a sanitizer error. If the compiler line names anything else, stop before step 31: the result would not be the one this section describes. `setarch -R` switches off address-space randomization for the run, as the CI sanitizer jobs do.

**Sanitizer configuration.** It comes from the presets and is not changed for a run:

| Where | Setting |
|---|---|
| Configure preset `asan` | `AGENTFORGE_SANITIZE=address;undefined`, `Debug` |
| Test preset `asan` | `ASAN_OPTIONS=strict_string_checks=1:detect_stack_use_after_return=1:check_initialization_order=1:strict_init_order=1` |
| Test preset `asan` | `UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1` |
| Configure preset `tsan` (section 7) | `AGENTFORGE_SANITIZE=thread`, `Debug` |
| Test preset `tsan` (section 7) | `TSAN_OPTIONS=halt_on_error=1:second_deadlock_stack=1` |

**Time limits.** The limits that apply are the ones the build gives each test: 300 s for every discovered test, 120 s for the generator comparison and for each corpus replay. `ctest --timeout` sets a limit only for tests that have none, so it changes nothing here and this revision does not pass it. A test that reaches its limit is a FAIL (section 10).

**GCC is not part of this section.** On 2026-12-22 the same preset built with the guest's GCC 13.3.0 passed 96 of 99 tests and hit the time limit on three, with no sanitizer report; the cost came from `detect_stack_use_after_return=1` and is unexplained (evidence record, 9.3; DC-VAL-007, recorded in coordination records not yet published). That step is recorded as a FAIL and stays one. A GCC sanitizer build made for that investigation uses its own tree (`-B build/asan-gcc`) and is recorded as a diagnostic, never as step 32.

## 7. TSan, separately

TSan cannot be combined with ASan, so it has its own build tree. Compiler: Clang 18, as in section 6. The time limits are the tests' own, as in section 6.

```bash
step 40-tsan-configure  env CC=clang-18 CXX=clang++-18 cmake --preset tsan
grep -E '^CMAKE_CXX_COMPILER:' build/tsan/CMakeCache.txt | tee "$RUN/40-tsan-compiler.txt"
step 41-tsan-build      cmake --build --preset tsan --parallel 1 --target evidence_integrity_tests
step 42-tsan-concurrent setarch "$(uname -m)" -R ctest --preset tsan -R 'EvidenceIntegrity.*Concurrent' --output-on-failure
step 43-tsan-all        setarch "$(uname -m)" -R ctest --preset tsan -R '^EvidenceIntegrity\.' -E 'GoldenVectors|FuzzCorpusReplay' --output-on-failure
grep -cE 'WARNING: ThreadSanitizer' "$RUN/42-tsan-concurrent.log" "$RUN/43-tsan-all.log"
```

Expected: the compiler line names `clang++-18`; 0 lines with a ThreadSanitizer warning in either log. Step 42 is the required one: `EvidenceIntegrity.VerificationConcurrent.SharedInputsVerifyIdenticallyOnEveryThread`, 1 of 1. Step 43 runs the rest of the unit and property tests under TSan (96 tests; the generator and replay executables are not built in this tree). Record the two results separately.

## 8. Sanitizer-backed fuzzing, 10 minutes per harness

The `fuzz` preset builds with ASan, UBSan and libFuzzer, and needs Clang 18 with its runtimes (section 3).

```bash
export CC=clang-18 CXX=clang++-18
step 50-fuzz-configure cmake --preset fuzz
step 51-fuzz-build     cmake --build --preset fuzz --parallel 1 --target fuzz_json_parser fuzz_merkle_proof \
                         evidence_replay_json_parser evidence_replay_merkle_proof
step 52-fuzz-replay    setarch "$(uname -m)" -R ctest --preset fuzz -R '^EvidenceIntegrity\.FuzzCorpusReplay\.' --output-on-failure
unset CC CXX

for harness in json_parser merkle_proof; do
  case "$harness" in
    json_parser)  seeds=native/evidence-integrity/fuzz/corpus/json ;;
    merkle_proof) seeds=native/evidence-integrity/fuzz/corpus/merkle_proof ;;
  esac
  mkdir -p "$RUN/fuzz-$harness-corpus" "$RUN/fuzz-$harness-artifacts"
  step "53-fuzz-$harness" setarch "$(uname -m)" -R "build/fuzz/native/evidence-integrity/fuzz/fuzz_$harness" \
    -max_total_time=600 -rss_limit_mb=1024 -timeout=10 -print_final_stats=1 \
    -artifact_prefix="$RUN/fuzz-$harness-artifacts/" "$RUN/fuzz-$harness-corpus" "$seeds"
  grep -E '^stat::|^Done ' "$RUN/53-fuzz-$harness.log"
  ls -la "$RUN/fuzz-$harness-artifacts/"
done
```

Each harness passes when all of these hold: exit 0; `Done` after at least 600 seconds; the artifacts directory is empty (no `crash-`, `leak-`, `timeout-` or `oom-` file); the log has no `ERROR: AddressSanitizer`, no `runtime error:` and no `ERROR: libFuzzer`. Record `stat::number_of_executed_units`, `stat::average_exec_per_sec`, `stat::peak_rss_mb` and the number of seed inputs (50 for `json`, 18 for `merkle_proof`). New inputs stay in `$RUN`; nothing is added to the checked-in corpus.

`-rss_limit_mb=1024` leaves little room on a 1.9 GiB guest. If a harness is killed (exit 137) with no artifact, that is memory pressure in the guest, not a finding: record **BLOCKED**, and let Session 1 decide whether to rerun with nothing else in the guest. Do not lower the limit and call the result a pass.

The two Mac runs of 2026-12-21 (34,651,186 and 35,407,267 executions, section 3 of the evidence record) had no sanitizer. They are not a substitute for this step and are not to be merged with its numbers.

## 9. What stays open after a clean run

A clean run of sections 4 to 8 gives a **local Linux `aarch64` result**. The Phase 2A gate also needs hosted CI on the pushed commit, which no session may start before the push is authorized (DEC-1D-116):

| Hosted CI job (`.github/workflows/ci.yml`) | What it adds |
|---|---|
| `native-linux` (GCC 13 and Clang 18) | Build and tests on x86-64 Linux, and with them the golden-vector comparison on a second architecture |
| `native-sanitizers` (`asan`, `tsan`; Clang 18) | The sanitizers on x86-64 |
| `native-fuzz-smoke` and `evidence-fuzz-smoke` | The harnesses under sanitizers on x86-64 (60 seconds each; the 10-minute requirement is met by section 8 or by a longer CI run) |
| `web` (`pnpm typecheck`, `pnpm test`) | The contract tests and the TypeScript reference on Linux |
| `native-format`, `native-lint`, `secrets`, `licenses` | Formatting, clang-tidy, the secret pattern scan and the license inventory, on the pushed tree |

The `evidence-fuzz-smoke` job has never run: it was written without `actionlint`, which is not installed on the Mac, so its first hosted run is also its first syntax check.

Report the lab result and the CI result in separate rows. Neither one may be written as covering the other.

## 10. Failure handling

| What happens | Label | What to do |
|---|---|---|
| A precondition of section 3 fails | BLOCKED | Stop before building. Record which |
| Configure or build fails | FAIL | Keep the log. Do not edit the checkout. Report the first error with its file and line to the 2A session |
| A test fails | FAIL | Keep the log. Rerun that one test once with `--output-on-failure` to capture output, not to get a pass; record both runs. A test that fails once and passes once is a finding, reported as flaky |
| A test reaches its time limit with no sanitizer report | FAIL | Keep the log and the build tree. Record the same test's time in the plain build of step 12. A rerun through `ctest` meets the same limit. The limit and the sanitizer options are not changed to obtain a pass; a run with other options is a diagnostic, recorded as one |
| The golden vectors differ | FAIL | Keep both SHA-256 lists and `$RUN/regen`. Name the first differing file |
| A sanitizer reports | FAIL | Keep the full report. It names the test or input and a stack. Do not add a suppression |
| A fuzz harness writes an artifact | FAIL | Keep the artifact (it is generated bytes, not sensitive). Reproduce once: `setarch "$(uname -m)" -R build/fuzz/native/evidence-integrity/fuzz/fuzz_<harness> <artifact>`, and keep that output |
| A step is killed (exit 137) or the guest runs out of memory | BLOCKED | Record free memory before and after. Do not raise guest memory or add swap without the owner |
| A tool is missing | BLOCKED | Record it. Installing a package needs the owner |
| A step was skipped | NOT RUN | Say why |

In every case the run directory is kept as it is, and later steps that do not depend on the failed one may still run. A failed or blocked step is never left out of the record.

## 11. Recording and clean-up

```bash
cat "$RUN/summary.tsv"
( cd "$RUN" && find . -maxdepth 1 -type f ! -name SHA256SUMS | LC_ALL=C sort | xargs sha256sum > SHA256SUMS )
du -sh "$RUN" build/ci-linux build/asan build/tsan build/fuzz
```

Artifacts, all under `$RUN` in the guest:

| File | Content |
|---|---|
| `commit.txt` | The commit that ran |
| `environment.txt` | Host, kernel, toolchain, memory, disk, recent package changes |
| `summary.tsv` | One line per step: name, exit status, start and end in UTC, command |
| `NN-<step>.log` | Complete output of each step |
| `fixtures.*.sha256`, `corpus.*.sha256` | Per-file digests of the checked-in and regenerated vectors |
| `regen/` | The regenerated vectors |
| `fuzz-<harness>-corpus/`, `fuzz-<harness>-artifacts/` | New fuzz inputs; crash artifacts, if any |
| `SHA256SUMS` | Digests of the top-level files above |

Session 1 copies the directory to the Mac (without `regen/` and the fuzz corpora unless a failure needs them) and decides where the sanitized record goes; the 2A convention is `docs/evidence/phase-2a/lab-runs/<run name>/` with `summary.tsv`, `environment.txt`, the `.sha256` lists, the final lines of each log and `SHA256SUMS`. The record states: the commit, the guest (`aarch64`, kernel, compilers actually used), each step's label and exit status, and that it is a lab result.

Clean-up is Session 1's decision and is not part of the validation: `git -C ~/src/AgentForge worktree remove ~/src/AgentForge-2a` removes the checkout and its build trees; `$RUN` is kept until the record is written.

## 12. Revisions of this runbook

| Revision | Where | What |
|---|---|---|
| 1 | Written against `738a4b4` | The first text. Never executed. Superseded when the second review round changed the library and the vectors |
| 2 | The text at `d5301e0` | Executed once, by Session 1, on 2026-12-22 on `d5301e0` (evidence record, section 9). Sections 6 and 7 named no compiler and ran with GCC 13.3.0; step 32 failed on three time limits |
| 3 | This text, a documents-only change after `d5301e0` | Sections 6 and 7 build with Clang 18 and check the compiler line; the `--timeout` options are removed; the disk precondition is 2 GiB, from measured sizes; a precondition and a failure row are added for what the run met. Not executed as written |

In the record of 2026-12-22, steps 30 to 43 are GCC results and steps 60 to 72 are the Clang results. In a record made with this revision, steps 30 to 43 are Clang results. A record always names the revision it ran.

Two things the run of 2026-12-22 did by the owner's approval are not written into the steps above, because the measured sizes make them unnecessary: the removal of each build tree after its section passed, and the saving of each tree's size, configuration, compiler, test log and executable digests before removal (DEC-1D-154). If a later run has less than 2 GiB free, that procedure needs Session 1's decision again.
