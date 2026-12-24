# Module map

**Status:** Living document. First revision 2026-12-06 (Phase 0A). Amended 2026-12-08: rows for platform administration (3C, 11C) and managed cloud execution (9C) added as **Planned** by the planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36); no code exists for them. Amended 2026-12-22: statuses brought up to date with the merges through PR #28 and the published owner decisions; merged is not accepted, and only the owner accepts a phase. The same day Phase 3B's rows were brought up to date with its own pull request. Amended 2026-12-24: the rows of Phase 3 name the merges of 3C and the second run of the Phase 3 gate.
**Related:** [ARCHITECTURE.md](../../ARCHITECTURE.md), [overview.md](overview.md), [ROADMAP.md](../../ROADMAP.md), [prompts/PHASE-INDEX.md](../../prompts/PHASE-INDEX.md)

This map lists every module and logical sub-module approved in [CLAUDE.md](../../CLAUDE.md), with its implementation language, planned repository path, delivering phase, current status and the prompt that owns it. On 2026-12-24 these exist on `main`: `apps/website`, `apps/explainer`, `apps/web` (the Phase 3D preview), `apps/admin` (the Phase 3E preview), `packages/ui`, `packages/contracts`, `packages/sdk-typescript`, `packages/sdk-administration`, `packages/email`, `packages/notification-design`, `services/api-gateway`, `infrastructure/docker`, `infrastructure/environment`, `infrastructure/identity`, `native/forge-sensor`, `native/evidence-integrity`, `native/event-processing`, `postman` and `scripts/verify-ebpf-env.sh`. Every other path is a **plan**: it is created only when its phase needs it, never as an empty placeholder. Logical modules are co-located at first; a separate deployable needs an ADR.

Where the constitution does not fix a language or path, the entry says "decided by ADR in <phase>" instead of guessing.

## Status legend

**Planned** (approved, not started), **In progress** (under way, gate not met), **Implemented** (merged, gate evidence incomplete), **Verified** (gate met with recorded evidence), **Blocked** (cannot proceed, blocker recorded).

## 1. ForgeSensor

