# ForgeSensor spool on-disk format: segments 2.0, state files 1.0

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

Status: Phase 1D implementation (ADR-0023 decisions 6 to 9 and 11; DC-SEN-034 stream nonce; spool proposals P-1 loss ledger and P-2 quarantine bound, approved by Daniel on 2026-12-17). Code: `src/format.cpp` and `src/spool.cpp`.

All multi-byte integers are big-endian. Every length is checked against a bound before anything is allocated.

## State directory

The directory is created with mode `0700`. At open, the spool refuses it if it is not a directory, if another user owns it, or if it grants any group or other permission. The spool never follows a symbolic link in it (`O_NOFOLLOW`, `lstat`).

| Name                       | Content                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `spool.key`                | 32 raw key bytes from `RAND_priv_bytes`, mode `0600`; refused if broader or owned by another user |
| `next-segment-id`          | Segment ID counter (below)                                                                     |
| `commit`                   | Commit state (below)                                                                           |
| `loss-ledger`              | Loss ledger (below, P-1): loss ranges no marker has recorded yet                               |
| `run-marker`               | Run marker (below, C2): whether the last run of this directory ended with a clean close        |
| `segment-NNNNNNNNNN.afs`   | A segment; the ten decimal digits are its segment ID (1 to 4294967295)                         |
| `quarantine/`              | Mode `0700`: whole unreadable segments, copies of unauthenticated records and of an invalid loss ledger, all bounded together |
| `*.tmp`                    | Left by an atomic write that a crash interrupted; removed at open                              |

Every small file (key, counter, commit state, loss ledger, run marker) is written atomically: write `<name>.tmp`, fsync, close, rename over `<name>`, then fsync the directory. A new directory entry is made durable by an fsync of its parent.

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
| 8      | 2     | Major version (2). Any other major makes open fail with `not_supported`   |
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
| 96 + p  | Body: AES-256-GCM ciphertext (encrypted) or plaintext (test mode)         |
| 16 / 32 | Trailer: GCM tag (encrypted) or SHA-256 checksum (test mode)              |

**Encrypted (the default).** AES-256-GCM through OpenSSL EVP.

- Key: the segment key, HKDF-SHA256 (RFC 5869, extract then expand) with the spool key as input key material, the segment salt as salt, and as info the label `agentforge.sensor.spool.segment-key.v1`, a zero byte and the segment ID (4 bytes, big-endian). The spool key itself never encrypts a record.
- Nonce (12 bytes): the segment ID (4 bytes) followed by the record index (8 bytes).
- Additional authenticated data: the exact header bytes (salt included), then the 8-byte record index.

Two rules keep a key and nonce pair from repeating:

- Within a state directory that only moves forward, a (segment ID, record index) pair is never used twice. The counter rules above guarantee this, and `SpoolCrash.NoncesAreNeverReusedAcrossSegmentsRestartsAndCrashes` checks it.
- A state directory that is rolled back (a VM snapshot or a backup restored) restores an older counter together with the key, so the spool can create a segment ID it has used before. The reused segment gets a fresh salt and therefore a different segment key, so its nonces never repeat under one key. `SpoolCrash.RollingBackTheStateDirectoryNeverReusesAKeystream` and `SpoolFormat.SegmentSaltChangesTheKeystream` check this. Two salts collide with probability about 2^-256 per pair.

**Unencrypted test mode** (`SpoolOptions::encryption = false`, reported as `SpoolUsage::encryption == false`). The trailer is SHA-256(`"agentforge.sensor.spool.record-checksum.v1"`, a zero byte, the header bytes, the index, the body). A checksum detects damage but gives no authenticity. An encrypted spool quarantines a whole unencrypted segment without reading it, and the reverse also holds, so a forged checksummed segment is never read by a production spool.

### Body (96 bytes plus the payload)

| Bytes | Field                                                                            |
| ----- | -------------------------------------------------------------------------------- |
| 1     | Kind: 1 batch, 2 loss marker                                                     |
| 1     | Loss reason: 0 none (batch), 1 `spool_budget` (loss marker)                      |
| 2     | Reserved, 0                                                                      |
| 16    | Record ID: the batch ID, or a random ID (`RAND_bytes`) for a loss marker         |
| 16    | Boot ID                                                                          |
| 8     | Stream epoch                                                                     |
| 16    | Stream nonce: 128 random bits the collector draws once per run (DC-SEN-034); the record's stream is (collector ID, boot ID, epoch, nonce) |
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

