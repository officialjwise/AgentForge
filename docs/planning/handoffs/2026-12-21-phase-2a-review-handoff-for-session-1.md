# Handoff for Session 1: Phase 2A review, corrections and open checks

| Field | Value |
|---|---|
| From | Session 3 (Phase 2A), 2026-12-21 |
| To | Session 1, which owns the lab, the schedule and the shared records; and Daniel |
| Worktree and branch | `~/Desktop/AgentForge-worktrees/feat-2a-evidence-envelope`, `feat/2a-evidence-envelope`, base `c3edd9b`, no upstream |
| Validation commit | `738a4b4529ddc958966c11b4818bef3d2398ff69`: all code, contracts, ADRs, the evidence record and the Linux runbook |
| Branch tip | The commit that adds this file, one after the validation commit. It changes nothing else |
| State | Local only. Not pushed, no PR, no hosted CI, not merged (DEC-1D-116). **The 2A gate is open** |
| Earlier handoff | [2026-12-21-phase-2a-evidence-envelope-integrity.md](2026-12-21-phase-2a-evidence-envelope-integrity.md), written at `cb9e2b0`. It still applies except where section 4 of this file corrects it |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

## 1. What you need to do, in short

1. **Schedule the Linux run** when the VM is recovered and idle: [docs/evidence/phase-2a/linux-validation-runbook.md](../../evidence/phase-2a/linux-validation-runbook.md), on the validation commit, in its own checkout `~/src/AgentForge-2a`. It has never been executed on Linux. This session did not start the VM and did not connect to the lab.
2. **Answer seven contract questions** about the sensor side (section 6). They decide the stream-end design (C5) and three points of the health 1.4 mapping. Nothing was changed in your worktree or in `packages/contracts/schemas/sensor/`.
3. **Update the shared records** from section 8. This session edited none of them.
4. **Expect one easy merge** with your branch (section 7): a trial merge with `9268dd0` is textually clean.

## 2. Model record

| Work | Model | How this is known |
|---|---|---|
| Original implementation, `a74461f` to `cb9e2b0` | `opus`, Claude Code 2.1.337 | Verified by that session. The effort level "High" is owner-reported; the session could not see it |
| Review and corrections, `cadcaac` onward | Claude Fable 5.2 (`claude-fable-5-2`) | Verified from the session's system information after the owner's `/model fable`. The effort level "High" is owner-reported |

The review commits end with `Co-Authored-By: Claude Fable 5.2`; the six earlier commits end with `Claude Opus 5.5` and were not rewritten. No subagent, no other session and no further model change (DEC-1D-118).

## 3. Results, kept apart

### 3.1 Original implementation (unchanged record)

Mac only, as recorded in the [evidence](../../evidence/phase-2a/README.md), sections 1 to 6. Nothing here was rerun or restated by the review except where 3.3 says so.

| Check | Revision | Result |
|---|---|---|
| Native tests | `5379b42` | PASS, 78 of 78 |
| Contract tests and typecheck | `5379b42` | PASS, 237 of 237 |
| clang-format 18, clang-tidy 18 | `46c5bf3` | PASS, 66 findings fixed |
| Portability script, licenses, secret scan | `5379b42` | PASS |
| Benchmarks | `d23d9c1` | Recorded, no targets. They describe `d23d9c1` only |
| ASan with UBSan | `d23d9c1` | BLOCKED: built; ASan deadlocks at start-up before `main` on this Mac (REC-0B-08). No test ran |
| UBSan | `d23d9c1` | No result: it exists only in the combined preset |
| TSan | none | BLOCKED, not attempted |
| libFuzzer, 600 s per harness | sources at `46c5bf3` | PASS **without sanitizers**: 34,651,186 and 35,407,267 executions, no artifact |
| Linux, hosted CI, `actionlint` | | NOT RUN |

### 3.2 Review findings

Eight findings. Each was written as a test first; the output before any correction is in [docs/evidence/phase-2a/review/failing-before-fix.txt](../../evidence/phase-2a/review/failing-before-fix.txt) (five tests, four failed). The full table, with requirement, location, observable result and impact, is section 7.2 of the evidence record.

