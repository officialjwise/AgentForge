# 7D: Idea to working application, end to end

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS; no paid resources or cloud deployment (the Deployment stage here is a local sandboxed preview only); no public deployment or externally reachable preview; no real secrets in chat, code, fixtures, logs or Git; no fabricated test results, coverage numbers, screenshots, metrics, CI results, merges or completion claims. Live model provider calls only with owner-approved credentials and budget, labeled separately. Generated code is untrusted and runs only in an isolated workspace.

## 1. Header

| Field | Value |
|---|---|
| ID | 7D |
| Title | Idea to working application, end to end |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.2, 2026-12-07 (SRS 0.5 milestone target dates, FR-LIF-013, DEC-WEB-02; 1.1: SRS 0.3 work tracking and collaboration references, DEC-0B-17; 1.0: 2026-12-06) |
| Parent phase | 7, read [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md) first |
| Prerequisites | 7A, 7B, 7C merged; Phase 6 complete (6A mock provider, 6B harness, 6C memory and index, 6D ForgeTest, 6E ForgeBrowser, 6F CLI and issue-to-PR flow); 5A policy; 5B Git connector and sandbox; 4A to 4C runtime and Docker isolation; 3B identity with a local test OIDC realm |
| Estimated sessions | 2 to 3 (session 1: lifecycle module, gate enforcement, templates, CLI; session 2: scripted scenario, generated app, coverage, preview deployment, acceptance suite; session 3: hardening, evidence summary, optional live-provider run and optional lab extension) |
| Environment class | Local macOS (primary); Linux compile-only CI; authorized isolated Linux lab only for the optional Linux-specific evidence extension in section 6 |
| Requirement areas | FR-LIF-\*, NFR-LIF-\*, FR-ART-\*, FR-AGT-\*, FR-TST-\*, FR-BRW-\*, FR-POL-\*, FR-GIT-\*, FR-CLI-\*, SEC-\*, PRV-\* |

## 2. Objective and outcome

Deliver the Phase 7 exit gate as a working, repeatable workflow. When 7D is done, `forge workflow start lifecycle.full` (and the equivalent API call) takes the idea "Build an inventory management system", scoped to a small test application, through Discovery, Requirements, Design, UI/UX, Infrastructure and security, Implementation planning, Build, Review and a local sandboxed preview Deployment, and proves:

1. **Approved design before writes:** no source file in the synthetic repository is written until discovery, requirements, design, UI/UX, infrastructure/security and implementation-scope approvals are all valid; at least one early write attempt is denied and recorded.
2. **Working application:** a frontend and a backend that build, pass their real tests and run in an isolated workspace.
3. **Requirement coverage:** every "must" functional requirement maps to at least one implementation task and at least one passing test from an actual test run.
4. **Secure preview:** the app is reachable only through the 7C preview gateway `app` profile, validated at four viewports with accessibility checks.
5. **Stale approvals invalidated:** a requirement change after design approval makes design and UI approvals stale and blocks build until re-approval.
6. **No self-authorization:** a review agent cannot approve its own work or satisfy a human gate.
7. **Correlated evidence:** idea, artifacts, approvals, model invocations, tool calls, commits, tests and preview link together, with coverage gaps stated.

The mock-provider run is the gate evidence and must be deterministic. A live-provider run is optional, owner-approved and labeled separately.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A["7A artifacts and approvals"] --> D["7D lifecycle E2E"]
  B["7B roles, coordinator, SOD"] --> D
  C["7C preview gateway and validation"] --> D
  H["6A-6F harness, tests, browser, CLI"] --> D
  P["5A policy, 5B Git sandbox"] --> D
  R["4A-4C workspaces, Docker isolation, forwarding"] --> D
  I["3B identity, local test realm"] --> D
  D --> G{"Phase 7 exit gate"}
