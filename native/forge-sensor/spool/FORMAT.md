# ForgeSensor spool on-disk format, version 1.0

Status: Phase 1D implementation (ADR-0023 decisions 6 to 9 and 11). Code: `src/format.cpp` and `src/spool.cpp`.

All multi-byte integers are big-endian. Every length is checked against a bound before anything is allocated.

## State directory

The directory is created with mode `0700`. At open, the spool refuses it if it is not a directory, if another user owns it, or if it grants any group or other permission. The spool never follows a symbolic link in it (`O_NOFOLLOW`, `lstat`).

| Name                       | Content                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `spool.key`                | 32 raw key bytes from `RAND_priv_bytes`, mode `0600`; refused if broader or owned by another user |
| `next-segment-id`          | Segment ID counter (below)                                                                     |
| `commit`                   | Commit state (below)                                                                           |
| `segment-NNNNNNNNNN.afs`   | A segment; the ten decimal digits are its segment ID (1 to 4294967295)                         |
| `quarantine/`              | Mode `0700`: whole unreadable segments, and bounded copies of unauthenticated records          |
| `*.tmp`                    | Left by an atomic write that a crash interrupted; removed at open                              |

Every small file (key, counter, commit state) is written atomically: write `<name>.tmp`, fsync, close, rename over `<name>`, then fsync the directory. A new directory entry is made durable by an fsync of its parent.

## Segment ID counter (`next-segment-id`)

| Bytes | Field                                                                               |
| ----- | ----------------------------------------------------------------------------------- |
| 8     | Magic `AFSPCTR\0`                                                                   |
| 2     | Major version (1)                                                                   |
| 2     | Minor version (0)                                                                   |
| 4     | Next segment ID (not 0)                                                             |
| 32    | SHA-256 of `"agentforge.sensor.spool.counter.v1"`, a zero byte, and the bytes above |

The counter is persisted before a segment is created, so a crash can skip an ID but never reuse one. On the first open the counter is written before the key, so a crash between the two leaves a counter without a key, which is safe. If the key exists but the counter is missing or invalid, the spool refuses to open (`invalid_state`) because an AES-GCM nonce could repeat. At open the counter becomes the larger of its stored value and the highest segment ID found plus one. The spool refuses to create segment 4294967295 or wrap past it (`capacity_exceeded`): a new key is needed.

## Segment

A segment starts with a header and then holds records. Records are only appended. After a restart the spool never appends to an old segment: the first append starts a new one. A segment is rotated when the next record would exceed `segment_bytes` or when the stream epoch changes. The old segment is fsynced before the new one is created. Creating a segment means: persist the counter, create the file exclusively with mode `0600`, write the header, fsync it, and fsync the directory.

### Header (78 bytes plus the collector ID)

| Offset | Bytes | Field                                                                    |
| ------ | ----- | ------------------------------------------------------------------------ |
| 0      | 8     | Magic `AFSPOOL\0`                                                        |
| 8      | 2     | Major version (1). A newer major makes open fail with `not_supported`     |
| 10     | 2     | Minor version (0)                                                        |
| 12     | 2     | Flags: bit 0 set means encrypted; every other bit must be 0              |
| 14     | 2     | Reserved, 0                                                              |
| 16     | 4     | Segment ID; must match the file name                                     |
| 20     | 8     | Stream epoch                                                             |
| 28     | 16    | Key ID: the first 16 bytes of SHA-256(`"agentforge.sensor.spool.key-id.v1"`, a zero byte, the key); zero when unencrypted |
| 44     | 32    | Segment salt: 32 random bytes (`RAND_bytes`) when encrypted, zero when unencrypted; the salt of the segment key |
| 76     | 2     | Collector ID length (1 to 128)                                           |
| 78     | n     | Collector ID, printable ASCII 0x21 to 0x7E                               |

### Record frame

| Bytes   | Field                                                                     |
| ------- | ------------------------------------------------------------------------- |
| 4       | Length of everything after this field (index + sealed body + trailer)     |
| 8       | Record index: 0, 1, 2 … within the segment                                |
| 80 + p  | Body: AES-256-GCM ciphertext (encrypted) or plaintext (test mode)         |
| 16 / 32 | Trailer: GCM tag (encrypted) or SHA-256 checksum (test mode)              |

**Encrypted (the default).** AES-256-GCM through OpenSSL EVP.

