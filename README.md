# AgentForge

**Governed AI software engineering, cloud delivery, DevSecOps, observability and digital forensic readiness in one proprietary enterprise platform.**

AgentForge is a product of **J-Wise Tech Solutions**. It is private, proprietary software. All rights reserved (see [LICENSE](LICENSE) and [LICENSING.md](LICENSING.md)).

> [!IMPORTANT]
> **Status, 2026-12-29.** On `main` are the public website (Phase 0A), the engineering foundation (0B), ForgeSensor with process, file and network events, encrypted transport and spool (1A to 1D; live tests on one ARM64 lab kernel only), the evidence envelope and integrity engine (2A), a development evidence vault (2B) that a developer can connect to the local API, with made-up data only, the customer API with its database and event delivery (3A), sign-in, organizations, permissions and cases on top of it (3B), an administration API for the platform's own staff (3C), a runtime broker whose local backend isolates nothing (4A), and the customer web application and the staff console (3D, 3E), each as a preview on example data and as a build that talks to its API and is not finished. Merged is not accepted. 2A, 2B, 3A, 3B, 3C and 4A are accepted for development only: [what that covers, and what is missing](docs/planning/current.md#accepted-for-development-only). The Phase 3 exit gate is closed, also for development with made-up data only ([report](docs/planning/handoffs/2026-12-29-phase-3-gate.md)). Only the public website is deployed. There is no coding agent, IDE, CLI, billing system or cloud environment yet, and everything else in this README is **Planned**.

---

## 📑 Contents