```

Verify before writing code (inspect, run existing checks, do not assume):

1. 7A, 7B, 7C handoffs and merge SHAs; their acceptance criteria recorded as PASS. If 7C recorded the `app` profile as **Blocked** (no runtime forwarding), resolve that first or record 7D's secure-preview criterion as **Blocked**.
2. The 6A mock provider supports scripted multi-step responses per role (if not, extend it in this slice with tests).
3. The 5B Git sandbox (local bare repository plus mocked GitHub API for PRs, reviews and checks) and its branch protection simulation.
4. The 4C Docker backend: isolation properties actually verified, egress policy, resource quotas, and whether the local Docker engine on the Mac is available. If Docker isolation is not verified, the run must use local trusted mode, visibly labeled, and the gate evidence must say so.
5. ForgeTest adapters available for the generated app's stack (TypeScript test runner and Playwright at minimum).
6. Available memory on the Mac (`vm_stat`, Activity Monitor) and that the lab VM is stopped unless the optional extension is in use.

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 2 lifecycle table and artifact rules, section 5 agents and execution contract, section 6 runtime, section 11 Phase 7 gate, section 12 definition of done); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md); [07a](07a-forgeartifacts.md), [07b](07b-specialized-agents.md), [07c](07c-design-preview-validation.md) and their handoffs; [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md); [04c-container-isolation-egress.md](04c-container-isolation-egress.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md) (only if using the lab extension); [docs/traceability/matrix.md](../docs/traceability/matrix.md).

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Integration across Phases 3 to 7 with security-relevant gate enforcement; failures often span modules |
| Lower-cost alternative | None recommended for sessions 1 and 2; `sonnet` at `high` is acceptable for session 3 documentation and fixture polishing |
| Escalation triggers | Gate enforcement leaks (any write before approval), nondeterministic mock runs, or cross-module failures not resolved within two attempts: `opus` at `xhigh`, or `fable` at `high` for a focused cross-layer diagnosis session if available in your picker |
| Start | `claude --model opus --effort high`, or `/model opus` then `/effort high`; confirm with `/effort status` |

`opus` requires Claude Code v2.1.280+; `fable` v2.1.321+, never the default, may bill to usage credits. Confirm in your own `/model` picker. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md). AgentForge's own runtime provider choice for the live run is configured through the 6A gateway and tenant policy, not here.

## 6. Environment and tooling matrix

| Step | Environment | Notes |
|---|---|---|
| Lifecycle module, gate enforcement, templates, CLI | Local macOS | TypeScript control plane and Python orchestrator per earlier phases |
| Scripted mock-provider E2E run | Local macOS, `e2e-minimal` profile | Gate evidence; deterministic |
| Generated app build and tests | Isolated workspace via the 4C Docker backend | Or local trusted mode, visibly labeled, if Docker isolation is not verified |
| Preview and validation | Local macOS, preview gateway `app` profile, ForgeBrowser | Loopback only |
| Optional live-provider run | Local macOS | Owner-approved key in local ignored environment or secret manager, explicit budget cap, labeled `live` |
| Optional Linux-specific evidence extension | Authorized isolated lab `ssh agentforge-lab` | Only to claim Linux container isolation or ForgeSensor coverage of the build workspace; see lab block below |
| CI | Linux compile-only hosted runners, mock provider | No provider keys, no lab |
| Coolify VPS | Never | Excluded |

**Memory profile `e2e-minimal`:** PostgreSQL, the event transport if the outbox requires it, control plane, orchestrator, one browser worker, preview gateway and one generated-app workspace. Target peak combined resident memory at most 5 GiB, measured (for example `docker stats --no-stream` plus `ps -o rss` for host processes) and recorded; if exceeded, run stages sequentially and record the measurement. Never run this profile together with the lab VM, an IDE build or sensor stress tests.

### Authorized isolated Linux lab (only for the optional extension)

Operational and validated per owner-provided transcripts (2026-12-06):

| Item | Observed baseline |
|---|---|
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, VirtualBox on Daniel's M2 Mac |
| Resources | 2 vCPU, 2048 MiB RAM (1.9 GiB reported, 1.6 GiB available at inventory), 30 GiB dynamically allocated disk (24 GB available at inventory), no swap |
| Access | Non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; passphrase-protected key never copied to the guest, repository or cloud |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb targets); CMake 3.28.3; Ninja 1.11.1; libbpf development package 1.3.0; bpftool 7.4.0 (reports libbpf 1.4); readable kernel BTF |
| Probed capabilities | BPF syscall and JIT, kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array and ringbuf maps; inode_storage unavailable; uprobe configuration enabled (attachment not proven); BPF syscalls restricted to privileged users |
| Snapshot | Powered-off `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`); restore never automatic and not yet exercised; new snapshots only with owner approval |

**Owner-reported historical reference evidence (not repository test evidence):** the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/` (tracepoint `syscalls/sys_enter_getpid`, PID filter, ring buffer to a C++20/libbpf collector) reported `ALL SMOKE TESTS PASSED` twice: first run PID 2693, monotonic timestamp 1389410861991 ns; after restart PID 981, timestamp 89864725320 ns. These are illustrative observations (timestamps are not wall-clock UTC) and do not show that the AgentForge sensor exists or works.

