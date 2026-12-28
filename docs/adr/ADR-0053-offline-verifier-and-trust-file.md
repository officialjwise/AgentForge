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

**How "no network" is shown.** The finished program does contain names of socket functions, because the cryptographic library is linked statically and has parts for networks that nothing here calls. So the check looks at the libraries of this repository that the program links: none of them may refer to a socket, name lookup or connection function (`scripts/testing/check-no-network-symbols.sh`, with a counter-test that has to be found). In addition, continuous integration runs the verifier's tests in a Linux network namespace without any connection.

The rules for deriving an envelope from a signed record are written in the verifier a second time (`verifier/src/derivation.cpp`). A mistake in the vault's rules must not confirm itself. A test compares both sides over the contract's examples of every kind of event.

### 2. The trust file

The reader states what the reader trusts in a file of its own (`trust.v1.schema.json`): key records, the expected tenant, checkpoints of which the reader has an independent copy and, where the reader knows it, the hash of the one export that is expected. Nothing of this is ever taken from the bundle.

The key records in a bundle are compared with the trust file. They can never make a key trusted. They can take trust away: when the bundle shows a revocation, a retirement or an earlier end that the trust file does not have, the finding is unverifiable, because the reader's file is out of date. Such a statement can be believed whoever makes it, since it never makes a false bundle pass. Any other difference is a warning.

**The expected export** (`expected_export_manifest_hash`, optional). `forge-evidence export` prints the hash of the export manifest, and the vault writes the same hash into its custody ledger before the bundle leaves. The export manifest covers every file of the bundle. So a bundle that was changed and signed again with the export key alone has another hash, and it fails. Nothing inside a bundle can show that. Without the member no verdict changes, and the item `trust_file` says that the reader named no export. The hash has to reach the reader by another way than the bundle. The value shows changes made after the export only: a vault that changed its history before the export prints the hash of the changed bundle.

The file is not signed. Whoever can change it decides what is trusted. It has no member for its minor version; a program refuses a member it does not know.

### 3. Rules beyond policy v1

| Rule | Why |
|---|---|
| A key counts only for its owner: a batch key for the collector that the manifest names, a vault key for the vault that the export names. A manifest without a `collector_id` has no owner and fails | Policy v1 checks what a key is for, not whose it is. Without this rule any trusted collector could sign for another one |
| A receipt in a bundle never makes an anchor independent, even when it says so | Receipts are not signed. The vault wrote them into its own bundle |
| A checkpoint pinned in the trust file speaks against a vault that rewrote its own statements, up to the position of the pin | Everything the vault alone says is signed with the vault's keys. What the collectors signed is another matter: their chains contradict a batch that was removed from the middle of a stream, without any pin |
| A pin is never silent. The same checkpoint in the bundle verifies it. Another one at its position, or two linked checkpoints on both sides of it, fail. A bundle that does not reach the position, or lacks the checkpoint there, makes it unverifiable (`checkpoint_missing`). Pins of other ledgers are counted | A reader who pinned something has to learn whether it was compared |
| A bundle with another export manifest than the one the trust file expects fails (`hash_mismatch`, check `expected_export`). A manifest that this program cannot read, such as one of a later minor version, is not compared: the item is then unverifiable (`not_understood`), so the bundle never passes | The export key signs whatever its holder gives it |
| A checkpoint after the end of the excerpt fails, and so does a pin that names it | The vault ends every excerpt at its newest checkpoint. A later one shows that entries were cut off, and it proves nothing about what is there |
| The scope of the case is the one that the vault registered. Another scope under the same version fails. A bundle without the registration, or with a newer one, is unverifiable | `case-scope.json` and the export manifest are signed with the export key alone. The registration stands in the custody ledger, under another key |
| A declared loss explains a gap only when it covers the whole gap of the same source and epoch, and the batch that carries it is signed by a trusted key and holds the record | An unsigned statement can be written by anybody (ADR-0040, section 7) |

### 4. What is compared

| Part | Compared with |
|---|---|
| Files | The signed list: names, sizes, hashes. An unlisted file fails |
| Case scope | The digest in the manifest and the registration in the custody ledger. Every record has to be inside the scope |
| Both ledgers | Their chains from the stated start to the stated end, the contract of every shown entry, the signature of every custody record |
| Checkpoints | Their signatures and chain, the head of the ledger at their position, the custody heads that the ledger recorded, the pinned ones |
| Batches | The signed manifest with the ledger entry, the original bytes, the Merkle root and the custody record of the arrival, with the times that all of them state |
| Records | The envelope with the hash in the ledger, the inclusion proof, the signed source record, the signed manifest, and what follows from the signed event |
| Completeness | See below |
| Streams | Record chains, manifest chains, links between epochs and stream ends, with one verdict each (ADR-0026, section 4B) |

