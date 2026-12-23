# Phase 1D-P: Performance Engineering and Capacity Optimization, plan

| Field | Value |
| --- | --- |
| Status | **Approved workstream, planning record** (DEC-1D-27, 2026-12-17). Its decision matrix was decided on 2026-12-18 (DEC-1D-58): C-3, C-5 and C-6 approved, C-4 covered by DEC-1D-34, A-1 to A-12 approved for incorporation during 1D-P.0; standing principles added in section 13 (DEC-1D-60); toolchain and environment reproducibility added in section 14 (DEC-1D-89, 2026-12-19). Planning approval only. Nothing in it is implemented. Implementation starts only under its own approval, after the baseline Phase 1 gate review (sequence step 6) |
| Decisions | DEC-1D-27 (the phase), DEC-1D-28 (constraints), DEC-1D-29 and DEC-1D-36 (Windows), DEC-1D-30 and DEC-1D-37 (Google Cloud), DEC-1D-33 (structure: 1D-P.0, the 1D-P.8 split, ETW outside 1D-P), DEC-1D-34 and DEC-1D-35 (1E and Phase 2 dependencies), DEC-1D-38 (pending items), DEC-1D-15 (product and research alignment) |
| Companions | [capacity evaluation methodology](../operations/capacity-evaluation-methodology.md) (the starting point; amendments in section 6), [Windows compatibility assessment](windows-compatibility-assessment.md), [Google Cloud validation proposal](../operations/gcp-validation-proposal.md) |
| Written | 2026-12-17, during the Phase 1D live runs; separate from the frozen live-validation implementation `a5898c1` |

## 1. Objective and constraints

**Objective (DEC-1D-27).** 100% capture of eligible events within an explicitly measured and accepted operating envelope. Beyond the envelope, the sensor reports degradation and accounts for every measurable loss at its stage. How much code is optimized, and how, follows the evidence.

**Constraints (DEC-1D-28), restated as acceptance rules for every 1D-P change.** A change is rejected if it reaches its numbers by any of the following:

- dropping eligible events silently, reducing eligibility or sampling without approval;
- weakening encryption, integrity verification or attribution;
- hiding loss counters or removing durability guarantees;
- introducing an unbounded queue or unbounded memory or disk growth;
- disabling a security control or meaningful validation.

Profiling comes before optimization. Each optimization is recorded with six parts (template in section 7):

- its baseline;
- its hypothesis;
- the change;
- the measured result;
- regression findings;
- a rollback strategy.

**What 1D-P is not.**

- It is not Phase 1E: 1E's extended telemetry requirements (DEC-1C-27) are unchanged.
- It is not a redesign of the transport, the spool format or the evidence semantics. A change to any of these needs its own ADR and Daniel's approval.
- It does not set production thresholds. It produces measured curves from which Daniel decides the envelope.

## 2. Reconciliation with existing records

| Record | Effect of DEC-1D-27 |
| --- | --- |
| DEC-1D-12 (no Phase 1F yet) | **Superseded in part.** Its deferred question is answered: a dedicated phase exists, named 1D-P. Still in force: optimization scoped from measured evidence; DC-SEN-023 open; both sweeps preserved with their limitations |
| DEC-1C-31 (DC-SEN-023 investigation in Phase 1D) | Its content stands: what to measure, kernel and userspace loss kept apart, no silent default change. **Its placement changes:** Phase 1D delivered two baseline sweeps, the delivery path and the methodology. The integrated measurement (I1, I2) moves to 1D-P.3 |
| DEC-1C-27 (Phase 1E) | Unchanged. 1E-3 stays conditional on "overhead is measured" among other gates; 1D-P provides the measurement harness for it (conflict C-4) |
| DEC-1C-32 (baseline gate after 1D; 2A independent of 1E) | Unchanged. The baseline Phase 1 gate review runs after the Phase 1D merge and **before** 1D-P (DEC-1D-27 sequence step 5). It lists DC-SEN-023 as open and moved to 1D-P |
| DC-SEN-023 (sustained lossless delivery) | Stays open through the Phase 1D merge and the gate review. 1D-P.3 to 1D-P.6 are its investigation and remedy; 1D-P.9 is where Daniel accepts or rejects an operating envelope |
| DC-SEN-035 (crash loss window) | Measured in 1D-P.6 (restart under load), with methodology section 5 "Restart and replay". Live run 3 of Phase 1D shows the window's visibility, not its size |
| DC-SEN-036 (stop drain and terminal reserve) | Implemented in Phase 1D (`1749bdb`), live check in the spool-full run. 1D-P.6 measures the stop-drain duration at queue capacity |
| P-1, P-2 | Implemented in Phase 1D. 1D-P.6 exercises them under load (ledger growth, quarantine bound) |
| P-3 (acknowledgment cost, DC-SEN-026) | Measured in 1D-P.3 and profiled in 1D-P.4 (DEC-1D-19). Any coalescing change is a 1D-P.5 optimization with its own record |
| Capacity methodology | The starting point. Its prerequisites P-a to P-g are 1D-P.2. Its amendments are listed in section 6 and need Daniel's approval as a methodology revision |
| Phase 1 exit criteria (CLAUDE.md section 11) | Unchanged. "Recorded benchmarks" is met by what exists: microbenchmarks, two sweeps and the live delivery runs. The gate review states that integrated capacity is not yet measured and names 1D-P as where it will be |

