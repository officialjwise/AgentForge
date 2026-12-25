# AgentForge architecture

**Status:** Target architecture approved in [CLAUDE.md](CLAUDE.md) Revision 2.0. Only the public website (`apps/website`) and design tokens (`packages/ui`) are being implemented (Phase 0A, In progress). Every other component on this page is **Planned**.
**Owner:** J-Wise Tech Solutions (product owner: Daniel Amoako Kodua)
**Last updated:** 2026-12-08 (planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36): platform administration and managed cloud execution added as Planned design; the status line above predates Phases 0B to 1C, see [docs/planning/implementation-status.md](docs/planning/implementation-status.md) for current status)

This is the top-level entry point to the AgentForge architecture. It summarizes the planes, trust domains, module boundaries, dependency rules, communication patterns, data ownership and tenancy model, and links to the detailed documents. When this page and [CLAUDE.md](CLAUDE.md) disagree, CLAUDE.md wins until the difference is resolved through an ADR.

## 1. Principles

1. **Logical first, deployable later.** The diagrams describe logical components. Modules are co-located until isolation, scaling or ownership justifies a separate deployable, and that decision is recorded in an ADR. No empty microservices.
2. **Models propose, policy decides, the runtime executes.** Every externally consequential action passes a deterministic policy decision before execution. A model cannot override policy or grant itself privileges.
3. **Evidence is independent.** Agent self-reports are untrusted until corroborated. The forensic plane receives evidence from independent sources across the whole lifecycle.
4. **Shared typed contracts, stable adapters.** Components integrate through versioned contracts, never through each other's internals.
5. **Security and forensics are cross-cutting from the first commit**, not deferred to a security phase.
6. **Honest coverage.** Unsupported hooks, missing sensors, sequence gaps and degraded modes are reported, never hidden or replaced with synthetic data.

## 2. Planes

| Plane | Responsibility | Main components | Key rule |
|---|---|---|---|
| Control plane | Identity, tenancy, projects, lifecycle, task orchestration, approvals, policy, model access, automations | ForgeIdentity, control-plane API, ForgeCore (ForgeHarness, ForgeMemory, ForgeIndex, ForgeArtifacts), model gateway, policy and approval service, automation scheduler | Control-plane identity is not proof that anything executed on an operating system. |
| Execution plane | Isolated workspaces, process and terminal execution, browsers, builds, MCP tool execution, cloud deployments | ForgeRuntime, ForgeTerminal, ForgeBrowser, ForgeComputer (optional), ForgeMCP connectors, ForgeDeploy | Untrusted code runs isolated, non-root, with deny-by-default egress, quotas, hard timeouts and no ambient credentials. |
| Telemetry plane | Diagnostic metrics, logs and traces, availability, usage telemetry | ForgeObserve (OpenTelemetry, Prometheus, Grafana) | Sampled telemetry never substitutes for required evidence. |
| Independent forensic plane | Acquisition, integrity, custody, correlation, investigation | ForgeSensor, evidence ingestion, integrity and vault, provenance graph and timeline, investigation API, offline verifier | Evidence is preserved separately from application logs, verified at ingestion, and never edited by AI. |

## 3. Trust domains

The platform separates four trust domains. Details, identities, crossings and residual risks are in [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md).

| Trust domain | Contains | Must never |
|---|---|---|
| Production | Customer-facing control plane, production deployments of customer applications, production data | Receive unreviewed changes, development credentials or experimental workloads |
| Execution | Agent workspaces, sandboxes, workers, build runners, previews | Hold ambient cloud credentials, long-lived secrets or access to the evidence vault |
| Development | Developer workstations, the local Linux lab, CI for AgentForge itself, test fixtures | Use production secrets, production data or production identities |
| Evidence | Ingestion, evidence store and vault, custody records, signing and verification keys | Be writable by deployment or administration identities; allow AI agents to mutate or delete evidence |

The existing Hostinger KVM 4 server running Coolify is not a general AgentForge trust domain. DEC-OPS-01 permits only the public website in an isolated Coolify application. Platform/backend workloads, customer data, privileged execution and security testing remain excluded; the website receives no Docker socket, host mounts, unrelated volumes, databases or cross-application access (see [environment matrix](docs/operations/environment-matrix.md)).

The planning amendment of 2026-12-08 adds no fifth domain. The administration plane (the privileged administration entry point and the Platform Administration Console, `apps/admin`) is a separately bounded part of the production domain, and managed workers (one ephemeral provider VM per active run) belong to the execution domain. Their boundaries, identities and residual risks are in [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md) section 2.1. Both are **Planned**.

## 4. Logical architecture

The constitution's logical diagram is reproduced in [README.md](README.md#-architecture). The view below groups the same components by plane.

