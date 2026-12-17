# ForgeSensor encrypted spool: Phase 1D review

**Status:** review complete. Four defects were fixed in the same change as this record. The three design limits of section 7 were decided by the owner on 2026-12-17: P-1 and P-2 approved before Phase 2 and implemented on the Phase 1D branch, P-3 measured in the capacity evaluation (DEC-1D-18, DEC-1D-19).
**Scope:** `native/forge-sensor/spool/`, as merged in 656c647 and unchanged up to 4a9d311. Files reviewed: `FORMAT.md`, `spool.hpp`, `spool.cpp`, `format.cpp`, the POSIX adapter, and the unit, crash and format tests.
**Requested by:** Daniel, 2026-12-08. The review covers:

- crash consistency;
- nonce safety;
- durable acknowledgment handling;
- storage-budget accounting;
- loss reporting when the spool is full.

**Method:**

- Read the code and the format document line by line.
- Write a regression test for each defect.
- Run a mutation check: with all four fixes reverted, exactly the five new or extended tests fail; with the fixes restored, all pass.

The review is portable and on paper. No power-cut test on real hardware was performed (section 8).

## 1. Findings

| # | Area | Finding | Severity | Disposition |
| - | ---- | ------- | -------- | ----------- |
| S-1 | Nonce safety | A rolled-back state directory reuses AES-GCM key and nonce pairs | Medium | **Fixed**: per-segment key from a random salt (section 3) |
| S-2 | Loss when full | A dropped batch whose opening marker could not be written was missing from the closing marker | Medium | **Fixed**: the batch joins the episode (section 6) |
| S-3 | Integrity reporting | An authentic second copy of a batch was counted as an integrity failure | Low | **Fixed**: new `duplicate_records` counter (section 2) |
| S-4 | Evidence preservation | Quarantining a segment could replace an earlier quarantined file of the same name | Low | **Fixed**: a numeric suffix is added (section 2) |
| S-5 | Loss when full | The two reserved marker slots serve one episode; after they are used, later loss has no marker until space is freed | Medium | P-1 approved (DEC-1D-18, 2026-12-17) and implemented on the Phase 1D branch as the loss ledger (`a556fbb`); not verified |
| S-6 | Budget | Whole quarantined segments and the commit state are outside the byte budget, and quarantined segments are unbounded | Low | P-2 approved (DEC-1D-18) and implemented on the Phase 1D branch (`7de0a00`): quarantined segments count against `max_quarantine_bytes`; not verified. The commit state stays outside the budget (documented in `FORMAT.md`) |
| S-7 | Acknowledgments | A head-of-line record left pending makes out-of-order acknowledgments accumulate. Past 1,000,000 they fail, and each acknowledgment rewrites the whole list | Low | Documented here and in the sender's contract. P-3: measured in the post-integration capacity evaluation (DEC-1D-19) |
| S-8 | Integration | Every collector process starts at stream epoch 1, so a restart in the same boot would reuse a stream identity | High for the transport | Met for restarts by the durable epoch store; for a restored state directory by the per-run stream nonce (DC-SEN-034, DEC-1D-16, `34e188b`) |

Residual risks that were already known are restated in section 8.

## 2. Crash consistency

**Holds:**

- **Segment creation.** The counter is persisted (temporary file, fsync, rename, directory fsync) before a segment is created. The segment is created exclusively with mode `0600`, then its header is written and fsynced, then the directory is fsynced.
- **Record visibility.** In `every_batch` mode, a record becomes readable only after its fsync.
- **Commit state.** The commit state is replaced atomically. Recovery removes temporary files, removes headerless segments, stops at a torn final frame, and applies the commit state only after scanning.
- **Trimming.** A segment is trimmed only after the settlement that empties it is durable.
- **Fault injection.** The existing crash tests inject a failure at every mutating file operation of a workload, under four crash modes, and check that no stored, unacknowledged record is lost. Recovery is itself crash-safe.
- **Lab runs at 8f9ac00.** The same tests passed on the lab's Linux ARM64 guest, non-root:
  - linux-integration preset: 488/488;
  - AddressSanitizer and UBSan: 488/488;
  - ThreadSanitizer: 476/476;
  - fuzz preset: 478/478.

**Fixed (S-3).** Suppose a write or an fsync fails and the caller appends the same batch again. If the first copy reached the disk after all and the machine then crashes, recovery finds two authentic copies. The second was counted in `unauthenticated_records`, which signals possible tampering. That was a false integrity alarm.

The second copy is now counted in `duplicate_records` and is not sent again. It does not keep its segment alive. Only an in-order, authentic copy qualifies, because the header and record index are bound into every record's authentication. A frame copied by anyone else therefore still fails as unauthenticated. Test: `Spool.RecoveryCountsAnAuthenticSecondCopyAsADuplicate`.

