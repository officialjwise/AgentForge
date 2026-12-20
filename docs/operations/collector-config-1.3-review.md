# Collector configuration 1.3: proposed defaults for owner review

| Field | Value |
| --- | --- |
| Status | Proposal for owner review (DEC-1D-22). Nothing here is an approved production threshold |
| Date | 2026-12-17 |
| Code | `feat/forgesensor-transport-spool` from `6f1995e` |
| Scope | The `spool` and `delivery` sections that configuration 1.3 adds, the terminal reserve (DC-SEN-036) and the drain deadline that now bounds the stop record |
| Not in scope | Ring-buffer size, queue capacity and overflow policy, collection policy, loss-handling semantics. They are unchanged, and change only with measurements and Daniel's approval (DEC-1C-31, DEC-1D-11) |

## 1. How to read this

Every default below is a starting value that keeps development and lab runs working. None is derived from a capacity measurement, because none exists yet for the integrated Linux implementation (DC-SEN-023 is open, DEC-1D-21). For each key the table gives:

- the resource it costs;
- what happens when it is exceeded;
- why the value was chosen;
- what would justify a different value.

The measurements that should set production values are named in the [capacity evaluation methodology](capacity-evaluation-methodology.md).

Facts are what the code does or a test measured. Arithmetic examples are labelled as such and are not measurements.

## 2. Spool

| Key | Proposed default | Range | Resource it costs | When it is exceeded | Justification and open point |
| --- | --- | --- | --- | --- | --- |
| `budget_bytes` | 64 MiB | 32 KiB to 2^40; at least `segment_bytes` + 24 KiB | Disk in the state directory. The total disk is budget + quarantine + state files (commit state, loss ledger at most 18 KiB, key, epoch record) | New batches are dropped at append. Each drop episode is bounded by loss markers; ranges that cannot get a marker go to the loss ledger (P-1). `loss.spool` is counted, and health reports `spool_loss` and, if the ledger overflows or cannot be written, `spool_loss_unrecorded` | Small enough for the 2 GiB lab guest and the 8 GiB Mac. How long an outage it bridges is rate × bytes per event; the bytes per event are **not yet measured** on the integrated path. *Arithmetic example only:* at 500 bytes per stored event and 1,000 events/s, 64 MiB holds about 134,000 events, about 2.2 minutes. Production value: from the measured bytes per event and the outage duration the product must bridge, an owner decision |
| `segment_bytes` | 4 MiB | 8 KiB to 64 MiB; at least `max_payload_bytes` + 4 KiB | Granularity of space reclaim: a segment is deleted only when all its records are settled | A batch never spans segments; a full segment is sealed and a new one opened | Sixteen segments in the default budget lets space return in steps of 1/16. Interacts with `max_quarantine_bytes` (section 4) |
| `max_payload_bytes` | 1 MiB | 4 KiB to 16 MiB; at least `batch_max_bytes` | Largest stored record | A record above it is refused | Matches the transport's 1 MiB maximum frame |
| `sync_mode` | `every_batch` | `every_batch` or `interval`; production requires `every_batch` | One fsync per stored batch | n/a | Crash durability of every stored batch (the crash loss window is then the queue and the open batch, DC-SEN-035). The fsync rate is part of P-3's measurement |
| `sync_interval_ms` | 1000 | 1 to 60000; only with `interval` | Records written in the interval may be lost in a crash | n/a | Development only. Not proposed for production |
| `max_quarantine_bytes` | 1 MiB | 0 to 1 GiB | Disk outside the budget | Record copies beyond it are skipped and counted. A whole segment that does not fit fails the spool's open (P-2): the collector does not start, nothing is deleted | **Needs a decision**, see section 4 |
| Terminal reserve (not a key) | 16 KiB | Fixed in 1.3 | Budget that ordinary batches never use | The final records are written into it after the stop drain. If even they do not fit, they are dropped and covered by a spool marker | The largest final record set is **measured** at 12,272 bytes: every hook changed, every stage's loss grown, names at their maximum, smallest batches (`SpoolSink.TheLargestFinalRecordsFitTheTerminalReserve`). That uses 75 % of the reserve. Proposal: keep it fixed. A key would let an operator set it below the measured need |

## 3. Delivery