## 3. Historical reference H-0

**The result that motivates the phase.**

- **Run and commit.** Run `20261208T163903Z-file-net-capacity` at `60fb75a` ([evidence](../evidence/phase-1d/README.md) section 2).
- **Configuration.**
  - Debug build at `-O0` with assertions.
  - `file-net-capacity` mode with JSON lines written to the event file, **not** the delivery path.
  - 4 MiB ring; queue of 4,096 records, drop-newest.
  - One run of 30 s, on a loaded host on battery.
- **Rate.** 20,000 opens/s requested, 19,999/s achieved.
- **Kernel.** 600,042 records numbered (600,037 file and 5 process), no reservation failure.
- **Userspace.**
  - The queue dropped 356,435 records and the sink accepted 243,607: about 40.6% captured and 59.4% lost.
  - Every loss was counted at the queue (`queue_overflow`); none was silent.
  - The consumer kept up with about 8,100 records/s.

**Comparison rules.**

- A later result is compared with H-0 only for the **same workload and configuration**: the same mode, output, ring, queue, duration, build type and environment class.
- A Release result is a different experiment from H-0, which was a Debug build. It is reported next to H-0, not as an "improvement" over it.
- The delivery path (I2) is a different system from H-0's file output. It gets its own reference curve.

**Question 1D-P.1 answers.** Does the current implementation improve, maintain or worsen H-0's behaviour under H-0's conditions? Answered by an A/B reproduction in one session:

- `60fb75a` against the Phase 1D merge commit;
- the same build type;
- interleaved repetitions.

## 4. Subphases

The owner's nine subdivisions are kept, with the three structural amendments Daniel approved on 2026-12-17 (DEC-1D-33): slice 1D-P.0, the split of 1D-P.8 into 8a and 8b, and native Windows telemetry outside 1D-P.