**Fixed (S-4).** A quarantined segment was renamed into `quarantine/` under its own name. A rename replaces its target, and segment names can recur after a rollback (section 3), so an earlier quarantined file could be destroyed. A name that is already taken now gets the suffix `.1`, `.2` and so on, up to 1,000. Beyond that, open fails rather than overwriting. Test: `Spool.QuarantineNeverReplacesAnEarlierQuarantinedSegment`.

**Limits, unchanged:**

- `interval` sync mode is weaker by design. Records can be sent before they are durable locally, and a crash loses the batches appended since the last fsync. The receiver sees those losses only as sequence gaps. The default is `every_batch`.
- **Inconsistent restores.** Suppose the commit state is restored from a later time than the segments. Recovery could then mark records written after the restore as settled and trim them unsent. This requires write access to the private state directory, or an operator restoring files inconsistently. An attacker with that access can delete segments anyway (section 8).

## 3. Nonce safety (S-1, fixed)

**Before.** Records were sealed with AES-256-GCM directly under the spool key. The nonce was the segment ID followed by the record index. The counter rules guarantee that a (segment ID, index) pair is never reused while the state directory moves forward.

**Defect.** A rollback restores an older counter together with the same key, for example after:

- a VM snapshot restore, which is a documented operation of the lab;
- a backup restore;
- a file-system rollback.

The spool then creates segment IDs it has already used and seals new records under the same key and nonces. Anyone holding segment copies from both sides of the rollback can then:

- recover the XOR of the two plaintexts at each repeated position;
- recover the GHASH authentication key, which allows forging records at those positions.

Because the key file sits on the same disk, this matters to holders of segment copies without the key, such as backups or exfiltrated segment files. Within a single rollback-free history the old design was correct.

**Fix.**

- Each encrypted segment header carries a 32-byte random salt.
- Records are sealed under a segment key: HKDF-SHA256, with the spool key as input key material, the salt as salt, and as info a label plus the segment ID.
- A segment ID reused after a rollback gets a fresh salt and therefore a different key. A key and nonce pair can then repeat only if two salts collide, which has a probability of about 2^-256 per pair.
- The salt is part of the header bytes, which are authenticated as additional data, so changing it fails authentication.
- The spool key itself no longer encrypts any record.

The format version stays 1.0. The layout has never been released, and no spool exists outside tests. The fuzz seeds were regenerated.

**Tests:**

- `SpoolFormat.SegmentSaltChangesTheKeystream`: with the spool key used directly, the two ciphertexts were identical.
- `SpoolCrash.RollingBackTheStateDirectoryNeverReusesAKeystream`: restores a snapshot of the state directory, writes the same batch at the same segment ID and index, and checks the keystreams differ.
- `SpoolFormat.RandomSegmentSaltsDiffer`.

**Other nonce rules, unchanged:**

- The counter is written before the key at first open.
- The spool refuses to open with a key but no valid counter.
- After a restart, a segment is never appended to again.
- Segment 4294967295 is refused.

## 4. Durable acknowledgment handling

**Holds:**

- Only a durable acknowledgment settles a record. A non-durable one is counted and leaves the record pending, so it is sent again after a reconnect.
- Settlement is applied in memory, persisted atomically, and reverted to pending if persistence fails.
- The base for the next commit state advances only after a successful write.
- A failed trim never turns an applied acknowledgment into an error.
- Acknowledgments are idempotent, and an unknown record ID is reported as such.

**Ambiguous outcome, by design.** If the rename or the directory fsync of the commit state fails, the new state may still have reached the disk. The spool reports a failure and the record stays pending. The worst case is that the batch is sent twice. Never a loss. The crash test models this explicitly.

**Contract for the sender and receiver:**

- After a failed acknowledgment, keep the record pending and retry the acknowledgment, or resend the batch after a reconnect.
- The receiver deduplicates by batch ID.

**S-7, open.**

- *How acknowledgments are stored.* Acknowledgments beyond the first pending record are stored individually, at 13 bytes each, up to 1,000,000.
- *What happens if one record stays pending.* If a record is never settled, for example because a sender bug never acknowledged or quarantined it, every later acknowledgment adds an entry.
- *Cost.* Each acknowledgment rewrites the whole list, so the cost grows with the backlog.
- *Failure.* At the limit, acknowledgments fail with `capacity_exceeded`. Trimming then stops, and the spool fills and drops batches with markers.
- *Consequence.* The loss is reported, not silent, but it is avoidable.

The sender must never leave a record pending indefinitely: a rejected batch is quarantined, and an unanswered batch is resent. Proposal P-3 covers the measurement.

## 5. Storage-budget accounting

**What `budget_bytes` covers:**

- `used_bytes` is the sum of the segment file sizes.
- A failed append counts the whole frame, because the file may hold any prefix of it.
- Appends assume a rotation, which costs one more segment header.
- After a batch is stored, two marker slots stay free, plus a third while a closing marker is pending.
- Tests check `used_bytes <= budget_bytes` after every operation of the budget workloads.