```mermaid
flowchart TB
    subgraph CLIENTS["Clients"]
        CLI["Forge CLI"]
        EXT["VS Code extension"]
        IDE["Forge IDE"]
        WEB["Forge Web"]
    end
    subgraph CONTROL["Control plane"]
        GW["API gateway and identity (ForgeIdentity)"]
        CPL["Project, lifecycle and workflow control plane"]
        CORE["ForgeCore: ForgeHarness, ForgeMemory, ForgeIndex, ForgeArtifacts"]
        MGW["Model gateway"]
        POL["Policy and approval service"]
        AUTO["Automation scheduler"]
    end
    subgraph EXEC["Execution plane"]
        BRK["ForgeRuntime backend broker"]
        WRK["Workers: local / Docker / VM / cloud sandbox"]
        TERM["ForgeTerminal"]
        BRW["ForgeBrowser"]
        MCPG["ForgeMCP gateway and connectors"]
        DEP["ForgeDeploy"]
    end
    subgraph TEL["Telemetry plane"]
        OBS["ForgeObserve"]
    end
    subgraph FORP["Independent forensic plane"]
        SEN["ForgeSensor"]
        ING["Authenticated evidence ingestion"]
        VLT["Integrity, custody and protected vault"]
        PGR["Provenance graph and timeline"]
        INV["Investigation API and reports"]
    end
    PROV["Model providers: Anthropic, Google"]
    AUD["Independent audit sources: Git provider, CI, CloudTrail"]

    CLI --> GW
    EXT --> GW
    IDE --> GW
    WEB --> GW
    GW --> CPL
    AUTO --> CPL
    CPL --> CORE
    CORE --> MGW
    MGW --> PROV
    CORE --> POL
    POL --> BRK
    POL --> MCPG
    POL --> DEP
    BRK --> WRK
    WRK --> TERM
    WRK --> BRW
    WRK -.->|"observed by"| SEN
    CPL -.-> ING
    POL -.-> ING
    MCPG -.-> ING
    SEN --> ING
    DEP --> ING
    AUD --> ING
    ING --> VLT
    ING --> PGR
    PGR --> INV
    INV --> GW
    CPL -.-> OBS
    WRK -.-> OBS
```

Solid arrows are requests or primary data flow. Dotted arrows into ingestion are evidence emission; dotted arrows into ForgeObserve are diagnostic telemetry. C4-style context and container views, the lifecycle flow and the evidence flow are in [docs/architecture/overview.md](docs/architecture/overview.md).

## 5. Module boundaries

The approved modules and their default implementations are defined in CLAUDE.md section 3. Every module and logical sub-module, with planned path, phase, status and owning prompt, is in [docs/architecture/module-map.md](docs/architecture/module-map.md).

| Module | Plane | Owns | Does not own | Default implementation |
|---|---|---|---|---|
| ForgeSensor | Forensic | Runtime acquisition, workload identity, bounded buffering, loss and health reporting | Evidence storage, correlation, policy | C++20/23 userspace, C eBPF, libbpf |
| ForgeForensics | Forensic | Normalization, hashing and signatures, preservation, custody, correlation, timeline, verification, cases | Collection on hosts, application logging | C++ native core, TypeScript API, Python investigation assistance |
| ForgeIdentity | Control | Users, tenants, organizations, membership, service identities, MFA, SSO, scoped authorization | Business workflow state | Keycloak or approved OIDC provider, TypeScript authorization |
| ForgeCore | Control | Agent runtime, workflow state, context and plans, specialized agents, model adapters | Executing actions directly, policy decisions | Python, official provider SDKs, Temporal when needed |
| ForgeMCP | Execution | MCP registry, permissions, discovery, schema validation, approvals binding, connector lifecycle | Credentials beyond brokered, scoped grants | TypeScript official MCP SDK, selected Go services |
| ForgeRuntime | Execution | Workspace provisioning, quotas, backend registration and switching, run lifecycle, isolation | Agent planning, evidence storage | Go, Docker, Linux VMs, Kubernetes/gVisor after testing |
| ForgeDeploy | Execution | Builds, artifact registry, promotions, change plans, rollback | Approval decisions (consumes them) | Go, Terraform, GitHub Actions, Argo CD with Kubernetes |
| ForgeShield | Control and execution | Security policy rules and scans, runtime alerts, authorized incident actions | Destructive containment without approval | C++/Go/Python, approved scanners through adapters |
| ForgeObserve | Telemetry | Traces, metrics, diagnostics, availability, usage telemetry | Forensic evidence | OpenTelemetry, Prometheus, Grafana |
| Interfaces | Clients | CLI, extension, IDE, Forge Web, public website, customer portal, docs site, Platform Administration Console (`apps/admin`, staff only) | Server-side authorization or entitlements | TypeScript, React, Next.js, Electron/Code - OSS |

