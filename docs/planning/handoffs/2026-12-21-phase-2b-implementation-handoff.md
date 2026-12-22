# Handoff: Phase 2B implementation readiness (ingestion, development vault, custody)

| Field | Value |
|---|---|
| From | Session 3 (Phase 2A), 2026-12-21 |
| To | The session that implements Phase 2B, Session 1 as coordinator, and Daniel |
| Prompt | [prompts/02b-ingestion-vault-custody.md](../../../prompts/02b-ingestion-vault-custody.md), revision 1.0 of 2026-12-06. It was written before 1D and 2A existed. Section 3 lists where the repository now differs from it |
| Status | **Readiness only. Phase 2B is not started and not authorized.** Its prerequisite "2A Verified" is not met: 2A is implemented and reviewed locally, not run on Linux, not in hosted CI, not merged, not accepted |
| Written at | `feat/2a-evidence-envelope` after `f708e00`. Facts about the sensor are from the published `main` (`ca951cc`) unless a line says otherwise |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

This file prepares 2B. It decides nothing that is Daniel's, starts nothing, and reserves no ADR number or decision ID: both come from the coordinator.

## 1. Prerequisites

| Prerequisite | State on 2026-12-21 | What 2B needs |
|---|---|---|
| 2A verified | Open. Remaining: the Linux lab run, sanitizers, hosted CI, merge, Daniel's acceptance (round-2 handoff, section 9) | 2A merged into `main`, so that 2B branches from a `main` that contains `native/evidence-integrity` and the evidence contracts |
| 1D merged | Met: transport v1, the TLS layer and the development receiver are in `main` (`ca951cc`), accepted for the development, loopback and ARM64-lab scope | Nothing more |
| Daniel's instruction to start 2B | Not given | Required. It should also answer section 8 |
| The envelope time fields | Provisional (DEC-1D-120, DC-SEN-049) | 2B can start. The envelope builder must be the only place that writes these fields, so that a late change stays in one function |
| C5 wire contracts (DC-EVD-002) | Design direction accepted; no wire format | 2B can start. Until they exist every stream is `not_reported` (section 5.4) |
| Ownership of `native/forge-sensor` | Session 1 | The first slice moves code out of it. It needs Session 1's agreement on timing, and no other open change to the transport directory at that moment |
| ADR numbers | 2A used ADR-0024 to ADR-0026; later numbers are assigned by the coordinator | One number for the storage ADR, requested before the plan is presented |

## 2. Module boundaries

As the prompt's section 8 has them, with the names that exist today.

| Module | Responsibility in 2B | Depends on | Must not |
|---|---|---|---|
| `native/event-processing` (new) | The transport frame and protocol v1 codec, shared by the sensor and the ingestion service | The standard library and whatever the codec needs today (section 3, item 1) | Contain batching, backoff, sockets, TLS or any policy |
| `native/evidence-integrity` (2A) | Canonical form, hashing, Merkle trees, signatures, key records, policy v1, manifests, chains, stream ends, checkpoints, reports | OpenSSL libcrypto | Read a clock, do I/O, store anything. 2B adds no storage code here |
| `native/forge-forensics` (new) | Enrollment, the ingestion pipeline, stream state, ledgers, object stores, rejection log, custody, cases, hold, retention, export, the vault facade, `forge-ingestd`, `forge-evidence`, the test client | `evidence-integrity`, `event-processing`, the sensor's TLS library, OpenSSL | Be linked by the sensor. Expose a write path to anything but its own tools |
| `native/forge-sensor` (Session 1) | Switches to `event-processing` for the codec in the extraction commit; nothing else changes | | Gain a dependency on `forge-forensics` |
| `packages/contracts` | New evidence schemas (ledger entry, custody record, registry event, enrollment record, case, rejection record, export manifest, retention policy); transport 1.1 | | Change a released 1.0 schema: additions are new files or new minor versions |

Dependency direction: `forge-forensics` → `evidence-integrity`, `event-processing`, `agentforge::sensor_tls`. The 2C verifier reads export bundles through a reader that links no vault write path.

Three kinds of key stay apart, in code and on disk: the TLS client certificate (who is connected), the collector's batch signing key (who signed), and the vault's own keys for checkpoints, custody and exports. A purpose mismatch is a failure in policy v1 already.

## 3. Where the repository differs from the prompt

The prompt is still the specification. These points need a line in the 2B plan each; items 2, 3 and 4 need a decision.

