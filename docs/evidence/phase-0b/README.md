# Phase 0B evidence: engineering foundation

This file records what was actually run for Phase 0B, where it ran and what it returned. Every number below is copied from real command output on 2026-12-07. Each row names its environment: the Mac, the lab (`agentforge-lab`) or hosted CI. Nothing in this file is kernel evidence: Phase 0B builds no BPF program, so no result here says anything about live collection.

Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)).

## 1. Environments

| Item | Mac | Lab (`agentforge-lab`) |
|---|---|---|
| Role | Authoring and portable builds; the authoritative working copy | Native Linux validation, non-root only |
| Operating system | macOS 26.5.1 (build 25F80), `arm64` | Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Compilers | Apple Clang 17.0.0.17000319 | GCC 13.3.0, Clang 18.1.3 |
| Build tools | CMake 4.0.3, Ninja 1.13.2 | CMake 3.28.3, Ninja 1.11.1 |
| Format and lint | Homebrew LLVM 18.1.8 (`clang-format`, `clang-tidy`, keg-only), ShellCheck 0.12.0 | Not installed, by decision (DEC-0B-06) |
| vcpkg | `~/vcpkg` at baseline `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31` | `~/vcpkg` at the same baseline, no remote ([linux-validation.md](../../operations/linux-validation.md), section 4.4) |
| Node.js and pnpm | 22.23.5 (nvm), 10.28.0 | Not used |
| User | Daniel's account | `officialjwise`, uid 1000; no sudo used |

Hosted CI (GitHub Actions, `ubuntu-24.04`, x86-64) did not run any job. It is **BLOCKED** by a GitHub organization billing restriction that Daniel confirmed on 2026-12-07: see section 7.

## 2. Commits

| Commit | Content |
|---|---|
| `82ce75c` | Sensor process event contract v1 (draft), synthetic fixtures, shared expectations, contract tests |
| `bb8924f` | Root CMake project, presets, vcpkg manifest, `native/forge-sensor` portable core and its GoogleTest suite, clang-format and clang-tidy configuration, VS Code files |
| `57d76e0` | `scripts/verify-ebpf-env.sh`, its tests and fixtures, native CI jobs |
| `6a2e88a` | C++ module scanning turned off (REC-0B-07), contract drift check with the frozen v1.0 snapshot, dependency SBOM step |
| `5ea4878` | Dependency license inventory check (FR-SEC-004) |
| `b73bbd5` | The owner's license exception approvals in `scripts/license-policy.json` (DEC-0B-14); no other file |

The final validation in sections 3 and 4 ran on the code of `5ea48781c480fb7245acf7930a59c605ada88163`. The documentation commits after it change only Markdown files; `git diff --stat 5ea4878 <head> -- . ':!*.md'` prints nothing for them. The one exception is `b73bbd5`, which changes only `scripts/license-policy.json` to record the owner's license decisions; the license checks were re-run on it (section 3, last table).

## 3. Mac results (code of `5ea4878`)

All commands run from the repository root, with Node.js from `nvm use`, `VCPKG_ROOT="$HOME/vcpkg"` for native steps and `/opt/homebrew/opt/llvm@18/bin` on `PATH` for clang-format and clang-tidy.

