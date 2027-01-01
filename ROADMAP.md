# AgentForge roadmap

**Current phase:** 3, identity and control plane. Phases 0A and 0B and subphases 1A to 1D, 2A, 2B, 3A, 3B, 3C and 4A are merged on `main`, as are the offline verifier of 2C and the customer web application and the staff console (3D and 3E), each as a preview on example data and as a build that talks to its API and is not finished. Merged is not accepted. 2A, 2B, 3A, 3B, 3C and 4A are accepted for development only: [what that covers, and what is missing](docs/planning/current.md#accepted-for-development-only). The current state is kept in [docs/planning/current.md](docs/planning/current.md).
**Last gate:** Phase 3 exit gate: every tested item passed on `b5db479d` on 29 December 2026, for development only ([report](docs/planning/handoffs/2026-12-29-phase-3-gate.md)). The gate is closed since 29 December 2026, for development with made-up data only: the owner accepted the report. 4B may begin. A vault that stays connected exists only on a developer's computer, with made-up data. Nothing advances automatically.
**Last updated:** 2026-12-29 (a new run of the Phase 3 gate). Before it, 2026-12-28 (what is accepted for development only), 2026-12-24 (3C merged, second run of the Phase 3 gate), 2026-12-22 (status of the merged subphases) and 2026-12-08 (planning amendment for platform administration and managed cloud execution, DEC-PAM-01 to DEC-PAM-36: subphases 3C and 11C, the separately gated extension 9C and milestone DF-1 added as Planned; the status lines above corrected to the recorded state)

This roadmap restates the build order and exit gates from [CLAUDE.md](CLAUDE.md) section 11 and adds the subphase split used by the implementation prompts. The detailed planning record, with concrete acceptance criteria and blocked items, is [docs/planning/roadmap.md](docs/planning/roadmap.md). The prompt for every phase and subphase is listed in [prompts/PHASE-INDEX.md](prompts/PHASE-INDEX.md).

## 1. Rules that apply to every phase

- Every phase delivers a **working vertical slice**, reproducible test evidence, updated docs and traceability, and owner review. A phase never advances because directories exist.
- Security and forensic instrumentation are cross-cutting from the first commit, not postponed to a security phase.
- Each session executes one assigned phase or subphase, merges eligible in-scope PRs under the delivery policy in [CONTRIBUTING.md](CONTRIBUTING.md), reports actual results and **stops at the phase boundary**.
- Results are reported as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE. Mock, Linux compile-only and live lab results are reported separately. A live gate stays open until real evidence exists; it is recorded as blocked, never passed.
- Portable work (Phase 0A, 0B, portable parts of Phases 1 and 2, and unrelated independent components) may proceed without the Linux lab. Live kernel gates require the authorized local lab ([docs/operations/linux-validation.md](docs/operations/linux-validation.md)).
- No phase grants general access to the existing Coolify production VPS. DEC-OPS-01 separately approves public website deployment only; no phase may deploy platform/backend services or conduct testing there. Paid resources, DNS changes, live billing and real secrets still require applicable approval.
- Dependencies can be refined through an ADR. Any overlap between phases (for example starting 3A while Phase 2 is still open) requires the owner's explicit authorization.

## 2. Phase dependency graph

The backbone order is linear. Solid arrows are the backbone; the second diagram shows the refined cross-dependencies at subphase level.

```mermaid
flowchart TD
    P0A["0A Public website (Implemented)"] --> P0B["0B Engineering foundation (Implemented)"]
    P0B --> P1["1 ForgeSensor"]
    P1 --> P2["2 ForgeForensics foundation"]
    P2 --> P3["3 Identity and control plane"]
    P3 --> P4["4 ForgeRuntime"]
    P4 --> P5["5 ForgeMCP and Git"]
    P5 --> P6["6 ForgeCore and initial coding agent"]
    P6 --> P7["7 Full lifecycle and specialized agents"]
    P7 --> P8["8 ForgeShield and investigation"]
    P8 --> P9["9 ForgeDeploy and AWS"]
    P9 --> P10["10 ForgeObserve and automations"]
    P10 --> P11["11 Forge Web and VS Code extension"]
    P11 --> P12["12 Forge IDE"]
    P12 --> P13["13 Enterprise hardening and private release"]
    P13 --> P14["14 Commercial SaaS and launch readiness"]
```

```mermaid
flowchart LR
    S0A["0A design tokens"] --> S11["11 Web and extension"]
    S0B["0B foundation"] -.->|"3A may start after 0B"| S3A["3A API foundation"]
    S1A["1A portable sensor core"] -.->|"fixtures, portable work may overlap"| S2["2 ForgeForensics"]
    S2A["2A envelope and integrity"] -->|"evidence contracts"| S3B["3B evidence API"]
    S1D["1D transport, spool, health"] --> S4D["4D remote backends and sensor mapping"]
    S3["3 identity"] --> S5["5 ForgeMCP and Git"]
    S4A["4A BackendAdapter"] --> S5
    S4B["4B ForgeTerminal"] --> S6["6 ForgeCore"]
    S5A["5A policy and MCP gateway"] --> S6
    S4B --> S6E["6E ForgeBrowser"]
    S6 --> S7["7 lifecycle"]
    S2 --> S8["8 ForgeShield"]
    S5 --> S8
    S3 --> S9["9 ForgeDeploy"]
    S5 --> S9
    S2B["2B ingestion and vault"] --> S9
    S3 --> S10["10 ForgeObserve"]
    S5 --> S10
    S3 --> S11
    S6 --> S11
    S11 --> S12["12 Forge IDE"]
    S12 --> S13["13 hardening (needs all prior)"]
    S3 --> S14["14 commercial"]
    S9 --> S14
    S11 --> S14
    S12 --> S14
    S13 --> S14
    S11A["11A design system"] -.->|"14A may start"| S14A["14A website integration"]
    S3B --> S3C["3C platform administration (inside the Phase 3 gate)"]
    S3C --> S5A
    S3C --> S11C["11C administration console (inside the Phase 11 gate)"]
    S11A --> S11C
    S6 -.->|"after the Phase 6 gate"| SDF["DF-1 internal dogfooding milestone"]
    S9 --> S9C["9C managed cloud execution (own gate)"]
    S3C --> S9C
    S4D --> S9C
    S6 --> S9C
    S10 -.->|"9C-5 dashboards only"| S9C
    S9C -.->|"pilot only if the 9C gate is verified"| S13
```

Dependency refinements in words:

| Phase | Depends on | Refinement |
|---|---|---|
| 2 | 1 | Needs the 1A event fixtures and contracts; portable forensic work can overlap with 1B to 1E. Live sensor integration in 2C needs 1D. Nothing in Phase 2 depends on 1E (DEC-1C-27). |
| 3 | 2 | 3A (API foundation) can start after 0B; 3B (evidence API) needs the 2A contracts. 3C (platform administration foundation, API only) follows 3B and is inside the Phase 3 gate. |
| 4 | 3 | 4D needs 1D (transport and health) for sensor mapping. |
| 5 | 3, 4A | Policy and connectors need identity and the BackendAdapter contract. 5A's approval service uses the platform roles and approval engine from 3C, which the Phase 3 gate already includes. |
| 6 | 4B, 5A | The harness needs real process execution and the policy and approval service. 6E needs 4B. |
| 7 | 6 | Specialized agents build on the working single agent. |
| 8 | 2, 5 | Investigation needs the forensic foundation and the evidence connector. |
| 9 | 3, 5, 2B | Deployment needs identity, connectors and the evidence vault. |
| 10 | 3, 5 | Automations need identity, policy and connectors. |
| 11 | 3, 6, 0A tokens | Shared contracts, a working agent and the design tokens. |
| 12 | 11 | The IDE reuses the extension and shared UI. |
| 13 | All prior phases | Hardening covers the whole platform. |
| 14 | 3, 9, 11, 12, 13 | 14A can start after 11A. |
| 9C (extension) | Phase 4 gate, 3C, 6B, 9A, 9B; 1D, 2B, 2C for sensor and evidence; 6C, 6E for workspaces and previews; 10A for dashboards | Slice 9C-1 needs no cloud. 9C does not block the Phase 9 gate, Phase 10 or any later backbone phase; it emits metrics that 10A accepts, so there is no cycle. A simulator cannot verify tenant isolation. Managed execution joins the Phase 13 pilot only if the 9C gate is verified. |
| 11C | 11A, 3C | The console shows only what the 3C API and the existing operator interfaces provide. Phase 13 hardens and verifies the administration plane; it does not build it. |
| DF-1 (optional milestone) | Phase 6 gate | Controlled internal use in an ordinary tenant with no bypass; optional and blocks no phase, pilot or release (DEC-1D-03); credentials and budget are owner decisions (OD-31). |

## 3. Phases, prompts and status

The status of each subphase, separating local, published, merged and accepted work, is in the [status matrix of current.md](docs/planning/current.md#status-matrix-2026-12-24). This table summarizes it.

| Phase | Title | Phase prompt | Status |
|---|---|---|---|
| 0A | Public website first | [prompts/00a-public-website-first.md](prompts/00a-public-website-first.md) | **Implemented** |
| 0B | Engineering foundation | [prompts/00-engineering-foundation.md](prompts/00-engineering-foundation.md) | **Implemented** |
| 1 | ForgeSensor | [prompts/01-forgesensor.md](prompts/01-forgesensor.md) | 1A, 1B, 1C and 1D merged. Baseline gate **Verified** within the demonstrated ARM64 laboratory scope (2026-12-21), with items 8 and 10 Blocked. 1D-P In progress (slice 1D-P.0, draft PR #35). 1E Planned; the 1E-2 design is accepted and not yet published |
| 2 | ForgeForensics foundation | [prompts/02-forgeforensics.md](prompts/02-forgeforensics.md) | In progress: 2A and 2B **Implemented**, [accepted for development only](docs/planning/current.md#accepted-for-development-only); 2C In progress: the offline verifier (PR #90), the graph and the timeline (PR #109) merged, the phase not complete, nothing of it accepted |
| 3 | Identity and control plane | [prompts/03-identity-control-plane.md](prompts/03-identity-control-plane.md) | In progress: 3A, 3B and 3C **Implemented** (merged; accepted for development only: 3C on 2026-12-25, 3A and 3B on 2026-12-28); previews of 3D and 3E merged; exit gate: every tested item passed on `b5db479d` on 29 December 2026, for development only ([report](docs/planning/handoffs/2026-12-29-phase-3-gate.md)). The gate is closed since 29 December 2026, for development with made-up data only: the owner accepted the report. 4B may begin. A vault that stays connected exists only on a developer's computer, with made-up data |
| 4 | ForgeRuntime | [prompts/04-forgeruntime.md](prompts/04-forgeruntime.md) | In progress: 4A **Implemented** under the entry exception of its section 2.1, [accepted for development only](docs/planning/current.md#accepted-for-development-only); 4B In progress; 4C and 4D Planned |
| 5 | ForgeMCP and Git | [prompts/05-forgemcp-git-infrastructure.md](prompts/05-forgemcp-git-infrastructure.md) | In progress: 5A.1 and the first three of five parts of 5A.2: a library, contracts, a process that nothing asks yet, and requests with votes; the rest is Planned |
| 6 | ForgeCore and initial AI coding agent | [prompts/06-forgecore-ai-agents.md](prompts/06-forgecore-ai-agents.md) | Planned |
| 7 | Full lifecycle and specialized agents | [prompts/07-software-engineering-lifecycle.md](prompts/07-software-engineering-lifecycle.md) | Planned |
| 8 | ForgeShield and investigation | [prompts/08-forgeshield-investigation.md](prompts/08-forgeshield-investigation.md) | Planned |
| 9 | ForgeDeploy and AWS | [prompts/09-forgedeploy-cloud-infrastructure.md](prompts/09-forgedeploy-cloud-infrastructure.md) | Planned |
| 10 | ForgeObserve and automations | [prompts/10-forgeobserve-automations.md](prompts/10-forgeobserve-automations.md) | Planned |
| 11 | Forge Web and VS Code extension | [prompts/11-web-vscode-extension.md](prompts/11-web-vscode-extension.md) | Planned |
| 12 | Forge IDE | [prompts/12-forgeide.md](prompts/12-forgeide.md) | Planned |
| 13 | Enterprise hardening and private release | [prompts/13-enterprise-hardening-release.md](prompts/13-enterprise-hardening-release.md) | Planned |
| 14 | Commercial SaaS and launch readiness | [prompts/14-commercial-saas-launch.md](prompts/14-commercial-saas-launch.md) | Planned |

## 4. Exit gates

These are the phase exit gates from CLAUDE.md section 11, restated in substance. The phase overview prompt owns its phase gate; subphase prompts own slice-level acceptance criteria.

| Phase | Build and deliver | Exit gate |
|---|---|---|
| 0A Public website (first) | The original commercial site, responsive product concept demos, navigation and design tokens. | Actual build, browser and visual evidence, accessibility checks, honest availability labels, local preview and **owner design review before 0B**. |
| 0B Engineering foundation | Inspect environment; private repository setup if authorized; initial charter and SRS, ADRs, threat model, dependency policy, supported platforms, CMake presets, vcpkg, CI, event schema and mock fixture; root docs, ignore and config files, test runner. | Clean reproducible native build and tests, CI configuration validated, no secrets, explicit local and isolated-Linux setup and support matrix, safe verification script tested; live capability status recorded as unverified if no authorized lab run; Phase 1 plan approved. |
| 1 ForgeSensor | Native event abstractions; mock, then Linux exec/exit, then file and network metadata; workload mapping, sequence and drop metrics, secure transport and spool. C++ and eBPF first. | Authorized isolated Linux integration (never on the existing Coolify production host) observes a known synthetic workload; unsupported hooks reported; sanitizer and fuzz tests, loss and restart tests, recorded benchmarks. |
| 2 ForgeForensics foundation | Canonical envelope, signed evidence batches, integrity verification, append-only ingestion, dev vault, case and custody, graph and timeline, verification CLI. Sensor connected end to end. | Portable engine tested locally; isolated Linux sensor integration demonstrates ingest, preserve, verify and reconstruct; controlled alteration and gaps detected; wrong-tenant and invalid signatures rejected; offline verifier works. |
| 3 Identity and control plane | Minimal TypeScript API, PostgreSQL migrations, users, organization and project membership, OIDC, service identities, authorization, typed errors, correlation IDs, contracts, outbox. Evidence API and scoped case access. | Cross-tenant isolation and permission matrix tested; refresh, session and identity flows; versioned contracts; secure logs. |
| 4 ForgeRuntime | Local and remote contract, isolated Docker or VM workspace, backend enrollment, capability and health, workspace and run state, cancellation, ForgeTerminal (real processes and PTYs), secure file and process execution, sensor mapping. | Reproducible isolated run (Linux-only isolation tests in the dedicated lab, never the Coolify production host); credential and egress boundaries, cancellation and cleanup, backend switch and coverage tests. |
| 5 ForgeMCP and Git | Policy and approval service, filesystem and Git MCP, GitHub App, build and test connector, read-only database and evidence interfaces. | Mocked and sandbox integration of branch, PR and checks; denied tool calls, replay, schema change, path escape and webhook tests; no merge bypass. Verify repository and issue creation, all 5D providers, scoped Plugins, reviewed sends and persistent reminders. |
| 6 ForgeCore and initial AI coding agent | Anthropic and Google provider adapters, streaming and cost limits, ForgeHarness execution loop, ForgeMemory, ForgeIndex, ForgeTest, context retrieval, checkpoints, approvals, diff, test and review workflow; ForgeBrowser headless slice and CLI alpha. | A scoped issue, approved patch, tests and PR on an authorized synthetic repository; evidence joins model, tool, runtime and Git; real fail-fix-retest, app start and browser test; mocked provider failure and explicit budget and cancel tests. |
| 7 Full lifecycle and specialized agents | Product, architect, UI/UX, QA, reviewer and security agents; ForgeArtifacts versioning and previews; responsive Playwright validation; SRS to system design to wireframes to infrastructure to plan to build gates; safe generated app preview. | Idea to working test application (frontend and backend) with approved design before writes, requirement coverage, secure preview and invalidated stale approvals; a review agent cannot self-authorize. |
| 8 ForgeShield and investigation | Security scanners, rule findings, incident cases, cross-layer correlation, source, commit and artifact links, forensic agent, signed report and custody UX and API. | Controlled incident reconstructed with supporting evidence, uncertainty and integrity verification; scoped authorization, false-positive and gap handling, and redaction tests. |
| 9 ForgeDeploy and AWS | Build provenance, private registry, Terraform EC2 testbed, authorized staging deployment, CloudTrail validation, protected vault, runtime telemetry; EKS or gVisor only after coverage and isolation testing. | Approved code to signed artifact to staging to runtime evidence chain; independent cloud audit, rollback, cost and teardown checks; no production deployment by default. |
| 10 ForgeObserve and automations | Dashboards, traces and metrics, alerts, durable scheduler and webhook events, issue-to-PR, PR review, repository monitor and incident workflow; reuses the Phase 5D adapters. | Dedupe, replay and authorization; schedules, disable and cancel; idempotency, audit and policy gates under failure; no silent backend or secret transfer. |
| 11 Forge Web and VS Code extension | Shared design system, organization console, project, artifact, diff and approval views, backend selector, automation, deploy and forensic case UI; extension with integrated chat and workspace actions, streamed terminal and browser previews. | CLI, API, web and extension share contracts and permissions; real end-to-end workflow, accessibility and UX tests; no secrets in clients. |
| 12 Forge IDE | Fork of pinned Code - OSS; branding, welcome quick actions, secure webviews, agent and chat, artifact previews, terminal, browser panel, optional capability-gated ForgeComputer, Git, deployment, evidence and incident UI, extension distribution and update pipeline. | Signed installable builds for declared platforms, upstream license and branding compliance, regression and extension tests, update and rollback, secure integration. |
| 13 Enterprise hardening and release | Load, threat model review, penetration test in an authorized lab, dependency review, chaos, backup and restore, tenant isolation, SLOs, retention, quotas, admin controls, runbooks, private distribution and pilot. | Measured acceptance and reliability, all release checks green, unresolved risks documented and accepted, owner approval; staged release with rollback. |
| 14 Commercial SaaS and public launch readiness | Integrate and refresh the existing Phase 0A website, docs, trust, status and support, account portal, subscriptions and server-side entitlements, signed download and update distribution, approved launch plan. | Sandbox acquisition to install to billing lifecycle verified; accessibility, security and release tests; documented commercial and legal approvals; no automatic public launch. |

The Phase 14 acceptance gate also requires a sandbox visitor journey from home to plan comparison to registration and test checkout, verified webhook and entitlement activation, an authorized signed test download, install and sign-in, account usage and billing views, downgrade, cancel and reconciliation, entitlement enforcement, and tests for payment failure, duplicate and reordered events, cross-tenant and privilege boundaries, client tampering, update rollback, data export and deletion and support and status behavior. Missing platform signing or payment-provider eligibility is tracked as a blocker, not a passed test.

## 5. Subphases

The constitution and master prompt require Phases 4, 6 and 7 to be split into independently verifiable subphases. The initialization session also split Phases 1, 2, 3, 5, 8, 9, 10, 11, 12 and 14 to keep each session reviewable and within the 8 GiB development host's limits. This is a refinement only: every original obligation and exit gate is kept, and the phase overview prompt still owns the phase gate. Phase 13 stays a single prompt organized into ordered milestones. Browser and terminal UI integration is allocated to Phases 11 and 12; graphical computer interaction (ForgeComputer) is an optional, capability-gated slice in 12B.

| ID | Title | Prompt | Status |
|---|---|---|---|
| 1A | Portable sensor core, interfaces, mock source | [prompts/01a-sensor-portable-core.md](prompts/01a-sensor-portable-core.md) | Verified |
| 1B | Linux eBPF process exec/exit adapter | [prompts/01b-linux-ebpf-process-events.md](prompts/01b-linux-ebpf-process-events.md) | Implemented (owner-accepted 2026-12-08) |
| 1C | Scoped file and network metadata | [prompts/01c-file-network-metadata.md](prompts/01c-file-network-metadata.md) | **Verified** within the lab scope (DEC-1C-30; PR #11 `eb0289d`) |
| 1D | Workload attribution, transport, spool, health | [prompts/01d-transport-spool-health.md](prompts/01d-transport-spool-health.md) | Implemented ([PR #17](https://github.com/officialjwise/AgentForge/pull/17); the owner's engineering acceptance within the documented scopes, 2026-12-20) |
| 1E | Extended file and network telemetry (1E-1 accept, UDP connect, connect result; 1E-2 design of descriptor tracking and resolved file identity; 1E-3 read and write metadata, conditional) | [prompts/01e-extended-file-network-telemetry.md](prompts/01e-extended-file-network-telemetry.md) | Planned (after 1D, DEC-1C-27) |
| 2A | Canonical envelope, hashing, signing, verification | [prompts/02a-evidence-envelope-integrity.md](prompts/02a-evidence-envelope-integrity.md) | Implemented ([PR #21](https://github.com/officialjwise/AgentForge/pull/21); accepted for development only, 2026-12-26) |
| 2B | Append-only ingestion, dev vault, custody | [prompts/02b-ingestion-vault-custody.md](prompts/02b-ingestion-vault-custody.md) | Implemented for development ([PR #34](https://github.com/officialjwise/AgentForge/pull/34), [PR #39](https://github.com/officialjwise/AgentForge/pull/39), [PR #70](https://github.com/officialjwise/AgentForge/pull/70); accepted for development only, 2026-12-25) |
| 2C | Provenance graph, timeline, offline verifier, sensor end to end | [prompts/02c-provenance-timeline-verifier.md](prompts/02c-provenance-timeline-verifier.md) | In progress: the offline verifier merged ([PR #90](https://github.com/officialjwise/AgentForge/pull/90)), the graph and the timeline merged ([PR #109](https://github.com/officialjwise/AgentForge/pull/109)). Not complete, not accepted |
| 3A | TypeScript API foundation, PostgreSQL, contracts, outbox | [prompts/03a-api-foundation-persistence.md](prompts/03a-api-foundation-persistence.md) | Implemented ([PR #18](https://github.com/officialjwise/AgentForge/pull/18), [PR #19](https://github.com/officialjwise/AgentForge/pull/19); accepted for development only, 2026-12-28) |
| 3B | OIDC identity, tenancy, authorization, evidence API | [prompts/03b-identity-authorization-evidence-api.md](prompts/03b-identity-authorization-evidence-api.md) | Implemented ([PR #30](https://github.com/officialjwise/AgentForge/pull/30); accepted for development only, 2026-12-28). Only a developer's computer can have a connected evidence vault, with made-up records; the real one was read only in a test |
| 3C | Platform administration foundation (API only) | [prompts/03c-platform-administration-foundation.md](prompts/03c-platform-administration-foundation.md) | Implemented ([PR #45](https://github.com/officialjwise/AgentForge/pull/45), corrections [PR #48](https://github.com/officialjwise/AgentForge/pull/48); accepted for development only, 2026-12-25) |
| 4A | BackendAdapter contract, workspace and run lifecycle | [prompts/04a-backend-contract-workspace-lifecycle.md](prompts/04a-backend-contract-workspace-lifecycle.md) | Implemented ([PR #57](https://github.com/officialjwise/AgentForge/pull/57), [PR #81](https://github.com/officialjwise/AgentForge/pull/81); accepted for development only, 2026-12-26). Nothing isolates a run yet |
| 4B | ForgeTerminal: real processes, PTYs, streaming | [prompts/04b-forgeterminal-execution.md](prompts/04b-forgeterminal-execution.md) | In progress: commands without a terminal ([ADR-0054](docs/adr/ADR-0054-supervised-execution.md)). Nothing isolates a run yet |
| 4C | Docker isolation, egress, credentials, quotas | [prompts/04c-container-isolation-egress.md](prompts/04c-container-isolation-egress.md) | Planned |
| 4D | Remote backends, enrollment, switching, sensor mapping | [prompts/04d-remote-backends-switching-sensor-mapping.md](prompts/04d-remote-backends-switching-sensor-mapping.md) | Planned |
| 5A | Policy and approval service, MCP gateway | [prompts/05a-policy-approval-mcp-gateway.md](prompts/05a-policy-approval-mcp-gateway.md) | In progress (5A.1, [PR #64](https://github.com/officialjwise/AgentForge/pull/64), and the first three of five parts of 5A.2; the rest is Planned) |
| 5B | Git/GitHub MCP and GitHub App | [prompts/05b-git-github-app.md](prompts/05b-git-github-app.md) | Planned |
| 5C | Build/test, read-only DB and evidence connectors | [prompts/05c-build-database-evidence-connectors.md](prompts/05c-build-database-evidence-connectors.md) | Planned |
| 5D | Plugins, projects, reminders and reviewed actions | [prompts/05d-connectors-and-plugins.md](prompts/05d-connectors-and-plugins.md) | Planned |
| 6A | Model gateway: Anthropic and Gemini adapters | [prompts/06a-model-gateway.md](prompts/06a-model-gateway.md) | Planned |
| 6B | ForgeHarness loop and durable state machine | [prompts/06b-forgeharness-state-machine.md](prompts/06b-forgeharness-state-machine.md) | Planned |
| 6C | ForgeMemory and ForgeIndex | [prompts/06c-forgememory-forgeindex.md](prompts/06c-forgememory-forgeindex.md) | Planned |
| 6D | ForgeTest | [prompts/06d-forgetest-runner.md](prompts/06d-forgetest-runner.md) | Planned |
| 6E | ForgeBrowser headless slice and web tools | [prompts/06e-forgebrowser-web-tools.md](prompts/06e-forgebrowser-web-tools.md) | Planned |
| 6F | CLI alpha and end-to-end issue to PR | [prompts/06f-cli-alpha-end-to-end.md](prompts/06f-cli-alpha-end-to-end.md) | Planned |
| DF-1 | Optional milestone: controlled internal dogfooding, after the Phase 6 gate (DEC-1D-03) | [prompts/06-forgecore-ai-agents.md](prompts/06-forgecore-ai-agents.md) | Planned (OD-31) |
| 7A | ForgeArtifacts: versioned artifacts and approvals | [prompts/07a-forgeartifacts.md](prompts/07a-forgeartifacts.md) | Planned |
| 7B | Specialized agents with separate permissions | [prompts/07b-specialized-agents.md](prompts/07b-specialized-agents.md) | Planned |
| 7C | Safe previews, wireframes, responsive validation | [prompts/07c-design-preview-validation.md](prompts/07c-design-preview-validation.md) | Planned |
| 7D | Idea to working application, end to end | [prompts/07d-idea-to-application-e2e.md](prompts/07d-idea-to-application-e2e.md) | Planned |
| 8A | Scanning adapters, findings, detection rules | [prompts/08a-security-scanning-findings.md](prompts/08a-security-scanning-findings.md) | Planned |
| 8B | Cases, forensic agent, signed reports | [prompts/08b-cases-forensic-agent-reports.md](prompts/08b-cases-forensic-agent-reports.md) | Planned |
| 9A | Build provenance, signing, private registry | [prompts/09a-build-provenance-registry.md](prompts/09a-build-provenance-registry.md) | Planned |
| 9B | AWS testbed, staging, CloudTrail, evidence vault | [prompts/09b-aws-testbed-staging-evidence.md](prompts/09b-aws-testbed-staging-evidence.md) | Planned |
| 9C | Managed cloud execution (separately gated extension; slices 9C-1 to 9C-5, optional 9C-E) | [prompts/09c-managed-cloud-execution-fleet.md](prompts/09c-managed-cloud-execution-fleet.md) | Planned; cloud slices Blocked on owner approval (OD-22) |
| 10A | OpenTelemetry, metrics, alerting, dashboards | [prompts/10a-observability.md](prompts/10a-observability.md) | Planned |
| 10B | Scheduler, webhooks, templates, integrations | [prompts/10b-automations-integrations.md](prompts/10b-automations-integrations.md) | Planned |
| 11A | Shared design system and Forge Web console | [prompts/11a-design-system-forge-web.md](prompts/11a-design-system-forge-web.md) | Planned |
| 11B | VS Code extension | [prompts/11b-vscode-extension.md](prompts/11b-vscode-extension.md) | Planned |
| 11C | Platform Administration Console (`apps/admin`) | [prompts/11c-platform-administration-console.md](prompts/11c-platform-administration-console.md) | Planned |
| 12A | Pinned Code - OSS, branding, licensing, registry | [prompts/12a-code-oss-fork-branding.md](prompts/12a-code-oss-fork-branding.md) | Planned |
| 12B | Welcome actions, agent, terminal, browser panel, optional ForgeComputer | [prompts/12b-integrated-agent-surfaces.md](prompts/12b-integrated-agent-surfaces.md) | Planned |
| 12C | Signed installers, update and rollback pipeline | [prompts/12c-signed-builds-updates.md](prompts/12c-signed-builds-updates.md) | Planned |
| 14A | Integrate and refresh the existing 0A website | [prompts/14a-public-website-design.md](prompts/14a-public-website-design.md) | Planned |
| 14B | Public docs, trust, status, support | [prompts/14b-public-docs-trust-support.md](prompts/14b-public-docs-trust-support.md) | Planned |
| 14C | Commerce, customer portal, entitlements | [prompts/14c-commerce-account-entitlements.md](prompts/14c-commerce-account-entitlements.md) | Planned |
| 14D | Signed downloads, release channels, updates | [prompts/14d-download-release-distribution.md](prompts/14d-download-release-distribution.md) | Planned |
| 14E | End-to-end commercial launch readiness | [prompts/14e-commercial-launch-readiness.md](prompts/14e-commercial-launch-readiness.md) | Planned |

Subphases within a phase run in the order listed unless the phase overview prompt states otherwise. 9C is an extension with its own gate and DF-1 is an optional milestone (DEC-1D-03); neither is part of a backbone phase gate ([prompts/PHASE-INDEX.md](prompts/PHASE-INDEX.md) section 6.1).

## 6. Environment needs by phase

Plan compatible browser and CLI checks on the physical Windows laptop before Phase 4. Record Windows results separately from Linux sensor and isolation tests. Access to the Windows machine is authorized by DEC-1D-215 (2026-12-23), which supersedes DEC-1D-29's restriction; this sentence still plans the checks only (DEC-1D-196). For 4D plan a disposable Google Cloud Linux VM for remote execution, reconnect and source attribution. Require separate authorization, cost limits and teardown verification before provisioning. Existing gates remain in force.

| Phase or subphase | Local macOS | Linux compile-only CI | Authorized local Linux lab (`ssh agentforge-lab`) | AWS (approval required) |
|---|---|---|---|---|
| 0A | Yes | Not needed | Not needed | No |
| 0B | Yes | Yes | Read-only verification script run and lab-only BTF generation, when authorized | No |
| 1A | Yes | Yes | Not needed | No |
| 1B, 1C | Authoring and portable tests | Yes | Required for live attach, event and detach | No |
| 1D | Yes | Yes | Required for live transport and restart tests | No |
| 1E | Authoring, portable tests and the 1E-2 design | Yes | Required for live attach, event and detach (1E-1; 1E-3 if its conditions are lifted) | No |
| 2A, 2B | Yes | Yes | Not needed | No |
| 2C | Yes | Yes | Required for live sensor to evidence integration | No |
| 3 (including 3C) | Yes | Not needed | Not needed | No |
| 4A, 4B | Yes | Yes | Linux-specific behavior only | No |
| 4C, 4D | Orchestration | Yes | Required for Linux isolation, cgroup attribution and sensor mapping | No |
| 5 to 8 | Yes | As needed | Synthetic incident simulation in 8 | No. 5D's live provider tests each need a separately authorized test account or sandbox |
| 9 | Yes | Yes | Not needed | Required, with explicit budget and deployment approval |
| 9C | Yes (9C-1: catalogue, admission, scheduler, simulator) | Yes | Not sufficient for the isolation gate (no nested virtualization; a simulator cannot verify tenant isolation) | Required from 9C-2; each environment needs its own owner approval naming account, region, scope, duration, spending limit and teardown |
| 10 to 12 | Yes | As needed | Not needed | Optional, with approval |
| 13 | Yes | Yes | Authorized security lab assessment | With approval |
| 14 | Yes | As needed | Not needed | Sandbox only, with approval |

## 7. Related documents

- [prompts/PHASE-INDEX.md](prompts/PHASE-INDEX.md): every prompt, its prerequisites and acceptance gate
- [prompts/SESSION-PROTOCOL.md](prompts/SESSION-PROTOCOL.md): how each session starts, delivers and hands off
- [docs/planning/roadmap.md](docs/planning/roadmap.md): detailed planning roadmap
- [docs/planning/current.md](docs/planning/current.md) and [docs/planning/implementation-status.md](docs/planning/implementation-status.md): current state
- [ADR-0002 website-first sequencing](docs/adr/ADR-0002-website-first-sequencing.md): why 0A precedes 0B
- [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/architecture/module-map.md](docs/architecture/module-map.md): what each phase builds
- [docs/security/platform-administration.md](docs/security/platform-administration.md) and [docs/architecture/managed-execution.md](docs/architecture/managed-execution.md): what 3C, 11C and 9C build