| Key | Proposed default | Range | Resource it costs | When it is exceeded | Justification and open point |
| --- | --- | --- | --- | --- | --- |
| `batch_max_events` | 1000 | 1 to 100000 | Memory of the open batch | The batch is closed | Bounds an open batch's size in memory and in the crash window. Production value: from the measured per-batch overhead (P-3) |
| `batch_max_bytes` | 512 KiB | 4 KiB to 1 MiB − 1; at most `max_payload_bytes` | Memory of the open batch; one frame | The batch is closed | Half the frame maximum, so a batch never approaches the frame limit |
| `batch_max_delay_ms` | 200 | 1 to 60000 | Latency: an event can wait this long before it is stored as part of a batch | The batch is closed | Sets a floor on end-to-end delivery latency at low rates. It also bounds how much time a crash can take from the open batch. Production value: from measured delivery latency (DC-SEN-031) |
| `in_flight_window` | 16 | 1 to 1024 | Batches sent and not yet acknowledged. The sender also caps their frame bytes at 8 MiB, a fixed sender option | The sender waits for acknowledgments | Throughput over latency: 16 × 512 KiB fits the 8 MiB cap. Production value: from measured receiver throughput and round-trip time |
| `backoff_base_ms`, `backoff_cap_ms`, `backoff_factor` | 500, 30000, 2 | 1 ms to 24 h; base ≤ cap; factor 1 to 10 | Reconnect attempts against an unavailable receiver | n/a | Reaches the cap after about six attempts. Records wait in the spool meanwhile, so the cap trades receiver load against recovery delay |
| `connect_timeout_ms`, `handshake_timeout_ms` | 5000, 5000 | 100 to 300000 | Time one attempt can take | The attempt fails and backs off | Generous for a LAN. Host-name resolution is not bounded by it yet (DC-SEN-033) |
| `heartbeat_interval_ms` | 10000 | 1000 to 60000 | Idle traffic | The receiver ends a silent session after its liveness timeout | Well inside the protocol maximum |
| `host`, `server_name`, `port`, `ca_file`, `cert_file`, `key_file` | Required | As in the README | n/a | Start fails closed | No default can be correct |

## 4. Open point: `max_quarantine_bytes` against `segment_bytes`

**What the code does (P-2, `7de0a00`).** A damaged full segment is moved whole into `quarantine/` and counts against `max_quarantine_bytes`. If it would not fit, the spool's open fails with `capacity_exceeded` and nothing is deleted.

**The consequence of the proposed defaults.** A full segment is up to 4 MiB and the bound is 1 MiB. So the first damaged full segment stops the collector from starting until an operator acts. This fails closed and preserves evidence, but it makes disk damage an availability event. No option below deletes evidence automatically.

| Option | Effect | Cost |
| --- | --- | --- |
| A. Keep 1 MiB | Every damaged full segment needs an operator | Availability. Safest for evidence |
| B. Default `max_quarantine_bytes` to a multiple of `segment_bytes` (for example 2 × 4 MiB), and validate that a non-zero bound is at least `segment_bytes` | One or two damaged segments are quarantined and the collector starts. Later ones fail the open as in A | Up to that much extra disk outside the budget |
| C. Validate only (bound ≥ `segment_bytes` or 0) | Forces the operator to choose explicitly | A configuration that worked before can be refused |

**Recommendation for discussion:** B. It keeps the fail-closed behaviour after a bounded amount of damage and keeps disk use predictable. It is a default change, so it needs Daniel's decision. A value of 0 already means that any quarantined segment fails the open; that is unchanged.

## 5. Shutdown bound and failure semantics (DC-SEN-036)

`pipeline.drain_deadline_ms` (default 2000, unchanged) now bounds two things:

1. The drain and seal before the stop record.
2. If that drain timed out, the final drain in `stop()`. That drain keeps the earlier deadline, so it ends at once.

Otherwise `stop()` takes a fresh deadline. Stopping therefore takes at most two drain deadlines, 4 s with the default, plus closing the sender.

| Situation | Outcome | Observable as |
| --- | --- | --- |
| Healthy storage, queue drains in time | `sensor_stop` is written after every earlier event is stored or counted as lost; its loss includes the queue's outcome | `sensor_stop` with a loss that reconciles |
| Spool full at shutdown | Ordinary batches are dropped and marked; the final records use the terminal reserve | Spool markers, then `sensor_stop` (scenario G of the library test) |
| Drain misses its deadline (sink blocked, storage stalled) | **No** `sensor_stop`: no false clean-shutdown record. Events still queued are counted as `undrained_at_shutdown` | `stop_drain_timeout` in the last health snapshot; the stream ends like a crash |
| Storage fails (write error) | The append fails; the records are dropped and counted | `spool_loss`, and `spool_loss_unrecorded` if the ledger cannot be written |
| Abrupt termination (SIGKILL) | No stop record; the crash window is lost unmarked (DC-SEN-035) | No `sensor_stop`; the next run starts a new epoch |

**Proposal:** keep 2000 ms until the capacity tests measure how long the drain takes at the queue's capacity on the integrated path. A longer deadline turns fewer timeouts into crash-like endings, but it delays a supervisor's restart.

## 6. What the owner is asked to decide

1. Whether the spool and delivery defaults of sections 2 and 3 stay as development defaults until the capacity evaluation produces measured values. Recommended: yes.
2. The `max_quarantine_bytes` option of section 4.
3. Whether the 16 KiB terminal reserve stays fixed, not a configuration key. Recommended: yes.
4. Whether `drain_deadline_ms` stays at 2000 until measured. Recommended: yes.

No production threshold is proposed. Production values follow from the measurements in the methodology and an owner decision.