At open the spool checks the directory and key permissions, loads the counter and key, removes `*.tmp` files (noting whether one was `run-marker.tmp`), and scans every segment in ID order. It then loads the commit state and the loss ledger, reads the run marker and rewrites it as `open` (below), writes the counter, trims and replays the ledger. The segment scan:

| Finding | Action | Counter |
| ------- | ------ | ------- |
| Header cut short (smaller than the largest possible header) | Removed. It never held a record, because the header is fsynced before any record is written. | `torn_records` |
| Bad magic, bad flags, ID unlike its name, encryption unlike the spool's, or unreadable | Whole segment moved to `quarantine/` | `quarantined_segments` |
| Newer major version | Open fails (`not_supported`); the file is left as it is | — |
| Earlier major version (segment format 1.0, which has no stream nonce) | Open fails (`not_supported`); the file is left as it is. It is delivered with the build that wrote it, or the state directory is moved aside | — |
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
- A marker that cannot be written because there is no space or because of an I/O error is counted in `loss_markers_unwritten`, and its range goes to the loss ledger (below). Dropped batches and events are always counted.
- The two reserved slots serve one episode at a time. An episode closed by `flush`, `close` or a stream change can use the last slot, and then the next episode cannot write its opening marker until acknowledgments free space. That happens, for example, after a restart while the spool is still full. The loss ledger keeps such ranges until a marker can be written (S-5, resolved by P-1).

## Loss ledger (`loss-ledger`, P-1)

The ledger holds loss ranges that no marker has recorded yet, so their exact description survives a restart while the spool is full.

| Bytes   | Field                                                                                 |
| ------- | ------------------------------------------------------------------------------------- |
| 8       | Magic `AFSPLDG\0`                                                                     |
| 2, 2    | Major (1), minor (0)                                                                  |
| 16      | Key ID                                                                                |
| 4       | Entry count (at most 256)                                                             |
| 72 each | Boot ID (16), stream epoch (8), stream nonce (16), first sequence (8), last sequence (8), dropped batches (4), events (4), created time of the first lost batch, monotonic nanoseconds (8) |
| 32      | SHA-256 of `"agentforge.sensor.spool.loss-ledger.v1"`, a zero byte, and the bytes above |

- *Entries.* When a closing marker cannot be written, the episode's range becomes an entry. A range that continues the last entry's range in the same stream extends it; anything else is a new entry, so no entry ever covers a sequence that was stored. The ledger holds at most 256 entries (about 18.5 KiB); a range beyond that is counted in `loss_ledger_overflow` and is visible at the receiver only as a gap.
- *The open episode.* Its unmarked range is also written to the ledger, at most once a second while batches are dropped. A crash loses the drops since the last write. They are a gap at the receiver only if later batches of the same stream are delivered. After a crash none are, because the restarted collector opens a new stream epoch, so they leave no trace there (test L12). A replayed range of an episode that was open at a crash is therefore a lower bound of that episode's loss, not its exact extent.
- *Replay.* At open, before each stored batch and on `flush`, entries are written as ordinary loss markers, oldest first, while the two reserved marker slots stay free. The ledger is then rewritten. A crash between the marker and the rewrite writes the marker again at the next replay; the receiver counts the second copy as a duplicate of a range it already holds.
- *Failure.* A failed write is counted in `loss_ledger_write_failures` and retried on the next append or flush; the entries stay in memory. When the write would make the ledger the only record of a range, that is, the open episode's range or a range whose closing marker could not be written, a failed write is retried once at once (C1, DEC-1D-123), and each failed attempt is counted. A single transient fault therefore cannot leave the range in memory alone. A failure that outlasts the retry still can, until the next successful write: a crash then loses the range without a record (the L4 window, open and High). Since C2 such a crash is no longer silent: the run marker shows the run ended without a clean close, so the next run reports a possible loss of unknown extent (below). The range itself is still lost, so L4 stays open until its corrected behaviour has passed the required validation. A ledger that fails its checksum, has another key ID or an invalid entry is not trusted (`loss_ledger_reset`): a copy goes to `quarantine/` within its bound, and the next write replaces it. A newer major version fails the open.
- *Authenticity.* Like the commit state, the ledger is checksummed and bound to the key ID, not authenticated. Someone who can write the state directory can already remove segments; the ledger adds no new capability (threat model D-04).

