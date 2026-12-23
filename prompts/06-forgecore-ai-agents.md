# Phase 6: ForgeCore and initial AI coding agent (phase overview and exit gate)

| Field | Value |
|---|---|
| ID | 6 |
| Title | ForgeCore: model gateway, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, ForgeBrowser headless slice, CLI alpha (overview, shared context, exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): milestone DF-1 (controlled internal dogfooding) after the phase gate; 2026-12-08: DF-1 optional (DEC-1D-03) |
| Parent | Build order, CLAUDE.md section 11 |
| Subphases | [6A](06a-model-gateway.md) model gateway; [6B](06b-forgeharness-state-machine.md) ForgeHarness loop and durable state machine; [6C](06c-forgememory-forgeindex.md) ForgeMemory and ForgeIndex; [6D](06d-forgetest-runner.md) ForgeTest; [6E](06e-forgebrowser-web-tools.md) ForgeBrowser headless slice and web tools; [6F](06f-cli-alpha-end-to-end.md) CLI alpha and end-to-end issue to PR |
| Prerequisites | 4B (ForgeTerminal) and 5A (policy, approvals, gateway) merged; for Git/PR flows in 6F, 5A and 5B merged and verified to begin implementation, and the Phase 5 gate passed before the Phase 6 gate is assessed ([DEC-1D-199](../docs/planning/decisions.md)); 6E needs 4B and the 4C egress proxy. |
| Estimated sessions | 6A: 2; 6B: 3; 6C: 2 to 3; 6D: 2; 6E: 2; 6F: 2 to 3; phase gate: 1 |
| Environment class | Local macOS (Python, TypeScript, Go services, mocked providers, local runtime backend, headless Chromium); authorized Linux lab only for runs on the Docker backend and ForgeSensor correlation; hosted CI with mocks only. Never the Coolify VPS. |

## Binding boundaries

- No access to the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment or real secrets in Git.
- Mocked model providers by default. Live Anthropic or Gemini calls only with Daniel's explicit authorization, a recorded budget, keys in ignored local configuration, and results labeled "live provider". No real keys in the repository, logs, fixtures or chat.
- No hidden chain-of-thought capture and no claim to expose private model reasoning; store observable messages, plans and concise decision summaries only.
- Do not use Claude Code, OpenHands or Cursor as the product's agent engine. Claude Code builds AgentForge; AgentForge's runtime is our own harness calling provider APIs.
- No fabricated results: every test status, fix-retest cycle, screenshot and PR link must come from actual execution with environment labels.

## 1. Objective and outcome

Phase 6 makes AgentForge do real engineering work under governance. Anthropic and Google models propose structured actions; our deterministic harness, policy engine and runtime execute authorized actions, return actual results and preserve evidence. When Phase 6 is done, on an authorized synthetic repository:

- A scoped issue becomes an approved patch, real tests fail then pass after a real fix, the app starts and is exercised through Playwright, a PR is opened, and evidence joins model invocations, tool calls, policy decisions, runtime processes, test results, browser operations and Git provenance with visible coverage gaps.
- Mocked provider failure, explicit budget exhaustion and cancellation behave as specified.
- The CLI alpha drives the flow with machine-readable output and meaningful exit codes.

## 2. Phase dependency graph and repository prerequisites

```mermaid
flowchart LR
  R4B["4B ForgeTerminal"] --> A6["6A Model gateway"]
  P5A["5A Policy and MCP gateway"] --> A6
  A6 --> B6["6B ForgeHarness state machine"]
  R4B --> B6
  P5A --> B6
  B6 --> C6["6C ForgeMemory and ForgeIndex"]
  B6 --> D6["6D ForgeTest"]
  C5["5C build/test connector"] --> D6
  R4B --> E6["6E ForgeBrowser and web tools"]
  R4C["4C egress proxy"] --> E6
  C6 --> F6["6F CLI alpha and end-to-end"]
  D6 --> F6
  E6 --> F6
  G5{"Phase 5 gate (Git, PR)"} --> F6
  F6 --> G6{"Phase 6 exit gate"}
  G6 --> P7["7 Lifecycle and specialized agents"]
  G6 --> P11["11 Forge Web and extension"]
```

6E depends only on 4B and 4C and may run in parallel with 6C and 6D if Daniel chooses; record the order used.

