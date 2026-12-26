# ADR-0053: The offline verifier, the trust file and what a verdict means

| Field | Value |
|---|---|
| Status | Proposed (Phase 2C) |
| Date | 2026-12-25 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2C Claude Code session |
| Finalize in | Phase 2 gate review. The provenance graph and the timeline add their own sections in later parts of Phase 2C |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [ADR-0025](ADR-0025-evidence-signatures-keys-and-verification-policy.md) (verification policy v1); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md) (chains, stream ends, checkpoints); [ADR-0040](ADR-0040-development-evidence-vault.md) section 10A (export bundles); [prompt 02c](../../prompts/02c-provenance-timeline-verifier.md); SRS FR-FOR-009, NFR-FOR-001, NFR-FOR-002 |

## Context

The vault exports a case as a directory of files with a signed list. An investigator has to be able to check it without the vault, without a network and without asking anybody who made it. The rules of single objects exist (ADR-0024 to ADR-0026). What was open: who says which keys to trust, how the parts of a bundle are held against each other, and which findings make a verdict.

Forces:

- The vault is not neutral. It holds the keys for the ledgers, the checkpoints and the export, so the verifier has to ask what the vault itself could have changed.
- Most honest bundles have something that cannot be checked. A verdict that hides it is wrong, and a verdict that calls it tampering is wrong too.
- Two people who check the same bundle have to get the same bytes.

## Decision

### 1. A program that can only read

`forge-evidence-verify` reads one bundle and one trust file and writes one report. It links the rules of `native/evidence-integrity`, the contract schemas and a bundle reader. It does not link the vault. It opens no connection, reads no clock and calls no model. Every file is read once, so what is hashed is what is decoded. Symbolic links are not followed.

The rules for deriving an envelope from a signed record are written in the verifier a second time (`verifier/src/derivation.cpp`). A mistake in the vault's rules must not confirm itself. A test compares both sides over the contract's examples of every kind of event.

### 2. The trust file

The reader states what the reader trusts in a file of its own (`trust.v1.schema.json`): key records, the expected tenant and checkpoints of which the reader has an independent copy. Nothing of this is ever taken from the bundle. The key records in a bundle are compared with the trust file, and a difference is a warning, because one of the two is out of date.

The file is not signed. Whoever can change it decides what is trusted. The report names the file by its hash.

### 3. Rules beyond policy v1

| Rule | Why |
|---|---|
| A key counts only for its owner: a batch key for the collector that the manifest names, a vault key for the vault that the export names | Policy v1 checks what a key is for, not whose it is. Without this rule any trusted collector could sign for another one |
| A receipt in a bundle never makes an anchor independent, even when it says so | Receipts are not signed. The vault wrote them into its own bundle |
| Only a checkpoint pinned in the trust file can show that the vault rewrote its own history | Every other statement about that history is signed with the vault's keys |
| A declared loss explains a gap only when the batch that carries the statement is signed by a trusted key and holds the record | An unsigned statement can be written by anybody (ADR-0040, section 7) |

### 4. What is compared

| Part | Compared with |
|---|---|
| Files | The signed list: names, sizes, hashes. An unlisted file fails |
| Case scope | The digest in the manifest. Every record has to be inside the scope |
| Both ledgers | Their chains from the stated start to the stated end, the contract of every shown entry, the signature of every custody record |
| Checkpoints | Their signatures and chain, the head of the ledger at their position, the custody heads that the ledger recorded, the pinned ones |
| Batches | The signed manifest with the ledger entry, the original bytes, the Merkle root and the custody record of the arrival |
| Records | The envelope with the hash in the ledger, the inclusion proof, the signed source record, the signed manifest, and what follows from the signed event |
| Completeness | Every record the ledger shows, and every record of a batch that has to be whole |
| Streams | Record chains, manifest chains, links between epochs and stream ends, with one verdict each (ADR-0026, section 4B) |

Every check runs, also after one that failed. A manifest of a later minor version than the program knows is not altered, only unknown: the verdict is `incomplete`. Manifests of versions 1.0 and 1.1 are read. When a manifest does not say which parts no redaction touched, the report says so (DC-EVD-030, DC-EVD-034).

### 5. The verdict

The rule is the one of ADR-0025, section 5: any failure gives `fail`; otherwise anything missing or not verifiable gives `incomplete`; otherwise warnings give `incomplete` unless the reader allows them.

