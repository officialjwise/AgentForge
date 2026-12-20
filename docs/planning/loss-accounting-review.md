# Authoritative loss accounting: review of the existing contracts

| Field | Value |
|---|---|
| Status | Review and recommendations, 2026-12-18. Section 10 (recommended decisions and classification) added after live run 6. Section 11: Daniel approved the four decisions with clarifications (DEC-1D-55); the documentation corrections of D-1 to D-3 are applied. Section 12: a correction of three statements of this review about which stages produce loss markers. No protocol, schema or code is changed |
| Requested by | Daniel, 2026-12-18 (DEC-1D-47), after live run 5 |
| Tracked as | DC-SEN-040 in the [deferred capabilities register](deferred-capabilities.md) |
| Reviewed at | `a5898c1`, the tested head of the Phase 1D live runs |
| Proposed owners | Phase 2A (evidence contract), 2B (ingestion), 2C (verifier and timeline); then 3, 8B, 9C-4 and 11 |

## 1. Why this review

In live run 5 the in-stream `loss_marker` records sum to 2, while the spool lost 5 records ([evidence README](../evidence/phase-1d/README.md) section 14.6). Two things cause the difference:

- each such record reports only the growth since the previous heartbeat;
- the records announcing the earlier growth were themselves dropped while the spool was full.

The exact total is in two other places: the transport loss markers, which cover sequences 32 to 36, and the cumulative `loss` of the heartbeats and of `sensor_stop`, which report 5.

Daniel's instruction: the future backend and AI agents must not derive authoritative total loss by summing surviving in-stream loss notices. This review checks whether the existing contracts already say which source is authoritative. They do not, so the review records the gaps and proposes rules for the evidence contract and ingestion phases, without an unapproved protocol change.

## 2. Where loss appears today

Every source below is per stream. A stream is identified by `collector_id`, `boot_id` and `stream_epoch` in the records, plus the transport's stream nonce.

| Source | Produced by (at `a5898c1`) | What it states | Unit | Can it be lost itself? |
|---|---|---|---|---|
| Transport loss markers in a BATCH | *(Corrected 2026-12-18, section 12.)* The spool sink: stage `pipeline`, reason `pipeline_loss`, for numbers it never received (queue drops, numbers cleared at shutdown, its own refusals), and stage `spool` for an event too large or a failed spool write. The spool: stage `spool`, reason `spool_budget`, an opening marker and a closing marker per episode, replayed from the loss ledger after a restart. The protocol also defines stage `staging`; nothing produces it | An exact range of stream sequence numbers | Stream sequence numbers: any sequenced record, lifecycle records included | Yes. A crash before the ledger write leaves a gap ([spool FORMAT.md](../../native/forge-sensor/spool/FORMAT.md), "the open episode"). Ledger overflow is counted in `loss_ledger_overflow` and is visible only as a gap. A ledger replay can repeat a marker, and the receiver recognizes the repeat by its range |
| Sequence gaps at the receiver | *(Corrected 2026-12-18, section 12.)* Losses after sequencing that no marker covers: the crash window, ledger overflow, lost batches | Missing sequence numbers, which mean possible omission | Stream sequence numbers | Not applicable. A gap is an absence. Loss after the last stored record leaves no gap at all |
| Cumulative `loss` in `heartbeat` and `sensor_stop` | The pipeline (`loss_by_stage`, [health.cpp](../../native/forge-sensor/src/health.cpp)); spool and transport from the delivery layer | Per stage, every loss the sensor detected since it started this stream | Mixed: see section 4, item 3 | Yes. These are sequenced records and can be dropped with the rest (run 5 lost heartbeats) |
| In-stream `loss_marker` lifecycle records | `emit_changes` ([pipeline.cpp](../../native/forge-sensor/src/pipeline.cpp)), written before a heartbeat when a stage's cumulative loss grew | A count: the growth since the previous heartbeat. A range is allowed by the contract but never filled at `a5898c1` | As the stage's counter | Yes. In run 5 they sum to 2 of 5 |
| Health lines (health 1.3 `loss`) | The loader, into a local file | The same cumulative counters as the heartbeat | As above | Not delivered: a local diagnostic, not evidence |
| The loader's stop summary | The loader, locally | Counters, reconciliation identities and the delivery account | Per counter | Not delivered |