Verify before starting any Phase 6 session: phase gates 3, 4 and 5 recorded; 4B, 4C, 5A, 5B, 5C merged; Python toolchain (`uv --version`, a currently supported Python release verified compatible with both official provider SDKs); Playwright availability from the website workspace; Go and pnpm toolchains; Docker Compose services; memory headroom on the Mac (section 5).

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 completely (agent engine and model gateway; specialized agents; owned agent execution system: module table, execution contract, tools, browser and web, persistent scratchpad, forensic integration, release gate), sections 3, 6, 7, 8 and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md) (which distinguishes Claude Code models used for development from AgentForge runtime providers); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [docs/architecture/overview.md](../docs/architecture/overview.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); SRS MOD, HAR, MEM, TST, BRW, CLI, SEC, PRV, EVD sections; prompts [04](04-forgeruntime.md) and [05](05-forgemcp-git-infrastructure.md).

## 4. Claude Code model and effort (phase gate session)

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | The gate is a cross-layer review of evidence joins, policy adherence and failure behavior across six subphases. |
| Lower-cost alternative | `sonnet` at `high` to re-run green suites and compile evidence. |
| Escalation triggers | Evidence that cannot be joined, a duplicate mutation after resume, a prompt injection that changes behavior, or a policy bypass: `fable` (`/model fable`, explicit, may bill to usage credits) for a focused cross-layer review. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm in `/model`; entitlements not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer. These are the models for the Claude Code session building AgentForge; AgentForge's own provider and model selection is configuration discovered at implementation time (6A).

## 5. Environment and tooling matrix

| Work | macOS | Hosted CI | Lab | Notes |
|---|---|---|---|---|
| Python services (uv, Pydantic, pytest, Ruff, mypy or pyright) | Yes | Yes | No | Lockfile committed |
| Official Anthropic and Google Gen AI Python SDKs | Yes (mocked transport) | Yes (mocked) | No | Live calls only with authorization |
| ForgeRuntime local backend | Yes | Yes | No | Trusted local execution, labeled |
| ForgeRuntime Docker backend | Informative (Docker VM) | Informative | **Authoritative** | Use for isolation-dependent release-gate cases |
| Headless Chromium via Playwright | Yes | Yes | Optional | One browser, at most two contexts on the Mac |
| ForgeSensor correlation | No (unsupported on macOS) | No | Yes, if Phase 1 live sensor exists | Otherwise recorded as a coverage gap |

Mac memory budget for end-to-end runs: PostgreSQL and NATS (768 MiB), API (about 250 MiB), runtime broker and worker (about 200 MiB), harness (about 300 MiB), one headless Chromium (about 500 MiB), the synthetic app (about 200 MiB). Use the in-process test issuer instead of the identity provider container for automated runs where 3B allows. Do not run Docker Desktop, the lab VM and this stack together. Record actual measurements.

Lab reference (full block in the [Phase 4 overview section 9](04-forgeruntime.md)): Ubuntu Server 24.04.5 LTS `aarch64`, kernel `6.8.0-155-generic`, 2 vCPU, 2048 MiB, user `officialjwise`, alias `agentforge-lab`, snapshot `AgentForge-Lab-Baseline-v1` (never restore automatically), binding SSH workflow and cleanup checklist from CLAUDE.md section 4; nested virtualization unavailable unless separately verified; the two reference smoke tests are owner-reported historical evidence for an out-of-repo experiment, not proof of the AgentForge sensor.

## 6. Scope and explicit exclusions

In scope: sections 1 and 2 across six subphases. Excluded: specialized multi-agent roles beyond the single coding agent (Phase 7; start with a single functional coding agent and deterministic orchestrator), ForgeArtifacts (7A), Forge Web and extension UI (11), IDE (12), ForgeComputer graphical interaction (later, capability-gated), Temporal unless an ADR justifies it, bring-your-own-key profiles (later), deployments (9), automations (10).

## 7. Execution contract (binding)

inspect repository and instructions -> establish task/plan and permissions -> model tool request -> validate schema and scope -> deterministic policy/approval decision -> execute in selected workspace -> return bounded real output and artifact references -> update state and evidence -> repeat until verified completion, cancellation, budget exhaustion or blocker.

Track tenant, principal, run, task, attempt, tool invocation, workspace/backend and trace IDs. Distinguish planning, queued, running, awaiting approval, failed, cancelled and verified-complete states. Use idempotency keys; reconcile uncertain outcomes before retrying mutations; never replay a consequential operation blindly. Persist state at tool boundaries; recover from worker and provider disconnects; support pause and resume; enforce step, token, time, cost, concurrency and output limits. Stream progress, tool calls, diffs and actual exit statuses, not private model reasoning. No model instruction can grant itself privileges.

