# ADR-0026: Evidence envelope v1, source records, chains, checkpoints and anchors

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented on `feat/2a-evidence-envelope`, local only: not pushed, not merged, not run in hosted CI. **The clock fields are provisional** (DEC-1D-120; section 3) |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A, except the clock fields, which are final only after the sensor clock contract changes of DC-SEN-049 are decided and implemented. The anchor mechanism for production is an owner decision (OD-07) |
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

### 5. C5: telling the receiver how a stream ended (evaluation only, DEC-1D-123)

Heartbeats carry no degraded reasons, so the receiver does not learn of an unclean previous run (`spool.previous_run_unclean` in health 1.4). C5 asks for a receiver-side counterpart. No protocol or sensor schema change is made in 2A. The options, in evidence terms:

| Option | What carries the fact | Signed by the source | Contract change |
|---|---|---|---|
| E1 | A `stream_end` lifecycle event as the last record of a cleanly closed epoch | Yes, in the record chain | Lifecycle event minor version (sensor schema) and a registry entry; no envelope change |
| E2 | The first manifest of the next epoch states how the previous epoch ended (`clean`, `unclean`, `unknown`) next to `previous_epoch` | Yes, in the manifest | `batch-manifest` 1.1, an optional field |
| E3 | A field in transport `HELLO` | No: transport, not evidence | Transport protocol 1.x |

**Recommendation:** E1 together with E2. E1 makes a clean end positive evidence; without it the tail is unknown, which is the honest default. E2 records the sensor's own knowledge of an unclean previous run in signed form, so 2B can report it instead of inferring it. E3 alone is not evidence. The envelope needs no new field for either. This is a coordinated contract decision for Daniel; it is recorded in the 2A handoff and changes no schema here.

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
- Until E1 or E2 is decided, a receiver cannot tell a cleanly ended stream from an unclean one; reports state the tail as unknown.
- The development anchor proves nothing against a privileged insider.

## Follow-ups

- Daniel: C5 option (section 5); OD-07, the production anchor.
- Coordinator: conventions sections 5, 6 and 9 (`signed_batch_leaf_index`, decimal strings, lowercase evidence IDs, collector ID format, `synthetic_fixture` clock source); ADR-0007's chain and checkpoint rows; traceability rows.
- 2B: the ordering-consistency check for sensor events; ledger entries under the `envelope` and `ledger-entry` tags; existence proofs from anchored checkpoints.

## Implementation record (Phase 2A)

`source_record.hpp`, `chain.hpp`, `manifest.hpp`, `checkpoint.hpp`, `envelope.hpp` and the `anchor_local` target in `native/evidence-integrity`; schemas in `packages/contracts/schemas/evidence/` with 1.0 snapshots pinned in the contract drift check; golden envelopes, chain and policy scenarios in `packages/contracts/fixtures/evidence/`. Results: [docs/evidence/phase-2a/README.md](../evidence/phase-2a/README.md).

## References

- W3C PROV-DM: https://www.w3.org/TR/prov-dm/
- NIST SP 800-86, Guide to Integrating Forensic Techniques into Incident Response: https://doi.org/10.6028/NIST.SP.800-86
