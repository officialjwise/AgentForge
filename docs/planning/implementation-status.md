# Implementation status

| Field | Value |
|---|---|
| Last updated | 2026-12-06 (initial cloud session, Phase 0A) |
| Status vocabulary | Planned, In progress, Implemented, Verified, Blocked ([SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records)) |
| Related | [current.md](current.md), [roadmap.md](roadmap.md), [traceability matrix](../traceability/matrix.md) |

"Implemented" means code is merged but the phase gate is not yet fully verified. "Verified" needs real evidence for every acceptance criterion, including owner review where the gate requires it. A module with no code is Planned, however complete its prompt or design is.

## 1. Delivered in Phase 0A

Everything in this table is on the branch of [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1), verified in the cloud container and not yet merged, so it is In progress. It becomes Implemented when PR #1 merges, which waits on hosted CI (REC-0A-11).

| Area | Location | Status | Evidence | Notes |
|---|---|---|---|---|
| Monorepo foundation (pnpm workspaces, Node 22, Prettier, EditorConfig, ignore rules) | repository root | In progress | [ADR-0003](../adr/ADR-0003-monorepo-and-package-management.md) | Native, Python and Go toolchains arrive in their phases |
| CI: website and tokens job, secret pattern scan | `.github/workflows/ci.yml` | Blocked | GitHub Actions ends every run in `startup_failure` before any job starts; each step passes locally ([handoff](handoffs/2026-12-06-phase-0a-cloud-session.md#6-known-issues-blocked-and-not-run-items)) | Actions are pinned by major tag and the secret scan is a pattern scan; SHA pinning and a dedicated scanner are 0B work ([decisions.md](decisions.md)) |
| Design tokens and brand mark | `packages/ui` | In progress | Vitest token and contrast tests ([evidence](../evidence/phase-0a/README.md)) | Brand is provisional until Daniel approves it |
| Public website | `apps/website` | In progress (verified locally), then owner design review | [evidence](../evidence/phase-0a/README.md) | Concept previews use local state only; no backend |
| Website visual enhancement pass (device showcase, Forge IDE story, agent orbit, design studio, pipeline terminal, ForgeSensor and ForgeForensics previews, 16-group footer) | `apps/website/src/components/demos/`, `layout/` | In progress | [evidence](../evidence/phase-0a/README.md), [screenshots](../evidence/phase-0a/screenshots/) | All data synthetic and labeled |
| Engineering documentation | `docs/` | In progress (drafts where marked) | This folder | SRS and ADRs record what is decided; open items are marked |
| Phase and subphase prompts | `prompts/` | In progress | [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) | Prompts describe planned work; they are not evidence of it |

## 2. Product modules

Every row below is **Planned**. No code exists for any of them.

| Module | Planned phase | Prompt |
|---|---|---|
| ForgeSensor (C++ userspace, C eBPF, libbpf) | 1A to 1D | [01-forgesensor.md](../../prompts/01-forgesensor.md) |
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
| Daniel's Mac (VS Code, local Claude Code) | Primary for 0B onward | Owner inventory in [CLAUDE.md](../../CLAUDE.md) section 4 | Apple M2, 8 GiB, macOS 26.5.1 |
| `agentforge-lab` (VirtualBox, Ubuntu 24.04.5 aarch64, kernel 6.8.0-155-generic) | Operational per owner transcripts | Owner-reported reference smoke tests, 2026-12-06 ([linux-validation.md](../operations/linux-validation.md)) | Not reachable from cloud sessions. The reference experiment is outside the repository and is not evidence that the AgentForge sensor exists |
| Existing Hostinger and Coolify VPS | Public website only approved by DEC-OPS-01; platform/backend infrastructure remains excluded | Not accessed | Website deployment preparation only; actual deployment requires its own task |