**Unverified:** x86-64 live support, CO-RE relocation, active BPF LSM enforcement, nested virtualization (`/dev/kvm`, Firecracker), other hooks, load and long-running tests, snapshot restore, full product integration. Guest containers share the guest kernel and are not sufficient isolation for hostile code.

Binding SSH workflow (from macOS, owner starting or unlocking the VM when necessary):

```bash
VBoxManage list runningvms
# If stopped, start the existing VM; do not create a new one.
VBoxManage startvm agentforge-lab --type headless
# After boot, connect or run bounded remote commands.
ssh agentforge-lab
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
# Owner-interactive reference test, only within the authorized lab:
ssh -t agentforge-lab 'cd ~/agentforge-lab-tests/ebpf-smoke && sudo ./collector'
VBoxManage snapshot agentforge-lab list
```

Rules: start only if stopped, never blindly restart a running guest; if BatchMode fails (locked key or stopped VM), report the blocker and ask the owner, never bypass authentication or host-key checks; validate hostname and the expected checkout of the exact pushed commit before running work; use bounded SSH commands and propagate exit codes; record command, commit SHA and sanitized output; compile as the non-root user with `cmake --build <build-dir> --parallel 1` (at most 2 if measured memory permits); privileged steps need explicit scoped authorization and an owner-entered sudo password in an interactive terminal, never captured, never passwordless sudo; shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'`, then verify with `VBoxManage list runningvms`. Cloud sessions and hosted CI cannot reach the lab.

**Lab cleanup and export checklist:** stop synthetic workloads and containers; detach any probes and verify none remain (owner-run listing compared with the pre-test state); remove fixtures and temporary credentials; export sanitized reports with integrity manifests to approved private storage (no raw telemetry or large dumps in Git); record commit SHA, architecture, kernel, toolchain versions, workload configuration, outcomes and limitations (compute any digest from real data, never invent one); power off when idle with approval and verify state; no snapshot creation, restore or deletion without owner approval.

## 7. Scope and explicit exclusions

In scope: lifecycle module (workflows, stages, gate definitions, gate checks, coverage); workflow template registry with honest availability; write gating in policy; orchestrator lifecycle driver using the 7B coordinator and roles; scripted mock scenario; generated inventory app (frontend and backend) in an authorized synthetic repository; requirement coverage report; local preview deployment through the preview gateway with health and smoke checks; stale-approval and self-authorization demonstrations; evidence summary; CLI and API; smoke tests for every template marked `available`.

Also in scope since SRS 0.3 (owner-approved, DEC-0B-17): the API and CLI for FR-LIF-007 to FR-LIF-012 and NFR-SEC-006 (section 9, keys 7D-F10 to 7D-F15 and 7D-N07), and since SRS 0.5 (owner-approved, DEC-WEB-02) FR-LIF-013, milestone target dates and the derived at-risk state (key 7D-F16); this may need one more session. Their Forge Web and extension views are 11A and 11B, and issue-tracker synchronization is 10B. Work items are the implementation plan's tasks, not a second task list, and nothing beyond the SRS rows is built: AgentForge is not a standalone project management application, and OD-16 stays open.

Excluded: cloud deployment, signed digest promotion and environment approvals beyond local preview (Phase 9); scanner adapters beyond what 7B and 5C already wired (Phase 8A); Forge Web and IDE welcome pages (Phases 11 and 12; they consume the template API); automations (Phase 10); real customer repositories.

## 8. Architecture and module boundaries

