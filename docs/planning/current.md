# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-07 (local Mac session, Phase 1A ForgeSensor portable core) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Current phase | **1A, ForgeSensor portable core** ([prompt](../../prompts/01a-sensor-portable-core.md)), authorized by Daniel on 2026-12-07 (DEC-0B-15) |
| Phase status | **In progress: implementation and Mac and lab validation complete; not merged.** Branch `feat/forgesensor-portable-core`, stacked on the 0B branch (DEC-0B-16), with its pull request against `chore/phase-0b-engineering-foundation` ([PR #5](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/5)). Hosted CI is **BLOCKED** by a GitHub organization billing restriction (REC-0B-12), so nothing merges. 0B ([PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3)) is also still open for the same reason |
| Previous phase | 0A, public website: merged through [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) (`8f61f43`) and [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) (`fed0522`, merged by Daniel at 02:38:44 UTC on 2026-12-07). Daniel reports the website is deployed on Vercel from a separate repository (REC-0B-10) |
| Next phase | 1B, Linux eBPF process exec and exit adapter ([prompt](../../prompts/01b-linux-ebpf-process-events.md)), **not started**. It needs Daniel's go-ahead and his presence for every privileged lab step; it branches from the 1A tip (DEC-0B-16) |
| Latest handoff | [2026-12-07-phase-1a-portable-core.md](handoffs/2026-12-07-phase-1a-portable-core.md) (the 0B handoff and its addenda remain the record for 0B) |
| Evidence | [docs/evidence/phase-1a/README.md](../evidence/phase-1a/README.md); 0B: [docs/evidence/phase-0b/README.md](../evidence/phase-0b/README.md) |
| Related | [roadmap.md](roadmap.md), [implementation-status.md](implementation-status.md), [decisions.md](decisions.md), [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md), [SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md) |

Status vocabulary follows [SESSION-PROTOCOL.md section 9.1](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records): Planned, In progress, Implemented, Verified, Blocked.

## 1. What exists now

On `main` (Phase 0A):

- A private pnpm monorepo with root standards, formatting and editor configuration, and the CI workflow `.github/workflows/ci.yml`.
- `packages/ui` (design tokens) and `apps/website` (the public website). Details: [docs/evidence/phase-0a/README.md](../evidence/phase-0a/README.md).
- Engineering documentation (SRS, architecture, ADR-0001 to ADR-0012, threat model, API conventions, traceability, operations, commerce, design) and prompts for every phase.

On branch `chore/phase-0b-engineering-foundation` (Phase 0B, not yet merged):

- `packages/contracts`: the sensor process event contract v1 (draft), synthetic fixtures, shared expectations, contract tests and the contract drift check with a frozen v1.0 snapshot.
- Native build foundation: CMake presets (`dev`, `asan`, `tsan`, `release`, `ci-linux`, `linux-integration`), vcpkg at a pinned baseline, clang-format and clang-tidy configuration, VS Code workspace files.
- `native/forge-sensor`: the portable core (event types, `EventSource`, fixture loader, `MockEventSource`) with 31 tests.
- `scripts/verify-ebpf-env.sh` and its tests; `scripts/check-licenses.mjs` with `scripts/license-policy.json` and its tests.
- CI jobs for licenses, native format, lint, Linux builds, sanitizers, integration compile and the script. All actions are pinned by commit SHA.
- Updated SRS (0.2), ADR-0006 to ADR-0009, threat model (0.2), traceability matrix, Linux validation and development guides, support matrix and third-party notices.

On branch `feat/forgesensor-portable-core` (Phase 1A, stacked on 0B, not yet merged):

- `native/forge-sensor`: the six interfaces (`EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter`) with portable implementations; wire layout v1 shared by C and C++ and a bounds-checked, allocation-free parser; normalizer; sequencer and tracker; bounded queue; two-thread pipeline; health snapshots; strict configuration. The mock source is now the separate library `agentforge::sensor_mock` with a deterministic fault plan. 164 tests (163 under ThreadSanitizer), three libFuzzer harnesses, microbenchmarks.
- `packages/contracts`: process event 1.1 and health 1.0 with released snapshots, golden stream and health fixture; 90 contract tests.
- CI jobs `native-fuzz-smoke` and `native-bench-build`, and a portability check; not run (billing).
- SRS 0.4 (13 new requirements), threat model 0.3 (section 10A), ADR-0007 sequence addendum, API conventions section 4.8, traceability, decisions DEC-1A-01 to DEC-1A-16.

Nothing else is implemented. There is no eBPF program, kernel collection, live evidence, service, database, model call, MCP server, infrastructure, billing, identity or deployment from this repository.

## 2. Phase 1A gate checklist

From [prompt section 18](../../prompts/01a-sensor-portable-core.md). Commands, commits and exit codes: [evidence record](../evidence/phase-1a/README.md). The 0B checklist is in the [0B handoff](handoffs/2026-12-07-phase-0b-engineering-foundation.md); its open items (hosted CI, PR #3 merge, LLDB launch) are unchanged.

| Item (01a section 18) | Status | Evidence |
|---|---|---|
| Six interfaces with documented responsibilities | PASS | `native/forge-sensor/include/agentforge/sensor/*.hpp`, [sensor README](../../native/forge-sensor/README.md) |
| Wire layout compiles as C and C++ with static assertions | PASS (Mac Apple Clang; lab GCC 13.3.0 and Clang 18.1.3) | `raw_event_v1.h`, C translation unit in the test build, `0cf91a5` |
| Unit tests pass on macOS and Linux (GCC and Clang) | PASS locally and in the lab (164 of 164); hosted CI BLOCKED (billing) | Mac `dev` and `bench`, lab `ci-linux` both compilers, `0cf91a5` |
| Property tests and privacy marker test | PASS | Part of the 164; `property_test.cpp`, `privacy_test.cpp` |
| ASan, UBSan, TSan | PASS in the lab (`setarch -R`, Clang 18; 164 and 163 tests, 0 reports); Mac BLOCKED (REC-0B-08); hosted CI BLOCKED | Evidence record section 4 |
| Fuzz targets bounded runs; corpus replay everywhere | PASS in the lab (3 × 60 s, 0 crashes); corpus replay PASS on Mac and lab; CI `native-fuzz-smoke` BLOCKED | Evidence record section 5 |
| Golden output byte-identical and schema-valid in Vitest | PASS (Mac and lab native; Vitest in `pnpm check`) | `GoldenStream.*`, `packages/contracts` tests |
| Benchmarks recorded with methodology | PASS (Mac and lab, labeled portable microbenchmarks) | Evidence record section 6, `mac-bench.json`, `lab-bench.json` |
| Lab non-root run on the exact commit, cleanup checklist | PASS on `0cf91a5`; checklist complete except VM power-off (Daniel's decision) | Evidence record sections 4 and 10 |
| No Linux headers in portable targets | PASS (Mac build; `scripts/check-native-portability.sh` exit 0, and 1 on a planted header) | Evidence record section 3 |
| Docs, contracts, threat model, traceability, changelog; PR merged with SHA | Docs PASS; **PR open, not merged: BLOCKED** by hosted CI billing ([PR #5](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/5)) | This file, the [handoff](handoffs/2026-12-07-phase-1a-portable-core.md) |

## 3. What happens next

1. **Hosted CI is BLOCKED** by the organization billing restriction (REC-0B-12). When Daniel restores billing, a session re-runs CI on the head of [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), fixes any failing job in the same pull request, and merges it with a merge commit once every required job passes on that exact head. The stacked pull requests then follow bottom-up, each retargeted to `main` and green on its own exact head first (DEC-0B-16).
2. **Development continues meanwhile on stacked branches** (DEC-0B-16; temporary note in [SESSION-PROTOCOL.md section 8.1](../../prompts/SESSION-PROTOCOL.md#81-branches-and-commits)). New work branches from the tip of `chore/phase-0b-engineering-foundation`, or from the open branch it depends on, and its pull request targets that branch. Nothing merges until CI runs. The Mac and `agentforge-lab` remain the build, test and validation environments, and every lab run cites an exact commit SHA.
3. **Phase 1A is implemented and validated, not merged** (this session). Its pull request ([PR #5](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/5)) targets `chore/phase-0b-engineering-foundation` and stays open until hosted CI runs. When CI runs again, it merges after PR #3 and PR #4 per DEC-0B-16: retarget to `main`, merge `main` in, resolve the expected conflicts in `current.md`, the traceability matrix, the SRS counts, `CHANGELOG.md` and the decision log by keeping both sides (REC-1A-05), and merge only when CI passes on that head.
4. **Phase 1B** ([prompts/01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md)) waits for Daniel. It branches from the 1A tip and its pull request targets `feat/forgesensor-portable-core`. It is the first privileged lab work: each `sudo` step needs Daniel present. Start instruction: last section of the [1A handoff](handoffs/2026-12-07-phase-1a-portable-core.md).
5. **Requirements amendment** for integrated project management and AI team collaboration: [PR #4](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/4) from branch `docs/srs-pm-collaboration`, stacked beside 1A on the 0B branch. Daniel approved its ten requirements on 2026-12-07 (DEC-0B-17, recorded in PR #4), and the affected prompts (07d, 10b, 11a, 11b) were aligned in the same pull request. OD-16 stays open. It merges after PR #3, retargeted to `main`, once CI passes on its exact head.
6. Daniel's other open items stay in [decisions.md](decisions.md#open-owner-decisions): the move of FR-EVD-001 to 2A (REC-0B-01), SRS approval (OD-01), the ADR statuses (now including the ADR-0007 sequence addendum), whether the exec filename ever enters the contract (DEC-1A-03), powering off `agentforge-lab`, a dedicated secret scanner (AR-0B-01) and the macOS CI cadence.

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| Hosted CI (GitHub Actions) cannot start | **Blocked: organization billing restriction** (owner-confirmed 2026-12-07, REC-0B-12) | Daniel restores billing when the payment problem is resolved; a session then re-runs CI on PR #3 and merges the stack bottom-up (DEC-0B-16) |
| Distributing an artifact that contains libvips (`@img/sharp-libvips-*`, LGPL-3.0-or-later): a container image, desktop or server bundle | Constraint attached to the approval (DEC-0B-14) | An LGPL compliance review before any such artifact goes to anyone outside J-Wise Tech Solutions. The other license exceptions are approved without conditions; the npm license check passes at `b73bbd5` |
| Mac sanitizer presets | Blocked (macOS 26.5.1 toolchain) | Recheck after the next macOS or Command Line Tools update; the lab and CI cover sanitizers |
| Live kernel validation of AgentForge code | Not applicable yet: no BPF program exists | Phase 1B in the lab, with owner authorization for privileged steps |
| `agentforge-lab` power state | Running: started headless by the 1A session for its non-root runs | Daniel decides when to power it off (`ssh -t agentforge-lab 'sudo poweroff'`, then `VBoxManage list runningvms`) |
| `--generate-vmlinux` in the lab | Not run; needs owner authorization | Phase 1B |
| Existing Coolify production VPS | Excluded; not accessed in the 0B or 1A sessions | None |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). Resolved on 2026-12-07: the Phase 1 plan (DEC-0B-15), the license exceptions (DEC-0B-14) and branching while CI is blocked (DEC-0B-16). Still open and relevant to the next steps: restoring organization billing for hosted CI, FR-EVD-001's move to 2A, SRS approval (OD-01), a dedicated secret scanner (AR-0B-01) and the ADR statuses.
