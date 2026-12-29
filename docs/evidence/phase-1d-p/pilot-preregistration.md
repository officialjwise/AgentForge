# Capacity pilot: pre-registration, procedure and 1D-P.0 reconciliation

| Field | Value |
| --- | --- |
| Status | **Pre-registered 2026-12-22, before any pilot or main measurement exists. Not run.** Since 2026-12-23 Session 1 may start, stop and manage the lab VM and run the pilot and lab tests within this pre-registration (DEC-1D-202, recorded in coordination records not yet published, which replaces the limits of DEC-1D-157 (4)); Daniel types the sudo password for every privileged step himself. Sections 2 and 3 are fixed from this commit on: a change after any pilot repetition has been seen is a new pre-registration with its reason, never an edit of this one |
| Basis | Methodology revision 2, section 7.1 (DEC-1D-124): five repetitions at each of three points, chosen and recorded before the pilot runs; the pilot's results set the final repetition and escalation rules, which are pre-registered here before the main measurements |
| Decisions | DEC-1D-124 (pilot design, 1,000 ppm pacing, CV 5% provisional), DEC-1D-157 (1) to (4): P0-1 and P0-2 approved, P0-3 pending, P0-4 preparation only; DEC-1D-202 to DEC-1D-204 of 2026-12-23 (recorded in coordination records not yet published): VM and pilot authority, the methodology fixed, P0-3 and the pilot prerequisites authorized |
| Schedule | After the current frontend (3D) and backend (3A Docker) verification commitments (DEC-1D-157 (4)) and after the prerequisites of section 4 |

## 1. Reconciliation: what 1D-P.0 is, and what belongs to 1D-P.2 and the pilot

The [Phase 1D-P plan](../../planning/phase-1d-p-plan.md) section 5 defines **1D-P.0** as approvals only: the plan, the methodology revision and the P-g decisions. Its output is "Approved plan and methodology revision". The engineering that the earlier coordination records listed under 1D-P.0 (the generators, the ground-truth schema, the per-stage instrumentation I-1 to I-4) is **1D-P.2** work in the plan ("Prerequisites P-a to P-g, plus the amendments' instrumentation"). The consolidated owner decisions of 2026-12-22 (section 3, recorded in coordination records not yet published) described P0-3 with that wider exit; this table separates the two. Nothing here is marked passed by Session 1: acceptance is Daniel's.

| Item | Slice in the plan | Kind | State on `feat/1d-p-0` |
| --- | --- | --- | --- |
| Plan approved | 1D-P.0 | Owner approval | Approved (DEC-1D-27, DEC-1D-58) |
| Methodology revision, A-1 to A-12 applied | 1D-P.0 | Owner approval | Revision 1 approved and revision 2 applied (DEC-1D-124) |
| P-g: pacing tolerance, repetitions after the pilot, B2 | 1D-P.0 | Owner approval | Decided (DEC-1D-124): 1,000 ppm; at least three, with this pilot; B2 deferred |
| Instrumentation scope I-1 to I-4 | 1D-P.0 decision, 1D-P.2 work | Owner approval, then engineering | Scope approved (DEC-1D-157 (1)). I-1, I-2 done and tested on the Mac. I-3 and I-4: code and Mac checks done 2026-12-22; hosted Linux CI passed on 2026-12-23 (section 4 rows 1 and 2). Not run in the lab |
| Generators W-file, W-exec, W-net (P-k) | 1D-P.2 | Engineering, prerequisite | Portable tests pass; lab build of 2026-12-22 accepted within its scope (DEC-1D-157 (2)). Harness integration not written |
| Ground-truth manifests and reconciliation tool (P-e) | 1D-P.2 | Engineering, prerequisite | Tool format 1.1 done locally; the workloads' manifests come with P-k's harness integration |
| Release lab build of loader and receiver (P-a) | 1D-P.2 | Engineering, prerequisite, lab non-root | Not built. Needs a lab window |
| `high_watermark` per step (P-b) | 1D-P.2 | Engineering, prerequisite | Done locally as I-1 in `capacity-health.jq`, wired into `run-file-net.sh` (step schema 1.3) |
| Delivery latency (P-c, DC-SEN-031) | 1D-P.2 | Engineering, prerequisite | I-4 sender latency done locally; verification open (section 4) |
| Spool commit-state counters (P-d) | 1D-P.2 | Engineering, prerequisite | Counted in the spool (`106aeb9`); exported to the delivery summary by I-3 (`99231c9`, lab summary schema 1.3, `delivery.spool`), local and Mac-tested; not run in the lab |
| Delivery mode in the capacity harness (P-f) | 1D-P.2 | Engineering, prerequisite | Written and tested on the Mac (section 4 row 3). **Run in the lab on 2026-12-25** at `28f1489` (P-f, run `20261225T143720Z`): harness PASS, nothing lost; it showed the scoring fault corrected in revisions 3 and 4. A trial at the corrected commit runs before the series |
| Toolchain baseline (P-h), clock guard (P-i), attribution per mode (P-j) | 1D-P.2 | Engineering, prerequisite | Done locally |
| A fixed-point, interleaved repetition driver | 1D-P.2 | Engineering, prerequisite of the pilot | Written and tested on the Mac: `run-pilot.sh` (section 4 row 4). Its test script also ran on Linux in hosted CI (run 51381058046 at `28f1489`: 46 passed, 0 failed). **The driver's own series has not run in the lab** |
| **Measured only during the pilot:** the variability of throughput, CPU and latency; the escalation threshold for p50 and p95 (not for p99, and not the p99 minimum sample count, since revision 6); whether loss results agree across repetitions | Pilot (methodology 7.1), before 1D-P.3 | Measurement | Cannot exist before the pilot runs. Never reported as a prerequisite |

