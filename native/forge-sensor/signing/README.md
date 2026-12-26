# Signing in the collector

Turns the sensor's events into signed, chained evidence batches (Phase 2C, FR-FOR-002; the format is [ADR-0026](../../../docs/adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md)).

**Status:** in progress. Portable library, key tool and tests. No collector program uses it yet, and nothing of it ran on a live kernel.

**Signed batches leave as files.** The published transport 1.0 carries no signature, so `SignedFileSink` writes each batch to a private directory in the format that `forge-evidence ingest` reads. Sending them over the network waits for a later transport version.

| Part | What it does |
|---|---|
| `SigningStore` | The private key and the end of the last chain, in a directory of their own with owner-only permissions. Apart from the TLS key and the spool key |
| `BatchSigner` | A salted record per event, chained to the one before; a signed manifest, chained to the last one and to the epoch before |
| `SignedFileSink` | Groups events, signs, writes. It never writes anything unsigned |
| `forge-sensor-signing` | `keygen`, `rotate` and `show`. Prints public parts only |

## Rules

- **A collector that is to sign does not start without a private key file that only its user can read.**
- **An epoch is signed once.** A second chain under the same number would contradict the first.
- **The end of the chain is durable before a batch leaves.** If the process dies between the two, the next epoch names records that nobody has. A reader then sees missing records. The other order would make the next epoch deny records that arrived, which looks like tampering.
- **A lost state is said to be lost.** When the record of the last chain is missing or damaged, the next epoch says `source_state_lost` and never `first_epoch_of_source`. A new key keeps the record that is there.
- **One user at a time.** A running collector locks the directory. A second collector, `keygen` and `rotate` are refused until it stops.
- **What cannot be signed is counted, not sent.** What is signed and cannot be written is kept and tried again with the same bytes. Until then no new event is taken, and the pipeline counts what it could not hand over.

## The key

```bash
forge-sensor-signing keygen --state /var/lib/forge-sensor/signing   # prints key_id and public_key
forge-sensor-signing rotate --state /var/lib/forge-sensor/signing   # prints both; retire the old one in the vault
```

**Stop the collector first.** Both commands refuse to run while it uses the directory.

| What happened | What to do |
|---|---|
| The key file is lost or damaged | Remove what is left of `batch-signing.key` and run `keygen`. The chain goes on, and the next epoch names the end of the last one. Register the new key and revoke or retire the old one in the vault |
| The whole directory is lost, and this source has signed before | `keygen --state DIR --state-lost`. Without that option the next epoch would claim to be the first of the source, which is false, and a verifier would answer `fail` |

The key is a file on the collector's disk. Whoever can read it can sign as the collector until the key is revoked. Production key custody is open (OD-07).

## Not done

- A batch that was completely written under its temporary name before a crash is not picked up again. It counts as lost.
- The counters of the sink are not in the sensor's health report yet.
- No statement about the end of a stream: no contract carries one (ADR-0026, section 5).
