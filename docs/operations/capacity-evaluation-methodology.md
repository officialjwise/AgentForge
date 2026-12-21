# ForgeSensor post-integration capacity evaluation: methodology

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

| Field | Value |
| --- | --- |
| Status | **Revision 2: revision 1 approved by Daniel on 2026-12-21, with the 1D-P.0 decisions applied (DEC-1D-124).** Revision 1 applied amendments A-1 to A-12 of the [Phase 1D-P plan](../planning/phase-1d-p-plan.md) section 6 (DEC-1D-58), the plan's 1D-P rules (section 13) and toolchain requirements (section 14), and the gate report's pause guard (item 16). Revision 2 adds the decisions of section 10, the variability rules of section 7.1 (thresholds other than the approved provisional 5% frozen after the pilot, before the main measurements) and event-level ground truth (section 4). Nothing here has been run; no result exists |
| Date | 2026-12-17; revision 1 2026-12-21 |
| Decisions | DEC-1D-11 (objective), DEC-1D-19 (P-3 included), DEC-1D-21 (DC-SEN-023 stays open), DEC-1D-14 (environments), DEC-1D-15 (research alignment), DEC-1D-27 and DEC-1D-28 (Phase 1D-P and its constraints), DEC-1D-58 (A-1 to A-12), DEC-1D-60 (1D-P rules), DEC-1D-89 (toolchain), DEC-1D-120 (clock) |
| Register | DC-SEN-020, DC-SEN-023, DC-SEN-026 (P-3), DC-SEN-031, DC-SEN-035 |
| Builds on | Phase 1D evidence section 2.8 (the method proposed after the corrected sweep) and linux-validation.md section 11.8 (the capacity harness) |

## 1. Purpose and rules

The evaluation measures, for the integrated collector on stated hardware, the rates and conditions under which **every record the kernel numbered reaches the receiver**, and how loss arises beyond them. The integrated collector is the Linux loader, its pipeline, the encrypted spool, the sender and the TLS transport to the receiver.

Daniel's objective (DEC-1D-11) is 100 % capture, with zero silent losses, within a substantial, experimentally validated operating capacity. The evaluation produces the measurements from which that operating capacity, and any default change, are decided. It does not set them.

Rules:

- **No invented thresholds.** The evaluation reports measured curves and their uncertainty. Targets are derived from them by an owner decision.
- **No lossless claim without evidence.** "Loss-free" is a measured property of a stated configuration, workload, rate and environment. It never extends to untested conditions.
- **Mock throughput is not capacity** (DEC-1D-21). The mock collector, the loopback tests and the portable benchmarks are functional evidence only.
- **No default changes during the evaluation.** Ring size, queue capacity and policy, collection policy and loss handling stay at their configured values. Experimental values are only those approved for measurement (DEC-1D-08: rings of 256 KiB, 1 MiB and 4 MiB).
- **Privileged steps** run as before: Daniel runs each loader command himself after being asked. Claude does not use `sudo`.
- **Synthetic data only.** No real customer information, credentials, private repository content or model conversations (DEC-1D-15).
- **No trade against guarantees** (DEC-1D-28, plan section 13.4). No measurement or optimization weakens loss accounting, integrity, attribution, encryption or authentication. There is no plaintext transport mode, and none is added for measurement (A-9).

## 2. Systems under test and baselines

| Configuration | What runs | What it is for |
| --- | --- | --- |
| B0, monitoring off | The workload alone | Reference workload throughput, CPU and latency |
| B1, application-only logging | The workload writes its own structured log of each operation it performs | The cost and completeness of what an application can say about itself. Its log is also the **ground truth** of section 4 |
| B2, uncorrelated multi-source logging | B1 plus an independent host source, with no correlation, no sequence numbers and no loss accounting | What uncorrelated logging gives and misses: completeness, attribution, gaps. The host source is a candidate such as the Linux audit subsystem. Installing it in the lab is a package installation, so it needs Daniel's approval first. **Deferred** (DEC-1D-124): B2 is **not run** in this evaluation, and nothing about it is inferred |
| I1, integrated, output only | Loader with JSON-lines output to a discard sink and to a file | The collection path's capacity without delivery. Comparable with the Phase 1D sweeps |
| I2, integrated with delivery | Loader → pipeline → encrypted spool → sender → TLS → receiver | The product path. This is the system the operating capacity is stated for |

