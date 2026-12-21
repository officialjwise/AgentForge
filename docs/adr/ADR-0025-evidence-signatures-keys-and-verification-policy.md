# ADR-0025: Evidence signatures, key records and verification policy v1

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented on `feat/2a-evidence-envelope`, local only: not pushed, not merged, not run in hosted CI |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A for the algorithm, key ID, key record and policy v1. Key custody (enrollment in 2C, KMS in 9B) is out of scope here |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) section 3 (signatures, key lifecycle); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md) (framing and tags); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) (what is signed); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) (OpenSSL 3.5.10, transport TLS, which is not source authenticity); [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md) sections 9 and 11; threat model; SRS FR-FOR-002, FR-FOR-003, NFR-SEC-002 |

## Context

ADR-0007 requires signed batches and manifests, keys outside the evidence database, rotation with historical verification, and explicit revocation with an effective time. The open questions were the algorithm, how a key is named, what a key record says, and the exact rule that decides whether a signature is accepted, both when evidence arrives and years later when it is checked again.

Forces:

- Old evidence must stay verifiable after a key is rotated, retired or revoked, and a compromised key must not be able to backdate new signatures.
- The only trustworthy time for stored evidence is time proven by an independent anchor. Times the signer writes into a document are claims.
- OpenSSL 3.5.10 is already a dependency (ADR-0023). The production KMS is chosen in 9B.
- A verifier that silently accepts an unknown algorithm or key is a downgrade path.

## Decision

### 1. Algorithm: Ed25519, pure mode

Ed25519 (RFC 8032, pure, not Ed25519ph) through OpenSSL EVP, with move-only RAII key handles. Signatures are 64 bytes, written as base64url without padding (86 characters). The signed message is the framed canonical document `u32be(len(tag)) || tag || u64be(len(m)) || m` under `agentforge/evidence/v1/sig/<name>`, never the bare document, so a manifest signature can never verify as a checkpoint signature. Signing is deterministic: the same key and document give the same signature, which lets the golden vectors pin exact signatures.

Private keys exist only inside OpenSSL key objects. The library never returns, logs or serializes a seed, and cleanses temporary copies. Test keys are derived at run time from public labels (`seed = SHA-256("agentforge/evidence/test-key/v1/" + label)`); no private key file is committed, and the secret scan stays clean without an allowlist.

### 2. Key ID

`key_id = "kid_" + hex(H(agentforge/evidence/v1/key-id, alg || 0x00 || raw public key))`. The ID binds the algorithm, so the same bytes under another algorithm name are another key. A key record whose `key_id` does not match its derivation is rejected on decoding.

### 3. Key record v1

Fields: `key_id`, `alg`, `public_key`, `purpose` (`batch_signing`, `checkpoint_signing`, `custody_signing`, `export_signing`), `owner` (`collector`, `vault` or `service`, with an ID), `valid_from_utc`, `valid_until_utc` (nullable), `status` (`active`, `retired`, `revoked`), `retirement` (`retired_at_utc`, `accept_until_utc`), `revocation` (`revoked_at_utc`, `effective_from_utc`, reason), `test_only`. Consistency rules (an active key has no retirement or revocation, a retired key has a retirement and no revocation, a revoked key has a revocation, the times are ordered) are checked on decoding and stated in `key-record.v1.schema.json`.

`effective_from_utc` may be earlier than `revoked_at_utc`: a compromise found today may have started last month, and signatures not proven to predate it fail.

### 4. Verification policy v1

The policy is versioned (`policy_version` `"1"`) and recorded in every report together with its settings: `allow_test_keys` (default false), `unknown_key_outcome` (`failed` by default, `unverifiable` only when the caller chooses it), `allow_non_independent_anchors` (default false), `allow_warnings` (default false). The algorithm allowlist is part of the version: v1 allows `ed25519` only, and another suite needs policy v2.

Checks, in order, each returning a stable reason code:

1. Algorithm allowlist (`algorithm_not_allowed`).
2. Key in the supplied trust set (`key_untrusted`). Evidence never vouches for its own key.
3. Key record algorithm equals the signature's (`algorithm_mismatch`).
4. Purpose (`key_purpose_mismatch`), on every verification.
5. Test-only keys (`test_key_rejected`) unless the policy allows them.
6. Encoding (`signature_malformed`) and cryptographic validity (`signature_invalid`).
7. Status and validity against trusted time only, by mode:

| Mode | Used for | Rule |
|---|---|---|
| `submission` | New evidence at ingestion, judged at the verifier's trusted current time | Revoked: failed (`key_revoked`). Before `valid_from_utc`: failed (`key_not_yet_valid`). After `valid_until_utc`: failed (`key_expired`). Retired: verified until `accept_until_utc` (`key_retired_within_grace`, the grace period for batches still spooled), failed after it (`key_retired`). Otherwise verified (`signature_valid`) |
| `historical` | Stored evidence, years later | Only an existence proof from an anchored checkpoint says when the object existed; a non-independent anchor counts only if the policy allows it. A proof before `valid_from_utc`: failed. Revoked: a warning (`key_revoked_later`) when proven before `effective_from_utc`, failed otherwise. Otherwise the deadline is the earlier of `valid_until_utc` (when there is no trusted current time or it is later) and `accept_until_utc` (when retired): proven at or before it, verified (`key_expired_proven_before` or `key_retired_proven_before`); not proven, unverifiable (`key_validity_unproven`). No deadline: verified |

Times the signer writes (`created_utc_claimed`) are never consulted.

### 5. Verdicts and reports

A report lists one item per check of one subject (`subject`, `check`, `status`, `reason`, `detail`), with counts and a verdict: `fail` when any item failed; otherwise `incomplete` when any item is unverifiable, when warnings are present and not allowed, or when there are no items; otherwise `pass`. Items are sorted, and the same inputs give byte-identical canonical reports. Reason codes are append-only; their spelling is the contract. A `pass` says the supplied objects agree with each other and with the trusted keys; it never says that a source was truthful or complete.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| ECDSA P-256 | Supported by every KMS, but signatures are randomized unless RFC 6979 is used, which makes exact golden vectors harder, and malleability needs care. Ed25519 is deterministic and simple. Whether the production KMS signs with Ed25519 is not verified here (9B); if it does not, P-256 becomes policy v2, not a change to v1 |
| Ed25519ph (prehashed) | Only needed for messages too large to hold; canonical documents are bounded at 1 MiB |
| Key ID as a random label | Lets one label name two keys; a derived ID cannot |
| Accepting signatures by the signer's claimed time | A compromised key could backdate anything |
| Treating an unknown key as unverifiable by default | Turns an attacker's own key into an "incomplete" result rather than a failure; the downgrade is available, but only explicitly and recorded in the report |

## Consequences

### Positive

- Rotation and revocation have exact, tested outcomes in both modes (`policy/` golden scenarios).
- An algorithm substitution fails at the first check, and the v1 schemas reject it as well (`signature.alg` is `ed25519`).
- The report states its policy, mode and verification time, so a result can be reproduced and argued about.

### Negative and risks

- Historical verification depends on anchored checkpoints from 2B. Until they exist, a retired or expired key's signatures are `unverifiable`, not `verified`. This is intended.
- The development anchor (`LocalFileAnchorSink`) is not independent: under the default policy it establishes no time.
- Ed25519 support in the production KMS is unverified until 9B.

## Follow-ups

- 2C: collector key enrollment, the trust set's source and its own integrity.
- 9B: KMS-held vault keys and the region's Ed25519 support.
- Coordinator: ADR-0007's signature and key lifecycle rows; threat model rows for downgrade, purpose confusion, backdating and test keys.

## Implementation record (Phase 2A)

`signature.hpp`, `keys.hpp`, `verification.hpp` in `native/evidence-integrity`. RFC 8032 section 7.1 TEST 1, 2, 3 and TEST SHA(abc) in `packages/contracts/fixtures/evidence/signing/`, with manifest and checkpoint signatures from documented test seeds, reproduced exactly by `node:crypto` in the TypeScript cross-check. 13 policy scenarios in `fixtures/evidence/policy/`.

## References

- RFC 8032, EdDSA: https://www.rfc-editor.org/rfc/rfc8032
- OpenSSL EVP_PKEY Ed25519: https://docs.openssl.org/3.5/man7/EVP_PKEY-ED25519/