**Recommendation for P0-3:** accept 1D-P.0 as complete against the plan's own exit criterion (the three approvals, all given), and track the remaining engineering above as 1D-P.2, against which the pilot's prerequisites are checked. If Daniel prefers the wider exit recorded in the consolidated decisions, P0-3 stays pending until every 1D-P.2 prerequisite row reads done.

**State on 2026-12-23** (revision 2). Of the rows above, three remain open before the pilot can run: the Release lab build with digests (P-a), the first lab run of delivery mode (P-f), and the first Linux run of the driver. All three need the lab, and none needs a new decision. The recommendation is unchanged. Nothing in this section is marked passed by Session 1.

## 2. The three pilot points (pre-registered)

The rule of methodology 7.1 fixes the low point at 1,000 events/s and the high point "just below the highest rate H-0 showed loss-free". H-0's configuration (methodology 2.1: `file-net-capacity`, I1, JSON-lines file output, 4 MiB ring, queue of 4,096 records with `drop_newest`) was searched once in the corrected sweep at `60fb75a` ([Phase 1D evidence](../phase-1d/README.md) section 2): highest loss-free **6,875 events/s** (achieved 6,874.9), lowest lossy 8,750. That is one 30 s step of a Debug build on a loaded host; it is the only measured loss-free bound for this configuration and is used only to place the point.

| Point | Offered rate (open and close pairs per second) | Why |
| --- | --- | --- |
| P-low | **1,000** | Fixed by methodology 7.1 |
| P-mid | **2,500** | The geometric middle of 1,000 and 6,000 (2,449), rounded to a rate the historical sweep also used |
| P-high | **6,000** | Below H-0's configuration's highest loss-free rate (6,875) by more than the run-to-run variation the 2026-12-08 sweep showed between its steps |

**Known limitation, recorded before the pilot.** The pilot runs the **Release** build (methodology 7, P-a), which the Phase 1D measurements put at 8 to 12 times faster than Debug on the serialization path. P-high is therefore probably not near the Release build's own saturation. The rule is applied as written, because the alternative (placing P-high from a Release measurement) would need a measurement the pilot exists to precede. If the pilot shows P-high loss-free with slack, that is reported, and the main 1D-P.3 grid finds the Release bound; the pilot's variability rules still come from these three points.

## 3. Pilot design (pre-registered)

| Element | Value |
| --- | --- |
| Configurations | **I1** (loader, JSON-lines to a file) and **I2** (loader, pipeline, encrypted spool, sender, TLS, development receiver), both on the same Release build. I2 is required: the latency rules of methodology 7.1 can only be set from I2, which is the only configuration with delivery latency |
| Workload | W-file: paced open and close pairs of one synthetic file in an allowlisted transient cgroup, with W-control running out of scope: 10 open and close pairs per second in a transient cgroup of its own, from before the load starts until after it ends, the same in every repetition (revision 6) |
| Ring, format, queue | 4 MiB, JSON lines, 4,096 records `drop_newest`: H-0's configuration, the shipped defaults otherwise |
| Repetition length | **60 s** of offered load per repetition, the current harness maximum (`--seconds 1..60`). The main 1D-P.3 sustained steps of minutes need that limit raised; a longer step gets its own variability check under these rules and does not inherit the pilot's |
| Repetitions | 5 per point and configuration: 3 points × 2 configurations × 5 = **30 repetitions** |
| Order | Interleaved, fixed now. Round *r* (1 to 5) runs the points in the rotation P-low, P-mid, P-high starting at position *r* mod 3, and within each point I1 then I2 in odd rounds, I2 then I1 in even rounds |
| Per repetition | A fresh loader run (and, for I2, a fresh spool, PKI and receiver as `run-file-net.sh --delivery` sets them up); the clock and pause guard before and after; toolchain and `dpkg.log` state at the start and end of the series |
| Host | Quiet host (methodology 7): AC power, sleep prevented, no build, test, Docker, browser or other session's heavy job; every other session idle. Mac load and power sampled; guest steal, PSI and vmstat sampled. An overlapping repetition is `host_limited`, reported and excluded, never adjusted; the limits are in "When a repetition is host_limited" below (revision 6) |
| Rehearsal | Before the pilot, the whole script runs once with purpose `rehearsal`: 3 points × 2 configurations × 2 rounds of 10 s. A rehearsal never counts as a pilot repetition, sets no rule and changes nothing in sections 2 and 3 (revision 6) |

