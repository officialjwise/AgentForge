# ADR-0007: Evidence semantics and integrity

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-06 |
| Updated | 2026-12-07: Phase 0B record (semantic rules, sensor contract); Phase 1A addendum (sequence semantics), accepted by the owner at the start of Phase 1B (DEC-1B-01); the ADR as a whole stays Proposed until 2A fixes the integrity mechanism. 2026-12-25: section 3 records the Phase 2A choices (ADR-0024 to ADR-0026, merged with PR #21, `cdbef49`); the status stays Proposed until Daniel confirms it |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Claude Code initialization session |
| Finalize in | Phase 0B (semantics and draft contract), Phase 2A (canonicalization, hashing, signing) |
| Related | [`CLAUDE.md`](../../CLAUDE.md) section 8; [API conventions, section 9](../api/conventions.md#9-evidence-contract-v1-field-list); [threat model](../security/threat-model.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-EVD-*, FR-FOR-*, FR-INV-*, NFR-FOR-* |

## Context

Forensic readiness by design is AgentForge's differentiator. The platform must let an investigator distinguish observed facts from hypotheses across human tasks, model invocations, tool actions, code revisions, builds, deployments and runtime events. That requires precise semantics for what counts as evidence, how evidence is identified, ordered, hashed, signed, stored and verified, and what the platform must never claim.

Forces:

- Evidence comes from sources with different trust levels: agents (untrusted until corroborated), the control plane (identity is not proof of OS execution), ForgeSensor (kernel observations, but the host can be compromised), and independent audit sources (Git provider, CI, cloud audit).
- Clocks differ and drift; PIDs are reused; events arrive late or twice.
- Integrity mechanisms are easy to overstate. TLS protects transport, hashes detect alteration, signatures attribute content to a key; none proves truthfulness or completeness.
- The engine must be portable (macOS and Linux) and verifiable offline without an LLM.

## Decision

### 1. Evidence is a distinct record type

Evidence records follow the evidence contract (draft in [API conventions section 9](../api/conventions.md#9-evidence-contract-v1-field-list)). They are not domain events, not diagnostic telemetry and not workflow history. Domain events may reference evidence IDs. Telemetry sampling never applies to evidence (FR-OBS-002).

### 2. Semantics

- **Null means unknown.** No field is filled with a guessed or default value (FR-EVD-007).
- **Tenant from authentication.** `tenant_id` derives from the authenticated source or principal, never from payload content (FR-EVD-002).
- **Three separate properties.** Transport authentication (`ingest_authentication`), integrity (`content_hash`, chain, checkpoints) and source authenticity (`signature` or signed batch, `source_authenticity`) are separate fields and are never conflated.
- **Relationship confidence.** Provenance edges are labeled `observed`, `corroborated`, `inferred` or `unknown`, with supporting evidence IDs, method and version, and confidence (FR-FOR-007). Time proximity alone never yields more than `inferred`.
- **Raw and derived.** Raw evidence is preserved unchanged; derived records reference original hashes and the transformation name and version (FR-FOR-005).
- **Ordering.** Ordering is per source (`source_sequence`, `stream_epoch`, `boot_id`). There is no global timestamp ordering; timelines use partial order with uncertainty (FR-FOR-008).
- **Gaps.** Sequence gaps, missing heartbeats and missing anchors indicate possible omission but never prove completeness or absence.
- **Synthetic data.** Synthetic data is never labeled live. Sensor records carry `source_kind` `synthetic_fixture` (fixture files) or `mock` (mock sources); only a real kernel adapter emits `live_kernel`. Evidence envelopes from fixtures carry `source_type: synthetic_fixture`. Neither kind can be enabled as a production source (FR-SEN-003). (Amended in Phase 0B; see the Phase 0B record.)

### 3. Integrity design (candidates fixed in 0B; parameters chosen in Phase 2A)

The third column records what Phase 2A chose. [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md), [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md) and [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) hold the full choices. All three are Proposed. They are implemented on `main` (PR #21, `cdbef49`) as a development baseline, without final acceptance. Production keys, key custody and the outside anchor are decided before production, not in 2A.

| Element | Decision | Chosen in 2A |
|---|---|---|
| Canonical form | A deterministic canonical serialization is mandatory before hashing or signing. Candidates: RFC 8785 JSON Canonicalization Scheme for JSON envelopes, or a versioned deterministic binary encoding defined by AgentForge. Default Protobuf serialization is not treated as canonical across implementations. | Profile `agentforge-jcs-1`: RFC 8785 with stricter input (valid UTF-8 only, duplicate names and lone surrogates rejected, integers only within plus or minus 2^53 - 1, depth 32, string 64 KiB, document 1 MiB). Golden vectors give the same bytes on macOS, Linux and in the TypeScript cross-check (ADR-0024 section 1) |
| Hash | SHA-256 with domain separation: the hash input is prefixed with a versioned context string (for example `agentforge/evidence/v1/record`) and length framing, so a record hash cannot collide with a batch, manifest or checkpoint hash. | `H(tag, m) = SHA-256(u32be(len(tag)) \|\| tag \|\| u64be(len(m)) \|\| m)` with one tag per object type under `agentforge/evidence/v1/` (source record, envelope, Merkle leaf and node, batch manifest, checkpoint, key ID, and the 2B log, custody and raw-object tags). Batches use RFC 9162-shaped Merkle trees with tagged leaves and nodes (ADR-0024 sections 2 and 3) |
| Signatures | Signed batches and manifests; per-record signatures only where needed. Keys live in KMS or an enrolled collector key mechanism, never in the evidence database. Candidate algorithms are those supported by both OpenSSL and the selected KMS (for example ECDSA P-256 or Ed25519). | Ed25519, pure mode, through OpenSSL, over the framed canonical document under `agentforge/evidence/v1/sig/<name>`, for collector signatures (owner decision DEC-1D-135, recorded in coordination records not yet published; whether the vault's own keys can be Ed25519 in the production KMS is not implied). `key_id` is derived from the algorithm and the public key. Key records carry purpose and owner; collector keys sign batch manifests, and vault keys sign checkpoints. Development uses local keys only. The production signature method and the KMS are open (below) (ADR-0025 sections 1 to 3) |
| Chains | Per-source ordered hash chains (`predecessor_hash`) per stream epoch; late and duplicate events append without rewriting signed history. | Per stream (`source_id`, `stream_epoch`), `predecessor_hash` is the previous record's `content_hash`. Signed batch manifests carry the range, count, Merkle root and `prev_manifest_hash`. The verifier reports links, breaks, duplicates, equivocation and gaps, declared or not (ADR-0026 sections 2 and 4) |
| Checkpoints | Periodic checkpoints over chain heads, signed and anchored outside the evidence store. Candidate anchors: a separate evidence account with Object Lock, an RFC 3161 timestamp authority, or a transparency log. | Signed `checkpoint.v1` over a ledger head, linked by `prev_checkpoint_hash`. An `AnchorSink` interface returns an `anchor-receipt.v1`. Only the development `LocalFileAnchorSink` exists, and it is never independent, so anchored time is not trusted. The outside anchor is open (below) (ADR-0026 section 2) |
| Key lifecycle | Rotation with historical verification; explicit revocation with effective time; verification policy published with the verifier. | Verification policy v1 with `submission` and `historical` modes: revocation with an effective time, a retirement grace for spooled batches (development only, DEC-1D-135), purpose checked on every verification, `test_only` keys rejected by the default policy, unknown algorithms failed (ADR-0025 sections 4 and 4A) |
| Storage | Development vault with documented weaker guarantees; production in versioned, retention-controlled storage (S3 Object Lock) in a separate evidence account with separate KMS keys. No irreversible retention without policy approval. | Phase 9B for production settings |
| Verification | Offline verifier CLI checks canonical form, hashes, signatures, chains, checkpoints and manifests without network or LLM; deterministic output. | Phase 2C |

### 4. Explicit non-claims

AgentForge does not claim legal admissibility, perfect attribution, complete capture, or that signed content is true. A fully compromised host or kernel can falsify or suppress events; signing cannot make a dishonest source truthful. These statements appear in product documentation and case reports.

### 5. AI and evidence

AI agents never modify, delete or create evidence records as a substitute for observation. The evidence MCP server is read-only with redacted exports (FR-MCP-005). AI investigator output must cite evidence IDs and state hypotheses and confidence (FR-INV-003).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Rely on TLS and database access control only | Protects transport and access, but provides no tamper evidence for stored records or offline verification. |
| Store evidence in the general application log or observability stack | Sampling, retention and mutability rules of telemetry are incompatible with evidence; insiders could alter records unnoticed. |
| Public blockchain anchoring | Adds cost, external dependency and data exposure risk; a transparency log or timestamp authority provides external anchoring with less complexity. May be reconsidered only by owner decision. |
| Per-record signatures for every event | Expensive at sensor event rates; signed batches with hash chains give equivalent tamper evidence with lower cost. Per-record signatures remain available where needed. |
| Global ordering by ingest timestamp | Misrepresents causality under clock skew and late arrival; replaced by per-source sequences and partial ordering. |
| Commercial SIEM as the evidence store | Useful as a later integration target, but does not provide the custody, provenance and offline verification model required, and sends customer data to a third party. |

## Consequences

### Positive

- Investigators can verify integrity offline and see exactly what is observed, corroborated, inferred or unknown.
- Clear separation of evidence from telemetry and workflow history prevents accidental sampling or mutation.
- Honest non-claims reduce legal and reputational risk.

### Negative and risks

- Canonicalization and signing add implementation and performance cost in Phase 2A; benchmark targets are set after measurement (NFR-FOR-003).
- Key management and external anchoring add operational dependencies and owner decisions.
- Strict null semantics require producers to carry reasons for unknown values, which adds schema work.

## Phase 0B record (2026-12-07)

Phase 0B produced no forensic evidence. It fixed the semantic rules that later evidence must follow, in the first contract that carries them: the sensor process event contract v1 (draft), `packages/contracts/schemas/sensor/process-event.v1.schema.json` (FR-EVD-008; [Phase 0B evidence](../evidence/phase-0b/README.md)).

- **Null means unknown.** Every field of the sensor contract is required and nullable fields are sent as an explicit `null`; `null` never means zero, empty or "none" (a `null` parent means the parent is unknown, not absent).
- **Provenance class of a record.** `source_kind` is `synthetic_fixture`, `mock` or `live_kernel`. Fixture files must use `synthetic_fixture`; the TypeScript and C++ tests reject any other value in a fixture.
- **`source_kind` and `source_type`.** `source_kind` belongs to sensor records and says how the record came about. `source_type` belongs to the evidence envelope (conventions section 9) and names the producing component class (`forge_sensor`, `git_provider`, `synthetic_fixture` and so on). When 2A wraps sensor records, a `live_kernel` record yields `source_type: forge_sensor`, and a `synthetic_fixture` or `mock` record never yields a live source type (REC-0B-02).
- **Identity and ordering.** The process key is (`pid`, `start_time_ns`, `boot_id`), which survives PID reuse. `sequence` is monotonic within (`collector_id`, `boot_id`, `stream_epoch`). `monotonic_ns` is comparable only within one boot and is kept separate from `observed_time_utc`.
- **64-bit decimal strings.** Unsigned 64-bit values (`stream_epoch`, `sequence`, `monotonic_ns`, `start_time_ns`, `cgroup_id`) are canonical decimal strings with no sign and no leading zeros; readers reject values above 18446744073709551615. JSON numbers are used only for values that fit exactly (`pid` and `uid` in 32 bits, `exit_code` in a signed 32-bit range). This applies the general rule in [conventions section 3.2](../api/conventions.md#32-representation).
- **Tenant from authentication.** Unchanged and not yet exercised: sensor records carry no tenant; 2A derives `tenant_id` from the authenticated source.
- **Compatibility.** A released contract version is a frozen snapshot; within a major version only annotations and new optional fields may change, enforced by the contract drift check (NFR-EVD-001, DEC-0B-09).

Left open for 2A, unchanged: canonical form, domain tags, hashing, signatures, key hierarchy, rotation and golden vectors, and the evidence-envelope draft schema and fixture (FR-EVD-001, moved from 0B by REC-0B-01 because a fixture's `content_hash` depends on the canonical form).

## Addendum: sequence semantics (Phase 1A, 2026-12-07)

**Status of this addendum: Accepted** (owner confirmation, 2026-12-07, DEC-1B-01). Phase 1B adds how kernel-side loss is counted (ADR-0014 decision 6, DEC-1B-07): the kernel's per-CPU `kernel_seq` and counters account for records lost before acceptance, so they never become sequence gaps.

Phase 1A implemented sensor-side sequencing (`native/forge-sensor/include/agentforge/sensor/sequence.hpp`, FR-SEN-018). These rules hold for every sensor stream and are the input the 2A hash chains build on:

- **Stream.** A stream is (`collector_id`, `boot_id`, `stream_epoch`). Ordering, gaps and duplicates are defined only within one stream; two streams are never compared by sequence number.
- **Numbering.** The first event of a stream is number 1; each later accepted event gets the previous number plus one. Zero is never issued and is classified `invalid` when observed. Numbers never wrap: after 2^64 - 1 the stream fails with `sequence_exhausted` and a new epoch must start.
- **What gets a number.** Only events the sensor accepted: parsed, normalized and in scope. Records rejected by the parser, failed normalizations and out-of-scope events are counted in health but never numbered, so they never appear as gaps. Numbers are assigned before the bounded queue (DEC-1A-04), so a queue discard, a sink failure or an event undrained at shutdown shows downstream as a gap.
- **Epochs.** A restart of the pipeline and a change of boot ID each start a new epoch (the epoch value increases; a boot change also restarts monotonic time). The first health snapshot of an epoch reports the previous epoch's last number when it is known, so a reader can tell "nothing was lost at the boundary" from "the tail of the previous epoch is unknown".
- **Classification.** An observer classifies each number as `in_order`, `gap` (a range opens), `duplicate`, `out_of_order` (a late number fills part of an open gap), `stale` (below the range still remembered: duplicate and late cannot be told apart) or `invalid`. Memory is bounded per stream (open gap ranges) and in streams; ranges forgotten at the limit are counted, never silently dropped.
- **Meaning of a gap.** A gap shows that events may be missing. It never shows which events, how many were really lost before acceptance, or why. Losses before acceptance (in the kernel ring buffer, or records a source drops) are reported through source counters and health, not through sequence numbers.
- **Sequence is not time.** Sequence order is acceptance order within a stream. It is not a global order and does not replace monotonic or UTC time; a clock skew or UTC jump never changes sequence numbers (FR-SEN-017).

## Follow-ups

- Phase 0B (done on branch `chore/phase-0b-engineering-foundation`): sensor process event contract v1 (draft) and the contract drift check. The envelope schema and fixture moved to 2A (REC-0B-01).
- Phase 2A (done; merged with PR #21, `cdbef49`, development baseline without final acceptance; status of this ADR waits for Daniel's confirmation): draft evidence-envelope JSON Schema and synthetic fixture matching the conventions field list, with a real content hash (FR-EVD-001); choose canonical form, domain tags, signature algorithm and key hierarchy; publish golden vectors; implement rotation and revocation; update this ADR to Accepted or supersede it.
- Phase 2B: append-only ingestion, dev vault, custody log, chain and checkpoint storage. [ADR-0040](ADR-0040-development-evidence-vault.md) decides it for the development vault and `native/forge-forensics` implements it; accepted for development only since 2026-12-25. The vault takes the tenant from the enrollment of the authenticated collector, as this ADR requires, and records a gap without a cause unless a signed statement names one. Its checkpoints go to a local anchor, so the choice of an independent one stays open below.
- Phase 2C: provenance graph, timeline, offline verifier, lab end-to-end.
- Phase 9B: production vault with Object Lock and CloudTrail digest validation.

## Owner decisions pending

These are decided before production, not now. Development uses local keys and made-up data only (owner answer of 2026-12-25 on OD-07 and DC-ADM-005).

- External anchoring mechanism for checkpoints (Object Lock account, timestamp authority, transparency log, or a combination).
- Signature method, key custody and KMS provider for production.
- Retention durations, Object Lock mode (governance or compliance) and legal-hold ownership.
- Which evidence sources are enabled by default for each plan (privacy and cost).

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 8 (threat model, evidence contract, vault and investigation, privacy)
- RFC 8785 JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785
- W3C PROV-DM: https://www.w3.org/TR/prov-dm/
- NIST SP 800-201 and SP 800-86: https://doi.org/10.6028/NIST.SP.800-201 , https://doi.org/10.6028/NIST.SP.800-86
- AWS CloudTrail log file integrity validation: https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-intro.html
- Amazon S3 Object Lock: https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html