## 3. What the contracts establish

- **Cumulative counters.** The [lifecycle contract](../../packages/contracts/schemas/sensor/lifecycle-event.v1.schema.json) (`$defs.loss_by_stage`, shared with health 1.3) defines them:
  - "cumulative loss per stage since the sensor started this stream", with the formula for each stage;
  - `null` when the stage does not exist;
  - filtered and policy-dropped events are not loss;
  - "a zero is a count of the losses the sensor detected, not proof that nothing was lost".

  The health contract adds that counters "only grow" within a run.
- **Loss markers.** `loss_marker` is "a detected loss at one stage, as a sequence range when the lost sequence numbers are known … and otherwise as a count". The contract does not say that the count is an increment.
- **Detected loss is not all loss.** The contract's top-level description: "A loss marker and the cumulative loss report the losses the sensor detected; they cannot prove that nothing else was lost."
- **Two mechanisms.** The [transport contract](../../packages/contracts/transport/sensor-transport-v1.md) section 6 says batch loss markers describe ranges, and that the lifecycle `loss_marker` and the heartbeat counters "are a separate mechanism".
  - It does not say how the two combine.
  - Section 8 deduplicates by range.
- **Trailing kernel loss.** [ADR-0023](../adr/ADR-0023-sensor-transport-protocol-and-spool.md) decision 10 carries the cumulative counters in every heartbeat, "so trailing kernel loss is visible in the stream without the final summary". Its context section states that kernel loss "can be trailing (no gap)".
- **Phase 2 plans.**
  - [02a](../../prompts/02a-evidence-envelope-integrity.md) item 9: the chain verifier distinguishes `sequence_gap_declared` (a gap covered by a source loss marker) from `sequence_gap_undeclared`.
  - [02b](../../prompts/02b-ingestion-vault-custody.md) items 8 and 9: `gap_detected` (declared by a loss marker or not), `gap_filled`, `heartbeat_missing` and `heartbeat_resumed`.
  - [02c](../../prompts/02c-provenance-timeline-verifier.md) item 7: the annotations `gap`, `heartbeat_missing` and `loss_declared` with stage and counts.
  - 02c also gives "real spool-full loss at the source" the result `incomplete`, `sequence_gap_declared`.
- **Requirements.**
  - [FR-FOR-008](../srs/SRS-AF-001.md): gaps, heartbeat absence and missing anchors are reported as possible omission, not proof of completeness.
  - FR-INV-004: reports carry coverage gaps.
  - FR-MEX-016: record completeness with loss accounting, as a dimension of its own.
  - FR-MEX-018: per-run loss accounting, and nothing sampled silently.

## 4. What they do not establish

Each item below is one of the ten points in Daniel's instruction.