| ID | Finding at `cb9e2b0` | Corrected in |
|---|---|---|
| R1 | An envelope with altered `metadata` passed the check against its signed record | `4d67f43` |
| R2 | `canonicalize` accepted built values above the profile's 1 MiB limit | `bcc6ed2` |
| R3 | In historical mode, a later revocation turned "unverifiable" into a warning for a retired or expired key | `d1f9a58` |
| R4 | A declared sequence gap could give verdict `pass` when warnings were allowed | `48e8eec` |
| R5 | The envelope schema called both time-uncertainty fields source-asserted, though two reasons are ingestion's | `a578dcf` |
| R6 | The envelope schema accepted a numeric time bound on a null event time | `a578dcf` |
| R7 | `retire_key` defaulted to a 24-hour grace; the earlier handoff said there was no default | `d1f9a58` |
| R8 | The TypeScript reference did not recompute chain and policy outcomes; it only checked the generator's reports for schema and count arithmetic | `a578dcf` |

Confirmed sound and left alone: canonical bytes against RFC 8785 (with the section 3.2.3 example), the strict parser and its limits, tagged hashing, the Merkle code against RFC 9162, Ed25519 against the RFC 8032 vectors, key IDs, the chain rules, checkpoint consistency, and the dependent labelling of the local anchor. The 11 chain scenarios and 13 policy scenarios have the outcomes the prompt requires; a second, independent computation now agrees with all 24.

### 3.3 Corrections and what was rerun

No golden vector changed: `packages/contracts/fixtures/evidence` is still tree `c71a8e8bc2cd3e6834abb01639adedfe22ca2f47` (128 golden files) and the fuzz corpus `c706a28fdbbef0e96b63daf2b503a780954fbf28` (68 inputs). No reason code, status or severity of an existing scenario changed.

Two released snapshots were repinned, because they have not left this branch and ADR-0026 section 3 allows it before the first merge:

| Snapshot | Old pin | New pin |
|---|---|---|
| `evidence/released/envelope.v1.0.schema.json` | `403cb06f…446b` | `0673899b06650238b2362fb26e185a1266b8b46036693febf97d773825b8e639` |
| `evidence/released/verification-report.v1.0.schema.json` | `142c435b…7173` | `a9af5e480dac70bf7a009bc2fcfbb93110636d57c6ed12ab49d5de8a05d3b809` |

Rerun on the reviewed tree (`a578dcf`; later commits change documents only), on the Mac:

| Check | Result |
|---|---|
| Native tests | PASS, 83 of 83 (78 and 5 new) |
| Golden vectors: `--check`, and a full regeneration compared by per-file SHA-256 | PASS, 128 and 68 files identical |
| Contract tests, typecheck | PASS, 243 of 243 (237 and 6 new); typecheck exit 0 |
| prettier, clang-format 18 on all 51 files, clang-tidy 18 on the 8 changed translation units | PASS |
| Portability script, licenses, secret scan | PASS |
| Each intermediate commit on its own | NOT RUN: only the final tree was built and tested |
| Benchmarks, fuzzing, sanitizers | NOT RUN in the review. The earlier outcomes of 3.1 stand, tied to their revisions |

### 3.4 Open Linux and CI checks

| Check | Status | Where it runs |
|---|---|---|
| Build, 83 tests, 128 golden files on Linux `aarch64` | NOT RUN | Lab, runbook section 4 |
| ASan with UBSan, 83 tests | NOT RUN | Lab, runbook section 6; hosted `native-sanitizers` |
| TSan, the concurrency test (and the other 79 unit tests) | NOT RUN | Lab, runbook section 7; hosted `native-sanitizers` |
| 600 s of sanitizer-backed fuzzing per harness | NOT RUN | Lab, runbook section 8 |
| Contract tests on Linux | NOT RUN | Hosted `web` job; in the lab only if Node is already there |
| x86-64, `evidence-fuzz-smoke`, `actionlint` | NOT RUN | Hosted CI, after a push is authorized |

A clean lab run is a local `aarch64` result. It does not stand in for hosted CI, and the two are reported separately.

## 4. Corrections to the earlier handoff

- Section 9 said of the retirement grace: "there is no built-in default". That was wrong at `cb9e2b0`: `retire_key` defaulted to 24 hours. It is true from `d1f9a58`: the grace is an explicit argument, and 24 hours is the named development-only constant `kDevelopmentRetirementGraceSeconds`.
- Section 3 and the evidence record said the TypeScript side "recomputes every vector independently". For chain and policy scenarios it did not, until `a578dcf`.
- Its "For the coordinator" list (items 1 to 12) still applies. Section 8 below adds to it.

## 5. Decisions taken from Daniel's message of 2026-12-21, and where they are recorded

