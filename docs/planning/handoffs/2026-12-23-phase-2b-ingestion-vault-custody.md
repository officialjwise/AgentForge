# Handoff: Phase 2B ingestion, development vault and custody

| Field | Value |
|---|---|
| Date | 2026-12-23 |
| Phase or subphase | 2B (prompt: `prompts/02b-ingestion-vault-custody.md`) |
| Environment | macOS local; hosted CI on Linux x86-64 for the foundation and for the vault's pull request |
| Branch | `feat/2b-vault` (the vault). The contracts and rules came with `feat/2b-foundation`, which is merged |
| Starting `main` SHA | `116a943` is merged in |
| Ending state | See section 8. Not complete and not accepted |
| Updated | 2026-12-25: the independent review has taken place, and pull request #39 is merged as `3bc977a1`. Sections 6, 8 and 10 say so where they said otherwise. The rest is as it was written on 2026-12-23 and 2026-12-24. Results: sections 15 and 16 of the [evidence record](../../evidence/phase-2b/README.md) |
| Model and effort used | Opus 5.6 up to `339cb87b`; Fable 5.2 from `294e73e1` on, after the owner switched the session on 2026-12-23 at 16:17:50 UTC. Section 10 lists every commit made after the change. The owner's allocation also asks for an independent review by a fresh Fable session that wrote none of this. It took place on 2026-12-24 |

## 1. Scope executed and scope not executed

- Executed: the transport codec in a library of its own; the contracts of the vault; storage, enrollment, ledgers, ingestion, checkpoints, custody, cases, holds, retention, disposition, queries, signed access requests, export bundles and recovery; `forge-ingestd`, `forge-evidence` and a synthetic test client; the crash matrix, a fuzz harness and a benchmark.
- Deliberately not executed: any change of the wire protocol; everything of Phase 2C; a real loss of power; any work in the lab.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual | Reconciliation |
|---|---|---|
| Collectors send signed batches over the network | Transport 1.0 carries no signature | Signed batches arrive as files with `forge-evidence ingest`. Over TLS only unsigned batches arrive, and only if the vault allows them |
| A copy of every refused batch in the quarantine | A copy only for the six reasons in which the bytes are evidence of a contradiction or an alteration | [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), section 3A |
| `derived_from` and `checkpoint_ref` on original records | Null | The released envelope keeps them for derived records: ADR-0040, section 5 |
| Opening the vault for one request must not verify all of it (ADR-0040 section 12.2; a MUST NOT in the merged access contract) | It verifies every log of the request's tenant, twice: a deviation from the contract | ADR-0040, section 15. The API is not connected to the vault until it is solved |
| Benchmarks with 100, 1,000 and 10,000 batches | Run on 2026-12-24 on the Mac, on the final code. 10,000 batches need a quota above the default of 2 GiB | [Evidence](../../evidence/phase-2b/README.md), section 10 |

## 3. Files changed, decisions, ADRs and requirements

- Code: `native/forge-forensics`, `native/evidence-integrity/{access,ledger,export}`, `native/event-processing`; an accessor for the key of a peer's certificate in `native/forge-sensor/{tls,transport}`; CI jobs in `.github/workflows/ci.yml`.
- Contracts: `packages/contracts/schemas/evidence`, `schemas/evidence-access`, `evidence-access/evidence-access-v1.md`, fixtures.
- Decisions: [ADR-0040](../../adr/ADR-0040-development-evidence-vault.md), adopted for development. [ADR-0007](../../adr/ADR-0007-evidence-semantics-and-integrity.md) has a note.
- Requirements: FR-FOR-002 to FR-FOR-006, NFR-FOR-003, FR-EVD-002 and FR-EVD-003 are In progress. None is Verified.

## 4. Commands and results

The [evidence record](../../evidence/phase-2b/README.md) has every result with its commit, the matrices of crash points, refusals and isolation, the kill test and the benchmarks. In short:

| Check | Result | On commit |
|---|---|---|
| Tests of the vault, the command line, the service and the tooling, on the Mac, without the crash matrix | 444 passed, 0 failed | `efe728c0` |
| Hosted jobs on Linux x86-64: GCC 13, Clang 18, AddressSanitizer, ThreadSanitizer, crash matrix under AddressSanitizer, fuzzing | 20 of 20 jobs passed; on `c755b9f7` one of them, which tests no code of the vault, only on its second attempt | `8cbff66b`, `4244b614`, `c755b9f7` and `22a86fd8`, which has the final code and tests |
| The real service ended with SIGKILL at random points, on the Mac | Twice, each with 6 seeds, 48 vaults and 1,200 kills, no breach: run 5 and, on the final code, run 6. Four earlier runs do not count; section 4A of the evidence record says why | programs of `8cbff66b` and of `ba81fd85` |
| Deliberate mistakes in ingestion, recovery, the logs and the service, in a throwaway copy | 83 mistakes: 67 noticed, 16 not noticed. Tests were added for 15 of the 16, and a repeat noticed those 15. None showed a defect of the product. Section 11 of the evidence record | `a9fd917a`, repeat on `efe728c0` |
| Crash matrix on the Mac | 31 passed, 0 failed | `efe728c0` |