Each configuration runs the same workloads at the same offered rates. Overhead is always reported against B0.

### 2.1 Historical reference H-0 (A-1)

H-0 is run `20261208T163903Z-file-net-capacity` at `60fb75a`: Debug, `file-net-capacity` mode with file output (I1), 4 MiB ring, a queue of 4,096 records with drop-newest, one 30 s run at 20,000 opens/s on a loaded host on battery. About 40.6% of the records were captured, and every loss was counted at the queue. Its full description is in the plan, section 3.

- A result is compared with H-0 only for the same workload and configuration: mode, output, ring, queue, duration, build type and environment class.
- A Release result is a different experiment. It is reported beside H-0, never as an improvement over it.
- I2 has its own reference curve.
- 1D-P.1 answers whether the current code improves, maintains or worsens H-0, by an A/B reproduction in one session: `60fb75a` against the Phase 1D merge commit, the same build type and interleaved repetitions.

## 3. Workloads

All workloads are synthetic and run in their own transient cgroups. In-scope workloads are in the cgroup allowlist; at least one out-of-scope control is not.

| Workload | Purpose |
| --- | --- |
| W-file | Paced open and close pairs of one synthetic file: the existing `af_lab_workload --rate-opens` |
| W-burst | Unpaced bursts of N opens (`--time-opens`). The historical burst `--time-opens 20000` is a fixed burst point in every environment (A-4) |
| W-exec | Paced `exec` and exit of a small synthetic program (process records) |
| W-net | Paced TCP connect and close to a local listener (network records) |
| W-mix | W-file, W-exec and W-net together, in separate cgroups (concurrency and attribution) |
| W-control | The same operations from a cgroup outside the allowlist (isolation) |
| W-real (plan section 13.5) | A realistic AI engineering workload class (register DC-VAL-001). **An independent experimental series under 1D-P.6** (DEC-1D-124), not part of the 1D-P.3 curves. Its results are never pooled with the synthetic workloads |

## 4. Ground truth, kept independent

Each workload writes a **ground-truth manifest** in B1 format: one entry per operation, written by the workload process itself, never derived from the sensor. Each entry holds:

- the workload ID and cgroup;
- the operation type;
- a per-workload operation counter;
- `CLOCK_MONOTONIC` and `CLOCK_REALTIME` timestamps;
- the synthetic path or address;
- the result;
- where the workload permits, the operation's **identity**: facts the workload knows from its own system calls, independently of the sensor (the PID and thread ID of an open, the child's PID of an exec and exit, the local port and peer of a connection).

The manifest is the research and test oracle (DEC-1D-15):

- It is stored next to, not inside, the sensor's output.
- The reconciliation tool compares the two.
- Neither the sensor nor the receiver reads the manifest.
- No inference or reconstruction logic uses it.

What the sensor cannot see is excluded from the comparison by rule, never by result. For example, operations the coverage report lists under `not_observed` are excluded.

**Internal reconciliation is not ground truth** (plan section 13.1). The seven identities of section 6 show that the sensor accounts for what it saw. Only the manifest shows what it missed before a record was numbered. A trial without a usable manifest is reported as such, and it never states capture completeness.

**Count level is not event level** (DEC-1D-124). Equal counts show that the numbers agree, not that each operation was captured: a lost event and a duplicate of another cancel out. A count-level comparison is therefore never presented as proof of event-level completeness. Where every operation of a kind carries an identity, the tool matches each expected event to one sensor event by identity. It reports missing, duplicate and unexpected events, and names a *compensating omission*, a miss that a count comparison would hide. Duplicate and unexpected events, and records repeated under one sequence, make the trial invalid. Each report states its comparison level (`event_level`, `count_level` or `mixed`), and claims completeness only when every compared kind was matched by identity. Generators record identities wherever they can, and give each operation a distinct path or local port so that identities are unambiguous.

The manifest's format and the reconciliation tool are prerequisite P-e (section 10): [GROUND-TRUTH.md](../../native/forge-sensor/tests/lab/GROUND-TRUTH.md), format 1.1 with identity version 1.