1. **Where the codec is.** The prompt says to extract it "from `forge-sensor`". It is the library `agentforge::sensor_transport` in `native/forge-sensor/transport/`: `frame`, `protocol_v1`, `protocol_error` and a strict reader, together with `batcher`, `backoff`, `connection` and `stream_tracker`. The library links `agentforge::sensor`, OpenSSL and nlohmann-json. The extraction has to say which files move (the codec and its error type), which stay (batcher, backoff), where `connection.hpp` and `stream_tracker` belong (the receiver side uses both), and how the moved code stops depending on `agentforge::sensor`. The namespace changes from `agentforge::sensor::transport` to the prompt's `agentforge::transport`; that is a rename across the sensor's sources and Session 1 must agree to it.
2. **The deduplication key.** The prompt's requirement 7 and section 14 key acceptance by `batch_id` and manifest hash. Transport v1 section 8 says the opposite for the wire: "`batch_id` correlates an ACK with its BATCH. It is not the deduplication key; the range is." The receiver counts sequence numbers held durably per stream. Recommendation: keep the wire rule (ranges per stream decide `accepted` or `duplicate`), and use the manifest hash to tell a true duplicate from a conflict: the same range with another manifest hash, or a sequence already held with another record hash, is `equivocation`.
3. **Two things are called `batch_id`.** The transport's is 32 hexadecimal characters chosen by the collector. The evidence manifest's is a `bat_` TypeID (ADR-0024 section 5). Transport 1.1 must say which one a signed BATCH carries and how the other is derived or dropped. Recommendation: the frame keeps the transport value for ACK correlation only; the ledger and every evidence reference use the manifest's `bat_` ID.
4. **Rejection reasons on the wire.** Transport v1 has seven ACK reasons, three of them retryable. The prompt lists twenty-four vault reasons. The vault reason goes to the rejection log; the wire needs a mapping, and the collector's rule that a non-retryable rejection quarantines the batch must stay true. Recommendation: the wire carries a small closed set (the existing seven, plus `verification_failed` and `not_enrolled` in 1.1); the detailed reason stays in the vault and is never needed by the collector to act correctly.
5. **Unsigned batches are what the sensor sends today.** Collector signing arrives in 2C. Until then a real sensor can reach `forge-ingestd` only under `accept_unsigned_dev`, and 2B's signed-path tests use the test client with 2A's test keys. The prompt allows this; the plan should say it, so that nobody reads a loopback run of the real sensor as signed ingestion.
6. **A domain tag is missing.** The prompt's two-level ledger hash needs `agentforge/evidence/v1/ledger-entry-body`. 2A's tag registry has `ledger-entry`, `custody-record`, `export-manifest` and `raw-object`, and no body tag. Adding it is a change to `native/evidence-integrity` (`hash.hpp`), with a golden vector; it is additive, and the registry is append-only. The registry and custody logs need their own tags too.
7. **No envelope builder exists.** 2A checks an envelope against its signed record (`check_envelope_against_record`, `check_envelope_times`) and hashes it; the only code that builds one is the golden-vector generator's, which is a reference and not a library function. 2B writes the builder (`transformation: envelope_builder`) and must pass both checks on everything it stores.
8. **Result type.** 2A has its own `Result<T>` (`agentforge/evidence/result.hpp`), deliberately not shared with the sensor's. `forge-forensics` uses 2A's for evidence code and converts at the codec boundary.
9. **JSON parsers.** Evidence documents are parsed only with 2A's strict parser (duplicate members, lone surrogates, integer range, limits). The codec keeps its own reader for transport messages. A signed manifest and its records arrive inside a transport message and are parsed again, strictly, from their exact bytes.
10. **Reason-code registry.** `packages/contracts/schemas/evidence/reason-codes.json` lists 49 verification reason codes in order; it is append-only and pinned. 2B's ledger annotations and rejection codes are separate vocabularies and get their own registries; they never reuse a verification code for another meaning.

## 4. Contracts 2B takes from 2A

Read ADR-0024, ADR-0025 and ADR-0026 first. In short:

| Contract | Where | What 2B must respect |
|---|---|---|
| Canonical form `agentforge-jcs-1` | ADR-0024; `canonical.hpp` | Depth 32, strings 65,536 bytes, documents 1 MiB. The limit applies to built values. Verification reports are exempt (`canonicalize_unbounded`) and may exceed 1 MiB |
| Tagged hashing | `hash.hpp` | Every hash names its tag. Acquired objects use `raw-object` over the bytes as received |
| IDs | `ids.hpp` | `evd_`, `bat_`, `tnt_` TypeIDs, lowercase only; 64-bit values are decimal strings. The ID generator, clock and randomness are injected |
| Source record v1, manifest v1 | `source_record.hpp`, `manifest.hpp` | `decode_signed_manifest`, `verify_batch`, `verify_record_in_batch`. A `tenant` or `tenant_id` member anywhere in a payload is a rejection (`contains_tenant_field`) |
| Keys and policy v1 | ADR-0025; `keys.hpp` | Submission mode at the vault's trusted time. Revocation first. `retire_key` takes its grace explicitly; 24 hours is a development constant only (DC-EVD-004). Test-only keys are refused unless the vault policy allows them, and the report records that it did |
| Chains and links | ADR-0026 sections 2 and 4; `chain.hpp` | A gap is never a pass. A missing tail of a linked epoch is a gap in that epoch, not a mismatch. Duplicates and equivocation are distinct |
| Stream ends and scopes | ADR-0026 section 4B | Section 5.4 below |
| Envelope v1 | ADR-0026 sections 1 and 3; `envelope.hpp` | Section 5.3 below |
| Checkpoints and anchors | `checkpoint.hpp` | `AnchorSink::anchor`. `LocalFileAnchorSink` receipts are never independent, and no report may say otherwise |
| Verification report v1 | `verification.hpp` | `status` and `reason` are the contract; `detail` is wording. Items are sorted; scopes are optional |