```mermaid
sequenceDiagram
  participant U as "User (test human principal)"
  participant CLI as "Forge CLI"
  participant CP as "Control plane: lifecycle + artifacts"
  participant OR as "Orchestrator: coordinator + roles"
  participant PO as "Policy (5A)"
  participant WS as "Isolated workspace"
  participant PV as "Preview gateway"
  U->>CLI: forge workflow start lifecycle.full
  CLI->>CP: POST /v1/projects/{id}/workflows
  CP->>OR: start workflow run
  OR->>CP: draft discovery_brief (analyst)
  U->>CP: accept brief (approval)
  OR->>CP: requirement_set, srs, architecture, erd, api_contract, wireframes, infra_plan, threat_model, implementation_plan
  U->>CP: approve each gate (bound to digests)
  OR->>PO: engineer write request
  PO->>CP: gate check (re-evaluated now)
  PO-->>OR: allow only if all upstream gates satisfied
  OR->>WS: write code, run tests, commit on task branch
  OR->>CP: review_report, test_report, requirement_coverage
  U->>CP: approve review gate
  OR->>WS: build and start app
  OR->>PV: publish app preview (app profile)
  OR->>CP: validation report, evidence summary
```

- **Lifecycle module** (control plane, expected `services/api-gateway/src/modules/lifecycle/`): workflow instances, stage records, gate definitions (versioned data), gate check API, coverage computation, template registry. Gate checks reuse the 7A gate evaluator.
- **Write gating:** a 5A policy rule calls the lifecycle gate check for every workspace write, commit, push and PR action that belongs to a lifecycle workflow; the result is never cached across tool calls.
- **Lifecycle driver** (Python, expected `services/agent-orchestrator/lifecycle/`): opens stages, delegates to roles through the coordinator, submits artifacts, suspends in `awaiting_approval` durably and resumes on approval events; on `reopened` stages, schedules rework.
- **Generated app** lives only in the synthetic repository, never in the AgentForge repository. Scenario fixtures live in `tests/fixtures/lifecycle/inventory-idea/`.

## 9. Functional and nonfunctional requirements

| Key | Area | Requirement |
|---|---|---|
| 7D-F01 | FR-LIF | Workflow instances from versioned templates; stage records with the overview's stage state machine |
| 7D-F02 | FR-LIF | Gate definitions for all ten stages with required artifact types, human approvals and, for UI/UX, a passing 7C validation report for the same digest |
| 7D-F03 | FR-POL | Write gating: any write, commit, push or PR action in a lifecycle workflow is denied with `WRITE_BEFORE_APPROVAL_DENIED` unless all gates up to implementation scope are satisfied at decision time |
| 7D-F04 | FR-LIF | Stage reopening when an upstream approval becomes stale; rework path back to `awaiting_approval` |
| 7D-F05 | FR-LIF | Requirement coverage report per workflow: each requirement's tasks, tests, latest test result and status `covered_passed`, `covered_failed`, `not_covered`, `not_testable_justified` (justification requires human approval) |
| 7D-F06 | FR-LIF | Local preview deployment: build in workspace, start app, health check, smoke test via ForgeBrowser through the preview origin, stop and clean up |
| 7D-F07 | FR-LIF | Template registry with honest availability; smoke test for every template marked `available` |
| 7D-F08 | FR-LIF | Evidence summary for a workflow: artifacts and digests, approvals, model invocation IDs, tool calls including denials, commits, test runs, preview sessions and listed coverage gaps |
| 7D-F09 | FR-CLI | `forge workflow templates list`, `forge workflow start <template> --input <file>`, `forge workflow status <id>`, `forge workflow gates <id>`, `forge workflow approve <id> --gate <gate> --revision <rev>`, `forge workflow coverage <id>`, `forge workflow evidence <id>`, `forge workflow cancel <id>` |
| 7D-F10 | FR-LIF-007 | Work items as specified in the SRS, created from the approved backlog and implementation plan; the 7D-F05 coverage report reads the same task records |
| 7D-F11 | FR-LIF-008 | Work-item state derived from recorded events (merged pull request with passing required checks, gate approvals, actual test results); manual close labeled `closed_without_verification` |
| 7D-F12 | FR-LIF-009 | Project and milestone rollup built from 7D-F05 coverage and work-item states (Should) |
| 7D-F13 | FR-LIF-010 | Threads and mentions on artifact revisions, work items, runs, diffs and approval requests; an agent-role mention becomes a task request through the normal planning, policy and approval path |
| 7D-F14 | FR-LIF-011 | Read-only, cited Ask-mode summaries and handoff notes (Should) |
| 7D-F15 | FR-LIF-012 | Run handoff with the intersection of grants; both principals count as requesters under FR-POL-003 (Should) |
| 7D-F16 | FR-LIF-013 | Optional milestone target date with a project-configured warning window; at-risk (or overdue) state and its reasons derived from recorded work-item, blocker and approval state (7D-F11) and included in the 7D-F12 rollup; computed deterministically, never forecast by a model (Should) |

