# ADR-0026: Evidence envelope v1, source records, chains, checkpoints and anchors

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented and merged into `main` on 2026-12-22 (PR #21, `cdbef49`), with hosted CI passed ([evidence record](../evidence/phase-2a/README.md), section 10). Phase 2A is [accepted for development only](../planning/current.md#accepted-for-development-only) since 2026-12-26; this record is still Proposed. **The clock fields are provisional** (DEC-1D-120; section 3). Amended the same day by the Phase 2A review: sections 1 and 3 corrected, section 4A added, section 5 expanded into a design for review (no wire change). Amended again the same day after the owner's decisions DEC-1D-134 and DEC-1D-135: an unknown observed time and a separate observation-time bound (section 3), stream ends and scoped verdicts (section 4B), C5 accepted as the design direction (section 5). Amended on 2026-12-23: values refused when a record is accepted (section 1A), no wire change; Phase 2A is accepted as a development baseline, not as final acceptance (DEC-1D-180). See the review record at the end |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A, except the clock fields, which are final only after the sensor clock contract changes of DC-SEN-049 are decided and implemented, and except sections 4A and 5, which are proposals for coordination with the sensor contract. The anchor mechanism for production is an owner decision (OD-07), reviewed in Phase 9B |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) sections 2 and 3; [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) (transport, which is not integrity); [API conventions](../api/conventions.md) sections 5, 6 and 9; [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md) section 10; the sensor clock and health proposal (`docs/planning/sensor-contract-clock-health-proposal.md`, in the coordinator's records, not yet published); register DC-SEN-049, DC-EVD-001, DC-SEN-047; SRS FR-EVD-002 to FR-EVD-007, FR-FOR-001 to FR-FOR-003 |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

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

### 1A. Values refused when a record is accepted (2026-12-23)

Schema 1.0 accepts some values that stand in for "unknown": `1970-01-01T00:00:00Z` as a time, an all-zero `boot_id`, the word `unknown` as a run ID or collector version. FR-EVD-007 says unknown is null and is never filled with a guess or a default. It also accepts a `raw_object_ref` without any statement that raw capture was authorized (FR-EVD-006). Both gaps were found after the merge of Phase 2A (register DC-EVD-014 and DC-EVD-015).

**Decision.** The library has a separate acceptance check, `check_envelope_values`. A receiver runs it before it stores an envelope (2B ingestion). It returns two items:

- `placeholders`: failed (`malformed`) when a field holds one of the values below. The first such field is named, its value never is.
- `raw_reference`: failed (`malformed`) when `raw_object_ref` is set and the caller has not stated that raw capture is authorized. The default is "not authorized".

| Kind of field | Refused, as the whole value only | Accepted, because it can be true |
|---|---|---|
| Times | The zero of a clock format: 1970-01-01, 1900-01-01, 1601-01-01 and 0001-01-01, each at exactly 00:00:00Z. The last second of the year 9999. A date that does not exist | Any other time, also an obviously wrong one: `1970-01-01T00:00:07Z` is what a machine without a set clock really observes |
| Identifiers, versions, names of resources | `unknown`, `none`, `null`, `nil`, `undefined`, `n/a` and `-`, in any case. A UUID of only 0 or only f. A TypeID whose suffix is only 0. Sixteen or more zeros and nothing else, with or without `sha256:` (Git uses 40 for "no commit") | A longer text that contains such a word (`unknown-worker-7`). `0`, and twelve zeros, which local cloud emulators use as an account number |
| Process and user IDs | 4294967295, which Linux reserves for "none" | 0 as user ID: it is root |
| `redaction_policy_version` | As identifiers | `none`: no redaction policy was applied is a statement of its own |
| Fields whose contract lists `unknown` or `none` | Not read by this check: `clock_source`, `clock_sync_state`, `actor.type`, `identity_resolution_method`, `ingest_authentication`, `provenance_confidence` | |
| `metadata` | Not read: it is the source's signed statement and has the schema of its event type | |

**Compatibility assessment.**

| Question | Answer |
|---|---|
| Does the published contract change? | No. `envelope.v1.schema.json` and its released snapshot 1.0 are byte-identical. No reason code is added or gets another meaning. The check name is new; the verification report allows any name |
| Does an earlier record become invalid? | No. Decoding, hashing, signature, chain and report code do not call the check, so a signed or stored record reads and verifies as before, also one that holds such a value (test `EnvelopeValues.ARecordSignedEarlierStaysReadable`). All golden envelopes of 2026-12-21 pass the check |
| Is there stored evidence that ingestion would now refuse? | No evidence store exists yet. Should records signed before this change ever be ingested, this check decides about them like about any other record. A refusal keeps its own record; it does not alter the source's copy |
| Does a present source produce such values? | ForgeSensor states null when it has no UTC time and turns cgroup 0 into null. No sensor fixture in the repository holds a refused value. Live output of other sources does not exist |
| Would a schema 1.1 be better? | A pattern that forbids these values would make documents invalid that are valid under 1.0. That is a breaking change (a new major version) and gains nothing here. A 2.0 can take the rules over |

**What the check does not do.** It cannot tell that a plausible value is invented. And it does not compare `actor`, `workload`, the correlation IDs, `resource_refs`, `payload_classification`, `coverage` or `errors` with the signed event. No library check does that today (register DC-EVD-016). 2B must derive these fields from the signed event only, and the 2C verifier should derive them again and compare.

### 2. Chains, manifests, checkpoints and anchors

- **Record chains**, per stream (`source_id`, `stream_epoch`): each record's `predecessor_hash` is the previous record's `content_hash`, null only for the first record of an epoch. The verifier reports, per sequence, a verified link, a break, a duplicate (identical copy, warning), an equivocation (two different records at one sequence, failed), more than one `boot_id` in a stream (failed), or a gap.
- **Batch manifests** (`batch-manifest.v1`), signed: the batch's sequence range, `record_count`, Merkle root, first predecessor and last record hash, and `prev_manifest_hash` linking the stream's manifests. The first manifest of an epoch names the previous epoch's end (`previous_epoch`) or says why it cannot (`first_epoch_of_source`, `source_state_lost`). When the manifests supplied for the earlier epoch end before the record that `previous_epoch` names, the numbers between are a gap in the earlier epoch (check `epoch_link`), because the tail is merely absent. When they reach beyond it, or name another hash at that sequence, the link is contradicted and fails (`epoch_link_mismatch`). Late and duplicate records append; signed history is never rewritten.
- **Checkpoints** (`checkpoint.v1`), signed by a vault key: a ledger's head hash at a position, linked by `prev_checkpoint_hash`. Two different checkpoints at one position, or a link that skips to another supplied checkpoint, are a fork (`checkpoint_inconsistent`, failed). A link to one not supplied is unverifiable, because it may simply be missing.
- **Anchors**: an `AnchorSink` interface stores a signed checkpoint outside the evidence store and returns an `anchor-receipt.v1`. Anchored time is trusted only when the receipt is from an independent anchor that the policy accepts. `LocalFileAnchorSink` (development only) writes `0600` files in a `0700` directory with atomic renames, refuses unsafe or forbidden directories, and is **never independent**: it detects accidental change, not a privileged rewrite. The production anchor (OD-07) is open.

### 3. Time fields are provisional (DEC-1D-120, DEC-1D-135)

These envelope fields are designed and tested, **not final**: `event_time_utc`, `observed_time_utc`, `ingest_time_utc`, `monotonic_time_ns`, `clock_source`, `clock_sync_state`, `time_uncertainty_ms`, `time_uncertainty_reason`, `observed_time_uncertainty_ms`, `observed_time_uncertainty_reason`. They change, if needed, before the first merge of envelope 1.0, with the released snapshot repinned rather than versioned. As designed:

- **Three timestamps, three authors.** `event_time_utc` is when the event happened according to the source. `observed_time_utc` is when the producer observed or recorded it by its own wall clock. `ingest_time_utc` is the server clock at acceptance. The first two are source-asserted and nullable; the third is ingestion's. None is ever copied into another.
- **An unknown observed time stays unknown** (owner decision, DEC-1D-135). `observed_time_utc` is null where the source cannot reliably establish UTC. The envelope then still states `clock_source` and `clock_sync_state` (the provenance of the clock that could not give a time), `monotonic_time_ns` with `boot_id` (the only time the source states), and the reason `observed_time_unknown`. Ingestion never fills the field from `ingest_time_utc`, from a neighbouring record, or by converting the monotonic value.
- **Each bound describes one timestamp.** `time_uncertainty_ms` and `time_uncertainty_reason` bound `event_time_utc` and nothing else. `observed_time_uncertainty_ms` and `observed_time_uncertainty_reason` bound `observed_time_utc` and nothing else. A bound for one is never copied to the other.
- **A bound is at least 1, or null with a reason.** **D1:** after a detected clock discontinuity, when no defensible bound exists, the bound is null with a reason; it is never a guessed number. A missing bound is never read as no uncertainty, and a source bound of zero is not a bound: it gives null, never 1 ms.
- **Reasons.** For both pairs: `source_clock_unsynchronized`, `source_detected_clock_discontinuity`, `ingestion_detected_clock_discontinuity`, `external_reference_detected_clock_discontinuity`, `source_states_no_uncertainty`; and `event_time_unknown` or `observed_time_unknown` for a null timestamp. **D2:** detection by the source, by ingestion and by an external reference are separate values. Ingestion does not always detect a host pause, so the absence of `ingestion_detected_clock_discontinuity` says nothing about whether one happened.
- **Who asserts a pair.** The value of the reason names its author: the three `source_` values and the two `_time_unknown` values are source-asserted; the `ingestion_` and `external_reference_` values are assigned by ingestion. Ingestion never narrows a bound and never invents one. When it holds evidence that the source's bound is unreliable, it may replace the bound with null and one of its own two reasons. Nothing is lost by that: the bound the source stated is still in the signed record, and so in `metadata`.
- **A null timestamp has no bound, and says why.** A null `event_time_utc` requires a null `time_uncertainty_ms` and the reason `event_time_unknown`; a known event time cannot carry that reason. The same holds for `observed_time_utc` with `observed_time_unknown`. The schema enforces all four rules.
- `clock_source` adds `synthetic_fixture` to the conventions list, so fixture times are never presented as observations.

**Sensor events.** A ForgeSensor event states `observed_time_utc` (nullable), `monotonic_ns` and, from process event 1.1, `time_uncertainty_ns`, a bound on `observed_time_utc`. The mapping, checked by `check_envelope_times` and recomputed in the TypeScript reference:

| Envelope field | From the signed event | When the event has none |
|---|---|---|
| `observed_time_utc` | `observed_time_utc` in the shortest canonical form | null, with `observed_time_uncertainty_reason` `observed_time_unknown` |
| `monotonic_time_ns` | `monotonic_ns` | null |
| `observed_time_uncertainty_ms` | `time_uncertainty_ns` in milliseconds, rounded up, at least 1 (`uncertainty_ms_from_ns`) | null with `source_states_no_uncertainty` when the bound is absent, null or `"0"`; null with `observed_time_unknown` when the observed time is null, even if the event states a bound |
| `event_time_utc` | Not stated by sensor events: null, with `time_uncertainty_ms` null and `event_time_unknown` | |

`check_envelope_times` fails an envelope of a `sensor.` event whose time fields state more than the event does: another observed time, a time where the event has none, a bound narrower or wider than the converted one, or a bound on a null timestamp. It accepts `event_time_utc` null or equal to the observed time, so that it does not prejudge the open point below. For other event types the layout of the event is not known to this library and no item is returned.

**Still open, for DC-SEN-049 and Session 1:**

- *Whether a hook timestamp is the event time.* Session 1 confirms that for kernel events `monotonic_ns` is taken in the hook and mapped to UTC in userspace, so `observed_time_utc` is the hook time; lifecycle records take both clocks in userspace at emission. For hook events ingestion could therefore set `event_time_utc` equal to `observed_time_utc`. This is not done: the golden envelopes leave it null. If it is decided, the event bound may then repeat the observed bound, and only then.
- *The sensor's bound is unknown today.* The production clock returns no bound, so `observed_time_uncertainty_ms` is null with `source_states_no_uncertainty` for real sensor events until DC-SEN-049 provides one, and a bound is unreliable after a pause (section 4A).
- *Field names.* `time_uncertainty_ms` keeps the name the conventions give it and means the event-time bound. Renaming it `event_time_uncertainty_ms` would be clearer and is a change to the conventions, which the coordinator owns.

Cross-source correlation (DC-EVD-001: a source that states no uncertainty, measured host-to-host offsets, overlapping intervals) is not decided here. The envelope keeps the facts a later model needs: per-record uncertainty or its reason for each timestamp, the clock source and `boot_id` with monotonic time.

### 4. What a gap means, and what a stream end means

**A stream that ended uncleanly has an unknown tail.** A missing event after such an end is not evidence that the operation did not happen, and the extent of any loss is unknown. More generally, verification keeps four loss categories distinct (DEC-1D-123) and never turns one into another:

| Category | How it shows | Report |
|---|---|---|
| Exact loss | A loss marker (`sensor.lifecycle`, `lifecycle_type` `loss_marker`, `from_sequence` and `to_sequence`) declares the missing range | `sequence_gap_declared`, warning |
| Lower-bound loss | A count-only marker or a drop counter says at least N events were lost, without a range | No range is declared, so a gap it may explain stays undeclared |
| Unknown loss | A sequence gap no marker covers | `sequence_gap_undeclared`, unverifiable |
| Possible unrecorded loss | No gap is visible: loss before sequencing (counted only), a crash window, or the tail of an unclean stream | No item can show it. No report asserts completeness |

A `pass` therefore means that the supplied records, manifests and checkpoints agree with one another and with the trusted keys. It never means that nothing is missing.

### 4B. Stream ends and scoped verdicts (implemented; owner decision DEC-1D-135)

Daniel decided on 2026-12-21: an unclean stream termination with an unknown tail gives `incomplete` for the affected verification scope; an incomplete epoch does not permanently invalidate later epochs that verify on their own; a known integrity failure is never downgraded to incomplete; incomplete evidence, detected tampering, invalid evidence and unverifiable evidence stay distinct.

**How the four stay distinct.** Statuses and reasons carry the distinction, not the verdict alone:

| Finding | Status | Example reasons | Verdict effect |
|---|---|---|---|
| Incomplete evidence: records known or possibly absent | warning or unverifiable | `sequence_gap_declared`, `sequence_gap_undeclared`, `stream_end_unclean` | `incomplete`, whatever the policy allows for other warnings |
| Unverifiable evidence: the inputs cannot establish the property | unverifiable | `key_untrusted` (by policy), `key_validity_unproven`, `epoch_link_missing`, `stream_end_unknown`, `checkpoint_inconsistent` for a link to a checkpoint not supplied | `incomplete` |
| Detected tampering or contradiction | failed | `chain_break`, `equivocation`, `signature_invalid`, `epoch_link_mismatch`, `stream_end_mismatch`, `record_after_stream_end` | `fail` |
| Invalid evidence: the object is not what its contract says | failed, or an error before any item | `malformed`, `algorithm_not_allowed`, `key_purpose_mismatch`; decoding errors such as `invalid_record` | `fail`, or the object is rejected |

No rule turns `fail` into `incomplete`: the verdict looks for a failed item first.

**The verifier's input is typed and independent of the wire.** `verify_stream_ends` takes, per stream, a statement of how the source says it ended: `clean`, `unclean`, `unknown` or `not_reported`, with an optional final record (sequence and content hash) that the source signed as the last of the epoch. No released contract carries such a statement yet (section 5), so under the 1.0 contracts every stream is `not_reported`. A caller derives the statement from signed evidence of the source once a contract version carries it; health reports and transport messages are not that (section 4A).

| Statement | What is held | Item (check `stream_end`, subject `stream:<source_id>/<epoch>`) | Verdict of the scope |
|---|---|---|---|
| Any state, with a final record at `s` | The named record, or a manifest ending on it, and nothing above it | verified `stream_end_verified` | Not lowered by this item. The final record bounds the stream, so the tail is known even if the run was later reported unclean |
| Any state, with a final record at `s` | Nothing at `s` | `sequence_gap_declared` or `sequence_gap_undeclared` for the numbers from the highest position held up to `s` | `incomplete` |
| Any state, with a final record at `s` | A record, or a manifest, above `s` | failed `record_after_stream_end` | `fail` |
| Any state, with a final record at `s` | Another record at `s`, or a manifest ending at `s` on another hash | failed `stream_end_mismatch` | `fail` |
| `unclean`, no final record | Anything | warning `stream_end_unclean`, with no range and no count | `incomplete` under every policy |
| `unknown`, no final record | Anything | unverifiable `stream_end_unknown` | `incomplete` |
| `clean`, no final record | Anything | warning `stream_end_not_reported` | `incomplete` unless the policy allows warnings |
| `not_reported` (legacy), or no statement at all | Anything | warning `stream_end_not_reported` | `incomplete` unless the policy allows warnings |

The last two rows are a choice made here and open to the owner: a stream with no end statement may still be running, and a 1.0 source cannot make one, so treating it like an unclean end would mean that no stream of a 1.0 source, and no stream that is still open, could ever pass. It is an ordinary warning instead: strict policies report `incomplete`, and a policy that allows warnings accepts the caveat, which stays visible in the report. A missing end statement alone proves neither a loss nor a crash.

**Scopes.** `verify_streams` runs the record chains, manifest chains, epoch links and stream ends together and returns one verdict per scope as well as the items:

| Scope | Items |
|---|---|
| `stream:<source_id>/<epoch>` | That stream's `record_chain`, `manifest_chain` and `stream_end` items; a failed `epoch_link` item of its own first manifest, because the false claim is that manifest's; and an `epoch_link` gap item of a later epoch that shows records of this epoch absent |
| `continuity:<source_id>/<epoch>` | The `epoch_link` item into that epoch |

An unverifiable or incomplete link stays in its continuity scope. An epoch that cannot be tied to its predecessor (lost state, a missing tail, an unclean earlier end) is therefore still assessed on its own evidence and can pass. The verdict of the whole report is decided over every item, so one failed item anywhere gives `fail` and one incomplete scope gives `incomplete` for the set. The report carries the scopes in an optional `scopes` member, present only for a scoped verification. An item can belong to two scopes, so scope counts are not a partition of the report's summary.

Golden scenarios: `fixtures/evidence/streams/` (eleven), recomputed in TypeScript with a hand-written verdict table.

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

**The three points raised for coordination, and where they stand** (Session 1's answers are from the sensor at `f6ac3ef`, 2026-12-21):

- *Where the sensor's bound belongs.* Decided by DEC-1D-135: the bounds are separate. The sensor's `time_uncertainty_ns` bounds `observed_time_utc` and goes to `observed_time_uncertainty_ms` (section 3). Whether a hook timestamp also counts as the event time stays open under DC-SEN-049.
- *A sensor event may have a null `observed_time_utc`.* Decided by DEC-1D-135 and implemented: the envelope field is nullable, with the reason `observed_time_unknown` (section 3; register DC-EVD-003). Until 2B ingests under this envelope, ingestion holds or rejects such a record and never fills the field.
- *Current hook state in the stream.* Still open. Today `hook_status_change` carries the hook name and its previous and new attachment status only, and is emitted at the next heartbeat after a change, not at the moment of change. Session 1 proposes to add the current state to lifecycle 1.1 together with `stream_end` (DC-EVD-002). Until then `coverage.hooks` is null for sensor records.

### 5. C5: how a stream ended (accepted design direction, DEC-1D-135; no wire change yet)

Heartbeats carry no degraded reasons, so the receiver does not learn of an unclean previous run (`spool.previous_run_unclean` in health 1.4). C5 asks for a receiver-side counterpart. Daniel accepted the direction below on 2026-12-21: a signed stream-end lifecycle event and a continuity declaration in the next epoch (DEC-1D-135 item 5; register DC-EVD-002). The verifier's rules are implemented over a typed input (section 4B). The wire-level change is coordinated separately with Session 1 and the receiver owner: no protocol, sensor schema or manifest change is made here, and no contract is frozen.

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

The reason codes are implemented (section 4B): `stream_end_verified`, `stream_end_mismatch`, `record_after_stream_end`, `stream_end_unclean`, `stream_end_unknown` and `stream_end_not_reported`. Daniel decided that an unclean end with an unknown tail gives `incomplete` for its scope. The concern that a sensor which once crashed would never pass again is met by the scopes: the crashed epoch stays `incomplete`, and each later epoch has its own verdict.

#### 5.3A From the wire statements to the verifier's input

How 2B derives the typed statement of section 4B from E1 and E2, once they exist. Until then every stream is `not_reported`.

| Case | E1 in epoch N | E2 in epoch N+1 | Statement for epoch N | Result |
|---|---|---|---|---|
| Clean | A record with `stream_end.final` at `s` | `shutdown` `clean`, naming that record | `clean`, final record `s` | `stream_end_verified` when `s` is held; a gap up to `s` when it is not (an incomplete drain) |
| Clean, end record not sequenced | None: a drain timeout or sequence exhaustion (Session 1: the stop record is then not sequenced), or an epoch change in the same process after a boot-ID change | `shutdown` `clean`, `end_record_hash` null | `clean`, no final record | `stream_end_not_reported`. If the source can state its exact last record in such a case, E2 should carry it as a final record; this is a point for the wire design |
| Unclean | None | `shutdown` `unclean`, `end_record_hash` null | `unclean`, no final record | `stream_end_unclean`: `incomplete` for epoch N under every policy. `previous_epoch.last_sequence` is the last record the source can still find: a lower bound, never an upper one |
| Unclean after the stop record | A record with `stream_end.final` at `s` | `shutdown` `unclean`, naming that record | `unclean`, final record `s` | The final record bounds the stream: verified, gap or failure as for a clean end. The detail says the run was reported unclean |
| Unknown | Anything | `source_state_lost`, or `shutdown` `unknown` | `unknown`, with the final record only if E1 is held and verified in the chain | `stream_end_unknown`, unless a held E1 bounds the stream |
| Legacy | Lifecycle 1.0 | Manifest 1.0 | `not_reported` | `stream_end_not_reported` |
| No next epoch | With E1: as clean. Without: nothing | None | From E1 alone when held; otherwise none | Without a statement: `stream_end_not_reported`, "it may still be running" |

A statement is taken only from records and manifests that verified: an E1 record counts when its chain link and its batch signature verified, an E2 member when the manifest's signature verified. Two different statements about one stream are a contradiction that 2B reports before calling the verifier.

#### 5.4 Ownership and what must be confirmed

| Item | Owner |
|---|---|
| Lifecycle event 1.1: `stream_end` on `sensor_stop`; the guarantee that it is the last record sequenced; persisting the drain outcome and the last record's sequence where the next run can read them | Session 1 (sensor contract) |
| `batch-manifest` 1.1: `previous_stream_end`; the verifier rules and reason codes above | 2A |
| Building and signing manifests in the collector, including this member | 2C |
| Reporting the conclusions of 5.3 at ingestion; handling delayed records | 2B |
| The verdict effect of `stream_end_unclean`; the freeze of both contracts | Daniel |

Session 1's answers (sensor at `f6ac3ef`, 2026-12-21) and what they change:

1. *Is `sensor_stop` always the last record sequenced?* In a normal stop, yes: the final heartbeat emits its `hook_status_change` and `loss_marker` records, then the stop record, and nothing is sequenced after it; the queue is drained and the sink sealed before it, so its loss counts cover every event before it. There is **no** stop record in four cases: a drain timeout, sequence exhaustion, a boot-ID change that opens a new epoch in the same process, and a crash. A required-hook failure at start fails the start closed. Delivery losses after the stop are not sequenced and appear only in health. Consequence: E1 cannot be assumed for every clean run, which is why section 5.3A has the row "clean, end record not sequenced".
2. *Can the next run read the drain outcome?* No. `delivery.drain_outcome` exists only in the final health record; the next run reads the spool's run marker. Consequence: `previous_stream_end.drain_result` and `records_pending` are null in practice unless the run marker is extended to carry them.
3. *Can the spool tell an open marker from an unreadable one?* Yes: its finding distinguishes none, closed, open, absent (a store from before the marker), interrupted, invalid and unreadable. Health 1.4 exposes only the boolean. Exposing the finding is an additive health change and can feed `shutdown`: closed gives `clean`, open or interrupted gives `unclean`, absent, invalid or unreadable gives `unknown`, none means there was no previous run.
4. *A loss found at the start of epoch N+1 concerns epoch N.* Accepted: the sensor has no reliable range for the previous epoch's lost tail, and the run marker gives only a rangeless unclean warning, which matches the rule that an unclean end is never given a range.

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
- Until E1 and E2 are implemented on the wire, a receiver cannot tell a cleanly ended stream from an unclean one: every stream is `not_reported`, which is `incomplete` under a strict policy and a visible caveat under one that allows warnings.
- The sensor states no time bound today, so real sensor envelopes carry a null observed bound with a reason until DC-SEN-049 provides one.
- The statement-to-verdict rules of section 4B were written before the wire format exists. If the wire design changes what a source can state, the rules follow; the typed input keeps that change out of the chain code.
- The development anchor proves nothing against a privileged insider.

## Follow-ups

- Daniel: whether a stream with no end statement should stay an ordinary warning (section 4B); OD-07, the production anchor, with the evidence account, Object Lock and any timestamp authority, at the Phase 9B review.
- Session 1 and the receiver owner: the wire level of C5 (lifecycle 1.1 `stream_end`, the current hook state, the spool's finding in health, `batch-manifest` 1.1 `previous_stream_end`); DC-SEN-049 for the sensor's time bound and the event-time question.
- Coordinator: conventions sections 5, 6 and 9 (`signed_batch_leaf_index`, decimal strings, lowercase evidence IDs, collector ID format, `synthetic_fixture` clock source); ADR-0007's chain and checkpoint rows; traceability rows.
- 2B: run `check_envelope_values` before an envelope is stored, and derive the correlation fields from the signed event only (section 1A);
- 2B: the ordering-consistency check for sensor events (register DC-EVD-017); ledger entries under the `envelope` and `ledger-entry` tags; existence proofs from anchored checkpoints.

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

### Second round, after the owner's decisions (DEC-1D-134, DEC-1D-135)

| Section | Before | After |
|---|---|---|
| 2 | When the last manifest of the linked epoch was not supplied, the epoch link failed with `epoch_link_mismatch`: absent data was reported as an integrity failure (finding R9) | A gap in the earlier epoch, check `epoch_link`. Test `ManifestChain.AMissingTailOfTheLinkedEpochIsAbsentDataNotAMismatch`; failing output in `docs/evidence/phase-2a/review/failing-before-fix-round-2.txt` |
| 3 | `observed_time_utc` was required. One bound pair, defined for the event time, with the sensor's bound left in `metadata`. A null event time accepted any reason | `observed_time_utc` is nullable. Two bound pairs, one per timestamp. A null timestamp requires its `_time_unknown` reason. `check_envelope_times` and `uncertainty_ms_from_ns` added |
| 4B | Not present. The verdict effect of an unclean end was an open question | Stream-end verification over a typed input, six reason codes, scoped verdicts, the optional `scopes` member of the report |
| 4A, 5 | Three open points and four questions | Answered by Session 1 and by DEC-1D-135; C5 accepted as the design direction; section 5.3A maps the wire statements to the verifier's input |

This round changed golden vectors, for stated contract reasons and not to obtain a pass: every golden envelope gained the two observed-bound members and nothing else; `streams/`, `checkpoints/`, `report/order.json`, two valid envelope cases and seven invalid variants were added. The eleven chain scenarios and thirteen policy scenarios are byte-identical to the first round. Envelope 1.0 and verification report 1.0 were repinned before their first merge.

## References

- W3C PROV-DM: https://www.w3.org/TR/prov-dm/
- NIST SP 800-86, Guide to Integrating Forensic Techniques into Incident Response: https://doi.org/10.6028/NIST.SP.800-86