| Direction | Recorded in | Implemented |
|---|---|---|
| Ed25519 stays the collector baseline | ADR-0025 section 1 | Already so; policy v1 allows nothing else |
| A 24-hour development-only retirement grace, with explicit semantics and boundary tests | ADR-0025 section 4A | `d1f9a58`; `PolicyTest.RetirementGraceBoundaries` |
| Revocation or suspected compromise takes precedence | ADR-0025 sections 4 and 4A | `d1f9a58`; `PolicyTest.RevocationTakesPrecedenceAndNeverImprovesAnOutcome` |
| Historical verification is separate from permission to sign | ADR-0025 section 4A | The verifier never grants signing permission; the collector's obligation is 2C's |
| KMS, the evidence account, Object Lock and a timestamp authority go to the Phase 9B review | ADR-0025 and ADR-0026 follow-ups | Nothing provisioned, bought or generated |
| Local anchors stay labelled dependent | ADR-0026 section 2 | Unchanged; a dependent anchor proves no time unless the policy allows it (tested in both implementations) |
| C5: support for design review; no wire change, no freeze | ADR-0026 section 5 | Design only |

These need decision IDs from the coordinator (section 8, item 3).

## 6. Coordination with the sensor contract

Read at `9268dd0` on `feat/sensor-gate-prerequisites` with `git show`; that worktree was not touched. The design text is ADR-0026 sections 4A and 5. Everything here is a proposal. No sensor schema, manifest or protocol was changed, and nothing is frozen. The time and health fields stay provisional under DEC-1D-120.

### 6.1 Health 1.4 and capability report 1.2 in evidence terms

| Your field | 2A reading |
|---|---|
| `hooks[].attachment_result`, `status` | History. Never the envelope's `coverage.hooks` |
| `hooks[].current_state`, `monitoring_active` | Current state. `coverage.hooks` lists only hooks observing now, and only when a signed record says so. Before 1.4: null, never "all active" |
| `delivery.drain_outcome` | The source's own account of how a run ended. Never evidence that the receiver holds everything. Null outside the stopped record means "not yet"; absent means not reported; `records_pending` `"0"` is exact and differs from null |
| `spool.previous_run_unclean`, `spool_previous_run_unclean` | A possible unrecorded loss: no range, no count, never added to a drop counter. False is not a claim that nothing was lost |
| Event `time_uncertainty_ns` | Rounded up to milliseconds, never down. Absent, null or `"0"`: the envelope's bound is null with a reason. After a pause the bound is unreliable, and no field says that no pause happened |

Health and capability reports are not stream records: unsigned, outside the chain. A health value is never copied into the envelope of another record.

### 6.2 C5: proposed names and owners

| Proposed member | Contract | Owner |
|---|---|---|
| `stream_end` on the `sensor_stop` record: `final` (true), `end_reason` (`stop`, `required_hook_failed`, `sequence_exhausted`, `error`), `records_unacknowledged` (decimal string or null) | Lifecycle event 1.1 | Session 1 |
| `previous_stream_end` on the first manifest of an epoch: `end_record_hash`, `end_sequence`, `shutdown` (`clean`, `unclean`, `unknown`), `drain_result`, `records_pending` | `batch-manifest` 1.1 | 2A |
| Building and signing that manifest in the collector | Collector integration | 2C |
| The receiver's conclusions and delayed records | Ingestion | 2B |
| Reason codes `stream_end_verified`, `stream_end_unclean`, `stream_end_mismatch`, `record_after_stream_end` | Verification report, appended when implemented | 2A |

The rule that holds the design together: a **verified missing range** comes only from sequence numbers between two signed bounds and always has an exact range; an **unclean-run warning** comes only from the next epoch's signed statement, never has a range or a count, and is raised even when no sequence is missing. Neither is converted into the other. A missing end event alone proves neither a loss nor a crash. ADR-0026 section 5.3 gives the receiver's conclusion for a clean shutdown, an incomplete drain, a crash with no end event, no next epoch, unknown history, delayed records and a legacy collector.

### 6.3 Questions for Session 1

1. Is `sensor_stop` always the last record sequenced in an epoch, also when a required hook fails and when the sequence is exhausted? Can a loss marker be sequenced after it during the drain?
2. Is `delivery.drain_outcome` written where the next run can read it, or only in the final health record?
3. Can the spool tell "run marker found open" from "no marker, or not readable"? Health 1.4 reports both as `previous_run_unclean` true.
4. A spool loss found at the start of epoch N+1 concerns epoch N. The design does not let a loss marker declare a range in another epoch. Is that acceptable for the sensor?
5. Where is each event's timestamp taken? If inside the kernel hook, the sensor's `observed_time_utc` could be the envelope's `event_time_utc`, with the sensor's bound next to it (option B in ADR-0026 section 4A). Today the golden envelopes carry a null event time for sensor events, and the bound stays in `metadata` only.
6. A sensor event may have a null `observed_time_utc`. The envelope and the conventions (section 9, "nullable: No") require a value. Which side changes? Until decided, ingestion must hold or reject such a record, never fill the field.
7. Should a lifecycle record carry current hook state when a hook detaches, so that current coverage is signed evidence and not only a health value?

