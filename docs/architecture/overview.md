# Architecture overview

**Status:** Initial (2026-12-06). Target architecture from [CLAUDE.md](../../CLAUDE.md) Revision 2.0. Only the public website and design tokens are being implemented (Phase 0A, In progress); every other container on this page is **Planned**. Amended 2026-12-08 by the planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36): the administration plane and managed execution are **Planned** only.
**Related:** [ARCHITECTURE.md](../../ARCHITECTURE.md) (entry point), [trust-domains.md](trust-domains.md), [module-map.md](module-map.md), [ADR index](../adr/README.md), [threat model](../security/threat-model.md), [managed-execution.md](managed-execution.md), [platform administration](../security/platform-administration.md)

This document gives C4-style views of AgentForge: system context, containers, the four planes, the lifecycle flow, the agent execution contract and the evidence flow. The views are logical. A container shown separately here may be co-located with others until an ADR justifies separate deployment.

## 1. System context

Who uses AgentForge and which external systems it depends on.

```mermaid
flowchart TB
    ENG["Software engineers, QA engineers, reviewers"]
    PRD["Product owners, designers, architects, engineering managers"]
    SEC["Security analysts, incident responders, forensic investigators"]
    ADM["Organization administrators"]
    VIS["Public website visitors"]

    AF["AgentForge platform"]
    SITE["AgentForge public website"]

    GIT["Git provider (GitHub first)"]
    LLM["Model providers: Anthropic API, Google Gemini API"]
    CLOUD["Cloud provider (AWS first)"]
    IDP["OIDC identity provider"]
    XMCP["Approved external MCP servers"]
    INTG["Integrations: Phase 5D connector catalogue"]
    PAY["Payment provider (to be decided by owner)"]
    REG["Private artifact and extension registries"]

    ENG -->|"tasks, reviews, approvals"| AF
    PRD -->|"ideas, requirements, design approvals"| AF
    SEC -->|"findings, cases, investigations"| AF
    ADM -->|"organizations, roles, policies, budgets"| AF
    VIS -->|"product information, early access"| SITE

    AF -->|"clone, branch, PR, checks, webhooks"| GIT
    AF -->|"structured model calls"| LLM
    AF -->|"plans, deployments, audit logs"| CLOUD
    AF -->|"sign-in, tokens"| IDP
    AF -->|"scoped tool calls"| XMCP
    AF -->|"notifications, issue sync"| INTG
    AF -->|"hosted checkout, signed webhooks"| PAY
    AF -->|"signed artifacts, extensions"| REG
```

Notes:

- The public website is a separate system from the authenticated platform. It does not call platform APIs in Phase 0A and is not evidence that any platform capability exists.
- The Git provider, CI and cloud audit logs are also **independent evidence sources** for the forensic plane, not only integration targets.
- The payment provider, its eligibility (including Ghana-based business settlement) and all prices are owner decisions recorded in [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md).

## 2. Containers

The containers below map to the planned monorepo paths in [module-map.md](module-map.md).