**Metrics recorded per repetition**, each kept separate (methodology 8):
- pacing: achieved against offered rate, valid only within 1,000 ppm;
- throughput: data events delivered per second, the same definition in both configurations: the data events that reached the final store, divided by the workload's own elapsed time (`workload_elapsed_ns`). The final store is the sink in I1 (`records_accepted_by_sink`, which in I1 holds no lifecycle record) and the receiver in I2 (`delivery.receiver_events`). Events that arrive during the drain count, so this is the delivered rate over the offered window, not a drain speed. `records_accepted_by_sink` is never compared between I1 and I2: in I2 it includes the collector's lifecycle records. Lost data events in I2 = `records_numbered_by_kernel` − `delivery.receiver_events` (made exact in revision 4, before any repetition). In a loss-free I2 step this figure is close to the offered rate even when delivery fell behind and caught up during the drain; whether delivery kept up is shown by the append-to-ACK latency, not by this figure;
- CPU per loader thread and receiver process: the time each thread ran, in nanoseconds, from the kernel's per-thread schedstat, between two readings that enclose the load. The total of a process is the sum over its threads. The same threads must be there at both readings, and the total must agree with the process's own user and system time within 0.05 s;
- loss by stage and category (exact, lower bound, unknown, possible unrecorded), never summed into one figure; the assignment is in "Loss categories" below;
- queue `high_watermark` (exact) and time at capacity (sampled), from `capacity-health.jq`;
- per-stage rates, p50 and max;
- I2 only: two latencies (I-4), each p50, p95 and maximum with its sample count, and p99 with its sample count **for information only**; spool commit-state counters (I-3).
  - **Send to ACK:** from the moment before the batch is written to the connection until its durable acknowledgment arrives.
  - **Spool append to durable ACK:** from the moment the batch is appended to the spool until its durable acknowledgment arrives. The up to 200 ms in which the collector gathers a batch come before the append and are **not** in this figure.
  - Every acknowledged batch is written to `latency.ndjson` with its times, sequence range and record counts. The figures use the batches with at least one data event that were acknowledged from the start of the load on; the others are counted and shown.
  - The record is complete only when lines, samples, durable acknowledgments and new batches at the receiver are the same number, no sample was left out, no batch was settled without its own acknowledgment, repeated or left pending, the spool is drained, and the spool applied every acknowledgment. Otherwise the repetition is invalid with the reason `latency_incomplete`.

**How the results set the rules** (computed after the pilot, recorded in a new pre-registration before 1D-P.3):
1. Throughput and CPU: the CV per point and configuration, for throughput, the loader's total and the receiver's total; single threads are shown for information. The provisional 5% threshold is kept unless a point exceeds it with no host or invalidity explanation; a change is proposed to Daniel with the data, not applied.
2. Latency: the escalation threshold is the largest relative spread of p50 and p95 seen at P-low and P-mid, for each latency separately. It is a proposal to Daniel. **p99 is not judged by this pilot, and the pilot does not set its minimum sample count** (revision 6): a repetition of 60 s gives about 300 to 855 samples, and 10 observations above the p99 need 1,000. The 300 to 855 are an estimate, not a measurement of a repetition: a batch closes after 200 ms or, as in the overloaded run of 2026-12-29, at about 421 records. By the owner's decision this departs from methodology 7.1, which expects the p99 minimum sample count and a separate p99 threshold from this pilot. Both stay open and are set before p99 is judged anywhere; the longer measurements judge it.
3. Loss: a point whose five repetitions disagree is reported as lossy with its split; no rule changes from it.
4. Pacing: an invalid repetition is repeated at the end of the series, at most twice per point and configuration; a point and configuration with three invalid repetitions is reported as generator-limited only when their invalid reasons are pacing; any other reason (for example a missing stop record) is reported as that reason.

