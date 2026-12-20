# ForgeSensor development receiver

Status: Phase 1D implementation (ADR-0023 decisions 4, 5 and 13; `packages/contracts/transport/sensor-transport-v1.md`). Library `agentforge::sensor_receiver`, namespace `agentforge::sensor::receiver`.

This is the development (loopback test) receiver of the ForgeSensor transport protocol v1. It exists to test the collector's sender: durable acknowledgements, duplicates after a resend, restarts, slow receivers, refused and ended sessions. It is **not** the Phase 2B ingestion endpoint: it assigns no tenant, verifies no evidence, keeps no custody records and listens on loopback addresses only. Its batch log is a test artifact, not evidence storage.

The library is portable. It is written against `transport::Listener` and `transport::Connection` and tested with the in-memory connections. The TLS 1.3 listener and the `forge-sensor-test-receiver` executable's `main` are not part of this directory: `main` builds the listener (a `ListenerFactory`) and calls `tool_main()`, and everything else here is library code.

| Header                                               | Responsibility                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| `include/agentforge/sensor/receiver/enrollment.hpp`  | The strict enrollment file: which collector IDs may open a session     |
| `include/agentforge/sensor/receiver/batch_store.hpp` | The durable, append-only batch log and its recovery                    |
| `include/agentforge/sensor/receiver/session.hpp`     | One session over one authenticated connection; counters; test hooks    |
| `include/agentforge/sensor/receiver/receiver.hpp`    | The accept loop: one thread per session, `server_busy`, orderly stop   |
| `include/agentforge/sensor/receiver/tool.hpp`        | Command line, run loop, port and summary files, exit statuses, signals |
| `include/agentforge/sensor/receiver/log_export.hpp`  | Export of a stopped receiver's log for the lab checker (below)         |

## Sessions

A session starts in `awaiting_hello`. The first frame must be HELLO; any other type gets ERROR `unexpected_message`. HELLO is checked in this order:

1. The version: `decode_hello()` reads `protocol_version` before anything else, and another major gets ERROR `unsupported_version`. A later minor of major 1 is accepted; HELLO_ACK answers with the lower minor.
2. The connection's authenticated peer identity (the collector ID from the client certificate) must be enrolled, or ERROR `unknown_collector`.
3. `HELLO.collector_id` must equal that identity, or ERROR `collector_id_mismatch`.

An identity is never taken from a payload. HELLO_ACK carries a new random session ID, the limits and the durable highest contiguous sequence of the HELLO's stream (`null` when sequence 1 is not held). Until HELLO_ACK the frame limit is the protocol maximum (1 MiB); after it, `limits.max_frame_bytes`.

In `streaming`, each BATCH gets exactly one ACK, in arrival order:

1. Decode. A payload that does not decode but whose `batch_id` can still be read gets ACK `rejected` `invalid_batch` and the session goes on; any other gets ERROR `malformed_message`.
2. `check_batch_against_session()`: `collector_mismatch`, `batch_too_large` (events or payload bytes).
3. The stream rule (below).
4. `BatchStore::submit()`: classify against the stream tracker, store durably, record. Accepted: ACK `accepted`, `durable: true`. Already held in full: ACK `duplicate`, `durable: true`. Partly held: `sequence_overlap`. A storage failure: `storage_unavailable` (retryable), and nothing is recorded.

Each ACK carries the stream's highest contiguous sequence after the batch was handled. A rejection decided before the store (decoding, collector, limits) reports the session stream's value, never another collector's.

HEARTBEAT is activity only. ERROR from the collector ends the session. HELLO, HELLO_ACK and ACK while streaming get ERROR `unexpected_message`. Frame errors get ERROR `frame_empty`, `frame_too_large` or `unknown_message_type`. Either side's ERROR ends the session: the receiver closes the connection after sending or receiving one. After sending ERROR it reads and discards input for at most `error_linger` (200 ms) or until the peer closes, so that unread input cannot make the peer's TCP stack discard the ERROR with a reset.

**Stream rule.** One session carries one stream (spec sections 3 and 14). A BATCH whose `boot_id` or `stream_epoch` differs from the HELLO's gets ERROR `unexpected_message` and the session ends. An ACK reason would be wrong: `invalid_batch` would make the collector quarantine a valid batch. The spec does not name this case (section 8.1); the choice is recorded here for the 1D review.

**Timers** use the injected `Clock`. HEARTBEAT is sent when nothing was sent for one heartbeat interval (up to one poll interval early, at most half an interval). Three intervals without a received frame give ERROR `heartbeat_timeout`. A connection without HELLO within `hello_timeout` (default 10 s) is closed without a message.

