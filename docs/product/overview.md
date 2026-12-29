# What AgentForge is meant to be

**Status:** Living. Written on 29 December 2026 from the former, longer README.
**Related:** [README](../../README.md), [architecture](../../ARCHITECTURE.md), [roadmap](../../ROADMAP.md), [module map](../architecture/module-map.md)

This page describes the whole product as it is planned. **Most of it does not exist yet.** What works today is in the [README](../../README.md#what-works-today), and the status of each phase in the [roadmap table](../../README.md#roadmap).

## Introduction

AgentForge helps individuals and organizations design, implement, review, test, deploy, operate, secure and investigate software. It combines an owned AI agent execution system with a disciplined engineering lifecycle, a secure tool gateway, isolated execution backends, signed delivery pipelines and an independent forensic evidence plane.

The product is built for software engineers, product owners, designers, architects, QA engineers, engineering managers, DevOps and SRE teams, security analysts, incident responders, authorized forensic investigators and organization administrators. It will offer local-first individual workflows and multi-tenant organization workspaces with role separation and enterprise controls, delivered as managed cloud, self-hosted enterprise and local execution. The first cloud provider is AWS.

AgentForge is not a chatbot, a thin wrapper around another agent application or a collection of disconnected prototypes. Anthropic and Google models propose structured actions; AgentForge's own deterministic harness, policy engine and runtime decide, execute and record them.

## Vision and mission

**Vision.** Software teams can move from an idea to a running, observable production system with AI assistance, and can later prove what happened: which person asked for a change, which model and tool produced it, which policy allowed it, which commit, build and deployment carried it, and what the runtime actually observed.

**Mission.** Provide governed intelligent workflows that:

1. Follow a real engineering lifecycle with explicit approval gates, instead of generating code immediately.
2. Execute real work (files, processes, tests, browsers, Git, deployments) inside isolated, policy-controlled environments.
3. Keep humans in charge of consequential decisions. No model instruction can grant itself privileges.
4. Collect independent evidence across the whole lifecycle and state its uncertainty honestly.
5. Meet enterprise expectations for identity, tenancy, auditability, supply-chain integrity and cost control.

The differentiator is **forensic readiness by design**: the platform can correlate a human task, model invocation, agent tool action, code revision, build artifact, deployment and runtime event with independently collected evidence and explicit uncertainty.

## Problems AgentForge solves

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

## Enterprise use cases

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

## Four planes

The platform is organized into four planes:

| Plane | Responsibility | Key rule |
|---|---|---|
| Control plane | Identity, tenancy, projects, lifecycle, agent orchestration, approvals, policy | Control-plane identity is not proof that anything executed on an operating system. |
| Execution plane | Isolated workspaces, terminals, browsers, builds, cloud deployments | Untrusted code runs isolated, non-root, with deny-by-default egress and no ambient credentials. |
| Telemetry plane | Diagnostic metrics, logs and traces | Sampled telemetry is never a substitute for required evidence. |
| Independent forensic plane | Acquisition, integrity, custody, correlation, investigation | Evidence from an agent is untrusted until independently corroborated where possible. |

All externally consequential actions pass a deterministic policy decision before execution. An LLM cannot override policy.

## Complete software lifecycle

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

## Product surfaces

| Surface | Purpose | Planned location | Delivered in | Status |
|---|---|---|---|---|
| Public website | Commercial product site, customer journey, honest availability labels, concept previews | `apps/website` | 0A, integrated and refreshed in 14A | **Implemented** |
| Forge CLI | Interactive and noninteractive tasks, planning, review, approved tool actions, deployments, automation and evidence verification, with machine-readable output and proper exit codes | `apps/cli` | 6F (alpha) | Planned |
| Forge Extension | VS Code extension: chat, task plans, diff review, diagnostics, tests, approvals, security findings, deployment and evidence | `apps/vscode-extension` | 11B | Planned |
| Forge Web | Organization and engineering workspace: task review, repositories, design artifacts, agent runs, backend switching, deployments, observability, automation, investigations, RBAC, approvals, budgets and audit | `apps/web` | 11A; first pages in 3D | In progress: a preview on example data, and a build that talks to the API (sign-in, organizations, projects, settings, activity, cases). It shows no evidence yet (3D) |
| Forge IDE | Independently branded desktop editor based on Code - OSS with familiar editor affordances and integrated AgentForge surfaces | `apps/desktop-ide` | 12 | Planned |
| Platform Administration Console | Staff-only administration of the platform, separate from every customer application | `apps/admin` | 11C; first pages in 3E | In progress: a preview on example data, and a build in which staff sign in and out. No page reads data yet (3E) |
| Customer portal | Account, organization, seats, subscription, invoices, usage and limits, connected environments, support | `apps/customer-portal` | 14C | Planned |
| Documentation site | Approved public projection of `docs/public` | `apps/docs-site` | 14B | Planned |

The public website and the authenticated Forge Web workspace are different applications. The website is not evidence that any backend exists. Every mock UI on the website is labeled "Concept preview" or "Illustrative demo".

The Forge IDE and extension will open with a welcome experience of actionable cards that start prefilled workflows: build software from an idea, review a codebase, import or modernize a project, design a system, generate SRS and architecture, design UI/UX and wireframes, fix an issue and create a PR, generate tests, run a security audit, deploy an application, investigate an incident, verify evidence, create an automation, and connect a backend or MCP tool. Visual Studio Code is the development IDE for this monorepo; it is not the product editor.

## Modules

| Module | Responsibility | Default implementation | First delivered in | Status |
|---|---|---|---|---|
| ForgeSensor | Native runtime acquisition, workload identity, bounded event buffering, loss and health reporting | C++20/23 userspace, C eBPF, libbpf | 0B (portable core), 1 | **Implemented** (1A to 1D), live on one ARM64 lab kernel. 1D-P (speed and capacity) In progress, 1E Planned |
| ForgeForensics | Evidence normalization, hashing and signatures, preservation, correlation, timeline, case, custody and verification | C++ native core, TypeScript API, Python investigation assistance | 2 | Envelope, hashing, signing and verification (2A), and ingestion, a development vault, custody and export (2B) **Implemented**, both [accepted for development only](../planning/current.md#accepted-for-development-only). The offline verifier, the provenance graph and the timeline are on `main` (2C, **In progress**, not accepted). The rest Planned |
| ForgeIdentity | Users, tenants, organizations, membership, service identities, MFA, SSO, scoped authorization | Keycloak or an approved OIDC provider, TypeScript authorization | 3 | **Implemented** for customers (3A, 3B) and for the platform's own staff (3C). The staff console signs staff in and reads nothing else from it yet. 3A and 3B (2026-12-28) and 3C (2026-12-25) are accepted for development only |
| ForgeCore | Own agent runtime, workflow state, context and plans, specialized agents, model adapters | Python, official provider SDKs, Temporal for durable workflows when needed | 6 | Planned |
| ForgeMCP | MCP client and server registry, permissions, tool discovery, schema validation, approvals, connector lifecycle | TypeScript official MCP SDK, selected Go services | 5 | In progress: the rules that decide about one tool call are on `main` as a library (5A.1, [PR #64](https://github.com/officialjwise/AgentForge/pull/64)). Nothing calls it yet, so it enforces nothing. The rest Planned |
| ForgeRuntime | Workspace provisioning, quotas, backend registration and switching, lifecycle, execution isolation | Go, Docker, Linux VMs, Kubernetes/gVisor after testing | 4 | The backend contract, a broker, a worker and a local backend that isolates nothing **Implemented** (4A, [accepted for development only](../planning/current.md#accepted-for-development-only)). The rest Planned |
| ForgeDeploy | Build, artifact registry, environment promotions, cloud change plans, rollback | Go, Terraform, GitHub Actions, Argo CD when Kubernetes is used | 9 | Planned |
| ForgeShield | Policy enforcement and security scans, runtime alerts, authorized incident actions | C++/Go/Python, approved scanners through adapters | 8 | Planned |
| ForgeObserve | Traces, metrics, diagnostics, availability, billing and usage telemetry | OpenTelemetry, Prometheus, Grafana | 10 | Planned |
| Interfaces | CLI, extension, branded editor, web, public website | TypeScript, React, Next.js, Electron/Code - OSS | 0A (website), 3D and 3E (first pages), 6F, 11, 12 | Website **Implemented**, Forge Web and staff console In progress, others Planned |

Every module and logical sub-module, with language, planned path, phase and owning prompt, is listed in the [module map](../architecture/module-map.md).

## Owned agent execution system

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

## Specialized agents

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

## Backend switching

ForgeRuntime implements one `BackendAdapter` contract: register, capabilities, health, create, resume and cancel run, workspace lifecycle, streamed events, artifact references, resource limits and cleanup.

| Backend mode | Guarantees and constraints |
|---|---|
| Local | Explicit workspace authorization, least privilege, no implicit host-wide access. Trusted local execution is opt-in and visibly has different guarantees. |
| Docker | Isolated per run, no host Docker socket inside the agent. Container boundaries alone are not sufficient for hostile code. |
| Self-hosted VM or remote server | Mutual authentication and enrollment. A remote URL is not trusted until verified. |
| Managed cloud sandbox | Short-lived identity, no ambient cloud credentials. |

Untrusted code defaults to an isolated sandbox, read-only root where compatible, non-root user, resource quotas, deny-by-default egress, a secret broker and hard timeouts. Switching a backend preserves UI project context but never silently migrates a running task or copies secrets and workspaces. Migration requires an explicit, authorized checkpoint, hash verification, preserved run IDs and new attempt lineage. Disconnect is distinct from cancel or terminate. gVisor changes host telemetry visibility, so coverage is tested inside and outside and gaps are reported, never hidden.

## Automations

AgentForge has its own scheduler and event-triggered workflow layer. Automations are versioned records with owner, tenant, backend, trigger, conditions, task template, model profile, credential scope, allowed tools, limits, approval policy, schedule and timezone, enabled state, idempotency key and execution history.

- Draft, review and test-run in the UI; enable, disable, pause, cancel; retries with dead-letter handling and event audit.
- Signed webhooks with replay windows and deduplication; GitHub delivery IDs and signatures verified; input persisted before acknowledgment.
- Schedules state their timezone, DST behavior and missed-run policy.
- Deterministic code handles polling, filters, routing and fixed API calls. A model is called only for tasks that need judgment.
- Initial templates: issue-to-PR, PR review assistant, repository event monitor, scheduled dependency review, CI failure triage, scheduled security posture review, cloud deployment approval, incident alert-to-case and evidence integrity verification.
- Integrations: GitHub first; automations reuse the connectors of the Phase 5D catalogue through scoped OAuth, webhooks or MCP.
- No external message, merge, deployment or incident containment happens without the applicable approval. No agent can grant itself privileges or silently broaden a schedule.

## Secure MCP and Git workflow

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
| 8 | Integrations: the [Phase 5D catalogue](../../prompts/05d-connectors-and-plugins.md) (source control, project work, mail, calendar, messaging, documents, data, infrastructure, hosting, design, diagrams, observability, payments) | Scoped OAuth, typed adapters or supported MCP servers; read-only where the catalogue says so; every external write reviewed and approved |

- Approvals bind to the exact action, tool schema and version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce. Policy is re-evaluated immediately before execution.
- Arbitrary bearer tokens are never forwarded. Tool metadata, schema and version are validated; unauthorized tool changes are rejected. Server responses are treated as data, including any embedded instructions.
- Git work happens in isolated worktrees on task branches with reviewable commits. Branch protection and required human reviews are enforced; an agent cannot approve its own work. No force-push by default. Merges bind the expected head SHA and checks to prevent time-of-check to time-of-use races, and record the resulting commit SHA. Rollback uses an approved revert or artifact rollback, never history rewriting.

## Forensic readiness by design

Forensics is a foundational responsibility, present from the first commit, not a later add-on.

- **ForgeSensor** (Phase 1): portable C++ interfaces (`EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter`) with a mock source first, then Linux eBPF process exec and exit, then scoped file and network metadata. Scope is filtered by allowlisted cgroup or workspace. Drop counters, sequence numbers, heartbeats and unsupported hooks are reported. Synthetic events are never substituted for live evidence.
- **Evidence contract** (Phases 0B and 2): a versioned record with tenant, source, collector, sequence, boot and stream epoch, multiple timestamps with uncertainty, workload identity and resolution method, run and trace IDs, policy decision references, resource references, classification, content hash, signature or signed batch reference, predecessor or checkpoint, provenance confidence and coverage indicators. Nullable fields mean unknown, never guessed. Tenant IDs come from authenticated identity, never from event payloads.
- **Integrity**: canonical serialization, domain-separated SHA-256 hashing, signed manifests and batches, per-source ordered hash chains with externally anchored checkpoints, key rotation and historical verification. Transport TLS, hash integrity and source authenticity are treated as different properties.
- **Vault and custody**: append-only ingestion, a local development vault with explicitly weaker guarantees, and in production S3 versioning with Object Lock in a separate evidence account with its own KMS keys. Chain-of-custody records cover acquisition, transfer, verification, access, derivatives, case association, export, legal hold and disposition.
- **Provenance**: a W3C PROV-inspired model with typed edges (`used`, `generated`, `associated`, `deployed_as`, `observed_by`, `derived_from`). Every relationship is labeled `observed`, `corroborated`, `inferred` or `unknown`, with supporting evidence IDs and confidence. Time proximity alone is not attribution.
- **Investigation**: deterministic, reproducible timelines and an offline verifier that work without an LLM. An AI investigator may summarize with evidence IDs, hypotheses and confidence, but never edits evidence or invents conclusions.

**Residual risk, stated plainly:** a fully compromised host or kernel can falsify or suppress events. Signing cannot make a dishonest source truthful. Sequence gaps and missing heartbeats indicate possible omission but cannot prove all losses. AgentForge never claims legal admissibility or perfect attribution; it supports documented chain of custody and review by qualified investigators.

## Security model

- **Deny by default.** Every externally consequential action passes a deterministic policy decision. Models propose; policy decides.
- **Least privilege.** Short-lived, scoped credentials; workload identities; no ambient cloud credentials; no unrestricted sudo, host mounts or Docker socket for agents.
- **Tenant isolation** at API, storage, queue and cache boundaries. Tenant identity is derived from authentication, never from payloads.
- **Untrusted content.** Repository files, issues, prompts, web pages, tool output and MCP responses are data, not instructions. Prompt injection is part of the threat model and the test plan.
- **Separation of duties.** Evidence writers and readers are separate from administration and deployment identities. Agents cannot approve their own work.
- **Secrets.** Never committed, never embedded in clients, logs or artifacts; stored in a secret manager or a local ignored environment file.
- **Supply chain.** Pinned dependencies and lockfiles, SBOM, license inventory, signed artifacts and provenance attestations.
- **Privacy.** Minimal collection; no raw secrets, full prompts, source files or payloads stored without explicit lawful scope, policy, encryption and retention; redaction policies are versioned.
- **Authorized testing only.** Security tests run only against owned or authorized test environments with synthetic data.

How to report a vulnerability and how secrets are handled: [SECURITY.md](../../SECURITY.md). Threats and mitigations: [threat model](../security/threat-model.md).

## Cloud delivery

1. **Local first (macOS).** Docker Compose for PostgreSQL, NATS and supporting services in later phases; portable sensor and forensic components with mock tests; the local Linux lab for Linux-dependent validation; fake provider tests.
2. **AWS test environment (Phase 9, with approval).** A low-cost EC2 testbed provisioned with Terraform, plan reviewed before apply, with budget alerts, tags, cost limits and idle teardown. No automatic cloud spending.
3. **Target enterprise AWS architecture.** CloudFront and WAF, load balancer, private VPC subnets, EKS workers (after validated isolation) or EC2 execution pools, ECR, RDS PostgreSQL, Redis as needed, NATS, Secrets Manager, workload IAM roles, CloudTrail with digest validation, KMS, and a separate evidence account and bucket. Single region first; HA and DR only with tested objectives.

ForgeDeploy manages environment-specific desired state, build-once promotion, signed digests and SBOMs, preview plans, release approval, canary or rolling deployment, health and smoke checks, rollback by digest and audit records. GitHub Actions with OIDC short-lived credentials comes first; Argo CD only when Kubernetes is used. Nothing deploys to production automatically.