Task state machine (detailed in 6B):

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> planning
  planning --> awaiting_approval
  planning --> running
  awaiting_approval --> running: approved
  awaiting_approval --> cancelled
  running --> awaiting_approval: tool needs approval
  running --> verifying
  running --> paused
  running --> needs_attention
  running --> failed
  running --> cancelled
  paused --> running: resume
  paused --> cancelled
  verifying --> completed
  verifying --> running: verification failed, budget remains
  verifying --> needs_attention
  needs_attention --> running: human resolves
  needs_attention --> cancelled
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

## 8. Modes (enforced server-side, independent of UI)

| Mode | Purpose | Default tool risk classes allowed by policy | Never allowed |
|---|---|---|---|
| Ask | Answer questions about the repository and docs | `read_only` | Writes, process execution, external side effects |
| Plan | Produce a plan in the scratchpad for review | `read_only` | Workspace writes outside the scratchpad, execution |
| Edit | Apply reviewed file edits | `read_only`, `workspace_write` (protected paths need approval) | Process execution, external side effects |
| Agent | Implement, test, fix iteratively | `read_only`, `workspace_write`, `process_exec` (declared targets), `external_side_effect` with approval | Destructive actions without approval; self-approval |
| Autonomous | Longer runs within a human-issued capability grant and budget | As Agent; specific bounded classes may be pre-approved by a human grant bound to scope, budget and expiry | Merge, deploy, destructive or credential-use actions without per-action approval; extending its own grant |
| Security | Authorized security analysis within explicit scope (scanners arrive in Phase 8) | `read_only`, approved scanner targets | Arbitrary external targets, exploitation |
| Forensics | Evidence investigation | `evidence_read`, export request with approval | Any evidence mutation or deletion |

The mode is part of task state set by an authenticated human; the model cannot change it; mode changes are user actions with audit records. Policy (5A) receives the mode as an input.

## 9. Phase-wide architecture and module boundaries

```mermaid
flowchart TD
  CLI["apps/cli (TypeScript)"] --> API["api-gateway: /v1 tasks, approvals, SSE"]
  API -->|"commands via DB/outbox"| HAR["ForgeHarness worker (Python)"]
  HAR --> MG["Model gateway (Python, in-process)"]
  MG --> ANT["Anthropic API (official SDK)"]
  MG --> GEM["Gemini API (Google Gen AI SDK)"]
  MG --> MOCK["Mock providers (default)"]
  HAR --> MEM["ForgeMemory (Python, PostgreSQL)"]
  HAR --> IDX["ForgeIndex (Python; ripgrep, Tree-sitter, LSP via runtime)"]
  HAR --> TST["ForgeTest (Python parsers; execution via build connector)"]
  HAR -->|"tool invocations"| GW["mcp-gateway (5A)"]
  HAR -->|"runs, jobs"| RT["runtime-broker (4A)"]
  HAR -->|"browser tools"| BRW["browser-worker (TypeScript, Playwright)"]
  GW --> PDP["Policy service"]
  RT --> PDP
  HAR --> OUT["outbox -> NATS -> evidence ingestion (2B)"]
```

Layout: Python uv workspace at the repository root (`pyproject.toml` with workspace members) containing `services/model-gateway` (package `forge_model_gateway`) and `services/agent-orchestrator` (packages `forge_harness`, `forge_memory`, `forge_index`, `forge_test`); `services/browser-worker` (TypeScript); `apps/cli` (TypeScript); `packages/sdk-python` generated from the control-plane OpenAPI snapshot. Logical modules are co-located; separate deployables only by ADR. Each module owns its PostgreSQL schema (`harness`, `memory`, `index`) through the migration mechanism from 3A.

## 10. Phase-wide security, privacy and evidence

| Threat | Control |
|---|---|
| Prompt injection in repository files, web pages, tool output | Untrusted-content envelopes; policy independent of model output; injection fixtures in tests |
| Model requests privilege escalation | Capability grants from humans only; modes server-side; no self-granted privileges |
| Secret leakage to providers or logs | Secret exclusion in indexing, redaction before model calls and storage, no keys in clients |
| Cost runaway | Budgets per tenant, run and step; concurrency limits; visible fallback only |
| Duplicate mutations after crash | Persist before side effects; idempotency keys; reconciliation |
| Cross-tenant leakage in memory or index | Tenant-scoped storage with RLS; retrieval filters; tests |