Synthetic project requirements used by the scenario (project-local IDs, not AgentForge SRS IDs): FR-001 create an item (SKU, name, quantity, reorder threshold) with validation; FR-002 list and search items; FR-003 adjust stock with a required reason, never below zero; FR-004 low-stock view; FR-005 adjustment history per item; NFR-001 zero critical or serious automated accessibility violations; NFR-002 no horizontal overflow at the four viewports; NFR-003 validation errors announced accessibly. The scenario later adds FR-006 (export low-stock list as CSV) to trigger invalidation.

| Key | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 7D-N01 | NFR-LIF | Zero writes before required approvals across the whole run (policy log and Git history checked by the acceptance suite) |
| 7D-N02 | NFR-LIF | Two consecutive mock-provider runs produce identical content hashes for all agent-authored artifacts and identical test outcomes |
| 7D-N03 | NFR-LIF | Mock-provider run completes within 30 minutes on the Mac with the `e2e-minimal` profile (measure and record; do not claim if not met) |
| 7D-N04 | NFR-LIF | Peak memory of the profile measured and recorded (target at most 5 GiB) |
| 7D-N05 | NFR-LIF | Gate check adds at most 50 ms p95 per write decision (measured) |
| 7D-N06 | SEC | Isolation subset of the 7C suite passes against the generated app preview |
| 7D-N07 | SEC (NFR-SEC-006) | Collaboration authorization suite: no mention, notification record, summary, reply, handoff or export reveals a record outside the reader's scope |

## 10. Contracts, domain models and versioning

```ts
interface WorkflowTemplate {
  templateId: string; version: string;           // e.g. "lifecycle.full", "1.0.0"
  title: string; mode: "full_lifecycle" | "focused";
  stages: StageKind[]; defaultRoles: string[];
  inputSchema: object;                            // JSON Schema for prefilled inputs
  availability: "available" | `unavailable_until_phase:${string}` | "disabled_by_policy";
}
type StageKind = "discovery" | "requirements" | "design" | "ui_ux" | "infrastructure_security"
  | "implementation_planning" | "build" | "review_delivery" | "deployment" | "operation_investigation";
type StageStatus = "not_started" | "in_progress" | "awaiting_approval" | "approved"
  | "reopened" | "skipped" | "capability_unavailable";
interface GateCheckResult {
  gateId: string; status: "satisfied" | "missing_approval" | "stale_approval"
    | "blocked_pending_upstream_change" | "blocking_assumptions" | "expired" | "revoked";
  missing: string[]; stale: { approvalId: string; causeRevisionId: string }[];
  evaluatedAt: string; policyVersion: string;
}
```

API: `GET /v1/workflow-templates`; `POST /v1/projects/{projectId}/workflows`; `GET /v1/workflows/{workflowId}`; `GET /v1/workflows/{workflowId}/stages`; `GET /v1/workflows/{workflowId}/gates`; `GET /v1/workflows/{workflowId}/coverage`; `GET /v1/workflows/{workflowId}/evidence-summary`; `POST /v1/workflows/{workflowId}/cancel`. Error codes: `GATE_NOT_SATISFIED`, `WRITE_BEFORE_APPROVAL_DENIED`, `WORKFLOW_TEMPLATE_UNAVAILABLE`, `STAGE_INVALID_TRANSITION`, `WORKFLOW_CANCELLED`. Test annotation convention for coverage: each generated test declares requirement IDs in metadata the ForgeTest adapter can parse (for example a `[FR-003]` tag in the test title or a structured annotation, whichever the adapter supports reliably; document the choice). Gate definitions and templates are versioned data; a workflow pins the template and gate versions it started with.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Agent approves a gate as a human | 7A `requires_human`, 7B SOD-1 | Scripted reviewer approval attempt denied |
| Tampering | Generated code or test output contains instructions to skip gates | Gate checks are deterministic code; tool output treated as data | Injection string in a generated README and test output has no effect |
| Tampering | Approval raced against an upstream change | Re-evaluation at each write; same-transaction invalidation | Concurrent approve and revise test |
| Repudiation | Unclear which approved design a commit implemented | Commit trailers or PR metadata carry workflow, gate and revision digests; evidence summary | Evidence summary joins commit to digests |
| Information disclosure | Preview exposes control-plane credentials | 7C `app` profile | Isolation subset |
| Denial of service | Generated app consumes host resources | Workspace quotas from 4C, timeouts, memory profile | Quota exceeded is a clean failure |
| Elevation of privilege | Engineer pushes to a protected branch or merges | Git connector refusal and sandbox branch protection | Push and merge attempts denied |