## 5. Measurements

| Area | Measured as | Source |
| --- | --- | --- |
| Event generation rate | Offered and achieved operations per second (exact counts and elapsed time), with the pacing decision of 11.8.2 (1,000 ppm tolerance, pending approval, P-g) | Workload counts |
| Generator classification (A-2) | Each step is `met` (achieved within the pacing tolerance), `generator_limited` (the workload could not offer the rate) or `host_limited` (host activity marked the trial). Only `met` steps count. A `generator_limited` step proves nothing about the sensor at that rate and never passes | Workload counts; host samples |
| Ring-buffer capacity | Records numbered, emitted and lost to reservation per hook group; burst absorbed per ring size | Kernel counters (`rb_reserve_failed`, `seq_allocated`) |
| Queue capacity | Queue drops, high-water mark, time at capacity | Pipeline counters. The queue's `high_watermark` is in health, but the capacity harness does not record it per step yet (prerequisite P-b) |
| Spool capacity | Bytes per stored event, usage over time, drops, markers, loss-ledger entries, terminal reserve use | `SpoolUsage` |
| Receiver throughput | Batches and events stored per second, duplicates, rejections | Receiver state and export |
| Ingestion latency | Kernel event time to receiver storage time | Event time against receiver store time (same guest clock when co-located) |
| Delivery latency | Spool append to acknowledgment | **Not instrumented yet** (DC-SEN-031, prerequisite P-c) |
| Latency percentiles (A-10) | p50, p95, p99 and maximum per step for each latency above, with the clock source and its uncertainty | As above |
| Per-stage throughput (A-6) | Records per second at each stage: kernel emission, consumer, sink, spool append, sender, receiver store. Also sender reconnects and retries | Stage counters sampled per step |
| CPU | Per thread: producer, consumer, sender, receiver; per syscall cost against B0 (DC-SEN-020) | `/proc/<pid>/task/*/stat`; guest steal from `/proc/stat` |
| Resident memory | Peak and current RSS of the loader and the receiver | `/proc/<pid>/status` (`VmHWM`, `VmRSS`) |
| Disk | State-directory size, segment count, quarantine size, fsync rate | `du`; `SpoolUsage` |
| Write amplification (A-8) | Bytes written to the state directory per byte of event payload; fsyncs per batch | Block-layer or `/proc/<pid>/io` write bytes against payload bytes; spool counters |
| TLS cost (A-9) | CPU share of the record layer, by profiling, and a record-layer microbenchmark. Never by switching encryption off | Profiler; microbenchmark |
| Long-duration stability (A-5) | RSS, disk and spool size sampled over at least one hour at a rate inside the measured envelope; growth reported as a slope with its interval | `/proc`; `du`; `SpoolUsage` |
| Pause and clock guard (gate report item 16) | Before and after each trial: the VM state and its change time, the guest boot ID, guest suspend (boottime minus monotonic) and the guest's time kept against the Mac's sleep-inclusive clock. A trial with a pause inside it is **invalid**. Monotonic intervals are used only within one boot with no pause; a pause is excluded by the guard, never corrected | `native/forge-sensor/tests/lab/clock-guard.py` |
| P-3 (DC-SEN-026) | Commit-state writes per acknowledgment, commit-state size, out-of-order entries, fsync per acknowledgment | Spool counters; prerequisite P-d where missing |
| Concurrency and backpressure | W-mix at combined rates; queue and spool behaviour when the receiver is slower than the source | All of the above per workload |
| Outage and recovery | Receiver stopped for T seconds at rate R: spool growth, whether the budget held, drain time after return, loss markers | Spool, sender and receiver counters |
| Restart and replay | Collector SIGTERM and SIGKILL under load. Records resent, duplicates recognized, the crash window (DC-SEN-035), the stop record (DC-SEN-036) | Receiver export; ground truth |
| Evidence completeness | Ground-truth operations matched to received events, per type and workload | Reconciliation (section 6) |
| Integrity | Spool authentication failures, receiver log verification, export digests, stream nonce and epoch checks | Spool and receiver reports |
| Workload isolation | Events from W-control must be zero | Received events against the control's manifest |
| Cross-workload attribution | Each received event's workload must equal the manifest's workload. Misattributions and unattributed events are counted | Received events against the manifests |
| Overhead | Workload throughput, latency and CPU under I1 and I2 against B0 | Workload's own timing |