Two capabilities added by the planning amendment of 2026-12-08 are not new modules. **Platform administration** is a bounded part of the control plane (ForgeIdentity and the control-plane API) with its own entry point, defined in [docs/security/platform-administration.md](docs/security/platform-administration.md) and ADR-0016 to ADR-0018. **Managed cloud execution** extends ForgeRuntime (workers, workspaces, enrollment) and the control plane (admission, reservations, scheduling), defined in [docs/architecture/managed-execution.md](docs/architecture/managed-execution.md) and ADR-0019 to ADR-0022.

## 6. Dependency direction rules

1. **Clients depend on published contracts only.** CLI, extension, IDE and Forge Web consume versioned APIs and generated clients from `packages/contracts` (planned), never service internals.
2. **Services depend on contracts and adapters, not on each other's internals.** Cross-module calls go through a documented API or event.
3. **Domain cores do not depend on infrastructure.** Use dependency inversion where it improves testability. For example, the ForgeSensor core depends on the `EventSource` interface; the Linux eBPF adapter depends on the core, never the reverse.
4. **Platform-specific code stays behind explicit adapters and build targets.** Portable C++ never includes Linux-only headers; Linux-only targets are conditionally built.
5. **The forensic plane is independently verifiable.** Verification and timeline reconstruction work offline, without the control plane or an LLM. Other planes reach evidence storage only through authenticated ingestion, never by writing to the vault directly.
6. **No consequential execution without a policy decision reference.** ForgeCore cannot call workers, connectors or deployments directly; requests pass through the policy and approval service.
7. **Telemetry is a sink.** No authorization or evidence decision depends on sampled telemetry.
8. **Shared code lives in `packages/`**, not copied between services.
9. **The public website stays separate.** `apps/website` depends on `packages/ui` and its own typed content only. It has no dependency on authenticated APIs, customer data or private engineering documents. Preview fixtures are kept apart from real product API contracts.
10. **`packages/ui` is framework-neutral** and never imports from an app.
11. **No dependency cycles.** Import-boundary lint rules are added per language as each module appears.

## 7. Communication patterns

| Pattern | Use for | Rules |
|---|---|---|
| Synchronous REST (OpenAPI, versioned routes) | Client actions and queries | Strict input validation, typed stable error `code`, correlation ID, cursor pagination for unbounded collections, idempotency keys for side effects. Error message text is never a client contract. |
| gRPC with Protobuf | Native and service boundaries when required (for example collector to ingestion, worker control) | Versioned schemas, backward-compatible evolution, mutual TLS with enrolled identities |
| Server-Sent Events | Live activity: run progress, tool calls, diffs, status | WebSocket only where bidirectional semantics justify it (for example interactive PTY input, decided by ADR in Phase 4B) |
| NATS JetStream | Durable event transport between modules | At-least-once delivery, idempotent consumers, dead-letter queues, bounded retries, replay tests. Exactly-once distributed delivery is never claimed. |
| Transactional outbox and inbox | Publishing domain events atomically with state changes; deduplicating on consumption | Outbox rows written in the same transaction as the state change; inbox records consumed message IDs |
| Temporal | Persistent multi-step workflows, only when needed and only after the basic end-to-end flow works | Temporal workflow history is operational state, not forensic evidence |

API, error, event schema and versioning conventions: [docs/api/conventions.md](docs/api/conventions.md).

## 8. Data ownership

Each dataset has exactly one owning module. Other modules read it through that module's API or events. There are no cross-module database writes.