**Completeness.** All records of a batch have one source and one time of ingestion. So a batch can lie partly outside an export only when the scope has ranges of evidence IDs, or when the export is of selected records. In every other bundle a record that its batch holds and the bundle does not is missing: `record_missing_in_scope`, failed. Where a part can lie outside, the finding is `records_outside_export`, a warning with the numbers. In a redacted bundle the ledger entries of the single records are left out. There the number of records in the commit of each batch is compared with the number in the bundle, by the same rule; which record is missing cannot be said.

**Times.** An envelope states the time of the observation, its bound and the reason for a missing one exactly as they follow from the signed event. It never states when the event itself happened, because no source says that yet. This holds for every type of event.

The vault writes four times when a batch arrives: two in the ledger entry of the acceptance, one in that of the commit, one in the custody record. They have to be in this order and within a minute. The times of the shown entries of a ledger must not run backwards, and a record is not observed after it arrived. An honest vault breaks these rules when its clock is set back, or when it stopped in the middle and wrote the custody record after its next start. So each is a warning with the times (`ordering_inconsistent`). **Limit:** a time that was changed so that the order holds and all four stay within that minute is not reported by this check.

**What the vault noticed.** The exporter shows what the vault wrote down about the sources of the case. The report repeats it, so that nobody has to read the ledger for it:

| Entry | In the report |
|---|---|
| A gap that nothing in the bundle shows as filled | `sequence_gap_undeclared`, or `sequence_gap_declared` when the source stated the loss. Neither passes |
| A refused submission that contradicts held evidence; a used epoch again; an epoch without its link | Warning with the code of the matter |
| Missing heartbeats, a stated loss, a statement without records, a range that came again, two contents for one version of the scope | Warning `vault_notice` |
| A verification by the vault itself that did not pass, where the bundle shows it | `vault_verification_failed`, unverifiable. No honest bundle needs it, so `--allow-warnings` does not accept it. **No bundle of today's exporter shows it**, see the paragraph below |

**Limit: the vault's own failed check does not reach a bundle.** The vault records the check of a tenant without a case and without naming objects. The exporter shows a record without a case only when it names exported objects. So this record is always among the elided entries, also when its result was `fail`, and the report does not say so. The rule in the last row of the table is there for the time when the exporter shows the record. Its test puts the record into a bundle by hand. No fixture and no expected result depends on the record being elided.

Every check runs, also after one that failed. A manifest of a later minor version than the program knows is not altered, only unknown: the verdict is `incomplete`. Nothing in such a bundle was checked, its signature neither, and the report says so. Manifests of versions 1.0 and 1.1 are read. When a manifest does not say which parts no redaction touched, the report says so (DC-EVD-030, DC-EVD-034).

### 5. The verdict

The rule is the one of ADR-0025, section 5: any failure gives `fail`; otherwise anything missing or not verifiable gives `incomplete`; otherwise warnings give `incomplete` unless the reader allows them.

| Finding | Status | Consequence |
|---|---|---|
| A contradiction, a wrong hash, a key that is not trusted or is revoked, a missing record that the ledger shows, a listed file that is not there | failed | `fail` |
| A gap, a missing checkpoint, a batch that nobody signed, an original that was disposed of, redacted content, a pin that was not compared, a trust file without a tenant or with an outdated key | unverifiable, or a gap that never passes | `incomplete`, whatever is allowed |
| An anchor of the vault itself, a stream without a stated end, entries that were left out, records outside the export, the end of the custody ledger, times that do not fit, what the vault noticed | warning | `incomplete`; `pass` with `--allow-warnings` |

**Every copy counts.** A checkpoint is known by its hash, and that hash does not cover the signature. So the signature of every copy is checked, and a second copy fails even when it is the same: no honest export has one. The same holds for a repeated receipt, key record, source record and arrival of a commit.

**What may be a warning.** Only a caveat that honest bundles have and that the reader cannot remove. With `--allow-warnings` a warning no longer shows in the exit status, so whatever the reader can put right is unverifiable instead.

**Under the present contracts a strict run never passes.** Every development anchor is local, and no collector can state the end of a stream yet. FR-FOR-009 asks that the verifier passes on untouched exports. **It does so only with `--allow-warnings`.** That option is the reader's own statement that the caveats are acceptable. The report records it, and the warnings stay in it.