| # | Point | What exists | Gap |
|---|---|---|---|
| 1 | Exact loss-marker sequence ranges | Transport markers carry exact ranges, deduplicated by range. They are the only exact description of which sequenced records were lost | No rule makes them the authority for sequenced losses or relates them to the counters. *(Corrected 2026-12-18, section 12:)* the spool sink marks queue and sink losses with stage `pipeline`, and the spool marks its own with stage `spool`; only losses no marker covers (crash window, ledger overflow, lost batches) appear as unmarked gaps |
| 2 | Cumulative health loss counters | Defined per stage and carried in every heartbeat | No rule says they are authoritative over notices. Units differ by stage: kernel and staging count kernel records, spool counts sequenced records. The `pipeline` stage adds losses before sequencing (parser, normalizer, sequence exhaustion) to losses after it (queue, sink), so it cannot be compared with gaps |
| 3 | Terminal `sensor_stop` totals | Cumulative values at stop | No rule says the stop record is the final total, or how it relates to a receiver's own count |
| 4 | Incremental in-stream loss notices | A count | The contract says neither that the count is an increment, nor that the notice can itself be lost, nor that notices must not be summed |
| 5 | Missing or incomplete terminal records | Nothing | Without `sensor_stop`, the last surviving cumulative values are only a lower bound. Loss after them is unknown, and trailing loss leaves no gap. No rule states this |
| 6 | Counter resets and stream identity boundaries | Counters are per stream and only grow | No rule says a decrease within a stream is a contradiction, or forbids combining counters across streams. At `a5898c1`, `emit_changes` skips a decrease silently (`if (now <= before) continue;`) |
| 7 | Prevention of double counting | Section 6 of the transport contract calls the mechanisms separate | One spool loss appears up to three times: in a marker's range, in the cumulative spool counter, and possibly in a notice. No rule says it is counted once |
| 8 | Contradictory evidence | Nothing | Examples: marked ranges larger than the cumulative counter; a stop total below an earlier heartbeat; an unmarked gap while every counter is zero. Nothing defines what is recorded in such cases |
| 9 | Unresolved or unknown totals | `null` means a stage does not exist, and a zero is not proof | There is no way to say "lower bound", "unknown" or "contradictory" for a total |
| 10 | Dashboard, API and forensic-report interpretation | FR-FOR-008, FR-INV-004 and FR-MEX-016/018 require loss and gaps to be shown | No requirement says which figure is shown as "loss", with what status or basis, or what an AI agent may compute |

## 5. Discrepancies found (recorded, not changed)

Daniel's instruction excludes an unapproved protocol change, and DEC-1D-43 excludes contract changes made only because representations differ. These are therefore recorded for reconciliation once approved, and nothing is edited.

- **D-1. The transport contract on losses before sequencing.** Section 1 says losses "before or inside the collector (kernel ring, staging, in-process queue, spool budget) show as sequence numbers that are covered by a batch but carry no event".
  - At `a5898c1`, kernel ring, staging, parser and normalizer losses happen before the pipeline assigns sequence numbers (`process_batch`). They consume none, and they appear only as counts.
  - The ADR-0023 context agrees with the code ("can be trailing (no gap)").
  - Queue drops and spool drops do consume sequence numbers.
- **D-2. ADR-0023 decision 9 on the spool marker.** It says a `loss_marker` lifecycle event with a sequence range is persisted in place of a dropped batch.
  - The implementation persists a spool loss-marker record, which the sender transmits as a transport loss marker in a BATCH (spool FORMAT.md).
  - The in-stream `loss_marker` lifecycle record is a separate count-only notice of the pipeline.
  - Run 5 shows both: two transport markers covering 32 to 36, and one notice with count 2.
- **D-3. The `pipeline` stage mixes two classes.** It adds losses before sequencing to losses after it (item 2 above). This is as documented, but it means the stage's count cannot be reconciled with sequence gaps.
- **D-4. A decrease is invisible.** `emit_changes` skips a cumulative value lower than the previous one without a record. Within a stream that would be a defect. Nothing in the stream would show it, although a later heartbeat would carry the lower value.

## 6. Recommendations (for approval; none is in force)

- **R-1. Notices are never summed.** In-stream `loss_marker` records announce that loss grew and when. They are timeline annotations, never addends of a total. This holds for the backend, the API, reports and AI agents.
- **R-2. Per stream and per stage, a loss account.** Ingestion derives it from three parts:
  1. **Marked.** The union of the exact transport-marker ranges, each sequence number counted once, replays and duplicates included.
  2. **Undeclared.** Sequence numbers missing at the receiver and not covered by a marker. These are possible omission.
  3. **Declared cumulative.** The last surviving cumulative value of each stage, with the record it comes from (`sensor_stop` if present, otherwise the latest heartbeat) and that record's sequence number.
