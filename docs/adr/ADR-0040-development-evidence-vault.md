# ADR-0040: Development evidence vault: format, append-only ledgers, retention and the read contract

| Field | Value |
|---|---|
| Status | **Accepted for the development implementation** by the product owner on 2026-12-23, under the conditions listed below (DEC-1D-183). Acceptance for production is separate and has not been given. **A development vault is implemented** in [`native/forge-forensics`](../../native/forge-forensics/README.md): storage, ingestion, custody, cases, holds, retention, disposition, queries, export bundles, recovery and the command line. Section 15 lists where it does not follow this ADR yet. What was tested, on which revision, and what was not is in the [evidence record](../evidence/phase-2b/README.md). The joint slice with Phase 3B (section 12.5) is not finished. The Phase 3B session agreed to the design of section 12 |
| Date | 2026-12-22; adopted for development on 2026-12-23 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Claude Code session that works on Phases 2A and 2B |
| Finalize in | Adopted for development before any vault code. Production retention durations, legal-hold ownership, production key management and the production vault are decided in Phase 9B |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md); [prompt 02b](../../prompts/02b-ingestion-vault-custody.md); [prompt 03b](../../prompts/03b-identity-authorization-evidence-api.md) |
| Owner decisions used | DEC-1D-158 (5), DEC-1D-162 (4) to (8), DEC-1D-163 (2) and (3), DEC-1D-164 (2) and DEC-1D-165 (3), all of 2026-12-22, and DEC-1D-183, DEC-1D-184 and DEC-1D-212 of 2026-12-23. These eight decisions and the register entries DC-EVD-006 and DC-EVD-007 are recorded in coordination records not yet published; this applies to every place in this document that cites one of them. DEC-1D-35, DC-EVD-002, DC-EVD-004 and OD-08 are published in this repository |

## Context

Phase 2B builds the first component that stores evidence: a development ingestion service and a file-based vault. Prompt 02b specifies what it does. It leaves to this ADR the storage format, the rules that make the store append-only and recoverable, and the retention design.

Three owner decisions of 2026-12-22 shape it:

- **OD-08.** The final production retention duration is deferred to Phase 9B. Before persistent evidence storage is implemented, the development retention policy, the configurable keys, the data lifecycle, the deletion behaviour, the preservation obligations and the interaction with integrity and key retirement are defined. The development design may keep evidence with no built-in expiration, subject to storage capacity safeguards. Eligibility may be calculated automatically. Irreversible disposal requires an explicit, authorized and custody-recorded action. The design includes configurable retention policies, storage quotas, capacity warnings, preservation holds and retention metadata.
- **Derived evidence.** Disposing of a signed original while derived envelopes with related metadata remain is a registered gap (DC-EVD-007). Disposal of the original is never described as complete erasure. The design defines the distinction; the broader disposition decision is made before production.
- **The 3B interface.** For the initial 2B scope the read-only library and command-line direction stays. The typed read contract that Phase 3B expects is defined, with its ownership, authorization boundaries, error semantics and integration tests. 3B's custody-append requirement is not removed; any functionality that requires custody recording stays unavailable until the path exists and is verified.

Nothing here sets a production value.

## Conditions of the adoption

The owner adopted this design for development on 2026-12-23 (DEC-1D-183) under these conditions. Each one is a requirement on the implementation and is tested before the slice that carries it is called done.

| Condition | Where it is met |
|---|---|
| Evidence history and custody history are append-only | Sections 3 and 6 |
| Storage is durable before a success acknowledgement, and an incomplete durable write is never acknowledged | Section 5 |
| The full disk flush applies wherever it is available, and its cost in durability and performance is measured | Section 5 |
| Recovery is safe and deterministic, and never rolls back or loses a batch that has a durable success acknowledgement | Section 6 |
| Processing is idempotent, with explicit handling of duplicates and conflicts | Sections 6 and 7 |
| Tenants are isolated, and access to evidence is scoped | Sections 2, 3, 4 and 12 |
| Quotas are managed, with capacity warnings | Section 9.3 |
| No evidence is deleted irreversibly by an automatism; holds are explicit and disposition is controlled; keeping is the default | Sections 9 and 10 |
| Rejections and custody are recorded verifiably, and no required record is lost silently | Sections 3, 3A and 12.4 |
| Rejections are summarized during a flood in a controlled way; counts, time ranges, rejection classes and the limits of what a summary proves stay visible | Section 3A |
| A source's statement about lost records counts only when it is authenticated and signed. It never shows that the missing records were recovered, and it never turns an incomplete verdict into a complete one | Section 7 |
| Every crash boundary, storage failure, partial write, repeated submission and restart is tested; where the environment prevents a test, the record says so | Section 6 |

## Decision

### 1. What the development vault is, and is not

A directory tree on one host, written by one operating system account, for synthetic and development data. It makes alteration **detectable** against an independent copy of a checkpoint. It cannot **prevent** alteration: anyone with the same account, or an administrator, can change files, keys and anchors together. Its anchors are local files and are not independent. Its actor is unauthenticated. There is no write-once storage. These sentences go verbatim into the component's README and the threat model. Production guarantees come from Phase 9B.

### 2. Layout and format version

The layout of prompt 02b section 8 is adopted: a vault root outside the repository with `VAULT_FORMAT`, `config/vault.json`, a registry log, and per tenant an evidence ledger, a custody ledger, a rejection log, acquired objects, derived objects, a quarantine and a recovery area; a keystore directory and an anchor directory on separate paths.

- `VAULT_FORMAT` holds `agentforge-dev-vault/1`. A binary refuses a vault whose major version is newer than its own. An older major needs an explicit, tested migration that only appends.
- The marker and `config/vault.json` carry `data_class: synthetic_development`. Disposition (section 10) is refused in a vault without that mark.
- Objects are addressed by the tagged SHA-256 of their bytes, in two directory levels.
- A second recovery area at the vault root takes what recovery moves from the two logs that belong to no tenant (section 6, addition 9).

### 3. Chained logs

One primitive serves the evidence ledger, the custody ledger and the registry log.

- A segment is a file of JSON Lines. Each line is one canonical JSON object: `entry_version`, `ledger_id`, `position`, `prev_entry_hash`, `body_hash`, `entry_hash`, `body`. Canonical JSON holds no raw newline, so the framing is unambiguous.
- Two-level hashing: `body_hash` is the tagged hash of the canonical body; `entry_hash` is the tagged hash of `prev_entry_hash || body_hash`, 32 raw bytes each. A reader can verify the chain with a body elided, which is what a scoped export needs.
- **An elided body must not be guessable.** Many bodies hold few unknown values, so a reader of an export could otherwise try candidates against the `body_hash` that stays. Every evidence ledger body therefore carries a `salt` of 128 random bits, as a source record does, and a custody body its random `custody_id`. The writer refuses a body without it. Added on 2026-12-22 with section 10A. The rejection log and the registry log have no such value, because no export contains them.
- Each log has its own pair of domain tags, additions to the append-only registry of `native/evidence-integrity`, each with a golden vector. The names were chosen for slice S2a on 2026-12-22:

  | Log | Body tag | Entry tag | Identity (`ledger_id`) |
  |---|---|---|---|
  | Evidence ledger | `ledger-entry-body` | `ledger-entry` | `evidence:<vault_id>:<tenant_id>` |
  | Custody ledger | `custody-record` | `custody-entry` | `custody:<vault_id>:<tenant_id>` |
  | Rejection log | `rejection-record` | `rejection-entry` | `rejections:<vault_id>:<tenant_id>`, or `:unattributed` |
  | Registry log | `registry-event` | `registry-entry` | `registry:<vault_id>` |

  A `vault_id` holds at most 64 characters of `[A-Za-z0-9._-]`. A colon is not allowed in it, because two logs could otherwise share one identity.
- **The start of a log.** The first entry's `prev_entry_hash` is `H(log-genesis, ledger_id)`, never null. Every later hash therefore depends on the log's identity, and entries cannot be moved to the log of another tenant, vault or kind, even with their positions and predecessors rewritten.
- **Signed entries.** Each entry of the custody ledger and the registry log also carries a signature over the 32 raw bytes of `entry_hash`, under `sig/custody-record` or the new `sig/registry-event`. The entry hash covers the body and all history before it. Both use the vault's `custody_signing` key: the released key record has four purposes and none for a registry, and the separate signature domains keep one from being accepted as the other. A purpose of its own is a question for the production vault.
- **Entry types are open registries**, as the event types and the access operations are. A reader that meets a type it does not know still checks the chain, and reports the entry as not understood.
- A full segment is sealed: its file is flushed, made read-only, and the next segment's first entry names the last hash of the sealed one.
- **Reading an entry does not prove it was flushed.** An entry written by a process that died before its sync can be read by the next one and still be lost with the power. A writer therefore syncs a log once after it opened it or found new entries in it, before it acknowledges anything that rests on what it read.
- The rejection log uses the same primitive (approved by the owner, DEC-1D-163 (3) and DEC-1D-164 (2)). Its guarantees and bounds are section 3A.
- A linear chain is enough at development scale. A Merkle log is the recorded option for later growth.
- **What a chain does not show.** Removing entries from the end leaves a valid, shorter log. Rewriting the end and every hash after the change does too, where the entries are not signed. Only a checkpoint kept elsewhere shows either (section 8). The golden vectors contain both cases with the result "nothing found".

### 3A. The rejection log

**Integrity.** Each tenant's rejection log, and the vault-level log for submissions that could not be attributed to a tenant, is a chained log with its own tags. Removing or altering a record in the middle breaks the chain. Removing records from the end is detectable because every `checkpoint_written` entry of the evidence ledger records the current head (position and entry hash) of the tenant's rejection log and custody ledger, and the registry log does the same for the vault-level log. Rejection records are not individually signed; the signed checkpoint covers them through those heads. A checkpoint covers the entries before its own `checkpoint_written` entry, so the heads recorded there are covered by the **next** checkpoint. Until then the newest rejection and custody records are protected by their own chain only (and the custody records by their signatures).

**Recovery.** The tail rule of section 6 applies: a damaged last line is moved to the recovery area with its hash, and a recovery record says so. A rejection is never the reason ingestion stops: if the rejection log itself cannot be written, the submission is still refused, a counter increases and health reports it.

**A refusal without a tenant can be written later (2026-12-25, [DC-EVD-032](../planning/deferred-capabilities.md)).** `forge-ingestd` has one thread for every tenant, and that thread does not wait for the lock of the vault-level log. A refusal that finds the lock held waits in the memory of the program. The next refusal that finds the lock free, or the next round of upkeep, writes those that wait, in their order and at most 32 at once. Such a record keeps the time of the refusal and says `written later than this time`. A record that another program wrote meanwhile can stand before it with a later time. At most 256 refusals wait. One that finds no place is counted and is not in the log. The service's events report that this happened, and the number once those that wait are written. The last upkeep before the program stops waits for the lock up to the usual 5 seconds; what it cannot write is counted and reported the same way. **What this gives up:** a program that is killed loses the refusals that wait in its memory, and nothing in the vault says so. Before this change the thread waited, so a killed program lost at most the one refusal it was working on. No evidence is concerned: a refusal in this log is of a submission that no tenant could be named for, and nothing was acknowledged. A tenant's own log of refusals does not work this way.

**Mistakes of the vault's own program.** If ingestion fails because of the program itself before anything of the batch is in the ledger (for example, no identifier could be made), the refusal is recorded with the reason `internal_error`. The collector is told to keep the batch. If the custody record of a batch that is already in the ledger cannot be made, for whatever reason, the tenant is closed until recovery has run: the batch is evidence, and recovery writes the missing record.

**Privacy.** A rejection record holds the time, the collector and tenant if authenticated, the typed reason, the SHA-256 and size of the received bytes, the session identifier and a bounded detail (printable ASCII, at most 256 bytes, never payload content). A copy of the rejected bytes is kept only where the bytes are themselves evidence of contradiction or alteration:

| Reason group | Quarantine copy |
|---|---|
| `equivocation`, `batch_conflict`, `signature_invalid`, `merkle_mismatch`, `content_hash_mismatch`, `chain_break_in_batch` | Yes, within the quarantine quota |
| Every other reason, and every unattributed rejection | No. Hash and size only |

The set is a typed setting (`rejection.quarantine_reasons`) whose value can be narrowed and cannot name a reason outside the first row. This is narrower than prompt 02b requirement 6, which keeps a copy for every rejection; the owner decided to avoid retaining unnecessary rejected payloads. Copies are removed only by an explicit, custody-logged command.

**Bounded resources.**

