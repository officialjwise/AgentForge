# Handoff: 1B ForgeSensor Linux eBPF process exec and exit

| Field | Value |
|---|---|
| Date | 2026-12-08 (session end) |
| Phase or subphase | 1B (prompt: `prompts/01b-linux-ebpf-process-events.md`) |
| Environment | macOS local (authoring, portable builds), `agentforge-lab` (Linux builds non-root; privileged steps typed by Daniel), hosted CI (x86-64 compile-only) |
| Branch | `feat/forgesensor-ebpf-exec-exit` |
| Starting `main` SHA | `4cc5df4` |
| Ending state | [PR #9](https://github.com/officialjwise/AgentForge/pull/9) merged as `b12f764` (merge commit, 2026-12-08 05:56:36 UTC) after all 13 CI jobs passed on its exact head `9834f6f` (run 47996836077). Stopped at the phase boundary; 1C not started |
| Model and effort used | `opus`, effort as started by Daniel (the prompt recommends high); Claude Code 2.1.337 |

## 1. Scope executed and scope not executed

- Executed: restricted C CO-RE programs on `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` with a ring buffer, a cgroup allowlist filtered in the kernel and per-CPU counters; `LibbpfProcessSource` and the Linux adapter (fail closed, hook reports, kernel and delivery loss accounting, RAII detach); `LinuxClock` and capability reading; the lab tool `forge_sensor_smoke`, checker `forge_sensor_lab_check`, harness with six modes, workloads and expectations; the privileged feature probe; capability report 1.0 and health 1.1 contracts; CI job `native-ebpf-compile`; ADR-0014; threat model 0.5 section 10B; notices; operations and development guides. Live validation in the lab: probe, six automated runs, owner two-terminal demonstration.
- Deliberately not executed: Phase 1C (file and network metadata); transport, spool and attribution (1D); x86-64 live validation (no authorized environment); any change to the lab's packages, kernel, time configuration or snapshots; any deployment, Vercel, mirror or production change.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Classic tracepoints `tp/sched/...` | Lab tracefs is root-only, so a CAP_BPF and CAP_PERFMON loader cannot resolve them | BTF tracepoints `tp_btf/...` (REC-1B-01, ADR-0014) |
| Kernel reads the exec filename | Owner instruction: filenames stay out of the contract through 1B | Not read at all (REC-1B-02, DEC-1B-06) |
| File and tool names in prompt section 8 | Linux-only code must stay out of portable directories | Paths as built (REC-1B-03, REC-1B-04) |
| `run-exec-exit-smoke.sh --duration 20 --expect ...` | Scripts need a host guard and modes | `--confirm-host`, `--mode` (REC-1B-05) |
| clang-tidy clean on generated skeleton code | Analyzer false positive in `af_process.skel.h` | Glue file with a one-check exemption (REC-1B-06) |
| Feature probe exits 0 on a capable kernel | Exit 1: bpftool cannot probe tracing helpers | Probe reports `not_probeable` and a labeled proxy (REC-1B-07) |

All recorded in [decisions.md](../decisions.md).

## 3. Files changed, decisions, ADRs and requirements

- Files: `native/forge-sensor/ebpf/`, `native/forge-sensor/linux/`, `native/forge-sensor/tools/`, `native/forge-sensor/tests/lab/`, `scripts/lab/probe-ebpf-features.sh`, `scripts/tests/probe-ebpf-features.test.sh`, `packages/contracts` (capability report 1.0, health 1.1), `.github/workflows/ci.yml`, `CMakeLists.txt`, `cmake/AgentForgeEbpfPrerequisites.cmake`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `DEVELOPMENT.md`, `native/forge-sensor/README.md`, `docs/adr/ADR-0014-*`, `docs/adr/ADR-0008-*`, `docs/security/threat-model.md`, `docs/operations/linux-validation.md`, `docs/operations/environment-matrix.md`, `docs/evidence/phase-1b/`, `docs/traceability/matrix.md`, planning records, `prompts/PHASE-INDEX.md`, `prompts/01b-linux-ebpf-process-events.md` (section 16 commands).
- Decisions and ADRs: DEC-1B-01 to DEC-1B-13, REC-1B-01 to REC-1B-07; ADR-0014 (new, Proposed); ADR-0008 Phase 1B record.
- Requirements: FR-SEN-005 to FR-SEN-009 and NFR-SEN-003 updated in the [traceability matrix](../../traceability/matrix.md) (In progress until the merge).

## 4. Commands and results

Every command, commit, exit code and counter is in the [Phase 1B evidence record](../../evidence/phase-1b/README.md). Summary:

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Portable `dev` from empty build directory | Mac | `070ffd5` | `cmake --preset dev && cmake --build --preset dev && ctest --preset dev` | 0 | PASS | 177 of 177; 0 warnings |
| clang-format (CI scope), portability, contracts, script tests | Mac | `070ffd5` | evidence section 3 | 0 | PASS | 84 files clean; contracts 97 of 97; env script 181; probe tests 10 |
| `linux-integration` GCC 13 and Clang 18 | Lab aarch64 | `8e0857a` | `cmake --build --preset linux-integration --parallel 1 && ctest ...` | 0 | PASS | 193 of 193 each; 0 warnings |
| `linux-integration` with ASan and UBSan, Clang 18 | Lab aarch64 | `070ffd5` | evidence section 4 | 0 | PASS | 193 of 193; no sanitizer report |
| `native-ebpf-compile` and all CI jobs | Hosted CI x86-64 | `8e0857a`, `070ffd5` | runs 47956437865, 47994324968 | 0 | PASS | 13 of 13 jobs each |
| Feature probe (Daniel) | Lab | `8e0857a`, then `070ffd5` | `bash scripts/lab/probe-ebpf-features.sh --confirm-host agentforge-lab` | 1, then 0 | FAIL (script defect), then PASS | REC-1B-07 |
| Live runs: smoke, overflow, signal, sigkill, attach-optional, attach-required (Daniel) | Lab, `6.8.0-155-generic` `aarch64` | `8e0857a` | `bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode <mode>` | 0 each (loader 0, 0, 0, 137, 0, 4 as expected) | PASS | Checkers 36, 24, 24, exit-only, 38, 9 of the same; detach clean after each |
| Owner two-terminal demonstration (Daniel) | Lab | `070ffd5` | DEVELOPMENT.md section 9.8 | 0 (Ctrl-C stop) | PASS | 18 events, 9 processes, zero loss; recorded separately (DEC-1B-13) |
| x86-64 live | None | | | | BLOCKED | No authorized environment (OD-05) |

Evidence files: [docs/evidence/phase-1b/README.md](../../evidence/phase-1b/README.md), [lab-runs/](../../evidence/phase-1b/lab-runs/) with `SHA256SUMS`, [owner demonstration transcript](../../evidence/phase-1b/owner-demo-2026-12-08-070ffd5.txt).

## 5. Security, privacy and evidence impact

- First privileged component. The loader runs as the non-root user with exactly CAP_BPF and CAP_PERFMON through `sudo setpriv`; it refuses root, CAP_SYS_ADMIN, another host and a second instance. Only the loader and read-only `bpftool` listings were elevated, by Daniel, never the build, shell or Claude.
- The kernel reads PID, TGID, UID, GID, cgroup ID, start times, parent TGID, `comm` and exit status only; never the exec filename, argv, environment or file contents. The checker verified that argv and environment markers appear in no output.
- Collection is limited to allowlisted cgroups in the kernel; out-of-scope activity is only counted.
- Loss is counted at every stage and reconciles; a failed required hook fails the start closed with no synthetic substitution; every event says `live_kernel`.
- Sensor output is not yet forensic evidence: no signing, custody or ingestion before Phase 2. Threat model 0.5 section 10B (threats L-01 to L-07) and its residual risks apply.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| x86-64 live validation | BLOCKED | Owner-approved x86-64 live environment (OD-05) | linux-validation.md section 11.6 on that environment |
| Parser fixtures from captured live records | NOT RUN | A raw-record dump option in the loader | Candidate for 1C |
| Two runs of `--mode smoke` | NOT RUN as such | None; repeatability shown by smoke and attach-optional | `run-exec-exit-smoke.sh --mode smoke` twice |
| Privileged run of the sanitizer build | NOT RUN | Separate authorization (optional) | Loader from `build/linux-integration-asan` under the same `sudo setpriv` |
| Forced PID reuse in the kernel | NOT RUN | Privileged tricks not justified | Covered by 1A unit tests |
| Health record while starting reports `hook_unavailable` | Known behavior, documented | Owner decision (1D) | |
| Wide UTC bound on the lab guest (±59 to ±404 ms observed) | Known behavior, documented | Owner decision on the guest's time daemon, if tighter bounds are needed | |
| BPF C sources outside the clang-format check | Follow-up | Decide a BPF style in 1C | |

## 7. Lab cleanup checklist (Linux work only)

| Item | State |
|---|---|
| Probes detached | Yes: no `af_` program or map, link list unchanged, after every run and after the demonstration |
| No sensor process left | Yes: no `forge_sensor*` process (`ps`, 2026-12-08) |
| Fixtures and transient scopes | Harness scopes ended. Daniel's `af-demo.scope` shell was still open at the last check: end it with `exit` |
| Temporary credentials | None created; no GitHub credential on the guest; no sudo password captured |
| Run outputs | `~/agentforge-lab-runs/` in the guest; copies with checksums in the evidence folder |
| Packages, kernel, configuration | Unchanged; nothing installed |
| Snapshots | None created, restored or deleted |
| VM power state | Running; power-off needs Daniel's approval (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) |

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#9](https://github.com/officialjwise/AgentForge/pull/9) | `9834f6f` | 13 of 13 success (run 47996836077); earlier heads `8e0857a` (47956437865) and `070ffd5` (47994324968) also 13 of 13 | Merge commit, `--match-head-commit` (DEC-OPS-03 procedure). Not squash: the live evidence is bound to the commits `8e0857a` and `070ffd5`, which a squash would drop from `main`'s history | `b12f764` | Merged 2026-12-08 05:56:36 UTC (`gh pr view 9 --json state,mergeCommit`: `MERGED`) |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| 1B gate review | Accept 1B as Verified for `6.8.0-155-generic` `aarch64`, with x86-64 live BLOCKED | Every section 18 criterion has PASS evidence except the x86-64 item, which the prompt expects as BLOCKED |
| ADR-0014 and ADR-0008 | Accept | Both now have repository-specific live evidence |
| x86-64 live environment (OD-05) | Decide before any x86-64 support claim | CI is compile-only |
| Sensor health while starting | Keep through 1B; change in 1D as an additive health contract change | Avoids misreading a starting sensor as degraded |
| UTC bound on the lab guest | No change now; approve a time-daemon change only if Phase 2 lab timelines need tighter UTC | The bound is honest; ordering uses monotonic time and sequence |
| Exec filename in the contract | Decide before 1C | Paths can carry user or project names and secrets |
| eBPF license and libelf (OD-06) | Legal review before anything leaves J-Wise | Provisional declaration |
| Power off `agentforge-lab` | Power it off when 1C is not about to start | Needs your approval |

## 10. Model and effort

`opus` (Claude Opus 5.5) in Claude Code 2.1.337, at the effort Daniel started the session with. No escalation. The session continued across context summaries without losing state.

## 11. Recommended next model and effort

1C: `opus`, high effort ([MODEL-STRATEGY.md](../../../prompts/MODEL-STRATEGY.md)). Like 1B it needs Daniel for every `sudo` step. Settle at the start: the exec-filename decision, the file and network hooks available to a CAP_BPF and CAP_PERFMON loader on this kernel (read the probe first), and whether to add a raw-record dump for captured parser fixtures.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/01-forgesensor.md and prompts/01c-file-network-metadata.md completely. Execute only 1C, use agentforge-lab only through the binding SSH workflow and ask me before every privileged step, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
