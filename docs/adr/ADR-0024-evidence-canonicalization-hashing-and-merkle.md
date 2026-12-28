# ADR-0024: Evidence canonicalization, tagged hashing, Merkle trees and identifiers

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented and merged into `main` on 2026-12-22 (PR #21, `cdbef49`), with hosted CI passed ([evidence record](../evidence/phase-2a/README.md), section 10). Phase 2A is [accepted for development only](../planning/current.md#accepted-for-development-only) since 2026-12-26; this record is still Proposed |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A, before Phase 2B stores any evidence: once evidence exists, a change is a new profile or tag version, never an edit |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) section 3 (candidates this ADR chooses between); [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md) (signatures, keys, policy); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) (envelope, chains, checkpoints); [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md) sections 9 and 10; [API conventions](../api/conventions.md) sections 3.2, 5 and 9; SRS FR-FOR-001, FR-EVD-001, NFR-FOR-001 |

## Context

ADR-0007 fixed the requirement and the candidates: a deterministic canonical form before any hash or signature, SHA-256 with domain separation and length framing, signed batches rather than per-record signatures. Phase 2A chooses the parameters. The choice is expensive to change: every stored hash, manifest root and signature depends on the exact bytes. The same bytes must come out of the C++ library on macOS and Linux and out of the TypeScript API that Phase 3B builds.

Forces:

- JSON is already the contract language of the sensor and transport schemas, and the API is JSON. A binary encoding would need its own specification, tooling and a second representation of every contract.
- RFC 8785 (JCS) is specified for JSON but depends on ECMAScript number serialization for non-integers, which is hard to reproduce exactly in C++.
- A parser that normalizes ambiguous input (duplicate keys, lone surrogates, alternative escapes) gives an attacker two documents with one hash. Rejecting is safer than normalizing.
- A digest valid in one role must never verify in another (a manifest hash presented as a record hash).

## Decision

### 1. Canonical form: profile `agentforge-jcs-1`

RFC 8785 serialization over a restricted data model:

| Rule | Value |
|---|---|
| Encoding | Valid UTF-8 only; overlong forms, surrogate code points and bytes above U+10FFFF rejected (`json_invalid_utf8`); a byte order mark rejected (`json_byte_order_mark`) |
| Strings | Escapes decoded strictly; a lone surrogate, raw or escaped (`\ud800` without its pair), rejected (`json_lone_surrogate`); unescaped control characters rejected |
| Objects | Duplicate member names rejected after unescaping (`json_duplicate_key`); members sorted by the UTF-16 code units of their names (RFC 8785 section 3.2.3), which differs from code point order for astral-plane names |
| Numbers | Integers only, within plus or minus (2^53 - 1); fractions (`json_number_fraction`), exponents (`json_number_exponent`), leading zeros and out-of-range values rejected. `-0` is accepted and written as `0`, as RFC 8785 specifies |
| Limits | Nesting depth 32 (the top-level array or object counts as 1), string 65,536 bytes, document 1 MiB, each configurable lower per caller. The limits apply in both directions: the parser rejects a larger input, and `canonicalize` rejects a value built in memory whose canonical form is larger (`json_document_too_large`), so nothing can be hashed or signed that a strict reader would refuse |
| Output | No insignificant whitespace; strings escaped as RFC 8785 section 3.2.2.2 (only `"`, `\` and U+0000 to U+001F; `\b \t \n \f \r` in short form, others `\u00hh` in lowercase hex) |

A verification report is the one exception to the document size. It is an output, not an evidence object: it is never signed or hashed into a chain, and it grows with the number of items checked. `canonical_report` therefore uses `canonicalize_unbounded`, which applies every rule of the profile except the 1 MiB size. Nothing else may use it.

The profile identifier is recorded in every verification report (`profile`). Any change in meaning is a new identifier; old evidence stays verifiable under `agentforge-jcs-1`.

Values above the safe range (nanoseconds since boot, sequences, cgroup IDs) are canonical decimal strings, pattern `^(0|[1-9][0-9]{0,19})$` with a range check by readers. Nanoseconds since boot pass 2^53 after about 104 days of uptime, so they can never be JSON numbers in this profile.

### 2. Tagged hashing

`H(tag, m) = SHA-256( u32be(len(tag)) || tag || u64be(len(m)) || m )`, through OpenSSL EVP. The text form is `sha256:` and 64 lowercase hex digits.

| Tag | Input |
|---|---|
| `agentforge/evidence/v1/source-record` | Canonical source record, giving `content_hash` |
| `agentforge/evidence/v1/envelope` | Canonical envelope (2B ledger entries) |
| `agentforge/evidence/v1/merkle-leaf` | The 32 bytes of one record's `content_hash` |
| `agentforge/evidence/v1/merkle-node` | Left child digest followed by right child digest |
| `agentforge/evidence/v1/batch-manifest` | Canonical batch manifest, giving `manifest_hash` |
| `agentforge/evidence/v1/checkpoint` | Canonical checkpoint, giving `checkpoint_hash` |
| `agentforge/evidence/v1/raw-object` | Raw bytes as received (2B) |
| `agentforge/evidence/v1/export-manifest` | Canonical export manifest, giving the hash that its custody record names (2B) |
| `agentforge/evidence/v1/case-scope`, `access-query` | Canonical case scope and access query (added in 2B) |
| `agentforge/evidence/v1/log-genesis` | The identity of a vault log, giving what its first entry names as predecessor (added in 2B) |
| `agentforge/evidence/v1/ledger-entry-body`, `custody-record`, `rejection-record`, `registry-event` | Canonical body of an entry of the evidence, custody, rejection and registry log (2B) |
| `agentforge/evidence/v1/ledger-entry`, `custody-entry`, `rejection-entry`, `registry-entry` | The predecessor's entry hash followed by the body hash, 32 bytes each (2B) |
| `agentforge/evidence/v1/key-id` | `alg || 0x00 || raw public key` (ADR-0025) |

Signature inputs use the same framing with the tags `agentforge/evidence/v1/sig/<name>` (ADR-0025). Length framing of both tag and message makes the encoding injective: no two (tag, message) pairs give the same hash input.

### 3. Merkle trees

The tree of a batch has the RFC 9162 section 2.1 shape (split at the largest power of two smaller than n), with the tagged hashes in place of RFC 9162's `0x00` and `0x01` prefixes: leaf = H(merkle-leaf, content_hash bytes), node = H(merkle-node, left || right). A batch holds 1 to 1,048,576 records; proofs have at most 64 steps. An inclusion proof is RFC 9162 `PATH(leaf_index, D[tree_size])`.

An inclusion proof binds `tree_size` only through the tree's shape: the proof for index 3 of a 7-leaf tree also verifies for sizes 5 to 8. A verifier therefore checks `tree_size` against the signed manifest's `record_count` (`verify_record_in_batch`), never against the proof's own claim.

### 4. Identifiers

Evidence and batch IDs use the conventions' type-prefixed form, `evd_` and `bat_` followed by the 26-character TypeID suffix (spec 0.3.0) of a UUIDv7. The suffix is lowercase only: an uppercase spelling is rejected, so that every ID has exactly one spelling inside hashed records. (The conventions draft says IDs are case-insensitive on input; for evidence this ADR narrows it, and the coordinator records the change.) UUIDv7 generation takes an injected clock and random source; the time component is opaque and never evidence time.

### 5. One library, no sensor dependency

`native/evidence-integrity` depends only on the C++ standard library and OpenSSL. It reads no files, opens no sockets and reads no clocks or randomness except through injected `Clock` and `RandomSource` interfaces. Persistence (the development anchor sink) is a separate target.

The library defines its own `Result<T>` with the same design as the sensor's, rather than sharing it. Sharing would make evidence integrity depend on `forge-sensor`, or need a new common package for one small template. The duplication is about 100 lines, and both stand in for C++23 `std::expected`, so a later move to `std::expected` removes both copies.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| A versioned binary encoding (CBOR deterministic profile, or an AgentForge encoding) | A second representation of every JSON contract, more tooling, no gain for the API; JSON with a strict profile gives the same determinism |
| Full RFC 8785 with floating point | Exact ECMAScript number formatting in C++ is a known source of cross-implementation bugs; no evidence field needs a fraction |
| Normalizing ambiguous input (keep the last duplicate key, replace lone surrogates) | Two different inputs would share one hash; ambiguity must be refused, not resolved |
| A single prefix byte per domain (RFC 9162 style) | Works for two domains; versioned ASCII tags with length framing scale to every evidence object and say what they are |
| SHA-512 or SHA3-256 | SHA-256 is what ADR-0007 named, what KMS products and CloudTrail use, and what OpenSSL provides everywhere; no requirement needs more |
| Uppercase-insensitive evidence IDs | Two spellings of one ID inside a hashed record give two hashes for one meaning |

## Consequences

### Positive

- The C++ library and an independent TypeScript implementation give identical bytes and hashes for every golden vector (NFR-FOR-001; `packages/contracts/test/evidence-vectors.test.ts`).
- Parser ambiguity is closed by rejection, and each rejection has a stable error code that the negative vectors pin.
- A digest cannot be replayed in another role.

### Negative and risks

- JavaScript's `JSON.parse` silently keeps the last of two duplicate keys, so a TypeScript consumer cannot reject what the C++ parser rejects without a strict parser of its own. The contract tests therefore carry a strict parser of their own for the negative vectors (added in the second review round, 2026-12-21): it reads bytes and rejects each invalid input with the error the C++ parser gives. It is test code, written to check the vectors, and is not a reviewed ingestion parser; 3B must not accept evidence documents through `JSON.parse` alone.
- Decimal strings are less convenient than numbers for API consumers.
- The 1 MiB document limit bounds a single record; larger raw objects go to `raw_object_ref` (2B).

## Follow-ups

- 3B: a strict parser on the TypeScript ingestion path (duplicate keys, lone surrogates, safe range), or a reviewed library, before evidence is accepted through the API. A TypeScript reader of reports must not apply the 1 MiB document limit to a report.
- Coordinator: ADR-0007 section 3 records these choices; conventions section 5 records lowercase-only evidence IDs.

## Implementation record (Phase 2A)

`native/evidence-integrity`: `json.hpp`, `canonical.hpp`, `hash.hpp`, `merkle.hpp`, `ids.hpp`, `encoding.hpp`. Golden vectors in `packages/contracts/fixtures/evidence/{canonical,negative,merkle}`; generator `tools/evidence_vectors.cpp`, checked by the test `EvidenceIntegrity.GoldenVectors.MatchGenerator`. Results are in [docs/evidence/phase-2a/README.md](../evidence/phase-2a/README.md).

## Review record (2026-12-21)

The Phase 2A review found that `canonicalize` accepted built values above 1 MiB although the header promised the same guarantees as for parsed input. The limit now applies to built values, and reports are exempt as described in section 1. The test `Canonical.RejectsBuiltValuesAboveTheDocumentLimit` failed before the correction (`docs/evidence/phase-2a/review/failing-before-fix.txt`). No canonical byte of any golden vector changed.

## References

- RFC 8785, JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785
- RFC 9162, Certificate Transparency 2.0 (Merkle tree shape and proofs): https://www.rfc-editor.org/rfc/rfc9162
- RFC 9562, UUIDs (version 7): https://www.rfc-editor.org/rfc/rfc9562
- TypeID specification 0.3.0: https://github.com/jetify-com/typeid/tree/main/spec