**Server.** `Receiver::run()` accepts connections and serves each in its own thread, up to `max_sessions` (1 to 64, default 4). A connection beyond that gets ERROR `server_busy` and is closed. A peer's failed connection attempt (a failed handshake or identity check, `tls` or `identity`; a peer that closed during the handshake, `closed`) and a transient `network` or `timed_out` failure are counted and the listener stays in service, so no peer can end the run; a closed listener (`shut_down`) ends the run in an orderly way; any other listener failure (`configuration`, `internal`) ends it with `io_error`. `stop()` makes every open session send ERROR `shutting_down` and close; `run()` returns once all have ended, writes `stream-state.json` and closes the log. Counters are atomics, readable at any time.

## Batch log

All multi-byte integers are big-endian.

| Path                                                      | Content                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `<state>/`                                                | Mode `0700`, owned by the process user; may hold other files (an operator's notes, a summary) |
| `<state>/collectors/`                                     | Mode `0700`; holds only collector directories                                                 |
| `<state>/collectors/c_<collector_id>/`                    | Mode `0700`; holds only segments and `*.tmp` files                                            |
| `<state>/collectors/c_<collector_id>/log-NNNNNNNNNN.afrl` | A segment, mode `0600`; ten decimal digits, 1 to 4294967295                                   |
| `<state>/stream-state.json`                               | The stream tracker's state, written at an orderly stop for inspection; never read back        |

Segment header (12 bytes):

| Bytes | Field              |
| ----- | ------------------ |
| 8     | Magic `AFRCVLOG`   |
| 2     | Format version (1) |
| 2     | Reserved (0)       |

Then entries:

| Bytes | Field                                                                                |
| ----- | ------------------------------------------------------------------------------------ |
| 4     | Payload length L, 1 to 1,048,576                                                     |
| L     | The BATCH payload exactly as received                                                |
| 32    | SHA-256 of `"agentforge.sensor.receiver.log-entry.v1"`, a zero byte, and the payload |

**Writing.** An entry is appended and fsynced before its range is recorded and before the ACK. A new segment is created exclusively, its header is written and fsynced, and its directory is fsynced before its first entry. A run never appends to a segment of an earlier run. After a failed append or fsync the segment is abandoned (no entry ever follows one of unknown state) and the batch is rejected with `storage_unavailable`. Segments rotate before an entry would make them larger than `max_segment_bytes` (default 16 MiB). A collector's log, all segments and runs together, is limited to `max_collector_bytes` (default 1 GiB); beyond it a batch is rejected with `storage_unavailable`. Both limits are at least one header and one largest entry (1,048,624 bytes).

**Recovery.** The log is the only source of truth. At open, the store checks that the state directory is private, removes its own leftover `*.tmp` files, then replays every collector's segments in order through the stream tracker. A crash between storing a batch and acknowledging it therefore never counts the batch twice: its resend is a duplicate. Recovery treats damage as follows:

| Found                                                                                       | Action                                                     |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| A final entry cut short (length field, payload or checksum incomplete)                      | Truncated away (copy, rename, directory fsync) and counted |
| An impossible length (0 or above 1 MiB) followed only by zero bytes                         | Truncated as torn (a file extended before its data)        |
| A segment with no complete entry (a header cut short, or a header alone)                    | Removed and counted                                        |
| A checksum mismatch, an impossible length followed by other bytes, another magic or version | Open fails; the file is left untouched                     |
| An entry that is not a valid BATCH of its directory's collector                             | Open fails                                                 |
| An unexpected file or directory under `collectors/`, broader permissions, another owner     | Open fails                                                 |

A torn entry was never acknowledged (its fsync had not returned), so truncating it loses nothing that a collector trimmed. Any other damage fails closed rather than guess: an acknowledged batch must never disappear silently.

**Bounds.** Recovery holds one entry in memory at a time (at most 1 MiB plus 36 bytes) and copies in 1 MiB chunks when it truncates. The stream tracker is bounded by `StreamTrackerOptions` (4096 streams, 4096 out-of-order ranges per stream); beyond them batches are rejected with the retryable `stream_limit_exceeded` or `range_limit_exceeded`. One segment file is open per collector that stored a batch in the current run.

## Enrollment file

One strict JSON object (UTF-8; unknown or duplicate members, wrong types and trailing values are rejected), at most 2 MiB:

```json
{
  "format": "agentforge.sensor.receiver_enrollment",
  "version": 1,
  "collectors": ["collector-a", "collector-b"]
}
```

`collectors` holds 0 to 10,000 distinct collector IDs, each matching `^[A-Za-z0-9._-]{1,128}$`. Tenant assignment belongs to Phase 2B; this file only lists collector IDs.

## Command line

```text
forge-sensor-test-receiver --ca FILE --cert FILE --key FILE --enrollment FILE --state-dir DIR [options]
```

| Option                         | Meaning                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--listen HOST:PORT`           | Numeric loopback address only: `127.0.0.0/8` or `[::1]` (default `127.0.0.1:0`; port 0 lets the system choose). Host names, `localhost` included, are refused |
| `--ca`, `--cert`, `--key FILE` | PEM files, passed unread to the listener factory                                                                                                              |
| `--enrollment FILE`            | The enrollment file                                                                                                                                           |
| `--state-dir DIR`              | The batch log                                                                                                                                                 |
| `--max-sessions N`             | 1 to 64 (default 4)                                                                                                                                           |
| `--max-frame-bytes N`          | 16384 to 1048576 (default 1048576)                                                                                                                            |
| `--max-batch-events N`         | 1 to 100000 (default 1000)                                                                                                                                    |
| `--max-batch-bytes N`          | 4096 to below `--max-frame-bytes` (default 524288)                                                                                                            |
| `--heartbeat-interval-ms N`    | 1000 to 60000 (default 10000)                                                                                                                                 |
| `--hello-timeout-ms N`         | 1 to 3600000 (default 10000)                                                                                                                                  |
| `--max-collector-bytes N`      | At least 1048624 (default 1 GiB)                                                                                                                              |
| `--max-segment-bytes N`        | At least 1048624 (default 16 MiB)                                                                                                                             |
| `--run-seconds N`              | Stop after N seconds, 0 to 604800; 0 runs until SIGINT or SIGTERM                                                                                             |
| `--summary FILE`               | Write the JSON summary here at the end (atomically, `0600`)                                                                                                   |
| `--port-file FILE`             | Write the listening port and a newline here once listening (atomically, `0600`)                                                                               |
| `--help`                       | Print the usage                                                                                                                                               |

`--name=value` is accepted as well as `--name value`. An option given twice, an unknown option, a flag with a value and a number with a leading zero are usage errors. The tool prints `store recovered: ...` and `listening on HOST:PORT`, and at the end the summary as one JSON line.

| Exit status | Meaning                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| 0           | Stopped by a signal or the run duration                                                                         |
| 2           | Usage error                                                                                                     |
| 3           | Configuration: listen address, enrollment file, state directory, port file                                      |
| 4           | The listener could not be built                                                                                 |
| 5           | The run failed: the listener failed, the stop watcher could not start, or the summary file could not be written |
| 86          | The crash hook's point was reached                                                                              |

### Summary

`Receiver::summary_json()` is one JSON object, `format` `agentforge.sensor.receiver_summary`, `version` 2 (version 2 adds `session_records`; every member of version 1 is unchanged):

- `crash_point_reached`;
- `sessions`: `connections_accepted`, `accept_failures`, `refused_busy`, `started`, `established`, `epoch_reused` (sessions whose stream reuses a `(collector_id, boot_id, stream_epoch)` already held under another `stream_nonce`, DC-SEN-034), `active`, `hello_timeouts`, `connection_failures`, and `ended` by reason (`peer_closed`, `error_received`, `error_sent`, `hello_timeout`, `connection_failed`, `crash_point`, `aborted`);
- `batches`: `accepted`, `duplicate`, `rejected` by ACK reason, `bytes_stored`;
- `heartbeats`: `sent`, `received`, `timeouts`;
- `errors_sent` and `errors_received` by ERROR code;
- `store`: `recovery` (`collectors`, `segments`, `entries`, `bytes`, `torn_entries_truncated`, `empty_segments_removed`, `temporary_files_removed`, `duplicate_entries`, `replay_rejected_entries`) and `run` (`batches_stored`, `bytes_written`, `segments_created`, `storage_failures`, `capacity_rejections`);
- `stream_state`: the stream tracker's state, `agentforge.sensor.receiver_stream_state` version 2 (each stream's nonce, highest contiguous sequence and out-of-order ranges; version 1, without the nonce, is refused);
- `session_records` (pre-merge plan section 3.3, I-1): how each ended session ended, so that a test can say which session ended how when there are several. `limit` is how many sessions are listed at most (1,024), `listed` the ended sessions among the first `limit` started, in start order, and `overflow` how many ended sessions started later and are only counted. Each entry holds:
  - `index`, the session's start order from 1;
  - `session_id`, the ID drawn for HELLO_ACK, and the HELLO's `collector_id`, `boot_id`, `stream_epoch` (a decimal string) and `stream_nonce`, each `null` when the session ended before its HELLO passed the checks;
  - `hello_ack_sent`;
  - `end_reason`, and `error`, the ERROR code received or sent (`null` for other reasons);
  - `batches`: this session's `accepted` (the crash hook's stored batch included), `duplicate` and `rejected`; across the entries they add up to the counters of `batches` when nothing overflowed.

  A receiver that exits through its crash hook in `exit_process` mode writes no summary, so its sessions are known only from the collector's side. The records change neither the protocol, nor the collector, nor any evidence semantics.

## Export of the log

`forge-sensor-receiver-export` reads a stopped receiver's batch log back. It writes out the records one collector delivered, for the lab checker (`forge_sensor_lab_check --lifecycle`) and the lab harness (`tests/lab/delivery-lib.sh`):

```bash
forge-sensor-receiver-export --state-dir DIR --collector ID --events-out FILE \
  --lifecycle-out FILE [--report-out FILE]
```

- **Opening.** It opens the log as the receiver does (`BatchStore::open`, which calls the observer `StoreOptions::on_recovered_batch` for each entry it replays). It therefore validates the same things and fails closed on the same damage. It also repairs what the receiver's next start would repair: a torn final entry is truncated and an empty segment removed. Run it only while no receiver uses the state directory.
- **Records.** The records of the collector's new batches go out one JSON line each, in log order. Lifecycle records (`agentforge.sensor.lifecycle_event`) go to the lifecycle file and every other record to the events file. A batch stored twice is exported once and counted as a duplicate. Batches of other collectors in the same directory are counted, not exported.
- **Report.** The report (`agentforge.sensor.receiver_export`, version 2, which adds `stream_nonce` per stream) is also printed as one JSON line. It counts batches (`new`, `duplicate`, `rejected`, `other_collectors`) and records (`events`, `lifecycle`, `by_schema`). For loss markers it gives their count, the sequences they cover, and up to 4,096 of them one by one. Per stream it gives `boot_id`, `stream_epoch`, `stream_nonce`, batches, events, lifecycle records, loss-marked sequences, the first and last sequence, and the batches out of order. It ends with the store's stream state after recovery. Sequence numbers and epochs are decimal strings.
- **Outputs.** Each output is written to a temporary file of mode `0600` and then renamed. Exit codes: 0 exported, 2 usage, 3 the log could not be read (missing, not private, damaged), 4 an output could not be written.

The export verifies nothing about evidence: the log is a test artifact.

## Test hooks

**TEST-ONLY.** These hooks break the receiver's guarantees on purpose, to test the collector's sender. All are off by default, and none belongs in a deployment.

| Option                   | Effect                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `--ack-delay-ms N`       | Waits N ms (real time, 0 to 60000) before each ACK: a slow receiver. A stop ends the wait and the ACK is still sent         |
| `--crash-after-stored N` | Stops right after the Nth batch stored by this run is durable, before its ACK                                               |
| `--crash-mode exit`      | Default: `std::_Exit(86)`; no destructor runs and nothing is flushed, so only fsynced data remains                          |
| `--crash-mode pause`     | That session stops reading and answering (no ACK, no HEARTBEAT, no close) until the receiver stops; other sessions continue |
| `--crash-marker FILE`    | Written and fsynced when the crash point is reached, before the crash, so that a test knows the batch is durable            |
| `--non-durable-acks`     | Answers `accepted` and `duplicate` with `durable: false`. The batches are still stored                                      |
| `--reject-next REASON`   | Rejects the next decoded batch with this ACK reason, without storing it                                                     |
| `--reject-count N`       | ... the next N batches (default 1)                                                                                          |

During an ACK delay the session sends nothing, HEARTBEAT included, and does not count the delay against the collector's liveness: frames the collector sent meanwhile are still unread. A delay of three heartbeat intervals or more therefore lets the collector time the receiver out, which is a way to test that path.

The library also has `CrashMode::abrupt_stop`, an in-process simulation used by the portable tests: the crashing session and every other session close without a message, and no stream state is written.

## Tests

`forge_sensor_receiver_tests` (label `portable`) covers the enrollment format, the log format and its recovery (torn and zero-filled tails, fail-closed damage, permissions, rotation, the collector limit, concurrent submits), the session (handshake order, every ERROR path, ACK reasons and order, heartbeats and timeouts with a fake clock, the stream rule, the hooks) and the server and tool over `MemoryNetwork`, `MemoryFileSystem` and `FakeClock` (restart with a duplicate resend, HELLO_ACK coverage after a restart, store-then-crash-then-resend stored once, a torn entry, `server_busy`, orderly stop, listener failures, the command line, exit statuses, the SIGTERM handler) and the export (log order and the split by contract, a batch stored twice exported once, streams and batches that skip ahead, the loss-marker list limit, refused inputs, an empty store, a failed output, damage failing closed).

Not covered here: the TLS listener and real sockets (TCP resets included), `--crash-mode exit` (it ends the process), and the store over the POSIX file system.