| Check | Command | Exit | Result | Real output |
|---|---|---|---|---|
| Frozen-lockfile install | `pnpm install --frozen-lockfile --offline` | 0 | PASS | Lockfile matches every manifest; nothing fetched |
| Root check (format, lint, typecheck, unit tests, website build) | `pnpm check` | 0 | PASS | Prettier: "All matched files use Prettier code style!"; `packages/ui` 40 of 40, `packages/contracts` 78 of 78, `apps/website` 24 of 24 tests; 41 of 41 static pages; 52 s |
| Contract tests | `pnpm --filter @agentforge/contracts test` | 0 | PASS | 2 files, 78 passed (78) |
| Contract type check | `pnpm --filter @agentforge/contracts typecheck` | 0 | PASS | No errors |
| License checker tests | `node --test scripts/tests/check-licenses.test.mjs` | 0 | PASS | 10 tests, 10 pass, 0 fail |
| License inventory, npm packages | `pnpm licenses list --json > <file>` then `node scripts/check-licenses.mjs --pnpm <file>` | 1 | FAIL, by design until Daniel decides the exceptions | 405 checked, 400 allowed, 5 awaiting owner approval (section 5) |
| License inventory, native ports | `node scripts/check-licenses.mjs --vcpkg-installed build/dev/vcpkg_installed` | 0 | PASS | 4 checked, 4 allowed: `gtest`, `nlohmann-json`, `vcpkg-cmake`, `vcpkg-cmake-config` |
| Native `dev` preset, empty build directory | `cmake --preset dev && cmake --build --preset dev && ctest --preset dev` | 0, 0, 0 | PASS | 0 compiler warnings; "100% tests passed, 0 tests failed out of 31"; configure 11 s, build 36 s, tests 3 s |
| Native `release` preset, empty build directory | same with `release` | 0, 0, 0 | PASS | 0 compiler warnings; 31 of 31; configure 14 s, build 23 s, tests 1 s |
| Native `asan` and `tsan` presets | `ctest --preset asan`, `ctest --preset tsan` | not 0 | **BLOCKED** | Earlier in the session: ASan test discovery times out and the TSan test binary crashes with signal 11. A hello-world fails the same way with Apple Clang 17 and Homebrew LLVM 18 on macOS 26.5.1, so the cause is the OS or toolchain, not AgentForge code (REC-0B-08). The lab runs both presets (section 4) |
| clang-format 18 | `git ls-files -z 'native/*.cpp' 'native/*.hpp' \| xargs -0 clang-format --dry-run --Werror` | 0 | PASS | 12 files, no change needed |
| clang-tidy 18 | `git ls-files -z 'native/*.cpp' \| xargs -0 -n 1 clang-tidy -p build/dev --quiet --extra-arg-before=-nostdinc++ --extra-arg-before=-isystem/opt/homebrew/opt/llvm@18/include/c++/v1` | 0 | PASS | 6 files, 0 findings. The extra arguments work around the macOS 26 SDK's libc++ ([DEVELOPMENT.md](../../../DEVELOPMENT.md), section 11.2) |
| ShellCheck | `shellcheck scripts/verify-ebpf-env.sh scripts/tests/verify-ebpf-env.test.sh scripts/tests/fixtures/verify-ebpf-env/*.sh` | 0 | PASS | No findings |
| Script tests | `bash scripts/tests/verify-ebpf-env.test.sh` | 0 | PASS | "181 passed, 0 failed, 0 skipped" |
| Script default mode, `VCPKG_ROOT` unset | `bash scripts/verify-ebpf-env.sh` | 2 | PASS (expected) | `vcpkg` reported `missing`; exit 2 means the portable build is not ready |
| Script default mode, `VCPKG_ROOT` set | `VCPKG_ROOT="$HOME/vcpkg" bash scripts/verify-ebpf-env.sh` | 1 | PASS (expected) | `portable_build_ready: available`, `ebpf_build_ready: unsupported` (macOS, by design), `ebpf_live_ready: not_verified` |
| VS Code launch configuration "forge_sensor_tests (dev, CodeLLDB)" | Manual, in VS Code | none | **NOT RUN** | Needs Daniel to start it once; the configuration was checked by reading it |

**Re-run after the owner's license decisions.** Daniel approved the three license exceptions on 2026-12-07 (DEC-0B-14). Commit `b73bbd5c969ee6596631d5f3636adf940ca8a090` records them in `scripts/license-policy.json` and changes nothing else; `git diff --stat 5ea4878 b73bbd5 -- . ':!*.md'` lists only that file. The checks below ran on the Mac at that commit, from 12:43:48 to 12:43:56 UTC, with a clean working tree apart from Daniel's own uncommitted edit to `prompts/11a-design-system-forge-web.md`. The native builds were not re-run: the policy file is not a build input.

| Check | Command | Exit | Result | Real output |
|---|---|---|---|---|
| License checker tests | `node --test scripts/tests/check-licenses.test.mjs` | 0 | PASS | 10 tests, 10 pass, 0 fail |
| License inventory, npm packages | `pnpm licenses list --json > <file>` then `node scripts/check-licenses.mjs --pnpm <file>` | 0 | PASS | 405 checked, 400 allowed, 5 approved exception; "every license is allowed or approved" |
| License inventory, native ports | `node scripts/check-licenses.mjs --vcpkg-installed build/dev/vcpkg_installed` | 0 | PASS | 4 checked, 4 allowed |
| Formatting | `pnpm format:check` | 0 | PASS | "All matched files use Prettier code style!" |

