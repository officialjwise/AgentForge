# forge-sensor sender

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

The sender drains the encrypted spool to a receiver with transport protocol v1. It is the collector side of [sensor-transport-v1.md](../../../packages/contracts/transport/sensor-transport-v1.md) (sections 7 to 9 and 11) and implements ADR-0023 decisions 4 and 5. It is Phase 1D work.

It is portable. It is written against `transport::Connector` and `transport::Connection` only. Production passes the TLS connector; the tests pass the in-memory network of `transport/testing/` and play the receiver themselves.

## Use

```cpp
sender::SenderOptions options;
options.collector_id = "collector-01";
options.config_version = "config-7";
options.binary_sha256 = "<64 lowercase hex digits>";

auto created = sender::Sender::create(options, spool, connector, clock, random,
                                      transport::StreamIdentity{"collector-01", boot_id, epoch});
if (!created) {
  return created.error();  // invalid options
}
auto& sender = *created.value();
if (auto started = sender.start(); !started) {
  return started.error();  // already started or stopped, or no thread
}
sender.notify();                     // after each record the pipeline stores
const auto health = sender.status();  // a snapshot for health
sender.stop(2s);                     // waits up to 2 s for outstanding ACKs
```

- The spool, connector, clock and random source must outlive the sender.
- The sender thread is the spool's only reader: it calls `read_pending`, `acknowledge` and `quarantine`. The pipeline stays its only writer.
- `notify()`, `set_live_stream()`, `status()` and `stop()` may be called from any thread. `notify()` never blocks.

## Sessions and streams

A session is one connection carrying one stream: HELLO names the collector, boot ID and stream epoch.

- **Older streams first.** The next session takes the stream of the oldest pending record that is not parked. Each older stream is drained in a session of its own, oldest first; then the live stream's session opens (spec section 9).
- **The live session stays open.** Heartbeats keep it alive while it is idle. It reads the spool again when `notify()` was called. As a safety net it also rereads after each heartbeat it sends.
- **A new live stream.** `set_live_stream()` ends the current session once nothing is in flight. The next session names the new stream.
- **Records found behind the live stream.** A record of another stream found after live records is deferred to a session of its own. This only happens when the composition stored a new stream without calling `set_live_stream()`.

State machine (spec section 7.1): `connecting`, `awaiting_hello_ack`, `streaming`, `backoff`. A failure ends the session and waits a backoff delay with full jitter (`transport::Backoff`); the attempt counter resets when a session reaches `streaming`. Before HELLO_ACK the sender sends nothing: any message other than HELLO_ACK or ERROR only closes the connection. A HELLO_ACK naming a version the sender does not speak (another major, or a later minor) ends the session as `version_mismatch`, so health shows the cause.

## What settles a record

| Event | Spool call | Record |
|---|---|---|
| ACK `accepted` or `duplicate`, `durable: true` | `acknowledge(id, true)` | Settled; trimmed with its segment |
| ACK `accepted` or `duplicate`, `durable: false` | `acknowledge(id, false)` | Pending; frees the window only |
| ACK `rejected`, non-retryable reason | `quarantine(id)` | Never sent again; counted as an alert |
| ACK `rejected`, retryable reason | none | Pending; the session ends and the record is resent after backoff |
| HELLO_ACK `highest_contiguous_sequence` at or above the record's `last_sequence` (when `settle_on_coverage`) | `acknowledge(id, true)` | Settled without being sent again |

Everything else stays pending. A later session sends it again, oldest first, with the original payload bytes and batch ID.

**Failed spool calls.** If `acknowledge` or `quarantine` fails, the record stays pending and is never treated as delivered (spool review, section 4). The call is retried every `settle_retry_interval`. When a session ends with retries still waiting, the record is resent in a later session instead. While retries wait, new batches stop at `max_in_flight_batches` retries.

**Coverage rule.** `settle_on_coverage` implements spec section 9's reading of ADR-0023 decision 4. The spec marks that reading as an interpretation to confirm at the Phase 1D review. It defaults to on, as the spec reads. Off, covered records are sent again and the receiver answers `duplicate`.

## Records and frames