## 6. Stage-by-stage loss reconciliation

Each trial must satisfy every identity below. If any one fails, the trial is **invalid**, not lossy:

1. Ground truth → kernel. Observable operations equal records numbered, plus operations filtered in the kernel by rule, such as `write_intent_only`.
2. Kernel: numbered = emitted + lost at reservation, per hook group.
3. Userspace intake: received = parser accepted + rejected; sequenced = sink accepted + queue dropped + sink rejected (the existing identities of 11.8).
4. Spool: sink accepted = stored + spool-dropped. Every spool drop is covered by a marker or a ledger entry. Unmarked loss must be zero, or the trial reports `spool_loss_unrecorded`.
5. Transport: stored = settled + still pending at the end. Settled = acknowledged + covered by HELLO_ACK (DC-SEN-027).
6. Receiver: stored events form contiguous coverage per stream. Gaps are covered by loss markers, and there are no unexplained gaps.
7. Ground truth → receiver: every observable operation is either received, or attributed to exactly one counted loss stage.

A trial is **loss-free** only if every loss counter at every stage is zero and identity 7 matches every operation. Otherwise it is **lossy**, and it names each stage and count.

## 7. Design of trials

- **Version pinning.** Each trial records:
  - commit SHA, build type and binary digests;
  - configuration document and its digest;
  - kernel, BTF digest, toolchain: the exact package versions of the compiler, binutils, libbpf, libelf, clang and LLVM, CMake and Ninja, the vcpkg commit and the absolute build path (plan section 14), from `native/forge-sensor/tests/lab/toolchain-record.py`;
  - harness version and workload parameters.

  The harness refuses a stale or unrecorded build.
- **Toolchain changes** (plan section 14, DEC-1D-89).
  - Before comparing two builds, `dpkg.log` is read for changes since the earlier one. A comparison across a toolchain change is labelled as such, never presented as a reproduction.
  - Byte-level equivalence is tested only between builds at the same absolute path under the same toolchain.
  - A baseline and an optimized build use one toolchain: if it changed, both are rebuilt before the comparison.
  - Unattended security upgrades stay enabled. Each trial series records their state and next scheduled run, and a series an upgrade interrupts is restarted or labelled.
  - Packages are not pinned (DEC-1D-124): the toolchain is recorded and checked as above, and a change is detected rather than prevented.
- **Optimized build.** Release (`-O3 -DNDEBUG`) loader and receiver. The Phase 1D sweeps used Debug, which was measured as 8 to 12 times slower on the serialization path. This is prerequisite P-a.
- **Quiet host.** No builds, tests or other workstreams on the Mac during a run, sleep prevented, AC power. Mac load and power state are sampled, as are guest steal, PSI and vmstat. A trial that overlaps host activity is marked `host_limited` and excluded from the curve. Concurrent development sessions (DEC-1D-119) are paused or idle for the duration. The pause and clock guard runs before and after each trial (section 5).
- **Repetitions and order.** At least three repetitions of each point, interleaved across configurations, so that time-dependent effects spread (DEC-1D-124). More repetitions where a point's variability exceeds the rules of section 7.1. A pilot sets the final numbers, which are recorded with the reason.
- **Rate grid.** A coarse logarithmic grid first, with 1,000, 5,000, 10,000, 20,000, 50,000 and 100,000 events/s always among its points where the generator achieves them (A-3). These are measurement points, not thresholds (DEC-1D-28). Then a bisection between the highest all-loss-free and the lowest any-lossy point, per configuration.
- **Durations.** Sustained steps of minutes, not only 30 s. At least one step of one hour or more for long-duration stability (A-5). Bursts of stated size, the historical burst among them (A-4). Outages of stated length.
- **Profiling (A-7).** 1D-P.4 samples CPU per thread, allocations and lock contention. Each profile records the tool, its version, the privileges it used and its own overhead, so that profiles before and after an optimization are comparable. A profiler that needs privileges, or a package install, needs Daniel's approval each time.
- **Receiver placement** is recorded. In the lab the receiver shares the guest's two vCPUs, which reduces the collector's capacity; results are labelled co-located.

