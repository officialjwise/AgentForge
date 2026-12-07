# Handoff: 1A ForgeSensor portable core

| Field | Value |
|---|---|
| Date | 2026-12-07 (session end) |
| Phase or subphase | 1A (prompt: `prompts/01a-sensor-portable-core.md`) |
| Environment | macOS local (Daniel's Mac, VS Code, local Claude Code) and `agentforge-lab` over the binding SSH workflow (non-root only) |
| Branch | `feat/forgesensor-portable-core`, cut from `chore/phase-0b-engineering-foundation` at `fbe8326` (equal to its origin when cut and at session end) |
| Starting `main` SHA | Not the base: 1A is stacked on the 0B branch (DEC-0B-16) |
| Ending state | [PR #5](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/5) open against `chore/phase-0b-engineering-foundation`, **not merged**: hosted CI BLOCKED (billing). Lab VM left running |
| Model and effort used | `opus`, high effort, Claude Code in VS Code |

## 1. Scope executed and scope not executed

- Executed: the whole 1A prompt. The six interfaces and their portable implementations; wire layout v1 shared by C and C++ and a bounds-checked, allocation-free parser; process normalizer; typed IDs and clocks; static workload resolver with cgroup allowlist; per-stream sequencer and sequence tracker; bounded queue with three overflow policies; two-thread pipeline with drain deadline, restart and boot-change epochs; health snapshot contract 1.0; strict configuration; the mock source as a separate library with a deterministic fault plan; contract 1.1; unit, property, privacy and allocation tests; three libFuzzer harnesses with a generated corpus; Google Benchmark microbenchmarks; CI jobs; documentation and records.
- Deliberately not executed: anything Linux-specific (no eBPF program, no libbpf, no `vmlinux.h`, no privileged step), transport and spool (1D), merging (hosted CI is blocked), Phase 1B. PR #4 was not touched. Daniel's uncommitted `prompts/11a-design-system-forge-web.md` edit was never staged, stashed or reverted.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Branch from `main`, PR against `main` (01a section 20) | Stacked PR protocol in force while CI is blocked | Branch from the 0B tip, PR against the 0B branch (REC-1A-02, DEC-0B-16) |
| Benchmark and fuzz paths in 01a section 16 were placeholders | Targets now exist | Paths corrected in the prompt, `DEVELOPMENT.md` and the sensor README (REC-1A-01) |
| FR-SEN-007 (1B) covers layout and parser fuzzing | 1A delivers the portable parser | New FR-SEN-015 for the 1A part; FR-SEN-007 stays 1B (REC-1A-04) |
| SRS 0.2 on the 0B branch | PR #4 already uses revision 0.3 | 1A's additions are revision 0.4 (REC-1A-05) |
| Mac clean build means Linux builds pass | GCC 13 `-Wshadow` and two sanitizer issues appeared only in the lab | Fixed in `ab8ec9c`, `28b36bb`, `0cf91a5` (REC-1A-03, REC-1A-06) |

## 3. Files changed, decisions, ADRs and requirements

- Files: `native/forge-sensor/` (include, src, mock, tests, fuzz, bench, README), `packages/contracts/` (process event 1.1, health 1.0, released snapshots, golden fixtures, TypeScript types and tests), `CMakeLists.txt`, `CMakePresets.json` (`bench`, `fuzz`), `cmake/AgentForgeBuildOptions.cmake`, `vcpkg.json` (feature `benchmarks`), `.github/workflows/ci.yml`, `.prettierignore`, `scripts/license-policy.json`, `scripts/check-native-portability.sh`, `THIRD_PARTY_NOTICES.md`, docs listed below.
- Decisions: DEC-1A-01 to DEC-1A-16 and REC-1A-01 to REC-1A-06 in [decisions.md](../decisions.md). ADR-0007 gained the sequence-semantics addendum; ADR-0006 records Google Benchmark. Both stay Proposed.
- Docs: SRS 0.4, [traceability matrix](../../traceability/matrix.md), [threat model](../../security/threat-model.md) section 10A, [API conventions](../../api/conventions.md) section 4.8, [module map](../../architecture/module-map.md), `DEVELOPMENT.md` sections 11 and 11.5, [linux-validation.md](../../operations/linux-validation.md), [current.md](../current.md), [implementation-status.md](../implementation-status.md), `CHANGELOG.md`, [PHASE-INDEX.md](../../../prompts/PHASE-INDEX.md).
- Requirements: FR-SEN-002 to FR-SEN-004, FR-SEN-015 to FR-SEN-023, NFR-SEN-002, NFR-SEN-007 to NFR-SEN-010 set to In progress (Phase 1A) with concrete paths and tests.

## 4. Commands and results

Full table with commands, exit codes and commits: [Phase 1A evidence](../../evidence/phase-1a/README.md). Summary:

| Check | Environment | Commit | Exit | Result |
|---|---|---|---|---|
| Clean `dev` configure, build, test | Mac | `0cf91a5` | 0 | PASS: 164 of 164, 0 warnings |
| `bench` build and tests | Mac | `0cf91a5` | 0 | PASS: 164 of 164, 0 warnings |
| clang-tidy 18 (39 files), clang-format 18 | Mac | `2706095` / `0cf91a5` | 0 | PASS (10 bench findings fixed before `2706095`) |
| Portability check | Mac | `0cf91a5` | 0 | PASS (exit 1 on a planted header in a scratch repository) |
| `pnpm check` | Mac | final documentation tree | 0 | PASS: ui 40, contracts 90, website 24 tests |
| License checker tests, native license check | Mac | `2706095` | 0 | PASS: 10 of 10; 5 packages allowed |
| `verify-ebpf-env` script tests | Mac | `0cf91a5` | 0 | PASS: 181 passed |
| gitleaks and pattern scan of staged changes | Mac | `2706095` and the documentation commit | 0 | PASS: no leaks |
| Mac `asan`, `tsan` | Mac | | 137, 139 | BLOCKED (REC-0B-08) |
| `ci-linux` GCC 13.3.0 and Clang 18.1.3 | Lab | `0cf91a5` | 0, 0 | PASS: 164 of 164 each, 0 warnings |
| `linux-integration` GCC | Lab | `0cf91a5` | 0 | PASS: 164 of 164 |
| `asan`, `tsan` (`setarch -R`) | Lab | `0cf91a5` | 0, 0 | PASS: 164 and 163 tests, 0 sanitizer reports |
| `fuzz` suite and 3 × 60 s libFuzzer runs | Lab | `0cf91a5` | 0 | PASS: 0 crashes |
| `bench` build, tests and benchmark run | Lab | `0cf91a5` | 0, 0 | PASS: 164 of 164; results recorded |
| `verify-ebpf-env.sh` default mode | Lab | `0cf91a5` | 0 | PASS: portable and eBPF build `available`, live `not_verified` |
| Earlier lab runs | Lab | `2706095`, `ab8ec9c`, `28b36bb` | non-zero | FAIL, fixed by the next commit (section 2) |
| Hosted CI | GitHub | | | BLOCKED (billing) |

## 5. Security, privacy and evidence impact

New trust boundary exercised: raw kernel-format records into the parser (with the mock as producer). The exec filename is parsed but never emitted; argv and environment are not in the layout (DEC-1A-03, `privacy_test.cpp`). Sequence numbers are assigned before the queue, so queue and sink loss show downstream as gaps (ADR-0007 addendum). No live evidence exists; every record is `synthetic_fixture`. Threat model section 10A lists S-01 to S-08.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Hosted CI for the 1A PR (all jobs, including the new `native-fuzz-smoke` and `native-bench-build`) | BLOCKED | Organization billing restriction (REC-0B-12) | Re-run the PR's checks once billing is restored |
| Mac `asan` and `tsan` | BLOCKED | macOS 26.5.1 sanitizer runtime fault (REC-0B-08), rechecked this session | `ctest --preset asan` after the next macOS or Xcode update |
| x86-64 builds (GCC, Clang) | NOT RUN | Hosted CI | CI `native-linux` |
| `actionlint` on the workflow | NOT RUN | Not installed (no install without approval); YAML parsed and 11 jobs listed instead | `actionlint .github/workflows/ci.yml` |
| Live kernel tests | NOT APPLICABLE | No BPF program in 1A | Phase 1B |

## 7. Lab cleanup checklist (Linux work only)

- [x] No BPF program built, loaded or attached; no `sudo`; no package installed; no snapshot operation; no credential created on the guest.
- [x] Fuzz scratch corpora removed; no crash artifacts; the lab checkout clean after every run.
- [x] Left in the lab: build trees (`~/src/AgentForge/build`, 810 MB), vcpkg tree and binary cache, logs in `~/lab-runs/` (3.6 MB). Guest at the end: 1.6 GiB memory available, 4.8 GB disk used, 23 GB free.
- [ ] VM powered off: **not done**, left running for Daniel to decide (section 9).

## 8. Commit and PR status

| Commit | Content |
|---|---|
| `2706095` | Phase 1A implementation |
| `ab8ec9c` | GCC 13 `-Wshadow` fix |
| `28b36bb` | Allocation test isolated, full allocator replacement |
| `0cf91a5` | Allocation test left out of TSan builds (last code commit) |
| Documentation commit (this handoff) | Docs, evidence record, PR references |

| PR | Base | Head | State | Merge SHA |
|---|---|---|---|---|
| [#5](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/5) | `chore/phase-0b-engineering-foundation` | `feat/forgesensor-portable-core` | Open | None: BLOCKED until hosted CI runs (DEC-0B-16 order: #3, #4, then #5 retargeted to `main`) |
| [#3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), [#4](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/4) | | | Open, untouched by this session | |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Exec filename in the contract (DEC-1A-03) | Keep it out for 1B; decide before 1C whether a redacted or hashed path is needed | Paths can carry user names, project names or secrets |
| Power off `agentforge-lab` | Power it off when 1B is not about to start (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) | It was started by this session and left running; powering off needs your approval |
| Hosted CI billing | Restore when the payment problem is resolved | Nothing in the stack (PR #3, PR #4, 1A) can merge until CI runs |
| ADR-0007 sequence addendum | Accept the sequence rules with the ADR's semantic rules | 1B and 2A build on them |

## 10. Model and effort

`opus`, high effort, as the 1A prompt recommends. No escalation. The session continued once across a context summary without losing state.

## 11. Recommended next model and effort

1B: `opus`, high effort ([MODEL-STRATEGY.md](../../../prompts/MODEL-STRATEGY.md)). 1B is the first privileged lab work (BPF load, attach and detach) and needs Daniel at the keyboard for each `sudo` step.

Questions to settle at the start of 1B: which hooks to use on the lab kernel after reading the lab probe (`tp/sched/sched_process_exec` and `sched_process_exit` are the prompt's plan); authorization for `--generate-vmlinux` in the lab; the BPF program license string and the libbpf and libelf license review (threat model section 10.5); how `kernel_seq` gaps from the per-CPU ring buffer map to `source_loss` counters.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md (including the temporary note in section 8.1), docs/planning/current.md, the latest handoff (docs/planning/handoffs/2026-12-07-phase-1a-portable-core.md), prompts/01-forgesensor.md and prompts/01b-linux-ebpf-process-events.md completely. Fetch and confirm that the local feat/forgesensor-portable-core equals its origin. Execute only 1B on a branch cut from that tip, with its pull request against feat/forgesensor-portable-core (DEC-0B-16). Leave PR #4 alone and leave the uncommitted prompts/11a edit unstaged. Use agentforge-lab only through the binding SSH workflow and ask me before every privileged step. Nothing merges while hosted CI is blocked; report results and stop at the phase boundary.