| Slice | Scope | Output | Environment | Approval needed before it starts |
| --- | --- | --- | --- | --- |
| 1D-P.0 (approved as a slice, DEC-1D-33) | Approve this plan, the methodology revision (section 6) and the decisions of P-g: pacing tolerance, repetition count after the pilot, whether B2 runs | Approved plan and methodology revision | None | Daniel |
| 1D-P.1 | Reproduce H-0 exactly, at `60fb75a` and at the merge commit, in Debug as H-0 was; add the Release build of both as separate series. Preserve H-0 and the reproduction with digests | "Improves, maintains or worsens" under H-0's conditions, with repetitions; a Release reference | ARM64 lab | Phase 1D-P implementation approval; each privileged run by Daniel |
| 1D-P.2 | Prerequisites P-a to P-g, plus the amendments' instrumentation (section 6): Release lab build with digests; `high_watermark` recorded per step; delivery latency (DC-SEN-031); spool commit-state counters (P-d); ground-truth manifests and the reconciliation tool; delivery mode in the capacity harness; generator-limited classification; resource sampling | A capacity harness that produces the methodology's identities and measurements | Mac (portable) and lab (non-root) | Implementation approval. Instrumentation changes product code (counters), so they go through review and CI like any change |
| 1D-P.3 | Integrated evaluation, I1 and I2, with B0 and B1 (B2 only if approved). Rate grid: 1,000, 5,000, 10,000, 20,000, 50,000, 100,000 events/s where the generator achieves them; bisection between the highest all-loss-free point and the lowest lossy one; the historical burst; W-mix concurrency | Capacity curves per configuration, record type and ring size, with every repetition; stage-by-stage loss attribution; P-3 measured | ARM64 lab | Each privileged step by Daniel |
| 1D-P.4 | Profiling of the bottlenecks found in 1D-P.3: CPU per thread, allocation, serialization, queue contention, spool writes and fsync, TLS, acknowledgment processing | A bottleneck report with evidence per hypothesis. No code change | Lab; Mac for portable microbenchmarks | Profilers that need privileges (`perf` with kernel events) or package installs need Daniel's approval first |
| 1D-P.5 | Optimizations derived from 1D-P.4, one record each (section 7) | Changes on a branch, each with before and after under identical conditions | Mac, lab | Each optimization that changes a default, a format, a semantic or a security property needs Daniel's approval; performance-only refactors follow normal review |
| 1D-P.6 | Regression, sustained load, bursts, bounded resources, recovery: long-duration stability (memory slope), outage and recovery under load, restart under load (DC-SEN-035 window size), stop drain at queue capacity (DC-SEN-036), spool exhaustion and the ledger (P-1), quarantine bound (P-2) | Sustained and recovery results; the crash-window size; regression suite results | Lab | Each privileged step by Daniel |
| 1D-P.7 | Google Cloud x86-64 Linux: the 1D-P.3 grid and the 1D-P.6 subset on a defined machine type, as a separate environment | x86-64 curves, never pooled with ARM64; x86-64 hook-mix differences recorded | Google Cloud ([proposal](../operations/gcp-validation-proposal.md)) | Separate authorization naming account, region, scope, duration, spending limit and teardown (DEC-1D-14, DEC-1D-30) |
| 1D-P.8a | Windows portable build and compatibility (track A, DEC-1D-36). It removes the four actual blockers rather than their symptoms: (1) the spool's POSIX file system becomes its own target, with a Windows `SpoolFileSystem` and a platform-neutral file-status contract; (2) a socket seam under the TLS layer, with POSIX and Winsock implementations and one shared OpenSSL path; (3) MSVC and clang-cl branches in the build options, a Windows preset and triplet, `offsetof` for `__builtin_offsetof`; (4) only then `vcpkg.json` stops excluding Windows. Also a `.gitattributes` that keeps golden files byte-exact; POSIX-only tests behind POSIX targets; a Windows CI job for compile and portable tests. One shared C++ implementation; Linux behaviour stays covered by the existing regression tests, unchanged | The portable core and its tests pass on Windows with MSVC or clang-cl; every Linux job still passes; an ADR for the Windows platform seams | GitHub-hosted Windows runner; the owner's machine only after authorization | Eligible after the Phase 1D merge, the baseline Phase 1 review and the 1D-P.0 approval, then its own implementation approval. No Windows machine access or dependency installation before that |
| 1D-P.8b | Windows portable performance benchmarks (track A) | Portable microbenchmarks on Windows, labelled as their own environment | The owner's machine, quiet host | A working Windows build (8a) and the 1D-P.2 harness conventions; machine access authorized. **Amended 2026-12-23 (DEC-1D-228):** the parser, queue and pipeline benchmarks after W-1, the spool benchmark after W-2a. Programs are built on GitHub's hosted runner and copied to the machine (DEC-1D-227); runs only on AC power with nothing else running (DEC-1D-231) |
| 1D-P.9 | Final capacity report, proposed production configuration (configuration 1.3 values), acceptance review | A measured envelope per environment for Daniel to accept or reject as the DC-SEN-023 target; configuration proposals with their evidence | None | Daniel's acceptance closes 1D-P |

Ordering:

1. 1D-P.1 can start as soon as the phase is approved. It needs only the existing harness and a Release build, which is cheap.
2. 1D-P.2 comes before 1D-P.3.
3. 1D-P.4 and 1D-P.5 can iterate.
4. 1D-P.6 follows the last optimization.
5. 1D-P.7 needs 1D-P.2's harness and its own authorization.
6. 1D-P.8a is independent of the capacity slices. 1D-P.8b needs the 1D-P.2 harness conventions and, **amended on 2026-12-23 (DEC-1D-228):** its three microbenchmarks (parser, queue, pipeline) may start after W-1 of 8a, and its spool benchmark after W-2a; it no longer waits for all of 8a. Original wording: "1D-P.8b needs 8a and 1D-P.2."

**Outside 1D-P, required (DEC-1D-33).** Native Windows telemetry acquisition (ETW and other approved Windows APIs) is a required future product capability with its own requirements, architecture assessment, implementation scope, security review and acceptance criteria: register entry DC-WIN-001 and the [Windows assessment](windows-compatibility-assessment.md) section 5.

The 8 GiB Mac runs one heavy slice at a time; lab runs need a quiet host (methodology section 7).

## 5. Requirements coverage

The owner's list of what the evaluation must establish, mapped to the methodology. **New** marks an amendment of section 6.