A statement that an entry was left out is not a missing record in the sense of ADR-0025, section 5: the entry's hash is there and the chain goes through it. Allowing warnings never accepts a missing record.

**There is no trusted time.** The program reads no clock and verifies in the mode `historical` of policy v1. It knows only the times the reader gives it. This has two consequences:

- After a key was retired, or when its record has an end, its signatures are `key_validity_unproven`, and the bundle is `incomplete`. That is so after every rotation.
- After a key was revoked, everything it ever signed fails, honest evidence from long before included. `fail` therefore also means "not allowed", and not only "changed". The reason code tells them apart (`key_revoked`).

`--allow-local-anchors` lets the receipts of the vault's own anchor show when something existed. Evidence from before the end of a key then verifies, or gives a warning for a revoked key. It is the vault's word about time, so it is off unless the reader asks for it. A receipt is not signed by itself, so the export key alone could write an earlier time into it. The time that counts is therefore the later of the receipt's and the one in the signed checkpoint, which cannot have been anchored before it was made. **Whoever holds the checkpoint key can still backdate both.** A receipt that is earlier than its checkpoint is no failure: the clock of an honest vault may have been set back. `--verification-time` states the present time, for keys whose end lies in the future.

A redacted bundle never passes. That the originals were in signed batches can be proven. What the redacted records say cannot.

Seventeen reason codes were added at the end of the registry (`reason-codes.json`), which now has 66. No code changed its position or its meaning.

| Code | Status | Meaning |
|---|---|---|
| `tenant_mismatch` | failed | Something names another tenant than the export or the trust file |
| `record_missing_in_scope` | failed | The ledger or a batch shows that a record belongs to the export, and it is not there |
| `replay_detected` | failed | One source record is there under two evidence IDs, or something that a vault writes once is there twice: a record, a source record, a checkpoint, a receipt, a key record or the arrival of a commit |
| `pinned_checkpoint_mismatch` | failed | The bundle contradicts a pinned checkpoint |
| `checkpoint_missing` | unverifiable | A checkpoint that is named, pinned or needed is not in the bundle. **A warning** for the end of the custody ledger, which is always newer than the last checkpoint |
| `anchor_missing` | unverifiable | A checkpoint without a receipt |
| `custody_record_missing` | unverifiable | No custody record shows the arrival of a batch, or the registration of the scope |
| `original_disposed` | unverifiable | The batch was verified at ingestion and its original was disposed of (ADR-0040, section 10) |
| `derived_fields_unverifiable` | unverifiable | Redacted records cannot be hashed again |
| `batch_unsigned` | unverifiable | Nobody signed the batch |
| `records_outside_export` | warning | Records of a batch that the scope or the selection leaves out |
| `entries_elided` | warning | Entries without their content, with their number and positions |
| `key_record_differs` | unverifiable | The bundle knows of an end of a trusted key that the trust file does not. **A warning** for any other difference, and for a key that signed something and has no record in the bundle |
| `not_understood` | unverifiable | A type or version this program does not know. **A warning** when a manifest does not say what no redaction touched |
| `tenant_unchecked` | unverifiable | The trust file names no tenant |
| `vault_notice` | warning | The vault recorded something unusual about a source or the case |
| `vault_verification_failed` | unverifiable | The vault checked its own evidence, and the result was not `pass` |

**What a report is about.** The report contract has no member for it, so four items say it in every report: `trust_file` has the hash of the trust file in its subject, `export_manifest` the hash of the export manifest and whether it is the whole case or selected records, full or redacted, `program` the version of the program, and `pins` the number of pinned checkpoints for the ledger. `trust_file` also says when the reader named no expected export. "0 pinned checkpoints" is how a report says that nothing speaks against a rewritten vault.

### 6. Exit status

| Status | Meaning |
|---|---|
| 0, 1, 2 | `pass`, `fail`, `incomplete` |
| 64 | Wrong arguments, or a trust file that is not one |
| 70 | The program made a mistake. There is no verdict |
| 74 | A file cannot be read or written. There is no verdict. A file that the manifest lists and the bundle does not have is a finding and gives `fail` |

A report file is never overwritten, gets its name only when it is complete, and cannot go into the bundle. A file that is already there under the temporary name (`<report>.partial`) is not touched either.

### 7. The controlled alteration suite