```mermaid
flowchart TB
    subgraph CLIENTS["Clients"]
        CLI["Forge CLI (TypeScript)"]
        EXT["VS Code extension (TypeScript)"]
        IDE["Forge IDE (Code - OSS, Electron)"]
        WEB["Forge Web (Next.js)"]
        PORTAL["Customer portal (Next.js)"]
        SITE["Public website (Next.js, In progress)"]
        DOCS["Docs site (approved projection of docs/public)"]
    end

    subgraph CONTROL["Control plane"]
        API["API gateway (TypeScript, NestJS with Fastify)"]
        IDN["ForgeIdentity (OIDC provider and authorization)"]
        LIFE["Project and lifecycle module with ForgeArtifacts"]
        POL["Policy and approval service"]
        ORCH["Agent orchestrator (Python): ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, agents"]
        MGW["Model gateway (Python)"]
        AUTO["Automation scheduler"]
        BILL["Billing and entitlements module"]
    end

    subgraph EXEC["Execution plane"]
        RT["ForgeRuntime sandbox manager (Go)"]
        WRK["Workers: ForgeTerminal (Go), ForgeBrowser (Playwright), optional ForgeComputer"]
        MCPG["ForgeMCP gateway (TypeScript) and first-party MCP servers"]
        DEP["ForgeDeploy (Go, Terraform)"]
    end

    subgraph FORENSIC["Independent forensic plane"]
        SEN["ForgeSensor (C++ and eBPF)"]
        EVAPI["Evidence API and ingestion (TypeScript)"]
        NAT["Forensic native core (C++): integrity, event processing, provenance engine"]
        VAULT["Evidence vault (dev vault, later S3 Object Lock)"]
        INVS["Investigation service"]
    end

    subgraph TELEMETRY["Telemetry plane"]
        OBS["ForgeObserve: OpenTelemetry, Prometheus, Grafana"]
    end

    subgraph DATA["Shared infrastructure"]
        PG["PostgreSQL"]
        NATS["NATS JetStream"]
        REDIS["Redis (when justified)"]
        OBJ["Private object storage"]
    end

    CLI --> API
    EXT --> API
    IDE --> API
    WEB --> API
    PORTAL --> API
    API --> IDN
    API --> LIFE
    API --> BILL
    LIFE --> ORCH
    AUTO --> LIFE
    ORCH --> MGW
    ORCH --> POL
    POL --> RT
    POL --> MCPG
    POL --> DEP
    RT --> WRK
    WRK -.->|"observed by"| SEN
    SEN --> EVAPI
    MCPG --> EVAPI
    DEP --> EVAPI
    LIFE --> EVAPI
    EVAPI --> NAT
    NAT --> VAULT
    NAT --> INVS
    INVS --> API
    LIFE --> PG
    LIFE --> NATS
    EVAPI --> PG
    LIFE --> OBJ
    API -.-> OBS
    WRK -.-> OBS
```

| Container | Planned path | Phase | Status |
|---|---|---|---|
| Public website | `apps/website` | 0A | In progress |
| Design tokens | `packages/ui` | 0A | In progress |
| ForgeSensor | `native/forge-sensor` | 1 | Planned |
| Forensic native core | `native/forge-forensics`, `native/evidence-integrity`, `native/event-processing`, `native/provenance-engine` | 2 | Planned |
| Evidence API and ingestion | `services/evidence-api` | 2, 3B | Planned |
| API gateway and ForgeIdentity | `services/api-gateway`, `services/identity` | 3 | Planned |
| ForgeRuntime and workers | `services/sandbox-manager` | 4 | Planned |
| Policy and approval service, ForgeMCP | `services/mcp-gateway`, `mcp-servers/*` (policy location decided by ADR in 5A) | 5 | Planned |
| Model gateway, agent orchestrator, agents | `services/model-gateway`, `services/agent-orchestrator`, `agents/*` | 6, 7 | Planned |
| Investigation service | `services/investigation` | 8 | Planned |
| ForgeDeploy | `services/deployment`, `infrastructure/*` | 9 | Planned |
| ForgeObserve and automation | `infrastructure/monitoring`, `services/automation` | 10 | Planned |
| Forge CLI | `apps/cli` | 6F | Planned |
| Forge Web, VS Code extension | `apps/web`, `apps/vscode-extension` | 11 | Planned |
| Forge IDE | `apps/desktop-ide` | 12 | Planned |
| Customer portal, docs site, billing | `apps/customer-portal`, `apps/docs-site`, control-plane billing module | 14 | Planned |

## 3. Planes

| Plane | What it does | What it must not do |
|---|---|---|
| Control plane | Identity, tenancy, projects, lifecycle state, orchestration, approvals, policy decisions, model access, automations, entitlements | Treat its own records as proof of OS execution; let a model override policy |
| Execution plane | Runs untrusted work in isolated workspaces: processes, PTYs, browsers, builds, MCP tools, deployments | Hold ambient cloud credentials or long-lived secrets; reach the evidence vault directly |
| Telemetry plane | Diagnostic metrics, logs, traces, availability and usage telemetry | Act as the store of required evidence; sample evidence |
| Independent forensic plane | Acquisition, canonicalization, integrity, custody, correlation, timeline, investigation and verification | Accept tenant identity from payloads; let AI edit evidence; claim completeness it cannot show |