| Requirement | Where |
| --- | --- |
| Maximum loss-free sustainable throughput; maximum loss-free burst; achieved workload rate | Methodology sections 5 and 7 (rate grid, bisection, bursts); generator classification: **new** A-2 |
| Independent ground-truth counts | Section 4 (B1 log, manifests); prerequisite P-e |
| Kernel reservation failures; kernel-to-userspace delivery | Section 5 (ring); section 6 identities 1 to 3 |
| Queue occupancy and high-water marks | Section 5; prerequisite P-b; time at capacity |
| Consumer throughput | Section 5 (CPU per thread) plus records per second per stage: **new** A-6 |
| Serialization and allocation overhead | **New** A-7 (profiling, 1D-P.4) |
| Queue contention | **New** A-7 |
| CPU utilization; resident memory; memory growth | Section 5 (CPU, RSS); growth slope over long runs: **new** A-5 |
| Disk utilization and write amplification | Section 5 (disk); write amplification as bytes written per event payload byte: **new** A-8 |
| Spool exhaustion and recovery | Section 5 (outage and recovery); 1D-P.6 |
| Sender and receiver throughput | Section 5 (receiver); sender per stage: **new** A-6 |
| TLS overhead | **New** A-9. The product has no plaintext mode, and none is added. TLS cost is measured by profiling and by a microbenchmark of the record layer, not by switching encryption off |
| Acknowledgment processing and growth | P-3 (section 5; prerequisite P-d) |
| End-to-end delivery latency, p50, p95 and p99 | Section 5 (ingestion latency); prerequisite P-c; percentiles: **new** A-10 |
| Backpressure; retry and reconnection | Section 5 (concurrency and backpressure; outage and recovery); reconnect counts from the sender: **new** A-6 |
| Crash-loss window | Section 5 (restart and replay); DC-SEN-035; 1D-P.6 |
| Evidence completeness, integrity, attribution accuracy | Section 5; section 6 identity 7 |
| Stage-by-stage loss reconciliation | Section 6 (seven identities) |
| Release builds for conclusions; diagnostic and sanitizer results separate | Section 7 (P-a); reporting rule: **new** A-11 |
| Repeated trials, controlled configurations, reproducible manifests | Section 7 |

## 6. Proposed amendments to the capacity methodology

Proposed for Daniel's approval as a revision of the methodology (1D-P.0). None is applied to the methodology document yet.

| ID | Amendment |
| --- | --- |
| A-1 | Fixed reference H-0 (section 3) with its comparison rules; 1D-P.1's A/B reproduction |
| A-2 | Generator classification per step: `met` (achieved within the pacing tolerance), `generator_limited` (the workload could not offer the rate; the step proves nothing about the sensor at that rate and never passes), `host_limited` (host activity marked the trial) |
| A-3 | Measurement points 1,000, 5,000, 10,000, 20,000, 50,000 and 100,000 events/s added to the logarithmic grid, as measurement points and not thresholds (DEC-1D-28) |
| A-4 | The historical burst (`--time-opens 20000`) as a fixed burst point |
| A-5 | Long-duration stability: RSS, disk and spool sampled over at least an hour at a rate inside the measured envelope; growth reported as a slope with its interval |
| A-6 | Per-stage throughput (records/s): kernel emission, consumer, sink, spool append, sender, receiver store; sender reconnects and retries |
| A-7 | Profiling protocol for 1D-P.4: CPU sampling per thread, allocation counts, lock contention, with the tool, its version, its privileges and its own overhead recorded |
| A-8 | Write amplification: bytes written to the state directory per byte of event payload, and fsyncs per batch |
| A-9 | TLS cost by profiling and a record-layer microbenchmark; no plaintext mode |
| A-10 | Latency percentiles p50, p95, p99 (and max) per step, with the clock source and its uncertainty |
| A-11 | Reporting: Release, Debug and sanitizer results in separate tables; only Release results state capacity |
| A-12 | Environment record for x86-64 cloud runs: machine type, CPU platform (pinned where the family varies), kernel and BTF, disk type and size, region and zone, receiver placement |

## 7. Optimization record template

Each 1D-P.5 change gets one record in the 1D-P evidence:

| Field | Content |
| --- | --- |
| ID | `OPT-nn` |
| Baseline | Commit, build, configuration, workload, environment; the measured figures it starts from, with their repetitions |
| Hypothesis | The bottleneck (from 1D-P.4 evidence) and the expected effect |
| Change | Commit range, files, and what is not changed (constraints of DEC-1D-28 checked one by one) |
| Result | Before and after under identical conditions, interleaved repetitions |
| Regressions | Tests, sanitizers, fuzzing, loss accounting, integrity, attribution, the live delivery runs where affected |
| Rollback | How to revert, and whether data written by the changed code stays readable after a revert |

