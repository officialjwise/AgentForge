# Spool audit (test-only)

An independent, read-only audit of a ForgeSensor spool state directory. It exists for the pre-merge
validation scenario C1 (a known persisted backlog, then SIGKILL; `docs/planning/phase-1d-premerge-validation.md`
section 4), where the collector's own reports are not enough to establish what it persisted.

Nothing here is linked into a collector or any product binary.

## Independence

- `spool_audit.cpp` is written from `../FORMAT.md` and calls OpenSSL directly (HKDF-SHA256, AES-256-GCM, SHA-256). It includes and links nothing of `agentforge::sensor_spool` or `../src`, `../include`.
- The unit tests and `forge-sensor-spool-audit-fixture` do use the spool library, only to write the state directories that the audit then reads. That is fixture creation, not part of the tool.
- `spool_frames_check.py` is a second, keyless reader (Python standard library, run with `python3 -I`).

## Pieces

| Target or file                                      | Purpose                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| `agentforge::sensor_spool_audit`                    | The library: `audit_state_directory(dir, key_file, keep_payloads)`       |
| `forge-sensor-spool-audit`                          | The CLI; prints one JSON document                                        |
| `spool_frames_check.py`                             | Keyless cross-check: frames per segment and the commit checksum          |
| `forge_sensor_spool_audit_tests`                    | gtest suite (label `portable`)                                           |
| `forge-sensor-spool-audit-fixture`                  | Writes a small state directory for the cross-check test                  |
| `forge_sensor_spool_audit_crosscheck` (CTest)       | Compares the Python check with the audit tool on that directory          |

## Use

```bash
forge-sensor-spool-audit --state-dir DIR [--key-file FILE] [--payloads]   # default key: DIR/spool.key
python3 -I spool_frames_check.py --state-dir DIR
```

Both print one JSON document to stdout. 64-bit values (sequences, epochs, created times) are decimal strings; counts are numbers (`docs/api/conventions.md`). `--payloads` adds each record's decrypted payload as `payload_hex`: scenario C1 compares those bytes, the exact BATCH payloads, with what the receiver stored. Payloads can be large, and in a real spool they hold collected records: use the option on test spools only.

Exit status of both tools:

| Code | Meaning                                                                                              |
| ---- | ---------------------------------------------------------------------------------------------------- |
| 0    | Complete, and nothing is wrong: every frame authenticated (audit) or framed (Python check)          |
| 1    | Complete, with integrity findings; the report is still printed                                       |
| 2    | Usage error, or the directory or the key cannot be read (also a symbolic link); message on stderr   |

## What the audit reports

- **Records.** A frame is a record only when it authenticates (AES-256-GCM tag, or the SHA-256 checksum of the unencrypted test mode) and its 96-byte body is valid. Per record: segment, record index, kind (`batch` or `loss_marker`), loss reason, record ID, boot ID, stream epoch and nonce, sequence range, event count, dropped batches, creation time, payload length and payload SHA-256, and the settled state.
- **Settled state.** From the commit state: a record at or before the settled-through position is `acknowledged` (the commit state does not say whether one of them was quarantined); out-of-order entries are `acknowledged` or `quarantined`; everything else is `unsettled`. A commit state that is missing is normal (nothing acknowledged) and leaves every record unsettled. One that fails its checksum, has another key ID or is malformed is reported as a finding and also leaves every record unsettled, as the spool does.
- **Never counted as records, reported separately:** unauthenticated frames (tag or checksum mismatch, invalid body, wrong key, repeated or decreasing index, impossible length) with segment, offset and reason; a torn final frame or a header cut short; segments with a bad header (not read at all); record-index gaps.
- A second authentic copy of a record ID is flagged `duplicate_record_id` and counted in the summary, but it is not an integrity finding (the spool treats it the same way).
- Directory entries that are not segments or the commit state (`spool.key`, `loss-ledger`, `next-segment-id`, `quarantine`) are only listed.

## Limits

- The commit state and the loss ledger are checksummed and bound to the key ID, not authenticated (FORMAT.md; threat model D-04). Someone who can write the directory can forge them. The audit verifies the commit state and reports it; it does not read the loss ledger.
- A passing audit says the frames in the directory are the ones written under the key. It does not say that nothing was removed: whole segments can be deleted, and the audit sees only record-index gaps inside a segment.
- It reads each segment into memory (files over 1 GiB are refused), so it is for test-sized spools.
- Reading is not locking: audit a directory whose writer is stopped, or repeat the audit until two consecutive results agree (scenario C1 does so).
- The audit never writes, renames, locks or deletes, and refuses a state directory, a state file or a key file that is a symbolic link.
- It accepts segment major version 2 and state-file major version 1 with any minor version, like the format's versioning rule. Segment format 1.0 is reported as a bad segment.