- **R-3. Every total carries a status.**
  - `exact`: from `sensor_stop` of a stream whose sequence space is complete up to it, with consistent cross-checks.
  - `lower_bound`: no `sensor_stop`, or loss possible after the last surviving cumulative record.
  - `unknown`: the stage exists and no cumulative value survived.
  - `not_applicable`: the stage is `null`.
  - `contradictory`: the cross-checks disagree. Every value is kept.

  Wording follows the status. For example, "detected loss of at least 5 (lower bound, as of heartbeat 42)". A zero is "no loss detected", never "no loss".
- **R-4. Units stay labelled.** Losses before sequencing are reported in source records, and losses after sequencing in stream sequence numbers. They are not added into one "events lost" figure without labels.
  - For a sequenced stage, the cross-check is marked plus undeclared against the cumulative counter.
  - The `pipeline` stage cannot be cross-checked as it stands (D-3).
- **R-5. Each lost sequence number is counted once.** It is marked if a range covers it, undeclared otherwise. Cumulative counters are a cross-check, not an addend.
- **R-6. Stream boundaries.** Counters are compared only within one stream identity.
  - A decrease within a stream is a `counter_regression` contradiction.
  - A new epoch, boot or nonce starts a new account.
  - Accounts of different streams are shown side by side, and summed only with each stream labelled.
- **R-7. Missing terminal record.** Without `sensor_stop`, totals are lower bounds as of the last surviving heartbeat, and later loss is unknown. The stream end is reported as "ended without a stop record", together with `heartbeat_missing`.
- **R-8. Contradictions are flagged, never resolved silently.** Examples:
  - marked larger than cumulative;
  - cumulative larger than marked plus undeclared, which means unrecorded loss;
  - a stop total below an earlier heartbeat;
  - a gap while every counter is zero.

  The engine records a contradiction annotation that names all the evidence. The verification result cannot be `pass`.
- **R-9. One deterministic derivation.** The account is computed by the deterministic engine (2B/2C) and served with the IDs of the evidence it rests on.
  - Dashboards, the API, reports and the forensic agent read this derived account and cite it.
  - An agent does not compute loss totals itself from notices or counters.
  - Adversarial fixtures test this, including one where summing notices gives the wrong answer.

## 7. Proposed placement

| Phase | What would be added (subject to approval) |
|---|---|
| 1D | Nothing. No protocol, contract or code change. The Phase 1D lab checks already compare marked ranges and cumulative counters, and never sum notices (`delivery-check.jq`) |
| 2A | The derived loss-account record and its status values in the evidence contract. Reconcile the wording of D-1 and D-2 in the transport contract and ADR-0023 (documentation, with approval) |
| 2B | Compute the account at ingestion: marked ranges, undeclared gaps (already planned as `gap_detected`), the last cumulative value per stage, `counter_regression`, the terminal status |
| 2C | `loss_declared` takes its counts from the account, not from notices. The verifier reports `incomplete` with the status, and contradictions as in R-8. Fixtures for every case in section 8 |
| 3 | The evidence API serves the account with status and basis |
| 8B | Case reports (FR-INV-004) carry it per stream, with the evidence IDs |
| 9C-4 | Record completeness (FR-MEX-016) and per-run loss (FR-MEX-018) use it |
| 11 | Display rules for dashboards and the console: status and wording as in R-3 |
| Later, only if approved | A contract minor so that the `loss_marker` notice also carries the cumulative value, and a split of the `pipeline` stage into before and after sequencing. Both are production protocol changes, proposed here only |

## 8. Draft requirement (not added to the SRS)