## 8. Dependencies and conflicts for Daniel's decision

DEC-1D-27 changed no dependency rule; the conflicts went to Daniel. **C-1 and C-2 are decided** (DEC-1D-34, DEC-1D-35) and recorded in the roadmap, PHASE-INDEX and prompt 01e. C-3 to C-6 were presented in section 12 and **decided on 2026-12-18** (DEC-1D-58): C-3, C-5 (the wording of section 10) and C-6 approved, C-4 recorded as covered by DEC-1D-34.

| ID | Conflict | Current rule | Options |
| --- | --- | --- | --- |
| C-1 | Sequence step 8 continues the roadmap, "including Phase 1E", after the 1D-P acceptance | 1E follows 1D and is separately gated (DEC-1C-27); nothing says it waits for 1D-P | (a) 1E waits for the 1D-P acceptance, a new dependency edge; (b) 1E-1 and 1E-2 may start after the Phase 1D merge as today, and only 1E-3 waits for 1D-P (see C-4). **Recommended: (b)**, because 1E-1 adds hooks whose overhead 1D-P should measure anyway **Decided (DEC-1D-34): partial dependency. 1E-1 waits for the 1D-P.3 I2 baseline and Daniel's review; 1E-2 needs only its gates and authorization; 1E-3 keeps its criteria and uses the 1D-P harness with comparative regression tests** |
| C-2 | Whether Phase 2 waits for 1D-P | Phase 2 portable work overlaps 1B to 1E; 2A depends on 0B and 1A; 2B on 2A and the 1D transport contract; 2C on 2B and the Phase 1 gate. DEC-1C-32: 2A depends on 1E only on a demonstrated, approved technical dependency | (a) Phase 2 waits for the 1D-P acceptance, a new rule; (b) no Phase 2 slice depends on 1D-P, but Phase 2 is still scheduled by Daniel. **Recommended: (b)**: no technical dependency exists, and capacity does not change the evidence contract **Decided (DEC-1D-35): partial dependency. 2A does not wait for 1D-P; 2B may be implemented under controlled workloads; production capacity commitments, defaults, sizing and performance acceptance need measured evidence; overlapping workstreams need explicit approval** |
| C-3 | DC-SEN-023 at the baseline Phase 1 gate | DEC-1C-32 lists DC-SEN-023's result at the gate review; DEC-1C-31 made it a Phase 1D investigation | Not a rule conflict after DEC-1D-27, but the gate review must state that integrated capacity is unmeasured and moved to 1D-P. **Recommended:** the gate review records it as open with this plan as its disposition |
| C-4 | 1E-3 is conditional on "overhead is measured" | DEC-1C-27 | **Recommended:** record that 1E-3's overhead measurement uses the 1D-P.2 harness: a technical dependency of 1E-3 on 1D-P.2, not on the 1D-P acceptance |
| C-5 | CLAUDE.md section 11 and section 4 | The phase table has no 1D-P row; the environment inventory lists neither the Windows machine nor Google Cloud. DEC-1D-14 keeps section 4 unchanged until an owner-approved amendment | **Recommended:** a constitution amendment with a 1D-P row in section 11 and two inventory rows marked "not authorized for use until a separate authorization". The text is proposed in section 10; it is not applied without Daniel's approval of the wording |
| C-6 | Naming | Phases use letters (1A to 1E); prompts are `NNx-name.md` | "1D-P" is the owner's name and is used as is. Proposed prompt file: `prompts/01d-p-performance-capacity.md`, written when 1D-P.0 is approved |

## 9. Approval boundaries

| Action | Authority |
| --- | --- |
| Planning records, the Windows repository assessment, the cloud proposal | Authorized (DEC-1D-32) |
| Google Cloud provisioning | Not before a refreshed cost breakdown (DEC-1D-37) and the authorization of DEC-1D-14 |
| Any 1D-P implementation, including 1D-P.1 runs | Daniel's implementation approval after the baseline Phase 1 gate review |
| Privileged lab runs | Daniel runs each himself |
| Package installs in the lab (auditd for B2, profilers) | Daniel's approval each |
| Google Cloud resources | Separate authorization naming account, region, scope, duration, spending limit and teardown |
| Windows machine access | Separate authorization |
| A changed default, format, semantic or security property | Daniel's approval, with an ADR where material |
| The operating envelope and production configuration | Daniel's acceptance in 1D-P.9 |