- The rejection log has its own quota (`quota.rejection_log_bytes`, per tenant and for the vault-level log), separate from the evidence quota. Rejections never consume evidence storage, and evidence never consumes the space that records rejections.
- Per submitter and per reason, rejections above a configured rate are no longer written one by one. They are counted into one summary record per interval with the count per reason and the first and last time. The development defaults of slice S5 are 10 individual records per submitter, reason and interval of 60 seconds. Every rejection is therefore recorded, individually or as a counted member of a summary; none is dropped silently. A session that keeps being rejected is ended.
- The warning thresholds of section 9.3 apply to the rejection and quarantine quotas. Crossing one changes health and appends an annotation. The default quotas are 16 MiB for a rejection log and 64 MiB for a tenant's quarantine. At the quota, summaries continue in a reserved margin of one sixteenth of it, health reports `rejection_log_full`, and legitimate ingestion for the tenant continues unaffected.

FR-FOR-004 asks that every rejection is recorded. Summary records under a flood are a reading of that requirement; the owner accepted controlled summarization on the condition that counts, time ranges, rejection classes and the limits of a summary stay visible. A summary proves how many submissions were refused, why and between which times. It does not show their bytes or their individual hashes, and each summary record says so. The acceptance fixtures of the requirement are unaffected.

### 4. Writers

- One writer per tenant at any time. Inside `forge-ingestd` that is the tenant's writer thread. The command-line tool also appends (custody records for access, cases, holds, exports, dispositions), possibly while the daemon runs.
- **Decision:** an operating system advisory lock on a lock file in the tenant directory, held for one append group and released by the kernel if the holder dies. The lock file records the holder's tool name, process ID and start time for diagnosis only; that content is never trusted. An append that cannot take the lock within a bounded wait fails with a typed error and writes nothing.
- Routing every write through the daemon was considered and not chosen: the tool must work with the daemon stopped.
- Supported on local file systems of macOS and Linux. A vault on a network file system is unsupported and refused where it can be detected.

As built (2026-12-23):

- **`forge-ingestd` has one writer thread for the whole vault**, not one per tenant, and no pool of workers beside it. The sessions read and decode; the writer thread verifies and stores the batches in the order they came. A single thread is easier to check for the order of section 5, and nearly all of its time is the flush of one disk, which more threads would share. The cost is that a slow tenant delays the others. Section 5 has the measured numbers.
- The queue of 64 batches is divided among the sessions that the configuration allows: with 16 sessions, 4 batches of each may wait. A session at its limit stops reading.
- The lock of a tenant is held for the whole of an export or a query page, not for one append only. In the ingestion service, ingestion for that tenant waits meanwhile, but not for long, and the other tenants do not wait behind it (2026-12-24, after finding F1 of the independent review; `forge-evidence ingest`, which stores for itself, waits the usual 5 seconds as before):
  - For a batch or a HELLO the writer thread waits a quarter of a second for the tenant's lock. After a wait in vain the collector is told to come back: `storage_unavailable` for a batch, `server_busy` for a HELLO. Nothing was stored, and the batch stays in the collector's spool. For the next three quarters of a second every batch and HELLO of that tenant gets the same answer at once, without a wait of its own.
  - The upkeep between two batches (closing abandoned releases, summaries of refusals, checkpoints, missing heartbeats) tries a tenant's lock once. A tenant that is not free has its turn at the next round, one second later. Only the last upkeep before the service stops waits the usual 5 seconds.
  - So a tenant whose lock another program holds costs the others at most a quarter of each second. When the locks of several tenants are held at once, these waits add up. Before this change every upkeep round and every batch of that tenant waited up to 5 seconds, and the batches of all other tenants waited behind them. The review measured it: 60 batches of another tenant took 18.2 s instead of 3.2 s, the slowest 5.08 s.
  - What it costs the tenant whose lock is held: a batch that meets a lock held for more than a quarter of a second is refused where it waited before, and its collector comes back after its backoff.
  - The lock of the log of refusals without a tenant is tried once and not waited for (2026-12-25, section 3A). Only the last upkeep before the service stops waits for it. Noting the end of that log in the registry waits for neither lock between two batches; it has its turn at a later round. Not changed: elsewhere the registry's lock keeps the usual wait of 5 seconds in the service. Other programs hold these two locks for single reads and appends, with three exceptions. A program that notes the end of the log of refusals in the registry keeps the lock of that log while it waits for the registry's lock, up to 5 seconds to read the registry and, when there is a newer end to record, up to 5 more to write there. And the repair of a registry that ends with a damaged line keeps the registry's lock while it reads the custody ledger of every tenant. A change of the vault's own retention policy keeps the registry's lock while it reads the policy document of each tenant, one small file each. Until 2026-12-25 a program that starts (`forge-evidence ingest`) also held the lock of the log of refusals until it had opened every tenant (second check of the vault, finding G2). A test asks for it while the tenants are opened, and others hold it against the ingestor for refusals, upkeep and the last upkeep.
  - A lock that is held while the service starts (finding F15 of the same review): the start waits the usual 5 seconds for each tenant's lock, as before. Before, a tenant whose lock was still held then was blocked until the next start, although nothing of it had been read. Now it is left unopened and is not blocked. Its next batch or HELLO, or the next round of upkeep, opens it, and from then on it has what a tenant opened at the start has: its checkpoints, the closing of abandoned releases, and the watch for the streams it holds. A failure that says something about the tenant's files blocks it at the start as before. The same holds for `forge-evidence ingest`. What stays open: until such a tenant is opened, its bytes are not counted in the size of the vault that the vault's quota is compared with. And the later opening reads the whole tenant on the one writer thread, so the other tenants wait for it once. The second check measured 2.63 s for a tenant of 60 batches of 100 records, with a Debug build. Derived from section 10 of the evidence record and not measured: with a Release build about 4 s at 1,000 such batches and about 37 s at 10,000. An opening at the start takes as long, before anybody is served ([DC-EVD-031](../planning/deferred-capabilities.md) for both).
  - What a held lock costs the records (second check, by reading): a refusal that gets no answer of its own, such as that of a frame that is no message, is then counted in the service's status and not written to the tenant's log of refusals. That was so before, after 5 seconds; it is so now after a quarter of a second. And a HELLO that was turned away as busy does not count as a sign of life. So after a lock that was held for long, a `heartbeat_missing` entry can stand for a collector that did call.

### 5. Durable before acknowledgement

The order of prompt 02b requirement 10 is the rule, with no other path to a durable acknowledgement:

1. Write the acquired object to a temporary name, sync the file, rename it, sync the directory.
2. Store the derived object (below) in the same way. Append `batch_accepted`, the envelope reference entries and any annotations, then `batch_commit`, in one write to one segment; sync the ledger.
3. Append the custody `acquisition` record; sync the custody ledger.
4. Send the acknowledgement `accepted` with `durable: true`.

"Sync" means the strongest flush the platform offers for a file. On macOS that is the full-flush control (`F_FULLFSYNC`) and not plain `fsync`, which there does not force the drive's cache. It is required and is the default (`full`, below).

- **Measurement.** Per-batch latency (p50, p95, p99) and throughput with plain sync and with full flush, same batches, three repetitions, on the development Mac's internal APFS volume, with the method recorded. Repeated with the real ledger code in S5 and reported in full in S12.
- **First measurement, 2026-12-22, ahead of S5.** One batch is an object of 64 KiB, a ledger append of 4 KiB and a custody append of 1 KiB with the four syncs of the order above; synthetic bytes, one thread, 500 batches, three repetitions. MacBook Pro M2, macOS 26.5.1, internal APFS volume. The Mac was not idle (load about 5.5, memory pressure at the warning level). It measures the file operations only: no hashing, signature check, network or real ledger code.

  | Sync | p50 (ms) | p95 (ms) | p99 (ms) | Slowest (ms) | Batches per second |
  |---|---|---|---|---|---|
  | `fsync` | 0.26 to 0.34 | 0.52 to 1.28 | 0.79 to 2.82 | 4.2 | 2,058 to 3,317 |
  | `F_BARRIERFSYNC` | 1.21 to 1.42 | 2.16 to 4.65 | 4.27 to 9.83 | 18.1 | 536 to 726 |
  | `F_FULLFSYNC` | 12.1 to 13.0 | 15.0 to 17.2 | 17.0 to 25.3 | 70.8 | 75 to 81 |

  The ranges are over the three repetitions. It is a development figure and no capacity commitment (DEC-1D-35).
- **Recovery implications.** The crash-point tests end the program at every file operation, once in a model of the file system that also knows a loss of power, and once as real processes with real files. They show the ordering against process death. They do not show durability against power loss or a kernel panic; that rests on the platform's documented flush and is stated as **not demonstrated** in every record.
- **Platform assumptions.** Local APFS on macOS; local ext4 or XFS on Linux, with file and directory sync. Unsupported: network file systems, user-space file systems, removable media and devices that ignore flush requests. A memory-backed temporary directory in CI can show ordering and nothing about durability, and results from it are labelled so.
- **No silent weakening.** At start the vault probes the required operation on its own volume. If it is unavailable the ingestion service refuses to start with a typed error. An explicit development setting (`durability.sync_mode`, values `full` and `process_crash_only`) allows the weaker mode for test file systems; it is recorded in the configuration, in every `batch_accepted` entry, in health and in every benchmark, so no acknowledgement was ever made under a mode the record does not name. The ingestion service does not serve a vault in the weaker mode unless it is started with `--serve-process-crash-only`, because a collector deletes from its spool what the service calls durable; with that option the answer to the collector is unchanged, which is why the option is for test volumes only (DC-EVD-026).
- The grouping of syncs is not changed before the measurement, and no change may weaken the order above.

`highest_contiguous_sequence` reports durable coverage only, because the collector trims its spool on it. It is the coverage of the exact transport stream, stream nonce included. A HELLO with a second nonce for a source and epoch the vault already holds is answered with null, never with the earlier run's value: the collector would otherwise delete batches the vault never received.

A received batch whose range is already held but whose bytes differ is stored durably before it is acknowledged, unless it is rejected as a conflict (section 7).

**The derived object of a batch.** The envelopes of a batch are stored together, as one object, and not one file per envelope: a flush per envelope would cost more than everything else in the order above. It holds JSON Lines. The line at `leaf_index` holds the envelope and the salt of its source record. The last line holds the signed manifest of the batch, or null for an unsigned one, and the version of the transformation that built the envelopes. `batch_commit` names the object's hash and size, and each `envelope_ref` the hash of its envelope. With the salt, a source record and its hash can be computed again from the envelope alone, so the chain and the Merkle root of a batch stay verifiable after the original has been disposed of (section 10).

**What the envelope states and what it leaves open.** The transformation has a version, and these rules belong to version 1:

- `payload_classification` is `c3`, the class SRS section 12 gives to evidence objects.
- `provenance_confidence` is `observed` for a record of a batch whose signature was verified, and `unknown` for a record of an unsigned one.
- Fields the source did not state are null or `unknown`, among them the state of its clock.
- `derived_from`, `transformation` and `checkpoint_ref` are null. The released envelope 1.0 keeps the first two for records derived from other records, named by their evidence identifiers, and the third for a checkpoint that already covers the record, which none does at ingestion. Prompt 02b, written before that schema, asks for them on original records. The vault records the same facts elsewhere: `batch_accepted` names the acquired object, `batch_commit` the version of the transformation, and the ledger position shows which checkpoint covers the record.
- Evidence identifiers increase within a tenant's ledger, also across aborted batches, so their order is the order of acceptance even when the clock was set back.

### 6. Recovery

On start, before any session is accepted, for each tenant:

- A trailing partial line, or a final line that fails parsing or its hash check, is moved to the recovery area with its bytes and their hash preserved. The segment is truncated to the last valid line. A `recovery` entry records what was moved. A last line without its newline is partial, whatever it holds. This truncation and the append of new lines are the only writes to an existing log file that the code contains; a test proves it by recording open modes.
- Entries of a batch without a `batch_commit` stay in the ledger, get a `batch_aborted` entry and are excluded from evidence views. A resend is accepted as new.
- An acquired object that no ledger entry references is listed as an orphan in a `recovery` entry. It is removed only by an explicit, custody-logged command.
- A chain that does not verify blocks ingestion and reads for that tenant and is reported. Nothing is appended to a broken chain.

Recovery never deletes silently and never rewrites history.

**Corrections of 2026-12-22, from a check of these rules against the durability requirement.** Prompt 02b and the rules above leave seven cases open. The crash tests of slice S11 cover each of them.