## 4. Lab results (exact commit `5ea4878`)

**Source transfer.** The Mac pushed the commit into the lab's bare repository and the lab checkout fetched it from there, as in [linux-validation.md](../../operations/linux-validation.md), section 7. No GitHub credential is on the guest. Before the run, the checkout was detached at `5ea48781c480fb7245acf7930a59c605ada88163` with a clean `git status`.

**Run.** One SSH session ran a script from the Mac's scratch directory (`ssh agentforge-lab 'timeout 5400 bash -s' < lab-final.sh`) from 10:46:14 to 10:52:32 UTC. It checked the host, user, SHA and clean state, exported `VCPKG_ROOT=$HOME/vcpkg VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1`, and then, for each preset, removed `build/<preset>` and ran `cmake --preset <p>`, `cmake --build --preset <p> --parallel 1` and `ctest --preset <p>`. The sanitizer tests ran as `setarch "$(uname -m)" -R ctest --preset <p>` (DEC-0B-11). Every step had a `timeout`. Overall exit 0.

| Step | Compiler | Exit (configure, build, test) | Result | Real output |
|---|---|---|---|---|
| Script default mode | | 0 | PASS | `portable_build_ready: available`, `ebpf_build_ready: available`, `ebpf_live_ready: not_verified` |
| Script `--json` | | 0 | PASS | Same three values; `script_version` 0.1.0 |
| Script tests | | 0 | PASS | "180 passed, 0 failed, 1 skipped"; the skipped test is shellcheck, which is not installed in the lab |
| `ci-linux` (warnings as errors) | GCC 13.3.0 | 0, 0, 0 | PASS | 0 compiler warnings; 31 of 31; build 50 s |
| `ci-linux` | Clang 18.1.3 | 0, 0, 0 | PASS | 0 compiler warnings; 31 of 31; build 69 s |
| `linux-integration` (eBPF prerequisites check, no BPF target) | GCC 13.3.0 | 0, 0, 0 | PASS | 0 compiler warnings; 31 of 31; build 109 s |
| `asan` (AddressSanitizer and UBSan) | Clang 18.1.3 | 0, 0, 0 | PASS | 31 of 31; 0 sanitizer reports; build 60 s |
| `tsan` (ThreadSanitizer) | Clang 18.1.3 | 0, 0, 0 | PASS | 31 of 31; 0 sanitizer reports; build 34 s |

Configure took 1 to 9 seconds per preset because vcpkg restored GoogleTest and nlohmann-json from its binary cache (`~/.cache/vcpkg`). The Mac ran its own builds during part of this window, so the lab build times are indicative only. Guest memory available: 1.6 GiB before and 1.5 GiB after. Disk: 24 GB available before and after; build trees 180 MB.

Earlier lab runs in this session:

| Commit | Result |
|---|---|
| `57d76e0` | `linux-integration` with GCC: PASS (31 of 31, 0 warnings, build 45 s; configure reported "eBPF build prerequisites found: /usr/bin/clang (bpf target), libbpf 1.3.0, libelf 0.190"). Every Clang configure failed in CMake's Threads check because CMake 3.28 scans C++20 sources for modules and the lab has no `clang-scan-deps` (REC-0B-07). Fixed in `6a2e88a` |
| `6a2e88a` | All five runs above PASS: 31 of 31 each, 0 warnings, no sanitizer report; script exit 0; script tests 180 passed, 1 skipped |

## 5. Contracts, licenses and secrets

**C++ and TypeScript agree on every fixture.** The GoogleTest suite and the Vitest suite both check the valid fixture and all 26 invalid fixtures against the shared `packages/contracts/fixtures/sensor/expectations.json`. A deliberate change of one expected error code in that file (`duplicate_key` to `malformed_json`) made the Vitest run fail with exactly one test ("invalid/duplicate-key.jsonl reports exactly the expected errors", 1 failed, 43 passed at that time); the file was then restored byte for byte. Every fixture record carries `source_kind: synthetic_fixture`.