## 10. CLAUDE.md amendment (approved and applied 2026-12-18, DEC-1D-58)

Approved with this wording on 2026-12-18 (C-5, DEC-1D-58) and applied to CLAUDE.md sections 4 and 11 the same day. **Revised on 2026-12-17** to match DEC-1D-33 (the 1D-P.8a and 8b split; native Windows telemetry, ETW included, a required future capability outside 1D-P), DEC-1D-36 and DEC-1D-37 (a budget alert is not a spending cap). The first wording named "x86-64 cloud and Windows portable validation" and "later native Windows telemetry" without those decisions.

- **Section 11, a row after Phase 1:** "1D-P — Performance engineering and capacity optimization (DEC-1D-27) | Historical reproduction, capacity harness, integrated evaluation (I1, I2), profiling, evidence-driven optimization under DEC-1D-28's constraints, sustained and recovery validation, x86-64 cloud validation, Windows portable build and compatibility (1D-P.8a) and Windows portable benchmarks (1D-P.8b), final capacity report | A measured loss-free operating envelope per environment, accepted or rejected by the owner; every optimization recorded with baseline, hypothesis, result, regressions and rollback; no constraint of DEC-1D-28 violated."
- **Section 4, environment inventory, two rows:**
  - "Windows 11 Pro x86-64 machine (owner's): portable core build, compatibility and benchmarks (1D-P.8a, 1D-P.8b); later native Windows telemetry, ETW included, a required future capability with its own requirements and scope outside 1D-P (DEC-1D-33). Not accessed until a separate authorization (DEC-1D-29). Connection details are not recorded in the repository."
  - "Google Cloud free trial: x86-64 Linux, cloud and capacity validation (DEC-1D-30, DEC-1D-37). Nothing provisioned until an authorization naming account, region, scope, duration, spending limit and teardown. A budget alert notifies; it does not cap spending."

## 11. Research alignment

1D-P serves product requirements first (DEC-1D-15). Its measurements feed:

- RA-2, completeness and loss accountability;
- RA-9, overhead and capacity;
- RA-10, cloud-native environments.

These are in [research-traceability.md](research-traceability.md). The research uses the same manifests, ground truth and version-pinned builds; no separate academic implementation is built. Failed and lossy trials are reported with the successful ones.

## 12. Decision matrix for the items not yet approved (DEC-1D-38)

**Decided on 2026-12-18 (DEC-1D-58)** as recommended: C-3, C-5 and C-6 approved; C-4 recorded as covered by DEC-1D-34; A-1 to A-12 approved as methodology amendments, applied to the methodology during 1D-P.0. The matrix below is kept as presented.

None of these is approved. C-1 and C-2 are decided and not repeated here. C-4 is largely answered by DEC-1D-34, which already says 1E-3 uses the 1D-P harness; it stays in the matrix only for the record. "Rec." is my recommendation: **A** accept, **M** accept modified, **D** defer.

### 12.1 Conflicts C-3 to C-6

| Item | Existing requirement | Proposed amendment | Engineering justification | If accepted | If rejected | Rec. |
| --- | --- | --- | --- | --- | --- | --- |
| C-3 DC-SEN-023 at the gate | DEC-1C-31 put the capacity investigation in Phase 1D; DEC-1C-32 lists its result at the baseline gate review | The gate review records DC-SEN-023 as open, with 1D-P as its disposition, and states that integrated capacity is unmeasured | The integrated measurement now belongs to 1D-P (DEC-1D-27). The gate cannot report a result that does not exist | The Phase 1 gate can be reviewed after the merge; the limitation is explicit in the gate record | Either the gate waits for 1D-P.3 (Phase 1 gate and 1D-P become serial, delaying 2C, which needs the gate), or the gate review omits the open item, which the register rules forbid | **A** |
| C-4 1E-3 overhead | DEC-1C-27: 1E-3 only after "overhead is measured" | 1E-3's overhead measurement uses the 1D-P.2 harness: a technical dependency on 1D-P.2, not on the 1D-P acceptance | Already contained in DEC-1D-34 | Nothing beyond DEC-1D-34 | DEC-1D-34 still applies | **A** (record as covered by DEC-1D-34) |
| C-5 CLAUDE.md amendment | CLAUDE.md section 11 has no 1D-P row; section 4's environment inventory lists neither the Windows machine nor Google Cloud; DEC-1D-14 keeps section 4 unchanged until you approve an amendment | The three texts of section 10: a 1D-P row in section 11, and two inventory rows marked "not authorized for use until a separate authorization" | CLAUDE.md is the constitution every session starts from. Without the rows, a future session reads the phase table and environment list without 1D-P, the Windows machine or Google Cloud, and depends on the decision log to learn of them | Sessions see 1D-P and both environments, and their authorization limits, at the start | The decision log, plan and roadmap stay authoritative; CLAUDE.md lags them, which is a known risk for session start | **A**, with your wording changes |
| C-6 Naming | Phases use letters (1A to 1E); prompts are `NNx-name.md` | Keep "1D-P" as named; its prompt file is `prompts/01d-p-performance-capacity.md`, written at 1D-P.0 | Your name for the phase; the file name follows the existing pattern as closely as possible | Consistent references | Another name to choose (for example 1F); every record written today changes | **A** |