**Reasons for an invalid repetition (revision 6).** Loss is a result and never a reason. A repetition is invalid, and is repeated under rule 4, for one or more of these reasons:

| Reason | Meaning |
| --- | --- |
| `pacing` | The load was offered, but not within 1,000 ppm. Only this reason can make a point and configuration generator-limited |
| `pacing_unknown` | The record lacks the counts that pacing needs |
| `class_invalid` | The record classifies neither as loss-free nor as lossy |
| `latency_incomplete` | I2: a delivery time is missing or does not add up |
| `control_incomplete` | W-control did less than 95% of its planned operations, or did not run from before the load until after it |
| `measures_incomplete` | The window, a CPU reading, the queue policy, the signs of a fresh receiver or a loss line is missing or wrong |
| `record_mismatch` | The record is not of the rate, configuration, length or ring that was asked for |

Three more stop the series: `clock_guard` (the clock and pause guard failed or gave no answer), `step_failed` (the harness failed the repetition, or left no record or an empty one) and `record_unreadable` (the harness passed, but its record cannot be read).

**Methods, fixed before the rehearsal (revision 6).** Percentiles: nearest rank. CV: the sample standard deviation (n − 1) over the mean. Relative spread: (largest − smallest) / median over the counted repetitions. Counted repetitions: valid and not `host_limited`.

**When a repetition is `host_limited` (revision 6).** A program applies these limits to the samples, which are taken every 10 s on the Mac and in the guest. The window runs from the first CPU reading to the later of the end of the drain and the last CPU reading. One of these is enough:
1. on the Mac: not on AC power, Low Power Mode on, a heat warning, sleep or wake, or a memory pressure level above 1;
2. a listed program runs on the Mac, compared by its exact process name: Docker, a browser, a messaging program, a compiler, linker or build tool, a test runner, or a second virtual machine. The exact list is part of the program and of its test;
3. more than 20 s without a sample, also at either end of the window;
4. guest steal above 1% of the window's CPU time. If steal is 0 in every sample of the rehearsal, the record says that this hypervisor may not report it;
5. all Mac processes except the virtual machine together above 200% CPU (two of eight cores) in any sample;
6. the guest's PSI total for memory `full` grows by more than 1% of the window.

How the program applies them (added on 2026-12-29, before any repetition and before the rehearsal; it makes the rules stricter, never looser):
- The states in 1 and 2 are judged in every sample inside the window. At least one sample of each host must lie inside it.
- The CPU of the other programs (5) is judged in every sample inside the window and in the first one after it, because that sample's interval reaches back into the window.
- Sleep and wake (1), steal (4) and memory `full` (6) are taken from the last sample before the window to the first one after it, so nothing at the edges is left out. For 4 the share is of the CPU time between these two samples; for 6 the growth is compared with the length of the window.
- The Mac's clock answer before the repetition must lie before the window and its answer after the repetition behind it. Otherwise the Mac's samples are not shown to belong to this repetition.
- A missing or null value never meets a limit: the repetition is `host_limited`.

PSI for CPU and I/O, PSI memory `some`, vmstat and the load average are recorded and not judged, because the workload raises them itself. A limit changes only with a reason and only before the first pilot repetition.

**Loss categories (revision 6).** One line per stage in the record, with its source field. A missing counter is `unknown` and makes the repetition invalid. The categories describe what a count proves; they do not change the class, which `capacity-classify.jq` sets.

| Category | Stage and counter |
| --- | --- |
| Exact | Kernel, per hook group: no room in the ring (`rb_reserve_failed`); call arguments not stored (`store_failed`); file calls with a stored start and no report (`stored` − `emitted` − `rb_reserve_failed` − `skipped_by_mode`). Left in the ring at stop (`undelivered_at_stop`). Reader: `malformed`, `parser_rejected`. Normalizer: `normalize_failed`, `dropped_by_policy`. Sequencer: `exhausted_drops` (I2). Queue: `queue_dropped`. Sink: `sink_rejected`. I2: spool loss, transport loss, quarantined, unsendable and pending records, and data events the spool accepted that the receiver does not hold |
| Lower bound | Kernel sequence gaps (`kernel_seq_gaps`): records lost after the last delivered record of a CPU leave no gap. It covers losses that the exact kernel counters also count, so it is shown beside them and never added |
| Unknown | `recursion_misses`: the kernel skipped a run of a hook, and nobody can say whether the call was in scope. `track_failed`: the connection was reported, but how many of its later events were missed is not known. Spool or transport loss reported as null |
| Possible unrecorded | `exit_without_enter`: a call that ended without a stored start, because it began before the sensor was attached. The expected value is 1: the workload waits in the `open` call of its start gate when the sensor is attached. File group `compat_ignored`: calls of a 32-bit program, which are not decoded; 0 is expected. Neither is reported as an event, and neither makes a repetition lossy |