**Contract drift check** (`packages/contracts/test/contract-compat.test.ts`, NFR-EVD-001), mutation run on a copy of the schema and the snapshot, both restored byte for byte afterwards:

| Change made | Expected | Vitest exit | Result |
|---|---|---|---|
| `cgroup_id` type narrowed from string-or-null to string in the current schema | Rejected as incompatible | 1 (1 failed, 32 passed) | PASS |
| Compatible new optional field in the current schema, no new snapshot | Rejected: "add the next minor snapshot" | 1 | PASS |
| The released v1.0 snapshot edited | Rejected: pinned SHA-256 mismatch | 1 | PASS |
| Annotation-only change (a description) | Accepted | 0 (33 passed) | PASS |

**License check** (FR-SEC-004). Three deliberate faults were put into `scripts/check-licenses.mjs`, one at a time: a pending exception treated as approved; the unknown-license guard removed; a compound license accepted when any part is allowed instead of every part. The first and third made the tests fail. The second survived, so a test was strengthened to assert the failure reason; after that it failed too. Final suite: 10 of 10 on the unchanged script.

npm packages outside the permissive list. At `5ea4878` they awaited Daniel's decision and the npm check failed by design; Daniel approved all three exceptions on 2026-12-07 (DEC-0B-14), and the check passes at `b73bbd5` (section 3):

| Package | License | Note | Decision |
|---|---|---|---|
| `axe-core` 4.14.1, `@axe-core/playwright` 4.14.1 | MPL-2.0 | Accessibility checks in the website's end-to-end tests; not distributed | Approved |
| `lightningcss` 1.33.0 and its platform binary (`lightningcss-darwin-arm64` on the Mac) | MPL-2.0 | CSS engine of Tailwind CSS 4, run at build time; not part of the built website | Approved |
| `@img/sharp-libvips-darwin-arm64` 1.3.5 (platform binary of sharp, an optional dependency of Next.js 16) | LGPL-3.0-or-later | The website uses no image optimization, but the standalone build copies sharp and libvips into `apps/website/.next/standalone`, and the root `Dockerfile` copies that folder into its runtime image (REC-0B-13) | Approved with a condition: unmodified use for development, builds and hosting that J-Wise Tech Solutions operates; an LGPL compliance review before any artifact containing libvips is distributed to anyone else |

The Linux runner resolves the platform binaries for its own platform, so their names differ there.

**Secret scan.** The CI pattern scan (seven credential formats, [threat model](../../security/threat-model.md) AR-0B-01) found no match in the tracked files at `5ea4878` (`git grep` exit 1, no match) or in the untracked working-tree files (excluding `node_modules`, `build` and `.next`). The full history scan covered all 17 commits in all local refs at that time: 0 matching lines. A positive control in a scratch repository outside AgentForge, with a synthetic key assembled at run time, was detected by the same command (exit 1), and a clean file passed (exit 0). The scan finds only these patterns; it is not a dedicated secret scanner.

## 6. Script safety

The default mode must never run `sudo`, a network command, a package manager, `mount` or vcpkg, and must not write outside its output. Test group 7 checks this with stand-in commands that log every call and with watched directories that must stay unchanged; test group 9 checks every generate-mode path rule. Three deliberate faults were put into copies of the script, one at a time:

| Fault | Failing assertions | Result |
|---|---|---|
| A `sudo -n true` call at the start of the host checks | "7 safety: no sudo, network, package, mount or vcpkg command ran" | PASS (detected) |
| A temporary file written and removed in `$TMPDIR` | "7 safety: nothing in tmp modified" | PASS (detected) |
| The `..` refusal removed from generate mode | "9 refuses '..' in a relative path (exit 64)" and "9 nothing created for the '..' paths" | PASS (detected) |

`--generate-vmlinux` itself was **not run** in the lab: it needs Daniel's authorization and belongs to Phase 1B.

## 7. Hosted CI