`packages/contracts/fixtures/evidence-verify/alterations.json` lists the cases with the verdict and the reasons that have to be found. The tests change copies of a bundle that the real vault exported. The attacker has no key, the vault's export key, all of the vault's keys, or a key that the reader trusts for another collector or another vault. The expected verdict is the one with warnings allowed. A case that is only incomplete by default would otherwise look detected. In addition every case that changes the bundle is checked with the hash of the honest export in the trust file, and has to fail.

### 8. Signing in the collector

- The collector signs with an Ed25519 key of its own, in a directory apart from the TLS key and the spool key. The key file is refused when anybody else can read it.
- The end of the chain is made durable before the batch leaves the signer. A crash between the two gives missing records, which is what happened. The other order would give a contradiction between two epochs, which looks like tampering.
- When the record of the last chain is lost, the next epoch says so (`source_state_lost`). A new key does not begin a new history: `keygen` keeps the record of the chain that is there, also a damaged one. When the whole directory is lost, nothing on the machine knows of earlier epochs. The operator then has to say so (`keygen --state-lost`), or the next epoch would claim to be the first.
- A running collector holds a lock on the directory. `keygen` and `rotate` need the same lock, so a key never changes under a collector that goes on signing with the old one, and two collectors never share a chain.
- Signed batches leave the collector as files, in the format that the vault ingests today. The published transport 1.0 has no place for a signature, and this ADR does not change that. **Live signed delivery over the network is blocked** until a transport version carries it.

## What the verifier cannot show

- **A vault that rewrites its own statements.** With all its keys a vault can change what only it says, for example when a batch arrived. When it changes both of its ledgers and keeps the order of its times, no check speaks against it without a pinned checkpoint. The suite contains this case as one that is not detected (`time-backdated-by-vault`). Identifiers contain the time at which they were made. That time is no evidence (ADR-0024), the vault can choose it, and nothing here compares it.
- **A small change of an arrival time.** The four times of an arrival may lie up to a minute apart. A change that keeps their order and stays within that minute is not reported by that check (section 4).
- **The vault's own failed check.** Today's exporter leaves the record of it among the elided entries, so the report does not mention it (section 4).
- **Newest records that the exporter left off.** This needs the export key alone. The entries of the last batches can be shown as elided, or the bundle can end at an earlier checkpoint with nothing after it. It then looks like an honest export with other cases in between, or like one from an earlier time. The suite has both as not detected (`newest-batch-elided-with-custody`, `ledger-cut-with-checkpoints`). A pinned later checkpoint makes the second one `incomplete`. The first one leaves only the warnings. **Both fail when the trust file names the expected export** (`…-expected` in the suite). Without that value nothing in the bundle shows them.
- **Whether a selection is one.** That a bundle holds selected records, and which ones were asked for, is a statement under the export key alone. Whoever holds it can present a part of a case as a selection, and leave off the end of a batch with the warning `records_outside_export`. Here too the expected export shows it.
- **A newer scope whose registration was elided.** The report says when the bundle shows a newer version than the exported one. An elided registration cannot be told from any other elided entry.
- **How a batch reached the vault.** `ingest_authentication` in the envelope is the vault's word. The collector, boot, epoch and number that an event names itself are not compared with those of its signed record (DC-EVD-017).
- **Why an entry was left out.** An elided entry keeps its hash. It can belong to another case. It can also belong to this case and hold a hash that a reader could guess from, as every entry of a single record in a redacted bundle does, or concern the vault as a whole, such as a recovery after a crash (ADR-0040, section 10A). The bundle does not say which. The report gives their number and positions.
- **What was left out altogether.** A vault can leave out the end of a stream, a whole stream or a whole source of the case. In the middle of a stream the collector's chain shows it. At the end only the warnings `stream_end_not_reported` and `entries_elided` remain.
- **What came after the newest pin.** A pinned checkpoint covers the history up to its position.
- **Whether a collector may speak for a source.** A key record names a collector and not its sources. That the collector was enrolled for the source is the vault's word.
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

- **Before the verifier is given to anyone outside this repository:** DC-EVD-030 and DC-EVD-034 are settled. They concern export manifests that do not name their minor version, and a manifest of version 1.2 that does not say which parts no redaction touched. The report states the second gap until then (section 4). This condition does not hold back the merge of Phase 2C.
- Later parts of Phase 2C: the graph, the timeline, and the run against live events in the lab, which is blocked until signed batches can travel from the sensor to the vault.
- When a contract carries stream ends (ADR-0026, section 5): the verifier reads them, and an honest bundle can pass without the warning.
- Phase 9B: independent anchors and signed receipts.
