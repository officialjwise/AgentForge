# Research traceability: product requirements, components and tests

| Field | Value |
| --- | --- |
| Status | Draft for owner review (DEC-1D-15) |
| Date | 2026-12-17 |
| Research topic | *Design and Evaluation of a Digital Forensic Readiness Framework for AI-Driven Software Engineering in Cloud-Native Environments* (Daniel's MSc research) |
| Requirement baseline | [SRS-AF-001](../srs/SRS-AF-001.md) 0.9; statuses from the [traceability matrix](../traceability/matrix.md) |

## 1. Purpose and rules

Daniel conducts the MSc research separately (CLAUDE.md section 0); there is no `research/` directory. The research evaluates capabilities of the real product, not a separate academic implementation (DEC-1D-15). This record maps the research topic's evaluation areas to real AgentForge components, requirements, artifacts and tests, so that every research claim can be traced to product code and evidence.

- **The research questions are Daniel's.** The evaluation areas RA-1 to RA-10 below are a proposed decomposition of the topic, for him to adjust. They are tracking keys, not SRS requirements. New requirements enter only through an approved SRS revision.
- **The product stays broader than the research.** No requirement is added, removed or reprioritized for the thesis. No component is optimized only for an experiment.
- **Status is the product status.** A row is never stronger than the traceability matrix. "Planned" means no code exists.
- **Ground truth stays independent** (section 3).
- **Fixtures are synthetic** (section 4).

## 2. Evaluation areas

| Area | What would be evaluated | Requirements | Components and artifacts | Tests and evidence today | Product status (2026-12-17) |
| --- | --- | --- | --- | --- | --- |
| RA-1 Runtime evidence acquisition | Which process, file and network activity of an AI-driven workload is observed in a Linux kernel, and what is declared not observed | FR-SEN-005, FR-SEN-006, FR-SEN-010, FR-SEN-024 to FR-SEN-028, NFR-SEN-011 | `native/forge-sensor` (eBPF programs, libbpf loader, parser, normalizer); coverage report | Live lab runs and owner demonstration ([Phase 1C evidence](../evidence/phase-1c/README.md)); `tests/unit/live_kernel_records_test.cpp`; `tests/lab/run-exec-exit-smoke.sh`, `run-file-net.sh` | FR-SEN-010, 024 to 027 and NFR-SEN-011 Verified on ARM64 lab scope; FR-SEN-006 Implemented and lab-verified; x86-64 live blocked |
| RA-2 Completeness and loss accountability | Whether every observed record is delivered, or its loss is counted at an identified stage; no silent loss | FR-SEN-012, FR-SEN-018 to FR-SEN-020, NFR-SEN-001 | Pipeline counters and health; spool markers and loss ledger; stop record (DC-SEN-036); `capacity-classify.jq`, `delivery-check.jq` | Phase 1D evidence sections 1, 2, 4 and 6; library test scenarios A to G (`tests/lab/delivery-lib.test.sh`); spool and pipeline unit tests | FR-SEN-012 In progress (PR #17). Capacity **not measured** on the integrated path (DC-SEN-023 open). [Methodology](../operations/capacity-evaluation-methodology.md) proposed |
| RA-3 Integrity in transit and at rest | Tamper and damage detection between kernel and receiver | FR-SEN-012; later FR-FOR-001 to FR-FOR-004, NFR-FOR-002 | TLS 1.3 with mutual authentication (`tls/`); authenticated encryption of spool records (`spool/`); receiver log and export digests (`receiver/`) | Spool format and quarantine tests; `spool_segment` and `protocol_message` fuzz harnesses; loopback tests | Sensor side In progress (PR #17). Signed batches, hash chains and verifier Planned (Phase 2) |
| RA-4 Workload attribution | Whether runtime events are attributed to the right workload, run and workspace, and never to another | FR-SEN-011, FR-SEN-023, FR-EVD-005, FR-INV-002 | `WorkloadResolver`, cgroup allowlist, workload registry (configuration 1.2) | Resolver unit tests; the cross-workload checks of the methodology (section 5) are proposed, not run | FR-SEN-023 Implemented; FR-SEN-011 In progress; agent-run correlation Planned |
| RA-5 AI agent action provenance | Model invocation, tool call, approval and Git or deployment provenance for actions an agent took | FR-MOD-004, FR-HAR-003, FR-HAR-006, FR-GIT-004, FR-GIT-005, FR-DEP-001 | ForgeHarness, model gateway, Git integration, ForgeDeploy | None yet | Planned (Phases 5, 6, 9) |
| RA-6 Provenance and timeline reconstruction | Deterministic timelines with partial order and clock uncertainty; observed, corroborated, inferred and unknown relationships | FR-FOR-007, FR-FOR-008, FR-INV-002, FR-INV-004, FR-SEN-017 | ForgeForensics provenance engine; investigation service | Sensor time model tests (monotonic and UTC kept apart, FR-SEN-017) | Planned (Phases 2, 8) |
| RA-7 Custody and independent verification | Chain of custody and an offline verifier without an LLM | FR-FOR-006, FR-FOR-009 | Development vault, verifier CLI | None yet | Planned (Phase 2) |
| RA-8 Privacy and minimization | What is never collected, how paths are redacted, and that it holds in evidence | FR-SEN-010, FR-SEN-026, FR-PRV-001, FR-PRV-002 | Redaction policy in the normalizer; `not_observed` coverage list | Privacy and redaction tests; Phase 1C live runs with synthetic paths | Sensor scope Verified (ARM64 lab); platform-wide Planned |
| RA-9 Overhead and capacity | Cost of readiness against monitoring off, application-only logging and uncorrelated logging | NFR-SEN-001, NFR-SEN-009, NFR-FOR-003; DC-SEN-020, DC-SEN-023 | Capacity harness (`tests/lab/run-capacity.sh`), microbenchmarks (`bench/`) | Microbenchmarks (Phase 1D evidence sections 3 and 5); two indicative Debug sweeps (sections 1 and 2) | NFR-SEN-001 Planned. Baselines B0 to B2 not run; measured in Phase 1D-P ([plan](phase-1d-p-plan.md), DEC-1D-27) |
| RA-10 Cloud-native environments | Behaviour on x86-64 cloud VMs, in containers and on managed workers; coverage reported honestly per environment | NFR-SEN-003, FR-RUN-009, FR-DEP-005; DC-MEX entries | Not built for cloud yet | None. Google Cloud x86-64 is a future environment and needs a separate authorization (DEC-1D-14) | Not started; x86-64 cloud validation in Phase 1D-P slice 1D-P.7, separately authorized ([proposal](../operations/gcp-validation-proposal.md)) |

## 3. Ground truth kept separate from production inference

- **The oracle is produced by the workload, not by AgentForge.** Lab workloads record what they did themselves: the generator's own counts today, and the per-operation manifest proposed in the methodology (section 4). The sensor, the receiver and any inference or reconstruction logic never read it.
- **Comparison happens outside the product path.** The lab checkers (`forge_sensor_lab_check`, the `jq` checkers in `native/forge-sensor/tests/lab/`) compare product output with the oracle. Their results are evidence about the product; they never feed back into it.
- **Labels are never ground truth for themselves.** A field the sensor infers (an attribution, a relationship confidence) is evaluated against the oracle and is never used as the oracle.
- **Investigation outputs are evaluated, not trusted.** When Phase 2 and 8 reconstruction exists, its timelines are scored against scenario scripts whose truth was written before the run.

## 4. Fixture and data rules

Research fixtures follow the product's rules: synthetic workloads, synthetic paths and addresses, synthetic collector and boot IDs, test PKI only. Fixtures never hold:

- real customer information;
- credentials or private keys, other than generated test keys that are discarded after the run;
- private repository content;
- confidential model conversations.

Raw telemetry stays out of Git; reports carry digests (CLAUDE.md section 4).

## 5. Research scenarios as product tests

Scenarios already in the product's suites, usable as research evidence:

| Scenario | Test |
| --- | --- |
| Receiver outage and recovery | Library test scenario B; `collector_crash_test.sh` |
| Collector crash and restart | Scenario C; crash test |
| Spool exhaustion, marked loss and the stop record | Scenarios F and G; `StopRecord.*`, `SpoolSink.*` |
| Restored state directory | `ARestoredStateDirectoryCannotTurnANewRunIntoDuplicates` (DC-SEN-034) |
| Acknowledged coverage across a receiver crash | `BatchStore.RecoveredCoverageIsNeverBelowAcknowledgedNorAboveSubmitted` (DC-SEN-027) |
| Live kernel records as regression fixtures | `live_kernel_records_test.cpp` |

Proposed, when Daniel schedules them: the capacity trials of the methodology, run as a repeatable harness rather than one-off scripts. Each research scenario that needs new product behaviour is proposed through the normal SRS and register process.
