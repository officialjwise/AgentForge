# Handoff: 1D boundary — owner decisions implemented, final candidate validated, live runs pending

| Field | Value |
|---|---|
| Date | 2026-12-17 (session end) |
| Phase or subphase | 1D (prompt: `prompts/01d-transport-spool-health.md`) |
| Environment | macOS local (Apple M2); `agentforge-lab` non-root over SSH (Ubuntu 24.04, 6.8.0-155-generic aarch64); GitHub Actions (Linux x86-64) |
| Branch | `feat/forgesensor-transport-spool` |
| Starting `main` SHA | `main` unchanged in this session |
| Ending state | [PR #17](https://github.com/officialjwise/AgentForge/pull/17) open, draft, **not merged** (DEC-1D-24). The six live delivery runs are not run. The [readiness report](../phase-1d-readiness.md) awaits Daniel's review |
| Model and effort used | `opus`, high effort |

## 1. Scope executed and scope not executed

**Executed:**

- Started the lab headless after its aborted state and checked it, with no destructive recovery.
- Non-root lab checks at `6821463`, `6f1995e` and `f26a472`.
- The owner decisions DC-SEN-034, DC-SEN-036, P-1, P-2 and the DC-SEN-027 demonstration.
- Fixes found by the lab and CI: a missing nonce initializer, two clang-tidy findings, and the TSan report inside OpenSSL.
- New documents: the configuration 1.3 review, the capacity methodology, research traceability and the Dependabot review.
- Updated records: decisions, register, threat model, spec, ADR, matrix, CHANGELOG and evidence.
- The readiness report.

**Not executed:**

- The privileged live runs: Daniel runs them himself.
- The capacity evaluation: not scheduled.
- The merge, Phase 2, any cloud resource, and any access to the Windows machine.

## 2. Starting state and discrepancies

- The VM had stopped uncleanly. It booted normally. The root file system was clean, and `fsck` cleared the EFI partition's dirty bit. The snapshot and the earlier runs were intact.
- A lab-only branch `9d5cc0e` in the lab's bare repository was left untouched.
- The Mac's Apple clang 17 accepted code that GCC 13 and Clang 18 reject. A Clang 18 syntax pass was added to the pre-push checks (evidence 6.3).

## 3. Files changed, decisions, ADRs and requirements

**Decisions:** DEC-1D-13 to DEC-1D-24.

**ADR-0023:** amendments to decisions 4, 6, 9 and 10. It stays Proposed.

**Register:** version 0.12.

**Threat model:** version 1.2.

**New records:**

- `docs/operations/collector-config-1.3-review.md`;
- `docs/operations/capacity-evaluation-methodology.md`;
- `docs/planning/research-traceability.md`;
- `docs/security/reviews/dependabot-semver-2026-12.md`;
- `docs/planning/phase-1d-readiness.md`.

**Requirements:** FR-SEN-011 and FR-SEN-012 stay In progress.

## 4. Commands and results

See readiness report section 5 and evidence sections 5 to 8. Mac commands:

- `cmake --build build/dev --parallel 2`
- `ctest --preset dev -j3`
- clang-tidy over the changed files
- the Clang 18 syntax pass
- gitleaks before each push

Lab commands: `lab-checks-<sha>.sh`, run with `nohup setsid`, one job, non-root.

## 5. Security, privacy and evidence impact

The silent-loss path after a restore is closed on the branch. Three further findings are fixed: the stop-record undercount, unmarked loss beyond two marker slots, and unbounded quarantine.

Evidence copied with digests checked against the lab originals. No credential, key or infrastructure identifier is committed. The Windows machine and Google Cloud details are not recorded.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Live delivery runs (smoke, signal, restart, receiver outage, spool full, file and network) | NOT RUN | Daniel runs each privileged run | readiness report section 12; linux-validation.md 11.9 |
| Post-integration capacity evaluation | NOT RUN | Daniel's approval of the methodology and its prerequisites | — |
| x86-64 live | BLOCKED | An approved x86-64 environment (OD-05; proposed Google Cloud point, readiness report section 13) | — |

## 6A. Deferred capabilities review

Register 0.12, reconciled on 2026-12-17:

| ID | Status |
| --- | --- |
| DC-SEN-024, 025, 034, 036 | Approved and implemented on the branch, not on `main`, not verified |
| DC-SEN-026 | Scheduled for measurement |
| DC-SEN-027 | Conditional |
| DC-SEN-023 | Open |

No entry was removed.

## 7. Lab cleanup checklist (Linux work only)

- No BPF program was loaded in this session.
- The run directories remain in the lab and are listed in the evidence.
- The lab checkout is at `f26a472`, clean.
- The VM is left running, for the live runs.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#17](https://github.com/officialjwise/AgentForge/pull/17) | see readiness report section 5.1 | see section 5.1 | Squash | — | Draft, open; merge needs Daniel's explicit authorization |

## 9. Open owner decisions

See readiness report section 12, step 2, and section 14.

## 10. Model and effort

`opus`, high effort.

## 11. Recommended next model and effort

`opus`, high, for the live runs and the merge.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, docs/planning/phase-1d-readiness.md and this handoff. Guide Daniel through the six live delivery runs of linux-validation.md 11.9 at `f26a472`, one at a time, validating each run's outputs before the next. Record the results in the Phase 1D evidence. Do not merge PR #17 without Daniel's explicit authorization, and do not start Phase 2.

## Addendum (2026-12-17, later): live runs and Phase 1D-P

- **Tested commit for the six live runs:** `a5898c1`. Its lab build is byte-identical to the one checked at `f26a472`; see evidence section 9, which also records a rebuild without the lab's vcpkg environment and why it was replaced.
- **Live runs.**
  - Run 1, `smoke --delivery`: PASS; Daniel accepted it within its scope (DEC-1D-25).
  - Run 2, `signal --delivery`: PASS.
  - Evidence sections 10 and 11, with independent session-end and workload checks.
  - Runs 3 to 6 follow one at a time; Daniel runs each privileged command.
- **Harness gaps (DEC-1D-26).** The harness does not judge how receiver sessions ended, and in `signal` mode it does not judge the workload's children. It is corrected after the six runs and before the merge, with positive and negative fixtures, and the preserved evidence is revalidated. Historical evidence is not modified.
- **Phase 1D-P.** Approved as a workstream (DEC-1D-27, DEC-1D-28), to begin after the merge and the baseline Phase 1 gate review. Records: the [plan](../phase-1d-p-plan.md), the [Windows assessment](../windows-compatibility-assessment.md) and the [Google Cloud proposal](../../operations/gcp-validation-proposal.md).
- **Waiting on Daniel.** Dependency conflicts C-1 to C-6 and methodology amendments A-1 to A-12. The CLAUDE.md amendment is proposed (plan section 10) and not applied.
- **Evidence privacy (DEC-1D-31).** The pushed evidence contains the lab user's home path, the lab's boot ID, cgroup IDs and guest PIDs, all of a synthetic workload. These are the categories the [visibility exception](../../security/repository-visibility-exception.md) section 2 lists as published lab evidence; the lab user name is also the repository owner's public account name. No redaction is applied. No key, certificate, password, e-mail address or non-loopback address is in the evidence.
- **Branch state.**
  - Local commits after `a5898c1`: `39897f1` (run 1) and `5946676` (run 2), plus this planning change.
  - Not pushed until the push checks (gitleaks, the visibility row) are done; the lab stays at `a5898c1`.