- Key: the segment key, HKDF-SHA256 (RFC 5869, extract then expand) with the spool key as input key material, the segment salt as salt, and as info the label `agentforge.sensor.spool.segment-key.v1`, a zero byte and the segment ID (4 bytes, big-endian). The spool key itself never encrypts a record.
- Nonce (12 bytes): the segment ID (4 bytes) followed by the record index (8 bytes).
- Additional authenticated data: the exact header bytes (salt included), then the 8-byte record index.

Two rules keep a key and nonce pair from repeating:

- Within a state directory that only moves forward, a (segment ID, record index) pair is never used twice. The counter rules above guarantee this, and `SpoolCrash.NoncesAreNeverReusedAcrossSegmentsRestartsAndCrashes` checks it.
- A state directory that is rolled back (a VM snapshot or a backup restored) restores an older counter together with the key, so the spool can create a segment ID it has used before. The reused segment gets a fresh salt and therefore a different segment key, so its nonces never repeat under one key. `SpoolCrash.RollingBackTheStateDirectoryNeverReusesAKeystream` and `SpoolFormat.SegmentSaltChangesTheKeystream` check this. Two salts collide with probability about 2^-256 per pair.

**Unencrypted test mode** (`SpoolOptions::encryption = false`, reported as `SpoolUsage::encryption == false`). The trailer is SHA-256(`"agentforge.sensor.spool.record-checksum.v1"`, a zero byte, the header bytes, the index, the body). A checksum detects damage but gives no authenticity. An encrypted spool quarantines a whole unencrypted segment without reading it, and the reverse also holds, so a forged checksummed segment is never read by a production spool.

### Body (80 bytes plus the payload)

| Bytes | Field                                                                            |
| ----- | -------------------------------------------------------------------------------- |
| 1     | Kind: 1 batch, 2 loss marker                                                     |
| 1     | Loss reason: 0 none (batch), 1 `spool_budget` (loss marker)                      |
| 2     | Reserved, 0                                                                      |
| 16    | Record ID: the batch ID, or a random ID (`RAND_bytes`) for a loss marker         |
| 16    | Boot ID                                                                          |
| 8     | Stream epoch                                                                     |
| 8     | First sequence                                                                   |
| 8     | Last sequence (first ≤ last)                                                     |
| 4     | Event count (events in the batch, or events lost)                                |
| 4     | Dropped batches (0 for a batch; at least 1 for a loss marker)                    |
| 8     | Created time, monotonic nanoseconds (for a loss marker, that of the first lost batch) |
| 4     | Payload length; must equal the remaining bytes; 0 for a loss marker              |
| p     | Payload: opaque bytes, at most `max_payload_bytes` (absolute limit 16 MiB)       |

## Commit state (`commit`)

| Bytes   | Field                                                                                 |
| ------- | ------------------------------------------------------------------------------------- |
| 8       | Magic `AFSPCMT\0`                                                                     |
| 2, 2    | Major (1), minor (0)                                                                  |
| 16      | Key ID                                                                                |
| 1       | 1 if a settled-through position follows, else 0                                       |
| 4 + 8   | Settled-through position (segment ID, record index): every record at or before it is settled |
| 4       | Count of settled records after that position (out-of-order acknowledgments; at most 1,000,000) |
| 13 each | Segment ID (4), record index (8), state (1 = durably acknowledged, 2 = quarantined after rejection) |
| 32      | SHA-256 of `"agentforge.sensor.spool.commit.v1"`, a zero byte, and the bytes above    |

A durable acknowledgment changes the in-memory state, persists the whole commit state atomically, and only then removes segments whose records are all settled. If persisting fails, the record returns to pending and the call fails. Removal is retried by the next acknowledgment and at the next open, and its failure never fails an applied acknowledgment. A settled-through position is used as the base for the next one only after it is durable.

The following never cause a loss: a commit state that is missing, fails its checksum, or has another key ID makes every record unsettled (`commit_state_reset`), which can only cause duplicates. A newer major version fails the open.

## Recovery

At open the spool checks the directory and key permissions, loads the counter and key, removes `*.tmp` files, and scans every segment in ID order:

| Finding | Action | Counter |
| ------- | ------ | ------- |
| Header cut short (smaller than the largest possible header) | Removed. It never held a record, because the header is fsynced before any record is written. | `torn_records` |
| Bad magic, bad flags, ID unlike its name, encryption unlike the spool's, or unreadable | Whole segment moved to `quarantine/` | `quarantined_segments` |
| Newer major version | Open fails (`not_supported`); the file is left as it is | — |
| Another collector ID | Open fails (`invalid_state`) | — |
| Incomplete final frame (torn write) | Ignored; scanning of this segment stops | `torn_records` |
| Impossible length prefix | The rest of the segment is not trusted; a bounded copy goes to `quarantine/` | `unauthenticated_records` |
| Tag or checksum mismatch, invalid body, wrong key, repeated or decreasing index | Never returned; counted as settled for trimming; bounded copy | `unauthenticated_records` |
| Authentic, in order, but with a record ID already found (a batch appended again after a failed write or fsync whose first copy reached the disk after all) | Not returned a second time; counted as settled for trimming; no copy | `duplicate_records` |
| Index that skips ahead | Record accepted if it authenticates | `record_index_gaps` (the size of the gap) |