`dropped_at_source` is the sum of the exact kernel losses and is not a line of its own.

**Pilot acceptance** (whether the pilot itself is usable, not a capacity claim):
- the series is complete: all its repetitions ran, and it was not stopped or cut off;
- every start condition held when the start script checked it, which is once before the wait for the 10 quiet minutes, and the 10 quiet minutes were reached. During that wait the script goes on checking the Mac's power, heat, memory pressure and programs, but not the free space or the lab;
- at least 4 valid, non-`host_limited` repetitions at each point and configuration;
- every repetition passes the harness's own checks (exit 0: a counted and marked loss is a result, not a failure) and the clock guard; a failed clock guard makes the repetition invalid with the reason `clock_guard` and stops the series. In I2 the delivery check of a capacity step reports a spool loss, a loss marked in the stream and stop-record losses as `MEASURED` lines; a spool not drained, any transport loss, a stream with a gap no marker covers, sequences that do not add up, or a stop record whose spool loss differs from the collector's still fail the repetition (exit 1), and the series stops as in section 5;
- the toolchain did not change during the series, or the series is restarted. This includes the installed packages: the last entry of `dpkg.log` is known and the same before and after;
- the measured programs did not change during the series, compared by their digests;
- every repetition shows a fresh loader, collector and receiver: no loader process, collector certificate or stream appears twice, every stream starts at sequence 1, and no receiver found entries of an earlier run;
- W-control did at least 95% of its planned operations in every counted repetition; with fewer the repetition is invalid with the reason `control_incomplete`. An event of W-control's cgroup in the output is a failed harness check (exit 1) and stops the series, because the isolation is broken;
- every repetition's raw record is preserved with digests (section 6).

The points about the complete series, the start conditions, the last package entry, the measured programs and the fresh processes were added on 2026-12-29, before any repetition and before the rehearsal. They make the acceptance stricter.

A pilot that misses these is reported as not usable, with the cause, and is repeated in a new window. Its repetitions are never pooled into the 1D-P.3 curves either way.

## 4. Prerequisites before the pilot can run