## 5. Rules that came out of the 2A review and belong in 2B's design

### 5.1 Ordering and durability

The prompt's requirement 10 is the rule: nothing is acknowledged as durable before the acquired object, the ledger entries, the commit entry and the custody record are on disk and synced. The transport adds two facts. `highest_contiguous_sequence` in HELLO_ACK and ACK must report durable coverage only, because the collector trims its spool on it. And an ACK answers the oldest batch in flight, so ACKs are sent in arrival order per session.

### 5.2 What ingestion may assert

Ingestion asserts what it saw: when bytes arrived, which certificate presented them, what verified. It never asserts for the source. A signature shows who signed, not that the content is true (threat model R-01, R-02). An accepted batch is recorded as "verified against the enrolled key at this time", never as "true".

### 5.3 Envelopes and time

- Every stored envelope passes `check_envelope_against_record` (which covers `metadata`) and, for sensor events, `check_envelope_times`.
- `ingest_time_utc` comes from the vault clock. It is never copied into `event_time_utc` or `observed_time_utc`.
- A sensor event with a null `observed_time_utc` is stored with a null observed time, a null bound and the reason `observed_time_unknown`. It is not held, not rejected and not filled (DC-EVD-003; the earlier instruction to hold or reject such a record is superseded on the 2A branch).
- The sensor's `time_uncertainty_ns` becomes `observed_time_uncertainty_ms` through `uncertainty_ms_from_ns`: rounded up, at least 1; absent or zero gives null with `source_states_no_uncertainty`.
- Ingestion may replace a source bound with null and one of its own two reasons when it holds evidence that the bound is unreliable. It never narrows a bound and never invents one.
- `coverage.hooks` stays null for sensor records until a lifecycle version carries the current hook state.
- Health records and capability reports are not evidence. No envelope field is filled from them (ADR-0026 section 4A).

### 5.4 Stream ends

Until lifecycle 1.1 and manifest 1.1 exist, 2B passes no end statement, every stream is `stream_end_not_reported`, and a ledger annotation says so. 2B should still carry the typed statement (`clean`, `unclean`, `unknown`, `not_reported`, optional final record) through its stream state from the first version, so that the wire change later fills a field and does not reshape the pipeline. The derivation is ADR-0026 section 5.3A. Two rules to keep: a statement is taken only from records and manifests that verified, and two different statements about one stream are a contradiction that ingestion records before it verifies anything.

### 5.5 Contradictions ingestion records and does not resolve

- A loss marker whose declared range contains records that are present (DC-EVD-005).
- A late batch that fills a gap but does not link to the neighbours held.
- A `previous_epoch` that the stored manifests contradict.
- A resent batch whose bytes differ from the first submission.

Each one is an annotation with both sides preserved, a rejection where the prompt says so, and a health alert. Nothing already stored changes.

### 5.6 What reaches a report

A gap, declared or not, and an unclean end with an unknown tail give `incomplete` whatever the policy allows. A failure is never downgraded. An incomplete epoch does not lower a later epoch that verifies on its own: 2B's evidence views and exports should carry the per-scope verdicts and not only the overall one.

## 6. Recommended model, effort and worktree

| Item | Recommendation |
|---|---|
| Model and effort | `opus` at `high`, as the prompt's section 5 and the execution matrix have it. Durable-before-acknowledgement ordering, crash recovery and tenant binding are the hard parts |
| Escalation | A crash-recovery or idempotency defect not understood after two attempts: `opus` at `xhigh`. A dispute about custody, disposition or the meaning of a stored annotation: a short `fable` `high` design review |
| Review | A `fable` `high` review of the storage ADR, the ordering and the recovery rules before the pipeline is built on them. The 2A review found four behavioural defects in code that passed all its tests; the same kind of pass is worth its cost here |
| Lower-cost work | `sonnet` at `high` for custody views, CLI polish and additional tests, after the core is merged |
| Worktree | `~/Desktop/AgentForge-worktrees/feat-2b-ingestion-vault-custody`, created by the coordinator from `main` after 2A is merged |
| Branch | `feat/2b-ingestion-vault-custody`. If it is split as the prompt allows: `refactor/event-processing-codec` first, then the ingestion and ledger branch, then custody, cases and export, merged in order |
| Owned paths | `native/event-processing/`, `native/forge-forensics/`, the new evidence schemas and fixtures, `packages/contracts/transport/` and `schemas/transport/` for revision 1.1 (with Session 1), `docs/evidence/phase-2b/`, the storage ADR. `native/evidence-integrity/` passes to the 2B session for additive changes once 2A is merged |
| Sessions | Three, as the prompt estimates, each ending in a merged slice |