1. **Damage is not a crash.** A crash can only harm what was not yet synced. The last line is moved only if no later durable record rests on it: a custody record, a checkpoint in the ledger or in the anchor directory, or an entry of another log that names its position. Otherwise the tenant is blocked and reported. Without this rule, one damaged byte in the last `batch_commit` would turn an acknowledged batch into an aborted one, after the collector had deleted its copy.
2. **A truncated log.** If the newest anchored checkpoint covers a position the log does not have, entries are missing, and the tenant is blocked.
3. **A committed batch without its custody record.** A crash between steps 2 and 3 of section 5 leaves one. A resend is answered as a duplicate, so nothing would ever write the record. Recovery writes the `acquisition` record with the basis `recovery` before any session is accepted.
4. **Signed logs.** A last line with correct hashes and an invalid signature blocks the tenant. No crash produces it.
5. **A crash during recovery.** The order is: store the moved bytes, truncate, append the `recovery` entry, with a sync after each. A file in the recovery area that no entry names gets its entry at the next start.
6. **An object that is already there.** After an abort, a resend finds its acquired object under the same address. The bytes are compared and synced again before step 2, because the earlier run may have stopped before its sync. Temporary files left behind count as orphans.
7. **A failed append or sync while running.** The tenant stops accepting. Its logs go through recovery before anything is appended. A failed sync is never repeated and then trusted: the system may have dropped the data and reported the next sync as good.

**Additions of 2026-12-23, made while the vault was written.**

8. **Two damaged ends.** One crash harms only the log that was being written. If the evidence ledger and the custody ledger of a tenant both end in a damaged line, a crash does not explain it, and the tenant is blocked and reported. The rejection log is left out of this rule, because its trouble never stops ingestion.
9. **Logs with no evidence ledger beside them.** These are the registry log and the rejection log of submissions without a tenant. Their moved bytes go to a recovery area at the vault root, and a signed `recovery` event of the registry log takes the place of the ledger's `recovery` entry. A damaged end of the registry log is moved only if no tenant's custody ledger names the position it would have had.
10. **Temporary files** are counted and reported at the start. Only an explicit command, recorded in custody, removes them.
11. **References between the logs are checked at every start.** A custody record that names a commit or a registry event the other log does not have, or a conflict that names a missing rejection, means that entries were removed. The tenant is blocked. The same holds when a committed batch has lost its stored original or its envelopes without a recorded disposition.
12. **What a start cannot see.** After a failed flush, the system may still serve the unwritten bytes from memory. If only the program is started again, recovery reads them and takes them for durable. After a failed flush the machine is therefore restarted before the vault is opened again. The error names the failed flush.
13. **Damage inside a group.** A group of entries is one write of several lines. A loss of power can leave a hole in the middle of a group that was never acknowledged, with readable lines after it. Recovery does not guess: it only moves a damaged *end*, so the tenant is blocked and reported. Nothing acknowledged is lost, but a person has to look at it.
14. **A removed file can come back.** If the program dies right after it removed a file on command, and the power is then lost before the directory was flushed, the file is there again. The next start removes it again, because the tombstone or the custody record says so.

### 7. Stream state and annotations

Per tenant, source and stream epoch the vault holds the contiguous sequence, the last record hash, the set of held intervals and the last heartbeat. Gaps, late fills, epoch links, duplicates, conflicts, equivocation and missing heartbeats are ledger annotations as prompt 02b requirements 7 to 9 and ADR-0026 define them. Stored entries never change. This contiguous sequence describes the evidence stream and is never sent to a collector; the acknowledged coverage of section 5 is kept per transport stream.

A conflict exists when one sequence has two different records. A batch that restates a held range without such a contradiction, because one side declares a loss where the other has a record, is an annotated restatement in the ledger. Under transport 1.0 a range that is held completely is answered `duplicate`. A conforming collector can produce such a batch after failed local writes and a restart.

Rules for what arrives, as slice S5 fixed them in the contract:

- `batch_accepted` states two ranges: the sequences of its records and the range the submission accounts for. They are equal for a signed batch.
- **A gap counts as explained only by signed loss statements that cover all of it.** `loss_declared` records whether the statement was signed. A statement in an unsigned batch is kept and explains nothing. A declared gap is still a gap, and only records that arrive fill it.
- An unsigned batch that holds loss statements and no record is stored, acknowledged and entered as `batch_without_records`. Nothing becomes evidence.
- Every arrival that is stored gets a custody `acquisition` record, also a restated range and a batch without records.
- Unsigned batches carry no chain between their records. The vault states the missing predecessor as null and never computes one for them.
- An epoch that follows another one without a verifiable link gets `epoch_link_missing` with a typed reason. Two reasons concern statements of the source: `earlier_epoch_held` (it calls this its first epoch and the vault holds an earlier one) and `not_stated` (the batches say nothing about an earlier epoch, which only unsigned ones do).

A typed stream-end statement is carried from the first version and says `not_reported` until the wire formats exist (DC-EVD-002).

### 8. Checkpoints and anchors

Every configured number of entries or interval of activity (prompt defaults: 1,000 entries, 60 seconds) the vault signs a checkpoint with its checkpoint key, passes it to the `AnchorSink` of ADR-0026 and appends `checkpoint_written` with the receipt. A receipt from the local file sink is never called independent.

Additions of 2026-12-23:

- **Order.** The evidence ledger, the custody ledger and the rejection log are flushed first. Then the vault signs the head, anchors it, and appends `checkpoint_written`. A checkpoint therefore never covers an entry that a power failure could still remove.
- **A position is anchored once.** The anchor directory holds one checkpoint and one receipt per position and tenant. If the anchor cannot be written, nothing is recorded, ingestion goes on, and the same checkpoint is offered again later.
- **What the anchor is used for at a start.** A log that ends before the position of its newest anchored checkpoint, or has another hash there, is refused. The heads of the custody ledger and the rejection log in the last `checkpoint_written` entry are used in the same way.
- **An anchored checkpoint that the ledger does not record** is what a crash between the two steps leaves. Recovery adds the entry.

### 9. Retention and lifecycle

#### 9.1 Policy

- The development default for every tenant is **keep**: nothing expires.
- No duration exists in code, in a schema default or in a fixture as a production value. A duration exists only where a configuration names one. Tests name their own short durations on synthetic data with a fake clock.
- Retention applies to acquired objects, the signed originals. Records that prove what happened to evidence are kept for the life of the vault and have no retention key: both ledgers, the registry, the rejection log, checkpoints, anchor receipts, public key records, tombstones and recovery entries.

#### 9.2 Settings and policy changes

Per tenant, validated by `retention-policy.v1`. Each key has a stable name, a type, a scope and validation rules; an invalid document is refused as a whole and the previous policy stays in force.

| Key | Type and validation | Scope | Development default |
|---|---|---|---|
| `evidence.mode` | Enum: `keep`, `retain_for` | Tenant | `keep` |
| `evidence.retain_for` | Duration; required with `retain_for`, forbidden with `keep` | Tenant | Absent. There is no default |
| `evidence.basis` | Enum: `ingest_time` | Tenant | `ingest_time`; never a time the source claims |
| `disposition.approval_required` | Constant `true` | Vault | `true`; cannot be set to false |
| `disposition.data_class` | Enum: `synthetic_development` | Vault | The only class this vault disposes of |
| `quota.vault_bytes` | Integer bytes, above zero | Vault | 2 GiB (prompt) |
| `quota.tenant_bytes` | Integer bytes, above zero, at most the vault quota; or absent | Tenant | Absent |
| `quota.quarantine_bytes` | Integer bytes, above zero | Tenant | 64 MiB (prompt) |
| `quota.rejection_log_bytes` | Integer bytes, above zero | Tenant, and the vault-level log | To be set from measurement in S5 |
| `capacity.warning_fraction` | Decimal with two places, above 0 and below `capacity.critical_fraction` | Vault, with an optional tenant override | `0.70` |
| `capacity.critical_fraction` | Decimal with two places, above `capacity.warning_fraction` and below 1 | Vault, with an optional tenant override | `0.90` |

The two fractions are approved as configurable development defaults (DEC-1D-164 (2)). Their order is strict: a document in which the warning fraction is not below the critical one is invalid.

**Policy changes are signed registry events** (approved, DEC-1D-164 (2)). A `policy_changed` event records: the policy kind, the tenant or vault scope, the new policy version (a number that only increases), the hash of the canonical policy document and of its predecessor, the effective time on the vault clock (never earlier than the event), the authorized actor, a change reference (the approval or decision it rests on) and a reason. The policy document itself is stored as an object addressed by that hash and is kept for the life of the vault.

**Historical context.** Every `batch_accepted` entry names the policy version in force. Every custody record whose outcome depended on a policy (a disposition, a refusal, a hold, a computed eligibility that was acted on) names the policy version and hash it was evaluated under. A policy is never edited or removed, so an earlier decision can always be re-evaluated against the policy that governed it. Whether a shortened retention applies to evidence ingested under a longer one is a production question for Phase 9B; in development the current policy applies and the tombstone records both versions.

#### 9.3 Capacity safeguards

For each quota (vault, tenant, quarantine, rejection log):

| Usage | Behaviour |
|---|---|
| Reaches the warning fraction | Health `degraded`, reason `capacity_warning`, with used and remaining bytes; one annotation per crossing. Nothing is refused or removed |
| Reaches the critical fraction | Health `degraded`, reason `capacity_critical`; one annotation. Nothing is refused or removed |
| Reaches the quota | New batches for the affected tenant (for all tenants at the vault quota) are rejected with `vault_full` and no durable acknowledgement, so the sensor's spool keeps them. Over transport 1.0 the collector is told `storage_unavailable`, a reason it may retry: that contract has no reason for a full vault. A collector therefore cannot tell a full vault from a passing outage. It comes back with its backoff until a person raises the quota, and its own spool fills meanwhile. The signal for a person is on the vault's side only: the storage level in `vault status`, the counts of refusals and the service's log, which writes one `problem` line with the step `room` when a tenant is first refused for want of room and one `problem_over` line when a batch of that tenant is taken again (stated, and the log line added, 2026-12-24 after finding F11 of the independent review). A full quarantine still logs the rejection and counts it |

**Storage pressure never deletes evidence**, automatically or silently, by any path. Space is regained only by the explicit dispositions of section 10.

#### 9.4 Retention metadata

- The `batch_accepted` entry records the retention policy version in force at ingestion and the basis time.
- The current state of a batch is **computed** from the ledger, the current policy and the holds, and is exposed by the read contract: `retained`, `held` (with hold identifiers), `eligible` (with the time it became eligible) or `original_disposed` (with the tombstone position). Envelopes are immutable and carry none of it.
- Computing `eligible` is the only automatic step. It removes nothing and writes nothing irreversible.

#### 9.5 Preservation holds

- A hold is placed on a case and covers all evidence associated with it; placing needs a reason, releasing needs a reason and an approval reference. Both are custody records.
- A hold blocks disposition and stops retention expiry for what it covers. Evidence under several holds stays held until the last is released.
- A scope version never makes a hold smaller. A hold covers what the scope at its placement touched and what every later version touches. What the case can read and export follows the newest version alone. So after a narrowing, a closing or a revocation, evidence can be held for a case that can no longer read or export it, and a bundle of the case then shows fewer records than the hold protects, without saying so (stated 2026-12-24 after finding F14 of the independent review). The owner decided on 2026-12-24 that this stays so: a case's scope may be narrowed, and the case closed or revoked, while a hold is in force, because access must always be removable; the hold keeps protecting everything it protected (DEC-1D-300, recorded in coordination records not yet published). `RetentionTest.AHoldKeepsEverythingWhenItsCaseIsNarrowedClosedOrRevoked` shows it for each of the three, with a disposal attempt on every batch and after a restart. What is still missing is that a bundle or `custody.history` says when a hold covers more than the present scope shows.
- Who owns a hold in production and who may approve a release is deferred to Phase 9B with the durations.

#### 9.6 Lifecycle

```mermaid
flowchart LR
  R["received"] -->|"fails a check"| X["rejected: logged, bounded quarantine copy"]
  R -->|"verified, written, synced"| C["committed"]
  C --> S["sealed, checkpointed, anchored"]
  S --> H["held"]
  H -->|"released: reason and approval reference"| S
  S -->|"retention passed, no hold (computed)"| E["eligible"]
  E -->|"explicit, authorized, custody-recorded command"| D["original disposed: tombstone"]
```

### 10. Disposition of the original is not erasure

Two words are kept apart in code, schemas, tool output and documents.

- **Disposition of the original** is what 2B implements: the acquired object file of a batch is removed by an explicit command that carries an approval reference, an actor and a reason.
- **Erasure** would mean that the information is gone. 2B does not implement it and never claims it.

Rules:

1. The command is refused for evidence under hold, within its retention period, in a vault not marked `synthetic_development`, or without an approval reference. Each refusal is recorded.
2. It appends a `disposition_tombstone` ledger entry and a custody `disposition` record. The tombstone names the removed object's hash and states what **remains**: the count of derived envelopes with the related redacted metadata, the ledger entries and hashes, the custody records, and the identifiers of exports already produced that include the batch. It carries `erasure: false`.
3. Tool output and documents say "original disposed". They do not say erased, deleted evidence or destroyed.
4. After disposition the batch's signature cannot be checked again from source bytes. A reader is told that the batch verified at ingestion and that its original was disposed of; the range is not presented as verified now, and it is distinguishable from a gap and from tampering. The verification reason code for it is added by Phase 2C to the append-only registry; no existing code is reused.
5. Removing a file on a development file system is not secure deletion.
6. Quarantine copies, recovered bytes and orphans are removed only by explicit, custody-logged commands, never by a timer.

Whether and how derived records, exports outside the vault and backups are disposed of is the broader decision, registered as DC-EVD-007 and scheduled before the Phase 9B production vault. The reconciliation of automatic disposal (NFR-PRV-001, retained as written) with these rules is DC-EVD-006.

### 10A. Export bundles

Added on 2026-12-22. Slice S10 builds the writer; the reader is Phase 2C's verifier. The contracts and the rules that need no files exist: `export-manifest.v1`, `elided-entry.v1`, `export-proof.v1`, the registry `export-contents.json` and the library `agentforge::evidence_export`.

**Layout.** A directory with `export-manifest.json` and the files it lists, each at the one path of its role in the registry. Collections are JSON Lines files instead of the directories that prompt 02b sketches, so a large export has few files. Only acquired objects are single files, `acquired/<hash>`. A role that a reader does not know must not use a path of a known role, or a reader that knows fewer roles would skip the known file. Development bounds: 4,096 files and a manifest of at most 1 MiB. A larger export is refused, not split.

**What the manifest states.** The export, vault, tenant and case; the registered scope with its version and digest; purpose, reason, actor and approval; the mode; whether it covers the whole case or only selected records; the redaction policy with its hash; how many records and batches; the batches whose original is withheld, by reason and, since version 1.1 of the contract, by name; the two excerpts; every file with its size and hash. The signature is by a key with the purpose `export_signing`, under a domain of its own.

**Excerpts.** The evidence ledger and the custody ledger, each without a hole, from the checkpoint before the earliest included entry to the latest checkpoint after the last one. Entries outside the case, or outside the selection, are elided to position, predecessor and body hash. A custody entry loses its signature with its body. The reader walks from the stated start to the stated end, counts the elided entries, and compares the end with a checkpoint.

An entry inside the case is elided too when it holds a hash of content that the bundle leaves out and no random value protects that hash (2026-12-23). Otherwise a reader could try values, for example every IPv4 address, until the hash fits. In a redacted bundle this concerns every `envelope_ref`, because `envelope_hash` covers the original envelope. For an unsigned batch it also concerns the entries and custody records that name the hash of its bytes, unless the bundle is a full one and holds the whole batch. The bytes of a signed batch and every derived object hold the salts of their records, and `content_hash` is salted, so those hashes stay. What a reader of a redacted bundle loses is the ledger entry of the single record. The signed batch manifest, the inclusion proof and the entries of the batch remain.

**Two modes.**

| | `full` | `redacted` |
|---|---|---|
| Envelopes | As stored | Derived by the redaction policy (`export_redaction`), with the original `content_hash` |
| Source material | The original bytes of each batch that lies wholly inside the case. For a batch that is only partly inside, the source records of the case, one by one | None |
| Signed batch manifests and inclusion proofs | Yes | Yes |

"Inside the case" means inside the selection when the export covers selected records only. A batch only partly inside is **withheld**, because its bytes would show records of other cases. Prompt 02b does not say this; it is stricter than its text. The signature over the batch can still be checked through the signed manifest, and each record through its proof. An original that was disposed of is withheld too, and its tombstone is in the excerpt.

**Redaction.** The policies are in `export-redaction.json`. The one there now, `development-default` version 1, removes what names a person, a machine, a workload or a place, such as addresses, ports, process and container names, and it replaces file paths and free text by `<redacted>`. Whatever a policy does not name is left out, so a member that a later contract adds never leaves the vault by accident. The IDs of the source and the collector stay, because the proofs and the batch manifests name them; a collector should therefore get an ID that says nothing about its machine. Numbers that an event contract requires stay, for example process and user IDs. Every derived envelope gets an `evidence_id` of its own and names the original one in `derived_from`.

**Custody.** `release_attempted` is durable before the first file of the bundle exists, then `completed` or `failed` follows. The record names the manifest's hash. After a crash between the two, recovery writes `outcome_indeterminate`: the bundle may have been taken. Redacted envelopes also get a `derivative_creation` record. An export adds no evidence and changes none.

**As built (2026-12-23).**

- The bundle is made completely in memory, checked and signed before anything is written, so there is no staging directory. Its files are flushed, and `export-manifest.json` is written last: a directory without it is no bundle.
- A bundle holds at most 256 MiB and 1,024 original batches, and names at most 16,384 withheld ones, besides the bounds above. A larger one is refused with `limit_exceeded`.
- The destination is an absolute path of a directory that does not exist yet, in one that does. It must not lie in a Git working tree, so that evidence cannot be committed by accident, and not in the vault, the keystore or the anchor directory. The example in prompt 02b, a path below the repository's `build/`, is therefore refused.
- If no checkpoint covers the newest entry of the case yet, the export makes one first. If that checkpoint cannot be anchored, there is no export.
- **Custody records in a bundle are not redacted.** Since version 1.2 of the contract the manifest of every bundle says so in a form a program can read: `not_redacted` names `custody_records` and `manifest_names`, the manifest's own actor, purpose, reason and approval. The command prints a warning on standard error at every export and names the same parts in its answer (finding F2 of the independent review, 2026-12-24; decided by the owner that day, DEC-1D-300 as above). This is for development with synthetic data only. Removing these names from a redacted bundle is required before any other use ([DC-EVD-028](../planning/deferred-capabilities.md)). They name the actors and the reasons as they were given. A bundle of the whole case holds every custody record of the case. "Redacted" therefore speaks of the evidence records alone, and whoever passes a bundle on passes on these names and reasons. The contract, the command's help and the component's README say so. The independent review looked at it and made it finding F2.
- **The manifest names each withheld batch** with its reason (`batch_ids`, version 1.1 of the contract, optional for a reader of version 1.1). A reader built for version 1.0, and the released 1.0 schema, refuse a manifest that carries `batch_ids`: version 1.0 allows no other member in a withheld item, and the manifest has no field that names its minor version (`export_version` stays `1`). So a bundle of this vault that withholds a batch needs a 1.1 reader (corrected 2026-12-24 after finding F9 of the independent review). No reader of version 1.0 exists outside this repository. Since version 1.2 the manifest names the minor version it was written to (`schema_minor`), and a reader refuses a later one than it knows, with that reason ([DC-EVD-030](../planning/deferred-capabilities.md)). The vault writes `not_redacted` and `schema_minor` into every manifest, so every bundle it writes from now on needs a 1.2 reader: the released schemas of 1.0 and 1.1 allow no other member and do not pass it. The only reader is in this repository, and it reads all three. Manifests of 1.0 and 1.1 have no such member and are read as before; their vectors keep their bytes, hashes and signatures. A manifest of this vault is of version 1.2 and needs a 1.2 reader. A manifest of version 1.0 only counted them, and a reader could not always tell which ones: for an unsigned batch that is partly in the case, the entries that would show it are elided too.
- **An export needs a vault for development.** Every program refuses to open a vault whose configuration names another data class than `synthetic_development`, so nothing can be exported from one. The program cannot tell whether someone has put real evidence into a development vault.

**What a bundle does not show.**

- An elided entry is outside the case or the selection because the vault says so. A vault that hides an entry of the case this way cannot be told from an honest one by the bundle alone. The signed count and the custody record keep the statement attributable.
- It discloses that other entries exist and how many, and the sequence range and record count of each batch it includes.
- The manifest's time is the vault's clock.
- A gap that was filled later by a batch outside the export still looks open, because the entry that filled it is elided.
- Trusted keys come from the reader's own trust file. The key records in the bundle are for information.

### 11. Integrity and key retirement

- A disposition never rewrites or removes a log line.
- Public key records of collectors and the vault's own public keys are kept as long as anything they signed is kept; in this vault that is its whole life, because the registry is never disposed of. Retirement and revocation change what is accepted from then on and never remove a record.
- The retirement grace of policy v1 (a development constant, DC-EVD-004) governs the acceptance of new submissions. It is not a retention period, and neither is derived from the other.
- Retiring or destroying one of the vault's private keys is key management. Everything it signed stays verifiable with the public record.
- Three kinds of key stay apart on disk and in code: TLS client certificates, collector batch-signing keys, and the vault's keys for checkpoints, custody and exports. The keystore is a separate owner-only directory whose permissions are checked at start.

### 12. The read contract for Phase 3B and the custody of access

Reconciled with the Phase 3B session and the coordinating session on 2026-12-22, and with the owner's conditions for the joint custody-access slice (DEC-1D-163 (2), DEC-1D-164 (2)) and the owner's approval of the design direction and the case ownership split (DEC-1D-165). The field ownership and the scope-version rules of sections 12.1 and 12.5 were reconciled with the Phase 3B session's proposal the same day.

#### 12.1 Ownership

| Matter | Owner |
|---|---|
| The read contract: versioned request and response schemas, a closed error-code registry, fixtures | Phase 2B, delivered in slice S2 |
| Case management, membership and authorization; authentication of the person | Phase 3B |
| The registered case scope that custody records depend on; custody records; holds | Phase 2B (the vault) |
| The consumer, `ForensicStoreClient`, with a fixture client and a live client | Phase 3B |

