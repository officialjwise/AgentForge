# Trust domains and boundaries

**Status:** Initial (2026-12-06). The domains, identities and controls below are the approved design from [CLAUDE.md](../../CLAUDE.md); most components that enforce them are still **Planned**. Since Phases 3B and 3C, on development machines only, the customer API and the administration API enforce the rows marked **3B** and **3C** below. The Phase 0A website applies the subset that is relevant to a static site. Amended 2026-12-08 by the planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36): section 2.1 and the rows marked **Planned** describe design only.
**Related:** [ARCHITECTURE.md](../../ARCHITECTURE.md), [overview.md](overview.md), [threat model](../security/threat-model.md), [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [environment matrix](../operations/environment-matrix.md), [platform administration](../security/platform-administration.md), [managed execution](managed-execution.md)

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

### 2.1 Administration plane and managed workers (planning amendment, 2026-12-08)

The amendment adds no fifth trust domain. It places two new parts inside the existing ones and gives each its own boundary (threat model TB-13, TB-14 and TB-15).

| Part | Domain | Boundary | Key controls |
|---|---|---|---|
| Administration plane: the privileged administration entry point and the Platform Administration Console (`apps/admin`) | Production, as a separately bounded part | TB-13 (staff to administration plane) | Separate origin, staff-only realm, sessions and token audience; its own process identity, database role, network policy and secret access; phishing-resistant MFA for production staff roles; action classes A to D; no standing access to customer content ([ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md), [ADR-0017](../adr/ADR-0017-platform-identity-roles-and-privileged-access.md)) |
| Managed workers: one ephemeral provider VM per active run | Execution | TB-14 (control plane to managed worker) | Verified enrollment, run-scoped short-lived credentials, no ambient cloud credentials, deny-by-default egress, no reassignment across tenants, teardown with residual-data checks ([ADR-0019](../adr/ADR-0019-managed-execution-isolation-and-tenancy.md)) |
| Preview forwarding for managed workspaces | Execution | TB-15 (preview forwarding) | Scoped, authenticated forwarding on a separate origin; never public by default; no control-plane credentials |

Additional domain rules:

5. Platform is a scope, not a tenant: no tenant identifier, tenant role or token claim confers a platform permission, and no platform role has standing access to customer content (FR-IDN-009).
6. A compromise of the customer entry point must not by itself give access to the administration entry point.
7. A worker's own report is never the source of its identity, tenancy, capabilities or evidence coverage.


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
| Human user, 3B | People using CLI, extension, IDE, Forge Web, customer portal | OIDC identity provider (Keycloak in development), with a second factor; company sign-in is [planned](identity-federation.md) | A browser holds one random session value and no token; other clients hold access tokens of five minutes, refreshed with rotation. Each request checks the session. Organization, project and case roles come from our database ([ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md), [ADR-0042](../adr/ADR-0042-organizations-roles-and-permission-matrix.md)) | Be inferred from a client claim or payload |
| Organization administrator, 3B | Customer administrators | Role grants in our database: `org_owner`, `org_admin`, `security_admin`, `billing_admin` | Administrative scope within one tenant, with a second factor | Modify or delete evidence; read the evidence of a case without being a member of it; approve their own request |
| Platform principal (staff), 3C | J-Wise staff holding one or more of the nine platform roles | Staff-only realm, separate from the customer realm; a passkey, except on a developer's computer that says otherwise | A browser session of its own, never an access token; platform scope only; roles come from our database, elevated ones end, and changes are approved by class ([ADR-0047](../adr/ADR-0047-administration-entry-point.md)) | Read or change customer content without a delegated access grant or break-glass grant; approve their own class C action; modify or delete evidence or the administrative audit trail |
| Delegated access grant, 3C | Support staff acting on a customer's request | The customer's owner or security administrator, through the customer API | One organization or one project, reading only, expiring, revocable, on record in both trails; used with a ticket that ends with the staff session | Impersonate the customer, carry customer credentials or outlive its expiry |
| Break-glass grant, 3C | An authorized platform role in an emergency | An independent approver (class C) | One organization, one kind of content, an owner-approved maximum duration with no automatic renewal (OD-19); customer notified unless a documented legal delay applies | Give general database access, unrestricted credentials, evidence modification or unscoped content |
| Recovery trust anchor, 3C (custody open) | Recovery of an owner, of the operational role or of acting alone, when nobody eligible remains | Held outside the application and outside the cloud account it recovers; custody approved by the owner before production (OD-18) and not recorded in this repository | One use per recovery, after a waiting period and notification | Act as a standing or unrestricted master credential |
| Customer's service identity, 3B | A customer's worker, collector, automation or integration | A client of its own at the identity provider, registered by the API; it proves itself with its own key or a secret shown once ([ADR-0044](../adr/ADR-0044-service-identities.md)) | One organization and a list of actions; stopped at once when disabled or rotated | Do what needs a person: cases, evidence, people, approvals, other service identities |
| Platform service identity | Each platform service | Workload identity (mTLS or OIDC client credentials) | Per service, rotated | Act for a tenant without a tenant-bound request context |
| Agent run grant | ForgeHarness and specialized agents | Control plane after a policy decision | Per run, step and tenant, short-lived, listing allowed tools, paths, resources and budgets | Elevate itself or another agent; outlive its run |
| Backend enrollment identity | Remote VM or server backends, managed sandboxes | Enrollment through ForgeRuntime with mutual authentication | Per backend, certificate rotation | Be trusted from a URL alone; submit events for another tenant |
| Development worker, 4A | A local or fake worker on the broker's own machine | A credential in a development file, stored there as a hash with one tenant, one backend name and one kind; replaced by enrollment in 4D ([ADR-0051](../adr/ADR-0051-runtime-rpc-and-module-layout.md)) | Loopback only, `dev` and `test` only | Be accepted from another machine; name its own tenant; call the interface of callers |
| Service that calls the runtime, 4A | The later harness, policy and MCP services; today only tests | The identity provider, with the audience `forge-runtime`. No such token is issued yet, so tests sign their own | One tenant and a list of permissions from a development file, until 3B's service identities are asked | Start a run without a verified decision; reach the interface of workers |
| Managed worker identity, Planned 9C | Each ephemeral managed worker VM | Enrollment verified against provider facts, bound to one run and tenant | The life of one run; short-lived run-scoped credentials from the secret broker | Be accepted on a self-reported identity or capability; be reused for another tenant; hold ambient cloud credentials |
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
| Client, 3B | Control plane | User requests | OIDC with PKCE, session checked in the database and at the provider, CSRF token for browsers, schema check, server-side authorization on every request, limits per caller and address; client claims are never trusted. TLS comes with the first deployment | Hash-chained audit trail per organization, correlation ID |
| Control plane, 3B | Identity provider | Sign-in, renewal, session checks, registration of service clients | Signed client assertions with keys that only the API process holds; the provider says who somebody is, never what they may do | Sign-in events at the provider, audit entries for sessions and service identities |
| Staff client (`apps/admin`), Planned 11C | Administration entry point, 3C | Administrative requests | Separate origin and staff realm, restricted network path (private network or identity-aware access, OD-20; not an IP allowlist alone), server-side authorization and action class on every request | Administrative audit record (tamper-evident), correlation ID |
| Administration plane, 3C | Customer resources | Support and emergency access | Delegated access grant or break-glass grant only; never a broad credential or impersonation. The administration process cannot read them: its ticket is used at the customer API, which checks it on every request | Grant, use and revocation records; customer notification |
| Relay process, 3C | Identity provider's administration | Creating, disabling and re-enabling accounts, ending sessions, removing second factors | One client per realm that may manage people only; work only from decisions stored in the database; a residual risk (R-21) | Entries in the platform's trail, findings when the provider refuses |
| Control plane | Model provider | Minimized context, plans, tool schemas | Policy-approved provider and model profile, redaction, no secrets, visible and approved fallback (especially to a different provider), budgets and timeouts | Model ID, provider, run and step IDs, token usage, hashes of inputs and outputs where approved |
| Control plane | Execution | Run specification, capability grant, workspace configuration | Deterministic policy decision first; short-lived grant; secret broker instead of raw credentials | Policy decision ID, approval ID, run and attempt IDs |
| Control plane | Managed worker, Planned 9C | Admitted run, lease with fencing token, run-scoped credentials | Admission and reservation first; verified enrollment; a lost lease is reconciled, never replayed blindly; no exactly-once claim | Admission decision, reservation, lease and placement records |
| Managed worker | Evidence, Planned 9C | Sensor and tool records | Authenticated ingestion; treated as untrusted until acknowledged; teardown waits for acknowledgment or records the loss; coverage reported in six dimensions | Evidence records, coverage report, acknowledgment |
| Execution | Control plane | Tool results, bounded output, artifact references | Size limits, schema validation; content treated as untrusted data, including prompt injection | Tool call record with exit status, duration, truncation flag |
| Execution | External network | Package downloads, authorized web fetches, preview traffic | Deny-by-default egress, approved destinations, SSRF protection on redirects and DNS resolution | Egress decisions and denials |
| Execution and control plane | Evidence | Sensor events, tool, approval and decision records | Authenticated ingestion, tenant derived from identity, signature verification, schema validation | Evidence records with hashes and signatures |
| External sources | Evidence | Git provider events, CI attestations, CloudTrail | Webhook signature verification, delivery ID deduplication, CloudTrail digest validation | Evidence records referencing provider event IDs |
| Evidence | Investigators | Case data, timelines, exports | Case-scoped read grants, audited reads, export approval, redaction. The API side exists (3B) and answers "unavailable" until the vault is connected | Access records in the control plane and custody records in the vault, sharing one access ID ([ADR-0045](../adr/ADR-0045-cases-and-access-to-evidence.md)) |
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
| Managed execution environments (Phase 9C, each with its own owner approval) | Execution, in an account separate from control, production and evidence | None exists or is approved (CON-021, OD-22); region open (OD-09) |
| Hostinger KVM 4 (Coolify) | None | Excluded |

## 7. Residual risks

These risks remain after the planned controls. They are stated so that reports and product claims stay honest.

| Risk | Why it remains | How it is handled |
|---|---|---|
| A compromised host or kernel falsifies or suppresses events | The sensor runs on the host it observes; signing cannot make a dishonest source truthful | Independent corroboration from Git, CI and cloud audit; gaps, heartbeats and sequence numbers reported; relationships labeled with confidence |
| A collector signing key is compromised | Keys live on or near monitored hosts | Enrollment, rotation, revocation and historical verification; key IDs on every signature |
| A compromised identity provider signs in as anybody | It is the source of every sign-in, and a valid session is all it takes | Separate realms for customers and staff, roles never taken from tokens, a fresh second factor for sensitive actions (also stated by the provider), audit entries of our own, evidence access limited to case members. None of this prevents it; the production provider's hardening and monitoring is part of OD-10 |
| Container escape | Containers share the host kernel | VM or microVM isolation for hostile code once validated; containers alone are not treated as sufficient |
| No hardware-backed isolation in the local lab | Nested virtualization is not available or verified on the M2 VirtualBox lab | Capability-aware runtime adapters, unsupported backends labeled, no silent isolation downgrade; hardware-backed tests deferred to an approved environment |
| The local backend isolates nothing (4A) | It starts ordinary processes of the user. The file API stays in the workspace; a process can read and change whatever that user can | Reported as `trusted_local_none` in every capability report, never chosen automatically, refused for untrusted runs and for limits it cannot enforce, and only in directories that both the principal and the worker's operator named |
| gVisor changes telemetry visibility | Syscalls are intercepted in user space | Coverage tested inside and outside the sandbox; gaps reported |
| Data exposure to model providers | Prompts leave AgentForge's control | Minimization, redaction, approved providers, no secrets, auditable fallback |
| Prompt injection through repository content, web pages or tool output | Models cannot reliably ignore embedded instructions | Policy decisions independent of the model; approvals bound to exact actions; content handled as data |
| Insider abuse by an administrator | Administrators hold broad platform rights | Separation of duties, audited reads, Object Lock retention, evidence writers separate from administrators |
| Single-operator mode is not dual control (R-14) | One person may hold the roles that would otherwise check each other | Class B delay, out-of-band notification, cancellation and retrospective review; class C never self-approved; the mode is temporary and never returns automatically |
| Provider hypervisor trust (R-15); root on a worker VM or a compromised worker kernel (R-19) | Managed workers run on a provider's hypervisor, and the collector runs inside the guest it observes | One VM per run, no cross-tenant reuse, source trust reported as `guest_observed`, independent corroboration; no attestation claimed until a mechanism is validated (OD-30) |
| Spending is not bounded in real time (R-16); bounded collection on workers (R-17); a hash chain does not stop a privileged rewrite before anchoring (R-18) | Provider billing lags, buffers are finite, and anchoring is periodic | Reservations before work and reconciliation after; loss counted and reported; external anchoring and outbox reconciliation ([threat model section 8](../security/threat-model.md#8-residual-risks)) |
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
| Administration access mechanism and staff realm hosting (OD-20); single-operator, recovery and break-glass values (OD-17 to OD-19) | Phase 3C and Phase 11C, owner approval |
| Paid environments for managed execution (OD-22); same-tenant sharing, reuse, warm capacity and overcommit (OD-24); attestation mechanism (OD-30) | Phase 9C, owner approval per environment |