## 7. Shared files and conflicts

A trial merge of this branch with `9268dd0` (`git merge-tree --write-tree`, which changes no branch and no worktree) is **textually clean**. Merge base `cc8c13363113`. It was not built or tested.

| File | This branch | Your branch at `9268dd0` | At integration |
|---|---|---|---|
| `packages/contracts/test/contract-compat.test.ts` | Eight evidence pins; two repinned in the review; the `schema_version` check skips evidence objects without that property | Two sensor pins added (`health.v1.4`, `capability-report.v1.2`) | Both additive, in different lines |
| `.github/workflows/ci.yml` | One job, `evidence-fuzz-smoke` | Two lines in another job | No overlap |
| `packages/contracts/package.json` | Exports for the evidence schemas | Not changed at `9268dd0` | Possible textual merge with 3A (Session 2) if it adds exports |
| `native/CMakeLists.txt` | The granted `add_subdirectory(evidence-integrity)` line | Not changed | None |
| `packages/contracts/fixtures/sensor/` | Read by the vector generator: the process, file, network and lifecycle event fixtures | Health fixtures only | The golden vectors do not depend on what changed. If a sensor **event** fixture changes later, `evidence_vectors --check` fails and the vectors must be regenerated and reviewed |
| `vcpkg.json`, `pnpm-lock.yaml`, root `package.json`, `.gitignore` | Not touched | | |

One thing to know about `.gitignore`: it ignores `*.log`, so the failing-test evidence is a `.txt` file.

Not touched by this session: `native/forge-sensor/`, `packages/contracts/schemas/sensor/`, every coordinator record, every other worktree, the lab.

## 8. For the coordinator: shared records

In addition to the earlier handoff's list.

