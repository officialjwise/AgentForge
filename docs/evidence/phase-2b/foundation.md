# Phase 2B evidence: the foundation

> This is the record of the foundation, as it was merged with [#34](https://github.com/officialjwise/AgentForge/pull/34) (`116a943`) before the vault existed. The text below is unchanged. What it says about the vault and about the acceptance criteria was true then; the present state is in the [record of the vault](README.md). The hosted run of the merged commit `f0bd3d4` passed, 17 of 17 jobs: [51355135253](https://github.com/officialjwise/AgentForge/actions/runs/51355135253). So did the run on `main` after the merge: [51358767062](https://github.com/officialjwise/AgentForge/actions/runs/51358767062).

What was run for the Phase 2B foundation, where, and with which result. Last updated 2026-12-23.

**This is a foundation. It is not a completed phase, it is not accepted, and it stores no evidence.** It contains the transport codec in a library of its own, and the contracts and pure rules of the vault: its access interface, its four chained logs, and its export manifest with ledger excerpts. Ingestion, storage, custody, cases, holds, retention, disposition, export and recovery do not exist here. The design is [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), adopted for development only.

The wire protocol is unchanged: transport 1.0, with the same messages, fields and limits as before.

## 1. Environment

MacBook Pro M2, 8 GiB, macOS 26.5.1, `arm64`. Apple clang 17 for the build, Clang 18 for `clang-format`, `clang-tidy` and libFuzzer. Node 22.23.5, pnpm 10.28.0. One build job. All keys are test keys, and all data is synthetic.

AddressSanitizer and ThreadSanitizer do not work on this Mac (REC-0B-08). Linux, x86-64 and both sanitizers are covered by hosted CI only.

## 2. Results on this branch

Tested commit: `a4ed27a5bdd52c5b82e62525cd73482294bccfcc`, on 2026-12-23. The checks ran on its content before it was committed; only text of ADR-0040 was added after they started. The commit after it adds only this record.

| Check | Result |
|---|---|
| Native build, `dev` preset | PASS |
| Native tests (`ctest --preset dev`) | 1,021 passed, 2 skipped by design, 0 failed (1,023) |
| Golden vectors of the access interface, the logs and the export bundle | PASS: the generators reproduce the committed files |
| Contract tests (Vitest) | 631 passed, 0 failed (14 files) |
| Contract type check; `prettier`; published contracts against `main` (`pnpm contracts:check`) | PASS |
| `clang-tidy` 18 on the one source file changed since `8473d37`. The Clang 18 syntax pass with the conversion warnings, and `clang-tidy` 18, on the 30 source files the foundation adds or changes: on `8473d3782143b24138d082f601d875ca38a1fd29` | PASS, no finding |
| Native portability script; `clang-format` 18 | PASS |
| Linux, x86-64, AddressSanitizer, ThreadSanitizer | NOT RUN locally. Hosted CI runs them on the pull request |

**First hosted run**, [51268344344](https://github.com/officialjwise/AgentForge/actions/runs/51268344344), on `0105a30`: FAIL, 13 of 17 jobs passed. AddressSanitizer, ThreadSanitizer, both fuzz jobs and the contract job were among them. The GCC 13, Clang 18, eBPF compile and one lint job stopped at three findings that the compiler on the Mac does not report: two implicit conversions and a missing `[[nodiscard]]`. All three are fixed in `1ba0183`, and the Clang 18 pass above was added to the local checks.

**Second hosted run**, [51275838683](https://github.com/officialjwise/AgentForge/actions/runs/51275838683), on `dcf7ddf`: FAIL, 16 of 17 jobs passed. Only the GCC 13 job stopped, in a compile-time test: GCC rejects a direct comparison of the addresses of one object under two names. The comparison now goes through references; no warning was switched off.

**Third hosted run**, [51281409347](https://github.com/officialjwise/AgentForge/actions/runs/51281409347), on `31c30f4`: PASS, 17 of 17 jobs.

**After that run**, three corrections, not covered by it. Each was found when the code that uses these contracts was written; that code is not part of this branch.

| Correction | Found by |
|---|---|
| The golden custody log is a history that could have happened: scope version, outcomes and refusal codes fit each other, and the golden checkpoint signs the end of its own ledger. `custody-actions.json` says that a disposition refused for a missing approval is recorded without one | Reading the golden log with the rules of a custody ledger |
| The redaction policy of an export is a published registry. Ledger entries that carry a hash without a random part are left out of a redacted bundle, because such a hash lets a reader confirm a guess | Writing the export |
| A redacted event still satisfies the contract of its own type | Checking a bundle against the event schemas |

The logs, excerpts, signatures and fuzz seeds were made again. In two export schemas only descriptions changed. The wire protocol is unchanged.

**Local run of the corrected branch**, on `a9a0fb9b`, with `main` at `100f03d` merged in, on 2026-12-23:

| Check | Result |
|---|---|
| Native build and tests (`dev` preset) | PASS: 1,021 passed, 2 skipped by design, 0 failed (1,023) |
| Golden vectors and fuzz seeds of the access interface, the logs and the export bundle | PASS: the generators reproduce the committed files |
| Contract tests (Vitest) | PASS: 636 passed, 0 failed (14 files) |
| Contract type check; `prettier`; published contracts against `main`; native portability script; `clang-format` 18; `gitleaks` on the branch | PASS |
| `clang-tidy` | NOT RUN again: no C++ file of the foundation changed |
| Linux, x86-64, AddressSanitizer, ThreadSanitizer | NOT RUN locally. Hosted CI |

Earlier, on `e46ab4e14bb6a4bb585e7596a10f5026ae474b38`, the same native and contract tests passed with the same counts.

Before the merge of `main`, on `8d6ff21820abbfc1c80571082475c4ef33e4ea0c`: `clang-tidy` 18 on the 29 source files the foundation changes, no finding; the API gateway's type check, lint and 79 unit tests, and the SDK's type check, all passed. The merge changes none of those files.

## 3. Earlier runs, on the unpublished working branch

The code was developed on a local branch that is not published, and the runs below were made there. The harnesses and the C++ rules of the access, log and export libraries were the same files as here, with two exceptions: the first two 120 s runs came before the export rules, the elided entries and the random value of a ledger body existed.

**Fuzzing**, libFuzzer with UndefinedBehaviorSanitizer on the Mac, without UBSan's `function` check, which reports a call inside libc++ there:

| Harness | Time | Inputs | Findings |
|---|---|---|---|
| `fuzz_access_request` | 120 s | 210,215 | 0 |
| `fuzz_log_entry` | 120 s, and 56 s with another build | 170,105 and 1,196,415 | 0 |
| `fuzz_export_bundle` | 56 s | 1,109,462 | 0 |

The two runs of `fuzz_log_entry` differ by a factor of seven in inputs; the reason was not examined.

**Deliberate mistakes.** 92 single mistakes were put into the access, log and export rules, one at a time, in a throwaway copy, each with the test that should notice it named beforehand. 85 were noticed. Six were missed because a test was missing; those tests were added, and a repeat noticed all six. One has no effect, because a second check refuses the same line. These are 92 chosen mistakes, not all possible ones, and only in the C++ library.

**Recovery premises.** On synthetic log lines, a line cut at any byte is never read as an entry, and a changed byte is always found. Recovery itself does not exist.

**Disk flush cost.** Measured with synthetic bytes and without vault code: [ADR-0040, section 5](../../adr/ADR-0040-development-evidence-vault.md). There is no ingestion benchmark, because there is no ingestion.

## 4. Acceptance criteria of prompt 02b, section 18

| Criterion | State |
|---|---|
| Codec extraction with unchanged behaviour | Implemented. Tests: section 2 |
| Durable acknowledgements, byte-identical acquired objects, envelopes that reference them | NOT RUN: not built |
| Every rejection reason with a typed reason and an audit record | NOT RUN: the 24 reasons and the record format are defined, nothing rejects a submission |
| Duplicates, conflicts, equivocation, gaps, late fills, epoch links, heartbeat absence | NOT RUN: the entries are defined, nothing writes them |
| Crash-point matrix | NOT RUN: not built |
| Custody for every operation; tampering detected | NOT RUN: no operation exists. In a golden evidence ledger, altered, removed, repeated and reordered entries are detected; entries removed or rewritten at the end are not, without a signed checkpoint kept elsewhere |
| Isolation matrix; hold blocks disposition; tombstone | NOT RUN: not built |
| Full and redacted export bundles | NOT RUN: the manifest and the ledger excerpts exist as contract and rules, tested with golden vectors; nothing writes a bundle |
| Sanitizers, fuzz smoke, benchmarks | Partly: sections 2 and 3. No benchmark |
| Documents, pull request merged | Open |

## 5. How to repeat it

```bash
cmake --preset dev && cmake --build --preset dev --parallel 1
ctest --preset dev -R '^(EvidenceAccess|EvidenceLedger|EvidenceExport)\.'
ctest --preset dev
pnpm --filter @agentforge/contracts exec vitest run --maxWorkers=2
```
