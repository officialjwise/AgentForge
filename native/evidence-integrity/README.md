# evidence-integrity

The ForgeForensics evidence integrity engine (Phase 2A, [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md)). It is a portable C++20 library that turns an evidence record into something a source can sign and an investigator can check offline, without AgentForge's services. Its design is in three ADRs:

- [ADR-0024](../../docs/adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md): canonicalization, tagged hashing, Merkle trees, IDs.
- [ADR-0025](../../docs/adr/ADR-0025-evidence-signatures-keys-and-verification-policy.md): signatures, keys, verification policy v1.
- [ADR-0026](../../docs/adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md): envelope, source records, chains, checkpoints, anchors.

**Status:** merged into `main` on 2026-12-22 (PR #21, `cdbef49`). Implemented and reviewed on 2026-12-21, with eight findings corrected (evidence record, section 7), and extended the same day after the owner's decisions DEC-1D-134 and DEC-1D-135 (section 8): stream ends, scoped verdicts, an unknown observed time, and a stronger TypeScript reference. It was tested on macOS ARM64, on Linux ARM64 in the lab (section 9, with one failed step) and on Linux x86-64 in hosted CI (section 10). Phase 2A is [accepted for development only](../../docs/planning/current.md#accepted-for-development-only), and the clock fields are provisional (DEC-1D-120). Results are in [docs/evidence/phase-2a](../../docs/evidence/phase-2a/README.md).

What the library does not do:

- It reads no clock, generates no randomness of its own and does no file or socket I/O. Time, randomness and IDs are injected.
- It stores nothing, has no ingestion and no API, and holds no production keys. Storage and ingestion are in [forge-forensics](../forge-forensics/README.md).
- A record that verifies is one whose content matches what its source signed. That does not make it true (threat model R-01, R-02).

## Targets

| Target | What it is |
|---|---|
| `agentforge::evidence_integrity` | The library. Its only dependency is OpenSSL (libcrypto: SHA-256 and Ed25519) |
| `agentforge::evidence_anchor_local` | `LocalFileAnchorSink`, a development anchor. It does file I/O and its receipts are never independent |
| `agentforge::evidence_access` | The rules of the evidence access interface (`access/`): case scopes and their digest, signed access requests and their checks at receipt, the nonce window, and the scope registration decisions. Pure functions over given state: no storage, no clock of its own, no network and no custody record. The vault that applies them is [forge-forensics](../forge-forensics/README.md) |
| `agentforge::evidence_ledger` | The entry format of a vault's chained logs (`ledger/`): identity, hashes, encoding, signature and the check of one entry against the one before it. Pure functions: no storage. A chain does not show that entries are missing from its end; that takes a checkpoint kept elsewhere |
| `agentforge::evidence_export` | The export manifest and the ledger excerpts of an export bundle (`export/`): rules, encoding, hash, signature, and the walk over an excerpt with elided entries. Pure functions: no files. [forge-forensics](../forge-forensics/README.md) writes bundles; the reader is Phase 2C's |
| `agentforge::evidence_testing` | Deterministic randomness, a fixed clock, sequential IDs and test keys. Linked only by tests, fuzzers, benchmarks and the generator |
| `evidence_integrity_tests` | GoogleTest unit, property and concurrency tests (`EvidenceIntegrity.*`) |
| `evidence_vectors` | The golden-vector generator: `--write` regenerates the fixtures, `--check` fails on drift |
| `evidence_access_tests` | GoogleTest tests of the access interface (`EvidenceAccess.*`) |
| `evidence_access_vectors` | The generator of `packages/contracts/fixtures/evidence-access/` and of the seeds in `access/fuzz/corpus/`, with the same `--write` and `--check` modes |
| `evidence_ledger_tests` | GoogleTest tests of the log entry format (`EvidenceLedger.*`) |
| `evidence_log_vectors` | Chains and signs the hand-written bodies in `packages/contracts/fixtures/evidence-log/bodies/` and writes `generated/` beside them and the seeds in `ledger/fuzz/corpus/`, with the same two modes |
| `evidence_export_tests` | GoogleTest tests of the export manifest and the excerpts (`EvidenceExport.*`) |
| `evidence_export_vectors` | Cuts excerpts from the golden logs, signs export manifests, and writes `packages/contracts/fixtures/evidence-export/` and the seeds in `export/fuzz/corpus/`, with the same two modes. Run it after `evidence_log_vectors` |
| `fuzz_json_parser`, `fuzz_merkle_proof`, `fuzz_access_request`, `fuzz_log_entry`, `fuzz_export_bundle` | libFuzzer harnesses (fuzz preset: Linux, Clang, ASan and UBSan) |
| `evidence_replay_*` | The same harnesses replaying the seed corpus as ordinary tests |
| `evidence_integrity_bench` | Google Benchmark, bench preset only |

## Headers (`include/agentforge/evidence/`)

| Header | Contents |
|---|---|
| `result.hpp`, `errors.hpp` | `Result<T>` and stable error codes. Nothing throws across the API |
| `json.hpp`, `canonical.hpp` | Strict parser and the `agentforge-jcs-1` canonical form. `canonicalize` applies the profile's limits to built values too; `canonicalize_unbounded` is for verification reports only |
| `hash.hpp`, `encoding.hpp` | Tagged SHA-256 with the domain tag registry; hex |
| `merkle.hpp` | Roots, inclusion proofs and their verification (RFC 9162 shape) |
| `signature.hpp`, `keys.hpp` | Ed25519 signing over framed messages; key records; key IDs; verification policy v1. `retire_key` takes its grace explicitly; 24 hours is a development-only constant |
| `ids.hpp`, `time.hpp` | TypeID evidence, batch and tenant IDs; UTC time text |
| `source_record.hpp`, `envelope.hpp` | Signed source records; checking an envelope against its record. `check_envelope_times` checks that the time fields of a sensor envelope state what the signed event states and nothing more; `uncertainty_ms_from_ns` converts a source bound without narrowing it. `check_envelope_values` is for a receiver: it refuses values that stand in for unknown, and a raw reference without authorization (ADR-0026 section 1A); decoding and verification never call it |
| `manifest.hpp`, `chain.hpp`, `checkpoint.hpp` | Batch manifests, per-stream chains, checkpoint ledgers. `verify_stream_ends` judges how a stream ended from a typed statement (`clean`, `unclean`, `unknown`, `not_reported`); `verify_streams` runs chains, links and ends together and gives a verdict per scope |
| `verification.hpp` | Verification items, reports, verdicts and per-scope verdicts. An unclean end with an unknown tail and any gap give `incomplete` under every policy; a failure is never downgraded |

## Build and test

From the repository root, with `VCPKG_ROOT` set:

```bash
cmake --preset dev
cmake --build build/dev --parallel 1 --target evidence_integrity_tests evidence_vectors evidence_replay_json_parser evidence_replay_merkle_proof
ctest --preset dev -R '^EvidenceIntegrity\.'
```

Regenerate the golden vectors and seed corpus after an intended change. Never edit them by hand. Then review the diff:

```bash
build/dev/native/evidence-integrity/evidence_vectors --write packages/contracts native/evidence-integrity/fuzz/corpus
build/dev/native/evidence-integrity/evidence_access_vectors --write packages/contracts native/evidence-integrity/access/fuzz/corpus
build/dev/native/evidence-integrity/evidence_log_vectors --write packages/contracts native/evidence-integrity/ledger/fuzz/corpus
build/dev/native/evidence-integrity/evidence_export_vectors --write packages/contracts native/evidence-integrity/export/fuzz/corpus
```

The TypeScript cross-check in `packages/contracts/test/evidence-vectors.test.ts` recomputes every positive vector and the chain, stream, checkpoint and policy outcomes independently, checks the order of report items, and rejects every negative vector with a strict parser of its own: `pnpm --filter @agentforge/contracts exec vitest run`.

The Linux run (plain, ASan with UBSan, TSan, and 10 minutes of sanitizer-backed fuzzing per harness) is described step by step in [docs/evidence/phase-2a/linux-validation-runbook.md](../../docs/evidence/phase-2a/linux-validation-runbook.md). It was run in the lab on Linux ARM64 on 2026-12-22 on `d5301e0`, with one failed section (ASan and UBSan: three tests hit their time limits, no sanitizer error); results are in section 9 of the [evidence record](../../docs/evidence/phase-2a/README.md). The access interface, the log entries and the export rules came later and have not run on Linux.

Fuzzing, on Linux with Clang 18 and libFuzzer, as the `evidence-fuzz-smoke` CI job does. The fuzz preset is Linux-only, and fuzzers run under `setarch -R` (DEC-0B-11):

```bash
cmake --preset fuzz && cmake --build build/fuzz --parallel 1 --target fuzz_json_parser fuzz_merkle_proof
setarch "$(uname -m)" -R build/fuzz/native/evidence-integrity/fuzz/fuzz_json_parser -max_total_time=60 "$(mktemp -d)" native/evidence-integrity/fuzz/corpus/json
```

## Contracts

The JSON Schemas live in [`packages/contracts/schemas/evidence/`](../../packages/contracts/schemas/evidence/) and the golden vectors in [`packages/contracts/fixtures/evidence/`](../../packages/contracts/fixtures/evidence/) (canonical, merkle, signing, envelope, chains, streams, checkpoints, policy, report, negative): 162 files. The released 1.0 snapshots are pinned in the contract drift check. The reason codes are listed in order in `reason-codes.json`; the list is append-only and its first 49 entries are pinned. Negative vectors that JSON parsers disagree on, such as duplicate keys or lone surrogates, are checked on both sides: by the C++ parser and by the strict parser in the contract tests, which is test code and not an ingestion parser.