- **Batch records.** A batch record is sent as a BATCH frame with its stored payload bytes unchanged. A cheap prefix check confirms that the payload's `batch_id` is the record ID, with a parse as fallback. A mismatching record is never sent: it is quarantined locally and counted in `unsendable_records`, because the receiver's ACK could not match it.
- **Spool loss markers.** A loss-marker record (the spool was full) is sent as a BATCH with no events and one loss marker over the dropped range: stage `spool`, reason `spool_budget`, batch ID = the record ID. `loss_batch_payload()` builds it deterministically, so a resend has identical bytes.
- **Receiver limits.** A record above the receiver's `max_batch_bytes` or `max_batch_events` from HELLO_ACK is not sent, and neither is anything after it in that stream. The session ends with `limits_exceeded` and the event is counted in `limit_blocks`. An older stream is parked for `resync_interval`; the live stream is retried after it with a new HELLO_ACK. Nothing is quarantined or lost: the configuration mismatch stays visible until the receiver's limits change.

## Window, heartbeats, stop

- **In-flight window.** At most `max_in_flight_batches` BATCHes (default 16) and `max_in_flight_bytes` frame bytes (default 8 MiB) are sent without an ACK. One BATCH is always allowed when none is in flight. ACKs must arrive in send order (spec section 7.2). An ACK that is not for the oldest in-flight batch gives ERROR `unexpected_message` and a reconnect.
- **Heartbeats.** The sender sends HEARTBEAT after one heartbeat interval without sending anything. Three intervals with no frame from the receiver give ERROR `heartbeat_timeout` and a reconnect. Protocol time comes from the injected `Clock`, so tests use `FakeClock`.
- **Acknowledgment deadline (DC-SEN-028).** Heartbeats prove liveness, not progress. With `SenderOptions::ack_timeout` above zero, a session whose oldest in-flight BATCH has had no ACK for that long ends (`SessionEnd::ack_timeout`, counted in `ack_timeouts`), without an ERROR frame. The sender backs off and reconnects, and the batch stays in the spool and is resent with the same bytes. The default is 0 (off). No configuration key sets it yet: its value is left to the Phase 2 ingestion review (DEC-1D-97).
- **Stop.** `stop(timeout)` stops new batches and processes ACKs until nothing is in flight or `timeout` (real time) passes. It then sends ERROR `shutting_down` and closes. A connect or write already in progress finishes first, so no frame is half-written. Unacknowledged records stay in the spool for the next run.
- **Non-durable ACKs.** Records acknowledged only `durable: false` keep an idle live session for `resync_interval`. The session then reopens, so HELLO_ACK coverage or a resend can settle them. An older stream that ends with such records is parked for the same interval, so no session repeats without progress.

## Status

`status()` returns a plain `SenderStatus`. Its fields:

- the state, the connection, and the session and live streams;
- counters for sessions, reconnects, batches and bytes sent, durable and non-durable ACKs, duplicates, coverage settlements, quarantines, retryable rejections, unsendable records, settle failures, heartbeats and limit blocks;
- the in-flight window;
- the last error of each kind;
- the spool's pending count, and the oldest pending record's creation time and age;
- the `settle_on_coverage` setting.

The age is meaningful only when that record was created in the current boot.

## Tests

`forge_sensor_sender_tests` (label `portable`) runs the sender thread against a scripted receiver on the test thread. It uses `MemoryNetwork`, the spool on `MemoryFileSystem`, `FakeClock` and a fixed random source. Every scenario of the brief has a test, from the happy path to stop with outstanding ACKs.

## Limits and open points

- **No ACK timeout.** A receiver that keeps sending heartbeats but never ACKs holds the window open. The protocol defines no ACK timeout, so records stay pending, not lost.
- **Stream fields are not checked.** The sender trusts that a stored payload's stream fields match the record's boot ID and epoch. The composition guarantees this, because it stores what the batcher encoded.
- **Where it has run.** The collector composition ([`collector/`](../collector/README.md)) runs the sender over TLS 1.3 to the test receiver in the loopback tests and the process-level crash test. CI runs its tests on Linux x86-64, also under TSan. Lab runs, and a run with the live kernel source, are still to come.