The planning amendment of 2026-12-08 adds no plane. Platform administration is a separately bounded part of the control plane: one codebase with a customer entry point and a privileged administration entry point that deploy independently and share no process identity, database role, token audience, network path or secret ([ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md), [platform administration](../security/platform-administration.md)). Managed cloud execution is part of the execution plane: admission, reservations, queueing and scheduling sit in the control plane, and each admitted run executes on its own ephemeral provider VM ([managed-execution.md](managed-execution.md)). The administration API is Implemented (3C, accepted for development only). The console (11C) and managed cloud execution (9C) are Planned.

## 4. Lifecycle flow

From an idea to a running, observable system. Each stage produces versioned artifacts and stops at a gate. Approvals bind to exact artifact revisions and become stale when material inputs change. Focused tasks (bug fix, review, refactor, test, incident) use proportional subsets of this flow.

```mermaid
sequenceDiagram
    actor User
    participant UI as Forge Web or Forge IDE
    participant CP as Control plane
    participant AG as Specialized agents
    participant ART as ForgeArtifacts
    participant POL as Policy and approval
    participant RT as Isolated workspace
    participant GIT as Git provider
    participant DEP as ForgeDeploy
    participant EV as Evidence ingestion

    User->>UI: Describe an idea
    UI->>CP: Create project and lifecycle run
    CP->>AG: Discovery by the product analyst agent
    AG->>ART: Save brief as draft
    ART-->>User: Brief ready for review
    User->>ART: Accept brief (approval bound to revision)
    Note over CP,ART: Requirements, design, UI/UX, infrastructure and security, and implementation planning repeat the draft, review and approve pattern
    CP->>POL: Request build in an isolated workspace
    POL-->>CP: Decision with approval reference
    CP->>RT: Run implementation and tests
    RT->>GIT: Branch, commits and PR with requirement IDs and test evidence
    GIT-->>CP: Check results and required human reviews
    User->>CP: Approve staging deployment
    CP->>POL: Deployment policy decision
    CP->>DEP: Promote signed digest to staging
    DEP->>EV: Deployment record and plan hash
    RT->>EV: Tool, process and test records
    GIT->>EV: Provider events as an independent source
```

