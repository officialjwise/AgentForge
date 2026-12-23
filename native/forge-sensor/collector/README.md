# ForgeSensor collector delivery composition (Phase 1D)

Status: Phase 1D implementation, portable and loopback tests only (ADR-0023 decisions 4, 5 and 12; [protocol](../../../packages/contracts/transport/sensor-transport-v1.md)). Library `agentforge::sensor_collector`, namespace `agentforge::sensor::collector`. Merged as `ca951cc`; run against the live kernel source in the Phase 1D delivery runs and baseline run 5 on the ARM64 lab (loopback test receiver, development PKI), each accepted within its scope (updated 2026-12-21).

The collector is one process (ADR-0023 decision 12: one process now, a split later). `DeliveryRuntime` connects the parts that already exist and each keep their own accounting: the pipeline's [delivery output](../delivery/README.md) (stream epochs, encrypted spool, `SpoolSink`), the [sender](../sender/README.md) that drains the spool, and the [TLS 1.3 connector](../tls/README.md) with mutual authentication. It changes no ring buffer, queue, collection policy or loss handling.

```text
pipeline -> LiveStreamSink -> SpoolSink -> spool -> Sender -> Connector (TLS) -> receiver
                 |                           |         ^
                 +-- set_live_stream --------|---------+
                           SpoolSignal -> bridge thread -> Sender::notify()
                           Sender::status() -> bridge thread -> TransportStateBoard -> health 1.3
```

## A run

The calls must come in this order; a call out of order fails with `invalid_state`:

```cpp
auto runtime = DeliveryRuntime::open(config, {file_system, clock, ids, random});  // TLS files, epochs, spool
auto options = runtime.value()->pipeline_options(PipelineOptions::from_config(config));
runtime.value()->start();                       // the sender, then the bridge thread
// pipeline with runtime->sink() and &runtime->health(); start ... stop (final flush)
runtime.value()->drain(std::chrono::seconds{10});  // optional: wait until nothing is pending
runtime.value()->stop();                        // the bridge, then the sender (bounded by stop_timeout)
runtime.value()->close();                       // the delivery output
```

- **Fails closed.** `open()` sets up the TLS client first. The CA, the certificate and the key must load and match, and the key must be a regular file owned by the process's user, with no group or other permissions. Only then does it open the epoch store and the spool in the state directory. A collector configured for delivery that cannot open any of them does not start, and never falls back to another output. A configuration without both `spool` and `delivery` sections is refused.
- **One stream at a time.** `pipeline_options()` creates the sender with the run's first stream (collector ID, boot ID, first epoch). `LiveStreamSink` sits in front of `SpoolSink` and reports each new stream to the sender (`set_live_stream`) before that stream's first record can reach the spool, so the sender never reads a record of a stream it was not told about.
- **Bridge thread.** It waits on `SpoolSignal` with the `status_interval` (default 250 ms) as timeout. When the spool changed it calls `Sender::notify()`, so the sender wakes for new records instead of polling. Every round it publishes the sender's status to `TransportStateBoard`, which health 1.3 reads.
- **Drain and stop.** `drain(timeout)` waits until no record is pending and nothing is in flight; it reports whether that happened. Records still in the spool at `stop()` are not lost: the spool keeps them and the next run sends them. `stop()` and `close()` are idempotent where it matters: `stop()` may be called twice, `close()` once.
- **Clock.** The sender's protocol deadlines (HELLO_ACK, heartbeats, backoff) use the injected `Clock`. The tools use `SystemClock`; the in-memory tests use a `FakeClock`.

## Configuration