**BLOCKED: GitHub organization billing restriction.** Daniel confirmed the cause on 2026-12-07 (REC-0B-12): a payment problem outside the project restricts GitHub Actions for the organization. No job has run, so there is no CI result to report, passing or failing. Every GitHub Actions run of this repository so far ended in `startup_failure` before any job started (REC-0A-11). `gh run list` on 2026-12-07 showed the latest two: the push run for `fed0522` on `main` (02:38:46 UTC, REC-0B-09) and a pull request run for `2d14a73` (02:38:47 UTC). The 0B jobs (`secrets`, `licenses`, `native-format`, `native-lint`, `native-linux`, `native-sanitizers`, `native-linux-integration-compile`, `verify-ebpf-env`, and `native-macos` by manual dispatch) are configured and pinned by commit SHA, but none has executed. Nothing in this file counts as a CI result. The pull request stays open until the required jobs pass (DEC-0B-05).

## 8. Not run, blocked and not applicable

| Item | Label | Reason |
|---|---|---|
| Mac `asan` and `tsan` | BLOCKED | macOS 26.5.1 sanitizer runtime fault (REC-0B-08) |
| Hosted CI, including x86-64 Linux builds | BLOCKED | GitHub organization billing restriction, confirmed by Daniel on 2026-12-07 (REC-0B-12); every run ends in `startup_failure` (REC-0A-11) |
| LLDB launch in VS Code | NOT RUN | Manual check by Daniel |
| `--generate-vmlinux` in the lab | NOT RUN | Needs owner authorization; Phase 1B |
| Website end-to-end suite (Playwright) | NOT RUN in 0B | 0B changed no website file; the only shared change is new `pnpm-lock.yaml` entries for `packages/contracts`. `pnpm check` rebuilt the website, and CI runs the suite once it can start |
| Live kernel tests (load, attach, events, detach) | NOT APPLICABLE | No BPF program exists in Phase 0B |
| Owner-reported reference smoke tests (2026-12-06) | Cited only | Historical, outside the repository, not run by this session ([CLAUDE.md](../../../CLAUDE.md), section 4) |

## 9. Lab cleanup checklist

- [x] No BPF program or link was built, loaded or attached; none exists in this repository.
- [x] No `sudo`, no privileged step, no package installed by the session. Daniel installed `zip` and `unzip` on 2026-12-07 for the vcpkg bootstrap.
- [x] No snapshot was created, restored or deleted.
- [x] No temporary credential was created; the guest holds no GitHub credential.
- [x] No workload, cgroup or spool was created. What remains is build output and logs: `~/src/AgentForge/build` (180 MB), `~/vcpkg` and `~/.cache/vcpkg`, and the logs `~/lab-final-5ea4878-*` (19 files) and `~/lab-final-*` from the `6a2e88a` run. Only this sanitized summary is in Git.
- [x] Guest memory and disk recorded after the run (section 4).
- [ ] VM powered off: **not done**. The VM was left running; powering it off is Daniel's decision (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`).

## 10. Reproduce

```bash
# Mac, from the repository root
nvm use
pnpm install --frozen-lockfile
pnpm check
node --test scripts/tests/check-licenses.test.mjs
bash scripts/tests/verify-ebpf-env.test.sh
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev && cmake --build --preset dev && ctest --preset dev

# Lab: push the exact commit and build it (linux-validation.md sections 7 and 11)
SHA=$(git rev-parse HEAD); BRANCH=$(git rev-parse --abbrev-ref HEAD)
GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" \
  git push -q agentforge-lab:src/AgentForge.git "${SHA}:refs/heads/${BRANCH}"
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "set -eu; cd ~/src/AgentForge && git fetch -q origin '${BRANCH}' && git checkout -q --detach '${SHA}' \
   && test -z \"\$(git status --short)\" \
   && export VCPKG_ROOT=\"\$HOME/vcpkg\" VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1 \
   && rm -rf build/ci-linux && cmake --preset ci-linux && cmake --build --preset ci-linux --parallel 1 && ctest --preset ci-linux"
```

## Addendum: hosted CI after the repository transfer (2026-12-07)

This record is unchanged above. Hosted CI, recorded here as BLOCKED by the organization billing restriction, ran after the repository moved to `officialjwise/AgentForge` (ADR-0013). PR #3 passed all 11 jobs on head `1e86e2b` (run 47893384926) after two CI fixes (REC-MIG-01, REC-MIG-02) and merged as `7afebdb`; `main` at `7afebdb` passed (run 47895587560). Details: [migration handoff](../../planning/handoffs/2026-12-07-repository-migration-reconciliation.md), section 3.