**What `budget_bytes` does not cover (S-6, now listed in `FORMAT.md`):**

| Item | Bound |
|---|---|
| Key | 32 bytes |
| Counter | A few bytes |
| Commit state | At most about 13 MB, briefly twice that while it is replaced |
| Temporary files | — |
| File-system overhead | — |
| Quarantine copies | `max_quarantine_bytes` |
| Whole quarantined segments | **Not bounded** |

Segments are quarantined only when they are damaged or tampered with, so the growth needs disk corruption or write access to the private directory. It is still a gap in the bound. Proposal P-2 closes it.

## 6. Loss reporting when the spool is full

### 6.1 What holds

- A batch that does not fit is dropped and counted in `dropped_batches` and `dropped_events`. `append` reports `dropped` and never blocks.
- The first drop of an episode writes an opening marker into a reserved slot at once. Later drops accumulate in memory.
- The closing marker is written into the second reserved slot:
  - before the next stored batch;
  - on `flush` or `close`;
  - when the stream changes.
- A crash loses only the closing marker. The receiver still sees the sequence gap after the opening marker.

### 6.2 Fixed (S-2)

When the opening marker could not be written, the dropped batch was counted but not added to the episode's pending range. Causes include:

- no reserved slot left;
- an I/O error.

A closing marker written later then began at the next dropped batch, leaving the first batch's range unexplained in the stream. The batch now joins the pending range, so the closing marker covers it. Test: the extended `Spool.StreamChangeClosesTheDropEpisode`.

### 6.3 Open (S-5): the reserved slots serve one episode

**The mechanism.** Two slots serve one episode: one for the opening marker, one for the closing marker. If an episode is closed while the spool is still full, the last slot is used. Such a close happens on `flush`, `close` or a stream change. The next episode then has no slot for any marker until acknowledgments free space.

**The usual case is a restart while the spool is full:**

1. The first run's `close` writes its closing marker into the last slot.
2. The next run's drops are counted only in memory.
3. If that run also ends while the spool is full, its counts are not in the evidence stream at all.

**Mitigations already in place:**

- the sequence gap at the receiver, when a later batch of the same stream arrives;
- an unterminated stream, when lifecycle events are on and the stop record is lost.

**Mitigations required of the integration (S-8):**

- Stream epochs must increase across process restarts within a boot. Then a run whose every batch was dropped still appears as a missing epoch.
- Today every process starts at `initial_stream_epoch` = 1. Two processes in one boot would also reuse a (collector, boot, epoch) identity, with sequences restarting at 1, which the receiver must treat as a conflict.
- The collector integration therefore persists the next stream epoch in its state directory and advances it before each start, with the same write-before-use rule as the segment counter.

The loss is detectable but not described exactly, so S-5 does not meet the objective of zero silent losses with exact accounting. Proposal P-1 addresses it.

## 7. Proposals for owner decision

These change the design recorded in ADR-0023, so they need Daniel's approval. None of them changes which data is dropped.

**P-1: loss ledger.**

- *What it is.* A small checksummed file of fixed maximum size, outside the segments, replaced atomically.
- *When it is written.* It holds loss that no marker could record, per stream: sequence range, batches, events and first creation time.
- *How it is bounded.* Entries are merged per stream.
- *How it is replayed.* As soon as space allows, it is written out as a marker.
- *Write frequency.* At most once per second while dropping, and at `close`. A crash loses only the drops since the last write, which remain visible as a gap.
- *Effect.* Exact loss counts survive restarts while the spool is full. Each run can describe its loss once space returns.

**P-2: bound whole quarantined segments.**

- Count quarantined segments against `max_quarantine_bytes`.
- Above the bound, refuse to open with an explicit error (fail closed) rather than grow without limit, and report the condition in health.
- Quarantined evidence is never deleted automatically.

**P-3: measure acknowledgment cost.**

- Measure in the post-integration capacity test: durable acknowledgment latency, commit-state size and fsync rate.
- If the cost limits sustained throughput, consider coalescing several acknowledgments into one commit-state write.

## 8. Residual risks and limits of this review

- **Key custody.** The spool key sits in the state directory on the same disk as the segments. It is not held in a KMS or an enrolled device key. A privileged local attacker can read the key, or delete and forge segments. Encryption protects segment copies held without the key, and authentication detects changes made without it.
- **Power cuts.** No power-cut test on real hardware was performed. Crash consistency rests on:
  - the POSIX contract, modelled by the in-memory crash file system;
  - the POSIX adapter's fsync calls (with `F_FULLFSYNC` on macOS);
  - directory fsync.

  File-system behaviour under power loss, such as ext4 delayed allocation, has not been tested.
- **Lab runs predate the fixes.** The Linux, sanitizer and fuzz results cited above ran at 8f9ac00, before these fixes. The fixed spool is covered by the next lab run of the same checks, recorded in `docs/evidence/phase-1d/README.md`.
