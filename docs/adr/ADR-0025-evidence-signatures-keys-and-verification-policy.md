# ADR-0025: Evidence signatures, key records and verification policy v1

| Field | Value |
|---|---|
| Status | Proposed (Phase 2A, 2026-12-21). Implemented and merged into `main` on 2026-12-22 (PR #21, `cdbef49`), with hosted CI passed ([evidence record](../evidence/phase-2a/README.md), section 10). Phase 2A is [accepted for development only](../planning/current.md#accepted-for-development-only) since 2026-12-26; this record is still Proposed. Amended the same day by the Phase 2A review (sections 1, 4, 4A and 5). Amended again the same day after the owner's decisions DEC-1D-134 and DEC-1D-135: the Ed25519 baseline and the development-only grace are approved (sections 1 and 4A), and the verdict covers stream ends and scopes (section 5). Formal Phase 2A acceptance stays open. See the review record at the end |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2A Claude Code session |
| Finalize in | Phase 2A for the algorithm, key ID, key record and policy v1. Key custody (enrollment in 2C, KMS in 9B) is out of scope here |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) section 3 (signatures, key lifecycle); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md) (framing and tags); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) (what is signed); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) (OpenSSL 3.5.10, transport TLS, which is not source authenticity); [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md) sections 9 and 11; threat model; SRS FR-FOR-002, FR-FOR-003, NFR-SEC-002 |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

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

Ed25519 is the baseline for collector signatures (approved by the owner, DEC-1D-135 item 4, 2026-12-21). The approval covers collector signing. Whether the production KMS can hold Ed25519 keys for the vault's own signatures is checked at 9B and is not implied by it. A second suite, if one is ever needed, is policy v2 and a new allowlist; it never changes what v1 accepts.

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
| `historical` | Stored evidence, years later | Only an existence proof from an anchored checkpoint says when the object existed; a non-independent anchor counts only if the policy allows it. A proof before `valid_from_utc`: failed. The deadline is the earlier of `valid_until_utc` (when there is no trusted current time or it is later) and `accept_until_utc` (when retired). Revoked, decided first: failed (`key_revoked`) unless proven before `effective_from_utc`; proven before it but after the deadline, unverifiable (`key_validity_unproven`); proven before both, a warning (`key_revoked_later`). Not revoked: proven at or before the deadline, verified (`key_expired_proven_before` or `key_retired_proven_before`); not proven, unverifiable (`key_validity_unproven`). No deadline: verified |

Times the signer writes (`created_utc_claimed`) are never consulted.

### 4A. Retirement grace and revocation precedence

Retirement is the planned end of a key, for example a rotation. Revocation is the unplanned end: loss, suspected compromise or a mistake in enrollment. They answer different questions and are kept apart.

**Permission to sign and verification of history are separate.** A key record never grants permission to sign; it only says what a verifier accepts. From `retired_at_utc` the holder signs nothing new with the key. What a verifier accepts afterwards depends on the mode:

| Question | Rule | Boundary |
|---|---|---|
| May the collector sign a new batch with a retired key? | No, from `retired_at_utc`. This is the collector's obligation (2C); a verifier cannot see when a signature was made, only when it arrived or was anchored | Not a verifier check |
| Is a batch signed before retirement, and still in the spool, accepted on submission? | Yes while the verifier's trusted time is at or before `accept_until_utc` (`key_retired_within_grace`); failed after it (`key_retired`) | Inclusive at `accept_until_utc`; failed from one nanosecond later |
| Is stored evidence under a retired key verified years later? | Only with an anchored existence proof at or before `accept_until_utc` (`key_retired_proven_before`); otherwise unverifiable (`key_validity_unproven`), never verified and never failed | Inclusive at `accept_until_utc` |
| Does the grace apply to a revoked key? | No. Submission under a revoked key fails whatever the retirement says | None |

`accept_until_utc = retired_at_utc + grace`. The grace is always passed explicitly to `retire_key`; there is no default. Accepted values are 0 to 366 days. Zero means that nothing arriving after the retirement instant is accepted.

**The development value is 24 hours** (`kDevelopmentRetirementGraceSeconds`, approved by the owner for development and tests only; DEC-1D-135 item 4, 2026-12-21). The production value is deferred to 2C or 9B (register DC-EVD-004). It is long enough for a development collector to drain a spool after a planned rotation. It is not a production default: the production value is an owner decision at 2C or 9B, when spool retention and the longest tolerated disconnection are known. A grace longer than the spool can hold records for only widens the window in which a stolen retired key is accepted.

**Revocation takes precedence and never improves an outcome.** In both modes the revocation is decided before retirement and expiry. In submission mode a revoked key fails. In historical mode a revoked key's signature is at best a warning, and only for evidence proven to exist before `effective_from_utc` and before the retirement or expiry deadline. A key that was retired and later revoked keeps its retirement deadline: evidence anchored after `accept_until_utc` and before the revocation took effect is unverifiable, exactly as it would be without the revocation. A suspected compromise is recorded as a revocation with the earliest suspected time as `effective_from_utc`, never as a retirement.

A retired key cannot be retired again, and a revoked key cannot be retired; a retired key can be revoked.