> The system shall derive, for each stream identity and loss stage, a loss account from exact loss-marker ranges, undeclared sequence gaps and the last surviving cumulative loss counters. It shall classify each total as exact, lower bound, unknown, not applicable or contradictory. It shall count each lost sequence number once and never derive a total by summing incremental in-stream loss notices. It shall compare counters only within one stream identity, and flag counter regressions and contradictions without resolving them silently. It shall present loss to dashboards, APIs, reports and AI agents with its status, its basis and the identifiers of the supporting evidence.

Proposed acceptance fixtures:

- a run 5-like stream, where notices sum to 2 and the loss is 5;
- a stream without `sensor_stop`;
- a counter regression within a stream;
- a marker repeated by a ledger replay;
- a stop total contradicting a heartbeat;
- two epochs of one collector;
- trailing kernel loss with no gap;
- an unmarked gap with zero counters.

## 9. Questions for Daniel

1. Does a loss contradiction make verification `fail`, or `incomplete` with a contradiction annotation? Tampering and a defect cannot always be told apart.
2. Should the requirement in section 8 enter the SRS now, for 2B and 2C, or at the start of Phase 2A?
3. When should the wording of D-1 and D-2 be reconciled? This is documentation only, with no protocol change. Before the Phase 1D merge, or in 2A?
4. Should the two protocol proposals in section 7 be evaluated, and in which phase?

## 10. Recommended decisions and classification (2026-12-18, after live run 6)

Daniel agreed in principle to authoritative loss-accounting semantics and explicit measurement confidence classifications (DEC-1D-52). He asked for a recommended decision on each question in section 9, for the discrepancies with their consequences, and for the recommendations sorted by where they belong. Nothing here is approved. No contract, schema or protocol is changed.

### 10.1 The four questions, with a recommendation

| # | Question (section 9) | Recommended decision | Why |
|---|---|---|---|
| 1 | Does a loss contradiction make verification `fail`, or `incomplete` with a contradiction annotation? | **`incomplete`, with a `loss_contradiction` annotation that lists the evidence and requires human review; never `pass`.** `fail` stays reserved for integrity failures: signature, hash chain or manifest | Loss data alone cannot tell a sensor defect from tampering. The integrity layer of 2A is the authority on alteration. Folding the two together would make defects look like attacks and hide the real integrity status |
| 2 | Should the section 8 requirement enter the SRS now, for 2B and 2C, or at the start of Phase 2A? | **At the start of Phase 2A, in the 2A requirements update, with Daniel's approval.** It stays tracked as DC-SEN-040 until then | 2A defines the canonical evidence contract that the account belongs to. Adding it now would change the SRS during a phase that does not implement it |
| 3 | When should the wording of D-1 and D-2 be reconciled: before the Phase 1D merge, or in 2A? | **Before the Phase 1D merge, as documentation only:** a correction to the transport contract's wording and an addendum to ADR-0023, both approved by Daniel. No schema, protocol or code change | The merge would otherwise put normative text on `main` that contradicts the code being merged. 2B builds the real receiver against that text |
| 4 | Should the two protocol proposals be evaluated, and in which phase? | **Evaluate both in the Phase 2A architecture review, as additive and backward-compatible minors, through an ADR.** Implement them only if approved, in a sensor slice after the Phase 1D merge | Both change what the sensor emits, so they belong with the canonical evidence design. Neither is needed for Phase 1D |

The two protocol proposals in question 4 are:

1. An optional cumulative value on the `loss_marker` notice.
2. Separate counts for losses before and after sequencing, alongside the existing `pipeline` total.

### 10.2 The four discrepancies