| # | Prerequisite | State | Needs |
| --- | --- | --- | --- |
| 1 | I-3: spool counters exported in the delivery summary (accessor, unit test, smoke-tool member) | **Done locally** (`99231c9`, 2026-12-22): `DeliveryRuntime::spool_usage()`, unit test `ExportsTheSpoolsCommitStateCountersOfARun`, lab summary schema 1.3 with `delivery.spool`, read by `delivery-lib.sh` and carried into the step record by `run-file-net.sh`. Mac: full build rc 0, `ctest -j1` 953 of 953 passed (2 skipped by design), at memory pressure level 2 under the resource rules of 2026-12-22. **Hosted Linux CI on 2026-12-23**, run [51272671298](https://github.com/officialjwise/AgentForge/actions/runs/51272671298) at `68fc12c`: the Linux-only smoke tool compiled (eBPF compile job, x86-64); `ExportsTheSpoolsCommitStateCountersOfARun` and `forge_sensor_lab_delivery_lib_test` passed with GCC 13 and under ASan, 1,069 of 1,069 tests in each. **Not run in the lab** | A lab window runs it on the ARM64 guest with real binaries |
| 2 | I-4 verification: clang-tidy on the sender files, collector and loopback builds and tests, ASan and UBSan, then the Linux build | Code and fake-clock unit tests done. **Mac checks done** 2026-12-22 on the tree at `0e5eda3`: clang-tidy 18 clean on the sender, collector and delivery files changed; sender 44, collector 17, delivery 69, spool 114 passed; full `ctest -j1` 953 of 953 (2 skipped by design). ASan and UBSan **not run on the Mac** (the Mac sanitizer builds are known blocked). **Hosted Linux CI on 2026-12-23** (run 51272671298 at `68fc12c`): the sender's latency tests (`SamplesSpoolAppendToDurableAckLatency`, `ExcludesRecordsOfAnotherBootFromSpoolAckLatency`) passed with GCC 13, Clang 18, ASan and TSan; clang-tidy 18 passed in both lint shards | Done for hosted CI. Not run in the lab |
| 3 | P-f: `--delivery` in `file-net-capacity` mode | **Written locally** (step schema 1.4, 1.5 since revision 4, `configuration` I1 or I2, a `delivery` member, a 120 s drain; the classifier counts spool, transport, sender and receiver losses, and an unknown value makes a step invalid). Mac tests: classifier 20 new checks, 6 of 6 mutations caught. **First lab run 2026-12-25** (run `20261225T143720Z` at `28f1489`, 1,000 events/s for 10 s, I2): exit 0, harness `result=PASS`, nothing lost at any stage. **The assumption to check was false:** the receiver stored 10,023 events and 16 lifecycle records, while the spool's `sink_accepted` was 10,039, because in delivery mode the collector sequences its own lifecycle records with the data events. The classifier of `28f1489` therefore classed this loss-free step as lossy, and would have classed every I2 repetition the same way. **Corrected before any pilot repetition** (revision 3): the classifier now counts both kinds on both sides (data handed to the sequencer, lifecycle records the collector sequenced, and the receiver's events and lifecycle records), and an I1 step with lifecycle records is invalid. Tests: the real run is loss-free; one lost event, one lost lifecycle record, and one lost event hidden by one extra lifecycle record are each caught; all 27 real I1 steps of the `60fb75a` sweep keep their independent class; 9 planted mistakes in the correction caught. **The independent review of that first correction found two more faults, corrected in revision 4:** (a) the lifecycle side was derived, not counted: an I2 step now carries the collector's own counts from its stop record (step schema 1.5, `health_figures.at_stop`: lifecycle records generated, records normalized, sequenced and exhausted), taken only when that record is in state `stopped`, of the delivered stream's boot ID and epoch, and agrees with the summary's `sequenced`; otherwise the step is invalid, and a schema 1.4 delivery step, such as this run's original record, is invalid. The receiver's lifecycle records must equal the lifecycle records the collector generated. (b) In a capacity step any loss failed the harness's delivery check (exit 1), against "a loss is a result" in section 3: the check now reports counted and marked losses as measured and still fails on the faults listed in section 3. Tests: the run's original record is invalid and the record derived from it and its published health stream is loss-free; the stop-record conditions, exhausted sequence numbers and the counter identities; in the delivery check, a spool loss and a queue drop each with its marker pass, while a gap without a marker, transport loss, a spool not drained and a stop record that disagrees fail; the choice of expectation by mode. Planted mistakes are recorded in the run's README. The run's step record and health stream are in [lab-runs](lab-runs/20261225T143720Z-file-net-capacity-delivery/) | Independent review of the corrected commit; then the lab checkout, Release build digests and preflight at it, a P-f trial at it, and one deliberately overloaded I2 step as a harness check (it must exit 0 and class lossy; it is not a pilot repetition and is reported separately) |
| 4 | A fixed-point interleaved repetition driver implementing section 3's order | **Written locally:** `run-pilot.sh` with its rules in `capacity-pilot-lib.sh`. Mac tests: 46 checks in 6 ledger scenarios (the exact 30-line order, refusals, extras and their cap, the generator-limited boundary at three, stop on a failed repetition and on low disk), mutations caught; `--plan` output equals the library's. `capacity-pilot.test.sh` also ran on Linux in hosted CI (`ci.yml`; run 51381058046 at `28f1489`: 46 passed, 0 failed). **The driver itself has not run in the lab** | Its first lab run: `--plan` and the refusals, then the series |
| 5 | P-a: Release lab build of loader, receiver and tools at the pilot's exact commit, with digests | Built at `22db1d1` on 2026-12-25; that commit is replaced (prerequisite 7). **Not built at the new commit** | A lab window (non-root) |
| 6 | A VM start, and Daniel present for the privileged loader runs | VM start authorized for Session 1 (DEC-1D-202, 2026-12-23). The privileged loader runs need Daniel to type the sudo password | Daniel, for the series |
| 7 | A record of everything sections 3, 5 and 6 ask for (revision 6) | **Not done at `22db1d1`.** Found on 2026-12-29 before any pilot repetition: the I2 latencies, the receiver's CPU, the host samples, W-control, the clock guard per repetition and exact start and end times were not in the record, and the driver could not have finished its first repetition, because it took the terminal away from the sudo prompt. A new, reviewed commit replaces `22db1d1` as the pilot's commit. Its hash is the one in the build record and in every step record | The new commit with its tests and hosted checks, a Release build of it, one overloaded I2 step at it, and the rehearsal of section 3. A date is proposed only when the rehearsal's files hold a real value for every rule of sections 3, 5 and 6 |

## 5. Procedure (guarded; the preflight and the series run only in a window Daniel has picked)

