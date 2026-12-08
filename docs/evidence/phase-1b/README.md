# Phase 1B evidence: ForgeSensor Linux eBPF process exec and exit

This file records what was actually run for Phase 1B, where it ran and what it returned. Every number below is copied from real command output on 2026-12-07 and 2026-12-08. The categories are kept apart, as [linux-validation.md section 11.5](../../operations/linux-validation.md#115-result-categories-reported-separately) requires:

1. **Portable and mock tests:** the Mac, the lab and hosted CI; synthetic records only.
2. **Linux compile-only:** hosted CI on x86-64 and the lab on aarch64. Proves the BPF objects, skeleton and loader build; nothing about loading.
3. **CI runner preflight:** what the hosted runner offered. Not lab evidence.
4. **Live lab runs (automated):** the repository's harness on `agentforge-lab`, privileged steps typed by Daniel.
5. **Owner demonstration:** Daniel operating the sensor by hand in two terminals. Recorded separately from the automated runs.

Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)). Live results hold for this one kernel and architecture only: Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`. Nothing here claims x86-64 live support.

## 1. Environments

| Item | Mac | Lab (`agentforge-lab`) | Hosted CI (`native-ebpf-compile`) |
|---|---|---|---|
| Role | Authoring, portable builds, format and lint; authoritative working copy | Linux builds, `vmlinux.h` generation (non-root), live runs (privileged steps by Daniel) | x86-64 compile-only and non-live tests |
| System | macOS 26.5.1 (25F80), `arm64`, Apple M2, 8 GiB | Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 1.9 GiB (VirtualBox guest), boot ID `6fc6b3af-3c09-4380-9c21-e23bb5bc9dec` | GitHub-hosted Ubuntu 24.04 image `20261129.29`, `x86_64`, kernel `7.0.0-1020-azure` |
| Compilers | Apple Clang 17.0.0; Homebrew LLVM 18.1.8 for `clang-format` and `clang-tidy` | GCC 13.3.0, Clang 18.1.3 | Clang 18.1.3 (Ubuntu LLVM 18.1.3) |
| eBPF tooling | Not applicable (eBPF build is Linux-only by design) | libbpf 1.3.0, libelf 0.190, bpftool v7.4.0 (its own libbpf 1.4), readable BTF | libbpf-dev 1.3.0, libelf 0.190, bpftool v7.4.0 |
| User and privilege | Daniel's account | `officialjwise` (uid 1000). Claude Code used non-root BatchMode SSH only. Every `sudo` command was typed by Daniel in an interactive terminal (DEC-1B-04) | Unprivileged runner; no BPF program loaded |

`vmlinux.h` in the lab: generated non-root by `scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir build/linux-integration/generated` (DEC-1B-04, DEC-1B-11). Kernel `6.8.0-155-generic` `aarch64`, BTF SHA-256 `4857c5b697efe8a7b4b32a82a73ad35c7b51ab2b3d3a49a41144cd5308e19f7c`, header SHA-256 `4b3b4ea0d6f1d1efd634d9291c165c8222ac4c8daf861b0e4bfedf9c574a0556`, bpftool v7.4.0. In CI the same script generated a header from the runner's BTF (kernel `7.0.0-1020-azure`, BTF SHA-256 `051004385583e01f2390039f8eb2c473cb5fb24f4449fc7de308001288e19133`); the script itself states that this proves only that a header was produced.

## 2. Commits

Branch `feat/forgesensor-ebpf-exec-exit`, cut from `main` at `4cc5df4`. Pull request [#9](https://github.com/officialjwise/AgentForge/pull/9).

| Commit | Content | Why it exists |
|---|---|---|
| `42eb3b6` | The Phase 1B implementation: BPF programs, Linux adapter, smoke tool, lab checker, harness, contracts, CI job | |
| `38e0ac8`, `8388ca7` | GCC `-Wsign-conversion` and `-Wshadow` fixes | Lab GCC 13 builds with warnings as errors |
| `7ff3b76`, `28b3f5f` | BPF objects stripped of DWARF (BTF kept); eBPF test labels | Object size; `gtest_discover_tests` splits label lists |
| `528c239`, `e9614f0` | clang-tidy findings; bpftool discovery in CI; `vmlinux.h` as a system header | First CI runs of `native-ebpf-compile` |
| `3b70652` | Owner acceptance of 0B and 1A in the phase index (DEC-1B-05) | Records only |
| `486af77`, `22d713e` | The libbpf print callback marked as a printf forwarder; a generated `vmlinux.h` accepted anywhere under the repository's `build/` tree | Clang `-Wformat-nonliteral`; the separate lab Clang build tree reuses the generated header |
| `1d8e5f6` | The libbpf source start and the smoke tool split into steps | clang-tidy function-size findings (run 47951540331) |
| `8e0857a` | The generated skeleton calls in one glue file | clang-tidy analyzer false positive in generated code (REC-1B-06). **Last code commit**; the six automated live runs used it |
| `9c80e39` | Feature probe reports tracing helpers as `not_probeable`; `--from-file`; script test | The owner's probe exited 1 on a script defect (REC-1B-07). Script, test and CI change only |
| `070ffd5` | Threat model 0.5 section 10B, changelog, real lab commands in prompt 01b | Documentation. The owner demonstration used this commit |
| Records commit | This evidence record, handoff, traceability, planning | Documentation and evidence only |

`9c80e39` and `070ffd5` change no native source: the lab rebuild of `linux-integration` at `070ffd5` printed `ninja: no work to do`, and the digests of the installed artifacts are the same as at `8e0857a`:

| Artifact (lab, `build/linux-integration`) | Size | SHA-256 |
|---|---|---|
| `native/forge-sensor/ebpf/af_process.bpf.o` | 39 232 bytes | `1dc983195d1f014073ec4b5c3963c796ce171db60ed0c4095ad43fef206bab5a` |
| `native/forge-sensor/ebpf/af_attach_probe.bpf.o` | 1 552 bytes | `a5f716ed658708b69181cb6d137564eef01305099c556d8aa32ba50a6c1a833e` |
| `native/forge-sensor/linux/forge_sensor_smoke` | | `f065efd7d8ae378d3ece61baaa43f4a8df68864741c273b30cd7057de3ddaa27` |

## 3. Portable and mock tests

| Check | Environment | Commit | Command | Exit | Result | Real output |
|---|---|---|---|---|---|---|
| Clean `dev` sequence (NFR-SEN-004) | Mac | `070ffd5` | `rm -rf build/dev && cmake --preset dev && cmake --build --preset dev && ctest --preset dev` | 0 | PASS | 177 of 177 (label `portable`); 0 `warning:` lines |
| clang-format 18, CI scope (`native/*.cpp`, `native/*.hpp`) | Mac | `070ffd5` | `git ls-files -z 'native/*.cpp' 'native/*.hpp' \| xargs -0 clang-format --dry-run --Werror` | 0 | PASS | 84 files, no diff. The BPF C sources (`*.bpf.c`, `*.h`) are outside the configured format scope, as in CI; a wider run reports layout differences there (NOT APPLICABLE to the gate; follow-up in section 9) |
| Portability check (NFR-SEN-007) | Mac | `070ffd5` | `bash scripts/check-native-portability.sh` | 0 | PASS | "no operating-system headers in portable ForgeSensor sources" |
| Contract tests (capability report 1.0, health 1.1, process event 1.1) | Mac, Node 22.23.5 | `070ffd5` | `pnpm --filter @agentforge/contracts test` | 0 | PASS | 4 files, 97 of 97 |
| Environment script tests (0B, unchanged) | Mac | `070ffd5` | `bash scripts/tests/verify-ebpf-env.test.sh` | 0 | PASS | 181 passed, 0 failed, 0 skipped |
| Feature-probe classification tests (REC-1B-07) | Mac (Bash 3.2), lab (Bash 5.2.21) | `9c80e39` (Mac working tree), `070ffd5` (lab) | `bash scripts/tests/probe-ebpf-features.test.sh` | 0, 0 | PASS | 10 passed, 0 failed on each; ShellCheck clean on the Mac (not installed in the lab, by decision) |

## 4. Linux compile-only

| Check | Environment | Commit | Exit | Result | Real output |
|---|---|---|---|---|---|
| `native-ebpf-compile`: `vmlinux.h` from the runner, BPF objects, skeleton, loader with Clang 18 and `-Werror`, non-live tests, clang-tidy on the Linux layer | Hosted CI, x86-64 | `8e0857a` (run 47956437865) | 0 | PASS | 193 of 193 (177 `portable`, 9 `linux`, 7 `ebpf`) |
| `linux-integration`, GCC 13.3.0, warnings as errors | Lab, aarch64 | `8e0857a` | 0 | PASS | 193 of 193; 0 warnings |
| `linux-integration-clang`, Clang 18.1.3, warnings as errors | Lab, aarch64 | `8e0857a` | 0 | PASS | 193 of 193; 0 warnings |
| `linux-integration` rebuild and tests | Lab, aarch64 | `070ffd5` | 0 | PASS | `ninja: no work to do`; 193 of 193 |
| `linux-integration` with Clang 18 and `AGENTFORGE_SANITIZE=address;undefined` (`build/linux-integration-asan`, one job), tests under `setarch "$(uname -m)" -R` (DEC-0B-11) | Lab, aarch64 | `070ffd5` | 0 | PASS | 193 of 193; 0 `warning:` lines; no `AddressSanitizer` or `runtime error:` line. Non-live tests only: the privileged run of a sanitizer build is optional and was NOT RUN |

Hosted CI on the final heads: run 47956437865 on `8e0857a` and run 47994324968 on `070ffd5`, 13 of 13 jobs success each; the `070ffd5` run includes the new probe classification test in the `Verify-eBPF-env script` job. The run on the records commit and the merge are recorded in the handoff and the records pull request that follows.

## 5. CI runner preflight

`native-ebpf-compile` records the runner's environment and runs `verify-ebpf-env.sh` in default and generation mode. Labeled "CI runner preflight": it describes a hosted x86-64 runner, not the lab, and proves nothing about loading or attachment. On `8e0857a` the runner reported `x86_64`, kernel `7.0.0-1020-azure`, a readable `/sys/kernel/btf/vmlinux` (7 320 981 bytes), bpftool v7.4.0 with libbpf v1.4.

## 6. Live lab runs (automated)

**Method.** Commit `8e0857a`, clean checkout (`uncommitted_paths=0`), built non-root by Claude Code. Daniel ran, in Terminal 1 of an interactive SSH session on 2026-12-08 between 05:22 and 05:24 UTC, `bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode <mode>` for each mode, and typed the sudo password himself. The harness prints every `sudo` command before running it: the read-only `bpftool -j prog|map|link show` listings, and the loader `sudo -- /usr/bin/setpriv --reuid=1000 --regid=1000 --init-groups --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon -- .../forge_sensor_smoke ...`. The workload is the repository's synthetic workload in its own transient scope; the control workload runs in another cgroup, outside the allowlist. Pass criteria: [linux-validation.md section 11.6](../../operations/linux-validation.md#116-phase-1b-live-runs-authorized-lab-only).

**Records.** Each run directory was copied from `~/agentforge-lab-runs/` to [`lab-runs/`](lab-runs/) over non-root SSH. [`lab-runs/SHA256SUMS`](lab-runs/SHA256SUMS) was computed in the lab and verified against the copies (74 files, all OK). The events are from the synthetic workload only; the checker verified that no argv or environment marker appears in any output.

| Mode | Run directory | Loader exit (expected) | Checker | Kernel counters: seen / filtered / thread exits ignored / emitted / reservation failed / read errors | Userspace: received / sequenced / kernel_seq gaps / undelivered at stop | Degraded reasons | `af_` programs and maps, links (all names) before → after | Result |
|---|---|---|---|---|---|---|---|---|
| smoke | `20261208T052222Z-smoke` | 0 (0) | 36 of 36 | 49 / 32 / 0 / 17 / 0 / 0 | 17 / 17 / 0 / 0 | none | 0, 0, 1 → 0, 0, 1 | PASS |
| overflow (`--ring-bytes 4096 --pause-consumer-ms 5000`, 60 children) | `20261208T052304Z-overflow` | 0 (0) | 24 of 24 | 159 / 32 / 0 / 19 / 108 / 0 | 19 / 19 / 3 / 0 | `source_loss` | 0, 0, 1 → 0, 0, 1 | PASS |
| signal (SIGTERM) | `20261208T052311Z-signal` | 0 (0) | 24 of 24 | 49 / 32 / 0 / 17 / 0 / 0 | 17 / 17 / 0 / 0 | none | 0, 0, 1 → 0, 0, 1 | PASS |
| sigkill (SIGKILL) | `20261208T052314Z-sigkill` | 137 (137) | exit status, detach check and marker scan (no summary by design) | not written (process killed) | not written | not written | 0, 0, 1 → 0, 0, 1 | PASS |
| attach-optional (test probe, optional) | `20261208T052316Z-attach-optional` | 0 (0) | 38 of 38 | 49 / 32 / 0 / 17 / 0 / 0 | 17 / 17 / 0 / 0 | `hook_unavailable` | 0, 0, 1 → 0, 0, 1 | PASS |
| attach-required (test probe, required) | `20261208T052319Z-attach-required` | 4 (4) | 9 of 9 | none (start failed closed) | none; 0 events | start failed: `raw_tp/af_no_such_tracepoint` attach failed, `No such file or directory (errno 2)` | 0, 0, 1 → 0, 0, 1 | PASS |

The one link counted before and after every run is not AgentForge's: `bpftool link show` lists it as `1: tracing prog 2, prog_type tracing attach_type modify_return` (owner demonstration transcript). It was there before the first run and was never touched.

**What the runs show (against [prompt 01b section 18](../../../prompts/01b-linux-ebpf-process-events.md#18-acceptance-criteria-and-definition-of-done)).**

- Live smoke: every expected exec and exit observed with matching PID, start time, parent process key, UID, cgroup, `comm` and exit status (the five `/bin/true` children with status 0, the exit-7 child, the nested shell with status 3 and its grandchild linked to it, the workload's own exit); boot ID present; zero loss; exactly the expected events, nothing incidental.
- Scope and privacy: the control workload produced no event; the kernel counted its 32 exec and exit records as `filtered`. The argv and environment markers appear in no output.
- Overflow: 108 reservation failures counted in the kernel; the 3 per-CPU `kernel_seq` gaps never exceed them; `dropped_at_source` = `rb_reserve_failed` + `undelivered_at_stop`; health degraded with `source_loss` during the overflow; every counter reconciles.
- Attach failure: optional failure reported and degraded with `hook_unavailable` while the event set stayed complete; required failure failed closed with exit 4, detached both process hooks, produced no event and substituted nothing.
- Signals and crash: SIGTERM stopped cleanly with reconciled counters; after SIGKILL the kernel released every `af_` program, map and link.
- Capabilities: effective, permitted, inheritable and ambient sets are exactly `cap_perfmon`, `cap_bpf`; the bounding set has no `CAP_SYS_ADMIN`; uid and euid 1000 (capability reports).
- Detach: zero `af_` programs and maps, and the link count back to the baseline, after every run; `bpf_descriptors_after_stop` 0 in every summary.
- Repeatability: the smoke and attach-optional runs both passed the full expected-event match against the same workload, and smoke, signal and attach-optional reported identical kernel counters (49, 32, 0, 17, 0, 0). Two runs of `--mode smoke` itself were not made; the attach-optional run differs only by the extra failing probe.

**Feature probe.** First run on `8e0857a`: exit 1, every tracing helper `not_reported`. Cause: a script defect, not the kernel (REC-1B-07); libbpf cannot probe helpers for `BPF_PROG_TYPE_TRACING`. Rerun on `070ffd5`: exit 0. Program types tracing and raw_tracepoint, map types ringbuf, hash and percpu_array available; tracing helpers `not_probeable`; the ten helpers the programs use `available (proxy)` under raw_tracepoint. The authoritative check is the verifier: it accepted `af_process.bpf.o` in every run above.

## 7. Owner demonstration (owner-operated, separate from the automated runs)

**Record.** [`owner-demo-2026-12-08-070ffd5.txt`](owner-demo-2026-12-08-070ffd5.txt): the transcript Daniel pasted, with the paste's blank lines and trailing spaces removed and nothing else changed. Daniel ran every command and typed every sudo password himself, on 2026-12-08 between 05:32 and 05:34 UTC, in two interactive SSH terminals. Claude Code supplied the commands and ran nothing during the demonstration. Daniel confirmed the result in the session: "The owner-operated two-terminal demonstration was successful at commit 070ffd5."

**Setup.** Commit `070ffd5`, clean; the same binaries as the automated runs (section 2). Terminal 2: Daniel's interactive `bash`, PID 21522, in the transient scope `af-demo.scope` (cgroup ID 11701) that he created with `systemd-run --user --scope --unit=af-demo bash`. Terminal 1: `sudo -- setpriv ... --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon -- build/linux-integration/native/forge-sensor/linux/forge_sensor_smoke --confirm-host agentforge-lab --cgroup-path .../af-demo.scope --workload-id owner-demo --format pretty --duration-s 600`. No `--synthetic-workload` flag and no fixture.

**Observed.**

| Check | Observed | Result |
|---|---|---|
| Source label | Header `source=live_kernel`; every event line `[live_kernel]` | PASS |
| Loader identity and capabilities | `uid=1000 euid=1000 effective capabilities: cap_perfmon,cap_bpf` | PASS |
| Hooks | `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` both `attached (required)` | PASS |
| Scope | Allowlist `11701`; all 18 events `cgroup=11701`, `uid=1000`, `ppid=21522` | PASS |
| Events | 18 events for 9 processes (one exec and one exit each): `ls`, `id`, `date`, `sleep` (2 s), `sh`, `bash`, `true`, `sleep` (1 s), `sleep` (30 s, killed) | PASS |
| Process identity | Each exit has the PID and `start_ns` of its exec | PASS |
| Exit status | `exited(0)` for `ls`, `id`, `date`, both short `sleep`s and `true`; `exited(7)` for `sh -c 'exit 7'`; `exited(1)` for `bash -c 'true; false'` (its `true` and `false` are builtins and start no process); `signaled(15)` for the killed `sleep 30` | PASS |
| Sequence | `#1` to `#18`, contiguous; `kernel_seq_gaps=0`, `last_sequence=18` | PASS |
| Timestamps | `mono_ns` increases with the sequence; `sleep 2` ran 2.0007 s from exec to exit; Terminal 2's `date` printed `05:32:56` and its exec event is stamped `05:32:56.689446767Z` | PASS |
| Loss accounting | Kernel `seen=18 filtered=0 thread_exits_ignored=0 emitted=18 rb_reserve_failed=0 read_errors=0`; userspace `received=18 sequenced=18 sink_accepted=18 undelivered_at_stop=0`; reconciliation `kernel=ok kernel_to_userspace=ok pipeline=ok` | PASS |
| Clean detach | `stopped (SIGINT); hooks detached; BPF descriptors left in this process: 0`; `af_` programs and maps 0 before and 0 after; `bpftool link show` identical before and after (only the pre-existing link 1) | PASS |
| Boot identity | `boot_id=6fc6b3af-3c09-4380-9c21-e23bb5bc9dec`, the same boot as the automated runs | PASS |
| Out-of-scope filtering | Not exercised in the demonstration: `filtered=0`, so no process outside the allowlist executed or exited system-wide while the sensor ran, and the optional third-shell check was not made. Filtering is shown by the automated runs (`filtered=32`, control workload) | NOT RUN (demonstration only) |

**Observations from the demonstration.**

1. **Sequence order is observation order, not creation order.** `sleep 30 &` (PID 33608) was forked first (`start_ns` 43493066646355) but its exec was observed 14 ms after the exec of the following `sleep 1` (PID 33609, `start_ns` 43493068949364), so it has sequence `#16` and the later process has `#15`. Process identity is PID plus start time, and sequence numbers order observations within the stream; neither implies the other. This is the documented ADR-0007 semantics, now seen live.
2. **UTC uncertainty is wide on this guest and grows between clock corrections.** The uncertainty printed with each UTC time is the sampling spread plus the kernel's `adjtimex` maximum error (`maxerror`, read-only query; `linux_clock.cpp`). The kernel adds 500 µs to `maxerror` every second until the time daemon corrects the clock. During the demonstration it grew from ±368 ms to ±404 ms over 72.6 s of `mono_ns` (0.50 ms/s), and from ±59 ms in the smoke run at 05:22:23 to ±368 ms at 05:32:41 (also 0.50 ms/s). A read-only `timedatectl timesync-status` at 05:36 UTC showed `systemd-timesyncd` synchronized, poll interval 34 min 8 s, root distance 53.7 ms, offset +825 µs. The actual offset was therefore under a millisecond; the printed value is a conservative bound, and on this guest it can approach about 1 s just before a poll. It is reported, not hidden, and it applies to the UTC mapping only: ordering within a boot uses `mono_ns` and the sequence. No clock configuration was changed (that would need owner approval). Documented in `native/forge-sensor/README.md` and `DEVELOPMENT.md` section 9.8; open decision in `decisions.md`.
3. **The first health line reports `degraded:hook_unavailable` while starting.** Before attachment the hooks are `not_attempted`, and the accepted Phase 1A health rule (FR-SEN-020, `degraded_reasons` in `src/pipeline.cpp`) counts any hook that is not `attached` as unavailable. The next line, after attachment, is `state=running` with no degraded reason, and the run stayed undegraded to the end. The same transient appears in the automated runs' health files. It is conservative, not wrong, but a consumer reading only `degraded_reasons` could mistake a starting sensor for a degraded one. Not changed in 1B (it is health-contract semantics); documented, with an open decision for 1D.

## 8. Requirements covered

| Requirement | Evidence |
|---|---|
| FR-SEN-005 (CO-RE programs, libbpf loader, skeleton, per-target `vmlinux.h`, BPF target architecture) | Sections 1, 4; CI x86-64 and lab aarch64 builds |
| FR-SEN-006 (exec and exit with PID, start time, parent, boot ID, UID, cgroup; monotonic time, sequence, collector ID, capability report) | Sections 6 and 7 |
| FR-SEN-007 (versioned layout, bounds-checked parsing, malformed counted) | 1A parser and fuzz suite in every build; live records parsed with `malformed` 0 in every run |
| FR-SEN-008 (attach failure, degraded mode, fail closed, no substitution) | attach-optional and attach-required runs |
| FR-SEN-009 (minimum capabilities, narrow elevation) | Capability reports and loader banner in every run; ADR-0014 |
| NFR-SEN-003 (support matrix, "validated" only after repository tests on that target) | Section 1 and the matrix in `environment-matrix.md` section 3.2: lab aarch64 kernel 6.8 validated; x86-64 live BLOCKED |

## 9. Not run, blocked and not applicable

| Item | Label | Reason |
|---|---|---|
| x86-64 live validation | BLOCKED | No authorized x86-64 live environment (OD-05); CI x86-64 is compile-only |
| Parser fixtures converted from captured live records (prompt 01b section 15) | NOT RUN | The loader has no raw-record dump; adding one at the phase boundary was not justified. The parser ran on real kernel records in every live run (0 malformed), and the 1A parser and fuzz suites cover the layout. Candidate for 1C |
| Two runs of `--mode smoke` | NOT RUN as such | Repeatability shown by smoke and attach-optional (section 6) |
| Privileged run of the sanitizer build | NOT RUN | Optional in prompt 01b section 15; needs its own authorization |
| PID reuse forced in the kernel | NOT RUN | Needs privileged tricks not justified here; covered by 1A unit tests (prompt 01b section 15) |
| `clang-format` on the BPF C sources | NOT APPLICABLE to the gate | Outside the configured format scope in CI and on the Mac; whether to bring `*.bpf.c` under the format check is a follow-up |
| ShellCheck in the lab | NOT APPLICABLE | Not installed by decision; the Mac and CI run it |
| Mac sanitizers | BLOCKED | Unchanged since 0B (REC-0B-08) |

## 10. Lab cleanup checklist

| Item | State |
|---|---|
| BPF programs, maps and links left by AgentForge | None: `af_` programs and maps 0 and the link list unchanged after every run and after the demonstration |
| Loader processes | None running: `ps -eo comm` in the guest lists no `forge_sensor*` process after the demonstration (checked 2026-12-08, non-root) |
| Transient scopes | The harness's `af-lab-*` scopes ended with their workloads (none listed). `af-demo.scope` (Daniel's Terminal 2 shell) was still active at the check; Daniel ends it with `exit` in that terminal |
| Run outputs | `~/agentforge-lab-runs/` in the guest (outside the repository), copied here with checksums |
| Build trees | `build/linux-integration`, `linux-integration-clang`, `linux-integration-asan` in the guest checkout, ignored by Git |
| Packages, kernel, configuration, snapshots | Unchanged; nothing installed; no snapshot created, restored or deleted |
| Credentials | None added; no GitHub credential on the guest; no sudo password captured |
| VM power state | Running; Daniel decides when to power it off (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) |

## 11. Reproduce

Build (non-root, lab): [linux-validation.md section 11.6](../../operations/linux-validation.md#116-phase-1b-live-runs-authorized-lab-only). Probe and automated runs (Daniel, interactive): the same section. Two-terminal demonstration: [DEVELOPMENT.md section 9.8](../../../DEVELOPMENT.md). Verify the copied records: `cd docs/evidence/phase-1b/lab-runs && shasum -a 256 -c SHA256SUMS`.
