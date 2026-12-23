# ForgeSensor capacity evaluation: per-stage instrumentation proposal

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

| Field | Value |
| --- | --- |
| Status | **Proposal**, for Daniel's review with the 1D-P.0 approval. Implementation started under DEC-1D-149 (acceptance remains Daniel's): I-4 in `ffc8c43`; I-1 and I-2 as `tests/lab/capacity-health.jq` in `f1eac65` (portable tests 34 of 34 on the Mac), wired into `run-file-net.sh` in `019f82d` (step schema 1.3), not yet run on lab data; I-3 not started |
| Slice | 1D-P.0 deliverable; implemented in 1D-P.2 |
| Covers | Capacity methodology A-6 (per-stage throughput), P-b (queue high-water mark per step), P-c (delivery latency, DC-SEN-031), P-d (commit-state counters, P-3) |
| Base | `feat/1d-p-0` at `106aeb9` |
| Sources | [Capacity methodology](capacity-evaluation-methodology.md) sections 5, 6 and 10; `src/health.cpp`; `linux/tools/forge_sensor_smoke.cpp`; `tests/lab/capacity-classify.jq`; `spool/include/agentforge/sensor/spool/spool.hpp` |

## 1. Rule

**Losses are counted only from exact totals.** Exact totals are the step summary's end-of-step counters, the receiver export and the ground truth. Interval samples from the health stream show *when* and *where* a stage saturated. They are never added up into a loss figure, and they never replace a total in the stage identities of methodology section 6. A sampled figure is labelled `sampled` with its interval.

## 2. What each stage already counts

Each capacity step is one loader run (`run-file-net.sh --mode file-net-capacity`). It writes the step summary (`capacity-step.json`, its `sensor_counters`) and a health record per interval (`health.ndjson`, `--health-interval-ms`, 1,000 ms by default). Cumulative counters start at zero for each step.

| Stage (A-6) | Exact end-of-step total | Interval sample (health) | Gap |
| --- | --- | --- | --- |
| Kernel emission | `kernel_groups.seq_allocated`; per group `emitted`, `rb_reserve_failed`, `store_failed`, `track_failed`; `kernel_counters` for process records | The same group counters | None |
| Consumer (ring read) | `source_counters.received`, `dropped_at_source`, `malformed`; `kernel_seq_gaps` | Queue `pushed` (consumer output) | None |
| Queue | `pipeline.sequenced`, `queue_dropped` | `capacity`, `depth`, `high_watermark` (maximum since start), `pushed`, `popped`, `dropped_newest`, `dropped_oldest`, `block_timeouts` | **P-b:** the step summary does not carry `high_watermark`, and the harness does not read it |
| Sink | `pipeline.sink_accepted`, `sink_rejected` | Health `stages.sink` | To confirm in the lab that the health record's sink counters equal the summary's at the last sample |
| Spool append (I2) | Delivery summary: `spool_loss`; no append count | Health `spool`: bytes, records pending, oldest age | **P-d export:** `appended_batches`, `durable_acks` and the new commit-state counters are in the spool's own usage, not in any output |
| Commit state (P-3) | None before `106aeb9` | None | **P-d:** counted at the spool since `106aeb9`, not exported yet |
| Sender | Delivery summary `sender`: `batches_sent`, `durable_acks`, `reconnects`, `settle_failures`, `pending_records` and others | Health `delivery`: `batches_sent`, `batches_acked`, `retries`, `reconnects`, `ack_latency`, `end_to_end_latency` | None for counts |
| Delivery latency | None | `ack_latency` (send to acknowledgment) and `end_to_end_latency` (observation to acknowledgment), as p50, p95 and p99 over a sliding window | **P-c:** spool append to acknowledgment, as DC-SEN-031 defines it, is not measured |
| Receiver store | Receiver export: events and batches stored, duplicates, rejections | None | None for counts. Ingestion latency comes from event time against store time, on the guest clock |

## 3. Proposed changes

Each change is measurement only: no default, format of a published contract, semantic or security property changes. **Health and wire contracts stay unchanged.** New figures go into the lab tool's step summary and the harness's step record, which are test outputs.

| ID | Change | Where | Environment | Test |
| --- | --- | --- | --- | --- |
| I-1 (P-b) | The harness copies the last health record's `queue.high_watermark` and `queue.capacity` into the step record. It derives a sampled `time_at_capacity_ms`: the number of health samples with `depth == capacity`, times the interval, labelled `sampled` | `tests/lab/run-file-net.sh`, a new `capacity-health.jq` | Portable (jq tests on the Mac with fixture health streams); the lab for real runs | Fixture streams: no saturation, saturation in the middle, a missing record, a malformed counter (invalid, never zero) |
| I-2 (A-6) | Per-stage rates per interval from the health stream: the difference of consecutive cumulative counters over their time difference, for kernel emitted, queue pushed and popped, sink accepted and sender batches acknowledged. Reported as p50 and maximum per step, labelled `sampled`. A counter that goes down, or a missing sample, makes that series invalid | `capacity-health.jq` | Portable, as I-1 | Fixtures, as I-1, plus a counter reset |
| I-3 (P-d export) | The delivery summary gains a `spool` member with `appended_batches`, `durable_acks`, `non_durable_acks` and the six `commit_state_*` counters, as decimal strings (DEC-0B-09). The harness records them, and per step the commit-state writes per acknowledgment and bytes per write | `linux/tools/forge_sensor_smoke.cpp` (Linux only), and an accessor on `collector::DeliveryRuntime` (portable) | The accessor and its unit test on the Mac; the tool compiles in the lab or in CI | A unit test of the accessor; the lab's delivery check gains the new member |
| I-4 (P-c) | Spool append to acknowledgment: at each durable acknowledgment the sender takes the record's spool creation time (`created_monotonic_ns`, already in the record's metadata) from the acknowledgment time on the same monotonic clock. It keeps a `LatencySummary` like `ack_latency`. Reported in the delivery summary, not in health. A record created in an earlier boot is not sampled, because its monotonic domain differs; the count of such records is reported | `sender/` (portable) | The Mac (sender unit tests with a fake clock), then the lab | Fake clock: known append and acknowledgment times give exact percentiles; an earlier-boot record is excluded and counted; a resent record counts once, at its first durable acknowledgment |

**Order:** I-4 and the I-3 accessor first (portable, now). Then I-1 and I-2 (portable jq, now). The I-3 tool change and the lab checks follow in a lab window.

## 4. What this does not decide

- Whether the health contract later carries any of these figures. That would be an additive health version, which needs Daniel's approval.
- The sampling interval for the main measurements. The default 1,000 ms stays unless the pilot shows it hides saturation; any change is recorded before the main measurements, with the pre-registration (methodology section 7.1).
- Profiling (1D-P.4), which needs its own approvals.