- [Introduction](#-introduction)
- [Vision and mission](#-vision-and-mission)
- [Problems AgentForge solves](#-problems-agentforge-solves)
- [Enterprise use cases](#-enterprise-use-cases)
- [Architecture](#-architecture)
- [Complete software lifecycle](#-complete-software-lifecycle)
- [Product surfaces](#-product-surfaces)
- [Modules](#-modules)
- [Owned agent execution system](#-owned-agent-execution-system)
- [Specialized agents](#-specialized-agents)
- [Backend switching](#-backend-switching)
- [Automations](#-automations)
- [Secure MCP and Git workflow](#-secure-mcp-and-git-workflow)
- [Forensic readiness by design](#-forensic-readiness-by-design)
- [Security model](#-security-model)
- [Cloud delivery](#-cloud-delivery)
- [Approved technology stack](#-approved-technology-stack)
- [Repository layout](#-repository-layout)
- [Local development](#-local-development)
- [Local Linux validation lab](#-local-linux-validation-lab)
- [Coolify VPS boundary](#-coolify-vps-boundary)
- [Quality gates](#-quality-gates)
- [Roadmap](#-roadmap)
- [Current status](#-current-status)
- [Documentation index](#-documentation-index)
- [Implementation prompts](#-implementation-prompts)
- [Ownership and proprietary notice](#-ownership-and-proprietary-notice)

---

## 🧭 Introduction

AgentForge helps individuals and organizations design, implement, review, test, deploy, operate, secure and investigate software. It combines an owned AI agent execution system with a disciplined engineering lifecycle, a secure tool gateway, isolated execution backends, signed delivery pipelines and an independent forensic evidence plane.

The product is built for software engineers, product owners, designers, architects, QA engineers, engineering managers, DevOps and SRE teams, security analysts, incident responders, authorized forensic investigators and organization administrators. It will offer local-first individual workflows and multi-tenant organization workspaces with role separation and enterprise controls, delivered as managed cloud, self-hosted enterprise and local execution. The first cloud provider is AWS.

AgentForge is not a chatbot, a thin wrapper around another agent application or a collection of disconnected prototypes. Anthropic and Google models propose structured actions; AgentForge's own deterministic harness, policy engine and runtime decide, execute and record them.

## 🎯 Vision and mission

**Vision.** Software teams can move from an idea to a running, observable production system with AI assistance, and can later prove what happened: which person asked for a change, which model and tool produced it, which policy allowed it, which commit, build and deployment carried it, and what the runtime actually observed.

**Mission.** Provide governed intelligent workflows that:

1. Follow a real engineering lifecycle with explicit approval gates, instead of generating code immediately.
2. Execute real work (files, processes, tests, browsers, Git, deployments) inside isolated, policy-controlled environments.
3. Keep humans in charge of consequential decisions. No model instruction can grant itself privileges.
4. Collect independent evidence across the whole lifecycle and state its uncertainty honestly.
5. Meet enterprise expectations for identity, tenancy, auditability, supply-chain integrity and cost control.

The differentiator is **forensic readiness by design**: the platform can correlate a human task, model invocation, agent tool action, code revision, build artifact, deployment and runtime event with independently collected evidence and explicit uncertainty.

## 🧩 Problems AgentForge solves

| Problem | How AgentForge addresses it |
|---|---|
| AI coding tools jump straight to code, skipping requirements, design and risk review. | A gated lifecycle (discovery, SRS, design, UI/UX, infrastructure and security, planning, build, review, deployment, operation) with proportional workflows for small fixes. |
| Agent activity is reported by the agent itself and cannot be checked. | Independent evidence sources (runtime sensor, Git provider, CI, cloud audit) feed a forensic plane that labels every relationship as observed, corroborated, inferred or unknown. |
| Agents receive broad, ambient permissions. | Deterministic policy decisions before every consequential action, capability grants per run, approvals bound to the exact action, arguments, resource, expiry and nonce. |
| Execution is tied to one machine or vendor. | A common `BackendAdapter` contract for local, Docker, self-hosted VM or remote server, and managed cloud sandboxes, with backend switching that preserves project context. |
| Incident response cannot link a runtime event back to the change that caused it. | A provenance graph that joins task, model call, tool call, commit, build artifact digest, deployment and runtime observations. |
| Supply-chain integrity is assumed rather than verified. | Build once, promote by signed digest, SBOM, Sigstore/Cosign signing and in-toto/SLSA provenance. |
| Model usage costs are unpredictable. | Per-tenant and per-run budgets, token and time limits, hard spending limits and visible usage. |
| Engineering, security, deployment and investigation tools are fragmented. | One platform with shared typed contracts across CLI, VS Code extension, Forge IDE and Forge Web. |

## 🏢 Enterprise use cases

| Use case | What the platform does | Main surfaces | Delivered from phase |
|---|---|---|---|
| Idea to working application | Discovery, SRS, architecture, wireframes, infrastructure plan and approved implementation in an isolated workspace, with requirement traceability. | Forge Web, Forge IDE, extension | 7 |
| Scoped issue to pull request | Reproduce, patch, run real tests, open a PR with requirement IDs, test evidence and risk notes. | CLI, extension | 6 |
| Codebase review and modernization | Architecture, correctness, maintainability, performance, security and test review with prioritized, evidence-backed findings. | IDE, extension, Forge Web | 7 |
| Authorized security assessment | Licensed scanners through adapters, contextual findings with source, severity, evidence and remediation. | Forge Web, CLI | 8 |
| Incident investigation | Case management, evidence timeline, provenance graph, signed report and chain of custody. | Forge Web, CLI | 8 |
| Governed cloud delivery | Signed artifacts, change plans, environment approvals, staged rollout, health checks and rollback by digest. | Forge Web, CLI | 9 |
| Automated engineering operations | Issue-to-PR, PR review, repository monitoring, dependency review, CI failure triage and alert-to-case automations with approvals. | Forge Web | 10 |
| Release provenance for audits | Exportable, independently verifiable records linking commits, builds, artifacts and deployments. No compliance certification is claimed. | CLI, Forge Web | 2, 9 |

## 📐 Architecture

The logical architecture below comes from the engineering constitution. It is a logical view, not a requirement to deploy every box as a separate service. Modules are co-located until isolation, scaling or ownership justifies a separate deployable, and that decision is recorded in an ADR.

```mermaid
flowchart TD
    U["Clients: CLI / VS Code extension / Forge IDE / Forge Web"] --> API["API gateway and identity"]
    API --> CP["Project, lifecycle, agent and workflow control plane"]
    CP --> MG["Model gateway: Anthropic / Google"]
    CP --> P["Policy and approval service"]
    P --> MCP["Secure MCP gateway"]
    P --> R["Runtime and backend broker"]
    R --> EX["Local / Docker / VM / cloud workers"]
    MCP --> T["Git / database / cloud / forensic connectors"]
    EX --> D["Build, signed artifact, deployment"]
    CP --> E["Authenticated evidence ingestion"]
    MCP --> E
    EX --> S["ForgeSensor: Linux C++ and eBPF"]
    S --> E
    D --> E
    CA["Independent cloud, Git and CI audit sources"] --> E
    E --> V["Evidence integrity, custody and protected vault"]
    E --> G["Forensic correlation and provenance graph"]
    G --> I["Investigation API and reports"]
    I --> U
```

The platform is organized into four planes:

| Plane | Responsibility | Key rule |
|---|---|---|
| Control plane | Identity, tenancy, projects, lifecycle, agent orchestration, approvals, policy | Control-plane identity is not proof that anything executed on an operating system. |
| Execution plane | Isolated workspaces, terminals, browsers, builds, cloud deployments | Untrusted code runs isolated, non-root, with deny-by-default egress and no ambient credentials. |
| Telemetry plane | Diagnostic metrics, logs and traces | Sampled telemetry is never a substitute for required evidence. |
| Independent forensic plane | Acquisition, integrity, custody, correlation, investigation | Evidence from an agent is untrusted until independently corroborated where possible. |

All externally consequential actions pass a deterministic policy decision before execution. An LLM cannot override policy.

Read more: [ARCHITECTURE.md](ARCHITECTURE.md), [architecture overview](docs/architecture/overview.md), [trust domains](docs/architecture/trust-domains.md), [module map](docs/architecture/module-map.md), [ADR index](docs/adr/README.md) and [threat model](docs/security/threat-model.md).

## 🔄 Complete software lifecycle

When a user describes an idea such as "Build an inventory management system", AgentForge behaves like a disciplined engineering organization. It supports a full lifecycle mode and focused tasks (bug fix, review, refactor, explain, test, incident). Focused tasks get proportional planning and risk gates, not a full SRS for a spelling fix.

```mermaid
flowchart LR
    S1["Discovery"] -->|"brief accepted"| S2["Requirements"]
    S2 -->|"requirements approved"| S3["Design"]
    S3 -->|"architecture approved"| S4["UI/UX"]
    S4 -->|"preview and design approved"| S5["Infrastructure and security"]
    S5 -->|"security and infra approved"| S6["Implementation planning"]
    S6 -->|"scope approved"| S7["Build"]
    S7 -->|"quality and security gates"| S8["Review and delivery"]
    S8 -->|"required reviewers and checks"| S9["Deployment"]
    S9 -->|"environment approval"| S10["Operation and investigation"]
```

| Stage | Required deliverables and behavior | Gate |
|---|---|---|
| Discovery | Goals, users, scope, assumptions, constraints, non-goals, risks, success measures and deployment expectations; request missing critical decisions | User accepts brief |
| Requirements | Versioned SRS with functional and nonfunctional IDs, business rules, acceptance criteria, data classification and traceability; backlog and priorities | Approve requirements |
| Design | Context, container and component views; domain and data model; ERD; API and event contracts; sequence diagrams; tradeoffs and ADRs | Architecture approval |
| UI/UX | Journeys, information architecture, accessible low-fidelity wireframes, interactive previews where appropriate, design tokens, states, responsive layouts, error, empty and loading views | Preview and design approval |
| Infrastructure and security | Environment topology, IAM, threat model, privacy and retention plan, network boundaries, deployment strategy, resource and cost estimates, observability and forensic capture plan | Security and infrastructure approval |
| Implementation planning | Work breakdown, dependencies, milestones, coding standards, test strategy, risks, migration and rollback plans, task to requirement mapping | Approve implementation scope |
| Build | Isolated workspace and branch, incremental code, typed contracts, migrations, tests, reviewable diffs and evidence | Quality and security gates |
| Review and delivery | Review agents and humans, CI, SAST/SCA/secret scanning, SBOM, artifact provenance, PR with test evidence, branch protections | Required reviewers and checks |
| Deployment | Build once, promote signed digest, show environment, diff, cost and risk, approved rollout, health checks, smoke tests and rollback | Environment-specific approval |
| Operation and investigation | Runtime metrics, alerts, incident triage, evidence acquisition, provenance timeline, case management and remediation PR | Incident and retention policies |

Lifecycle artifacts are versioned project records with IDs, revisions, status (`draft`, `in_review`, `approved`, `superseded`, `rejected`), content hash, author or agent, related requirement IDs, approvals and timestamps. A preview is not an approval. Editing an approved artifact invalidates dependent approvals where relevant. Real source, tests and deployable artifacts are generated only after the required approvals.

## 🪟 Product surfaces

| Surface | Purpose | Planned location | Delivered in | Status |
|---|---|---|---|---|
| Public website | Commercial product site, customer journey, honest availability labels, concept previews | `apps/website` | 0A, integrated and refreshed in 14A | **Implemented** |
| Forge CLI | Interactive and noninteractive tasks, planning, review, approved tool actions, deployments, automation and evidence verification, with machine-readable output and proper exit codes | `apps/cli` | 6F (alpha) | Planned |
| Forge Extension | VS Code extension: chat, task plans, diff review, diagnostics, tests, approvals, security findings, deployment and evidence | `apps/vscode-extension` | 11B | Planned |
| Forge Web | Organization and engineering workspace: task review, repositories, design artifacts, agent runs, backend switching, deployments, observability, automation, investigations, RBAC, approvals, budgets and audit | `apps/web` | 11A; first screens in 3D | Preview on example data (3D). Not connected to the API yet |
| Forge IDE | Independently branded desktop editor based on Code - OSS with familiar editor affordances and integrated AgentForge surfaces | `apps/desktop-ide` | 12 | Planned |
| Platform Administration Console | Staff-only administration of the platform, separate from every customer application | `apps/admin` | 11C; first screens in 3E | Preview on example data (3E) |
| Customer portal | Account, organization, seats, subscription, invoices, usage and limits, connected environments, support | `apps/customer-portal` | 14C | Planned |
| Documentation site | Approved public projection of `docs/public` | `apps/docs-site` | 14B | Planned |

The public website and the authenticated Forge Web workspace are different applications. The website is not evidence that any backend exists. Every mock UI on the website is labeled "Concept preview" or "Illustrative demo".

The Forge IDE and extension will open with a welcome experience of actionable cards that start prefilled workflows: build software from an idea, review a codebase, import or modernize a project, design a system, generate SRS and architecture, design UI/UX and wireframes, fix an issue and create a PR, generate tests, run a security audit, deploy an application, investigate an incident, verify evidence, create an automation, and connect a backend or MCP tool. Visual Studio Code is the development IDE for this monorepo; it is not the product editor.

## 📦 Modules

| Module | Responsibility | Default implementation | First delivered in | Status |
|---|---|---|---|---|
| ForgeSensor | Native runtime acquisition, workload identity, bounded event buffering, loss and health reporting | C++20/23 userspace, C eBPF, libbpf | 0B (portable core), 1 | **Implemented** (1A to 1D), live on one ARM64 lab kernel. 1E Planned |
| ForgeForensics | Evidence normalization, hashing and signatures, preservation, correlation, timeline, case, custody and verification | C++ native core, TypeScript API, Python investigation assistance | 2 | Envelope, hashing, signing and verification (2A), and ingestion, a development vault, custody and export (2B) **Implemented**, both [accepted for development only](docs/planning/current.md#accepted-for-development-only). The offline verifier, the provenance graph and the timeline are on `main` (2C, **In progress**, not accepted). The rest Planned |
| ForgeIdentity | Users, tenants, organizations, membership, service identities, MFA, SSO, scoped authorization | Keycloak or an approved OIDC provider, TypeScript authorization | 3 | **Implemented** for customers (3A, 3B) and for the platform's own staff (3C, an API without a console). 3A and 3B (2026-12-28) and 3C (2026-12-25) are accepted for development only |
| ForgeCore | Own agent runtime, workflow state, context and plans, specialized agents, model adapters | Python, official provider SDKs, Temporal for durable workflows when needed | 6 | Planned |
| ForgeMCP | MCP client and server registry, permissions, tool discovery, schema validation, approvals, connector lifecycle | TypeScript official MCP SDK, selected Go services | 5 | Planned |
| ForgeRuntime | Workspace provisioning, quotas, backend registration and switching, lifecycle, execution isolation | Go, Docker, Linux VMs, Kubernetes/gVisor after testing | 4 | The backend contract, a broker, a worker and a local backend that isolates nothing **Implemented** (4A, [accepted for development only](docs/planning/current.md#accepted-for-development-only)). The rest Planned |
| ForgeDeploy | Build, artifact registry, environment promotions, cloud change plans, rollback | Go, Terraform, GitHub Actions, Argo CD when Kubernetes is used | 9 | Planned |
| ForgeShield | Policy enforcement and security scans, runtime alerts, authorized incident actions | C++/Go/Python, approved scanners through adapters | 8 | Planned |
| ForgeObserve | Traces, metrics, diagnostics, availability, billing and usage telemetry | OpenTelemetry, Prometheus, Grafana | 10 | Planned |
| Interfaces | CLI, extension, branded editor, web, public website | TypeScript, React, Next.js, Electron/Code - OSS | 0A (website), 6F, 11, 12 | Website **Implemented**, others Planned |

Every module and logical sub-module, with language, planned path, phase and owning prompt, is listed in the [module map](docs/architecture/module-map.md).

## 🔧 Owned agent execution system

AgentForge executes real engineering work. It does not imitate terminal output or only suggest code. Claude Code, OpenHands and Cursor are not used as the product's agent engine. The modules below are logical modules, co-located at first, with boundaries documented in ADRs.

| Logical module | Responsibility | Language direction | Phase |
|---|---|---|---|
| ForgeHarness | Provider-independent agent loop, tool registry, dispatch, state machine, context, retries, cancellation, budget enforcement, approval suspension, streaming and recovery | Python | 6B |
| ForgeTerminal | Execution worker with argv-based invocation, explicit shell mode, PTYs, bounded output, process groups, timeouts, cleanup and authenticated terminal streaming (xterm.js client) | Go | 4B |
| ForgeBrowser | Ephemeral isolated browser contexts (Chromium first), navigation, DOM and accessibility inspection, screenshots, console and network diagnostics, end-to-end tests | TypeScript, Playwright | 6E |
| ForgeMemory | Durable session state, engineering notes, task plans, checkpoints, bounded summaries, tenant-scoped retrieval | Python, PostgreSQL | 6C |
| ForgeIndex | Repository search and symbol index (ripgrep, Tree-sitter, LSP adapters), incremental and revision-aware, excludes secrets | To be decided in 6C | 6C |
| ForgeTest | Framework-aware discovery, execution and parsing of genuine test reports, coverage and failure artifacts | Language-specific adapters | 6D |
| ForgeArtifacts | Versioned SRS, design, wireframe, preview, test and trace artifacts with content hashes, scoped access, retention and safe rendering | To be decided in 7A | 7A |
| ForgeComputer | Optional isolated graphical desktop and browser interaction with capability reporting; never arbitrary access to the user's macOS desktop | To be decided in 12B | 12B |

**Execution contract.** Inspect repository and instructions, establish task, plan and permissions, receive a model tool request, validate schema and scope, take a deterministic policy and approval decision, execute in the selected workspace, return bounded real output and artifact references, update state and evidence, and repeat until verified completion, cancellation, budget exhaustion or a blocker. Every step tracks tenant, principal, run, task, attempt, tool invocation, workspace or backend and trace IDs. Consequential operations use idempotency keys and are reconciled, never blindly replayed.

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> planning
    planning --> awaiting_approval
    awaiting_approval --> running
    running --> verifying
    verifying --> completed
    running --> paused
    paused --> running
    planning --> needs_attention
    running --> needs_attention
    verifying --> needs_attention
    needs_attention --> planning
    running --> failed
    verifying --> failed
    queued --> cancelled
    awaiting_approval --> cancelled
    running --> cancelled
    paused --> cancelled
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

The constitution fixes the states (`queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `completed`, with `paused`, `failed`, `cancelled` and `needs_attention` paths). The exact transition table is specified and tested in Phase 6B.

Interaction modes are **Ask, Plan, Edit, Agent, Autonomous, Security and Forensics**. Scopes are enforced independently of the UI mode. Progress, tool calls, diffs and real exit statuses are streamed; private model reasoning is not captured or claimed.

## 🤖 Specialized agents

Specialized agents have separate permissions. They are not just prompt personas. The platform starts with one functional coding agent and a deterministic orchestrator (Phase 6), and adds roles after real workflow and contract tests (Phase 7).

| Agent | Responsibilities | Authority boundary |
|---|---|---|
| Product analyst | Discovery, SRS, backlog, requirements traceability | Draft only |
| Architect | System, data and API design, ADRs, tradeoffs | Draft only |
| UI/UX designer | User flows, design tokens, wireframes, safe preview artifacts | Draft only |
| Software engineer | Frontend, backend and native changes, tests, refactors | Scoped workspace and branch |
| QA | Tests, issue reproduction, acceptance verification | Test workspace, no production writes |
| Code reviewer | Correctness, maintainability, performance review | Read-only by default, review suggestions |
| Security | Authorized scanning, threat modelling, supply-chain assessment | Explicit authorized scope, no arbitrary external targets |
| DevOps/SRE | Infrastructure planning, build, deploy, rollback | Short-lived environment grants and approvals |
| Forensic investigator | Evidence queries, timeline reconstruction, reports | Read-only case scope, evidence export approval |
| Coordinator | Task decomposition, delegation, dependency management | Cannot elevate other agents' privileges |

High-risk changes require review by a different human or role. Independent agent review supplements human approval; it never replaces it. Agent output is never marketed as guaranteed correct.

## 🔀 Backend switching

ForgeRuntime implements one `BackendAdapter` contract: register, capabilities, health, create, resume and cancel run, workspace lifecycle, streamed events, artifact references, resource limits and cleanup.

| Backend mode | Guarantees and constraints |
|---|---|
| Local | Explicit workspace authorization, least privilege, no implicit host-wide access. Trusted local execution is opt-in and visibly has different guarantees. |
| Docker | Isolated per run, no host Docker socket inside the agent. Container boundaries alone are not sufficient for hostile code. |
| Self-hosted VM or remote server | Mutual authentication and enrollment. A remote URL is not trusted until verified. |
| Managed cloud sandbox | Short-lived identity, no ambient cloud credentials. |

Untrusted code defaults to an isolated sandbox, read-only root where compatible, non-root user, resource quotas, deny-by-default egress, a secret broker and hard timeouts. Switching a backend preserves UI project context but never silently migrates a running task or copies secrets and workspaces. Migration requires an explicit, authorized checkpoint, hash verification, preserved run IDs and new attempt lineage. Disconnect is distinct from cancel or terminate. gVisor changes host telemetry visibility, so coverage is tested inside and outside and gaps are reported, never hidden.

## ⏰ Automations

AgentForge has its own scheduler and event-triggered workflow layer. Automations are versioned records with owner, tenant, backend, trigger, conditions, task template, model profile, credential scope, allowed tools, limits, approval policy, schedule and timezone, enabled state, idempotency key and execution history.

- Draft, review and test-run in the UI; enable, disable, pause, cancel; retries with dead-letter handling and event audit.
- Signed webhooks with replay windows and deduplication; GitHub delivery IDs and signatures verified; input persisted before acknowledgment.
- Schedules state their timezone, DST behavior and missed-run policy.
- Deterministic code handles polling, filters, routing and fixed API calls. A model is called only for tasks that need judgment.
- Initial templates: issue-to-PR, PR review assistant, repository event monitor, scheduled dependency review, CI failure triage, scheduled security posture review, cloud deployment approval, incident alert-to-case and evidence integrity verification.
- Integrations: GitHub first; automations reuse the connectors of the Phase 5D catalogue through scoped OAuth, webhooks or MCP.
- No external message, merge, deployment or incident containment happens without the applicable approval. No agent can grant itself privileges or silently broaden a schedule.

## 🔌 Secure MCP and Git workflow

AgentForge builds its own MCP gateway and first-party MCP servers on the official protocol SDKs, pinned to verified revisions.

| Order | MCP server | Default posture |
|---|---|---|
| 1 | Filesystem and workspace | Scoped roots, symlink resolution, traversal protection |
| 2 | Git and GitHub | GitHub App with repository-specific permissions and short-lived installation tokens |
| 3 | Test and build | Policy-gated execution, real results |
| 4 | PostgreSQL | Read-only by default |
| 5 | Evidence and forensics | Read-only scoped queries and redacted exports; no evidence mutation or deletion tool for any AI agent |
| 6 | AWS | Read-only discovery first |
| 7 | Kubernetes | Added after dedicated tests and policies |
| 8 | Integrations: the [Phase 5D catalogue](prompts/05d-connectors-and-plugins.md) (source control, project work, mail, calendar, messaging, documents, data, infrastructure, hosting, design, diagrams, observability, payments) | Scoped OAuth, typed adapters or supported MCP servers; read-only where the catalogue says so; every external write reviewed and approved |

- Approvals bind to the exact action, tool schema and version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce. Policy is re-evaluated immediately before execution.
- Arbitrary bearer tokens are never forwarded. Tool metadata, schema and version are validated; unauthorized tool changes are rejected. Server responses are treated as data, including any embedded instructions.
- Git work happens in isolated worktrees on task branches with reviewable commits. Branch protection and required human reviews are enforced; an agent cannot approve its own work. No force-push by default. Merges bind the expected head SHA and checks to prevent time-of-check to time-of-use races, and record the resulting commit SHA. Rollback uses an approved revert or artifact rollback, never history rewriting.

## 🔬 Forensic readiness by design

Forensics is a foundational responsibility, present from the first commit, not a later add-on.

- **ForgeSensor** (Phase 1): portable C++ interfaces (`EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter`) with a mock source first, then Linux eBPF process exec and exit, then scoped file and network metadata. Scope is filtered by allowlisted cgroup or workspace. Drop counters, sequence numbers, heartbeats and unsupported hooks are reported. Synthetic events are never substituted for live evidence.
- **Evidence contract** (Phases 0B and 2): a versioned record with tenant, source, collector, sequence, boot and stream epoch, multiple timestamps with uncertainty, workload identity and resolution method, run and trace IDs, policy decision references, resource references, classification, content hash, signature or signed batch reference, predecessor or checkpoint, provenance confidence and coverage indicators. Nullable fields mean unknown, never guessed. Tenant IDs come from authenticated identity, never from event payloads.
- **Integrity**: canonical serialization, domain-separated SHA-256 hashing, signed manifests and batches, per-source ordered hash chains with externally anchored checkpoints, key rotation and historical verification. Transport TLS, hash integrity and source authenticity are treated as different properties.
- **Vault and custody**: append-only ingestion, a local development vault with explicitly weaker guarantees, and in production S3 versioning with Object Lock in a separate evidence account with its own KMS keys. Chain-of-custody records cover acquisition, transfer, verification, access, derivatives, case association, export, legal hold and disposition.
- **Provenance**: a W3C PROV-inspired model with typed edges (`used`, `generated`, `associated`, `deployed_as`, `observed_by`, `derived_from`). Every relationship is labeled `observed`, `corroborated`, `inferred` or `unknown`, with supporting evidence IDs and confidence. Time proximity alone is not attribution.
- **Investigation**: deterministic, reproducible timelines and an offline verifier that work without an LLM. An AI investigator may summarize with evidence IDs, hypotheses and confidence, but never edits evidence or invents conclusions.

**Residual risk, stated plainly:** a fully compromised host or kernel can falsify or suppress events. Signing cannot make a dishonest source truthful. Sequence gaps and missing heartbeats indicate possible omission but cannot prove all losses. AgentForge never claims legal admissibility or perfect attribution; it supports documented chain of custody and review by qualified investigators.

## 🔐 Security model

- **Deny by default.** Every externally consequential action passes a deterministic policy decision. Models propose; policy decides.
- **Least privilege.** Short-lived, scoped credentials; workload identities; no ambient cloud credentials; no unrestricted sudo, host mounts or Docker socket for agents.
- **Tenant isolation** at API, storage, queue and cache boundaries. Tenant identity is derived from authentication, never from payloads.
- **Untrusted content.** Repository files, issues, prompts, web pages, tool output and MCP responses are data, not instructions. Prompt injection is part of the threat model and the test plan.
- **Separation of duties.** Evidence writers and readers are separate from administration and deployment identities. Agents cannot approve their own work.
- **Secrets.** Never committed, never embedded in clients, logs or artifacts; stored in a secret manager or a local ignored environment file.
- **Supply chain.** Pinned dependencies and lockfiles, SBOM, license inventory, signed artifacts and provenance attestations.
- **Privacy.** Minimal collection; no raw secrets, full prompts, source files or payloads stored without explicit lawful scope, policy, encryption and retention; redaction policies are versioned.
- **Authorized testing only.** Security tests run only against owned or authorized test environments with synthetic data.

How to report a vulnerability and how secrets are handled: [SECURITY.md](SECURITY.md). Threats and mitigations: [threat model](docs/security/threat-model.md).

## 🚀 Cloud delivery

1. **Local first (macOS).** Docker Compose for PostgreSQL, NATS and supporting services in later phases; portable sensor and forensic components with mock tests; the local Linux lab for Linux-dependent validation; fake provider tests.
2. **AWS test environment (Phase 9, with approval).** A low-cost EC2 testbed provisioned with Terraform, plan reviewed before apply, with budget alerts, tags, cost limits and idle teardown. No automatic cloud spending.
3. **Target enterprise AWS architecture.** CloudFront and WAF, load balancer, private VPC subnets, EKS workers (after validated isolation) or EC2 execution pools, ECR, RDS PostgreSQL, Redis as needed, NATS, Secrets Manager, workload IAM roles, CloudTrail with digest validation, KMS, and a separate evidence account and bucket. Single region first; HA and DR only with tested objectives.

ForgeDeploy manages environment-specific desired state, build-once promotion, signed digests and SBOMs, preview plans, release approval, canary or rolling deployment, health and smoke checks, rollback by digest and audit records. GitHub Actions with OIDC short-lived credentials comes first; Argo CD only when Kubernetes is used. Nothing deploys to production automatically.

## 🧰 Approved technology stack

| Layer | Selected default |
|---|---|
| Native | C++20 baseline (C++23 only with a verified toolchain), CMake and Ninja, vcpkg manifest mode, Clang and GCC, clang-format and clang-tidy, GoogleTest, Google Benchmark, sanitizers, libFuzzer where supported |
| Linux instrumentation | Restricted C eBPF with Clang/LLVM, libbpf, CO-RE/BTF where compatible, explicit kernel support matrix, capability minimization |
| Cryptography | OpenSSL for native crypto, provider-managed KMS for production signing and encryption, no custom primitives |
| API and control plane | TypeScript strict, Node.js supported LTS, NestJS with Fastify adapter, pnpm workspaces, OpenAPI with generated typed clients |
| Agent runtime | Python supported version, uv, Pydantic, pytest, Ruff, mypy or pyright, official Anthropic and Google Gen AI SDKs, own orchestration domain |
| Cloud and runtime | Go supported version, Go modules, gofmt, go vet, race tests, golangci-lint |
| Persistence | PostgreSQL with explicit migrations, pgvector if needed, Redis for bounded cache and coordination, PostgreSQL graph adjacency first |
| Events and workflows | NATS JetStream, Temporal after the basic end-to-end flow, Protobuf or versioned JSON schemas |
| Evidence | Local protected dev vault; AWS S3 versioning and Object Lock with approved retention; separate evidence account and KMS in enterprise deployments |
| UI | React and Next.js, TypeScript, accessible components and design tokens, Code - OSS upstream for the standalone IDE, VS Code extension API, Playwright |
| Delivery | Docker Compose locally, Docker, Terraform, AWS (EC2 first, EKS later, ECR, RDS, S3, KMS, CloudTrail, CloudWatch, IAM, VPC, Secrets Manager), GitHub Actions, Argo CD when justified |
| Identity and signing | OIDC, OAuth 2.0 with PKCE, workload identities, Sigstore/Cosign, in-toto/SLSA provenance, private artifact and extension registry |

Phase 0A uses only the web subset: pnpm workspaces, Node.js 22 LTS, Next.js 16 App Router, React 19, strict TypeScript, Tailwind CSS v4, Vitest and Playwright. Exact versions are pinned in the package manifests and `pnpm-lock.yaml`. No floating `latest` tags. Version and licensing decisions are recorded in ADRs.

## 📁 Repository layout

**In the repository on 2026-12-24:**

```text
AgentForge/
  CLAUDE.md                 engineering constitution (Revision 2.0)
  README.md  ARCHITECTURE.md  ROADMAP.md  DEVELOPMENT.md  CHANGELOG.md
  SECURITY.md  CONTRIBUTING.md  CODE_OF_CONDUCT.md
  LICENSE  LICENSING.md  THIRD_PARTY_NOTICES.md
  package.json  pnpm-workspace.yaml  CMakeLists.txt  CMakePresets.json  vcpkg.json
  .github/                  CI workflow, PR template, CODEOWNERS
  .vscode/                  workspace recommendations, settings and tasks
  apps/
    website/                public website (0A)
    explainer/              source of the product film
    web/                    customer web application, preview on example data (3D)
    admin/                  staff console, preview on example data (3E)
  services/
    api-gateway/            customer API, administration API and event relay (3A to 3C)
  packages/
    contracts/              API description, events, permissions, evidence and sensor schemas
    sdk-typescript/         generated client of the customer API
    sdk-administration/     generated clients for the platform's staff (3C)
    email/                  messages, design and delivery of transactional email (3B)
    notification-design/    catalogue and preview of notification types
    ui/                     shared design tokens and components
  native/
    forge-sensor/           sensor core, Linux eBPF adapter, transport and spool (1A to 1D)
    evidence-integrity/     evidence envelope, hashing, signing and verification (2A)
    event-processing/       transport codec shared by the sensor and the ingestion side (2B)
  infrastructure/
    docker/                 database, event stream and identity provider for development
    environment/            setup, checks, tests and example data
    identity/               realms, sign-in pages and provisioning of Keycloak (3B)
  postman/                  requests and workflows for both APIs, and a program that runs them
  scripts/                  checks of licenses, native code and the Linux environment, lab tools
  docs/                     SRS, architecture, ADRs, API, security, setup, operations, planning, evidence
  prompts/                  phase and subphase implementation prompts
```

**Planned (target layout from the constitution; each directory is created only when its phase needs it, never as an empty placeholder):**

| Planned path | Contents | Phase |
|---|---|---|
| `native/forge-forensics/`, `native/provenance-engine/` | Ingestion, vault, provenance and timeline | 2B, 2C |
| `packages/protobuf/`, `packages/sdk-python/` | Further contracts and SDKs | When a phase needs them |
| `services/sandbox-manager/` | ForgeRuntime and ForgeTerminal workers | 4 |
| `services/mcp-gateway/`, `mcp-servers/*` | ForgeMCP gateway and first-party servers | 5 |
| `services/model-gateway/`, `services/agent-orchestrator/`, `agents/*` | ForgeCore, ForgeHarness and agents | 6, 7 |
| `services/investigation/` | Cases, forensic agent, reports | 8 |
| `services/deployment/`, `infrastructure/*` | ForgeDeploy, Terraform, Docker, Kubernetes, Helm, monitoring | 9 |
| `services/automation/` | Scheduler and event-triggered workflows | 10 |
| `apps/cli/` | Forge CLI | 6F |
| `apps/vscode-extension/` | VS Code extension | 11 |
| `apps/desktop-ide/` | Forge IDE (pinned Code - OSS, patch queue) | 12 |
| `apps/customer-portal/`, `apps/docs-site/` | Account portal and public docs | 14 |
| `tests/` | Cross-component acceptance fixtures and end-to-end tests | As needed |

There is no `research/` directory. Product engineering only.

## 💻 Local development

The authoritative working copy is Daniel's Mac (Apple M2, macOS) in VS Code with a local Claude Code session. Full instructions: [DEVELOPMENT.md](DEVELOPMENT.md).

**Prerequisites:** Git, Node.js 22 LTS (or a newer LTS line), and pnpm 10.28.0 through Corepack. The backend also needs Docker.

```bash
git clone https://github.com/officialjwise/AgentForge.git
cd AgentForge
corepack enable
corepack prepare pnpm@10.28.0 --activate
pnpm install
pnpm dev            # public website on http://localhost:3000
```

| Command | What it does |
|---|---|
| `pnpm dev` | Starts the website development server on http://localhost:3000 |
| `pnpm build` | Production build of the website |
| `pnpm lint` | Lints every workspace package that defines a lint script |
| `pnpm typecheck` | Strict TypeScript checks across packages |
| `pnpm test` | Unit and component tests (Vitest) |
| `pnpm check` | All non-browser checks: format check, lint, typecheck, unit tests and production build |
| `pnpm test:e2e` | Playwright end-to-end, accessibility and visual checks for the website |

Before the first end-to-end run on macOS, install the Playwright browser:

```bash
pnpm --filter @agentforge/website exec playwright install chromium
pnpm test:e2e
```

To run the customer API with its database, sign-in pages and a local inbox:

```bash
pnpm setup:dev       # once
pnpm backend:dev     # http://localhost:3001
```

The [local development guide](docs/setup/local-development.md) goes on from there: example accounts, tests, and what to do when something fails.

Keep builds lightweight: the development Mac has 8 GiB of RAM.

## 🐧 Local Linux validation lab

Linux-only work (native Linux compilation, eBPF load and attach, syscall observation, live evidence capture, cgroup and container attribution, Linux-specific isolation tests) runs in a dedicated local VirtualBox guest on the Mac, reached only through SSH from macOS. The lab is **operational and validated per owner-provided terminal transcripts (2026-12-06)**.

| Item | Observed baseline |
|---|---|
| Guest | VirtualBox, Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Resources | 2 vCPUs, 2048 MiB configured RAM, 30 GiB dynamically allocated disk, no swap at inventory |
| Access | NAT host `127.0.0.1:2222` to guest TCP 22, key-based SSH alias `agentforge-lab`, non-root user `officialjwise` |
| Toolchain | GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF targets), CMake 3.28.3, Ninja 1.11.1, libbpf-dev 1.3.0, bpftool 7.4.0, readable kernel BTF |
| Snapshot | Powered-off baseline `AgentForge-Lab-Baseline-v1` (restore never automatic; restore not yet exercised) |
| Reference evidence | Two owner-reported eBPF smoke tests of an out-of-repo experiment. Historical reference only: not repository test evidence and not proof that the AgentForge sensor exists. |

**8 GiB host constraints.** One native build job by default (at most two if measured memory allows). Guest RAM rises to 3072 MiB only when needed and host memory pressure permits. Never run the full platform stack, an IDE build, a Docker or Kubernetes cluster and live sensor stress tests at the same time. Shut the VM down when idle. Cloud sessions and hosted CI cannot reach the lab; it is a loopback-only alias on the Mac.

Still unverified: x86-64 live support, CO-RE relocation, active BPF LSM enforcement, other hooks, long-running and load tests, nested virtualization, full product integration and production readiness.

Full procedure, SSH workflow, evidence rules and cleanup checklist: [Linux validation guide](docs/operations/linux-validation.md) and [environment matrix](docs/operations/environment-matrix.md).

## 🚧 Coolify VPS boundary

The existing Hostinger KVM 4 server runs Coolify and live production applications. By explicit owner decision DEC-OPS-01, only the AgentForge public website (public pages, docs, interactive demonstrations, static assets and frontend) is approved for deployment as an isolated Coolify application. This is not authorization for host access or administration. The app must run non-root, unprivileged, without Docker socket, host-directory or unrelated-volume/database access, and expose only public HTTP/HTTPS through Coolify. No secrets are needed by the website and none should be configured unnecessarily. Preserve security headers and noindex until the production origin and indexing are separately approved.

The VPS remains excluded for all platform/backend infrastructure: ForgeSensor, ForgeForensics, ForgeRuntime, orchestration, agent execution, customer data, sensitive databases, privileged containers, kernel/eBPF workloads, security testing, CI runners, and every future backend. No generic VPS probing, SSH administration, firewall/proxy/network changes, or access to other applications is authorized. Deployment does not imply DNS changes or launch approval. See [the environment matrix](docs/operations/environment-matrix.md) and [decision log](docs/planning/decisions.md).

## ✅ Quality gates

**Definition of done** (from the constitution): acceptance criteria linked to requirements, a reviewable diff, tests run with real output, docs, contracts and ADRs updated, security and evidence implications assessed, backward compatibility and migrations checked, operations and rollback documented, and no unresolved critical findings except an explicitly approved risk acceptance. A feature is not complete because a UI exists.

| Gate type | Expectation |
|---|---|
| Per-language checks | Build, formatting, lint, type checks and tests for each language present |
| Contracts | Contract drift detection and cross-language compatibility tests |
| Supply chain | Secret scanning, dependency and SBOM scanning, license inventory |
| Native | Warnings as configured, sanitizers (ASan, UBSan, TSan) in separate jobs, fuzzing, real Linux integration only in the authorized lab |
| Web | Lint, typecheck, unit tests, production build, Playwright navigation, accessibility (target WCAG 2.2 AA) and screenshots at about 1440, 1024, 768 and 390 px |
| CI hygiene | Least-privilege workflow tokens, pinned trusted actions, safe handling of untrusted PR input |
| Evidence | Exact commands, exit codes, sanitized output and artifact paths recorded for every claim |

Validation results use exactly these labels: **PASS**, **FAIL**, **BLOCKED**, **NOT RUN**, **NOT APPLICABLE**. Mocked, compile-only and live lab results are always reported separately. No test count, benchmark, CI result, merge or deployment is ever reported without evidence.

## 📅 Roadmap

Every phase delivers a working vertical slice with reproducible evidence, updated docs and traceability, and owner review. Phases never advance automatically. Details, dependencies, subphases and exit gates: [ROADMAP.md](ROADMAP.md).

| Phase | Scope | Status |
|---|---|---|
| 0A | Public website first (original site, concept demos, navigation, design tokens) | **Implemented** |
| 0B | Engineering foundation (SRS, ADRs, threat model, CMake, vcpkg, CI, event schema, mock fixture, Linux preflight script) | **Implemented** |
| 1 | ForgeSensor (portable core, Linux eBPF exec/exit, file and network metadata, transport, spool, health, extended file and network telemetry) | 1A to 1D **Implemented**, 1A to 1C accepted by the owner; 1D-P (performance) and 1E Planned |
| 2 | ForgeForensics foundation (envelope, integrity, ingestion, vault, custody, provenance, timeline, offline verifier) | 2A and 2B **Implemented**, [accepted for development only](docs/planning/current.md#accepted-for-development-only); 2C In progress: the offline verifier, the graph and the timeline are merged, the phase is not complete |
| 3 | Identity and control plane (TypeScript API, PostgreSQL, OIDC, tenancy, authorization, evidence API) | 3A, 3B and 3C **Implemented** (merged; accepted for development only: 3C on 2026-12-25, 3A and 3B on 2026-12-28); previews of 3D and 3E merged; exit gate: every tested item passed on `b5db479d` on 29 December 2026, for development only ([report](docs/planning/handoffs/2026-12-29-phase-3-gate.md)). The gate is closed since 29 December 2026, for development with made-up data only: the owner accepted the report. 4B may begin. A vault that stays connected exists only on a developer's computer, with made-up data |
| 4 | ForgeRuntime (BackendAdapter, workspaces, ForgeTerminal, isolation, egress, backend switching) | 4A **Implemented**, [accepted for development only](docs/planning/current.md#accepted-for-development-only); 4B to 4D Planned |
| 5 | ForgeMCP and Git (policy and approval, MCP gateway, GitHub App, build, DB and evidence connectors) | Planned |
| 6 | ForgeCore and initial AI coding agent (model gateway, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, ForgeBrowser, CLI alpha) | Planned |
| 7 | Full lifecycle and specialized agents (ForgeArtifacts, previews, idea to application) | Planned |
| 8 | ForgeShield and investigation (scanning, findings, cases, forensic agent, signed reports) | Planned |
| 9 | ForgeDeploy and AWS (provenance, registry, Terraform testbed, staging, CloudTrail, evidence vault) | Planned |
| 10 | ForgeObserve and automations (OpenTelemetry, alerting, scheduler, webhooks, integrations) | Planned |
| 11 | Forge Web and VS Code extension | Planned |
| 12 | Forge IDE (pinned Code - OSS, branding, integrated agents, signed builds and updates) | Planned |
| 13 | Enterprise hardening and private release | Planned |
| 14 | Commercial SaaS and launch readiness (website integration, docs, trust, commerce, distribution, launch) | Planned |

Which phase is authorized, and what waits for a decision, is kept in [docs/planning/current.md](docs/planning/current.md).

## 📊 Current status

Status labels: **Planned** (approved, not started), **In progress** (work under way, not yet meeting its gate), **Implemented** (code merged, gate evidence not yet complete), **Verified** (gate met with recorded evidence), **Blocked** (cannot proceed; blocker recorded). Two rows below describe environments and capabilities rather than product features: "Operational (environment only)" means the environment works as reported by the owner, and "Not verified" means no test has established the capability.

| Item | Status | Notes |
|---|---|---|
| Engineering constitution (`CLAUDE.md` Revision 2.0) | Implemented | At the repository root |
| Repository foundation (root config, docs, prompts, CI workflow) | Implemented | Private repository `officialjwise/AgentForge` since 2026-12-07 ([ADR-0013](docs/adr/ADR-0013-repository-hosting-personal-account.md)); hosted CI runs on every pull request. No GitHub branch protection on the Free plan: merges are gated procedurally (DEC-OPS-03) |
| Public website (`apps/website`) | Implemented | Phase 0A, merged on `main`; the owner reports it is deployed on Vercel from a separate repository |
| Design tokens (`packages/ui`) | Implemented | Framework-neutral CSS custom properties and typed export |
| Local Linux lab (`agentforge-lab`) | Operational (environment only) | Validated per owner-provided transcripts, 2026-12-06. Not product evidence |
| Native foundation, CMake, `scripts/verify-ebpf-env.sh` and ForgeSensor | Implemented | Phases 0B and 1A to 1D ([PR #3](https://github.com/officialjwise/AgentForge/pull/3), [PR #5](https://github.com/officialjwise/AgentForge/pull/5), [PR #9](https://github.com/officialjwise/AgentForge/pull/9), [PR #11](https://github.com/officialjwise/AgentForge/pull/11), [PR #17](https://github.com/officialjwise/AgentForge/pull/17)). Live collection is tested on one ARM64 lab kernel. 1D is not formally accepted |
| Evidence envelope and integrity engine (`native/evidence-integrity`) | Implemented | Phase 2A ([PR #21](https://github.com/officialjwise/AgentForge/pull/21)). [Accepted for development only](docs/planning/current.md#accepted-for-development-only), 2026-12-26 |
| Development evidence vault (`native/forge-forensics`) | Implemented | Phase 2B ([PR #34](https://github.com/officialjwise/AgentForge/pull/34), [PR #39](https://github.com/officialjwise/AgentForge/pull/39), [PR #70](https://github.com/officialjwise/AgentForge/pull/70)). [Accepted for development only](docs/planning/current.md#accepted-for-development-only), 2026-12-25, with made-up data. Only a developer's computer can have a connected vault. The offline verifier in the same folder belongs to Phase 2C ([PR #90](https://github.com/officialjwise/AgentForge/pull/90)) and is not accepted |
| Customer API (`services/api-gateway`) | Implemented | Phase 3A ([PR #18](https://github.com/officialjwise/AgentForge/pull/18), [PR #19](https://github.com/officialjwise/AgentForge/pull/19)) and Phase 3B ([PR #30](https://github.com/officialjwise/AgentForge/pull/30)). Both are [accepted for development only](docs/planning/current.md#accepted-for-development-only), 2026-12-28. Signing in works against a local Keycloak. Google and GitHub are tested with simulated providers. The test with real accounts is in verification: [some steps passed, others not run](docs/evidence/phase-3b/README.md#trying-google-and-github-for-real). Only a developer's computer can have a connected evidence vault, with made-up records; the real one was read only in a test |
| Administration API for the platform's staff (`services/api-gateway/src/admin`) | Implemented | Phase 3C ([PR #45](https://github.com/officialjwise/AgentForge/pull/45), corrections [PR #48](https://github.com/officialjwise/AgentForge/pull/48)). Accepted by the owner for development only, 2026-12-25. It has its own program, sign-in realm and database role. Tested on development machines with synthetic staff and software passkeys. The staff console uses it only to sign staff in, and it is not deployed |
| Customer web application and staff console (`apps/web`, `apps/admin`) | In progress | Each has a preview on example data ([PR #25](https://github.com/officialjwise/AgentForge/pull/25), [PR #26](https://github.com/officialjwise/AgentForge/pull/26)) and a separate build that talks to its API. In the customer application's, people can sign in, choose or create an organization, and use projects, settings, the activity record and cases; it shows no evidence, and pages without a service say that they are not available yet (3D-4). The staff console's signs staff in and out, and none of its pages reads data yet (3E-4). Neither is accepted or deployed |
| Runtime broker and worker (`services/sandbox-manager`) | Implemented | Phase 4A ([PR #57](https://github.com/officialjwise/AgentForge/pull/57), [PR #81](https://github.com/officialjwise/AgentForge/pull/81)). [Accepted for development only](docs/planning/current.md#accepted-for-development-only), 2026-12-26. Its local backend isolates nothing, so it is for made-up work only |
| Production evidence vault, ForgeTerminal, isolated runs, ForgeMCP, ForgeCore, ForgeShield, ForgeDeploy, ForgeObserve | Planned | Phases 4 to 10 |
| CLI, VS Code extension, Forge IDE | Planned | Phases 6F, 11, 12 |
| Commerce, customer portal, public docs, signed downloads | Planned | Phase 14. No live billing or public release without owner approval |
| x86-64 live eBPF, CO-RE relocation, BPF LSM enforcement, nested virtualization | Not verified | Must not be claimed until tested in an approved environment |

The live record of status is [docs/planning/implementation-status.md](docs/planning/implementation-status.md), with the current session state in [docs/planning/current.md](docs/planning/current.md).

## 📚 Documentation index

The full annotated index is [docs/README.md](docs/README.md).

**Root documents**

| Document | Purpose |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Engineering constitution and implementation blueprint (Revision 2.0) |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Top-level architecture entry point |
| [ROADMAP.md](ROADMAP.md) | Phases, subphases, dependencies and exit gates |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Local-first development guide and Linux lab workflow |
| [CHANGELOG.md](CHANGELOG.md) | Change history |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting and secret handling |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Internal contribution, branching, commits, PRs and merge policy |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Professional conduct for authorized contributors |
| [LICENSE](LICENSE) | Proprietary notice |
| [LICENSING.md](LICENSING.md) | Product licensing, upstream obligations and dependency license policy |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Third-party notices and asset licenses |
| [.github/workflows/ci.yml](.github/workflows/ci.yml) | Continuous integration workflow |
| [.github/pull_request_template.md](.github/pull_request_template.md) | Pull request template |
| [.github/CODEOWNERS](.github/CODEOWNERS) | Code ownership |
| [.vscode/extensions.json](.vscode/extensions.json), [.vscode/settings.json](.vscode/settings.json) | VS Code workspace recommendations and settings |

**Requirements, architecture and decisions**

| Document | Purpose |
|---|---|
| [docs/srs/SRS-AF-001.md](docs/srs/SRS-AF-001.md) | Initial product software requirements specification |
| [docs/traceability/matrix.md](docs/traceability/matrix.md) | Requirement to implementation and test traceability |
| [docs/architecture/overview.md](docs/architecture/overview.md) | C4-style context and container views, planes, lifecycle and evidence flows |
| [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md) | Trust domains, boundaries, identities and residual risks |
| [docs/architecture/module-map.md](docs/architecture/module-map.md) | Every module and sub-module with language, path, phase and owning prompt |
| [docs/adr/README.md](docs/adr/README.md) | Index of all architecture decision records. The first twelve are listed here |
| [ADR-0001](docs/adr/ADR-0001-record-architecture-decisions.md) | Record architecture decisions (Accepted) |
| [ADR-0002](docs/adr/ADR-0002-website-first-sequencing.md) | Website-first sequencing (Accepted, owner-approved) |
| [ADR-0003](docs/adr/ADR-0003-monorepo-and-package-management.md) | Monorepo and package management (Accepted) |
| [ADR-0004](docs/adr/ADR-0004-public-website-stack.md) | Public website stack (Accepted) |
| [ADR-0005](docs/adr/ADR-0005-shared-design-tokens.md) | Shared design tokens (Accepted) |
| [ADR-0006](docs/adr/ADR-0006-polyglot-stack.md) | Polyglot stack (Proposed, finalize in 0B) |
| [ADR-0007](docs/adr/ADR-0007-evidence-semantics-and-integrity.md) | Evidence semantics and integrity (Proposed, finalize in 0B/2) |
| [ADR-0008](docs/adr/ADR-0008-native-linux-target-and-validation-lab.md) | Native Linux target and validation lab (Proposed, finalize in 0B) |
| [ADR-0009](docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | Proprietary licensing and Code - OSS upstream (Proposed, owner and legal review) |
| [ADR-0010](docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) | Commerce, entitlements and billing boundary (Proposed, owner decisions pending) |
| [ADR-0011](docs/adr/ADR-0011-release-distribution-and-signing.md) | Release distribution and signing (Proposed) |
| [ADR-0012](docs/adr/ADR-0012-public-documentation-boundary.md) | Public documentation boundary (Proposed) |
| [docs/api/conventions.md](docs/api/conventions.md) | REST, error, event schema and versioning conventions |
| [docs/api/customer-api.md](docs/api/customer-api.md) | Guide to the customer API for whoever builds a client |
| [docs/api/customer-web-integration.md](docs/api/customer-web-integration.md) | Connecting Forge Web to the customer API |
| [docs/api/staff-console-integration.md](docs/api/staff-console-integration.md) | Connecting the staff console to the administration API |
| [postman/README.md](postman/README.md) | Every HTTP operation as a ready request, and workflows that run them |
| [docs/architecture/identity-federation.md](docs/architecture/identity-federation.md) | Signing in through Google, GitHub and, later, a company's own provider |
| [docs/security/threat-model.md](docs/security/threat-model.md) | Threat model |

**Operations, planning, commerce, design and evidence**

| Document | Purpose |
|---|---|
| [docs/setup/local-development.md](docs/setup/local-development.md) | Run and test the backend on your own machine |
| [docs/setup/owner-credentials-checklist.md](docs/setup/owner-credentials-checklist.md) | Credentials and accounts that only the owner can create |
| [docs/operations/control-plane-restore.md](docs/operations/control-plane-restore.md) | Saving and restoring the database of the customer API |
| [docs/operations/linux-validation.md](docs/operations/linux-validation.md) | Linux lab, SSH workflow, eBPF validation rules and evidence reporting |
| [docs/operations/environment-matrix.md](docs/operations/environment-matrix.md) | Environments versus allowed capabilities |
| [docs/planning/current.md](docs/planning/current.md) | Current phase, session state and blockers |
| [docs/planning/roadmap.md](docs/planning/roadmap.md) | Detailed planning roadmap and acceptance criteria |
| [docs/planning/implementation-status.md](docs/planning/implementation-status.md) | Status of every capability |
| [docs/planning/decisions.md](docs/planning/decisions.md) | Decision log and open owner decisions |
| [docs/planning/handoffs/README.md](docs/planning/handoffs/README.md) | Session handoff index |
| [docs/planning/handoffs/TEMPLATE.md](docs/planning/handoffs/TEMPLATE.md) | Handoff template |
| [docs/planning/handoffs/2026-12-06-phase-0a-cloud-session.md](docs/planning/handoffs/2026-12-06-phase-0a-cloud-session.md) | Handoff from the Phase 0A cloud session |
| [docs/commerce/site-map.md](docs/commerce/site-map.md) | Public website site map |
| [docs/commerce/customer-journey.md](docs/commerce/customer-journey.md) | Customer journey |
| [docs/commerce/entitlements-and-billing.md](docs/commerce/entitlements-and-billing.md) | Entitlements and billing plan |
| [docs/commerce/release-distribution.md](docs/commerce/release-distribution.md) | Release distribution plan |
| [docs/commerce/public-docs-boundary.md](docs/commerce/public-docs-boundary.md) | Public documentation boundary |
| [docs/design/design-brief.md](docs/design/design-brief.md) | Website design brief |
| [docs/design/reference-study.md](docs/design/reference-study.md) | Reference study (principles only, no copying) |
| [docs/design/brand-guidelines.md](docs/design/brand-guidelines.md) | Provisional brand guidelines |
| [docs/design/wireframes.md](docs/design/wireframes.md) | Desktop and mobile wireframes |
| [docs/design/component-inventory.md](docs/design/component-inventory.md) | Component inventory |
| [docs/design/accessibility-plan.md](docs/design/accessibility-plan.md) | Accessibility plan (target WCAG 2.2 AA) |
| [docs/design/performance-budget.md](docs/design/performance-budget.md) | Performance budget |
| [docs/evidence/phase-0a/README.md](docs/evidence/phase-0a/README.md) | Phase 0A validation evidence and screenshots |
| [docs/public/README.md](docs/public/README.md) | Reviewed customer-facing content (empty projection for now) |

## 📝 Implementation prompts

Each phase and subphase has an extensive implementation prompt that a fresh local Claude Code session can execute without conversational memory. Start with [prompts/README.md](prompts/README.md), then [prompts/PHASE-INDEX.md](prompts/PHASE-INDEX.md) for the full list and gates, [prompts/SESSION-PROTOCOL.md](prompts/SESSION-PROTOCOL.md) for the start and handoff protocol, and [prompts/MODEL-STRATEGY.md](prompts/MODEL-STRATEGY.md) for Claude Code model and effort recommendations. The models that run Claude Code sessions to build AgentForge are separate from AgentForge's own runtime providers (Anthropic API and Google Gemini API through the model gateway).

## 📜 Ownership and proprietary notice

AgentForge is owned by **J-Wise Tech Solutions**. Product owner: Daniel Amoako Kodua.

Copyright (c) J-Wise Tech Solutions. All rights reserved. This repository and its contents are proprietary and confidential. No license is granted except as stated in [LICENSE](LICENSE). The final license text is subject to owner and legal review. Third-party components remain under their own licenses, and the proprietary notice never supersedes third-party terms; see [LICENSING.md](LICENSING.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Public contributions are not accepted.
