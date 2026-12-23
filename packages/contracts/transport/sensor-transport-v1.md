# ForgeSensor transport protocol v1.0

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

| | |
|---|---|
| Status | Version 1.0, merged into `main` as `ca951cc` (2026-12-20) and accepted with ADR-0023 for the development, loopback and ARM64-lab scope (DEC-1D-114, 2026-12-21). The only reader is the development test receiver; Phase 2B builds the production endpoint against this text. History: draft (Phase 1D). Decisions: ADR-0023 (DEC-1D-05 to DEC-1D-07); `stream_nonce` added to the 1.0 draft before release (DC-SEN-034, DEC-1D-16); HELLO_ACK coverage as durable acknowledgement conditionally approved (DC-SEN-027, DEC-1D-20). Wording of sections 1 and 6 on loss corrected on 2026-12-18, documentation only: no message, field, rule or behaviour changed (DEC-1D-55; ADR-0023 addendum of 2026-12-18). |
| Readers | Implementers of the collector's sender (Phase 1D) and of the ingestion endpoint (Phase 2B). |
| Message schemas | `schemas/transport/{hello,hello-ack,batch,ack,heartbeat,error}.v1.schema.json` |
| Fixtures | `fixtures/transport/{valid,invalid,reader-only}/` |
| Reference code | `native/event-processing/` (framing, messages); `native/forge-sensor/transport/` (batcher, backoff, receiver stream tracker) |

This document is the contract between a ForgeSensor collector and a receiver. The JSON Schemas are the source of truth for each message's fields; this document defines everything a schema cannot express: framing, the session, ordering, acknowledgement, deduplication, resume, errors and versioning. Where they disagree, fix the disagreement; do not pick one silently.

The key words MUST, MUST NOT, SHOULD and MAY are used in their ordinary normative sense.

## 1. Guarantees, and what is not guaranteed

- **At-least-once delivery only.** A batch the collector holds in its spool is sent until it is durably acknowledged, quarantined or lost to a recorded loss. The receiver can see the same events more than once; it deduplicates them (section 8). Nothing in this protocol is, or may be described as, exactly-once delivery.
- **Losses are visible, not prevented.** Visible means detected and counted; it does not mean that every lost event can be identified. Two classes of loss are distinct (corrected 2026-12-18; until then this item said that every loss, kernel ring and staging included, showed as covered sequence numbers, which the reference collector never did):
  - **Before sequencing** (kernel ring, staging buffer, parser, normalizer, sequence exhaustion). The event never receives a sequence number, so no batch covers it and a contiguous stream does not show it. It appears only as a count: in the cumulative loss counters that every `heartbeat` and the `sensor_stop` record carry, and in the count-only `loss_marker` lifecycle notices (section 6).
  - **After sequencing** (in-process queue, a refusal by the sink, spool budget, an event too large for any batch, a failed spool write). The numbers are covered by a batch and described exactly by its loss markers (section 6). Numbers the collector never covered (its crash window, a loss-ledger overflow, a lost batch) appear at the receiver as a gap, or, after the last record it stored, as nothing at all; only the missing `sensor_stop` then shows that the stream did not end in order.

  A contiguous stream therefore shows that every sequenced record is accounted for. It does not show that every original event was observed or delivered. A fully compromised collector host can still suppress or forge events; this protocol does not change that residual risk.
- **No tenant on the wire.** No message carries a tenant identifier. The receiver derives the tenant from the enrollment record of the authenticated client certificate (Phase 2B), never from a payload. A message with a `tenant` field is rejected as an unknown field.

## 2. Three integrity layers, kept distinct

