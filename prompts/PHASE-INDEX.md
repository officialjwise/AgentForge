# Phase and subphase index

| Field | Value |
|---|---|
| Status | Active index (update in the same PR whenever a phase status changes) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.10, 2027-01-01 (rows 5 and 5A: the third part of 5A.2; 1.9: 2026-12-28, status of 2, 2A, 2B, 2C, 3, 3A, 3B, 4 and 4A: what is accepted for development only; 1.8: 2026-12-25, row 5A: 5A.1 and its entry exception; 1.7: 2026-12-24, status of 2B; 1.6: 2026-12-24, status of 3 and 3C: corrections merged, exit gate run again and not passed as a whole; 1.5: 2026-12-23, status of 3 and 3C: 3C merged, exit gate run and not passed; 1.4: 2026-12-23, status of 1 and 1D brought up to date with the Phase 1 baseline gate; 1.3: 2026-12-23, status of 3 and 3B brought up to date; 1.2: 2026-12-22, status of 1B, 1D, 2A and 3A brought up to date with the merges and the published owner decisions; 1.1: 2026-12-08, platform administration and managed execution planning amendment, DEC-PAM-01 to DEC-PAM-36: subphases 3C and 11C, separately gated extension 9C, milestone DF-1; 1.0: 2026-12-06) |
| Sources | [CLAUDE.md](../CLAUDE.md) section 11 (build order and phase gates); Master Prompt section 10 |
| Related | [README.md](README.md), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/roadmap.md](../docs/planning/roadmap.md), [docs/planning/current.md](../docs/planning/current.md) |

This index lists every AgentForge phase and subphase, its prompt file, prerequisites, environment class, recommended Claude Code model, current status and a summary of its acceptance gate. It is a navigation aid: the authoritative gate text is in each prompt file, and the authoritative phase exit gates are in [CLAUDE.md](../CLAUDE.md) section 11.

## 1. Ownership rule for gates

- **Phase overview files own the phase exit gate.** Files `01`, `02`, `03`, `04`, `05`, `06`, `07`, `08`, `09`, `10`, `11`, `12` and `14` restate the exit gate from CLAUDE.md section 11 in substance and define a gate-review session that verifies it on the merged `main` head.
- **Subphase files own slice-level acceptance.** A subphase can be **Verified** while its phase is still **In progress**. A phase is **Verified** only after its gate-review session records real evidence for every gate item and Daniel reviews it.
- Phases `0A`, `0B` and `13` are single files that own their own gate (Phase 13 is organized into ordered milestones).
- Subphase splits refine CLAUDE.md section 11; they never remove an obligation. Every requirement of a phase appears in at least one of its subphases or in the gate review.
- Every phase ends with owner review. No session advances to the next phase on its own.

## 2. Status vocabulary

Features and gates use **Planned**, **In progress**, **Implemented**, **Verified** and **Blocked**. Validation results use PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE (see [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md) section 4.3).