A model change is Daniel's to make (DEC-1D-118). This session changed none.

## 7. The first executable slice

**The codec extraction: `native/event-processing`, with no behaviour change.**

It is the prompt's own first step, it depends only on what is already in `main`, and it does not touch any 2A field that is still provisional. It can be reviewed by reading a diff that moves code.

Scope:

1. Create `native/event-processing` with the frame and protocol v1 codec and its error type, moved from `native/forge-sensor/transport/`. Decide and record where `connection.hpp` and `stream_tracker` go (section 3, item 1).
2. Remove the codec's dependency on `agentforge::sensor`, or name precisely what it still needs and why.
3. Point `agentforge::sensor_transport`, the TLS layer, the receiver, the sender and their tests at the new library. Add the one `add_subdirectory` line to `native/CMakeLists.txt`.
4. Move the codec's tests and its fuzz harness and corpus with it.
5. Change nothing else: no message, no limit, no error code, no fixture.

Done when:

| Check | Expected |
|---|---|
| Every sensor, transport, TLS, receiver and loopback test | The same tests, the same count, all passing, on the Mac and in hosted CI |
| The transport contract fixtures and the released schema pins | Unchanged: `git diff` shows no change under `packages/contracts` |
| The codec's fuzz corpus | Replayed with the same result |
| The portability script and clang-tidy | Pass |
| The diff | Moves and renames only, apart from CMake and include paths |

Not in the slice: transport 1.1, any vault code, any evidence schema.

Slice 2, after it: the contracts (the new evidence schemas, the `ledger-entry-body` and log tags with golden vectors, transport 1.1 with the answers to section 3, items 2 to 4), then the vault layout and `vault init`. No ingestion code is written before the storage ADR is reviewed.

## 8. Decisions for Daniel before 2B starts

| Decision | Recommendation |
|---|---|
| May 2B start before 2A is accepted? | Only the extraction slice, and only if Session 1 agrees to the timing: it does not depend on 2A. Everything after it waits for 2A in `main` |
| The deduplication key (section 3, item 2) | Ranges per stream on the wire; the manifest hash to separate a duplicate from a conflict |
| The two `batch_id` values (item 3) | The transport value for ACK correlation only; the manifest's `bat_` ID everywhere in evidence |
| Wire rejection reasons (item 4) | A small closed set on the wire; detailed reasons in the vault only |
| The namespace of the shared codec (item 1) | `agentforge::transport`, as the prompt says, renamed in one commit |
| Whether unsigned development batches stay possible after 2C | No, as the prompt already recommends |
| The development vault's disk budget and the quarantine budget | The prompt's defaults (2 GiB, 64 MiB per tenant), measured before any change |
| Production retention, legal-hold ownership, the production retirement grace | Deferred to 9B, and for the grace to 2C or 9B (DC-EVD-004) |

## 9. Risks and limits to state in the 2B plan

- The development vault protects nothing against someone with the same account: files, keys and anchors can be changed together. The design makes a change detectable against an independent copy of a checkpoint; it does not prevent it. The README must say this in those words.
- `LocalFileAnchorSink` is not independent, and a checkpoint anchored through it proves nothing about the time before which evidence existed.
- The development actor is unauthenticated. Every custody record written in Phase 2 says so.
- The Mac has 8 GiB. The crash-point matrix and the benchmarks run alone, with the lab closed, and the disk budget is checked first.
- Sanitizer runs are blocked on the Mac today; 2B's sanitizer evidence comes from Linux CI, and the writer and worker pool need TSan there.
- The crash-point tests show the recovery rules on the file systems they ran on. They do not show behaviour on a file system that reorders or drops synced writes.

## 10. Start instruction, when Daniel gives it

After 2A is merged and accepted, in the 2B worktree, with the model above:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/02-forgeforensics.md and prompts/02b-ingestion-vault-custody.md completely, then docs/planning/handoffs/2026-12-21-phase-2b-implementation-handoff.md and ADR-0024 to ADR-0026. Present the plan with the storage ADR outline and the answers to section 8 of the handoff. Execute only 2B, starting with the codec extraction slice, and stop at the phase boundary.
