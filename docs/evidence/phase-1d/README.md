# Phase 1D evidence: transport, spool, attribution, health and delivery capacity

This file records what was actually run for Phase 1D, where it ran and what it returned. Every number is copied from real command output or from the saved run artifacts. Result categories are kept apart as [linux-validation.md section 11.5](../../operations/linux-validation.md#115-result-categories-reported-separately) requires (portable and mock tests; Linux compile-only; live lab runs; owner demonstration), with the labels PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE. Live results hold for one kernel and architecture only: Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`. Nothing here claims x86-64 live support.

Sections are added as Phase 1D work is run. This revision records the first capacity sweep only.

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