| Layer | Protects | Against | Does not provide |
|---|---|---|---|
| TLS 1.3 with mutual authentication (this protocol's channel) | Data in transit between two authenticated endpoints | Eavesdropping and modification on the network; unauthenticated peers | Protection at rest; proof that the collector's events are true |
| Spool AEAD (AES-256-GCM, collector side, ADR-0023 decisions 6 and 7) | Batches at rest in the collector's state directory | Corruption and casual tampering by other local users | Protection in transit; source authenticity towards the receiver |
| Signed batches and hash chains (Phases 2A and 2C, not in v1) | The evidence record itself | Undetected alteration or omission after signing | Truthfulness of a compromised source |

No document, log line or user interface may describe one layer as another. In particular, a TLS session is not a signature, and a spool authentication tag is not evidence integrity.

## 3. Channel

- TCP carrying TLS 1.3 only, with mutual authentication (ADR-0023 decision 3). Peer verification is never disabled, including in tests that expect success.
- The collector verifies the receiver against a configured CA file and expected name. The receiver verifies the client chain and maps the certificate's URI SAN `urn:agentforge:collector:<collector_id>` to an enrollment record.
- One session carries one stream (section 6). A collector with several streams opens one session per stream.
- Session resumption tickets are disabled in v1.

## 4. Framing

Every message is one frame:

| Offset | Size | Field |
|---|---|---|
| 0 | 4 bytes | `length`: the payload length in bytes, unsigned 32-bit big-endian. The type byte is **not** counted. |
| 4 | 1 byte | `type`: the message type byte (section 5). |
| 5 | `length` bytes | `payload`: one UTF-8 JSON object (section 5). |

A frame is therefore `5 + length` bytes on the wire.

- `length` MUST be at least 1 (no message is empty) and at most the session's frame limit. The protocol maximum is **1 MiB = 1,048,576 bytes of payload**. Before HELLO_ACK the limit is the protocol maximum; afterwards it is `limits.max_frame_bytes` from HELLO_ACK (at least 16,384, at most 1,048,576).
- A reader MUST check `length` against the limit **before** reserving any memory for the payload, and MUST reject an unknown type byte as soon as the header is complete.
- A frame error (`length` of 0, `length` over the limit, unknown type byte) leaves the byte stream out of step: the reader sends ERROR with `frame_empty`, `frame_too_large` or `unknown_message_type` where it still can, and closes the connection. It never tries to resynchronize.
- Frames arrive in arbitrary chunks (TLS records are not message boundaries). A reader buffers at most one frame.

## 5. Messages

| Type byte | Message | Direction | Schema |
|---|---|---|---|
| `0x01` | HELLO | collector to receiver | `hello.v1.schema.json` |
| `0x02` | HELLO_ACK | receiver to collector | `hello-ack.v1.schema.json` |
| `0x03` | BATCH | collector to receiver | `batch.v1.schema.json` |
| `0x04` | ACK | receiver to collector | `ack.v1.schema.json` |
| `0x05` | HEARTBEAT | either | `heartbeat.v1.schema.json` |
| `0x06` | ERROR | either | `error.v1.schema.json` |

Encoding rules for every payload:

1. One JSON object (RFC 8259), UTF-8. Readers reject anything else with `malformed_message`.
2. **Strict:** missing fields, unknown fields, **duplicate keys** (at any depth, including inside batch events) and wrong JSON types are rejected. A nullable field is present with `null`; it is never omitted.
3. **64-bit values are canonical decimal strings:** `^(0|[1-9][0-9]{0,19})$` and at most 18446744073709551615. Numbers, signs, leading zeros, fractions and exponents are rejected. Small bounded values (limits, `count`) are JSON integers; a float such as `1000.0` or `1e3`, or a negative number, is rejected.
4. The `message` field repeats the frame's type (`hello`, `hello_ack`, `batch`, `ack`, `heartbeat`, `error`); a payload under the wrong type byte is rejected.
5. Writers emit members in schema order with no insignificant whitespace (the reference encoder does). Readers MUST NOT depend on member order.

Identifier formats: `collector_id` and `config_version` `^[A-Za-z0-9._-]{1,128}$`; `boot_id` lowercase UUID text; `batch_id`, `session_id` and `stream_nonce` 128 random bits as 32 lowercase hexadecimal characters (OpenSSL `RAND_bytes`); `binary_digest` `sha256:` followed by 64 lowercase hexadecimal characters, or `null` (self-reported by the collector, not attestation); loss marker `reason` `^[a-z][a-z0-9_]{0,63}$`; ERROR `detail` printable ASCII, at most 256 bytes, never payload content or secrets.

## 6. Streams, sequences and batches

- A **stream** is `(collector_id, boot_id, stream_epoch, stream_nonce)`. Sequence numbers start at 1 in each stream and increase by one per sequenced event. A new `stream_epoch` starts a new sequence space.
- `stream_nonce` is 128 random bits the collector draws once per run (DC-SEN-034). Stream epochs increase across restarts of one state directory, but a state directory restored from an older copy can hand out an epoch again; the nonce keeps the new run's stream distinct, so its numbers are never classified as duplicates of the earlier run's. HELLO and every BATCH carry it. A receiver that sees one `(collector_id, boot_id, stream_epoch)` with two nonces keeps both streams and reports the reuse (reference: `sessions.epoch_reused` in the test receiver's summary).
- A BATCH covers the closed range `[first_sequence, last_sequence]`, with `1 <= first_sequence <= last_sequence`. **Every** number in the range is accounted for: it is an event in `events`, inside a `loss_markers` entry, or was lost before batching without a marker (the receiver sees a covered number without an event).
- **Batches of a stream are contiguous:** each batch starts at the previous batch's `last_sequence + 1`. Numbers lost before batching therefore fall inside a covered range, so the receiver's contiguous coverage advances past them (section 8). A batch the collector drops whole (spool budget) is replaced by a batch with no events and a loss marker over its range.
- Rules readers enforce in addition to the schema (fixtures in `reader-only/`):
  - `count` equals the number of `events`;
  - event `sequence` values increase strictly and lie inside the range;
  - loss markers are ordered, disjoint, inside the range, satisfy `from_sequence <= to_sequence`, and cover no event that is present;
  - a batch with no events has at least one loss marker;
  - an event that names `collector_id`, `boot_id` or `stream_epoch` names the batch's stream (events do not carry the nonce; the batch does);
  - at most 100,000 events and 1,024 loss markers per batch, whatever the session limits.
- `events` holds sensor records of their own contracts (process, file and network events; lifecycle events), each a JSON object with a `sequence` member. The transport reads only `sequence` and the stream members; the records' other fields are validated by their own contracts at ingestion.
- Loss marker `stage`: `staging` (kernel ring or staging buffer), `pipeline` (in-process queue) or `spool` (durable spool, for example reason `spool_budget`). Batch loss markers describe ranges; the sequenced `loss_marker` lifecycle event and the heartbeat counters (ADR-0023 decisions 9 and 10) are stream events inside `events` and are a separate mechanism.
  - **What the reference collector writes** (2026-12-18, documentation only). `pipeline`, reason `pipeline_loss`: numbers the spool sink never received (dropped from the queue, cleared at shutdown, or refused by the sink). `spool`: reasons `spool_budget`, `event_too_large` and `spool_write_failed`. It never writes `staging`, because those losses take no sequence number (section 1). A receiver MUST still accept `staging`, which the schema allows.
  - **Interpretation of the loss records** (2026-12-18, documentation only; DEC-1D-55). A batch loss marker is the only exact description of which sequenced numbers were lost, and a replayed marker repeats a range rather than adding to it. A `loss_marker` lifecycle notice carries a count: the growth of one stage's cumulative counter since the previous heartbeat. A notice is a sequenced record and can itself be lost, so notices are never summed into a total. The cumulative counters of the last surviving `heartbeat` or of `sensor_stop` give each stage's total. The `pipeline` counter adds losses before sequencing (parser, normalizer, sequence exhaustion) to losses after it (queue, sink), so it cannot be compared with the number of `pipeline`-marked sequences or with gaps; only its post-sequencing part can, and the counter does not separate the two. A decrease of a cumulative counter within a stream is not signalled by a notice (register DC-SEN-041). How a total is derived and presented is defined in Phase 2A (register DC-SEN-040).
- Defaults: a batch closes at 1,000 events, at 512 KiB of BATCH payload, when its oldest item is 200 ms old, or at stop. A batch is immutable once closed: a resend uses the exact same payload bytes and `batch_id`.
- `batch_id` correlates an ACK with its BATCH. **It is not the deduplication key**; the range is (section 8).

## 7. Session

### 7.1 Collector

| State | Sends | Accepts | Transition |
|---|---|---|---|
| `connecting` | nothing | nothing | TCP connect and TLS handshake succeed: send HELLO, go to `awaiting_hello_ack`. Failure: `backoff`. |
| `awaiting_hello_ack` | nothing | HELLO_ACK, ERROR | HELLO_ACK: apply limits, resume (section 9), go to `streaming`. ERROR or any other message: close, `backoff`. |
| `streaming` | BATCH, HEARTBEAT, ERROR | ACK, HEARTBEAT, ERROR | ERROR received, frame error, malformed message, heartbeat timeout or stop: close. |
| `backoff` | nothing | nothing | Wait the backoff delay, then `connecting`. |

Backoff (ADR-0023 decision 5): the delay before reconnect attempt `n` (from 0) is uniform in `[0, min(cap, base * factor^n)]` (full jitter); defaults base 500 ms, factor 2, cap 30 s, configurable. The attempt counter resets when a session reaches `streaming`. Retries are for transport failures; an ACK `rejected` with a non-retryable reason is not retried (section 8.3).

### 7.2 Receiver

| State | Accepts | Behaviour |
|---|---|---|
| `awaiting_hello` | HELLO | Check the version (section 10): another major gives ERROR `unsupported_version`. Map the certificate to an enrollment record: none gives ERROR `unknown_collector`; `HELLO.collector_id` different from the certificate's gives ERROR `collector_id_mismatch`. Otherwise send HELLO_ACK and go to `streaming`. Any other message gives ERROR `unexpected_message`. A receiver MAY close a connection that sends no HELLO within its handshake timeout. |
| `streaming` | BATCH, HEARTBEAT, ERROR | BATCH: answer with exactly one ACK (section 8), in the order BATCHes arrive. A session carries the one stream its HELLO named: a BATCH of another `boot_id`, `stream_epoch` or `stream_nonce` gives ERROR `unexpected_message`. HELLO or HELLO_ACK gives ERROR `unexpected_message`. |

Either side closes the connection after sending or receiving ERROR. A receiver under load MAY refuse a session with ERROR `server_busy`, and MAY end one with `shutting_down`.

### 7.3 Heartbeats

While a session is idle each side sends HEARTBEAT at least every `limits.heartbeat_interval_ms` (1,000 to 60,000 ms; default 10,000). Any frame counts as activity. A side that receives no frame for three intervals sends ERROR `heartbeat_timeout` and closes. A collector MAY send more often than the announced interval (its own configured interval, when shorter); its liveness timeout is still three announced intervals. `monotonic_ns` is the sender's monotonic clock, for diagnostics only; it is never compared across hosts and is not wall-clock time.

The transport HEARTBEAT message is not the sequenced `heartbeat` lifecycle event of ADR-0023 decision 10: that event travels inside a BATCH as part of the stream and carries the cumulative loss counters.

## 8. Acknowledgement and deduplication

### 8.1 What the receiver does with a BATCH

1. Decode the payload. If decoding fails and `batch_id` can still be read (reference: `peek_batch_id`), answer ACK `rejected`, reason `invalid_batch`. If not even `batch_id` can be read, send ERROR `malformed_message` and close.
2. Check the batch against the session (reference: `check_batch_against_session`): a `collector_id` other than the session's gives `rejected` `collector_mismatch`; more events than `max_batch_events` or a payload larger than `max_batch_bytes` gives `rejected` `batch_too_large`.
3. Classify the range against the stream's held ranges (8.2). `duplicate` is answered at once; `rejected` with its reason.
4. For `accepted`: store the batch durably (fsync or equivalent), then record its range as held, then answer `accepted` with `durable: true`. If storage fails, answer `rejected` `storage_unavailable` and record nothing.

`highest_contiguous_sequence` in every ACK is the stream's value after the batch was handled (null while sequence 1 is not held). A rejection decided before storage (steps 1 and 2) leaves the stream unchanged and carries the session stream's current value.

### 8.2 Dedupe key and classification

The deduplication key is `(collector_id, boot_id, stream_epoch, stream_nonce, sequence)` (ADR-0023 decision 4, with the nonce of DC-SEN-034). Because a batch covers a contiguous range and batches are immutable, the receiver keeps, per stream, the **highest contiguous sequence** held from 1 and a **bounded set of disjoint, non-adjacent ranges** held above it. A batch `[first, last]` is classified as:

| Condition | Status | Reason |
|---|---|---|
| `first == 0` or `first > last` | `rejected` | `invalid_batch` |
| every number in `[first, last]` is held | `duplicate` | none |
| some numbers are held and some are not | `rejected` | `sequence_overlap` (never a resend: resends are identical) |
| no number is held, but the stream is new and the receiver tracks its maximum number of streams | `rejected` | `stream_limit_exceeded` |
| no number is held, the range would add a new separate range and the stream is at its maximum number of ranges | `rejected` | `range_limit_exceeded` |
| no number is held | `accepted` | none |

A range that extends the contiguous prefix, or that touches a held range, never adds a separate range, so a stream at its range limit still makes progress once the gap before its ranges is filled. Every resend of a batch that was durably recorded is recognized as `duplicate` (the reference tracker is tested on shuffled delivery of 2,000 batches followed by a full resend: 100 % recognized). Defaults of the reference tracker: 4,096 streams and 4,096 ranges per stream. Its state is saved and restored as the JSON document `agentforge.sensor.receiver_stream_state` version 2, which adds each stream's nonce; version 1 is refused (strict reader; writing it atomically is the receiver's job).

### 8.3 What the collector does with an ACK

| ACK | Collector action |
|---|---|
| `accepted` or `duplicate`, `durable: true` | Trim the batch from the spool. |
| `accepted` or `duplicate`, `durable: false` | Count the batch as delivered for the in-flight window only. Keep it in the spool; it is trimmed only by a later durable acknowledgement (section 9). |
| `rejected`, retryable reason (`stream_limit_exceeded`, `range_limit_exceeded`, `storage_unavailable`) | Keep the batch; send it again later, with backoff. |
| `rejected`, any other reason (`invalid_batch`, `collector_mismatch`, `sequence_overlap`, `batch_too_large`) | Quarantine the batch: move it out of the send path, count it, raise a health alert, never resend it automatically. |

A `rejected` ACK is never durable, and its `reason` is set exactly when `status` is `rejected` (readers reject any other combination). An ACK MUST answer the oldest BATCH in flight: an ACK for another `batch_id`, or with none in flight, is a protocol violation, and the collector sends ERROR `unexpected_message` and closes. The collector bounds the number of BATCHes it has sent without an ACK (its in-flight window, a collector setting; this protocol does not fix it).

## 9. Resume after a reconnect

- HELLO names the stream; HELLO_ACK answers with the stream's `highest_contiguous_sequence` (null when the receiver holds nothing from 1).
- The receiver counts a number as held only once it is durable, so `highest_contiguous_sequence` reports durable coverage. A spooled batch whose `last_sequence` is at or below it is durably acknowledged by that HELLO_ACK: the collector trims it and does not resend it. A batch that straddles the value is resent whole. *(Interpretation of ADR-0023 decision 4, "the sender resumes after it". Conditionally approved (DC-SEN-027, DEC-1D-20): it takes effect when the owner accepts the demonstration that acknowledged coverage survives a receiver crash and restart and never exceeds what was submitted, which the reference tests show at every failing storage operation and crash mode.)*
- Every other batch still in the spool is resent, oldest first, with its original payload bytes and `batch_id`. The receiver answers `duplicate` for what it already holds above the contiguous prefix.
- A collector that restarts starts a new stream at sequence 1, with a new `stream_nonce` and a new `stream_epoch` (or a new `boot_id`); batches of an older stream left in the spool are sent in a session of their own stream.

## 10. Versioning

- `protocol_version` is `MAJOR.MINOR` (`^[1-9][0-9]{0,8}\.(0|[1-9][0-9]{0,8})$` on the wire; this schema family covers major 1). It appears only in HELLO and HELLO_ACK.
- The session uses the receiver's major and the lower of the two minors (reference: `negotiate`). A receiver answers a HELLO naming another major with ERROR `unsupported_version` and closes; it checks the version **before** reading the rest of HELLO, so a future major's HELLO is refused for its version, not for unknown fields.
- **HELLO carries only 1.0 fields in every 1.x**, so any 1.x receiver can read any 1.x HELLO. Other messages are sent in the negotiated version, so a new minor's optional fields appear only when both sides support them.
- Compatible change: a new optional field in a later minor, with its own released snapshot. Everything else, including a new value in any enum (`status`, `reason`, `code`, `stage`) or a new message type, needs a new major version. Each released minor of each schema is pinned by canonical SHA-256 in `test/contract-compat.test.ts` (DEC-0B-09).

## 11. Errors

ERROR ends the session. Per-batch problems are ACK reasons, not errors.

| Code | Sent by | Meaning |
|---|---|---|
| `frame_empty` | either | A frame's payload length was 0. |
| `frame_too_large` | either | A frame's payload length exceeded the session's frame limit. |
| `unknown_message_type` | either | The type byte names no v1 message. |
| `malformed_message` | either | The payload is not a valid message of its type (strict rules of section 5), and for a BATCH not even `batch_id` could be read. |
| `unexpected_message` | either | A valid message in a state that does not accept it (for example a second HELLO, or an ACK for no in-flight batch). |
| `unsupported_version` | receiver | HELLO named a major version the receiver does not speak. |
| `unknown_collector` | receiver | The client certificate maps to no enrollment record. |
| `collector_id_mismatch` | receiver | `HELLO.collector_id` differs from the certificate's collector identity. |
| `batch_too_large` | either | Reserved for a session-level size violation; a single oversized BATCH is answered with ACK `rejected` `batch_too_large`. |
| `heartbeat_timeout` | either | No frame for three heartbeat intervals. |
| `server_busy` | receiver | The receiver refuses new sessions for now; the collector backs off. |
| `shutting_down` | either | The sender is stopping. |
| `internal_error` | either | The sender failed in a way the peer cannot act on. |

After a frame error or `malformed_message` the receiving side MUST close; it MUST NOT guess at the stream's next frame boundary.

## 12. Limits

| Limit | Value |
|---|---|
| Frame payload, protocol maximum | 1,048,576 bytes |
| `max_frame_bytes` a receiver may announce | 16,384 to 1,048,576 |
| `max_batch_bytes` | 4,096 up to, and strictly below, `max_frame_bytes`; collector default 524,288 |
| `max_batch_events` | 1 to 100,000; collector default 1,000 |
| Loss markers per batch | at most 1,024 |
| Batch age before it closes | 200 ms by default |
| `heartbeat_interval_ms` | 1,000 to 60,000; default 10,000 |
| ERROR `detail` | at most 256 bytes of printable ASCII |

A receiver SHOULD announce batch limits at least as large as its collectors' configured ones. A collector never sends a batch above the announced limits and never splits a spooled batch (its bytes are immutable): it keeps the batch in its spool, sends nothing after it in that stream and reports the condition in health (reference sender: `receiver_limits_exceeded`), so a configuration mismatch is visible and never becomes a quarantine or a silent loss.

## 13. Conformance

- `fixtures/transport/valid/`: both the schemas and the native reader accept each file, and the native encoder re-encodes it to the identical bytes.
- `fixtures/transport/invalid/`: both reject each file.
- `fixtures/transport/reader-only/`: the schemas accept, the native reader rejects (count, ranges, ordering, duplicate keys, values above 2^64 - 1, limits consistency).
- A receiver in any language MUST accept every `valid/` file and reject every `invalid/` and `reader-only/` file.
- Fuzzing: `fuzz_frame_decoder` and `fuzz_protocol_message` (`native/forge-sensor/fuzz/`), with a seed corpus written by the corpus generator.

## 14. Not in v1

Batch signatures and hash chains (2A, 2C); tenant assignment (2B, from the enrollment record); compression; multiplexing several streams in one session; session resumption tickets; any transport other than TLS 1.3 over TCP.