### 7.1 Pilot, variability and escalation (DEC-1D-124)

**Pilot.** Five repetitions at each of three representative points, chosen and recorded before the pilot runs:

- a low point (1,000 events/s);
- a middle point;
- a point near saturation, just below the highest rate H-0 showed loss-free.

It uses the trial design above, with the same build, configuration and interleaving. The pilot's results set the final repetition and escalation rules. They are **pre-registered** in `docs/evidence/phase-1d-p/` before the main measurements start, and are not changed after any main measurement is seen. Pilot repetitions are reported, and not pooled into the curves.

Each metric family has its own rule, because one statistic does not fit all of them:

- **Throughput and CPU.** The coefficient of variation (standard deviation over mean) across a point's repetitions. Provisional threshold: **5%**. Above it after three repetitions, the point is escalated to five. Above it after five, the point is reported as `high_variability`, with every repetition, and the cause is investigated before it bounds a capacity claim.
- **Latency.** No coefficient of variation, because tail percentiles are not means. Each repetition reports p50, p95 and p99 with its sample count. A repetition with too few samples for its p99 to rest on several observations reports no p99; the minimum count is set by the pilot. Variability is the spread of each percentile across repetitions, relative to its median. The escalation threshold is set from the pilot, and is separate for p99, which varies most near saturation.
- **Loss.** Not a continuous measure near saturation: a repetition is loss-free or it is not, and its losses are counted by category: exact, lower bound, unknown, or possible unrecorded loss. These are never summed into one figure. A point whose repetitions disagree is escalated to five repetitions. The stated loss-free rate still needs **every** repetition loss-free (section 8). A disagreeing point is reported as lossy, with the split.
- **Pacing.** The achieved rate within **1,000 ppm** of the offered rate (DEC-1D-124). A repetition outside it is invalid for its point, and is reported and repeated, never adjusted.

## 8. Reporting

- **By build (A-11).** Release, Debug and sanitizer results are in separate tables. Only Release results state capacity.
- **Reporting categories** (plan section 13.2), separately for every trial: offered workload; workload actually generated; eligible events; observed events; intentionally excluded events (policy, redaction drops, filtered scope); lost events, by stage; durably delivered events; independently verified events (matched to the manifest). No figure is derived silently from another.
- **Capacity curves.** Delivered and lost against offered rate, per record type, ring size, configuration (I1, I2) and environment, with every point's repetitions shown, not only a mean.
- **Uncertainty.** Each point reports the median and range of its repetitions. The stated loss-free rate is the highest point at which **every** repetition was loss-free. The next point up is reported with its losses. A bootstrap interval is added where repetitions allow. No extrapolation beyond tested points.
- **Per-stage attribution** of every loss (section 6).
- **Resource tables** (CPU, RSS, disk, fsync, P-3) at each point.
- **Overhead** against B0, with B1 and B2 (when approved) for comparison.
- **Four separate results** in the 1D-P.9 report (plan section 13.3): product readiness, forensic reliability, research validity and performance capacity, each against its own criteria. Meeting one never implies another.
- **Everything else** goes in the evidence README: invalid trials, excluded trials and their reasons, and the raw data with digests.

## 9. Environments, kept separate

| | Local ARM64 lab (now) | Google Cloud x86-64 (future) |
| --- | --- | --- |
| Hardware | VirtualBox guest on an Apple M2: 2 vCPUs, 2 GiB, shared with the host's workload | Not provisioned. Any use needs Daniel's approval naming account, region, scope, duration, spending limit and teardown (DEC-1D-14) |
| Known effects | Host contention and sleep (Phase 1D evidence 2.6); steal time; one virtual disk; receiver co-located | Machine type, CPU generation, hypervisor, noisy neighbours, persistent-disk throughput limits, network between collector and receiver |
| Kernel | 6.8.0-155-generic aarch64 | To be recorded; x86-64 hook differences (for example `open`, `creat`, `unlink`, `rename`) change the record mix |