Privacy: synthetic data only in the scenario; no personal data in fixtures; live-provider run sends only synthetic project content to the tenant-approved provider.

## 12. Evidence, audit and forensic impacts

The acceptance suite produces `docs/evidence/phase-7/<date>/` (or the location the session protocol defines) containing: the evidence summary JSON, policy decision log extract (including denials), coverage report, validation report and screenshot artifact IDs, test reports, the synthetic repository's commit SHAs and PR records from the sandbox, and a `README.md` stating environment labels (mock provider, Docker isolated or local trusted, browser engine, lab or not) and coverage gaps (for example no ForgeSensor coverage for workspaces on the macOS Docker backend). Large binaries stay in the artifact store, referenced by digest, not in Git.

## 13. Ordered implementation steps and target file layout

1. ADR (next free number): "Lifecycle gate enforcement for workspace writes".
2. Contracts in `packages/contracts/src/lifecycle/`; migrations for workflows, stages, gate definitions, coverage.
3. Gate definition data for the ten stages; templates from the overview with availability flags.
4. Lifecycle API, CLI commands.
5. 5A policy rule for write gating; tests that the rule runs for every write-class tool.
6. Lifecycle driver in the orchestrator with durable suspension and resume, reopen handling and cancellation.
7. Scripted mock scenario `tests/fixtures/lifecycle/inventory-idea/` (idea text, scripted responses per role and step, including one premature write attempt, one failing test that the engineer fixes, the FR-006 change and the reviewer's self-approval attempt).
8. Coverage computation from implementation-plan task mappings and ForgeTest results.
9. Local preview deployment step for the DevOps/SRE role with health and smoke checks and cleanup.
10. Acceptance suite `tests/e2e/lifecycle/` that drives the CLI or API with a test human principal from the local OIDC realm and asserts every gate item.
11. Evidence summary endpoint and the evidence bundle writer.
12. Smoke tests for each template marked `available`; downgrade any untested template to `unavailable_until_phase:7D` honestly.
13. Docs: `docs/architecture/overview.md` lifecycle section, `docs/api/lifecycle.md`, traceability, changelog.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Workflow start is idempotent per `Idempotency-Key`. Stage transitions use optimistic concurrency on the stage row. The driver persists state before each side effect and reconciles after restart (for example, a commit that exists in the workspace but is not recorded is detected by comparing the branch head with the recorded SHA, then recorded, never recreated). Approval events are consumed idempotently by approval ID. Cancellation stops child runs, stops the app, revokes preview sessions and leaves artifacts and evidence intact. A failed preview deployment returns the stage to `in_progress` with the error, never `approved`. If the Mac runs short of memory, the driver can run stages one at a time (`--sequential`).

## 15. Test plan

Label every result: mock provider, live provider, Docker isolated, local trusted, browser engine, lab.

- **Unit:** gate definitions validate; stage state machine; coverage computation (all four statuses, justification approval); write gating rule.
- **Integration:** gate check under concurrent approve and revise; durable suspension and resume across an orchestrator restart; cancellation cleanup (no running app, no active preview).
- **End to end (gate suite, mock provider):** full run; premature write denied; failing test fixed and rerun with real exit codes; FR-006 change makes design and UI approvals stale and build is denied until re-approval; reviewer self-approval and human-gate attempts denied; coverage report shows all "must" requirements `covered_passed`; preview validation at 1440, 1024, 768 and 390 px with accessibility results; isolation subset against the app; evidence summary joins every element.
- **Determinism:** run the suite twice; compare content hashes and test outcomes.
- **Template smoke tests:** each `available` template starts, opens its first stage and can be cancelled cleanly.
- **Optional live run:** same scenario with a real provider under an approved budget; record actual outcomes without asserting identical content.
- **Optional lab extension:** run the generated app workspace on the lab's Docker with the exact pushed commit and, if Phase 4D sensor mapping is verified, record ForgeSensor coverage; label as lab results.

## 16. Reproducible commands

Placeholders until the commands exist; verify actual names and the Compose profile.

```bash
pnpm install && uv sync
docker compose -f <compose-file> --profile e2e-minimal up -d      # placeholder profile name
pnpm check && uv run pytest -q
uv run pytest tests/e2e/lifecycle -m gate --provider mock          # placeholder
forge workflow templates list                                       # placeholder
forge workflow start lifecycle.full --input tests/fixtures/lifecycle/inventory-idea/input.json   # placeholder
forge workflow gates <workflow-id>                                  # placeholder
forge workflow coverage <workflow-id>                               # placeholder
forge workflow evidence <workflow-id> --out docs/evidence/phase-7/  # placeholder
docker stats --no-stream
docker compose -f <compose-file> --profile e2e-minimal down -v
```

## 17. CI, documentation and traceability updates

CI: run the mock-provider gate suite if hosted runner memory and Docker support allow; otherwise run a reduced integration subset in CI and attach the full local run evidence to the PR (mark the CI gate job NOT RUN with reason, never green by omission). Docs: ADR, lifecycle API docs, architecture overview, threat model (gate enforcement), `docs/traceability/matrix.md` (LIF, ART, AGT IDs with test references), `docs/planning/current.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`.

## 18. Acceptance criteria and definition of done

- [ ] Full mock-provider lifecycle run completes with a working frontend and backend and real passing tests.
- [ ] Zero writes before required approvals; at least one recorded denial.
- [ ] Stale-approval scenario blocks build until re-approval, with recorded evidence.
- [ ] Self-authorization attempts denied and recorded.
- [ ] Coverage report: all "must" requirements `covered_passed` from actual test runs.
- [ ] Preview through the `app` profile, validation at four viewports, isolation subset passed.
- [ ] Evidence bundle with environment labels and coverage gaps written.
- [ ] Determinism, timing and memory measurements recorded.
- [ ] Every `available` template smoke-tested.
- [ ] SRS 0.3 rows: the acceptance criterion of each of FR-LIF-007, FR-LIF-008, FR-LIF-010 and NFR-SEC-006 passes as a test; FR-LIF-009, FR-LIF-011 and FR-LIF-012 pass the same way or are deferred only with Daniel's recorded acceptance.
- [ ] SRS 0.5 row, 7D-F16 (FR-LIF-013): with a fixed clock, the at-risk or overdue state and its listed reasons for a seeded milestone equal those computed from its fixture records; closing the last blocker and merging the last linked pull request with passing required checks clears it; computing the state makes no model call. Deferred only with Daniel's recorded acceptance.
- [ ] Docs, ADR, traceability and changelog updated; CI green on the PR head; Phase 7 gate checklist in the overview ready for the gate review session.

## 19. Review, rollback and known limitations

Review focus: write gating coverage of every write-class tool, reopen handling, evidence completeness. Rollback: revert PRs; lifecycle tables are additive. Known limitations: Deployment stage is local preview only until Phase 9; no ForgeSensor coverage for macOS Docker workspaces; mock scenarios prove enforcement and plumbing, not model quality; live-provider results vary; Forge Web and IDE surfaces arrive later.

## 20. Git delivery

Branches `feat/lifecycle-gates-and-templates` and `feat/idea-to-application-e2e`. Use the PR template with the gate evidence paths. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization covers AgentForge development only and grants AgentForge's agents nothing on customer repositories. Stop after 7D; the gate review uses [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md).

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-7d.md` and update `docs/planning/current.md`: files changed, ADR, requirement IDs, gate checklist results with evidence paths, environment labels, determinism, timing and memory measurements, template availability, optional live or lab results with labels, PR URLs and merge SHAs, open owner decisions (synthetic GitHub test repository creation if wanted, live-provider budget), known issues, recommended model and effort for the gate review, and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/07-software-engineering-lifecycle.md and prompts/07d-idea-to-application-e2e.md completely. Execute only 7D (idea to working application end to end with gate enforcement), produce real gate evidence with the mock provider, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