### 12.2 Methodology amendments A-1 to A-12

The existing requirement for each is the [capacity methodology](../operations/capacity-evaluation-methodology.md) as proposed on 2026-12-17, itself not yet approved.

| Item | Existing requirement | Proposed amendment | Engineering justification | If accepted | If rejected | Rec. |
| --- | --- | --- | --- | --- | --- | --- |
| A-1 Historical reference | None; the methodology has no fixed reference | H-0 (section 3) as a fixed reference with comparison rules; 1D-P.1's A/B reproduction at `60fb75a` and at the merge commit | Answers your question whether the current code improves, maintains or worsens H-0 without comparing different experiments | A like-for-like answer; Debug and Release kept apart | H-0 stays an anecdote; a later number could be compared with it wrongly | **A** |
| A-2 Generator classification | Section 5: achieved against offered rate with a 1,000 ppm tolerance (pending approval) | Each step classified `met`, `generator_limited` or `host_limited`; only `met` steps count | DEC-1D-28: a rate the generator could not achieve never passes | A step that failed to offer its rate cannot be misread as sensor capacity | Each such step is argued case by case | **A** |
| A-3 Rate points | Section 7: a logarithmic grid, then bisection | Add 1,000, 5,000, 10,000, 20,000, 50,000 and 100,000 events/s as measurement points, not thresholds | Your list; it makes results comparable across environments and with H-0 at 20,000 | Fixed points in every environment | The grid is chosen per environment; cross-environment points may not coincide | **A** |
| A-4 Historical burst | Section 5: bursts "of stated size" | The `--time-opens 20000` burst as a fixed point | Reproduces the Phase 1C and 1D burst observations | A fixed burst reference | Bursts chosen ad hoc | **A** |
| A-5 Long-duration stability | Section 7: "sustained steps of minutes" | At least one hour at a rate inside the measured envelope; RSS, disk and spool growth reported as a slope with its interval | Unbounded growth only shows over time; DEC-1D-28 forbids it | Memory and disk growth measured | Growth beyond minutes untested | **A** |
| A-6 Per-stage throughput | Section 5: CPU per thread; receiver throughput | Records per second at each stage (kernel emission, consumer, sink, spool append, sender, receiver), with sender reconnects and retries | Locates the bottleneck stage directly; H-0's consumer at about 8,100/s is the example | Bottleneck evidence for 1D-P.4 | Stage rates inferred from end totals only | **A** |
| A-7 Profiling protocol | None | CPU sampling, allocation and contention profiling, with tool, version, privileges and the profiler's own overhead recorded | "Profile before optimizing" (DEC-1D-28) needs a reproducible protocol | Comparable profiles before and after each optimization | Profiles not comparable between runs | **A**. Privileged profilers and package installs still need your approval each time |
| A-8 Write amplification | Section 5: state-directory size, fsync rate | Bytes written per byte of event payload; fsyncs per batch | Your list; spool encryption, framing and commit state multiply writes | Disk cost per event known | Disk cost only as totals | **A** |
| A-9 TLS cost | None | TLS cost by profiling and a record-layer microbenchmark; **no plaintext mode is added** | Your list asks for TLS overhead; switching encryption off would violate DEC-1D-28 | TLS cost known without weakening security | TLS cost unmeasured, or someone is tempted to add a plaintext mode | **A** |
| A-10 Latency percentiles | Section 5: ingestion latency; delivery latency not instrumented (P-c) | p50, p95, p99 and maximum per step, with the clock source and its uncertainty | Your list; tail latency matters for evidence timeliness | Latency distributions, not only means | Latency as single values | **A** |
| A-11 Reporting by build | Section 7: Release for capacity | Release, Debug and sanitizer results in separate tables; only Release states capacity | DEC-1D-28 | No build mixing | Mixed tables possible | **A** |
| A-12 Cloud environment record | Section 9: a column for Google Cloud | Machine type, CPU platform (pinned), kernel and BTF, disk type and size, region and zone, receiver placement recorded per run | Cloud machines vary; DEC-1D-30 requires every environmental difference documented | x86-64 results reproducible and comparable within their environment | Unrecorded variation | **A** |