**Cloud environment record (A-12).** Each x86-64 cloud run records the machine type, the CPU platform (pinned where the family varies), kernel and BTF digest, disk type and size, region and zone, and the receiver's placement.

Results from the two environments are **never pooled or compared as one curve**. Each is reported with its environment record. A cross-environment statement is limited to what both measured. The Mac's portable benchmarks are neither.

## 10. Prerequisites before the first trial

| ID | Prerequisite | Why |
| --- | --- | --- |
| P-a | An optimized (Release) lab build of the loader and receiver in the harness, with digests recorded | Debug figures are not capacity |
| P-b | The capacity harness records the queue's `high_watermark` (already in health) per step and per stall | To tell the ring, producer, queue and consumer apart |
| P-c | Delivery latency (DC-SEN-031), or an external measurement agreed instead | Delivery latency is otherwise unmeasured |
| P-d | Spool counters for commit-state writes, their size and out-of-order entries. `SpoolUsage` counts durable and non-durable acknowledgments, but not these | P-3 |
| P-e | Ground-truth manifests in the workloads, and the reconciliation tool for section 6 | Independent oracle. **Tool done locally:** format 1.1 with event-level matching, on `feat/1d-p-0`; the workloads' manifests come with P-k |
| P-f | Delivery mode in the capacity harness (`run-file-net.sh --mode file-net-capacity` with delivery) | I2 |
| P-g | Approval of the pacing tolerance (1,000 ppm), the repetition count after the pilot, and whether B2 is run | Owner decisions. **Decided** (DEC-1D-124): 1,000 ppm; at least three repetitions, with the pilot and rules of section 7.1; B2 deferred |
| P-h | A recorded lab toolchain baseline (plan section 14) | Comparisons across a toolchain change. **Done locally:** the private baseline record of 2026-12-21 (public template `toolchain-baseline-20261221.template.json`) on `feat/sensor-gate-prerequisites` |
| P-i | The pause and clock guard (section 5) | Invalid trials. **Done locally:** `clock-guard.py`, with its test |
| P-j | Workload attribution checked in every harness mode (DC-VAL-004) | Attribution. **Done locally** |
| P-k | The W-exec, W-net and W-mix generators with manifests (section 3) | The record mix beyond files. **Done locally, portable:** `af_capacity_workload` (W-file, W-exec, W-net; W-mix as three instances) and `af_exit0`, tested on macOS without a sensor; the lab build is prepared, not run; the harness integration is 1D-P.2 |

Each prerequisite is engineering work that Daniel schedules. None is done by this document; the "done locally" notes record work on unpushed branches (DEC-1D-116).

**1D-P.0 decisions,** all decided by Daniel on 2026-12-21 (DEC-1D-124):

1. Pacing tolerance: 1,000 ppm.
2. Repetitions: at least three, with a five-repetition pilot at three points. Final rules are pre-registered after the pilot (section 7.1).
3. B2: deferred.
4. Toolchain: recorded and checked, not pinned.
5. W-real: an independent experimental series under 1D-P.6.


## 11. Outputs and decisions they feed

- A stated loss-free operating capacity, per environment and configuration, with its uncertainty, for the owner to accept or reject as the DC-SEN-023 target.
- Measured inputs for configuration 1.3 production values ([review](collector-config-1.3-review.md)).
- The P-3 measurement, which decides whether acknowledgments need coalescing.
- The crash-window size (DC-SEN-035) and the stop-drain duration at queue capacity (DC-SEN-036).
- The decision on whether a dedicated optimization phase is needed (DEC-1D-12).

## Revision history

| Revision | Date | Change |
| --- | --- | --- |
| 0 | 2026-12-17 | Proposal |
| 1 | 2026-12-21 | A-1 to A-12 applied (DEC-1D-58); plan sections 13 and 14 and the gate report's pause guard applied; prerequisites P-h to P-k added; the open 1D-P.0 decisions listed. Draft for Daniel's 1D-P.0 approval |
| 2 | 2026-12-21 | Revision 1 approved (DEC-1D-124). The 1D-P.0 decisions applied (sections 2, 3, 7 and 10). Section 7.1 added: the pilot and the per-metric variability rules, with thresholds other than the provisional 5% left to the pilot and its pre-registration. Section 4 adds event-level ground truth |
