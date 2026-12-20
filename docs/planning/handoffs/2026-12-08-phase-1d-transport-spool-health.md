# Handoff: 1D ForgeSensor workload attribution, transport, spool and health

| Field | Value |
|---|---|
| Date | 2026-12-17 (interim: the phase is not complete; this file is updated at the Phase 1D boundary) |
| Phase or subphase | 1D (prompt: `prompts/01d-transport-spool-health.md`) |
| Environment | macOS local (authoring, portable and loopback tests); Linux x86-64 compile-and-test CI; `agentforge-lab` (non-root checks; the privileged steps are run by Daniel) |
| Branch | `feat/forgesensor-transport-spool` |
| Starting `main` SHA | `c69104f` (merge of PR #16) |
| Ending state | [PR #17](https://github.com/officialjwise/AgentForge/pull/17), draft and open. Blocked on the owner-run lab delivery runs (section 6) and the boundary decisions (section 9) |
| Model and effort used | `opus`, high effort; Claude Code 2.1.337 |

## 1. Scope executed and scope not executed

- Executed:
  - the three workstreams: workload attribution, lifecycle events and health 1.3, transport protocol v1 and the encrypted spool;
  - the spool review and its fixes;
  - TLS 1.3 with mutual authentication and the development PKI; the sender; the development receiver and the export of its log; the opt-in delivery output (configuration 1.3); the one-process collector composition with its crash test;
  - the Linux loader's delivery mode;
  - the lab harness's delivery runs, prepared and tested portably;
  - the two DC-SEN-023 baseline sweeps, with their validation;
  - the non-root lab checks of the merged workstreams at `8f9ac00`.
- Not executed yet:
  - every live delivery run in the lab ([linux-validation.md](../../operations/linux-validation.md) section 11.9);
  - the post-integration capacity test (its method awaits Daniel's approval);
  - the lab build, sanitizers and fuzzing at the final head;
  - CI on the final head, and the merge.
- Deliberately not executed: Phase 1E, Phase 1F (DEC-1D-12), Phase 2, the baseline Phase 1 gate review, and any change of ring, queue, collection or loss defaults.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Lab end-to-end runs within 1D | The harness is ready; each run is privileged and needs Daniel at the terminal | Prepared as section 11.9 of the lab guide; recorded as NOT RUN (section 6) |
| A spool-full lab scenario | Testing it found that a spool still full at shutdown can drop `sensor_stop` (DC-SEN-036) | Recorded in the register (0.11), the threat model 10F.3 and evidence 4.4; for the owner's decision |

## 3. Files changed, decisions, ADRs and requirements

- Files: `native/forge-sensor/{transport,spool,tls,sender,receiver,delivery,collector}/`, `native/forge-sensor/linux/tools/forge_sensor_smoke.cpp`, `native/forge-sensor/tools/` (the lab checker's delivery checks), `native/forge-sensor/tests/lab/` (the harness's delivery runs, `delivery-lib.sh`, `delivery-check*.jq`, the library test), `packages/contracts/` (transport v1.0, lifecycle 1.0, workload registry 1.0, health 1.3, configuration 1.2 and 1.3), the records listed below.
- Decisions and ADRs: DEC-1D-01 to DEC-1D-12; [ADR-0023](../../adr/ADR-0023-sensor-transport-protocol-and-spool.md) (decisions 1, 2 and 12 approved; Proposed as a whole until the boundary review); [spool review](../../security/reviews/forgesensor-spool-1d.md); [threat model](../../security/threat-model.md) 1.1, section 10F.
- Requirements: FR-SEN-011 and FR-SEN-012 In progress (Phase 1D, PR #17); none set to Implemented or Verified.

## 4. Commands and results

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Portable tests | macOS (M2, Apple clang 17) | `c303dc5` | `ctest --preset dev --output-on-failure` | 0 | PASS | 793 of 793 |
| Harness library test | macOS | `c303dc5` | `ctest --preset dev -R forge_sensor_lab_delivery_lib_test -V` | 0 | PASS | Scenarios A to G; [evidence](../../evidence/phase-1d/README.md) 4.3 |
| CI | Linux x86-64 | `51d2496` | Run 48180186800 | — | PASS | 13 of 13 |
| CI | Linux x86-64 | `e502575` | Run 48183418471 | — | FAIL | 12 of 13: clang-tidy in the eBPF compile job; fixed in `b5a1350` |
| Lab checks of the merged workstreams | `agentforge-lab`, non-root | `8f9ac00` | Section 3 of the evidence | 0 | PASS | 488 of 488; ASan and UBSan, TSan, fuzz |
| Capacity sweeps (DC-SEN-023) | `agentforge-lab`, run by Daniel | `422ac47`, `60fb75a` | Evidence sections 1 and 2 | — | Recorded | Indicative only (Debug build, one run per step, a loaded host) |

Evidence files: [docs/evidence/phase-1d/README.md](../../evidence/phase-1d/README.md).

## 5. Security, privacy and evidence impact

New trust boundaries: the collector's state directory (spool and keys), the TLS connection, the delivery configuration, the development PKI and the test receiver. Their threats D-01 to D-12 are in threat model section 10F. The development key custody (keys next to the data) is for development only. The test receiver is not an ingestion endpoint. The lab harness creates a PKI per run and always removes it. It removes the spool and the receiver's log once their export exists, and keeps them when the export fails.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Live delivery runs: smoke, signal, restart, receiver outage, spool full, file and network | NOT RUN | Daniel's authorization of each privileged run and his sudo password | [linux-validation.md](../../operations/linux-validation.md) section 11.9 |
| Post-integration capacity test (DC-SEN-023) | NOT RUN | Daniel's approval of the method (evidence 2.8) | To be prepared after approval |
| x86-64 live | BLOCKED | An approved x86-64 environment (OD-05) | — |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md) 0.11, reconciled on 2026-12-17 against this branch.

| Register ID | Change in this slice | Disposition | Record |
|---|---|---|---|
| DC-SEN-023 | Updated: both baseline sweeps recorded | Scheduled (1D investigation), open | Evidence sections 1 and 2 |
| DC-SEN-024 to DC-SEN-027 | Added (spool review findings, HELLO_ACK coverage) | Deferred pending review (boundary decisions) | Spool review; register 0.9 |
| DC-SEN-028 to DC-SEN-035 | Added (delivery integration) | Deferred pending review | Register 0.10 |
| DC-SEN-036 | Added (stop record with a full spool) | Deferred pending review (boundary decision) | Register 0.11; evidence 4.4 |

## 7. Lab cleanup checklist (Linux work only)

For the non-root checks at `8f9ac00`: no BPF program loaded, nothing to detach; the run directory is kept in the lab and listed in evidence 3.5. For the owner-run sweeps, detach was verified before and after every step (evidence sections 1.1 and 2.1). The VM stays running at Daniel's instruction. No snapshot was created, restored or deleted.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#17](https://github.com/officialjwise/AgentForge/pull/17) | To be updated at the push | Pending | Squash | — | Draft, open (section 6) |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Authorize the live delivery runs of section 11.9 | Run them in the order listed | They are the 1D acceptance items 3, 4 and 7 |
| DC-SEN-034, a stream epoch repeated after a restore | A random per-run nonce in the stream identity | It closes the silent-loss path without trusting the state directory |
| DC-SEN-036, the stop record with a full spool | A bounded drain of the queue before the stop snapshot, and spool room reserved for the stop record | The stop record then counts every loss of its stream and is never itself dropped |
| Spool proposals P-1 to P-3 | P-1 and P-2 before Phase 2; P-3 in the capacity test | P-1 keeps exact loss counts while the spool is full; P-2 bounds quarantine |
| DC-SEN-027, HELLO_ACK coverage as durable acknowledgment | Confirm | The receiver acknowledges coverage only after fsync |
| Configuration 1.3 delivery defaults | Keep opt-in; review after the capacity test | No default changes without measurements (DEC-1D-11) |
| Post-integration capacity test method | Approve the method of evidence section 2.8 | Needed for DC-SEN-023 |

## 10. Model and effort

`opus` at high effort throughout, Claude Code 2.1.337. No escalation.

## 11. Recommended next model and effort

For the rest of 1D: `opus`, high (prompts/MODEL-STRATEGY.md row 1D).

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/01d-transport-spool-health.md completely. Continue 1D from the remaining steps in the latest handoff only, use agentforge-lab only through the binding SSH workflow and ask me before any privileged step, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
