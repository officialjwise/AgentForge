# Phase 1D readiness report

| Field | Value |
| --- | --- |
| For | Daniel's pre-merge review (DEC-1D-59), and later his explicit merge authorization (DEC-1D-24) |
| Date | 2026-12-20, revised after the publication of `3b531c8`, CI run 50598207631 and the ShellCheck correction (DEC-1D-92 to DEC-1D-95). Before that: 2026-12-19, after P10, committed locally and not pushed (DEC-1D-86 to DEC-1D-91). Before that, after the clean candidate's local build and checks (DEC-1D-78 to DEC-1D-85). Earlier the same day: after the targeted live run and DEC-1D-72 to DEC-1D-77. Earlier revisions: 2026-12-18, after DEC-1D-61 to DEC-1D-71 and the non-root lab validation; 2026-12-18 at `8f12c3a`; 2026-12-17, before the live runs |
| Pull request | [PR #17](https://github.com/officialjwise/AgentForge/pull/17), `feat/forgesensor-transport-spool` into `main`, draft, **not merged**. Its pushed head was `a5898c1` until 2026-12-20, then `3b531c8` (evidence section 21) |
| Live-run commit | `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`: all six live runs, CI 13 of 13 (run 50112913433), lab build byte-identical to the tested `f26a472` (evidence section 9) |
| Merge candidate | Final engineering candidate `fc23fa2` (`fc23fa2a3727a17ab4ca616042dc261bac11b74c`) and the documentation and evidence commits after it. **Not pushed**: no CI has run on it. Built and tested in the lab without privileges (evidence section 18.6). The targeted live run that DEC-1D-62 requires **passed and is accepted within its scope** (DEC-1D-72, evidence section 19). The 28 local commits are not pushed as they stand: a clean candidate on `a5898c1` is proposed ([publication strategy](phase-1d-publication-strategy.md), DEC-1D-75). **Publication candidate:** `publish/phase-1d` on `a5898c1`, code head `da0c3bd`, built locally and not pushed (evidence section 20) |
| Phase | 1D, ForgeSensor workload attribution, transport, encrypted spool and health. Not complete. 1D-P, 1E and Phase 2 not started; no cloud resource created |

## 1. Summary

- **All six live runs ran at `a5898c1`** (2026-12-17 and 2026-12-18), each executed by Daniel and verified independently (section 3). Five passed the harness; run 5 failed it on a harness defect (DC-SEN-039). All six are now accepted within their demonstrated scopes: runs 1, 3, 5 and 6 earlier, runs 2 and 4 by DEC-1D-61.
- **The pre-merge engineering is done locally:**
  - in `8f12c3a`: the corrected harness, scenario C1, I-1 in the test receiver, DC-SEN-038 and the revalidation of the six runs;
  - after DEC-1D-61 to DEC-1D-71:
    - the scenario ledger for test execution integrity (DEC-1D-64);
    - DC-SEN-043, workload verification in `signal` and killed runs, with runs 2 and 3 revalidated (DEC-1D-63);
    - the C1 mapping (DEC-1D-65);
    - the ADR-0023 loss-ledger correction and DC-SEN-044 (DEC-1D-66).
- **The non-root lab validation found one defect, now fixed.** At `77b715e`, one test failed in the lab's clean checkout: the revalidation test needed the local-only loader logs. The fix is `fc23fa2`. At `fc23fa2` the lab's Linux suite passes 869 of 869 and the build is byte-identical to `77b715e`'s. The eBPF objects are byte-identical to those of the live runs (evidence section 18.6).
- **No production code changed after `a5898c1`.** The changes are to the loader's summary, test tools, lab tools, tests and records (section 7).
- **The clean publication candidate is built locally** (DEC-1D-78 to DEC-1D-80; [strategy](phase-1d-publication-strategy.md) section 16; evidence section 20). `publish/phase-1d` on `a5898c1`, option A, not pushed.
  - Its code equals `fc23fa2`'s outside the test gating.
  - The Mac checks pass in public mode (exactly the two approved skips) and in strict private mode (none).
  - In the lab its build could not match `fc23fa2`'s recorded artifacts: the lab's unattended upgrades replaced the compiler, binutils and libbpf on 2026-12-19, after the targeted run. Under one toolchain the candidate and `fc23fa2` build byte-identically (37 of 37), and the executable code of the recorded build is unchanged.
  - The lab tests of the candidate are not run, pending Daniel's decision (evidence section 20.5).
- **The phase is not complete.** Still open:
  - Daniel's decision on the lab revalidation after the toolchain change (evidence section 20.5) and his approval of the rule 2 text (strategy section 16.7);
  - the push, and CI on the final head;
  - acceptance (section 16) and the merge.
- **The targeted `restart --delivery` run at `fc23fa2` passed** (2026-12-19), executed by Daniel and verified read-only against the pre-registered criteria: killed exit 137, restarted exit 0, two attributed streams, summary 1.2 and receiver summary version 2 live, clean detach. Accepted within its scope (DEC-1D-72; evidence section 19). It did not exercise a live backlog replay: the spool was empty at the kill.
- **This is not performance acceptance.** The six runs and C1 are functional validation of small synthetic workloads. Functional correctness and backlog recovery establish no throughput capacity. Still open, and measured in Phase 1D-P, which is planned and not started (DEC-1D-58):
  - delivery capacity (DC-SEN-023);
  - the historical 20,000 events/s result with about 60 % loss (H-0);
  - the crash window (DC-SEN-035).

**Recommendation.** Follow the sequence in section 13:

1. Daniel approves or changes the publication strategy.
2. The clean candidate is built and revalidated locally.
3. The push, separately authorized.
4. CI on the exact head.
5. His acceptance and merge decision.

## 2. Phase 1D acceptance matrix

Per DEC-1D-60 principle 7, there are four separate classes of acceptance. "Shown" means for the tested workloads, on the ARM64 lab, kernel 6.8.0-155-generic, and nothing more.

### 2.1 Functional items

| Item | Evidence | State |
| --- | --- | --- |
| Live kernel collection with workload attribution through the delivery path | Runs 1 to 6 | Shown live |
| Lifecycle records and health in one sequenced stream | Runs 1 to 6 | Shown live |
| Mutual TLS transport, encrypted spool, durable acknowledgment, receiver reconciliation | Runs 1 to 6 | Shown live |
| Stop by signal | Run 2 | Shown live |
| Restart on an existing spool, crash visible as an incomplete stream | Run 3 | Shown live. The replay of a persisted backlog was not shown live; there was none at the kill (DC-SEN-037) |
| Replay of a known persisted backlog after a crash | Scenario C1, mock collector and test receiver | Implemented locally. PASS on the Mac and in the lab (Linux, without privileges, also under ASan and TSan); not in CI; not verified (section 4) |
| Receiver outage; HELLO_ACK coverage settles a stored, unacknowledged batch | Run 4 | Shown live (an outage of about 81 ms, no backlog). DC-SEN-027 provisionally accepted (DEC-1D-40), still conditional |
| Spool exhaustion with loss markers and a stop record | Run 5 | Shown live within its scope. DC-SEN-024 and DC-SEN-036 stay open |
| File and network metadata delivered | Run 6 | Shown live for the hooks available on ARM64; the x86-64-only hooks are not covered |
| Kernel detach and cleanup | Runs 1 to 6 | Shown live; detach checks clean in every run |
| Harness correctness | DC-SEN-039 and the session-end checks of DEC-1D-26 | Implemented locally; lab tests pass. Passed live in the targeted run at `fc23fa2` (evidence section 19); not verified until CI |
| Workload verification in `signal` and killed runs | DC-SEN-043 (DEC-1D-63) | Implemented locally; runs 2 and 3 pass it on copies. Passed live in the targeted run at `fc23fa2` (evidence section 19); not verified until CI |
| Test execution integrity | The scenario ledger (DEC-1D-64) | Implemented locally; passes on the Mac (bash 3.2) and in the lab (bash 5.2); not in CI |
| 64-bit values as decimal strings in the collector summaries | DC-SEN-038 | Implemented locally. The loader compiled in the lab, without privileges. Passed live in the targeted run at `fc23fa2` (evidence section 19); not verified until CI |
| CI on the final head | 13 jobs | **Not run**: needs the clean candidate and an authorized push |

### 2.2 The four classes

| Class | What it asks | State |
| --- | --- | --- |
| Product readiness | Can it ship as a supported product? | **No, and not claimed.** Outstanding: development key custody, no certificate revocation (DC-SEN-030), no privilege split (DC-SEN-018), a test receiver instead of an ingestion endpoint (Phase 2B), x86-64 live not validated (OD-05), configuration defaults still proposals (DEC-1D-22) |
| Forensic reliability | Does the evidence say truthfully what was observed, lost and delivered? | **Partly shown.** In the tested paths, every loss stage is counted, marked or ledgered, and integrity holds end to end. Open: an authoritative loss account for an investigator (DC-SEN-040, decided for Phase 2A, not implemented), counter decreases (DC-SEN-041), the crash window (DC-SEN-035), exact accounting in some marker-exhaustion cases (DC-SEN-024), the stop record when the spool stays full (DC-SEN-036). Ground truth comes from small workload manifests, not from an independent observer at scale (DEC-1D-60 principle 2) |
| Research validity | Is each result reproducible, preserved and honestly bounded? | **Good for functional claims, with gaps (section 9).** The originals are preserved with lab digest lists. Runs 3 to 6 had independent checkers written before the run. Every run's limits are stated. Each scenario ran once |
| Performance capacity | What rate is loss-free, under what conditions? | **Not assessed.** No figure in Phase 1D is a capacity. DC-SEN-023, P-3 and H-0 go to Phase 1D-P |

## 3. The six live runs: four classifications each

The results are kept apart as DEC-1D-45 and DEC-1D-54 require. "Lab check" is the Phase 1B checker; "delivery" is the harness's delivery checks.

| Run | Scenario | Original harness at `a5898c1` | Independent verification | Integrity | Corrected harness at `8f12c3a` | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| 1 `20261217T194259Z` | `smoke --delivery` | PASS: lab check 52, delivery 16 | `session-end-check.jq`, 10 of 10 (written after the run, for its review) | 23 files match the lab digests | PASS | Accepted within scope (DEC-1D-25) |
| 2 `20261217T200839Z` | `signal --delivery` | PASS: lab check 40, delivery 16 | `session-end-check.jq`, 10 of 10; `workload-detail-check.jq`, 8 of 8 | 23 of 23 | PASS; at `77b715e` also the complete `signal` set, lab check 53 | Accepted within scope (DEC-1D-61) |
| 3 `20261217T203223Z` | `restart --delivery` | PASS: killed exit 137, restarted exit 0, delivery 23; lab check not run by design | `session-end-check-restart.jq` (written before the run), 11 of 11; `workload-detail-check.jq`, 8 of 8 | 27 of 27 | PASS; at `77b715e` also the killed mode, 39 passed, 1 note | Accepted within scope (DEC-1D-39) |
| 4 `20261217T214942Z` | `smoke --delivery --receiver-outage` | PASS: lab check 52, delivery 18 | `session-end-check-outage.jq` (written before the run), 11 of 11 | 27 of 27 | PASS | Accepted within scope (DEC-1D-61): recovery of the receiver's stored batch and the observed acknowledgment coverage; not power-loss durability, operating-system crash resilience or recovery of every possible backlog. DC-SEN-027 stays provisional (DEC-1D-40) |
| 5 `20261218T094947Z` | `smoke --delivery --spool-full` | **FAIL**: lab check 54, delivery 17 of 19. Preserved | `session-end-check-spoolfull.jq` (written before the run), 24 of 24 | 27 of 27 | PASS; earlier 19 of 19 at `991cc67` | Accepted within scope, without a repeat (DEC-1D-45) |
| 6 `20261218T124646Z` | `file-net --delivery` | PASS: lab check 101 and 1 note, delivery 16 | `file-net-delivery-check` (written before the run, `ecda25b`), 47 of 47 | 26 of 26 | PASS | Accepted within scope (DEC-1D-54) |

Run 5's two failing lines were false negatives of the harness (DC-SEN-039). Its original FAIL is its record of execution and is never changed. The corrected harness's counts are in evidence section 17.2. What the revalidation does not re-establish (execution-time facts, privacy markers, per-session attribution for v1 receiver summaries) is listed there.

## 4. Scenario C1 (DC-SEN-037)

The full record is in evidence section 17.3. Scenario C of `collector_crash_test.sh`, on the Mac, PASS in three consecutive runs and in the full suite:

- **The backlog.** An audit independent of the spool library established it before the kill: 6 batch records, sequences 1 to 44, all unsettled, one stream.
- **The kill.** SIGKILL gave exit 137, and the backlog was unchanged after it.
- **Recovery.** The restarted collector delivered exactly that backlog:
  - the same batch IDs and payload SHA-256s;
  - in order;
  - with the killed run's identity;
  - acknowledged;
  - stored once.
- **A third start** resent nothing.
- **Negative cases.** C1 fails when it cannot establish the backlog: a reachable receiver, a tampered record and an empty state directory each fail at the backlog step.

**Limits.**

- C1 empties the crash window by design, so it does not measure DC-SEN-035.
- A process kill says nothing about an operating-system crash, a power failure or a storage failure.
- It uses the mock collector and the test receiver.
- It has not run in CI.

**Since `310b948`** the test prints and asserts the mapping of the backlog:

- six spool records, each one sealed batch, holding sequences 1 to 44: 42 data events (14 fixture records × 3) and 2 lifecycle records, `sensor_start` and `config_loaded`;
- the batches hold 8, 8, 8, 8, 8 and 4 records.

Evidence section 18.4 has the terms, the mapping and how payload digests, stream identity, ordering and acknowledgment coverage were verified (DEC-1D-65). C1 also passed in the lab, under ASan and TSan too (evidence section 18.6).

## 5. Harness correction and regression results

All results below are on the Mac at `8f12c3a`, without privileges (evidence section 17.4).

| Check | Result |
| --- | --- |
| `ctest --preset dev -j 2` | 836 of 836 |
| `delivery-lib.test.sh`: scenarios A to H, including the session checks, the reset rule of DEC-1D-57 with its refusals, summary 1.1 and 1.2 and the 2^53 + 1 boundary | PASS with jq 1.8.1 and 1.7.1 |
| `revalidate-preserved-runs.test.sh`: 6 positive copies, 17 targeted mutations each failing on its own line, a wrong profile refused, originals unchanged | PASS with jq 1.8.1 and 1.7.1 |
| `delivery-health.test.sh` | 174 of 174 with jq 1.7.1 |
| Receiver, lab check and spool audit unit tests | In the 836 |
| clang-tidy 18, clang-format 18, shellcheck as CI runs it, the portability check, Prettier | Clean |
| gitleaks over the staged commit | No leaks |
| **Not run** | CI; compiling the Linux-only loader; sanitizers and fuzzing on this commit; any lab build; any privileged run |

**After DEC-1D-61 to DEC-1D-71**, on the Mac at `fc23fa2` (evidence sections 18.2 to 18.6):

| Check | Result |
| --- | --- |
| `ctest --test-dir build/dev -j 2` | 847 of 847 |
| Scenario ledger self-test: 17 scenarios, the here-document pattern included | PASS under `/bin/bash` 3.2 |
| The incident, reproduced on a copy of `delivery-lib.test.sh` | Detected: scenario D began and never ended, E to H never began, the wrapper fails |
| DC-SEN-043 unit tests (`LabCheckSignal`, `LabCheckKilled`) and the 10 workload-defect copies of runs 2 and 3 | PASS; each defect fails its own line |
| Runs 2 and 3 revalidated with the workload checks | PASS: 77 and 70 PASS lines, no FAIL line; the originals unchanged. jq 1.8.1 and 1.7.1 gave identical output |
| The revalidation test against a `git archive` export of the committed evidence, without the local-only loader logs | PASS (the clean-checkout case of section 6) |
| clang-tidy 18 on the changed C++, clang-format 18, shellcheck as CI runs it | Clean |
| gitleaks on each staged commit; over `a5898c1..fc23fa2` | No leaks |
| **Not run** | CI; any privileged run |

## 6. Validation results by commit

| Check | Environment | Commit | Result |
| --- | --- | --- | --- |
| Lab: Linux tests (GCC 13), ASan and UBSan, TSan, fuzz replay and campaigns | Lab, non-root | `f26a472` | PASS: 830/830, 830/830, 818/818, 820/820, no artifacts (evidence section 8) |
| CI, 13 jobs | GitHub Actions, Linux x86-64 | `f26a472`, `a5898c1` | PASS 13 of 13 on each (runs 50106688299 and 50112913433) |
| Build equivalence | Lab | `a5898c1` against `f26a472` | Byte-identical (evidence section 9) |
| Live delivery runs | Lab, privileged loader run by Daniel | `a5898c1` | Section 3 |
| Pre-merge engineering | Mac | `8f12c3a` | Section 5 |
| Lab, without privileges: Linux tests (GCC 13), the CI script tests, the harness on the lab's copies of the six runs, ASan and UBSan, TSan, fuzz build and corpus replay | Lab | `77b715e` | **FAIL**: 868 of 869 Linux tests, the same single failure in every suite (868/869, 856/857, 858/859); no sanitizer or fuzzer report. The failing test needed the loader logs, which are not in Git. Everything else PASS (evidence section 18.6) |
| Lab, without privileges: Linux tests, build digests, the changed test under ASan and TSan | Lab | `fc23fa2` | **PASS**: 869 of 869. All 37 artifacts byte-identical to `77b715e`'s. The changed test passes under ASan and UBSan and under TSan, with the sanitizer builds configured as in pass 1. A first attempt at the sanitizer rebuild was stopped: the session's script re-ran CMake without `CC`/`CXX`, so vcpkg began building the dependencies with GCC (evidence section 18.6). Evidence and checkout unchanged |
| CI | GitHub Actions | `8f12c3a` to `fc23fa2` and the records commits | **NOT RUN** (needs a push) |
| Targeted live run, `restart --delivery` | Lab, privileged loader run by Daniel | `fc23fa2` | **PASS** (2026-12-19): lab check killed mode 39 passed, 0 failed, 1 note; delivery 39 PASS; independent checks 11 of 11 and 8 of 8. Accepted within scope (DEC-1D-72; evidence section 19) |
| Capacity with the integrated path | Lab | n/a | **NOT RUN** (DC-SEN-023, Phase 1D-P) |

## 7. What changed after the live runs

| Kind | Change | Effect on earlier evidence |
| --- | --- | --- |
| Production libraries (`src`, `include`, `spool`, `sender`, `transport`, `tls`, `collector/src`, `linux/src`, `ebpf`, `mock`) | **None** since `a5898c1` | None |
| Contract documentation | D-1 and D-2 in `sensor-transport-v1.md` (`6f06486`), approved documentation only | None |
| Lab tool: the Linux loader | Summary 1.2: decimal strings in its `delivery` block | Its binary differs from `a5898c1`'s; the libraries it links do not. The six runs stay valid for `a5898c1` |
| Test tool: the development receiver | I-1, summary version 2 with session records | As above |
| Test tools and tests | Mock collector summary 2, lab check, spool audit (new), harness libraries and run scripts, C1, regression and revalidation tests | None on the runs; they evaluate them again (section 3) |

**Targeted live run.** Required before the merge (DEC-1D-62); made by Daniel on 2026-12-19 and passed, accepted within its scope (DEC-1D-72, evidence section 19). Evidence section 18.7 assessed what it had to cover:

- the changed loader, in the killed and the restarted process;
- the receiver's session records and the attribution of the killed session (DEC-1D-57);
- the lab check's killed mode.

The eBPF objects and the libraries are byte-identical to those of the live runs, so their live evidence carries over. The other five profiles are validated with the corrected harness only on preserved evidence. The command and the pass criteria are in evidence section 18.8.

**Local commits.** The branch is 28 commits ahead of `origin` after the review, plus the records of 2026-12-19. The publication review (private record, not published: D2) lists them. They are not pushed as they stand (DEC-1D-75).

## 8. Outstanding findings and their disposition (DEC-1D-69)

**Columns.** Each finding gets five answers, kept separate:

- **Merge**: does it block the Phase 1D merge?
- **Phase 1**: does it block the baseline Phase 1 acceptance (DEC-1C-32)?
- **Release**: does it block a production release?
- **Deferred**: is it a deferred engineering requirement?
- **Research**: is it a research limitation?

**Status of these answers.** A decision is cited where one exists. "Proposed" marks Claude's proposal where none exists; Daniel confirms or changes it. Nothing here closes, downgrades or waives a finding. Each stays in the register until its criterion is met (DEC-1D-60 principle 5).

| Finding | Severity | State | Merge | Phase 1 | Release | Deferred | Research |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DC-SEN-023, delivery capacity on the integrated path, with H-0 (the historical 20,000 events/s run with about 60 % loss) | High | Open; unresolved (DEC-1D-58) | No: stays open at the merge (DEC-1D-27) | No: stays open at the gate review, which states it as unresolved (DEC-1D-27) | **Yes**: a measured, owner-accepted operating envelope; a stated delivery capacity before 1E-3 | Yes: Phase 1D-P slices 3 to 6 | Yes: no capacity claim; functional runs and backlog recovery establish no throughput |
| DC-SEN-035, crash loss window | High | Visible, unmeasured. Whether a record was lost at run 3's kill is undetermined | No (DEC-1D-27) | No: measured in 1D-P.6, after the gate | **Yes**: bounded and measured | Yes: 1D-P.6 | Yes: the loss at a kill is unknown |
| DC-SEN-040, authoritative loss accounting | High | Decided for Phase 2A to 2C (DEC-1D-55); not implemented | No | No | **Yes**: before evidence is used for investigations | Yes: Phase 2A to 2C | Yes: no loss total is authoritative yet; summing surviving notices is not a total |
| DC-SEN-024 (P-1), exact accounting when markers cannot be written | High | Implemented on the branch; not verified. The ledger's replay, overflow and write-failure paths were tested portably, not live | No beyond CI on the final head | No. Verified on `main` before Phase 2 (DEC-1D-18) | **Yes** until verified, the ledger paths included | No | Yes: live evidence covers only the path without a ledger entry |
| DC-SEN-018, privileged loader separated from processing | High | Deferred, at the latest Phase 13 (DEC-1D-07) | No | No | **Yes** | Yes | No |
| DC-SEN-027, HELLO_ACK coverage as durable acknowledgment | Medium | Provisionally accepted (DEC-1D-40); stays provisional (DEC-1D-61) | Proposed: no. Provisional acceptance stands unless Daniel decides otherwise | Proposed: **yes**. A final acceptance or rejection by the gate review, because it defines what a durable acknowledgment means | **Yes**: confirmed semantics; no power-loss or operating-system crash durability shown | No | Yes: one run, one process crash, an outage of about 81 ms |
| DC-SEN-036, stop record with a full spool | Medium | Implemented on the branch; run 5 within its scope. A stop while the spool stays full has not run live | No beyond CI | No | **Yes**: until shown live or in a system test | Yes: the live case | Yes |
| DC-SEN-037, persisted backlog replay | Medium | C1 implemented locally; lab tests pass | **Yes**: mandatory before the merge (DEC-1D-57). CI on the final head and Daniel's acceptance outstanding | No beyond the merge | No | No | Yes: a process kill, the mock collector, the window empty by design |
| DC-SEN-039, harness verdict defect | Medium | Fixed locally; lab tests pass | **Yes**: CI and acceptance outstanding | No | No | No | No |
| DC-SEN-041, a counter decrease gives no notice | Medium | Recorded; not approved (DEC-1D-55) | No | No | Proposed: **yes**. A regression of a cumulative loss counter must be visible before production | Yes | No |
| DC-SEN-043, workload verification in `signal` and killed runs | Medium | Implemented locally (DEC-1D-63); runs 2 and 3 revalidated; lab tests pass | **Yes**: CI on the final head; its first live use, the targeted run, passed (evidence section 19) | No | No (test tool) | No | Yes: a loss after the last health report cannot be judged after SIGKILL |
| DC-SEN-044, cryptographic authentication of the loss ledger and commit state | Medium | Registered for the Phase 2A architecture review with OD-07 (DEC-1D-66) | No: documentation correction only | No | **Yes**: an authenticated design, or an accepted residual risk with key custody decided | Yes | Yes: integrity claims cover accidental damage only |
| DC-SEN-025 (P-2) with the open `max_quarantine_bytes` default (1 MiB against 4 MiB segments) | Low (P-2); Medium (the default) | P-2 implemented on the branch; the default is open (configuration 1.3 review, section 4) | Proposed: no, unless Daniel decides the default before the merge | Proposed: **yes**. The default decided by the gate review | **Yes** | Yes: the decision | No |
| DC-SEN-026 (P-3), cost of durable acknowledgments | Medium | Measurement approved for 1D-P (DEC-1D-19) | No | No | **Yes**: measured | Yes: 1D-P | Yes: unmeasured |
| Configuration defaults: the four decisions of the configuration 1.3 review, section 6 (development defaults until measured; the quarantine bound; the fixed 16 KiB terminal reserve; `drain_deadline_ms` 2000) | Medium | Open: proposals only (DEC-1D-22) | Proposed: no. They are documented development defaults | Proposed: **yes**. Daniel's four decisions recorded by the gate | **Yes**: production values follow measurement and an owner decision | Yes | Yes: no default is a measured value |
| DC-SEN-028, no acknowledgment timeout | Medium | Deferred pending review; target the Phase 1D boundary review, at the latest the Phase 2 ingestion design | No | Proposed: no, with Daniel's decision at this boundary to defer it to the Phase 2 ingestion design | **Yes** | Yes | No |
| DC-SEN-030, no certificate revocation | Medium | Deferred pending review | No | No | **Yes**: before any non-development certificate | Yes | No |
| DC-SEN-019, memory hardening | Medium | Deferred, at the latest Phase 13 (DEC-1D-07) | No | No | **Yes** | Yes | No |
| Two collectors sharing a state directory (no lock; the remainder of DC-SEN-034) | Medium | Open | No | No | **Yes** | Yes | No |
| Dependabot alert 1, `semver` 7.5.3 ReDoS (GHSA-rfgr-cjwv-66j6) | Medium | Open on `main`; transitive in the explainer's Remotion tooling; the range-parsing functions are not called ([review](../security/reviews/dependabot-semver-2026-12.md)) | No: not in this branch | No: not ForgeSensor | Proposed: **yes** for any release that ships that toolchain; resolved by an override in its own change, on Daniel's authorization | Yes | No |
| DC-VAL-001, realistic AI engineering workloads | n/a | Recorded (DEC-1D-60 principle 3) | No | No | **Yes**: validation on realistic workloads | Yes: 1D-P and later | Yes: every result so far is a small synthetic workload |

**Resolved since the earlier revision.**

- The ADR-0023 wording: corrected in `77b715e`, and cryptographic authentication registered as DC-SEN-044 (DEC-1D-66).
- Runs 2 and 4: accepted (DEC-1D-61).
- The clean-checkout failure of the revalidation test: found by the lab at `77b715e`, fixed in `fc23fa2`.

**Low findings.** DC-SEN-029, 031, 032, 033 and 042 (I-2) are unchanged and outside DEC-1D-69's scope: they stay open in the register. DC-SEN-038 (Low) is implemented locally; its first live use, the targeted run, passed (evidence section 19); CI is outstanding.

## 9. Evidence and reproducibility gaps

- **BTF digest.** It was measured on 2026-12-18 after runs 5 and 6, on their boot. For runs 1 to 4 it is inferred from the unchanged kernel package, not measured (backup proposal section 5.1).
- **libc6.** Automatic updates upgraded it from 2.39-0ubuntu8.12 to 8.13 on 2026-12-09, after Phase 1C and before every Phase 1D build and run. They are still enabled in the guest, so its state can change unrecorded between sessions; disabling them is a privileged change and Daniel's decision (backup proposal section 5.2).
- **Daniel's transcripts.** They were read during review and are not preserved as files.
- **Privacy markers.** The markers were never written to a file. The lab check's marker results stand only as recorded at execution time.
- **Run 4.** `run-summary.txt` does not record r1's exit status; the harness's own line in `delivery-check.txt` does. Later runs record it.
- **Receiver summaries.** The runs wrote version 1, with no per-session attribution. DEC-1D-57 accepts this for the preserved runs.
- **Home path.** `delivery/collector.json` of each of the six runs names the lab user's home path (retention inventory section 4). It is in local commits already, so a sanitized copy now cannot keep it out of a push without a history rewrite, which is not allowed. This is Daniel's decision in the publication review (private record, not published: D2).
- **Loader logs.** They stay local and in the lab (DEC-1D-49). A clean checkout therefore cannot verify 7 of the files listed in the runs' digest lists. The revalidation test counts them as absent and reports that (`fc23fa2`); where they are present they are verified.
- **Single runs.** Each scenario ran once, on one ARM64 guest: runs 1 to 4 on one boot, runs 5 and 6 on another (DEC-1D-48).
- **The merge candidate.** The Linux-only loader was compiled and its non-privileged tests run in the lab at `77b715e` and `fc23fa2`, byte-identical between them. Its first live use, the targeted run of 2026-12-19, passed (evidence section 19). A live backlog replay has not been observed in any run.
- **Backups.** None are independent yet. The backup proposal is agreed, and no backup has been executed (DEC-1D-56).

## 10. Known limitations

- **Hardware and kernel.** ARM64 lab only. x86-64 live is blocked (OD-05) until an approved environment exists.
- **Receiver.** The test receiver is a loopback development tool: no tenant, no evidence signature, no custody.
- **Keys.** Development key custody only: the spool and TLS keys sit next to the data.
- **Capacity.** Benchmarks vary up to about 2.6 times between runs on the same lab (evidence 7.2). No figure here is a capacity.
- **Power loss.** Crash consistency rests on fsync and the POSIX contract; no power-cut test was run.
- **TSan and OpenSSL.** The vcpkg OpenSSL is not TSan-instrumented, so TSan findings inside it are inconclusive either way.
- **Apple clang.** It misses some warnings that GCC and Clang 18 report. The Clang 18 syntax pass does not cover Linux-only files.

## 11. Security findings

| Finding | Status |
| --- | --- |
| Silent loss after a restored state directory (DC-SEN-034, high) | Fixed on the branch by the stream nonce; regression test fails without it. Live runs consistent |
| Stop record could undercount or be dropped (DC-SEN-036) | Fixed on the branch; a timeout gives no false clean stop |
| Unmarked loss after the reserved marker slots (S-5) | Fixed on the branch by the loss ledger |
| Unbounded quarantine (S-6) | Fixed on the branch; availability trade-off for review |
| TSan report inside OpenSSL on concurrent first use of the generator | Avoided by an early draw; not shown to be a real race |
| Dependabot alert 1, `semver` 7.5.3 ReDoS (GHSA-rfgr-cjwv-66j6, medium) | On `main`, transitive in the explainer's Remotion tooling. The range-parsing functions are not called. Report only; override recommended in its own change ([review](../security/reviews/dependabot-semver-2026-12.md)) |
| Secret scanning | gitleaks over every pushed range: no finding. The visibility-exception log has a row for each push while the repository is public. Over the unpushed range `a5898c1..fc23fa2` (25 commits): no finding. Over all history: one finding, the synthetic demonstration token public since Phase 1C (`f67b288`), recorded in the log on 2026-12-08 (publication review (private record, not published: D2)) |
| The spool audit tool reads plaintext payloads with `--payloads` | Documented for test spools only; it is never linked into a product binary |

Threat model 1.2, section 10F, holds the full list (D-01 to D-12).

## 12. Remaining pre-merge blockers

1. **The publication strategy** (DEC-1D-75): approved with option A, the `collector.json` digests withheld and the no-reply address (DEC-1D-78, DEC-1D-79, DEC-1D-82). The exact rule 2 text: approved with amendments (a) and (b) and applied locally in P10 (DEC-1D-87, DEC-1D-88; strategy section 16.7).
2. **The clean candidate,** built locally from `a5898c1` (evidence section 20):
   - code identical to `fc23fa2` outside the test gating: done;
   - Mac checks in both modes and the reachability checks: done;
   - the 37 lab artifacts byte-identical to the recorded build: **not achievable** after the lab's toolchain upgrade. Equivalence is shown under one toolchain instead (evidence section 20.3), approved within its scope (DEC-1D-86);
   - the lab tests of the candidate at `5706e65`: PASS in both modes (evidence section 20.8).
3. **Push authorization.** The repository stays public (DEC-1D-73), so a push publishes. P10, with the visibility-exception rows, is committed locally; the push row stays Pending until the push (DEC-1D-88). Before the push: gitleaks over the range, the blob scan and the reachability checks, on the final head. **2026-12-20:** `3b531c8` pushed after those checks; the correction `8c5e687` and its records commit are authorized for one more push (DEC-1D-92), not yet performed when this is written.
4. **CI.** All 13 jobs must pass on the exact pushed head, with the skip-set check. On `3b531c8`, run 50598207631: 12 of 13, the Verify-eBPF-env job failing at ShellCheck 0.9.0's SC2119 (evidence section 21.3); the six CTest jobs pass with exactly the two approved skips. Open: 13 of 13 on the corrected head.
5. **Acceptance** after CI: section 16.
6. **Merge authorization** (DEC-1D-24).

The targeted live run is no longer a blocker: it passed and is accepted (DEC-1D-72). The configuration defaults do not block the merge unless Daniel says so (section 8).

## 13. Proposed sequence

1. **Strategy approval.** Daniel approves the publication strategy or names changes.
2. **Local implementation:** the branch rename and the candidate commits P1 to P9 (strategy sections 2 and 3), then the Mac and lab revalidation (sections 7 and 8) and the reachability checks (section 12), recorded as evidence. **Done on 2026-12-19, except the lab tests** (evidence section 20). Lab artifacts did differ from `fc23fa2`'s. The cause was the lab's toolchain, not the candidate: under one toolchain the two build identically, and the executable code is unchanged. A new live run is therefore not proposed. The minimum lab revalidation of evidence section 20.5 is proposed instead. It ran later the same day and passes in both modes (evidence section 20.8; DEC-1D-86).
3. **The push,** separately authorized: P10 with the approved amendment and log row, then `git push origin publish/phase-1d:feat/forgesensor-transport-spool`, a fast-forward, no force.
4. **CI on the pushed head.** 13 of 13 required. A failure is fixed in a new commit, and CI runs again on that head.
5. **Daniel's acceptance and merge decision.** If he authorizes the merge: squash-merge PR #17 bound to the verified head SHA, and record the merge SHA.
6. **Then, each separately authorized:**
   - the baseline Phase 1 gate review (DEC-1C-32);
   - Phase 1D-P.0;
   - Phase 2A.

## 14. Google Cloud and Windows

Nothing is provisioned or accessed.

- **Google Cloud.** It is the planned x86-64 validation environment (DEC-1D-30, DEC-1D-37). The CLAUDE.md environment inventory now lists it and the Windows machine (C-5, DEC-1D-58), so the earlier governance question is settled. Each use needs an authorization naming account, region, scope, duration, spending limit and teardown.
- **The Windows machine.** It is the planned host for 1D-P.8a and 8b, after the merge, the Phase 1 review and 1D-P.0 (DEC-1D-36). Its role in the evidence backup is in the private record (DEC-1D-56, public version). It is not accessed until a separate authorization.

## 15. What Daniel is asked to do

1. **Approve the exact rule 2 text** and its log row ([strategy](phase-1d-publication-strategy.md), section 16.7), or name changes. **Decided 2026-12-19:** approved with amendments (a) and (b) (DEC-1D-87); P10 committed locally (DEC-1D-88).
2. **Decide the lab revalidation** after the toolchain change (evidence section 20.5): the proposed minimum (CTest of the candidate's fresh build in both modes, non-root), or the alternative. **Done 2026-12-19:** the minimum ran and passes (evidence section 20.8); the equivalence assessment is approved within its scope (DEC-1D-86).
3. **The lab's unattended upgrades:** keep them, or turn them off yourself (it needs `sudo`). **Decided 2026-12-19:** they stay enabled; toolchain reproducibility becomes a 1D-P requirement (DEC-1D-89).
4. **Authorize the push, or not:** the fast-forward of the reviewed P10 head to `feat/forgesensor-transport-spool`. **Done 2026-12-20:** `3b531c8` pushed; the correction's push authorized (DEC-1D-92).
5. **Confirm or change the proposed dispositions** of section 8, in particular those marked "Proposed":
   - DC-SEN-027 at the Phase 1 gate;
   - the configuration defaults;
   - DC-SEN-028;
   - DC-SEN-041;
   - the Dependabot alert.
6. **The sender counters of summary 1.2** (evidence section 19.6): decided, no change before the merge (DEC-1D-83); the residual risk is DC-SEN-045.
7. **After CI:** accept or reject the items of section 16, then authorize or decline the merge.

## 16. Final acceptance recommendations (DEC-1D-76)

All are recommendations. Each acceptance waits for CI on the exact final head, and each is within the demonstrated scope only.

| Item | Recommendation | What the evidence shows | What stays open |
| --- | --- | --- | --- |
| Scenario C1 (DC-SEN-037) | **Accept after CI** | A persisted backlog of 6 spool records (sequences 1 to 44), established before the kill by the independent spool audit, is delivered after a SIGKILL and restart exactly once, byte for byte, in order and under the killed run's nonce, before the new epoch; a third start sends nothing settled; the negative cases fail (section 4, evidence sections 17.3 and 18.4) | It is the mock collector and a process kill, not a live run. No live run has replayed a backlog: the spool was empty at the kill in runs 3 and 7. Not shown: operating-system crash, power loss, storage faults (DC-SEN-035 is separate) |
| DC-SEN-038 | **Accept after CI** | Summary 1.2 and the mock collector's summary 2 write the stream epoch, last sequence and losses as decimal strings, tested at 2^53 + 1 and 2^64; live in run 7 | The sender's 15 counters stay JSON numbers (evidence section 19.6), unchanged before the merge (DEC-1D-83). Their safe range is assumed, not enforced: DC-SEN-045 |
| DC-SEN-039 | **Accept after CI** | The flag fix and the corrected harness: run 5 passes on its copy, its original FAIL preserved; the regression fixtures fail the defect; 39 delivery checks pass live in run 7 | — |
| DC-SEN-043 | **Accept after CI** | The complete `signal` set (run 2 on its copy: 53 passed) and the killed mode (run 3 on its copy: 39 passed and 1 note; run 7 live: 39 passed, 0 failed, 1 note), with the independent workload check agreeing, 8 of 8; ten workload-defect copies each fail their own line | A loss after a killed run's last health report cannot be judged (DC-SEN-035) |
| Corrected harness (DEC-1D-26, DEC-1D-59) | **Accept after CI** | Session-end checks per profile, decimal summaries, per-session records and the scenario ledger: the six preserved runs pass on copies with their originals unchanged, and run 7 passes live | The other five profiles have not run live with it |
| Targeted run | **Accepted** (DEC-1D-72) | Evidence section 19 | As DEC-1D-72 |

**Necessary engineering corrections.**

- No product or lab-tool correction is needed for the merge.
- Two test-only changes were needed for the clean public candidate and are made in P7 (`75e413f`):
  - the private-evidence test gating with its CI skip-set check (option A);
  - the strict local-evidence mode, which closes the one weakness of the clean-checkout exception (strategy sections 6, 14 and 16.4).
- Nothing else is proposed. Phase 1D scope is not extended (DEC-1D-76).
