# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-07 (local Mac session, Phase 0B) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Current phase | **0B, engineering foundation** ([prompt](../../prompts/00-engineering-foundation.md)), authorized by Daniel on 2026-12-07 (DEC-0B-01) |
| Phase status | **In progress**. The implementation and local validation are complete on branch `chore/phase-0b-engineering-foundation`. [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3) against `main` stays open until hosted CI passes (DEC-0B-05); hosted CI cannot start yet (REC-0A-11). After the merge the status becomes Implemented. Verified also needs a green CI run on the merged revision and Daniel's approval of the Phase 1 plan |
| Previous phase | 0A, public website: merged through [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) (`8f61f43`) and [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) (`fed0522`, merged by Daniel at 02:38:44 UTC on 2026-12-07). Daniel reports the website is deployed on Vercel from a separate repository (REC-0B-10) |
| Next phase | 1A, ForgeSensor portable core ([prompt](../../prompts/01a-sensor-portable-core.md)), only after Daniel approves the Phase 1 plan and explicitly authorizes 1A |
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
| Linux CI jobs and contract tests pass for the PR head | **NOT RUN** | Hosted CI ends in `startup_failure` before any job starts (REC-0A-11). PR #3's runs for `4f431c7` (11:04 UTC) ended the same way, with zero jobs. `native-macos` is manual-dispatch only and also cannot start |
| Lab: non-root build and test of the exact commit with `--parallel 1` | PASS | Commits `6a2e88a` and `5ea4878` (the last code commit): `ci-linux` (GCC 13.3.0 and Clang 18.1.3), `linux-integration`, `asan` and `tsan`, 31 of 31 each, 0 warnings, no sanitizer report |
| Script tests on macOS and Linux | PASS on the Mac (181) and in the lab (180, shellcheck skipped); Linux CI NOT RUN | Includes default-mode safety and every generate-mode path test |
| Script default mode on the Mac and in the lab | PASS | Lab exit 0 (portable and eBPF build ready); Mac exit 1 (eBPF unsupported by design) |
| C++ and TypeScript agree on every fixture; fixtures are `synthetic_fixture` | PASS | Both suites read the same `expectations.json` |
| VS Code: clangd only, tasks match the documented commands, LLDB launch on the Mac | Configuration PASS (inspection); LLDB launch **NOT RUN** | Needs a manual check by Daniel |
| No secrets; `.gitignore` covers build trees, `compile_commands.json`, `vcpkg_installed/`, `vmlinux.h` | PASS | Local scan of the working tree and all 17 commits: 0 matches; seeded key detected in a scratch repository. Pattern-based scanner accepted provisionally (AR-0B-01) |
| SRS, ADR-0006 to ADR-0009, threat model 0.2, traceability, support matrix | Done | ADRs stay Proposed until Daniel confirms them |
| Live kernel capability recorded as unverified; reference smoke tests cited as owner-reported only | Done | No BPF program built, loaded or attached in 0B |
| Phase 1 plan presented and approved | Presented; **approval pending** | [Handoff](handoffs/2026-12-07-phase-0b-engineering-foundation.md), section 13 |
| PR merged with merge SHA recorded | **Open** | [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3), no conflicts with `main`; kept open until hosted CI passes (DEC-0B-05) |

## 3. What happens next

1. Daniel fixes the organization's GitHub Actions or billing setting so that CI can start (REC-0A-11; the repository-level settings are already correct, see [decisions.md](decisions.md#open-owner-decisions)). A session then confirms that every required job passes on the head of [PR #3](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/3) and merges it under the delivery policy. If a job fails, the session fixes it in the same pull request.
2. Daniel reviews the 0B pull request and decides the open items in [decisions.md](decisions.md#open-owner-decisions). The three that block the gate are the Phase 1 plan, the license exceptions (the `licenses` job fails until they are decided) and the move of FR-EVD-001 to 2A (REC-0B-01).
3. Phase 1A starts with [prompts/01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md). It is not started automatically.

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| Hosted CI (GitHub Actions) cannot start | Blocked (organization or billing setting) | Daniel checks the organization's Actions and billing settings; the next session confirms a green run on PR #3 |
| License exceptions for MPL-2.0 (axe-core, lightningcss) and LGPL-3.0-or-later (`@img/sharp-libvips-*`) | Pending owner approval | Daniel approves or rejects each exception in `scripts/license-policy.json`; until then the `licenses` job fails by design |
| Mac sanitizer presets | Blocked (macOS 26.5.1 toolchain) | Recheck after the next macOS or Command Line Tools update; the lab and CI cover sanitizers |
| Live kernel validation of AgentForge code | Not applicable yet: no BPF program exists | Phase 1B in the lab, with owner authorization for privileged steps |
| `--generate-vmlinux` in the lab | Not run; needs owner authorization | Phase 1B |
| Existing Coolify production VPS | Excluded; not accessed in this session | None |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). The ones that affect the next step: approval of the Phase 1 plan, the license exceptions, FR-EVD-001's move to 2A, a dedicated secret scanner (AR-0B-01), the ADR statuses, and the fix of the hosted CI setting.