| ID | Where the text and the behaviour differ | Affected records | Downstream consequence if left |
|---|---|---|---|
| D-1 | The transport contract says losses at the kernel ring and staging show as sequence numbers covered by a batch. At `a5898c1`, losses before sequencing (kernel ring, staging, parser, normalizer, sequence exhaustion) take no sequence number and appear only as counts | [Transport contract v1](../../packages/contracts/transport/sensor-transport-v1.md) section 1. ADR-0023's context is correct | A 2B receiver or an investigator following section 1 would treat a contiguous stream as free of kernel and staging loss. That is false completeness. A reconciliation of counters against gaps would also report contradictions that are not real |
| D-2 | ADR-0023 decision 9 says a `loss_marker` lifecycle event with a range replaces a dropped batch. The implementation stores a spool loss-marker record, sent as a transport loss marker with an exact range. The lifecycle `loss_marker` is a separate notice that carries only a count | [ADR-0023](../adr/ADR-0023-sensor-transport-protocol-and-spool.md) decision 9; the spool format (FORMAT.md) is correct | Consumers would look for ranges in lifecycle records that never carry them, or read notices as authoritative. That leads to double counting, or to undercounting as in run 5 |
| D-3 | The `pipeline` stage adds losses before sequencing (parser, normalizer, sequence exhaustion) to losses after it (queue, sink). This is documented, but nothing says it cannot be compared with sequence gaps | `$defs.loss_by_stage` in the [lifecycle](../../packages/contracts/schemas/sensor/lifecycle-event.v1.schema.json) and health schemas; `loss_by_stage` in `health.cpp` | The counts mix units. Subtracting gaps from `pipeline` gives meaningless "unexplained" losses, and the stage cannot be cross-checked |
| D-4 | The health contract says counters only grow within a run, but `emit_changes` silently skips a cumulative value lower than the previous one | Health schema (description); `pipeline.cpp` `emit_changes` | A regression, which would be a defect, produces no notice. Only a later heartbeat shows the lower value. A consumer reading notices misses it |

### 10.3 Recommendations by destination

**Documentation corrections required before the Phase 1D merge.** Each needs Daniel's approval. None changes a schema, the protocol or code.

- D-1: correct the transport contract's section 1 so it distinguishes the two classes of loss:
  - losses before sequencing take no sequence number and appear only in cumulative counters and count notices;
  - losses after sequencing (queue, sink, spool) appear as exactly marked ranges, and only losses no marker covers (crash window, ledger overflow, lost batches) as gaps (corrected 2026-12-18, section 12).
- D-2: an addendum to ADR-0023 decision 9 that describes the spool loss-marker record and the transport loss marker, and names the lifecycle `loss_marker` as a separate count-only notice. ADR-0023 is Proposed, with several of its decisions approved. The correction is a dated addendum, as in ADR-0007, so the original text stays visible.
- D-3 and the notice semantics: an interpretation note in the transport contract's section 6 and in the same addendum. It says three things:
  - `pipeline` mixes both classes and is not comparable with gaps;
  - a `loss_marker` count is the growth since the previous heartbeat and can itself be lost;
  - notices are never summed.

  The schema descriptions stay unchanged until 2A.

**Evidence contract changes requiring architecture review** (an ADR, additive minor versions, owner approval; not in Phase 1D):

- the optional cumulative value on the `loss_marker` notice (question 4);
- separate counts before and after sequencing, alongside the `pipeline` total (question 4);
- D-4: make a counter regression visible in the stream instead of skipping it. This changes sensor behaviour;
- *(Withdrawn 2026-12-18, section 12: queue drops already receive exact stage-`pipeline` markers at `a5898c1`.)*

**Phase 2A canonical evidence requirements:**

- The accounting key is the stream identity: `collector_id`, `boot_id`, `stream_epoch` and the stream nonce.
- A derived, versioned loss-account record per stream and stage. It holds:
  - the value and the unit: source records, or sequence numbers;
  - the status: `exact`, `lower_bound`, `unknown`, `not_applicable` or `contradictory`;
  - the basis: the record IDs it rests on;
  - the marked ranges and the undeclared gaps.

  It references the hashes of the source records, as derived records must.
- An observation-completeness classification kept apart from loss:
  - declared coverage;
  - counted visibility gaps, for example `exit_without_enter` or unattributed transitions;
  - categories never observed;
  - unknown.
