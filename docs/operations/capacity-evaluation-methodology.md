# ForgeSensor post-integration capacity evaluation: proposed methodology

| Field | Value |
| --- | --- |
| Status | Proposal for owner review. Nothing here has been run; no result exists. Since 2026-12-17 the starting point of Phase 1D-P (DEC-1D-27): proposed amendments A-1 to A-12 are listed in the [Phase 1D-P plan](../planning/phase-1d-p-plan.md) section 6 and are not applied here until Daniel approves them |
| Date | 2026-12-17 |
| Decisions | DEC-1D-11 (objective), DEC-1D-19 (P-3 included), DEC-1D-21 (DC-SEN-023 stays open), DEC-1D-14 (environments), DEC-1D-15 (research alignment) |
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

## 2. Systems under test and baselines

| Configuration | What runs | What it is for |
| --- | --- | --- |
| B0, monitoring off | The workload alone | Reference workload throughput, CPU and latency |
| B1, application-only logging | The workload writes its own structured log of each operation it performs | The cost and completeness of what an application can say about itself. Its log is also the **ground truth** of section 4 |
| B2, uncorrelated multi-source logging | B1 plus an independent host source, with no correlation, no sequence numbers and no loss accounting | What uncorrelated logging gives and misses: completeness, attribution, gaps. The host source is a candidate such as the Linux audit subsystem. Installing it in the lab is a package installation, so it needs Daniel's approval first; until then B2 is **not run**, and is not inferred |
| I1, integrated, output only | Loader with JSON-lines output to a discard sink and to a file | The collection path's capacity without delivery. Comparable with the Phase 1D sweeps |
| I2, integrated with delivery | Loader → pipeline → encrypted spool → sender → TLS → receiver | The product path. This is the system the operating capacity is stated for |

Each configuration runs the same workloads at the same offered rates. Overhead is always reported against B0.

## 3. Workloads

All workloads are synthetic and run in their own transient cgroups. In-scope workloads are in the cgroup allowlist; at least one out-of-scope control is not.

| Workload | Purpose |
| --- | --- |
| W-file | Paced open and close pairs of one synthetic file: the existing `af_lab_workload --rate-opens` |
| W-burst | Unpaced bursts of N opens (`--time-opens`) |
| W-exec | Paced `exec` and exit of a small synthetic program (process records) |
| W-net | Paced TCP connect and close to a local listener (network records) |
| W-mix | W-file, W-exec and W-net together, in separate cgroups (concurrency and attribution) |
| W-control | The same operations from a cgroup outside the allowlist (isolation) |

## 4. Ground truth, kept independent

Each workload writes a **ground-truth manifest** in B1 format: one entry per operation, written by the workload process itself, never derived from the sensor. Each entry holds:

- the workload ID and cgroup;
- the operation type;
- a per-workload operation counter;
- `CLOCK_MONOTONIC` and `CLOCK_REALTIME` timestamps;
- the synthetic path or address;
- the result.

The manifest is the research and test oracle (DEC-1D-15):

- It is stored next to, not inside, the sensor's output.
- The reconciliation tool compares the two.
- Neither the sensor nor the receiver reads the manifest.
- No inference or reconstruction logic uses it.

What the sensor cannot see is excluded from the comparison by rule, never by result. For example, operations the coverage report lists under `not_observed` are excluded.

## 5. Measurements

| Area | Measured as | Source |
| --- | --- | --- |
| Event generation rate | Offered and achieved operations per second (exact counts and elapsed time), with the pacing decision of 11.8.2 (1,000 ppm tolerance, pending approval) | Workload counts |
| Ring-buffer capacity | Records numbered, emitted and lost to reservation per hook group; burst absorbed per ring size | Kernel counters (`rb_reserve_failed`, `seq_allocated`) |
| Queue capacity | Queue drops, high-water mark, time at capacity | Pipeline counters. The queue's `high_watermark` is in health, but the capacity harness does not record it per step yet (prerequisite P-b) |
| Spool capacity | Bytes per stored event, usage over time, drops, markers, loss-ledger entries, terminal reserve use | `SpoolUsage` |
| Receiver throughput | Batches and events stored per second, duplicates, rejections | Receiver state and export |
| Ingestion latency | Kernel event time to receiver storage time | Event time against receiver store time (same guest clock when co-located) |
| Delivery latency | Spool append to acknowledgment | **Not instrumented yet** (DC-SEN-031, prerequisite P-c) |
| CPU | Per thread: producer, consumer, sender, receiver; per syscall cost against B0 (DC-SEN-020) | `/proc/<pid>/task/*/stat`; guest steal from `/proc/stat` |
| Resident memory | Peak and current RSS of the loader and the receiver | `/proc/<pid>/status` (`VmHWM`, `VmRSS`) |
| Disk | State-directory size, segment count, quarantine size, fsync rate | `du`; `SpoolUsage` |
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
  - kernel, BTF digest, toolchain;
  - harness version and workload parameters.

  The harness refuses a stale or unrecorded build.
