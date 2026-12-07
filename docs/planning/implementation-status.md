# Implementation status

| Field | Value |
|---|---|
| Last updated | 2026-12-07 (repository transfer to `officialjwise/AgentForge` and merge of PR #3, PR #4 and PR #5) |
| Status vocabulary | Planned, In progress, Implemented, Verified, Blocked ([SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records)) |
| Related | [current.md](current.md), [roadmap.md](roadmap.md), [traceability matrix](../traceability/matrix.md) |

"Implemented" means code is merged but the phase gate is not yet fully verified. "Verified" needs real evidence for every acceptance criterion, including owner review where the gate requires it. A module with no code is Planned, however complete its prompt or design is.

## 1. Delivered in Phase 0A

Everything in this table merged into `main` through [PR #1](https://github.com/officialjwise/AgentForge/pull/1) (merge commit `8f61f43`) and [PR #2](https://github.com/officialjwise/AgentForge/pull/2) (`fed0522`, 2026-12-07), so it is Implemented. The website job now passes on hosted CI; the rows become Verified after the owner design review and per-row evidence on the merged revision. Daniel reports that the website is deployed on Vercel from a separate repository (REC-0B-10).

| Area | Location | Status | Evidence | Notes |
|---|---|---|---|---|
| Monorepo foundation (pnpm workspaces, Node 22, Prettier, EditorConfig, ignore rules) | repository root | Implemented | [ADR-0003](../adr/ADR-0003-monorepo-and-package-management.md) | Native, Python and Go toolchains arrive in their phases |
| CI: website and tokens job, secret pattern scan | `.github/workflows/ci.yml` | Implemented | Hosted CI runs since the repository transfer (ADR-0013): the website job and the secret scan passed on the exact heads of PR #3, PR #4 and PR #5 and on `main` at `7afebdb` and `b6206a2`. The organization billing block (REC-0B-12) is history | Actions pinned by commit SHA since Phase 0B; the secret scan stays pattern based until the owner chooses a scanner (AR-0B-01 in the [threat model](../security/threat-model.md)) |
| Design tokens and brand mark | `packages/ui` | Implemented | Vitest token and contrast tests ([evidence](../evidence/phase-0a/README.md)) | Brand is provisional until Daniel approves it |
| Public website | `apps/website` | Implemented, awaiting owner design review | [evidence](../evidence/phase-0a/README.md) | Concept previews use local state only; no backend |
| Website visual enhancement pass (device showcase, Forge IDE story, agent orbit, design studio, pipeline terminal, ForgeSensor and ForgeForensics previews, 16-group footer) | `apps/website/src/components/demos/`, `layout/` | Implemented | [evidence](../evidence/phase-0a/README.md), [screenshots](../evidence/phase-0a/screenshots/) | All data synthetic and labeled |
| Product film (Film V2) and homepage film section, back-ported from `officialjwise/AgentForge-Web` `b89f042` | `apps/explainer` (Remotion source, audio and narration scripts), `apps/website/src/components/film/`, `apps/website/public/media/explainer/` | Implemented: [PR #7](https://github.com/officialjwise/AgentForge/pull/7) merged as `2996eb0` after CI passed 13 of 13 jobs on `6eb57c4`; Film V2 owner-approved (DEC-WEB-04) | [Back-port handoff](handoffs/2026-12-07-website-film-v2-backport.md) | Film V2 is already live on Vercel from the mirror. Rendering is a local manual step; the masters stay outside Git. Not re-rendered by the back-port |
| Engineering documentation | `docs/` | Implemented (drafts where marked) | This folder | SRS and ADRs record what is decided; open items are marked |
| Phase and subphase prompts | `prompts/` | Implemented | [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) | Prompts describe planned work; they are not evidence of it |

## 1A. Delivered in Phase 0B

Everything in this table merged into `main` through [PR #3](https://github.com/officialjwise/AgentForge/pull/3) (merge commit `7afebdb`, 2026-12-07) after all 11 CI jobs passed on its exact head `1e86e2b` (run 47893384926), so it is **Implemented**. Commands, commits and exit codes: [Phase 0B evidence](../evidence/phase-0b/README.md); hosted runs: [migration handoff](handoffs/2026-12-07-repository-migration-reconciliation.md).

| Area | Location | Status | Evidence | Notes |
|---|---|---|---|---|
| Sensor process event contract v1 (draft), fixtures, expectations, contract tests | `packages/contracts` | Implemented (Phase 0B) | 78 of 78 tests on the Mac | Shared with the C++ fixture loader |
| Contract drift check with a frozen v1.0 snapshot | `packages/contracts/test/contract-compat.test.ts` | Implemented (Phase 0B) | Mutation runs: incompatible change, unreleased change and edited snapshot all fail; annotation-only passes | NFR-EVD-001 |
| Native build foundation (CMake presets, vcpkg baseline, format and lint configuration, VS Code files) | root, `cmake/`, `.vscode/` | Implemented (Phase 0B) | Mac `dev` and `release` PASS; lab `ci-linux` (GCC, Clang), `linux-integration`, `asan`, `tsan` PASS | Mac sanitizers BLOCKED (REC-0B-08) |
| ForgeSensor portable core (event types, `EventSource`, fixture loader, `MockEventSource`) | `native/forge-sensor` | Implemented (Phase 0B) | 31 of 31 tests on the Mac and in the lab | No kernel code; the Linux adapter is Phase 1B |
| Environment check script and tests | `scripts/verify-ebpf-env.sh`, `scripts/tests/` | Implemented (Phase 0B) | 181 checks on the Mac, 180 in the lab (shellcheck skipped there) | `--generate-vmlinux` not run in the lab |
| Dependency license check | `scripts/check-licenses.mjs`, `scripts/license-policy.json` | Implemented (Phase 0B) | 10 of 10 tests; at `b73bbd5`: 405 npm packages checked, 400 allowed, 5 under approved exceptions (exit 0); 4 native ports allowed | Daniel approved the three exceptions on 2026-12-07 (DEC-0B-14); libvips needs an LGPL review before any artifact containing it is distributed |
| CI jobs for licenses, native format, lint, Linux builds, sanitizers, integration compile and the script; manual `native-macos` | `.github/workflows/` | Implemented | All jobs passed on hosted CI after two CI fixes (REC-MIG-01, REC-MIG-02); `native-macos` (manual) not run | Every action pinned by commit SHA |
| SRS 0.2, ADR-0006 to ADR-0009 records, threat model 0.2, traceability, operations and development guides, notices | `docs/`, root | Implemented (Phase 0B) | This folder | ADRs stay Proposed until Daniel confirms them |

## 1B. Delivered in Phase 1A

Everything in this table merged into `main` through [PR #5](https://github.com/officialjwise/AgentForge/pull/5) (merge commit `844ccf4`, 2026-12-07) after all 13 CI jobs passed on its exact head `f1bba3e` (run 47897259361), so it is **Implemented**. The [Phase 1A evidence record](../evidence/phase-1a/README.md) has every local and lab command, commit and exit code.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| Wire layout v1 and bounds-checked, allocation-free parser | `native/forge-sensor/include/agentforge/sensor/wire/`, `src/wire_parser.cpp` | Implemented (Phase 1A) | Unit tests for all 14 rejection codes; C layout compile check; fuzz harness 60 s in the lab, 0 crashes | FR-SEN-015 |
| Six interfaces, normalizer, clocks, resolver, sequencer and tracker, bounded queue, sinks, pipeline, health, configuration | `native/forge-sensor/include`, `src` | Implemented (Phase 1A) | 164 of 164 tests on the Mac; lab at `0cf91a5`: `ci-linux` (GCC, Clang), `linux-integration`, `asan` 164 of 164, `tsan` 163 of 163, 0 warnings and 0 sanitizer reports | FR-SEN-002 to FR-SEN-004, FR-SEN-016 to FR-SEN-021, FR-SEN-023 |
| Mock source library with fault plan | `native/forge-sensor/mock` | Implemented (Phase 1A) | Mock source and pipeline tests | Replaces the 0B mock (DEC-1A-01); never linked by production targets |
| Contracts: process event 1.1, health 1.0, golden stream and health fixture | `packages/contracts` | Implemented (Phase 1A) | 90 of 90 contract tests on the Mac | Released snapshots pinned by hash |
| Fuzz harnesses, generated corpus, benchmarks, portability check | `native/forge-sensor/fuzz`, `bench`, `scripts/check-native-portability.sh` | Implemented (Phase 1A) | Corpus replay on every platform; benchmark tables in the evidence | Benchmarks are portable microbenchmarks, not sensor claims |
| CI jobs `native-fuzz-smoke`, `native-bench-build`, portability step | `.github/workflows/ci.yml` | Implemented | Passed on PR #5 head `f1bba3e` (run 47897259361) | Workflow pinned by commit SHA |
| SRS 0.4, ADR-0006 and ADR-0007 records, threat model 0.3, API conventions 4.8, module map, traceability, development guide | `docs/`, root | Implemented (Phase 1A) | This folder | |

## 2. Product modules

Every row below is **Planned** except ForgeSensor, whose portable core started in Phase 0B (section 1A) and was extended in Phase 1A (section 1B). No other module has code.

| Module | Planned phase | Prompt |
|---|---|---|
| ForgeSensor (C++ userspace, C eBPF, libbpf): portable core Implemented (0B, 1A); the Linux adapter, transport and spool Planned | 1A to 1D | [01-forgesensor.md](../../prompts/01-forgesensor.md) |
| ForgeForensics (envelope, integrity, vault, custody, provenance, verifier) | 2A to 2C | [02-forgeforensics.md](../../prompts/02-forgeforensics.md) |
| API foundation, persistence, ForgeIdentity, evidence API | 3A, 3B | [03-identity-control-plane.md](../../prompts/03-identity-control-plane.md) |
| ForgeRuntime and ForgeTerminal | 4A to 4D | [04-forgeruntime.md](../../prompts/04-forgeruntime.md) |
| Policy and approvals, ForgeMCP gateway, Git and GitHub App, connectors | 5A to 5C | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) |
| Model gateway, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, ForgeBrowser, CLI alpha | 6A to 6F | [06-forgecore-ai-agents.md](../../prompts/06-forgecore-ai-agents.md) |
| ForgeArtifacts, specialized agents, design previews, idea-to-application flow | 7A to 7D | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| ForgeShield, cases, forensic agent, reports | 8A, 8B | [08-forgeshield-investigation.md](../../prompts/08-forgeshield-investigation.md) |
| ForgeDeploy, build provenance, AWS testbed | 9A, 9B | [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| ForgeObserve, automations and integrations | 10A, 10B | [10-forgeobserve-automations.md](../../prompts/10-forgeobserve-automations.md) |
| Shared component library, Forge Web, VS Code extension | 11A, 11B | [11-web-vscode-extension.md](../../prompts/11-web-vscode-extension.md) |
| Forge IDE (Code - OSS based), integrated surfaces, signed builds | 12A to 12C | [12-forgeide.md](../../prompts/12-forgeide.md) |
| Enterprise hardening and private release | 13 | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| Website integration, public docs, commerce, distribution, launch readiness | 14A to 14E | [14-commercial-saas-launch.md](../../prompts/14-commercial-saas-launch.md) |

ForgeComputer (optional graphical interaction) is capability-gated inside 12B and is Planned.

## 3. Environments

| Environment | Status | Evidence | Notes |
|---|---|---|---|
| Cloud container (this session) | Used for 0A | [evidence](../evidence/phase-0a/README.md) | Node 22, pnpm 10.28.0, Playwright Chromium |
| Daniel's Mac (VS Code, local Claude Code) | Used for 0B: native tools installed in user space (DEC-0B-02) | [Phase 0B evidence](../evidence/phase-0b/README.md) | Apple M2, 8 GiB, macOS 26.5.1; Apple Clang 17, CMake 4.0.3, Ninja 1.13.2, LLVM 18.1.8 tools, vcpkg at the baseline |
| `agentforge-lab` (VirtualBox, Ubuntu 24.04.5 aarch64, kernel 6.8.0-155-generic) | Used for 0B: non-root builds and tests of commits `6a2e88a` and `5ea4878`, read-only inventory; no BPF program loaded, no sudo | [Phase 0B evidence](../evidence/phase-0b/README.md); owner-reported reference smoke tests, 2026-12-06 ([linux-validation.md](../operations/linux-validation.md)) | Not reachable from cloud sessions. The reference experiment is outside the repository and is not evidence that the AgentForge sensor exists |
| GitHub Actions hosted runners | Available | Runs start and pass since the transfer to `officialjwise/AgentForge` (ADR-0013) | Personal account allowance; branch protection unavailable on the Free plan (DEC-OPS-03) |
| Existing Hostinger and Coolify VPS | Public website only approved by DEC-OPS-01; platform/backend infrastructure remains excluded | Not accessed | Website deployment preparation only; actual deployment requires its own task |