- In the canonical model, in-stream notices are typed as annotations (timing), never as addends.
- The requirement text of section 8 enters the SRS at this point (question 2).

**Phase 2B ingestion and reconciliation requirements:**

- Compute the account at ingestion:
  - marked ranges, with each range deduplicated across ledger replays;
  - undeclared gaps (`gap_detected`, declared or not), updated by `gap_filled`;
  - the last cumulative value per stage, with the record it comes from;
  - the terminal status: `sensor_stop` present or absent, together with `heartbeat_missing`.
- Cross-check the sequenced stages (spool: marked plus undeclared against cumulative). Label the stages before sequencing as count-only.
- Detect `counter_regression` and the contradictions of R-8, and record them as ingestion observations, never resolving them silently.
- Keep separate accounts for separate streams: epochs, restarts, collectors.
- Recompute idempotently when late batches arrive.

**Phase 2C investigation and reporting requirements:**

- **The verifier.** It gives `pass` only for an account that is exact and consistent with intact integrity. Declared loss, a lower bound or an unknown total gives `incomplete`. A contradiction gives `incomplete` with `loss_contradiction` (question 1). `fail` is reserved for integrity failures.
- **The timeline.**
  - `loss_declared` takes its counts from the account.
  - Notices appear only as timing annotations.
  - A possible-omission window spans the heartbeats between which a cumulative counter rose.
  - Counted visibility gaps are annotations of their own, distinct from loss.
- **Reports, the API and the UI** (carried on in 3, 8B, 9C-4 and 11). They state the status, value and basis, and use this wording: "no loss detected", "at least N", "unknown", "contradictory". Never "no loss" or "complete".
- **The forensic agent.** It reads the derived account and cites it. It never computes totals.
- **Fixtures** for each case in section 8, plus a contiguous stream with non-zero kernel loss.

### 10.4 A contiguous stream when kernel loss or incomplete observation remains possible

A stream numbered 1 to n with no gap and no marker shows one thing: every record that received a sequence number reached the receiver. With 2A integrity in place, it also shows that those records were not altered.

It shows nothing about records that never received a sequence number. That includes:

- losses before sequencing;
- activity outside the hooks' coverage or before attachment (for example run 6's `exit_without_enter`);
- attributable activity that the kernel programs could not attribute;
- anything a compromised host suppressed.

A downstream consumer should therefore report four things separately, never as one "complete":

1. **Delivery.** Contiguous, with `sensor_stop` present: "complete delivery of the sequenced records". Without `sensor_stop`: "delivered up to sequence n; the stream ended without a stop record".
2. **Detected source loss.** From the last surviving cumulative counters.
   - Zero: "no loss detected at any stage". The status is exact if it comes from `sensor_stop`, a lower bound otherwise.
   - Non-zero, for example kernel 12: "12 kernel records lost before sequencing; their content and position are unknown". The heartbeats between which the counter rose bound the window in which they were lost. That window is a possible-omission window on the timeline.
3. **Observation coverage.** The declared hooks, the counted visibility gaps and the never-observed categories. Each is stated, and none is converted into loss.
4. **Residual uncertainty.** Detected loss counts what the sensor detected. A zero does not prove that nothing was missed, and a compromised kernel can suppress events.

Two consequences follow:

- An investigator or an agent cannot conclude from a contiguous stream that an action did not happen during a possible-omission window, or outside the declared coverage. At most it can say that the action was not observed.
- The verifier's result for a contiguous, intact stream with detected source loss is `incomplete`, not `pass`.

## 11. Owner decision (2026-12-18, DEC-1D-55)

Daniel approved the four recommended decisions of section 10.1 with the clarifications below. They are the basis of the Phase 2A requirements and stay tracked as DC-SEN-040 until then.