- **Optimized build.** Release (`-O3 -DNDEBUG`) loader and receiver. The Phase 1D sweeps used Debug, which was measured as 8 to 12 times slower on the serialization path. This is prerequisite P-a.
- **Quiet host.** No builds, tests or other workstreams on the Mac during a run, sleep prevented, AC power. Mac load and power state are sampled, as are guest steal, PSI and vmstat. A trial that overlaps host activity is marked and excluded from the curve.
- **Repetitions and order.** At least three repetitions of each point, interleaved across configurations, so that time-dependent effects spread. More repetitions where a point's spread is wide: a pilot sets the number, and it is recorded with the reason.
- **Rate grid.** A coarse logarithmic grid first, then a bisection between the highest all-loss-free and the lowest any-lossy point, per configuration.
- **Durations.** Sustained steps of minutes, not only 30 s. Bursts of stated size. Outages of stated length.
- **Receiver placement** is recorded. In the lab the receiver shares the guest's two vCPUs, which reduces the collector's capacity; results are labelled co-located.

## 8. Reporting

- **Capacity curves.** Delivered and lost against offered rate, per record type, ring size, configuration (I1, I2) and environment, with every point's repetitions shown, not only a mean.
- **Uncertainty.** Each point reports the median and range of its repetitions. The stated loss-free rate is the highest point at which **every** repetition was loss-free. The next point up is reported with its losses. A bootstrap interval is added where repetitions allow. No extrapolation beyond tested points.
- **Per-stage attribution** of every loss (section 6).
- **Resource tables** (CPU, RSS, disk, fsync, P-3) at each point.
- **Overhead** against B0, with B1 and B2 (when approved) for comparison.
- **Everything else** goes in the evidence README: invalid trials, excluded trials and their reasons, and the raw data with digests.

## 9. Environments, kept separate

| | Local ARM64 lab (now) | Google Cloud x86-64 (future) |
| --- | --- | --- |
| Hardware | VirtualBox guest on an Apple M2: 2 vCPUs, 2 GiB, shared with the host's workload | Not provisioned. Any use needs Daniel's approval naming account, region, scope, duration, spending limit and teardown (DEC-1D-14) |
| Known effects | Host contention and sleep (Phase 1D evidence 2.6); steal time; one virtual disk; receiver co-located | Machine type, CPU generation, hypervisor, noisy neighbours, persistent-disk throughput limits, network between collector and receiver |
| Kernel | 6.8.0-155-generic aarch64 | To be recorded; x86-64 hook differences (for example `open`, `creat`, `unlink`, `rename`) change the record mix |

Results from the two environments are **never pooled or compared as one curve**. Each is reported with its environment record. A cross-environment statement is limited to what both measured. The Mac's portable benchmarks are neither.

## 10. Prerequisites before the first trial

| ID | Prerequisite | Why |
| --- | --- | --- |
| P-a | An optimized (Release) lab build of the loader and receiver in the harness, with digests recorded | Debug figures are not capacity |
| P-b | The capacity harness records the queue's `high_watermark` (already in health) per step and per stall | To tell the ring, producer, queue and consumer apart |
| P-c | Delivery latency (DC-SEN-031), or an external measurement agreed instead | Delivery latency is otherwise unmeasured |
| P-d | Spool counters for commit-state writes, their size and out-of-order entries. `SpoolUsage` counts durable and non-durable acknowledgments, but not these | P-3 |
| P-e | Ground-truth manifests in the workloads, and the reconciliation tool for section 6 | Independent oracle |
| P-f | Delivery mode in the capacity harness (`run-file-net.sh --mode file-net-capacity` with delivery) | I2 |
| P-g | Approval of the pacing tolerance (1,000 ppm), the repetition count after the pilot, and whether B2 is run | Owner decisions |

Each prerequisite is engineering work that Daniel schedules. None is done by this document.

## 11. Outputs and decisions they feed

- A stated loss-free operating capacity, per environment and configuration, with its uncertainty, for the owner to accept or reject as the DC-SEN-023 target.
- Measured inputs for configuration 1.3 production values ([review](collector-config-1.3-review.md)).
- The P-3 measurement, which decides whether acknowledgments need coalescing.
- The crash-window size (DC-SEN-035) and the stop-drain duration at queue capacity (DC-SEN-036).
- The decision on whether a dedicated optimization phase is needed (DEC-1D-12).