**Resources.** Lab VM: 2 vCPUs, 2,048 MiB, at least 11 GiB free on `/` before the P-f trial and again before the series (corrected in revision 5: the series keeps every event file, 5 repetitions × 2 configurations × 60 s × (1,000 + 2,500 + 6,000) events per second = 5,700,000 events; the P-f run of 2026-12-25 measured 1,226.6 bytes per event, so the series alone writes about 6.5 GiB, and `run-pilot.sh` stops below 2 GiB free; the rest covers the P-f trial, the overloaded I2 step, extra repetitions, and I2's spool and receiver log). The lab's disk image on the Mac can grow by what the lab writes, up to its virtual size: the Mac's free space is checked against that growth too. Mac: memory pressure at level 1 sustained before the start, no Docker, browser or build, AC power. Expected wall time: about 30 repetitions × (60 s load + about 40 s setup and teardown) ≈ **50 minutes**, plus preflight and evidence transfer.

**A. Session 1: start the VM** (authorized by DEC-1D-202; only when the VM is stopped, never a restart of a running guest):

```bash
VBoxManage showvminfo agentforge-lab --machinereadable | grep -E '^VMState='
VBoxManage startvm agentforge-lab --type headless
```

**B. Session 1, non-root preflight** (each step stops the sequence when it fails; outputs to `<private-evidence-store>/evidence/phase-1d-p/<utc>-pilot/`):

| Step | Check | Pass |
| --- | --- | --- |
| B1 | Target: `hostname; uname -m; uname -r; boot_id; df -B1 /` over BatchMode SSH | `agentforge-lab`, `aarch64`, `6.8.0-155-generic`; ≥ 11 GiB free (revision 5) |
| B2 | Package log and toolchain record, compared with the private baseline record of 2026-12-21 (public template `toolchain-baseline-20261221.template.json`) and with the Release build's own record | Only the expected build-path difference; any other change labels the series |
| B3 | Unattended-upgrade timer: `systemctl list-timers apt-daily-upgrade.timer` | Next run outside the pilot window, or the window moves |
| B4 | Historical evidence source check (gate decisions 15.6, phase 1) | Four digests and every item OK |
| B5 | Release build digests equal those recorded at build time (prerequisite 5) | Equal |
| B6 | Clock guard snapshot, before | Exit 0 |
| B7 | Mac: `sysctl kern.memorystatus_vm_pressure_level` = 1 for 60 s; `pmset -g batt` on AC; no Docker or browser process | All hold |

**C. Daniel: the series.** Since revision 6 one start script on the Mac, `python3 native/forge-sensor/tests/lab/pilot-start.py pilot` (`rehearsal` for the rehearsal, `check` to test the conditions only), run from a clean checkout of the pilot's commit, checks every condition of B, waits until the memory level has been 1 for 60 s, says when to type the password, and starts the driver. The command below is what the driver itself needs (interactive, `ssh -t agentforge-lab`, in the checkout of the pilot's commit). The driver of prerequisite 4 runs the 30 repetitions in section 3's order; for each, it calls `run-file-net.sh --mode file-net-capacity --rate <point> --seconds 60 --ring-bytes 4194304 --format json [--delivery]`, which prints every privileged command (`setpriv` with `CAP_BPF` and `CAP_PERFMON` only, and the `bpftool` checks) before sudo prompts. Daniel types the password at sudo's own prompt; it is never read, stored or logged. The driver exists, and its tests run it on the Mac and on Linux in hosted CI with made-up steps. It has not run a real repetition in the lab at this commit. The command, with the pilot's exact commit and its Release build (prerequisite 5):

```bash
ssh -t agentforge-lab 'cd ~/src/AgentForge-1dp-<sha12> && bash native/forge-sensor/tests/lab/run-pilot.sh --purpose pilot --confirm-host agentforge-lab --build-dir ~/agentforge-lab-builds/1dp-<sha12>-release'
```

Its defaults are the pre-registered values (rates 1000,2500,6000; 5 rounds; 60 s; 4 MiB ring; at most 2 extras per cell; 1,000 ppm; stop below 2 GiB free). Before the series, `run-pilot.sh --plan` is run in the lab and its output compared with section 3.

