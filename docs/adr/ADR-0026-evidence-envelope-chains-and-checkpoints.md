# ADR-0026: Evidence envelope v1, source records, chains, checkpoints and anchors

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented on `feat/2a-evidence-envelope`, local only: not pushed, not merged, not run in hosted CI. **The clock fields are provisional** (DEC-1D-120; section 3). Amended the same day by the Phase 2A review: sections 1 and 3 corrected, section 4A added, section 5 expanded into a design for review (no wire change); see the review record at the end |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A, except the clock fields, which are final only after the sensor clock contract changes of DC-SEN-049 are decided and implemented, and except sections 4A and 5, which are proposals for coordination with the sensor contract. The anchor mechanism for production is an owner decision (OD-07), reviewed in Phase 9B |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) sections 2 and 3; [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) (transport, which is not integrity); [API conventions](../api/conventions.md) sections 5, 6 and 9; [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md) section 10; [sensor clock and health proposal](../planning/sensor-contract-clock-health-proposal.md); register DC-SEN-049, DC-EVD-001, DC-SEN-047; SRS FR-EVD-002 to FR-EVD-007, FR-FOR-001 to FR-FOR-003 |

## Context

The conventions draft (section 9) lists the evidence fields; ADR-0007 fixes their semantics. Phase 2A turns them into versioned contracts that a source can sign and an investigator can check offline: what a source hashes, how records of one stream are linked, how batches and checkpoints cover them, and what a verifier may conclude when something is missing.

Forces:

- A source may only sign what it knows. Ingestion adds facts the source cannot know (tenant, evidence ID, ingest time, how the submitter authenticated). These two kinds of field must never be confused.
- Records arrive late, twice, out of order or not at all, and a sensor's stream can end without a clean shutdown.
- The sensor's clock evidence is under review (DC-SEN-049, DEC-1D-120): what the envelope says about time must not claim more than the sensor can establish.
- Sensor event types and contract versions will be added later (Phase 1E and beyond) without changing frozen envelope contracts (DEC-1C-27).

## Decision

### 1. Two objects: the signed source record and the stored envelope

The **source record** (`source-record.v1`) is what a source hashes and signs (through a batch): `record_version`, `ordering` (`source_id`, `stream_epoch`, `source_sequence`, `boot_id`), a 16-byte random `salt`, `predecessor_hash`, `event_type` and the redacted `event`. `content_hash = H(source-record, canonical record)`. The salt keeps two identical events from sharing a hash, so an exported hash does not reveal guessable content.