Current state (2026-12-08; since 2026-12-07 after the repository transfer to `officialjwise/AgentForge`, [ADR-0013](../docs/adr/ADR-0013-repository-hosting-personal-account.md)): Phase 0A is **Implemented**: [PR #1](https://github.com/officialjwise/AgentForge/pull/1) (`8f61f43`) and [PR #2](https://github.com/officialjwise/AgentForge/pull/2) (`fed0522`) are merged into `main`. Hosted CI runs again since the transfer. Phase 0B is **Implemented**: [PR #3](https://github.com/officialjwise/AgentForge/pull/3) merged (`7afebdb`) after every CI job passed on its exact head. The SRS 0.3 amendment, [PR #4](https://github.com/officialjwise/AgentForge/pull/4), merged (`b6206a2`). Phase 1A is **Implemented**: [PR #5](https://github.com/officialjwise/AgentForge/pull/5) merged (`844ccf4`) after every CI job passed on its exact head ([1A handoff](../docs/planning/handoffs/2026-12-07-phase-1a-portable-core.md), [migration handoff](../docs/planning/handoffs/2026-12-07-repository-migration-reconciliation.md)). The stacked-branch exception (DEC-0B-16) has ended; new work branches from `main`. Phase 0B and Phase 1A are **Verified**: Daniel accepted their implementation and validation results on 2026-12-07 (DEC-1B-05). Phase 1B is **Implemented**: [PR #9](https://github.com/officialjwise/AgentForge/pull/9) merged (`b12f764`) after every CI job passed on its exact head; it was lab-verified on 2026-12-08 (six automated live runs and Daniel's own two-terminal demonstration, [evidence](../docs/evidence/phase-1b/README.md)) and Daniel accepted its results on 2026-12-08 (DEC-1C-01). Phase 1C is **Verified** within its demonstrated scope (the ARM64 lab, kernel `6.8.0-155-generic`; Daniel's acceptance on 2026-12-08, DEC-1C-30): [PR #11](https://github.com/officialjwise/AgentForge/pull/11) merged (`eb0289d`) after every CI job passed on its exact head; Daniel's five automated live runs and three-terminal demonstration at `d85dfbe` passed on 2026-12-08 ([evidence](../docs/evidence/phase-1c/README.md)), with its limitations open: x86-64 live, 32-bit calls, coverage, resolved file identity, clock uncertainty and ring-buffer capacity (DC-SEN-023, an explicit 1D investigation, DEC-1C-31). The baseline Phase 1 exit-gate review runs after 1D (DEC-1C-32). Phases 1D and 1E are scheduled and not started. Every other phase and subphase is **Planned**; none is implemented.

**Added 2026-12-28:** the paragraph above is the state of 2026-12-08. The table in section 4 has the newer status of each phase. 2A, 2B, 3A, 3B, 3C and 4A are [accepted for development only](../docs/planning/current.md#accepted-for-development-only); that table also says what is missing.

## 3. Environment classes

| Code | Environment | Meaning |
|---|---|---|
| Local | Local macOS | Daniel's M2 Mac in VS Code with local Claude Code; authoritative working copy; portable and mock work |
| Compile | Linux compile-only | Non-privileged hosted CI (or lab compile without privileges); never live kernel evidence |
| Lab | Authorized isolated Linux lab | `agentforge-lab` (Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`) through the binding SSH workflow; privileged steps only with explicit owner authorization |
| Cloud | Claude Code on the web | Documentation, prompts and unprivileged checks; cannot reach the lab |
| AWS | Owner-approved AWS | Later phases only, with reviewed plans and explicit budget approval |

The existing Coolify production VPS is never an environment for any phase.

## 4. Index

| ID | Prompt | Title | Prerequisites | Environment | Model (effort) | Status | Acceptance gate (summary) |
|---|---|---|---|---|---|---|---|
| 0A | [00a-public-website-first.md](00a-public-website-first.md) | Public website first | Minimal safe repository setup | Cloud, Local | `sonnet` (medium) | **Implemented** (hosted CI blocked by billing; 0B authorized 2026-12-07) | Actual build, browser and visual evidence, accessibility checks, honest availability labels, local preview and owner design review before 0B |
| 0B | [00-engineering-foundation.md](00-engineering-foundation.md) | Engineering foundation | 0A owner review | Local, Compile, Lab (read-only inventory and non-root compile) | `opus` (high) | **Verified** (merged through [PR #3](https://github.com/officialjwise/AgentForge/pull/3), `7afebdb`; hosted CI passed on its exact head; Phase 1 plan approved; owner accepted the implementation and validation results with their recorded limitations on 2026-12-07, gate review closed, DEC-1B-05) | Clean reproducible native build and tests, CI validated, no secrets, local and isolated-Linux setup and support matrix, safe verification script tested, live capability recorded as unverified unless proven, Phase 1 plan approved |
| 1 | [01-forgesensor.md](01-forgesensor.md) | ForgeSensor (phase overview and gate) | 0B | Local, Compile, Lab | `opus` (high) | **Verified** within the demonstrated ARM64 laboratory scope (`agentforge-lab`, `aarch64`, `6.8.0-155-generic`, development receiver and PKI, loopback, synthetic workloads) on 2026-12-21; items 8 (benchmarks) and 10 (x86-64 live) Blocked with owner reviews on 2027-01-08 (recorded in coordination records not yet published). No production, capacity, durability, x86-64 live or cross-host timing acceptance | Isolated Linux integration (never the Coolify host) observes a known synthetic workload, unsupported hooks reported; sanitizer and fuzz tests, loss and restart tests, recorded benchmarks |
| 1A | [01a-sensor-portable-core.md](01a-sensor-portable-core.md) | Portable sensor core, interfaces, mock source | 0B | Local, Compile | `opus` (high) | **Verified** (merged through [PR #5](https://github.com/officialjwise/AgentForge/pull/5), `844ccf4`; hosted CI passed on its exact head; owner accepted the implementation and validation results with their recorded limitations on 2026-12-07, gate review closed, DEC-1B-05) | Six interfaces, bounded queue, sequence tracking and mock source pass unit, property, fuzz-smoke and sanitizer tests on macOS and Linux CI; no Linux-only code in portable targets |
| 1B | [01b-linux-ebpf-process-events.md](01b-linux-ebpf-process-events.md) | Linux eBPF process exec/exit adapter | 1A | Local, Compile, Lab | `opus` (high) | **Verified** (merged through [PR #9](https://github.com/officialjwise/AgentForge/pull/9), `b12f764`; hosted CI passed 13 of 13 on its exact head; lab-verified on `6.8.0-155-generic` `aarch64`: six automated live runs at `8e0857a`, owner demonstration at `070ffd5`, [evidence](../docs/evidence/phase-1b/README.md); x86-64 live BLOCKED, OD-05). Owner accepted the implementation, automated validation and demonstration on 2026-12-08, gate review closed, DEC-1C-01 | CO-RE programs and libbpf loader compile in CI; in the lab the repository build observes known synthetic exec/exit with PID plus start time, parent, boot ID, UID and cgroup; attach failure and unsupported hooks reported; detach verified |
| 1C | [01c-file-network-metadata.md](01c-file-network-metadata.md) | Scoped file and network metadata | 1B | Local, Compile, Lab | `opus` (high) | **Verified** within the lab scope (DEC-1C-30; [PR #11](https://github.com/officialjwise/AgentForge/pull/11) merged `eb0289d`; ADR-0015 accepted, DEC-1C-25; live lab runs and owner demonstration PASS at `d85dfbe`, DEC-1C-28 ([evidence](../docs/evidence/phase-1c/README.md)); delivery capacity under bursts open, DC-SEN-023) | Lab observes known synthetic file and TCP metadata only inside the allowlisted cgroup; control workload outside scope not captured; no payloads or argv; coverage gaps reported |
| 1D | [01d-transport-spool-health.md](01d-transport-spool-health.md) | Workload attribution, transport, spool, health | 1B (1C for full coverage) | Local, Compile, Lab | `opus` (high) | **Implemented** (merged through [PR #17](https://github.com/officialjwise/AgentForge/pull/17), `ca951cc`, 2026-12-20; hosted CI passed on its exact head). Engineering acceptance within the demonstrated and documented scopes on 2026-12-20, and part of the Phase 1 baseline gate, Verified within the demonstrated ARM64 laboratory scope on 2026-12-21 (recorded in coordination records not yet published). Not production readiness or performance acceptance; live persisted backlog replay NOT RUN | Workload attribution, bounded encrypted spool, backpressure, reconnect, dedupe and mTLS tested; restart and disconnect tests; heartbeats; lab p50/p95/p99 benchmarks recorded |
| 1D-P | Not yet written: `01d-p-performance-capacity.md`, at slice 1D-P.0 ([plan](../docs/planning/phase-1d-p-plan.md)) | Performance engineering and capacity optimization: historical reproduction (H-0), capacity harness and prerequisites P-a to P-g, integrated evaluation I1 and I2, profiling, evidence-driven optimization, sustained and recovery validation, Google Cloud x86-64 and Windows portable validation, final capacity report | The Phase 1D merge and the baseline Phase 1 gate review (DEC-1D-27). 1E-1 waits for its I2 baseline (1D-P.3) and Daniel's review (DEC-1D-34); Phase 2 does not wait for it, but production capacity commitments need its measurements (DEC-1D-35) | Local, Lab; Cloud and Windows each separately authorized | `opus` (high) | In progress: slice 1D-P.0, draft [PR #35](https://github.com/officialjwise/AgentForge/pull/35), nothing merged. Approved workstream (DEC-1D-27, 2026-12-17) | A measured loss-free operating envelope per environment, accepted or rejected by the owner; every optimization recorded with baseline, hypothesis, result, regressions and rollback; none of DEC-1D-28's constraints violated |
| 1E | [01e-extended-file-network-telemetry.md](01e-extended-file-network-telemetry.md) | Extended file and network telemetry: 1E-1 TCP accept, UDP connect, connect result; 1E-2 architecture and ADRs for descriptor tracking and resolved file identity; 1E-3 file read and write metadata (conditional) | 1D (1C for the hook groups it extends); 1E-1 also the 1D-P.3 integrated delivery baseline and Daniel's review of it (DEC-1D-34) | Local, Compile, Lab | `opus` (high); 1E-2 design `fable` (high) | Planned (scheduled by the owner on 2026-12-08, DEC-1C-27; not started; 1E-3 conditional) | 1E-1: lab observes accepts, UDP connects and connect results of a synthetic workload inside the allowlisted cgroup only, with success and failure cases, an out-of-scope control, no payload and reconciled counters. 1E-2: two ADRs accepted or rejected by the owner, no code. 1E-3: only after architecture acceptance, overhead measurements and a privacy review |
| 2 | [02-forgeforensics.md](02-forgeforensics.md) | ForgeForensics foundation (overview and gate) | 1 (portable work may start after 1A) | Local, Lab | `fable` (high) | In progress (2A and 2B merged and accepted for development only; of 2C the offline verifier is merged; exit gate not run) | Portable engine tested locally; isolated Linux sensor integration demonstrates ingest, preserve, verify, reconstruct; controlled alteration and gaps detected; wrong-tenant and invalid signatures rejected; offline verifier works |
| 2A | [02a-evidence-envelope-integrity.md](02a-evidence-envelope-integrity.md) | Canonical envelope, hashing, signing, verification | 0B, 1A fixtures | Local, Compile | `fable` (high) | **Implemented** (merged through [PR #21](https://github.com/officialjwise/AgentForge/pull/21), `cdbef49`, 2026-12-22; hosted CI passed; lab run with one failed section, [evidence](../docs/evidence/phase-2a/README.md) sections 9 and 10). [Accepted for development only](../docs/planning/current.md#accepted-for-development-only), 2026-12-26 | Golden canonicalization vectors, domain-separated hashing, signature, key rotation and revocation, chain and tamper tests pass on macOS and Linux CI; ADR-0007 finalized |
| 2B | [02b-ingestion-vault-custody.md](02b-ingestion-vault-custody.md) | Append-only ingestion, dev vault, custody | 2A, 1D transport contract | Local, Compile | `opus` (high) | **Implemented** for development and tested on one Mac and in the hosted jobs on Linux x86-64 with both sanitizers ([evidence](../docs/evidence/phase-2b/README.md)); the benchmarks were run on the Mac only; the independent re-check answered ready for the final commit, and the vault merged on 2026-12-25 (PR #39, `3bc977a1`); [accepted for development only](../docs/planning/current.md#accepted-for-development-only), 2026-12-25, at `8cfd26a5` (PR #70) | Idempotent append-only ingestion with durable-before-ack, custody chain verifiable, wrong-tenant and invalid-signature batches rejected, crash recovery tested |
| 2C | [02c-provenance-timeline-verifier.md](02c-provenance-timeline-verifier.md) | Provenance graph, timeline, offline verifier, sensor end-to-end | 2B, Phase 1 gate | Local, Lab | `fable` (high) | In progress: the offline verifier, its alteration suite and signing in the collector merged ([PR #90](https://github.com/officialjwise/AgentForge/pull/90), `63fcceb8`, [evidence](../docs/evidence/phase-2c/README.md)), and the graph and the timeline ([PR #109](https://github.com/officialjwise/AgentForge/pull/109)). Not complete, not accepted | Deterministic timeline with partial order and uncertainty; offline verifier detects alteration and gaps; lab end-to-end ingest, preserve, verify, reconstruct with the live sensor |
| 3 | [03-identity-control-plane.md](03-identity-control-plane.md) | Identity and control plane (overview and gate) | 0B (evidence API needs 2A) | Local, Compile | `opus` (high) | In progress (3A, 3B and 3C merged; accepted for development only: 3C on 2026-12-25, 3A and 3B on 2026-12-28; exit gate: every tested item passed on `b5db479d` on 29 December 2026, for development only ([report](../docs/planning/handoffs/2026-12-29-phase-3-gate.md)). The gate is closed since 29 December 2026, for development with made-up data only: the owner accepted the report. 4B may begin. A vault that stays connected exists only on a developer's computer, with made-up data) | Cross-tenant isolation and permission matrix tested, refresh, session and identity flows, versioned contracts, secure logs; platform administration foundation (3C) tested |
| 3A | [03a-api-foundation-persistence.md](03a-api-foundation-persistence.md) | TypeScript API foundation, PostgreSQL, contracts, outbox | 0B | Local, Compile | `opus` (high) | **Implemented** (merged through [PR #18](https://github.com/officialjwise/AgentForge/pull/18), `6760995`, with the start-up fix [PR #19](https://github.com/officialjwise/AgentForge/pull/19), `06e379d`, 2026-12-22; hosted CI passed on both). [Accepted for development only](../docs/planning/current.md#accepted-for-development-only), 2026-12-28 | Versioned OpenAPI, explicit migrations, typed errors, correlation IDs, transactional outbox with idempotent consumer tests, health and readiness |
| 3B | [03b-identity-authorization-evidence-api.md](03b-identity-authorization-evidence-api.md) | OIDC identity, tenancy, authorization, evidence API | 3A, 2A | Local, Compile | `opus` (high) | **Implemented** (merged through [PR #30](https://github.com/officialjwise/AgentForge/pull/30); hosted CI passed on its exact head). [Accepted for development only](../docs/planning/current.md#accepted-for-development-only), 2026-12-28 | OIDC login, refresh and session flows, service identities, permission matrix and cross-tenant tests, evidence API with case-scoped access |
| 3C | [03c-platform-administration-foundation.md](03c-platform-administration-foundation.md) | Platform administration foundation, API only: staff realm, administration entry point, nine-role matrix, action classes and approvals, bootstrap and recovery, audit, tenant administration, configuration, delegated access | 3B | Local, Compile | `opus` (high; xhigh for the approval engine) | Implemented, accepted for development only, 2026-12-25 (PR #45, `8bb78c7`, corrections PR #48, `67097ab`; added by the owner on 2026-12-08, DEC-PAM-09; inside the Phase 3 gate) | Staff realm and administration entry point contained from the customer API; matrix and action classes pass cell by cell; class C refused with one operator; bootstrap once, governed recovery; no platform role can read tenant content, evidence or secrets; audit chain verifies against an anchor; delegated access and break-glass negatives pass; no graphical interface |
| 4 | [04-forgeruntime.md](04-forgeruntime.md) | ForgeRuntime (overview and gate) | 3 | Local, Compile, Lab | `opus` (high) | In progress (4A merged and accepted for development only; 4B In progress; 4C and 4D Planned) | Reproducible isolated run (Linux-only isolation tests in the dedicated lab, never Coolify production); credential and egress boundaries, cancellation and cleanup, backend switch and coverage tests |
| 4A | [04a-backend-contract-workspace-lifecycle.md](04a-backend-contract-workspace-lifecycle.md) | BackendAdapter contract, workspace and run lifecycle | 3, or the 4A-only entry exception of [04 section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only) ([DEC-1D-190, DEC-1D-200](../docs/planning/decisions.md)) | Local, Compile | `opus` (high) | **Implemented** (merged through [PR #57](https://github.com/officialjwise/AgentForge/pull/57), `a8fb975`; two corrections to the broker with their tests, and records: [PR #81](https://github.com/officialjwise/AgentForge/pull/81), `193d3518`). [Accepted for development only](../docs/planning/current.md#accepted-for-development-only), 2026-12-26. Nothing isolates a run yet | BackendAdapter contract tests, workspace and run state machine, cancellation and cleanup with the local backend |
| 4B | [04b-forgeterminal-execution.md](04b-forgeterminal-execution.md) | ForgeTerminal: real processes, PTYs, streaming | 4A | Local, Compile | `opus` (high) | In progress (commands without a terminal, three slices merged: [ADR-0054](../docs/adr/ADR-0054-supervised-execution.md), [ADR-0059](../docs/adr/ADR-0059-settling-a-run-with-an-unknown-outcome.md), [ADR-0060](../docs/adr/ADR-0060-what-a-command-may-see-and-leave-behind.md)) | Real argv and PTY execution with bounded output, process-group termination, timeouts and authenticated streaming |
| 4C | [04c-container-isolation-egress.md](04c-container-isolation-egress.md) | Docker isolation, egress, credentials, quotas | 4B | Local, Lab | `opus` (xhigh) | Planned | Per-run Docker isolation, non-root, read-only root where compatible, deny-by-default egress, credential broker, quotas; Linux isolation tests in the lab |
| 4D | [04d-remote-backends-switching-sensor-mapping.md](04d-remote-backends-switching-sensor-mapping.md) | Remote backends, enrollment, switching, sensor mapping | 4A, 1D | Local, Lab | `opus` (high) | Planned | Mutually authenticated enrollment, capability and health, switching without silent migration, sensor workload mapping |
| 5 | [05-forgemcp-git-infrastructure.md](05-forgemcp-git-infrastructure.md) | ForgeMCP and Git (overview and gate) | 3, 4A | Local, Compile | `opus` (high) | In progress (5A.1 and the first three parts of 5A.2 only; the rest is Planned) | Mocked and sandbox integration of branch, PR and checks; denied tool calls, replay, schema change, path escape and webhook tests; no merge bypass. Verify repository and issue creation, all 5D providers, scoped Plugins, reviewed sends and persistent reminders |
| 5A | [05a-policy-approval-mcp-gateway.md](05a-policy-approval-mcp-gateway.md) | Policy and approval service, MCP gateway | 3B, 3C, 4A; for 5A.1 only, or the entry exception of [05 section 2.1](05-forgemcp-git-infrastructure.md#21-entry-exception-for-5a1-only) (DEC-1D-268, recorded in coordination records not yet published) | Local, Compile | `opus` (xhigh) | In progress (5A.1 and the first three of five parts of 5A.2: a library, contracts, a process that nothing asks yet, and requests with votes; the rest is Planned) | Deterministic policy decisions; approvals bound to exact action, schema version, arguments, tenant, resource, expiry and nonce; gateway schema validation; denial and replay tests |
| 5B | [05b-git-github-app.md](05b-git-github-app.md) | Git/GitHub MCP and GitHub App | 5A | Local, Compile | `opus` (high) | Planned | Short-lived installation tokens, branch, PR and check operations, merges bound to head SHA, webhook signature tests, no protection bypass |
| 5C | [05c-build-database-evidence-connectors.md](05c-build-database-evidence-connectors.md) | Build/test, read-only DB and evidence connectors | 5A, 2B | Local, Compile | `opus` (high) | Planned | Build and test connector, enforced read-only database connector, read-only scoped evidence MCP, path-escape and schema-change tests |
| 5D | [05d-connectors-and-plugins.md](05d-connectors-and-plugins.md) | Plugins catalogue, projects, tasks, reminders and reviewed actions | 5A, 5B, 5C | Local, Compile; live provider tests only with separately authorized test accounts | `opus` (high; xhigh for approval binding and grants) | Planned (owner amendment of 2026-12-23, DEC-1D-196; inside the Phase 5 gate) | Every catalogue provider verified or Blocked with reason; personal and organization grants and revocation; ClickUp project, subtasks and reminder scenario; Gmail and Outlook reviewed sends; reconciliation without duplicate writes |
| 6 | [06-forgecore-ai-agents.md](06-forgecore-ai-agents.md) | ForgeCore and initial coding agent (overview and gate) | 4B, 5A | Local, Compile | `opus` (high) | Planned | Scoped issue to approved patch to tests to PR on an authorized synthetic repository; evidence joins model, tool, runtime and Git; real fail-fix-retest, app start and browser test, mocked provider failure, budget and cancel tests |
| 6A | [06a-model-gateway.md](06a-model-gateway.md) | Model gateway: Anthropic and Gemini adapters | 5A | Local, Compile | `opus` (high) | Planned | Provider-neutral streaming, tool calls, structured output, usage, cancellation, visible policy-approved fallback, mocked provider failure tests; model IDs discovered from provider docs |
| 6B | [06b-forgeharness-state-machine.md](06b-forgeharness-state-machine.md) | ForgeHarness loop and durable state machine | 6A, 4B, 5A | Local, Compile | `opus` (xhigh) | Planned | Typed durable state machine, idempotency keys, persist before side effects, crash reconciliation, budgets and approval suspension |
| 6C | [06c-forgememory-forgeindex.md](06c-forgememory-forgeindex.md) | ForgeMemory and ForgeIndex | 6B | Local, Compile | `opus` (high) | Planned | Tenant-scoped memory and checkpoints; revision-aware index with secret exclusion and bounded retrieval |
| 6D | [06d-forgetest-runner.md](06d-forgetest-runner.md) | ForgeTest | 4B | Local, Compile | `sonnet` (high) | Planned | Framework-aware discovery, execution and parsing; failed, skipped, unavailable and passed distinguished |
| 6E | [06e-forgebrowser-web-tools.md](06e-forgebrowser-web-tools.md) | ForgeBrowser headless slice and web tools | 4B | Local, Compile | `opus` (high) | Planned | Isolated per-run Playwright contexts, URL, egress and SSRF policy, screenshots, DOM and accessibility checks |
| 6F | [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md) | CLI alpha and end-to-end issue to PR | 6A to 6E | Local, Compile | `opus` (high) | Planned | CLI alpha with proper exit codes; issue to approved patch to tests to PR on a synthetic repository with correlated evidence |
| DF-1 | [06-forgecore-ai-agents.md](06-forgecore-ai-agents.md) (section "Milestone DF-1") | Controlled internal dogfooding milestone: AgentForge used on the AgentForge repository in an ordinary tenant under the same controls as a customer workload | Phase 6 gate Verified; owner authorization of provider credentials and budget | Local, Compile | `opus` (high) | Planned (added by the owner on 2026-12-08, DEC-PAM-32; an optional milestone, not a phase, that blocks no phase, pilot or release, DEC-1D-03; not part of the Phase 6 gate; placement after the Phase 6 gate confirmed, DEC-PAM-37; credentials and budget open, OD-31) | A recorded run on the AgentForge repository shows an ordinary tenant, repository-scoped credentials, a policy decision for every tool call, human review before merge and evidence records; no rule in the policy or permission model is keyed to that tenant or to staff (FR-ENT-006, CON-022) |
| 7 | [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md) | Full lifecycle and specialized agents (overview and gate) | 6 | Local, Compile | `opus` (high) | Planned | Idea to working test app (frontend and backend) with approved design before writes, requirement coverage, secure preview and invalidated stale approvals; review agent cannot self-authorize |
| 7A | [07a-forgeartifacts.md](07a-forgeartifacts.md) | ForgeArtifacts: versioned artifacts and approvals | 6 | Local, Compile | `opus` (high) | Planned | Versioned, hash-addressed artifacts; approvals bound to exact revisions; stale approval invalidation |
| 7B | [07b-specialized-agents.md](07b-specialized-agents.md) | Specialized agents with separate permissions | 7A | Local, Compile | `opus` (high) | Planned | Separate enforced permissions per role; coordinator cannot elevate; reviewer cannot self-authorize |
| 7C | [07c-design-preview-validation.md](07c-design-preview-validation.md) | Safe previews, wireframes, responsive validation | 7A, 6E | Local, Compile | `opus` (high) | Planned | Sandboxed preview origin with restrictive CSP, wireframes, responsive and accessibility Playwright validation |
| 7D | [07d-idea-to-application-e2e.md](07d-idea-to-application-e2e.md) | Idea to working application, end to end | 7B, 7C | Local, Compile | `opus` (high) | Planned | Idea to working test application with gates enforced before writes and requirement coverage from real tests |
| 8 | [08-forgeshield-investigation.md](08-forgeshield-investigation.md) | ForgeShield and investigation (overview and gate) | 2, 5 | Local, Lab | `opus` (high) | Planned | Controlled incident reconstructed with supporting evidence, uncertainty and integrity verification; scoped authorization, false-positive and gap handling, redaction tests |
| 8A | [08a-security-scanning-findings.md](08a-security-scanning-findings.md) | Scanning adapters, findings, detection rules | 5C | Local, Compile | `opus` (high) | Planned | Licensed scanner adapters; findings with source, severity, evidence and remediation; detection rules and review queues |
| 8B | [08b-cases-forensic-agent-reports.md](08b-cases-forensic-agent-reports.md) | Cases, forensic agent, signed reports | 8A, 2C | Local, Lab | `fable` (high) or `opus` (xhigh) | Planned | Case workflow, evidence-citing forensic agent with uncertainty, signed redacted reports, custody UX and API |
| 9 | [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md) | ForgeDeploy and AWS (overview and gate) | 3, 5, 2B | Local, Compile, AWS | `opus` (high) | Planned | Approved code to signed artifact to staging to runtime evidence chain; independent cloud audit, rollback, cost and teardown checks; no production deployment by default |
| 9A | [09a-build-provenance-registry.md](09a-build-provenance-registry.md) | Build provenance, signing, private registry | 5B | Local, Compile | `opus` (high) | Planned | SLSA and in-toto provenance, signed artifacts, private registry, promotion by digest |
| 9B | [09b-aws-testbed-staging-evidence.md](09b-aws-testbed-staging-evidence.md) | AWS testbed, staging, CloudTrail, evidence vault | 9A, owner budget approval | Local, AWS | `opus` (high) | Planned | Reviewed Terraform plan before apply; staging deployment; CloudTrail digest validation; protected evidence vault; rollback, cost and teardown checks |
| 9C | [09c-managed-cloud-execution-fleet.md](09c-managed-cloud-execution-fleet.md) | Managed cloud execution fleet, in slices: 9C-1 admission, reservations, scheduling, pre-commercial entitlements, simulator (no cloud); 9C-2 provider-VM workers, enrollment, teardown, isolation validation; 9C-3 persistent workspaces and secure previews; 9C-4 sensor placement, coverage, evidence acknowledgment; 9C-5 autoscaling, cost ledger, abuse controls, operator ports; 9C-E optional density and isolation evaluations | 9C-1: Phase 4 gate, 6B, 3C. 9C-2: 9C-1, 9A, 9B, owner approval. 9C-3: 9C-2, 6C, 6E. 9C-4: 9C-2, 1D, 2B, 2C. 9C-5: 9C-2, 10A. 9C-E: 9C-2 and its own approval | Local, Compile (9C-1); AWS and Lab (9C-2 to 9C-5) | `opus` (high; xhigh for admission, leases and enrollment) | Planned (added by the owner on 2026-12-08, DEC-PAM-11; a separately gated extension, not part of the Phase 9 gate; cloud slices Blocked until owner approval of account, region, scope, duration, spending limit and teardown; 9C-E optional and never a prerequisite) | Own 9C gate: admission and execution-authority invariants pass under fault injection; a synthetic run on an ephemeral provider VM with verified enrollment and provider-confirmed teardown; isolation of the provider-VM architecture validated on the real fleet; workspace survives its VM; previews pass cross-tenant tests; six independent coverage values per run with loss reported; cost ledger reconciled; verified teardown and cost check for every cloud session. Managed execution stays reported as not available until this gate is Verified |
| 10 | [10-forgeobserve-automations.md](10-forgeobserve-automations.md) | ForgeObserve and automations (overview and gate) | 3, 5 | Local, Compile | `opus` (high) | Planned | Dedupe, replay and authorization, schedules, disable and cancel, idempotency, audit and policy gates under failure; no silent backend or secret transfer |
| 10A | [10a-observability.md](10a-observability.md) | OpenTelemetry, metrics, alerting, dashboards | 3A | Local, Compile | `sonnet` (high) | Planned | Traces and metrics with bounded cardinality, alerts and dashboards; required evidence never sampled |
| 10B | [10b-automations-integrations.md](10b-automations-integrations.md) | Scheduler, webhooks, templates, integrations | 5B | Local, Compile | `opus` (high) | Planned | Durable scheduler with timezone, DST and missed-run policy; signed webhooks with replay window and dedupe; templates and integrations behind approvals |
| 11 | [11-web-vscode-extension.md](11-web-vscode-extension.md) | Forge Web and VS Code extension (overview and gate) | 3, 6, 0A tokens | Local, Compile | `opus` (high) | Planned | CLI, API, web and extension share contracts and permissions; real end-to-end workflow, accessibility and UX tests, no secrets in client; Platform Administration Console (11C) verified |
| 11A | [11a-design-system-forge-web.md](11a-design-system-forge-web.md) | Shared design system and Forge Web console | 0A, 3B, 6F | Local, Compile | `sonnet` then `opus` (high) | Planned | Shared design system on `packages/ui` tokens; console views on shared contracts; accessibility tests |
| 11B | [11b-vscode-extension.md](11b-vscode-extension.md) | VS Code extension | 11A | Local, Compile | `opus` (high) | Planned | Chat, diff review, approvals, terminal stream and previews in the extension; no secrets in client |
| 11C | [11c-platform-administration-console.md](11c-platform-administration-console.md) | Platform Administration Console (`apps/admin`): separate application on the shared design system, against the 3C API and the operator ports actually merged | 3C, 11A (M1); per panel, the phase that implements its operator port | Local, Compile | `sonnet` and `opus` (high) | Planned (added by the owner on 2026-12-08, DEC-PAM-10; inside the Phase 11 gate) | Separate origin, realm and sessions; absent from customer bundles; per-role end-to-end suite equals the matrix; every panel backed by an implemented port or stating "not yet available"; no fabricated operational data; accessibility and security checks recorded |
| 12 | [12-forgeide.md](12-forgeide.md) | Forge IDE (overview and gate) | 11 | Local, Compile | `opus` (high) | Planned | Signed installable builds for declared platforms, upstream license and branding compliance, regression and extension tests, update and rollback, secure integration |
| 12A | [12a-code-oss-fork-branding.md](12a-code-oss-fork-branding.md) | Pinned Code - OSS, branding, licensing, registry | 11B | Local, Compile | `opus` (high) | Planned | Pinned upstream with patch queue, original branding, preserved MIT notices, approved extension registry |
| 12B | [12b-integrated-agent-surfaces.md](12b-integrated-agent-surfaces.md) | Welcome actions, agent, terminal, browser panel, optional ForgeComputer | 12A | Local, Compile | `opus` (high) | Planned | Welcome quick actions open real workflows; secure webviews; agent, terminal and browser panels; ForgeComputer optional and capability-gated |
| 12C | [12c-signed-builds-updates.md](12c-signed-builds-updates.md) | Signed installers, update and rollback pipeline | 12A, 9A | Local, Compile | `opus` (high) | Planned | Signed installers and SBOM for declared platforms; update manifests; rollback and revocation tests |
| 13 | [13-enterprise-hardening-release.md](13-enterprise-hardening-release.md) | Enterprise hardening and private release (milestones) | 1 to 12 | Local, Compile, Lab, AWS | `opus` per milestone, `fable` for M2 (high) | Planned | Measured acceptance and reliability, all release checks green, unresolved risks documented and accepted, owner approval; staged release with rollback |
| 14 | [14-commercial-saas-launch.md](14-commercial-saas-launch.md) | Commercial SaaS and launch readiness (overview and gate) | 3, 9, 11, 12, 13 | Local, Compile | `opus` (high) | Planned | Sandbox acquisition-to-install-to-billing lifecycle verified, accessibility, security and release tests, documented commercial and legal approvals; no automatic public launch |
| 14A | [14a-public-website-design.md](14a-public-website-design.md) | Integrate and refresh the existing 0A website | 11A | Local, Compile | `sonnet` and `opus` per session (high) | Planned | Existing 0A site refreshed with verified product assets and real identity, status and download states; accessibility and link checks |
| 14B | [14b-public-docs-trust-support.md](14b-public-docs-trust-support.md) | Public docs, trust, status, support | 14A, 3C, 11C | Local, Compile | `sonnet` and `opus` per session (high) | Planned | Versioned public docs projected from `docs/public` with validated examples and links; trust and status from real monitoring; support flows |
| 14C | [14c-commerce-account-entitlements.md](14c-commerce-account-entitlements.md) | Commerce, customer portal, entitlements | 3B, 3C, 11C, 13, owner provider approval (9C-1 where managed execution is offered) | Local, Compile | `opus` (xhigh, then high) | Planned | Sandbox checkout, signed webhooks with replay protection, idempotent entitlement activation, server-authoritative entitlements, billing RBAC, reconciliation |
| 14D | [14d-download-release-distribution.md](14d-download-release-distribution.md) | Signed downloads, release channels, updates | 12C, 9A, 3C, 11C | Local, Compile | `opus` (high) | Planned | Signed downloads with checksums and SBOM, release channels, secure update manifests, rollback and revocation |
| 14E | [14e-commercial-launch-readiness.md](14e-commercial-launch-readiness.md) | End-to-end commercial launch readiness | 14A to 14D | Local, Compile | `opus` (high) | Planned | Sandbox visitor journey through checkout, entitlement, signed download, install, sign-in, billing changes and enforcement; owner and legal approvals recorded |

## 5. Dependency graph

The backbone is 0A, 0B, then Phases 1 to 14 in order. Refinements (from the shared planning brief, recorded in [docs/planning/roadmap.md](../docs/planning/roadmap.md)): Phase 2 portable work depends on 1A fixtures and can overlap with 1B to 1E; 1E follows 1D, and neither Phase 2A nor the Phase 1 gate criteria depend on it (DEC-1C-27; 1E-3 is conditional); Phase 3 can start after 0B but its evidence API needs 2A contracts; 4D needs 1D; Phase 5 needs Phase 3 and 4A; Phase 6 needs 4B and 5A; 6E needs 4B; Phase 7 needs Phase 6; Phase 8 needs Phases 2 and 5; Phase 9 needs Phases 3 and 5 and 2B; Phase 10 needs Phases 3 and 5; Phase 11 needs Phases 3 and 6 and the 0A tokens; Phase 12 needs Phase 11; Phase 13 needs all prior phases; Phase 14 needs Phases 3, 9, 11, 12 and 13, and 14A can start after 11A. Added on 2026-12-08 (DEC-PAM-34): 3C follows 3B inside the Phase 3 gate, and 5A uses its roles and approval records; 11C follows 3C and 11A inside the Phase 11 gate; 9C is a separately gated extension after the Phase 9 gate's subphases, with its first slice (9C-1) needing no cloud and its dashboards and cost ledger (9C-5) depending on 10A, while 10A does not depend on 9C; the optional evaluations of 9C-E are never a prerequisite of anything; milestone DF-1 follows the Phase 6 gate; the Phase 13 pilot includes managed execution only if the 9C gate is Verified. The earlier rules are unchanged: 1D, then the baseline Phase 1 gate review; 1E separately gated; 2A independent of 1E. Added on 2026-12-17: Phase 1D-P follows the Phase 1D merge and the baseline Phase 1 gate review (DEC-1D-27); 1E-1 waits for the 1D-P.3 integrated delivery baseline and Daniel's review, 1E-2 does not wait for 1D-P, 1E-3 uses the 1D-P harness (DEC-1D-34); Phase 2 does not wait for 1D-P, but production ingestion capacity commitments, defaults and sizing need its measurements (DEC-1D-35). Added on 2026-12-23 (DEC-1D-196): 5D follows 5A, 5B and 5C and is inside the Phase 5 gate, so every phase gate that needs the Phase 5 gate (6, 8, 9 and 10) also waits for 5D. Implementation is not acceptance ([DEC-1D-199](../docs/planning/decisions.md)): a downstream subphase whose own dependencies in this index are merged and verified may be implemented once Daniel schedules it, without waiting for unrelated parts of the Phase 5 gate (for example 6F's Git and PR flows need 5A and 5B, not the rest of 5D), but its phase gate is still assessed only after the Phase 5 gate passes; 7A, 10B and 11A consume its connectors, and 10B builds no second adapter. Edges between individual subphases below are this index's refinement of those rules; a session that finds a better order records it in `docs/planning/decisions.md` and updates this graph.

```mermaid
flowchart TD
  P0A["0A Public website"] --> P0B["0B Engineering foundation"]
  P0B --> P1A["1A Sensor portable core"]
  P1A --> P1B["1B eBPF exec/exit"]
  P1B --> P1C["1C File and network metadata"]
  P1B --> P1D["1D Attribution, transport, spool"]
  P1C --> P1D
  P1D --> G1{"Phase 1 gate"}
  P1D --> P1E["1E Extended file and network telemetry"]
  G1 --> P1DP["1D-P Performance and capacity"]
  P1DP -. "1E-1 needs the 1D-P.3 I2 baseline" .-> P1E
  P1C --> P1E
  P0B --> P2A["2A Envelope and integrity"]
  P1A --> P2A
  P2A --> P2B["2B Ingestion, vault, custody"]
  P1D --> P2B
  P2B --> P2C["2C Provenance, timeline, verifier"]
  G1 --> P2C
  P2C --> G2{"Phase 2 gate"}
  P0B --> P3A["3A API foundation"]
  P3A --> P3B["3B Identity, authorization, evidence API"]
  P2A --> P3B
  P3B --> P3C["3C Platform administration foundation"]
  P3C --> G3{"Phase 3 gate"}
  G2 --> G3
  G3 --> P4A["4A Backend contract and lifecycle"]
  P4A --> P4B["4B ForgeTerminal"]
  P4B --> P4C["4C Isolation and egress"]
  P4A --> P4D["4D Remote backends and sensor mapping"]
  P1D --> P4D
  P4C --> G4{"Phase 4 gate"}
  P4D --> G4
  P3B --> P5A["5A Policy, approvals, MCP gateway"]
  P3C --> P5A
  P4A --> P5A
  P5A --> P5B["5B Git and GitHub App"]
  P5A --> P5C["5C Build, DB, evidence connectors"]
  P2B --> P5C
  P5A --> P5D["5D Plugins, projects, reminders, reviewed actions"]
  P5B --> P5D
  P5C --> P5D
  P5B --> G5{"Phase 5 gate"}
  P5C --> G5
  P5D --> G5
  G4 --> G5
  P5A --> P6A["6A Model gateway"]
  P6A --> P6B["6B ForgeHarness"]
  P4B --> P6B
  P6B --> P6C["6C ForgeMemory and ForgeIndex"]
  P4B --> P6D["6D ForgeTest"]
  P4B --> P6E["6E ForgeBrowser"]
  P6C --> P6F["6F CLI alpha end to end"]
  P6D --> P6F
  P6E --> P6F
  P6F --> G6{"Phase 6 gate"}
  G5 --> G6
  G6 --> DF1(["DF-1 Internal dogfooding milestone"])
  G6 --> P7A["7A ForgeArtifacts"]
  P7A --> P7B["7B Specialized agents"]
  P7A --> P7C["7C Design previews"]
  P6E --> P7C
  P7B --> P7D["7D Idea to application"]
  P7C --> P7D
  P7D --> G7{"Phase 7 gate"}
  P5C --> P8A["8A Scanning and findings"]
  P8A --> P8B["8B Cases, forensic agent, reports"]
  P2C --> P8B
  P8B --> G8{"Phase 8 gate"}
  G7 --> G8
  P5B --> P9A["9A Build provenance and registry"]
  P9A --> P9B["9B AWS testbed and staging"]
  P2B --> P9B
  P9B --> G9{"Phase 9 gate"}
  G8 --> G9
  G4 --> P9C1["9C-1 Admission, scheduling, entitlements, simulator"]
  P6B --> P9C1
  P3C --> P9C1
  P9C1 --> P9C2["9C-2 Provider-VM fleet and isolation validation"]
  P9A --> P9C2
  P9B --> P9C2
  P9C2 --> P9C3["9C-3 Persistent workspaces and previews"]
  P6C --> P9C3
  P6E --> P9C3
  P9C2 --> P9C4["9C-4 Sensor placement and coverage"]
  P1D --> P9C4
  P2C --> P9C4
  P9C2 --> P9C5["9C-5 Autoscaling, cost, abuse, operator ports"]
  P10A --> P9C5
  P9C3 --> G9C{"9C gate"}
  P9C4 --> G9C
  P9C5 --> G9C
  P9C2 -.->|"optional, separately approved"| P9CE["9C-E Density and isolation evaluations"]
  P3A --> P10A["10A Observability"]
  P5B --> P10B["10B Automations and integrations"]
  P10A --> G10{"Phase 10 gate"}
  P10B --> G10
  G9 --> G10
  P0A --> P11A["11A Design system and Forge Web"]
  P3B --> P11A
  P6F --> P11A
  P11A --> P11B["11B VS Code extension"]
  P11B --> G11{"Phase 11 gate"}
  P11A --> P11C["11C Platform Administration Console"]
  P3C --> P11C
  P11C --> G11
  G10 --> G11
  G11 --> P12A["12A Code - OSS fork and branding"]
  P12A --> P12B["12B Integrated agent surfaces"]
  P12A --> P12C["12C Signed builds and updates"]
  P9A --> P12C
  P12B --> G12{"Phase 12 gate"}
  P12C --> G12
  G12 --> P13["13 Enterprise hardening and release"]
  G9C -.->|"managed execution in the pilot only if Verified"| P13
  P11A --> P14A["14A Website integration and refresh"]
  P14A --> P14B["14B Public docs, trust, support"]
  P11C --> P14B
  P13 --> P14C["14C Commerce and entitlements"]
  P3B --> P14C
  P12C --> P14D["14D Downloads and updates"]
  P9A --> P14D
  P14B --> P14E["14E Launch readiness"]
  P14C --> P14E
  P14D --> P14E
  P14E --> G14{"Phase 14 gate"}
```

Reading the graph: an arrow means "must be merged and verified first"; a dashed arrow is a conditional or optional relation that blocks nothing. The 9C gate is separate from the Phase 9 gate: Phase 10 and later phases do not wait for it. Diamond nodes are phase-gate reviews owned by the overview files. The backbone ordering through the gates keeps phases sequential for owner review even where a subphase could technically start earlier; starting a subphase early (for example 2A after 1A) still needs Daniel's instruction.

## 6. Phase exit gates (CLAUDE.md section 11)

These are the authoritative gates, restated in substance. Each overview file carries the full gate and its evidence checklist.

| Phase | Build and deliver | Exit gate |
|---|---|---|
| 0A | Original commercial site, responsive product concept demos, navigation and design tokens | Actual build, browser and visual evidence, accessibility checks, honest availability labels, local preview and owner design review before 0B |
| 0B | Environment inspection; initial charter and SRS, ADRs, threat model, dependency policy, supported platforms, CMake presets, vcpkg, CI, event schema and mock fixture; root docs, ignore and config, test runner | Clean reproducible native build and tests, CI config validated, no secrets, explicit local and isolated-Linux setup and support matrix, safe verification script tested; live capability status recorded as unverified if no authorized lab; Phase 1 plan approved |
| 1 | Native event abstractions; mock, then Linux exec/exit, then file and network metadata; workload mapping, sequence and drop metrics, secure transport and spool; C++ and eBPF first | Authorized isolated Linux integration (never on the existing Coolify production host) observes a known synthetic workload, unsupported hooks reported; sanitizer and fuzz tests, loss and restart tests, recorded benchmarks |
| 2 | Canonical envelope, signed evidence batches, integrity verification, append-only ingestion, dev vault, case and custody, graph and timeline, verification CLI; sensor connected end to end | Portable engine tested locally; isolated Linux sensor integration demonstrates ingest, preserve, verify, reconstruct; controlled alteration and gaps detected; wrong-tenant and invalid signatures rejected; offline verifier works |
| 3 | Minimal TypeScript API, PostgreSQL migrations, users, organization and project membership, OIDC, service identities, authorization, typed errors, correlation IDs, contracts, outbox; evidence API with scoped case access; platform administration foundation (3C: staff identity, role enforcement, approvals, audit, tenant administration, configuration, delegated access; API only) | Cross-tenant isolation and permission matrix tested, refresh, session and identity flows, versioned contracts, secure logs; platform role matrix, approval classes and no-standing-access tests |
| 4 | Local and remote contract, isolated Docker or VM workspace, backend enrollment and capability and health, workspace and run state, cancellation, ForgeTerminal, secure file and process execution, sensor mapping | Reproducible isolated run (Linux-only isolation tests in the dedicated lab, not Coolify production); credential and egress boundaries, cancellation and cleanup, backend switch and coverage tests |
| 5 | Policy and approval service, filesystem and Git MCP, GitHub App, build and test connector, read-only DB and evidence interfaces; 5D connector catalogue, Plugins, projects, tasks, reminders and reviewed actions | Mocked and sandbox integration of branch, PR and checks; denied tool calls, replay, schema change, path escape and webhook tests; no merge bypass. Verify repository and issue creation, all 5D providers, scoped Plugins, reviewed sends and persistent reminders |
| 6 | Anthropic and Google adapters, streaming and cost limits, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, context retrieval, checkpoints, approvals, diff, test and review workflow; ForgeBrowser headless slice and CLI alpha | Scoped issue to approved patch to tests to PR on an authorized synthetic repository; evidence joins model, tool, runtime and Git; actual fail-fix-retest, app start and browser test, mocked provider failure and explicit budget and cancel tests |
| 7 | Product, architect, UI/UX, QA, reviewer and security agents; ForgeArtifacts versioning and previews; responsive Playwright validation; SRS to design to wireframes to infrastructure to plan to build gates; safe generated app preview | Idea to working test app (frontend and backend) with approved design before writes, requirement coverage, secure preview and invalidated stale approvals; review agent cannot self-authorize |
| 8 | Security scanners, rule findings, incident cases, cross-layer correlation, source, commit and artifact links, forensic agent, signed report and custody UX and API | Controlled incident reconstructed with supporting evidence, uncertainty and integrity verification; scoped authorization, false-positive and gap handling and redaction tests |
| 9 | Build provenance, private registry, Terraform EC2 testbed, authorized staging deployment, CloudTrail validation, protected vault, runtime telemetry; EKS or gVisor only after coverage and isolation testing | Approved code to signed artifact to staging to runtime evidence chain; independent cloud audit, rollback, cost and teardown checks; no production deployment by default |
| 10 | Dashboards, traces and metrics, alerts, durable scheduler and webhook events, issue-to-PR, PR review, repository monitor and incident workflow; reuses the Phase 5D adapters | Dedupe, replay and authorization, schedules, disable and cancel, idempotency, audit and policy gates under failure; no silent backend or secret transfer |
| 11 | Shared design system, organization console, project, artifact, diff and approval views, backend selector, automation, deploy and forensic case UI; extension with chat and workspace actions, streamed terminal and browser previews; Platform Administration Console (11C, `apps/admin`) | CLI, API, web and extension share contracts and permissions; real end-to-end workflow, accessibility and UX tests, no secrets in client; console panels backed by implemented services, no fabricated operational data |
| 12 | Pinned Code - OSS fork, branding, welcome quick actions, secure webviews, agent and chat, artifact previews, terminal, browser panel, optional capability-gated ForgeComputer, Git, deployment, evidence and incident UI, extension distribution and update pipeline | Signed installable builds for declared platforms, upstream license and branding compliance, regression and extension tests, update and rollback and secure integration |
| 13 | Load, threat model review, pen-test in an authorized lab, dependency review, chaos, backup and restore, tenant isolation, SLOs, retention, quotas, admin controls (hardening and verification of the 3C and 11C administration surface), runbooks, private distribution and pilot (managed execution included only if the 9C gate is Verified) | Measured acceptance and reliability, all release checks green, unresolved risks documented and accepted, owner approval; staged release with rollback |
| 14 | Integrate and refresh the existing 0A website, docs, trust, status and support, account portal, subscriptions and server-side entitlements, signed download and update distribution, approved launch plan | Sandbox acquisition-to-install-to-billing lifecycle verified, accessibility, security and release tests and documented commercial and legal approvals; no automatic public launch |

### 6.1 Separately gated extensions and milestones

These are not rows of CLAUDE.md's phase table as phases of their own; they have their own gates and do not change any phase exit gate above.

| ID | What | Gate | Relation to phase gates |
|---|---|---|---|
| 1D-P | Performance engineering and capacity optimization | 1D-P.9 acceptance review ([plan](../docs/planning/phase-1d-p-plan.md)) | Not part of the baseline Phase 1 gate, which runs before it (DEC-1D-27). Partial dependencies: 1E-1 on the 1D-P.3 I2 baseline (DEC-1D-34); Phase 2 production capacity commitments on 1D-P measurements (DEC-1D-35) |
| 1E | Extended file and network telemetry | Per slice, in [prompt 01e](01e-extended-file-network-telemetry.md) | Not part of the Phase 1 gate; Phase 2A does not depend on it (DEC-1C-27) |
| 9C | Managed cloud execution fleet | The 9C gate in [prompt 09c](09c-managed-cloud-execution-fleet.md) | Not part of the Phase 9 gate; needed for FR-ENT-005's managed option; the Phase 13 pilot includes managed execution only if this gate is Verified (DEC-PAM-11). Validation before 9C-4 and 9C-5 uses authorized synthetic workloads under separately approved budgets; no real customer workload before the gates are satisfied; the 9C-1 simulator is not fleet or isolation verification (DEC-PAM-40) |
| 9C-E | Optional density and isolation evaluations | Per evaluation, each with its own owner approval | Never a prerequisite of the 9C gate or of any phase (DEC-PAM-13) |
| DF-1 | Controlled internal dogfooding | Milestone record after the Phase 6 gate | Optional (DEC-1D-03); not part of the Phase 6 gate or any later gate; same controls as a customer workload, no internal bypass (DEC-PAM-32, OD-31) |

## 7. Maintaining this index

- Update the status column, and the matching rows in [docs/planning/implementation-status.md](../docs/planning/implementation-status.md), in the same PR that changes a status.
- If a session changes a dependency, update the table, the graph and [docs/planning/roadmap.md](../docs/planning/roadmap.md) together and record the reason in [docs/planning/decisions.md](../docs/planning/decisions.md).
- Keep the model column consistent with [MODEL-STRATEGY.md](MODEL-STRATEGY.md) section 7.
- Never mark a phase **Verified** from this file alone; the evidence lives in the handoffs and `docs/evidence/`.