**If you accept them,** they are applied as a methodology revision at 1D-P.0, together with P-g's pending decisions: the pacing tolerance, the repetition count after the pilot, and whether B2 runs.

## 13. Standing principles in 1D-P (DEC-1D-60, 2026-12-18)

The [roadmap](roadmap.md) section 5 holds the seven principles for every phase. In 1D-P they add these rules, applied from 1D-P.0:

1. **Ground truth (principle 2).** Every capacity trial counts events against workload ground truth established independently of the sensor: the ground-truth manifests of the [methodology](../operations/capacity-evaluation-methodology.md) section 4, written by the workload itself. Internal counter reconciliation (the seven identities) shows that the sensor accounts for what it saw; only the ground truth shows what it missed before sequence allocation. A trial without usable ground truth is reported as such and never states capture completeness.
2. **Reporting categories (principle 6).** Every trial and the 1D-P.9 report give, separately: offered workload; workload actually generated (from the generator and the ground truth); eligible events (in scope under the configuration); observed events; intentionally excluded events (policy, redaction drops, filtered scope); lost events, by stage; durably delivered events; independently verified events (matched to ground truth). No figure is derived silently from another.
3. **Separate acceptance (principle 7).** 1D-P.9 states four results, each against its own criteria: product readiness (the operating envelope and configuration Daniel accepts), forensic reliability (accounting, integrity and attribution held at every point), research validity (methodology followed, repetitions, failed and lossy trials reported) and performance capacity (the measured curves). Meeting one never implies another.
4. **No trade against guarantees (principle 1).** Already DEC-1D-28's acceptance rules (section 1); every optimization record (section 7) checks them one by one.
5. **Realistic workloads (principle 3).** 1D-P.0 decides whether a realistic AI engineering workload class (register DC-VAL-001) joins 1D-P.3 and 1D-P.6 beside the synthetic workloads. Its results are never pooled with the synthetic benchmarks.
6. **Unresolved items (principle 5).** H-0 (20,000 events/s with about 60% loss), DC-SEN-023, P-2 and P-3 stay open until 1D-P's evidence and Daniel's acceptance close them. The six functional live runs of Phase 1D accept none of them.

## 14. Controlled toolchain and environment reproducibility (DEC-1D-89, 2026-12-19)

**Why.** The lab's unattended security upgrades of 2026-12-19, 08:46 to 08:59 UTC, changed GCC and G++ (`13.3.0-6ubuntu2~24.04.1` to `~24.04.2`), binutils and libbpf. After that, no rebuild reproduces the recorded `fc23fa2` artifacts. Under one toolchain, fresh builds of the candidate and of `fc23fa2` are identical, 37 of 37 ([evidence](../evidence/phase-1d/README.md) section 20.3; DEC-1D-86). A capacity or optimization comparison across an unnoticed toolchain change would mix two variables.

**Requirements, from 1D-P.0:**

1. **Record the toolchain with every build and trial.** Record:
   - the exact package versions of the compiler, binutils, libbpf, libelf, clang and LLVM, CMake and Ninja;
   - the vcpkg commit;
   - the kernel release and the BTF digest;
   - the absolute build path.
2. **Check the package history before every comparison.** Before a digest comparison, and before comparing results of two builds, read `dpkg.log` for changes since the earlier build. A comparison across a toolchain change is labeled as such, never presented as a reproduction.
3. **Compare like with like.** Byte-level equivalence is tested only between builds at the same absolute path under the same toolchain. A build at another path is a functional test only.
4. **Baseline and optimized builds use one toolchain.** If the toolchain changes between a baseline and an optimized build, both are rebuilt under one toolchain before the comparison is reported.
5. **The reference build stays untouched.** New builds go into separate directories, one job by default, with the vcpkg environment of the lab preset.
6. **Unattended security upgrades stay enabled** (owner decision, DEC-1D-89). At the start of each trial series, record their state and the next scheduled run. A series that an upgrade interrupts is restarted or labeled.
7. **Pinning stays open.** Pinning or holding packages, or using a fixed toolchain image, changes the lab's packages. It is an open decision for 1D-P.0, to be taken only with the owner's approval.