**One authoritative source for each field** (the owner's condition). The other side holds a copy or a reference and never treats it as authority.

| Field | Authoritative source | The other side holds |
|---|---|---|
| Case identifier and tenant | Phase 3B; immutable once created | The vault: a registered copy |
| Title and description | Phase 3B | Nothing. Never sent to the vault |
| Members, case roles, authorization decisions, policy version | Phase 3B | The vault: only the decision identifier and policy version inside each signed request |
| Requested scope and purpose, as numbered scope versions | Phase 3B | The vault: each version it registered |
| Case status, open or closed | Phase 3B | The vault: the last registered value |
| **Effective custody scope** | The vault: the last version it registered | Phase 3B: the acknowledged version and its digest as a cache |
| Hold state | The vault, because a hold blocks disposition (section 9.5) | Phase 3B: the request and its approval. No operation of the joint slice places a hold from the control plane |
| `access_id`, idempotency key, attempt | Phase 3B | The vault: copied into the custody record |
| Custody records, their identifiers, verification status | The vault | Phase 3B: the custody identifier as a reference |
| Session reference | Phase 3B, as a keyed hash | The vault: the same opaque value. Never a raw session identifier, credential or token |
| The definition of the scope digest; the lifetime of a signed request | The vault (section 12.5) | Phase 3B computes the digest by that definition and signs within that lifetime |

Nothing outside `native/forge-forensics` opens a vault file. No operation available to the control plane writes, changes or removes an evidence object or an evidence ledger entry.

#### 12.2 Initial scope: a guarded development boundary

A read-only library interface, and `forge-evidence query` with machine-readable output as a process boundary. Approved by the owner as a guarded development CLI boundary, subject to performance and security validation. The guards: the caller starts the tool from a fixed configured path with an argument vector and never through a shell; the request document is passed on standard input, never in arguments; the caller applies a timeout, a bound on concurrent processes and a cap on output size; output is validated against the schemas with duplicate-key rejection. Process start-up is measured by Phase 3B against its latency target, and the boundary is reconsidered if it misses. Opening the vault for one request therefore never verifies the whole ledger, whose length has no bound; the full verification is a command of its own.

Names as built (2026-12-23): a service uses `forge-evidence access`, which reads one signed request from standard input. `forge-evidence query` asks the same questions for a person at the command line, as the unauthenticated development actor. For each of them the vault still reads and verifies whole logs, against the paragraph above: the registry log of the vault and its log of refusals without a tenant once, and the three logs of the request's tenant twice. It does not read the evidence of another tenant. One operation reads another tenant's custody ledger (corrected 2026-12-24 after finding F3 of the independent review): when a request registers a case that its tenant does not hold yet, the vault takes the lock for new case identifiers and opens and verifies the custody ledger of every other tenant, to see whether the identifier is taken. The time of such a registration grows with the custody of the whole vault, inside the caller's limit, and a tenant whose custody ledger cannot be opened makes it fail for every tenant ([DC-EVD-029](../planning/deferred-capabilities.md)). See section 15. The 30 seconds that a call may take count from the receipt of the request, so the time to open the logs is part of them. A call that is late is refused with `limit_exceeded`, and the refusal is on record.

First operations, in the order Phase 3B needs them:

| Operation | Returns |
|---|---|
| List envelopes in a case scope | Envelopes, cursor-paged with a bounded page size. Each page is its own access |
| Get one envelope | Its metadata, the verification status recorded at ingestion, redaction indicators and the computed retention state of section 9.4 |
| Custody history of a case | Custody records v1 |
| Annotations and stream end state for a scope | Gaps, duplicates, conflicts, missing heartbeats, recovery and tombstone entries; the typed statement of section 7. Not in the interface contract yet: it is added with slice S8, which builds the annotations |

Timeline, graph and offline verification are Phase 2C's. 2B writes export bundles (section 10A), and 2C reads and verifies them. An export is not one of these operations: until the owner schedules it, Phase 3B has no way to request one.

Encoding follows Phase 2A: 64-bit values as decimal strings, RFC 3339 UTC times, TypeIDs. The control plane sends tenant identifiers in the canonical lowercase form only.

#### 12.3 Errors

Typed codes and documented exit codes; message text is never contract. First set: `not_found`, `request_invalid`, `request_expired`, `request_replayed`, `caller_not_authenticated`, `case_not_registered`, `scope_outside_case`, `scope_stale`, `scope_version_unregistered`, `scope_conflict`, `scope_revoked`, `reason_required`, `cursor_invalid`, `limit_exceeded`, `vault_format_unsupported`, `vault_unverified`, `custody_unavailable`, `lock_timeout`, `internal_error`, `operation_unsupported` (the vault does not offer the named operation).

- With every error no evidence data is returned.
- A read that names a case of another tenant is answered `case_not_registered`, exactly like a case the vault does not know. Corrected on 2026-12-22, before any implementation: this section first said `not_found` for the one and `case_not_registered` for the other, and the difference would have told a caller that the case exists.
- **Purpose.** A read or an access record is served only for the purpose the registered scope names; another purpose is `scope_outside_case`. Added on 2026-12-22 while reviewing the contract, which carried both values and did not say how they relate.
- **Evidence outside the case.** An evidence identifier that is not a record in the case's scope is answered `not_found`, whether the tenant has such a record or not. `scope_outside_case` is only for what the request itself shows: a source the scope does not list, or another purpose. An answer therefore never shows that a record outside the case exists.
- Registering a case identifier that another tenant holds is answered `not_found`, with an operator alert (section 12.5).
- **Residual.** On the registration path that answer still differs from the success a free identifier gets. An authenticated service that holds a leaked case identifier can therefore learn that it is registered elsewhere, and nothing more. Bounded by identifiers that the control plane issues and nobody can guess, and by the alert each attempt raises.
- **Fail closed.** A request is refused when authorization or evidence scope is stale, inconsistent or missing: an unregistered case, a revoked registration, a scope version or scope digest that differs from the registered one in either direction, a case with a recorded scope conflict, a principal or decision reference that is absent, an expired request. A stale, missing or conflicting case scope never grants access, and no rule lets the vault choose between two scopes.

#### 12.4 The custody of an access

One custody action, `access`, with a phase. Every record carries an `access_id` (issued by the caller: one per API request, and one per list page), an idempotency key and an attempt number.

| Phase | Appended | States |
|---|---|---|
| `release_attempted` | Durably, before any data leaves the vault. If it cannot be appended the call fails with `custody_unavailable` and returns nothing | That the vault's checks passed and a release was authorized and begun. **Not** that data was delivered |
| `release_completed` | After the full result was written and flushed to the caller's channel; the tool exits with success only after this append | Delivery to the caller's channel as observed by the vault. Never delivery to a person |
| `release_failed` | When the write to the caller fails, or when the control plane reports a failure | The observed failure and its code |
| `outcome_indeterminate` | By the vault's start-up recovery for an attempt of its own with neither completion nor failure; or by the control plane's reconciler. The record names which | That the outcome is not known |
| `release_refused` | When an authenticated request fails the vault's own checks | The refusal and its code |
| `access_recorded` | When the control plane reports an access it served itself, for example from a cache | What the control plane reported. **Not** a release by the vault. Added on 2026-12-22: the other phases all say something about a release by the vault, which this is not |

Rules:

1. No record states or implies human observation, and none states delivery beyond the caller's channel.
2. A retry under the same idempotency key appends a new attempt linked to the same `access_id`. A reused attempt number, or the same key with a different request, is refused.
3. Records are append-only. A later failure in the control plane, including a rolled-back transaction, never removes or changes one; reconciliation only appends.
4. A caller discards the output of a call whose exit code and response document do not agree. A served result counts only with exit code 0. A refusal counts with the exit code registered for its code, so the control plane can act on it.
5. A request that fails authentication is not a custody record. It goes to the rejection log, bounded and rate-limited (section 3A), so the custody ledger cannot be flooded by an unauthenticated caller.
6. An attempt has one outcome. The control plane can state one only for an attempt of its own service, tenant and case that has none; a later statement appends nothing and is answered with the record that stands. It states one only after its call has ended, so the vault cannot complete a release after the outcome was stated.
7. The attempt record of a list or a single read, and an `access_recorded`, name the evidence records concerned (`evidence_ids`). Added on 2026-12-22 at the control plane side's request: with a count alone the ledger could not answer who was given one item.

From slice S9 the same phases apply to 2B's own reads with the development actor. `custody-record.v1` therefore has the phase, `access_id`, idempotency key and attempt fields from slice S2, and `actor.authentication` is a registry in which 2B itself writes only `dev_local_unauthenticated`.

#### 12.5 The joint custody-access slice

Approved in principle by the owner, with mandatory guarantees (DEC-1D-163 (2)); case registration, updates, revocation and reconciliation included by DEC-1D-165. Not in 2B's S0 to S12; it follows 2B's custody slice (S9) and 3B.3 and precedes live evidence reads in 3B.4. The native side is the 2B owner's, the consumer side the Phase 3B session's, and the coordinating session reconciles the prompts.

**Authentication of the calling service.** The principal and scope reach the vault through a trusted, authenticated interface. The control plane produces the canonical form and the signature in TypeScript, tested against the golden vectors that slice S2a delivers:

- A request document signed with the control plane's service key (Ed25519, a new signature domain tag of the Phase 2A library, canonical form `agentforge-jcs-1`). The signature covers the audience, operation, tenant, case, scope version, scope digest, principal, decision identifier, policy version, purpose, query hash, `access_id`, idempotency key, attempt, issue and expiry times and a nonce. The vault verifies it before anything else and refuses expired or replayed requests. A request is used once: a retry is a new attempt and therefore a new signed document, and each list page is its own request.
- The vault learns the service's public key from a service key record and a service enrollment in its registry log, signed registry events like those of a collector. The key record is a contract of its own, `service-key-record.v1`, with the one purpose `access_request_signing`. It is not a new purpose of the Phase 2A `key-record.v1`: the contract policy treats a new value of a closed list as a breaking change, and a separate contract also means that an evidence key can never authenticate a request, or a service key verify evidence.
- For this slice the target transport is a local socket to the vault process running under its own operating system user, with a peer-credential check as a second factor. A subprocess under the control plane's account cannot enforce custody before release, because that account can read the vault's files; it stays the development and fixture boundary of section 12.2. The request document and the schemas are the same on both.
- The vault records the principal as authenticated by the control plane and attested by that service (`control_plane_attested`). It never claims to have authenticated the person.

**Principal metadata** (as the Phase 3B session proposed and the owner approved): principal type and identifier, the authenticated tenant, the case, an opaque session reference (a keyed hash, never a raw session identifier), the client identifier, the authentication time, the freshness and method class of multi-factor authentication, the authorization decision identifier and policy version, the approval identifier for exports, the stated purpose, the correlation identifier and a query hash. No email address, name or token.

**Case scope.** The control plane registers a case and its evidence scope with the vault through the signed interface, and the vault appends it. The slice includes registration, updates, revocation and reconciliation.

*Scope versions.* Phase 3B numbers them from 1, and they are append-only on both sides. The vault accepts only the next number, so its history has no hole. A case closed, a scope narrowed or widened and a revocation are each a scope version. A revocation is the last one: no version follows it.

*Scope digest.* SHA-256 under a new domain tag of the Phase 2A library over the canonical form (`agentforge-jcs-1`) of the case-scope record: case, tenant, scope version, scope, purpose, status. The schema `case-scope.v1`, the tag and golden vectors are delivered in slice S2a, so the control plane computes the same digest in TypeScript. There is one definition, and it is the vault's.

| Operation | Vault behaviour |
|---|---|
| Register (version 1) | Appends a case-scope record and a custody `case_scope_registered`. No title is stored. The acknowledgement is returned only after the append is durable (section 5) and carries the case, the version, the digest the vault computed and the record's identifier |
| Update (version n + 1) | Appends the version. A repeat of a version already registered with the same digest is acknowledged again and appends nothing |
| Revoke | Appends the revoking version. Every later read for the case is refused with `scope_revoked`. Records already written stay |
| A version already registered, with another digest | Refused with `scope_conflict`. The vault appends a scope-conflict record with both digests and from then refuses every read for the case with `scope_conflict`. The freeze applies only to a digest conflict inside one tenant's case |
| A case identifier already registered under another tenant | Refused with `not_found`, written to the rejection log with an operator alert (section 3A). The first tenant's case, its reads and its records are untouched, and the answer does not reveal that the case exists. The control plane issues case identifiers, so this arises only from a defect or a compromised caller, and its effect stays with the second request |
| A version beyond the next number | Refused with `scope_version_unregistered` and the registered version number. Nothing is appended to the scope history; the control plane sends the missing versions in order. The one exception is a resolving version, below |
| Reconcile | The control plane compares version and digest for all its cases with the vault's registered scopes. Differences are appended as facts on both sides; nothing is edited. It may resend missing versions in order; it never widens a scope by itself |

*Every read* carries the scope version and scope digest that the control plane authorized against. The vault compares both with its registered scope and serves only when both are equal; the scope it then applies is its own registered one.

| The request names | Vault answer | Meaning for the control plane |
|---|---|---|
| The registered version and digest | Served, if every other check passes | |
| An older version than the registered one | `scope_stale`, with the registered version number | Normal for a request signed before an update was acknowledged. If the control plane's own latest version is also older, the vault is ahead of it: that is a conflict, the control plane stops reads for the case and a person resolves it |
| A newer version than the registered one | `scope_version_unregistered`, with the registered version number | The vault is behind. The control plane sends the missing versions in order |
| The registered version with another digest | `scope_conflict`, and the scope-conflict record above | Reads for the case stop on both sides |
| A case the vault does not know, or one of another tenant | `case_not_registered`; the two are indistinguishable | The control plane registers again from its own record. If that is answered `not_found`, the identifier is taken: it stops and alerts |

These refusals are `release_refused` custody records (section 12.4), since the request's signature verified. The exception is `case_not_registered` for a case that the request names: no custody ledger holds that case, so it goes to the rejection log. A request that names no case is not this exception. Its refusal is a `release_refused` record whose `case_id` is null. Only the vault's own tool can ask in that way, because the vault refuses a signed request without a case as `request_invalid` before it looks at the signature. (Clarified on 2026-12-28. The behaviour did not change.)

*Narrowing and widening.* Narrowing: the control plane stops authorizing the removed scope when its own transaction commits, and holds all reads of the case until the vault acknowledges the new version; from that acknowledgement the vault refuses a request that names the old version, whatever its expiry. Widening takes effect only after the vault's acknowledgement.

*A conflict is resolved by a person.* The resolution reaches the vault as a new scope version, higher than every version either side holds, that names the conflict record it resolves and the decision identifier of the person who decided. The vault appends it and serves again from that version. Nothing is merged or overwritten automatically, and the conflict record stays.

A resolving version is the one exception to the next-number rule, because the control plane may hold versions the vault never registered and cannot send them while the case is in conflict. It may skip numbers only if it names the conflict record and lists the range of numbers it supersedes. The vault appends that range as never registered here, so the hole in its history is explained; a number in the range can never be registered afterwards. A version that skips numbers without both statements, or for a case with no recorded conflict, is refused as before.

*Membership or role revocation* never involves the vault: the control plane authorizes before every attempt, so the next request is not signed. A request already signed and not yet used stays usable until it expires, which is why its lifetime is bounded by the vault:

| Key | Type and validation | Scope | Development default |
|---|---|---|---|
| `access.request_max_lifetime` | Duration in whole seconds, from 1 to 60. A request whose expiry is later than its issue time plus this value is refused with `request_invalid` | Vault | 10 seconds. A proposal; the production value is not set here |
| `access.clock_skew_allowance` | Duration in whole seconds, from 0 to 5. A request issued further in the future than this is refused | Vault | 0 while both run on one host |

A request is expired from the exact instant of its expiry, and the skew allowance never extends it: it concerns the issue time only. Expiry, the nonce and the scope comparison are checked once, on receipt and before the `release_attempted` append. A call already running is then bounded by the vault's own limits (section 13) and by the caller's process time limit, not by the request's expiry. The default of 10 seconds is provisional until the development boundary has been measured (section 12.2).

The vault remembers each nonce until the request's expiry plus the allowance, in a bounded table; a request that would overflow the table is refused, never admitted unchecked. The table lives as long as the process. Across a restart, and at the command-line boundary where each call is a process, the attempt number in the custody ledger refuses the second use. Both keys change only through a `policy_changed` event (section 9.2).

Reads for an unregistered case are unavailable. Holds stay the vault's; who may place one from the control plane is not part of this slice.

**Accesses that never reach the vault.** A narrow `custody record-access` operation, through the same authenticated interface.

**The transaction boundary.** The control plane writes its own access record and outbox event in one transaction. The vault's records are separate durable appends made first. A control-plane rollback after a vault append leaves custody records of an access whose data never reached a user; the reconciler appends `release_failed` or `outcome_indeterminate` and never deletes.

**Until this slice exists and is verified, live evidence reads through Phase 3B are unavailable** with a typed error, and only a clearly labelled fixture client runs. Contract-based development against the S2 fixtures proceeds.

**Open for the slice's own plan:** where the separation of operating system users is demonstrated (it cannot be set up on the development Mac without administrator actions that nobody has authorized); whether the socket route goes through `forge-ingestd` or a separate reader process (the leaning of both sessions is a separate reader, so that a fault in reading cannot stop ingestion, provided it appends custody records under the vault's per-tenant lock of section 4); whether the vault signs its registration acknowledgement (in this design it does not: the channel is local and peer-checked, and the control plane compares the returned digest with its own; a vault on another host would reopen the point).