Evidence: model invocation records (provider, model ID, run and step IDs, timestamps, token usage, tool calls requested, finish reason, output hashes), tool invocations with decisions and approvals, runtime process records, test results with report digests, browser operation metadata, Git provenance. Each is linked by run, attempt, step and trace IDs and sent through the outbox to ingestion. ForgeSensor observations are correlated where available; gaps are reported.

## 11. Subphase order and gate procedure

1. [6A](06a-model-gateway.md) 2. [6B](06b-forgeharness-state-machine.md) 3. [6C](06c-forgememory-forgeindex.md) 4. [6D](06d-forgetest-runner.md) 5. [6E](06e-forgebrowser-web-tools.md) (may run after 4C in parallel with 6C/6D) 6. [6F](06f-cli-alpha-end-to-end.md) 7. Gate session: re-run the 6F release-gate suite on `main` at a recorded commit, collect evidence in `docs/evidence/phase-6/README.md`, update status, stop.

## 12. Error handling and recovery (phase rules)

Provider errors are normalized and retried only when retryable and within budget; ambiguous side-effecting tools are never retried automatically; harness crashes resume from verified checkpoints and the current repository revision; closing a client never loses a durable run; local versus managed worker lifetimes and recovery guarantees are documented explicitly.

## 13. Phase gate test plan

| Check | Label |
|---|---|
| Release-gate scenario (6F): inspect, edit, real failing test, fix, rerun, app start, Playwright, artifact, stop processes, checkpoint and resume without duplicate mutation, correlated evidence with coverage gaps, PR | Mock provider, real runtime execution (local backend on macOS; Docker backend in lab when isolation-dependent), real browser, mocked GitHub and GitHub sandbox (labeled) |
| Adversarial: cancellation, provider failure, policy denial, path traversal, secret redaction, prompt injection in tool results, blocked egress, bounded output, cross-tenant isolation | Same labels |
| Budget exhaustion and explicit cancel | macOS |
| Optional live provider smoke run | Live provider, only with authorization and budget |

## 14. Reproducible commands (placeholders until tools exist)

```bash
uv sync --frozen && uv run pytest
pnpm install --frozen-lockfile && pnpm check
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
pnpm --filter @agentforge/cli build
pnpm --filter @agentforge/cli exec forge --output json run start --project <synthetic> --issue <id> --mode agent
uv run pytest tests/e2e/agent_release_gate -m "not live_provider"
```

## 15. CI, documentation and traceability