**D. Session 1, after the series:** clock guard after and judge; toolchain after, compared with B2; `bpftool` shows no `af_` program, map or link left (the harness's own check, read from its output); evidence transfer (section 6).

**Recovery.**
- A repetition the harness fails (exit 1): the series stops; the run directory is preserved as is; the cause is diagnosed before any rerun. No repetition is deleted.
- Interrupted series (SSH loss, VM pause, upgrade): the clock guard result labels every affected repetition; completed repetitions are kept; the series restarts from round 1 in a new run directory, and both series are reported.
- Probes left attached after an abort: the harness's cleanup check reports them; Daniel removes them with the commands it prints; nothing is detached by Session 1.
- Disk below 2 GiB during the series: the driver stops before the next repetition; no preserved material is deleted (DEC-1D-154 (7) applies by analogy: report the space needed first).

## 6. Evidence preservation

- Each repetition's run directory stays in `~/agentforge-lab-runs/` on the guest, unmodified.
- After the series: a SHA-256 manifest of every file in the guest, `rsync -a` to `<private-evidence-store>/evidence/phase-1d-p/<utc>-pilot/` on the Mac, the manifest re-checked there, its own digest recorded.
- The record of a repetition includes its step record, `summary.json`, `events.ndjson` (in I2 exported from the receiver's log), `health.ndjson` and, in I2, `lifecycle.ndjson` and `latency.ndjson`. The record of the series also has the guest's host samples and, from the Mac, the host samples, the start conditions, the clock guard's files and the final result. The Mac's own files get a SHA-256 manifest of their own (revision 6).
- Event output files are preserved privately and never committed. The repository gets only the README summary: commands, exit codes, digests, per-repetition figures, PASS, FAIL, NOT RUN and `host_limited`.
- The rules derived in section 3 are committed as a new pre-registration before any 1D-P.3 main measurement runs.

## Revision history

| Revision | Date | Change |
| --- | --- | --- |
| 1 | 2026-12-22 | Pre-registered: three points, design, prerequisites, procedure and preservation; the 1D-P.0 and 1D-P.2 reconciliation (DEC-1D-157 (3) and (4)) |
| 2 | 2026-12-23 | Sections 1, 4 and 5 and the header brought up to date: the hosted Linux CI results of run 51272671298, the VM authority of DEC-1D-202, and the three prerequisites still open. Sections 2 and 3 unchanged; no pilot repetition has run |
| 3 | 2026-12-25 | **A scoring correction made before any pilot repetition.** Reason: the first lab run of prerequisite 3 showed that its stated assumption was false (lifecycle records are counted in the spool's `sink_accepted`), so `capacity-classify.jq` classed a loss-free delivery step as lossy. The classifier was corrected and tested as recorded in section 4 row 3. Sections 2 and 3 are unchanged: the points, rates, repetitions, order and length are the same. The pilot runs at the corrected commit, with a new checkout, Release build digests and preflight |
| 4 | 2026-12-25 | **Round 2 of the scoring correction, still before any pilot repetition.** Reason: the independent review of revision 3's correction found that the lifecycle side was derived rather than counted, and that in a capacity step any delivery loss failed the harness, against section 3's "a loss is a result". Delivery steps now carry the collector's own lifecycle counts from its stop record (step schema 1.5); the delivery check of a capacity step reports counted, marked losses as `MEASURED` and fails only on the faults section 3 names (section 4 row 3). Section 3's throughput metric is made exact (data events delivered over the workload's elapsed time, the same in I1 and I2) and its acceptance text names those faults. Section 1's P-f and driver rows and section 4 row 4 are brought up to date (the P-f lab run of 25 December; the driver's tests ran in hosted CI). The points, rates, repetitions, order and length are unchanged |
| 5 | 2026-12-25 | **The disk space needed, corrected before any pilot repetition.** Reason: the independent review found that the 6 GiB of section 5 rested on the 2026-12-08 sweep (201 MiB of event output), while the series keeps all 5,700,000 events and an event of the 2026-12-25 P-f run takes 1,226.6 bytes (12,294,571 bytes for 10,023 events), about 6.5 GiB in all. Section 5 Resources and step B1 now ask for at least 11 GiB free before the P-f trial and again before the series, and the Mac's free space is checked against the growth of the lab's disk image. Rates, repetitions, order, length, scoring and `--min-free-bytes` are unchanged. Documents only |
| 6 | 2026-12-29 | **A new pilot commit, p99 for information only, and every rule tied to a recorded field; before any pilot repetition.** Only trials of 10 s and overloaded harness checks had been seen, none of them a repetition. Reason: the check before the start found that `22db1d1` did not record everything this document asks for (section 4 row 7). By owner decision of 2026-12-29 (DEC-1D-305, recorded in coordination records not yet published) a new commit adds the missing measurements, p99 is shown with its sample count and not judged, and a rehearsal of the whole script comes first and never counts. Made exact in section 3: W-control's rate, both latencies, CPU per thread, the methods, the limits of `host_limited` and how they are applied, the loss categories, further points a usable pilot must meet, and that extra repetitions count per point and configuration, as the driver already did. The points, rates, repetitions, order, 60 s length, ring and queue are unchanged, and apart from p99, which the owner decided not to judge here, no limit was lowered |