- **Q1.** Contradictory loss accounting prevents an unconditional verification `pass` and requires human review: `incomplete` with a `loss_contradiction` annotation. `fail` stays reserved for integrity failures.
- **Q2.** The requirements enter the SRS at Phase 2A, subject to the normal architecture review.
- **Q3.** The documentation-only corrections of D-1 and D-2 are approved before the Phase 1D merge, with the dated ADR-0023 addendum and the interpretation note for D-3. Applied on 2026-12-18: [transport contract](../../packages/contracts/transport/sensor-transport-v1.md) sections 1 and 6, and the [ADR-0023](../adr/ADR-0023-sensor-transport-protocol-and-spool.md) addendum. No protocol or production behaviour changes under them.
- **Q4.** The two protocol additions (an optional cumulative value on the notice; separate counts before and after numbering) are evaluated in the Phase 2A architecture review.
- **D-4** stays explicitly tracked until its implementation and verification are approved: register DC-SEN-041.

**Clarifications that the Phase 2A to 2C requirements must carry:**

1. Independent classifications are kept for evidence integrity, delivery completeness, observation coverage, loss accounting and investigation confidence. None is derived from another.
2. Verified integrity never implies complete observation.
3. An exact non-zero loss count still communicates evidence incompleteness.
4. A contiguous sequence containing loss markers establishes sequence accountability only. It does not establish that every original event was delivered.
5. Missing terminal records, counter resets, counter decreases, overlapping loss ranges and late batches each have explicit reconciliation semantics.
6. The AI investigation engine consumes deterministic, computed loss accounts and never infers missing evidence totals itself.

## 12. Correction (2026-12-18)

While applying the D-1 correction, the code at `a5898c1` was read again (`native/forge-sensor/delivery/src/spool_sink.cpp`, `spool_sink.hpp`, and the tests `spool_sink_test.cpp` and `delivery_pipeline_test.cpp`). Three statements of this review were wrong and are corrected in place above; their original wording is kept here:

- Section 2, "Transport loss markers in a BATCH": "The spool only: reason `spool_budget` [...]. The protocol also defines stages `staging` and `pipeline`; nothing produces them."
- Section 2, "Sequence gaps at the receiver": "Losses after sequencing: queue drops, sink rejections, the crash window, ledger overflow, lost batches."
- Section 4, item 1: "Only the spool produces them, so losses at other stages after sequencing (queue, sink) appear as unmarked gaps."

**What the code does.** The spool sink covers every sequence number it never received with a stage-`pipeline` loss marker (reason `pipeline_loss`): numbers dropped from the queue, cleared at shutdown or refused by the sink. It covers an event too large for any batch, and the events of a batch the spool failed to write, with stage-`spool` markers. Only stage `staging` is never produced.

**Effect on the recommendations.**

- The proposal in section 10.3, "transport loss markers for queue drops", is withdrawn: they exist.
- D-1, D-2, D-3, D-4, the four decisions and the clarifications are unchanged. D-1 is sharper: losses before numbering show only as counts, and losses after numbering are described by exact markers except where no marker could be written.
- The Phase 2B cross-check gains a second sequenced stage: `pipeline`-marked sequences can be checked against the post-sequencing part of the `pipeline` counter, which the counter does not report separately (one of the two Q4 proposals).

**Also noted, not corrected (for Daniel's decision).** ADR-0023's amendment row for decision 9 calls the loss ledger "authenticated". [Spool FORMAT.md](../../native/forge-sensor/spool/FORMAT.md) says it is checksummed and bound to the key ID, not authenticated, which matches the code. The wording is outside the approved D-1 to D-3 corrections.

**Follow-up, 2026-12-18.** Daniel approved a documentation-only correction (DEC-1D-66). ADR-0023's row now says checksummed and bound to the key ID, not authenticated, with a dated note, and a new addendum, "loss ledger integrity", separates accidental-damage detection from tamper resistance. The same claim was corrected in the CHANGELOG and in threat model row D-04. Cryptographic authentication of the ledger is registered as DC-SEN-044, for review only.