Everything in `quarantine/` is bounded by `max_quarantine_bytes`, which counts what earlier runs kept. A record copy beyond the bound is skipped and counted in `quarantine_copies_skipped`. A whole segment is renamed rather than copied, and counts against the same bound (P-2): if moving it would exceed the bound, open fails with `capacity_exceeded`, the segment stays where it is and nothing is deleted. The operator preserves `quarantine/` and the segment as evidence, then moves them aside or raises the bound. A name already taken in `quarantine/` (possible after a rollback) gets a suffix `.1`, `.2` and so on, up to 1000, so an earlier quarantined file is never replaced; beyond that, open fails. After the scan, the commit state is applied and segments whose records are all settled are removed. Unsettled records are then readable in order with their original record ID, stream identity, sequence range and creation time. `read_pending` authenticates each record again as it reads it; a record changed on disk since recovery is counted and never returned.

## Durability and budget

**`SyncMode::every_batch` (the default).** The segment is fsynced before `append` returns, and a record becomes readable only after that fsync.

**`SyncMode::interval`** is weaker. The segment is fsynced when `sync_interval` has passed, and on flush and close. Records can be read and sent before they are durable locally, and a crash loses the batches appended since the last fsync.

A failed write or fsync abandons the active segment, and the next append starts a new one. After a failed fsync the durability of the record is unknown, so it can reappear after a restart. That gives a duplicate, never a loss.

**Budget.** `used_bytes` is the sum of the segment file sizes, and it never exceeds `budget_bytes`. A marker slot is the size of one segment header plus one empty record. The spool stores a batch only if, after storing it (assuming a rotation), two marker slots stay free, plus a third when a closing marker is pending.

**Dropping.** Otherwise the batch is dropped and `append` reports `dropped`; it never blocks.

- The first drop of an episode writes an opening loss marker at once into one free slot (reason `spool_budget`, the batch's sequence range, 1 dropped batch).
- Later consecutive drops of the same stream accumulate in memory. They are written as one closing marker into the last free slot before the next stored batch, on `flush`/`close`, or when the stream (boot ID or epoch) changes.
- If the opening marker cannot be written, the batch joins the episode's pending range instead, so the closing marker covers it.
- A crash during an episode loses only the closing marker; the sequence gap remains visible to the receiver.
- A marker that cannot be written because there is no space or because of an I/O error is counted in `loss_markers_unwritten`. Dropped batches and events are always counted.
- The two reserved slots serve one episode at a time. An episode closed by `flush`, `close` or a stream change can use the last slot, and then the next episode cannot write its opening marker until acknowledgments free space. That happens, for example, after a restart while the spool is still full. Its loss is then only in the counters and, at the receiver, a sequence gap or an unterminated stream. This is a known limit; see `docs/security/reviews/forgesensor-spool-1d.md`.

**Outside the budget.** `budget_bytes` covers segment files only. Also on disk are the key (32 bytes), the counter, the commit state (at most 96 bytes plus 13 bytes per out-of-order acknowledgment, up to 1,000,000 of them, about 13 MB, briefly twice that while it is replaced), `quarantine/` (record copies and whole quarantined segments together bounded by `max_quarantine_bytes`), temporary files and file-system overhead.

## Concurrency

The spool supports one writer thread (`append`, `flush`) and one reader thread (`read_pending`, `acknowledge`, `quarantine`); `usage` can be called from any thread.

- The writer holds `writer_mutex_`; the reader holds `commit_mutex_`. Shared state (entries, segment table, counters) is under `state_mutex_`. The lock order is always writer or commit mutex, then state mutex.
- Encryption and file I/O run without the state mutex.
- A new segment is registered and marked active in one critical section, so a concurrent trim never removes it.
- `close` is called once, after both threads have stopped.

## Versioning

A reader accepts major version 1 with any minor version. A minor version may only add meaning to fields that version 1.0 requires to be zero, or add new files. Any other change needs a new major version, which version 1 readers refuse.