| Finding | Status | Consequence |
|---|---|---|
| A contradiction, a wrong hash, an untrusted key, a missing record that the ledger shows | failed | `fail` |
| A gap, a missing checkpoint, a batch that nobody signed, an original that was disposed of, redacted content | unverifiable, or a gap that never passes | `incomplete`, whatever is allowed |
| An anchor of the vault itself, a stream without a stated end, entries that were left out, custody records newer than the last checkpoint | warning | `incomplete`; `pass` with `--allow-warnings` |

**Under the present contracts a strict run never passes.** Every development anchor is local, and no collector can state the end of a stream yet. That is intended. `--allow-warnings` is the reader's own statement that these caveats are acceptable, the report records it, and the warnings stay in it.

A redacted bundle never passes. That the originals were in signed batches can be proven. What the redacted records say cannot.

Fifteen reason codes were added at the end of the registry (`reason-codes.json`). No code changed its position or its meaning. `original_disposed` is the code that ADR-0040, section 10, asks for.

### 6. Exit status

| Status | Meaning |
|---|---|
| 0, 1, 2 | `pass`, `fail`, `incomplete` |
| 64 | Wrong arguments, or a trust file that is not one |
| 70 | The program made a mistake. There is no verdict |
| 74 | A file cannot be read or written. There is no verdict |

A report file is never overwritten, gets its name only when it is complete, and cannot go into the bundle.

### 7. The controlled alteration suite

`packages/contracts/fixtures/evidence-verify/alterations.json` lists the cases with the verdict and the reasons that have to be found. The tests change copies of a bundle that the real vault exported. The attacker has no key, the vault's export key, or all of the vault's keys. The expected verdict is the one with warnings allowed. A case that is only incomplete by default would otherwise look detected.

### 8. Signing in the collector

- The collector signs with an Ed25519 key of its own, in a directory apart from the TLS key and the spool key. The key file is refused when anybody else can read it.
- The end of the chain is made durable before the batch leaves the signer. A crash between the two gives missing records, which is what happened. The other order would give a contradiction between two epochs, which looks like tampering.
- When the record of the last chain is lost, the next epoch says so (`source_state_lost`).
- Signed batches leave the collector as files, in the format that the vault ingests today. The published transport 1.0 has no place for a signature, and this ADR does not change that. **Live signed delivery over the network is blocked** until a transport version carries it.

## What the verifier cannot show

- **A vault that rewrites its own statements.** With all its keys a vault can change what only it says, for example when a batch arrived. Without a pinned checkpoint nothing in the bundle contradicts it. The suite contains this case as the one that is not detected.
- **Why an entry was left out.** An elided entry keeps its hash. That it belongs to another case is the vault's word. The report counts them.
- **Custody records cut off at the end.** The newest records are always after the last recorded head. Only the export's signature covers them. The report says from which position.
- **A key used for another tenant.** A key record does not name a tenant. The trust file has to hold only keys that belong to the expected one.
- **Names in custody records.** "Redacted" speaks of the evidence records alone. The report of a redacted bundle repeats it (DC-EVD-028).
- **The truth of a source.** A signature shows who holds a key. A compromised machine can change or hold back events before they are signed. Events the kernel dropped before they were numbered leave no gap.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Trust the key records in the bundle | Whoever makes a bundle would choose who is trusted |
| A signed trust file | It moves the question to the key that signs it. It can be added when an organization distributes trust files |
| Pass by default when only warnings are left | The two standing warnings are real limits. A script that looks at the exit status only would never learn about them |
| Reuse the vault's code that builds envelopes | It would find an altered envelope and never a wrong rule |
| Leave verified items out of the report | Shorter, but a reader could not see what was checked |

## Consequences

- An investigator needs a trust file that did not come with the bundle. How it is distributed is a production question, together with the anchors (OD-07, Phase 9B).
- The whole bundle is held in memory. The reader refuses more than 257 MiB, which is just above what the vault writes.
- A report has several items for each record. A large bundle gives a large report.

## Follow-ups

- Later parts of Phase 2C: the graph, the timeline, and the run against live events in the lab, which is blocked until signed batches can travel from the sensor to the vault.
- When a contract carries stream ends (ADR-0026, section 5): the verifier reads them, and an honest bundle can pass without the warning.
- Phase 9B: independent anchors and signed receipts.