`ba81fd85` is the last commit that changes code of the product.

## 5. Security, privacy and evidence impact

New trust boundaries: the TLS listener of `forge-ingestd` on the loopback address, the vault's directories, its keystore and anchors, and the signed access request. [Threat model](../../security/threat-model.md), section 10I, threats V-01 to V-15.

- The vault takes the tenant from the enrollment and applies its own case scope to every read and export. What the caller states about its rights never widens it.
- Nothing is deleted by itself. A disposition needs an expired period, no hold, a reason and an approval reference, and it is not erasure.
- **A bundle must not be exported for a case of a converted personal workspace yet.** The scope cannot limit the times that a source itself states ([ADR-0048](../../adr/ADR-0048-personal-workspaces.md)). The vault cannot recognize such a case, so the gateway has to refuse it.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| The kill test's script was changed four times after results | Known | None. The independent review found that no change can hide a loss of entries | |
| Independent review of the order of ingestion and of the integrity rules | Done on 2026-12-24 on `18409103`: no critical and no high finding. Its check of the corrections was done on 2026-12-25 | None | |
| A real loss of power | NOT RUN | A machine that may lose power | |
| The time to open a tenant grows in step with its batches: a query took 37 s at 10,000 batches of 100 records | Known, measured | The owner's decision on the design of ADR-0040, section 15 | |
| A bad batch holds up its stream | Known | A published minor version of the transport with an answer that says so | |
| One writer serves every tenant, and handshakes run one at a time | Known | Not needed for development | |

## 6A. Deferred capabilities review