1. **ADR-0007.** Sections 2 and 3 point to ADR-0024, ADR-0025 and ADR-0026 (as before). Add: the retirement grace and revocation precedence are ADR-0025 section 4A; a sequence gap is never a pass (ADR-0025 section 5); the document limit applies to built values, reports exempt (ADR-0024 section 1). ADR-0007 itself was not edited.
2. **ADR-0024 to ADR-0026.** All three stay Proposed and each has a "Review record (2026-12-21)" section. ADR-0025 gained section 4A. ADR-0026 gained section 4A and an expanded section 5; its sections 1 and 3 were corrected.
3. **Proposed decisions**, for IDs:
   - **P-2A-7:** Ed25519 is the collector baseline; another suite is policy v2.
   - **P-2A-8:** the retirement grace is explicit; 24 hours is development-only; the production value is open (2C or 9B).
   - **P-2A-9:** revocation takes precedence and never improves an outcome.
   - **P-2A-10:** a sequence gap, declared or not, never gives `pass`.
   - **P-2A-11:** KMS, the evidence account, Object Lock and a timestamp authority are reviewed in Phase 9B; nothing is provisioned before.
   - **P-2A-12:** C5 direction for design review: a signed end-of-stream event and a next-epoch reference to it (replaces P-2A-5's wording); no wire change yet.
   - **P-2A-13:** envelope 1.0 and verification report 1.0 were repinned before their first merge.
4. **`docs/api/conventions.md`**, section 9: `time_uncertainty_reason` names its author (source or ingestion); a null `event_time_utc` requires a null `time_uncertainty_ms`; the `observed_time_utc` question of 6.3 item 6.
5. **Threat model**, three more rows: stored metadata that differs from the signed event (detected, R1); a revocation used to soften an expired or retired key's outcome (closed, R3); a signed document larger than any strict reader accepts (closed, R2).
6. **Notices.** No dependency was added or changed by the review. The earlier request stands: the OpenSSL row in `THIRD_PARTY_NOTICES.md` should say that `native/evidence-integrity` links libcrypto (SHA-256, Ed25519).
7. **Register** (`deferred-capabilities.md`), new entries to consider: the stream-end contracts (C5); a sensor event with a null observed time; a loss marker whose declared range contains records that are present (a contradiction, for 2B to report); the production retirement grace; `stream_end_unclean` and the verdict.
8. **Traceability and `CHANGELOG.md`:** tests added (`Envelope.MetadataMustEqualTheSignedEvent`, `Canonical.RejectsBuiltValuesAboveTheDocumentLimit`, `PolicyTest.RetirementGraceBoundaries`, `PolicyTest.RevocationTakesPrecedenceAndNeverImprovesAnOutcome`, `Verdict.AGapIsNeverAPass`, and six TypeScript tests). NFR-FOR-001 stays Partial.
9. **`current.md`, `implementation-status.md`, `PHASE-INDEX.md`:** 2A implemented and reviewed locally, not merged, gate open.

## 9. Dependencies for 3B (evidence API) and for 2B

| Consumer | What it must take from 2A |
|---|---|
| 3B | A strict TypeScript parser and canonicalizer for `agentforge-jcs-1` (duplicate members, lone surrogates, the safe integer range, the size limits) before the API accepts or canonicalizes untrusted evidence. The test file's canonicalizer is a reference for trusted fixtures, not an ingestion parser |
| 3B | A verification report may exceed 1 MiB. Do not apply the document limit to reports |
| 3B | `status` and `reason` are the contract; `detail` is wording and may change. Reason codes are append-only |
| 3B | Evidence, batch and tenant IDs are lowercase only; 64-bit values are decimal strings |
| 3B | Generate clients from the repinned 1.0 snapshots (section 3.3). The time fields are still provisional |
| 3B and 2B | The verdict rule: any gap gives `incomplete`, whatever `allow_warnings` is. Null is unknown and is never shown as zero, empty or complete |
| 2B | Run `check_envelope_against_record` on every stored envelope; it now covers `metadata`. Check that a sensor event's own stream fields equal the record's ordering (ADR-0026 section 1) |
| 2B | Report a loss marker that contradicts the records present; apply the 4A rules; never fill a time |
| 2C | The collector signs nothing with a key from `retired_at_utc`; the manifest builder gets the `previous_stream_end` facts from the spool |

## 10. Unresolved decisions

| Decision | Who | Recommendation |
|---|---|---|
| The C5 contracts: lifecycle 1.1 `stream_end`, manifest 1.1 `previous_stream_end` | Daniel, after Session 1's answers | Adopt both; implement together |
| Does `stream_end_unclean` make the verdict `incomplete`? | Daniel | Open. For: the tail is unknown. Against: an epoch that once crashed could then never pass |
| Where the sensor's time bound belongs (option A or B), and a null `observed_time_utc` | Daniel, with DC-SEN-049 | B for kernel-hook events if Session 1 confirms where timestamps are taken; make the envelope field nullable unless the sensor guarantees a value |
| The production retirement grace | Daniel, at 2C or 9B | Decide when spool retention and the longest tolerated disconnection are known |
| OD-07: production anchor, KMS, evidence account, Object Lock, timestamp authority | Daniel, Phase 9B review | Deferred as directed |
| Status of ADR-0024 to ADR-0026 | Daniel | Accept after the Linux and hosted CI results |
| When this branch may be pushed | Daniel (DEC-1D-116) | After the lab run, so that CI is not the first Linux build |

## 11. Minimum remaining actions for 2A acceptance

1. Session 1 runs the Linux runbook on `738a4b4529ddc958966c11b4818bef3d2398ff69` and records each step with its label. Required to pass: build, 83 tests, 128 golden files identical, ASan with UBSan, the TSan concurrency test, 600 s of sanitizer-backed fuzzing per harness with no artifact.
2. Any finding from that run is fixed in this worktree, with the failing output kept, and the affected steps are run again.
3. Daniel authorizes the push for this branch. Hosted CI runs on the pushed head: `native-linux`, `native-sanitizers`, `native-fuzz-smoke`, `evidence-fuzz-smoke`, `web`, `native-format`, `native-lint`, `secrets`, `licenses`.
4. The coordinator updates the shared records (section 8 and the earlier list) and assigns the decision IDs.
5. The PR is merged under the repository policy, and the evidence record gets the Linux and CI rows.

Not needed for 2A acceptance: the C5 contracts, the open time-field points and the 9B choices. They must be recorded as open, and they are.

## 12. What this session did not do

No push, PR, hosted CI or merge. No amend, rebase or force operation. No VM start, no SSH to the lab, no change in another worktree. No new package, no `sudo`, no cloud access, no key generation. No edit to a coordinator record, a sensor schema or `native/forge-sensor/`. The scratch files of the review are outside the repository.
