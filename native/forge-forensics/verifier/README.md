# forge-evidence-verify

Checks an evidence bundle that the vault exported ([ADR-0040](../../../docs/adr/ADR-0040-development-evidence-vault.md), section 10A) without the vault, without a network and without an AI. The rules and their reasons are in [ADR-0053](../../../docs/adr/ADR-0053-offline-verifier-and-trust-file.md).

**Status:** in progress (Phase 2C), for development with synthetic data. The graph and the timeline are not built yet.

## Use it

```bash
cmake --preset dev && cmake --build --preset dev --parallel 1 --target forge_evidence_verify
V=build/dev/native/forge-forensics/verifier/forge-evidence-verify
$V verify --bundle <directory> --trust <trust.json> --report <new file>
```

| Exit status | Meaning |
|---|---|
| 0 | `pass`: the bundle agrees with itself and with the keys you trust |
| 1 | `fail`: something was changed, is contradicted or is not allowed |
| 2 | `incomplete`: nothing is contradicted, but something is missing or cannot be checked |
| 64, 70, 74 | No verdict: wrong arguments or trust file; a mistake of the program; a file that cannot be read or written |

**With the default options a development bundle is `incomplete`.** Its anchors belong to the vault itself, and no collector can state the end of a stream yet. `--allow-warnings` says that you accept such caveats. The report records it and still lists them. No option turns a gap, an unsigned batch or a redacted record into a pass.

## The trust file

You write it, from sources other than the bundle: [`trust.v1.schema.json`](../../../packages/contracts/schemas/evidence/trust.v1.schema.json).

```json
{
  "trust_version": "1",
  "policy_version": "1",
  "expected_tenant_id": "tnt_…",
  "keys": [{ "key_record_version": "1", "…": "a key record of the collector" }, { "…": "the vault's three keys" }],
  "pinned_checkpoints": [{ "ledger_id": "evidence:…", "position": "120", "checkpoint_hash": "sha256:…" }]
}
```

- `keys` are key records ([`key-record.v1`](../../../packages/contracts/schemas/evidence/key-record.v1.schema.json)). Copying them from the bundle's `key-records.jsonl` proves nothing: whoever made the bundle chose them.
- `pinned_checkpoints` are checkpoints you kept from an earlier time or got from somebody else. Without one, nothing in the bundle speaks against a vault that changed its own statements, such as the time of an arrival. A pin covers the history up to its position. A pin that could not be compared makes the bundle `incomplete`.

## What a verdict does not say

- A signature shows who holds a key, not that the source told the truth. A compromised machine can change or hold back events before they are signed.
- Events that the kernel dropped before they were numbered leave no gap. Only the source's own loss counts show them.
- An entry that was left out is counted, and the report says so. It can belong to another case, to this one or to the vault as a whole. The bundle does not say which.
- Whoever holds the export key can leave out the newest records, a whole stream or a whole source, or call a part of a case a selection. Then only warnings remain. The item `export_manifest` says whether the bundle claims to be the whole case.
- The times of an arrival are the vault's word. The verifier compares all of them with each other, and a vault that changes every one is found only with a pinned checkpoint.
- The program has no trusted time. After a key was revoked, everything it signed fails, honest evidence from before included. After a key was retired, the bundle is `incomplete`.
- "Redacted" speaks of the evidence records alone. Custody records name people and reasons as they were given.

## Tests

`ctest --preset dev -R 'Forensics.Verify|FuzzCorpusReplay'`. The bundles come from the vault's real export. The alteration suite changes copies of them; its cases and expected findings are in [`alterations.json`](../../../packages/contracts/fixtures/evidence-verify/alterations.json). Three cases are known limits and are listed as not detected.

A file that a desktop adds to the directory, such as `.DS_Store`, makes the bundle `fail`: nothing unlisted is accepted. Remove it and run the program again.
