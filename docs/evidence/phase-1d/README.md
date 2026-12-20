# Phase 1D evidence: transport, spool, attribution, health and delivery capacity

This file records what was actually run for Phase 1D, where it ran and what it returned. Every number is copied from real command output or from the saved run artifacts. Result categories are kept apart as [linux-validation.md section 11.5](../../operations/linux-validation.md#115-result-categories-reported-separately) requires (portable and mock tests; Linux compile-only; live lab runs; owner demonstration), with the labels PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE. Live results hold for one kernel and architecture only: Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`. Nothing here claims x86-64 live support.

Sections are added as Phase 1D work is run. Sections 1 and 2 record the capacity sweeps, sections 3 to 9 the lab, portable, CI and build-equivalence checks before the live runs, sections 10 to 16 the six live runs with delivery at `a5898c1` (2026-12-17 and 2026-12-18), section 17 the pre-merge engineering after them: the corrected harness, scenario C1 and the revalidation of the six runs' preserved evidence, and section 18 the final engineering candidate before the targeted restart run, with its non-root lab validation, section 19 the targeted `restart --delivery` live run at `fc23fa2` (2026-12-19), section 20 the clean publication candidate built from `a5898c1`, with its equivalence checks, and section 21 its publication as `3b531c8`, CI run 50598207631, the ShellCheck correction and the lab's recovery (2026-12-20). The six runs are functional validation; none of them is performance or capacity acceptance.

> **Scope of the public copy (DEC-1D-74, DEC-1D-78, option A).** The raw records of the seven Phase 1D delivery runs (sections 10 to 16 and 19) are private: their event, lifecycle and health streams, summaries, receiver files, manifests, run configurations and loader logs are kept outside this repository, on the Mac and in the lab. Published here are the reviewed engineering summaries: the harness verdicts (`check.txt`, `delivery-check.txt`, `run-summary.txt`), the independent checkers and their outputs, the revalidation outputs, the facts files and the build and check records, with the SHA-256 digests of the private originals in each run's `SHA256SUMS.lab-originals`. Two kinds of digest are withheld there: those of the seven run configuration files (`delivery/collector.json`), and those of the two original `env.txt` files of the check directories, which with the published derivation would confirm a guessed home directory. A file name in these sections that is not in the repository names a private original.
>
> **What this means for reproducibility.** The validation of the preserved runs (sections 17 to 19) cannot be repeated from this repository alone: it needs the private originals. Their tests, `forge_sensor_lab_revalidate_preserved_runs_test` and `forge_sensor_lab_delivery_health_run5_test`, read them from `AGENTFORGE_PRIVATE_EVIDENCE` and are Skipped in a public checkout and in CI, where only these two skips are accepted. The same checking code runs in public on synthetic runs generated at test time (`forge_sensor_lab_revalidate_fixture_runs_test`, `forge_sensor_lab_delivery_health_test`), which shows that the checks work, not what the live runs contained. The private validation stays mandatory for Phase 1D acceptance (section 20).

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

## 9. Build equivalence of the live-run head `a5898c1`

**Status:** PASS. The live delivery runs use the lab build at `a5898c1`. It is byte-identical to the build that passed the checks of section 8 at `f26a472`.

- **What differs between the commits.** `5fcb121` and `a5898c1` change only `docs/` and `CHANGELOG.md`; every other top-level tree object is identical. Three files outside `docs/` mention documentation paths, all in comments (`ci.yml`, `capacity-lib.sh`, `capacity-workload.jq`). No collector, transport, spool, delivery tool, configuration default, build file, validation script or test changed.
- **Lab synchronized.** The lab's clean checkout was moved to `a5898c1` and `build/linux-integration` rebuilt with one job, as the non-root user.
- **Byte comparison.** The digests of all 34 executables, BPF objects and generated skeletons in `build/linux-integration` match before and after: the loader `forge_sensor_smoke`, the four BPF objects, `forge-sensor-test-receiver`, `forge-sensor-receiver-export`, `forge-dev-pki`, `forge_sensor_lab_check` and the test executables.
- **A first rebuild that was not kept.** The first reconfigure ran without the lab's vcpkg environment (`VCPKG_FORCE_SYSTEM_BINARIES=1` and the others that the checks scripts export). vcpkg then used its own CMake, computed a different ABI hash and rebuilt OpenSSL 3.5.10, so the loader, the test receiver, the mock collector and three test binaries differed. Repeating the configure in the documented environment restored the cached OpenSSL build of 2026-12-08 and reproduced every digest. The rebuilt OpenSSL archive remains in the lab user's vcpkg cache, unused.

**Lesson.** An ad-hoc configure in the lab must export the same vcpkg environment as the checks scripts, or the build silently stops being the tested one.

**Files.** `lab-runs/build-equivalence-a5898c1/`: `COMMANDS.txt`, `digests.sh` and the two digest lists.

## 10. Live run 1: `smoke --delivery` at `a5898c1`

**Status:** PASS. Real eBPF integration in the authorized lab, ARM64, kernel `6.8.0-155-generic`. One short run of one synthetic workload: it says nothing about capacity, about lossless delivery in general, about crash durability, or about the scenarios of runs 2 to 6.

### 10.1 What ran

- **Commit.** `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a clean checkout (`uncommitted_paths=0`); its build is byte-identical to the build checked at `f26a472` (section 9).
- **Who and how.** Daniel ran the privileged command of linux-validation.md 11.9 in an interactive terminal and typed the sudo password himself. The loader ran with exactly `cap_bpf` and `cap_perfmon` as uid 1000. The development PKI, the test receiver on 127.0.0.1 and the checks ran as the lab user.
- **When.** Run directory `20261217T194259Z-smoke-delivery`; the collector's stream ran from `sensor_start` at 19:43:18.399Z to `sensor_stop` at 19:43:19.669Z (UTC).

### 10.2 Results against the 11.9 criteria

The harness reported `result=PASS`: loader exit 0, checker exit 0 (52 passed, 0 failed), delivery checks exit 0 (16 passed).

| 11.9 criterion | Result in this run |
| --- | --- |
| The Phase 1B smoke criteria on what the receiver stored | PASS: the expected children with matching PID, parent, start time, command name and status (0, 7 and 3), the nested grandchild linked, nothing incidental, the control workload filtered |
| Data events and lifecycle records numbered 1..n together | PASS: 17 events and 4 lifecycle records, sequences 1 to 21 |
| Attribution | PASS: every event names `lab-exec-exit-smoke`, from the configured cgroup, with high confidence, as a synthetic test workload |
| Lifecycle | PASS: `sensor_start` (both process hooks attached) and `config_loaded` first, one heartbeat, `sensor_stop` last; uptimes increasing |
| Zero loss at every stage; no loss marker | PASS: kernel `rb_reserve_failed=0`, `kernel_seq_gaps=0`, `undelivered_at_stop=0`, spool and transport loss 0; no marker in the stream or in the export report |
| The loader drained its spool | PASS: `drained: true`; nothing pending, quarantined, unsendable or unsettled; 3 batches sent, 3 durably acknowledged; no `stop_drain_timeout` |
| The receiver holds the stream contiguously | PASS: one stream, sequences 1 to 21, `highest_contiguous_sequence` 21, no ranges, no duplicated, rejected or out-of-order batch |
| The receiver stopped cleanly and refused nothing | PASS. Its session ended with `error_received=1`; see section 10.3 |
| The PKI, the spool and the log removed after the export | PASS, confirmed again in the lab after the run: no `pki`, `spool` or receiver log, no `.key` or `.crt` file in the run directory |
| No marker in any output | PASS: no argv or environment marker |
| Clean detach | PASS: no AgentForge program or map before or after (`af_programs=0`, `af_maps=0`); the number of BPF links is the same before and after the run (one, not AgentForge's: no AgentForge program exists before or after); no BPF descriptor left in the loader |

No transport HEARTBEAT was exchanged (`heartbeats.sent=0`, `received=0`): the collector ran about 1.3 s, and an idle session sends one only every 10 s by default (transport section 7.3). The lifecycle `heartbeat` record is a different thing and was stored.

### 10.3 The receiver's `error_received=1`

**Origin.** When the collector stops, its sender's session waits until no batch is in flight (or until the stop deadline passes), then sends ERROR `shutting_down` and closes. The code is `Sender::Session::check_stop` in `sender/src/sender.cpp`. The receiver's session counts any ERROR it receives and ends with `SessionEndReason::error_received` (`receiver/src/session.cpp`, `count_received` then `finish`). The summary therefore shows `ended.error_received=1` and `errors_received.shutting_down=1`.

**Expected protocol behaviour.** Yes. Transport v1 section 11 lists `shutting_down` as an ERROR either side sends when it stops, and section 7 makes either side close after an ERROR. This is the protocol's orderly close for a stopping collector, not a failure. Portable tests cover both ends:

- the sender: `SenderTest.StopWaitsForOutstandingAcksUntilTheDeadlineAndKeepsTheRest` and `SenderTest.StopSettlesAcksThatArriveBeforeTheDeadline`;
- the receiver: `Session.AnErrorFromTheCollectorEndsTheSession`.

The counter name `error_received` does not by itself say whether the ERROR was an orderly close or a fault; `errors_received` gives the code.

**What the receiver cannot tell.** The receiver cannot tell whether the collector sent `shutting_down` after draining or after its stop deadline: both send the same code. The collector's summary tells: `drained: true` and no `stop_drain_timeout`.

**How the harness handles it.** It does not check it. `delivery_check_receiver` (`tests/lab/delivery-lib.sh`) requires a receiver summary, no crash point and no rejected batch. It prints `sessions` without judging it, and never reads `errors_received` or `errors_sent`. The run passed on its other criteria; an unexpected ERROR code, an ERROR sent by the receiver or a failed connection would not by itself have failed it. This is recorded as an open finding (readiness report section 8). The harness is not changed during the live runs, so that all six run the same commit.

**Independent check.** `lab-runs/session-end-check.jq` checks, for a run with one collector stop and a receiver that stays up:

- one session, started and established;
- every session ended exactly once, and only by `error_received`;
- the only ERROR received is `shutting_down`, and the receiver sent none;
- no accept failure, busy refusal, HELLO timeout, connection failure, epoch reuse, rejected or duplicate batch, storage failure or heartbeat timeout.

Over this run's summary, all 10 conditions pass (`lab-runs/20261217T194259Z-smoke-delivery.session-end-check.txt`). On the collector side, the summary shows one connection attempt and one session, no reconnect, and 3 of 3 batches durably acknowledged.

### 10.4 Files

- **Run directory.** `lab-runs/20261217T194259Z-smoke-delivery/` holds every file the run left in the lab, copied unchanged. Its digests match `lab-runs/20261217T194259Z-smoke-delivery.SHA256SUMS.lab-originals`, computed in the lab; 23 files.
- **Contents.** The PKI was removed by the run. `delivery/collector.json` names the paths its certificate and key had, not their contents. The files hold the lab user's home path, as in earlier evidence, and the lab's boot ID and cgroup IDs. They hold no key, certificate, password, e-mail address or address other than 127.0.0.1.

## 11. Live run 2: `signal --delivery` at `a5898c1`

**Status:** PASS. Real eBPF integration in the authorized lab, ARM64, kernel `6.8.0-155-generic`, under the same limits as section 10: one short run of one synthetic workload.

### 11.1 What ran

Run directory `20261217T200839Z-signal-delivery`, commit `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a clean checkout. Daniel ran the privileged command of linux-validation.md 11.9 and typed the sudo password himself. The loader ran with exactly `cap_bpf` and `cap_perfmon` as uid 1000, and was stopped by SIGTERM instead of SIGINT. The harness reported `result=PASS`: loader exit 0, checker 40 passed and 0 failed, delivery checks 16 passed. The checker runs fewer lines in `signal` mode than in `smoke` mode because it does not check the workload manifest; it adds "stopped by SIGTERM".

### 11.2 Results against the 11.9 criteria

The criteria are those of the smoke run, stopped by SIGTERM. In `signal` mode the harness's checker does not judge the workload's children, its exit statuses or the control workload (the 13 lines of section 10 that are absent here). These were checked independently against the run's manifest with `lab-runs/workload-detail-check.jq`, and all 8 conditions pass (`lab-runs/20261217T200839Z-signal-delivery.workload-detail-check.txt`): every manifest child execs and exits with status 0 under the workload; the exit-code child exits 7 and the nested shell 3; the grandchild's parent is the nested shell; no process outside the workload and its children appears. The figures equal section 10.2's:

- 17 events and 4 lifecycle records numbered 1 to 21 together, each sequence exactly once (checked independently over the exported records);
- `sensor_start`, `config_loaded`, `heartbeat` and `sensor_stop`, in that order, at sequences 1, 2, 20 and 21;
- every event attributed to `lab-exec-exit-signal`, from cgroup 23916 (the run's workload scope), with high confidence, as a synthetic test workload;
- zero loss at every stage, in `sensor_stop` (kernel, staging, pipeline, spool, transport) and in the summaries; no loss marker;
- spool drained; 3 batches sent and 3 durably acknowledged; no `stop_drain_timeout`;
- the receiver's stream contiguous to 21, with no duplicate, rejected or out-of-order batch;
- PKI, spool and receiver log removed; checked again in the lab after the run, with no key or certificate file left;
- no argv or environment marker in any output; clean detach (`af_programs=0`, `af_maps=0`, link count unchanged), no BPF descriptor left.

### 11.3 Session end

`lab-runs/session-end-check.jq` over this run's receiver summary: all 10 conditions pass. Again the receiver had one session, ended only by `error_received=1`, and its only ERROR received was `shutting_down`. On the collector side, the summary shows one connection attempt and one session, no reconnect, 3 of 3 batches durably acknowledged, a SIGTERM stop, `drained: true` and no degraded reason. Output: `lab-runs/20261217T200839Z-signal-delivery.session-end-check.txt`.

### 11.4 Stream identities of runs 1 and 2: preliminary evidence for DC-SEN-034

| Run | `collector_id` | `boot_id` | `stream_epoch` | `stream_nonce` |
| --- | --- | --- | --- | --- |
| 1, `smoke --delivery` | `lab-forge-sensor` | `b8b80684-…-8736a287ca68` | 1 | `66828d647166a27621e29ef47b6f4c17` |
| 2, `signal --delivery` | `lab-forge-sensor` | `b8b80684-…-8736a287ca68` | 1 | `c5d3c9fe27d9ef5e19a36b2571843783` |

Each run starts with a fresh state directory, so both streams have epoch 1 under the same collector and boot. Without the nonce, their identities would be equal. The nonces differ, as the per-run draw of DC-SEN-034 intends. This is the situation that a state directory restored from an older copy creates.

What this shows:

- the live collector draws a new nonce per run;
- the collector summary, the export report and the receiver's stream state carry the nonce.

What it does not show:

- **Same receiver.** The two streams went to different receiver instances with empty stores, so no receiver held both. The receiver's handling of a reused `(collector_id, boot_id, stream_epoch)` is tested portably (`epoch_reused`), not live.
- **Restore.** No state directory was restored from a snapshot or backup.

**Observation for Phase 2B (ingestion).** The exported record lines (`events.ndjson`, `lifecycle.ndjson`) carry `collector_id`, `boot_id` and `stream_epoch` but no `stream_nonce`. The nonce is a transport field (HELLO, BATCH, the dedupe key), and the export report gives it per stream. Two streams of a reused epoch are therefore kept apart in the receiver's log, its stream state and its export report, but not in the record lines themselves. This is not a defect in the tested scope. It needs a decision for Phase 2B: what stream identity an ingested record carries.

**DC-SEN-034 stays open:** the restored-state scenario is not verified live.

### 11.5 Files

- **Run directory.** `lab-runs/20261217T200839Z-signal-delivery/`, 23 files copied unchanged, with digests matching `lab-runs/20261217T200839Z-signal-delivery.SHA256SUMS.lab-originals` (computed in the lab).
- **Independent checks.** `lab-runs/20261217T200839Z-signal-delivery.session-end-check.txt` and `lab-runs/20261217T200839Z-signal-delivery.workload-detail-check.txt`.
- **Contents.** As in section 10.4: the lab user's home path, the lab's boot ID, cgroup IDs and guest PIDs. No key, certificate, password, e-mail address, or address other than 127.0.0.1.

## 12. Live run 3: `restart --delivery` at `a5898c1`

**Owner review (2026-12-17):** accepted by Daniel within its demonstrated scope (DEC-1D-39).

**Status:** PASS against the 11.9 criteria of the restart mode. Real eBPF integration in the authorized lab, ARM64, kernel `6.8.0-155-generic`, under the limits of section 10. This run shows a functional restart on an existing spool and a visible incomplete stream. It does **not** show the replay of a persisted backlog, because the killed run left none (section 12.4).

### 12.1 What ran

Run directory `20261217T203223Z-restart-delivery`, commit `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a clean checkout. Daniel ran the privileged commands and typed the sudo password himself. Both loader runs had exactly `cap_bpf` and `cap_perfmon` as uid 1000.

- **The killed run.** The first loader ran on the workload's scope. Its stop was SIGKILL, sent 1 s after the workload and the control workload had finished. It exited 137 and wrote no summary, as designed.
- **The restarted run.** The second loader used the same delivery configuration, so it had the same spool state directory, and the same receiver. It was attached by cgroup ID 26184, because the workload's scope was gone, so it saw no workload event. It was stopped by SIGINT 3 s after it was ready, and exited 0 after draining.
- **Harness result.** `result=PASS`: killed loader exit 137, restarted loader exit 0, and 23 of 23 delivery checks passed. The Phase 1B checker does not run on the killed run, because no summary exists (`check.txt`); the harness relies on the exit status, the detach check and the marker scan instead.

### 12.2 Results against the 11.9 criteria

- **Killed stream (epoch 1).** 17 events and 3 lifecycle records numbered 1 to 20, each exactly once: `sensor_start` (1), `config_loaded` (2) and `heartbeat` (20). Counted independently over the exported records. There is no `sensor_stop` and no loss marker. The receiver holds the stream contiguous to 20 without ranges.
- **Workload details.** The harness does not judge them in this mode, so I checked them independently with `lab-runs/workload-detail-check.jq` against the run's manifest, and all 8 conditions pass (`lab-runs/20261217T203223Z-restart-delivery.workload-detail-check.txt`).
  - Every event is attributed to `lab-exec-exit-restart`, from cgroup 26184, with high confidence, as a synthetic test workload, and has `source_kind` `live_kernel`.
- **Restarted stream (epoch 2).**
  - 6 lifecycle records numbered 1 to 6: `sensor_start`, `config_loaded`, three heartbeats and `sensor_stop`.
  - `sensor_stop` reports zero loss at every stage, spool and transport included.
  - Spool and transport loss are 0, and the spool drained. 5 batches were sent and 5 durably acknowledged.
  - Kernel counters: 7 events seen and all 7 filtered, outside the allowlisted cgroup.
- **Receiver.** 7 batches accepted: 2 of epoch 1 and 5 of epoch 2. No duplicate, rejected or out-of-order batch; 26 records exported.
- **Cleanup.**
  - Detach: `af_programs=0`, `af_maps=0` and the link count unchanged, after each loader run.
  - The PKI, the spool and the receiver's log were removed after the export, and the copy holds no key or certificate file.
- **Stream identities.** All four runs so far have distinct nonces:

  | Run | Nonce |
  | --- | --- |
  | 1 | `66828d64…` |
  | 2 | `c5d3c9fe…` |
  | 3, epoch 1 | `434e3b41…` |
  | 3, epoch 2 | `11bf25dc…` |

  All share boot ID `b8b80684-…-8736a287ca68`. Run 3's epochs 1 and 2 are the first two streams of one state directory at one receiver.

### 12.3 Session end

`lab-runs/session-end-check-restart.jq` was written before this run. Its last change is at 20:22:03Z, and the run started at 20:32:23Z. It is unchanged (SHA-256 `1fcdd1e8…f9f6eb`). Over the receiver's summary, all 11 conditions pass (`lab-runs/20261217T203223Z-restart-delivery.session-end-check.txt`):

- two sessions, each established and ended once, none still active;
- ended `peer_closed=1` and `error_received=1`;
- the only ERROR received is `shutting_down`;
- no `connection_failed`, ERROR sent, rejection or timeout.

**Which session ended how is inferred, not recorded.** The receiver's summary counts end reasons; it does not tie them to a session or stream.

- **The ERROR.** The restarted collector had one session (its sender reports `sessions: 1`), and a sender stopping with a drain sends `shutting_down` (`Sender::Session::check_stop`). So `error_received` is the restarted run's session.
- **The kill.** The killed process could send nothing. The kernel closed its socket when the process died, and the receiver counted the end of the connection without a TLS `close_notify` as `peer_closed`.
- **No reset.** Linux resets a connection that is closed with unread received data. The absence of `connection_failed` is therefore consistent with the killed process having read everything the receiver had sent. It is consistent with that, not proof of it.

The harness correction after the six runs (DEC-1D-26) can make this checkable: per-session end records with the stream identity in the receiver's summary, a proposal that is not approved.

### 12.4 What the restart demonstrates, and what it does not

**The evidence does not establish that the killed collector had committed but unacknowledged spool records at the SIGKILL, nor that the restarted collector replayed any. It establishes the opposite for this run: at the kill, the spool held no unsettled record.** The facts are extracted in `lab-runs/20261217T203223Z-restart-delivery.recovery-facts.txt`.

- **One state directory.** The spool, its commit state and the stream epoch record live in one state directory (`DeliveryOutput::open`). Both loader runs used it; the harness removes it only after the export.
- **The restarted run read the killed run's state.** Its epoch is 2. The epoch store reads the durable reservation of epoch 1: a fresh directory starts at 1, and a missing record next to spool state fails closed.
- **Recovery found no pending record.**
  - The spool is opened and recovered before the first health snapshot (`DeliveryOutput::open`, `Spool::recover`).
  - The restarted run's snapshots before its first record show 0 pending spool records and 0 bytes used.
  - Recovery removes every segment whose records are all settled. The killed run's segment held 16,435 bytes at its last snapshot, so every record in it had been settled durably.
- **The restarted sender replayed nothing.**
  - It made one connection attempt and opened one session, for epoch 2. It sent 5 batches, which equals the receiver's epoch-2 count; both epoch-1 batches had reached the receiver before the kill.
  - It reports `duplicates: 0` and `settled_by_coverage: 0`.
  - A pending epoch-1 record would have produced a second session, because the sender drains each older stream first, in a session of its own (`SenderTest.OlderStreamsAreDrainedFirstEachInASessionOfItsOwn`).
- **What SIGKILL tests.** SIGKILL ends the process, not the kernel: what the spool had written survives in the page cache. The state the restarted run recovered is therefore the state at the kill.

| Property | Shown by run 3? | Basis |
| --- | --- | --- |
| 1. Restart using an existing spool | **Yes** | Same state directory; epoch record read (epoch 2); spool recovered without error and its settled segment removed; drained; exit 0 |
| 2. Recovery of a known persisted backlog | **No** | There was no backlog: no pending record at recovery, nothing from epoch 1 sent by the restarted run |
| 3. Detection of an incomplete stream | **Yes, as designed** | The killed stream has no `sensor_stop` and is contiguous from 1 to 20. A reader sees that it ended without an orderly stop. It cannot see whether a tail was lost, or how long it was |
| 4. Recovery of previously unacknowledged evidence | **No** | Every record the killed run spooled had been acknowledged and settled before the kill |
| 5. Loss of records in volatile memory | **Not measured** | See below |

**Record 21 is undetermined.** The crash loss window (DC-SEN-035) is the pipeline queue and the open batch; with interval sync it also includes spool records not yet synced, but this run used the default, `every_batch`.

- **Before the kill.** At the last snapshot before the kill, 1.16 s into the run, 20 records were numbered and accepted by the sink, the queue was empty, no spool record was pending, and one batch had been sent and acknowledged. The records outside that batch were therefore in the open batch. The second epoch-1 batch was then appended, sent and acknowledged.
- **The kill.** It came before the next snapshot, about 1 s later. The second heartbeat was due in the same interval.
- **Why it cannot be determined.** The killed run wrote no summary, and the receiver cannot see past the last record it holds. So the evidence cannot show whether a record 21 was numbered and lost.
- **What a process kill does not exercise.** It does not exercise loss of data in the page cache (an operating-system crash or power loss). Only the spool's simulated file-system crash tests cover that.

### 12.5 Existing automated coverage of backlog replay

| Test | What it shows | Limit |
| --- | --- | --- |
| `Spool.ReplaysUnacknowledgedRecordsAfterReopen` (`spool/tests/spool_test.cpp:82`) | 15 batches appended, 2 acknowledged; the reopened spool returns exactly the other 13, in order | In-memory file system; no process |
| `SpoolCrash.NoUnacknowledgedRecordIsLostAtAnyFailurePoint`, `SpoolCrash.RecoveryIsItselfCrashSafe` (`spool/tests/spool_crash_test.cpp:131`, `:179`) | A crash at every file-system operation, with unsynced data lost and torn appends: no durably stored, unacknowledged record is lost | Simulated file system; no process |
| `SenderTest.OlderStreamsAreDrainedFirstEachInASessionOfItsOwn` (`sender/tests/sender_test.cpp:592`) | A spool holding two older streams and the live one: each older stream is drained first, in its own session | In process, fake receiver |
| `collector_crash_test.sh`, scenario B | Real binaries over TLS 1.3, mock source: SIGKILL during a long replay, restart on the same state directory. Epoch 2; the killed stream is contiguous without holes; nothing is stored twice; nothing is pending after the drain | It does not assert that a backlog existed at the kill, nor that the restarted run sent the killed run's records. With the receiver up, the backlog at the kill is whatever was in flight, and that depends on timing |

No test, at unit or process level, starts from a known persisted backlog and asserts that the restarted collector delivers exactly that backlog. No live run does either. The gap is recorded as DC-SEN-037 (proposed, not scheduled).

### 12.6 Proposed deterministic supplementary validation (not approved; not part of the six runs)

**Update (2026-12-17):** Daniel approved scenario C1 as a Phase 1D pre-merge validation requirement, run after the six live runs, with added requirements: the persisted backlog is established independently before the kill, and the test fails if it cannot be (DEC-1D-41). Its specification is in the [Phase 1D pre-merge validation plan](../../planning/phase-1d-premerge-validation.md) section 4. C2 and the live variant are not approved. The text below is the proposal as written.

**Scenario C1: known persisted backlog, then SIGKILL.** A portable process-level test in `collector_crash_test.sh`. It uses only the existing binaries and options, and the tested implementation is unchanged.

**Setup.**

1. No receiver is reachable during the first collector run: a port is taken from a receiver that is then stopped. Nothing can be acknowledged, so every numbered record either stays in memory or is persisted in the spool.
2. The mock collector replays a fixture of known size. Lifecycle records are on, with a heartbeat interval longer than the test, so the stream's last sequence `L` is known in advance: `sensor_start`, `config_loaded` and the fixture's records.
3. `--hold-ms` keeps the collector alive after the replay, beyond the batch delay, so every batch is closed and appended.
4. SIGKILL. Then start a receiver on the same port, and restart the collector on the same state directory with nothing to emit.

**Assertions.**

- The receiver holds epoch 1 contiguous from 1 to `L`, each sequence once, with no duplicate and no loss marker, and without `sensor_stop`.
- The restarted collector's sender used two sessions: epoch 1 drained first, then epoch 2.
- Epoch 2 is complete; nothing is pending at the end.

The first run never reached a receiver, so every epoch-1 record the receiver holds can only have come from the persisted spool, through the restarted process. If a record was still only in memory at the kill, the test fails; it cannot pass falsely.

**Scenario C2 (variant, feasibility to confirm): acknowledgment withheld.** The receiver's existing `--crash-after-stored N --crash-mode pause` hook stalls the session after storing batch N, so batch N is stored but unacknowledged when the collector is killed. After the restart, the sender must settle it by HELLO_ACK coverage or have it answered duplicate, never stored twice. Whether a stalled session lets a second session in (and `refused_busy` stays 0) has to be confirmed first.

**Live variant (optional).** A harness mode that starts the receiver only after the kill. It changes the harness, so it cannot run at `a5898c1`, and it is outside the six runs. It is a candidate for slice 1D-P.6 together with DC-SEN-035's measurement, or for the window before the merge if you want it there.

**Mapping.**

- **FR-SEN-012.** Durable encrypted spool, acknowledgments; restart in its acceptance criteria. Run 3 is evidence of functional restart. Replay of a persisted backlog is evidenced only by the unit tests above, until C1 runs.
- **DC-SEN-035 is a separate matter.** It concerns records lost from memory, and its size stays unmeasured: C1 deliberately makes that window empty, so it does not measure it. DC-SEN-035's measurement stays in 1D-P.6.
- **DC-SEN-037 (new, proposed).** Records the replay gap.

### 12.7 Files

- **Run directory.** `lab-runs/20261217T203223Z-restart-delivery/`, 27 files copied unchanged, with digests matching `lab-runs/20261217T203223Z-restart-delivery.SHA256SUMS.lab-originals` (computed in the lab).
- **Independent checks.** `lab-runs/20261217T203223Z-restart-delivery.session-end-check.txt`, `lab-runs/20261217T203223Z-restart-delivery.workload-detail-check.txt` and `lab-runs/20261217T203223Z-restart-delivery.recovery-facts.txt`.
- **Checker for run 4.** `lab-runs/session-end-check-outage.jq` was written before run 4 (SHA-256 `ae58c86a…f25598e`).
- **Contents.** As in section 10.4: the lab user's home path, the lab's boot ID, cgroup IDs and guest PIDs. No key, certificate, password, e-mail address, or address other than 127.0.0.1. `delivery/collector.json` names the key file's path; the key itself was removed.

## 13. Live run 4: `smoke --delivery --receiver-outage` at `a5898c1`

### 13.1 What ran

Run directory `20261217T214942Z-smoke-outage`, commit `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a clean checkout. Daniel ran the privileged commands and typed the sudo password himself. The loader had exactly `cap_bpf` and `cap_perfmon` as uid 1000.

- **The first receiver instance (r1)** ran with the test hook `--crash-after-stored 1 --crash-mode exit`.
- **The second instance (r2)** was started by the harness on the same port and the same log, once the workload and the control workload had finished and r1's crash marker existed.
- **The stop.** SIGINT; the loader drained and exited 0.
- **Harness result.** `result=PASS`: the Phase 1B checker passed 52 of 52 checks in smoke mode (`check.txt`), all 18 delivery checks passed (`delivery-check.txt`), and the detach check was clean.

### 13.2 Results against the 11.9 criteria

- **The smoke criteria.** All 52 checks of the Phase 1B checker pass, the workload's details included. The stream holds 23 records numbered 1 to 23, each exactly once: 17 events and 6 lifecycle records (`sensor_start`, `config_loaded`, three heartbeats and `sensor_stop`). `sensor_stop` reports zero loss at every stage, and spool and transport loss are 0.
- **The receiver crashed at its crash point.**
  - r1's marker reads `crash point reached after stored batch 1`.
  - Its output ends after `listening on`: no summary, because the hook calls `std::_Exit(86)`. The harness recorded exit status 86.
- **The stored batch was settled by coverage, never stored twice.**
  - r2's recovery replayed exactly 1 entry from r1's log (16,159 bytes), with nothing torn, duplicated or rejected.
  - The sender settled 1 batch by HELLO_ACK coverage and was answered `duplicate` for none.
  - r2 accepted 4 new batches, and the export holds 5 batches, each once, in order.
- **Cleanup.** The detach check found `af_programs=0` and `af_maps=0`, and the link count was unchanged. The PKI, the spool and the receiver's log were removed after the export. The copy holds no key or certificate file.
- **Stream identity.** Nonce `f729a49c…`, distinct from the four streams of runs 1 to 3. That makes five streams with five nonces, all under boot ID `b8b80684-…-8736a287ca68`.

### 13.3 Independent checks

`lab-runs/session-end-check-outage.jq` was written before this run. Its last change is at 20:42:07Z and it was committed at 20:46:30Z; the run started at 21:49:42Z. It is unchanged (SHA-256 `ae58c86a…f25598e`). All 11 conditions pass (`lab-runs/20261217T214942Z-smoke-outage.session-end-check.txt`).

The five properties Daniel asked to establish:

1. **r1 persisted the first batch before the crash.**
   - The hook runs only on the accepted path of `Session::handle_batch` (`receiver/src/session.cpp`). `BatchStore::submit()` returns `accepted` after the durable store.
   - r2 found that batch in the log, as exactly 1 recovered entry.
2. **r1 did not acknowledge it.**
   - The hook calls `std::_Exit(86)` before `acknowledge()`.
   - On the collector's side: had an ACK arrived, the sender would count 5 durable acknowledgments and settle nothing by coverage. It counts 4 durable acknowledgments, all r2's, and 1 settlement by coverage.
3. **r2 reconstructed durable coverage from the log.**
   - r2 recovered 1 collector, 1 segment and 1 entry before listening (`r2.out`).
   - The sender's settlement by coverage needs a HELLO_ACK whose highest contiguous sequence covers the batch's last sequence. HELLO_ACK's value itself is not recorded in any output.
4. **The sender settled exactly one batch by coverage.** `settled_by_coverage` is 1, and `duplicates` is 0 on both sides.
5. **Everything else was delivered without duplicate storage or unexplained loss.**
   - Sequences 1 to 23 are contiguous at r2, with no ranges.
   - The export shows 5 new batches: r2's 4 accepted plus r1's 1 recovered entry. There are 0 duplicates, 0 torn entries, 0 out-of-order batches and no loss marker.
   - The sender has nothing pending and reports no spool or transport loss.

**Which records the unacknowledged batch held.** From the record times and the counts (`lab-runs/20261217T214942Z-smoke-outage.outage-facts.txt`), the first batch held **sequences 1 to 19**: `sensor_start`, `config_loaded` and all 17 events.

- `sensor_start` is at 03.277. A batch closes when its oldest item is 200 ms old (spec defaults), so it closed at about 03.477.
- The events fall at 03.361 to 03.370, inside that window.
- The next record, heartbeat 20, is at 04.283.
- At the 04.285 snapshot, 20 records are numbered, 1 batch has been sent and nothing is pending in the spool. Sequences 3 to 19 can therefore only be in that batch.
- r2's 4 accepted batches are sequences 20, 21, 22 and 23, one each. Health shows them sent at about 1 s intervals.

### 13.4 Session end

- **r2.** One session, established, ended once by `error_received`. The only ERROR it received was `shutting_down`, which the sender sends when it stops after draining. It sent no ERROR, and reports no connection failure, HELLO timeout, busy refusal or epoch reuse.
- **r1.** It wrote no summary, so its side of the first session is not recorded. The session ended when the process exited.
- **The sender.** 2 connection attempts, 2 sessions, 1 reconnect. The first attempt after the crash succeeded. How the sender saw the first session end is not recorded either: its summary counts sessions, not end reasons.
- **Unexpected protocol outcomes.** None in what is recorded. The one gap is the crashed instance's end of session, which neither the receiver nor the sender records. The session-end improvement approved on 2026-12-17 (DEC-1D-42) can only close this gap on the collector's side; see the Phase 1D pre-merge validation plan.

### 13.5 The outage window and the persisted backlog

**No measurable persisted backlog was observed during the outage.**

Timeline, from file modification times read in the lab and from record times (`…outage-facts.txt`; all at 21:54 UTC):

| Time | What happened |
| --- | --- |
| 03.277 | The loader is ready; `sensor_start` and `config_loaded` |
| 03.361 to 03.370 | The workload's 17 events |
| about 03.477 | The first batch closes, sequences 1 to 19 |
| 03.518 | r1 has stored it and writes its crash marker |
| 03.599 | r2 is listening on the same port |
| 04.283 | Heartbeat 20, the first record after the batch |

- **The receiver was absent for about 81 ms.** No record was created during that time.
- **The only unacknowledged data across the outage was the first batch.** By design, it was in the collector's spool from its close (with `every_batch` sync, a batch is fsynced before it is sent) until coverage settled it. The sender's `settled_by_coverage` of 1 shows that it still held the batch as unsettled when it reconnected.
- **No health snapshot fell inside that window.** Snapshots are at 03.278, before the batch closed, and at 04.285, after settlement. Spool records (pending) are 0 in every snapshot until the stop.
- **The largest observed spool backlog is 1 record**, in the final `stopped` snapshot: `sensor_stop`, pending at that instant and unrelated to the outage. The summary written after the drain shows nothing pending, and the stop record is at the receiver.
- **Spool bytes used rise from 16,329 to 20,327.** This is the active segment, which is not trimmed until it rotates, not a backlog: settled records in it are not pending.

**What this run therefore does not show:**

- records accumulating in the spool while the receiver is down and being delivered afterwards;
- a resend of a persisted batch after an outage, because coverage made a resend unnecessary.

Portable crash test A exercises a receiver crash during a long replay with 8-event batches. Its stream must end whole at the second receiver, but it does not assert that batches existed above the coverage point at the reconnect. Outage and recovery under load is a scenario of slice 1D-P.6. The spool-full run (run 5) holds the receiver down for long enough that its health must show a persisted backlog.

### 13.6 DC-SEN-027

Daniel accepted the demonstrated HELLO_ACK settlement provisionally, subject to independent verification and DEC-1D-20's original requirements (DEC-1D-40).

**What the evidence establishes, live:**

- Acknowledged coverage survived a receiver crash and restart: the batch r1 stored was found in its log by r2.
- The collector trimmed exactly that batch from coverage, without resending it.
- Every record above the coverage (20 to 23) was sent and durably acknowledged before the collector settled it.
- Nothing the receiver had not committed was discarded: all 23 records are at the receiver.

**What it does not exercise live:**

- **Uncommitted batches above coverage at the reconnect.** There were none, because nothing was created during the 81 ms window.
- **A coverage value ahead of what the receiver committed.** That guard is demonstrated portably: `917a130`, "coverage survives a receiver crash and never runs ahead", and crash test A.

**Limits of the result.** r1's crash is a process exit after `fsync`, with the operating system still running. The result says nothing about an operating-system crash, a power failure or a storage failure at the receiver.

### 13.7 Number and string representations (Daniel's question)

The collector's summary writes `"stream_epoch": 1, "last_sequence": 23`; the receiver's summary and export write `"1"` and `"23"`.

**The receiver follows the contracts.**

- Transport protocol v1 section 5, rule 3: "64-bit values are canonical decimal strings".
- The transport and sensor schemas, the process event contract (`packages/contracts/README.md`), and `docs/api/conventions.md`: any value that can exceed 2^53 - 1, sequences and epochs included, is a decimal string. Reasons: JSON numbers lose precision above 2^53 - 1 in JavaScript, and the `agentforge-jcs-1` canonicalization profile of Phase 2A accepts only safe-range integers.
- The records themselves, the health lines (contract 1.3: `"last_sequence":"20"`) and the receiver's stream state all use strings.

**The collector's `delivery` block does not.**

- `delivery.stream.stream_epoch` and `delivery.stream.last_sequence` are written as JSON numbers by `delivery_json()` in `linux/tools/forge_sensor_smoke.cpp`. The mock collector's summary does the same.
- The same summary file writes its top-level `last_sequence` as a decimal string.
- No contract schema governs `agentforge.sensor.lab_smoke_summary` 1.1: it is a lab tool's diagnostic output, not a transport message or evidence.
- The difference is therefore an inconsistency with the repository's convention, not an intentional choice that a contract records.

**Protection today:**

- **Correlation.** Evidence correlation uses the records, the batches and the receiver's stream state, all strings. The lab checker reads the summary's numbers in C++ as exact unsigned 64-bit integers (`delivery_number()` in `tools/lab_check_delivery.cpp`), so no precision is lost there.
- **jq checks.** jq converts numbers to IEEE doubles, which are exact up to 2^53 - 1, far beyond any sequence or epoch in these runs.
  - Run 4's checker converts the receiver's string with `tonumber` and compares numerically. That is exact here, but it would not be above 2^53 - 1.
  - Run 5's checker, written after this question, compares 64-bit values as decimal strings.
- **Canonicalization.** The summary is never canonicalized, hashed or signed, so the 2A profile does not meet it.

**What remains:** a consumer that treats the summary as data could lose precision above 2^53 - 1. Nothing is changed now, as Daniel instructed. The inconsistency is recorded as DC-SEN-038, proposed and not scheduled.

### 13.8 Files

- **Run directory.** `lab-runs/20261217T214942Z-smoke-outage/`, 27 files copied unchanged, with digests matching `lab-runs/20261217T214942Z-smoke-outage.SHA256SUMS.lab-originals` (computed in the lab).
- **Independent checks.** `lab-runs/20261217T214942Z-smoke-outage.session-end-check.txt` and `lab-runs/20261217T214942Z-smoke-outage.outage-facts.txt`.
- **Checker for run 5.** `lab-runs/session-end-check-spoolfull.jq`, written before run 5. On run 1's data, which has no spool loss, 10 of its 24 checks fail, every loss-specific one among them, so it cannot pass a run without spool exhaustion.
- **Contents.** As in section 10.4: the lab user's home path, the lab's boot ID, cgroup IDs and guest PIDs. No key, certificate, password, e-mail address, or address other than 127.0.0.1. `delivery/collector.json` names the key file's path; the key itself was removed.

## 14. Live run 5: `smoke --delivery --spool-full` at `a5898c1`

### 14.1 What ran

Run directory `20261218T094947Z-smoke-spoolfull`, commit `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a clean checkout. Daniel ran the privileged commands and typed the sudo password himself. The loader had exactly `cap_bpf` and `cap_perfmon` as uid 1000 (`loader.log`).

- **Configuration.** A 32 KiB spool budget, 8 KiB segments and batches of at most 4 KiB (`delivery/collector.json`).
- **The harness's steps.** Two seconds after the control workload, the harness stopped the first receiver instance (r1) cleanly. It waited for a health line reporting `spool_full` and a spool loss, then started r2 on the same port and log. It waited until acknowledgments resumed and `spool_full` cleared, waited 3 s more, and sent SIGINT. The loader drained and exited 0.
- **Harness result.** `result=FAIL`. The Phase 1B checker passed 54 of 54 checks (`check.txt`), the detach check was clean, and 17 of 19 delivery checks passed (`delivery-check.txt`). The two failures were the spool-health lines; section 14.3 shows that both are false negatives of the harness.
- **Stream identity.** Nonce `3c4836dc…`, distinct from runs 1 to 4: six streams, six nonces. The boot ID is `b7e57b20-…`, not run 1 to 4's `b8b80684-…`: the guest had restarted between run 4 (2026-12-17) and this run.

### 14.2 Classification of the result

Daniel asked for four classifications to be kept apart (2026-12-18, DEC-1D-44).

| Classification | Result | Record |
| --- | --- | --- |
| Original harness verdict | **FAIL**: delivery checks 17 of 19, `result=FAIL`. Preserved unchanged | `delivery-check.txt`, `run-summary.txt`; committed as copied in `010cc3d` |
| Independent evidence verification | **24 of 24** conditions of `session-end-check-spoolfull.jq` pass. The checker was written before the run (`f2f81a7`) and run unchanged. The facts below come from the files and the lab's file times | `….session-end-check.txt`, `….spool-facts.txt` |
| Corrected harness evaluation of the preserved evidence | **19 of 19**. The harness at `991cc67` evaluated 15 lines again: the 2 spool-health lines changed from FAIL to PASS, and the other 13 are identical to the original. The 4 lines recording the run's own actions are carried over as recorded | `….corrected-harness-evaluation.txt` |
| New live validation | **Not required** for what this scenario was designed to show. This is a recommendation (section 14.7); Daniel decides | — |

Run 5 is not accepted by this analysis, and DC-SEN-036 and P-1 are not closed by it.

### 14.3 The harness defect: DC-SEN-039

- **The defect.** At `a5898c1`, `run-exec-exit-smoke.sh` defined `flag() { if "$@"; then echo 1; else echo 0; fi; }`, which does not discard the command's standard output. Both spool-health lines passed a `jq -e -s` predicate to it.
  - When a predicate holds, jq prints `true` and exits 0, so the substitution holds `true` followed by `1`.
  - `delivery_line` (`delivery-lib.sh:201`) accepts exactly `1`, so it printed FAIL.
- **Reproduction.** Both original predicates were run directly against the preserved `health.ndjson`: with jq 1.7 in the lab, on the original in place, and with jq 1.8.1 on the Mac, on the committed copy. The file has the same digest in both places.
  - Each predicate printed `true` with empty standard error and exit status 0.
  - The `a5898c1` flag gave `true\n1`, and so FAIL.
  - A flag that discards standard output gave `1`, and so PASS.
  - The record is `….predicate-reproduction.txt`. The regression test reproduces the same thing on synthetic fixtures.
- **Scope.**
  - Only these two lines were affected. The other four `flag` calls wrap `test`, which prints nothing, so the restart and receiver-outage lines of runs 3 and 4 were computed correctly.
  - `run-file-net.sh`, which runs run 6, has no `flag`. Every other `jq -e` used as a predicate discards its output and reads the exit status. The one `jq -e` whose output is captured, `true_runs="$(jq -er '.true_runs' …)"`, reads a value on purpose.
  - The defect could only turn a PASS into a FAIL. A false predicate gives `false\n0`, and an error gives `0`: neither is `1`.
- **The run itself was not affected.** The harness's waits use `health_says`, which discards jq's output, so every step ran as designed:
  - r1 was stopped.
  - The wait for exhaustion succeeded at the first health line that reported it.
  - r2 was listening 227 ms after that line.
  - The wait for recovery succeeded.
- **Related weaknesses found in the search, not observed in any run.**
  - The first original predicate read a missing `loss` as a loss, because `null != "0"` is true.
  - `delivery_check` returned success when its jq checker printed nothing. The lab scripts judge a report by its PASS and FAIL lines, so such a silent checker would have left no FAIL line.
- **Why CI did not catch it.** The two lines were written inline in the privileged lab script, which no CI test runs. The library test's spool-full scenario (F) covers the reconciliation, not these lines.
- **The fix (`991cc67`, harness and tests only; no product code changed).**
  - `delivery_flag` discards standard output and keeps standard error.
  - `delivery_check_spool_health` first requires a usable health stream: not empty, and every line a health object whose `loss.spool` is a canonical decimal string and whose `extended_degraded_reasons` is an array of strings.
  - Recovery now also requires that an earlier line reported `spool_full`.
  - `delivery_check` and `delivery_check_crashed` print a FAIL line when their checker prints no PASS line.
  - The changes only tighten the checks.
- **The regression test (`delivery-health.test.sh`, bash and jq only, run by CI's script tests).** It has 174 checks and passes with jq 1.8.1 and with the lab's jq 1.7; the lab run used a temporary directory, removed afterwards. It covers:
  - commands that succeed or fail, with and without output;
  - jq results that are true, false or null, or that produce nothing, and jq parse, compile and runtime errors;
  - exhaustion with recovery, exhaustion without recovery, and recovery without recorded exhaustion;
  - streams that are missing, empty, malformed or torn, and fields that are missing or of the wrong type;
  - the preserved run 5 stream, and mutated copies of it;
  - the preserved run 5 reconciliation, malformed inputs to it, and a checker that prints nothing.
- **The test catches each defect.** Restoring the `a5898c1` flag fails 19 checks. Restoring the `a5898c1` predicates fails 54. Removing the silent-checker guard fails 4.

### 14.4 What the evidence shows

Times are UTC on 2026-12-18. Health lines carry no wall-clock time, so each line's time is derived from its `uptime_ns`. The offset is taken from the 18 lifecycle records that carry both a time and `uptime_ns`; it varies by 0.6 ms across them. "Inferred" marks what the files are consistent with but cannot show, because the lost records' content is gone. Details are in `….spool-facts.txt`.

- **Receiver outage.**
  - r1 stopped no earlier than 09:50:12.67, two seconds after the control workload.
  - r1 had exited by 09:50:12.809, when its summary was written.
  - r2 was listening at 09:50:24.869.
  - The receiver was therefore down for between 12.06 s and 12.20 s. Health reported `receiver_unreachable` from 09:50:13.554 to 09:50:25.654.
- **Exhaustion.**
  - The first health line with `spool_full` and the first spool loss is at 09:50:24.642 (loss 1, last sequence 32). The line before it has neither.
  - Sequence 32 was dropped between 09:50:23.630 and 09:50:24.642. It was the heartbeat due about 09:50:23.79 (inferred).
- **Usage and backlog.**
  - Peak usage was 12 records and 15,184 bytes of the 32,768-byte budget, and the spool never used more. The remainder is the 16 KiB terminal reserve plus the marker slots.
  - The largest backlog was those 12 records, the oldest 12.9 s old. They were 11 unacknowledged heartbeat batches (sequences 21 to 31) and the opening loss marker; this composition is inferred from the counts and the marker rule.
  - No health line shows a batch sent and not yet acknowledged.
- **Recovery.**
  - Delivery resumed between 09:50:25.654 (6 batches acknowledged) and 09:50:26.665 (18 acknowledged: the 11 backlog batches and the opening marker).
  - The records of about 09:50:25.82 were still dropped (inferred).
  - The first record stored after the loss is sequence 37, at 09:50:26.834. It follows the closing marker.
- **`spool_full` after recovery.** It was still reported at 09:50:26.665, with 0 records in the spool, and was absent from 09:50:27.669 to the end. The reason reports the outcome of the most recent append (`delivery_health.cpp:65`, `last_append_dropped`), and no append ran between the drop of about 09:50:25.82 and sequence 37.
- **`spool_loss` stayed latched.** It was reported on every line from the first loss to the last line (10 lines), including after `spool_full` cleared. The spool's loss rose 1, 3, 5 and never fell.
- **Reasons that never appeared.** `spool_loss_unrecorded`, `spool_loss_ledger`, `spool_write_failed`, a commit-state or ledger reset, and `stop_drain_timeout`. The loader stopped by SIGINT in state `stopped`, with nothing undelivered and the spool drained.
- **Lost sequences.**
  - Sequences 32 to 36, five in all. The loss markers cover 32 (the opening marker) and 33 to 36 (the closing marker), both of stage `spool` with reason `spool_budget`.
  - `sensor_stop` (sequence 43) reports a spool loss of 5 and 0 at every other stage. Heartbeats 38 to 42 report 5.
  - The lost sequences were two per heartbeat interval: last sequence 32, then 34, then 36. They were heartbeats, and the `loss_marker` lifecycle records the pipeline writes before a heartbeat when loss has grown since the previous heartbeat (`pipeline.cpp`, `emit_changes`); this is inferred.
  - That explains the one stored `loss_marker` lifecycle record (sequence 37): it reports a count of 2, the growth from 3 to 5, because the notices for the earlier growth were themselves lost. The exact totals are in the markers, the heartbeats and `sensor_stop`.
- **Reconciliation.** 17 events (sequences 3 to 19), 21 lifecycle records (1, 2, 20 to 31 and 37 to 43) and 5 marked sequences (32 to 36) make 43, the last sequence. Each of 1 to 43 occurs exactly once.
- **Acknowledgment and duplicates.**
  - The sender sent 25 batches: 23 of data and 2 loss markers. All 25 were durably acknowledged, with 0 non-durable acknowledgments and 0 duplicates.
  - The log holds 25 new batches, none duplicated or rejected.
  - r2 recovered r1's 6 entries, with nothing torn, duplicated or rejected, and stored 19 more: 6 + 19 = 25.
  - The last health line shows `sensor_stop` still pending; the sender then delivered it, as in run 4.
- **Session ends.**
  - r1 had one session, ended by its own ERROR `shutting_down` at its stop.
  - r2 had one session, ended by the collector's ERROR `shutting_down`.
  - The sender opened 2 sessions with 7 connection attempts.

### 14.5 DC-SEN-036 and P-1

- **P-1 (DC-SEN-024).** Run 5 shows, live, that every spool loss range was described exactly by a marker, that nothing went unrecorded, and that every lost sequence is accounted for.
  - The ledger never held a pending range: `spool_loss_ledger` never appeared, because the two reserved marker slots sufficed.
  - So the ledger's replay across a restart, its overflow and a failed ledger write were not exercised live. They rest on the portable `TheLossLedger*` tests.
  - If Daniel accepts the classification above, run 5 is the "lab spool-full run" that the acceptance criterion names.
- **DC-SEN-036.** Run 5 did not stop with the spool full: `spool_full` had cleared about 4 s before SIGINT.
  - It shows that the stop record's loss equals the marked loss at every stage after an exhaustion and a recovery.
  - It does not show the stop record stored from the terminal reserve while the spool is full. That condition rests on scenario G of the library test.
- **Both stay open** (Daniel's instruction, DEC-1D-44).

### 14.6 Note: in-stream `loss_marker` records under loss

A `loss_marker` lifecycle record reports growth since the previous heartbeat, and it can itself be lost while the spool is full. Summing those records therefore undercounts: here they sum to 2 against a loss of 5. The exact figures are in the transport loss markers, which the receiver stores and covers each lost sequence with, and in the cumulative `loss` of every heartbeat and of `sensor_stop`. This is the designed behaviour; it is noted for anyone reading the stream.

### 14.7 Recommendation on repeating run 5 and on run 6

- **Run 5: no repeat now.** The correction is confined to the harness, and its two lines could be evaluated deterministically from the preserved evidence. The run itself executed as designed, the evidence is complete with every digest verified, and the checker written before the run passes 24 of 24.
  - A repeat at `a5898c1` would hit the same defect and fail the same two lines.
  - A repeat at `991cc67` would change the tested commit, although no product code differs.
  - The pre-merge plan already revalidates all six preserved runs with the fully corrected harness, and repeats only a run whose evidence cannot establish the corrected criteria ([pre-merge validation plan](../../planning/phase-1d-premerge-validation.md) section 5).
- **Run 6 at `a5898c1`: can proceed** once Daniel accepts this classification.
  - It is not exposed to DC-SEN-039.
  - It shares the silent-checker weakness of `delivery_check`. Run 6's independent checker, written before the run as for runs 3 to 5, and the report's own PASS lines cover that.

### 14.8 Files

- **Run directory.** `lab-runs/20261218T094947Z-smoke-spoolfull/`. The 27 files were copied unchanged, with digests matching `lab-runs/20261218T094947Z-smoke-spoolfull.SHA256SUMS.lab-originals` (computed in the lab), and committed in `010cc3d` before any analysis.
  - `loader.log` is kept locally and in the lab, not in Git, because `.gitignore` excludes `*.log`. Its digest is in the list.
  - The same holds for the loader logs of runs 1 to 4.
- **Analysis (2026-12-18).**
  - `….session-end-check.txt`: the independent checker.
  - `….spool-facts.txt`: the timeline, the item-by-item answers and the reconciliation, each marked observed, derived or inferred.
  - `….predicate-reproduction.txt`: the reproduction described in section 14.3.
  - `….corrected-harness-evaluation.txt`: the evaluation by the corrected harness.
- **Contents.** As in section 13.8: the lab user's home path, the lab's boot ID, cgroup IDs and guest PIDs. There is no key, certificate, password or e-mail address, and no address other than 127.0.0.1. The reproduction names the Mac only as "the Mac (macOS)".

### 14.9 Owner decision (2026-12-18)

Added after the analysis above, which stays as written.

- **Run 5 accepted within its demonstrated scope, without an immediate repeat** (DEC-1D-45).
  - The four classifications of section 14.2 stay as recorded.
  - The original harness verdict is still FAIL. The corrected evaluation is an evaluation of preserved evidence, not a new live run.
  - Accepted as demonstrated: spool exhaustion, recovery, loss-marker accounting, delivery reconciliation and terminal loss reporting.
- **Findings** (DEC-1D-46).
  - DC-SEN-039 is a confirmed harness defect. It is marked implemented locally (`991cc67`), pending the final CI and Daniel's acceptance of the corrected harness.
  - DC-SEN-036 and P-1 stay open until the portable scenarios, the final CI, the evidence review and his explicit acceptance.
  - DC-SEN-035, DC-SEN-037 and DC-SEN-023 stay open under their plans.
- **The boot ID** (DEC-1D-48). Daniel confirms that he started `agentforge-lab` with VBoxManage on the morning of 2026-12-18, before run 5. That is the restart noted in section 14.1.
  - Runs 1 to 4 ran in boot `b8b80684-…`, and run 5 in boot `b7e57b20-…` of the same guest.
  - The checkout was the same, `a5898c1`, clean.
  - The build was the same: on 2026-12-18 its 34 binaries matched `lab-runs/build-equivalence-a5898c1/linux-integration-a5898c1.sha256`.
  - The lab was still in boot `b7e57b20-…` when run 6 was prepared.
- **Loss accounting** (DEC-1D-47). The note in section 14.6 is taken further in the [loss-accounting review](../../planning/loss-accounting-review.md), tracked as DC-SEN-040.
- **Loader logs** (DEC-1D-49). They stay local and in the lab, as section 14.8 says. The [retention inventory](retention-inventory.md) lists what is public, committed locally and local only.

## 15. Live run 6: `file-net --delivery` at `a5898c1`, prepared before the run

Daniel authorized run 6 on 2026-12-18 (DEC-1D-50). This section was written before the run and holds no result. The checker it describes was written, tested and committed before the run, as for runs 3 to 5, so its criteria could not be fitted to the outcome.

### 15.1 The run

- **Command.** Daniel runs it and types the sudo password himself:

  ```bash
  ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net --delivery'
  ```

- **Tested commit.** The lab checkout `~/src/AgentForge` at `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, clean, with the build of runs 1 to 5 (section 9).
- **Criteria.** As in [linux-validation section 11.9](../../operations/linux-validation.md):
  - the Phase 1C `file-net` criteria of section 11.7, applied to what the receiver stored;
  - every event attributed to `lab-file-net`;
  - the lifecycle, export-report and reconciliation checks of the smoke delivery run.
- **Outputs.** `~/agentforge-lab-runs/<utc>-file-net-delivery/`.
- **First of its kind.** This is the first live file and network run with the Phase 1D loader. Its events use the contracts process 1.2, file 1.1 and network 1.1, which carry the workload attribution, and health 1.3. The Phase 1C runs wrote file and network 1.0 to a local file, with no delivery.
- **DC-SEN-039.** The run is not exposed to it: `run-file-net.sh` has no `flag`. The run does share the `a5898c1` weakness of `delivery_check`, which a checker printing nothing would pass (section 14.3). The independent checker below fails a silent jq program.

### 15.2 The independent checker

| File | SHA-256 |
| --- | --- |
| `lab-runs/file-net-delivery-check.jq` | `c7b644623efc66bc418086c4312c02a3f317e41d2fafd3cc9cecac5ebd2c3c57` |
| `lab-runs/file-net-delivery-check.sh` | `658548a0c7bc42712a0961e2ff26ea998a1722dad62cc041c1247eb6555e25cf` |
| `lab-runs/file-net-delivery-check.selftest.sh` | `15fe334984f23fc278a956619f68d22e2bd913464092e49ff044473d890e0996` |

- **Use.** `bash docs/evidence/phase-1d/lab-runs/file-net-delivery-check.sh <run-directory>`.
  - It needs bash and jq only, uses no privilege and only reads.
  - Exit 0 prints `VERDICT PASS`, exit 1 prints `VERDICT FAIL`, and exit 2 means a usage error.
- **Inputs.** It reads 11 files:
  - `summary.json`, `export-report.json`, `delivery/r1-summary.json`;
  - `health.ndjson`, `lifecycle.ndjson`, `events.ndjson`;
  - `workload.manifest.json`, `control.manifest.json`, `capability-report.json`, `redaction-policy.json`;
  - `run-summary.txt`.

  A missing or empty input is a FAIL.
- **Independence.**
  - It uses neither the harness's C++ checker nor `delivery-check.jq`; every check is computed again from the stored documents.
  - The expected hooks and the expected not-observed coverage items are copied from `expectations/file-net.json` at `a5898c1`.
  - Two things are taken from the harness, because the stored documents cannot show them again:
    - the harness's own record of mode, commit, clean checkout, loader exit and planted markers, labelled "carried";
    - the bpftool counts from before and after the run. The detach verdict is recomputed from them, not copied.
- **Fails closed.**
  - A check whose input is missing or malformed prints `FAIL … (an input is missing or malformed)`.
  - jq's output counts only if jq exits 0 and prints at least one PASS line.
  - Any FAIL line makes the verdict FAIL.

**What it requires.** Each item below is one or more PASS lines. The expected count is 39 fixed lines from the jq program, plus one line per TCP step of the manifest, plus 5 from the wrapper: 47 lines with three TCP steps, as in Phase 1C. Every line must be PASS.

| Area | Lines | Requirement |
| --- | --- | --- |
| Receiver r1 | 4 | One connection and one session, ended once, by the collector's ERROR `shutting_down`; r1 sent no ERROR. No crash point, rejected or duplicated batch, recovery work, storage failure or heartbeat timeout. One stream, contiguous to the loader's last sequence, with the loader's boot, epoch and nonce |
| Sender and drain | 3 | One connection attempt, one session, no reconnection. Every batch sent was durably acknowledged, and r1 accepted exactly those batches. No duplicate, coverage settlement, retryable rejection, quarantine, unsendable record, settle failure or loss batch. Nothing pending, no spool or transport loss, no delivery degradation |
| Export | 3 | One stream, sequences 1 to n, in order; each batch of r1 once; nothing torn, duplicated, rejected or of another collector; no loss marker; record counts equal to what was exported |
| Stream and lifecycle | 5 | Sequences 1 to n, each exactly once as an event or a lifecycle record. Every record `live_kernel`, of this collector, boot and epoch. `sensor_start` at 1 with the five hooks attached, `config_loaded` at 2 (`lab-delivery-file-net`), `sensor_stop` at n, at least one heartbeat, no other type. Zero loss at all five stages in every heartbeat and in `sensor_stop`, and uptimes increasing |
| Loader | 8 | Completed and stopped by SIGINT, no degraded reason, no BPF descriptor left. Effective capabilities exactly `cap_bpf` and `cap_perfmon`. Both hook groups required, open mode `all`, policy `lab-file-net-1`, the five hooks attached. All six reconciliation identities hold. Zero loss at every counter. No map or compatibility failure. Sequence arithmetic equal to the stream. `dropped_by_policy` equal to the manifest's dropped steps, at least one, the only drop rule being `<root>/secret` |
| Attribution and isolation | 5 | Every event: the only allowlisted cgroup, the workload's UID, synthetic workload `lab-file-net`, attributed by the configured cgroup with high confidence as a synthetic test workload. Contracts process 1.2, file 1.1, network 1.1. Exactly one exec, of the manifest's PID, `af_lab_workload`, with the manifest's parent. One exit of it, with status 0. Every file and network event carries the exec's PID and start time and follows the exec |
| File operations | 4 | Every emitted step of the manifest reported, in its order, with operation, thread, `dirfd`, flags, mode, result, path, truncation and redaction. Every other file event's paths `<redacted>`. Nothing under the dropped directory, and the control directory named nowhere. Read errors equal to the manifest's unreadable steps |
| Network operations | 1 per step + 1 | Per TCP step: connect, established and close, or connect and close for the refused connection; one socket cookie, not `0`; TCP, outbound, loopback; connect in the process context in `syn_sent`; the rest from the socket map; the last state `close`; the established record with the manifest's source port. Then: at least two steps, and no network event outside them |
| Control workload | 2 | Completed in another cgroup; no event of its PID or cgroup; the kernel's filtered counters rose in every hook group |
| Coverage | 2 | Capability report 1.1: start ok, the five hooks, exactly the two capabilities, no `CAP_SYS_ADMIN` in the bounding set. Coverage equal in the report, the summary and the last health line; `aarch64`; the legacy path calls `not_applicable`, every other operation attached; every expected not-observed item listed |
| Health | 2 | Every line contract 1.3, `live_kernel`, every loss zero, no degraded reason except `transport_not_started`. That reason appears only before the transport first started, never again, and the last line is `stopped` |
| Privacy (wrapper) | 1 | None of the five marker prefixes (`af-lab-argv-`, `af-lab-env-`, `af-lab-name-`, `af-lab-content-`, `af-lab-payload-`) in any file of the run directory, as text or in hexadecimal, `loader.log` included |
| Keys (wrapper) | 1 | No `*.key`, `*.pem` or `*.p12` file; the PKI, the spool and the receiver's log gone |
| Harness record (wrapper) | 1 | Carried: mode `file-net` with delivery, commit `a5898c1`, a clean checkout, loader exit 0, markers planted by the workload |
| Detach (wrapper) | 1 | Recomputed from the harness's counts: no `af_` program or map after the run, and the link count back to the baseline |

### 15.3 The self-test

- **The fixture.** No delivered file and network run existed before run 6, so `file-net-delivery-check.selftest.sh` builds a synthetic one from two preserved runs:
  - The Phase 1C `file-net` run at `d85dfbe` (`docs/evidence/phase-1c/lab-runs/20261208T100202Z-file-net`) gives the events, both manifests, the capability report, the policy and the raw capture.
  - Live run 1 at `a5898c1` (section 10) gives the delivery documents.
  - The events are renumbered around the lifecycle records (`sensor_start` 1, `config_loaded` 2, a heartbeat at 23, `sensor_stop` at 40). They are given the Phase 1D contract versions and run 1's attribution, with the ID `lab-file-net`.
  - It is a fixture, not evidence. It shows that the checker passes a run of the expected shape and fails each listed defect. It says nothing about how run 6 will turn out.
- **Results.** 54 of 54 cases behaved as expected:
  - with jq 1.8.1 and bash 3.2.57 on the Mac;
  - with jq 1.7 and bash 5.2.21 in the lab, in a temporary directory removed afterwards. That ran as the lab user and touched neither the checkout nor any run directory.

  The cases:
  - The base fixture passes, 47 lines.
  - 51 mutations each give exit 1, `VERDICT FAIL` and the expected FAIL line. Examples: a file step missing, a path in clear or under `secret`, a marker as text or in hexadecimal, loss in a heartbeat or in `sensor_stop`, a duplicate sequence, a split socket cookie, a network event outside the manifest, a key file left behind, `CAP_SYS_ADMIN` in the bounding set, a missing input member.
  - A jq program that prints nothing fails.
  - A jq program that does not compile fails.
- **Static checks.** `shellcheck` exits 0 on both scripts. The digests in section 15.2 are the same on the Mac and in the lab.

### 15.4 What to expect, indicatively (not criteria)

- **Counts.** Taken from the Phase 1C run (`ipv6` `used`, three TCP steps):
  - about 36 events: the exec and exits, about 25 file and 8 network events;
  - 4 or 5 lifecycle records, and a last sequence of about 40;
  - a few batches.
- **The heartbeat.** The delivery configuration sets a heartbeat every second. In runs 1 to 5 the first came 1.00 to 1.04 s after `sensor_start`, and the smoke runs stopped 1.27 to 1.32 s after it. The Phase 1C file-net loader ran for 1.88 s, and this run adds the delivery setup and the drain. At least one heartbeat is therefore expected, with about 0.6 s of margin. A run with none fails the criterion, which is not relaxed.
- **IPv6.** If the guest had no `::1`, the workload would record `ipv6` `unavailable`. There would then be two TCP steps and 45 lines, which the checker accepts (at least two steps). Every other line is unchanged.
- **Duration.** A few seconds after the sudo password. The loader's own limit is 30 s and its drain timeout 30 s.

### 15.5 Cleanup and checks after the run

- **The harness.**
  - removes the synthetic directories under `/run/user/<uid>/af-lab-*` and the gate FIFO, and releases a workload still waiting at the gate;
  - always removes the PKI;
  - removes the spool and the receiver's log once the export has succeeded;
  - lets the workload's transient scope (`af-lab-<hex>`) end with it;
  - lists the BPF state again for the detach check.
- **My checks afterwards** (read-only, as the lab user, no privilege):
  - no `af_lab` process, `af-lab-*` user scope or `af-lab-*` directory left;
  - the lab checkout still at `a5898c1` and clean;
  - a digest list of the run directory's originals made in the lab;
  - a copy to the Mac, verified against that list;
  - the checker of section 15.2, run unchanged.

  Results, including any FAIL, are recorded as they are.

## 16. Live run 6: `file-net --delivery` at `a5898c1`

### 16.1 What ran

- **Run directory.** `20261218T124646Z-file-net-delivery`, commit `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, clean checkout. Daniel ran the command of section 15.1 and typed the sudo password himself.
- **Environment.** The same boot of the lab as run 5 (`b7e57b20-…`). The build's 34 binaries matched their committed digests before the run.
- **Loader.** It ran as uid 1000 with exactly `cap_bpf` and `cap_perfmon`, attached the five hooks, and stopped by SIGINT with exit 0.
- **Stream identity.** Nonce `11a82718…`, distinct from runs 1 to 5.

### 16.2 Results, kept apart

| Classification | Result | Record |
| --- | --- | --- |
| Original harness verdict | **PASS**: the lab checker 101 passed, 0 failed, 1 note (`exit_without_enter=1`); delivery checks 16 of 16, exit 0; detach clean; `result=PASS`. Daniel's terminal transcript shows the same lines and counts | `check.txt`, `delivery-check.txt`, `run-summary.txt` |
| Independent checker (written before the run, `ecda25b`, unchanged) | **PASS**: 47 of 47, 0 FAIL, the count pre-registered for three TCP steps. The same output, byte for byte, with jq 1.8.1 on the Mac copy and jq 1.7 on the lab original | `….independent-check.txt` |
| Evidence integrity | The 26 files match the digest list computed in the lab | `….SHA256SUMS.lab-originals` |

### 16.3 What the evidence shows

Details, with every inference marked, are in `….run-facts.txt`.

- **Reconciliation.**
  - The kernel numbered 37 records: process 3, file 26, network 8. None was lost at the ring buffer, and there was no kernel sequence gap.
  - Userspace received and parsed all 37. One (the `secret` step) was dropped by policy, which leaves 36 events: process 3, file 25, network 8.
  - With 4 lifecycle records (start 1, configuration 2, heartbeat 39, stop 40) that makes 40 sequences, all accepted by the sink.
  - The sender sent 3 batches, each durably acknowledged, with no duplicates or loss batches, and drained everything.
  - The receiver accepted and stored 3 batches, contiguous to 40. The export holds 36 events and 4 lifecycle records, with no loss marker.
- **File operations.** All 17 emitted manifest steps were reported in order, with operation, thread, `dirfd`, flags, mode, result, path and redaction.
  - The 8 other file events of the workload are redacted, as the policy requires: five opens before the first step, and two opens and a rename after the network steps (sequences 4 to 8 and 34 to 36). Inferred: the dynamic loader's libraries, and the manifest written to a temporary file and renamed into place (`af_lab_workload.cpp`). One of the two later opens is not identified; the paths are redacted by design.
  - Nothing appears from `secret`, and `dropped_by_policy` is 1, as the manifest says.
  - `read_errors=1` is the `bad_pointer` step: an invalid path pointer, `EFAULT`, path `unavailable` (sequence 18).
- **Network.** Three sockets: IPv4 connect, established and close; IPv4 refused, connect and close; IPv6 connect, established and close. Each socket has one cookie, and there is no other network event.
- **Two exits.** Sequence 37 is the workload process (8846): the exec's process key, status 0. Sequence 38 is its parent (8785), the wrapper shell in the same allowlisted cgroup, also status 0.
  - The wrapper started before the sensor attached, so it has no exec event.
  - The pre-registered rule is stream-wide: one exec; one exit of the workload process with status 0; any other exit must be the manifest's parent.
  - The briefing's shorthand "one exec and one clean exit" stated it imprecisely. The rule was not changed.
- **`exit_without_enter=1`.** The counters show one in-scope exit whose call began before the sensor attached:
  - 26 stored entries were all matched and emitted, and the map was empty at stop.
  - It was not a workload operation: the workload process started after attachment, and every manifest step was reported.
  - Inferred: the wrapper's blocking open of the gate FIFO, the only in-scope process at attachment. The counter records no PID or call, so this is not observed.
- **Raw capture, 25 of 64, `over_limit=1`.** Each of the 8 record types gets 8 of the 64 places.
  - Nine opens were eligible, so the ninth was not captured: kernel record 18, the `thread` step, delivered as sequence 19.
  - The capture is a lab diagnostic copy and does not affect the stream.
- **Receiver session end.** `error_received=1` is `errors_received.shutting_down`, the collector's normal end of session at stop, as in run 1 (section 10.3). r1 sent no error.
- **Observation gaps, kept apart from delivery loss.**
  - Delivery loss was zero at every stage.
  - The counted visibility gaps are by design:
    - one call in progress at attachment;
    - one thread exit, not reported;
    - 37 socket transitions that cannot be attributed (inbound and out-of-scope sockets);
    - the 18 never-observed categories.
  - Zero loss counts detected losses. It does not prove complete observation.
- **Privacy.**
  - The harness scanned the sensor outputs, `loader.log` and the receiver's files for the five full markers. By design it excludes the manifests.
  - The independent checker scanned all 26 files, manifests, raw capture and `loader.log` included, for the five prefixes as text and in hexadecimal: none.
  - A supplementary scan of 40 further encodings (base64 at three alignments, UTF-16, URL encoding) found none. It was not pre-registered.
  - Not scanned:
    - the files removed by design: the PKI, the encrypted spool, the receiver's log and the synthetic directories;
    - the lab's journal and shell history.
- **Cleanup.** Afterwards a read-only check as the lab user found:
  - the checkout clean at `a5898c1`;
  - no leftover process, scope, runtime directory or listener;
  - no key, spool or receiver directory in the run directory.

  The BPF state comes from the harness, not from that check: its privileged `bpftool` counts were the same before and after the run (0 `af_` programs, 0 maps, 1 link; `detach_ok=1`), and the loader held no BPF descriptor after stop. The lab user cannot list BPF objects.
- **Timing.** The heartbeat came 1.02 s after `sensor_start` and the stop record at 1.29 s. The margin was 0.27 s, not the 0.6 s section 15.4 estimated. The estimate was optimistic; the criterion held unchanged.

### 16.4 Discrepancies

- **None in the evidence.** Every original file matches its lab digest, and the harness verdict and the independent verdict agree.
- **Two in the briefing, both mine.**
  - The shorthand of the exit criterion.
  - The heartbeat margin estimate.

  Neither changes a criterion or a result.

### 16.5 Files

- **Run directory.** `lab-runs/20261218T124646Z-file-net-delivery/`, copied unchanged and committed in `951c8e6` before any analysis.
  - `loader.log` is kept locally and in the lab (`*.log`). Its digest is in the list.
  - It is 10 lines: uid, capabilities, hook state and counters, with no path or host name.
- **Analysis.** `….independent-check.txt` and `….run-facts.txt`.
- **Contents.** As in section 14.8.
  - `delivery/collector.json` names the lab user's home path and the key file's path; the key was removed.
  - There is no key, certificate, password or e-mail address, and no address other than 127.0.0.1.

### 16.6 Owner decision (2026-12-18)

Daniel accepted live run 6 within its demonstrated scope (DEC-1D-54). The four records stay separate, and the original evidence stays unchanged:

| Record | Result |
| --- | --- |
| 1. Original harness verdict | PASS: 101 checks passed, 0 failed, 1 note (`exit_without_enter=1`); delivery checks 16 of 16, exit 0 |
| 2. Independent verification | PASS: 47 of 47 by the checker committed before the run (`ecda25b`), unchanged, with jq 1.8.1 and 1.7 |
| 3. Integrity verification | 26 of 26 files match the digest list computed in the lab |
| 4. Limitations | Below |

**Limitations.**

- **One run.** One synthetic workload, at a low event rate, on one kernel and architecture (`6.8.0-155-generic`, `aarch64`). It makes no capacity or performance claim.
- **No loss path exercised.** Every stage counted zero loss. Run 6 shows file and network events delivered end to end; it does not test their behaviour under loss.
- **Loopback delivery.** The receiver is the development test receiver on 127.0.0.1, not the Phase 2B ingestion endpoint.
- **Inferences.**
  - The call behind `exit_without_enter` is inferred, not observed.
  - So are the origins of the 8 file events outside the manifest steps; one of the later opens is not identified.
- **Raw capture.** One eligible record (the `thread` step's open) was not copied, because of the capture's per-type limit. That affects only the lab diagnostic.
- **Privacy scan.** It did not cover:
  - the files removed by design;
  - the lab journal and shell history.

  `delivery/collector.json` names the lab user's home path. It is committed locally only.
- **BPF cleanup.** The BPF state comes from the harness's own privileged counts. The read-only check could not list BPF objects.
- **Timing.** One heartbeat was stored, with a margin of 0.27 s.

**The six scenarios.** All six planned Phase 1D live scenarios have now been executed (runs 1 to 6). This is neither Phase 1D completion nor performance acceptance (DEC-1D-54, DEC-1D-58).


## 17. Pre-merge engineering at `8f12c3a`: corrected harness, scenario C1 and revalidation

**Status (2026-12-18).** Local commit `8f12c3a` (`8f12c3aaa527f84c715783fdabf925097000afa3`) on `feat/forgesensor-transport-spool`, **not pushed**. Everything in this section ran on the Mac (macOS 26.5.1, arm64, Apple clang 17.0.0, GNU bash 3.2.57, jq 1.8.1 and 1.7.1, Python 3.10.14), without privileges. Nothing ran in the lab or in CI for this commit. The evidence of the six live runs is unchanged: its SHA-256 sums were checked against the lab digest lists before and after every revalidation. Approvals: DEC-1D-26, DEC-1D-41, DEC-1D-42, DEC-1D-57, DEC-1D-59.

### 17.1 What changed

| Area | Kind | Change at `8f12c3a` |
| --- | --- | --- |
| Product libraries: `src`, `include`, `spool/src`, `spool/include`, `sender`, `transport`, `tls`, `collector/src`, `collector/include`, `linux/src`, `ebpf`, `mock` | Production | **None since `a5898c1`** (`git diff a5898c1` is empty for these paths) |
| `packages/contracts/transport/sensor-transport-v1.md` | Contract documentation | The approved documentation corrections D-1 and D-2 (`6f06486`); no protocol change |
| Development test receiver (`receiver/`) | Test tool | I-1: receiver summary version 2 lists each session's end, stream identity and batch counts (the first 1,024 sessions, then an overflow count) |
| Linux smoke loader (`linux/tools/forge_sensor_smoke.cpp`) | Lab tool | Summary 1.2: the `delivery` block's stream epoch, last sequence and losses as decimal strings (DC-SEN-038). Linux-only: not compiled on the Mac (section 17.5) |
| Mock collector (`collector/tools/`) | Test tool | Summary version 2, the same values as decimal strings |
| Lab check (`tools/lab_check_delivery.cpp`) | Test tool | Reads 1.1 numbers and 1.2 strings; a mixed or unknown form is refused |
| Spool audit (`spool/audit/`, new) | Test tool | Read-only audit written from `spool/FORMAT.md`, linked to OpenSSL only, never to the spool library or a product binary; a keyless Python cross-check |
| Lab harness (`tests/lab/`) | Test | `decimal.jq`, `delivery-sessions.jq` and `delivery_check_sessions` (the eight items of DEC-1D-26 per scenario profile), wired into both run scripts; `run-summary.txt` records receiver r1's exit status; `revalidate-preserved-run.sh` |
| Tests | Test | Crash test scenario C (C1); `delivery-lib.test.sh` D rewritten, H added, session checks in A and C; `revalidate-preserved-runs.test.sh`; receiver, lab check and spool audit unit tests |

### 17.2 Revalidation of the six preserved runs

Method: `revalidate-preserved-run.sh` on a copy of each run directory, against the run's own profile. Each result is a new file beside the run, `lab-runs/<run>.corrected-harness-revalidation.txt`, whose header names the commit, the environment, the command, the exit status and the digest checks. The same command with jq 1.7.1 gave the same exit status and identical output for all six.

| Run | Profile | Original harness result (`a5898c1`) | Corrected harness (`8f12c3a`) | Lab check | Delivery checks | Session-end checks |
| --- | --- | --- | --- | --- | --- | --- |
| 1 `20261217T194259Z-smoke-delivery` | `smoke` | PASS | **PASS** | 52 | 12 | 12 |
| 2 `20261217T200839Z-signal-delivery` | `signal` | PASS | **PASS** | 40 | 12 | 12 |
| 3 `20261217T203223Z-restart-delivery` | `restart` | PASS | **PASS** | not run (no summary of the killed run, by design) | 18 | 13 |
| 4 `20261217T214942Z-smoke-outage` | `receiver-outage` | PASS | **PASS** | 52 | 14 | 14 |
| 5 `20261218T094947Z-smoke-spoolfull` | `spool-full` | **FAIL** (delivery 17 of 19, DC-SEN-039), kept | **PASS** | 54 | 15 | 20 |
| 6 `20261218T124646Z-file-net-delivery` | `file-net` | PASS | **PASS** | 101, 1 note | 12 | 12 |

The counts are PASS lines; no run has a FAIL line. Run 5's original FAIL is its record of execution and stays as it is; its corrected results are the earlier evaluation of the health lines (section 14.3) and this one.

What the revalidation does not establish, and says so in NOTE lines:

- **Per-session attribution.** The six runs wrote receiver summaries of version 1 (counts only). Under DEC-1D-57 (plan section 3.4) the corrected criteria for them are the end-reason counts, the profiles and the reconciliation, which their evidence establishes. No run needs repeating on that ground. Run 3's killed session ended `peer_closed`, so the reset rule of DEC-1D-57 did not arise.
- **Execution-time facts.** The export, the removal of the PKI and the stores, the receivers' clean stops and the detach checks are facts of the execution. They stay those of the original `delivery-check.txt` and `run-summary.txt`.
- **Run 4's crashed receiver.** `run-summary.txt` of run 4 does not record r1's exit status. The harness's own line in the original `delivery-check.txt`, written at execution time ("... before its ACK (exit 86)"), is the record used. Later runs record it (`first_receiver_exit=`).
- **Privacy markers.** The runs' markers were never written to a file. The lab check gets a fresh marker the run never saw, so its marker lines establish nothing about the original run; the original `check.txt` holds that result.
- **The lab check's mode coverage.** In `signal` mode the lab check still omits 12 checks of the smoke mode (the workload's children, exit statuses and control workload), and in `restart` mode it does not run. Runs 2 and 3 were checked independently with `workload-detail-check.jq` at the time. This is outside DEC-1D-26's eight items and is now registered as DC-SEN-043.

### 17.3 Scenario C1

Scenario C of `native/forge-sensor/collector/tests/collector_crash_test.sh` (plan section 4). The mock collector replays the synthetic fixture three times with no receiver listening (a port bound by a holder that does not listen), with a 60 s heartbeat interval and `--hold-ms 120000`.

| Step | Result |
| --- | --- |
| Backlog B | Established by the independent audit: 6 batch records, sequences 1 to 44 (2 lifecycle records and 42 data events, 3 × 14 fixture records), one stream of epoch 1, every record unsettled, no record ID twice; two consecutive audits at least 1.1 s apart identical |
| Kill | SIGKILL, exit 137. The audit after the kill equals B; the keyless frame check counts 6 frames, status `ok` |
| Recovery | The restarted collector (an empty fixture: only its lifecycle records) takes epoch 2, drains, exits 0, nothing pending, 2 sender sessions |
| Content equivalence | Each of B's 6 batch IDs is in the receiver's log exactly once with the same payload SHA-256; every record of B equals the stored record with the same sequence, field for field (the log read by an independent Python reader that verifies each entry's checksum) |
| Ordering | All epoch-1 entries precede epoch 2's; sequences 1 to 44 contiguous; no batch out of order |
| Attribution | Every epoch-1 batch carries B's collector ID, boot ID and nonce; the receiver's first session record (summary version 2) carries epoch 1 and B's nonce and accepted 6 batches; each data event equals the fixture record it replays (with the mock source's documented time shift per repetition) |
| Acknowledgment | Durable ACKs equal the stored entries; an audit after the run shows no unsettled record |
| Duplicate prevention | No duplicate at the receiver or the sender; a third start (epoch 3, one session) sent nothing of epoch 1 or 2, the log's earlier entries are unchanged and the receiver's stream state for epochs 1 and 2 is the same |
| N1, receiver reachable | Backlog refused: "settled before the kill: acknowledged" |
| N2, record tampered after the kill | The audit exits 1, reports 1 unauthenticated frame and counts 5 of 6 records; the backlog step fails |
| N3, empty state directory | Backlog refused: "no record in the spool" |

Passed in three consecutive runs and inside the full suite. Not yet run in CI (Linux and macOS jobs run it as a portable CTest test).

**Limits (plan section 4.6).** C1 makes the crash loss window empty by design, so it does not measure DC-SEN-035. It kills a process; the page cache survives, so it says nothing about an operating-system crash, a power failure or a storage failure. It uses the mock collector and the development test receiver, not the live loader or an ingestion endpoint.

### 17.4 Checks run on the Mac

| Check | Result |
| --- | --- |
| `ctest --preset dev -j 2` (jq 1.8.1) | **836 of 836** passed |
| `delivery-lib.test.sh`, `revalidate-preserved-runs.test.sh`, `delivery-health.test.sh` with jq 1.7.1 | PASS, PASS, 174 of 174 |
| `collector_crash_test.sh`, three further repetitions | PASS each |
| clang-tidy 18 (MacOSX15 SDK), the 11 changed C++ translation units | 0 findings |
| clang-format 18 `--dry-run --Werror`, every changed C++ file | Clean |
| shellcheck, CI's invocation | Clean |
| `scripts/check-native-portability.sh` | Exit 0 |
| Prettier, the changed Markdown | Clean |
| gitleaks on the staged commit | No leaks |
| **Not run** | CI (needs a push); the Linux-only loader's compilation; sanitizers and fuzzing on this commit; any lab build or test; any privileged run |

### 17.5 Effect on the earlier build-equivalence and live evidence

- **What `8f12c3a` changes in binaries.** The loader (`forge_sensor_smoke`: its summary only), the test receiver (I-1), the mock collector, the lab check and the harness scripts. The libraries the loader links for delivery (collector, sender, spool, transport, TLS) are unchanged in source.
- **Build equivalence.** Section 9 showed the lab build at `a5898c1` byte-identical to the tested `f26a472` build. That does not extend to `8f12c3a`'s loader or receiver.
- **Live evidence.** The six runs stay valid for `a5898c1`, the commit they ran. They do not show the corrected harness live: receiver summaries of version 2, loader summary 1.2 and the session checks with per-session attribution have run only portably.
- **Recommendation: one targeted live run, Daniel's decision.** `restart --delivery` at the final merge candidate. It exercises most of the new code at once: the loader's summary 1.2 (restarted run), the receiver's session records and the attribution of the killed run's session (DEC-1D-57), with the established detach checks. Before it, a non-root lab build and test of the candidate. Both need the candidate in the lab checkout, which needs a push or Daniel's approval of another transfer.

### 17.6 Files

- `lab-runs/<run>.corrected-harness-revalidation.txt`, one per run (6 files).
- The scripts and tests named in 17.1, at `8f12c3a`.

## 18. Final engineering candidate before the targeted restart run: `77b715e` and `fc23fa2`

**Status (2026-12-18).** Local commits on `feat/forgesensor-transport-spool`, **not pushed**:

- `77b715e` (`77b715e89970e113f567d222054d2c8d37e7744a`), the candidate prepared after DEC-1D-61 to DEC-1D-71;
- `fc23fa2` (`fc23fa2a3727a17ab4ca616042dc261bac11b74c`), the fix for the defect its lab validation found (section 18.6). This is the **final engineering candidate**.

The records commits after `fc23fa2` change documentation and evidence only. Nothing privileged ran: the targeted `restart --delivery` run that DEC-1D-62 requires before the merge is prepared in section 18.8, for Daniel to execute.

### 18.1 What changed since `f1eeb68`

| Commit | Kind | Change |
| --- | --- | --- |
| `df407ff` | Test infrastructure, CI, DEVELOPMENT.md | The scenario ledger, its wrapper, the CMake function `agentforge_add_ledger_test` and a 17-scenario self-test; every scenario-based test script instrumented; CI and the macOS workflow run the script tests through the wrapper (section 18.3) |
| `395700a` | Test tool, tests, operations guide | DC-SEN-043: the lab check's `signal` mode judges the complete event set, and a new `killed` mode judges what the receiver stored of a killed run (section 18.2) |
| `310b948` | Test | Scenario C1 prints and asserts the mapping of its backlog (section 18.4) |
| `01b35d6` | Decisions | DEC-1D-61 to DEC-1D-71 |
| `77b715e` | Documentation | ADR-0023's loss-ledger wording corrected; DC-SEN-044 registered (section 18.5) |
| `fc23fa2` | Test, harness, CMake | The preserved-run revalidation test passes in a clean checkout, where the Phase 1D loader logs are absent (section 18.6) |

No production code changed:

- The sensor libraries are unchanged since `a5898c1`: `src`, `include`, `spool` (apart from the new test-only `spool/audit`), `sender`, `transport`, `tls`, `delivery`, `collector/src`, `linux/src`, `ebpf` and `mock`.
- The loader, the test receiver and the mock collector are unchanged since `8f12c3a`.

The lab builds confirm this byte for byte (section 18.6).

### 18.2 DC-SEN-043: the workload in signal and killed runs

**What the lab check judges now.**

| Mode | Judged | From |
| --- | --- | --- |
| `signal` | The complete expected set, as in `smoke`: the manifest, each true child, the exit-code child with status 7, the nested children, the workload's UID and cgroup on every event, nothing incidental, and no control-workload event. The stop, loss and health checks stay as before. At `a5898c1` this mode judged only stop, loss and health | The loader's summary, and the events, lifecycle records and health reports as the receiver stored them |
| `killed` (new: `--mode killed --killed-epoch E`) | The capability report: a successful start, both process hooks attached, exactly the documented capabilities, one allowlisted cgroup. `sensor_start` and `config_loaded` come first, and there is no `sensor_stop`. Every record is a `live_kernel` record of the killed stream (its collector, boot and epoch E). Data events and lifecycle records are numbered 1..n together. The workload checks are those of `signal`. No loss marker, zero loss in every heartbeat, and the stored events cover the emitted count of the last health report | What the receiver stored of epoch E, with the killed run's capability report and last health report |

**Not judged after SIGKILL.** Only a summary or a `sensor_stop` record could show these, so nothing is inferred about them; the lab check names them in a NOTE line:

- the final kernel, userspace and pipeline reconciliation;
- records emitted after the last health report and lost at the kill (DC-SEN-035);
- `undelivered_at_stop`;
- the loader's BPF descriptors at the stop;
- the stop reason.

As before, the harness checks the exit status 137 and the kernel side of the detach (its `bpftool` counts).

**Regression tests.**

- *Unit tests* (`tests/unit/lab_check_test.cpp`): `LabCheckSignal` (3 tests) and `LabCheckKilled` (7 tests). In both modes, each of the five defects fails its own line: a workload event that is missing, incorrect, duplicated, misattributed or unexpected. They also cover:
  - a control-workload event;
  - an incomplete manifest;
  - a gap or a repeat in the numbering;
  - a terminal record or a record of another stream;
  - loss, or unstored emissions, up to the last health report;
  - the capability report and the epoch;
  - no stored record, or no manifest.
- *Preserved evidence* (`revalidate-preserved-runs.test.sh`, scenario `workload-defects`): 10 mutated copies, the five defects applied to runs 2 and 3, each failing its own line.

**Revalidation of runs 2 and 3** (DEC-1D-63). It was read only, through copies, with the digests checked before and after. The results are new files beside the runs, `lab-runs/<run>.dc-sen-043-revalidation.txt`. The originals, their verdicts and the earlier `.corrected-harness-revalidation.txt` files are unchanged.

| Run | Lab check at `8f12c3a` | Lab check at `77b715e` | PASS lines in all | FAIL lines |
| --- | --- | --- | --- | --- |
| 2 `signal --delivery` | 40 passed (partial `signal` mode) | **53 passed, 0 failed** (complete set) | 77 | 0 |
| 3 `restart --delivery` | Not run (the killed run has no summary) | **39 passed, 0 failed, 1 note** (`killed` mode) | 70 | 0 |

- **Mac:** macOS 26.5.1, bash 3.2.57, jq 1.8.1. Repeated with jq 1.7.1, the output was identical.
- **Linux:** the same harness on the lab's own copies of the six runs (bash 5.2.21, jq 1.7) gave the same PASS counts (section 18.6).
- **`fc23fa2`:** it changes the harness only where a loader log is absent. Both records were made with the logs present, so they also hold for `fc23fa2`.

**Remaining limits.**

- **Earlier record.** The independent `workload-detail-check.jq` results, made at the time, stay the record of runs 2 and 3. The new verdicts agree with them, on the same files.
- **A loss at the kill.** A record lost after the last health report leaves no trace in what the receiver stored. The killed mode fails a run whose stored events fall short of what health reported. It cannot show that nothing was lost after that report (DC-SEN-035).
- **Privacy markers.** The marker lines use a fresh marker. The runs' own markers stand as recorded in `check.txt`.
- **Restarted run.** It observes no workload, so its events are not judged against a manifest.
- **Phase 1B `sigkill` mode.** It has no delivery and is unchanged.
- **No live use yet.** The new modes have run only on preserved evidence and synthetic tests. The targeted run (section 18.8) is the killed mode's first live use.

### 18.3 Test execution integrity (DEC-1D-64)

**The incident.** CTest reported PASS for `delivery-lib.test.sh` while its scenarios D to H had silently not run. An unterminated here-document swallowed the rest of the script, which still exited 0. A final PASS line therefore proves nothing about which scenarios ran.

**Design.**

- **`scripts/testing/scenario-ledger.sh`.**
  - A script declares its scenarios (`ledger_init NAME SCENARIO...`) and marks each with `ledger_begin` and `ledger_end`; `ledger_failed` records a failure.
  - At exit, the ledger requires that every declared scenario began once, in order, and ended. No undeclared or nested scenario is allowed, and no failure may be recorded. The EXIT trap must still be the ledger's.
  - It then prints `SCENARIO LEDGER OK (NAME): n of n scenarios ran once, in order, to their end and passed: LIST`. Otherwise it prints a `SCENARIO LEDGER FAIL` line for each violation and exits 1.
- **`scripts/testing/run-with-ledger.sh 'LIST' -- COMMAND`.** It requires all of the following:
  - exit status 0;
  - the OK line, as the last non-empty line, naming exactly LIST;
  - no `SCENARIO LEDGER FAIL` line;
  - no shell warning about an unterminated here-document.

  LIST comes from the call site (CMake, CI), never from the script.
- **`cmake/AgentForgeLedgerTest.cmake`.** It registers a script as a CTest test through the wrapper. The test's `FAIL_REGULAR_EXPRESSION` matches the ledger's and the wrapper's failure lines and the here-document warning.
- **Shell versions.** bash 3.2 (macOS `/bin/bash`) prints no here-document warning; bash 5.2 (the lab, CI) does. The ledger catches the early end in both, through the scenario that never ended.

**Scripts under the ledger.**

| Script | Scenarios | Run by |
| --- | --- | --- |
| `collector/tests/collector_crash_test.sh` | 7: A, B, C1-backlog, C1-N2, C1-N3, C1-recovery, C1-N1 | CTest |
| `tests/lab/delivery-lib.test.sh` | 8: A to H | CTest |
| `tests/lab/revalidate-preserved-runs.test.sh` | 7: originals-before, positive, negative, workload-defects, wrong-profile, local-only (`fc23fa2`), originals-after | CTest |
| `scripts/testing/scenario-ledger.test.sh` | 17 | CTest; macOS workflow under `/bin/bash` 3.2 |
| `tests/lab/delivery-health.test.sh` | 4: A to D | CI script tests |
| `tests/lab/capacity-lib.test.sh` | 9 | CI script tests |
| `scripts/tests/verify-ebpf-env.test.sh` | 10 | CI script tests; macOS workflow |
| `scripts/tests/probe-ebpf-features.test.sh` | 2 | CI script tests |

**Negative regression tests.** The self-test's 17 scenarios:

- *Baseline and here-documents:* a script without the ledger shows the original failure (an unterminated here-document, exit 0, a PASS line); a correct script; the same here-document under the ledger, which fails.
- *Scenario violations:* a skipped scenario; a duplicated one; an early exit inside a scenario; an early exit between scenarios; an undeclared scenario; scenarios out of order; nested scenarios.
- *Failures and exit status:* failed checks; a failure outside any scenario; a non-zero exit status; a replaced EXIT trap.
- *Declaration and wrapper:* declaration errors; the wrapper's own refusals.
- *Repository lint:* every script that sources the ledger calls `ledger_init` and sets no EXIT trap of its own.

The incident was reproduced on a copy of `delivery-lib.test.sh`, with an unterminated here-document in scenario D. Before the ledger, that copy exited 0. With it, the copy exits 1 with "scenario D began but never ended" and "never began" for E to H, and the wrapper fails.

**Other runners reviewed for the same failure class.**

- **GoogleTest through `gtest_discover_tests`** (`PRE_TEST`):
  - each test case is a CTest test of its own;
  - a skipped case is reported as skipped, not passed: CMake sets `SKIP_REGULAR_EXPRESSION "\[  SKIPPED \]"`, on the Mac (4.0.3) and in the lab (3.28.3, checked in its `GoogleTestAddTests.cmake`).
- **Fuzz corpus replay:** fails on an empty corpus directory.
- **The spool audit's Python cross-check:** linear, with no scenario structure. Any failed assertion exits non-zero.
- **A new class, found by the lab (section 18.6):** a test that passes only because of files Git ignores. Three tests read `docs/evidence`: `delivery-health.test.sh`, the capacity library test and the revalidation test. The first two passed in the lab's clean checkout; the third is fixed in `fc23fa2`.

**Limits.**

- The ledger trusts where the script places `ledger_begin` and `ledger_end` and how it reports a failed check. A check that fails without reporting it is not caught.
- A ledger call in a subshell does not reach the parent's ledger.
- The number of GoogleTest cases is not pinned. A deleted `TEST` lowers the CTest total without failing; the totals are recorded per commit in this file.
- A scenario list edited together with its script can drift together.

### 18.4 Scenario C1: the backlog and its mapping (DEC-1D-65)

**Terms.**

| Term | In C1 |
| --- | --- |
| Spool record | One encrypted, framed record in a spool segment. All six are of kind `batch` |
| Batch | One transport batch sealed by the collector: an ID, a count and one contiguous sequence range of one stream, at most `batch_max_events` = 8 records |
| Data event | A `process_exec` or `process_exit` record replayed from the 14-record synthetic fixture |
| Lifecycle record | Here `sensor_start` and `config_loaded`. No heartbeat (60 s interval), no loss marker, no `sensor_stop` (the collector is killed) |
| Sequence range | First to last sequence of a batch; data events and lifecycle records are numbered together |

**Mapping**, as printed by the test (`C1 map:` lines; batch IDs and digests change from run to run, the structure does not):

| Spool record = batch | Sequences | Records | Data events | Lifecycle records |
| --- | --- | --- | --- | --- |
| 1 | 1 to 8 | 8 | 6 | `sensor_start`, `config_loaded` |
| 2 | 9 to 16 | 8 | 8 | none |
| 3 | 17 to 24 | 8 | 8 | none |
| 4 | 25 to 32 | 8 | 8 | none |
| 5 | 33 to 40 | 8 | 8 | none |
| 6 | 41 to 44 | 4 | 4 | none |
| **Total** | **1 to 44** | **44** | **42 = 14 × 3** (`--repeat 3`) | **2** |

The receiver's log ends with 8 entries: these 6, of epoch 1, and 2 of the restarted run, epoch 2, which holds only its lifecycle records. The test asserts every row: each batch contiguous inside, its count equal to its records, no loss marker, data plus lifecycle equal to 44, and data equal to three times the fixture.

**How each property was verified, and independently of what.**

| Property | Method |
| --- | --- |
| The backlog before the kill | The test-only spool audit (`spool/audit/`) is written from `spool/FORMAT.md` and linked to OpenSSL only, never to the spool library. It reads the state directory with the spool key and lists each record's kind, stream, sequence range, settlement state and payload SHA-256. Two consecutive audits at least 1.1 s apart must agree. A keyless Python frame check counts the frames. The audit after the kill must equal the backlog |
| Payload digests | The audit's payload SHA-256, from the decrypted spool record, equals the payload SHA-256 of the receiver-log entry with the same batch ID. The test's own Python reader of the log computes that digest independently of the receiver's code and verifies each entry's checksum. Then every record of each batch is compared, field by field, with the stored record of the same sequence |
| Stream identity | Every epoch-1 entry carries the backlog's collector ID, boot ID and stream nonce. The receiver's first session record (summary version 2) has epoch 1, that nonce and 6 accepted batches. The restarted run's nonce differs |
| Ordering | In the log, all epoch-1 entries come before epoch 2's. Epoch 1 is contiguous from 1 to 44 in log order, with no batch out of order |
| Acknowledgment coverage | The restarted collector reports durable ACKs equal to the log's entries (8). An audit after the restart shows no unsettled record. The receiver's stream state for epochs 1 and 2 has no open range. A third start sends nothing of epochs 1 or 2 and leaves the log's first 8 entries unchanged. The audit reads "settled" from the spool's commit state, which is checksummed and key-bound, not authenticated (DC-SEN-044) |
| Attribution to the fixture | Each data event equals the fixture record it replays, with the mock source's documented time shift per repetition |

**What C1 is not.**

- **Not DC-SEN-035.** Two agreeing audits establish that everything was spooled before the kill, so the crash loss window is empty by design. C1 does not measure what is lost while records are still in memory at a kill.
- **Not operating-system or power-loss recovery.** C1 kills a process; the kernel and the page cache survive. It shows nothing about an operating-system crash, a power failure or a storage fault. DEC-1D-61 keeps run 4's scope the same way.
- **Not the live path.** It uses the mock collector and the development test receiver.

### 18.5 Loss-ledger wording (DEC-1D-66)

Documentation only, in `77b715e`:

- ADR-0023, "Addendum: loss ledger integrity (2026-12-18, documentation only)", with a dated correction of decision 9's row;
- threat model 1.3 (D-04 and section 10F.3);
- the CHANGELOG line;
- a follow-up paragraph in the loss-accounting review;
- DC-SEN-044 in the register.

The ledger and the commit state are checksummed with an unkeyed, labelled SHA-256 and bound to the spool's key ID. That detects accidental damage and a file from another key. It does not resist deliberate change by anyone who can write the state directory. No code, format, protocol or evidence changed.

### 18.6 Non-root lab validation (DEC-1D-62)

Ubuntu 24.04.5, `aarch64`, kernel `6.8.0-155-generic`, GCC 13.3.0, Clang 18.1.3, CMake 3.28.3, Ninja 1.11.1, bash 5.2.21, jq 1.7, Python 3.12.3. Everything ran as the lab user, with one build job and the documented vcpkg environment (`VCPKG_FORCE_SYSTEM_BINARIES=1`, `VCPKG_MAX_CONCURRENCY=1`, `VCPKG_DISABLE_METRICS=1`). There was no sudo, BPF loading, package installation, kernel change, network access or change to the VM's power state.

**Before the checkout changed** (read-only):

| Item | Result |
| --- | --- |
| Lab checkout | Clean, at `a5898c1` |
| Build digests | The 34 executables, BPF objects and skeletons of `build/linux-integration` are identical to the committed `build-equivalence-a5898c1/linux-integration-a5898c1.sha256` |
| Memory and disk | 1,953 MiB in total, 1,695 MiB available; 13 GB free |
| Running processes | No product process |
| Existing evidence | `~/agentforge-lab-runs`, `~/agentforge-lab-builds` and `~/agentforge-lab-tests`: 18,183 files listed in a manifest, sha256 `4e7900d38027da13559a3d2746157c5a06efedb099b9d32824fd91aed44c7d2f` |
| Rollback path | `a5898c1` stays in the lab repository (branch `lab/phase-1d-a5898c1`). A copy of its 34 built artifacts, `~/agentforge-lab-builds/rollback-a5898c1-linux-integration/` (611 MB), matches the committed digests |

**Transfer.** No external publication. Each candidate went to the lab's own bare repository over SSH, as `lab/phase-1d-77b715e` and `lab/phase-1d-fc23fa2`, and was then fetched and checked out detached. After each checkout, `HEAD` was the exact SHA and `git status --porcelain` was empty.

**Pass 1, `77b715e`** (`checks-77b715e/`, 15:16 to 15:49 UTC):

| Step | Result |
| --- | --- |
| `linux-integration`: configure and build (GCC 13, warnings as errors) | PASS |
| Build digests against `a5898c1` | 26 identical, 8 differ, 3 new (details below) |
| `ctest --test-dir build/linux-integration` | **FAIL**: 868 of 869. The failure is `forge_sensor_lab_revalidate_preserved_runs_test` (below) |
| The four CI script tests through the wrapper, with bash 5.2 | PASS: 10, 2, 9 and 4 declared scenarios ran. `verify-ebpf-env`: 180 passed, 1 skipped (its shellcheck item: shellcheck is not installed in the lab; the Mac and CI run it). `capacity-lib`: 81 passed. `delivery-health`: 174 passed |
| `bash -n` on the four harness scripts | PASS |
| The harness on the lab's own copies of the six runs, loader logs present | PASS for all six: 76, 77, 70, 80, 89 and 125 PASS lines, no FAIL line, the same counts as on the Mac |
| ASan and UBSan (Clang 18) | Built. 868 of 869, the same single failure; no sanitizer report |
| TSan (Clang 18) | Built. 856 of 857, the same single failure; no ThreadSanitizer report |
| Fuzz preset | Built; corpus replay 858 of 859, the same single failure; no report. **No campaign**: no fuzzed parser changed since `a5898c1` |
| The evidence manifest, after the pass | All 18,183 files unchanged |
| The checkout, after the pass | Unchanged |

**Build digests.**

- *Identical to `a5898c1`:*
  - the four BPF objects and the three skeletons;
  - the sender, spool, transport, TLS, delivery, Linux and eBPF test executables;
  - the fuzz replayers and corpus generators;
  - `af_lab_workload`, `forge-dev-pki` and `forge-sensor-receiver-export`.
- *Different, each because its source or a library it links changed:*
  - the loader `forge_sensor_smoke` (summary 1.2);
  - `forge-sensor-test-receiver` and the receiver tests (I-1);
  - the loopback and collector tests, which link the receiver library;
  - the mock collector;
  - `forge_sensor_lab_check` and the unit tests.
- *New:* the spool audit, its fixture and its tests.

**The defect pass 1 found.**

- The lab's checkout is a clean clone. The Phase 1D loader logs (`loader.log`, and run 3's `loader-2.log`) are not in it, because `.gitignore` excludes `*.log`. Their practice is recorded in the retention inventory and in DEC-1D-49: kept locally and in the lab, with only their digests committed.
- `revalidate-preserved-runs.test.sh`, added in `8f12c3a`, required every file of each `SHA256SUMS.lab-originals`, and the harness passed both logs to the lab check's `--scan`. On the Mac the ignored files are present, so the test passed there.
- CI would have failed it in the same way. No CI had run since `a5898c1`, because nothing was pushed.

**The fix, `fc23fa2`.** The evidence, the originals, the log practice and the acceptance criteria are unchanged.

- The integrity check tolerates only the absence of a top-level loader log, counts it and reports the count. Any other absent file, any mismatch and any line of another form still fail.
- The harness scans a loader log when it is present, and names it in a NOTE line when it is absent.
- A new ledger scenario, `local-only`, checks both sides:
  - a copy without its logs verifies, with 2 counted, and revalidates with both NOTE lines;
  - a missing `summary-2.json`, an altered `loader.log` and a malformed line each fail.

The fix was checked on the Mac with `/bin/bash` 3.2, against the working tree (logs present, 0 of 7 absent) and against a `git archive` export of the committed evidence (7 of 7 absent). Both pass with the same per-run PASS counts. The Mac's CTest at `fc23fa2` passed 847 of 847.

**Pass 2, `fc23fa2`** (`checks-fc23fa2/`, 15:50 to 16:13 UTC):

| Step | Result |
| --- | --- |
| `linux-integration` incremental build | PASS; nothing recompiled (2 s) |
| Build digests against `77b715e` | **All 37 identical** |
| `ctest --test-dir build/linux-integration` | **PASS: 869 of 869** |
| ASan and UBSan: rebuild, then the changed test | **PASS** (pass 2b). The first attempt in pass 2 was stopped by the session. Its automatic CMake re-run had no `CC`/`CXX`, so vcpkg detected `/usr/bin/c++` and began rebuilding gtest, nlohmann-json and OpenSSL with it: a setup error of the session's script, recorded in `status.txt`. Pass 2b configured the directory as pass 1 did (`CC=clang-18 CXX=clang++-18`); vcpkg found `clang++-18` and restored the six packages from its binary cache in 3.1 s. Then it rebuilt `forge_sensor_lab_check` (10 steps), and the changed test passed, with no sanitizer report |
| TSan: rebuild, then the changed test | **PASS** (pass 2b). Configured as in pass 1: `clang++-18`, no package rebuilt, nothing to compile. The changed test passed, with no sanitizer report |
| The evidence manifest, after the pass | All 18,183 files unchanged |
| The checkout, after the pass | Unchanged, clean at `fc23fa2` |

Not rerun at `fc23fa2`, because no compiled source changed and its binaries are byte-identical to `77b715e`'s:

- the four CI script tests;
- the revalidation of the lab's own copies;
- the full ASan, TSan and fuzz suites.

### 18.7 Change-impact assessment

| Component | Changed since `a5898c1` | Earlier evidence that still applies | What revalidates it |
| --- | --- | --- | --- |
| eBPF programs and skeletons | No; byte-identical | The kernel-side behaviour of the six live runs: attach, events, ring buffer, detach | Nothing more needed |
| Sensor libraries: spool, sender, transport, TLS, delivery, collector composition | No source change; their test executables are byte-identical | The delivery, spool and acknowledgment behaviour of runs 1 to 6 | Nothing more needed |
| Loader `forge_sensor_smoke` | Its summary only: 1.2, with decimal strings (DC-SEN-038); the binary differs | Everything except the summary's representation; the same libraries | **The targeted run**: the killed and the restarted loader |
| Test receiver | I-1 session records (summary version 2); the binary differs | Storage, acknowledgments and the export; the same storage code | Portable tests, C1, and **the targeted run** (the killed session's attribution, DEC-1D-57) |
| Lab check | The `signal` complete set and the `killed` mode | Its other modes; the six runs' original verdicts | Revalidation of runs 2 and 3; **the targeted run** is the killed mode's first live use |
| Harness scripts | Session checks, decimal strings, ledger, revalidation | The six runs' original verdicts, kept | Revalidation of the six runs. The targeted run is the only live use of the corrected harness; the other five profiles stay validated only on preserved evidence |
| Spool audit, mock collector, ledger, tests | Test-only | Not applicable | Portable tests and the lab's non-root tests |

**Conclusion.** One live run is needed, and DEC-1D-62 requires it before the merge: `restart --delivery` at `fc23fa2`. It exercises:

- the changed loader, in both processes;
- the changed receiver, with session attribution of a killed session;
- the lab check's `killed` mode;
- the corrected harness's restart profile.

It does not re-run the other five scenarios live with the corrected harness. Their preserved evidence passes it, and no decision requires them again.

### 18.8 The targeted `restart --delivery` run

**State before the run.**

- The lab checkout is clean at `fc23fa2`.
- `build/linux-integration` was built from it by pass 2. Its 37 artifacts are listed in `~/agentforge-lab-builds/latest-fc23fa2/linux-integration-fc23fa2.sha256` and in `checks-fc23fa2/`.
- The VM is running. No product process is running.

**The command.** Daniel runs it from the Mac's terminal and types the sudo password when the harness asks. It refuses to start unless the checkout is exactly `fc23fa2`, clean, and every built artifact matches pass 2's digests:

```bash
ssh -t agentforge-lab 'set -e; cd ~/src/AgentForge; test "$(git rev-parse HEAD)" = fc23fa2a3727a17ab4ca616042dc261bac11b74c; test -z "$(git status --porcelain)"; (cd build/linux-integration && sha256sum -c --quiet ~/agentforge-lab-builds/latest-fc23fa2/linux-integration-fc23fa2.sha256); bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode restart --delivery'
```

**What runs.**

1. The harness makes a private run directory and a development PKI, starts the test receiver on 127.0.0.1 and runs the loader with CAP_BPF and CAP_PERFMON only, as the lab user, under `sudo -- setpriv`.
2. The workload runs, and the loader is killed with SIGKILL.
3. A second loader run on the same spool, stopped by SIGINT after 3 s, delivers the rest.
4. The receiver's log is exported, the PKI and the stores are removed, and the checks run.

Only the loader is privileged. The read-only `bpftool` listings before and after need the same password.

**Pass criteria.** They are written before the run and follow `linux-validation.md` section 11.9, the restart row:

- **The killed run.**
  - Exit status 137.
  - Its stream is contiguous from 1, holds workload events and has no `sensor_stop` (`delivery-check-crashed.jq`).
  - The lab check's killed mode prints `LAB CHECK PASSED (… 0 failed, … mode killed)`.
- **The restarted run.** Exit 0, drained, the next stream epoch, whole and reconciled.
- **Loader summary 1.2.** The stream epoch, the last sequence and the spool and transport losses are decimal strings.
- **Receiver summary version 2.** One session record per collector run, attributed to its epoch and nonce. A reset (`connection_failed`) is accepted only for the killed run's session, with the kill established (DEC-1D-57).
- **`delivery-check.txt`.** Every line PASS, including the session-end checks of the restart profile (DEC-1D-26).
- **No marker** in any output.
- **Clean detach** after both runs: no AgentForge program, map or link left.

**After the run.** Claude's verification is read-only, as for runs 1 to 6. The run directory is copied with its lab digest list. The independent checkers `session-end-check-restart.jq` and `workload-detail-check.jq`, written for run 3, are applied. The results are recorded without changing the run's own verdict. If the run fails, it is preserved with its verdict, and a repeat is Daniel's decision, as for run 5.

**What it will not show:**

- the size of the crash loss window (DC-SEN-035);
- x86-64;
- capacity or load;
- an operating-system crash, a power failure or a storage fault;
- a restored state directory;
- the other five profiles live with the corrected harness.

### 18.9 Files

- `lab-runs/checks-77b715e/` and `lab-runs/checks-fc23fa2/`. Tracked in each:
  - `status.txt`;
  - `env.txt`, a sanitized derivative: the lab user's home directory replaced by `~`, as recorded in `DERIVATION.txt`;
  - the build digest list;
  - `SHA256SUMS` for the files here and `SHA256SUMS.lab-originals` for the lab originals;
  - for `77b715e`, the six revalidation outputs of the lab's copies.

  The build and test logs are kept locally and in the lab, not in Git (`*.log`). Their digests are in both lists. The original `env.txt` is kept locally as `env.original.log`.
- `lab-runs/<run>.dc-sen-043-revalidation.txt` for runs 2 and 3.
- The scripts and tests named in 18.1, at `fc23fa2`.

## 19. Targeted live run at `fc23fa2`: `restart --delivery` (2026-12-19)

| Field | Value |
| --- | --- |
| Run | `20261219T084358Z-restart-delivery`, in `~/agentforge-lab-runs/` on `agentforge-lab` |
| Executed by | Daniel, from the Mac's terminal with the commit-pinned command of section 18.8; he entered the sudo password. Claude ran no privileged command |
| Harness verdict | PASS. Lab check, killed mode: 39 passed, 0 failed, 1 note. Delivery checks: 39 PASS, 0 FAIL |
| Verification | Claude, read-only, on 2026-12-19, against the pre-registered criteria of section 18.8 |
| Owner decision | Accepted within its demonstrated scope (DEC-1D-72) |

### 19.1 Identity of the candidate and the build

- **Commit.** `run-summary.txt` records `commit=fc23fa2a3727a17ab4ca616042dc261bac11b74c` and `uncommitted_paths=0`. The command's own pre-checks refused to start otherwise. After the run the lab checkout is still clean at `fc23fa2`.
- **Build.** Re-checked read-only after the run: all 37 artifacts of `build/linux-integration` match pass 2's list (`checks-fc23fa2/linux-integration-fc23fa2.sha256`).
- **Binary in the records.** All 14 lifecycle and health records that carry a binary digest name `sha256:e780cc9b241f7a4e9ca215b96fb03ec1e850d700a554336f636a1924c637c25c`. This is the `forge_sensor_smoke` artifact in that list.
- **Environment.** `aarch64`, kernel `6.8.0-155-generic`, host `agentforge-lab`.

### 19.2 Integrity of the preserved evidence

- The 27 files of the run directory were digested in the lab, with the output sent over SSH, so nothing was written in the lab: `lab-runs/20261219T084358Z-restart-delivery.SHA256SUMS.lab-originals`.
- They were copied with `tar` over SSH. The copy matches 27 of 27.
- `loader.log` and `loader-2.log` are among the 27. They are kept locally and in the lab, not in Git (`*.log`, DEC-1D-49). Their digests are in the list.
- The lab originals were not changed.

### 19.3 The criteria of section 18.8

| Criterion | Result | Source |
| --- | --- | --- |
| Killed run: exit status 137 | PASS: `loader_exit=137 expected=137` | `run-summary.txt` |
| Killed run: stream contiguous from 1, workload events, no `sensor_stop` | PASS. Epoch 1 holds sequences 1 to 20: `sensor_start` 1, `config_loaded` 2, 17 workload events 3 to 19, a `heartbeat` 20. No `sensor_stop` | `delivery-check.txt`, `lifecycle.ndjson`, `events.ndjson` |
| Lab check, killed mode | PASS: `LAB CHECK PASSED (39 passed, 0 failed, 1 notes, mode killed)`. The note lists what a killed run cannot show | `check.txt` |
| Restarted run: exit 0, drained, next epoch, whole and reconciled | PASS. Exit 0, `stop_reason` SIGINT, `final_state` stopped, no degraded reason, `drained` true. Epoch 2 holds sequences 1 to 6: `sensor_start`, `config_loaded`, three heartbeats, `sensor_stop`. Kernel, pipeline and sequence reconciliation `ok`; `undelivered_at_stop` 0 | `summary-2.json`, `loader-2.log`, `lifecycle.ndjson` |
| Loader summary 1.2: decimal strings | PASS. `schema_version` "1.2". `stream_epoch` "2", `last_sequence` "6", `spool_loss` "0" and `transport_loss` "0" are strings, as are the kernel, source and pipeline counters | `summary-2.json` |
| Receiver summary version 2: one session record per collector run, with its epoch and nonce | PASS. Two records: session 1, epoch 1, nonce `e1cd4358…`, 2 batches, ended `peer_closed`; session 2, epoch 2, nonce `e7cbc81f…`, 5 batches, ended `error_received` (`shutting_down`). They agree with the counters: 2 started, 2 established, 1 `peer_closed`, 1 `error_received` | `delivery/r1-summary.json` |
| Reset accepted only for the killed session | Not exercised. There was no reset: the killed run's session ended `peer_closed` | `delivery/r1-summary.json` |
| `delivery-check.txt`: every line PASS, including the restart profile's session-end checks | PASS: 39 PASS, 0 FAIL, items (1) to (8) included | `delivery-check.txt` |
| No marker in any output | PASS at execution time (harness). On the copy, a scan of all 27 files, loader logs included, finds no privacy-marker string | `check.txt`; Claude's scan |
| Clean detach after both runs | PASS. AgentForge programs and maps: 0 before, 0 after the kill, 0 after the restart. The one link (all links) is present before and after and is not AgentForge's | `run-summary.txt` |

### 19.4 Independent checks

- `session-end-check-restart.jq`, written for run 3 before that run: 11 of 11 PASS (`lab-runs/20261219T084358Z-restart-delivery.session-end-check.txt`).
- `workload-detail-check.jq`, written for runs 2 and 3: 8 of 8 PASS (`lab-runs/20261219T084358Z-restart-delivery.workload-detail-check.txt`):
  - the 5 true children, the exit-7 child, the exit-3 nested shell and its grandchild, the workload's exit 0;
  - uid 1000 and the workload's cgroup `32386` on every event;
  - 17 events (8 exec, 9 exit) and nothing else.

### 19.5 Stream identity, acknowledgments and errors

- **Two streams, one boot and one collector.** Boot `b7e57b20-…` and collector `lab-forge-sensor` for both. Epoch 1 has nonce `e1cd43581ddc72b1a7be03541fb61329` and epoch 2 has nonce `e7cbc81f28cacae187803e40f290df13`; they differ. The receiver's stream state (version 2) holds them contiguous to 20 and to 6, with no open ranges.
- **Acknowledgments.**
  - The restarted sender: 1 connection, 5 batches, 5 durable acknowledgments, 0 non-durable, 0 pending, 0 quarantined, 0 settle failures.
  - The killed run's own counters do not exist: SIGKILL leaves no summary. The receiver stored its 2 batches, covering 1 to 20.
- **No live backlog replay in this run.** At the killed run's last health report (sequence 19) its spool held 0 records. At the restart the spool was empty, and the restarted sender sent only epoch 2's batches. Everything the killed run had spooled had been delivered and settled before the kill. Replay of a persisted backlog is shown by scenario C1 (section 18.4), with the mock collector, not by a live run.
- **Errors.** Received: one `shutting_down`, the restarted collector's orderly stop. Sent: none. No rejected batch, storage failure, accept failure, HELLO timeout, epoch reuse or heartbeat timeout. The receiver's standard error is empty.

### 19.6 Observation: the sender's counters in summary 1.2

- The 15 counters of `delivery.sender` stay JSON numbers. The code chose this, with a comment: "the sender's counters are counts within the safe integer range and stay JSON numbers". The mock collector has the same comment. The types are `std::uint64_t`.
- Section 18.8's criterion names the stream epoch, the last sequence and the losses, and all four are strings. The sender counters are not in the criterion.
- `docs/api/conventions.md` asks for a decimal string for "any value that can exceed 2^53 - 1". Whether a run-scoped count of batches or connections falls under that wording is an interpretation. It is recorded under DC-SEN-038 for Daniel; nothing is changed.

### 19.7 What this run shows, and what it does not

It shows, live at `fc23fa2`:
- the corrected harness, including the restart profile's session-end checks;
- the lab check's killed mode (DC-SEN-043);
- loader summary 1.2 (DC-SEN-038);
- the receiver's per-session records (I-1);
- a kill and restart with two attributed streams, detached cleanly.

It does not show:
- live replay of a persisted backlog;
- the crash loss window: whether any record after sequence 20 was lost at the kill is unknown (DC-SEN-035);
- the reset rule;
- x86-64;
- capacity or load;
- an operating-system crash, a power failure or a storage fault;
- a restored state directory;
- the other five profiles live with the corrected harness.

### 19.8 Files

- `lab-runs/20261219T084358Z-restart-delivery/`: in this public copy, the harness verdicts `check.txt`, `delivery-check.txt` and `run-summary.txt`. The raw records and the two loader logs are private (DEC-1D-79).
- `lab-runs/20261219T084358Z-restart-delivery.SHA256SUMS.lab-originals`: the lab digests of the originals. The private manifest has 27 lines; this public copy has 26, the line of `delivery/collector.json` being withheld (DEC-1D-79).
- `lab-runs/20261219T084358Z-restart-delivery.session-end-check.txt` and `.workload-detail-check.txt`: the independent checks.
- `delivery/collector.json` names the lab user's home path, like the six earlier runs. Under D1 (DEC-1D-74) it is not proposed for publication.

## 20. The clean publication candidate `publish/phase-1d` (2026-12-19)

**Status:** built locally from `a5898c1` under DEC-1D-78 to DEC-1D-80 and **not pushed** when this section was written; published as `3b531c8` on 2026-12-20 (section 21). Source-equivalent to `fc23fa2` outside the test gating. Mac checks PASS in both modes. In the lab, the comparison with `fc23fa2`'s recorded build FAILED for an environmental reason, found and analysed below. Under one toolchain the candidate builds byte-identically to `fc23fa2`. The lab tests of the candidate at `5706e65` PASS in both modes, in a separate clone and build directory, with the recorded build untouched (section 20.8). CI: NOT RUN when this section was written; run 50598207631 on `3b531c8`, 12 of 13 (section 21).

### 20.1 The candidate

- **Head:** `da0c3bdfe2e54466c80b57c9d8980c276837f928` (P8) for the code. The records commit P9 changes only documentation and evidence.
- **Commits:** see the [publication strategy](../../planning/phase-1d-publication-strategy.md), section 16.2. P1 to P6 replay the code, test and build files of private commits `991cc67` to `fc23fa2`. P7 is the test gating, P8 the public evidence under option A, and P9 the records. Every commit uses the no-reply address (DEC-1D-82).
- **What was withheld, and how the public copy is marked:** the scope notice at the top of this file and strategy section 16.3.

### 20.2 Source equivalence with `fc23fa2` (Mac)

- `git diff --stat fc23fa2 da0c3bd -- . ':!docs' ':!*.md'` lists 12 files, 1 324 insertions and 140 deletions, all of them P7:

  | Kind | Files |
  | --- | --- |
  | CI workflows: JUnit reports and the skip-set check | `.github/workflows/ci.yml`, `.github/workflows/native-macos.yml` |
  | CTest registration: the `skip` scenario, the checker's self-test, the four private and public tests | `CMakeLists.txt`, `cmake/AgentForgeLedgerTest.cmake` (`MAY_SKIP`), `native/forge-sensor/collector/CMakeLists.txt` |
  | Test scripts | `native/forge-sensor/tests/lab/delivery-health.test.sh`, `revalidate-preserved-runs.test.sh`, `scripts/testing/run-with-ledger.sh`, `scenario-ledger.test.sh` |
  | New test tools | `native/forge-sensor/tests/lab/synthetic-run.py`, `scripts/testing/check-ctest-skips.py`, `check-ctest-skips.test.sh` |

- `git diff --stat fc23fa2 4a7137c -- . ':!docs' ':!*.md'` is empty: after P6 the code equals `fc23fa2`'s.
- **Tree IDs equal** between `fc23fa2` and `da0c3bd` for:
  - `native/forge-sensor/src`, `include`, `ebpf`, `collector/src` and `tests/unit`;
  - `scripts/verify-ebpf-env.sh`, `CMakePresets.json` and `vcpkg.json`.

  Where a tree differs outside P7, only Markdown differs: the READMEs of `receiver/` and `spool/audit/`, and `packages/contracts/transport/sensor-transport-v1.md`. P9 restores them from the private branch unchanged.
- **No C++ source, header, eBPF program, preset or dependency manifest changed.**

### 20.3 Lab build equivalence (`agentforge-lab`, non-root, one job)

Records: `lab-runs/checks-da0c3bd/` (`COMMANDS.txt` gives every step).

| Step | Result |
| --- | --- |
| The private store in the lab: a copy of the Mac's, digest-checked; every run against its private lab-originals | PASS: 7 runs, 9 loader logs |
| In-place build of the candidate in `build/linux-integration`, 165 of 165 steps, compared with the 37 digests of `fc23fa2`'s build of 2026-12-18 | FAIL: 30 executables differ, the 7 eBPF artifacts equal. The script stopped before any test |
| The cause | The lab's unattended upgrades replaced the toolchain on 2026-12-19 from 08:46:38 to 08:59:38 UTC (`toolchain-upgrade-2026-12-19.txt`). This was two minutes after the targeted run ended (08:44:45, its `run-summary.txt`), so that run is unaffected. Upgraded: GCC 13.3.0-6ubuntu2~24.04.1 to ~24.04.2, binutils 2.42-4ubuntu2.11 to .12, libbpf 1:1.3.0-2build2 to 2ubuntu0.1, and the GCC 14 runtime and sanitizer libraries. vcpkg then rebuilt every port, OpenSSL 3.5.10 included, under the new compiler hash |
| The in-place build as evidence | **Discarded.** dpkg keeps package file times, so Ninja left 36 of 160 objects and the 4 eBPF objects of 2026-12-18 in place: one build, two compilers. It shows that the artifacts differ, not why |
| Control: two **fresh** builds at the same path under the upgraded toolchain (`toolchain.txt`), `fc23fa2` then the candidate, each 208 of 208 steps with the recorded `vmlinux.h` | `fc23fa2` against the candidate: **no difference, 37 of 37**. The two digest lists are byte-identical (both SHA-256 `3a3790b1…`) |
| The recorded build against `fc23fa2` rebuilt under the upgraded toolchain | 7 eBPF artifacts equal (clang 18.1.3 unchanged); 30 executables differ |
| What differs in those 30 (objcopy, readelf) | `.text` identical in all 30. Of the allocated sections, only `.note.gnu.build-id` (all 30) and `.rodata` in 6 differ. The `.rodata` difference is 10 bytes each: OpenSSL's "built on" timestamp, Dec 8 against Dec 19. The non-allocated `.comment` names GCC `~24.04.1` against `~24.04.2`. The 6 are the collector tests, the mock collector, the smoke loader, the loopback tests, the test receiver and the TLS tests |
| Restore | The recorded build back in place, its 37 digests equal; the lab checkout at `fc23fa2`, clean |

**Conclusion:**
- The candidate is equivalent to `fc23fa2`: source-identical outside the test gating, and byte-identical in build under one toolchain.
- The 2026-12-18 artifacts can no longer be reproduced in the lab. The difference is the compiler's identification string, the build-ID note and OpenSSL's build timestamp. The executable code is unchanged.
- The binaries of the live runs and of the 869 lab checks at `fc23fa2` are the recorded build. It is intact and verified.
- No evidence changed.

### 20.4 Mac checks

| Check | Result |
| --- | --- |
| Full `dev` suite, public mode: no `AGENTFORGE_PRIVATE_EVIDENCE` | 851 tests: 849 passed, 2 skipped. The skipped tests are exactly `forge_sensor_lab_revalidate_preserved_runs_test` and `forge_sensor_lab_delivery_health_run5_test`, each "SKIP_RETURN_CODE=77" with its reason. `check-ctest-skips.py`: PASS (public) |
| Full `dev` suite, strict private mode: `AGENTFORGE_PRIVATE_EVIDENCE` and `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1` | 851 of 851 passed. `check-ctest-skips.py --private-evidence`: PASS |
| Revalidation test, fixture mode | 7 of 7 scenarios; 12 mutations each fail; the positive fixtures pass 76, 77 and 70 checks |
| Revalidation test, private mode, real store, strict | 7 of 7 scenarios, 7 of 7 loader logs |
| Revalidation test, private mode, negative | Variable unset: Skipped (77). Strict and unset: exit 1. A missing directory: exit 1. On copies of the store, an altered loader log, a missing loader log, an altered record, a malformed manifest and a missing run each exit 1 at originals-before |
| `delivery-health.test.sh` | Public: 174 checks, scenarios A to D. Private, real run 5: 176. Run 5 without its loader log: exit 1. Unset: 77; strict and unset: 1 |
| Ledger self-test, with the `skip` scenario's 9 cases | 18 of 18 scenarios |
| `check-ctest-skips.test.sh` under `/bin/bash` 3.2 | 3 of 3 scenarios |
| shellcheck 0.12.0, `py_compile`, Prettier on the workflows | Clean |
| Clean export of `da0c3bd` (`git archive` into an empty directory, no `.git`): configured, built (181 steps) and tested | Public mode: 851 tests, 849 passed, the same 2 Skipped (CTest prints "0 tests failed out of 851"; the skips are not passes). `check-ctest-skips.py`: PASS (public), the counterparts among the passed. Strict private mode, the store given by `AGENTFORGE_PRIVATE_EVIDENCE`: 851 of 851 passed; `--private-evidence`: PASS. This is the situation of a public checkout and of CI, except that CI runs on Linux and macOS runners |

### 20.5 Not run, and the minimum revalidation proposed

- **Run later the same day (section 20.8):** the lab's CTest of the candidate in both modes. **NOT RUN:** CI.
- **No new live run is needed.** The live runs executed the recorded build. The candidate's code equals `fc23fa2`'s, and its executable code under the new toolchain equals that of `fc23fa2` rebuilt under it.
- **Proposed minimum,** non-root, one job, for Daniel to approve:
  1. In the lab, the candidate's fresh build, already made, put at `build/linux-integration` with the recorded build kept aside;
  2. CTest in public mode with the skip-set check;
  3. CTest in strict private mode with `--private-evidence`;
  4. the private store check before and after;
  5. the recorded build put back.
- **Not proposed:** sanitizer rebuilds in the lab. CI runs ASan, UBSan and TSan on the pushed head, and no compiled code changed.
- **Alternative,** not recommended: restoring the 2026-12-18 toolchain to reproduce the 37 digests exactly. The old packages are no longer cached, the archive offers only the new versions, and installing them needs privileges and downloads.
- **Operational finding:** unattended upgrades are enabled in the lab (`APT::Periodic::Unattended-Upgrade "1"`). This conflicts with the rule that the lab receives no package installation or upgrade without the owner's approval. Turning them off needs `sudo`, so it is Daniel's decision.

### 20.6 Public and private coverage

| Covered | In public (CI, a clean checkout) | Only with the private originals (Mac, lab) |
| --- | --- | --- |
| The revalidation harness and its mutations | Synthetic smoke, signal and restart runs, 12 mutations | The seven live runs, 17 mutations, every original's digest, 7 loader logs |
| Scenario C (spool-full health) and D | A generated stream of run 5's shape; a synthetic smoke run | Run 5's own `health.ndjson`, strictly verified |
| Skips | Exactly the two private-evidence tests, checked by identity, exit code and reason | None allowed |
| What it shows | That the checking code works | That the preserved live evidence still passes it, unchanged |

The private validation stays mandatory for Phase 1D acceptance (DEC-1D-80). A public result is never reported as private coverage.

### 20.8 Lab tests of the candidate at `5706e65` (2026-12-19, 19:27 to 19:42 UTC)

Non-root, over BatchMode SSH, one build job, the vcpkg environment of every lab build. No package change, no privileged command. Records: `~/agentforge-lab-builds/20261219T192712Z-candidate-5706e65/` in the lab; its logs stay there because they name the lab user's home path.

| Step | Result |
| --- | --- |
| Lab toolchain before the run, read only | Unchanged since the upgrade of section 20.3: no package upgraded, installed or removed after 08:59:38 UTC; no reboot pending; same boot as the targeted run |
| Reference before: the lab checkout at `fc23fa2`, clean, and `build/linux-integration` against the 37 recorded digests | PASS |
| Private store before: 7 runs against their private lab-originals, 9 loader logs listed | PASS |
| Transfer: a bundle of `a5898c1..publish/phase-1d` (head `5706e65`), checked by SHA-256 and `git bundle verify` | PASS |
| A **separate** local clone, `~/src/AgentForge-candidate-5706e65`, at `5706e65`, clean; the recorded `vmlinux.h` copied in | PASS |
| Build in the clone's own `build/linux-integration`: 208 of 208 steps | PASS |
| CTest, public mode (no private evidence): 873 tests | 871 passed, 2 skipped: exactly `forge_sensor_lab_revalidate_preserved_runs_test` and `forge_sensor_lab_delivery_health_run5_test`, each with its SKIPPED reason. `check-ctest-skips.py`: PASS (public), both counterparts passed |
| CTest, strict private mode (`AGENTFORGE_PRIVATE_EVIDENCE`, `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1`): 873 tests | 873 passed, none skipped. `check-ctest-skips.py --private-evidence`: PASS |
| After: the clone clean at `5706e65`; the private store; the reference checkout and the 37 digests of the recorded build | PASS |

**What it shows, and what not:**

- This build sits at another path, so its binaries embed another path and their digests differ from the 37 recorded ones. That is not an equivalence test. Equivalence rests on section 20.3: two fresh builds at the same path under one toolchain, 37 of 37 identical.
- On the Mac the same day, at `5706e65`, the six gated and ledger tests passed in public mode (exactly the two skips) and in strict private mode (no skip). Strict mode failed closed with the variable unset, with a missing directory and with a copy of the store whose run 5 `loader.log` was altered.
- The lab and Mac results are local results. CI has not run on the candidate.

### 20.7 Files

- `lab-runs/checks-da0c3bd/`:
  - `COMMANDS.txt`, `publish-status.txt`, `control-status.txt`, `env.txt` and `toolchain.txt`;
  - `toolchain-upgrade-2026-12-19.txt`: the toolchain lines of the lab's `dpkg.log`, package names, versions and times only;
  - the three digest lists, the in-place one marked as discarded;
  - `comment-sections.txt`, `evidence-store.txt` and `SHA256SUMS`.
- The build logs stay in the lab: they name the lab user's home path. The four build directories of this check are kept in the lab for Daniel to remove.

## 21. Publication of `3b531c8`, CI run 50598207631 and the ShellCheck correction (2026-12-20)

**Status:** `3b531c8` published; CI 12 of 13 on it, FAIL at one ShellCheck step. The correction `8c5e687` and this records commit PASS every local check below; their push and CI run are **NOT RUN** when this section is written (DEC-1D-92).

### 21.1 Publication of `3b531c8`

| Step | Result |
| --- | --- |
| Checks immediately before the push | Remote `https://github.com/officialjwise/AgentForge.git`, public; HEAD `3b531c820d39b21a02ee38bda5689324d43d51cf`; index and working tree clean; remote branch at `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, a fast-forward ancestor; pre-push hook active (`core.hooksPath` unset), passing the candidate and refusing the private original; 0 of the 30 private commits reachable; gitleaks over `a5898c1..3b531c8`, no finding; gitleaks over the exact tracked tree (`git archive`), one finding, the synthetic demonstration token at `native/forge-sensor/tests/lab/prepare-file-net-demo.sh:131`, unchanged since `a5898c1` |
| Manifest | 330 rows, no duplicate path: 178 included, equal to the 178 files changed since `a5898c1`, and 152 excluded; 0 of 22 withheld or original digests in any blob reachable from the candidate |
| Push, 2026-12-20, about 07:47 UTC | `git push origin 3b531c820d39b21a02ee38bda5689324d43d51cf:refs/heads/feat/forgesensor-transport-spool`: `a5898c1..3b531c8`, exit 0. No force, no other reference |
| After the push | Remote branch and PR #17 `headRefOid` at `3b531c8`; PR draft, open; 0 of the 30 private commits reachable from the pushed branch; no private reference on the remote |
| Untracked and ignored files | A full working-directory scan reports 25 findings, none tracked or published: 7 copies of the same demonstration token in ignored agent worktrees, 17 per-build Next.js preview and server-action keys in ignored `apps/website/.next` output, and the tracked fixture. Kept local; values not printed |

### 21.2 CI run 50598207631

[Run 50598207631](https://github.com/officialjwise/AgentForge/actions/runs/50598207631): event `pull_request`, head `3b531c8`, tested merge ref `4c74334` (`main` `c69104f` merged with `3b531c8`), whose tree `12162d7` equals the candidate's. Created 07:47:22 UTC, finished 08:15:52 UTC: 28.5 minutes wall clock, 75.4 job-minutes. No other workflow ran.

| Job | Result | Minutes |
| --- | --- | --- |
| Native format (clang-format 18) | success | 0.2 |
| Native lint (clang-tidy 18) | success | 28.4 |
| Native Linux (gcc-13), CTest 863 | success | 5.2 |
| Native Linux (clang-18), CTest 863 | success | 5.0 |
| Native sanitizers (asan), CTest 863 | success | 4.7 |
| Native sanitizers (tsan), CTest 861 | success | 4.5 |
| Native fuzz smoke, CTest 863 | success | 11.1 |
| Native eBPF compile (x86-64, compile-only), CTest 873 | success | 5.3 |
| Native benchmarks | success | 5.6 |
| Website and tokens | success | 4.4 |
| License inventory | success | 0.5 |
| Secret scan | success | 0.1 |
| Verify-eBPF-env script | **failure** | 0.3 |

In each of the six CTest jobs, `check-ctest-skips.py` reports PASS (public): exactly `forge_sensor_lab_revalidate_preserved_runs_test` and `forge_sensor_lab_delivery_health_run5_test` skipped, each with its reason line, and both public counterparts passed.

### 21.3 Cause of the failure

The job's ShellCheck step exited 1. The runner's ShellCheck 0.9.0 reports SC2119 (info) at seven calls of `ledger_failed` without an argument: `scripts/tests/verify-ebpf-env.test.sh:65`, `scripts/tests/probe-ebpf-features.test.sh:50`, `native/forge-sensor/tests/lab/capacity-lib.test.sh:37`, `native/forge-sensor/tests/lab/delivery-health.test.sh:91`, `scripts/testing/check-ctest-skips.test.sh:39` and `:74`, and `scripts/testing/scenario-ledger.test.sh:45`. The calls come from the scenario ledger (`4d6c62c`, the replay of `df407ff`) and the gating test (`75e413f`); none had run in CI before, as `fc23fa2` was never pushed. `ledger_failed` takes an optional count (`${1:-1}`), so the calls were correct; the finding is a lint rule, not a test failure. The Mac's ShellCheck 0.12.0 does not report SC2119, even when enabled with `-i SC2119`, so the local checks did not find it (DC-VAL-002). The job's later steps, the ledger-wrapped script tests and the CI runner preflight, did not run.

### 21.4 Correction `8c5e687` and its local validation (Mac)

`8c5e687` changes the seven lines to `ledger_failed 1`: six files, 7 insertions and 7 deletions, nothing else. The function, its optional argument and its self-test of the default (the `failed-outside` scenario of `scenario-ledger.test.sh`, a generated script that calls `ledger_failed` without an argument) are unchanged. No SC2119 suppression, ShellCheck disable or severity change.

| Check | Result |
| --- | --- |
| ShellCheck 0.9.0 image | `docker.io/koalaman/shellcheck:v0.9.0`, published by the ShellCheck project (maintainer label: Vidar Holen), digest `sha256:f35e8987b02760d4e76fc99a68ad5c42cc10bb32f3dd2143a3cf92f1e5446a45`, linux/arm64, created 2022-12-13; `--version` reports 0.9.0 |
| Container | `--rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534`, one read-only mount of a `git archive` of the CI's script paths at the commit under test; no Docker socket, credential, SSH key, private evidence or recovery mount |
| 0.9.0, the CI's command and 26 files, at `3b531c8` | Exit 1: exactly the seven SC2119 findings of the runner log |
| 0.9.0, the same files at `8c5e687` | Exit 0, no finding |
| 0.12.0 (Homebrew), both commits | Exit 0 |
| The job's four script tests through `run-with-ledger.sh`, with the CI's scenario lists, `/bin/bash` 3.2 | All pass: `verify-ebpf-env.test.sh` 10 of 10 scenarios, `probe-ebpf-features.test.sh` 2 of 2, `capacity-lib.test.sh` 9 of 9, `delivery-health.test.sh` 4 of 4 |
| `scenario-ledger.test.sh` through the wrapper, without and with the source directory argument | 18 of 18 scenarios, including the negative cases (skipped, duplicated, early exit, undeclared, out of order, nested, failed checks, failed outside, non-zero status, clobbered trap) |
| `check-ctest-skips.test.sh` through the wrapper | 3 of 3 scenarios (public, private, unreadable) |
| CTest, `build/dev`, the six affected registered tests, public mode | 4 passed, the 2 approved skips; `check-ctest-skips.py` PASS (public) |
| The same, strict private mode with the store's `lab-runs` directory | 6 of 6; `check-ctest-skips.py --private-evidence` PASS. A first attempt with the store's parent directory failed both private tests, as it must: the tests fail closed on a wrong path |

Bash 5 runs of the scripts are left to CI's Linux jobs. No sensor, receiver, build or CI configuration changed, so no new live run is required (DEC-1D-94).

### 21.5 Not run

- The push of `8c5e687` and this records commit, and CI on that head: **NOT RUN** when this section is written; authorized under DEC-1D-92.
- The acceptance items: pending 13 of 13 on the corrected head and Daniel's acceptance (DEC-1D-90).

### 21.6 Lab recovery (`agentforge-lab`, non-root)

The VM stopped unexpectedly on 2026-12-19 at 19:43:30 UTC, after the candidate tests of section 20.8 had finished (19:42:22) and their results had been read. VirtualBox's log shows `VBoxHeadless: Caught signal: Terminated: 15`, then a power-off: the stop came from outside the guest, with no guest shutdown. The sender of the signal is not known. Under the owner's authorization the VM was started headless on 2026-12-20 at about 07:44 UTC, after checking that it was not running.

| Check | Result |
| --- | --- |
| Guest | SSH after 10 s; boot ID `1add4789-bc83-4902-bd80-c8d7e042c82b`; kernel `6.8.0-155-generic`, `aarch64`; BTF sha256 `4857c5b697efe8a7b4b32a82a73ad35c7b51ab2b3d3a49a41144cd5308e19f7c`, unchanged; 1.7 GiB available memory; 6.6 GB free disk (76% used); no failed systemd unit |
| Filesystems | Root ext4 mounted cleanly, no error or I/O message. The EFI partition (`/dev/sda1`, FAT, 11 files): the guest's boot-time `systemd-fsck` removed its dirty bit and reported a one-byte boot-sector/backup difference (offset 65, `01/00`), not fixed. No repair by Claude; maintenance item DC-VAL-003 |
| Packages | No change since the upgrade of 2026-12-19. The deferred `apt-daily-upgrade` ran at 08:10 UTC: "No packages found that can be upgraded unattended" |
| Reference build `build/linux-integration` | 37 of 37 digests identical to `linux-integration-fc23fa2.sha256` (whose own sha256 `3b0374408dd3867e8baf0185af3de4ec252df447d01ca8b87cb4e1ee67b9155e` matches the copy in this repository); checkout `fc23fa2`, clean, `git fsck` exit 0 |
| Fresh `fc23fa2` and `da0c3bd` builds | Each identical to its recorded list |
| Candidate clone `~/src/AgentForge-candidate-5706e65` | At `5706e65`, clean; its build 37 of 37 identical to its recorded list. `git fsck` reports one dangling commit, `9d5cc0e` (2026-12-08), inherited from the reference repository, where it also exists |
| Private store | Each of the seven live runs verifies against its own `SHA256SUMS.lab-originals` (180 files, all OK); 9 loader logs; all 998 files identical to the Mac copy |
| Candidate validation output of section 20.8 | 22 files, copied to the Mac's private store with SHA-256 checked at the source, after transfer and at the source again; outside this repository. Its JUnit reports pass `check-ctest-skips.py` in both modes |
| Sizes | Reference 1.3G; `control1-failed-configure` 67M; `da0c3bd-newtoolchain` 1.3G; the two fresh builds 1.3G each; candidate clone 1.6G; candidate output 2.0M. Nothing deleted |

No observable corruption, missing evidence or unexpected modification. The VM is left running.

### 21.7 Files

None added to this repository. The lab logs and JUnit reports are private, on the Mac and in the lab.