#### 12.6 Integration tests

- From S2: every fixture validated in C++ and TypeScript with equal results; the Phase 3B fixture client against the same fixtures.
- From S9, with the development actor: one `release_attempted` per read and exactly one outcome; a read refused when the custody append is made to fail; a crash between attempt and completion recovered as `outcome_indeterminate`; a cursor that stays stable across an append.
- In the joint slice (the owner's list): authorization failures at the control plane and at the vault; cross-tenant access refused on both sides; unavailable custody storage with no data released; interrupted releases that end as failed or indeterminate and never as completed; duplicates and retries under one idempotency key with every attempt visible; partial failures in both directions; recovery after a crash at each step; stale, revoked and unregistered case scopes refused; a scope version ahead of and behind the vault's; the same version with another digest, after which every read of the case is refused until a resolving version; a skipped version number; a resolving version that skips numbers with and without the named conflict and range; a case identifier registered a second time under another tenant, answered `not_found` with the first tenant's reads unaffected; a narrowing after which a request signed under the old version is refused before its expiry; a request whose lifetime exceeds the maximum; a replayed nonce; reconciliation that finds a record on one side only and only appends.

**The tenant of a request.** The tenant that a signed request names is part of the call. The store of another tenant answers it with `internal_error` and records nothing: only a mistake of the program around the vault can cause it, and the program that opens the wrong store must not be the only thing that prevents it.

#### 12.7 A vault process that stays open: `forge-accessd`

**State.** Built on a separate branch after the review commit of the vault, on the owner's instructions of 2026-12-24 (DEC-1D-280, DEC-1D-292 and DEC-1D-295, recorded in coordination records not yet published). It has a review of its own. On 2026-12-25 the owner ordered that it is merged when an independent reviewer says of the exact commit that it is ready (recorded in the same records). It is for development with made-up data only. It changes no file of the access contract. The choices below that no owner decision settles were made by the implementing session and are listed as provisional in the same coordination records. What was run, and with which result, is in the [evidence record](../evidence/phase-2b/README.md).

**Why.** `forge-evidence access` opens the vault for one request, and opening reads every log of the tenant (section 15, first row). The time grows with the vault. A process that has read the logs once and keeps them open answers without reading them again.

**What it is.**

- A program of its own, `forge-accessd serve --root DIR --socket PATH`. It listens on a Unix domain socket and has no network address. `forge-ingestd` serves no access requests.
- The socket file is created with mode 0600 in a directory that must belong to the user and be closed to others (0700). The socket may not lie in the vault, its keystore or its anchor directory. A lock file beside the socket makes sure that one service listens on a path, and a socket that a dead service left is replaced.
- Who calls is taken from the operating system (the peer's user of the socket) and checked before any byte of a request counts. A caller of another user gets `caller_not_authenticated`; the attempt is counted and recorded where a request that nobody signed is recorded. A caller whom the operating system does not name is treated the same and noted as not known. The lock of that log is waited for at most a quarter of a second. When it is not free, or the log is full, the note is missing there, and the event `turned_away` in the service's own output says so (`recorded: false`). The notes wait in the same queue as the requests. One that finds no place there is said in the same way, and is then not in the count that the state gives. Those that still wait when the process is told to stop are written down before it ends. Each of them can wait a quarter of a second when another program holds the lock of that log, so the stop can take about 4 seconds longer with the 16 places of the default and over 4 minutes with the largest queue of 1,024. A process that is killed, or a loss of power, loses the notes that wait, and nothing says so. The same bound holds for a request that nobody signed, one that was sent a second time and one for a tenant that the vault does not have: when such a refusal cannot be written, the caller has its answer, and the event `refusal_not_recorded` gives the code. The command `forge-evidence access` does not say it. A caller that is gone again before it is taken is dropped, and the next one is taken. After that check the request is verified exactly as `forge-evidence access` verifies it: signature, enrolled service key, audience, freshness, replay.
- It serves the eight operations of the access contract: the five that read (`evidence.list`, `evidence.get`, `custody.history`, `case_scope.get` and, since [ADR-0057](ADR-0057-confirming-the-sources-of-a-case.md), `case_scope.confirm_sources`) and the three that state something (`case_scope.register`, `custody.record_access`, `custody.record_outcome`). The owner first asked for reads only and then allowed these three (see "What does not read" below). Started with `--reads-only` it refuses the three with `operation_unsupported`, on record.
- It does nothing else. It has no code path that deletes, disposes of, exports or ingests anything, or that places or releases a hold, changes a retention rule, or enrolls, retires or revokes a key. All of that stays with `forge-evidence` and `forge-ingestd`.
- It never ingests. It writes the custody records of every call it serves itself, with the same code, the same flush and the same order as the command: the attempt before a byte of the answer leaves, the outcome after. No read waits for another program to record it. For each append the process takes the tenant's lock like every other program, so there is one writer at a time, as before (section 4).

**Start.** Nothing is served before every tenant has been verified in full: recovery, every entry of the three logs with the two checks that every opening makes, and every stored object against the ledger (`custody verify` with objects). The result of each verification is a custody record of the vault itself. When another program holds the registry's lock at that moment, the start is put off and begins again a second later; nothing is served until it was made. Until then every caller is told at once, with a `lock_timeout` document, that the vault is busy, and `forge-accessd status` says `verifying`. A tenant that does not verify is refused with `vault_unverified` while the others are served. The second reading of the logs that section 15 names is not removed: it now happens once for each start instead of once for each call.

**What "intact" means here.** Everything in an answer was verified by this process: the entries when it read them, the stored objects again for that answer. Everything else in the vault was verified at the last full verification, and `forge-accessd status` gives its time for each tenant. So the process does not claim that the whole vault is intact at the moment of an answer; it claims that nothing it releases differs from what it verified, and it says how old the last look at the rest is. Condition 2 of the independent review of 2026-12-24 asks for this statement and for a decision that it is what is meant. The implementing session decided it on 2026-12-25 under the owner's delegation of that day, for development with made-up data only. Whether a day is short enough for the rest is decided again before production.

**Changes by another process.** Other programs go on writing the vault: the ingestion service, the command line. What they append under the tenant's lock is read and verified against the chain like every entry, at whatever moment it comes. That is no change in the sense of this section. A change is anything else: other content where verified content stood, a shorter file, a missing file.

The process takes the tenant's lock, reads what was appended and holds every file of the three logs against a record of what it verified. It does so about once a second while nobody asks, and for a call that reads it does so four times: before the call is taken up; under the lock of the reading, before anything is looked up; under the same lock, when the answer has been read and before the attempt goes on record; and under a lock taken anew when the response document is ready, just before its first byte leaves. The record works like this:

- A file whose identity is the recorded one counts as unchanged without being read: volume, file number, size, permissions, modification time and change time.
- A file with another identity is read again. The part that was recorded must still have its SHA-256, kept for every megabyte; what was appended behind it is added to the record.
- Other content in a recorded part, a shorter file or a missing segment ends the service for that tenant: `vault_unverified`, until the process is started again, which verifies the tenant in full. The process does not unblock it by itself, also when the files are as they were again: content that changed is for a person to look at (condition 3 of the independent review of 2026-12-24). A tenant that could not be verified yet is tried again, after 5 seconds when its lock was held and after 60 when a file could not be read for a moment, and it is served again only after a full verification passed. The same finding in the registry log ends the service for every tenant until it is started again.
- A finding at one of the first three looks of a call refuses the call without a custody record: a vault that may be damaged is not written. At the last look the attempt is already on record. Nothing is released, the caller gets `vault_unverified`, and the attempt is closed as `release_failed` with the outcome code `vault_not_shown_intact`. Outcome codes are an open set in the access contract (its section 9), and no contract file changes. If that record cannot be written, the attempt stays open and is later closed as not known, like every abandoned release.
- A lock that is not free in time for the last look is not a finding. The call took too long: `limit_exceeded`, and the attempt is closed as `release_failed` with `call_deadline_exceeded`, or later as not known (`outcome_indeterminate`) when the lock is still held at that moment. Nothing left in either case.

Stored objects are checked against their hash when they are read for an answer, and all of them by the full verification, which is repeated every 24 hours by default. An object that a call reads and that is not the one the ledger names ends the service for that tenant like a changed log: `vault_unverified` until the process is started again. An object that is missing or cannot be read refuses the tenant until a full verification has passed, and that is tried after 60 seconds. In both cases the call itself is refused on record: the logs were not found changed, so they can be written. A finding of `vault_unverified` in one of the logs leaves no record, although the error codes of the access contract name `release_refused` for it; that is the first case of the list above.

**Between two calls** the process also closes what was left open. A release that nobody ended, because its program was killed, is closed as not known once it is older than 30 seconds, under the tenant's lock and after the files were looked at. Before 2026-12-25 only a start did that.

**No request is taken twice.** The attempt number in the custody ledger refuses the second use of a request that left a record. A request that met a held lock leaves none, so the process also remembers every authentic request until it expires, up to 4,096 of them, before it looks at anything of the tenant. The second use is refused with `request_replayed`; a request there is no room to remember is refused with `limit_exceeded`. This memory ends with the process. After a restart a request that left no record can be sent once more while it is still fresh (`access.request_max_lifetime`: 10 seconds by default, 60 at most); nothing was released the first time.

**The state says when the thread of the vault last finished something** (`last_finished_at_utc`). Another thread answers the question about the state, so a vault thread that hangs would otherwise go on looking ready.

**The repeated verification runs in slices** (condition 5 of the independent review). At the start the process verifies each tenant in one piece and serves nothing meanwhile. Later it does not close what it serves. Once a second, between two calls, it takes the tenant's lock, reads what others appended, and works on the verification for about a tenth of a second; one step always runs to its end. Between two slices calls are answered and other programs store their batches. The steps are:

1. Every recorded megabyte of the registry's log and of the tenant's three logs is read again and held against its hash. The process verified every entry when it read it, so files with the same bytes hold the same verified entries. This does not repeat the signatures and the chain, because their result depends on nothing but those bytes.
2. What opening a tenant compares is compared again: the newest checkpoint in the anchor with the ledger, the ends of the custody log and of the log of refusals that the last checkpoint names, what the logs name of each other, and the objects by name and size. In one point this asks for more than opening does: the anchor must still hold the checkpoint that the ledger's last checkpoint entry names.
3. The objects of every batch the ledger held at the beginning are read and checked, by the same code as in `ledger verify`.

It ends with the same report and custody record as the verification at the start. The report describes the logs as they were at its beginning, and the status gives that beginning as the time of the last full verification. A finding ends the service for the tenant until the process is started again; a finding in the registry's log ends it for every tenant. A step that cannot read something for a moment also refuses the tenant, and it is then verified from the start again.

What this does not see, and what follows from it:

- A change by someone who can also set a file's change time back. The change time cannot be set by a call of the operating system; it takes the machine's clock or the raw disk, so administrator rights.
- A change by a program that ignores the lock, in the instant between the reading of appended bytes and their recording by the process, under its lock.
- Neither can put other evidence into an answer. An envelope that is released comes from a stored object, and every object read for an answer is held against the hash that the verified ledger names, which the process keeps in memory.
- Nor can either put another custody record into an answer of `custody.history`, or change what the ledger says about an evidence identifier. For every line of the three logs that the process verified or wrote it keeps the place and a SHA-256 of its bytes in memory, about 40 bytes a line, and every line that is read again is held against that. A line that differs, or one that stands at another place, is not used: the call is refused with `vault_unverified` and the tenant with it, whatever the file's times say. This is condition 1 of the independent review of 2026-12-24. Before it, a forged record that was consistent in itself was served until the next full verification.
- What stays: a forged line that no call reads is found by the next full verification only, at most 24 hours later by default, and at every start.

A compromised machine remains outside what a development vault defends against (section 1).

**The path of one read.** What happens between the moment a caller hands a request to `forge-accessd call` and the moment that client ends:

1. The client connects to the socket and sends the request. The service checks the peer's user, reads the request and notes the time of its receipt. The time limit counts from here.
2. The request waits for its turn if another one is being served.
3. The registry's lock is taken, what was appended to the registry is read, its files are held against their record.
4. The request is verified: signature, enrolled key, audience, freshness.
5. The tenant's lock is taken, what other programs appended is read and verified, the files are held against their record. The lock is given back.
6. The tenant's lock is taken for the reading. Appended entries are read, the files are looked at (second look), the request is checked against earlier ones and against the registered scope, and the answer is read: objects from the disk, each against its hash.
7. Under the same lock the files are looked at again (third look), the time limit is checked, and the attempt is appended to the custody ledger and flushed. The lock is given back.
8. The response document is built. The tenant's lock is taken anew, appended entries are read, the files are looked at (last look). The lock is given back.
9. The document is written to the socket.
10. The tenant's lock is taken, the outcome is appended to the custody ledger and flushed. The lock is given back.
11. The service sends the status. Only now does the client write the document to its caller and end with the exit code. A document whose status says that the outcome is not on record is not passed on.

Started with `--call-times`, the service writes one event for each call with the microseconds of each of these steps: names and durations, nothing of the request or the answer. The [evidence record](../evidence/phase-2b/README.md) (section 18) says what has been measured.

**What does not read.** `case_scope.register`, `custody.record_access` and `custody.record_outcome` are not the record of a read. But a control plane that reads a case only after the vault confirmed its newest scope waits for `case_scope.register`, and through the command that call takes the time of an opening. With the limit that now covers the opening, the command cannot answer at all once an opening takes longer than the limit allows (30 seconds at most). So the process serves the three as well:

- With the code that serves them in the command, after the same check of the caller and of the request, under the tenant's lock, with the same order of records and the same flush.
- Inside the same time limit. A statement that reaches its record after the limit is refused with `limit_exceeded`, on record, and nothing is registered or stated. This check is new for the command as well: before, only a read had it.
- What each one changes was read in the code. `custody.record_access` and `custody.record_outcome` append their own custody record and change nothing else. `case_scope.register` appends the scope version. It changes no key and no retention rule and places or releases no hold. It has one effect on holds: a hold counts the scope version in force when it was placed and every later one (section 9), so a new version for a case with a hold in force can widen what that hold protects. It cannot take anything out of it.
- **A case under hold.** The owner decided on 2026-12-24 (DEC-1D-300, recorded in coordination records not yet published) that a case's scope may be narrowed, closed or revoked while a hold is in force, because access must always be removable, and that the hold keeps protecting all its evidence. This replaced an earlier rule of the same day by which the process took additions only. The process and the command now follow the same rule: any valid next version is taken, and a hold counts every scope version from the one in force when it was placed, so no later version takes anything out of it. The process has no code path that places, changes or releases a hold. Tests: an addition, narrower and swapped scopes, closing and revoking, a resolution, and two changes at once against the real program, each checking afterwards that everything that was protected still is.
- The first registration of a case that the tenant does not have yet reads the custody ledger of every other tenant, under a lock of the whole vault, to make sure that no other tenant has the case identifier. That is the command's rule and the process keeps it. With one tenant it costs nothing; with other large tenants it takes as long as reading their custody ledgers, and the process serves nobody else meanwhile. These ledgers are read from the disk and verified against the chain, as the command does it, and are not held against the hashes that the process keeps in memory. If the limit has passed by then, the registration is refused as above. An index of case identifiers for the whole vault would remove this and is not built.

**The time limit.** `--time-limit-seconds`, a whole number from 1 to 30, 6 by default; another value is refused and never adjusted. It counts from the moment the last byte of the request was read. Every wait is inside it, the wait for the registry's lock included. One lock is waited for at most a quarter of a second, as the ingestion service waits for a batch, because one thread serves every tenant and the calls behind this one wait as well (finding F1 and condition 4 of the independent review of 2026-12-24). The same bound holds for everything the thread does between two calls: reading the registry, verifying a tenant that is new or was refused, noting a caller that was turned away. In the regular round over the tenants, all locks of one tenant together get a tenth of a second. With several tenants whose locks are all held these tenths add up, one for each such tenant. Only the start waits for a lock as long as other programs do, and then nobody is served. A lock that is not free by then is answered with a `lock_timeout` document, and the caller asks again. After the lock is taken, the rule of section 13 applies: a call over its limit is refused with `limit_exceeded` and a custody record. The document of a release is sent until the limit and no longer. A refusal releases nothing, so the service still sends it for up to one second after the limit; otherwise a caller whose time ran out, for example behind others in the queue, would get no answer instead of a refusal.

The same was done for the command. `forge-evidence access` now reads the request before it opens the vault, and the limit covers the opening and every lock. A limit that is reached while the vault is opened is answered with a `lock_timeout` document and no custody record, because the tenant's logs are not open then (the case of DEC-1D-258, recorded in coordination records not yet published). Whether a signed request is fresh is judged at its receipt, so a slow opening does not expire a request that was fresh when it arrived. `forge-evidence query` answers a lock that another program holds with the same refusal document.

**How a request travels.** The documents are those of the access contract, byte for byte. The socket adds only what a stream needs in place of standard input, standard output and an exit code:

| | Bytes |
|---|---|
| Request | `AFA1`, one byte for the kind (1 an access request, 2 a question about the state), the length in four bytes (big-endian), the document |
| Reply | `AFR1`, the length in four bytes (big-endian), the document, one byte with the exit code of section 7 of the access contract |

One request for each connection. The status comes last, after the document was written and after the vault recorded how that ended. The client keeps the document until the status has come. A reply that ends before its status, or whose status says that the release did not finish, means exit code 1, and the client passes nothing on.

`forge-accessd call --socket PATH` is that client. It takes the request on standard input, writes the response document to standard output and ends with the exit code of the access contract, so a caller can start it in place of `forge-evidence access`. Exit code 2 without a document means that nothing listens on the socket. A request that is longer than the bound is refused as soon as its length was read, before the client has sent the rest. So a client must read the reply also when its sending failed; `forge-accessd call` does. `forge-accessd status --socket PATH` gives the state as one JSON object with names and counts and no evidence.

**When the client ends without a status.** The access contract says that a caller must not state an outcome while its call may still be running (its section 6). With one process for each request the caller knows when that is. With `forge-accessd call`, exit code 1 ends only the client. What holds for the service then:

- It records a release as completed only while the vault's clock, read under the tenant's lock, is before the receipt of the request plus the time limit. After that it can only record that the release failed: `call_deadline_exceeded` when nothing left, `response_sent_after_deadline` when the whole answer had been written before the limit was noticed. The append that was begun just before that moment can land a little later, under the lock. `release_completed` means that the whole answer was handed to the socket, not that the caller read it. The status byte follows after the record. So when the process is killed between the two, the ledger says `release_completed` and the caller has the document without its status: `forge-accessd call` then passes nothing on, ends with exit status 1, and the caller asks again with a new request. An outcome needs the tenant's lock. When another program holds it, none is written, and the attempt is closed later as not known (`outcome_indeterminate`), also when nothing had left.
- An attempt has one outcome. `custody.record_outcome` goes through `forge-evidence access` and takes the same lock. If it comes first, the service cannot complete the release afterwards. If the service came first, the answer names the outcome that is on record and appends nothing.
- `forge-accessd status` reports the time limit that is in force (`time_limit_seconds`), so a caller can refuse to start when its own limit is not above it.

So a caller that waits for the service's time limit, counted from the moment it handed its request to the client, before it states an outcome is in the position that the contract asks for.

**What is not covered.** Stated plainly, because a process that stays open is a larger target than a command that runs for one request:

- Someone with administrator rights on the machine, or the user the process runs as, can change the running program itself: its memory, where the verified state and the hashes are kept, its binary before the next start, or its clock. Nothing in the vault detects that. The checks above are made by the program and are worth what the program is worth.
- The same holds for the operating system under it. The process believes what the kernel says about a file and about who is at the socket.
- The vault's signing key is in the keystore, readable by the user the process runs as. Whoever has that user can write records that verify.
- Between the last look and the moment the document leaves there is no further check. What leaves was read before the third look, under the lock, from files that passed two looks, so a later change cannot alter it; it can only make the vault differ from what the answer shows, and the next look finds that.
- A change that the looks cannot see (previous section) lasts until the next full verification.
- The process is one program for all tenants of the vault. It keeps them apart as the library does. It is not a boundary between tenants of its own.
- Nothing here was measured under an attack. The tests replace bytes, shorten files and stop the program; they do not model an attacker who adapts.

**Memory.** The process keeps in memory what the command builds for one request and then drops: for every batch its place and hashes, for every custody record its place, the registry, the record of the log files (one hash for each megabyte), and a hash of every line of the logs. It does not keep evidence. The [evidence record](../evidence/phase-2b/README.md) (section 18) says whether its size at 100, 1,000 and 10,000 batches has been measured. When memory runs low the process does not degrade by itself: an allocation that fails ends the request without a status, so the client reports exit code 1 and passes nothing on; and on the systems it runs on, the operating system usually ends a process under memory pressure without asking. Both are the death of a process, which the vault is built for (sections 5 and 6): the next start runs recovery and the full verification, and an attempt left without an outcome is closed as not known. There is no limit on the number of batches a process will hold and no warning before memory runs out; both are not built.

**Limits of this version.**

- The process and its caller run as the same operating system user. The socket's permissions let nobody else connect. Section 12.5 asks for a vault process under its own user, so that the control plane's account cannot read the vault's files. That needs a reviewed way to open the socket to exactly one other user and is not built. The check of the peer's user is there for it.
- One thread reads requests from callers, one after another. A caller that sends its request slowly, for up to two seconds, delays the next one. Requests wait in a queue of 16 by default; one more is refused at once with `lock_timeout`.
- **Two full verifications still run in one piece on the thread that answers:** that of a tenant enrolled after the start, and that of a tenant that could not be verified yet because its lock was held or a file could not be read. While one runs, every call waits behind it and is refused when its own time limit has passed, and the tenant's collectors are told to come back. For a new tenant it is short, for a large tenant whose lock was held at the start it is as long as at the start.
- The kill test with reads under way (`kill_reads.py`, condition 10) shows what survives the kill of a process, not a loss of power. The [evidence record](../evidence/phase-2b/README.md) (section 18) says how much of it has run.
- When the operating system gives the process no more file descriptors, it cannot take another caller, and it ends with exit code 5. A person starts it again.
- The first full verification cannot be interrupted by a signal between two tenants. Ending the process is safe at any point, as for every program of the vault.
- A call that is refused before it gets a lock leaves no custody record, as in section 15.
- It was tried on one machine with synthetic data only. No production capacity follows from that.

### 13. Bounds

Writer queue 64 batches (section 4), 16 concurrent sessions, 1 MiB frames, the quotas of section 9.2. A full writer queue stops the session's reads, so backpressure reaches the sensor's spool. A read call of section 12 has a bounded page size and a time limit per call inside the vault, both set as typed settings in slice S9; a call that exceeds the limit ends as `release_failed`.

As built (2026-12-23, approved by the owner that day): the time limit of a call is given when `forge-evidence access` is started, with `--time-limit-seconds`, a whole number from 1 to 30. Any other value is a wrong usage and ends the program before it reads the request. It is never adjusted to the nearest allowed value. Without the option the limit is 30 seconds, as the access contract says. The limit counts from the receipt of the request. The wait for a lock is part of it: a call waits for the lock of its tenant, of the case identifiers or of the log of refusals without a tenant until its limit ends, and never longer than the usual 5 seconds. A call that does not get its tenant's lock answers `lock_timeout` and leaves no custody record, because the tenant's custody ledger is what that lock protects. The owner accepted this on 2026-12-23 for development only, because nothing is released (DEC-1D-258, recorded in coordination records not yet published). It is a known limit: the vault holds no trace of such an attempt. Production needs a new decision from the owner, and the point must be resolved before production ([DC-EVD-018](../planning/deferred-capabilities.md); DEC-1D-260, recorded in the same records). The caller always receives the refusal as a response document, never an empty answer. Before the API is connected to a real vault, the API must record every such refused attempt on its own side; this belongs to the joint slice with Phase 3B, and DC-EVD-018 says how far it is built. A call that has the lock but is over its limit before its first byte answers `limit_exceeded` and releases nothing. What it leaves on record depends on when it became late (corrected 2026-12-24 after finding F5 of the independent review; the sentence before named the first case only). Late when the reading ends, before the release is begun: one `release_refused` record. Late only afterwards, while the answer is put together: `release_attempted` followed by `release_failed` with `call_deadline_exceeded`, because the release was begun and then given up. A third case: the answer was written completely and the limit passed before the outcome was recorded. The record is `release_failed` then too, and the command ends with the status for an unfinished release, so the caller must discard the answer; but the bytes did leave. Since 2026-12-25 the record says so: its outcome code is `response_sent_after_deadline` ([DC-EVD-020](../planning/deferred-capabilities.md)). Records written before keep `call_deadline_exceeded` for both. The caller's own limit on the process must be longer than the vault's (access contract, section 7). The vault does not know the caller's limit and cannot check this.

These are development bounds for controlled workloads. No production capacity, throughput default or sizing follows from them or from the portable benchmarks.

### 14. Three wider answers, for evaluation in development only

Transport 1.0 has fewer reasons than the vault. For most refusals of the vault it has no answer that means the same, and a collector acts on an answer: after a refusal that is not retryable it gives up its copy of the batch. The owner approved wider meanings for three existing values, for development and for compatibility tests only (DEC-1D-184). They add no value and no field. **No published meaning changes**: the specification of transport 1.0 stays as it is, and the next minor version, which would define them, is not published.

| Value | Meaning in transport 1.0 | Wider meaning, under evaluation |
|---|---|---|
| `invalid_batch` (ACK) | The payload does not decode, but its `batch_id` can be read, or its range is impossible | Also: the batch is no acceptable evidence. The vault's rejection log has the exact reason |
| `sequence_overlap` (ACK) | Some numbers of the range are held and some are not | Also: a held number came again with a different record |
| `unsupported_version` (ERROR) | HELLO names a major version that the receiver does not speak | Also: HELLO names a minor version below the one that the receiver needs |

`forge-ingestd` has two sets of rules:

- **`published`**, the default. It uses only the answers of transport 1.0, in their published meaning. When a batch is refused for a reason that 1.0 cannot say, the session ends with the ERROR `internal_error`, and the collector keeps the batch. It sends the batch again after every reconnect, so one bad batch holds up its stream until a person looks at it. That is deliberate: a collector never gives up evidence because of an answer it could misunderstand. One case ends differently: a batch that contradicts numbers the stream already holds without a gap. After the reconnect HELLO_ACK says that these numbers are held, transport 1.0 counts that as an acknowledgement, and the collector gives up its copy. By then the vault has the contradiction in its ledger, and a copy of the batch in the quarantine while the quota of the quarantine lasts. A vault that takes signed batches only refuses to start with these rules, since no answer of 1.0 would tell a collector the cause.
- **`evaluation`**, only with the option `--evaluate-wider-answers`. It also uses the three wider meanings. It is for compatibility tests with synthetic evidence and never for a collector whose evidence counts.

| Participants | Effect |
|---|---|
| Collector of 1.0, vault with `published` | Nothing new. The collector never meets a wider meaning |
| Collector of 1.0, vault with `evaluation` | The bytes of the answers are valid 1.0. The collector reacts as to the old meaning: it gives up the batch after either ACK, and keeps everything and waits longer after the ERROR. For a batch that is not at fault itself, for example under a wrong enrollment, this loses the collector's copy. The vault keeps the hash and the size of what it refused, and the bytes only for the reasons in section 3A |
| A later collector, a receiver of 1.0 | The receiver never uses the wider meanings, so the collector reads the old ones |

Before a wider meaning is used outside evaluation, a published minor version has to define it, and the two sides have to agree on that version in HELLO.

### 15. Where the implementation does not follow this ADR yet

| Point | State | Until then |
|---|---|---|
| A request must be served without verifying the whole ledger (section 12.2, and section 7 of the access contract, where it is a MUST NOT) | **Not met by `forge-evidence access`. This is a deviation from a merged contract, not only a question of speed.** The command opens the vault as every program does. It reads and verifies every entry of the three logs of the request's tenant, twice: once for recovery and once to serve. Before that it reads the two logs that belong to the vault as a whole, once: the registry log, and the log of refusals without a tenant. These two grow with enrollments, key changes and refused strangers, not with the evidence. The logs of other tenants are not read, with one exception: the registration of a case that the tenant does not hold yet reads the custody ledger of every other tenant (section 12). Only a start of `forge-ingestd` goes through every tenant's evidence. The time grows with the vault without a bound; the evidence record has measurements | The owner decided for a process that stays open. `forge-accessd` (section 12.7) reads the logs once, when it starts, and answers without reading them again. The API is connected through that process only, for development with made-up data. The command keeps the deviation |
| A call is answered within its time limit (section 13) | **Met by refusing, since the changes of section 12.7.** Both programs read the request first, and the limit covers the opening, every read of the logs and every lock. A call of `forge-evidence access` for a tenant whose logs take longer than the limit is therefore always refused, with `lock_timeout` and no custody record. One step that was begun is not interrupted: a single read or flush of a file, or the check of one record, ends first. Two calls for one tenant at the same time still wait for each other at the tenant's lock. The measurements in the evidence record that name a commit before this change show the earlier behaviour | `forge-accessd` for a tenant that is too large for the command |
| Every refused access call leaves a custody record in the vault (section 13) | **Not for a call that never gets a lock.** It is refused with `lock_timeout` and releases nothing, and the vault holds no record of the attempt. Accepted by the owner for development only (DEC-1D-258, recorded in coordination records not yet published). Production needs a new decision from him ([DC-EVD-018](../planning/deferred-capabilities.md)) | The caller receives a refusal document. The API is connected to a real vault only once it records every such refused attempt on its own side |
| Annotations and stream end state as an operation of the interface (section 12.2) | Not offered. The entries are in the ledger and in export bundles | The answer is `operation_unsupported` |
| Removing temporary files, and recovered bytes at the root of the vault, by a command (section 6, additions 9 and 10) | Temporary files and the root's recovery area have no command yet. Orphaned objects, quarantine copies and recovered bytes of a tenant have one | They stay, and every start reports them |
| Disposition of batches without records and of restated ranges (section 10) | Not possible. The command takes batches with evidence | Their originals stay |
| A batch that more than 1,024 exports hold (section 10) | Can no longer be disposed of, because the tombstone names each export | The original stays |
| Limits on refusals across processes (section 3A) | At the command-line boundary each request is a process of its own, so the rate that starts summaries is counted per process. `forge-accessd` opens the log of refusals without a tenant anew for each refusal, so no summary starts there either | The quota of the rejection log bounds the total |

## Alternatives considered

| Alternative | Why not now |
|---|---|
| PostgreSQL or SQLite for ledgers and metadata | Excluded from Phase 2 by prompt 02; a database adds a second place where history can be rewritten. Revisited by ADR from Phase 3 on |
| A Merkle log in the style of certificate transparency | Better inclusion and consistency proofs; more than development scale needs. Recorded as the growth path |
| One ledger for all tenants | Simpler ordering, but every export would disclose the existence and volume of other tenants' entries |
| Exporting the whole original of a batch that is partly outside the case | The reader could check the batch from its bytes, but would see records of other cases |
| All writes through the daemon | The tool would stop working when the daemon is stopped, including for recovery |
| A time-based deletion job | Excluded by the owner: no irreversible automatic evidence deletion |
| Removing derived envelopes together with the original | Changes what stays verifiable and what an export can show; a production decision (DC-EVD-007) |
| A query service or a database projection for Phase 3B | A new deployable inside 2B; the owner kept the library and command-line direction for the initial scope |
| A general custody append interface for other components | A write path into the evidence store from outside it. The joint slice adds three narrow, authenticated, append-only operations (case scope, access outside the vault, reconciled outcomes) and none that touches evidence |
| The subprocess as the final interface between the control plane and the vault | It cannot enforce custody before release against a caller whose account can read the files |

## Consequences

- The vault is slow by design where durability is concerned: several full flushes per batch. The measured cost is reported; it is not hidden by grouping.
- A full vault stops ingestion and never deletes. The sensor's spool is the buffer, and its bound becomes the limit of a long outage.
- Disposition leaves metadata behind. This is stated wherever disposition is mentioned.
- Phase 3B can develop against fixtures as soon as slice S2 is merged, and cannot read live evidence until the custody path is approved, built and verified.
- A lost or altered keystore, anchor directory and vault together are undetectable without an independent copy of a checkpoint. That is the development guarantee.

## Decided, and still open

Decided by the owner on 2026-12-22 (DEC-1D-163, DEC-1D-164 and DEC-1D-165): the chained rejection log; policy changes as signed registry events; the 0.70 and 0.90 warning fractions as configurable development defaults; evaluation and implementation planning of the full flush on macOS; the joint custody-access slice in principle, with its guarantees; the guarded development CLI boundary; the principal metadata; the first operations; the case ownership split.

Decided by the owner on 2026-12-23 (DEC-1D-183): adoption for development under the conditions above, among them the full flush as a requirement and controlled summarization of rejections.

Decided by the owner on 2026-12-23 (DEC-1D-258 and DEC-1D-260, recorded in coordination records not yet published): an access call that never gets its lock is refused and leaves no custody record in the vault. This holds for development only and on the condition that the API records every such refused attempt before it is connected to a real vault (sections 13 and 15). Production needs a new decision from the owner; the point is [DC-EVD-018](../planning/deferred-capabilities.md) in the register of deferred capabilities and must be resolved before production.

Still open. None of these holds up an earlier slice:

| # | Point | Where |
|---|---|---|
| 1 | How a signed batch travels from a collector to the vault. Transport 1.0 is unchanged and carries no signed batch manifest, so the vault's ingestion core takes a submission that does not depend on the transport | **Open for collectors.** For development, `forge-evidence ingest` takes signed batches as files, and `forge-ingestd` takes unsigned batches of transport 1.0 where the vault's configuration allows them |
| 2 | The measured cost of the full flush in the real ledger code | Section 5; slices S5 and S12 |
| 3 | Whether the default quota of the rejection log and the default rate for summaries fit a measured flood | Section 3A; measurement in S12 |
| 4 | The three open points of the joint slice | Section 12.5 |
| 5 | The development default of 10 seconds for the lifetime of a signed request | Section 12.5 |
| 6 | What the export redaction policy removes; whether an export from a development vault needs an approval reference; and whether a batch only partly inside the case stays withheld | **Decided for controlled development only** by the owner on 2026-12-23 (DEC-1D-212): the policy `development-default` version 1, which keeps the identifiers that the proofs need; no approval reference; such a batch is withheld. This is not an approval for production, where the three questions are open again (Phase 9B). Section 10A |

## Follow-ups

- Phase 2C: the reason code for a disposed original; the bundle reader.
- Joint slice with Phase 3B, and before the first export bundle: a limit in the case scope on the times that a source itself states, so that a case of a converted personal workspace never gets a record from the personal time that arrives late ([ADR-0048](ADR-0048-personal-workspaces.md)). Until then the gateway leaves such records out of its answers, and no bundle may be released for such a case.
- Not scheduled: a way for the control plane to list a tenant's enrolled source IDs, so that a person can choose the sources of a case from a list. The enrollment records hold them, but a request of version 1 names a case, a scope version and a digest, which do not exist before the first scope. It is not one of the first operations the owner approved (DEC-1D-165).
- Phase 9B: production durations, hold ownership, the broader disposition decision (DC-EVD-007), independent anchors, write-once storage.
- Phase 13: verification of NFR-PRV-001 after its reconciliation (DC-EVD-006).

## References

- NIST SP 800-86, <https://doi.org/10.6028/NIST.SP.800-86>; NIST SP 800-201, <https://doi.org/10.6028/NIST.SP.800-201>.
- RFC 9162, Certificate Transparency Version 2.0 (the Merkle log alternative).