`sender_options_from()` and `tls_options_from()` map the configuration 1.3 `delivery` section ([keys and defaults](../README.md#delivery-output-configuration-13-phase-1d)):

| Configuration | Sender or TLS option |
| --- | --- |
| `collector_id`, `config_version` | HELLO `collector_id`, `config_version` |
| binary digest (caller) | HELLO `binary_sha256` (hex, without the `sha256:` prefix) |
| `backoff_base_ms`, `backoff_factor`, `backoff_cap_ms` | reconnect and retry backoff |
| `connect_timeout_ms` + `handshake_timeout_ms` | one connect attempt (TCP and TLS) |
| `handshake_timeout_ms` | HELLO_ACK timeout |
| `heartbeat_interval_ms` | the longest idle time between frames the collector sends; the receiver's announced interval applies when it is shorter |
| `in_flight_window` | BATCH frames in flight |
| `host`, `port`, `server_name`, `ca_file`, `cert_file`, `key_file` | the TLS client: the receiver's certificate must name `server_name` (DNS or IP SAN) and chain to `ca_file` |

## Health

`transport_state_of()` maps the sender's status to the transport block of health 1.3:

| Health | From the sender |
| --- | --- |
| `batches_sent` | BATCH frames written, resends included |
| `batches_acked` | durable ACKs (accepted or duplicate) plus records settled by HELLO_ACK coverage |
| `retries` | retryable rejections |
| `reconnects` | failed sessions retried after backoff |
| `oldest_unacked_age_ms` | age of the oldest spool record not yet durably acknowledged; `null` when none is pending |
| `loss.transport.events_lost` | events of batches quarantined: rejected for good, or unsendable |

Extended degraded reasons: `receiver_unreachable` (the last connect failed and no session is open), `receiver_session_failed` (the last session ended in a failure and no session is open), `receiver_version_mismatch`, `receiver_limits_exceeded`, `spool_settle_failed` (an acknowledgment or quarantine waits for a retry), and the sticky `batch_quarantined` and `spool_record_unsendable`.

## Tools

`forge-sensor-mock-collector` runs the whole composition with the mock source on any POSIX host. Every event is synthetic (`synthetic_fixture`); nothing it sends is live evidence.

```bash
forge-sensor-mock-collector --config FILE --fixture FILE [--repeat N] [--boot-id UUID] \
    [--hold-ms N] [--drain-timeout-ms N] [--summary FILE] [--ready-file FILE]
```

- The configuration must be 1.3 with source `mock`, a `spool` and a `delivery` section. `--repeat` replays the fixture 1 to 10,000,000 times; `--boot-id` sets the stream's boot ID (default a fixed synthetic UUID).
- `--hold-ms` (0 to 600,000; default 0) keeps the source open that long after the replay ends: the pipeline keeps running and emitting heartbeats, and emits `sensor_stop` only when the hold has passed. A test uses it to bring a receiver back while the collector still runs (the spool-full scenario of the lab harness's library test).
- Exit statuses: 0 the spool drained; 3 records remain after the drain timeout (kept for the next run); 2 usage; 4 setup failed (configuration, TLS files, spool, pipeline); 5 the run failed.
- `--summary` writes `agentforge.sensor.mock_collector_summary` version 2 (mode 0600): the stream, `last_sequence`, `drained`, the sender counters, spool and transport loss, and the degraded reasons. `stream_epoch`, `last_sequence` and the two losses are decimal strings (`docs/api/conventions.md`, DC-SEN-038); the sender counters stay numbers. Version 1 wrote them as numbers. `--ready-file` is written once the pipeline runs, for tests that act during a run.
- No signal handling, by design: SIGTERM or SIGKILL end the process at once. The crash test depends on that.

The Linux smoke loader (`linux/tools/forge_sensor_smoke.cpp`) has a delivery mode, `--delivery-config FILE [--drain-timeout-s N]`, that sends the live kernel source's events through the same composition. It ran in the six Phase 1D live runs, all at commit `a5898c1` ([evidence](../../../docs/evidence/phase-1d/README.md)). The lab harness drives it (`tests/lab/run-exec-exit-smoke.sh --delivery`, `tests/lab/run-file-net.sh --delivery`; [linux-validation.md](../../../docs/operations/linux-validation.md) section 11.9), and the harness's delivery steps (`tests/lab/delivery-lib.sh`) are tested with this mock collector in its place (`tests/lab/delivery-lib.test.sh`, CTest `forge_sensor_lab_delivery_lib_test`).

## Tests

| Test | What it shows |
| --- | --- |
| `delivery_runtime_test.cpp` (12 tests, in memory, `FakeClock`) | The health mapping and degraded reasons; the configuration mapping; `LiveStreamSink` reports each stream once and before its first record; `open()` refuses missing TLS files before touching the state directory; calls out of order fail; a run delivers every sequence number; a run while the receiver is down is delivered by the next run |
| `loopback/loopback_test.cpp`, `Loopback.ACollectorRunReachesTheReceiverWholeOverTls` | The same over real TLS 1.3 on 127.0.0.1, with the development PKI and the system clock |
| `tests/collector_crash_test.sh` (CTest `forge_sensor_collector_crash_test`, real processes) | A: the receiver exits (`_Exit(86)`) after storing a batch and before acknowledging it; a new receiver on the same port; the collector's stream arrives contiguous, each batch stored once (settled by HELLO_ACK coverage or answered `duplicate`). B: the collector is killed with SIGKILL during a long run; the restart (next epoch) is delivered complete, and the killed epoch is contiguous from 1 to the last record that reached the spool. C, scenario C1 (DEC-1D-41): with no receiver listening, the independent spool audit (`spool/audit/`) establishes the persisted backlog in two agreeing audits; after SIGKILL the restart delivers exactly those batches (batch IDs and payload bytes) once, in order, under the killed run's nonce and before its own epoch, and a third start sends nothing settled; the negative self-tests (a reachable receiver, a tampered record, an empty state directory) fail the backlog step |
| `tests/lab/delivery-lib.test.sh` (CTest `forge_sensor_lab_delivery_lib_test`, real processes) | The lab harness's delivery steps with this tool in the loader's place: a whole run reconciled and cleaned up (A), a receiver outage (B), a kill and restart on the same spool (C), every summary form read and the wrong form refused (D), a failed export (E), a full spool whose loss is reported and marked exactly (F), a full spool at the stop (G), and a stream epoch above 2^53 carried exactly (H); the session-end checks in A and C, with damaged accounts that must fail |
| `tests/lab/revalidate-preserved-runs.test.sh` (CTest `forge_sensor_lab_revalidate_preserved_runs_test`) | The corrected harness on copies of the six preserved live runs, each against its own profile, and on mutated copies that must fail the check the mutation breaks; the originals' SHA-256 sums are checked before and after |

What scenario B shows is also a limit: the records a killed collector held in memory, not yet in the spool, are lost without a loss marker. The loss is visible (the stream has no `sensor_stop` and the next run uses the next epoch) but its size is unknown (DC-SEN-035). Scenario C1 does not measure that window: it empties it by design. It kills a process, so the page cache survives; it says nothing about an operating-system crash, a power failure or a storage failure.

## Open items

- DC-SEN-028: no ACK timeout; a receiver that stops answering is detected by the heartbeat timeout only.
- DC-SEN-034 (approved, DEC-1D-16): each run draws a random `stream_nonce` that joins the stream identity, so a state directory restored from an older copy no longer turns a new run's events into duplicates. Two processes sharing one state directory are still not prevented.
- DC-SEN-035: the crash loss window above, to be measured with the post-integration capacity test.
- DC-SEN-036 (approved, DEC-1D-17): the pipeline drains its queue and seals the sink before `sensor_stop`, so the stop record counts every loss before it, and the spool keeps a 16 KiB terminal reserve for the final records. Scenario G of the library test now ends with one `sensor_stop` that counts the whole spool loss. If the drain misses `drain_deadline_ms`, no `sensor_stop` is written and health reports `stop_drain_timeout`.
- The capacity of the composition under load is not measured (DC-SEN-023, DC-SEN-031).
