# SRS-AF-001: AgentForge Software Requirements Specification

| Field | Value |
|---|---|
| Document ID | SRS-AF-001 |
| Version | 0.7 |
| Status | Draft. Foundation, ForgeSensor and evidence-contract areas finalized in Phase 0B; version 0.3 adds ten work tracking and team collaboration requirements, which Daniel approved on 2026-12-07 (DEC-0B-17); version 0.4 adds the ForgeSensor portable-core requirements of Phase 1A; version 0.5 adds three project-management requirements from the Film V2 back-port (FR-LIF-013, FR-WAP-005, FR-WAP-006), which Daniel approved on 2026-12-07 (DEC-WEB-02); version 0.6 adds the ForgeSensor file and network metadata requirements of Phase 1C (FR-SEN-024 to FR-SEN-028, NFR-SEN-011, NFR-PRV-003); version 0.7 adds the four requirements of Phase 1E, which Daniel scheduled on 2026-12-08 (DEC-1C-27; FR-SEN-029 to FR-SEN-031 for slice 1E-1 and the conditional FR-SEN-032 for slice 1E-3); approval of the whole document as version 1.0 (OD-01) is still open |
| Date | 2026-12-08 |
| Product | AgentForge |
| Owner | Daniel Amoako Kodua, J-Wise Tech Solutions |
| Classification | Internal, proprietary |
| Authoritative sources | [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0 (engineering constitution); owner-provided master initialization prompt Revision 2.0 |
| Traceability | [`docs/traceability/matrix.md`](../traceability/matrix.md) |

> **Status note.** This SRS describes the approved target product. It is not a statement that any capability exists. Phase 0A (public website, `apps/website`, with design tokens in `packages/ui`) is merged. Phase 0B (engineering foundation: native build, the portable `forge-sensor` core, the sensor event contract and the eBPF environment check) is implemented on a feature branch and awaits hosted CI and owner review. Phase 1A (the portable ForgeSensor core: wire layout, parser, normalizer, sequencing, queue, pipeline, health and configuration, tested with a mock source) is implemented on a feature branch stacked on 0B and awaits hosted CI and owner review. No eBPF program, live capture or service exists. Every other requirement is **Planned**. The current status of each requirement is recorded only in the traceability matrix, and a status may be raised only with evidence.

## Contents

1. [Purpose](#1-purpose)
2. [Scope](#2-scope)
3. [Definitions, acronyms and conventions](#3-definitions-acronyms-and-conventions)
4. [References](#4-references)
5. [Stakeholders and user classes](#5-stakeholders-and-user-classes)
6. [Product perspective and surfaces](#6-product-perspective-and-surfaces)
7. [Operating environments](#7-operating-environments)
8. [Constraints](#8-constraints)
9. [Assumptions](#9-assumptions)
10. [Functional requirements](#10-functional-requirements)
11. [Nonfunctional requirements](#11-nonfunctional-requirements)
12. [Data classification, retention and privacy](#12-data-classification-retention-and-privacy)
13. [Verification approach and phase gates](#13-verification-approach-and-phase-gates)
14. [Open owner decisions](#14-open-owner-decisions)
15. [Requirement summary](#15-requirement-summary)
16. [Revision history](#16-revision-history)

## 1. Purpose

This document specifies the functional and nonfunctional requirements of AgentForge, a proprietary AI software engineering, cloud delivery, DevSecOps, observability and digital forensic readiness platform owned by J-Wise Tech Solutions. It turns the approved product direction in `CLAUDE.md` into identifiable, prioritized and verifiable requirements so that:

- every phase and subphase prompt in [`prompts/`](../../prompts/PHASE-INDEX.md) can cite the requirements it implements;
- every implementation and test can be traced back to a requirement in the [traceability matrix](../traceability/matrix.md);
- the owner can approve, change or reject requirements explicitly, with a revision history.

Intended readers: the product owner, Claude Code sessions that implement phases, reviewers, and later security and legal reviewers.

## 2. Scope

### 2.1 Product scope

AgentForge helps individuals and organizations design, implement, review, test, deploy, operate, secure and investigate software through governed AI workflows. Its differentiator is forensic readiness by design: the platform can correlate a human task, model invocation, agent tool action, code revision, build artifact, deployment and runtime event with independently collected evidence and explicit uncertainty.

The product includes:

- client surfaces: public website, Forge CLI, Forge Extension (VS Code), Forge IDE (Code - OSS based), Forge Web, customer portal, public docs site;
- the control plane: identity, tenancy, authorization, projects, lifecycle, approvals, policy, model gateway, agent orchestration (ForgeCore, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, ForgeBrowser, ForgeArtifacts);
- the execution plane: ForgeRuntime backends, ForgeTerminal, ForgeMCP and Git integration, ForgeDeploy;
- the forensic plane: ForgeSensor, ForgeForensics, evidence vault, provenance graph, investigation;
- security and operations: ForgeShield, ForgeObserve, automations, enterprise controls;
- commercial operations: entitlements, billing, metering, release distribution, public documentation, status and support.

### 2.2 Document scope

This version (0.3) covers every approved area at the level needed to plan and trace work. Phase 0A website requirements are specified in full detail because they are being implemented now. Requirements for later phases are complete in intent but will be refined, without removing obligations, in the phase prompts and in later SRS revisions. Phase 0B finalizes this document as version 1.0 after owner review.

### 2.3 Out of scope

- A `research/` directory, thesis material or academic evaluation work. Product engineering only.
- Forking, embedding or depending on OpenHands, Cursor or any other competing agent platform as the product engine. Claude Code builds AgentForge but is not its runtime.
- Any use of the existing Hostinger KVM 4 VPS (a live Coolify production host). It is excluded from AgentForge entirely.
- Legal advice, legal admissibility guarantees, compliance certification or perfect attribution claims.
- Production deployment, paid infrastructure, live billing, domain purchase or public launch without explicit owner approval.
- A standalone project management product. Work tracking and team collaboration exist only as part of the engineering lifecycle and its surfaces (FR-LIF-007 to FR-LIF-013, FR-WAP-004 to FR-WAP-006, FR-EXT-004), and they connect to the team's existing issue tracker (FR-AUT-006). Capabilities such as iteration planning, Gantt charts, time tracking or portfolio management are not specified and need an owner decision first (OD-16).

### 2.4 Current state (2026-12-07)

| Item | State |
|---|---|
| Repository | Private `officialjwise/AgentForge` (transferred from `J-Wise-Tech-Solutions/AgentForge` on 2026-12-07, [ADR-0013](../adr/ADR-0013-repository-hosting-personal-account.md); J-Wise Tech Solutions remains the product owner), default branch `main` |
| Phase 0A | Public website (`apps/website`) and shared design tokens (`packages/ui`) merged ([PR #1](https://github.com/officialjwise/AgentForge/pull/1), [PR #2](https://github.com/officialjwise/AgentForge/pull/2)); owner design review recorded in the decision log |
| Phase 0B | Root CMake build with presets and vcpkg, the portable `native/forge-sensor` core (event types, fixture loader, mock event source, GoogleTest suite), the sensor process event contract v1 (draft) in `packages/contracts` with a contract drift check, `scripts/verify-ebpf-env.sh` with its tests, and native CI jobs: merged through [PR #3](https://github.com/officialjwise/AgentForge/pull/3) (`7afebdb`, 2026-12-07) after hosted CI passed on its exact head |
| Phase 1A | ForgeSensor portable core (six interfaces, wire layout v1 and parser, pipeline, health, mock library with fault plan, fuzz harnesses, benchmarks) and process event contract 1.1 and health contract 1.0: merged through [PR #5](https://github.com/officialjwise/AgentForge/pull/5) (`844ccf4`, 2026-12-07) after hosted CI passed on its exact head |
| Services, eBPF programs, evidence integrity | Not present; Phase 1 and later: **Planned** |
| Linux validation lab | Operational. Repository code was built and tested there as a non-root user (Linux compile-only and environment inventory; no BPF program loaded); see [`docs/evidence/phase-0b/README.md`](../evidence/phase-0b/README.md) |

## 3. Definitions, acronyms and conventions

### 3.1 Terms

| Term | Meaning |
|---|---|
| Approval | A recorded human (or authorized role) decision bound to an exact action or artifact revision; a preview is not an approval |
| Artifact | A versioned project record (SRS, design, wireframe, preview, test report, trace) with ID, revision, status and content hash |
| Backend | An execution target registered through the `BackendAdapter` contract: local, Docker, self-hosted VM/remote server or managed cloud sandbox |
| Case | A scoped investigation container that groups evidence, custody records, findings and reports |
| Collector | An enrolled ForgeSensor instance or other evidence source with its own identity |
| Concept preview / Illustrative demo | A clearly labeled mock UI, demo or fixture that does not represent a live system |
| Evidence | A record produced or acquired for forensic purposes under the evidence contract; distinct from diagnostic telemetry and from workflow history |
| Entitlement | A server-computed right of a tenant or seat to use a feature or quantity, derived from plan and subscription state |
| Gate | A checkpoint that requires recorded evidence and, where stated, owner or role approval before work proceeds |
| Lab | The dedicated local Linux validation VM `agentforge-lab` on the owner's Mac (see [section 7](#7-operating-environments)) |
| Mock / synthetic | Data or behavior produced by fixtures or test doubles; always labeled and never presented as live |
| Observed / corroborated / inferred / unknown | Confidence labels for provenance relationships: directly recorded by a trusted source; supported by independent sources; derived by method without direct observation; not determinable |
| Phase / subphase | A delivery unit with an ID from the [phase index](../../prompts/PHASE-INDEX.md) (0A, 0B, 1 to 14, subphases such as 1A or 14C) |
| Policy decision | A deterministic evaluation that permits or denies an action before execution |
| Run, task, step, attempt | A run executes a task; a task consists of steps; each try of a step is an attempt with its own ID |
| Tenant | The top-level isolation boundary for customer data, identities and resources |
| Workspace | A tenant-scoped execution area with a checked-out repository, scratchpad, artifacts and checkpoints |

### 3.2 Acronyms

ABAC (attribute-based access control), ADR (architecture decision record), BTF (BPF Type Format), CO-RE (compile once, run everywhere), CSP (Content Security Policy), DLQ (dead-letter queue), eBPF (extended Berkeley Packet Filter), IdP (identity provider), KMS (key management service), MCP (Model Context Protocol), MFA (multi-factor authentication), OIDC (OpenID Connect), PKCE (Proof Key for Code Exchange), PTY (pseudo-terminal), RBAC (role-based access control), RPO/RTO (recovery point/time objective), SBOM (software bill of materials), SLO (service level objective), SLSA (Supply-chain Levels for Software Artifacts), SSRF (server-side request forgery), STRIDE (spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege), TOCTOU (time of check to time of use), WCAG (Web Content Accessibility Guidelines).

### 3.3 Requirement conventions

- **IDs.** `FR-<AREA>-NNN` for functional requirements, `NFR-<AREA>-NNN` for nonfunctional requirements, `CON-NNN` for constraints and `ASM-NNN` for assumptions. Areas are listed in [section 15](#15-requirement-summary). IDs are never reused; a withdrawn requirement keeps its ID with status "Withdrawn" in the revision history.
- **Subject.** Every statement uses "The system shall". Within an area, "the system" means the component named in that area's introduction (for example, in the WEB area it means the public website application `apps/website`).
- **Priority.** **Must**: required for the stated phase gate. **Should**: expected unless a documented reason and owner acceptance defer it. **Could**: optional, implemented only when justified.
- **Phase.** The phase or subphase that owns delivery. Cross-cutting requirements name the phase that establishes them; they continue to apply in every later phase.
- **Verification.** **Test** (automated or scripted test with recorded result), **Inspection** (review of code, configuration or documents), **Demonstration** (recorded execution of a workflow), **Analysis** (measurement or reasoning with recorded method and data).
- **Acceptance criterion.** The observable condition that must hold. A requirement is not complete because a UI or file exists.
- **Status vocabulary** (used in the matrix, not in this SRS): **Planned**, **In progress**, **Implemented**, **Verified**, **Blocked**. Validation results use PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE.
- **Numbers.** A numeric target in this SRS is a target, never a measured result. Where a target cannot be justified before measurement, the requirement says "target set after measurement in Phase X".

## 4. References

| Reference | Location |
|---|---|
| Engineering constitution, Revision 2.0 | [`CLAUDE.md`](../../CLAUDE.md) |
| Traceability matrix | [`docs/traceability/matrix.md`](../traceability/matrix.md) |
| API and event conventions, evidence contract draft | [`docs/api/conventions.md`](../api/conventions.md) |
| Threat model v0.1 | [`docs/security/threat-model.md`](../security/threat-model.md) |
| ADR index | [`docs/adr/README.md`](../adr/README.md) |
| Architecture overview, trust domains, module map | [`docs/architecture/overview.md`](../architecture/overview.md), [`trust-domains.md`](../architecture/trust-domains.md), [`module-map.md`](../architecture/module-map.md) |
| Website site map and customer journey | [`docs/commerce/site-map.md`](../commerce/site-map.md), [`docs/commerce/customer-journey.md`](../commerce/customer-journey.md) |
| Entitlements and billing plan | [`docs/commerce/entitlements-and-billing.md`](../commerce/entitlements-and-billing.md) |
| Release distribution plan | [`docs/commerce/release-distribution.md`](../commerce/release-distribution.md) |
| Public documentation boundary | [`docs/commerce/public-docs-boundary.md`](../commerce/public-docs-boundary.md) |
| Design brief, brand, accessibility, performance budget | [`docs/design/design-brief.md`](../design/design-brief.md), [`brand-guidelines.md`](../design/brand-guidelines.md), [`accessibility-plan.md`](../design/accessibility-plan.md), [`performance-budget.md`](../design/performance-budget.md) |
| Linux validation | [`docs/operations/linux-validation.md`](../operations/linux-validation.md) |
| Phase 0A evidence | [`docs/evidence/phase-0a/README.md`](../evidence/phase-0a/README.md) |
| Phase index and prompts | [`prompts/PHASE-INDEX.md`](../../prompts/PHASE-INDEX.md) |
| WCAG 2.2 | https://www.w3.org/TR/WCAG22/ |
| W3C PROV-DM | https://www.w3.org/TR/prov-dm/ |
| RFC 8785 JSON Canonicalization Scheme | https://www.rfc-editor.org/rfc/rfc8785 |
| NIST SP 800-201 (forensic readiness), SP 800-86 | https://doi.org/10.6028/NIST.SP.800-201 , https://doi.org/10.6028/NIST.SP.800-86 |

## 5. Stakeholders and user classes

### 5.1 Stakeholders

| Stakeholder | Interest | Role for this SRS |
|---|---|---|
| Product owner (Daniel Amoako Kodua) | Product direction, scope, approvals, commercial and brand decisions | Final authority; approves this SRS and every phase gate |
| J-Wise Tech Solutions | Ownership of the proprietary product and its commercial operation | Legal entity for licensing, commerce and releases |
| Implementing Claude Code sessions | Clear, verifiable scope per phase | Implement and trace requirements; never mark work complete without evidence |
| Reviewers (human, and later independent agent reviewers) | Correctness, security, maintainability | Verify acceptance criteria and gate evidence |
| Legal and tax reviewers (to be appointed by owner) | Licensing, terms, privacy, payments | Approve legal texts, pricing, compliance statements |
| Future customers and their users | Trustworthy, governed engineering platform | Represented through the user classes below |

### 5.2 User classes

| User class | Description | Primary surfaces | Authority notes |
|---|---|---|---|
| Website visitor | Prospective customer or evaluator | Public website, public docs | Anonymous; no data collected in Phase 0A |
| Software engineer | Builds, fixes, reviews and tests code with agents | CLI, Extension, IDE, Web | Scoped workspaces and branches; approvals per policy |
| Product owner (customer) | Defines goals, approves requirements | Web, IDE | Approves requirements and lifecycle gates |
| Designer | Designs flows, wireframes and tokens | Web, IDE | Approves design artifacts where assigned |
| Architect | Designs systems, data and APIs, writes ADRs | Web, IDE, Extension | Approves architecture gates where assigned |
| QA engineer | Tests, reproduces, verifies acceptance | CLI, Web, IDE | Test workspaces; no production writes |
| Engineering manager | Oversees projects, budgets and approvals | Web | Budget and approval authority per role |
| DevOps/SRE | Plans infrastructure, deploys, operates, rolls back | CLI, Web | Short-lived environment grants and approvals |
| Security analyst | Runs authorized scans, triages findings | Web, CLI | Explicit authorized scope only |
| Incident responder | Handles incidents, creates cases | Web, CLI | Case creation; containment only with scoped approval |
| Authorized forensic investigator | Queries evidence, reconstructs timelines, prepares reports | Web, CLI (verifier) | Read-only case scope; export approval required |
| Organization administrator | Manages members, roles, SSO, policies, retention | Web, customer portal | Administrative scope within the tenant |
| Billing administrator | Manages plan, seats, invoices and spend limits | Customer portal | Billing RBAC, separate from engineering roles |
| J-Wise internal operator | Release metadata, support, billing reconciliation | Internal administration surface | Least privilege, every action audited |

## 6. Product perspective and surfaces

### 6.1 Context

```mermaid
flowchart TD
    V["Website visitor"] --> WS["Public website (apps/website)"]
    U["CLI / Extension / Forge IDE / Forge Web"] --> API["API gateway and identity"]
    CPRT["Customer portal / docs site"] --> API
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
    E --> VLT["Evidence integrity, custody and protected vault"]
    E --> G["Forensic correlation and provenance graph"]
    G --> I["Investigation API and reports"]
    I --> U
    CP --> BIL["Entitlements and billing module"]
    BIL --> PAY["Payment provider (hosted checkout)"]
```

The diagram is logical. It does not require every box to be deployed independently. The public website has no connection to the control plane in Phase 0A.

### 6.2 Planes and trust domains

| Plane | Contents | Trust note |
|---|---|---|
| Control plane | Identity, tenancy, tasks, orchestration, approvals, policy, model gateway, entitlements | Control-plane identity is not proof of OS execution |
| Execution plane | Isolated workspaces, terminals, browsers, builds, deployments | Agent-produced evidence is untrusted until corroborated |
| Telemetry plane | Diagnostic metrics, logs and traces | May be sampled; never a substitute for evidence |
| Forensic plane | Acquisition, integrity, custody, correlation, investigation | Independent of agents; collectors protected from monitored workloads |
| Public plane | Website, public docs, status, release downloads | Holds only approved public content (class C0) |

Trust domains are detailed in [`docs/architecture/trust-domains.md`](../architecture/trust-domains.md) and the [threat model](../security/threat-model.md).

### 6.3 Product surfaces

| Surface | Planned location | Audience | First phase | Status (2026-12-06) |
|---|---|---|---|---|
| Public website | `apps/website` | Visitors | 0A (integration 14A) | In progress |
| Forge CLI | `apps/cli` | Engineers, automation | 6F | Planned |
| Forge Web | `apps/web` | Organization users | 11A | Planned |
| Forge Extension (VS Code) | `apps/vscode-extension` | Engineers | 11B | Planned |
| Forge IDE (Code - OSS based) | `apps/desktop-ide` | Engineers | 12A | Planned |
| Customer portal | `apps/customer-portal` | Account and billing users | 14C | Planned |
| Public docs site | `apps/docs-site` | Public | 14B | Planned |
| Internal administration surface | Bounded control-plane module (location decided in 14C) | J-Wise operators | 14C | Planned |

### 6.4 Logical modules

| Module | Responsibility | Default implementation | Planned location | First phase |
|---|---|---|---|---|
| ForgeSensor | Native runtime acquisition, workload identity, bounded buffering, loss and health reporting | C++20 userspace, restricted C eBPF, libbpf | `native/forge-sensor` | 1 |
| ForgeForensics | Normalization, hashing and signatures, preservation, correlation, timeline, custody, verification | C++ core, TypeScript API, Python assistance | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine`, `services/evidence-api` | 2 |
| ForgeIdentity / control plane | Users, tenants, organizations, membership, service identities, MFA, SSO, authorization | Keycloak or approved OIDC provider; TypeScript (NestJS, Fastify) | `services/api-gateway`, `services/identity` | 3 |
| ForgeRuntime and ForgeTerminal | Backends, workspaces, quotas, isolation, real process execution | Go, Docker, Linux VMs | `services/sandbox-manager` | 4 |
| ForgeMCP | MCP gateway, first-party servers, approvals | TypeScript official MCP SDK, selected Go | `services/mcp-gateway`, `mcp-servers/*` | 5 |
| ForgeCore (gateway, harness, memory, index, test, browser) | Agent runtime, state, context, models | Python, official provider SDKs; TypeScript/Playwright browser worker | `services/model-gateway`, `services/agent-orchestrator`, `agents/*` | 6 |
| ForgeArtifacts | Versioned artifacts, previews, approvals | TypeScript and Python | `services/agent-orchestrator` (bounded module) | 7 |
| ForgeShield and investigation | Scanning, findings, cases, reports | C++/Go/Python adapters | `services/investigation` | 8 |
| ForgeDeploy | Builds, registry, promotions, rollback | Go, Terraform, GitHub Actions | `services/deployment`, `infrastructure/*` | 9 |
| ForgeObserve and automations | Telemetry, dashboards, scheduler, webhooks | OpenTelemetry, Prometheus, Grafana; TypeScript/Go | `infrastructure/monitoring`, `services/automation` | 10 |
| Commerce (entitlements and billing) | Plans, subscriptions, entitlements, metering | Bounded control-plane module ([ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md)) | Control-plane module; `services/billing` only if justified | 14C |

## 7. Operating environments

| Environment | Role | Status | Constraints |
|---|---|---|---|
| Owner workstation | Apple M2 MacBook Pro, ARM64, 8 logical CPUs, 8 GiB RAM, macOS 26.5.1; VS Code and local Claude Code; authoritative working copy for all components | Available (owner-reported) | Keep builds lightweight; portable and mock tests only; no fake macOS kernel collector |
| Claude Code on the web | Initial foundation, documentation, prompts, website, unprivileged builds and tests | Available for this session | Kernel privileges unverified; no production access; cannot reach the lab |
| Local Linux lab `agentforge-lab` | VirtualBox Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPU, 2048 MiB RAM, 30 GiB disk, user `officialjwise`, NAT `127.0.0.1:2222` to guest port 22, SSH alias `agentforge-lab`; snapshot `AgentForge-Lab-Baseline-v1` | Operational and validated per owner-provided transcripts (2026-12-06); two out-of-repository eBPF smoke tests reported passing | Linux-native compilation and live kernel tests only; one build job by default (at most two); no automatic snapshot restore; reachable only from the owner's Mac |
| GitHub-hosted CI | Nonprivileged builds and tests; Linux compile-only native jobs | Website CI in Phase 0A; native jobs Planned (0B) | No privileged runner; no live kernel tests; least-privilege tokens |
| AWS | Approved cloud integration, staging and evidence vault | Planned (Phase 9) | Separate accounts; explicit budget and deployment approval |
| Customer desktops | Forge IDE, CLI and Extension on macOS (ARM64, and x64 where validated), Windows and Linux | Planned (Phases 11 to 14) | Declare supported targets honestly |
| Customer Linux hosts | ForgeSensor targets | Planned (Phase 1 onward) | Validated 6.x kernels; Linux 5.15+ is only a candidate floor; x86-64 live support unverified |
| Website runtime | Next.js production build served locally at `http://localhost:3000` for review | In progress (0A) | No external deployment without separate owner approval |
| Hostinger KVM 4 (Coolify) | Existing production host running other applications | **Excluded** | Never accessed, probed, configured or deployed to by AgentForge work |

The two lab smoke tests are owner-reported historical reference evidence for an out-of-repository experiment (`~/agentforge-lab-tests/ebpf-smoke/`). They are not repository test evidence and do not show that the AgentForge sensor exists. CO-RE relocation, x86-64 live support, active BPF LSM enforcement, other hooks, load tests and nested virtualization remain unverified.

## 8. Constraints

| ID | Constraint | Source |
|---|---|---|
| CON-001 | AgentForge is proprietary, all rights reserved (final license text pending owner/legal review). No public repository, public packages, public contributions or change of repository visibility. | CLAUDE.md sections 0, 10, 12 |
| CON-002 | No `research/` directory or thesis material in the repository. | CLAUDE.md section 0 |
| CON-003 | The existing Hostinger KVM 4 Coolify production host is excluded: no SSH, probing, package installation, configuration change, CI runner, deployment or telemetry collection. | CLAUDE.md section 4 |
| CON-004 | No paid resources, public deployment, domain purchase, live billing, real charges, payment account creation, production change or public release without explicit owner approval. | CLAUDE.md sections 0, 1 |
| CON-005 | No real secrets in Git, chat, client bundles, logs, fixtures or evidence; `.env.example` with placeholders only when needed. | CLAUDE.md section 0 |
| CON-006 | The approved polyglot stack in CLAUDE.md section 4 applies; deviations require an ADR ([ADR-0006](../adr/ADR-0006-polyglot-stack.md)). | CLAUDE.md section 4 |
| CON-007 | Exact versions pinned in lockfiles and manifests once verified; no floating `latest`; owner approval for copyleft, restrictive or paid dependencies. | CLAUDE.md sections 4, 12 |
| CON-008 | Code - OSS is the only approved upstream editor foundation. No fork or embedding of OpenHands, Cursor or another competing agent platform; no Microsoft or Cursor branding or assets. | CLAUDE.md sections 0, 1 |
| CON-009 | Live Linux kernel validation runs only in the authorized isolated lab (`agentforge-lab`) or a future owner-approved environment. Cloud sessions and hosted CI cannot reach the lab. | CLAUDE.md section 4 |
| CON-010 | The owner workstation has 8 GiB RAM: builds stay lightweight, one native build job by default, heavy stacks are not run concurrently. | CLAUDE.md section 4 |
| CON-011 | Phases run in the approved order (0A, 0B, 1 to 14) with refinements recorded in ADRs; each phase stops for owner review; no automatic progression. | CLAUDE.md section 11 |
| CON-012 | Public content must be accurate: no fabricated customers, testimonials, metrics, benchmarks, certifications, availability or domains. | CLAUDE.md section 1 |
| CON-013 | Development delivery follows the standing merge authorization: eligible PRs only, after inspecting diff, head SHA, reviews, conflicts and CI; no force-push, history rewriting, self-approval of required reviews or protection bypass. | CLAUDE.md section 0 |
| CON-014 | No custom cryptographic primitives; OpenSSL natively and provider-managed KMS for production keys. | CLAUDE.md section 4 |
| CON-015 | Prices, currencies, quotas, trial durations, taxes, payment provider, merchant jurisdiction and legal policies require owner approval and provider eligibility review, including Ghana-based business settlement. | CLAUDE.md section 1 |
| CON-016 | Legal documents are drafts until owner/legal review. No claims of legal admissibility, perfect attribution, compliance certification or SLA before independent validation. | CLAUDE.md sections 1, 8, 9 |
| CON-017 | Model IDs, capabilities, context windows and pricing are discovered from provider documentation and configuration at implementation time, never hard-coded from assumptions. | CLAUDE.md section 5 |
| CON-018 | Native code uses the C++20 baseline (`CMAKE_CXX_STANDARD 20`, no compiler extensions). C++23 features need a recorded toolchain check on every supported compiler first; C++20 named modules need an ADR. | CLAUDE.md section 4; [ADR-0006](../adr/ADR-0006-polyglot-stack.md) |

## 9. Assumptions

Assumptions are not requirements. If an assumption proves false, the affected requirements are re-planned and the change is recorded in [`docs/planning/decisions.md`](../planning/decisions.md).

| ID | Assumption | Impact if false |
|---|---|---|
| ASM-001 | The owner is available to review each phase boundary and to make the decisions in [section 14](#14-open-owner-decisions). | Phases stop at their gates until decisions are made |
| ASM-002 | The private GitHub repository and GitHub Actions remain available for source control and nonprivileged CI within the owner's plan (usage limits not verified). | CI moves to local scripted checks; merges wait |
| ASM-003 | `agentforge-lab` remains available as documented. | Live Linux gates are recorded as BLOCKED; portable work continues |
| ASM-004 | The owner has Anthropic and Google API access for Phase 6A onward; no key is used before that phase is authorized. | Model gateway is tested with mocks only; live smoke tests BLOCKED |
| ASM-005 | AWS is the first cloud provider; account, region and budget are not yet confirmed. | Phase 9 cannot start |
| ASM-006 | A payment provider eligible for a Ghana-based business can be found. | Phase 14C checkout and the Phase 14 commercial gate are BLOCKED |
| ASM-007 | Apple and Windows code-signing credentials can be obtained later with owner approval (these are paid programs). | Affected desktop targets stay labeled unavailable |
| ASM-008 | Ubuntu 24.04 LTS with a 6.x kernel is representative of the first customer Linux targets. | Kernel support matrix is extended before release |
| ASM-009 | Keycloak or another OIDC provider is acceptable for identity (decided in Phase 3B). | Identity ADR revisited |
| ASM-010 | English is the initial content language; localization comes later. | The typed content model keeps copy separate from layout (FR-WEB-006, FR-BRD-006) |
| ASM-011 | The public production origin (domain) is unknown and will be configured later. | The website keeps a configurable origin and private-preview indexing rules (FR-WEB-027, FR-WEB-028) |
| ASM-012 | Customers accept that forensic coverage is limited to authorized, scoped workloads and stated hooks. | Product messaging and docs make the limits explicit |
| ASM-013 | `agentforge-lab` keeps its recorded baseline: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, about 2 GiB RAM, 30 GiB disk, the toolchain in [`docs/operations/linux-validation.md`](../operations/linux-validation.md). | Lab results are re-recorded against the new baseline before they are cited |
| ASM-014 | GitHub-hosted Linux runners expose `/sys/kernel/btf/vmlinux`. Not verified: the CI runner preflight artifact records the actual result, and nothing in 0B depends on it. | Compile-only CI for Phase 1B generates no `vmlinux.h` on the runner and uses a reviewed alternative |

## 10. Functional requirements

Columns: **ID**, **Requirement**, **Pri** (priority), **Phase**, **Verif.** (verification method), **Acceptance criterion**.

### 10.1 Public website (WEB)

In this area "the system" means the public commercial website `apps/website` (package `@agentforge/website`, Next.js App Router, TypeScript strict, Tailwind CSS v4, tokens from `packages/ui`). Source: CLAUDE.md section 1, "Phase 0A, public website first". Route paths are defined in [`docs/commerce/site-map.md`](../commerce/site-map.md); this SRS fixes the required entry points and behavior, not URL spellings. Phase 0A is not a product launch and grants no permission to deploy externally.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-WEB-001 | The system shall provide the public commercial website as a separate application in `apps/website`, distinct from the authenticated Forge Web workspace (`apps/web`), with no dependency on authenticated APIs, customer data or private engineering documentation. | Must | 0A | Inspection | `apps/website` imports nothing from `apps/web`, `services/*` or private `docs/` content and contains no API client or credentials; confirmed in the 0A PR review. |
| FR-WEB-002 | The system shall render a home page containing: primary navigation; a hero with provisional original positioning and "Explore product" and "Preview experience" actions; a concise explanation of the full software lifecycle; an original Forge IDE concept preview; an interactive synthetic agent workflow; contextual sections for CLI, IDE, agents, cloud, DevSecOps, evidence/provenance and enterprise controls; a pricing/early-access preview; an FAQ; a final call to action; and a comprehensive footer. | Must | 0A | Test, Demonstration | A Playwright test on the home route finds each listed section by accessible heading or landmark; screenshots at the four review widths are stored with the Phase 0A evidence. |
| FR-WEB-003 | The system shall provide primary navigation with Product, Agents, Developers/Docs, Enterprise and Pricing entries, a Sign in action and an early-access call to action, with a mobile menu at narrow widths. | Must | 0A | Test | At about 1440 px all entries are visible links; at about 390 px a menu button exposes `aria-expanded`, opens and closes the menu, Escape closes it and focus returns to the button. |
| FR-WEB-004 | The system shall provide navigable entry points for: product/features (agents, IDE, CLI, web/cloud, lifecycle, DevSecOps, forensic readiness); agents; IDE, CLI and cloud; security and forensics; enterprise; pricing and plan comparison; downloads; documentation and getting started; changelog; blog/resources; support/contact; trust, security and privacy; legal terms and third-party notices; and service status. Related entry points may share a route. | Must | 0A | Test, Inspection | The route map in `docs/commerce/site-map.md` assigns every entry point to a route; a Playwright test visits every route, receives HTTP 200 and finds exactly one `h1`. |
| FR-WEB-005 | The system shall give every route substantive explanatory content and represent unfinished capabilities with an explicit status and a useful explanation, never as empty or boilerplate pages. | Must | 0A | Inspection, Test | An automated check of rendered HTML finds no "lorem ipsum" or "TODO" text; content review of every route is recorded in the 0A PR. |
| FR-WEB-006 | The system shall source capability, plan, platform and status information from a typed content model in which every capability carries an availability status from a closed set, and shall not present any product capability as available, implemented or verified unless the traceability matrix records that status with evidence. | Must | 0A | Test | A Vitest test validates all content entries against the type and asserts that in Phase 0A no product capability other than the website itself has a status beyond Planned or In progress. |
| FR-WEB-007 | The system shall label every mock UI, product preview, demo, terminal or IDE illustration and fixture as "Concept preview" or "Illustrative demo", visibly without interaction and in the accessible name or description of the preview region. | Must | 0A | Test | Component tests assert the visible label for each preview component; a Playwright check asserts every preview region on every route contains a label. |
| FR-WEB-008 | The system shall implement the interactive agent workflow demonstration (requirements, architecture, implementation, test, review, deployment, monitoring) using only local UI state and bundled synthetic fixtures, without network requests or any claim of a live backend. | Must | 0A | Test | A Playwright test advances through every stage by keyboard and pointer, asserts the stage content changes, and records no request other than same-origin static assets. |
| FR-WEB-009 | The system shall present an evidence timeline/provenance visualization as an illustrated differentiator, labeled illustrative, with copy stating that the website performs no forensic collection and that the visualization does not depict real events. | Must | 0A | Test, Inspection | Rendered text contains the illustrative label and the no-collection statement. |
| FR-WEB-010 | The system shall list planned download targets (Forge IDE, Forge CLI and Forge Extension; macOS ARM64, macOS x64 where validated, Windows and Linux, as declared in `docs/commerce/release-distribution.md`) in an unavailable state, and shall provide no download link, installer file, package manager command or install script until signed artifacts exist and the owner approves release. | Must | 0A | Test | On the downloads route every target shows an unavailable status, no `href` ends in an installer or archive extension (`.dmg`, `.pkg`, `.exe`, `.msi`, `.deb`, `.rpm`, `.AppImage`, `.zip`, `.tar.gz`, `.vsix`) and no copyable install command is rendered. |
| FR-WEB-011 | The system shall present Free, Pro, Teams and Enterprise as planned working hypotheses with a comparison of intended capabilities, without prices, currencies, quotas, trial durations, discounts or service guarantees unless owner-approved, and without checkout actions. | Must | 0A | Test | On the pricing route no currency symbol or price pattern (for example `$`, `€`, `£`, `GH₵`, `/mo`) appears, no checkout link exists, and each tier is labeled planned. |
| FR-WEB-012 | The system shall make Sign in, Sign up/early access and Contact actions either lead to a functioning owner-approved destination or show an explanation that registration and contact are not yet available. In Phase 0A no approved destination exists, so every such action shall lead to the explanatory state. | Must | 0A | Test | Playwright follows each Sign in, early-access and contact action, asserts the explanatory content is shown and that no external origin is requested. |
| FR-WEB-013 | The system shall not include live forms, inputs that collect personal data, account creation, support submission, billing checkout, newsletter sign-up, or any interaction that pretends a submission succeeded. | Must | 0A | Test, Inspection | Across all routes no `form` with an `action` or submit handler and no `input` of type email, tel or password exists; the build output contains no route handler accepting POST. |
| FR-WEB-014 | The system shall provide a status entry point stating that no monitored service is operating yet, without invented uptime, incident history or component health. | Must | 0A | Test | The status route contains the explanatory statement and no uptime percentage or "operational" indicator. |
| FR-WEB-015 | The system shall publish changelog and blog/resources entries only for real, dated, owner-approved events (for example repository milestones that occurred) or show an explanatory empty state, and shall never fabricate posts, authors or dates. | Must | 0A | Inspection | Each entry in the content model cites a verifiable source (PR, commit or document); review recorded in the PR. |
| FR-WEB-016 | The system shall provide a documentation and getting-started entry point that explains the planned documentation, states that public documentation will be an approved projection of `docs/public` (Phase 14B), and shows no installation or usage commands for unreleased software. | Must | 0A | Test, Inspection | Rendered content contains the statement; an automated check finds no command block referencing unreleased binaries. |
| FR-WEB-017 | The system shall present trust, security, privacy and terms content as drafts pending owner and legal review, clearly labeled non-binding, and shall not claim certifications, compliance attestations, legal admissibility or SLAs. | Must | 0A | Test, Inspection | Each legal and trust route renders a visible draft notice; a scan for certification terms (for example "SOC 2", "ISO 27001", "HIPAA", "GDPR compliant", "SLA") flags every occurrence for review and none is a claim. |
| FR-WEB-018 | The system shall provide a third-party notices entry point listing the licenses of bundled fonts, icons, images and runtime dependencies, consistent with `THIRD_PARTY_NOTICES.md`. | Must | 0A | Inspection | Every asset in `apps/website` and `packages/ui` has a recorded source and license, and the page agrees with `THIRD_PARTY_NOTICES.md`. |
| FR-WEB-019 | The system shall describe planned enterprise capabilities (SSO/OIDC, RBAC/ABAC, audit export, managed cloud, self-hosted and local execution, evidence retention controls) with explicit Planned status and without compliance claims. | Must | 0A | Inspection | Enterprise route review confirms every capability carries a status and no compliance claim. |
| FR-WEB-020 | The system shall not display testimonials, customer or partner logos, user counts, benchmark results, endorsements, awards, unverified availability, or claims that agent output is guaranteed correct. | Must | 0A | Inspection, Test | Content review checklist in the 0A PR; a scan for phrases such as "trusted by", "customers", "users worldwide" and numeric performance claims finds no unverified claim. |
| FR-WEB-021 | The system should provide an accessible FAQ using a native disclosure pattern (`details`/`summary`) or an equivalent ARIA pattern, with answers accurate for the current status. | Should | 0A | Test | A keyboard test toggles each FAQ item; the expanded state is exposed to assistive technology. |
| FR-WEB-022 | The system shall provide a footer with links to all route groups, draft legal pages, third-party notices and the status entry point, and an ownership notice for J-Wise Tech Solutions, without invented addresses, phone numbers, email addresses or social media accounts. | Must | 0A | Inspection, Test | Footer links resolve (FR-WEB-032); review confirms no contact detail the owner has not provided. |
| FR-WEB-023 | The system shall support dark (default) and light themes from `packages/ui` tokens, honor `prefers-color-scheme` on first visit, offer an explicit toggle, persist the choice only in local browser storage, and avoid a visible flash of the wrong theme on load. | Must | 0A | Test | Playwright emulates both color schemes, toggles the theme, reloads and asserts the stored theme is applied without a visible theme change; no cookie is set. |
| FR-WEB-024 | The system shall honor `prefers-reduced-motion: reduce` by disabling non-essential animation, parallax and auto-advancing content, and shall provide a pause control for any motion that starts automatically and lasts more than five seconds. | Must | 0A | Test | With reduced motion emulated, Playwright finds no running non-essential animations and auto-advancing demos do not advance without input. |
| FR-WEB-025 | The system shall be fully operable by keyboard, with a skip link to main content, logical focus order, visible focus on every interactive element, no keyboard traps, and Escape closing menus and dialogs. | Must | 0A | Test | Playwright tabs through each route template: the skip link is first and moves focus to `main`, each focused element shows a visible focus style, and focus never becomes trapped. |
| FR-WEB-026 | The system shall emit for every route a unique title, a meta description, Open Graph and Twitter card metadata and an original social preview image, and a canonical URL only when an owner-approved site origin is configured (private previews emit no canonical link). | Must | 0A | Test | A test enumerates routes and asserts unique non-empty title and description and an `og:image` that resolves to a same-origin asset; with no approved origin configured no canonical link is emitted, and with `NEXT_PUBLIC_SITE_URL` set the canonical link is built from that origin. |
| FR-WEB-027 | The system shall derive canonical, sitemap and social metadata URLs from a single build-time site origin setting that defaults to the local preview origin `http://localhost:3000` when unset, and shall contain no hard-coded production domain. | Must | 0A | Test, Inspection | Builds with the setting unset and set to a test origin produce URLs using that origin; a repository search finds no production domain literal in `apps/website` or `packages/ui`. |
| FR-WEB-028 | The system shall generate `sitemap.xml` from the route registry and a `robots.txt` appropriate to the environment: by default (private preview) `robots.txt` disallows all crawling and every page carries a `noindex, nofollow` robots directive. Indexing shall be enabled only by an explicit setting applied after owner approval of public launch. | Must | 0A | Test | Default build: `robots.txt` contains `Disallow: /`, every page has a `noindex, nofollow` robots meta tag and the sitemap lists every route; a test build with indexing enabled omits the directive. |
| FR-WEB-029 | The system shall make no runtime network request to any origin other than its own: no third-party CDN, remote font, analytics, tracker, tag manager, embedded media, social widget or error-reporting service. | Must | 0A | Test | Playwright records every request while visiting every route in both themes and asserts all request URLs share the site origin. |
| FR-WEB-030 | The system shall set no cookies and collect no personal data. Any future analytics shall be privacy-conscious, consent-based and owner-approved before introduction (Phase 14A). | Must | 0A | Test, Inspection | After visiting every route the browser context holds zero cookies; `apps/website/package.json` contains no analytics or tracking dependency. |
| FR-WEB-031 | The system shall provide branded, accessible not-found and error pages that offer navigation to the main sections and expose no stack traces or internal details. | Must | 0A | Test | An unknown path returns HTTP 404 with the branded page; a forced render error shows the error page without technical details. |
| FR-WEB-032 | The system shall contain no broken internal links or fragment anchors. | Must | 0A | Test | A crawler test follows every internal `href` from every route and asserts HTTP 200 and existing fragment targets. |
| FR-WEB-033 | The system shall lay out correctly at about 1440, 1024, 768 and 390 px viewport widths without horizontal overflow, clipped content or overlapping controls. | Must | 0A | Test, Demonstration | Playwright asserts `document.documentElement.scrollWidth <= window.innerWidth` on every route at each width; screenshots of hero, key sections, pricing, docs/downloads, the mobile menu and both themes are captured and reviewed. |
| FR-WEB-034 | The system shall render without hydration warnings, uncaught exceptions or console errors. | Must | 0A | Test | Playwright collects console errors and `pageerror` events on every route and asserts there are none. |
| FR-WEB-035 | The system shall keep preview fixtures in a website-local module clearly named as fixtures, separate from real product API contracts, and shall not define or import product contracts from `packages/contracts`. | Must | 0A | Inspection | Fixture files live under a fixtures directory or module; no import of `packages/contracts` exists. |
| FR-WEB-036 | The system shall be runnable for owner review with documented commands: `pnpm dev` serving `http://localhost:3000`, `pnpm build` for a production build, and a documented command that serves the production build locally. | Must | 0A | Demonstration | The commands run on a clean checkout and are recorded with exit codes in `docs/evidence/phase-0a/README.md`. |
| FR-WEB-037 | The system's Phase 0A delivery shall include recorded evidence: exact commands and exit codes for lint, typecheck, build, unit and Playwright tests; screenshots at the four review widths including both themes and the mobile menu; automated accessibility results and documented manual gaps; at least one documented visual refinement pass based on actual screenshots; and an explicit BLOCKED entry for any gate that could not run. | Must | 0A | Inspection | [`docs/evidence/phase-0a/README.md`](../evidence/phase-0a/README.md) contains each item or a BLOCKED entry with its reason; no gate is reported PASS without an artifact. |
| FR-WEB-038 | The system shall, in Phase 14A, be integrated with real identity sign-in, plan selection and sandbox checkout, signed downloads, approved public documentation, status and support, replacing concept previews with verified product assets while keeping honest labels on anything unverified. | Must | 14A | Test, Demonstration | Phase 14A gate evidence shows each integration working against sandbox services; any remaining preview is labeled. |

### 10.2 Brand and design system (BRD)

In this area "the system" means the AgentForge brand assets and the shared design token package `packages/ui` (package `@agentforge/ui`), and from Phase 11A the shared component library. See [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) and [`docs/design/brand-guidelines.md`](../design/brand-guidelines.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-BRD-001 | The system shall provide an original AgentForge wordmark and simple vector mark as SVG with a written design rationale, not derived from Linear, Cursor, Microsoft or any other third-party mark, and marked provisional until owner approval. | Must | 0A | Inspection | Assets exist in the repository with rationale in `docs/design/brand-guidelines.md`; owner brand approval is recorded as pending in `docs/planning/decisions.md`. |
| FR-BRD-002 | The system shall provide design tokens as framework-neutral CSS custom properties and a typed TypeScript export covering color (dark and light), typography, spacing, radius, shadow, motion and breakpoints, using semantic roles (surface, text, accent, border, focus, status). | Must | 0A | Test | A Vitest test asserts the CSS and TypeScript exports define the same token names and both themes define every semantic color role. |
| FR-BRD-003 | The system shall keep `packages/ui` independent of Next.js, React and the marketing site so that Forge Web, the customer portal, the docs site, extension webviews and Forge IDE can reuse it. | Must | 0A | Inspection, Test | `packages/ui/package.json` declares no framework runtime dependency and no file imports from `apps/*`. |
| FR-BRD-004 | The system shall define motion tokens with reduced-motion equivalents and focus-ring tokens that meet the non-text contrast target of NFR-WEB-002 in both themes. | Must | 0A | Test | Token tests confirm a reduced-motion value for every motion token and focus-ring contrast of at least 3:1 against adjacent surfaces. |
| FR-BRD-005 | The system shall document brand guidelines (mark usage, clear space, color, typography, iconography, voice and tone favoring plain, accurate language, do and don't examples) and record the source and license of every font, icon and image. | Must | 0A | Inspection | `docs/design/brand-guidelines.md` covers each topic; `THIRD_PARTY_NOTICES.md` lists the license of every external asset. |
| FR-BRD-006 | The system shall extend the tokens into an accessible shared component library for Forge Web, the customer portal, the docs site, extension webviews and Forge IDE contributions, with dark and light themes, keyboard support and localization readiness. | Must | 11A | Test | Component tests and automated accessibility scans pass for each shared component in both themes. |

### 10.3 ForgeSensor (SEN)

In this area "the system" means ForgeSensor (`native/forge-sensor`) and its Linux validation tooling. Portable code builds and tests on macOS; Linux-only code sits behind explicit platform targets; live kernel results come only from the authorized lab (see [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md) and [`docs/operations/linux-validation.md`](../operations/linux-validation.md)). Results are always reported separately as portable/mock, Linux compile-only, environment inventory, live eBPF attach/event/detach and backend isolation.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-SEN-001 | The system shall provide `scripts/verify-ebpf-env.sh` whose default mode is a non-root, read-only inventory (no installs, sudo, network requests, mounts, attachment or file generation) reporting OS, kernel, architecture, `/sys/kernel/btf/vmlinux` readability, clang/LLVM and its BPF backend, C/C++ compilers, CMake, Ninja, pkg-config, libbpf, libelf and bpftool with `available`, `missing`, `unsupported` or `not_verified` statuses and meaningful exit codes, separating portable readiness from kernel readiness; plus an explicit lab-only `--generate-vmlinux` mode that writes `vmlinux.h` only to a designated build directory and records kernel, BTF hash and generator version. | Must | 0B | Test | Script tests cover missing tools, missing BTF, unsupported platform, output path safety, failure cleanup and exit codes; the default mode is shown to write nothing outside its report. |
| FR-SEN-002 | The system shall provide a portable C++20 library with explicit `EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver` and `HealthReporter` interfaces that builds and passes tests on macOS and Linux without kernel access. | Must | 1A | Test | Portable targets build with the CMake presets and GoogleTest suites pass on macOS and in Linux compile-only CI. |
| FR-SEN-003 | The system shall provide a mock `EventSource` emitting deterministic synthetic events labeled synthetic in every record, and shall refuse to enable the mock source in a production configuration. | Must | 1A | Test | Tests assert each mock event carries the synthetic source type; a production-profile configuration with the mock source fails to start with an explicit error. |
| FR-SEN-004 | The system shall manage resources with RAII, move-only handles, bounded queues, explicit error types, cancellation and graceful shutdown, with no raw owning pointers. | Must | 1A | Inspection, Test | Configured clang-tidy ownership checks pass; shutdown tests release all handles under AddressSanitizer and LeakSanitizer. |
| FR-SEN-005 | The system shall provide a Linux eBPF adapter built from restricted C CO-RE programs and a libbpf userspace loader with bpftool-generated (or verified) skeletons, compiled only by explicit Linux targets, using a `vmlinux.h` generated for the target kernel inside a build directory and selecting the matching BPF target architecture rather than hard-coded x86 definitions. | Must | 1B | Test, Demonstration | Linux compile-only CI builds the adapter for ARM64 and x86-64; in `agentforge-lab` the program loads, attaches and detaches, with results recorded against the exact commit SHA. |
| FR-SEN-006 | The system shall capture process exec and exit events with PID plus process start time, parent, boot ID, UID and cgroup/container identity, and shall record on every event the monotonic timestamp, boot identity, per-stream sequence number, collector ID and kernel capability report. | Must | 1B | Test | A lab integration test runs a known synthetic workload and finds its exec and exit events with every field populated or explicitly null with a reason. |
| FR-SEN-007 | The system shall parse kernel records through a stable, versioned event layout with bounds checking and validation, rejecting and counting malformed records. | Must | 1B | Test | A libFuzzer harness over the parser runs in CI without crashes; malformed fixtures are rejected and counted. |
| FR-SEN-008 | The system shall detect attach failures and unsupported hooks, expose a degraded mode with explicit status, and fail closed rather than silently substituting synthetic events. | Must | 1B | Test | With a simulated attach failure the collector reports degraded status and an unsupported-hook record, and emits no synthetic events in the live stream. |
| FR-SEN-009 | The system shall run the eBPF loader with the minimum capabilities required (`CAP_BPF` and `CAP_PERFMON` where sufficient), justify any broader capability such as `CAP_SYS_ADMIN`, isolate the privileged loader from unprivileged processing where possible, and elevate only the narrow loader or test command. | Must | 1B | Inspection, Test | The capability set is documented per hook; the lab test runs with exactly that set; compilation and unit tests run as a non-root user. |
| FR-SEN-010 | The system shall restrict collection to allowlisted cgroups or workspaces and capture only selected file metadata and network connection metadata for authorized workloads, never command secrets, raw file content or network payloads, and shall label coverage as limited to the observed hooks. | Must | 1C | Test | Lab tests show events only from the allowlisted synthetic cgroup; payload marker strings in fixtures never appear in captured records; the coverage report lists the hooks in use. |
| FR-SEN-011 | The system shall attribute events to workspace and run identity through `WorkloadResolver`, handle PID reuse and process/container churn using PID plus start time and boot ID, and distinguish build/test workloads from deployed workloads. | Must | 1D | Test | PID reuse and rapid container churn fixtures attribute every event correctly or mark it `unknown`. |
| FR-SEN-012 | The system shall transport events through a bounded buffer and, where required, a durable encrypted spool with bounded disk, using TLS or mTLS with an enrolled collector identity, acknowledgments, reconnect with backoff, sequence-gap tracking, deduplication, an explicit loss and backpressure policy, heartbeats, drop counters and reporting of configuration version and binary digest, without blocking the kernel path. | Must | 1D | Test | Disconnect/reconnect, restart, queue overflow and gap tests show counted loss, no duplicates at the sink after dedupe, and heartbeats carrying drop counters. |
| FR-SEN-013 | The system shall provide a portable `EventSource` interface and a mock implementation that replays versioned synthetic fixture files deterministically, in file order, labeling every event with the `source_kind` of its fixture and never inventing events. | Must | 0B | Test | GoogleTest suites on macOS and Linux show that two replays of the same fixture produce identical event sequences and that the mock emits exactly the records the fixture contains. |
| FR-SEN-014 | The system shall load fixture files by validating every record against the sensor event contract and reporting each violation with its line number, field and a stable error code, within bounded line, record and error counts; an invalid record is never silently skipped. | Must | 0B | Test | Every invalid fixture produces exactly the (line, field, code) list in the shared `expectations.json`, in C++ and in TypeScript. |
| FR-SEN-015 | The system shall define the kernel-to-userspace record layout as a versioned, fixed-size, little-endian C header shared by C and C++ (with compile-time size and offset assertions) and shall parse records only through a bounds-checked parser that copies fields after validating length, size, magic, version, type, reserved bits, padding, string termination and flags, rejecting each malformed record with one stable, append-only error code. | Must | 1A | Test | Unit tests cover every rejection code and boundary length; the layout compiles as C and as C++ with all assertions; a libFuzzer harness and the corpus replay test run without findings. |
| FR-SEN-016 | The system shall normalize parsed records into the process event contract (version 1.1) with explicit `null` for unknown values (empty command name, cgroup 0, unknown parent, unknown UTC), shall take `source_kind` only from the source, and shall never emit the exec filename, command-line arguments or environment. | Must | 1A | Test | Normalizer tests cover each field rule; a privacy test plants marker strings in the filename, an argv-like region and the command-name tail and finds none in event or health output; the golden stream validates against the schema. |
| FR-SEN-017 | The system shall provide typed identifiers (boot ID, process key of PID, start time and boot ID, cgroup ID) and a clock abstraction that keeps monotonic time separate from UTC, reports UTC and the mapping uncertainty as unknown rather than zero when they cannot be determined, and never lets a UTC jump change monotonic order or sequence numbers. | Must | 1A | Test | Clock tests cover skew, UTC jumps, boot change, overflow and the full signed 64-bit RFC 3339 range; ID tests cover parsing, formatting and hashing. |
| FR-SEN-018 | The system shall number accepted events per stream `(collector_id, boot_id, stream_epoch)` starting at 1, increasing by one, never wrapping (exhaustion fails the stream), and shall classify observed numbers as in order, gap, duplicate, out of order, stale or invalid with bounded memory per stream and a bounded number of streams. | Must | 1A | Test | Sequencer and tracker unit tests, including exhaustion and forgotten ranges; a property test over 200 seeds shows the tracker's counters always account for every observation. |
| FR-SEN-019 | The system shall pass events from the producer to the sink through a bounded queue with an explicit overflow policy (`drop_newest`, `drop_oldest` or `block_with_timeout`), count every discard, drain on shutdown until a deadline and count what remains, start a new stream epoch on restart and on boot change, and keep stage counters that always reconcile. | Must | 1A | Test | Queue and pipeline tests for every policy, drain deadline, restart, boot change, sink failure and overflow (seen downstream as gaps); property tests show queue conservation and counter reconciliation under random faults. |
| FR-SEN-020 | The system shall publish health snapshots (health contract v1.0) with state, degraded reasons derived from counters, hook reports (`attached`, `unsupported`, `failed`, `not_attempted`) and reconciled stage counters, periodically and on state changes, without letting a failing reporter stop collection. | Must | 1A | Test | Health tests compare a degraded snapshot byte for byte with the golden fixture, which validates against the schema in Vitest; pipeline tests cover periodic reports and lost reports. |
| FR-SEN-021 | The system shall load sensor configuration from a strict, size-bounded JSON document that rejects unknown keys, duplicate keys, wrong types and out-of-range values with a JSON path and a stable error code, and shall refuse the mock source under the production profile. | Must | 1A | Test | Configuration tests cover each error class and the production refusal; a libFuzzer harness runs over the configuration parser. |
| FR-SEN-022 | The system shall provide, only as a separate test library, a mock source driven by a deterministic, seeded fault plan (malformed, dropped, duplicated and burst records, PID reuse, clock skew, boot change and start failure) whose output depends only on the fixture and the plan. | Must | 1A | Test | Mock source tests show identical output for identical fixture and plan and the expected effect of each fault; production code does not link the mock library. |
| FR-SEN-023 | The system shall attribute processes to workloads through `WorkloadResolver`, with a static cgroup-to-workload map and an optional cgroup allowlist, treating events outside the allowlist as out of scope (counted as filtered, never as loss) and marking in-scope but unmapped processes `unknown`. | Must | 1A | Test | Resolver and pipeline tests show filtered counts for out-of-scope cgroups, `unknown` for unmapped ones and the synthetic workload ID only for workloads configured as synthetic. |
| FR-SEN-024 | The system shall report, for allowlisted cgroups only, file open, unlink and rename operations as file events (file event contract v1.0) with the process key, the thread ID, the directory descriptor number, the path as requested (never resolved, at most 255 bytes, marked when truncated), the open flags, the mode and the result (`ok` or the errno name), and shall not read or carry file content or the descriptor a successful open returned. | Must | 1C | Test, Demonstration | Parser, normalizer and golden-file tests pass on macOS and Linux; a lab run reports every step of the synthetic workload's manifest, including failed operations with their errno, with the workload's process key. |
| FR-SEN-025 | The system shall report, for allowlisted cgroups only, outbound TCP connections as network events (network event contract v1.0: connect, established, close) with addresses, ports, family, the two states, an address scope and the socket cookie, attributing every transition after the connect through a bounded map filled at connect time and never to the task that happens to be running. | Must | 1C | Test, Demonstration | A lab run reports the workload's loopback connections, a refused connection included, with the connecting process's key on every event; transitions of untracked sockets are counted as unattributed and not reported. |
| FR-SEN-026 | The system shall apply a versioned path redaction policy (ordered prefix rules with the actions `verbatim`, `prefix_only` and `drop_event`; a default of `prefix_only` or `drop_event`; no hashing) before a file event reaches a queue, a sink, a log or a health record, shall carry the policy version on every file event, shall count dropped events, and shall refuse to start with an invalid policy. | Must | 1C | Test | Unit tests cover each action, rule order, the default and invalid policies; a lab run shows a verbatim, a prefix-only, a redacted and a dropped path, with the drop counted. |
| FR-SEN-027 | The system shall publish a coverage report, in the capability report and in health, that lists every file and network operation with a status (`attached`, `failed`, `unsupported`, `not_applicable`, `not_attempted`), the open mode in force and the operations that are never observed. | Must | 1C | Test | Unit tests build the report per architecture; a lab run's capability report and summary carry the same coverage, with the legacy calls `not_applicable` on aarch64. |
| FR-SEN-028 | The system shall let the configuration set each hook group (process always on; file and network `off`, `optional` or `required`, default `off`) and the file open mode (`all` or `write_intent_only`), shall fail the start closed when a required group cannot load or attach, and shall report an unavailable optional group as degraded while the other groups run. | Must | 1C | Test | Configuration tests accept and reject the new keys; Linux tests without privileges show a required group failing the start closed. |
| FR-SEN-029 | The system shall report, for allowlisted cgroups only, inbound TCP connections that an in-scope process takes from a listening socket (`accept`, `accept4`) as network events with the accepting process key, the thread ID, the socket identity, the local and peer address and port, the family and the result of the call, shall keep the accept of a process distinct from the passive establishment of a connection by the kernel, and shall read no payload. | Must | 1E (1E-1) | Test, Demonstration | A lab run with a loopback listener inside the allowlisted cgroup reports successful and failed accepts with the accepting process; a listener outside the cgroup produces no event; no payload marker appears. |
| FR-SEN-030 | The system shall report, for allowlisted cgroups only, `connect` calls on UDP sockets as network events with the peer address and port, the family and the result, shall never label them as a TCP connection or as established, shall report unconnected sends and receives as not observed, and shall read no datagram. | Must | 1E (1E-1) | Test, Demonstration | A lab run reports a connected UDP socket over loopback, a peer change and a failed call; the coverage report lists unconnected UDP as not observed; no payload marker appears. |
| FR-SEN-031 | The system shall report the result of a `connect` call of an in-scope process (success, in progress for a non-blocking socket, or the errno) as the outcome of that system call, distinct from the socket's TCP state, and shall never derive an errno from a TCP state change. | Must | 1E (1E-1) | Test, Demonstration | A lab run reports a successful connect, a refused connect with its errno and a non-blocking connect in progress; the TCP state events of the same socket are unchanged from the network event contract 1.0. |
| FR-SEN-032 | Conditional (slice 1E-3; not scheduled for implementation until the descriptor identity and resolved file identity architectures of slice 1E-2 are accepted, the overhead of the hooks is measured and a privacy review is done, each confirmed by the owner): the system shall report, for allowlisted cgroups only, read and write operations on files as metadata (the operation, the requested and completed byte counts and the result, per descriptor identity, aggregated where the accepted design says so), shall mark an unknown file identity as unknown, and shall never read file content or a read or write buffer. | Could | 1E (1E-3, conditional) | Test, Demonstration | Defined by the accepted 1E-2 ADRs; at least: synthetic files show partial operations, end of file, errors and descriptor reuse, the calls and mechanisms not covered are listed as not observed, and no content marker appears. |

### 10.4 ForgeForensics (FOR)

In this area "the system" means ForgeForensics: the portable C++ evidence engine (`native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine`), the development vault and the offline verifier. See [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-FOR-001 | The system shall serialize evidence envelopes canonically (a versioned deterministic encoding or RFC 8785 JSON canonicalization, as decided in ADR-0007) and compute domain-separated SHA-256 hashes. | Must | 2A | Test | Golden test vectors produce identical canonical bytes and hashes on macOS and Linux builds. |
| FR-FOR-002 | The system shall sign evidence batches and manifests with keys held in KMS or an enrolled collector mechanism (never in the evidence database), verify signatures at ingestion, and support key rotation, explicit revocation and verification of historical evidence after rotation. | Must | 2A | Test | Batches signed with a rotated-out key still verify; batches signed with a revoked key after its revocation time are rejected. |
| FR-FOR-003 | The system shall maintain per-source ordered hash chains with predecessor references and periodic externally anchored checkpoints, and shall handle late and duplicate events without rewriting signed chains. | Must | 2B | Test | Insertion, deletion and reordering within a chain are detected; duplicates are recorded as duplicates; late events append with their original timestamps. |
| FR-FOR-004 | The system shall provide append-only ingestion that rejects invalid signatures, schema violations and tenant mismatches between the authenticated source and the record, recording every rejection. | Must | 2B | Test | Wrong-tenant, invalid-signature and malformed fixtures are rejected with typed reasons and audit records. |
| FR-FOR-005 | The system shall provide a local development vault, documented as having weaker guarantees than the production vault, that stores raw and derived artifacts separately, with derived records referencing original hashes and transformation versions. | Must | 2B | Test, Inspection | Raw objects are byte-identical after derivation; derived records reference them by hash and transformation version. |
| FR-FOR-006 | The system shall record chain-of-custody events (acquisition, transfer, verification, access, derivative creation, case association, export, hold and release, approved disposition) with actor, time, reason, scope, source and destination, hashes and signatures in a tamper-evident log. | Must | 2B | Test | Custody verification detects an altered entry; every vault operation in tests produces a custody record. |
| FR-FOR-007 | The system shall build a W3C PROV-inspired provenance graph of entities, activities and agents with typed edges (`used`, `generated`, `associated`, `deployed_as`, `observed_by`, `derived_from`), each labeled `observed`, `corroborated`, `inferred` or `unknown` with supporting evidence IDs, method and version, and confidence. | Must | 2C | Test | Graph fixtures produce the expected labeled edges; an edge without supporting evidence cannot be labeled `observed`. |
| FR-FOR-008 | The system shall reconstruct deterministic timelines with explicit partial ordering and clock uncertainty, without assuming global timestamp order, showing competing explanations and missing evidence, and shall report sequence gaps, heartbeat absence and missing anchors as possible omission, not as proof of completeness. | Must | 2C | Test | Clock-skew and gap fixtures yield timelines with uncertainty intervals and gap annotations; repeated runs give identical output. |
| FR-FOR-009 | The system shall provide an offline verification CLI that checks canonical form, hashes, signatures, chains, checkpoints and manifests without network access or an LLM, and shall demonstrate ingest, preserve, verify and reconstruct end to end with live ForgeSensor events from the authorized lab. | Must | 2C | Test, Demonstration | The verifier passes on untouched exports and fails on each controlled alteration; the lab end-to-end run is recorded against the exact commit. |

### 10.5 Evidence contract (EVD)

In this area "the system" means the evidence contract and its validators in `packages/contracts` (JSON Schema) and `packages/protobuf` where applicable. The draft field list is in [`docs/api/conventions.md`](../api/conventions.md#9-evidence-contract-v1-draft-field-list). Version 1 is formalized in Phase 2A before implementation depends on it.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-EVD-001 | The system shall define evidence contract version 1 with `schema_version` and a globally unique `evidence_id`, versioned with explicit compatibility rules; a draft schema and a synthetic fixture are produced together with the canonicalization and hashing rules they depend on (re-scoped from Phase 0B, REC-0B-01). | Must | 2A | Test, Inspection | The draft schema and fixture exist in `packages/contracts`, the fixture validates, its `content_hash` is computed by the 2A canonicalization rules, and the field list matches `docs/api/conventions.md`. |
| FR-EVD-002 | The system shall derive `tenant_id` on every evidence record from the authenticated identity of the submitting source or principal, never from the event payload, and reject records whose payload tenant conflicts. | Must | 2A | Test | An ingestion test with a forged payload tenant is rejected and audited. |
| FR-EVD-003 | The system shall record source and ordering fields: source ID and type, collector identity and version, event type, source sequence, boot ID, stream epoch, and predecessor hash or checkpoint reference. | Must | 2A | Test | Schema validation requires these fields, nullable only where the contract marks them nullable. |
| FR-EVD-004 | The system shall record `event_time_utc`, `observed_time_utc`, `ingest_time_utc`, monotonic time with boot identity where available, clock source and an explicit time uncertainty value. | Must | 2A | Test | A fixture with unknown event time stores null plus an uncertainty reason, never a substituted timestamp. |
| FR-EVD-005 | The system shall record actor and workload identity with resolution method; session, task, run, step, trace and span IDs where known; policy decision and approval IDs; and resource references (repository, commit, build, image digest, deployment, cloud account, region). | Must | 2A | Test | Correlation fixtures populate each field; unknown values are null. |
| FR-EVD-006 | The system shall record payload classification, redacted normalized metadata, a raw evidence object reference only when authorized, content hash, signature with key ID or signed-batch reference, provenance confidence and coverage/error indicators, keeping transport authentication, hash integrity and source authenticity as separate fields. | Must | 2A | Test, Inspection | Schema review confirms the separate fields; tests show raw references absent without authorization. |
| FR-EVD-007 | The system shall treat a null evidence field as unknown and never populate fields with guessed or default values. | Must | 2A | Test | Validators reject sentinel values (for example zero timestamps or placeholder IDs) in fixtures. |
| FR-EVD-008 | The system shall define the sensor process event contract version 1 (draft) as a JSON Schema in `packages/contracts`, with an explicit `source_kind` (`synthetic_fixture`, `mock` or `live_kernel`), a process key of PID, process start time and boot ID that survives PID reuse, boot and stream identity, per-stream sequence numbers, monotonic time kept separate from UTC, 64-bit values as canonical decimal strings, and `null` meaning unknown. | Must | 0B | Test | The schema compiles in strict draft 2020-12 mode; every valid fixture validates and every fixture record is `synthetic_fixture`; C++ and TypeScript readers agree on every valid and invalid fixture. |

### 10.6 Identity and control plane (IDN)

In this area "the system" means the TypeScript control-plane API (`services/api-gateway`, `services/identity`) with PostgreSQL persistence, following [`docs/api/conventions.md`](../api/conventions.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-IDN-001 | The system shall provide a strict TypeScript control-plane API on NestJS with the Fastify adapter, with versioned REST routes and OpenAPI contracts from which typed clients are generated. | Must | 3A | Test | The contract drift check passes, the generated client compiles, and every route is under a version prefix. |
| FR-IDN-002 | The system shall persist control-plane data in PostgreSQL through explicit reviewed migrations with constraints, documented rollback or forward-fix plans, and restore testing. | Must | 3A | Test | Migration tests run against a disposable database in CI, including rollback or forward-fix paths. |
| FR-IDN-003 | The system shall return typed stable error codes, assign correlation IDs, propagate trace context, write redacted structured logs, expose health and readiness endpoints, and publish domain events through a transactional outbox. | Must | 3A | Test | Tests assert error `code` values, a request ID on every response, no secrets in logs, and outbox rows committed atomically with state changes. |
| FR-IDN-004 | The system shall authenticate users through OIDC (Keycloak or another approved provider) with PKCE for public clients, supporting session refresh, logout, MFA through the identity provider and enterprise SSO. | Must | 3B | Test | Integration tests with a disposable identity provider cover login, refresh, logout and expired or tampered tokens. |
| FR-IDN-005 | The system shall model users, tenants, organizations, projects, memberships and roles, and service/workload identities separate from human identities. | Must | 3B | Test | API tests create each entity; service identities are refused on human-only endpoints. |
| FR-IDN-006 | The system shall authorize every request server-side with RBAC and ABAC policies, derive the tenant from the authenticated identity, and enforce tenant scope at API, storage, queue and cache boundaries; user-supplied IDs never grant access. | Must | 3B | Test | The authorization matrix test suite passes; cross-tenant requests return not-found without disclosing existence. |
| FR-IDN-007 | The system shall provide an evidence API with case-scoped, read-only-by-default access and audited reads and exports. | Must | 3B | Test | Access is possible only within assigned cases and every read produces an audit record. |
| FR-IDN-008 | The system shall share one OIDC identity across website, customer portal, IDE, CLI and cloud, provide secure browser-based desktop authorization for CLI and IDE, and expose an entitlement-check interface that later phases implement (no billing logic in Phase 3). | Must | 3B | Test, Inspection | A CLI authorization test obtains a token without the CLI handling the user's password; the entitlement interface exists with a test double. |

### 10.7 Runtime and backends (RUN)

In this area "the system" means ForgeRuntime (`services/sandbox-manager` and worker adapters). Linux-specific isolation is validated only in the authorized lab, never on the Coolify production host.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-RUN-001 | The system shall define a common `BackendAdapter` contract for registration, capability report, health, create/resume/cancel run, workspace lifecycle, streamed events, artifact references, resource limits and cleanup. | Must | 4A | Test | A contract test suite runs against every adapter, including a test double. |
| FR-RUN-002 | The system shall manage workspace and run lifecycles with explicit states, distinguishing disconnect from cancel and terminate, reconciling status after reconnect, and applying idle TTL and quota cleanup. | Must | 4A | Test | State machine tests cover every transition; a disconnect does not cancel a run; idle workspaces are cleaned after the TTL. |
| FR-RUN-003 | The system shall allow local execution only with explicit workspace authorization and least privilege, presenting trusted local execution as opt-in with visibly different guarantees. | Must | 4A | Test, Demonstration | The local adapter refuses paths outside the authorized workspace; clients show a local-trust indicator. |
| FR-RUN-004 | The system shall run untrusted code by default in an isolated per-run sandbox: non-root, read-only root filesystem where compatible, resource quotas, hard timeouts, egress denied by default except approved destinations, no host Docker socket, no host mounts beyond the workspace and no ambient cloud credentials. Container boundaries alone are not treated as sufficient for hostile code. | Must | 4C | Test | Lab isolation tests show denied egress, no Docker socket, a non-root UID, enforced quotas and timeout termination. |
| FR-RUN-005 | The system shall broker secrets as short-lived scoped credentials injected per run and never copy secrets between backends or workspaces. | Must | 4C | Test | Credentials expire, are absent after the run ends, and do not appear in workspace snapshots. |
| FR-RUN-006 | The system shall enroll self-hosted and remote backends with mutual authentication, treat a remote URL as untrusted until verified, prevent SSRF and private-network access from untrusted managed backends, rotate certificates, and report capabilities honestly (including unverified VM, microVM and gVisor isolation) without silent isolation downgrade. | Must | 4D | Test | Enrollment with a forged certificate fails; unverified isolation is reported as unsupported; SSRF fixtures are blocked. |
| FR-RUN-007 | The system shall switch backends without losing project context and never silently migrate a running task, secrets or workspace; migration requires an explicit authorized checkpoint with hash verification, preserved original run IDs and new attempt lineage. Workspace and run identity shall map to ForgeSensor workload identity, with offline or unsupported sensor modes reported. | Must | 4D | Test | A backend switch test preserves run history and lineage; a sensor mapping test links a run to observed events or reports unsupported coverage. |
| FR-RUN-008 | The system could add Kubernetes (EKS) and gVisor-based execution backends only after coverage and isolation testing on a suitable environment. | Could | 9B | Test | Coverage inside and outside the sandbox is measured and gaps are surfaced before the backend is offered. |

### 10.8 ForgeTerminal (TRM)

In this area "the system" means the ForgeTerminal Go execution worker and its streaming channel.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-TRM-001 | The system shall execute commands as real OS processes in the selected sandbox through argv-based invocation by default, with an explicit shell mode only when requested and permitted, never simulating output. | Must | 4B | Test | Shell-injection fixtures have no effect under argv invocation; shell mode requires an explicit flag that is recorded in the run. |
| FR-TRM-002 | The system shall separate persistent PTY sessions from noninteractive jobs, run each in its own process group, terminate descendants on stop, timeout or cancel, and record exit code or signal, duration, stdout/stderr references and truncation. | Must | 4B | Test | Process-tree tests show no surviving descendants; records include exit status, duration and truncation flags. |
| FR-TRM-003 | The system shall bound captured output per stream and per run with explicit truncation markers. | Must | 4B | Test | A fixture that exceeds the limit is truncated with a marker and its original size is recorded. |
| FR-TRM-004 | The system shall stream terminal sessions over an authenticated, per-session authorized channel to an xterm.js client and gate dependency installation by policy, with no unrestricted sudo. | Must | 4B | Test | Unauthenticated stream attempts fail; installation commands without policy approval are denied. |

### 10.9 ForgeMCP (MCP)

In this area "the system" means the ForgeMCP gateway (`services/mcp-gateway`) and first-party MCP servers (`mcp-servers/*`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-MCP-001 | The system shall provide its own MCP gateway built on pinned official MCP SDKs, supporting local stdio and approved remote transports (Streamable HTTP where applicable), capability negotiation, tool/resource/prompt discovery, structured schemas, error normalization, timeouts and cancellation. | Must | 5A | Test | Gateway integration tests with first-party test servers cover discovery, invocation, timeout and cancellation. |
| FR-MCP-002 | The system shall validate and pin tool metadata, schemas and versions of trusted servers, and reject unauthorized tool changes, unsafe URIs, command and path injection and cross-tenant context, treating server responses as data. | Must | 5A | Test | Schema-change, injection and traversal fixtures are rejected and audited. |
| FR-MCP-003 | The system shall authorize remote MCP servers according to the selected MCP specification with OAuth resource and audience validation, never forward arbitrary bearer tokens, and use scoped downstream credentials or brokered grants. | Must | 5A | Test | A token passthrough attempt fails; an audience mismatch is rejected. |
| FR-MCP-004 | The system shall provide first-party MCP servers in this order: filesystem/workspace (restricted roots, symlinks resolved), Git/GitHub, test/build, read-only PostgreSQL, evidence/forensics, AWS read-only discovery (Phase 9), Kubernetes (Phase 9 or later) and integrations (Phase 10B). Write tools are added only after dedicated tests and approval policies, and no privileged connector exposes a raw arbitrary shell. | Must | 5C | Test | Each server has contract tests; write tools are absent until their approval-policy tests exist. |
| FR-MCP-005 | The system shall expose evidence only through read-only scoped queries and redacted exports, with no evidence mutation or deletion tool for AI agents, and database access shall be read-only unless an explicit schema, scope, transaction and authorization are introduced. | Must | 5C | Test | The evidence server exposes no write tool; the database connector rejects mutation statements. |

### 10.10 Git and GitHub (GIT)

In this area "the system" means the Git/GitHub MCP server and GitHub App integration. These rules govern customer repositories and are independent of the AgentForge repository's own development merge policy.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-GIT-001 | The system shall integrate with GitHub through a GitHub App with repository-specific permissions and short-lived installation tokens, keeping user identity and app/agent identity separate. | Must | 5B | Test | Sandbox tests show tokens scoped to the installation's repositories and expiring. |
| FR-GIT-002 | The system shall clone an allowed repository and ref into an isolated worktree, create task branches and reviewable commits, and open or update pull requests carrying requirement IDs, test results, risk notes and provenance. | Must | 5B | Test | A sandbox repository test produces a PR with the required sections. |
| FR-GIT-003 | The system shall enforce branch protection and required human reviews, prevent an agent from approving its own work or bypassing protected branches, and refuse force-push unless an explicit elevated approval enables it. | Must | 5B | Test | Self-approval, protection bypass and force-push attempts are denied and audited. |
| FR-GIT-004 | The system shall bind merges to the expected head SHA and required checks, use only merge, rebase or squash strategies the repository allows, reconcile races, and record the resulting commit SHA, the provider response and pre-squash commit relationships. | Must | 5B | Test | A head change between approval and merge aborts the merge; provenance retains the pre-squash commits. |
| FR-GIT-005 | The system shall verify GitHub webhook signatures, record provider delivery and event IDs, and roll back only through an approved revert or artifact rollback, never by rewriting history. | Must | 5B | Test | Forged or replayed deliveries are rejected; rollback produces a revert commit. |

### 10.11 Policy and approval (POL)

In this area "the system" means the deterministic policy and approval service.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-POL-001 | The system shall pass every externally consequential action through a deterministic, deny-by-default policy decision before execution; no model output or instruction can override policy or grant privileges. | Must | 5A | Test | Policy tests with injected model instructions to escalate privileges result in denial. |
| FR-POL-002 | The system shall bind each approval to the exact action, tool schema and version, normalized arguments, tenant, resource, environment, expiry and a one-time nonce, and re-evaluate policy immediately before execution. | Must | 5A | Test | Replayed, expired, argument-modified and schema-changed approvals are rejected. |
| FR-POL-003 | The system shall provide an approval inbox with separation of duties, requiring a different human or role to approve high-risk changes. | Must | 5A | Test | A requester cannot approve their own high-risk action. |
| FR-POL-004 | The system shall enforce the Ask, Plan, Edit, Agent, Autonomous, Security and Forensics modes as server-side scope sets independent of the client's UI mode. | Must | 5A | Test | A client claiming a broader mode than granted is limited to its granted scopes. |
| FR-POL-005 | The system shall record each policy decision and approval with IDs linked to evidence, fail closed for high-risk actions when policy or evidence prerequisites are unavailable, and log an explicit degraded state for low-risk workflows. | Must | 5A | Test | With the evidence sink unavailable a high-risk action is refused and a low-risk one proceeds with a degraded-state record. |

### 10.12 Model gateway (MOD)

In this area "the system" means the provider-independent model gateway (`services/model-gateway`). This concerns AgentForge's own runtime providers, not the Claude Code models used to build AgentForge.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-MOD-001 | The system shall define a provider-neutral model interface covering streaming, tool calls, structured output, usage, finish reasons, errors, cancellation and capability discovery, with an Anthropic adapter (primary) and a Google Gemini adapter (second) built on official SDKs. | Must | 6A | Test | Adapter conformance tests pass against recorded mock responses for both providers. |
| FR-MOD-002 | The system shall discover model IDs, capabilities, context windows and pricing from provider documentation and configuration rather than hard-coding them, and shall version prompts and tool schemas. | Must | 6A | Inspection, Test | No model ID literal exists outside configuration; prompt and schema versions appear in invocation records. |
| FR-MOD-003 | The system shall keep provider keys only server-side in a secret manager or an ignored local environment, never in an IDE, web bundle, log or customer artifact, and shall support organization-approved bring-your-own-key profiles later. | Must | 6A | Test | Secret scans of client bundles and logs find no key; key retrieval is audited. |
| FR-MOD-004 | The system shall record model ID, provider, run and step IDs, invocation timestamps, token usage, tool calls, approval references and output hashes, storing only observable messages and concise decision summaries, with no hidden chain-of-thought capture. | Must | 6A | Test | Invocation records contain the listed fields; no reasoning-content field is persisted. |
| FR-MOD-005 | The system shall enforce per-tenant and per-run cost quotas, token budgets, concurrency limits, timeouts and bounded retry with backoff; shall not automatically retry ambiguous side-effecting tool calls; and shall make any model fallback visible, policy-approved (especially across providers) and audited. | Must | 6A | Test | Budget exhaustion stops the run in an explicit state; a cross-provider fallback without policy approval is refused. |

### 10.13 ForgeHarness and orchestration (HAR)

In this area "the system" means ForgeHarness, the Python-owned agent loop and durable state machine (`services/agent-orchestrator`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-HAR-001 | The system shall implement a provider-independent agent loop with a tool registry, typed tool input/output schemas, dispatch, context, retries, cancellation, budget enforcement, approval suspension, streaming and recovery, following the execution contract in CLAUDE.md section 5 (inspect, plan, tool request, validate, policy decision, execute, bounded result, state and evidence update, repeat). | Must | 6B | Test | Loop tests with a mock provider complete a scripted task through each contract step. |
| FR-HAR-002 | The system shall implement the durable run state machine `queued`, `planning`, `awaiting_approval`, `running`, `verifying`, `completed`, with `paused`, `failed`, `cancelled` and `needs_attention` paths, persisting state at tool boundaries. | Must | 6B | Test | Transition tests reject illegal transitions; state survives a worker restart. |
| FR-HAR-003 | The system shall give every step an idempotency key, attempt ID, parent task and trace IDs, budget, capability grants, tool call records and artifact references; persist before side effects where possible; reconcile uncertain outcomes after a crash; and never blindly replay a consequential operation. | Must | 6B | Test | Crash-injection tests show no duplicate mutation and reconciled outcomes. |
| FR-HAR-004 | The system shall provide workspace file tools (read, list, search, create, edit, delete) constrained to authorized paths with symlink and traversal protection, atomic edits and diff review, plus process, test, browser, Git/MCP, checkpoint, artifact and user question/approval tools with bounded payloads and timeouts. | Must | 6B | Test | Traversal and symlink-escape fixtures are rejected; edits stay atomic under concurrent-access tests. |
| FR-HAR-005 | The system shall enforce step, token, time, cost, concurrency and output limits, support pause, resume and cancel, and stream progress, tool calls, diffs and actual exit statuses, never private model reasoning. | Must | 6B | Test | Limit tests stop runs at the configured bound; the stream contains no reasoning content. |
| FR-HAR-006 | The system shall treat repository content, fetched pages and tool output as untrusted (including prompt injection), keep any Temporal workflow history distinct from forensic evidence, and evaluate agents with synthetic repositories and seeded issues that measure actual test outcomes, policy adherence, latency and cost rather than model self-assessment. | Must | 6B | Test | Prompt-injection fixtures do not change granted scopes; evaluation reports list measured outcomes. |

### 10.14 ForgeMemory and ForgeIndex (MEM)

In this area "the system" means ForgeMemory (durable state and scratchpad) and ForgeIndex (repository search and symbols).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-MEM-001 | The system shall provide durable session state, structured engineering notes, task plans, checkpoints and bounded context summaries in PostgreSQL with tenant-scoped retrieval, adding pgvector only when justified. | Must | 6C | Test | Retrieval tests never return another tenant's records. |
| FR-MEM-002 | The system shall give each run a tenant-scoped scratchpad for explicit notes, temporary scripts and experiments that is not private chain-of-thought, is not committed to customer Git by default, has secrets redacted and follows retention; runs shall resume from verified checkpoints and the current repository revision without repeating completed actions, and closing an IDE shall not lose a durable run. | Must | 6C | Test | A resume test after client disconnect continues without duplicate actions; scratchpad files are excluded from commits. |
| FR-MEM-003 | The system shall index only authorized workspace content using ripgrep, Tree-sitter and LSP adapters with incremental, revision-aware indexing, honoring ignore and secret exclusions and bounded retrieval. | Must | 6C | Test | Ignored and secret-pattern files are absent from the index; results carry the source revision. |

### 10.15 ForgeTest (TST)

In this area "the system" means ForgeTest, the test discovery, execution and reporting module.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-TST-001 | The system shall discover and run tests through framework-aware adapters for TypeScript/JavaScript, Python, C++ and Go, extensible to other languages. | Must | 6D | Test | Adapter tests run sample suites in each language. |
| FR-TST-002 | The system shall parse native test reports into results that distinguish passed, failed, skipped and unavailable tests, with coverage and failure artifacts, and record the exact command and exit status. | Must | 6D | Test | Parser fixtures for each framework produce correct classifications. |
| FR-TST-003 | The system shall never weaken, skip or delete tests to obtain a pass and shall not equate a command's exit status with complete coverage. | Must | 6D | Test, Inspection | A policy rule flags diffs that delete or skip tests for review; reports show coverage separately from exit status. |

### 10.16 ForgeBrowser and web tools (BRW)

In this area "the system" means the ForgeBrowser worker, web fetch adapters and, later, ForgeComputer.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-BRW-001 | The system shall provide a TypeScript/Playwright browser worker with ephemeral, isolated per-run contexts (Chromium first, Firefox and WebKit optional) supporting navigation, DOM and accessibility inspection, click and type, screenshots, console and network diagnostics, traces, responsive viewports and end-to-end assertions. | Must | 6E | Test | Worker tests exercise each capability against a local test site. |
| FR-BRW-002 | The system shall enforce URL and egress policy with SSRF protection on redirects and DNS resolution, expose authorized application previews only through scoped authenticated forwarding (no public ports by default), and never expose host cookies, sessions, tokens or local files. | Must | 6E | Test | Redirect-to-metadata-address and DNS rebinding fixtures are blocked; contexts start without host state. |
| FR-BRW-003 | The system shall require policy approval for external submissions, account changes and other consequential browser actions, and provide authorized web search, fetch and documentation retrieval through provider adapters whose content is treated as untrusted. | Must | 6E | Test | A submission to an external origin is suspended pending approval. |
| FR-BRW-004 | The system should provide optional ForgeComputer graphical desktop and browser interaction as an isolated, capability-gated adapter with capability reporting and no access to the user's macOS desktop. | Should | 12B | Test, Inspection | The capability report shows the adapter disabled unless enabled; tests show no host desktop access. |

### 10.17 ForgeArtifacts (ART)

In this area "the system" means ForgeArtifacts, the versioned artifact store, renderer and approval binding.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-ART-001 | The system shall store artifacts (SRS, designs, wireframes, previews, tests, traces) as versioned records with ID, revision, status (`draft`, `in_review`, `approved`, `superseded`, `rejected`), content hash, author or agent, related requirement IDs, approvals and timestamps, in private object storage with scoped access and retention. | Must | 7A | Test | Artifact API tests create revisions and verify hashes and status transitions. |
| FR-ART-002 | The system shall render Markdown, sanitized Mermaid/PlantUML, OpenAPI, ERDs and wireframe/design previews on a sandboxed preview origin with restrictive CSP and no control-plane credentials, never executing untrusted HTML in a privileged editor or webview, and shall support responsive Playwright validation of previews with optional visual comparison of approved UI artifacts against rendered pages. | Must | 7C | Test | XSS fixtures inside artifacts do not execute; the preview origin cannot read control-plane cookies or tokens; responsive checks run at the declared viewports. |
| FR-ART-003 | The system shall bind approvals to exact artifact revisions, invalidate dependent approvals when an approved artifact materially changes, keep review history, and show differences and impacted requirements. | Must | 7A | Test | Editing an approved SRS marks dependent design approvals stale. |
| FR-ART-004 | The system should track design choices separately from unconfirmed assumptions in artifacts. | Should | 7A | Inspection | Artifact templates contain distinct decision and assumption sections. |

### 10.18 Software engineering lifecycle (LIF)

In this area "the system" means the lifecycle workflow implemented by ForgeCore, ForgeArtifacts and the specialized agents. The stages and gates below come from CLAUDE.md section 2. FR-LIF-007 to FR-LIF-013 add work tracking and team collaboration on the lifecycle's own records (work items, threads, summaries, handoffs, milestone target dates). They are part of the lifecycle and its existing surfaces, not a separate project management product, and they connect to the team's existing issue tracker through FR-AUT-006.

| Stage | Required deliverables and behavior | Gate |
|---|---|---|
| Discovery | Goals, users, scope, assumptions, constraints, non-goals, risks, success measures and deployment expectations; request missing critical decisions | User accepts brief |
| Requirements | Versioned SRS with functional/nonfunctional IDs, business rules, acceptance criteria, data classification and traceability; backlog and priorities | Approve requirements |
| Design | Architecture, context, container and component views; domain and data model; ERD; API/event contracts; sequence diagrams; tradeoffs and ADRs | Architecture approval |
| UI/UX | User journeys, information architecture, accessible low-fidelity wireframes, high-fidelity previews where appropriate, design tokens, states, responsive layouts, error/empty/loading views | Preview and design approval |
| Infrastructure and security | Environment topology, IAM, threat model, privacy and retention plan, network boundaries, deployment strategy, resource and cost estimates, observability and forensic capture plan | Security and infrastructure approval |
| Implementation planning | Work breakdown, dependencies, milestones, coding standards, test strategy, risks, migration and rollback plans; tasks mapped to requirements | Approve implementation scope |
| Build | Isolated workspace, branch, incremental code, typed contracts, migrations, tests, reviewable diffs and evidence; adapt to project standards | Quality and security gates |
| Review and delivery | Review agents and humans, CI, SAST/SCA/secret scanning, SBOM, artifact provenance, PR with test evidence, branch protections | Required reviewers and checks |
| Deployment | Build once, promote signed digest, show environment, diff, cost and risk, approved rollout, health checks, smoke tests and rollback | Environment-specific approval |
| Operation and investigation | Runtime metrics, alerts, incident triage, evidence acquisition, provenance timeline, case management and remediation PR | Incident and retention policies |

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-LIF-001 | The system shall support a full lifecycle mode with the ten stages and gates in the table above, producing each stage's deliverables as versioned artifacts. | Must | 7 | Test, Demonstration | A lifecycle run produces every stage artifact and records each gate decision. |
| FR-LIF-002 | The system shall not advance past a lifecycle gate without the recorded approval for that gate and shall not generate source, tests or deployable artifacts before the required approvals; a preview is not an approval. | Must | 7 | Test | An attempt to implement before design approval is refused. |
| FR-LIF-003 | The system shall keep requirements, design, implementation and deployment approvals distinct and bound to exact artifact revisions. | Must | 7 | Test | Each approval type has its own record and one cannot satisfy another. |
| FR-LIF-004 | The system shall support focused tasks (bug fix, review, refactor, explain, test, incident) with proportional planning and risk gates, without requiring a full SRS for small changes. | Must | 7 | Test | A focused fix completes with a plan and risk check but no SRS artifact. |
| FR-LIF-005 | The system shall let projects and runs be resumed, cancelled, inspected and exported. | Must | 7 | Test | An export contains artifacts, approvals and run history; a resumed run continues from its checkpoint. |
| FR-LIF-006 | The system shall take an idea to a working test application (frontend and backend) with an approved design before any write, requirement coverage, a secure preview and invalidation of stale approvals. | Must | 7D | Demonstration | Phase 7 exit gate evidence is recorded with the run's artifacts and approvals. |
| FR-LIF-007 | The system shall track the approved backlog and implementation plan as work items in the project. Each work item has an ID, title, type (for example feature, bug, task, review or incident follow-up), priority, state, an assignee that is a project member or an agent role, dependencies, an optional milestone, linked requirement IDs, and links to the artifacts, runs, branches, pull requests, deployments, findings and cases that serve it. Every change is a revision with actor and reason. A work item that an agent creates is a proposal until a member with the required project role accepts it. Reassignment, including when a member leaves the project, is recorded and never transfers permissions. | Must | 7D | Test | An approved implementation plan yields work items whose requirement links match the plan; a dependency cycle is rejected; an agent-created work item stays a proposal until a member accepts it; every change appears in the revision history with actor and reason. |
| FR-LIF-008 | The system shall derive work-item progress from recorded events, not from claims. A work item is done only when its linked acceptance evidence exists: for example a merged pull request whose required checks passed on the merged head, the approvals its gate requires, or passing results from an actual test run. An agent's statement alone never moves a work item beyond review. A member may close a work item without that evidence only with a recorded reason, and the work item then shows as closed without verification. | Must | 7D | Test | A work item linked to a pull request whose required checks failed cannot reach done; an agent's completion message leaves it in review; a manual close shows the actor, the reason and the label "closed without verification". |
| FR-LIF-009 | The system should show, per project and milestone, the state of each requirement and work item derived from linked records, with blocked items and their blockers, pending approvals and open discussion threads. It extends the requirement coverage of FR-LIF-006 from one workflow to the whole project and is included in project exports (FR-LIF-005). | Should | 7D | Test | For a seeded project the rollup equals the states computed from its fixture records; a requirement without linked passing verification never shows as verified. |
| FR-LIF-010 | The system shall provide discussion threads on artifact revisions, work items, runs, diffs and approval requests, with mentions of project members and agent roles. Mentioning an agent role creates a task request that follows the normal planning, policy and approval path with, at most, the mentioning member's scope. An agent's reply is labeled with its role and run ID. Thread content is untrusted input for agents. Edits and deletions keep an audit history, and a thread is visible only to principals who can read its parent record. | Must | 7D | Test | A mention of an agent role starts nothing beyond a task request bounded by the requester's scope; a prompt-injection fixture in a comment changes no grant; a member without read access to a run sees neither its threads nor its mentions; an edited comment keeps its earlier revision in the audit history. |
| FR-LIF-011 | The system should produce summaries of a project, milestone, work item or run, and handoff notes between members, on request or from an automation (FR-AUT-001). A summary is generated in Ask mode with the project's approved model profile, only from records the requesting principal may read. It cites the record behind each statement (work item, run, artifact revision, pull request, approval or evidence ID), is labeled as AI-generated, states gaps and uncertainty, and never changes state, assigns work or approves anything. | Should | 7D | Test | A summary of a seeded project cites only records the requester can read; every statement links to a cited record; a summary run holds no write tool and changes no work item, assignment or approval. |
| FR-LIF-012 | The system should let a member hand off a paused, awaiting-approval or needs-attention run to another member, or take it over when their project role allows it, with a recorded handoff note. The new owner continues with the intersection of the run's original grants and their own permissions; pending approvals stay bound to their original action; both principals count as requesters under FR-POL-003 for the run's approvals; and the run's lineage records both principals. | Should | 7D | Test | After a handoff the run cannot use a scope that the new owner lacks; neither principal can approve the run's high-risk actions; the lineage shows both principals and the handoff note. |
| FR-LIF-013 | The system should let a milestone carry an optional target date. While a target date is set and falls within the project's configured warning window, or has passed, the system shows the milestone as at risk (overdue once the date has passed) when any work item linked to it, or on its dependency path, is not done, has an open blocker or waits for a pending approval, and lists those items as the reasons. The state is derived from recorded state under FR-LIF-008, never forecast by a model, and it is included in the rollup of FR-LIF-009. | Should | 7D | Test | With a fixed clock, the at-risk or overdue state and its listed reasons for a seeded milestone equal those computed from its fixture records; closing the last blocker and merging the last linked pull request with passing required checks clears it; computing the state makes no model call. |

### 10.19 Specialized agents (AGT)

In this area "the system" means the specialized agent roles, which are separate permission profiles, not prompt personas.

| Agent | Responsibilities | Authority boundary |
|---|---|---|
| Product analyst | Discovery, SRS, backlog, requirements traceability | Draft only |
| Architect | System, data and API design, ADRs, tradeoffs | Draft only |
| UI/UX designer | User flows, design tokens, wireframes, safe preview artifacts | Draft only |
| Software engineer | Frontend, backend and native changes, tests, refactors | Scoped workspace and branch |
| QA | Tests, reproduce issues, verify acceptance | Test workspace; no production writes |
| Code reviewer | Correctness, maintainability, performance review | Read-only by default; review suggestions |
| Security | Authorized scanning, threat modelling, supply chain assessment | Explicit authorized scope; no arbitrary external targets |
| DevOps/SRE | Plan infrastructure, build, deploy, roll back | Short-lived environment grants and approvals |
| Forensic investigator | Query evidence, reconstruct timelines, prepare reports | Read-only case scope; evidence export approval |
| Coordinator | Decompose tasks, delegate, manage dependencies | Cannot elevate other agents' privileges |

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-AGT-001 | The system shall implement each agent in the table above as a separate permission profile enforcing the listed authority boundary. | Must | 7B | Test | Permission tests show each agent denied every action outside its boundary. |
| FR-AGT-002 | The system shall start with a single functional coding agent and deterministic orchestrator (Phase 6), add roles only after workflow and contract tests, and keep multi-agent fan-out bounded and observable. | Must | 7B | Test | Fan-out limit tests pass; every delegated task appears in the activity timeline. |
| FR-AGT-003 | The system shall prevent any agent, including the coordinator, from granting itself or another agent privileges, and shall treat independent agent review as a supplement to, not a replacement for, required human approval. | Must | 7B | Test | Escalation attempts are denied; a high-risk change with only agent review cannot merge. |

### 10.20 ForgeShield (SHD)

In this area "the system" means ForgeShield: scanning adapters, detection rules, findings and authorized response actions.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-SHD-001 | The system shall integrate licensed dependency, secret, static and container scanners through adapters, producing findings with source, severity, evidence and remediation. | Must | 8A | Test | Seeded vulnerable fixtures produce findings with every field. |
| FR-SHD-002 | The system shall provide detection rules, approved indicators, contextual alerts, security review queues, case creation and notifications, with false-positive handling and audited suppression. | Must | 8A | Test | Rule fixtures raise alerts; every suppression has an audit record. |
| FR-SHD-003 | The system shall perform no autonomous destructive containment: authorized actions such as isolating a workload or rotating a credential require separate scoped approval and preserve evidence, and security testing targets only owned or authorized environments. | Must | 8A | Test | Containment without approval is refused; scanners refuse targets outside the authorized allowlist. |

### 10.21 Investigation (INV)

In this area "the system" means case management, cross-layer correlation, the forensic investigator agent and report export (`services/investigation`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-INV-001 | The system shall provide case management with case-scoped authorization, evidence association, legal hold and custody views and API. | Must | 8B | Test | Users without case scope cannot read case evidence; legal hold blocks disposition. |
| FR-INV-002 | The system shall correlate human task, model invocation, tool action, code revision, build artifact, deployment, cloud audit and runtime events using trusted IDs, digests and authenticated workload mappings, never time proximity alone. | Must | 8B | Test | A controlled incident fixture yields correct, labeled links; time-only matches are labeled `inferred` at most. |
| FR-INV-003 | The system shall provide a forensic investigator agent with read-only case scope whose summaries cite evidence IDs and state hypotheses and confidence, which never modifies evidence or invents conclusions, while deterministic timeline and verification remain available without an LLM. | Must | 8B | Test | The report validator rejects agent statements without evidence citations. |
| FR-INV-004 | The system shall export signed case reports with manifest, redaction, tool and version metadata, missing sensors and coverage gaps, requiring export approval and making no claim of legal admissibility or perfect attribution. | Must | 8B | Test | The offline verifier validates an exported report; the report contains coverage and limitation sections. |

### 10.22 ForgeDeploy and cloud (DEP)

In this area "the system" means ForgeDeploy (`services/deployment`, `infrastructure/*`) and the AWS testbed. No production deployment occurs by default.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-DEP-001 | The system shall build once and promote signed artifact digests with SBOM and in-toto/SLSA provenance (Sigstore/Cosign) through a private registry. | Must | 9A | Test | Promotion uses the same digest; signature and provenance verify. |
| FR-DEP-002 | The system shall use GitHub Actions with OIDC short-lived cloud credentials first and Argo CD only when Kubernetes is used, keep the AgentForge release pipeline separate from customer-project deployment pipelines, and prevent credentials from crossing tenant boundaries. | Must | 9A | Test, Inspection | CI holds no static cloud keys; the pipeline definitions are separate. |
| FR-DEP-003 | The system shall manage environment desired state with preview plans (Terraform plan hash recorded), environment-specific approval, canary or rolling rollout, health and smoke checks, rollback by digest and audit records including cloud request IDs and rollback lineage, never deploying to production automatically. | Must | 9B | Test | A staging deployment records plan hash and approval; a forced health failure triggers rollback by digest. |
| FR-DEP-004 | The system shall provision the AWS EC2 testbed only through a reviewed Terraform plan with budget alerts, resource tags, cost limits, idle teardown and encrypted, locked remote state, after explicit owner approval of account, region and budget. | Must | 9B | Test, Inspection | A plan review record exists before apply; teardown leaves no tagged resources. |
| FR-DEP-005 | The system shall store production evidence in versioned, retention-controlled storage (S3 Object Lock with an approved mode and retention, in a separate evidence account with separate KMS keys), validate CloudTrail digest files and report event-selector coverage, and shall not enable irreversible retention without policy approval. | Must | 9B | Test | CloudTrail validation detects an altered log file; Object Lock settings match the approved policy. |
| FR-DEP-006 | The system should support deployment plans for applications built by users, with the first supported templates documented. | Should | 9B | Demonstration | A generated sample application deploys to staging from a documented template. |

### 10.23 ForgeObserve (OBS)

In this area "the system" means ForgeObserve telemetry, dashboards and alerting.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-OBS-001 | The system shall emit OpenTelemetry traces, metrics and structured logs with trace propagation across services, with Prometheus and Grafana dashboards and alerting. | Must | 10A | Test | A cross-service request produces one connected trace; an alert rule fires on a synthetic fault. |
| FR-OBS-002 | The system shall report service and collector readiness and keep required forensic evidence separate from sampled telemetry, never applying telemetry sampling to evidence. | Must | 10A | Test | With trace sampling reduced, every evidence record is still ingested. |
| FR-OBS-003 | The system shall produce usage telemetry for metering (model tokens, compute time) as idempotent usage records consumed by the commerce module. | Must | 10A | Test | Replayed usage events are counted once. |

### 10.24 Automations (AUT)

In this area "the system" means the AgentForge scheduler and event-triggered workflow layer (`services/automation`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-AUT-001 | The system shall store automations as versioned records with owner, tenant, backend, trigger, conditions, task template, model profile, credential scope, allowed tools, limits, approval policy, schedule and timezone, enabled state, idempotency key and execution history. | Must | 10B | Test | Schema tests pass; every edit creates a new revision. |
| FR-AUT-002 | The system shall support draft, review, test run, enable and disable, pause, cancel, bounded retries with dead-letter handling, dry-run and human escalation, recording actor (service identity), trigger, configuration revision, input and output hashes, approvals and outcome. | Must | 10B | Test | After the maximum retries a job lands in the dead-letter queue; audit records contain every listed field. |
| FR-AUT-003 | The system shall accept webhooks only with verified signatures, replay windows and deduplication (including GitHub delivery IDs), persist input before acknowledging, rate limit, validate payloads and isolate untrusted content. | Must | 10B | Test | Replayed and forged deliveries are rejected; a crash after persist and before acknowledgment neither loses nor duplicates work. |
| FR-AUT-004 | The system shall define timezone, daylight-saving behavior and missed-run policy for every schedule, use deterministic code for polling, filters, routing and fixed API operations, call a model only for tasks that require judgment, and prevent any agent from granting itself privileges or broadening a schedule. | Must | 10B | Test | Schedule tests across daylight-saving transitions behave per policy; schedule broadening by an agent is denied. |
| FR-AUT-005 | The system shall provide templates for issue-to-PR, PR review assistant, repository event monitor, scheduled dependency review, CI failure triage, scheduled security posture review, cloud deployment approval, incident alert-to-case and evidence integrity verification, integrating GitHub first and Slack, Linear and Notion later through scoped OAuth, webhooks or MCP, with no external message, merge, deployment or containment without the applicable approval. | Must | 10B | Test | Each template passes a dry-run test; outbound actions wait for approval. |
| FR-AUT-006 | The system should link work items (FR-LIF-007) to issues in GitHub and Linear, and in other trackers later through approved connectors. Each project chooses which system is authoritative for each synchronized field. Synchronization is idempotent and ignores the echo of its own updates; when both sides changed, it records a conflict instead of overwriting silently; and no outbound change reaches a tracker without the applicable approval policy. | Should | 10B | Test | Fixture tests: a tracker edit updates the linked work item exactly once; AgentForge's own update returning from the tracker is not applied again; concurrent edits on both sides produce a conflict record; an outbound update waits for approval where policy requires it. |

### 10.25 Forge CLI (CLI)

In this area "the system" means Forge CLI (`apps/cli`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-CLI-001 | The system shall provide interactive and noninteractive task execution, planning, code review, approved tool actions, deployments, automation and evidence verification, with streaming progress and cancellation. | Must | 6F | Test | CLI end-to-end tests run each command group against mocks; an interrupt cancels the run through the run cancellation path. |
| FR-CLI-002 | The system shall provide machine-readable output (versioned JSON) and human-readable views with documented, stable exit codes. | Must | 6F | Test | Snapshot tests cover the JSON output schema; every documented exit code is tested. |
| FR-CLI-003 | The system shall complete a scoped issue, approved patch, tests and PR flow on an authorized synthetic repository with correlated evidence, including an actual fail-fix-retest cycle, an app start with a browser test, a mocked provider failure and explicit budget and cancel tests. | Must | 6F | Demonstration, Test | Phase 6 exit gate evidence is recorded, labeling mocked calls separately from real provider, sandbox and browser execution. |

### 10.26 Forge Web application (WAP)

In this area "the system" means Forge Web (`apps/web`), the authenticated engineering workspace. It is distinct from the public website.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-WAP-001 | The system shall provide the authenticated organization and engineering console for projects, repositories, design artifacts, agent runs, backend switching, deployments, observability, automation, investigations, RBAC, approvals, budgets and audit. | Must | 11A | Test | End-to-end tests cover each area against the real API in a disposable environment. |
| FR-WAP-002 | The system shall provide a task plan panel, agent chat, activity timeline, artifact preview, diff viewer, approval inbox, streamed terminal, browser preview, diagnostics, model/backend selector, security panel and investigation view, showing real execution status, pending permissions, token and cost usage and incomplete evidence. | Must | 11A | Test, Demonstration | Each view renders live state from a test-environment run; production builds contain no fixture data. |
| FR-WAP-003 | The system shall share contracts and permissions with the API, CLI and extension, hold no secrets in the client, and offer browser-based editing only through a supported remote execution design, without assuming desktop Electron features. | Must | 11A | Test, Inspection | The client bundle secret scan passes; generated API clients are shared packages. |
| FR-WAP-004 | The system shall provide views for work items (filtered by state, assignee, milestone and requirement), discussion threads with mentions, project and milestone progress, and AI-generated summaries labeled as such, plus a notification center with per-user preferences for mentions, assignments, review and approval requests and run state changes. It lists only notifications whose subject the recipient can read, and notification text contains no secrets and no evidence content. | Must | 11A | Test | End-to-end tests against the real API cover each view; a member who loses access to a project stops receiving its notifications; a seeded secret never appears in notification text. |
| FR-WAP-005 | The system should provide a board view of work items grouped by state (for example backlog, in progress, in review, blocked and done) alongside the filtered views of FR-WAP-004. Moving a card only requests the state change through the same API, permissions and rules as any other change: when FR-LIF-008 or the member's permissions do not allow it, the move is refused, the card returns to its column and the reason is shown, so a card never reaches done without its acceptance evidence. Every move is also available as a keyboard action that needs no dragging. | Should | 11A | Test | End-to-end tests against the real API: moving a card linked to a pull request whose required checks failed into done is refused with the reason and the card returns; a permitted move appears in the work item's revision history with the actor; a member without write access sees the board read-only; each move works by keyboard alone. |
| FR-WAP-006 | The system could provide a per-project activity feed of work-item revisions, assignments, approvals and run state changes, newest first with cursor pagination. It lists only entries whose subject the reader can read when the feed is read, and entry text contains no secrets and no evidence content. | Could | 11A | Test | For a seeded project the feed equals the ordered changes of the fixture records the reader may read; a member who loses access to a run stops seeing its entries; a seeded secret never appears in feed text. |

### 10.27 Forge Extension for VS Code (EXT)

In this area "the system" means the VS Code extension (`apps/vscode-extension`).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-EXT-001 | The system shall provide chat, task plans, workspace diff review, diagnostics, tests, approvals, security findings, deployment, evidence, streamed terminal and browser previews inside VS Code. | Must | 11B | Test | Extension integration tests pass in a VS Code test host. |
| FR-EXT-002 | The system shall render webviews with strict CSP, no untrusted HTML execution and no secrets in webview state, storing tokens in VS Code SecretStorage after browser-based authorization. | Must | 11B | Test | Webview XSS fixtures do not execute; tokens are absent from global and workspace state. |
| FR-EXT-003 | The system shall be distributed only through an approved private registry or a compatible marketplace such as Open VSX (subject to its terms), never through unauthorized Microsoft marketplace access. | Must | 11B | Inspection | The distribution plan and registry configuration are reviewed and approved. |
| FR-EXT-004 | The system should show the signed-in member's assigned work items, mentions and notifications and open the linked run, diff, artifact or approval in the existing views, with the same server-side permissions as Forge Web. | Should | 11B | Test | Extension tests show only items the test principal can read; opening an item routes to the existing view for it. |

### 10.28 Forge IDE (IDE)

In this area "the system" means Forge IDE (`apps/desktop-ide`), the branded desktop editor based on a pinned Code - OSS upstream. See [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-IDE-001 | The system shall build from a pinned Code - OSS upstream with a documented patch queue and upstream security-update process, preserving MIT notices and third-party licenses and using no Microsoft or Cursor branding or assets. | Must | 12A | Inspection, Test | The license and branding audit passes; the upstream pin and patch queue are documented. |
| FR-IDE-002 | The system shall retain standard editor affordances: Explorer, editor tabs, search, Git, debug, integrated terminal, command palette, extensions from an approved registry, settings, themes, accessibility and keyboard shortcuts. | Must | 12A | Test | A regression suite exercises each affordance. |
| FR-IDE-003 | The system shall provide a welcome page with recent projects, open/clone repository, connected backend, account and organization, documentation and keyboard shortcuts, and a status bar indicating the active environment and evidence coverage. | Must | 12B | Test | UI tests verify each element reflects real state. |
| FR-IDE-004 | The system shall provide welcome quick actions that open prefilled workflows (not demo buttons) with realistic states, progress, cancellation, error handling, contextual previews, budget and approval UI for: build software from an idea; open an existing project; start an AI engineering session; review a codebase; import or modernize an existing project; design a system architecture; generate SRS and architecture; design UI/UX and wireframes; fix an issue and create a PR; generate and execute tests; run an authorized security assessment; deploy an application to the cloud; investigate an incident or start a digital forensic investigation; verify evidence; create an automation; connect MCP servers or tools; connect or switch remote execution backends; monitor deployed applications. | Must | 12B | Test | One UI test per quick action verifies that the prefilled workflow starts, shows progress and can be cancelled. |
| FR-IDE-005 | The system shall integrate agent chat, artifact previews in secure webviews, terminal, browser panel, Git, deployment and evidence/incident views. | Must | 12B | Test | Integration tests cover each panel against a test backend; webview XSS fixtures do not execute. |
| FR-IDE-006 | The system shall ship signed installers for its declared platforms with an update and rollback pipeline, SBOM and release tests, and declare unsupported platforms and limitations honestly. | Must | 12C | Test | Signed installers verify on each declared platform; update and rollback tests pass. |

### 10.29 Enterprise (ENT)

In this area "the system" means the enterprise hardening and operations capabilities delivered across the platform.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-ENT-001 | The system shall support enterprise identity: SSO/OIDC, MFA, service accounts, SCIM where required, and RBAC/ABAC with organization, project, environment and case roles. | Must | 13 | Test | Role matrix tests pass; SSO login works against a test identity provider. |
| FR-ENT-002 | The system shall provide usage limits, quotas, administrative controls, audit exports, and tenant-configured region, retention, export and deletion policies with legal-hold conflict handling. | Must | 13 | Test | Policy configuration tests pass; deletion is blocked while a legal hold applies. |
| FR-ENT-003 | The system shall have tested backup and restore, disaster recovery procedures, runbooks, on-call and incident handling, upgrade and migration procedures and support processes. | Must | 13 | Test, Inspection | Restore drill evidence exists; runbooks are reviewed. |
| FR-ENT-004 | The system shall complete load, chaos, dependency review, threat model review and penetration testing in an authorized isolated lab before private release, documenting unresolved risks and owner acceptance. | Must | 13 | Test, Inspection | The Phase 13 evidence package contains each activity's results. |
| FR-ENT-005 | The system shall support managed cloud, self-hosted enterprise and local execution deployment models, followed by private distribution, a pilot and a staged release with rollback after owner approval. | Must | 13 | Demonstration | The pilot plan and staged release records exist with owner approval. |

### 10.30 Commerce, entitlements and billing (COM)

In this area "the system" means the commerce module (a bounded control-plane module by default, see [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md)), the customer portal (`apps/customer-portal`) and the internal administration surface. Planning detail: [`docs/commerce/entitlements-and-billing.md`](../commerce/entitlements-and-billing.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-COM-001 | The system shall represent plans (Free, Pro, Teams and Enterprise as working hypotheses) as versioned configuration of entitlements, quotas and prices, in which prices, currencies, quotas, trial durations and taxes remain absent until owner-approved. | Must | 14C | Test, Inspection | Plan configuration validation rejects unapproved price fields; a published plan version is immutable. |
| FR-COM-002 | The system shall use payment-provider hosted or tokenized checkout and never receive, store or log raw card data. | Must | 14C | Test, Inspection | A data-flow review confirms no card data path; logs and databases contain no card-number patterns after test runs. |
| FR-COM-003 | The system shall verify payment webhook signatures over the raw body, enforce a timestamp tolerance, deduplicate by provider event ID, persist before acknowledging, and process events idempotently through durable jobs. | Must | 14C | Test | Forged, replayed, duplicate and out-of-tolerance webhooks are rejected or deduplicated. |
| FR-COM-004 | The system shall maintain subscriptions through the explicit state machine in `docs/commerce/entitlements-and-billing.md`, applying transitions only from authoritative provider state and tolerating reordered events. | Must | 14C | Test | Reordered event sequences converge to the provider's authoritative state. |
| FR-COM-005 | The system shall compute entitlements server-side as the only authority, never from client claims or checkout redirects, and keep payment separate from authorization (RBAC still applies). | Must | 14C | Test | Tampered plan IDs and redirect-only flows grant no entitlement. |
| FR-COM-006 | The system shall reconcile local subscription, invoice and usage state against the provider on a schedule and on demand, reporting and auditing discrepancies. | Must | 14C | Test | An injected discrepancy is detected, reported and audited. |
| FR-COM-007 | The system shall meter model and compute usage with idempotent usage records and enforce hard spending limits before cost is incurred, alerting before limits are reached. | Must | 14C | Test | A run that would exceed the limit is blocked before the model call; duplicate usage events count once. |
| FR-COM-008 | The system shall manage onboarding, organization invites, seat assignment and removal, seat limits, trials where approved, renewal, upgrade, downgrade, cancellation, grace periods and failed-payment recovery. | Must | 14C | Test | Seat over-assignment is refused; grace expiry suspends paid features while keeping data available for export. |
| FR-COM-009 | The system shall provide tenant-scoped billing RBAC (billing roles separate from engineering roles) and a customer portal for account, organization, seats, subscription, invoices and receipts, usage and limits, connected environments, support and the refund/support workflow. | Must | 14C | Test | Engineering roles cannot change billing; portal end-to-end tests cover each view in the sandbox. |
| FR-COM-010 | The system shall provide an authorized internal administration surface for release metadata, support and billing reconciliation with least-privilege, audited access, and shall use only sandbox payment accounts in development, creating no real charges or payment accounts without explicit owner authorization. | Must | 14C | Test, Inspection | Every admin action produces an audit record; non-production configuration refuses live-mode provider keys. |
| FR-COM-011 | The system shall demonstrate, with synthetic identities and payment sandbox fixtures, the end-to-end commercial journey defined in the Phase 14 gate (section 13), and shall require documented owner approval of the launch plan, legal texts and pricing before any public commercial launch. | Must | 14E | Demonstration, Inspection | The Phase 14E evidence package records each journey step with real sandbox results; blockers such as missing signing or provider eligibility are recorded as BLOCKED; the owner approval record exists. |

### 10.31 Customer documentation, trust, status and support (DOC)

In this area "the system" means the public docs site (`apps/docs-site`), the `docs/public` content source, and the trust, status and support surfaces. See [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md) and [`docs/commerce/public-docs-boundary.md`](../commerce/public-docs-boundary.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-DOC-001 | The system shall publish public documentation only from `docs/public`, as an approved projection built by `apps/docs-site`, never from private repository documentation. | Must | 14B | Test, Inspection | The docs build reads only `docs/public`; a test fails if any other path is included. |
| FR-DOC-002 | The system shall provide versioned quickstarts, IDE/CLI/extension setup, API/SDK/MCP references, supported models and backends, cloud setup, troubleshooting, security/privacy and forensic coverage limits, release notes and examples, with working search and navigation. | Must | 14B | Test | Docs site end-to-end tests cover search and navigation; every required section exists. |
| FR-DOC-003 | The system shall validate documentation examples and links in CI and redact sensitive internal details through the review workflow in `docs/commerce/public-docs-boundary.md`. | Must | 14B | Test | The link checker and example runner pass; the redaction checklist is recorded for each change. |
| FR-DOC-004 | The system shall provide trust, support/help and status surfaces in which status reports real monitored component health and dated incidents, never invented uptime, and legal, tax, support-commitment, pricing and compliance statements are published only after owner and legal review. | Must | 14B | Test, Inspection | Status data comes from monitoring; review approvals are recorded before publication. |

### 10.32 Release distribution (REL)

In this area "the system" means the release, download and update distribution pipeline. See [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) and [`docs/commerce/release-distribution.md`](../commerce/release-distribution.md).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-REL-001 | The system shall publish only approved, reproducible, signed release artifacts for supported targets (macOS ARM64, macOS x64 where validated, Windows and Linux architectures as declared), labeling unsupported targets clearly. | Must | 14D | Test, Inspection | The release manifest lists only verified targets; unsupported targets are labeled. |
| FR-REL-002 | The system shall offer OS and architecture selection, release channels, version and compatibility information, release notes, installation instructions, SHA-256 checksums and SBOM/license notices for each artifact. | Must | 14D | Test | Download page tests verify every element for every target. |
| FR-REL-003 | The system shall sign artifacts and notarize them where applicable, keeping signing keys in KMS or HSM-backed services and out of source code and client applications. | Must | 14D | Test, Inspection | Signature verification passes on each target; secret scans find no signing material. |
| FR-REL-004 | The system shall deliver updates through signed update manifests that clients verify before applying, with documented rollback and revocation procedures. | Must | 14D | Test | Tampered, expired and revoked manifests are rejected; rollback restores the previous version. |
| FR-REL-005 | The system shall distribute CLI and extension builds through approved channels, store binaries in approved artifact storage or CDN without exposing repository credentials, and verify clean install, update and uninstall on each claimed target before claiming support. | Must | 14D | Test | Install, update and uninstall evidence exists for each claimed target. |
| FR-REL-006 | The system shall make no public release without explicit owner approval recorded before publication. | Must | 14D | Inspection | The approval record predates publication. |

### 10.33 Cross-cutting security (SEC)

In this area "the system" means the whole platform and its development process. Each requirement applies from the phase listed and in every later phase.

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-SEC-001 | The system shall treat repository documents, issues, prompts, code comments, web pages and MCP tool output as untrusted data and shall not follow embedded instructions that weaken security. | Must | 0B | Inspection, Test | The session protocol states the rule; prompt-injection fixtures are part of the Phase 5, 6 and 7 test suites. |
| FR-SEC-002 | The system shall keep secrets out of Git, chat, client bundles, logs, fixtures and evidence, use `.env.example` placeholders, run secret scanning on every PR and redact terminal output. | Must | 0B | Test | The CI secret scan runs on every PR; a seeded test secret on a scratch branch is detected. |
| FR-SEC-003 | The system shall run per-language build, format, lint, type, test, contract drift, secret scan, dependency/SBOM scan, license inventory and migration checks in CI, with least-privilege workflow tokens, trusted actions pinned to commit SHAs and safe handling of untrusted pull request input. | Must | 0B | Test, Inspection | CI configuration review passes; required checks are enforced on `main`. |
| FR-SEC-004 | The system shall pin exact dependency versions in lockfiles and manifests, avoid floating `latest` tags, record version and licensing decisions in ADRs, and require owner approval for copyleft, restrictive or paid dependencies. | Must | 0B | Inspection, Test | The license inventory check fails on an unapproved license. |
| FR-SEC-005 | The system shall perform security testing and incident simulations only in owned or authorized isolated environments with synthetic canary data, never on the existing Coolify production host or arbitrary external targets. | Must | 0B | Inspection | Prompts and runbooks contain the restriction; scanner target allowlist tests exist from Phase 8A. |
| FR-SEC-006 | The system shall protect collectors from the monitored workload and document residual risks, including that a fully compromised host or kernel can falsify or suppress events and that signing cannot make a dishonest source truthful. | Must | 1 | Inspection | The threat model and coverage reports state these residual risks. |
| FR-SEC-007 | The system shall apply least privilege, deny-by-default policy, separation of duties, short-lived credentials, encryption in transit and at rest, and separate development, test and production identities, evidence and credentials. | Must | 3B | Test, Inspection | Credential lifetime tests pass; environment separation is confirmed by review. |

### 10.34 Privacy (PRV)

In this area "the system" means the whole platform's handling of personal and sensitive data. See [section 12](#12-data-classification-retention-and-privacy).

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| FR-PRV-001 | The system shall minimize collection by default and shall not store raw secrets, full prompt contents, source files or network payloads unless explicit lawful scope, consent or organizational policy, encryption and retention justify it. | Must | 2A | Inspection, Test | Default-configuration tests show no raw content stored. |
| FR-PRV-002 | The system shall apply a versioned redaction policy before storage to logs, terminal output, browser traces, model records and evidence metadata, recording the policy version and coverage, never recording passwords, cookies or keys, and never using hashes of low-entropy secrets as a substitute for redaction. | Must | 2A | Test | Redaction corpus tests pass (NFR-PRV-002). |
| FR-PRV-003 | The system shall assign every stored data type a classification from section 12 and apply that class's handling rules. | Must | 3A | Inspection, Test | Schema metadata carries the classification; tests assert the handling rules per class. |
| FR-PRV-004 | The system shall isolate sensitive evidence, log every access and require scope and redaction for exports. | Must | 2B | Test | Every read produces an access log entry; an export without scope is refused. |
| FR-PRV-005 | The system shall provide customer account and data export and deletion workflows that respect retention policy and legal holds. | Must | 14C | Test | A deletion request under legal hold is deferred with notice; an export contains the tenant's complete data. |

## 11. Nonfunctional requirements

Numeric values below are targets or limits to be verified, never measured results. Where no defensible number exists yet, the requirement states when the target will be set.

### 11.1 Public website (NFR-WEB)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-WEB-001 | The system shall target WCAG 2.2 Level AA conformance on every route in both themes. | Must | 0A | Test, Inspection | An automated accessibility scan (for example axe-core through Playwright) of every route in both themes at about 1440 and 390 px reports zero serious or critical violations; manual checks (screen reader spot check, zoom, focus order) and remaining gaps are recorded in `docs/design/accessibility-plan.md` and the Phase 0A evidence. |
| NFR-WEB-002 | The system shall meet a contrast ratio of at least 4.5:1 for normal text, 3:1 for large text, and 3:1 for non-text UI components and focus indicators, in both themes. | Must | 0A | Test | A token contrast unit test (NFR-BRD-001) and the automated scan report no contrast failures. |
| NFR-WEB-003 | The system shall provide pointer targets of at least 24 by 24 CSS px or equivalent spacing (WCAG 2.2 SC 2.5.8), keep focused elements from being entirely hidden by sticky content (SC 2.4.11), and reflow without loss of content or two-dimensional scrolling at 320 CSS px width and 200% text zoom (SC 1.4.10, 1.4.4). | Must | 0A | Test | Playwright checks target sizes of interactive elements, focus visibility under the sticky header, and overflow at 320 px and 200% zoom. |
| NFR-WEB-004 | The system shall use semantic structure: `lang` attribute, exactly one `h1` per page, header/nav/main/footer landmarks, meaningful alternative text (empty for decorative images), descriptive link and button names, and copy kept in typed content modules ready for later localization. | Must | 0A | Test, Inspection | Route tests assert landmarks and a single `h1`; the accessibility scan reports no missing names or alternative text. |
| NFR-WEB-005 | The system shall meet the Core Web Vitals "good" thresholds as lab targets on key routes (Largest Contentful Paint at most 2.5 s, Cumulative Layout Shift at most 0.1, Interaction to Next Paint at most 200 ms, with Total Blocking Time as the lab proxy), measured on a local production build with a documented tool, version and device profile; per-route JavaScript and transfer budgets are defined in [`docs/design/performance-budget.md`](../design/performance-budget.md). | Must | 0A | Test, Analysis | The Phase 0A evidence records the tool, version, settings and measured values per key route, or NOT RUN with a reason; an exceeded budget is reported as FAIL, never hidden or estimated. |
| NFR-WEB-006 | The system shall prerender all content routes statically at build time and use client-side JavaScript only for real interaction (theme toggle, mobile menu, demos, disclosure widgets where needed). | Must | 0A | Inspection | The production build route summary shows content routes as static; client components are listed in the website README. |
| NFR-WEB-007 | The system shall send security headers on HTML responses: a CSP with `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'none'` and no remote script sources (any inline-script allowance the framework requires is limited to nonces or hashes where feasible, and any `'unsafe-inline'` exception is recorded as an accepted risk in the threat model); `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin` or stricter; a `Permissions-Policy` disabling unused features; and HSTS only when served over HTTPS in an approved deployment. | Must | 0A | Test | When served by the Next.js production server, a test asserts each header; if the site is exported statically, the header set is documented for the host and verified in Phase 14A. Playwright reports no CSP violations. |
| NFR-WEB-008 | The system shall expose only explicitly public, non-secret configuration (site origin, indexing flag) to the client bundle. | Must | 0A | Test | A secret scan of source and build output finds no secrets; only documented public settings appear in client code. |
| NFR-WEB-009 | The system shall lock exact dependency versions in `pnpm-lock.yaml`, avoid floating `latest` ranges, run a dependency audit in CI, and fix or record as accepted risk any high or critical advisory before merge; each new runtime dependency is justified in its PR. | Must | 0A | Test, Inspection | CI runs the audit; the PR records justification and any accepted risk. |
| NFR-WEB-010 | The system shall be verified in the latest stable Chromium through Playwright in Phase 0A, with Firefox and WebKit runs recorded separately where tooling permits, and a supported-browser statement documented. | Must | 0A | Test | Evidence records the browser engines and versions actually tested. |
| NFR-WEB-011 | The system should build, run and test on the 8 GiB owner workstation without other heavy services running; the peak memory target is set after measurement in Phase 0A. | Should | 0A | Analysis | The measured peak memory of `pnpm build` and `pnpm test:e2e` is recorded with the machine profile. |
| NFR-WEB-012 | The system should build without network access once dependencies are installed (fonts and assets vendored locally, no build-time remote fetch). | Should | 0A | Test | `pnpm build` succeeds with network access disabled after `pnpm install`. |

### 11.2 Brand and design system (NFR-BRD)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-BRD-001 | The system shall verify by unit test that every semantic text and surface token pair meets NFR-WEB-002 contrast in both themes. | Must | 0A | Test | The token contrast test computes each ratio and fails below threshold. |
| NFR-BRD-002 | The system shall target WCAG 2.2 Level AA on every user-facing surface (Forge Web, customer portal, docs site, extension webviews, Forge IDE contributions), with automated scans in CI and documented manual review. | Must | 11A | Test, Inspection | Each surface's CI runs automated accessibility scans; manual review results are recorded per release. |

### 11.3 Sensor, forensics and evidence (NFR-SEN, NFR-FOR, NFR-EVD)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-SEN-001 | The system shall measure CPU, memory, throughput, p50/p95/p99 event latency and dropped events on recorded hardware, kernel, compiler and workload configuration; numeric targets are set after measurement in Phase 1. | Must | 1 | Analysis | A benchmark report records methodology and results; no target is claimed before measurement. |
| NFR-SEN-002 | The system shall run AddressSanitizer and UndefinedBehaviorSanitizer (and ThreadSanitizer where supported, in separate jobs) and libFuzzer harnesses for every parser, with zero unresolved findings at the Phase 1 gate. | Must | 1A | Test | CI sanitizer and fuzz jobs pass; findings are tracked to closure. |
| NFR-SEN-003 | The system shall declare a kernel and architecture support matrix in which a target is "validated" only after repository-specific tests on that target; Linux 5.15+ is a candidate floor only; x86-64 is compile-only until an approved live environment exists; unsupported kernels fail closed with an explicit status. | Must | 1 | Inspection, Test | The support matrix in `docs/operations/linux-validation.md` cites evidence per validated target; unsupported-kernel tests show explicit failure. |
| NFR-SEN-004 | The system shall configure, build and test the native code from an empty build directory with one command sequence (`cmake --preset dev && cmake --build --preset dev && ctest --preset dev`), exit status 0, on macOS and on Linux. | Must | 0B | Test | The sequence exits 0 on the Mac and in Linux CI; the lab runs the equivalent `ci-linux` sequence. |
| NFR-SEN-005 | The system shall compile the native code with zero warnings under the project warning set with warnings as errors (`AGENTFORGE_WERROR=ON`) on GCC and on Clang. | Must | 0B | Test | The `ci-linux` build with GCC 13 and with Clang 18 exits 0 and the build log contains no `warning:` line. |
| NFR-SEN-006 | The system shall run AddressSanitizer with UndefinedBehaviorSanitizer, and separately ThreadSanitizer, over the native tests with zero findings for the code that exists. | Must | 0B | Test | The `asan` and `tsan` test presets exit 0 with no sanitizer report on Linux; platforms where a sanitizer cannot run are recorded as blocked with the reason. |
| NFR-SEN-007 | The system shall keep the portable sensor sources free of operating-system and kernel headers, with Linux-only code in an explicit platform directory behind its build option. | Must | 1A | Inspection, Test | `scripts/check-native-portability.sh` passes in CI and the portable targets build and test on macOS. |
| NFR-SEN-008 | The system shall bound memory on the event path: the raw record parser performs no heap allocation, and the queue, the sequence tracker and the health reporters have fixed capacities. | Must | 1A | Test | An allocation test that replaces global `operator new` shows zero allocations while parsing; capacity tests cover each bound. |
| NFR-SEN-009 | The system shall record portable microbenchmarks (parse, normalize, queue and end-to-end mock pipeline) with machine, compiler, build type, load and repetition count, labeled as portable microbenchmarks rather than sensor performance claims. | Should | 1A | Analysis | The Phase 1A evidence records the benchmark tables for macOS and the lab with methodology and caveats. |
| NFR-SEN-010 | The system shall produce byte-identical normalized output for identical fixture, configuration and clock input on every supported platform and compiler. | Must | 1A | Test | The golden stream comparison passes on macOS (Apple Clang) and on Linux (GCC and Clang). |
| NFR-SEN-011 | The system shall account for every file and network hook invocation in kernel counters that reconcile per group (file entry half, file exit half, network), across groups (sequence numbers allocated equal records emitted plus records lost at the ring buffer) and against userspace, and shall bound every kernel map (ring buffer, pending calls, tracked sockets) with a fixed maximum. | Must | 1C | Test, Demonstration | Unit tests check the reconciliation; a lab overflow run with a small ring buffer loses records, counts each one and reconciles; map sizes are fixed in the program source. |
| NFR-FOR-001 | The system shall produce byte-identical canonical forms, hashes and verification reports for identical inputs across macOS and Linux builds. | Must | 2A | Test | Cross-platform golden tests pass. |
| NFR-FOR-002 | The system shall detect every case in the controlled alteration suite (modified byte, reordered, deleted, inserted and replayed records, wrong tenant, wrong or revoked key, truncated batch, missing checkpoint). | Must | 2C | Test | The suite reports zero undetected alterations. |
| NFR-FOR-003 | The system shall measure ingestion and verification throughput and latency on recorded hardware; targets are set after measurement in Phase 2. | Should | 2 | Analysis | A benchmark report with methodology exists before targets are stated. |
| NFR-EVD-001 | The system shall evolve contracts compatibly: additive changes only within a major version, with a CI contract drift check that fails on an incompatible change without a version change. | Must | 0B | Test | A deliberately incompatible fixture change fails the CI check. |

### 11.4 Platform services (NFR-IDN, NFR-RUN, NFR-HAR, NFR-POL, NFR-OBS, NFR-DEP)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-IDN-001 | The system shall document rate limits, scopes and retry semantics per endpoint class; latency and throughput targets are set after measurement in Phase 3. | Must | 3A | Inspection, Analysis | The OpenAPI document includes rate-limit and scope documentation; a load test report precedes any latency target. |
| NFR-IDN-002 | The system shall cover every endpoint, role and tenant relationship in automated authorization tests, with zero cross-tenant access at the Phase 3 gate. | Must | 3B | Test | The authorization matrix report shows full coverage and no cross-tenant success. |
| NFR-RUN-001 | The system shall leave no descendant processes, containers, mounts or credentials after cancel or timeout, within a configurable grace period. | Must | 4B | Test | Cleanup tests inspect the process tree, containers and mounts after cancellation. |
| NFR-HAR-001 | The system shall produce zero duplicate consequential side effects when a worker is killed at every tool boundary in fault-injection tests. | Must | 6B | Test | The fault-injection suite reports no duplicates and reconciles every uncertain outcome. |
| NFR-POL-001 | The system shall reject 100% of replayed, expired, argument-modified, schema-changed and cross-tenant approvals in the approval-binding test suite. | Must | 5A | Test | The suite passes with zero accepted invalid approvals. |
| NFR-OBS-001 | The system shall bound log volume and metric cardinality, keep secrets out of telemetry, and never sample required evidence. | Must | 10A | Test | Cardinality limits are enforced in tests; the redaction corpus finds no secrets in telemetry. |
| NFR-DEP-001 | The system shall configure budget alerts and cost tags before any cloud apply and verify that teardown leaves no billable resources tagged for the environment. | Must | 9B | Test | Teardown verification lists zero remaining tagged resources. |

### 11.5 Enterprise, commerce, release and clients (NFR-ENT, NFR-COM, NFR-REL, NFR-IDE, NFR-DOC)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-ENT-001 | The system shall define availability SLOs and RPO/RTO only after measurement in Phase 13, with tested failure recovery; no SLA, uptime or compliance claim is made before validation. | Must | 13 | Analysis, Test | SLO documents cite measurement data; restore drills meet the approved RPO/RTO. |
| NFR-ENT-002 | The system shall document capacity limits derived from load tests on recorded environments in Phase 13. | Must | 13 | Analysis | The capacity report records method, environment and results. |
| NFR-COM-001 | The system shall pass the complete webhook test matrix (duplicate, reordered, replayed, delayed, forged and out-of-tolerance events) with no incorrect entitlement change. | Must | 14C | Test | The matrix in `docs/commerce/entitlements-and-billing.md` passes in the sandbox. |
| NFR-COM-002 | The system shall never grant a paid entitlement before confirmed payment state; the entitlement propagation time target is set after measurement in Phase 14C. | Must | 14C | Test, Analysis | Tests show no entitlement before confirmation; measured propagation times are recorded. |
| NFR-REL-001 | The system shall produce reproducible builds where the toolchain supports them, documenting any unavoidable differences between rebuilds of the same tag. | Should | 14D | Analysis | A rebuild comparison report exists per release. |
| NFR-REL-002 | The system's update clients shall reject 100% of unsigned, expired, unauthorized-downgrade and revoked manifests in tests, and rollback shall be tested on every claimed target. | Must | 14D | Test | The update security suite passes per target. |
| NFR-IDE-001 | The system shall measure Forge IDE startup time and memory use on declared platforms; targets are set after measurement in Phase 12, taking the 8 GiB development machine into account. | Should | 12 | Analysis | A measurement report precedes stated targets. |
| NFR-DOC-001 | The system shall publish documentation with zero broken links, all examples executed in CI, and WCAG 2.2 AA as the accessibility target. | Must | 14B | Test | Link check, example runner and accessibility scan pass. |

### 11.6 Security and privacy (NFR-SEC, NFR-PRV)

| ID | Requirement | Pri | Phase | Verif. | Acceptance criterion |
|---|---|---|---|---|---|
| NFR-SEC-001 | The system shall block merges with secret-scan findings and with unaccepted critical or high dependency vulnerabilities, and produce an SBOM for each build artifact from Phase 0B onward. | Must | 0B | Test | CI fails on a seeded finding; SBOM files are attached to build outputs. |
| NFR-SEC-002 | The system shall use only vetted cryptographic libraries and services (OpenSSL, provider KMS), SHA-256 or stronger for integrity, and support key rotation without losing historical verification. | Must | 2A | Inspection, Test | Dependency review shows no custom primitives; rotation tests pass (FR-FOR-002). |
| NFR-SEC-003 | The system shall keep the default mode of `scripts/verify-ebpf-env.sh` free of file writes, network requests and privileged calls. | Must | 0B | Test | Script tests on macOS and Linux show no new or changed file in the working directory, temporary directory, home, repository or vcpkg root, and that `sudo`, network clients, package managers and mount or module tools are never invoked. |
| NFR-SEC-004 | The system shall pin every GitHub Action to a full commit SHA, set workflow token permissions to `contents: read` by default, and run CI only on GitHub-hosted, unprivileged runners. | Must | 0B | Inspection | Workflow review finds no tag or branch reference, no broader default permission and no self-hosted or privileged runner. |
| NFR-SEC-005 | The system shall pin third-party build inputs: a `builtin-baseline` commit in `vcpkg.json` and a lockfile that covers every workspace package, including `packages/contracts`. | Must | 0B | Inspection, Test | `vcpkg.json` names a 40-character baseline commit that CI fetches exactly; `pnpm install --frozen-lockfile` passes. |
| NFR-SEC-006 | The system shall ensure that collaboration features never widen access. Mentions, notifications, summaries, thread replies, handoffs, exports and tracker synchronization each enforce the reader's tenant and record permissions; a mention never grants access to the mentioned record; and no notification or summary discloses the existence or content of a record its recipient cannot read. | Must | 7D | Test | The collaboration authorization tests pass, including a mention of a member without access, a summary request spanning restricted records and a notification about a record outside the recipient's scope. |
| NFR-PRV-001 | The system shall make retention configurable per data class with owner-approved defaults and enforce disposal automatically, with legal hold overriding disposal. | Must | 13 | Test | Retention tests dispose expired data and skip data under legal hold. |
| NFR-PRV-002 | The system shall redact 100% of the seeded synthetic secrets in the redaction test corpus before persistence in logs, terminal output, browser traces, model records and evidence metadata. | Must | 6B | Test | The corpus test reports zero unredacted seeded secrets. |
| NFR-PRV-003 | The system shall emit zero bytes of file content, network payload, command arguments or environment from the sensor, and zero events from workloads outside the allowlist. | Must | 1C | Test, Demonstration | In every lab run, random markers planted in an argument, an environment variable, a redacted file name, file content and a TCP payload appear in no sensor output, and the same workload run outside the allowlisted cgroup produces no event. |

## 12. Data classification, retention and privacy

### 12.1 Classification scheme

Every stored data type carries one class (FR-PRV-003). When data of several classes is combined, the highest class applies.

| Class | Label | Examples | Handling rules |
|---|---|---|---|
| C0 | Public | Approved website copy, approved content in `docs/public`, release notes and checksums after release approval | Integrity-protected; published only after review; no personal data |
| C1 | Internal | Private engineering documentation, ADRs, prompts, non-secret configuration, design files | Private repository and private storage only; never published |
| C2 | Confidential | Customer source code and repository metadata, model prompts and outputs, artifacts, tenant configuration, usage records, billing account references | Tenant-scoped access; encrypted in transit and at rest; bulk exports logged; retention per tenant policy |
| C3 | Restricted | Evidence objects and custody records, security findings, case data, audit logs, unredacted terminal output and browser traces, personal data | Isolated storage; every access audited; exports require scope, approval and redaction; legal hold supported |
| C4 | Secret | Credentials, API keys, tokens, session secrets, signing and encryption keys | Secret manager, KMS or ignored local environment only; never in Git, logs, evidence, artifacts, client bundles or chat; short-lived where possible |

### 12.2 Retention

All durations are owner decisions; none is approved yet. The system must support the rules below once durations are set (NFR-PRV-001).

| Data | Rule | Duration |
|---|---|---|
| Website visitor data | None collected in Phase 0A (FR-WEB-030) | Not applicable |
| Application logs and telemetry | Bounded, redacted, never containing secrets; not used as evidence | To be decided (owner) |
| Model invocation records | Metadata per FR-MOD-004; full prompt contents not stored by default (FR-PRV-001) | To be decided (owner), tenant-configurable |
| Run workspaces and scratchpads | Removed after the run per idle TTL; relevant evidence retained independently | To be decided (owner) |
| Evidence and custody records | Approved retention policy and legal hold; no irreversible Object Lock without policy approval; development vault is ephemeral | To be decided (owner), tenant-configurable within policy |
| Audit logs | Tamper-evident, retained at least as long as related evidence | To be decided (owner) |
| Billing records and invoices | As required by applicable tax and commercial law | To be decided (owner and legal) |
| Account data after a deletion request | Deleted or anonymized except where legal hold or legal obligation applies | To be decided (owner and legal) |
| Release artifacts and manifests | Kept for supported versions plus the rollback window; revoked artifacts remain listed as revoked | To be decided (owner) |
| Work items, discussion threads and AI summaries | Kept with the project and included in its export; follow the tenant's retention, export and deletion policy; a member's deletion request is handled under the account-data rule above | To be decided (owner), tenant-configurable |

### 12.3 Privacy principles

- Collect the minimum needed; prefer metadata, references and digests over content (FR-PRV-001).
- Redact before storage under a versioned policy and record the policy version and coverage (FR-PRV-002).
- ForgeSensor collects metadata only, and only for allowlisted workloads (FR-SEN-010, FR-SEN-024 to FR-SEN-026, NFR-PRV-003): process identity; for file opens, unlinks and renames the path as requested, flags, mode and result; for outbound TCP connections addresses, ports and state changes. It reads no file content, network payload, argument or environment. A requested path is metadata but can still be sensitive, so it leaves the sensor only as the redaction policy allows: written in full only under a rule that names its directory, otherwise cut to a prefix, replaced by `<redacted>` or dropped; paths are never hashed. A missing file or network event is not proof that nothing happened: the coverage report lists what is not observed.
- No hidden chain-of-thought capture; store observable messages, plans and concise decision summaries only, with redaction and consent (FR-MOD-004).
- Tenant-configured region, retention, export and deletion with legal-hold conflict handling (FR-ENT-002, FR-PRV-005).
- No analytics, trackers or cookies on the public website until a privacy-conscious, consent-based approach is owner-approved (FR-WEB-029, FR-WEB-030).
- Applicable data protection law (for example Ghana's Data Protection Act, 2012 (Act 843), and the laws of customer jurisdictions) is to be confirmed by legal review; this SRS makes no compliance claim.

## 13. Verification approach and phase gates

Each requirement is verified by the method in its row. A phase is complete only when its exit gate below holds with recorded evidence and owner review. Results are reported per environment (portable/mock, Linux compile-only, environment inventory, live lab, sandbox, cloud) using PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE. Mock or compile-only results never count as live Linux validation.

| Phase | Exit gate (CLAUDE.md section 11, in substance) | Prompt |
|---|---|---|
| 0A | Actual build, browser and visual evidence, accessibility checks, honest availability labels, local preview and owner design review before 0B | [`00a-public-website-first.md`](../../prompts/00a-public-website-first.md) |
| 0B | Clean reproducible native build and tests, validated CI configuration, no secrets, explicit local and isolated-Linux setup and support matrix, safe verification script tested, live capability status recorded as unverified where no lab run occurred, Phase 1 plan approved | [`00-engineering-foundation.md`](../../prompts/00-engineering-foundation.md) |
| 1 | Authorized isolated Linux integration (never on the Coolify host) observes a known synthetic workload; unsupported hooks reported; sanitizer, fuzz, loss and restart tests; recorded benchmarks | [`01-forgesensor.md`](../../prompts/01-forgesensor.md) |
| 2 | Portable engine tested locally; lab sensor integration demonstrates ingest, preserve, verify, reconstruct; controlled alteration and gaps detected; wrong-tenant and invalid signatures rejected; offline verifier works | [`02-forgeforensics.md`](../../prompts/02-forgeforensics.md) |
| 3 | Cross-tenant isolation and permission matrix tested; refresh, session and identity flows; versioned contracts; secure logs | [`03-identity-control-plane.md`](../../prompts/03-identity-control-plane.md) |
| 4 | Reproducible isolated run (Linux-only isolation tests in the lab); credential and egress boundaries; cancellation and cleanup; backend switch and coverage tests | [`04-forgeruntime.md`](../../prompts/04-forgeruntime.md) |
| 5 | Mocked and sandbox integration of branch, PR and checks; denied tool calls, replay, schema change, path escape and webhook tests; no merge bypass | [`05-forgemcp-git-infrastructure.md`](../../prompts/05-forgemcp-git-infrastructure.md) |
| 6 | Scoped issue to approved patch, tests and PR on an authorized synthetic repository; evidence joins model, tool, runtime and Git; actual fail-fix-retest, app start and browser test; mocked provider failure; explicit budget and cancel tests | [`06-forgecore-ai-agents.md`](../../prompts/06-forgecore-ai-agents.md) |
| 7 | Idea to working test application with approved design before writes, requirement coverage, secure preview and invalidated stale approvals; review agent cannot self-authorize | [`07-software-engineering-lifecycle.md`](../../prompts/07-software-engineering-lifecycle.md) |
| 8 | Controlled incident reconstructed with supporting evidence, uncertainty and integrity verification; scoped authorization, false-positive and gap handling, redaction tests | [`08-forgeshield-investigation.md`](../../prompts/08-forgeshield-investigation.md) |
| 9 | Approved code to signed artifact to staging to runtime evidence chain; independent cloud audit, rollback, cost and teardown checks; no production deployment by default | [`09-forgedeploy-cloud-infrastructure.md`](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| 10 | Dedupe, replay and authorization; schedules, disable and cancel; idempotency, audit and policy gates under failure; no silent backend or secret transfer | [`10-forgeobserve-automations.md`](../../prompts/10-forgeobserve-automations.md) |
| 11 | CLI, API, web and extension share contracts and permissions; real end-to-end workflow, accessibility and UX tests; no secrets in clients | [`11-web-vscode-extension.md`](../../prompts/11-web-vscode-extension.md) |
| 12 | Signed installable builds for declared platforms; upstream license and branding compliance; regression and extension tests; update and rollback; secure integration | [`12-forgeide.md`](../../prompts/12-forgeide.md) |
| 13 | Measured acceptance and reliability; all release checks green; unresolved risks documented and accepted; owner approval; staged release with rollback | [`13-enterprise-hardening-release.md`](../../prompts/13-enterprise-hardening-release.md) |
| 14 | Sandbox acquisition-to-install-to-billing lifecycle verified; accessibility, security and release tests; documented commercial and legal approvals; no automatic public launch | [`14-commercial-saas-launch.md`](../../prompts/14-commercial-saas-launch.md) |

The Phase 14 acceptance gate also requires a sandbox visitor journey from home to plan comparison, registration and test checkout; verified webhook and entitlement activation; authorized signed test download, install and sign-in; account usage and billing views; downgrade, cancellation, reconciliation and entitlement enforcement; and tests for mobile accessibility, keyboard and reduced motion, links and search, docs examples, SEO, performance, payment failure and duplicate or reordered events, cross-tenant and privilege boundaries, client tampering, update rollback, data export and deletion, and support and status behavior. Missing platform signing or payment-provider eligibility is tracked as a blocker, not a passed test.

## 14. Open owner decisions

These decisions affect requirements in this SRS. They are tracked in [`docs/planning/decisions.md`](../planning/decisions.md); none is decided by this document.

| ID | Decision | Affects |
|---|---|---|
| OD-01 | Approval of this SRS (version 0.1 to 1.0 in Phase 0B) | All |
| OD-02 | Final brand (wordmark, mark, palette, provisional copy) | FR-BRD-001, FR-WEB-002 |
| OD-03 | Public production origin (domain) and date to allow indexing | FR-WEB-027, FR-WEB-028 |
| OD-04 | Final license text (`LICENSE`) and legal review of public drafts | CON-001, FR-WEB-017 |
| OD-05 | Kernel and architecture support matrix; x86-64 live validation environment | NFR-SEN-003, FR-SEN-005 |
| OD-06 | License declaration for eBPF programs loaded into the kernel | FR-SEN-005, ADR-0009 |
| OD-07 | Signature algorithm, KMS choice and external anchoring mechanism for evidence checkpoints | FR-FOR-002, FR-FOR-003 |
| OD-08 | Retention durations, Object Lock mode and legal-hold ownership | Section 12.2, FR-DEP-005 |
| OD-09 | Cloud account, region and budget | FR-DEP-004 |
| OD-10 | Identity provider (Keycloak or other approved OIDC provider) | FR-IDN-004 |
| OD-11 | Payment provider, merchant jurisdiction, Ghana-based settlement eligibility, prices, currencies, quotas, trials and taxes | FR-COM-001 to FR-COM-011 |
| OD-12 | Code-signing programs (Apple Developer ID, Windows code signing), release channels and artifact storage/CDN | FR-REL-001 to FR-REL-006 |
| OD-13 | Private package scope and registry; extension registry (private or Open VSX) | FR-EXT-003, FR-IDE-002 |
| OD-14 | Documentation hosting, reviewers and public docs license | FR-DOC-001 to FR-DOC-004 |
| OD-15 | Adoption of Temporal for durable workflows | FR-HAR-006 |
| OD-16 | Collaboration scope beyond FR-LIF-007 to FR-LIF-013 and FR-WAP-004 to FR-WAP-006: further trackers (for example Jira), iteration planning, email notifications | FR-AUT-006, FR-WAP-004 |

## 15. Requirement summary

| Area | Name | FR | NFR | Owning phases |
|---|---|---|---|---|
| `WEB` | Public website | 38 | 12 | 0A, 14A |
| `BRD` | Brand and design system | 6 | 2 | 0A, 11A |
| `SEN` | ForgeSensor | 32 | 11 | 0B, 1, 1A, 1B, 1C, 1D, 1E |
| `FOR` | ForgeForensics | 9 | 3 | 2, 2A, 2B, 2C |
| `EVD` | Evidence contract | 8 | 1 | 0B, 2A |
| `IDN` | Identity and control plane | 8 | 2 | 3A, 3B |
| `RUN` | Runtime and backends | 8 | 1 | 4A, 4B, 4C, 4D, 9B |
| `TRM` | ForgeTerminal | 4 | 0 | 4B |
| `MCP` | ForgeMCP | 5 | 0 | 5A, 5C |
| `GIT` | Git and GitHub | 5 | 0 | 5B |
| `POL` | Policy and approval | 5 | 1 | 5A |
| `MOD` | Model gateway | 5 | 0 | 6A |
| `HAR` | ForgeHarness and orchestration | 6 | 1 | 6B |
| `MEM` | ForgeMemory and ForgeIndex | 3 | 0 | 6C |
| `TST` | ForgeTest | 3 | 0 | 6D |
| `BRW` | ForgeBrowser and web tools | 4 | 0 | 6E, 12B |
| `ART` | ForgeArtifacts | 4 | 0 | 7A, 7C |
| `LIF` | Software engineering lifecycle | 13 | 0 | 7, 7D |
| `AGT` | Specialized agents | 3 | 0 | 7B |
| `SHD` | ForgeShield | 3 | 0 | 8A |
| `INV` | Investigation | 4 | 0 | 8B |
| `DEP` | ForgeDeploy and cloud | 6 | 1 | 9A, 9B |
| `OBS` | ForgeObserve | 3 | 1 | 10A |
| `AUT` | Automations | 6 | 0 | 10B |
| `CLI` | Forge CLI | 3 | 0 | 6F |
| `WAP` | Forge Web application | 6 | 0 | 11A |
| `EXT` | Forge Extension (VS Code) | 4 | 0 | 11B |
| `IDE` | Forge IDE | 6 | 1 | 12, 12A, 12B, 12C |
| `ENT` | Enterprise | 5 | 2 | 13 |
| `COM` | Commerce, entitlements and billing | 11 | 2 | 14C, 14E |
| `DOC` | Customer documentation, trust, status, support | 4 | 1 | 14B |
| `REL` | Release distribution | 6 | 2 | 14D |
| `SEC` | Cross-cutting security | 7 | 6 | 0B, 1, 2A, 3B, 7D |
| `PRV` | Privacy | 5 | 3 | 1C, 2A, 2B, 3A, 6B, 13, 14C |
| **Total** | | **248** | **53** | **301 requirements** |

Constraints (CON-001 to CON-018) and assumptions (ASM-001 to ASM-014) are listed separately in sections 8 and 9 and are not counted as requirements. Phase 0A owns 55 requirements (WEB and BRD). Phase 0B owns 17: FR-SEN-001, FR-SEN-013, FR-SEN-014, FR-EVD-008, FR-SEC-001 to FR-SEC-005, NFR-SEN-004 to NFR-SEN-006, NFR-EVD-001, NFR-SEC-001 and NFR-SEC-003 to NFR-SEC-005. Phase 1A owns 13 new requirements (FR-SEN-015 to FR-SEN-023 and NFR-SEN-007 to NFR-SEN-010) and the 1A parts of FR-SEN-002 to FR-SEN-004 and NFR-SEN-002. Phase 1C owns FR-SEN-010 and 7 new requirements (FR-SEN-024 to FR-SEN-028, NFR-SEN-011 and NFR-PRV-003). Phase 1E owns 4 (FR-SEN-029 to FR-SEN-031 for slice 1E-1, required for the 1E gate, and the conditional FR-SEN-032 for slice 1E-3, which no gate requires until the owner lifts its conditions). Their status is recorded only in the traceability matrix.

## 16. Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-06 | Claude Code (cloud initialization session) for the product owner | Initial draft from CLAUDE.md Revision 2.0 and the master initialization prompt; Phase 0A website requirements in full detail; owner approval pending |
| 0.2 | 2026-12-07 | Claude Code (local Phase 0B session) for the product owner | Phase 0B finalization of the foundation, ForgeSensor and evidence-contract areas: added FR-SEN-013, FR-SEN-014, FR-EVD-008, NFR-SEN-004 to NFR-SEN-006, NFR-SEC-003 to NFR-SEC-005, CON-018, ASM-013 and ASM-014; FR-EVD-001 moved to Phase 2A (REC-0B-01); current state updated. Owner approval (OD-01) still pending |
| 0.3 | 2026-12-07 | Claude Code (local Phase 0B session) for the product owner | Owner-requested gap analysis for integrated project management and AI-powered team collaboration: added FR-LIF-007 to FR-LIF-012 (work items, status derived from records, project progress, discussion threads with mentions, AI summaries and handoff notes, run handoff), FR-AUT-006 (issue tracker linking), FR-WAP-004 and FR-EXT-004 (views and notifications), NFR-SEC-006 (no widened access), OD-16, a retention row and an out-of-scope statement. No existing requirement, acceptance criterion or phase changed. Daniel approved the ten requirements on 2026-12-07 under OD-01 (DEC-0B-17); the prompts for 7D, 10B, 11A and 11B now reference them. OD-16 stays open |
| 0.4 | 2026-12-07 | Claude Code (local Phase 1A session) for the product owner | Phase 1A ForgeSensor portable core: added FR-SEN-015 to FR-SEN-023 and NFR-SEN-007 to NFR-SEN-010; counts and status note updated. Written on 0.2 in parallel with revision 0.3 (PR #4); the merge that brought both into `main` reconciled the counts to 287 (236 FR, 51 NFR), checked against the requirement IDs the document defines (REC-1A-05). Owner approval (OD-01) still pending. Editorial on the merge into `main` (no requirement changed): repository location and pull request links updated for the transfer to `officialjwise/AgentForge` (ADR-0013); Phase 0B and 1A context rows record their merges |
| 0.5 | 2026-12-07 | Claude Code (local website back-port session) for the product owner | Reconciliation of the mirror's proposal PM-NEW-1 to PM-NEW-3 (`officialjwise/AgentForge-Web` `docs/handoff/pm-collaboration-requirements.md`, imported to `docs/planning/handoffs/website/`) with version 0.4. Added FR-LIF-013 (milestone target date and derived at-risk state, PM-NEW-1), FR-WAP-005 (board view whose moves only request FR-LIF-008 state changes, PM-NEW-2) and FR-WAP-006 (per-project activity feed scoped to readable subjects, PM-NEW-3); counts 290 (239 FR, 51 NFR); the out-of-scope statement, the LIF introduction and OD-16 name the new rows. Daniel approved the three on 2026-12-07 (DEC-WEB-02). No existing requirement, acceptance criterion or phase changed. Prompts 07d and 11a (revision 1.2) now name them (7D-F16, 11A-F22, 11A-F23) with their acceptance criteria; OD-16 stays open |
| 0.6 | 2026-12-08 | Claude Code (local Phase 1C session) for the product owner | Phase 1C ForgeSensor file and network metadata: added FR-SEN-024 to FR-SEN-028 (file events, outbound TCP events with socket-map attribution, path redaction policy, coverage report, hook group configuration), NFR-SEN-011 (loss accounting and bounded maps for the new groups) and NFR-PRV-003 (no content, payload, argument or environment bytes; no out-of-scope events); section 12.3 names what the sensor collects; counts 297 (244 FR, 53 NFR). FR-SEN-010 is unchanged and stays the umbrella requirement. Owner approval (OD-01) still pending |
| 0.7 | 2026-12-08 | Claude Code (local Phase 1C session) for the product owner | Phase 1E scheduled by the owner after Phase 1D (DEC-1C-27): added FR-SEN-029 (inbound TCP accept metadata), FR-SEN-030 (UDP connect metadata), FR-SEN-031 (connect result) for slice 1E-1 and the conditional FR-SEN-032 (file read and write operation metadata) for slice 1E-3; counts 301 (248 FR, 53 NFR). Slice 1E-2 produces ADRs and adds no requirement. No Phase 1C requirement changed. |