The **envelope** (`envelope.v1`) is what ingestion stores. Every field is marked in the schema as **source-asserted** (copied from the signed record or its manifest; a reader checks that it matches, `check_envelope_against_record`) or **ingestion-assigned** (AgentForge's own statement, carrying no source signature):

| Group | Source-asserted | Ingestion-assigned |
|---|---|---|
| Identity | | `schema_version`, `evidence_id`, `tenant_id` (only from the authenticated enrollment, FR-EVD-002) |
| Source | `source_id`, `source_type` and `collector_id` (checked against the enrollment), `collector_version`, `collector_binary_digest`, `event_type` | |
| Ordering | `source_sequence`, `boot_id`, `stream_epoch`, `predecessor_hash` | `checkpoint_ref` |
| Time (provisional) | `event_time_utc`, `observed_time_utc`, `monotonic_time_ns`, `clock_source`, `clock_sync_state`, `time_uncertainty_ms`, `time_uncertainty_reason` | `ingest_time_utc` |
| Actor and correlation | `actor`, `workload`, `identity_resolution_method`, session, task, run, step, attempt and tool call IDs, `trace_id`, `span_id`, `policy_decision_id`, `approval_id`, `resource_refs` | |
| Content | `payload_classification`, `metadata` (the record's `event`), `redaction_policy_version` | `raw_object_ref`, `derived_from` with `transformation` |
| Integrity | `content_hash` (recomputed and checked) | `signature` or `signed_batch_ref` with `signed_batch_leaf_index`, `ingest_authentication`, `source_authenticity` |
| Assessment | `coverage`, `errors` | `provenance_confidence` (by mapping rules) |

Rules the schema enforces: unknown properties are rejected at every level except `metadata`; a member named `tenant_id` or `tenant` anywhere inside `metadata` (or a record's `event`) is a violation; 64-bit values are canonical decimal strings; null means unknown, and empty strings, zero sequences and zero uncertainty are rejected rather than read as unknown; `monotonic_time_ns` requires `boot_id`; `signed_batch_leaf_index` requires `signed_batch_ref`; `signature` and `signed_batch_ref` are never both set; `derived_from` and `transformation` go together. `signed_batch_leaf_index` is new relative to the conventions draft: it locates the record's Merkle inclusion proof.

`check_envelope_against_record` compares `metadata` with the record's `event` in canonical form, together with the ordering fields, the event type and the content hash. A difference is a failed `field_mismatch`: the stored metadata is then not what the source signed.

`metadata` is validated by the schema that the **event type registry** (`schemas/evidence/event-types.json`) names for `event_type`: `sensor.process`, `sensor.file`, `sensor.network` and `sensor.lifecycle` map to the Phase 1 sensor schemas. The registry is open. Adding an event type, or naming a later minor version of a sensor schema, changes only the registry; a frozen envelope and earlier fixtures stay valid (DEC-1C-27). An unregistered type is not rejected by the envelope schema, and a reader reports its metadata as unvalidated, never as valid.

**Ordering consistency for sensor events (rule for 2B).** Sensor events carry their own stream fields (`collector_id`, `boot_id`, `stream_epoch`, `sequence`). Ingestion must check that a sensor record's `ordering` equals them (`source_id` = `collector_id`, `source_sequence` = `sequence`, and so on), and reject the record otherwise, so that the signed chain position and the event's own claim cannot disagree. The 2A library checks the record against the envelope; the event-specific check belongs to 2B, which knows the event schemas.

### 2. Chains, manifests, checkpoints and anchors

- **Record chains**, per stream (`source_id`, `stream_epoch`): each record's `predecessor_hash` is the previous record's `content_hash`, null only for the first record of an epoch. The verifier reports, per sequence, a verified link, a break, a duplicate (identical copy, warning), an equivocation (two different records at one sequence, failed), more than one `boot_id` in a stream (failed), or a gap.
- **Batch manifests** (`batch-manifest.v1`), signed: the batch's sequence range, `record_count`, Merkle root, first predecessor and last record hash, and `prev_manifest_hash` linking the stream's manifests. The first manifest of an epoch names the previous epoch's end (`previous_epoch`) or says why it cannot (`first_epoch_of_source`, `source_state_lost`). Late and duplicate records append; signed history is never rewritten.
- **Checkpoints** (`checkpoint.v1`), signed by a vault key: a ledger's head hash at a position, linked by `prev_checkpoint_hash`. Two different checkpoints at one position, or a link that skips to another supplied checkpoint, are a fork (`checkpoint_inconsistent`, failed). A link to one not supplied is unverifiable, because it may simply be missing.
- **Anchors**: an `AnchorSink` interface stores a signed checkpoint outside the evidence store and returns an `anchor-receipt.v1`. Anchored time is trusted only when the receipt is from an independent anchor that the policy accepts. `LocalFileAnchorSink` (development only) writes `0600` files in a `0700` directory with atomic renames, refuses unsafe or forbidden directories, and is **never independent**: it detects accidental change, not a privileged rewrite. The production anchor (OD-07) is open.

### 3. Time fields are provisional (DEC-1D-120)

These envelope fields are designed and tested, **not final**: `event_time_utc`, `observed_time_utc`, `ingest_time_utc`, `monotonic_time_ns`, `clock_source`, `clock_sync_state`, `time_uncertainty_ms`, `time_uncertainty_reason`. They change, if needed, before the first merge of envelope 1.0, with the released snapshot repinned rather than versioned. As designed:

- `time_uncertainty_ms` is at least 1, or null with `time_uncertainty_reason`. **D1:** after a detected clock discontinuity, when no defensible bound exists, the uncertainty is null with a reason; it is never a guessed number.
- `time_uncertainty_reason`: `source_clock_unsynchronized`, `source_detected_clock_discontinuity`, `ingestion_detected_clock_discontinuity`, `external_reference_detected_clock_discontinuity`, `source_states_no_uncertainty`, `event_time_unknown`. **D2:** detection by the source, by ingestion and by an external reference are separate values. Ingestion does not always detect a host pause, so the absence of `ingestion_detected_clock_discontinuity` says nothing about whether one happened.
- **Who asserts the pair.** The value of the reason names its author: the three `source_` values and `event_time_unknown` are source-asserted; `ingestion_detected_clock_discontinuity` and `external_reference_detected_clock_discontinuity` are assigned by ingestion. Ingestion never narrows a bound and never invents one. When it holds evidence that the source's bound is unreliable, it may replace the bound with null and one of its own two reasons. Nothing is lost by that: the bound the source stated is still in the signed record, and so in `metadata`.
- **An unknown event time has no bound.** A null `event_time_utc` requires a null `time_uncertainty_ms`, and a known event time cannot carry the reason `event_time_unknown`. The schema enforces both.
- `clock_source` adds `synthetic_fixture` to the conventions list, so fixture times are never presented as observations.

Cross-source correlation (DC-EVD-001: a source that states no uncertainty, measured host-to-host offsets, overlapping intervals) is not decided here. The envelope keeps the facts a later model needs: per-record uncertainty or its reason, the clock source and `boot_id` with monotonic time.

### 4. What a gap means, and what a stream end means

**A stream that ended uncleanly has an unknown tail.** A missing event after such an end is not evidence that the operation did not happen, and the extent of any loss is unknown. More generally, verification keeps four loss categories distinct (DEC-1D-123) and never turns one into another:

| Category | How it shows | Report |
|---|---|---|
| Exact loss | A loss marker (`sensor.lifecycle`, `lifecycle_type` `loss_marker`, `from_sequence` and `to_sequence`) declares the missing range | `sequence_gap_declared`, warning |
| Lower-bound loss | A count-only marker or a drop counter says at least N events were lost, without a range | No range is declared, so a gap it may explain stays undeclared |
| Unknown loss | A sequence gap no marker covers | `sequence_gap_undeclared`, unverifiable |
| Possible unrecorded loss | No gap is visible: loss before sequencing (counted only), a crash window, or the tail of an unclean stream | No item can show it. No report asserts completeness |

A `pass` therefore means that the supplied records, manifests and checkpoints agree with one another and with the trusted keys. It never means that nothing is missing.

### 4A. Sensor health 1.4 and capability report 1.2 in evidence terms (proposal, provisional)

Session 1 added health 1.4 and capability report 1.2 on `feat/sensor-gate-prerequisites` at `9268dd0` (local, read here without changing that worktree). This section says where each new fact belongs in the 2A design. It changes no schema. Everything in it that touches time or health is provisional under DEC-1D-120.

**Health and capability reports are not stream records.** They are local reports of the collector: unsigned, outside the record chain, and not registered as an event type. The envelope's source-asserted fields may only repeat what a signed record or manifest says, so a health value is never copied into the envelope of some other record. Health facts reach evidence in two ways only: through lifecycle records in the stream, and through the signed stream-end statements proposed in section 5. Whether a health snapshot becomes an evidence record of its own (an event type such as `sensor.health`) is a decision for 2B and 2C.

| Sensor fact at `9268dd0` | Meaning | Place in the 2A design | Older record, absent, null or zero |
|---|---|---|---|
| `hooks[].attachment_result` (and `status`) | Historical: the result of the attempt to attach. A later detach never changes it | Not `coverage.hooks`. It is history, carried by the stream's own lifecycle records (`sensor_start` hooks, `hook_status_change`). `unsupported` belongs in `coverage.unsupported` | Health before 1.4 has only `status`, with the same historical meaning |
| `hooks[].current_state`, `monitoring_active` | Current: whether the hook observes now | `coverage.hooks` lists exactly the hooks with `monitoring_active` true at capture time, and only when a signed record states them. A hook that attached and has since detached is not listed | Before 1.4 the current state is not reported: `coverage.hooks` is null. Null is never read as "all hooks active", and `attached` in an old record is never read as "observing now" |
| `hooks[].detach_reason` | Why a detached hook was detached | Not an envelope field. It explains a change of coverage and belongs to the lifecycle record of that change | Null means not detached; absent means not reported |
| `delivery.drain_outcome` (`result`, `records_pending`, `batches_acknowledged`) | The outcome of the delivery drain, in the stopped record only | The source's own account of how its last run ended: section 5, `previous_stream_end.drain_result` and `records_pending`, and only if the next run can still read it. It is never evidence that the receiver holds everything: the receiver decides that from the sequences it has | Null in a record that is not the stopped record means "not yet", not "no drain". Absent (before 1.4) means not reported. `records_pending` `"0"` is an exact statement by the source; null or absent is unknown. `not_configured` says there was no transport, and says nothing about loss |
| `spool.previous_run_unclean` | True when the previous run left the spool's run marker open, or when the spool cannot establish that it was closed | Section 5, `previous_stream_end.shutdown`. In the loss categories of section 4 it is a **possible unrecorded loss**: no range, no count | False is "known closed, or there was no previous run", and is never a claim that nothing was lost. Absent (before 1.4, or no spool) is unknown |
| Extended degraded reason `spool_previous_run_unclean` | The same fact as a degraded reason | As above. It never changes `coverage.drop_count_since_last`: that counter is an exact count or null | A reader that does not know the name still treats the collector as degraded |
| Event `time_uncertainty_ns` (unchanged at `9268dd0`) | A bound on the error of the event's `observed_time_utc` | See the open point below | Absent (1.0 events) or null: the envelope's bound is null with `source_states_no_uncertainty`. `"0"` is not a defensible bound: null with the same reason and an entry in `errors`, never 1 ms |

Rules that follow, for 2B:

1. **Conversion.** A bound in nanoseconds becomes milliseconds rounded up, at least 1. It is never rounded down, so the envelope never states a tighter bound than the source did.
2. **A pause makes the bound unreliable.** After a host suspend, a VM pause or a stopped process, the sensor's mapping from monotonic time to UTC can be wrong by an unknown amount, and the sensor alone cannot always detect it (the clock and health proposal, section 3.1). When the source reports a discontinuity, the bound is null with `source_detected_clock_discontinuity`. When ingestion or an external reference detects one, ingestion sets null with its own reason. When nobody detects one, the envelope carries the source's bound, and no field says that no pause happened.
3. **No invented values.** Ingestion never fills `event_time_utc` from `ingest_time_utc`, never replaces a null time by a neighbouring record's time, never turns "unclean" into a number of lost events, and never marks a stream complete because no loss was reported.

**Open points for coordination with Session 1 (DC-SEN-049):**

- *Where the sensor's bound belongs.* The conventions define `time_uncertainty_ms` as the bound on `event_time_utc`. Sensor events state `observed_time_utc` and bound that. The golden envelopes leave `event_time_utc` null for sensor events, so today the sensor's bound stays in `metadata.time_uncertainty_ns` and the envelope says `event_time_unknown`. Option A keeps this, and a timeline reads the bound from the metadata. Option B defines, for events timestamped inside a kernel hook, that the hook's timestamp is the event time: `event_time_utc` equals the sensor's `observed_time_utc`, and `time_uncertainty_ms` is the converted bound. Option B says more, and needs Session 1 to confirm where each event's timestamp is taken. No change is made here.
- *A sensor event may have a null `observed_time_utc`; the envelope and the conventions require one.* For such an event ingestion could build a valid envelope only by inventing a time. Either the envelope field becomes nullable before 1.0 is merged, or the sensor contract guarantees a value. This needs a decision; ingestion must reject or hold such a record until then, not fill the field.
- *Current hook state in the stream.* Lifecycle 1.0 records carry the attach result only. If current state is to be signed evidence, a lifecycle record must carry it (for example on `hook_status_change` when a hook detaches).

### 5. C5: how a stream ended (design for review, DEC-1D-123; no wire change)

Heartbeats carry no degraded reasons, so the receiver does not learn of an unclean previous run (`spool.previous_run_unclean` in health 1.4). C5 asks for a receiver-side counterpart. Daniel supports the direction below for design review (2026-12-21). It is a proposal: no protocol, sensor schema or manifest change is made, and no contract is frozen.

The options, in evidence terms:

| Option | What carries the fact | Signed by the source | Contract change |
|---|---|---|---|
| E1 | A stream-end lifecycle event as the last record of an epoch | Yes, in the record chain | Lifecycle event minor version (sensor schema); no envelope change |
| E2 | The first manifest of the next epoch refers to the previous stream's termination evidence | Yes, in the manifest | `batch-manifest` 1.1, an optional member |
| E3 | A field in transport `HELLO` | No: transport, not evidence | Transport protocol 1.x |

**Direction:** E1 together with E2. E3 alone is not evidence and is not proposed.

#### 5.1 E1: the signed end-of-stream event

The last record a source sequences in an epoch says that it is the last. It is an ordinary record of the stream: sequenced, chained by `predecessor_hash`, covered by a signed batch manifest.

Proposed shape (sensor contract, owned by Session 1): lifecycle event 1.1 adds an optional member `stream_end` to the existing `sensor_stop` record, so that there is one stop record and not two.

| Proposed member | Type | Meaning |
|---|---|---|
| `stream_end.final` | `true` | The source sequences no record after this one in this epoch |
| `stream_end.end_reason` | `stop`, `required_hook_failed`, `sequence_exhausted`, `error` | Why the stream ended; the names follow health 1.4's `detach_reason` |
| `stream_end.records_unacknowledged` | decimal string or null | Records sequenced and not yet acknowledged by a receiver when this record was sequenced. Null when the source cannot know (no transport) |

The record keeps `loss` (cumulative loss per stage) and `uptime_ns`, which `sensor_stop` already carries. It does not carry the drain result: the drain ends after this record is sequenced, and this record is itself part of what is drained. A 1.0 `sensor_stop` without `stream_end` is not an end-of-stream statement, because 1.0 does not promise that nothing is sequenced after it.

What it establishes for a verifier holding the epoch's records: a record with `stream_end.final` at sequence `s`, verified in the chain and covered by a signed manifest, is a signed upper bound of the epoch. The epoch has exactly the sequences 1 to `s`. Any missing number below `s` is a verified gap. A record of the same epoch above `s` contradicts the source's own statement and fails.

#### 5.2 E2: the next epoch refers to the termination evidence

The first manifest of an epoch already names the previous epoch's last record (`previous_epoch`: `stream_epoch`, `last_sequence`, `last_record_hash`) or says why it cannot (`first_epoch_of_source`, `source_state_lost`). E2 adds what the source knows about how that stream ended.

Proposed shape (owned by 2A): `batch-manifest` 1.1 adds an optional member `previous_stream_end`, present only on the first manifest of an epoch.

| Proposed member | Type | Meaning |
|---|---|---|
| `previous_stream_end.end_record_hash` | digest or null | The content hash of the previous epoch's stream-end record: the termination evidence. Null when the source knows of none |
| `previous_stream_end.end_sequence` | decimal string or null | That record's sequence. Set together with the hash |
| `previous_stream_end.shutdown` | `clean`, `unclean`, `unknown` | `clean`: the previous run closed its spool run marker. `unclean`: the marker was found open. `unknown`: the source cannot establish either |
| `previous_stream_end.drain_result` | `drained`, `timeout`, `receiver_unavailable`, `not_configured` or null | The previous run's `delivery.drain_outcome.result`, when the new run can still read it. Null is unknown |
| `previous_stream_end.records_pending` | decimal string or null | The previous run's `drain_outcome.records_pending`. `"0"` is an exact statement; null is unknown |

Rules: when `end_record_hash` is set it equals `previous_epoch.last_record_hash`, and `end_sequence` equals `previous_epoch.last_sequence`, because the end record is the last record. `previous_stream_end` is null when `previous_epoch_reason` is `first_epoch_of_source`: there was no previous stream. A 1.0 manifest has no such member, which means "not reported", never clean and never unclean.

#### 5.3 What the receiver concludes

| Case | What the source signs | What the receiver holds | Conclusion |
|---|---|---|---|
| Clean shutdown | Epoch N ends with a stream-end record at `s`. Epoch N+1, if there is one, names it: `shutdown` `clean`, `drain_result` `drained`, `records_pending` `"0"` | Records 1 to `s` of epoch N | The epoch is closed and whole. Proposed item: verified `stream_end_verified`. The next epoch's statement is not needed for this: E1 alone closes the stream |
| Incomplete drain | A stream-end record at `s`, sequenced before the drain timed out or the receiver was unreachable. The next epoch names it, with `drain_result` `timeout` or `receiver_unavailable` and a `records_pending` count | Records up to `k`, below `s`, and not the end record, until the spool is replayed | Before the next epoch speaks: no statement, the tail is unknown. After it: `s` is a signed upper bound, so `k+1` to `s` is a verified missing range, reported as a gap until the delayed records arrive. `records_pending` is the source's claim; the range comes from the receiver's own sequences |
| Crash, no end event | Nothing at the end of epoch N. Epoch N+1 says `shutdown` `unclean`, `end_record_hash` null, and names the last record it can still find (`previous_epoch`), or `source_state_lost` | Records up to some `k` | Gaps at or below `previous_epoch.last_sequence` are verified missing ranges. Beyond it: a possible unrecorded loss of unknown extent. Proposed item: warning `stream_end_unclean`, with no range and no count. Events caught in the crash window and never sequenced cannot be shown by anything |
| No next epoch at all | Nothing | Records up to some `k`, the last one not a stream end | The stream may still be running, be partitioned, be draining, or have crashed. **A missing end event alone proves neither a loss nor a crash.** No item is raised for the tail; the report says that the stream is not known to have ended |
| Unknown history | Epoch N+1 says `source_state_lost`, with `shutdown` `unknown` and every other member null | Whatever arrived | `epoch_link_missing`, unverifiable, as today. The tail of every earlier epoch is unknown. This differs from `first_epoch_of_source`, where no earlier stream existed |
| Delayed records | Records of epoch N submitted after epoch N+1 began, for example on spool replay | They append | They are placed by epoch and sequence, verify in the chain, and close the gap they fill; signed history and earlier reports are not rewritten. A delayed record above a declared `end_sequence` fails (proposed `record_after_stream_end`). A delayed record above `previous_epoch.last_sequence` after an unclean or unknown shutdown is accepted: the source did not know its own last record |
| Legacy collector | Lifecycle 1.0, manifest 1.0, health 1.3 or older: neither member exists | Records as today | The end of every stream is not reported. The tail is unknown, exactly as before C5. A 1.0 `sensor_stop` as the last record is a supporting signal that the producer stopped, not a stream-end statement |

**An unclean-run warning and a verified missing range are different findings and are never converted into one another.**

| | Verified missing sequence range | Unclean-run warning |
|---|---|---|
| Comes from | Sequence arithmetic between two signed bounds: two records the receiver holds, or a record and a signed upper bound (a manifest's `last_sequence`, a stream-end record, the next epoch's `previous_epoch.last_sequence`) | The next epoch's signed `shutdown` `unclean`; locally, the sensor's `previous_run_unclean` |
| Says | These exact sequence numbers existed and are not here | Events may have happened in the tail that no record or counter covers |
| Range or count | An exact range | None. It is never given a number |
| Loss category (section 4) | Exact (declared by a loss marker) or unknown (not declared) | Possible unrecorded loss |
| Report | `sequence_gap_declared` (warning) or `sequence_gap_undeclared` (unverifiable); the verdict is `incomplete` either way | Proposed `stream_end_unclean`, a warning. It is raised even when every sequence is present, and the absence of gaps never clears it |

Proposed reason codes, appended when this is implemented and not before: `stream_end_verified`, `stream_end_unclean`, `stream_end_mismatch` (the next epoch names an end record that differs from the one supplied; failed), `record_after_stream_end` (failed). Whether `stream_end_unclean` should also make the verdict `incomplete`, as a gap does, is a decision for Daniel: the argument for is that the tail is unknown; the argument against is that every sensor that has ever crashed would then never produce a `pass` for that epoch.

#### 5.4 Ownership and what must be confirmed

| Item | Owner |
|---|---|
| Lifecycle event 1.1: `stream_end` on `sensor_stop`; the guarantee that it is the last record sequenced; persisting the drain outcome and the last record's sequence where the next run can read them | Session 1 (sensor contract) |
| `batch-manifest` 1.1: `previous_stream_end`; the verifier rules and reason codes above | 2A |
| Building and signing manifests in the collector, including this member | 2C |
| Reporting the conclusions of 5.3 at ingestion; handling delayed records | 2B |
| The verdict effect of `stream_end_unclean`; the freeze of both contracts | Daniel |

Questions for Session 1, asked through the handoff:

1. Is `sensor_stop` always the last record sequenced in an epoch, including when a required hook fails and when the sequence is exhausted? Can a loss marker be sequenced after it during the drain?
2. Is `delivery.drain_outcome` written where the next run can read it (the spool run marker), or only in the final health record? If only there, `drain_result` and `records_pending` are null in practice.
3. Can the spool tell "run marker found open" from "no marker, or not readable"? Health 1.4 folds both into `previous_run_unclean` true. If it cannot, `shutdown` has two values in practice, `clean` and `unknown`.
4. A spool loss found at the start of epoch N+1 concerns records of epoch N, and a loss marker's range refers to its own stream. This design does not let a marker declare a range in another epoch: such a loss stays an undeclared gap below the signed upper bound, or part of the unknown tail.

### 6. What a record can establish (FR-SEC-006)

A verified envelope establishes that its content is the content its source signed, at the position the source assigned, under a key the verifier trusts. It does not establish that the source observed truthfully or completely. A fully compromised host or kernel can falsify or suppress events, and signing cannot make a dishonest source truthful (threat model R-01, R-02). Coverage fields state limits, never a level of assurance, and no term suggests attestation.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| The source signs the whole envelope | The source cannot know `tenant_id`, `evidence_id` or ingest time; signing placeholders, or letting ingestion edit a signed object, confuses the two kinds of field |
| No per-record salt | Low-entropy events (a fixed command, a known path) would have guessable hashes, and exports would leak them |
| A closed event type list in the envelope schema | Every new sensor event type would need a new envelope major version (contrary to DEC-1C-27) |
| Treating an undeclared gap as failed | A gap may be honest loss the sensor could not mark; failing it hides the difference between tampering and loss. It is unverifiable, and an equivocation or a broken link fails |
| A global time order across sources | Misrepresents causality under skew (ADR-0007) |

## Consequences

### Positive

- Every field says who vouches for it, and the schema enforces the null-means-unknown and no-tenant-in-payload rules.
- Duplicates, equivocation, breaks, gaps, forks and omitted checkpoints have distinct, tested outcomes (`fixtures/evidence/chains/`).
- New sensor event types need no envelope change.

### Negative and risks

- The clock fields may still change; 2B must not freeze storage around them before DC-SEN-049 closes.
- Until E1 and E2 are implemented, a receiver cannot tell a cleanly ended stream from an unclean one; reports state the tail as unknown.
- Section 4A leaves two points open that block a correct envelope for some sensor records: where the sensor's time bound belongs, and a sensor event with a null `observed_time_utc`.
- The development anchor proves nothing against a privileged insider.

## Follow-ups

- Daniel: the C5 design (section 5) and the verdict effect of an unclean end; OD-07, the production anchor, with the evidence account, Object Lock and any timestamp authority, at the Phase 9B review.
- Session 1: the four questions of section 5.4 and the three open points of section 4A.
- Coordinator: conventions sections 5, 6 and 9 (`signed_batch_leaf_index`, decimal strings, lowercase evidence IDs, collector ID format, `synthetic_fixture` clock source); ADR-0007's chain and checkpoint rows; traceability rows.
- 2B: the ordering-consistency check for sensor events; ledger entries under the `envelope` and `ledger-entry` tags; existence proofs from anchored checkpoints.

## Implementation record (Phase 2A)

`source_record.hpp`, `chain.hpp`, `manifest.hpp`, `checkpoint.hpp`, `envelope.hpp` and the `anchor_local` target in `native/evidence-integrity`; schemas in `packages/contracts/schemas/evidence/` with 1.0 snapshots pinned in the contract drift check; golden envelopes, chain and policy scenarios in `packages/contracts/fixtures/evidence/`. Results: [docs/evidence/phase-2a/README.md](../evidence/phase-2a/README.md).

## Review record (2026-12-21)

| Section | Before | After |
|---|---|---|
| 1 | The ADR said a reader checks that source-asserted fields match the record. `check_envelope_against_record` did not compare `metadata`, so altered metadata passed | `metadata` is compared with the record's `event` in canonical form. Test `Envelope.MetadataMustEqualTheSignedEvent`, failing output in `docs/evidence/phase-2a/review/failing-before-fix.txt` |
| 3 | `time_uncertainty_ms` and `time_uncertainty_reason` were both labelled source-asserted, though two reasons are ingestion's. A null event time could carry a numeric bound | The descriptions say who asserts each value. The schema requires a null bound for a null event time. Envelope 1.0 was repinned, as section 3 allows before its first merge |
| 4A | Not present | Mapping of health 1.4 and capability report 1.2, with three open points |
| 5 | Three options and a recommendation | A design for review: both statements, their proposed members, the receiver's conclusions case by case, ownership and open questions |

No schema outside `packages/contracts/schemas/evidence/` was touched, and no golden vector changed.

## References

- W3C PROV-DM: https://www.w3.org/TR/prov-dm/
- NIST SP 800-86, Guide to Integrating Forensic Techniques into Incident Response: https://doi.org/10.6028/NIST.SP.800-86
