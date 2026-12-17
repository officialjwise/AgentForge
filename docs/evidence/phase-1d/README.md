# Phase 1D evidence: transport, spool, attribution, health and delivery capacity

This file records what was actually run for Phase 1D, where it ran and what it returned. Every number is copied from real command output or from the saved run artifacts. Result categories are kept apart as [linux-validation.md section 11.5](../../operations/linux-validation.md#115-result-categories-reported-separately) requires (portable and mock tests; Linux compile-only; live lab runs; owner demonstration), with the labels PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE. Live results hold for one kernel and architecture only: Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`. Nothing here claims x86-64 live support.

Sections are added as Phase 1D work is run. This revision records the baseline capacity sweep (section 1), the corrected capacity sweep with its analysis (section 2), the lab checks of the merged workstreams (section 3) and the portable, CI and loopback results of the delivery integration and of the lab harness's delivery steps (section 4). No live run with delivery is recorded yet.

## 1. Baseline delivery-capacity sweep at `422ac47` (defective adaptive search)

**Status: the sweep ran and every step PASSED its checks, but its adaptive rate search was defective. It is preserved as evidence of that defect and is not a capacity investigation.** Its individual measurements are usable after the per-step validation below. DC-SEN-023 stays open (DEC-1C-31): Phase 1C showed loss accounting, not lossless collection, and this sweep does not establish the highest lossless rate.

### 1.1 What ran

| Item | Value |
|---|---|
| Authorization | Daniel, 2026-12-08: privileged baseline capacity sweep at `422ac479bdc73ed6d9aff55128be18515de29df2`, 30 s paced steps, ring sizes 256 KiB, 1 MiB and 4 MiB (DEC-1D-08), bisection, bursts and both output formats; 256 KiB default and all collection and loss policies unchanged |
| Operator | Daniel, in his own interactive terminal (he typed every `sudo` password). Claude Code used non-root BatchMode SSH only, to read results |
| Command | `ssh -t agentforge-lab 'cd ~/src/AgentForge && git rev-parse HEAD && bash native/forge-sensor/tests/lab/run-capacity.sh --confirm-host agentforge-lab'` |
| Commit | `422ac479bdc73ed6d9aff55128be18515de29df2` in every step record; `uncommitted_paths=0` in all 20 run summaries |
| Target | `agentforge-lab`: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 1.9 GiB; boot ID `6fc6b3af-3c09-4380-9c21-e23bb5bc9dec` in all 20 steps |
| Privileges | The loader ran as uid 1000 with exactly `cap_perfmon` and `cap_bpf` (`effective_capabilities` in every summary) |
| Time | Sweep directory `20261208T155344Z-capacity-sweep`; first step 15:53:44 UTC, last step 16:05:37 UTC |
| Exit codes | All 20 steps: `loader_exit=0`, `checker_exit=0`, `result=PASS`, `step_exit` 0. Daniel reported that the final loader and checker exited 0. The sweep script's own exit code was not written to a file; with no failed step its code path is exit 0 |
| Cleanup | All 20 steps: detach before and after `af_programs=0 af_maps=0 links=1`, `detach_ok=1`, `bpf_descriptors_after_stop` 0, `stop_reason` SIGINT. After the sweep: no `af_` cgroup under `/sys/fs/cgroup`, no cached sudo credentials, no sensor or harness process |
| Guest state after | 21 GiB free of 29 GiB on `/`; 1 672 MiB available memory; run directories 207 MiB in `~/agentforge-lab-runs` |

### 1.2 The defect

`capacity-step.json` stores its counters as 64-bit decimal strings (`"0"`), and `run-capacity.sh` at `422ac47` compared them with the number `0`. In jq a string never equals a number, so every step was marked `loss_free: false`. For each ring and format the search therefore ran 1 000 opens per second, judged it lossy, bisected **down** to 500, 250 and 125 per second, and ran the burst. 5 000, 20 000 and 100 000 per second were never offered. The summary the script printed to Daniel's terminal (highest loss-free paced step 0 for every ring and format) was derived from the same wrong flags and is wrong. The flags in `rows.ndjson` and `sweep.json` are preserved unchanged.

Found by Claude Code while the sweep was running, from the first rows: 30 020 of 30 020 file records delivered with no loss at any stage, yet `loss_free: false`. Daniel let the sweep finish without interruption. The fix (`d7d8669` and the following commit) validates every counter, compares counters as numbers, checks every loss stage and the end-to-end identity, aborts the search on an invalid record, and adds regression tests (`capacity-lib.test.sh`, run in CI; section 11.8 of linux-validation.md).

### 1.3 Per-step results

Measured values from the step records and the loader summaries. "Numbered" is records the kernel numbered (all hook groups; 25 more than the 30 000 offered opens at 1 000 per second come from the harness's own process and file operations in the cgroup). "Emitted" is file records the kernel wrote into the ring (the field `file_records_delivered` of schema 1.0 holds this kernel emission count, not sink acceptance). "Sink" is records the sink accepted. CPU is seconds of the loader's two worker threads during the workload (the main thread used at most 0.13 s). Class is the **post-hoc** classification with the corrected classifier (section 1.5); the original flag was `false` for every step.

| Format | Ring | Step | Achieved /s | Numbered | Emitted | Lost in kernel | Seq gaps | Queue dropped | Sink | Worker CPU s | Class |
|---|---|---|---|---|---|---|---|---|---|---|---|
| json | 256 KiB | 1 000 /s | 1 000 | 30 025 | 30 020 | 0 | 0 | 0 | 30 025 | 2.15 + 1.65 | loss-free |
| json | 256 KiB | 500 /s | 500 | 15 025 | 15 020 | 0 | 0 | 0 | 15 025 | 1.96 + 1.80 | loss-free |
| json | 256 KiB | 250 /s | 250 | 7 525 | 7 520 | 0 | 0 | 0 | 7 525 | 0.65 + 0.68 | loss-free |
| json | 256 KiB | 125 /s | 125 | 3 775 | 3 770 | 0 | 0 | 0 | 3 775 | 0.21 + 0.17 | loss-free |
| json | 256 KiB | burst 20 000 | unpaced | 20 025 | 1 179 | 18 841 | 18 841 | 0 | 1 184 | 0.07 + 0.02 | lossy |
| json | 1 MiB | 1 000 /s | 1 000 | 30 025 | 30 020 | 0 | 0 | 0 | 30 025 | 4.61 + 2.89 | loss-free |
| json | 1 MiB | 500 /s | 500 | 15 025 | 15 020 | 0 | 0 | 0 | 15 025 | 1.83 + 1.59 | loss-free |
| json | 1 MiB | 250 /s | 250 | 7 525 | 7 520 | 0 | 0 | 0 | 7 525 | 0.62 + 0.49 | loss-free |
| json | 1 MiB | 125 /s | 125 | 3 775 | 3 770 | 0 | 0 | 0 | 3 775 | 1.52 + 1.67 | loss-free |
| json | 1 MiB | burst 20 000 | unpaced | 20 025 | 3 700 | 16 320 | 16 320 | 0 | 3 705 | 0.30 + 0.07 | lossy |
| json | 4 MiB | 1 000 /s | 999 | 30 025 | 30 020 | 0 | 0 | 0 | 30 025 | 6.94 + 4.36 | loss-free |
| json | 4 MiB | 500 /s | 500 | 15 025 | 15 020 | 0 | 0 | 0 | 15 025 | 5.98 + 3.36 | loss-free |
| json | 4 MiB | 250 /s | 250 | 7 525 | 7 520 | 0 | 0 | 0 | 7 525 | 3.00 + 3.77 | loss-free |
| json | 4 MiB | 125 /s | 125 | 3 775 | 3 770 | 0 | 0 | 0 | 3 775 | 1.15 + 1.25 | loss-free |
| json | 4 MiB | burst 20 000 | unpaced | 20 025 | 11 800 | 8 220 | 8 220 | **4 104** | **7 701** | 1.03 + 0.44 | lossy |
| pretty | 256 KiB | 1 000 /s | 1 000 | 30 025 | 30 020 | 0 | 0 | 0 | 30 025 | 3.13 + 3.50 | loss-free |
| pretty | 256 KiB | 500 /s | 500 | 15 025 | 15 020 | 0 | 0 | 0 | 15 025 | 1.72 + 1.88 | loss-free |
| pretty | 256 KiB | 250 /s | 250 | 7 525 | 7 520 | 0 | 0 | 0 | 7 525 | 1.77 + 2.29 | loss-free |
| pretty | 256 KiB | 125 /s | 125 | 3 775 | 3 770 | 0 | 0 | 0 | 3 775 | 0.79 + 0.89 | loss-free |
| pretty | 256 KiB | burst 20 000 | unpaced | 20 025 | 1 815 | 18 205 file + 3 process | **18 192** | 0 | 1 817 | 0.04 + 0.01 | lossy |

Every paced step met its requested rate (`workload_met_requested_rate` true; the 4 MiB 1 000 /s step achieved 999 per second, within the 95 % threshold). In every step the sensor's six reconciliation identities held, network records were 0 (the workload opens files only) and parser, normalizer, policy and sink losses were 0.

Memory, from a read-only external monitor sampling `/proc/<pid>/status` once per second over non-root SSH (`memory-monitor-external.log`; the harness at `422ac47` did not record memory): loader peak RSS (VmHWM) 22 084 to 22 424 KiB in every step, current RSS 4 864 to 22 424 KiB, guest `MemAvailable` never below 1 668 756 KiB. The peak is reached at startup and does not grow with rate or ring size in these runs. Bursts last under a second, so their 1 s samples are sparse.

### 1.4 Investigations

**4 MiB JSON burst: a second bottleneck after the ring.** The kernel numbered 20 025 records. 8 220 file records failed ring reservation; 11 800 file records (11 805 with the process records) reached userspace and were sequenced. The bounded queue then dropped **4 104** of them, and the sink accepted **7 701** (11 805 = 7 701 + 4 104 + 0 rejected; `degraded_reasons` `source_loss` and `queue_overflow`). The queue holds 4 096 records and drops the newest when full (`QueueConfig` defaults: capacity 4096, `drop_newest`; poll batch 64, sink batch 256). With the 4 MiB ring the producer drained a backlog of about 11 800 records faster than the consumer wrote JSON lines to the sink, so the queue overflowed. At 256 KiB and 1 MiB the ring held fewer records than the queue, and the queue dropped nothing. In this burst, a larger ring moved part of the loss from the kernel to the userspace queue rather than removing it; kernel emission (11 800) and final sink acceptance (7 701) differ by exactly the queue drops. One run, indicative only. No queue or ring default is changed; any change needs measured results and Daniel's approval (DEC-1C-31).

**256 KiB pretty burst: 18 208 reservation failures but 18 192 sequence gaps.** Reservation failures were 18 205 file and 3 process records, 18 208 in all, equal to `dropped_at_source`; `undelivered_at_stop` was 0. The loader counts gaps per CPU as the highest kernel sequence number delivered from that CPU minus the records delivered from it (`track_kernel_seq` in `libbpf_process_source.cpp`), so a record lost after the last delivered record of its CPU leaves no gap. Records numbered = received + dropped (20 025 = 1 817 + 18 208) holds per CPU, so the difference, **16 records**, is exactly the trailing loss: records lost after the last delivered record of their CPU. They are counted by the kernel reservation counters, not by the gaps. This is why the corrected classifier checks reservation failures of every hook group directly, and why ADR-0023 carries the per-stage cumulative loss counters in heartbeats: a receiver that saw only sequence numbers would miss trailing loss. In the other 19 steps gaps equal drops (trailing loss 0).

**Ring retention during a burst.** Records the ring passed to userspace in a 20 000-open burst: 1 179 (json) and 1 815 (pretty) at 256 KiB, 3 700 at 1 MiB, 11 800 at 4 MiB. With 360-byte file records plus the ring's 8-byte record header, the rings hold about 712, 2 849 and 11 397 records at once; the counts above are higher because the consumer drains while the burst runs. The figures scale with the ring size, as expected, and are single runs.

**Observation, not a conclusion.** At the same paced rate the loader's worker CPU was higher with the larger rings (1 000 per second: 3.8 s at 256 KiB, 7.5 s at 1 MiB, 11.3 s at 4 MiB over 30 s), and the 1 MiB 125 per second step used more than its 250 per second step. Single runs, two shared vCPUs, no CPU isolation: the cause is not established and needs the corrected sweep and repetitions before any interpretation.

### 1.5 Post-hoc classification

`reclassification-post-hoc.ndjson` classifies each of the 20 steps with the corrected `capacity-classify.jq` (the commit that adds this file), applied to each step's original `capacity-step.json` with the stage counters of its own original `summary.json` attached; the original files are not modified. It is an analysis of preserved measurements, labeled as such, not a rerun: 16 paced steps loss-free, 4 bursts lossy, none invalid. It does not establish a highest lossless rate, because no step above 1 000 per second was offered.

### 1.6 Files

`lab-runs/capacity-baseline-422ac47/`: the sweep directory (`sweep.json`, `rows.ndjson`, 20 step logs) and the 20 step run directories as written by the harness, without the event output files; `memory-monitor-external.log`; `reclassification-post-hoc.ndjson`. `SHA256SUMS` covers every file in the directory. `SHA256SUMS.all-original-files` covers all 342 original files, including the 20 event output files (`events.ndjson`, `events.pretty.txt`, 201 MiB of synthetic file-open records) that are not committed because of their size; that manifest was checked against `sha256sum` run in the lab on the originals, which remain unchanged in `~/agentforge-lab-runs/` on `agentforge-lab`. Archiving them in approved private storage is Daniel's decision.

### 1.7 What this does not show

The highest lossless sustained rate at any ring size or format; behavior above 1 000 opens per second; repeatability (one run per step); behavior with CPU isolation; x86-64; network or exec load; the effect of the Phase 1D transport and spool on delivery capacity (the post-integration rerun of DC-SEN-023).

## 2. Corrected delivery-capacity sweep at `60fb75a`

**Status: all 27 steps ran and passed their checks. Independent validation agrees with the harness on every step, and every loss was counted at its stage: no silent loss. The sweep is not an operating capacity.** It was one run per step, of an **unoptimized Debug build**, on a host that was building and testing other work and was on battery. Its loss-free rates are indicative only, and the comparison between ring sizes is not established. DC-SEN-023 stays open (DEC-1C-31, DEC-1D-10).

"Loss-free" in this section means **100 % capture** of the step: every record the kernel numbered was accepted by the sink, and every loss counter at every stage was zero. There is no loss threshold. The 95 % figure in the workload generator, `met_requested_rate`, was never a capture criterion. It was the generator's own check of whether it offered the requested load, and it is replaced by an exact pacing check (section 2.5).

### 2.1 What ran

| Item | Value |
|---|---|
| Authorization | Daniel, 2026-12-08, DEC-1D-10: corrected privileged sweep at `60fb75ad69f71c920d98cf41b1d8c6edaf8db72f`. Same 30 s duration, ring sizes, bursts and output formats. Defaults, collection policies and loss handling unchanged |
| Operator | Daniel, in his own interactive terminal; he typed every `sudo` password. Claude Code used only non-root BatchMode SSH, to read results |
| Command given | `ssh -t agentforge-lab 'cd ~/src/AgentForge \|\| exit 2; if [ "$(git rev-parse HEAD)" != 60fb75ad69f71c920d98cf41b1d8c6edaf8db72f ] \|\| [ -n "$(git status --porcelain)" ]; then echo "REFUSED: checkout is not a clean 60fb75a"; exit 2; fi; echo "checkout verified: $(git rev-parse HEAD)"; bash native/forge-sensor/tests/lab/run-capacity.sh --confirm-host agentforge-lab 2>&1 \| tee ~/agentforge-lab-runs/corrected-sweep-60fb75a-terminal.log; echo "sweep exit ${PIPESTATUS[0]}" \| tee -a ~/agentforge-lab-runs/corrected-sweep-60fb75a-terminal.log'` |
| Terminal log and sweep exit code | **Not captured.** `~/agentforge-lab-runs/corrected-sweep-60fb75a-terminal.log` does not exist, so the sweep script's own exit code is unknown. All 27 steps have `step_exit` 0 and none is invalid, and on that path the script exits 0 |
| Commit | `60fb75a` in every step record; `uncommitted_paths=0` in all 27 run summaries |
| Binaries | Both sweeps ran the same two binaries. The loader `forge_sensor_smoke` (sha256 `2fc725cc285e45fd48b30a583f616f4aee5d2f45e02050a7db2aca923f1f2f40`) was linked at `0b745c1`. The workload `af_lab_workload` (sha256 `38be8239c57c087166895bdff95f5f4460627077cb8e67f428fe0e329f61ecc5`) was linked at `422ac47`. Every source both are built from is identical at `60fb75a` (`git diff`: only `af_lab_workload.cpp`, `README.md` and the OpenSSL entry in `vcpkg.json` changed after `0b745c1`, and nothing outside `tests/lab` after `422ac47`). Copies with these digests are kept in the lab at `~/agentforge-lab-runs/sweep-binaries-0b745c1-422ac47/` |
| Build type | `linux-integration` preset, which inherits `dev`: `CMAKE_BUILD_TYPE` Debug, GCC 13.3.0, compile flags `-g` only. That means **no optimization (`-O0`) and assertions enabled**. The same build was used for the baseline sweep and the Phase 1C live runs. Neither sweep recorded its build type (section 2.4) |
| Target | `agentforge-lab`: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 1.9 GiB; boot ID `6fc6b3af-3c09-4380-9c21-e23bb5bc9dec` in all 27 steps |
| Privileges | The loader ran as uid 1000 with exactly `cap_perfmon` and `cap_bpf` in all 27 steps |
| Time | Sweep directory `20261208T162914Z-capacity-sweep` (guest clock). The guest clock ran **about 270 s behind real time** until NTP stepped it at 16:47:40 (section 2.6). In real UTC, the first step's gate opened at about 16:33:51 and the last step ran at 16:50:17 |
| Exit codes and cleanup | All 27 steps: `result=PASS`, `loader_exit=0`, `checker_exit=0`, `step_exit` 0. Detach counts before and after were `af_programs=0 af_maps=0 links=1`, with `detach_ok=1` and `bpf_descriptors_after_stop` 0. Every step stopped on `SIGINT` with `final_state` stopped, and all six reconciliation identities held |
| Host (Mac) | On battery: the power log mentions AC last at 14:15:59 and battery from 16:18:12 on, and the Mac was still discharging at 18:13. macOS Low Power Mode is set on for battery power (`pmset`: Battery Power `lowpowermode 1`, AC Power `0`), so the sweep most likely ran in Low Power Mode; the power log does not record the mode itself. Builds, tests and clang-tidy ran on the Mac during every step (section 2.6) |
| Guest resources | `MemAvailable` was at least 1 651 MiB after every step (step records) and never below 1 670 116 KiB (1 631 MiB) in the external 5 s monitor. Disk free fell from 22.1 GB to 18.7 GB, for 3.35 GB of event output. Loader peak RSS was 22 080 to 22 292 KiB; RSS after the workload was 9 108 to 17 572 KiB and grows with the ring size |

### 2.2 Validation

Claude Code collected all 516 original files over non-root SSH, from the sweep directory and the 27 step directories. The 489 files other than the 27 event outputs were copied here and checked against `sha256sum` run in the lab (`SHA256SUMS.all-original-files`). The event outputs total 3 354 144 517 bytes of synthetic file-open records and are not committed; their digests are in the same manifest, and the originals remain unchanged in `~/agentforge-lab-runs/` on `agentforge-lab`.

`independent-classification.ndjson` reclassifies each original `capacity-step.json` with `capacity-classify.jq` and checks the step record against the loader's own `summary.json`: the stage counters, records numbered, records accepted, file records emitted and queue drops. Results: **the classification agrees with the harness's recorded classification in 27 of 27 steps**, and every step record matches its loader summary in 27 of 27. In every step, every record the kernel numbered was either accepted by the sink or counted at exactly one loss stage. Kernel ring reservation failures of every hook group equal the records dropped at source, the userspace identities hold, and parser, normalizer, policy and sink losses are 0. Trailing kernel loss, which sequence gaps cannot see, occurred in two steps, 25 and 39 records; the reservation counters counted it.

Every step also shows `exit_without_enter` 1 in the kernel file group: one file call that was already in progress when the hooks attached. That call was never in the observation window, so it is not a lost record.

### 2.3 Per-step results

Steps are listed in run order. "Achieved" is the generator's exact rate (opens divided by elapsed time; the generator's own integer is truncated). "Backlog" is `max_backlog_opens`: the furthest the generator's catch-up schedule fell behind, which measures how long the workload itself was descheduled. "Numbered" counts records the kernel numbered; it is 48 more than the opens because of the harness's own process and file operations in the cgroup. "Emitted" counts file records the kernel wrote into the ring. "Lost in kernel" counts ring reservation failures across all hook groups. "Queue" counts records the userspace queue dropped, and "Sink" counts records the sink accepted. CPU is in seconds over the measurement window of about 32 s: the consumer (sink) thread, then the producer (ring, parse, normalize, sequence) thread. The main thread used at most 0.19 s.

| Format | Ring | Step | Achieved /s | Backlog | Numbered | Emitted | Lost in kernel | Seq gaps | Queue | Sink | CPU consumer + producer | Class |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| json | 256 KiB | 1 000 /s | 1 000.0 | 372 | 30 048 | 30 043 | 0 | 0 | 0 | 30 048 | 7.49 + 5.00 | loss-free |
| json | 256 KiB | 5 000 /s | 4 999.7 | 1 394 | 150 040 | 137 694 | 12 341 | 12 316 + 25 trailing | 35 065 | 102 634 | 24.34 + 12.93 | lossy |
| json | 256 KiB | 3 000 /s | 3 000.0 | 1 217 | 90 048 | 83 260 | 6 783 | 6 783 | 0 | 83 265 | 18.33 + 9.78 | lossy |
| json | 256 KiB | 2 000 /s | 2 000.0 | 427 | 60 048 | 60 043 | 0 | 0 | 0 | 60 048 | 9.96 + 6.48 | loss-free |
| json | 256 KiB | 2 500 /s | 2 499.8 | 408 | 75 046 | 75 041 | 0 | 0 | 0 | 75 046 | 11.42 + 5.94 | loss-free |
| json | 256 KiB | burst 20 000 | in 295 ms | | 20 048 | 2 546 | 17 497 | 17 497 | 0 | 2 551 | 0.59 + 0.26 | lossy |
| json | 1 MiB | 1 000 /s | 1 000.0 | 100 | 30 048 | 30 043 | 0 | 0 | 0 | 30 048 | 5.62 + 3.73 | loss-free |
| json | 1 MiB | 5 000 /s | 4 999.9 | 370 | 150 047 | 150 042 | 0 | 0 | 0 | 150 047 | 19.02 + 7.58 | loss-free |
| json | 1 MiB | 20 000 /s | 19 999.8 | 407 | 600 044 | 592 436 | 7 603 | 7 603 | 347 746 | 244 695 | 27.73 + 19.22 | lossy |
| json | 1 MiB | 12 500 /s | 12 499.9 | 920 | 375 045 | 374 884 | 156 | 156 | 75 260 | 299 629 | 29.05 + 12.98 | lossy |
| json | 1 MiB | 8 750 /s | 8 749.9 | 385 | 262 547 | 262 542 | 0 | 0 | 0 | 262 547 | 26.40 + 10.29 | loss-free |
| json | 1 MiB | 10 625 /s | 10 624.8 | 648 | 318 794 | 318 789 | 0 | 0 | **84 177** | 234 617 | 27.89 + 14.40 | lossy |
| json | 1 MiB | burst 20 000 | in 82 ms | | 20 048 | 3 307 | 16 737 | 16 737 | 0 | 3 311 | 0.48 + 0.22 | lossy |
| json | 4 MiB | 1 000 /s | 1 000.0 | 107 | 30 048 | 30 043 | 0 | 0 | 0 | 30 048 | 7.22 + 4.63 | loss-free |
| json | 4 MiB | 5 000 /s | 4 999.9 | 92 | 150 047 | 150 042 | 0 | 0 | 0 | 150 047 | 18.20 + 7.83 | loss-free |
| json | 4 MiB | 20 000 /s | 19 999.7 | 722 | 600 042 | 600 037 | 0 | 0 | **356 435** | **243 607** | 28.65 + 20.56 | lossy |
| json | 4 MiB | 12 500 /s | 12 497.4 | 861 | 374 991 | 374 986 | 0 | 0 | 136 185 | 238 806 | 27.53 + 14.83 | lossy |
| json | 4 MiB | 8 750 /s | 8 749.8 | 597 | 262 546 | 262 541 | 0 | 0 | 30 201 | 232 345 | 27.71 + 12.37 | lossy |
| json | 4 MiB | 6 875 /s | 6 874.9 | 366 | 206 298 | 206 293 | 0 | 0 | 0 | 206 298 | 21.68 + 9.12 | loss-free |
| json | 4 MiB | burst 20 000 | in 67 ms | | 20 048 | 13 577 | 6 469 | 6 430 + 39 trailing | 5 326 | 8 253 | 0.77 + 0.41 | lossy |
| pretty | 256 KiB | 1 000 /s | 1 000.0 | 18 | 30 048 | 30 043 | 0 | 0 | 0 | 30 048 | 2.33 + 2.60 | loss-free |
| pretty | 256 KiB | 5 000 /s | 5 000.0 | 81 | 150 047 | 150 042 | 0 | 0 | 0 | 150 047 | 7.30 + 7.79 | loss-free |
| pretty | 256 KiB | 20 000 /s | 19 999.7 | 884 | 600 041 | 575 571 | 24 465 | 24 465 | 0 | 575 576 | 21.98 + 20.83 | lossy |
| pretty | 256 KiB | 12 500 /s | 12 499.9 | 590 | 375 046 | 369 846 | 5 195 | 5 195 | 0 | 369 851 | 15.00 + 14.25 | lossy |
| pretty | 256 KiB | 8 750 /s | 8 748.9 | 1 114 | 262 529 | 256 288 | 6 236 | 6 236 | 0 | 256 293 | 12.09 + 12.80 | lossy |
| pretty | 256 KiB | 6 875 /s | 6 874.8 | 1 237 | 206 294 | 197 861 | 8 428 | 8 428 | 0 | 197 866 | 10.77 + 11.08 | lossy |
| pretty | 256 KiB | burst 20 000 | in 43 ms | | 20 048 | 1 740 | 18 303 | 18 303 | 0 | 1 745 | 0.05 + 0.05 | lossy |

The searches (`searches.ndjson`) reported these highest loss-free requested rates, with the lowest lossy rate above each:

| Format, ring | Highest loss-free (achieved) | Lowest lossy |
|---|---|---|
| json, 256 KiB | 2 500 (2 499.8) | 3 000 |
| json, 1 MiB | 8 750 (8 749.9) | 10 625 |
| json, 4 MiB | 6 875 (6 874.9) | 8 750 |
| pretty, 256 KiB | 5 000 (5 000.0) | 6 875 |

Each figure comes from one 30 s step. Above the bound, loss did not grow monotonically with rate: json at 1 MiB lost at 10 625 per second but not at 8 750, and pretty lost 8 428 records at 6 875 per second but 5 195 at 12 500. Run-to-run variation is larger than the gaps between these figures (section 2.4).

### 2.4 Analysis

The data below are from single runs. They show where each loss occurred and what the threads were doing; they do not establish causes. Every statement of cause is labeled as a hypothesis.

**1. 4 MiB json at 20 000 per second.** The kernel numbered 600 042 records and none failed ring reservation. The producer passed all 600 042 to the queue, using 20.56 s of CPU, about 34 µs per record. The sink accepted 243 607, about 8 100 per second, while the consumer used 28.65 s of CPU in a window of about 32 s, so it was saturated. The bounded queue (4 096 records, `drop_newest`) dropped the other **356 435**: 600 042 = 243 607 + 356 435 + 0 rejected. The loss happened entirely in userspace, after the ring, and was counted at that stage (`degraded_reasons` `queue_overflow`). At this rate the sustained throughput of the consumer was the limit. The 4 MiB ring absorbed every producer stall, so no record was lost in the kernel; the 1 MiB ring at the same rate lost 7 603.

**2. 1 MiB json at 10 625 per second.** No kernel loss; the producer delivered all 318 794 records. The consumer accepted 234 617, about 7 800 per second, using 27.89 s of CPU, and the queue dropped **84 177**. That is again consumer throughput. The consumer's measured rate was not stable: at 12 500 per second, run 1.5 minutes earlier, the same configuration accepted 299 629 (about 10 000 per second), and at 8 750 per second it accepted all 262 547. Consumer CPU per accepted record ranged from 97 to 119 µs in the json steps at 1 MiB and 4 MiB from 8 750 per second up, and was 237 µs in the 256 KiB 5 000 per second step.

**3. Why 1 MiB showed a higher loss-free rate than 4 MiB.** This is **not established**, and the ring size is not shown to be the cause.

- In both 8 750 per second steps the kernel lost nothing, so the ring size did not decide the outcome. The difference is entirely queue drops: 0 at 1 MiB and 30 201 at 4 MiB.
- The consumer needed 100.6 µs of CPU per record at 1 MiB and 119.3 µs at 4 MiB for the same work. Its throughput was within about 10 % of the offered rate in both steps, and the measured per-record cost varied by more than that across steps.
- Host activity overlapped both steps, with different builds (section 2.6).

One mechanism could make a larger ring produce queue drops that a smaller ring would not; it is a **hypothesis**. After a producer stall, the producer drains the ring backlog into the queue faster than the consumer empties it: about 34 µs per record against about 100 µs. A 1 MiB ring holds about 2 849 records, fewer than the queue's 4 096, so a backlog it can hold cannot overflow the queue. A 4 MiB ring holds about 11 397, so after a long enough stall it can. This mechanism is consistent with the bursts below. These data cannot separate it from plain variation in consumer speed. Telling them apart needs repeated, interleaved runs on a quiet host and the queue's high-water mark per stall.

**4. Host, scheduling, polling, queue, normalization, serialization, output.**

- *Build type (measured).* The loader was built at `-O0`. The same microbenchmarks were run unprivileged at `8f9ac00` (identical serialization and normalization sources) in Debug (`-O0 -g`) and Release (`-O3 -DNDEBUG`). Medians of 5 repetitions, Debug against Release:
  - In the lab VM (GCC 13.3, otherwise idle guest, Mac on battery): JSON serialization of one file-open event (`BM_FileOpenToJson`) took **56.0 µs against 6.3 µs**, 8.9 times slower; parse and normalize took 8.5 µs against 0.73 µs, 11.6 times slower.
  - On the Mac (3 repetitions; Low Power Mode, load average about 9): 52.1 µs against 9.4 µs, and 14.3 µs against 0.6 µs.

  In the sweep the consumer spent about 74 µs of user CPU per accepted record (for example 19.49 s for 262 547 at 1 MiB, 8 750 per second), and unoptimized serialization alone accounts for about 56 µs of that. The measured ceilings are therefore those of an unoptimized build. An optimized build is expected to raise the consumer-bound rate, but by how much must be measured, not projected.
- *Serialization and output destination (measured).* Each json event is about 1 065 bytes; each pretty line is about 304 bytes. Both formats write to a file in the run directory on the guest's ext4 virtual disk. Per accepted record, the json consumer used about 74 µs of user CPU and 27 to 31 µs of system CPU, and the pretty consumer 38 to 55 µs in total. Pretty steps had no queue drops at any rate, while json steps from 5 000 per second up at 256 KiB and from 10 625 per second up at 1 MiB and 4 MiB did. The system CPU is the `write` path into the page cache. The sweep cannot split it from virtual-disk effects; a comparison with a discard sink would.
- *Scheduling (measured).* The generator's backlog shows the workload itself was descheduled for up to 279 ms: 1 394 opens behind at 5 000 per second. That happened in the guest's two vCPUs, which the generator, the producer and the consumer share, under host load. A 256 KiB ring holds about 712 records, which is 35 ms at 20 000 per second and 104 ms at 6 875 per second. Producer stalls longer than that lose records in the kernel even when both threads have spare CPU on average. In the pretty steps both threads used only about 21 s of the 32 s window at 20 000 per second, yet the kernel lost 24 465 records.
- *Host builds (measured overlap, effect not isolated).* Every step overlapped builds, tests or clang-tidy on the Mac (section 2.6). At 5 000 per second the consumer needed 237 µs per accepted record in the first section (256 KiB json, during the most concurrent work), against 127 and 121 µs in the 1 MiB and 4 MiB sections; its work per record does not depend on the ring size. At 1 000 per second, with the same binaries, worker CPU differed between the two sweeps by a factor of 0.74 to 3.3 depending on ring and format: 12.5 s against 3.8 s for 256 KiB json, 4.9 s against 6.6 s for pretty. Guest CPU accounting on a VirtualBox ARM64 guest probably includes time the host did not run the vCPU (a **hypothesis**), so the CPU figures are upper bounds on the work done.
- *Polling and queue (not measured separately).* The producer polls the ring with a 50 ms timeout and the consumer waits at most 20 ms for the queue. At low rates the per-record cost includes a wakeup per record or small batch: 150 to 250 µs at 1 000 per second against about 100 µs when saturated. The sweep records no queue contention data.

**5. Burst absorption against sustained throughput.**

- *Bursts.* Each burst offered 20 000 opens in 43 to 295 ms, which is 68 000 to 462 000 per second. Only what the ring holds, plus what the producer drains during the burst, reaches userspace: 1 745 records at 256 KiB pretty, 2 551 at 256 KiB json, 3 311 at 1 MiB and 13 579 at 4 MiB. At 4 MiB the 13 579 records exceeded what the consumer could drain, and the queue dropped 5 326 of them: 20 048 = 8 253 sink + 5 326 queue + 6 469 kernel. The burst outcomes are close to the baseline sweep: 7 701 against 8 253 at the sink for 4 MiB json, and 1 817 against 1 745 for 256 KiB pretty. They are more repeatable than the paced CPU figures.
- *Sustained throughput.* In the paced json steps the binding limit was the consumer: about 8 000 to 10 000 records per second in this environment and build. Below it, losses came from stalls longer than the buffer: kernel loss at 256 KiB from 3 000 per second, while 1 MiB lost nothing in the kernel up to 10 625 per second. The pretty format did not reach a throughput limit at 256 KiB; every pretty loss was a kernel buffering loss.
- *Per-stage accounting.* The ring sets burst absorption. The consumer, serialization and output set sustained throughput. The queue sits between them and adds one more place where records are dropped, with its own counter. Every loss above is attributed to exactly one of these stages.

### 2.5 Second harness defect: inert pacing check

`run-file-net.sh` at `60fb75a` recorded the generator's `met_requested_rate` as `($w.met_requested_rate // null)`. In jq, `//` replaces `false` as well as `null`, so the record held `null`. `run-capacity.sh` then read it with `// true`, so every paced step counted as met. The search therefore gated on loss alone. The generator's flag was in any case false on 16 of the 23 paced steps, only because the 30 s deadline cut the last few opens: at most 57 of 375 000, 152 ppm.

The fix (`b5f7725`, linux-validation.md section 11.8.2) copies the generator's counts unchanged and decides pacing from the exact counts with an explicit tolerance, 1 000 ppm by default. It adds regression tests, which fail against both forms of the defect. `pacing-post-hoc.ndjson` applies the fixed decision to the original records: all 23 paced steps meet 1 000 ppm, so **the search decisions of this sweep are unchanged** by the defect. The 1 000 ppm default needs Daniel's approval before the next sweep (section 2.8).

### 2.6 Host activity and the guest clock

The Mac went into idle sleep from 16:19:02 to 16:22:50 UTC (`pmset -g log`, "Using Batt") with the VM running. VirtualBox paused it (`HostSuspend` and `HostResume` in `VBox.log`), and the guest's clock did not advance while it was paused. The guest journal records `systemd-resolved: Clock change detected` at 16:47:40. The external monitor shows a jump of 275 s between two consecutive 5 s samples, and the pretty 5 000 per second step spans 299.7 s of wall clock for a workload that measured 30.0 s of monotonic time. Guest timestamps before the step are therefore about 269.7 s behind real time. The step directory names and the monitor log use guest time; the table below uses real UTC. The sweep began 11 minutes after the wake, so no step ran across the pause.

| Real UTC | Steps | Concurrent work on the Mac (from the session's tool logs) |
|---|---|---|
| 16:33:50 to 16:37:40 | json 256 KiB, all six steps | Attribution workstream: format, configure, build and ctest (16:33:12 to 16:37:34). Spool workstream: clang-tidy (16:30:44 to 16:39:36); clang-tidy of the benchmark (16:34:00 to 16:35:00); clang-format, a bench build and clang-tidy (16:35:09 to 16:36:49); configure and build (16:37:02 to 16:37:58) |
| 16:37:47 to 16:42:10 | json 1 MiB, all seven steps | Attribution: build, ctest and clang-tidy (16:37:44 to 16:44:09). Spool: clang-tidy (to 16:39:36); clang-format and a build (16:41:36 to 16:41:58); clang-tidy of its tests (from 16:42:03) |
| 16:42:14 to 16:46:37 | json 4 MiB, all seven steps | Attribution: build, ctest and clang-tidy (to 16:44:09, then 16:44:50 to 16:48:35). Spool: clang-tidy of its tests (16:42:03 to 16:47:35) |
| 16:46:42 to 16:50:17 | pretty 256 KiB, all seven steps | Attribution: build, ctest and clang-tidy (to 16:48:35). Spool: clang-tidy of its tests (to 16:47:35); build and ctest (16:48:59 to 16:50:05). Claude Code: contract tests for about 5 s at 16:49:47, during the 6 875 per second step |

The baseline sweep (15:53:44 to 16:05:37, guest clock in step with the monitor) overlapped the same kinds of work: transport, attribution and spool builds, tests and clang-tidy runs of up to 202 s. Neither sweep had a quiet host.

### 2.7 Microbenchmark and power details

The lab checks of `8f9ac00` (section 3) began with the microbenchmarks; their JSON is in `lab-runs/checks-8f9ac00/`. Release used the `bench` preset (`-O3 -DNDEBUG`, GCC 13.3) and Debug the same preset with `CMAKE_BUILD_TYPE=Debug` (`-g`). Lab: guest load average below 1.1, Mac on battery (Low Power Mode setting on). The Mac's own runs used Homebrew LLVM 18 with the same two build types, in Low Power Mode at load average 8.6 to 10.2. These are portable microbenchmarks of one function each, not sensor performance claims.

### 2.8 Limitations, and what a validated capacity needs

The sweep does not show:

- an operating capacity at any ring size or format;
- the capacity of an optimized build;
- repeatability (one run per step);
- behavior on a quiet host, on AC power, or with CPU isolation;
- the effect of ring size on consumer-bound loss;
- network or exec load, or x86-64;
- the effect of the Phase 1D transport and spool.

Proposed method for the post-integration capacity test (DC-SEN-023), **for Daniel's approval; nothing below has been run or changed:**

1. **An optimized lab build**, recorded with its build type and binary digests in every step. The harness should refuse a stale or unrecorded build.
2. **A quiet host on AC power**: no builds, tests or workstreams on the Mac during the run, sleep prevented for its duration, and Mac load and power state sampled. Guest `/proc/stat` steal, PSI and vmstat are sampled per step.
3. **Three or more repetitions** in interleaved order (ring × format × rate), so time-dependent effects spread across configurations.
4. A **discard-sink control** next to the file sinks, to separate serialization from the write path.
5. The queue's **high-water mark** and per-stage timings recorded, so a bound can be attributed to the ring, the producer, the queue or the consumer.
6. The pacing tolerance of section 2.5 (1 000 ppm) and the **acceptance criterion: 100 % capture**, meaning zero loss at every stage, over the whole test, at the stated sustained rate and burst size.

The aim is the one Daniel set: 100 % capture within a substantial, validated operating capacity, with zero silent losses. Whether a separate optimization phase is needed is decided after the post-integration tests (no Phase 1F yet). No ring, queue, collection or loss default changes without those measurements and Daniel's approval.

### 2.9 Files

`lab-runs/capacity-corrected-60fb75a/` contains:

- the sweep directory (`sweep.json`, `rows.ndjson`, `searches.ndjson` and 27 step logs);
- the 27 step run directories as the harness wrote them, without the event outputs;
- `disk-memory-monitor-external.log`, a read-only 5 s monitor of guest `MemAvailable`, disk free and loader count, in guest time;
- `independent-classification.ndjson` (section 2.2) and `pacing-post-hoc.ndjson` (section 2.5);
- `SHA256SUMS`, covering every file in the directory;
- `SHA256SUMS.all-original-files`, covering all 516 original files including the event outputs, checked against the lab.

Archiving the event outputs in approved private storage is Daniel's decision.

## 3. Merged-branch checks at `8f9ac00` (lab, non-root)

**Status:** PASS for every check below. These are portable, compile-and-test and fuzzing checks run on Linux. They are not live kernel validation: no BPF program was loaded.

### 3.1 What ran

- **What it was.** The planned checks of the branch after the three Phase 1D workstreams were merged (`656c647`) and the CI fuzz additions were made.
- **Commit.** `8f9ac0085067be896544c981e2de15a88286edaa`, in the lab's clean detached checkout.
- **How it ran.** Started with `nohup setsid` under the non-root user and left running. One build job.
- **When.** 2026-12-08 18:14:07 to 19:04:06 UTC.
- **Lab.** Ubuntu 24.04, kernel 6.8.0-155-generic aarch64, 2 vCPUs.
- **Toolchain.** GCC 13.3.0, Clang 18.1.3, CMake 3.28.3.
- **Result of the script.** It recorded every step's exit status and ended with `checkout unchanged`.

| Check | Command (in the lab checkout) | Result |
| --- | --- | --- |
| Linux build and tests | `cmake --preset linux-integration` (Debug, GCC), build, `ctest` | 488/488 passed |
| AddressSanitizer and UBSan | Clang 18, `-DAGENTFORGE_SANITIZE='address;undefined'`, ctest under `setarch -R` | 488/488 passed |
| ThreadSanitizer | `cmake --preset tsan`, ctest under `setarch -R` | 476/476 passed |
| Fuzz targets: build and corpus replay | `cmake --preset fuzz` (Clang, libFuzzer), ctest | 478/478 passed |
| Fuzz campaigns | Each of the six harnesses for 60 s, `-rss_limit_mb=1024 -timeout=10` | 0 crashes, 0 artifacts (table below) |
| Microbenchmarks | `bench` preset as Release (`-O3 -DNDEBUG`) and as Debug | Table below |
| Spool benchmark smoke | `forge_sensor_spool_bench --benchmark_min_time=0.01s` | Ran, exit 0 |

The only self-skipping test in the sensor suite, in `libbpf_process_source_test.cpp`, skips when the process is privileged. This run was unprivileged, so it ran.

### 3.2 Fuzz campaigns

| Harness | Executions | Executions/s | New units | Peak RSS (MB) |
| --- | --- | --- | --- | --- |
| `raw_event_parser` | 314,321 | 5,152 | 582 | 434 |
| `config_loader` | 63,605 | 1,042 | 2,296 | 487 |
| `fixture_loader` | 77,781 | 1,275 | 2,959 | 485 |
| `frame_decoder` | 193,702 | 3,175 | 250 | 333 |
| `protocol_message` | 185,806 | 3,046 | 4,262 | 500 |
| `spool_segment` | 53,230 | 872 | 274 | 470 |

Sixty seconds per harness finds shallow defects only. It is not a coverage claim.

### 3.3 Microbenchmarks: optimized against Debug

Medians of the repetitions, in nanoseconds per operation. Same lab, same commit.

| Benchmark | Release (`-O3`) | Debug (`-O0 -g`) | Debug / Release |
| --- | --- | --- | --- |
| `BM_ParseFileOpen` | 343 | 1,181 | 3.4 |
| `BM_ParseAndNormalize` | 735 | 8,495 | 11.6 |
| `BM_FileOpenToJson` | 6,315 | 56,024 | 8.9 |

Both capacity sweeps ran the Debug `linux-integration` build. In that build, encoding one file-open record as JSON took about 56 µs. That alone caps a single consumer thread at roughly 18,000 records per second, before any write.

This is consistent with the consumer-bound JSON sweeps at about 8,000 to 10,000 records per second (section 2.4). It is not proof that the optimized build reaches a given rate. Only the post-integration capacity test, with an optimized build and the method of section 2.8, can measure that.

### 3.4 Not covered here

- **The fixed spool.** The fixes from the spool review (`f360406`, recorded in `docs/security/reviews/forgesensor-spool-1d.md`) came after this run. They are covered on the Mac and in CI, and by the next lab run.
- **The rest of Phase 1D.** The TLS layer, the sender, the receiver and the collector integration did not exist yet.

### 3.5 Files

`lab-runs/checks-8f9ac00/` contains:

- `env.txt` and `status.txt`;
- the four ctest logs;
- both benchmark JSON files and the spool benchmark log;
- the last 25 lines of each fuzz campaign log;
- `SHA256SUMS` for the files kept here;
- `SHA256SUMS.lab-originals` for the lab originals.

The full campaign and build logs remain in the lab run directory `20261208T181407Z-8f9ac00`. The nine files copied here unchanged (all except the fuzz tails and the digest files) were checked against `SHA256SUMS.lab-originals`.

## 4. Delivery integration: portable, CI and loopback results

**Status:** PASS for every check below. These are portable tests on the Mac, compile-and-test jobs in CI on Linux x86-64, and loopback tests with real processes over TLS. None of them loads a BPF program: the events are mock fixtures, and in the harness's library test the mock collector stands in for the Linux loader. They are not live lab validation, which is still to run ([linux-validation.md](../../operations/linux-validation.md) section 11.9).

### 4.1 Portable tests on the Mac

- **Code.** `c303dc5` (the working tree also held this revision's documentation and a comment-only change in `transport/include/agentforge/sensor/transport/connection.hpp`).
- **When.** 2026-12-17.
- **Host.** Apple M2, macOS 26.5.1; Apple clang 17.0.0; the `dev` preset (Debug, no sanitizers; the sanitizer jobs run in CI and in the lab).
- **Command.** `cmake --build build/dev --parallel 2`, then `ctest --preset dev --output-on-failure`.
- **Result.** 793 of 793 passed, exit 0, 78.5 s.

They include the loopback tests (`forge_sensor_loopback_tests`: collector, sender and receiver over TLS 1.3 with mutual authentication on 127.0.0.1), the process-level crash test (`forge_sensor_collector_crash_test`: the receiver killed between storing a batch and acknowledging it, and the collector killed with SIGKILL) and the harness library test below.

### 4.2 CI on Linux x86-64

| Run | Head | Result |
| --- | --- | --- |
| 48180186800 | `51d2496` (collector composition and crash tests) | 13 of 13 jobs passed |
| 48183418471 | `e502575` (the loader's delivery mode) | 12 of 13: the job *Native eBPF compile (x86-64, compile-only)* failed in its clang-tidy step on `forge_sensor_smoke.cpp` (`bugprone-unchecked-optional-access`, and a cognitive complexity of 43 in `collect`). Fixed in `b5a1350` |
| 50065906365 | `a9d6f14` (the records of the harness's delivery runs) | 12 of 13: in the ASan job, `SenderTest.DuplicateAckWithDurableTrueSettles` read the ACK counters after waiting only for the spool record to settle; the sender publishes those counters just after settling (by design), so the test raced. Three tests had the pattern; they now wait for the counters (sender code unchanged). After the fix the sender tests passed 80 repeated runs on the Mac under CPU load |

CI on the final head is recorded with the pull request.

### 4.3 The lab harness's library test

`forge_sensor_lab_delivery_lib_test` (`native/forge-sensor/tests/lab/delivery-lib.test.sh`) runs the harness's delivery steps (`delivery-lib.sh`: run PKI, test receiver, configuration 1.3, export, reconciliation with `delivery-check.jq`, cleanup) with `forge-sensor-mock-collector` in the loader's place, and judges the results with the same checker (`forge_sensor_lab_check`) the lab runs use.

- **When.** 2026-12-17, on the Mac, code `c303dc5`.
- **Command.** `ctest --preset dev -R forge_sensor_lab_delivery_lib_test -V`.
- **Result.** Passed in 23.2 s. In the previous session the test also passed four of four repetitions, and once under the Mac's bash 3.2.

| Scenario | What it does | Result of this run |
| --- | --- | --- |
| A | A whole run: receiver up throughout | 16 check lines, 280 events reconciled; the keys, the spool and the receiver's log removed and the reports kept; every damaged input fails its check |
| B | Receiver outage: the receiver exits at its crash point after storing the first batch, before its ACK, and comes back | The stream is whole: 10 connection attempts, 1 completed session |
| C | Collector killed with SIGKILL, then restarted on the same spool | Killed run (epoch 1) contiguous without `sensor_stop`; restarted run (epoch 2) whole. See 4.4 |
| D | `delivery_facts` on a loader summary | Reads it |
| E | A failed export | The keys are removed, the stores kept, the report fails |
| F | Spool full: a 16 KiB spool, the receiver down while the collector holds its pipeline open, then back | Last sequence 290; spool loss 266, marked by the spool's markers 19..22 and 23..284 and counted exactly; the run fails the no-loss expectation, and every damaged account fails a spool check |
| G | Spool still full at shutdown | The stream is accounted for to its last sequence (283; spool loss 265); the stop record was dropped and a spool marker covers sequence 283. See 4.4 |

Earlier runs in the previous session, whose output was not kept, gave different counts for B (13 connection attempts), C and F (last sequence 289 and spool loss 264, with the recovery at the first heartbeat). The counts depend on timing; the checks do not.

### 4.4 Findings

- **The stop record with a full spool (DC-SEN-036, new).** Scenario G shows that `sensor_stop`'s loss is a snapshot taken when the producer stops, before the pipeline queue drains to the spool: records dropped at the full spool after it are covered by the spool's markers but not counted in `sensor_stop`. With the spool still full when the stream ends, `sensor_stop` itself can be dropped; the spool's closing marker covers it, so the loss is marked, not silent, but the stream ends without a stop record, as after a crash. A fix changes loss handling or reporting, and needs Daniel's decision at the Phase 1D boundary.
- **The mock replay outruns its queue.** In scenario C the killed run's stream holds 15,360 loss-marked sequences (pipeline stage, reason `pipeline_loss`, in 19 markers). The mock collector replays its fixture unpaced, faster than the pipeline queue drains. Every one of these losses is marked and counted; this is a property of the test tool, not a measurement of the collector's capacity (DC-SEN-023).

### 4.5 Not covered here

- Live hooks, the Linux loader's delivery mode at run time, and every lab scenario of section 11.9 of the lab guide (end-to-end, signal, restart, receiver outage, spool full, file and network delivery).
- The size of the crash loss window (DC-SEN-035) and the delivery capacity (DC-SEN-023).
- A Linux build of this code in the lab, with sanitizers and fuzzing, at the final head (planned).

## 5. Pre-decision checks at `6821463` (lab, non-root)

**Status:** PASS for every check below. These are compile-and-test and fuzzing checks on Linux, not live kernel validation: no BPF program was loaded. This is the code before the decisions of 2026-12-17 (section 6); it is not the final candidate.

### 5.1 What ran

- **Commit.** `68214633ebe0bd34468378e1be9f50ae34f0b3df` (the sender-test race fix of section 4.2), in the lab's clean detached checkout.
- **How it ran.** The same script as section 3, started with `nohup setsid` under the non-root user. One build job; no `sudo`.
- **When.** 2026-12-17 15:32:59 to 16:07:30 UTC.
- **Lab.** Ubuntu 24.04, kernel 6.8.0-155-generic aarch64, 2 vCPUs, 1953 MiB of memory (1708 MiB available at the start).
- **Toolchain.** GCC 13.3.0, Clang 18.1.3, CMake 3.28.3.
- **Before the run.** The VM was started headless after an unclean stop. It booted normally; the root file system was clean; `fsck` cleared the dirty bit of the EFI (FAT) partition; a difference between that partition's boot sector and its backup was reported and left alone. The repository, the earlier lab runs and the snapshot `AgentForge-Lab-Baseline-v1` were intact. The lab's bare repository holds a lab-only branch, `9d5cc0e`, which was left untouched.
- **Result of the script.** Every step returned 0; it ended with `checkout unchanged`.

| Check | Result |
| --- | --- |
| Linux build and tests (`linux-integration`, Debug, GCC) | 815/815 passed |
| AddressSanitizer and UBSan (Clang 18, under `setarch -R`) | 815/815 passed |
| ThreadSanitizer | 803/803 passed |
| Fuzz targets: build and corpus replay | 805/805 passed |
| Fuzz campaigns, 60 s per harness | 0 crashes, 0 artifacts |
| Microbenchmarks, Release and Debug | Below |
| Spool benchmark smoke | Ran, exit 0 |

### 5.2 Fuzz campaigns

| Harness | Executions | Executions/s | New units | Peak RSS (MB) |
| --- | --- | --- | --- | --- |
| `raw_event_parser` | 700,890 | 11,490 | 837 | 446 |
| `config_loader` | 55,568 | 882 | 2,156 | 489 |
| `fixture_loader` | 122,991 | 2,016 | 3,898 | 503 |
| `frame_decoder` | 238,107 | 3,903 | 222 | 409 |
| `protocol_message` | 404,306 | 6,627 | 6,824 | 505 |
| `spool_segment` | 95,613 | 1,567 | 329 | 478 |

### 5.3 Microbenchmarks

Medians in nanoseconds per operation.

| Benchmark | Release (`-O3`) | Debug (`-O0 -g`) |
| --- | --- | --- |
| `BM_ParseFileOpen` | 230 | 1,012 |
| `BM_ParseAndNormalize` | 587 | 7,345 |
| `BM_FileOpenToJson` | 3,867 | 46,496 |

They are lower than at `8f9ac00` (section 3.3) on the same lab. No change between the two commits targets these paths, so the difference is more likely the host's state than the code; two runs cannot tell. They are microbenchmarks, not capacity (DC-SEN-023).

### 5.4 Files

`lab-runs/checks-6821463/`, with the same files as section 3.5. The nine files copied unchanged were checked against `SHA256SUMS.lab-originals`. The full logs remain in the lab run directory `20261217T153259Z-6821463`.

## 6. The decisions of 2026-12-17, and a build failure the lab caught at `917a130`

### 6.1 What changed

Daniel's decisions at the Phase 1D boundary were implemented in five commits:

| Commit | Change | Decision |
| --- | --- | --- |
| `34e188b` | A per-run random stream nonce in the stream identity; spool segment format 2.0; receiver state and export version 2 | DC-SEN-034 |
| `7de0a00` | Whole quarantined segments count against `max_quarantine_bytes`; a segment that does not fit fails the open and nothing is deleted | P-2 |
| `a556fbb` | The loss ledger: unmarked spool loss is recorded and replayed as markers after a restart | P-1 |
| `1749bdb` | Bounded drain and seal before the stop record; a 16 KiB terminal reserve in the spool for the final records | DC-SEN-036 |
| `917a130` | Tests that acknowledged coverage survives a receiver crash and never runs ahead of what was submitted | DC-SEN-027 (condition) |

On the Mac (Apple clang 17, `dev` preset), `917a130` passed 808 of 808 tests and the harness's library test, whose scenario G now ends with exactly one `sensor_stop` that counts the whole spool loss.

### 6.2 The failure

The lab checks of `917a130` (run directory `20261217T162247Z-917a130`, started 16:22:47 UTC) failed in the Linux build: GCC 13 rejected `receiver/tests/receiver_test_support.hpp`, which built a `StreamIdentity` without its new `stream_nonce` (`-Werror=missing-field-initializers`). CI failed on the same line (run 50100624371, head `12c5283`, which differs from `917a130` only in documentation): the jobs *Native Linux (gcc-13)*, *Native Linux (clang-18)* and *Native eBPF compile (x86-64, compile-only)* stopped at it. The sanitizer, fuzz and benchmark jobs, which build fewer targets, passed. Apple clang 17 does not report it, so the Mac build passed.

The test helper's hellos also left their nonce at its default; the test streams and hellos agreed only because both were zero. The run was stopped during its ASan build, after it had recorded the failure. Its benchmark steps had passed; its Linux test step returned 8 because the build was incomplete.

### 6.3 The fix and the check that would have caught it

- **Fix (`6f1995e`).** The receiver's test streams carry a fixed non-zero nonce, and their hellos copy it. The fuzz corpus generator names its all-zero nonce, so its seeds are byte-identical (`FuzzCorpus.MatchesGenerator` passes). No production code changed.
- **Mac result.** 808 of 808 tests passed.
- **New pre-push check.** Every translation unit in the Mac compile database (138, excluding one C unit) is now also compiled with Homebrew Clang 18 (`-fsyntax-only`, the project's warning flags), and any warning counts as a failure: the Mac `dev` preset does not set `-Werror`, which CI does. The check reported the corpus generator as well as the receiver tests; with the fix it reports nothing. Linux-only sources are not in the Mac database; they are covered by the lab and CI builds.

### 6.4 Other findings of the same CI run and of the next lab run

- **clang-tidy (CI).** The job *Native lint (clang-tidy 18)* reported two findings in test code: `performance-inefficient-string-concatenation` in `collector/tests/delivery_runtime_test.cpp` and `performance-inefficient-vector-operation` in `delivery/tests/spool_sink_test.cpp`. The local pre-push clang-tidy pass had covered the changed library sources but not every changed test file. Fixed in `515b078`; the local pass now covers every C++ file changed since `6821463` (54 files, none Linux-only except `linux/tools/forge_sensor_smoke.cpp`, which only CI's eBPF job checks).
- **CI totals for run 50100624371.** 9 of 13 jobs passed (format, license inventory, secret scan, website and tokens, verify-eBPF-env script, benchmarks, fuzz smoke, ASan, TSan); 4 failed as above.
- **ThreadSanitizer (lab, `6f1995e`).** `Receiver.ServesSeveralCollectorsAtOnce` failed once with a data race reported inside OpenSSL 3.5.10's name map (`crypto/hashtable/hashtable.c`, `match_key` reading while `alloc_new_value` wrote under OpenSSL's write locks), reached from `RandomId::generate()` (`RAND_bytes`) in two session threads that made the process's first use of the generator at the same moment. The vcpkg OpenSSL is not built with TSan, so TSan cannot see OpenSSL's own synchronization; whether the race is real was not established. TSan passed this test at `6821463` and in CI. In `3046495` the receiver draws once from the generator while it is still single-threaded, so the names are registered before any session exists, and a broken generator fails the start. Its effect is shown by repetition in section 7.

### 6.5 Files

`lab-runs/checks-917a130-build-failure/` holds the run's `env.txt`, `status.txt`, Linux build and ctest logs and benchmark files, with `SHA256SUMS` and `SHA256SUMS.lab-originals`; the seven files were checked against the lab originals. The benchmarks are from code that did not pass its build and are kept only as a record of the run.

## 7. Checks at `6f1995e` (lab, non-root) and the ThreadSanitizer report in OpenSSL

**Status:** FAIL in one check (ThreadSanitizer, one test); PASS in every other. Compile-and-test and fuzzing checks on Linux, not live kernel validation.

### 7.1 What ran

- **Commit.** `6f1995e544dd92e92239c3589823fb5d1b4b8957` (section 6.3), in the lab's clean detached checkout; the same script and conditions as section 5.
- **When.** 2026-12-17 16:33:56 to 16:55:37 UTC. Ended with `checkout unchanged`.

| Check | Result |
| --- | --- |
| Linux build and tests (GCC 13) | 830/830 passed |
| AddressSanitizer and UBSan | 830/830 passed |
| ThreadSanitizer | **817/818**: `Receiver.ServesSeveralCollectorsAtOnce` failed with a data race report (section 6.4) |
| Fuzz targets: build and corpus replay | 820/820 passed |
| Fuzz campaigns, 60 s per harness | 0 crashes, 0 artifacts |
| Microbenchmarks; spool benchmark smoke | Ran, exit 0 |

The test count rose from 815 to 830 between `6821463` and `6f1995e`: the boundary changes added tests (section 6.1).

| Harness | Executions | Executions/s | New units | Peak RSS (MB) |
| --- | --- | --- | --- | --- |
| `raw_event_parser` | 759,121 | 12,444 | 797 | 439 |
| `config_loader` | 153,213 | 2,511 | 3,699 | 509 |
| `fixture_loader` | 190,742 | 3,126 | 5,239 | 519 |
| `frame_decoder` | 313,499 | 5,139 | 436 | 434 |
| `protocol_message` | 435,508 | 7,139 | 6,968 | 511 |
| `spool_segment` | 106,122 | 1,739 | 332 | 478 |

### 7.2 Microbenchmarks vary with the host

Median `real_time` in nanoseconds, the same extraction for three runs on the same lab. None of the commits between them changes these code paths.

| Benchmark (Release / Debug) | `8f9ac00` | `6821463` | `6f1995e` |
| --- | --- | --- | --- |
| `BM_ParseFileOpen` | 343 / 1,182 | 230 / 1,012 | 133 / 584 |
| `BM_ParseAndNormalize` | 736 / 8,496 | 587 / 7,345 | 331 / 4,255 |
| `BM_FileOpenToJson` | 6,315 / 56,024 | 3,867 / 46,496 | 2,242 / 27,757 |

The same code measured up to about 2.6 times faster in one run than in another. The guest's load average was below 1.1 in all three, so the cause is outside the guest: the Mac's power state and other work, which these runs did not record. This is why the [capacity methodology](../../operations/capacity-evaluation-methodology.md) requires a quiet host, recorded power state and repetitions. A single run's benchmark is not a performance figure.

### 7.3 Reproducing the TSan report, and its fix

Commands and logs: `lab-runs/tsan-openssl-first-use/` (`COMMANDS.txt`, digests checked against the lab originals).

| Code | How | Result |
| --- | --- | --- |
| `6f1995e` | 200 repetitions in one process (`--gtest_repeat`) | 200 passed. Only the first repetition is the process's first use of OpenSSL's generator |
| `6f1995e` | 200 separate processes | **17 of 200** reported the race and exited 66 |
| `f26a472` (warm-up in `Receiver::create`, `3046495`) | 1,000 separate processes | 0 of 1,000 |

This shows that drawing once before the sessions start removes the report in this test. It does not show whether the reported race is real inside OpenSSL, nor that no other first-use path exists. The other OpenSSL users run their first draw on one thread: the collector draws its nonce at start, and the spool draws at open.

### 7.4 Files

`lab-runs/checks-6f1995e/`, with the same files as section 3.5, checked against `SHA256SUMS.lab-originals`; the full logs remain in the lab run directory `20261217T163356Z-6f1995e`. `lab-runs/tsan-openssl-first-use/`, as above.


## 8. Final candidate: checks at `f26a472` (lab, non-root)

**Status:** PASS in every check. Compile-and-test and fuzzing checks on Linux, not live kernel validation: no hook was loaded and no privileged command ran.

### 8.1 What ran

- **Commit.** `f26a47280c7fc02766760be741e55100b6a56c37`, in the lab's clean detached checkout; the same script and conditions as section 5, with one build job. Its native code is identical to `515b078`: the commits after it change documentation and evidence only.
- **When.** 2026-12-17 16:59:19 to 17:11:35 UTC. Ended with `checkout unchanged`. The build directories are incremental: they were reused from the runs at `6f1995e` and earlier, and CMake rebuilt what changed.

| Check | Result |
| --- | --- |
| Linux build and tests (GCC 13) | 830/830 passed |
| AddressSanitizer and UBSan | 830/830 passed |
| ThreadSanitizer | 818/818 passed, including `Receiver.ServesSeveralCollectorsAtOnce` (section 7.3) |
| Fuzz targets: build and corpus replay | 820/820 passed |
| Fuzz campaigns, 60 s per harness | 0 crashes, leaks, timeouts or out-of-memory artifacts |
| Microbenchmarks; spool benchmark smoke | Ran, exit 0 |

| Harness | Executions | Executions/s | New units | Peak RSS (MB) |
| --- | --- | --- | --- | --- |
| `raw_event_parser` | 777,613 | 12,747 | 715 | 438 |
| `config_loader` | 157,340 | 2,579 | 3,788 | 509 |
| `fixture_loader` | 177,863 | 2,915 | 4,810 | 512 |
| `frame_decoder` | 354,806 | 5,816 | 365 | 413 |
| `protocol_message` | 486,476 | 7,975 | 7,445 | 522 |
| `spool_segment` | 108,554 | 1,779 | 375 | 478 |

Microbenchmark medians in nanoseconds, Release / Debug: `BM_ParseFileOpen` 138 / 593, `BM_ParseAndNormalize` 336 / 4,371, `BM_FileOpenToJson` 2,555 / 27,496. They are close to the `6f1995e` run and carry the same caveat (section 7.2): a single run is not a performance figure.

### 8.2 Files

`lab-runs/checks-f26a472/`, with the same files as section 3.5, checked against `SHA256SUMS.lab-originals`; the full logs remain in the lab run directory `20261217T165919Z-f26a472`.