### 5. Verdicts and reports

A report lists one item per check of one subject (`subject`, `check`, `status`, `reason`, `detail`), with counts and a verdict: `fail` when any item failed; otherwise `incomplete` when any item is unverifiable, when any item reports a sequence gap (`sequence_gap_declared` or `sequence_gap_undeclared`, whatever `allow_warnings` is), when other warnings are present and not allowed, or when there are no items; otherwise `pass`. A gap is absent evidence: allowing warnings accepts a duplicate or a key revoked later, never missing records.

An unclean stream end with an unknown tail (`stream_end_unclean`) is treated like a gap, by owner decision (DEC-1D-135 item 1): it gives `incomplete` whatever `allow_warnings` is. The three reasons that can never pass are listed as `never_pass` in the reason-code registry. No rule lowers `fail`: the verdict looks for a failed item first, so a known integrity failure is never reported as `incomplete`.

**Scopes.** A verification of streams also gives one verdict per scope, by the same rule applied to that scope's items: `stream:<source_id>/<epoch>` and `continuity:<source_id>/<epoch>` ([ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) section 4B). An incomplete epoch therefore does not lower the verdict of a later epoch that verifies on its own, while the verdict of the whole report is still decided over every item. The `scopes` member of a report is optional and appears only for a scoped verification; reports without it are byte-identical to those of the first release of the schema.

**Order and registry.** Items are sorted by subject, check, status, reason and detail: status and reason by their position in the registry, strings by their bytes. The same inputs give byte-identical canonical reports. Reason codes are append-only; their spelling and their position are the contract. The registry is `packages/contracts/schemas/evidence/reason-codes.json` (66 codes, 17 of them added by [ADR-0053](ADR-0053-offline-verifier-and-trust-file.md)); the contract tests pin its first 49 entries by digest, so a code can be added at the end and never renamed, removed or moved. A `pass` says the supplied objects agree with each other and with the trusted keys; it never says that a source was truthful or complete.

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
- 9B: KMS-held vault keys and the region's Ed25519 support; the separate evidence account; S3 Object Lock mode and retention; whether a timestamp authority is used as an additional anchor. All four are deferred to the Phase 9B review (owner direction, 2026-12-21). Nothing is provisioned, bought or generated for production before then.
- 2C or 9B: the production retirement grace (section 4A; DC-EVD-004). Deferred by owner decision until spool retention and delayed-delivery requirements are known.
- 9B and later: production KMS compatibility and external independent anchoring stay in their phases (owner decision, DEC-1D-135). A locally stored checkpoint is never reported as independently anchored.
- Coordinator: ADR-0007's signature and key lifecycle rows; threat model rows for downgrade, purpose confusion, backdating and test keys.

## Implementation record (Phase 2A)

`signature.hpp`, `keys.hpp`, `verification.hpp` in `native/evidence-integrity`. RFC 8032 section 7.1 TEST 1, 2, 3 and TEST SHA(abc) in `packages/contracts/fixtures/evidence/signing/`, with manifest and checkpoint signatures from documented test seeds, reproduced exactly by `node:crypto` in the TypeScript cross-check. 13 policy scenarios in `fixtures/evidence/policy/`.

## Review record (2026-12-21)

The Phase 2A review changed this ADR and the implementation in four places. Each has a test that failed before the correction; the output is in `docs/evidence/phase-2a/review/failing-before-fix.txt`.

| Section | Before | After |
|---|---|---|
| 4, historical mode | A retired or expired key that was revoked later gave a warning for evidence anchored after its deadline and before the revocation took effect; without the revocation the same evidence was unverifiable | The revocation is decided first and never improves an outcome |
| 4A | `retire_key` defaulted to a 24-hour grace, while the earlier handoff said there was no built-in default | The grace is an explicit argument; 24 hours is a named development-only constant |
| 5 | A declared gap could pass when the policy allowed warnings | Any gap gives `incomplete` |
| 1 | Ed25519 chosen | Ed25519 confirmed by the owner as the collector baseline |

No golden vector changed: the 13 policy scenarios and 11 chain scenarios have the same expected reports as before.

### Second round, after the owner's decisions (DEC-1D-134, DEC-1D-135)

| Section | Before | After |
|---|---|---|
| 1 | Ed25519 confirmed as owner direction | Approved as the collector baseline (DEC-1D-135 item 4). No code change |
| 4A | 24 hours named as a development-only constant | Approved for development only; production grace deferred to 2C or 9B (DC-EVD-004). No code change: revocation precedence and the boundary tests (`Keys.*`, `PolicyTest.*`) are as reviewed |
| 5 | The verdict effect of an unclean stream end was an open question; reports had one verdict | `stream_end_unclean` gives `incomplete` under every policy; optional per-scope verdicts; six reason codes appended (49); the registry file and the stated sort order |

The 13 policy scenarios and 11 chain scenarios are still byte-identical. The reason-code array grew at its end only.

## References

- RFC 8032, EdDSA: https://www.rfc-editor.org/rfc/rfc8032
- OpenSSL EVP_PKEY Ed25519: https://docs.openssl.org/3.5/man7/EVP_PKEY-ED25519/
