# Phase 1C evidence: ForgeSensor file and network metadata

This file records what was actually run for Phase 1C, where it ran and what it returned. Every number below is copied from real command output or from the saved run artifacts of 2026-12-08. The categories are kept apart, as [linux-validation.md section 11.5](../../operations/linux-validation.md#115-result-categories-reported-separately) requires:

1. **Portable and mock tests:** the Mac, the lab and hosted CI; synthetic records, plus (new in 1C) two reviewed captures of real kernel records replayed through the parser.
2. **Linux compile-only:** hosted CI on x86-64 and the lab on aarch64. Proves the BPF objects, skeletons and loader build; nothing about loading.
3. **Live lab runs (automated):** the repository's harness on `agentforge-lab`, privileged steps typed by Daniel.
4. **Owner demonstration:** Daniel operating the sensor by hand in three terminals. Recorded separately from the automated runs.

Result labels: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE ([SESSION-PROTOCOL.md](../../../prompts/SESSION-PROTOCOL.md)). Live results hold for this one kernel and architecture only: Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`. Nothing here claims x86-64 live support.

**What this evidence shows and what it does not.** The file and network hooks observed every expected operation of the synthetic workloads with correct metadata, attributed every TCP transition to the connecting process through the socket map, produced nothing for the out-of-scope workloads, never wrote a planted marker, the HTTP `Authorization` value, a dropped path or a redacted name, and detached cleanly. Under bursts of file calls the sensor **lost most in-scope records** (91 % in the timing run, 36 900 records in the owner demonstration); every one of those losses was counted in the kernel and every reconciliation identity held. That is successful **loss accounting**, not **lossless collection**: the highest rate the sensor sustains without loss is not known. It is recorded as a performance limitation, DC-SEN-023, in the [deferred capabilities register](../../planning/deferred-capabilities.md), with an investigation in prompts 01d and 01e (section 8 below).

## 1. Environments

| Item | Mac | Lab (`agentforge-lab`) | Hosted CI |
|---|---|---|---|
| Role | Authoring, portable builds, format and lint; authoritative working copy | Linux builds (non-root), live runs (privileged steps by Daniel) | Portable builds on Linux and macOS, x86-64 compile-only eBPF job, contract and script checks |
| System | macOS 26.5.1 (25F80), `arm64`, Apple M2, 8 GiB | Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 1.9 GiB (VirtualBox guest), boot ID `6fc6b3af-3c09-4380-9c21-e23bb5bc9dec` (the same boot as the Phase 1B runs) | GitHub-hosted runners |
| Compilers | Apple Clang 17.0.0; Homebrew LLVM 18.1.8 for `clang-format` and `clang-tidy` | GCC 13.3.0, Clang 18.1.3 | Clang 18 (eBPF job) |
| eBPF tooling | Not applicable | libbpf 1.3.0, bpftool v7.4.0, readable BTF; BPF objects built with `-mcpu=v3` | libbpf-dev 1.3.0, bpftool v7.4.0 |
| User and privilege | Daniel's account | `officialjwise` (uid 1000). Claude Code used non-root BatchMode SSH only. Every `sudo` command was typed by Daniel in an interactive terminal; the loader ran as uid 1000 with exactly `cap_perfmon`, `cap_bpf` (ADR-0014, unchanged by ADR-0015) | Unprivileged; no BPF program loaded |

## 2. Commits

Branch `feat/forgesensor-file-network-metadata`, cut from `main` after the Phase 1B merge. Pull request [#11](https://github.com/officialjwise/AgentForge/pull/11).

| Commit | Content |
|---|---|
| `054eab7` | Phase 1B acceptance and the first Phase 1C owner decisions (records) |
| `0c39469` | File event 1.0, network event 1.0 and redaction policy 1.0 contracts, with fixtures |
| `064e74b` | Portable core: wire records, parser, normalizer, redaction, coverage report, counters |
| `3e1f201` | `af_file.bpf.c`, `af_net.bpf.c`, their skeletons and the loader's hook groups |
| `f67b288`, `318fb69` | Lab harness: synthetic workload, checker, raw capture, owner demonstration script; timing mode |
| `30d834b` | ADR-0015, SRS, threat model and lab documentation for 1C |
| `23ad24f` | Deferred capabilities register and its binding review |
| `77b5a8d`, `3d3acdc` | clang-tidy findings (Linux layer, portable code); changelog |
| `d85dfbe` | Owner decisions of 2026-12-08 (ADR-0015 accepted, register approved, Phase 1E scheduled, visibility exception). **The live runs and the demonstration used this commit** |
| `0b745c1` | Parser regression tests on the captured live records (section 3). Tests and fixtures only |
| Records commit | This evidence record, the register entry DC-SEN-023, the handoff, traceability and planning. Documentation and evidence only |

`git diff 3d3acdc d85dfbe -- native` is empty, so the binaries the owner ran are the ones built from the last code commit before the records. Digests of the lab build at `d85dfbe` (`build/linux-integration`):

| Artifact | Size (bytes) | SHA-256 |
|---|---|---|
| `native/forge-sensor/ebpf/af_process.bpf.o` | 39 696 | `4b17d4ecd6b0a2ca05f61280bedf3f924f40c7c5aa4f6bf4d2ca0690e8d7fd07` |
| `native/forge-sensor/ebpf/af_file.bpf.o` | 57 336 | `b8d173fd9612a365e44d12e4b76f990249e029b1a1ce7c93acd72cf41eea9056` |
| `native/forge-sensor/ebpf/af_net.bpf.o` | 78 864 | `1425d5aff29e26496581ceda5c295e8ead8df54fdde6bf3a71d71a8ff91dd0a7` |
| `native/forge-sensor/linux/forge_sensor_smoke` | 15 257 032 | `2fc725cc285e45fd48b30a583f616f4aee5d2f45e02050a7db2aca923f1f2f40` |
| `native/forge-sensor/linux/af_lab_workload` | 3 605 904 | `26e3c655ec966636d1f7c27d9da84476ace483a4c48b12f3e91acfad3e987d6e` |
| `native/forge-sensor/linux/forge_sensor_lab_check` | 10 137 152 | `0f13242a2a233a83bc6ded9cb2283c3deee2874ec5ad5b36b2579d6181afa345` |

`af_process.bpf.o` differs from Phase 1B's (39 232 bytes) because 1C builds every object with `-mcpu=v3`; the Phase 1B smoke run was therefore repeated (section 5).

## 3. Portable and mock tests

| Check | Environment | Commit | Command | Exit | Result | Real output |
|---|---|---|---|---|---|---|
| `dev` build and tests | Mac | `0b745c1` | `cmake --build --preset dev && ctest --preset dev` | 0 | PASS | 313 of 313 (label `portable`) |
| Captured-record regression (new) | Mac | `0b745c1` | `ctest --preset dev -R LiveKernelRecords` | 0 | PASS | 5 of 5: every one of the 2 × 25 records parses; fields equal the golden dumps; `mock::encode` reproduces the kernel's bytes exactly; the captures span `process_exec`, `process_exit`, `file_open`, `file_rename`, `file_unlink`, `tcp_connect`, `tcp_established`, `tcp_close`, IPv4 and IPv6; only synthetic paths |
| clang-format 18 (`native/*.cpp`, `native/*.hpp`) | Mac | `0b745c1` | `git ls-files -z 'native/*.cpp' 'native/*.hpp' \| xargs -0 clang-format --dry-run --Werror` | 0 | PASS | 107 files, no diff |
| clang-tidy 18 on the new test | Mac | `0b745c1` | `clang-tidy -p build/dev --extra-arg=-isysroot<MacOSX15.sdk> tests/unit/live_kernel_records_test.cpp` | 0 | PASS | No finding in user code |
| Portability check | Mac | `0b745c1` | `bash scripts/check-native-portability.sh` | 0 | PASS | "no operating-system headers in portable ForgeSensor sources" |
| Contract tests (capability report, health, process, file, network events; redaction policy) | Mac, Node 22.23.5 | `0b745c1` | `pnpm --filter @agentforge/contracts test` | 0 | PASS | 6 files, 128 of 128 |
| Fuzz corpus | Mac | `0b745c1` | `forge_sensor_corpus_generator --check native/forge-sensor/fuzz/corpus` | 0 | PASS | "corpus matches the generator (41 files)" |
| Environment and probe script tests | Mac | `0b745c1` | `bash scripts/tests/verify-ebpf-env.test.sh`; `bash scripts/tests/probe-ebpf-features.test.sh` | 0, 0 | PASS | 181 passed, 0 failed, 0 skipped; 10 passed, 0 failed |

**Raw capture review (DEC-1C-06/16/23).** The two `file-net` runs each wrote `raw-capture.ndjson` (25 records of at most 64; 10 not eligible, 1 over the limit). Before they became fixtures every record was read: paths are only under `/run/user/1000/af-lab-<hex>/root` or empty (the `EFAULT` step), the exec filename is absent, and the only names are `af_lab_workload` and `bash`. They are byte-identical to the lab copies (`tests/data/live-kernel/`, SHA-256 `baefad68…` and `64c4be62…`, full digests in the lab checksum list).

## 4. Linux compile-only and lab builds

| Check | Environment | Commit | Command | Exit | Result | Real output |
|---|---|---|---|---|---|---|
| `native-ebpf-compile`: `vmlinux.h` from the runner, three BPF objects and skeletons, loader with Clang 18 and `-Werror`, non-live tests, clang-tidy on the Linux layer | Hosted CI, x86-64 | `d85dfbe` (run 48024824669) | CI job | 0 | PASS | Job success; part of 13 of 13 |
| `linux-integration`, GCC 13.3.0, warnings as errors, one job | Lab, aarch64, clean checkout | `0b745c1` | `cmake --build build/linux-integration --parallel 1`, then `ctest` in the build tree | 0 | PASS | 0 `warning:` lines; 332 of 332 (313 `portable`, 9 `linux`, 10 `ebpf`); `LiveKernelRecords` 5 of 5 |
| `linux-integration-clang`, Clang 18.1.3, warnings as errors | Lab, aarch64 | `0b745c1` | same, `build/linux-integration-clang` | 0 | PASS | 0 `warning:` lines; 332 of 332; `LiveKernelRecords` 5 of 5 |
| `linux-integration-asan`, Clang 18 with `AGENTFORGE_SANITIZE=address;undefined`, tests under `setarch "$(uname -m)" -R` | Lab, aarch64 | `0b745c1` | same, `build/linux-integration-asan` | 0 | PASS | 0 `warning:` lines; 332 of 332; no `AddressSanitizer` or `runtime error:` line; `LiveKernelRecords` 5 of 5. Non-live tests only |

The live runs used the `linux-integration` binaries of `d85dfbe` (section 2); `0b745c1` adds only a test and its data, so those binaries are unchanged by it.

Hosted CI: run 48024824669 on `d85dfbe`, 13 of 13 jobs success. Earlier runs on this branch: 48015247761 (`23ad24f`) cancelled by the next push; 48017657553 (`77b5a8d`) refused every job for an account billing condition, not a code failure (the repository was then made public by owner decision DEC-OPS-06); 48019888272 (`3d3acdc`) 13 of 13. The run on the final head and the merge are recorded in the handoff.

## 5. Live lab runs (automated)

**Method.** Commit `d85dfbe`, clean checkout (`uncommitted_paths=0`), built non-root by Claude Code. Daniel ran, in an interactive SSH session on 2026-12-08, the commands of [linux-validation.md section 11.7](../../operations/linux-validation.md#117-phase-1c-live-runs-authorized-lab-only) and typed the sudo password himself; the first `file-net` run at 09:24 UTC, the others between 10:02 and 10:03 UTC. Every run attached all five hooks as required (`tp_btf/sched_process_exec`, `tp_btf/sched_process_exit`, `tp_btf/sys_enter`, `tp_btf/sys_exit`, `tp_btf/inet_sock_set_state`); the kernel verifier accepted all three objects in every run.

**Records and independent reconciliation.** Each run directory was copied from `~/agentforge-lab-runs/` to [`lab-runs/`](lab-runs/) over non-root SSH. [`lab-runs/SHA256SUMS`](lab-runs/SHA256SUMS) was computed in the lab and verified against the copies: 75 files, all OK. Claude Code did not rely on the checker's verdict alone: it recomputed every counter identity from each `summary.json` and compared the event files with the workload manifests.

| Mode | Run directory | Loader exit | Checker | Process counters: seen / filtered / thread exits ignored / emitted / reservation failed | File enter: seen = filtered + stored + store failed | File exit: seen = filtered + without enter + skipped by mode + emitted + reservation failed | Network: seen = filtered + unattributed + intermediate + emitted + reservation failed | Sequence allocated; userspace received / dropped by policy / sequenced; gaps | Degraded | Detach (`af_` programs, maps; links) | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|
| file-net | `20261208T092409Z-file-net` | 0 | 87 of 87, 1 note | 18 / 14 / 1 / 3 / 0 | 195 = 169 + 26 + 0 | 196 = 169 + 1 + 0 + 26 + 0 | 52 = 3 + 37 + 4 + 8 + 0 | 37; 37 / 1 / 36; 0 | none | 0, 0; 1 → 0, 0; 1 | PASS |
| file-net (repeat) | `20261208T100202Z-file-net` | 0 | 87 of 87, 1 note | 17 / 13 / 1 / 3 / 0 | 195 = 169 + 26 + 0 | 196 = 169 + 1 + 0 + 26 + 0 | 52 = 3 + 37 + 4 + 8 + 0 | 37; 37 / 1 / 36; 0 | none | 0, 0; 1 → 0, 0; 1 | PASS |
| file-net-overflow (`--ring-bytes 4096 --pause-consumer-ms 5000`, burst of 400 opens) | `20261208T100224Z-file-net-overflow` | 0 | 41 of 41 | 2 records lost | 416 records lost | | 8 records lost | 437 = 11 delivered + 426 lost; 0 gaps | `source_loss` | 0, 0; 1 → 0, 0; 1 | PASS |
| file-net-timing (3 × 20 000 open and close pairs) | `20261208T100236Z-file-net-timing` | 0 | timing checks exit 0 | | | | | 20 048 = 1 789 delivered + 18 259 lost; 18 259 gaps | `source_loss` | 0, 0; 1 → 0, 0; 1 | PASS (functional); see section 8 for the loss |
| smoke (Phase 1B regression, `-mcpu=v3` process object) | `20261208T100247Z-smoke` | 0 | 38 of 38 | 49 / 32 / 0 / 17 / 0 | not loaded | not loaded | not loaded | 17; 17 / 0 / 17; 0 | none | 0, 0; 1 → 0, 0; 1 | PASS |

The link counted before and after every run is not AgentForge's (the pre-existing `tracing prog 2, attach_type modify_return` of the Phase 1B record).

**What the runs show (against [prompt 01c section 18](../../../prompts/01c-file-network-metadata.md#18-acceptance-criteria-and-definition-of-done)).**

- File operations: 18 opens, 4 renames and 3 unlinks per run, each step of the manifest in order with its `dirfd`, path after redaction, flags, mode and result: success, `ENOENT`, `EEXIST`, `ENAMETOOLONG` (path truncated and flagged), `EFAULT` (path unavailable, flagged; `read_errors` 1), an open from a second thread, `openat2`, `renameat2` with `RENAME_NOREPLACE`.
- Redaction: paths under the synthetic root verbatim; `private` cut to its prefix; the relative path and every path outside the root `<redacted>`; the file under `secret` absent from every output and counted once as `dropped_by_policy` (the userspace count 37 received, 36 sequenced).
- Network: IPv4 connection (connect, established, close), refused IPv4 connection (connect, close; no established), IPv6 connection (connect, established, close). The connect is attributed from the calling context; every later transition from the socket map, with the same socket cookie and the connecting process's key. 37 transitions of sockets not in the map (the listener side and other tasks' sockets) were counted as unattributed, not reported.
- Scope: the control workload ran the same steps in another cgroup and produced no event; the kernel counted its calls among the filtered ones (169 file calls and 3 connect transitions filtered in total, which also include other tasks of the guest).
- Privacy: none of the five planted markers (argument, environment, a redacted and a dropped file name, file content, TCP payload) appears in events, health, summary, capability report, raw capture or loader log.
- Coverage: the capability report lists 14 operations with their status on aarch64 (the legacy `open`, `creat`, `unlink` and `rename` calls `not_applicable`) and the 18 `not_observed` identifiers; the checker compared them with the expectations file.
- Detach and privilege: effective capabilities exactly `cap_perfmon`, `cap_bpf`; zero `af_` programs and maps and the link count unchanged after every run; `bpf_descriptors_after_stop` 0.
- Repeatability: the two `file-net` runs give the same file and network counters and the same sequence of record kinds (compared in the regression test's golden dumps).
- The one checker note in each `file-net` run is `file_exit_without_enter` 1: a call that was already in progress when the hooks attached returned afterwards. It is counted, as designed, and stays under DC-SEN-022.
- Overflow: the kernel counted 426 reservation failures across the three groups; `dropped_at_source` equals them; health degraded with `source_loss`; every identity held. **No sequence gap was seen**, because the lost records came after the last delivered record of their CPU: such trailing loss is visible only through the kernel counters (threat model M-06, corrected in version 0.8).

## 6. Timing (indicative only)

From the `file-net-timing` run's three JSON files, 20 000 open and close pairs of one synthetic file each, on the 2 vCPU guest:

| Condition | Elapsed (ns) | ns per open and close pair |
|---|---|---|
| Without the sensor | 14 971 243 | 748 |
| Sensor attached, task outside the allowlist | 15 925 410 | 796 |
| Sensor attached, task inside the allowlist | 17 859 868 | 892 |

These are single runs without repetition, warm-up control or CPU isolation, so they are indicative and have no threshold; the benchmark method of DC-SEN-020 is not in place. In the in-scope run 18 259 of 20 048 records were lost (section 8), so the in-scope time includes the cost of failed reservations rather than of delivered records.

## 7. Owner demonstration (owner-operated, separate from the automated runs)

**Record.** [`owner-demo-2026-12-08-d85dfbe/`](owner-demo-2026-12-08-d85dfbe/): the sensor's own output (`out/sensor.txt`, 3 700 lines, 3 605 event lines), its final summary (`out/summary.json`), the loopback HTTP server's access log (`out/http.log`), the demonstration's redaction policy (`policy.json`) and the observed scope's cgroup path (`cgroup-path`). Claude Code copied them from `/run/user/1000/af-demo/` over non-root SSH after Daniel reported the demonstration complete; [`SHA256SUMS`](owner-demo-2026-12-08-d85dfbe/SHA256SUMS) was computed in the lab (5 files, all OK). The files are unchanged. Daniel ran every command and typed every sudo password himself, on 2026-12-08 between about 10:07 and 10:22 UTC, in three interactive SSH terminals, following `prepare-file-net-demo.sh` and [DEVELOPMENT.md section 9.9](../../../DEVELOPMENT.md). Claude Code ran nothing during the demonstration.

**Setup.** Commit `d85dfbe`, clean; the binaries of section 2. Terminal 2: Daniel's `bash` (PID 50261) in the transient scope `af-demo.scope` (cgroup ID 18414). Terminal 3: `python3 -m http.server 18080 --bind 127.0.0.1` outside the observed scope. Terminal 1: the loader with `--format pretty --file-hooks required --network-hooks required --redaction-policy policy.json` (policy `lab-file-net-1` for `/run/user/1000/af-demo/root`: `secret` dropped, `private` prefix only, the rest of `root` verbatim, everything else redacted).

**Verified against the saved output, step by step.**

| Step (Terminal 2 unless stated) | Observed in `sensor.txt` | Result |
|---|---|---|
| Start | `source=live_kernel`, `capabilities=cap_perfmon,cap_bpf`, allowlist `18414`, five hooks `attached (required)`, `boot_id=6fc6b3af-…` | PASS |
| `echo … > notes.txt` (shell redirection) | `#1 OPEN pid=50261 comm=bash path=".../root/notes.txt" (verbatim) flags=O_WRONLY\|O_CREAT\|O_TRUNC result=ok`; no `EXEC` (the shell predates the sensor) | PASS |
| `cat notes.txt` | `EXEC` of `cat`, then `#33 OPEN` with the same PID and start time, `result=ok`, then its `EXIT` 0: process-to-file correlation | PASS |
| `cat missing.txt` | `#66 OPEN ... missing.txt result=ENOENT`; `EXIT` status 1 | PASS |
| `mv notes.txt renamed.txt` | `#104 RENAME` both paths verbatim, `RENAME_NOREPLACE`, `result=ok` | PASS |
| `unlink renamed.txt` twice | `#137 UNLINK result=ok`, `#170 UNLINK result=ENOENT` | PASS |
| `touch private/payroll.txt` | `#203 OPEN path=".../root/private/<redacted>" (prefix_only)`; the name appears nowhere | PASS |
| `touch secret/token.txt` | No line; final `dropped_by_policy=1`; the name appears nowhere | PASS |
| `cat /etc/hostname` | Its open shows `path="<redacted>"`; the host name appears nowhere | PASS |
| `curl http://127.0.0.1:18080/` | `#339 TCP_CONNECT by=process_context socket=21`, `#340 TCP_ESTABLISHED` and `#342 TCP_CLOSE` (`last_ack->close`) `by=socket_map socket=21`, all PID 50304 (curl), then `EXIT` 0: process-to-network correlation | PASS |
| `curl -H 'Authorization: Bearer <synthetic token>' …` | `#413`, `#414`, `#416`: the same pattern on `socket=24`, PID 50310. No `Authorization`, `Bearer`, token, URL path, `GET` or response text in any output | PASS |
| `curl http://127.0.0.1:18081/` (closed port) | `#487 TCP_CONNECT`, `#488 TCP_CLOSE` (`syn_sent->close`), no `TCP_ESTABLISHED`; `EXIT` status 7 (curl's "failed to connect"): a failed connection reported | PASS |
| `af_lab_workload --time-opens 20000`, twice | 1 740 and 1 360 opens of `timing.txt` delivered; health `degraded:source_loss`; `rb_reserve_failed` 18 260 after the first and 36 900 after the second. Loss accounting | PASS (accounting); loss itself: section 8 |
| Terminal 3: `echo`, `cat` and `unlink` of `af-demo/root/outside.txt` and `curl` to 18080 (negative test) | `http.log` has a `GET /` at 10:21:29 with no sensor line for it; `outside.txt` appears 0 times; the kernel's filtered counters rose (file 704 → 841, network 2 → 3) | PASS |
| Stop (Ctrl-C) | `stopped (SIGINT); hooks detached; BPF descriptors left in this process: 0` | PASS |
| Final counters | Process 71 = 45 + 0 + 26 + 0; file enter 41 313 = 841 + 40 472 + 0; file exit 41 313 = 841 + 0 + 0 + 3 572 + 36 900; network 45 = 3 + 30 + 4 + 8 + 0; sequence allocated 40 506 = 26 + 3 572 + 8 + 36 900; userspace received 3 606, dropped by policy 1, sequenced and sink accepted 3 605, `kernel_seq_gaps` 36 900, undelivered at stop 0; reconciliation `kernel`, `file_group`, `network_group`, `sequence_allocation`, `kernel_to_userspace`, `pipeline` all `ok`; final state `stopped`, `source_loss` | PASS |

**Privacy scan of the saved demonstration files (Claude Code, 2026-12-08).** Zero matches in `sensor.txt` and `summary.json` for `token`, `Bearer`, `Authorization`, `token.txt`, `payroll.txt`, `outside.txt`, the `secret` directory path, the file content `hello`, the host name, `GET /` and `HTTP/1`. The only file names in clear are those under `af-demo/root`: `missing.txt` (1 line), `notes.txt` (3), `renamed.txt` (3) and `timing.txt` (3 102). Addresses are only `127.0.0.1`. The `HEAD /` at 10:07:44 in `http.log` predates the sensor's start (about 10:12:44) and is the server check of the preparation step.

**Owner-reported, not in the saved files.** The two `--time-opens 20000` runs printed `failed 0`, `ns_per_open_close` 1 413 and 926 (`elapsed_ns` 28 272 929 and 18 530 105) to Terminal 2; Daniel reported these values, which Claude Code could not check against a file. Daniel also reported that the four manual verification commands of the script (the two privacy `grep`s and the two `bpftool` listings) returned zero. The automated runs' detach checks (section 5) are independent of these.

**Observations.** (1) The first health line again reads `state=starting degraded:hook_unavailable` before attachment; this is the known Phase 1A health rule, scheduled for 1D (DEC-1C-04). (2) Once `source_loss` appears the health state stays `degraded` until the end, as designed: loss is never forgotten within a run. (3) The pretty format writes one line per event to the terminal, which slows the consumer further than the JSON output of the automated runs.

## 8. Ring-buffer loss: a measured performance limitation (DC-SEN-023)

| Run | Offered in-scope records | Delivered | Lost (`rb_reserve_failed`) | Loss |
|---|---|---|---|---|
| `file-net` (twice) | 37 | 37 | 0 | 0 % |
| `file-net-overflow` (4 KiB ring, consumer paused 5 s, on purpose) | 437 | 11 | 426 | 97 % |
| `file-net-timing` (default 256 KiB ring, 20 000 in-scope pairs in about 18 ms) | 20 048 | 1 789 | 18 259 | 91 % |
| Owner demonstration (default ring, `--format pretty`, two storms of 20 000 opens) | 40 506 | 3 606 | 36 900 | 91 % |

What is established:

- **Loss accounting works.** Every lost record was counted in the kernel at the moment of loss, every reconciliation identity held, health reported `source_loss`, and nothing was substituted or silently dropped. This is the accounting part of NFR-SEN-011, met live.
- **Lossless collection at burst rates does not.** A file record is 360 bytes, so the default ring holds about 700 of them. The synthetic storm offers on the order of a million open calls per second from one task; the consumer, sharing two vCPUs with the workload, drains far fewer. The functional runs, at 37 records, had zero loss; nothing between those two points was measured.
- **Trailing loss leaves no gap.** In the overflow run 426 records were lost and no sequence gap appeared. A consumer that sees only the event stream (for example a downstream receiver in 1D) cannot detect such loss without the kernel counters.
- **Security reading.** An allowlisted workload can flood its own file calls to make the sensor lose records about it. The loss is visible; the lost operations are not (threat model 0.8, section 10C.3).

What is not established: the sustainable zero-loss rate, where the consumer spends its time, and whether ring size, wake-up batching, a separate consumer thread or a cheaper output path change the picture. None of these was tried in 1C, and nothing in this record says the limitation is resolved. The investigation and its acceptance criteria are in the register (DC-SEN-023), in [prompt 01d](../../../prompts/01d-transport-spool-health.md) sections 14, 15, 18 and 19, and in [prompt 01e](../../../prompts/01e-extended-file-network-telemetry.md) sections 14 and 18 (a known delivery capacity before 1E-3).

## 9. Requirements covered

| Requirement | Evidence |
|---|---|
| FR-SEN-010 (selected file and network connection metadata) | Sections 5 and 7 |
| FR-SEN-024 (file open, unlink and rename metadata; requested paths labelled unresolved) | Sections 3, 5 and 7 |
| FR-SEN-025 (TCP connect, established and close; socket-map attribution) | Sections 5 and 7 |
| FR-SEN-026 (redaction policy before output; policy drops counted) | Sections 5 and 7 |
| FR-SEN-027 (coverage report per architecture) | Section 5 |
| FR-SEN-028 (required and optional hook groups; fail closed; default off) | Section 5 (both groups required); the optional and failure paths are covered by Linux tests without privilege (section 4) |
| NFR-SEN-011 (bounded maps, every loss counted and reconciled) | Sections 5, 7 and 8. Accounting met; delivery capacity is DC-SEN-023 |
| NFR-PRV-003 (no content, payload, argument, environment or credential) | Sections 5 and 7 |
| NFR-SEN-001 (overhead) | Section 6: indicative only; the benchmark remains open (DC-SEN-020) |

## 10. Not run, blocked and not applicable

| Item | Label | Reason |
|---|---|---|
| x86-64 live validation, legacy calls `open`, `creat`, `unlink`, `rename`, compat detection | BLOCKED | No authorized x86-64 live environment (OD-05); compile-only in CI |
| 32-bit system calls | BLOCKED | The lab's CPU cannot run AArch32 tasks (DC-SEN-008) |
| Sustained zero-loss rate, consumer profile | NOT RUN | Not in 1C scope; DC-SEN-023, investigation in 1D |
| Overhead benchmark with method and targets | NOT RUN | DC-SEN-020, Phase 1 gate; 1C timing is indicative |
| Privileged run of the sanitizer build | NOT RUN | Optional; needs its own authorization |
| Owner's manual `bpftool` and `grep` checks of the demonstration | Owner-reported | Typed by Daniel; their output was not saved. Independent checks: section 5 detach columns and the privacy scan in section 7 |
| `clang-format` on the BPF C sources | NOT APPLICABLE to the gate | Outside the configured format scope, as in 1B |

## 11. Lab cleanup checklist

| Item | State |
|---|---|
| BPF programs, maps and links left by AgentForge | None after every automated run (section 5); the loader reported 0 descriptors after the demonstration |
| Loader processes | None running (non-root `ps` check after the demonstration) |
| Transient scopes | The harness's `af-lab-*` scopes ended with their workloads. `af-demo.scope` (Daniel's Terminal 2 shell) ends with `exit` in that terminal |
| Demonstration directory | `/run/user/1000/af-demo` (tmpfs) still present at the copy; Daniel removes it with `prepare-file-net-demo.sh --clean`, and it disappears at the next reboot regardless |
| Run outputs | `~/agentforge-lab-runs/` in the guest, outside the repository; copied here with checksums |
| Build trees | `build/linux-integration`, `linux-integration-clang`, `linux-integration-asan` in the guest checkout, ignored by Git |
| Packages, kernel, configuration, snapshots | Unchanged; nothing installed; no snapshot created, restored or deleted |
| Credentials | None added; no GitHub credential on the guest; no sudo password captured |
| VM power state | Running; Daniel decides when to power it off |

## 12. Reproduce

Build (non-root, lab) and automated runs (Daniel, interactive): [linux-validation.md section 11.7](../../operations/linux-validation.md#117-phase-1c-live-runs-authorized-lab-only). Three-terminal demonstration: [DEVELOPMENT.md section 9.9](../../../DEVELOPMENT.md). Verify the copied records: `cd docs/evidence/phase-1c/lab-runs && shasum -a 256 -c SHA256SUMS` and `cd docs/evidence/phase-1c/owner-demo-2026-12-08-d85dfbe && shasum -a 256 -c SHA256SUMS`. Replay the captured records: `ctest --preset dev -R LiveKernelRecords`.
