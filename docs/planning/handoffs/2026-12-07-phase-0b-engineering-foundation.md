# Handoff: 0B Engineering foundation

| Field | Value |
|---|---|
| Date | 2026-12-07 (session end) |
| Phase or subphase | 0B (prompt: [`prompts/00-engineering-foundation.md`](../../../prompts/00-engineering-foundation.md)) |
| Environment | macOS local session (Daniel's M2 MacBook Pro, macOS 26.5.1, VS Code) and `agentforge-lab` through the binding SSH workflow, non-root only. Not hosted CI (it cannot start), not the Coolify VPS |
| Branch | `chore/phase-0b-engineering-foundation` |
| Starting `main` SHA | `fed05225b041fe8faebf6c0354864d059176e2e1` (PR #2 merge) |
| Ending state | [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3) open against `main`, not merged: hosted CI cannot start (REC-0A-11) and DEC-0B-05 keeps the pull request open until the required checks pass. Details in section 8 |
| Model and effort used | `opus`, effort `xhigh` as set for this model in the user's Claude Code settings (not confirmed with `/effort status` during the session); Claude Code 2.1.337 in the VS Code extension |

## 1. Scope executed and scope not executed

- Executed:
  - Prerequisite inventory on both machines before any change. Daniel's four decisions (2026-12-07): user-space tool installs on the Mac (DEC-0B-02), vcpkg at one pinned baseline on the Mac and in the lab (DEC-0B-03), source transfer over SSH with no GitHub credential on the guest (DEC-0B-04), pull requests open until hosted CI passes (DEC-0B-05).
  - `packages/contracts`: sensor process event contract v1 (draft) with synthetic fixtures (1 valid, 26 invalid), shared `expectations.json`, a TypeScript reader, contract tests, and the contract drift check with a frozen v1.0 snapshot (NFR-EVD-001, DEC-0B-09).
  - Native foundation: root CMake project (C++20, no module scanning, DEC-0B-07), six presets, build options, `vcpkg.json` at a pinned baseline, `.clang-format` and `.clang-tidy` (LLVM 18, DEC-0B-08), VS Code recommendations, tasks and an LLDB launch configuration.
  - `native/forge-sensor` portable core: `Result`, `ProcessEventV1`, `EventSource`, bounded fixture loader, `MockEventSource`, 31 GoogleTest tests ([README](../../../native/forge-sensor/README.md)).
  - `scripts/verify-ebpf-env.sh` 0.1.0 with its test suite (181 tests on the Mac) and the lab-only `--generate-vmlinux` mode, implemented and tested with fixtures but not run in the lab.
  - `scripts/check-licenses.mjs` with `scripts/license-policy.json` and tests (FR-SEC-004, DEC-0B-10).
  - CI jobs `secrets`, `licenses`, `native-format`, `native-lint`, `native-linux`, `native-sanitizers`, `native-linux-integration-compile` and `verify-ebpf-env`, plus the manual `native-macos` workflow; every action pinned by commit SHA.
  - Lab setup without sudo: vcpkg in `~/vcpkg`, bare repository `~/src/AgentForge.git` and detached checkout `~/src/AgentForge`.
  - Documentation: SRS 0.2, ADR-0006 to ADR-0009 Phase 0B records, threat model 0.2, traceability, API conventions, Linux validation guide, environment and support matrix, `DEVELOPMENT.md`, `README.md`, `ROADMAP.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, planning records and this handoff. The lab-related prompts and the Phase 1 prompts were aligned with what 0B delivered (REC-0B-05, REC-0B-11).
- Deliberately not executed:
  - Anything from Phase 1: no BPF program, loader, kernel collection or live evidence.
  - `--generate-vmlinux` in the lab, any privileged step, any package installation by the session in the lab (Daniel installed `zip` and `unzip`), and any snapshot operation.
  - The evidence-envelope draft schema FR-EVD-001, moved to 2A (REC-0B-01; Daniel's confirmation pending).
  - The merge, blocked by hosted CI.
  - Any action on the website repository, Vercel, the Coolify VPS or other infrastructure.
  - A dedicated secret scanner (owner decision, AR-0B-01).

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| 0A Verified before 0B | 0A merged (PR #1 and PR #2) but hosted CI never ran | Daniel authorized 0B on 2026-12-07 (DEC-0B-01); 0A stays Implemented |
| 0B delivers a draft evidence-envelope schema (FR-EVD-001) | The 0B prompt leaves canonicalization and hashing to 2A, and an envelope fixture needs a content hash | Moved to 2A, pending Daniel's confirmation (REC-0B-01) |
| Lab fetches from GitHub (`git fetch origin`) | Owner decision 3: no GitHub credential on the guest | Bare repository filled from the Mac over SSH (REC-0B-05, DEC-0B-04) |
| Clang builds in the lab and in CI | Every Clang configure failed in CMake's Threads check (no `clang-scan-deps`) | Module scanning off (REC-0B-07, DEC-0B-07) |
| `asan` and `tsan` pass on the Mac | Both fail for any program on macOS 26.5.1, with Apple Clang 17 and LLVM 18 | BLOCKED on the Mac; the lab runs both (REC-0B-08) |
| Phase 1 prompts match the 0B result | They predated 0B: presets, file layout, drift check, lab dependencies and Mac sanitizer status were open | Aligned in this pull request (REC-0B-11) |
| Website hosting per DEC-OPS-01 (Coolify) | Daniel reports the website now deploys to Vercel from a separate repository | Recorded only (REC-0B-10); nothing touched |

The rest (REC-0B-02, REC-0B-03, REC-0B-04, REC-0B-06, REC-0B-09) is in [decisions.md](../decisions.md#discrepancies-found-and-reconciled-in-phase-0b).

## 3. Files changed, decisions, ADRs and requirements

- Files, by commit:
  - `82ce75c`: `packages/contracts/**`.
  - `bb8924f`: `CMakeLists.txt`, `CMakePresets.json`, `vcpkg.json`, `cmake/`, `native/`, `.clang-format`, `.clang-tidy`, `.vscode/`.
  - `57d76e0`: `scripts/verify-ebpf-env.sh`, `scripts/tests/`, `.github/workflows/ci.yml`, `.github/workflows/native-macos.yml`, `.github/actions/setup-vcpkg/`.
  - `6a2e88a`: the module-scanning fix, the drift check and its snapshot, the SBOM step.
  - `5ea4878`: `scripts/check-licenses.mjs`, `scripts/license-policy.json`, their tests and the `licenses` job.
  - Documentation commit: the files listed in section 1 and [docs/evidence/phase-0b/README.md](../../evidence/phase-0b/README.md).
- Decisions: DEC-0B-01 to DEC-0B-13 and REC-0B-01 to REC-0B-11 in [decisions.md](../decisions.md). ADRs: [ADR-0006](../../adr/ADR-0006-polyglot-stack.md), [ADR-0007](../../adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../../adr/ADR-0008-native-linux-target-and-validation-lab.md) and [ADR-0009](../../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) gained Phase 0B records and stay Proposed.
- Requirements with updated traceability rows: FR-SEN-001, FR-SEN-013, FR-SEN-014, NFR-SEN-004, NFR-SEN-005, NFR-SEN-006, FR-EVD-008, NFR-EVD-001, FR-SEC-001 to FR-SEC-005, NFR-SEC-001, NFR-SEC-003, NFR-SEC-004 and NFR-SEC-005. FR-EVD-001 now points to 2A. SRS-AF-001 is at version 0.2 (264 requirements).

## 4. Commands and results

Full commands, exit codes and outputs: [docs/evidence/phase-0b/README.md](../../evidence/phase-0b/README.md). Summary:

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Root check | Mac | code of `5ea4878` | `pnpm check` | 0 | PASS | Format, lint, typecheck; ui 40, contracts 78, website 24 tests; 41 of 41 pages |
| Native `dev`, `release` | Mac | code of `5ea4878` | `cmake --preset <p> && cmake --build --preset <p> && ctest --preset <p>` | 0 | PASS | 31 of 31 each, 0 warnings, Apple Clang 17 |
| Native `asan`, `tsan` | Mac | | `ctest --preset asan`, `ctest --preset tsan` | not 0 | BLOCKED | REC-0B-08 |
| clang-format 18, clang-tidy 18, ShellCheck | Mac | code of `5ea4878` | as in the evidence file | 0 | PASS | 12 files formatted; 6 files, 0 clang-tidy findings; no ShellCheck finding |
| Script tests | Mac | code of `5ea4878` | `bash scripts/tests/verify-ebpf-env.test.sh` | 0 | PASS | 181 passed |
| License tests and inventory | Mac | code of `5ea4878` | `node --test ...`; `node scripts/check-licenses.mjs ...` | 0; 1 (npm), 0 (native) | PASS; FAIL by design | 10 of 10; 5 npm packages await approval; 4 native ports allowed |
| `ci-linux` | Lab | `5ea4878` | `--parallel 1`, GCC 13.3.0 and Clang 18.1.3 | 0 | PASS | 31 of 31 each, 0 warnings |
| `linux-integration` | Lab | `5ea4878` | `--parallel 1`, GCC 13.3.0 | 0 | PASS | eBPF prerequisites found; no BPF target; 31 of 31 |
| `asan`, `tsan` | Lab | `5ea4878` | Clang 18.1.3, `--parallel 1`, tests under `setarch -R` | 0 | PASS | 31 of 31 each, 0 sanitizer reports |
| Script default mode, `--json`, tests | Lab | `5ea4878` | `bash scripts/verify-ebpf-env.sh`; `--json`; test suite | 0, 0, 0 | PASS | Portable and eBPF build ready; live readiness `not_verified`; 180 passed, 1 skipped (no shellcheck in the lab) |
| Secret scan | Mac | `5ea4878` and history | CI pattern scan; history scan | 1 (no match); 0 matches | PASS | Positive control detected in a scratch repository |
| Hosted CI | GitHub Actions | | | | NOT RUN | `startup_failure` before any job (REC-0A-11) |

## 5. Security, privacy and evidence impact

- New trust boundaries: the lab receives code only as an exact pushed commit through SSH; the guest holds no credential. CI tokens are `contents: read` and every action is pinned by SHA. Threat model section 10 lists threats B-01 to B-13 and the accepted risk AR-0B-01 (pattern-based secret scan).
- Data: only synthetic fixtures. Every fixture record is `source_kind: synthetic_fixture`, and the loader rejects any other value. No real event, secret, customer data or telemetry is in the repository or the lab logs.
- Evidence: Phase 0B produces no evidence in the forensic sense. The evidence file records test results only. The owner-reported reference smoke tests of 2026-12-06 are cited, never repeated or relabeled.
- Supply chain: dependencies are pinned (vcpkg baseline, pnpm lockfile, action SHAs) and checked against a license policy. R-13 in the threat model records that pinning gives reproducibility, not trust.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Hosted CI on the pull request head | NOT RUN | Daniel fixes the organization's Actions or billing setting (REC-0A-11) | Push any commit or re-run: `gh run list --branch chore/phase-0b-engineering-foundation` |
| `licenses` job | Will FAIL by design | Daniel approves or rejects the three exception groups in `scripts/license-policy.json` | `node scripts/check-licenses.mjs --pnpm <inventory>` |
| Mac `asan`, `tsan` | BLOCKED | A macOS or Xcode update that fixes the sanitizer runtimes | `cmake --preset asan && cmake --build --preset asan && ctest --preset asan` |
| LLDB launch in VS Code | NOT RUN | Daniel starts "forge_sensor_tests (dev, CodeLLDB)" once | Run and Debug view in VS Code |
| `--generate-vmlinux` | NOT RUN | Owner authorization, in 1B | `bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir build/linux-integration/generated` (lab) |
| x86-64 Linux builds | NOT RUN | Hosted CI | CI `native-linux` |
| FR-EVD-001 move to 2A | Pending | Daniel's confirmation (REC-0B-01) | None |

## 7. Lab cleanup checklist (Linux work only)

- [x] No BPF program or link loaded: none exists in Phase 0B; nothing to detach.
- [x] No synthetic workload, cgroup, spool or temporary directory created; build output stays in `~/src/AgentForge/build` (180 MB).
- [x] No temporary credential created; no GitHub credential on the guest.
- [x] Sanitized report exported: [docs/evidence/phase-0b/README.md](../../evidence/phase-0b/README.md). Raw logs stay in the guest (`~/lab-final-5ea4878-*`, 19 files, and the earlier `~/lab-final-*`).
- [x] `free -h` and `df -h /` recorded after the run: 1.5 GiB available, 24 GB disk available.
- [ ] VM powered off: **no**. It was running before the session and was left running. Powering it off is Daniel's call: `ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`.
- [x] No snapshot created, restored or deleted.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3) | `4f431c7` when opened; the follow-up commit that records the PR link is the head after it | NOT RUN: the push and `pull_request` runs for `4f431c7` (11:04:10 and 11:04:47 UTC) ended in `startup_failure` with zero jobs | Squash, once eligible | None | Open; GitHub reports it mergeable with no conflicts; blocked by hosted CI (DEC-0B-05) |

The repository's Actions settings were read on 2026-12-07 with `gh api`: Actions enabled, all actions allowed, default token read-only. The block is at the organization or billing level ([decisions.md](../decisions.md#open-owner-decisions), "Hosted CI").

## 9. Open owner decisions

The full table with reasons is in [decisions.md](../decisions.md#open-owner-decisions). The ones that block the 0B gate or the start of Phase 1:

| Decision | Recommended option | Reason |
|---|---|---|
| Hosted CI setting | Fix the organization's Actions and billing settings so runs can start | The pull request cannot merge before a green run (DEC-0B-05) |
| Phase 1 plan (section 13) | Approve, starting with 1A at `opus` and `high` effort in a local session | The 0B gate requires an approved plan |
| License exceptions | Approve the three exception groups as used today; require an LGPL review before any container or server bundle ships libvips | The `licenses` job fails until then |
| REC-0B-01 | Confirm FR-EVD-001 in 2A | The envelope needs 2A's canonicalization for its content hash |
| ADR statuses | Accept ADR-0006 and ADR-0008; accept ADR-0007's semantic rules; keep ADR-0009 Proposed until legal review | Each now records verified 0B facts |
| Secret scanner (AR-0B-01) | Decide before Phase 1D creates collector keys | The pattern scan covers seven formats only |

## 10. Model and effort

`opus` throughout, effort `xhigh` per the user's settings for this model; no escalation or model change. Claude Code 2.1.337 (VS Code extension). The session ran across several context windows, with conversation summaries in between. Every result in this handoff and the evidence file was re-run or read back from command output, not taken from a summary.

## 11. Recommended next model and effort

- Finishing 0B (CI fixes and merge once hosted CI starts): `sonnet` at `high`, because it is checking and small fixes; `opus` at `high` if a native CI job fails for reasons not seen in the lab.
- Phase 1A: `opus` at `high`, as [01a section 5](../../../prompts/01a-sensor-portable-core.md#5-model-and-effort) recommends: C++20 interface design, RAII, concurrency and parser safety.

## 12. Next-session instruction

Once Daniel has fixed the hosted CI setting:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/00-engineering-foundation.md completely. Continue 0B from the remaining steps in the latest handoff only: confirm the required CI jobs on the 0B pull request head, fix in-scope failures, merge it under the delivery policy, record the merge SHA, report results and stop at the phase boundary.

Once 0B is merged and Daniel has approved the Phase 1 plan and authorized 1A (from [01a section 22](../../../prompts/01a-sensor-portable-core.md#22-session-start-instruction)):

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/01-forgesensor.md and prompts/01a-sensor-portable-core.md completely. Execute only 1A, use agentforge-lab only through the binding SSH workflow for non-root builds, tests and bounded fuzz runs, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.

## 13. Phase 1 plan for owner approval

The plan follows [01-forgesensor.md](../../../prompts/01-forgesensor.md) and its subphase prompts, which this pull request aligned with the delivered 0B foundation (REC-0B-11). Requirements, scope and gates are unchanged; only facts about 0B and the commands that depend on them were corrected.

**Order.**

1. **1A, portable core** (2 sessions): replaces 0B's minimal `EventSource` with the six interfaces from CLAUDE.md section 8. Adds the `raw_event_v1` wire layout and bounds-checked parser, bounded queues, sequencing and gap tracking, the normalizer and pipeline with cancellation, health v1, strict configuration loading, and a mock source with fault injection. Adds fuzz targets and Google Benchmark.
2. **1B, eBPF exec and exit** (2 to 3 sessions): CO-RE programs, skeletons, libbpf loader, ring buffer, scope filter, drop counters and least privilege. The first live lab observations of a known synthetic workload come from this subphase.
3. **1C, file and network metadata** (2 sessions): selected hooks, scope enforcement and redaction, with coverage reported honestly.
4. **1D, attribution, transport, spool and health** (2 to 3 sessions): its portable parts may start after 1A on a separate branch, and its lab validation needs 1B.
5. **Phase 1 gate review** after all four merge. Phase 2A may start after 1A if Daniel instructs it, because it needs only 1A's fixtures.

**Where each kind of work runs.**

- The Mac runs authoring, `dev` and `release`, the contract tests, formatting and linting.
- While the Mac sanitizers stay blocked (REC-0B-08), the lab runs `asan`, `tsan` and the bounded fuzz runs with Clang 18 under `setarch -R`, non-root, with `--parallel 1`. The commands are in 01a section 16.
- Linux CI runs the same jobs once hosted CI can start. Until then every CI item is NOT RUN, and no pull request merges (DEC-0B-05).

**What 1A must respect from 0B.**

- Evolve `Result`, `ProcessKey` and `BootId` instead of duplicating them.
- Keep the fixture loader's bounds and its append-only error codes.
- Pass the contract drift check: `process-event` gains a v1.1 snapshot and pin if fields are added, and health v1 starts with its own v1.0 snapshot, pin and expected-list entry. v1 enums are closed.
- Add `benchmark` to `vcpkg.json` and to the `native` map in `scripts/license-policy.json`.
- Add a `fuzz` preset so lab fuzz builds get the vcpkg toolchain.

**Owner approvals the plan will ask for, in order.**

| When | Approval |
|---|---|
| Now | This plan, and the start of 1A |
| 1A | None privileged. Google Benchmark is Apache-2.0, already on the allowed list; the session verifies the license its SPDX document reports |
| Start of 1B | `--generate-vmlinux` in the lab; the privileged feature probe; each load, attach and detach run, authorized command by command with an owner-typed sudo password; the capability set (prefer `CAP_BPF` and `CAP_PERFMON` over `CAP_SYS_ADMIN`) |
| Before the 1B gate | OD-05: kernel support floor and an x86-64 live environment, or an explicit record that x86-64 live stays BLOCKED |
| 1D | The OpenSSL source if the lab cannot build the vcpkg port within its budget (the lab already has Ubuntu's `libssl-dev` 3.0.13); the dedicated secret scanner (AR-0B-01) before collector keys exist |

**Risks.**

- Hosted CI may stay blocked, which stops every merge. Lab and Mac results are recorded, but the CI gate items stay NOT RUN.
- The lab is the only sanitizer environment while the Mac is blocked.
- 2 GiB of guest memory limits fuzzing and benchmarks: keep them bounded, and raise guest RAM to 3072 MiB only with Daniel's approval.
- 1B: bpftool 7.4 reports libbpf 1.4 while the linked library is 1.3; the skeleton compatibility needs a test.
- 1C: arm64 has no legacy `open`, `creat`, `unlink` or `rename` syscalls.
- Live results apply only to the lab's kernel 6.8 on `aarch64`.

**Acceptance.** Each subphase uses the acceptance criteria in its prompt (01a section 18 for 1A), and the phase uses the exit gate in 01-forgesensor.md section 18. Results are labeled portable/mock, Linux compile-only, environment preflight or live lab, never mixed. A BLOCKED item counts only with Daniel's acceptance.

**Approval status: pending.** Phase 1 does not start until Daniel approves this plan and explicitly authorizes 1A.

---

## Addendum, 2026-12-07: owner decisions and the hosted CI cause

Appended later in the same session; the sections above are unchanged. Where this addendum differs from them, the addendum applies.

**Hosted CI cause (REC-0B-12).** Daniel confirmed that the `startup_failure` runs come from a GitHub organization billing restriction, caused by a temporary payment problem outside the project. Hosted CI is now recorded as **BLOCKED (billing)** in the evidence record, `current.md`, `implementation-status.md`, the roadmap, the threat model (B-11), the changelog, the README, the phase index and the traceability matrix. No CI result is claimed. PR #3 stays open and is not merged (DEC-0B-05); the merge policy and the CI checks are unchanged.

**License exceptions approved (DEC-0B-14).** On 2026-12-07 Daniel approved all three exceptions:

- `axe-core` and `@axe-core/playwright` (MPL-2.0);
- `lightningcss` and its platform binaries (MPL-2.0);
- `@img/sharp-libvips-*` (LGPL-3.0-or-later), with a condition. Unmodified use in development, builds and hosting that J-Wise Tech Solutions operates is allowed. An LGPL compliance review is required before any artifact that contains libvips (a container image, desktop or server bundle) is distributed to anyone else.

Before the approval was recorded, the libvips note was corrected (REC-0B-13): the standalone build and the root `Dockerfile`'s runtime image do contain libvips. Commit `b73bbd5` records the approvals. At that commit, on the Mac:

- the license tests pass 10 of 10;
- the npm license check exits 0 (405 packages: 400 allowed, 5 under approved exceptions);
- the native license check exits 0.

Details are in the [evidence record](../../evidence/phase-0b/README.md), section 3.

**Phase 1 plan approved, 1A authorized (DEC-0B-15).** Section 13's approval status is now: approved by Daniel on 2026-12-07. Phase 1A runs in a fresh local session with model `opus` at effort `high`. This session does not start it.

**Branching while CI is blocked (DEC-0B-16).** New work goes into stacked pull requests, which merge later with merge commits. A dated, temporary note in [SESSION-PROTOCOL.md section 8.1](../../../prompts/SESSION-PROTOCOL.md#81-branches-and-commits) carries the rules. This replaces "Squash, once eligible" in section 8 for PR #3: once CI passes on its exact head, PR #3 merges with a merge commit, so the stacked branches and the lab-validated SHAs stay in `main`'s history.

**Section 9, updated.** Resolved: the cause of the hosted CI failure (organization billing, which Daniel must restore), the Phase 1 plan and the license exceptions. Still open: restoring billing, REC-0B-01, the ADR statuses, the secret scanner (AR-0B-01) and the other rows in [decisions.md](../decisions.md#open-owner-decisions).

**Section 12, superseded.** The next-session instructions are now:

For Phase 1A, which can start now while CI is still blocked:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md (including the temporary note in section 8.1), docs/planning/current.md, the latest handoff, prompts/01-forgesensor.md and prompts/01a-sensor-portable-core.md completely. Execute only 1A on branch feat/forgesensor-portable-core, cut from the tip of chore/phase-0b-engineering-foundation, with its pull request against that branch (DEC-0B-16). Use agentforge-lab only through the binding SSH workflow for non-root builds, tests and bounded fuzz runs. Nothing merges while hosted CI is blocked; report results and stop at the phase boundary.

For the merge, once Daniel has restored billing:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/00-engineering-foundation.md completely. Confirm the required CI jobs on the head of PR #3 and fix in-scope failures in that pull request. Merge it with a merge commit under the delivery policy and DEC-0B-16, and record the merge SHA. Then take the stacked pull requests bottom-up as DEC-0B-16 describes. Report results and stop at the phase boundary.

**Requirements amendment.** Daniel also asked for a targeted gap analysis of the requirements for integrated project management and AI team collaboration. To keep PR #3's scope unchanged, it goes into a separate stacked docs pull request from branch `docs/srs-pm-collaboration`, cut from the 0B tip.

**Lab.** No lab command ran for these decisions: the policy file is not a build input. `agentforge-lab` was still running at the end of the session (`VBoxManage list runningvms`). Powering it off is Daniel's decision.

---

## Addendum, 2026-12-07: requirements gap analysis (branch `docs/srs-pm-collaboration`)

Appended on the stacked docs branch only. The 0B pull request does not contain this section.

**Method.** The session read CLAUDE.md sections 1, 2, 5 and 6, SRS 0.2 (every area, scope, data classification and summary), the traceability matrix, the module map and architecture overview, and prompts 07, 07a, 07b, 07d, 10, 10b, 11, 11a and 11b. It searched them for backlog, work items, milestones, assignment, comments, mentions, notifications, summaries, handoffs, Slack, Linear, Jira and collaboration.

**Already specified, so not repeated.** The backlog, work breakdown and milestones as lifecycle documents (FR-LIF-001); requirement coverage per workflow (FR-LIF-006, prompt 07d); the coordinator's work-item graph inside one run (prompt 07b); the approval inbox with separation of duties (FR-POL-003); review history (FR-ART-003); Slack, Linear and Notion as automation connectors (FR-AUT-005); approval notifications in the extension (prompt 11b) and escalation notifications (prompt 10b).

**Added in SRS 0.3** (REC-0B-14), all Planned: FR-LIF-007 to FR-LIF-012, FR-AUT-006, FR-WAP-004, FR-EXT-004 and NFR-SEC-006, plus OD-16, a retention row, an out-of-scope statement (no standalone project management product) and threat model section 6.13. The matrix has 274 rows. No existing requirement, acceptance criterion, prompt, ADR or module changed. The prompts for 7D, 10B, 11A and 11B do not name the new rows yet; aligning them needs Daniel's go-ahead. The amendment awaits Daniel's review under OD-01.

**Owner approval, same day (DEC-0B-17).** Daniel approved the ten requirements under OD-01. Prompts 07d, 10b, 11a and 11b (revision 1.1) now reference them with only the acceptance criteria they need: keys 7D-F10 to 7D-F15 and 7D-N07, 10B-F21, 11A-F21 and 11B-F18. OD-16 stays open, and AgentForge must not become a standalone project management application. The amendment stays in PR #4, which does not merge while hosted CI is blocked. The rest of OD-01 (approval of the SRS as version 1.0) is still open.

---

## Addendum, 2026-12-07: Phase 1A start

Appended at the end of the same session. Where it differs from the sections and addenda above, it applies; it replaces the Phase 1A instruction in the previous addendum.

**State when this session stopped.**

| Pull request | Branch | Base | State |
|---|---|---|---|
| [#3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), Phase 0B | `chore/phase-0b-engineering-foundation` | `main` | Open, not merged: hosted CI BLOCKED (billing, REC-0B-12) |
| [#4](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/4), SRS 0.3 amendment | `docs/srs-pm-collaboration` | `chore/phase-0b-engineering-foundation` | Open, not merged. Docs only. Daniel approved its ten requirements under OD-01 (DEC-0B-17, recorded in PR #4) and prompts 07d, 10b, 11a and 11b were aligned there. OD-16 stays open |

Neither pull request merges while hosted CI is blocked (DEC-0B-05, DEC-0B-16).

**Approved base for 1A.** Branch `feat/forgesensor-portable-core` from the tip of `chore/phase-0b-engineering-foundation`, which is the commit that adds this addendum. Open its pull request against `chore/phase-0b-engineering-foundation`, so it stacks on PR #3 as a sibling of PR #4. Before branching, fetch and confirm that the local tip equals `origin/chore/phase-0b-engineering-foundation`. If the 0B branch has moved since, branch from the new tip and say so in the pull request.

**PR #4 and 1A.** Do not branch from `docs/srs-pm-collaboration`, merge it, or cherry-pick from it. None of its requirements (FR-LIF-007 to FR-LIF-012, FR-AUT-006, FR-WAP-004, FR-EXT-004, NFR-SEC-006) belong to 1A, and DEC-0B-17 exists only in PR #4 until it merges. 1A works from SRS 0.2 as it is on the 0B branch. Records that 1A changes (`current.md`, the traceability matrix, `CHANGELOG.md`, the decision log) will meet PR #4's edits of the same files when both reach `main`. Expect conflicts there, and resolve them with a merge that keeps both sides.

**Stacked pull request protocol (DEC-0B-16; [SESSION-PROTOCOL.md section 8.1](../../../prompts/SESSION-PROTOCOL.md#81-branches-and-commits)).**

- Bring new commits from the 0B branch into the 1A branch with `git merge chore/phase-0b-engineering-foundation`. Never rebase a pushed branch, never force-push, never merge a child into its parent.
- 1B branches from 1A; 1C from 1B would be the third level above PR #3, so ask Daniel first.
- When CI runs again, merge bottom-up with merge commits: PR #3 into `main` first. Then, for PR #4 and the 1A pull request, one at a time: retarget to `main` with `gh pr edit <n> --base main` before any base branch is deleted, merge `main` into the branch, resolve conflicts, and merge only after CI passes on that exact head. Record every merge SHA.

**Daniel's uncommitted edit.** `prompts/11a-design-system-forge-web.md` holds Daniel's uncommitted Prettier reflow in the main working tree. Creating the 1A branch from the current `HEAD` (for example with `git switch -c`) carries it over unchanged. Never stage, stash, revert or check it out; stage explicit paths only. PR #4 also edits the committed version of this file (revision 1.1, row 11A-F21), so Daniel's reflow will need reconciling once PR #4's changes reach his working copy. That is Daniel's call, not a 1A task.

**Lab.** Unchanged: push the exact commit from the Mac to the guest's bare repository `~/src/AgentForge.git` over SSH, check it out in `~/src/AgentForge`, build and test as the non-root user with `--parallel 1`, and cite the SHA with every result (DEC-0B-04). No GitHub credentials on the guest. Privileged steps need Daniel's authorization. `agentforge-lab` was still running when this session stopped.

**Session-start instruction for 1A (supersedes the one in the previous addendum).**

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md (including the temporary note in section 8.1), docs/planning/current.md, the latest handoff including its last addendum, prompts/01-forgesensor.md and prompts/01a-sensor-portable-core.md completely. Fetch and confirm that the local chore/phase-0b-engineering-foundation equals its origin. Execute only 1A on branch feat/forgesensor-portable-core, cut from that tip, with its pull request against chore/phase-0b-engineering-foundation (DEC-0B-16). Leave PR #4 (docs/srs-pm-collaboration) alone, and leave the uncommitted prompts/11a edit unstaged. Use agentforge-lab only through the binding SSH workflow for non-root builds, tests and bounded fuzz runs. Nothing merges while hosted CI is blocked; report results and stop at the phase boundary.
