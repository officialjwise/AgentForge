# Phase 1D readiness report

| Field | Value |
| --- | --- |
| For | Daniel's final review and explicit merge authorization (DEC-1D-24) |
| Date | 2026-12-17 |
| Pull request | [PR #17](https://github.com/officialjwise/AgentForge/pull/17), `feat/forgesensor-transport-spool` into `main`, draft, **not merged** |
| Final code candidate | `f26a472` (code identical to `515b078`; later commits change documentation and evidence only) |
| Phase | 1D, ForgeSensor workload attribution, transport, encrypted spool and health. Phase 2 not started; no cloud resource created |

## 1. Summary

Phase 1D's code is complete for the agreed scope, including all of the 2026-12-17 decisions. It passes on the Mac, in CI on Linux x86-64 and in the non-root Linux lab, with sanitizers and fuzzing. Final-candidate results are in section 5.

**The phase is not ready to close.** Three of its acceptance items need live lab evidence, and none of the six live delivery runs of linux-validation.md 11.9 has been made yet:

- end to end;
- restart and receiver outage;
- detach and cleanup.

Each is a privileged loader run that Daniel runs himself. Section 12 gives the first command. Delivery capacity (DC-SEN-023) stays open by decision, with a proposed methodology.

**Recommendation.** Make the six live runs at `f26a472`. If they pass, merge PR #17 after a final CI check on its head; if one fails, fix and re-run before merging. Then hold the baseline Phase 1 gate review as a separate session.

## 2. Completed implementation

On the branch (60 commits over `main` up to `f26a472`), by component:

| Component | What exists | Location |
| --- | --- | --- |
| Workload attribution | Workload registry (configuration 1.2), `CgroupWorkloadResolver` with resolution method and confidence; `unknown` when not attributable | `native/forge-sensor/src`, `linux/src/cgroup_paths.cpp` |
| Lifecycle and health | `sensor_start`, `config_loaded`, `hook_status_change`, `loss_marker`, `heartbeat`, `sensor_stop` as sequenced events. Health 1.3 with spool and transport state and loss by stage. Heartbeats carry cumulative loss, so trailing loss is visible without the final summary | `src/`, contracts |
| Transport v1.0 | Framing, strict codec, batcher, backoff, receiver stream tracker; stream identity with a per-run nonce (DC-SEN-034) | `transport/`; [spec](../../packages/contracts/transport/sensor-transport-v1.md) |
| TLS | TLS 1.3 only, mutual authentication, collector identity in a URI SAN, development PKI | `tls/` |
| Encrypted spool | AES-256-GCM per record under per-segment keys, commit state, quarantine bounded by `max_quarantine_bytes` (P-2), loss markers and the loss ledger (P-1), terminal reserve (DC-SEN-036), segment format 2.0 | `spool/`; [format](../../native/forge-sensor/spool/FORMAT.md) |
| Sender | Spool to receiver, in-flight window, durable acknowledgments, settle on HELLO_ACK coverage (DC-SEN-027, conditional) | `sender/` |
| Test receiver | Loopback development receiver with a durable log, state and export version 2. A test tool, not an ingestion endpoint | `receiver/` |
| Delivery output and collector | Opt-in configuration 1.3; one-process composition; the stop drain and seal before `sensor_stop` (DC-SEN-036) | `delivery/`, `collector/`, `src/pipeline.cpp` |
| Linux loader | `forge_sensor_smoke --delivery-config` | `linux/tools/forge_sensor_smoke.cpp` |
| Lab harness | Delivery runs (`--delivery`, `--receiver-outage`, `--spool-full`), checker and reconciliation, capacity harness | `tests/lab/`, `tools/` |
| Contracts | Transport v1.0 draft, lifecycle 1.0, workload registry 1.0, health 1.3, process event 1.2, file and network 1.1, configuration 1.2 and 1.3 | `packages/contracts` |

## 3. Engineering decisions

| Decision | Status | Implemented in |
| --- | --- | --- |
| DC-SEN-034, per-run stream nonce | Approved (DEC-1D-16) | `34e188b`, test fix `6f1995e` |
| DC-SEN-036, stop drain and terminal reserve | Approved (DEC-1D-17) | `1749bdb` |
| P-1, loss ledger | Approved before Phase 2 (DEC-1D-18) | `a556fbb` |
| P-2, quarantine bound | Approved before Phase 2 (DEC-1D-18) | `7de0a00` |
| P-3, acknowledgment cost | To be measured in the capacity evaluation (DEC-1D-19) | Methodology |
| DC-SEN-027, HELLO_ACK coverage as durable acknowledgment | Conditional (DEC-1D-20). It takes effect when Daniel accepts the demonstration | Portable demonstration `917a130`; live: the receiver-outage run |
| DC-SEN-023, delivery capacity | Open (DEC-1D-21) | [Methodology](../operations/capacity-evaluation-methodology.md) proposed |
| Configuration 1.3 defaults | For review (DEC-1D-22) | [Review](../operations/collector-config-1.3-review.md) |
| Earlier 1D decisions | DEC-1D-01 to DEC-1D-12 | [decisions.md](decisions.md) |

ADR-0023 records these as amendments and stays Proposed until the boundary review accepts it with the live results.

## 4. How each 2026-12-17 requirement is met

**DC-SEN-034:**

| Requirement | How it is met | Test |
| --- | --- | --- |
| Recovery and replay preserved | Spooled batches keep their original nonce. A restarted run draws a new one | `delivery_runtime_test.cpp`, sender tests |
| Stream uniqueness | (collector, boot, epoch, nonce) | `ARestoredStateDirectoryCannotTurnANewRunIntoDuplicates`: with the nonce fixed it fails, with 4 duplicate settlements |
| Duplicate detection | Range classification per four-part stream | Stream tracker and receiver tests |
| Backward compatibility | Transport v1.0 is an unreleased draft, so the change is made in place. State, export and segment formats are versioned (2, 2, 2.0), and an older version is refused, not misread | Format, state and export tests |

**DC-SEN-036:**

| Requirement | How it is met | Test |
| --- | --- | --- |
| Shutdown cannot block indefinitely | Drain and seal bounded by `drain_deadline_ms`; stop takes at most two deadlines | `StopRecord.IsNotWrittenWhenTheDrainMissesItsDeadline` |
| Final loss includes the queue's outcome | `sensor_stop` is built only after the queue is empty and the sink sealed | `StopRecord.CountsTheLossOfEveryEventBeforeIt` |
| Reserve genuinely available | 16 KiB that ordinary batches never use. The largest final set measured is 12,272 bytes | `SpoolSink.TheLargestFinalRecordsFitTheTerminalReserve`, `SpoolSink.OrdinaryBatchesLeaveTheTerminalReserveFree` |
| Explicit failure semantics | Timeout means no `sensor_stop` and `stop_drain_timeout`. A failed append is counted, and is `spool_loss_unrecorded` if the ledger fails | Lifecycle and spool tests |
| No false clean-shutdown record | As above | `StopRecord.*` |
| Ordering and integrity preserved | Records still pass through the same sequencer, batcher and authenticated spool | All existing tests pass |
| Scenarios | Normal shutdown; spool exhaustion (scenario G: one `sensor_stop` that counts the whole spool loss); receiver outage (scenario B); timeout; abrupt termination (crash test B, scenario C) | Library test and crash test |

**DC-SEN-027 (the condition):**

| Requirement | Evidence |
| --- | --- |
| Coverage survives a receiver crash and restart | `BatchStore.RecoveredCoverageIsNeverBelowAcknowledgedNorAboveSubmitted`, at every failing operation, torn write and crash mode |
| Collector never discards uncommitted evidence | `SenderTest.CoverageEndingInsideABatchSettlesOnlyTheBatchesBelowIt`. Mutation check: settling on `first_sequence <= coverage` makes it fail |
| Process level | The crash test kills the receiver between storing and acknowledging |
| Live | Receiver-outage run (pending) |

**P-1 and P-2:** see the register, DC-SEN-024 and DC-SEN-025, and the tests named there.

## 5. Validation results

Categories are kept separate: portable tests on the Mac, Linux compile-and-test and fuzzing in CI and in the non-root lab, and live kernel runs (none yet).

| Check | Environment | Commit | Result |
| --- | --- | --- | --- |
| Portable tests | Mac, Apple clang 17, `dev` | `515b078` code | 808/808 |
| Clang 18 syntax pass, all units in the Mac database | Mac, Homebrew LLVM 18 | `515b078` | 138 units, 0 warnings |
| clang-tidy, every C++ file changed since `6821463` | Mac | `515b078` | 0 findings (Linux-only `forge_sensor_smoke.cpp`: CI only) |
| Lab: Linux tests (GCC 13), ASan and UBSan, TSan, fuzz replay, 6 × 60 s campaigns, benchmarks | Lab, non-root, one job | `f26a472` | **PASS**: 830/830, 830/830, 818/818, 820/820, 0 artifacts (section 5.1) |
| CI, 13 jobs | GitHub Actions, Linux x86-64 | `f26a472` | **PASS**: 13 of 13, run 50106688299 (section 7) |
| Live delivery runs (11.9) | Lab, privileged loader, run by Daniel | `f26a472` | **NOT RUN** |
| Capacity with the integrated path | Lab | n/a | **NOT RUN** (DC-SEN-023 open) |

### 5.1 Final candidate

Evidence README section 8; files in `docs/evidence/phase-1d/lab-runs/checks-f26a472/`, digests checked against the lab originals.

| Check | Result |
| --- | --- |
| Lab run | `20261217T165919Z-f26a472`, 2026-12-17 16:59:19 to 17:11:35 UTC, clean detached checkout, ended `checkout unchanged`. Build directories reused incrementally from earlier runs |
| Linux build and tests (GCC 13) | 830/830 |
| AddressSanitizer and UBSan | 830/830 |
| ThreadSanitizer | 818/818, including the test that reported the OpenSSL race at `6f1995e` |
| Fuzz replay | 820/820 |
| Fuzz campaigns, 6 × 60 s | 0 crash, leak, timeout or out-of-memory artifacts; between 108,554 (`spool_segment`) and 777,613 (`raw_event_parser`) executions per harness |
| Microbenchmarks, spool benchmark smoke | Ran, exit 0. Medians in evidence section 8; a single run is not a performance figure |
| CI | 13 of 13 jobs, run 50106688299 (section 7) |

These are compile, test and fuzzing results. No hook was loaded and nothing ran privileged.

### 5.2 Earlier runs, kept with their commits

Evidence README sections 5 to 7:

| Commit | Result |
| --- | --- |
| `6821463` | Lab: 815/815, ASan 815/815, TSan 803/803, fuzz 805/805, clean campaigns |
| `917a130` | Lab build failed: a missing nonce initializer, caught by GCC and by CI's Clang 18 but not by Apple clang 17. Fixed in `6f1995e` |
| `12c5283` | CI: 9 of 13 jobs. The same compile error, plus two clang-tidy findings, fixed in `515b078` |
| `6f1995e` | Lab: 830/830, ASan 830/830, fuzz 820/820, clean campaigns. TSan 817/818, a race reported inside OpenSSL. Reproduced in 17 of 200 processes; 0 of 1,000 after the fix in `3046495` |

## 6. Actual Linux evidence

The Linux evidence this phase has:

- non-root build, test, sanitizer and fuzz runs in the ARM64 lab (kernel 6.8.0-155-generic) at `6821463`, `6f1995e` and `f26a472`;
- two indicative capacity sweeps, Debug build, at `422ac47` and `60fb75a` (evidence sections 1 and 2);
- the Phase 1C live results, which this phase builds on.

**No Phase 1D code has run with live hooks yet.** The loader's delivery mode is compiled and tested with the mock collector in its place. Live delivery evidence comes only from the 11.9 runs.

## 7. CI results and final commit

CI run 50106688299 on `f26a472` (`f26a47280c7fc02766760be741e55100b6a56c37`): **13 of 13 jobs passed**:

- native Linux builds and tests with GCC 13 and with Clang 18;
- ASan with UBSan, and TSan;
- 60 s fuzz smoke per harness;
- clang-format 18 and clang-tidy 18;
- benchmarks build and smoke run;
- x86-64 eBPF compile (compile only);
- `verify-ebpf-env` script;
- website and tokens;
- secret scan;
- license inventory.

The earlier run 50100624371 on `12c5283` passed 9 of 13; its failures were fixed in `6f1995e` and `515b078` (section 5.2).

The PR head moves past `f26a472` with the boundary documentation and evidence commit and its visibility-exception row. Those commits change no file under `native/` or `packages/`, which is checked before the push. They get their own CI run, and all 13 jobs must pass on the exact PR head before a merge.

## 8. Outstanding findings

| Finding | Severity | State |
| --- | --- | --- |
| The live delivery runs (end to end, signal, restart, receiver outage, spool full, file and network) | Gate | Not run; prepared; Daniel runs each |
| DC-SEN-023, delivery capacity on the integrated path | High | Open; methodology proposed; prerequisites P-a to P-g |
| DC-SEN-035, crash loss window, unmeasured | High | Visible (no `sensor_stop`), size unknown |
| `max_quarantine_bytes` (1 MiB) smaller than a segment (4 MiB): a damaged full segment stops the start | Medium | For decision (configuration review section 4) |
| DC-SEN-028, no ACK timeout | Medium | Open |
| DC-SEN-030, no certificate revocation | Medium | Open; development certificates only |
| Two collectors sharing one state directory (no lock) | Medium | Open; documented |
| DC-SEN-029, 031, 032, 033 | Low | Open |
| DC-SEN-018 and 019, privilege split and memory hardening | High and Medium | Deferred to their own slice, at the latest Phase 13 (DEC-1D-07) |

## 9. Known limitations

- **Hardware and kernel.** ARM64 lab only. x86-64 live is blocked (OD-05) until an approved environment exists.
- **Receiver.** The test receiver is a loopback development tool: no tenant, no evidence signature, no custody.
- **Keys.** Development key custody only: the spool and TLS keys sit next to the data.
- **Capacity.** Benchmarks vary up to about 2.6 times between runs on the same lab (evidence 7.2). No figure here is a capacity.
- **Power loss.** Crash consistency rests on fsync and the POSIX contract; no power-cut test was run.
- **TSan and OpenSSL.** The vcpkg OpenSSL is not TSan-instrumented, so TSan findings inside it are inconclusive either way.
- **Apple clang.** It misses some warnings GCC and Clang 18 report. The Clang 18 syntax pass is now part of the pre-push checks, but it does not cover Linux-only files.

## 10. Security findings

| Finding | Status |
| --- | --- |
| Silent loss after a restored state directory (DC-SEN-034, high) | Fixed on the branch by the stream nonce; regression test fails without it |
| Stop record could undercount or be dropped (DC-SEN-036) | Fixed on the branch; a timeout gives no false clean stop |
| Unmarked loss after the reserved marker slots (S-5) | Fixed on the branch by the loss ledger |
| Unbounded quarantine (S-6) | Fixed on the branch; availability trade-off for review |
| TSan report inside OpenSSL on concurrent first use of the generator | Avoided by an early draw; not shown to be a real race |
| Dependabot alert 1, `semver` 7.5.3 ReDoS (GHSA-rfgr-cjwv-66j6, medium) | On `main`, transitive in the explainer's Remotion tooling. The range-parsing functions are not called. Report only; override recommended in its own change ([review](../security/reviews/dependabot-semver-2026-12.md)) |
| Secret scanning | gitleaks over every pushed range: no finding. The visibility-exception log has a row for each push while the repository is public |

Threat model 1.2, section 10F, holds the full list (D-01 to D-12).

## 11. Product readiness assessment

| Area | Readiness |
| --- | --- |
| Correctness of delivery semantics (at least once, durable acknowledgment, dedupe, loss accounting) | Strong portable and CI evidence; live evidence pending |
| Loss visibility | Every loss stage counted, marked or ledgered. The objective of zero silent loss holds in the tested paths, except the crash window (visible, unmeasured) |
| Capacity | Unknown on the integrated path. No lossless claim beyond measured rates |
| Security posture | Mutual TLS, authenticated encryption at rest, strict decoding, fuzzed parsers. Development key custody and no revocation keep it short of production |
| Operability | Health 1.3, lifecycle events, export and checker tooling; configuration defaults are proposals |
| Production readiness | **Not production-ready**, and not claimed: key custody, privilege split, revocation, capacity, x86-64 and the ingestion endpoint (Phase 2B) are outstanding |

## 12. Recommended next steps

1. **Live runs (Daniel, privileged, one at a time, at `f26a472`)**, in this order:
   1. smoke;
   2. signal;
   3. restart;
   4. receiver outage;
   5. spool full;
   6. file and network.

   First command:

   ```bash
   ssh -t agentforge-lab 'cd ~/src/AgentForge && git rev-parse --short HEAD && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke --delivery'
   ```

   The lab checkout is already at `f26a472`. Claude validates each run's outputs before asking for the next.
2. **Owner decisions.**
   - Accept or reject the DC-SEN-027 demonstration after the receiver-outage run.
   - The `max_quarantine_bytes` option.
   - The configuration 1.3 defaults as development defaults.
   - The capacity methodology and its prerequisites.
   - The Dependabot override.
3. **Merge** PR #17 after the live runs pass and CI passes on the final head.
4. **Baseline Phase 1 gate review**, a separate session (DEC-1C-32).
5. **Post-integration capacity evaluation** (DC-SEN-023, P-3, DC-SEN-035), when Daniel schedules it, on the lab first.

## 13. Proposed Google Cloud integration point

**Where:** after the PR #17 merge and the baseline Phase 1 gate review, and before Phase 1E-3 and Phase 2B. **What:** an isolated, short-lived x86-64 Linux validation environment for ForgeSensor. It serves two uses:

1. **x86-64 live validation** (OD-05, NFR-SEN-003): the Phase 1B, 1C and 1D lab runs repeated on x86-64. That includes the x86-64-only hooks (`open`, `creat`, `unlink`, `rename`), so the support matrix can name x86-64 as validated from real evidence.
2. **The x86-64 half of the capacity evaluation**: the same methodology, reported separately from the ARM64 lab and never pooled with it.

**Shape, for a later approval (nothing is provisioned):**

- one or two Compute Engine VMs running Ubuntu 24.04 LTS;
- no external services;
- access through an identity-aware method rather than open SSH;
- synthetic workloads only;
- a separate project with a budget alert and a hard teardown date.

The approval must name account, project, region, machine types, duration, spending limit and teardown (DEC-1D-14). Credentials never enter the repository or the VM image.

**A governance point to settle first:** CLAUDE.md names AWS as the first cloud provider for the product. Using Google Cloud as a validation environment does not change the product's provider. It should still be recorded as an owner decision, or as an amendment to the environment inventory, before first use, so the two do not read as conflicting.

## 14. What Daniel is asked to do

1. Run the six live delivery runs at `f26a472`, one at a time, when ready.
2. Decide the items in section 12, step 2.
3. After the live runs and CI pass: authorize the merge of PR #17, or name what is missing.
