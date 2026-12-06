# Trust domains and boundaries

**Status:** Initial (2026-12-06). The domains, identities and controls below are the approved design from [CLAUDE.md](../../CLAUDE.md); none of the platform components that enforce them exist yet (all **Planned**). The Phase 0A website applies the subset that is relevant to a static site.
**Related:** [ARCHITECTURE.md](../../ARCHITECTURE.md), [overview.md](overview.md), [threat model](../security/threat-model.md), [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [environment matrix](../operations/environment-matrix.md)

## 1. Why trust domains

AgentForge runs untrusted code, calls external model providers, acts on customer repositories and clouds, and claims to preserve evidence that can be checked later. Those goals only hold if components with different trust levels are separated, and if every crossing between them is explicit, authenticated, authorized and recorded. The platform defines four trust domains: **production**, **execution**, **development** and **evidence**.

## 2. The four trust domains

| Domain | Contains | Writers | Key controls |
|---|---|---|---|
| Production | The hosted control plane serving customers, production deployments of customer applications approved through ForgeDeploy, production databases and secrets | Reviewed, signed releases promoted by digest; authorized operators through audited, least-privilege paths | Separate cloud accounts and networks, no public databases, restricted egress, short-lived credentials, environment-specific deployment approval, no direct schema edits |
| Execution | Agent workspaces, sandboxes, ForgeTerminal and ForgeBrowser workers, build runners, MCP tool execution, previews of generated applications | Runs authorized by a policy decision; nothing else | Isolation per run (container, VM or microVM as validated), non-root, read-only root where compatible, quotas, deny-by-default egress, secret broker, no ambient cloud credentials, hard timeouts, ForgeSensor coverage where supported |
| Development | Developer workstations (the Mac), the local Linux lab, Claude Code sessions, CI for AgentForge itself, synthetic fixtures | Authorized contributors and sessions through reviewed pull requests | No production secrets or data, scoped credentials, branch protection, required checks, least-privilege CI tokens, synthetic data only |
| Evidence | Evidence ingestion, append-only store, evidence vault, custody records, signing and verification key material, investigation case data | Evidence writer identities through authenticated ingestion only | Append-only and tamper-evident storage, separate evidence account and KMS keys in enterprise deployments, writers and readers separated from administration and deployment identities, audited reads and exports, no AI mutation or deletion |

Domain rules:

1. Nothing moves from development to production except a reviewed, signed artifact promoted by digest with the applicable approval.
2. Nothing in the execution domain holds credentials that are valid outside its run, tenant and purpose.
3. No identity that can deploy or administer the platform can modify or delete evidence.
4. Tenant boundaries cut across every domain: a tenant's runs, data, credentials and evidence are isolated from other tenants in all four.

### Systems outside every domain

| System | Position |
|---|---|
| Existing Hostinger KVM 4 server running Coolify and production applications | **Excluded.** Not part of any AgentForge trust domain. No access, probing, installation, deployment, telemetry or testing. |
| Model providers (Anthropic, Google) | External processors. Data sent to them leaves AgentForge's control and is minimized, redacted and policy-approved. |
| Git provider, payment provider, cloud provider, external MCP servers, integrations | External systems reached through scoped, authenticated, recorded crossings. |

## 3. Domain diagram

```mermaid
flowchart LR
    subgraph DEV["Development domain"]
        MAC["Mac: authoritative working copy"]
        LAB["Local Linux lab: agentforge-lab"]
        CI["CI for AgentForge (hosted runners)"]
        CC["Claude Code sessions"]
    end
    subgraph PROD["Production domain"]
        CPP["Hosted control plane"]
        APPS["Approved customer deployments"]
    end
    subgraph EXE["Execution domain"]
        WS["Isolated workspaces and workers"]
        PRV["Sandboxed preview origins"]
    end
    subgraph EVD["Evidence domain"]
        ING["Authenticated ingestion"]
        STORE["Append-only store and vault"]
        KEYS["Signing and verification keys (KMS)"]
    end
    EXTP["Model providers"]
    EXTG["Git provider, cloud audit, CI attestations"]
    VPS["Coolify production VPS: excluded"]

    MAC -->|"reviewed PRs"| CI
    MAC -->|"exact commit SHA over SSH"| LAB
    CI -->|"signed artifacts by digest, with approval"| CPP
    CPP -->|"run spec and capability grant after policy decision"| WS
    WS -->|"bounded results as untrusted data"| CPP
    CPP -->|"minimized, redacted prompts"| EXTP
    WS -->|"sensor and tool records"| ING
    CPP -->|"decisions and approvals"| ING
    EXTG -->|"independent events"| ING
    ING --> STORE
    KEYS -.-> ING
    CPP -->|"approved deployment"| APPS
```

The excluded VPS node has no edges by design.

## 4. Identities

| Identity | Used by | Issued by | Lifetime and scope | Must never |
|---|---|---|---|---|
| Human user | People using CLI, extension, IDE, Forge Web, customer portal | OIDC identity provider (ForgeIdentity), with MFA and SSO where configured | Short-lived access tokens, refresh with rotation; organization, project, environment and case roles | Be inferred from a client claim or payload |
| Organization administrator | Customer administrators | ForgeIdentity roles | Administrative scope within one tenant | Modify or delete evidence; approve their own high-risk change where independent review is required |
| Service identity | Each platform service | Workload identity (mTLS or OIDC client credentials) | Per service, rotated | Act for a tenant without a tenant-bound request context |
| Agent run grant | ForgeHarness and specialized agents | Control plane after a policy decision | Per run, step and tenant, short-lived, listing allowed tools, paths, resources and budgets | Elevate itself or another agent; outlive its run |
| Backend enrollment identity | Remote VM or server backends, managed sandboxes | Enrollment through ForgeRuntime with mutual authentication | Per backend, certificate rotation | Be trusted from a URL alone; submit events for another tenant |
| Collector identity | ForgeSensor instances | Enrollment, mTLS, enrolled signing key | Per collector, rotated, revocable, historical verification supported | Have its keys stored in the evidence database |
| GitHub App installation | Git and GitHub MCP server | GitHub App with repository-specific permissions | Short-lived installation tokens | Approve its own PRs, bypass branch protection or force-push by default |
| CI workload identity | GitHub Actions deployments (Phase 9) | Cloud OIDC federation | Short-lived, environment-scoped | Hold long-lived cloud keys |
| Deployment identity | ForgeDeploy | Cloud IAM roles | Per environment, approval-bound | Write to the evidence store or vault |
| Evidence writer | Ingestion | Evidence domain IAM and KMS | Append-only | Read cases, delete or rewrite records |
| Evidence reader and investigator | Investigators, forensic agent | Case-scoped grants | Read-only per case; exports require approval and redaction | Mutate evidence |
| Signing keys | Collectors, evidence batches, release artifacts | KMS or enrolled collector mechanism | Key IDs recorded with every signature; rotation and revocation policy explicit | Be embedded in source, clients or the evidence database |
| Developer | Daniel and authorized contributors | GitHub accounts; lab SSH key (passphrase-protected, stays on the Mac); scoped lab Git credential | Per person | Use production secrets or data in development |
| Claude Code session | Development assistant | Runs under the developer's authority | Per session, no standing root, no secrets | Access the Coolify VPS, request real secrets or run unrestricted privileged commands |

## 5. Boundary crossings

| From | To | What crosses | Mechanism and controls | Recorded as |
|---|---|---|---|---|
| Client | Control plane | User requests | TLS, OIDC with PKCE, server-side authorization on every request, correlation ID; client claims are never trusted | Audit log, correlation ID |
| Control plane | Model provider | Minimized context, plans, tool schemas | Policy-approved provider and model profile, redaction, no secrets, visible and approved fallback (especially to a different provider), budgets and timeouts | Model ID, provider, run and step IDs, token usage, hashes of inputs and outputs where approved |
| Control plane | Execution | Run specification, capability grant, workspace configuration | Deterministic policy decision first; short-lived grant; secret broker instead of raw credentials | Policy decision ID, approval ID, run and attempt IDs |
| Execution | Control plane | Tool results, bounded output, artifact references | Size limits, schema validation; content treated as untrusted data, including prompt injection | Tool call record with exit status, duration, truncation flag |
| Execution | External network | Package downloads, authorized web fetches, preview traffic | Deny-by-default egress, approved destinations, SSRF protection on redirects and DNS resolution | Egress decisions and denials |
| Execution and control plane | Evidence | Sensor events, tool, approval and decision records | Authenticated ingestion, tenant derived from identity, signature verification, schema validation | Evidence records with hashes and signatures |
| External sources | Evidence | Git provider events, CI attestations, CloudTrail | Webhook signature verification, delivery ID deduplication, CloudTrail digest validation | Evidence records referencing provider event IDs |
| Evidence | Investigators | Case data, timelines, exports | Case-scoped read grants, audited reads, export approval, redaction | Custody records |
| Development | Production | Release artifacts | Build once, signed digest, SBOM, provenance attestation, environment approval, health checks, rollback by digest | Deployment record, plan hash, approval |
| Mac | Local Linux lab | Exact commit SHA of a pushed branch | Bounded SSH commands from macOS, separate unprivileged checkout, scoped Git credential; no `.env`, secrets or uncommitted changes | Validation report with SHA, kernel, architecture, toolchain |
| Git provider | Control plane | Webhooks | Signature verification, replay window, deduplication, input persisted before acknowledgment | Delivery ID |
| Payment provider | Billing module | Subscription and payment events | Signed webhooks, replay protection, idempotent durable processing, reconciliation; an entitlement is never granted from a redirect alone | Billing event log |
| MCP gateway | External MCP servers | Scoped tool calls | Pinned server identity, schema and version; scoped or brokered downstream credentials; no forwarded bearer tokens; responses treated as data | Tool invocation record |
| Preview origin | Browser | Generated application previews | Sandboxed origin, restrictive CSP, no control-plane credentials, never executed in a privileged editor or webview | Preview artifact record |
| Public website | Visitors | Static product content | No customer data, no trackers or external analytics, no live forms in Phase 0A | Not applicable |

## 6. Mapping environments to domains

| Environment | Domain | Notes |
|---|---|---|
| Mac with VS Code and local Claude Code | Development | Authoritative working copy |
| Local VirtualBox lab (`agentforge-lab`) | Development (Linux validation, including execution-plane experiments) | Synthetic, bounded workloads only; no production secrets; not a hardware-isolation boundary for hostile code |
| Claude Code on the web | Development | No credentials, no privileged or kernel tests, cannot reach the lab |
| GitHub Actions hosted runners | Development (CI for AgentForge) | Least-privilege tokens; compile-only Linux jobs; no privileged live kernel tests |
| AWS (Phase 9 onward, with approval) | Separate accounts for control, execution, production and evidence | Enterprise target; separate evidence account and KMS keys |
| Hostinger KVM 4 (Coolify) | None | Excluded |

## 7. Residual risks

These risks remain after the planned controls. They are stated so that reports and product claims stay honest.

| Risk | Why it remains | How it is handled |
|---|---|---|
| A compromised host or kernel falsifies or suppresses events | The sensor runs on the host it observes; signing cannot make a dishonest source truthful | Independent corroboration from Git, CI and cloud audit; gaps, heartbeats and sequence numbers reported; relationships labeled with confidence |
| A collector signing key is compromised | Keys live on or near monitored hosts | Enrollment, rotation, revocation and historical verification; key IDs on every signature |
| Container escape | Containers share the host kernel | VM or microVM isolation for hostile code once validated; containers alone are not treated as sufficient |
| No hardware-backed isolation in the local lab | Nested virtualization is not available or verified on the M2 VirtualBox lab | Capability-aware runtime adapters, unsupported backends labeled, no silent isolation downgrade; hardware-backed tests deferred to an approved environment |
| gVisor changes telemetry visibility | Syscalls are intercepted in user space | Coverage tested inside and outside the sandbox; gaps reported |
| Data exposure to model providers | Prompts leave AgentForge's control | Minimization, redaction, approved providers, no secrets, auditable fallback |
| Prompt injection through repository content, web pages or tool output | Models cannot reliably ignore embedded instructions | Policy decisions independent of the model; approvals bound to exact actions; content handled as data |
| Insider abuse by an administrator | Administrators hold broad platform rights | Separation of duties, audited reads, Object Lock retention, evidence writers separate from administrators |
| Clock skew and missing timestamps | Hosts and providers have independent clocks | Multiple timestamps with uncertainty, partial ordering, no global ordering assumption |
| Weaker guarantees in the local dev vault | No Object Lock or separate account locally | Labeled explicitly as a development vault; never presented as production-grade custody |
| Supply-chain compromise | Dependencies and toolchains are external | Pinned versions, lockfiles, SBOM, signatures and provenance, dependency review |
| Developer workstation compromise | The Mac holds the authoritative copy and the lab SSH key | Passphrase-protected key, branch protection, required checks, review of every merge |
| Limited independent human review | A small team may not always provide a second human reviewer | Required reviews follow branch protection; where an independent review was not available, it is recorded rather than implied |
| Owner-reported lab observations | The reference smoke tests were run by the owner, not independently reproduced by Claude | Labeled as historical reference evidence; repository-specific tests required before any sensor gate passes |

Legal admissibility and perfect attribution are never claimed. The platform supports documented chain of custody and review by qualified investigators.

## 8. Open decisions

| Decision | Where it is decided |
|---|---|
| Evidence key hierarchy, per-tenant key separation and anchoring service | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), Phases 0B and 2 |
| Isolation technology for hostile code (VM, microVM or hardened sandbox) | Phase 4C and an ADR, after validation in an approved environment |
| Identity provider (Keycloak or another approved OIDC provider) | Phase 3B |
| AWS account structure, region and retention periods | Phase 9, owner approval |