Stage gates (full table in the [product overview](../product/overview.md#complete-software-lifecycle)): brief accepted, requirements approved, architecture approved, preview and design approved, security and infrastructure approved, implementation scope approved, quality and security gates, required reviewers and checks, environment-specific deployment approval, and incident and retention policies during operation.

## 5. Agent execution contract

The owned harness loop. Models propose structured actions; the policy engine decides; the workspace executes; evidence records the result. Private model reasoning is never captured or claimed.

```mermaid
sequenceDiagram
    participant H as ForgeHarness
    participant M as Model gateway
    participant P as Policy engine
    participant W as Workspace worker
    participant E as Evidence ingestion

    H->>H: Inspect repository and instructions, establish plan and capability grants
    H->>M: Context, plan state and tool schemas
    M-->>H: Structured tool request
    H->>H: Validate schema, paths and scope
    H->>P: Decision request with action, normalized arguments, tenant and resource
    alt allowed
        P-->>H: Allow with decision ID
        H->>W: Execute with idempotency key and limits
        W-->>H: Bounded output, exit status or signal, artifact references
    else approval required
        P-->>H: Approval required
        H->>H: Persist state and suspend in awaiting_approval
    else denied
        P-->>H: Deny with reason code
    end
    H->>E: Tool request, decision and result metadata
    H->>H: Persist checkpoint, repeat until verified completion, cancellation, budget exhaustion or blocker
```

Run states: `queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `completed`, with `paused`, `failed`, `cancelled` and `needs_attention` paths. The transition table is specified in Phase 6B. Uncertain outcomes of side-effecting steps are reconciled before any retry; consequential operations are never replayed blindly.

## 6. Evidence flow

```mermaid
flowchart LR
    subgraph SOURCES["Evidence sources"]
        S1["ForgeSensor: scoped Linux runtime events"]
        S2["Control plane: tasks, approvals, policy decisions"]
        S3["Tool and MCP invocation records"]
        S4["Git provider events"]
        S5["CI runs and build attestations"]
        S6["Deployment records"]
        S7["Cloud audit: CloudTrail with digest validation"]
    end

    ING["Authenticated ingestion: source identity, tenant from authentication, schema validation"]
    CAN["Canonical serialization"]
    VER["Signature verification and domain-separated SHA-256 hashing"]
    APP["Append-only store with per-source hash chains"]
    CHK["Externally anchored periodic checkpoints"]
    VLT["Protected vault: dev vault now, S3 Object Lock in a separate evidence account later"]
    COR["Correlation into the provenance graph"]
    TL["Deterministic timeline"]
    CASE["Cases, chain of custody, signed reports"]
    OFF["Offline verifier and redacted signed export"]
    REJ["Rejected and recorded: invalid signature, wrong tenant, malformed"]

    S1 --> ING
    S2 --> ING
    S3 --> ING
    S4 --> ING
    S5 --> ING
    S6 --> ING
    S7 --> ING
    ING --> CAN
    CAN --> VER
    VER --> APP
    VER -->|"fails checks"| REJ
    APP --> CHK
    APP --> VLT
    APP --> COR
    COR --> TL
    TL --> CASE
    CASE --> OFF
```

Rules carried by this flow (detailed in [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md)):

- Raw and derived records are stored separately. Derived records reference the original hashes and the transformation version.
- Late and duplicate events are handled without rewriting signed chains. There is no global timestamp ordering assumption; ordering is partial and carries clock uncertainty.
- Relationships in the provenance graph are labeled `observed`, `corroborated`, `inferred` or `unknown`, with supporting evidence IDs, method version and confidence. Time proximity alone is not attribution.
- Sequence gaps, missing heartbeats and missing anchors indicate possible omission but cannot prove that all losses were detected.
- Transport TLS, hash integrity and source authenticity are separate properties and are never conflated.
- A fully compromised host or kernel can falsify or suppress events; signing cannot make a dishonest source truthful. Reports state this residual risk.
- Timelines and verification are reproducible without an LLM. AI investigators cite evidence IDs and confidence and never modify evidence.

## 7. Deployment views

| View | Shape | Status |
|---|---|---|
| Local website preview | `pnpm dev` on http://localhost:3000 on the Mac | In progress |
| Local platform development | Docker Compose for PostgreSQL, NATS and supporting services; portable native components with mock sources | Planned |
| Local Linux lab | `agentforge-lab` for Linux-native compilation and authorized eBPF and isolation tests; no persistent platform deployment | Lab operational (owner-reported); product use Planned |
| AWS testbed | EC2 through a reviewed Terraform plan, budget alerts, idle teardown | Planned (Phase 9, owner approval) |
| AWS enterprise target | CloudFront and WAF, load balancer, private subnets, EKS (after validated isolation) or EC2 pools, ECR, RDS PostgreSQL, Redis as needed, NATS, Secrets Manager, workload IAM roles, CloudTrail, KMS, separate evidence account | Planned |
| Managed execution fleet | One ephemeral provider VM per active run in an execution account separate from control, production and evidence; ARM64 first; warm capacity zero at the start; region open (OD-09) | Planned (Phase 9C; no environment exists or is approved, OD-22) |
| Administration plane | Privileged entry point and `apps/admin` on a separate origin behind a private network or identity-aware access path (OD-20) | 3C API Implemented (PR #45, `8bb78c7`; accepted for development only, 2026-12-25); 11C console: first screens as a preview on example data (3E) |

The existing Hostinger KVM 4 (Coolify) production server is not part of any deployment view. It is excluded from AgentForge.
