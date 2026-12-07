# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-07 (local Mac session, Phase 0B; owner decisions, the hosted CI cause and the Phase 1A start recorded) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Current phase | **0B, engineering foundation** ([prompt](../../prompts/00-engineering-foundation.md)), authorized by Daniel on 2026-12-07 (DEC-0B-01) |
| Phase status | **In progress**. The implementation and local validation are complete on branch `chore/phase-0b-engineering-foundation`. [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3) against `main` stays open until hosted CI passes (DEC-0B-05). Hosted CI is **BLOCKED** by a GitHub organization billing restriction that Daniel confirmed on 2026-12-07 (REC-0B-12). After the merge the status becomes Implemented; Verified also needs a green CI run on the merged revision. Daniel approved the Phase 1 plan on 2026-12-07 (DEC-0B-15) |
| Previous phase | 0A, public website: merged through [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) (`8f61f43`) and [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) (`fed0522`, merged by Daniel at 02:38:44 UTC on 2026-12-07). Daniel reports the website is deployed on Vercel from a separate repository (REC-0B-10) |
| Next phase | 1A, ForgeSensor portable core ([prompt](../../prompts/01a-sensor-portable-core.md)), authorized by Daniel on 2026-12-07 (DEC-0B-15). It starts in a fresh local session (`opus`, `high` effort) on `feat/forgesensor-portable-core`, cut from the tip of `chore/phase-0b-engineering-foundation`, with its pull request against that branch (DEC-0B-16). It does not build on [PR #4](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/4). Start instructions: the handoff's last addendum, "Phase 1A start" |
| Latest handoff | [2026-12-07-phase-0b-engineering-foundation.md](handoffs/2026-12-07-phase-0b-engineering-foundation.md) |
| Evidence | [docs/evidence/phase-0b/README.md](../evidence/phase-0b/README.md) |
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

Nothing else is implemented. There is no eBPF program, kernel collection, live evidence, service, database, model call, MCP server, infrastructure, billing, identity or deployment from this repository.

## 2. Phase 0B gate checklist

From [prompt section 18](../../prompts/00-engineering-foundation.md). Commands and exit codes: [evidence record](../evidence/phase-0b/README.md).

| Gate item | Result | Notes |
|---|---|---|
| `dev`, `asan` and `release` presets pass from empty build directories on the Mac | `dev` and `release` PASS (31 of 31, 0 warnings); `asan` **BLOCKED** | macOS 26.5.1 sanitizer runtime fault, also seen with a hello-world (REC-0B-08). `tsan` blocked the same way |
| Linux CI jobs and contract tests pass for the PR head | **BLOCKED** | GitHub organization billing restriction, confirmed by Daniel on 2026-12-07 (REC-0B-12). Every run ends in `startup_failure` before any job starts (REC-0A-11); PR #3's runs for `4f431c7` (11:04 UTC) ended the same way, with zero jobs. `native-macos` is manual-dispatch only and also cannot start. No CI result exists, passing or failing |
| Lab: non-root build and test of the exact commit with `--parallel 1` | PASS | Commits `6a2e88a` and `5ea4878` (the last code commit): `ci-linux` (GCC 13.3.0 and Clang 18.1.3), `linux-integration`, `asan` and `tsan`, 31 of 31 each, 0 warnings, no sanitizer report |
| Script tests on macOS and Linux | PASS on the Mac (181) and in the lab (180, shellcheck skipped); Linux CI BLOCKED (billing) | Includes default-mode safety and every generate-mode path test |
| Script default mode on the Mac and in the lab | PASS | Lab exit 0 (portable and eBPF build ready); Mac exit 1 (eBPF unsupported by design) |
| C++ and TypeScript agree on every fixture; fixtures are `synthetic_fixture` | PASS | Both suites read the same `expectations.json` |
| VS Code: clangd only, tasks match the documented commands, LLDB launch on the Mac | Configuration PASS (inspection); LLDB launch **NOT RUN** | Needs a manual check by Daniel |
| No secrets; `.gitignore` covers build trees, `compile_commands.json`, `vcpkg_installed/`, `vmlinux.h` | PASS | Local scan of the working tree and all 17 commits: 0 matches; seeded key detected in a scratch repository. Pattern-based scanner accepted provisionally (AR-0B-01) |
| SRS, ADR-0006 to ADR-0009, threat model 0.2, traceability, support matrix | Done | ADRs stay Proposed until Daniel confirms them |
| Live kernel capability recorded as unverified; reference smoke tests cited as owner-reported only | Done | No BPF program built, loaded or attached in 0B |
| Phase 1 plan presented and approved | PASS: approved by Daniel on 2026-12-07; 1A authorized (DEC-0B-15) | [Handoff](handoffs/2026-12-07-phase-0b-engineering-foundation.md), section 13 and its addendum |
| PR merged with merge SHA recorded | **Open** | [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), no conflicts with `main`; kept open until hosted CI passes (DEC-0B-05), which is BLOCKED by billing (REC-0B-12) |

## 3. What happens next

1. **Hosted CI is BLOCKED** by the organization billing restriction (REC-0B-12). When Daniel restores billing, a session re-runs CI on the head of [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), fixes any failing job in the same pull request, and merges it with a merge commit once every required job passes on that exact head. The stacked pull requests then follow bottom-up, each retargeted to `main` and green on its own exact head first (DEC-0B-16).
2. **Development continues meanwhile on stacked branches** (DEC-0B-16; temporary note in [SESSION-PROTOCOL.md section 8.1](../../prompts/SESSION-PROTOCOL.md#81-branches-and-commits)). New work branches from the tip of `chore/phase-0b-engineering-foundation`, or from the open branch it depends on, and its pull request targets that branch. Nothing merges until CI runs. The Mac and `agentforge-lab` remain the build, test and validation environments, and every lab run cites an exact commit SHA.
3. **Phase 1A** ([prompts/01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md)) is authorized (DEC-0B-15). It starts in a fresh local session (`opus`, `high` effort) on `feat/forgesensor-portable-core`, cut from the 0B tip, with its pull request against `chore/phase-0b-engineering-foundation`, as a sibling of PR #4. It does not branch from, merge or cherry-pick PR #4, whose requirements are not 1A's. The 0B session does not start it; the [handoff's last addendum](handoffs/2026-12-07-phase-0b-engineering-foundation.md#addendum-2026-12-07-phase-1a-start) has the start instruction.
4. **Requirements amendment** for integrated project management and AI team collaboration: SRS 0.3 adds ten Planned requirements (FR-LIF-007 to FR-LIF-012, FR-AUT-006, FR-WAP-004, FR-EXT-004, NFR-SEC-006; REC-0B-14) in [PR #4](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/4) from branch `docs/srs-pm-collaboration`, stacked beside 1A on the 0B branch. Daniel approved them on 2026-12-07 (DEC-0B-17), and the affected prompts (07d, 10b, 11a, 11b) were aligned in the same pull request. OD-16 stays open. PR #4 merges after PR #3, retargeted to `main`, once CI passes on its exact head.
5. Daniel's other open items stay in [decisions.md](decisions.md#open-owner-decisions): the move of FR-EVD-001 to 2A (REC-0B-01), SRS approval (OD-01), the ADR statuses, a dedicated secret scanner (AR-0B-01) and the macOS CI cadence.

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| Hosted CI (GitHub Actions) cannot start | **Blocked: organization billing restriction** (owner-confirmed 2026-12-07, REC-0B-12) | Daniel restores billing when the payment problem is resolved; a session then re-runs CI on PR #3 and merges the stack bottom-up (DEC-0B-16) |
| Distributing an artifact that contains libvips (`@img/sharp-libvips-*`, LGPL-3.0-or-later): a container image, desktop or server bundle | Constraint attached to the approval (DEC-0B-14) | An LGPL compliance review before any such artifact goes to anyone outside J-Wise Tech Solutions. The other license exceptions are approved without conditions; the npm license check passes at `b73bbd5` |
| Mac sanitizer presets | Blocked (macOS 26.5.1 toolchain) | Recheck after the next macOS or Command Line Tools update; the lab and CI cover sanitizers |
| Live kernel validation of AgentForge code | Not applicable yet: no BPF program exists | Phase 1B in the lab, with owner authorization for privileged steps |
| `--generate-vmlinux` in the lab | Not run; needs owner authorization | Phase 1B |
| Existing Coolify production VPS | Excluded; not accessed in this session | None |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). Resolved on 2026-12-07: the Phase 1 plan (DEC-0B-15), the license exceptions (DEC-0B-14) and branching while CI is blocked (DEC-0B-16). Still open and relevant to the next steps: restoring organization billing for hosted CI, FR-EVD-001's move to 2A, SRS approval (OD-01), a dedicated secret scanner (AR-0B-01) and the ADR statuses.