The register's entries DC-EVD-008 and DC-EVD-010 to DC-EVD-017 belong to this phase. They are recorded in coordination records not yet published. The coordinating session keeps the register. This pull request adds one entry to it, on the owner's instruction of 2026-12-23: DC-EVD-018, an access call that never gets its lock leaves no custody record in the vault. The owner accepted that for development only; production needs a new decision of his. No other entry is changed. New limitations are in section 13 of the evidence record and in section 15 of ADR-0040.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. The lab was not used.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#34](https://github.com/officialjwise/AgentForge/pull/34), foundation | `f0bd3d4` | 17 of 17 jobs passed | Merge commit | `116a943` | Merged. Not accepted |
| [#39](https://github.com/officialjwise/AgentForge/pull/39), the vault | `56ee4384` | 20 of 20 jobs passed, one of them at its second attempt | Merge commit | `3bc977a1` | Merged on 2026-12-25 with the owner's authorization, after the independent review. Not accepted |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Durations of retention and who may place and release holds in production | Decide before Phase 9B | The vault keeps everything until then |
| May unsigned development batches stay enabled after Phase 2C? | No | Nobody can check who made them |
| Default quota of a vault (now 2 GiB) | Keep it for development | A record takes about 4 KB in the vault, by a trial with 400 records: room for about 500,000 synthetic records |

Decided since: the defaults of the export, **for controlled development only and not for production** (DEC-1D-212, recorded in coordination records not yet published). The redaction policy is `development-default` version 1, no approval reference is needed, and a batch only partly in the case stays withheld. The manifest names the withheld batches. The custody records in a bundle are not redacted.

## 10. Model and effort

The session that wrote Phase 2B changed its model during the work. The times are UTC and come from the session's own record; the co-author line of every commit of this branch agrees with them.

| From | Model | What was written with it |
|---|---|---|
| 2026-12-21 18:32 | Fable 5.2 | The review round of Phase 2A, which is merged. Before 2026-12-22 12:30 also planning notes for 2B and the first draft of ADR-0040, which was revised afterwards. No commit of this branch falls into that time |
| 2026-12-22 12:30 | Opus 5.6 | The contracts and rules of the foundation (merged with #34), the adoption of ADR-0040, and the vault up to `339cb87b`: every commit of this branch before the change below |
| 2026-12-23 16:17:50 | Fable 5.2. The owner switched the session | Every commit of this branch from `294e73e1` on |

**Commits made after the change of 2026-12-23 16:17:50 UTC**, oldest first:

| Commit | Time | Kind | What it changes |
|---|---|---|---|
| `294e73e1` | 16:41 | Code of the product, tests | The time limit of an access call counts from the receipt of the request (`access.hpp`, `access.cpp`, `access_door.cpp`) |
| `8cbff66b` | 16:41 | Documents | ADR-0040, evidence record, handoff, threat model, and one passage in the text of the access contract |
| `72637d40`, `0f8004dd`, `110f4b34` | 17:07 to 17:26 | Test tooling | The kill test of the real service, `tests/kill/kill_points.py`, in three versions |
| `4244b614`, `49daaf88`, `d64e20fe` | 18:11 to 18:54 | Documents | Evidence record and handoff: hosted results, the kill test, the time to open a tenant |
| `804006f0` | 19:16 | Code of the product, tests | The option `--time-limit-seconds` of `forge-evidence access`; the wait for a lock is part of the limit (`access_command.cpp`, `vault.hpp`, `vault.cpp`) |
| `054e9404` | 19:18 | Code of the product, test | A second entry point of the command-line tool that takes its sources from the caller (`evidence_tool.hpp`, `evidence_tool.cpp`), and the test that uses it |
| `ba81fd85` | 19:35 | Tests, one sentence of ADR-0040 | A third test of the wait for a lock |
| `e54fa6cf` | 21:54 | Merge | `main` at `8bb78c72`; three documents resolved by hand |
| `7d95dbee`, `b59787fe`, `c755b9f7` | 21:57 to 22:26 | Documents | Evidence record, ADR-0040, the module's README, and the entry DC-EVD-018 in the register of deferred capabilities |
| `c1afdf66`, `6505b291` | 22:33 to 22:35 | Documents | This section of the handoff |
| `ced4c50a` | 22:57 | Merge, made with a mistake | `main` at `67beed2a`. Three documents resolved by hand. **The commit carries the message of another change and left conflict markers in `CHANGELOG.md`**: a fourth conflict was overlooked, and a commit meant for one line of the phase index completed the merge. Not rewritten |
| `cca71d1d` | 22:59 | Documents | Resolves `CHANGELOG.md` and says in its message what the merge did |
| `94055297` | 23:02 | Documents | Evidence record: the hosted run on `c755b9f7` with both attempts. This handoff: the merge made with a mistake |
| `09d9dc83` | 23:36 | Merge | `main` at `67097abd`; no conflict |
| `a9fd917a` | 2026-12-24, 00:24 | Tests | Two tests of the ingestor, written after two deliberate mistakes were not noticed: the quota of the whole vault, and a duplicate of a batch whose writer never flushed. A first version of the second check failed for a fault of the test and was reworked before the commit. No code of the product |
| `5f9896b1` | 2026-12-24, 00:25 | Documents | Three rows of this table |
| `efe728c0` | 2026-12-24, 01:51 | Tests, test tooling | 13 tests for 15 of the 16 deliberate mistakes that the suite did not notice on `a9fd917a`, and an option of the test file system that leaves a file usable after a failure. One of the tests failed on its first run for a fault of the test and was corrected before the commit. No code of the product |
| `ebb5a313` | 2026-12-24, 02:36 | Documents | Evidence record: the third campaign of deliberate mistakes, the sixth run of the kill test, the results on `efe728c0`. This handoff and the changelog |
| `22a86fd8` | 2026-12-24, 02:36 | Merge | `main` at `fddf3a1e`; `CHANGELOG.md` resolved by hand, both sections kept |
| The commit that adds this row, and a merge of `main` after it | 2026-12-24 | Documents, merge | Evidence record: the benchmarks and the times to open at 100, 1,000 and 10,000 batches, the hosted run on `22a86fd8`. This handoff |

The commit that adds this section and every later commit of this branch are made with Fable 5.2 as well, unless a later handoff says otherwise. So are the runs dated after the change: the kill test of section 4A of the evidence record, the times to open a tenant, the results on `ba81fd85` and the run of the real programs with a held lock.

**This is not the independent review.** The owner asked for this record on 2026-12-23 and said that the author's own work does not count as that review (DEC-1D-261, recorded in coordination records not yet published). His allocation asks for a review by a fresh, read-only Fable session that wrote none of the vault. When this section was written it had not taken place; it did on 2026-12-24, after that. The reviewer shares its model with the author of the parts listed above, and should know that when it weighs them: three changes to the code of the product, the kill test and its six runs, the third campaign of deliberate mistakes with the 15 tests written after it, the benchmarks of 2026-12-24 and their reading, and the documents since `8cbff66b`.

## 11. Recommended next model and effort

`fable` `high` for the review of 2B. For 2C `fable` `high`, or `opus` `xhigh`.

## 12. Next-session instruction

> Read `CLAUDE.md`, `docs/planning/current.md` and this handoff. Finish Phase 2B: run what section 13 of the evidence record still names as not run, complete the evidence record, and bring the pull request of the vault through the independent review. It stays a draft until the owner authorizes its merge. Do not start Phase 2C before the owner has accepted 2B. The start instruction for 2C is in section 22 of `prompts/02c-provenance-timeline-verifier.md`.