Native runtime acquisition, workload identity, bounded event buffering, loss and health reporting.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Linux environment preflight | Read-only inventory of OS, kernel, architecture, BTF, compilers, CMake, Ninja, pkg-config, libbpf, libelf, bpftool; lab-only `--generate-vmlinux` | Bash | `scripts/verify-ebpf-env.sh` | 0B (extended in 1) | Verified (Phase 0B, [PR #3](https://github.com/officialjwise/AgentForge/pull/3) `7afebdb`; DEC-1B-05) | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| Event schema and synthetic fixtures | Versioned sensor contracts (process event 1.1, health 1.0), synthetic fixtures, golden streams | JSON Schema, TypeScript, C++ | `packages/contracts/schemas/sensor`, `packages/contracts/fixtures/sensor` | 0B (process event 1.0), 1A (1.1, health 1.0) | Verified for 0B and 1A ([PR #3](https://github.com/officialjwise/AgentForge/pull/3), [PR #5](https://github.com/officialjwise/AgentForge/pull/5); DEC-1B-05); later versions as their phases merge | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md), [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| Portable core | `EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter` interfaces; wire layout and parser; normalizer; sequencer and tracker; bounded queue; two-thread pipeline; health snapshot; strict configuration | C++20 (wire layout also C) | `native/forge-sensor/include`, `src`, `tests` | 1A | Verified (Phase 1A, [PR #5](https://github.com/officialjwise/AgentForge/pull/5) `844ccf4`; DEC-1B-05) | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| Mock source and test tooling | `MockEventSource` with deterministic fault plan, wire encoder (library `agentforge::sensor_mock`, never linked by production targets); libFuzzer harnesses and generated corpus; Google Benchmark microbenchmarks | C++20 | `native/forge-sensor/mock`, `fuzz`, `bench` | 1A | Verified (Phase 1A, [PR #5](https://github.com/officialjwise/AgentForge/pull/5) `844ccf4`; DEC-1B-05) | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| Linux process adapter | eBPF exec and exit hooks, libbpf loader, ring buffer, PID and start time, parent, boot ID, UID, cgroup identity | Restricted C (eBPF), C++20 with libbpf | `native/forge-sensor/ebpf`, Linux-only targets | 1B | Verified (Phase 1B, [PR #9](https://github.com/officialjwise/AgentForge/pull/9) `b12f764`; lab-verified on `aarch64` only; DEC-1C-01) | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| File and network metadata | File open, unlink and rename metadata and outbound TCP connect, established and close metadata for allowlisted cgroups only; path redaction policy; coverage report. No content, payload, inbound connections or UDP ([deferred capabilities](../planning/deferred-capabilities.md)) | Restricted C (eBPF), C++20 | `native/forge-sensor/ebpf` (`af_file.bpf.c`, `af_net.bpf.c`), `src` (`file_net_normalizer.cpp`, `redaction.cpp`, `address_scope.cpp`, `coverage_report.cpp`), `linux` | 1C | Verified within the lab scope (Phase 1C, DEC-1C-30; PR #11 `eb0289d`) | [01c-file-network-metadata.md](../../prompts/01c-file-network-metadata.md) |
| Attribution, transport, spool, health | Workload mapping, sequence and drop metrics, encrypted spool, reconnect and backoff, acknowledgments, mTLS, heartbeats | C++20 | `native/forge-sensor/src` | 1D | Implemented (Phase 1D, [PR #17](https://github.com/officialjwise/AgentForge/pull/17) `ca951cc`; not formally accepted) | [01d-transport-spool-health.md](../../prompts/01d-transport-spool-health.md) |
| Extended file and network telemetry | 1E-1: inbound TCP accept, UDP connect and connect result metadata for allowlisted cgroups. 1E-2: architecture and ADRs for descriptor tracking and resolved file identity (no code). 1E-3 (conditional): file read and write operation metadata, never content ([deferred capabilities](../planning/deferred-capabilities.md) section 8) | Restricted C (eBPF), C++20 | `native/forge-sensor/ebpf`, `src`, `linux` | 1E | Planned (after 1D; DEC-1C-27) | [01e-extended-file-network-telemetry.md](../../prompts/01e-extended-file-network-telemetry.md) |
| Phase gate | Sensor phase overview and exit gate | | | 1 | Verified within the demonstrated ARM64 laboratory scope (2026-12-21; items 8 and 10 Blocked with owner reviews on 2027-01-08; recorded in coordination records not yet published) | [01-forgesensor.md](../../prompts/01-forgesensor.md) |

## 2. ForgeForensics

Evidence normalization, integrity, preservation, custody, correlation, timeline, investigation and verification.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Evidence integrity | Canonical envelope, deterministic serialization, domain-separated SHA-256, signed batches, per-source hash chains, verification | C++20 with OpenSSL | `native/evidence-integrity` | 2A | Implemented (Phase 2A, [PR #21](https://github.com/officialjwise/AgentForge/pull/21) `cdbef49`; not formally accepted) | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| Event processing | Normalization of incoming events, deduplication, late-event handling | C++20 | `native/event-processing` | 2B | In progress: holds the transport codec shared with ForgeSensor; the responsibilities listed here do not exist yet | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| Ingestion, dev vault, custody | Append-only ingestion, protected local dev vault, chain-of-custody records | C++20 core | `native/forge-forensics` | 2B | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| Provenance and timeline | PROV-inspired graph, relationship confidence labels, deterministic timeline, offline verification CLI, sensor end to end | C++20 | `native/provenance-engine`, `native/forge-forensics` | 2C | Planned | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) |
| Evidence API | Scoped case access for customers: cases, their members and scope, reads of evidence with a record of each attempt, verification and export requests. The authenticated ingestion endpoint belongs to 2B | TypeScript | A module of `services/api-gateway` (`src/modules/evidence`), not a service of its own ([ADR-0045](../adr/ADR-0045-cases-and-access-to-evidence.md)) | 3B (contracts from 2A), then 2B and 2C behind it | In progress: the API side is implemented (Phase 3B; not formally accepted). No vault is connected yet, so every read of evidence answers that the store is unavailable | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| Cases, forensic agent, reports | Case management, investigation assistance with evidence IDs and confidence, signed report export | TypeScript API, Python investigation assistance | `services/investigation`, `agents/forensic-investigator` | 8B | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |
| Production evidence vault | S3 versioning and Object Lock in a separate evidence account with its own KMS keys | Terraform | `infrastructure/terraform` | 9B | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| Phase gate | Forensics phase overview and exit gate | | | 2 | In progress (2A merged; 2B and 2C not merged) | [02-forgeforensics.md](../../prompts/02-forgeforensics.md) |

## 3. ForgeIdentity and control plane

Users, tenants, organizations, membership, service identities, MFA, SSO and scoped authorization; the API foundation every client uses.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| API foundation | Versioned REST API, typed errors, correlation IDs, health and readiness, PostgreSQL migrations, transactional outbox, generated contracts | TypeScript (NestJS with Fastify), SQL | `services/api-gateway`, `packages/contracts` | 3A | Implemented (Phase 3A, [PR #18](https://github.com/officialjwise/AgentForge/pull/18) `6760995` and [PR #19](https://github.com/officialjwise/AgentForge/pull/19) `06e379d`; not formally accepted) | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| Identity and authorization | OIDC, sessions and refresh, organizations, projects, roles, service identities, permission matrix, settings, audit trail, the entitlement seam | Keycloak 26.8 for local development, TypeScript authorization; the production provider is open (OD-10) | Modules of `services/api-gateway` (`src/identity`, `src/authz`, `src/modules`) and `infrastructure/identity` for the provider's realms and pages ([ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md), [ADR-0042](../adr/ADR-0042-organizations-roles-and-permission-matrix.md)) | 3B | Implemented (Phase 3B; not formally accepted). Google and GitHub are tested with simulated providers. The test with real accounts is in verification: [some steps passed, others not run](../evidence/phase-3b/README.md#trying-google-and-github-for-real) | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| Platform administration foundation | Platform scope in the grant model, staff realm and nine platform roles, privileged administration entry point, approval engine and action classes (A to D), bootstrap and recovery, delegated support access, break-glass, versioned configuration with activation and rollback, administrative audit; API only | TypeScript (NestJS with Fastify), SQL | The control-plane codebase with a second, independently deployed entry point ([ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md)): `services/api-gateway/src/admin` | 3C | Implemented ([PR #45](https://github.com/officialjwise/AgentForge/pull/45) `8bb78c7`, corrections [PR #48](https://github.com/officialjwise/AgentForge/pull/48) `67097ab`; not formally accepted) | [03c-platform-administration-foundation.md](../../prompts/03c-platform-administration-foundation.md) |
| Phase gate | Identity and control plane overview and exit gate | | | 3 | In progress (3A, 3B and 3C merged, not formally accepted; exit gate run again on `67097ab`: items 1 to 5 and 7 Passed, 6 and 8 Blocked (evidence part, until 2B), 9 partly done; not passed as a whole) | [03-identity-control-plane.md](../../prompts/03-identity-control-plane.md) |

## 4. ForgeRuntime and execution workers

Workspace provisioning, quotas, backend registration and switching, run lifecycle and execution isolation.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| BackendAdapter and lifecycle | `BackendAdapter` contract, capabilities, health, workspace and run state, cancellation | Go | `services/sandbox-manager`, `packages/contracts` | 4A | Planned | [04a-backend-contract-workspace-lifecycle.md](../../prompts/04a-backend-contract-workspace-lifecycle.md) |
| ForgeTerminal | Argv execution, explicit shell mode, PTYs, process groups, bounded output, timeouts, cleanup, authenticated streaming (xterm.js client later) | Go | Within the ForgeRuntime worker (`services/sandbox-manager`); final location decided by ADR in 4B | 4B | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |
| Container isolation | Docker per run, non-root, read-only root where compatible, egress policy, secret broker, quotas | Go, Docker | `services/sandbox-manager` | 4C | Planned | [04c-container-isolation-egress.md](../../prompts/04c-container-isolation-egress.md) |
| Remote backends and switching | Enrollment with mutual authentication, remote VM or server backends, backend switching without silent migration, sensor mapping | Go | `services/sandbox-manager` | 4D | Planned | [04d-remote-backends-switching-sensor-mapping.md](../../prompts/04d-remote-backends-switching-sensor-mapping.md) |
| Managed execution control | Compute profile catalogue, concurrency-safe admission and reservations, spending and quota enforcement, queue, scheduler with leases and fencing, placement, simulator (no cloud) | Decided in 9C-1 ([ADR-0020](../adr/ADR-0020-compute-profiles-admission-and-execution-authority.md)); control-plane module first | Control-plane module and `services/sandbox-manager`; exact path set in 9C-1 | 9C-1 | Planned | [09c-managed-cloud-execution-fleet.md](../../prompts/09c-managed-cloud-execution-fleet.md) |
| Managed worker fleet | One ephemeral provider VM per active run ([ADR-0019](../adr/ADR-0019-managed-execution-isolation-and-tenancy.md)), verified worker enrollment, run-scoped credentials, workspaces and checkpoints, authenticated previews, sensor placement and six-dimension coverage reporting ([ADR-0021](../adr/ADR-0021-sensor-placement-and-coverage-reporting.md)), autoscaling, cost ledger ([ADR-0022](../adr/ADR-0022-provider-cost-attribution.md)), abuse controls | Go, Terraform | `services/sandbox-manager`, `infrastructure/terraform` | 9C-2 to 9C-5 (each cloud slice needs owner approval, OD-22) | Planned | [09c-managed-cloud-execution-fleet.md](../../prompts/09c-managed-cloud-execution-fleet.md) |
| ForgeBrowser | Ephemeral isolated browser contexts (Chromium first), navigation, DOM and accessibility inspection, screenshots, console and network diagnostics | TypeScript, Playwright | Execution-plane worker; path decided by ADR in 6E | 6E (UI integration in 11 and 12) | Planned | [06e-forgebrowser-web-tools.md](../../prompts/06e-forgebrowser-web-tools.md) |
| ForgeComputer (optional) | Isolated graphical desktop and browser interaction, remote display, capability reporting; never the user's macOS desktop | Decided by ADR in 12B | Decided by ADR in 12B | 12B | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |
| Phase gate | Runtime overview and exit gate | | | 4 | Planned | [04-forgeruntime.md](../../prompts/04-forgeruntime.md) |

## 5. ForgeMCP, policy and Git

MCP client and server registry, permissions, tool discovery, schema validation, approvals and connector lifecycle; the deterministic policy and approval service.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Policy and approval service | Deterministic decisions, approvals bound to action, arguments, tenant, resource, environment, expiry and nonce | Decided by ADR in 5A (control-plane module first) | Decided by ADR in 5A | 5A | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| MCP gateway | Registry, discovery, schema and version pinning, scoped credentials, timeouts, cancellation | TypeScript (official MCP SDK), selected Go services | `services/mcp-gateway` | 5A | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| Filesystem and workspace MCP server | Scoped roots, symlink resolution, traversal protection | TypeScript | `mcp-servers/filesystem` | 5 (slice assigned in the phase overview) | Planned | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) |
| Git and GitHub MCP server, GitHub App | Isolated worktrees, branches, commits, PRs, checks, merge bound to head SHA | TypeScript | `mcp-servers/github` | 5B | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |
| Build and test MCP server | Policy-gated builds and tests with real results | TypeScript | `mcp-servers/build` | 5C | Planned | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) |
| PostgreSQL MCP server | Read-only queries by default | TypeScript | `mcp-servers/postgres` | 5C | Planned | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) |
| Evidence and forensics MCP server | Read-only scoped queries and redacted exports; no mutation or deletion | TypeScript | `mcp-servers/forensics` | 5C | Planned | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) |
| AWS MCP server | Read-only inventory and health first; Phase 9 extends it under deployment policy | TypeScript or Go (decided by ADR) | `mcp-servers/aws` | 5D (read-only); 9 (extensions) | Planned | [05d-connectors-and-plugins.md](../../prompts/05d-connectors-and-plugins.md), [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| Kubernetes MCP server | Read-only inventory and health in 5D; anything further only after dedicated tests and policies, when Kubernetes is used | TypeScript or Go (decided by ADR) | `mcp-servers/kubernetes` | 5D (read-only); 9 or later | Planned | [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| Connector catalogue and Plugins | Versioned catalogue of every 5D provider and local tool; personal and organization installations, multiple accounts, grants and revocation; projects, tasks and persistent reminders; reviewed drafts and sends bound to single-use approvals; operation IDs, redacted receipts and reconciliation of uncertain writes | TypeScript (gateway and typed adapters), supported MCP servers where they exist (decided per provider) | `services/mcp-gateway`, `mcp-servers/*` | 5D | Planned | [05d-connectors-and-plugins.md](../../prompts/05d-connectors-and-plugins.md) |
| Phase gate | MCP and Git overview and exit gate | | | 5 | Planned | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) |

## 6. ForgeCore and agents

Own agent runtime, workflow state, context and plans, specialized agents and model adapters.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Model gateway | Provider-neutral streaming, tool calls, structured output, usage, errors, cancellation; Anthropic and Gemini adapters; budgets; provider mock | Python, official provider SDKs | `services/model-gateway` | 6A | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |
| ForgeHarness | Agent loop, tool registry and dispatch, typed state machine, retries, cancellation, budgets, approval suspension, checkpoints, recovery | Python (Temporal only when needed) | `services/agent-orchestrator` | 6B | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| ForgeMemory | Durable session state, engineering notes, plans, checkpoints, bounded summaries, tenant-scoped retrieval | Python, PostgreSQL (pgvector only when justified) | Co-located with `services/agent-orchestrator` initially | 6C | Planned | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) |
| ForgeIndex | Repository search and symbol index with ripgrep, Tree-sitter and LSP adapters; incremental, revision-aware, excludes secrets | Decided by ADR in 6C | Decided by ADR in 6C | 6C | Planned | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) |
| ForgeTest | Framework-aware test discovery, execution and result parsing (TypeScript and JavaScript, Python, C++, Go, extensible) | Language-specific adapters; host language decided by ADR in 6D | Decided by ADR in 6D | 6D | Planned | [06d-forgetest-runner.md](../../prompts/06d-forgetest-runner.md) |
| ForgeArtifacts | Versioned SRS, design, wireframe, preview, test and trace artifacts; content hashes; approvals bound to revisions; safe rendering | Decided by ADR in 7A | Control-plane module; path decided by ADR in 7A | 7A | Planned | [07a-forgeartifacts.md](../../prompts/07a-forgeartifacts.md) |
| Specialized agents | Product analyst, architect, UI/UX, software engineer, QA, code reviewer, security, DevOps/SRE, forensic investigator, coordinator, each with separate permissions | Python | `agents/product-analyst`, `agents/architect`, `agents/ui-ux`, `agents/software-engineer`, `agents/testing`, `agents/code-review`, `agents/security`, `agents/devops`, `agents/forensic-investigator` (coordinator location decided in 7B) | 6 (single coding agent), 7B | Planned | [07b-specialized-agents.md](../../prompts/07b-specialized-agents.md) |
| Previews and design validation | Sandboxed previews, wireframes, responsive Playwright validation | TypeScript, Playwright | Decided by ADR in 7C | 7C | Planned | [07c-design-preview-validation.md](../../prompts/07c-design-preview-validation.md) |
| Idea to application | End-to-end lifecycle with gates | Cross-module | `tests/` for acceptance fixtures | 7D | Planned | [07d-idea-to-application-e2e.md](../../prompts/07d-idea-to-application-e2e.md) |
| Phase gates | ForgeCore and lifecycle overviews and exit gates | | | 6, 7 | Planned | [06-forgecore-ai-agents.md](../../prompts/06-forgecore-ai-agents.md), [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |

## 7. ForgeShield

Policy enforcement and security scans, runtime alerts and authorized incident actions.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Scanning adapters and findings | Licensed dependency, secret, static and container scanners through adapters; findings with source, severity, evidence and remediation; detection rules | C++, Go or Python per adapter | Decided by ADR in 8A | 8A | Planned | [08a-security-scanning-findings.md](../../prompts/08a-security-scanning-findings.md) |
| Alerts and authorized actions | Contextual alerts, review queues, case creation; isolate or rotate only with separate scoped approval | Decided by ADR in 8B | Decided by ADR in 8B | 8B | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |
| Phase gate | ForgeShield and investigation overview and exit gate | | | 8 | Planned | [08-forgeshield-investigation.md](../../prompts/08-forgeshield-investigation.md) |

## 8. ForgeDeploy

Build, artifact registry, environment promotions, cloud change plans and rollback.

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Build provenance and registry | Build once, signed digests (Sigstore/Cosign), SBOM, in-toto/SLSA provenance, private registry | Go, GitHub Actions | `services/deployment`, `.github/workflows` | 9A | Planned | [09a-build-provenance-registry.md](../../prompts/09a-build-provenance-registry.md) |
| AWS testbed and staging | Terraform EC2 testbed, staging deployment, CloudTrail digest validation, teardown | Terraform, Go | `infrastructure/terraform`, `infrastructure/docker`, `services/deployment` | 9B | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| Kubernetes delivery | EKS, Helm, Argo CD, gVisor only after coverage and isolation testing | YAML, Helm | `infrastructure/kubernetes`, `infrastructure/helm` | 9 or later | Planned | [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| Phase gate | ForgeDeploy and AWS overview and exit gate | | | 9 | Planned | [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |

## 9. ForgeObserve and automations

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Observability | OpenTelemetry instrumentation, metrics, traces, alerting, dashboards, usage telemetry | OpenTelemetry, Prometheus, Grafana | `infrastructure/monitoring` plus instrumentation in each service | 10A | Planned | [10a-observability.md](../../prompts/10a-observability.md) |
| Automations | Durable scheduler, signed webhooks, versioned templates; GitHub first, then the Phase 5D connectors, which it reuses rather than duplicates | Decided by ADR in 10B | `services/automation` | 10B | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |
| Phase gate | ForgeObserve and automations overview and exit gate | | | 10 | Planned | [10-forgeobserve-automations.md](../../prompts/10-forgeobserve-automations.md) |

## 10. Interfaces and commercial surfaces

| Sub-module | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Public website | Commercial product site, concept previews with honest labels | TypeScript, Next.js App Router, React, Tailwind CSS | `apps/website` | 0A (refreshed in 14A) | **In progress** | [00a-public-website-first.md](../../prompts/00a-public-website-first.md), later [14a-public-website-design.md](../../prompts/14a-public-website-design.md) |
| Design tokens | Framework-neutral CSS custom properties and typed TypeScript export | CSS, TypeScript | `packages/ui` | 0A (extended in 11A) | **In progress** | [00a-public-website-first.md](../../prompts/00a-public-website-first.md), later [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |
| Forge CLI | Interactive and scripted tasks, structured output, exit codes | TypeScript | `apps/cli` | 6F | Planned | [06f-cli-alpha-end-to-end.md](../../prompts/06f-cli-alpha-end-to-end.md) |
| Forge Web | Organization console, projects, artifacts, diffs, approvals, backends, automations, deployments, cases | TypeScript, React, Next.js | `apps/web` | 11A | In progress: a customer workspace preview on fixtures only was merged as Phase 3D ([PR #25](https://github.com/officialjwise/AgentForge/pull/25) `6c66cd3`, follow-up [PR #28](https://github.com/officialjwise/AgentForge/pull/28) `6e08a92`); it uses no live backend, and Phase 11A has not started | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |
| Platform Administration Console | Staff-only console on its own origin and realm: panels over the 3C API and the operator interfaces that exist; shows "not yet available" for the rest; no fabricated operational data | TypeScript, React, Next.js | `apps/admin` | 11C | In progress: a staff console preview against stand-ins, not live administration, was merged as Phase 3E ([PR #26](https://github.com/officialjwise/AgentForge/pull/26) `ca64b67`); Phase 11C has not started | [11c-platform-administration-console.md](../../prompts/11c-platform-administration-console.md) |
| VS Code extension | Chat, plans, diff review, approvals, terminal stream, browser previews | TypeScript, VS Code extension API | `apps/vscode-extension` | 11B | Planned | [11b-vscode-extension.md](../../prompts/11b-vscode-extension.md) |
| Forge IDE fork and branding | Pinned Code - OSS, patch queue, branding, license compliance, extension registry | TypeScript, Electron | `apps/desktop-ide` | 12A | Planned | [12a-code-oss-fork-branding.md](../../prompts/12a-code-oss-fork-branding.md) |
| Forge IDE agent surfaces | Welcome actions, agent and chat, terminal, browser panel, optional ForgeComputer | TypeScript | `apps/desktop-ide` | 12B | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |
| Signed builds and updates | Signed installers, update manifests, rollback | Build tooling | `apps/desktop-ide`, `.github/workflows` | 12C | Planned | [12c-signed-builds-updates.md](../../prompts/12c-signed-builds-updates.md) |
| Public docs, trust, status, support | Approved projection of `docs/public`, status from real monitoring, support entry points | TypeScript, Next.js | `apps/docs-site` | 14B | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |
| Customer portal, billing and entitlements | Account, organization, seats, subscriptions, invoices, usage, server-authoritative entitlements | TypeScript, Next.js; billing as a control-plane module (`services/billing` only if an ADR justifies it) | `apps/customer-portal` | 14C (identity and entitlement seams in 3) | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| Download and release distribution | OS and architecture selection, channels, checksums, SBOM, signed update manifests, revocation | Build and release tooling | Decided by ADR in 14D ([ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md)) | 14D | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| Launch readiness | End-to-end sandbox acquisition to billing journey, approvals | Cross-module | `tests/` | 14E | Planned | [14e-commercial-launch-readiness.md](../../prompts/14e-commercial-launch-readiness.md) |
| Phase gates | Interfaces, IDE and commercial overviews | | | 11, 12, 14 | Planned | [11-web-vscode-extension.md](../../prompts/11-web-vscode-extension.md), [12-forgeide.md](../../prompts/12-forgeide.md), [14-commercial-saas-launch.md](../../prompts/14-commercial-saas-launch.md) |

## 11. Shared packages and cross-cutting work

| Package or area | Responsibility | Language | Planned path | Phase | Status | Owning prompt |
|---|---|---|---|---|---|---|
| Contracts | OpenAPI documents, JSON schemas, generated clients, event schemas | TypeScript, JSON Schema | `packages/contracts` | 0B (event schema), 3A onward | Implemented for the sensor event schema (0B, 1A), the control-plane contract (3A, 3B) and the evidence envelope (2A); extended by each phase | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md), [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| Protobuf definitions | gRPC and Protobuf schemas for native and service boundaries | Protobuf | `packages/protobuf` | When the first gRPC boundary is introduced (decided by ADR) | Planned | Phase that introduces the boundary |
| TypeScript SDK | Typed client for platform APIs | TypeScript | `packages/sdk-typescript` | As contracts stabilize (decided by ADR) | Implemented: the generated control-plane client (Phase 3A, [PR #18](https://github.com/officialjwise/AgentForge/pull/18); extended in 3B) | To be assigned |
| Transactional email | One catalogue of messages with their owner, one design, HTML and text rendering, an SMTP client; the identity provider's mail pages are generated from it | TypeScript | `packages/email` ([ADR-0046](../adr/ADR-0046-transactional-email-and-operational-retention.md)) | 3B; later phases add their messages | Implemented (Phase 3B; not formally accepted): 22 messages are sent, 14 are designs for later phases. Delivery is tested with a local mail catcher only | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| Python SDK | Typed client for platform APIs | Python | `packages/sdk-python` | As contracts stabilize (decided by ADR) | Planned | To be assigned |
| Native build root | CMake, presets, vcpkg manifest | CMake | `CMakeLists.txt`, `CMakePresets.json`, `vcpkg.json` | 0B | Verified (Phase 0B, [PR #3](https://github.com/officialjwise/AgentForge/pull/3) `7afebdb`; DEC-1B-05) | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| Cross-component tests | Acceptance fixtures and end-to-end tests across modules | Mixed | `tests/` | As needed | Planned | Per phase |
| Enterprise hardening | Load, threat model review, authorized penetration test, backup and restore, SLOs, retention, quotas, hardening and verification of the administration plane built in 3C and 11C, runbooks, private release | Cross-module | Across the repository | 13 | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |

## 12. Boundary rules for the map

1. A module's internals are private. Other modules use its published contract (REST, gRPC, events) or a package in `packages/`.
2. Shared code lives in `packages/`; it is never copied between apps or services.
3. Linux-only code stays in explicitly Linux-only targets inside `native/forge-sensor/ebpf` (BPF programs) and `native/forge-sensor/linux` (platform adapters); portable C++ builds and tests on macOS, and `scripts/check-native-portability.sh` rejects operating-system headers anywhere else in `native/forge-sensor` (NFR-SEN-007).
4. `apps/website` depends only on `packages/ui` and its own content. `packages/ui` never imports from an app.
5. ForgeCore reaches execution, connectors and deployments only through the policy and approval service.
6. Only authenticated ingestion writes evidence. No agent, deployment or administration identity writes to the vault directly.
7. When a phase settles a "decided by ADR" entry, update this map in the same pull request.
8. `apps/admin` calls only the privileged administration entry point, and no customer client calls it. The two entry points share code through modules; they never share process identities, database roles, token audiences, network paths or secrets ([ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md)).
9. A managed worker is in the execution plane and is never trusted for its own identity, capabilities or coverage: those come from verified enrollment and provider facts ([managed-execution.md](managed-execution.md)).