CI: Python job (uv sync frozen, Ruff, type checks, pytest with mocks), browser worker and CLI jobs, release-gate suite with mock providers and local backend where runner resources allow (otherwise run locally and record CI as NOT RUN for that suite). Update `docs/architecture/module-map.md`, `docs/architecture/trust-domains.md`, `docs/security/threat-model.md`, `docs/api/conventions.md` (task and SSE endpoints), `docs/traceability/matrix.md` (FR-MOD-*, FR-HAR-*, FR-MEM-*, FR-TST-*, FR-BRW-*, FR-CLI-*), `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, ADRs (Python version, orchestration without Temporal, provider SDKs), planning records.

## 16. Phase 6 EXIT GATE (from CLAUDE.md section 11, verbatim in substance)

Phase 6 builds the provider gateway with Anthropic and Google adapters, streaming and cost limits, the ForgeHarness execution loop, ForgeMemory, ForgeIndex, ForgeTest, context retrieval, checkpoints, approvals, the code diff/test/review workflow, the ForgeBrowser headless slice and the CLI alpha. The exit gate is:

- [ ] **A scoped issue to approved patch to tests to PR** on an authorized synthetic repository.
- [ ] **Evidence joins model, tool, runtime and Git** records by run, attempt, step and trace IDs, with coverage gaps shown.
- [ ] **Actual fail-fix-retest**: a real failing test, a real fix and a real passing rerun (statuses from parsed reports and exit codes).
- [ ] **App start and browser test**: the synthetic app starts in the workspace and Playwright exercises it with real assertions and a captured artifact.
- [ ] **Mocked provider failure** handled (normalized error, bounded retry, visible fallback only if policy allows, or explicit failure state).
- [ ] **Explicit budget and cancel tests** pass (budget exhaustion stops further spending; cancel stops processes and leaves consistent state).
- [ ] The owned-agent **release gate** from CLAUDE.md section 5 passes, including checkpoint and resume without duplicate mutations and the adversarial cases (cancellation, provider failure, policy denial, path traversal, secret redaction, prompt injection in tool results, blocked egress, bounded output, cross-tenant isolation), with mocked providers where appropriate and actual provider calls, sandbox and browser execution separately labeled.
- [ ] Master prompt row 6 satisfied: Anthropic/Gemini gateway, ForgeHarness, ForgeMemory, ForgeIndex and ForgeTest, owned agent state and orchestration, streaming, budgets, checkpoint, cancel and retry, human approvals and CLI alpha; initial ForgeBrowser Playwright adapter; real fail-fix-retest and browser test on an authorized synthetic project; issue-to-patch/PR with correlated evidence.

## 17. Acceptance and definition of done (phase)

All gate items checked with evidence at a recorded commit; all six subphases merged with their acceptance met; ADRs recorded; no unresolved critical finding; owner review requested. Agent output is never marketed as guaranteed correct.

### Milestone DF-1: controlled internal dogfooding (after the Phase 6 gate)

DF-1 is an **optional** milestone, not a subphase, and is **not** part of the Phase 6 exit gate (DEC-PAM-32, FR-ENT-006, CON-022). By owner decision (DEC-1D-03) it blocks no development phase, phase gate, the Phase 13 pilot or any commercial release; FR-ENT-006 is a Could requirement. It is the earliest point at which AgentForge can safely assist development of AgentForge itself: the harness, policy, approvals, Git flow and evidence joins have passed the gate. Daniel confirmed its placement after the Phase 6 gate on 2026-12-08 (DEC-PAM-37); its provider credentials and budget stay open (OD-31).

| Item | Rule |
|---|---|
| Preconditions | Phase 6 gate Verified. Daniel's recorded authorization of live provider credentials and a budget for the milestone. Without it the milestone is Blocked, not simulated |
| Tenant | An ordinary tenant created like any customer tenant. No rule in the policy bundle, the permission matrix, the quotas or the code is keyed to that tenant or to J-Wise staff. **No unrestricted internal execution bypass exists** (class D in the platform administration record) |
| Controls | The same task authorization, repository-scoped credentials (GitHub App installation on the AgentForge repository only), policy decision for every tool call, approvals, budgets, code review and evidence capture as a customer workload. Human review before every merge; an agent never approves its own work; branch protection and required checks are never bypassed |
| Execution | Local or self-hosted backends first. Managed execution only after the 9C gate is Verified |
| Scope of work | Small, reviewable tasks on feature branches, chosen by Daniel. Not the default way the repository is developed, and it does not replace Claude Code sessions |
| Evidence | A recorded run showing the controls above, with coverage gaps stated; an inspection showing no tenant-keyed or staff-keyed rule |
| Reporting | Results labelled "live provider" with cost; failures recorded honestly. The repository's delivery and merge policy for AgentForge development is unchanged |

## 18. Review, rollback and known limitations

Rollback through revert PRs. Known limitations to state: single coding agent only; mocked providers in CI; live provider behavior verified only in authorized smoke runs; ForgeSensor correlation only in the lab; local backend runs are trusted execution; ForgeComputer not implemented. Owner decisions: live provider smoke-test budget and keys (to be decided, owner); default model profiles per provider (configuration, to be decided, owner after reading provider docs); web search provider (to be decided, owner).

## 19. Git delivery

Branches `feat/model-gateway`, `feat/forgeharness`, `feat/forgememory-forgeindex`, `feat/forgetest`, `feat/forgebrowser`, `feat/cli-alpha-e2e`, `docs/phase-6-gate-evidence`. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop at the phase boundary; do not start Phase 7.

## 20. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): commit SHA, each gate item with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, labels (mock provider, live provider, local backend, Docker backend in lab, real browser, mocked GitHub, GitHub sandbox), measured resource use on the Mac, evidence bundle digests, owner decisions, PR URLs and merge SHAs, next prompt (Phase 7 overview) with model and effort.

## 21. Cross-phase hand-offs

Phase 7 adds specialized agents with separate permissions on top of the 6B harness and the 5A policy model, plus ForgeArtifacts. Phase 11 builds Forge Web and extension surfaces on the task, approval and SSE APIs from 6B/6F; terminal and browser preview UI integration belongs to Phases 11 and 12.

## 22. Session start instruction (phase gate)

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/06-forgecore-ai-agents.md completely. Execute only the Phase 6 exit-gate verification: confirm 6A to 6F are merged, re-run the release-gate and adversarial suites on main at a recorded commit with mocked providers (and a live provider smoke run only if I authorize it with a budget), label every result by environment, record evidence and status, merge eligible in-scope documentation PRs under the delivery policy, report results and stop at the phase boundary. No Coolify VPS access, paid resources beyond what I authorize, public deployment or real secrets in Git.