| Data | Owning module | Store (planned) | Notes |
|---|---|---|---|
| Users, tenants, organizations, memberships, service identities | ForgeIdentity | OIDC provider plus PostgreSQL | Tenant IDs come from authenticated identity |
| Projects, tasks, runs, steps, attempts | Control plane and ForgeHarness | PostgreSQL | Persisted before side effects where possible |
| Lifecycle artifacts (SRS, designs, wireframes, previews, test and trace artifacts) | ForgeArtifacts | PostgreSQL metadata, private object storage | Content-hashed, versioned, approvals bound to revisions |
| Session memory, notes, checkpoints | ForgeMemory | PostgreSQL (pgvector only when justified) | Scratchpad is not private chain-of-thought |
| Repository index | ForgeIndex | Derived, rebuildable per revision | Excludes secrets and unauthorized content |
| Policies and approval decisions | Policy and approval service | PostgreSQL | Referenced from evidence records |
| Backend registrations, workspaces, run placement | ForgeRuntime | PostgreSQL | Backend identity and credential scope kept distinct |
| MCP registrations and connector grants | ForgeMCP | PostgreSQL | Pinned tool schemas and versions |
| Automations and execution history | Automation module | PostgreSQL | Versioned records |
| Deployment plans, releases, rollback lineage | ForgeDeploy | PostgreSQL, encrypted and locked Terraform remote state | Plan hash and approval recorded |
| Evidence records and objects | ForgeForensics | Append-only store; local dev vault; S3 versioning and Object Lock in a separate evidence account | Separate writer and reader identities |
| Custody records and cases | ForgeForensics | Tamper-evident store | Case-scoped authorization |
| Provenance graph | ForgeForensics | PostgreSQL adjacency first | ClickHouse or Neo4j only with measured need |
| Diagnostic telemetry | ForgeObserve | Metrics and trace backends with bounded retention and cardinality | Not evidence |
| Subscriptions, entitlements, usage metering | Control-plane billing module (`services/billing` only if an ADR justifies it) | PostgreSQL | Server-authoritative; see [ADR-0010](docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) |
| Secrets | Secret manager or local ignored environment | Never in databases, evidence, logs or clients | Brokered, scoped, short-lived |
| Public website content | `apps/website` | Static content in the repository | No customer data |

## 9. Tenancy

- **Identity-derived tenancy.** The tenant of every request, event and record is derived from authenticated identity. User-supplied IDs and event payloads are never treated as authorization.
- **Enforced at every boundary:** API authorization, database queries and constraints, queue subjects and streams, cache keys, object storage prefixes, evidence records and search indexes.
- **Role model:** organization, project, environment and case roles, combined with RBAC and ABAC policies, MFA, SSO and service accounts. Billing RBAC is tenant-scoped.
- **Credentials never cross tenant boundaries.** Backends, MCP connectors and deployment credentials are scoped per tenant and per run.
- **Local individual mode** is a single-tenant configuration of the same model, not a separate code path with weaker checks.
- **Platform is a scope, not a tenant.** Platform staff are platform principals in a separate realm. No tenant identifier, tenant role or token claim confers a platform permission, and no platform role, including Platform Owner, has standing access to customer content; support uses consent-based delegated access grants (FR-IDN-009, FR-ADM-012; Implemented in 3C, accepted for development only).
- **Managed execution tenancy.** The initial policy is one ephemeral provider VM per active run, never reassigned across tenants; a shared-kernel container is not a tenant boundary (Planned 9C).
- **Verification:** cross-tenant isolation and a permission matrix are part of the Phase 3 exit gate and are retested in Phase 13.

## 10. Deployment views

| Environment | Shape |
|---|---|
| Local development (macOS) | Website dev server now; later Docker Compose for PostgreSQL, NATS and supporting services; portable native components with mock tests |
| Local Linux lab (`agentforge-lab`) | Linux-native compilation and authorized eBPF and isolation tests only; no persistent platform deployment |
| AWS testbed (Phase 9, with approval) | EC2 via reviewed Terraform plan, budget alerts, idle teardown |
| AWS enterprise target | CloudFront and WAF, load balancer, private VPC subnets, EKS (after validated isolation) or EC2 execution pools, ECR, RDS PostgreSQL, Redis as needed, NATS, Secrets Manager, workload IAM roles, CloudTrail, KMS, separate evidence account |
| Managed execution fleet (Phase 9C, each environment with its own owner approval) | One ephemeral provider VM per active run in a separate execution account; ARM64 first; no environment exists or is approved |

## 11. Related documents

- [docs/architecture/overview.md](docs/architecture/overview.md): C4-style views, planes, lifecycle and evidence flows
- [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md): trust domains, identities and residual risks
- [docs/architecture/module-map.md](docs/architecture/module-map.md): module and sub-module map
- [docs/architecture/managed-execution.md](docs/architecture/managed-execution.md): managed cloud execution (Planned, Phase 9C)
- [docs/security/platform-administration.md](docs/security/platform-administration.md): platform roles, action classes and privileged access (API Implemented in 3C, accepted for development only; console Planned, Phase 11C)
- [docs/adr/README.md](docs/adr/README.md): ADR index, in particular [ADR-0006 polyglot stack](docs/adr/ADR-0006-polyglot-stack.md), [ADR-0007 evidence semantics and integrity](docs/adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008 native Linux target and validation lab](docs/adr/ADR-0008-native-linux-target-and-validation-lab.md) and [ADR-0010 commerce, entitlements and billing boundary](docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md)
- [docs/security/threat-model.md](docs/security/threat-model.md): threat model
- [docs/api/conventions.md](docs/api/conventions.md): API and event conventions
- [docs/srs/SRS-AF-001.md](docs/srs/SRS-AF-001.md): requirements
- [ROADMAP.md](ROADMAP.md): when each component is built