## Run marker (`run-marker`, C2)

The marker records whether the last run of the state directory ended with a clean close (C2, DEC-1D-123). It detects that a run ended uncleanly. It does not say what, if anything, was lost: a run that ended without a clean close has an unknown tail.

| Bytes | Field                                                                                  |
| ----- | -------------------------------------------------------------------------------------- |
| 8     | Magic `AFSPRUN\0`                                                                      |
| 2, 2  | Major (1), minor (0)                                                                   |
| 16    | Key ID                                                                                 |
| 1     | State: 1 open, 2 closed                                                                |
| 32    | SHA-256 of `"agentforge.sensor.spool.run-marker.v1"`, a zero byte, and the bytes above |

- *Open.* After reading the marker, the open rewrites it as `open` before it writes the counter, trims or replays anything. If that write fails, it is retried once at once; if the retry fails too, the open fails. A run whose crash could not be detected later never starts.
- *Close.* `close` rewrites the marker as `closed` only when the flush and the segment close succeeded and no loss range is held in memory alone. Otherwise the marker stays `open`. A failed write is counted in `run_marker_write_failures` and `close` returns the error; the marker is then `open` or, after a rename that was not made durable, possibly `closed`, which is the state this run would have written. A marker failure never turns an unclean end into a clean one.
- *Not removed.* The marker is rewritten as `closed`, not removed at a clean close. A missing marker cannot be told apart from a store written before C2, and such a store must never read as clean.

At open the marker gives one finding, in `SpoolUsage::previous_run`. Every finding but `none` and `closed` sets `previous_run_unclean`, which health reports for the whole run as `spool.previous_run_unclean` and the extended reason `spool_previous_run_unclean` (health 1.4).

| Finding | Meaning |
| ------- | ------- |
| `none` | No spool file existed: a new directory. Other files, such as the delivery's stream epoch store, do not count |
| `closed` | The previous run ended with a clean close |
| `open` | The previous run ended without a clean close: a crash, a kill, a failed close or a close with loss held in memory alone |
| `absent` | Spool files exist but no marker: a store written before C2, or a marker removed outside the spool. Unknown, never clean |
| `interrupted` | `run-marker.tmp` was left by a cut-short write of the marker |
| `invalid` | Bad checksum, magic, key ID, state, length or major version below 1 |
| `unreadable` | The marker could not be read |

A newer major version fails the open (`not_supported`). A later minor version is read.

*Limitation.* A build from before C2 that runs between two C2 runs leaves the marker as the earlier C2 run wrote it, so its crash is not detected. Only C2 builds should open a directory after the upgrade. The marker is checksummed and bound to the key ID, not authenticated, like the ledger (threat model D-04): someone who can write the state directory can make a crash read as a clean close.

**Outside the budget.** `budget_bytes` covers segment files only. Also on disk are the key (32 bytes), the counter, the loss ledger (at most about 18.5 KiB), the run marker (61 bytes), the commit state (at most 96 bytes plus 13 bytes per out-of-order acknowledgment, up to 1,000,000 of them, about 13 MB, briefly twice that while it is replaced), `quarantine/` (record copies and whole quarantined segments together bounded by `max_quarantine_bytes`), temporary files and file-system overhead.

## Concurrency

The spool supports one writer thread (`append`, `flush`) and one reader thread (`read_pending`, `acknowledge`, `quarantine`); `usage` can be called from any thread.

- The writer holds `writer_mutex_`; the reader holds `commit_mutex_`. Shared state (entries, segment table, counters) is under `state_mutex_`. The lock order is always writer or commit mutex, then state mutex.
- Encryption and file I/O run without the state mutex.
- A new segment is registered and marked active in one critical section, so a concurrent trim never removes it.
- `close` is called once, after both threads have stopped.

## Versioning

Segments and the small state files are versioned separately. A reader accepts segment major version 2, and state-file major version 1, with any minor version. A minor version may only add meaning to fields that its .0 version requires to be zero, or add new files (the run marker, C2, is one). Any other change needs a new major version, which earlier readers refuse. Segment format 1.0 (before the stream nonce, DC-SEN-034) was used only by pre-release builds of this branch and is refused, not converted: its records cannot name their stream.
