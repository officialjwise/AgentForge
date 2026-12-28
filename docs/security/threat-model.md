# AgentForge threat model

| Field | Value |
|---|---|
| Version | 1.18 (Phase 3B, section 10L: what was tried with the real vault process, and what was not; 1.17: Phase 3B: each question of the API and its relay to the vault is on record before it is asked, C-06 and C-16 in section 10L, and an organization that the vault refuses counts as not verified, C-08 and C-11; 1.16: Phase 3B: how the vault hears of the scopes, threats C-12 to C-16 in section 10L; 1.15: Phase 2B: section 10I, the vault process that stays open, threats V-16 to V-20; 1.14: Phase 3B: what the staff see about the vault, threats C-10 and C-11 in section 10L; 1.13: Phase 3B: section 10L, the API's side of the vault connection, threats C-01 to C-09; 1.12: Phase 2A: section 10K, threats G-01 to G-09 of the evidence integrity library; 1.11: Phase 5A.1: section 10J, threats P-01 to P-10, a library that enforces nothing yet; 1.10: a customer who is reset gets a new account at the identity provider: I-38 added, one residual risk of 10H.3 replaced; 1.9: Phase 2B: section 10I, the development evidence vault, threats V-01 to V-15; 1.8: a reset gives a member of staff a new account at the provider: threat I-37, I-33 and 10H.3 updated; 1.7: after the corrections to Phase 3C were read again: two points in 10H.3; 1.6: after the security review of Phase 3C: section 10H updated, threat I-36; 1.5: Phase 3C: section 10H, threats I-20 to I-35, residual risk R-21; 1.4: Phases 3A and 3B: section 10G, boundary TB-16, residual risk R-20; 1.3: documentation correction, DEC-1D-66: D-04 no longer calls the loss ledger authenticated; 10F.3 adds its integrity limits, DC-SEN-044; 1.2: Phase 1D boundary: D-04, D-07, D-11 and 10F.3 updated; 1.1: Phase 1D section 10F: transport, spool and delivery, threats D-01 to D-12; 1.0: platform administration and managed execution planning amendment: actors T-A13 to T-A15, boundaries TB-13 to TB-15, threats TH-14 to TH-30, residual risks R-14 to R-19, section 10E; 0.9: Phase 1C accepted, section 10C statuses; 0.8 added the Phase 1C live results; 0.7 added the temporary public repository visibility, section 10D; 0.6 added the Phase 1C ForgeSensor file and network metadata; 0.5 the Phase 1B eBPF process events) |
| Status | Draft; owner review pending; reviewed at every phase gate and fully in Phase 13 |
| Date | 2026-12-28 (version 0.1: 2026-12-06) |
| Owner | Daniel Amoako Kodua, J-Wise Tech Solutions |
| Method | Asset and actor inventory, trust boundaries, STRIDE per boundary and per module, named threats from `CLAUDE.md` section 8, mitigation register with owning phase, residual risk |
| Related | [SRS-AF-001](../srs/SRS-AF-001.md), [API conventions](../api/conventions.md), [trust domains](../architecture/trust-domains.md), [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [platform administration](platform-administration.md), [managed execution architecture](../architecture/managed-execution.md), [ADR-0016](../adr/ADR-0016-administration-surface-and-api-boundary.md) to [ADR-0022](../adr/ADR-0022-provider-cost-attribution.md), [ADR-0047](../adr/ADR-0047-administration-entry-point.md) |

> **Scope note.** On 2026-12-07 two slices exist as code. The Phase 0A public website is merged on `main`; section 9 covers it. The Phase 0B engineering foundation is on branch `chore/phase-0b-engineering-foundation` and not yet merged; section 10 covers it. The Phase 1A ForgeSensor portable core is on branch `feat/forgesensor-portable-core`, stacked on 0B; section 10A covers it. 0B consists of the native build system, the portable `forge-sensor` core with a deterministic mock event source, the sensor process event contract v1 draft with synthetic fixtures, the read-only environment check script and the CI jobs. Everything else in this document analyzes the planned architecture so that mitigations are designed in from the first commit; no mitigation listed for a later phase exists yet. On 2026-12-23 the slices of Phases 1A to 3C are described in sections 10A to 10H. Each phase prompt must update this document with a slice threat model and mark mitigations Implemented or Verified only with evidence, using the same status vocabulary as the [traceability matrix](../traceability/matrix.md).

## 1. Scope and assumptions

In scope: all AgentForge surfaces, services, native components, data stores, build and release pipelines, the development environment (owner workstation, cloud sessions, CI, the `agentforge-lab` VM) and third-party providers AgentForge depends on.

The existing Hostinger KVM 4 VPS running Coolify and production applications is an in-scope hosting environment only for the isolated public website approved by DEC-OPS-01. Threat analysis for that deployment covers the website container and its boundary to Coolify/other applications. The host itself, other applications and data, and all platform/backend or privileged workloads remain out of scope and must not be probed or tested.

Working assumptions (revisited each phase):

- Providers (GitHub, Anthropic, Google, AWS, the future payment provider, the future identity provider) operate their services as documented, but any single response or webhook may be forged, replayed, delayed or malformed.
- Customer repositories, issues, web pages, documents and MCP tool output may contain malicious instructions (indirect prompt injection).
- Model output is untrusted input. It can be wrong, manipulated or adversarial.
- A monitored host can be compromised. A fully compromised host or kernel can falsify or suppress events (section 8).

## 2. Assets

| ID | Asset | Class | Why it matters |
|---|---|---|---|
| A-01 | AgentForge source code and build pipeline | C1 | Integrity of everything shipped; proprietary value |
| A-02 | Customer repositories, branches, PRs and source code | C2 | Customer IP; tampering leads to supply-chain compromise downstream |
| A-03 | Credentials: provider API keys, GitHub App private key and installation tokens, OIDC client secrets, cloud credentials, webhook secrets | C4 | Direct takeover of integrations and spend |
| A-04 | Signing keys: evidence signing, collector enrollment, release and update signing, Apple/Windows code signing | C4 | Forged evidence or malicious releases trusted by verifiers and clients |
| A-05 | Evidence records, batches, checkpoints and the vault | C3 | Core differentiator; loss or tampering destroys investigative value |
| A-06 | Chain-of-custody and audit logs | C3 | Accountability and non-repudiation |
| A-07 | Identity data: users, memberships, roles, sessions, tokens | C2/C4 | Authorization basis for every action |
| A-08 | Policies, approvals and nonces | C2 | Gate every consequential action |
| A-09 | Model prompts, outputs, run transcripts, scratchpads, artifacts | C2/C3 | Customer IP and possibly secrets or personal data |
| A-10 | Execution workspaces and sandboxes | C2 | Run untrusted code; must contain it |
| A-11 | Entitlement, subscription, usage and billing state | C2 | Revenue integrity; customer trust |
| A-12 | Release artifacts, update manifests, SBOMs and checksums | C0 after release, C1 before | Installed on customer machines |
| A-13 | Public website and public docs content, brand | C0 | Reputation; accuracy of public claims |
| A-14 | Owner workstation, `agentforge-lab` VM, lab SSH key (passphrase-protected) | C1/C4 | Development environment integrity |
| A-15 | Availability of the control plane, runtime and ingestion | n/a | Service continuity; evidence completeness |

## 3. Actors

| ID | Actor | Capability assumed | Typical goals |
|---|---|---|---|
| T-A1 | External attacker | Internet access, scanning, credential stuffing, phishing | Account takeover, data theft, abuse of compute |
| T-A2 | Malicious or compromised tenant user | Valid account in one tenant | Tenant escape, privilege escalation, free compute |
| T-A3 | Indirect prompt injector | Controls content an agent reads (repo files, issues, web pages, documents) | Make an agent exfiltrate secrets, push malicious code, approve itself |
| T-A4 | Malicious or compromised MCP server or tool | Returns arbitrary tool metadata and results | Tool poisoning, schema swaps, token theft, cross-tenant context |
| T-A5 | Compromised dependency or maintainer | Ships malicious package, action or upstream change | Code execution in CI, builds or clients |
| T-A6 | Compromised execution workload | Runs inside a sandbox or monitored host | Sandbox escape, collector tampering, false evidence |
| T-A7 | Compromised collector or host kernel | Root or kernel control on a monitored host | Falsify or suppress events, spoof another collector |
| T-A8 | Malicious insider (J-Wise operator or tenant admin) | Legitimate elevated access | Alter evidence, read other tenants' data, grant entitlements |
| T-A9 | Payment fraudster | Controls a client and can replay or forge requests | Obtain paid entitlements without paying |
| T-A10 | Release tamperer | Network position or storage access | Serve malicious installers or updates |
| T-A11 | Denial-of-service actor | Botnet or expensive requests | Exhaust compute, budgets or ingestion |
| T-A12 | AgentForge's own agents | Model-driven behavior with granted tools | Exceed scope through error or manipulation |
| T-A13 | Attacker holding a platform staff credential or session | A phished, stolen or coerced staff account; a compromised staff workstation | Cross-tenant access, grants to themselves, disabling audit, changing where data flows |
| T-A14 | Abusive user of managed compute | A valid, trial or fraudulent account that can submit runs | Mining, spam, scanning, exhausting shared capacity or the platform's budget |
| T-A15 | Rogue or impersonated managed worker | An instance that claims to be a worker, or a real worker after a workload gained root on it | Receive another tenant's run, steal run credentials, submit false evidence |

## 4. Trust boundaries

```mermaid
flowchart LR
    subgraph PUB["Public internet"]
        VIS["Visitor browser"]
        ATK["Untrusted content: repos, issues, web pages"]
    end
    subgraph EDGE["Public plane"]
        WEB["Public website (static)"]
        DOCS["Public docs, status, downloads"]
    end
    subgraph DEV["User devices"]
        CLI["Forge CLI / Forge IDE / Extension"]
        BROW["Forge Web and portal in browser"]
    end
    subgraph CP["Control plane"]
        GW["API gateway and identity"]
        ORCH["Orchestrator, harness, memory"]
        POL["Policy and approval"]
        MGW["Model gateway"]
        MCPG["MCP gateway"]
        BILL["Entitlements and billing module"]
    end
    subgraph EXT["External providers"]
        LLM["Anthropic / Google APIs"]
        GH["GitHub"]
        PAY["Payment provider"]
        IDP["OIDC identity provider"]
    end
    subgraph EXE["Execution plane"]
        RT["Runtime broker"]
        SBX["Sandboxed workspaces, terminal, browser"]
    end
    subgraph HOST["Monitored Linux host"]
        WL["Workload"]
        SEN["ForgeSensor (kernel eBPF + userspace)"]
    end
    subgraph FOR["Forensic plane"]
        ING["Evidence ingestion"]
        VLT["Vault, custody, provenance"]
    end
    subgraph REL["Release plane"]
        SIGN["Signing service / KMS"]
        STORE["Artifact storage / CDN"]
    end
    subgraph DEVENV["Development environment"]
        MAC["Owner Mac + VS Code + Claude Code"]
        LAB["agentforge-lab VM (loopback SSH)"]
        CI["GitHub Actions (nonprivileged)"]
    end
    COOL["Coolify VPS: isolated public website only (DEC-OPS-01); platform excluded"]

    VIS -->|"TB-01"| WEB
    CLI -->|"TB-02"| GW
    BROW -->|"TB-02"| GW
    GW --> ORCH
    ORCH -->|"TB-03"| MGW
    MGW -->|"TB-04"| LLM
    ORCH --> POL
    POL -->|"TB-05"| MCPG
    MCPG -->|"TB-04"| GH
    ATK -->|"TB-06"| SBX
    POL -->|"TB-07"| RT
    RT --> SBX
    SBX -->|"TB-08"| WL
    SEN -->|"TB-09"| ING
    ORCH --> ING
    ING --> VLT
    GW -->|"TB-16"| VLT
    BILL -->|"TB-10"| PAY
    GW -->|"TB-04"| IDP
    SIGN -->|"TB-11"| STORE
    STORE -->|"TB-11"| CLI
    MAC -->|"TB-12"| LAB
    MAC -->|"TB-12"| CI
```

| ID | Boundary | Crossing |
|---|---|---|
| TB-01 | Visitor browser to public website | Anonymous HTTP; static content only |
| TB-02 | Clients to control plane | Authenticated API calls, SSE, browser-based desktop authorization |
| TB-03 | Orchestrator to model gateway | Prompts, tool schemas, model output (untrusted) |
| TB-04 | Control plane to external providers | Outbound API calls with credentials; inbound webhooks |
| TB-05 | Policy service to MCP gateway and tools | Approved, bound tool invocations and their results |
| TB-06 | Untrusted content into agent context and sandboxes | Repository files, issues, web pages, tool output |
| TB-07 | Control plane to runtime and backends | Run creation, credentials brokering, workspace lifecycle |
| TB-08 | Sandbox to host kernel | Untrusted code execution |
| TB-09 | Collector to evidence ingestion | Signed event batches over mTLS from enrolled collectors |
| TB-10 | Commerce module to payment provider | Hosted checkout redirects, provider API, signed webhooks |
| TB-11 | Release signing and storage to user devices | Installers, update manifests, checksums |
| TB-12 | Owner workstation to lab and CI | SSH to a loopback-only VM; Git pushes; CI jobs on pull requests |
| TB-13 | Platform staff to administration plane (API 3C; console planned, 11C) | Staff-realm sessions and tokens over a private or identity-aware access path; approval, grant and configuration requests |
| TB-14 | Control plane to managed worker (planned, 9C) | Enrollment, leases with fencing tokens, short-lived run-scoped credentials, usage and health reports |
| TB-15 | Preview forwarding to a managed workspace (planned, 9C-3) | Authenticated, expiring, run-scoped HTTP forwarding on an isolated origin |
| TB-16 | Customer API to evidence vault (API side 3B; vault planned, 2B) | Requests to read the evidence of one case; metadata and custody records back |

## 5. STRIDE per boundary

S = spoofing, T = tampering, R = repudiation, I = information disclosure, D = denial of service, E = elevation of privilege. Phase = where the mitigation is built.

| Boundary | STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|---|
| TB-01 | T, I | Script injection or third-party script compromise on the website | Static content, no third-party scripts or requests, strict CSP (section 9) | 0A |
| TB-01 | S | Misleading claims or fake download links on the website | Honest availability labels, no download links before signed releases, content tests | 0A |
| TB-02 | S | Stolen or replayed tokens; phishing of CLI login | OIDC with PKCE, short-lived tokens, audience checks, browser-based desktop authorization, refresh rotation | 3B |
| TB-02 | E | Client claims a broader mode, role or tenant | Server-side authorization; modes enforced as server scope sets; tenant from identity | 3B, 5A |
| TB-02 | R | User denies approving an action | Approvals bound to identity, action and nonce; tamper-evident audit | 5A |
| TB-03 | T, E | Model output requests out-of-scope tools or injected escalation | Schema validation, deterministic policy before execution, no self-granted privileges | 5A, 6B |
| TB-03 | I | Secrets or other tenants' data placed into prompts | Tenant-scoped retrieval, secret exclusion in indexing, redaction | 6C |
| TB-04 | S, T | Forged or replayed webhooks (GitHub, payment) | Signature verification on raw body, timestamp tolerance, delivery ID dedupe, persist before ack | 5B, 10B, 14C |
| TB-04 | I | Provider keys leaked through logs or clients | Keys server-side only, secret manager, redaction, client bundle scans | 6A |
| TB-04 | D | Provider outage or rate limiting stalls runs | Timeouts, bounded retry, explicit failure states, visible policy-approved fallback | 6A |
| TB-05 | T | Tool schema swapped after approval (rug pull) | Pin tool metadata and versions; approval binds schema version and normalized arguments; re-evaluate before execution | 5A |
| TB-05 | E | MCP server receives user bearer tokens and reuses them | No token passthrough; scoped downstream credentials; audience validation | 5A |
| TB-06 | T, E | Indirect prompt injection in repository or web content | Content treated as data; policy independent of model; approvals for consequential actions; injection test fixtures | 5A, 6B, 6E |
| TB-07 | S | Spoofed backend or rogue worker enrollment | Mutual authentication, enrollment, certificate rotation, remote URL untrusted until verified | 4D |
| TB-07 | I | Credentials copied between backends | Secret broker, short-lived scoped credentials, no silent migration | 4C, 4D |
| TB-08 | E | Sandbox escape by hostile code | Isolation defaults (non-root, read-only root, no Docker socket, egress deny, quotas); containers not trusted alone; VM/microVM where validated | 4C |
| TB-08 | D | Resource exhaustion by workloads | Quotas, hard timeouts, process-group cleanup | 4B, 4C |
| TB-09 | S | Collector impersonation or cross-tenant event spoofing | Enrolled collector identity with mTLS, tenant from enrollment, signature verification | 1D, 2A |
| TB-09 | T, R | Events altered, deleted or reordered in transit or storage | Per-source hash chains, signed batches, anchored checkpoints, append-only ingestion | 2A, 2B |
| TB-09 | D | Event floods or backpressure causing loss | Bounded buffers, explicit loss policy, drop counters, spool, rate limits | 1D |
| TB-10 | S, E | Entitlement granted from redirect or client claim | Server-authoritative entitlements only after verified provider state | 14C |
| TB-10 | I | Card data exposure | Hosted or tokenized checkout; AgentForge never receives card data | 14C |
| TB-11 | T | Malicious installer or update served | Code signing and notarization, signed update manifests, checksums, revocation | 12C, 14D |
| TB-11 | S | Downgrade to a vulnerable version | Monotonic version checks, manifest expiry, authorized rollback only | 14D |
| TB-12 | E | Cloud session or CI gains access to the lab or production | Lab reachable only via the Mac's loopback alias; no privileged CI runner; website-only Coolify app isolated from other applications; platform host use excluded | 0B, DEC-OPS-01 |
| TB-12 | T | Malicious dependency executes in CI with write tokens | Least-privilege workflow tokens, pinned actions by SHA, no secrets on untrusted PRs | 0A, 0B |
| TB-13 | S, E | Customer token or stolen staff session used at the administration API; self-granted role (TH-14, TH-18) | Separate realm and audience; separate process and database role; phishing-resistant MFA and step-up; action classes; no self-grant | 3C, 11C |
| TB-13 | I, R | Operator reads tenant content or denies an action (TH-15, TH-17) | No standing access; delegated access validated per request; hash-chained audit anchored outside the administration plane | 3C |
| TB-14 | S, T | Forged worker enrolls; stale worker writes after lease expiry (TH-21, TH-23) | Enrollment from independently verified provisioning metadata; fencing tokens; revocation and quarantine | 4D, 9C-1, 9C-2 |
| TB-14 | I, D | Workload steals run credentials; one tenant exhausts the fleet or the budget (TH-22, TH-24) | No ambient credentials, metadata service blocked; admission with reservation, quotas and ceilings | 4C, 9C-1, 9C-2 |
| TB-15 | I, E | Preview reachable by another tenant or the public; preview page reaches control-plane state (TH-29) | Authenticated, expiring, run-scoped forwarding; isolated origins; revocation; no public worker port | 6E, 9C-3 |
| TB-16 | E, I | The API asks for evidence outside the case, or a replayed request is answered | A signed request that expires within seconds and names caller, case, scope and purpose; the vault checks it against the scope it holds itself | 2B, 3B |
| TB-16 | R | An answer is given without a custody record | The API stores each attempt before it asks and the outcome before it shows anything; the vault stores its custody record before it releases anything | 2B, 3B |

## 6. STRIDE per major module

Each table lists the most significant threat per STRIDE category, its mitigation and the phase that builds the mitigation. Every phase prompt expands its module's table into a slice threat model.

### 6.1 ForgeSensor

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Another process or host impersonates the collector | Enrolled collector identity, mTLS, per-collector signing keys, tenant bound at enrollment | 1D |
| T | Monitored workload tampers with collector process, config or spool | Collector runs outside the workload's cgroup and user; spool encrypted with bounded size; config version and binary digest reported | 1D |
| R | Collector denies having emitted or dropped events | Sequence numbers, heartbeats, drop counters, signed batches | 1B, 1D |
| I | Capture of secrets, command arguments, file contents or payloads | Allowlisted cgroups only; metadata only; no payloads; redaction before transport | 1C |
| D | Event floods or ring buffer overflow; kernel path blocked | Bounded ring buffer, explicit drop policy and counters, never block the kernel path | 1B, 1D |
| E | Loader runs with excessive privileges | `CAP_BPF` and `CAP_PERFMON` where sufficient; justified exceptions; privileged loader separated from unprivileged processing | 1B |

### 6.2 ForgeForensics and evidence vault

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Forged batches from unenrolled sources | Signature verification at ingestion against enrolled keys; reject unknown key IDs | 2A, 2B |
| T | Alteration, deletion or reordering of stored evidence | Append-only storage, per-source hash chains, externally anchored checkpoints, Object Lock in production | 2B, 9B |
| R | Investigator denies accessing or exporting evidence | Tamper-evident custody log of every access and export | 2B |
| I | Over-broad evidence access across cases or tenants | Case-scoped authorization, tenant-scoped storage, audited reads, redacted exports | 2B, 3B |
| D | Ingestion overload causes silent loss | Backpressure, rate limits per collector, gaps recorded explicitly | 2B |
| E | Admin or AI agent mutates evidence | No evidence mutation or deletion tool for agents; separate writer, reader and admin identities; Object Lock | 5C, 9B |

### 6.3 Identity and control plane

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Token theft, session fixation, credential stuffing | OIDC, PKCE, MFA via identity provider, short-lived tokens, refresh rotation | 3B |
| T | Request tampering, mass assignment | Strict schema validation with `additionalProperties: false`, ETags | 3A |
| R | Disputed administrative actions | Structured, tamper-evident audit records with request IDs | 3B |
| I | Cross-tenant reads, IDOR, verbose errors | Tenant from identity, 404 across tenants, Problem Details without internals | 3B |
| D | Expensive queries, unbounded lists | Cursor pagination with limits, rate limits, quotas | 3A |
| E | Role escalation through user-supplied IDs | RBAC/ABAC evaluated server-side; IDs never authorize; authorization matrix tests | 3B |

### 6.4 ForgeCore: model gateway, harness, memory, index

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Spoofed provider responses through misconfigured endpoints | Official SDKs, TLS, configured endpoints only | 6A |
| T | Prompt injection changes plans or tool arguments | Policy decisions independent of model; schema validation; approvals for consequential actions | 6B |
| R | Unclear who or what initiated an action | Run, step, attempt, tool call, policy and approval IDs recorded and linked to evidence | 6B |
| I | Secrets or other tenants' code in context or prompts | Tenant-scoped retrieval, secret exclusion, redaction, no hidden reasoning capture | 6A, 6C |
| D | Runaway loops, token or cost exhaustion | Step, token, time, cost and concurrency limits; budgets; cancellation | 6A, 6B |
| E | Model output grants itself tools or broader scopes | Capability grants are server-side; no model instruction can change them | 5A, 6B |

### 6.5 ForgeMCP and Git

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Malicious server impersonates a trusted one | Pinned server identity and tool metadata; allowlisted remote servers | 5A |
| T | Tool definition changes after approval; path traversal through tool args | Approval binds schema version and normalized arguments; restricted roots; symlink resolution | 5A |
| R | Merge or push without attributable approval | Head SHA and checks bound to merge; provider response and commit SHA recorded | 5B |
| I | Token passthrough to third-party servers | No arbitrary bearer forwarding; scoped downstream credentials | 5A |
| D | Slow or hanging tools block runs | Timeouts, cancellation, bounded payloads | 5A |
| E | Agent approves its own PR or bypasses branch protection | GitHub App permissions; branch protection enforced; separate user and app identities; no force-push by default | 5B |
| I | A repository is created public, or a draft reaches the wrong recipients | Private by default; public creation needs its own disclosure confirmation; the review shows the full destination, recipients and content; the approval binds to them | 5B, 5D |
| T | Content changes after review (edited body, added recipient, other account) | Single-use approval bound to workspace, actor, account, destination, operation and exact content; an edit or expiry invalidates it | 5D |
| E | A personal consent or a reminder used as authority for a team change | Personal grants never extend to a team; organization installations need admin approval; a reminder notifies only and never authorizes a message or change | 5D |
| S | Provider consent callback replayed or bound to the wrong tenant | Callback state bound to tenant, principal and nonce; replay rejected; membership and policy rechecked at execution | 5D |
| R | A write times out and is repeated, or its outcome is unknown | Operation ID persisted before dispatch; redacted receipts and provider IDs; uncertain outcomes reconciled before any retry | 5D |
| I | Retrieved mail, messages or documents carry injected instructions or secrets | Treated as untrusted data; tokens and message bodies kept out of telemetry; scopes limited to selected resources | 5D |
| D | Provider rate limits or outages stall runs | Rate limits respected; timeouts and cancellation; per-item outcomes | 5D |

### 6.6 ForgeRuntime, ForgeTerminal and ForgeBrowser

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Rogue backend enrolls; DNS rebinding to internal services | Mutual authentication; SSRF protections on redirects and DNS resolution | 4D, 6E |
| T | Shell injection through command construction | argv invocation by default; explicit shell mode recorded | 4B |
| R | Disputed command execution | Exit status, duration, output references and truncation recorded per invocation | 4B |
| I | Host cookies, files or cloud credentials exposed to agents | Ephemeral browser contexts; no host mounts beyond workspace; no ambient credentials | 4C, 6E |
| D | Fork bombs, output floods, orphaned processes | Quotas, bounded output, process groups, cleanup tests | 4B, 4C |
| E | Container escape; Docker socket abuse | No Docker socket; non-root; read-only root; containers not trusted alone for hostile code | 4C |
| S | A worker claims another tenant or backend, or a caller acts as a worker | Tenant, name and kind come from the credential, never from the message; separate services with separate authentication; loopback only until 4D | 4A |
| S | A decision is used twice, for another run or after its end | One decision starts one attempt; it binds action, `spec_hash`, tenant, project, principal and mode, and is checked again before the start | 4A, 5A |
| T | A path leaves the workspace through `..`, an absolute path, a symlink or a hard link | One normalization, access through `os.Root`, no write through a symlink or to a file with several links, race tests. A file with several links can be read | 4A |
| T | A late report of a replaced attempt overwrites the state | Fencing token on every command; reports belong to a subscription for one attempt on one connection, and count only while that attempt is the current one; optimistic versions; one broker per database | 4A |
| R | A lost connection leads to a second execution of the same step | Intent stored before the start; events numbered without gaps; an outcome nobody can observe is `unknown_outcome` and is never repeated on its own | 4A |
| I | One tenant reads the runs, files or output of another | Tenant from the token; forced row-level security; another tenant's ID answers as an unknown one | 4A |
| I | The worker's own environment or credential reaches a process | Environment built from nothing. On the local backend a run has the same user as the worker, so this keeps the credential out of the environment of the run and not out of its reach: such a run can act as the worker. A separate user comes with the first isolated backend | 4A; 4C, at the latest 4D, for the separate user |
| E | An untrusted run lands on a backend without isolation | Refused at creation, before the start and in the adapter; no downgrade path. The broker chooses a fake backend by itself in `test` only | 4A |
| T | A process that nobody can reach goes on beside a new run on the same files | The run stays `unknown_outcome` and needs attention; its workspace takes no run, no file access and no removal until the worker finds nobody in the process group | 4A; a time limit that outlasts the worker in 4B |

**Open in 4A.** A process of the local backend is not confined: it has the rights of the user who started the worker, network included. A child that leaves its process group can outlive its run, which the cleanup report cannot see. Policy decisions, the directory of services and worker credentials are files that whoever controls the machine can write; the broker therefore refuses every environment but `dev` and `test`. No sensor observes this backend; its report gives sensor coverage as `not_verified`.

### 6.7 ForgeArtifacts and previews

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Preview content imitates control-plane UI to phish approvals | Separate sandboxed preview origin; clear origin indicators | 7C |
| T | Approved artifact edited without invalidating approvals | Approvals bound to revision and hash; dependent approvals invalidated | 7A |
| R | Disputed approval of a design | Review history with identities and revisions | 7A |
| I | Untrusted HTML reads tokens from privileged webview | Restrictive CSP, no credentials on preview origin, never execute untrusted HTML in privileged contexts | 7C, 11B, 12B |
| D | Oversized artifacts or render bombs | Size limits, render timeouts | 7A |
| E | Script in a preview performs actions as the user | Preview origin has no control-plane session | 7C |

### 6.8 ForgeShield and investigation

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Forged findings or alerts | Findings carry source and evidence references; scanner identity recorded | 8A |
| T | AI investigator alters conclusions or evidence | Read-only case scope; reports must cite evidence IDs; deterministic timeline available without LLM | 8B |
| R | Disputed containment action | Separate scoped approval for every response action; audited | 8A |
| I | Case data exposed beyond case members | Case-scoped authorization; redacted exports | 8B |
| D | Alert storms hide real incidents | Rule tuning, deduplication, review queues | 8A |
| E | Autonomous destructive containment | Prohibited; every action requires approval and preserves evidence | 8A |

### 6.9 ForgeDeploy and cloud

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Pipeline impersonation to obtain cloud credentials | GitHub OIDC with scoped trust policies; no static keys | 9A |
| T | Artifact swapped between build and deploy | Build once; promote by signed digest; provenance verification | 9A |
| R | Unattributed infrastructure change | Terraform plan hash, approval and cloud request IDs recorded | 9B |
| I | Terraform state or logs leak secrets | Encrypted, locked remote state with scoped access; redaction | 9B |
| D | Runaway cloud spend | Budget alerts, cost limits, idle teardown, no automatic spending | 9B |
| E | Customer pipeline credentials cross tenants | Separate pipelines and credentials per tenant and environment | 9A |

### 6.10 Automations

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Forged webhook triggers an automation | Signature verification, replay window, delivery ID dedupe | 10B |
| T | Automation edited to broaden scope | Versioned records; review; agents cannot broaden schedules or scopes | 10B |
| R | Disputed automated action | Actor, trigger, configuration revision, input and output hashes, approvals recorded | 10B |
| I | Untrusted payload content leaks into privileged prompts | Payload isolation and validation; content treated as data | 10B |
| D | Missed or duplicated schedules, retry storms | Timezone and missed-run policy; bounded retries; DLQ | 10B |
| E | Automation sends messages, merges or deploys without approval | Approval policy enforced for every external action | 10B |

### 6.11 Commerce and entitlements

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Forged payment webhooks; client claims a paid plan | Signed webhooks; entitlements only from verified provider state | 14C |
| T | Tampered plan, price or quantity in checkout requests | Prices and plans resolved server-side; provider-hosted checkout | 14C |
| R | Customer disputes charges or seat changes | Audited billing actions; reconciliation records | 14C |
| I | Card data or invoices exposed | No card data handled; invoices scoped by billing RBAC | 14C |
| D | Webhook floods or provider outage | Persist before ack; durable jobs; reconciliation catches missed events | 14C |
| E | Engineering role changes billing; operator grants free entitlements | Billing RBAC separate from engineering roles; admin actions least-privilege and audited | 14C |

### 6.12 Release distribution and clients

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | Fake download site or unsigned look-alike installer | Code signing and notarization; checksums published from the official site; no downloads until signed | 12C, 14D |
| T | Compromised CDN serves altered artifact or manifest | Clients verify signatures and checksums; signed manifests with expiry | 14D |
| R | Unclear which build a customer runs | Versioned manifests, SBOM and provenance per build | 12C, 14D |
| I | Signing keys or registry credentials leak via CI or clients | Keys in KMS or HSM-backed services; never in source or client apps | 12C, 14D |
| D | Update server outage blocks security fixes | Documented offline install path; staged rollout | 14D |
| E | Malicious extension through an unauthorized marketplace | Approved private registry or Open VSX under its terms; extension allowlists for enterprise | 11B, 12A |

### 6.13 Work tracking and team collaboration (planned, SRS 0.3)

Covers FR-LIF-007 to FR-LIF-012, FR-AUT-006, FR-WAP-004, FR-EXT-004 and NFR-SEC-006. Nothing here exists yet.

| STRIDE | Threat | Mitigation | Phase |
|---|---|---|---|
| S | A comment or a synchronized tracker issue impersonates a member or an agent to obtain an approval or start work | Authenticated authorship on every comment; agent replies and synchronized content labeled with their source; approvals only through the approval inbox, never through comment text | 7D, 10B |
| T | A work item is marked done, or project progress is inflated, without evidence | Status derived from recorded events; a manual close is labeled "closed without verification" with actor and reason (FR-LIF-008) | 7D |
| R | Disputed assignment, handoff or closure | Revision history with actor and reason; run lineage records both principals of a handoff (FR-LIF-007, FR-LIF-012) | 7D |
| I | Mentions, notifications or AI summaries disclose records the reader cannot access | Permission checks at read time on every collaboration surface; summaries built only from the requester's readable records; no secrets or evidence content in notification text (NFR-SEC-006, FR-LIF-011, FR-WAP-004) | 7D, 11A |
| D | Notification or mention storms; a synchronization loop between AgentForge and a tracker | Per-user notification preferences and batching; idempotent synchronization with echo suppression (FR-AUT-006) | 10B, 11A |
| E | A mention of an agent role, a run handoff or prompt injection in a comment or synchronized issue gains scope the member lacks | A mention creates a task request bounded by the requester's scope; a handoff keeps the intersection of grants; thread and tracker content are untrusted input (FR-LIF-010, FR-LIF-012) | 7D, 10B |

## 7. Named threats from CLAUDE.md section 8

| ID | Threat | Example attacks | Mitigations | Owning phases | Verification | Residual risk |
|---|---|---|---|---|---|---|
| TH-01 | Malicious prompts and MCP tools | Injected instructions in a README telling the agent to print environment variables; an MCP server that changes a tool's schema after approval; tool output asking for broader scopes | Content treated as data; deterministic policy before every consequential action; approvals bound to schema version, normalized arguments and nonce; pinned servers; no token passthrough; egress policy | 5A, 6B, 6E | Injection fixtures in tool results and fetched pages; schema-change and replay tests (FR-MCP-002, FR-POL-002, NFR-POL-001) | Models can still produce harmful but in-scope actions; approvals and review remain necessary |
| TH-02 | Compromised dependencies | Malicious npm, PyPI, Go or vcpkg package; compromised GitHub Action; typosquatting | Lockfiles with exact versions; no `latest`; dependency and SBOM scanning; actions pinned by SHA; least-privilege CI tokens; owner approval for new licenses; minimal dependency sets | 0A, 0B, 9A | CI audit and SBOM jobs; license inventory check (FR-SEC-003, FR-SEC-004) | Zero-day malicious releases can pass scanners before disclosure |
| TH-03 | Agent credential misuse | Agent uses a GitHub token to push to an unrelated repo; leaked provider key used for spend | Short-lived, scoped credentials from a broker; GitHub App installation tokens; keys never in clients or logs; spend limits | 4C, 5B, 6A, 14C | Credential scope and expiry tests (FR-RUN-005, FR-GIT-001) | Misuse within the granted scope during the token lifetime |
| TH-04 | Untrusted generated code | Generated code with a backdoor or vulnerable dependency; code that attacks the sandbox when tests run | Generated code runs only in isolated sandboxes; review gates; SAST/SCA/secret scanning; human review for high-risk changes | 4C, 7B, 8A | Isolation tests; scanner fixtures; review policy tests | Subtle logic flaws can pass automated review |
| TH-05 | Tenant escape | IDOR on API; cache key collision; queue consumer processing another tenant's event; shared sandbox kernel exploit | Tenant from identity; tenant in storage, cache and queue keys; 404 across tenants; per-run isolation; VM/microVM for hostile code where validated | 3B, 4C | Authorization matrix and cross-tenant suites (NFR-IDN-002) | Kernel-level escape from container-only isolation |
| TH-06 | Backend spoofing | Attacker registers a remote backend URL pointing at internal services; rogue worker claims a run | Mutual authentication; enrollment; remote URL untrusted until verified; SSRF protections | 4D | Forged certificate and SSRF fixtures (FR-RUN-006) | Compromise of an enrolled backend's keys |
| TH-07 | Tampered or deleted events | Insider deletes evidence rows; attacker edits a batch in object storage; collector drops events selectively | Hash chains, signed batches, anchored checkpoints, append-only ingestion, Object Lock in production, custody log | 2A, 2B, 9B | Controlled alteration suite (NFR-FOR-002) | Deletion before first signing on a compromised source cannot be detected, only suspected from gaps |
| TH-08 | Process and container churn | PID reuse attributes an event to the wrong process; short-lived containers vanish before lookup | PID plus start time plus boot ID; cgroup IDs; explicit `unknown` attribution instead of guesses | 1B, 1D | PID reuse and churn fixtures (FR-SEN-011) | Very short-lived processes may be attributed as `unknown` |
| TH-09 | Clock skew | Host clock wrong or manipulated; events from different sources appear out of order | Monotonic time with boot ID; clock source and sync state fields; uncertainty intervals; no global ordering; time proximity never attribution | 1B, 2C | Clock-skew fixtures in timeline tests (FR-FOR-008) | Large undetected skew widens uncertainty and reduces correlation precision |
| TH-10 | Compromised collectors | Root attacker modifies the collector or unloads eBPF programs; replays old batches | Enrolled identity and keys; binary digest and config version reporting; heartbeats; sequence gaps; replay detection | 1D, 2A, 2B | Heartbeat absence and replay tests | A compromised collector with its keys can sign false events (section 8) |
| TH-11 | Insider abuse | Operator grants entitlements, reads tenant data or alters evidence | Least privilege; separation of duties; audited admin surface; separate evidence account and KMS; Object Lock | 3B, 9B, 14C | Admin audit tests (FR-COM-010); access reviews in Phase 13 | Colluding insiders with KMS admin and storage admin rights |
| TH-12 | Denial of service | Request floods; expensive agent runs; event floods; webhook storms | Rate limits; quotas; budgets and hard spend limits; bounded buffers; persist-before-ack with async processing | 3A, 1D, 6A, 14C | Load and chaos tests in Phase 13 (FR-ENT-004) | Volumetric attacks require provider-level protection (to be planned with the AWS edge in Phase 9) |
| TH-13 | Supply-chain compromise of AgentForge releases | Malicious change in a release build; compromised signing key; malicious Code - OSS upstream change | Reviewed merges; build provenance (SLSA, in-toto); Sigstore/Cosign; keys in KMS/HSM; pinned upstream with patch queue and security review; SBOM | 9A, 12A, 12C, 14D | Provenance verification; manifest security suite (NFR-REL-002) | Compromise of the build platform itself |

### 7.1 Named threats added with platform administration and managed execution (SRS 0.8)

These threats come from the planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36). Nothing in this table was built then. The parts of TH-14 to TH-19 that belong to Phase 3C are built since 2026-12-23, and section 10H says which checks show it. Everything else is still **Planned**. TH-14 to TH-19 refine TH-11 (insider abuse) for the administration plane; TH-20 to TH-30 refine TH-05, TH-06, TH-10 and TH-12 for the managed fleet. Design detail: [platform administration](platform-administration.md) and [managed execution architecture](../architecture/managed-execution.md).

| ID | Threat | Example attacks | Mitigations | Owning phases | Verification | Residual risk |
|---|---|---|---|---|---|---|
| TH-14 | Compromise of the administration plane | A phished staff session; a customer token replayed at the administration API; a flaw in the customer API used to call administrative functions; an attacker enrolls their own authenticator on a staff account | Separate origin, realm, sessions and token audience; administration entry point as a separate process with its own identity, database role, secrets and network policy; private or identity-aware access, never an IP allowlist alone; phishing-resistant MFA and step-up; controlled, notified authenticator enrollment and recovery | 3C, 11C, 13 | Token-audience and realm-confusion tests; negative tests from the customer process; network reachability test; enrollment and recovery tests (FR-ADM-002, FR-ADM-018, FR-ADM-030, NFR-ADM-002, NFR-ADM-005, NFR-ADM-006) | A staff account taken over with its authenticator can do what its roles allow, within the action classes |
| TH-15 | Standing staff access to tenant content, evidence or secrets | An operator queries customer source code or prompts; a diagnostic export contains terminal output; an administration module imports a content type | No role has standing access, Platform Owner included; restricted database role; typed operator ports; import-boundary rule; exports limited to operational metadata and checked for content and secrets | 3C, 11C | Negative database test for every content, evidence and secret table; export fixtures with planted content and secrets (FR-ADM-008, FR-ADM-029, NFR-ADM-001) | Operational metadata (names, sizes, timings) can itself be sensitive; it is limited by role |
| TH-16 | Abuse of bootstrap or recovery | Re-running bootstrap to mint a second owner; theft of the recovery anchor; recovery used to regain sole control after removing a colleague | Bootstrap runs once and is recorded; recovery anchor held outside the application and outside the cloud account it recovers; waiting period, out-of-band notification and cancellation; no unrestricted master credential; last-owner and no-self-grant invariants | 3C | Second bootstrap refused; recovery cancellable during the wait; invariants hold under concurrent requests (FR-ADM-010, FR-ADM-011) | A stolen anchor used while the owner cannot receive notifications succeeds after the wait (R-14, DC-ADM-011) |
| TH-17 | Abuse of delegated access or break-glass | A support grant used after expiry or outside its scope; break-glass self-approved; customer never told; break-glass used as general database access | Tenant-issued, scoped, expiring, revocable consent validated on every request; break-glass is class C with a genuinely independent approver, short maximum duration, no automatic renewal and immediate customer notification unless a documented legal delay applies; read-only; same audited path | 3C | Expired, out-of-scope and revoked grants refused at the point of access; self-approval refused with one operator; notification recorded (FR-ADM-012, FR-ADM-013) | Within a live grant the operator sees what the scope allows |
| TH-18 | Privilege accumulation and self-approval in a small team | One person proposes and approves; a high-risk action silently falls back to self-approval; single-operator mode returns when an approver leaves | Action classes on every mutating action; single-operator mode limited to class B with reason, cooling-off, notification, cancellation and review; class C never self-approved; no automatic restoration; grant-time separation-of-duty constraints; Platform Auditor excludes mutating roles | 3C | Matrix tests for every cell; class C refused with one operator; restoration only through governed recovery (FR-ADM-005, FR-ADM-007, NFR-ADM-003) | Single-operator decisions are one person's decisions (R-14) |
| TH-19 | Configuration as an attack path | A live prompt edited to exfiltrate data; a provider activated that sends data to a new destination; a flag that disables a control; a rollback to a vulnerable version | Versions are reviewed and immutable; the console activates, stages, disables and rolls back approved versions only; data-flow and permission-widening activations are class C with Security approval; typed, versioned settings; secrets never readable | 3C, 6A, 7B, 11C | Unreleased version cannot be activated; activation records carry hash, actor, reason and approval; schema-invalid values rejected (FR-ADM-016, FR-ADM-019, FR-ADM-020) | An approved version can still be wrong (R-05) |
| TH-20 | Cross-tenant escape on the managed fleet | Kernel exploit from a container on a shared host; worker reaches another worker; a run placed on a host still holding another tenant's run | Provider-isolated VM per run; placement invariant enforced by the scheduler and checked by the supervisor; no worker-to-worker traffic; tenancy reported and verified, unverified treated as unsupported | 4A, 4D, 9C-2 | Isolation validation on the real fleet; scheduler property tests in the simulator; reachability tests between workers (FR-MEX-003, FR-MEX-004, FR-RUN-009, NFR-MEX-007) | The provider's hypervisor is trusted and cannot be verified by AgentForge (R-15) |
| TH-21 | Forged or compromised worker | An instance that was never provisioned by the platform enrolls and receives runs; a worker reports a false image digest or capability; a stolen enrollment credential is replayed | Enrollment verified from the provider's own metadata and the approved image catalogue, never from self-report; short-lived, single-use enrollment credential bound to the instance; revocation and quarantine | 4D, 9C-2 | Forged, replayed and wrong-image enrollments refused; revoked worker receives nothing (FR-MEX-011, FR-MEX-022) | A worker compromised after enrollment reports falsely until detected (R-19) |
| TH-22 | Credential theft on a worker | Workload reads the instance metadata service; a credential left in an image or checkpoint; a run credential used after the run | No ambient credential; metadata service unreachable from the sandbox; short-lived, run-scoped credentials from the broker; credentials never written to images or checkpoints | 4C, 9C-2, 9C-3 | Metadata-service and scope tests from inside the sandbox; checkpoint and image scans for planted credentials (FR-MEX-012, FR-MEX-025) | Misuse within scope during the credential's lifetime (as TH-03) |
| TH-23 | Starvation and duplicate execution | One tenant's burst occupies the fleet; a stale worker continues after its lease expired; a duplicate delivery starts a second attempt | Weighted fair queueing; per-user, per-project and per-tenant quotas; fixed shedding order; leases with fencing tokens, at most one execution authority; idempotent control-plane operations; explicit reconciliation | 9C-1 | Fairness test over a window; fault injection for stale credentials, lease expiry, partition, duplicate delivery and scheduler crash (FR-MEX-007, FR-MEX-010, FR-MEX-024, NFR-MEX-002, NFR-MEX-003) | No exactly-once promise for external side effects of customer code |
| TH-24 | Cost exhaustion | Concurrent submissions pass one quota check; runaway autoscaling; retries multiply cost; many small credits pass under a threshold | Concurrency-safe admission with budget reservation; hard ceilings on workers, worker lifetime and reserved budget; bounded retries; emergency stop of admission; aggregate financial thresholds; ledger reconciled with the provider's bill | 9C-1, 9C-5, 14C | Concurrent admission test; ceiling tests; overshoot bound derived and checked; aggregate-threshold test (FR-MEX-006, FR-MEX-008, FR-MEX-023, FR-COM-013, FR-ADM-028, NFR-MEX-006) | Provider billing is delayed: spending is bounded by a stated overshoot, not to the cent in real time (R-16) |
| TH-25 | Worker image supply chain | A tampered worker image or guest kernel; an unpinned package in the image build | Images built from pinned inputs, signed, catalogued by architecture and digest; only catalogued images enroll | 9A, 9C-2 | Unsigned or uncatalogued image refused at enrollment; provenance verified (FR-MEX-013) | A malicious pinned input (R-13) |
| TH-26 | Collector tampering and overclaimed coverage | Workload stops or feeds the collector; a run shown as fully covered although records were lost; an in-guest collector described as attested | Collector outside the workload container; six independent coverage values; loss reported even when hooks stay attached; `guest_observed` unless real attestation exists; untrusted-worker records quarantined, accepted evidence preserved | 1D, 2B, 2C, 9C-4 | Loss-injection test shows `loss_reported` with hooks attached; label tests; untrusted-worker scenario (FR-MEX-016, FR-MEX-017, FR-MEX-030) | Root on the worker VM can falsify or suppress what that worker reports (R-19, R-01) |
| TH-27 | Evidence loss by flooding or early teardown | A build floods file events past the ring buffer (DC-SEN-023); a worker is destroyed with records still in its spool | Loss accounting; spool sized from Phase 1D results; evidence acknowledged before the worker is released, with a bound and a recorded gap; required evidence never sampled silently | 1D, 9C-4 | Burst workload on a worker reports loss with counts; teardown test with delayed acknowledgment (FR-MEX-018) | Loss under bursts is reported, not prevented (R-17) |
| TH-28 | Residual data between runs | Files, processes or keys of one run visible to the next | One ephemeral VM per run, destroyed with its volumes and host-local keys; destruction confirmed by the provider and recorded; no same-tenant reuse until evaluated | 9C-2 | Residual-data test after teardown; reaper test for orphans (FR-MEX-004, FR-MEX-014) | Checkpoints deliberately persist and are protected separately (TH-22) |
| TH-29 | Preview exposure | A preview URL guessed or shared; a worker port reachable from the internet; a preview page reads control-plane cookies; another tenant reaches a preview | Authenticated, expiring, run-scoped forwarding only; no public worker port; isolated preview origins; immediate revocation; request validation and resource limits | 6E, 9C-3 | Cross-tenant, expired and revoked access refused; port scan of a worker finds nothing public; origin-isolation test (FR-MEX-026, FR-BRW-002) | An authorized viewer can be shown hostile content by the previewed application |
| TH-30 | Abuse of managed compute and egress | Cryptocurrency mining on trial accounts; spam; scanning third parties; many fraudulent accounts | Deny-by-default egress; hard trial limits, expiry and account controls; several combined signals, never one heuristic; reversible containment (class A) followed by authorized review; platform-wide ceilings | 8A, 9C-1, 9C-5, 14C | Trial without limits rejected by configuration validation; containment and review flow; a legitimate high-CPU build is not classified as abuse by one signal (FR-MEX-027, FR-COM-014) | Abuse inside allowed destinations and limits until signals combine |

## 8. Residual risks

These risks remain after the mitigations above. They must be stated in product documentation and case reports, not hidden.

| ID | Residual risk | Consequence | Handling |
|---|---|---|---|
| R-01 | A fully compromised host or kernel can falsify or suppress events, including those of ForgeSensor. | Evidence from that host may be incomplete or false. | Corroborate with independent sources (Git provider, CI attestations, cloud audit); report coverage and gaps; never claim completeness. |
| R-02 | Signing cannot make a dishonest source truthful. A valid signature proves which key signed, not that the content is true. | Signed false events from a compromised collector verify as authentic. | Keep integrity, authenticity and truthfulness distinct in the evidence contract and in reports. |
| R-03 | Hashes and chains detect alteration after signing but cannot prove that every event was captured. | Omission before signing is undetectable except through gaps and missing heartbeats. | Report gaps as possible omission, not proof (FR-FOR-008). |
| R-04 | Time proximity is not attribution; clock uncertainty limits ordering across sources. | Timelines may show competing explanations. | Partial ordering with uncertainty; investigator review. |
| R-05 | Model output can be wrong while staying within granted scope. | Incorrect code or analysis can reach review. | Tests, review gates, human approval for high-risk changes; no marketing of guaranteed correctness. |
| R-06 | Container isolation shares the kernel; VM, microVM and gVisor isolation are unverified on the current lab. | Kernel exploits can escape container-only sandboxes. | Capability-aware backends; no silent downgrade; hostile-code workloads only where validated isolation exists. |
| R-07 | The development vault has weaker guarantees than production storage. | Development evidence is not suitable for real investigations. | Label it clearly; production uses Object Lock in a separate account. |
| R-08 | Live Linux validation covers one ARM64 lab VM; x86-64 live behavior, CO-RE relocation across kernels and BPF LSM enforcement are unverified. | Unknown behavior on untested targets. | Support matrix lists only validated targets; others fail closed or are labeled unsupported. |
| R-09 | Colluding insiders with administrative rights over keys and storage. | Undetected evidence manipulation is possible. | Separation of duties, external anchoring, separate evidence account; documented as residual. |
| R-10 | Dependence on third-party providers (GitHub, model providers, payment provider, cloud). | Outages or provider compromise affect AgentForge. | Explicit failure states, reconciliation, provider-independent interfaces. |
| R-11 | Upstream Code - OSS vulnerabilities between upstream fix and Forge IDE release. | Exposure window for IDE users. | Documented security-update process with target response times set in Phase 12. |
| R-12 | AgentForge provides forensic readiness, not legal admissibility. | Evidence may not meet a given court's standards. | No admissibility claims; documented custody; review by qualified investigators. |
| R-13 | Pinning makes builds reproducible, not trustworthy. A malicious change already inside a pinned vcpkg baseline, a lockfile entry, a pinned action commit, the runner image or an installed toolchain is reproduced faithfully. (Added in 0.2; owner acknowledgment pending.) | A compromised input reaches every build until it is detected. | Review every pin change; license inventory and SBOM in CI; dependency advisories (`pnpm audit`); build provenance and signed artifacts from Phase 9 and 12 (TH-13). |
| R-14 | Governed single-operator mode is a compensating control, not dual control. While J-Wise has one operator, class B actions are decided by one person after a cooling-off period, and recovery depends on one person receiving an out-of-band notification. | A mistaken or coerced decision can take effect after the wait; a stolen recovery anchor can succeed if the notification is missed. | Class C never self-approved; every single-operator decision recorded and reviewed; redundant owner authenticators and custody approved before production (OD-17, OD-18); reviewed before the pilot. Acknowledged for development only; needs a new owner decision before production (the owner's written decision, 23 December 2026, DEC-1D-256, recorded in coordination records not yet published). |
| R-15 | Tenant isolation on the managed fleet rests on the cloud provider's hypervisor, which AgentForge cannot verify. | A hypervisor flaw would cross tenants. | One VM per run, no reuse; provider assurance documented; isolation validation of what can be tested (NFR-MEX-007); no stronger claim made. |
| R-16 | Provider spending cannot be bounded in real time, because billing data is delayed. | Spending can exceed a limit by up to the derived overshoot before controls act. | Ceilings on workers, lifetime and reserved budget; documented overshoot bound (NFR-MEX-006); emergency stop of admission; reconciliation. |
| R-17 | Collection on a managed worker is bounded: record loss under bursts (DC-SEN-023), unobserved operations listed in Phase 1C, and x86-64 unverified live. | A run's evidence can be incomplete. | Loss counted and shown per run; coverage in six independent values; no claim of complete capture; Phase 1D investigation. |
| R-18 | A hash chain does not stop a privileged party from rewriting or truncating history that has not yet been anchored outside its control. This applies to the platform audit trail as to evidence (R-03, R-09). | Audit records since the last external anchor could be altered by someone with database and key access. | Periodic anchoring outside the administration plane; protected evidence submission; externally verifiable checkpoints (OD-07); the limit is stated, and the chain is never described as tamper-proof. Acknowledged for development only; needs a new owner decision before production (DEC-1D-256). |
| R-19 | A workload that gains root on its worker VM, or a compromised worker kernel, can falsify or suppress what that worker's supervisor and collector report from then on. | Evidence and usage from that run are unreliable after the compromise. | Reach limited to one run and one VM; corroboration from sources outside the worker; quarantine of later records; provenance-uncertainty note; teardown. Specific case of R-01. |
| R-20 | The identity provider is a root of trust: whoever controls it, or its signing keys, can sign in as any person. (Added in 1.4; owner acknowledgment pending.) | Every action in every organization, limited only by what the person may do. | Separate realms for customers and staff; roles are never taken from tokens; sign-ins, second factors and actions are recorded on our side; evidence needs membership in the case. Choosing, hardening and watching the production provider is part of OD-10. |
| R-21 | The relay process manages the accounts of both realms at the identity provider. Whoever controls it can give a staff account a new authenticator and sign in as that person. (Added in 1.5. Acknowledged for development only; needs a new owner decision before production, DEC-1D-256.) | Everything that person's roles allow. Class C still takes a second person, but two accounts can be taken over in the same way. | The process has no open port and works only from stored decisions; its key covers people and not the realm's settings; a new authenticator is told and reported. That notice comes from the same process, so it helps against a stolen key and not against a process that was taken over. Before production: decide whether this work gets a process and an identity of its own, and send the provider's own events somewhere else. |

## 9. Phase 0A public website

This section covers what exists now: `apps/website` (Next.js App Router, React, TypeScript strict, Tailwind CSS v4) and `packages/ui` (design tokens), built with pnpm, tested with Vitest and Playwright, previewed locally at `http://localhost:3000`. There is no backend, database, authentication, form handling, analytics or external deployment in Phase 0A.

### 9.1 Assets and attack surface

| Asset | Exposure in 0A |
|---|---|
| Website content and brand (A-13) | Rendered locally for owner review; not publicly deployed |
| Repository and CI (A-01) | Private GitHub repository; CI runs on pull requests |
| Developer workstation (A-14) | Runs `pnpm install`, `pnpm dev`, builds and Playwright |
| Visitors' privacy | No data collected (FR-WEB-030) |

Attack surface: the static pages and their client-side JavaScript, the Next.js production server if used for local preview, the dependency tree installed by pnpm, and the CI workflow.

### 9.2 Threats and mitigations

| ID | Threat | Mitigation | Requirement | Status |
|---|---|---|---|---|
| W-01 | Cross-site scripting through content or components | All content is static and authored in typed modules; no user input is rendered; no `dangerouslySetInnerHTML` with untrusted data; CSP limits script sources | FR-WEB-013, NFR-WEB-007 | In progress (Phase 0A) |
| W-02 | Third-party script or font compromise; visitor tracking | No third-party requests at runtime; fonts and assets self-hosted; no analytics, trackers or embeds; test records every request | FR-WEB-029, FR-WEB-030 | In progress (Phase 0A) |
| W-03 | Data collection without consent or fake form success | No forms, no inputs collecting personal data, no POST handlers; explanatory states instead | FR-WEB-012, FR-WEB-013 | In progress (Phase 0A) |
| W-04 | Clickjacking and framing | `frame-ancestors 'none'` in CSP | NFR-WEB-007 | In progress (Phase 0A) |
| W-05 | Secrets in the client bundle | No secrets exist for 0A; only public settings (site origin, indexing flag) reach the client; secret scan of source and build output | NFR-WEB-008 | In progress (Phase 0A) |
| W-06 | Compromised or vulnerable npm dependency (including framework advisories) | Exact versions in `pnpm-lock.yaml`; minimal dependencies; dependency audit in CI; review of each new dependency; keep Next.js and React at patched releases per official security advisories (for example the React Server Components advisories published in December 2025); verify current advisories at implementation time | NFR-WEB-009 | In progress (Phase 0A) |
| W-07 | Malicious install scripts during `pnpm install` | pnpm's default handling of dependency build scripts is reviewed in the 0A implementation; only dependencies that need build scripts are allowed to run them, and that list is reviewed | NFR-WEB-009 | In progress (Phase 0A) |
| W-08 | Server-side request forgery through image optimization or remote resources | No remote image patterns or remote data fetching configured; all images local | FR-WEB-029 | In progress (Phase 0A) |
| W-09 | Reliance on middleware for security decisions (past Next.js advisories included middleware bypasses) | Phase 0A has no authentication or authorization; no security decision depends on middleware | FR-WEB-001 | In progress (Phase 0A) |
| W-10 | Misleading or false public claims (reputational and legal risk) | Typed status model; labeled concept previews; no prices, downloads, testimonials, certifications or invented domains; draft legal pages; content review in the PR; automated scans | FR-WEB-006, FR-WEB-007, FR-WEB-010, FR-WEB-011, FR-WEB-017, FR-WEB-020 | In progress (Phase 0A) |
| W-11 | Private preview indexed by search engines | `noindex, nofollow` and `Disallow: /` by default; indexing only when `NEXT_PUBLIC_SITE_INDEXABLE=true` and an approved `NEXT_PUBLIC_SITE_URL` are both set, after owner approval; no external deployment in 0A | FR-WEB-028 | In progress (Phase 0A) |
| W-12 | Fabricated domain or canonical origin | Single configurable site origin defaulting to localhost; no hard-coded production domain | FR-WEB-027 | In progress (Phase 0A) |
| W-13 | Local dev server exposed to the network | `pnpm dev` and the local production server are used on localhost for review; binding to other interfaces is not documented or recommended | FR-WEB-036 | In progress (Phase 0A) |
| W-14 | CI workflow abused through pull requests | Least-privilege `GITHUB_TOKEN` permissions (`contents: read`); checkout without persisted credentials; no secrets needed or exposed for website checks. Actions were pinned by major version tag in 0A; Phase 0B pins every third-party action by full commit SHA (AR-0A-02, B-03 in section 10) | FR-SEC-003, NFR-SEC-004 | In progress: SHA pinning is implemented on the 0B branch and applies to `main` once that branch merges; not yet exercised on GitHub because hosted CI cannot start (B-11) |
| W-15 | Impersonation of third-party brands | Original wordmark and mark; no Linear, Cursor or Microsoft assets or trade dress | FR-BRD-001 | In progress (Phase 0A) |

### 9.3 Accepted risks and follow-ups for 0A

| ID | Accepted risk | Reason | Compensating controls | Revisit |
|---|---|---|---|---|
| AR-0A-01 | The CSP allows `'unsafe-inline'` in `script-src` and `style-src` (`apps/website/next.config.ts`) | Next.js writes inline bootstrap scripts during static prerendering. Its CSP guide (shipped in `node_modules/next/dist/docs/app/guides/content-security-policy.md`) says nonces require dynamic rendering of every page; its experimental SRI option adds `integrity` attributes to script files but leaves the inline scripts, and it is experimental. The guide's "Without Nonces" configuration is the one used. Inline styles come from the framework and from component style attributes | The site renders no user-supplied content: the only input, docs search, filters a static index on the client and React escapes the results, so there is no stored or reflected injection source; `default-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'none'` and `frame-ancestors 'none'` stay strict; no third-party scripts are loaded; Playwright fails on any request to another origin | Phase 14A, before identity or checkout reaches the website (evaluate nonces with dynamic rendering, and SRI once it is stable) |
| AR-0A-02 | GitHub Actions are pinned by major version tag, not by commit SHA, and the secret scan is pattern based | Keeps the 0A CI small; tag lookups for third-party action repositories are outside this session's repository scope | Workflow token is `contents: read`; checkout does not persist credentials; no secrets exist in the workflow; only official `actions/*` and `pnpm/action-setup` are used | Phase 0B, with the CI extension (DEC-0A-15 in [decisions.md](../planning/decisions.md)). **Update 2026-12-07:** SHA pinning is done on the 0B branch (B-03). The pattern-based secret scan remains and is carried forward as AR-0B-01 |

Owner acceptance of AR-0A-01 and AR-0A-02 is requested in the 0A design review; until then they are accepted provisionally by the implementing session under NFR-WEB-007.
- Security headers configured in Next.js apply when served by the Next.js server. If the site is exported statically for a future host, the same header set must be configured on that host and verified in Phase 14A.
- Phase 14A adds identity, checkout and downloads to the website. Before that, this section is extended with authentication, CSRF, redirect and payment threats, and the website's threat level changes from static content to an authenticated application.
- **Update 2026-12-07, owner-reported hosting (REC-0B-10):** the owner reports that the website is deployed on Vercel from the separate private repository `officialjwise/AgentForge-Web`. DEC-OPS-01 had approved an isolated Coolify application instead. That deployment lies outside this repository, and Phase 0B did not access, analyze or verify it. Rows W-11 (indexing), W-12 (origin) and W-13 were written for a site with no external deployment. For the deployed copy, the owner should confirm three things: that `noindex` is still served unless indexing was approved, that the security headers in this section reach visitors through the hosting platform, and which origin is canonical. Phase 14A analyzes the hosting boundary formally.

## 10. Phase 0B engineering foundation

This section covers branch `chore/phase-0b-engineering-foundation`, which contains:

- the root CMake project and its presets;
- `vcpkg.json` at a pinned baseline;
- the portable `native/forge-sensor` library with its GoogleTest suite;
- `packages/contracts`: the sensor process event contract v1 draft, synthetic fixtures, contract tests and the drift check;
- `scripts/verify-ebpf-env.sh` and its tests;
- `scripts/check-licenses.mjs` and `scripts/license-policy.json`;
- the extended CI workflow.

0B loads no BPF program, collects no live evidence and adds no service, API, data store or credential. Every result cited below, with its command, environment label, commit and exit code, is in the [Phase 0B evidence record](../evidence/phase-0b/README.md).

### 10.1 Trust boundaries touched

| Boundary | What crosses it | 0B controls |
|---|---|---|
| Owner workstation (macOS) and `agentforge-lab` | Downloaded dependencies: Homebrew formulae, vcpkg ports and their source archives, npm packages; operators are trusted, downloads are not | Pinned vcpkg baseline and pnpm lockfile; license check; builds as a non-root user; no package installation by the session in the lab (DEC-0B-06) |
| Mac to lab source transfer | The exact commit, pushed over the existing SSH alias into a bare repository in the guest | The guest holds no GitHub credential (DEC-0B-04); detached checkout of the pushed SHA; clean `git status` checked before building |
| GitHub-hosted CI runners | Untrusted pull request content; downloaded actions, dependencies and the runner image | Token `contents: read`; `persist-credentials: false`; actions pinned by commit SHA; hosted runners only; no secrets in any job |
| `scripts/verify-ebpf-env.sh` | Host state it reads, on hosts where privileged BPF capability exists nearby | Default mode is read-only and never escalates; generation is a separate, explicit, lab-only mode |
| Contracts and fixtures | Fixture and event input at parse time; every later phase consumes these contracts | Schema validation, bounded parsing, frozen released snapshots and a drift check |

### 10.2 Threats and mitigations

| ID | STRIDE | Threat in 0B | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| B-01 | S | Synthetic fixture data later mistaken for live evidence | Every event must carry `source_kind` (`synthetic_fixture`, `mock` or `live_kernel`) and `synthetic_workload_id`. The native fixture loader rejects any fixture record that is not `synthetic_fixture`, and the mock source labels everything it emits as synthetic | `sensor-contract.test.ts` checks that no fixture contains `live_kernel` and every fixture event is `synthetic_fixture`; `fixture_loader_test.cpp` and `mock_event_source_test.cpp` check the labels; the drift check treats any change to the `source_kind` values as incompatible | FR-EVD-008, FR-SEN-013, FR-SEN-014 | In progress (Phase 0B); passed on the Mac and in the lab |
| B-02 | T | A compromised or silently changed dependency enters the build | `vcpkg.json` pins `builtin-baseline` to a full commit, the same on the Mac, in the lab and in CI; CI fetches exactly that commit and fails if `HEAD` differs; each port at the baseline records the SHA-512 of its source archive, which vcpkg checks on download; npm dependencies install from `pnpm-lock.yaml` with `--frozen-lockfile`; CI uploads the native SPDX SBOM and runs `pnpm audit --audit-level high` | `.github/actions/setup-vcpkg/action.yml`; the lab inventory reports the vcpkg checkout equal to the baseline; `pnpm install --frozen-lockfile` exit 0 | NFR-SEC-005, FR-SEC-004, NFR-SEC-001 | In progress (Phase 0B) |
| B-03 | T | A compromised or retagged GitHub Action runs in CI | Every third-party action is pinned by full commit SHA with its version in a comment; the local composite action uses only SHA-pinned actions | Workflow inspection: every `uses:` line carries a 40-character SHA except the local `./.github/actions/setup-vcpkg` | NFR-SEC-004, FR-SEC-003 | In progress (Phase 0B); inspection passed; not exercised on GitHub (B-11) |
| B-04 | T | `--generate-vmlinux` overwrites a tracked file or writes through a symlink | Generation runs only when requested explicitly. It refuses `..`, symlinked directories and files, directories holding Git-tracked files, a checkout whose tracked paths cannot be checked, and existing output without `--force`, and it writes through a temporary file | `scripts/tests/verify-ebpf-env.test.sh` group 9 | FR-SEN-001 | In progress (Phase 0B); tests pass on the Mac and in the lab. Generation itself was not run in the lab (needs authorization, section 10.5) |
| B-05 | T, D | Malformed or oversized fixture input crashes the parser or exhausts memory | Bounded line reader (4096 bytes by default); limits on identifiers, integers, records and errors; duplicate keys rejected; an invalid record is reported with line, field and code, and nothing loads; ASan with UBSan and TSan builds | `fixture_loader_test.cpp`, for example `RejectsAnOversizedLineWithoutReadingUnboundedInput` and `StopsAtRecordAndErrorLimitsOnTheFirstLineNotRead`; sanitizer runs in the lab | FR-SEN-014, NFR-SEN-006 | In progress (Phase 0B); sanitizer runs passed in the lab (portable tests, no kernel integration); on the Mac they are Blocked by a local toolchain fault (REC-0B-08). Fuzzing is Phase 1 work |
| B-06 | R | Unclear provenance of a validation result | Every result is recorded with its command, environment label, commit SHA, exit code and outcome (PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE). The lab builds only the exact commit pushed from the Mac, with no local changes | The [evidence record](../evidence/phase-0b/README.md); the lab report shows the commit and an empty `git status` | NFR-SEN-004 | In progress (Phase 0B) |
| B-07 | I | Secrets in fixtures, logs, CI output or committed configuration | Pattern-based secret scan in CI; `.gitignore` excludes `.env*`, keys, certificates and build trees; fixtures hold synthetic identifiers only; the script reports tool versions and kernel facts, not environment variables or user files | CI `secrets` job. A seeded synthetic key was detected in a scratch repository (exit 1). On 2026-12-07, a local scan of the working tree and of all 17 commits in the local history found 0 matches | FR-SEC-002, NFR-SEC-001 | In progress (Phase 0B); scanner gap accepted provisionally as AR-0B-01 |
| B-08 | D | Lab or Mac exhausted by parallel or large builds | `--parallel 1` and `VCPKG_MAX_CONCURRENCY=1` in the lab; one preset at a time; memory and disk recorded for each run | Lab runs on 2026-12-07: about 1.5 GiB of memory available during builds, 24 GB of disk free, build tree 180 MB | ASM-013 | In progress (Phase 0B); recorded |
| B-09 | E | Script or build run with sudo; workflow token with write scope | The default mode never calls sudo or any network, package or mount tool; in tests, shims for those tools fail the run if called. Builds run as the non-root user. CI sets `permissions: contents: read` | Script tests group 7 (no tripwire log) and group 9 (generation never ran sudo); lab runs as uid 1000; workflow inspection | NFR-SEC-003, NFR-SEC-004 | In progress (Phase 0B); 180 passed in the lab (1 skipped: shellcheck not installed there), 181 passed on the Mac |
| B-10 | Production impact | Any action against the existing Coolify VPS | Excluded by policy; no host entry, script, preset or CI target refers to it | Case-insensitive search for `coolify`, `hostinger` and `hstgr` in `scripts`, `.github`, `.vscode`, CMake files, `vcpkg.json`, `native` and `packages/contracts`: no matches (2026-12-07) | FR-SEC-005 | In progress (Phase 0B); inspection passed |
| B-11 | T, E | No control in this table is enforced on GitHub, because hosted CI cannot start, and nothing technical prevents a merge without the checks | Keep pull requests open until hosted CI passes (DEC-0B-05). While CI is blocked, new work goes into stacked pull requests that never merge into each other and merge into `main` only after CI passes on their exact heads (DEC-0B-16). The owner restores organization billing, the confirmed cause (REC-0B-12), and decides on branch protection with required checks | Every GitHub Actions run so far has ended in `startup_failure`; PR #2 merged while CI was blocked (REC-0B-09) | FR-SEC-003, NFR-SEC-001 | Blocked: GitHub organization billing restriction (owner action) |
| B-12 | Compliance | A dependency whose license conflicts with private redistribution enters unnoticed | License check against `scripts/license-policy.json`: a permissive allowed list; every other license needs a named exception approved by the owner; unknown licenses never pass. CI checks both the npm and the vcpkg inventories | `scripts/tests/check-licenses.test.mjs` 10/10. First inventory: 405 npm packages, 400 allowed, 5 awaiting owner approval (exit 1, as designed); 4 vcpkg ports allowed (exit 0) | FR-SEC-004 | In progress (Phase 0B); the npm check fails until the owner decides the three pending exceptions |
| B-13 | T | A contract change silently breaks consumers: the C++ loader, the TypeScript tests or later services | Released snapshots are frozen, each pinned by canonical SHA-256. Within a major version, the drift check rejects incompatible changes and requires a new minor snapshot for compatible ones. C++ and TypeScript tests share the same fixtures and expected results | `contract-compat.test.ts`, 33 tests. Deliberate mutations: an incompatible change exits 1; an unreleased compatible change exits 1; an edited snapshot exits 1; an annotation-only change exits 0 | NFR-EVD-001 | In progress (Phase 0B) |

### 10.3 Accepted risks for 0B

| ID | Accepted risk | Reason | Compensating controls | Revisit |
|---|---|---|---|---|
| AR-0B-01 | The secret scan matches seven credential formats with patterns, and it covers only the files of the checked-out revision, not history. No dedicated scanner is adopted. | No scanner's license and terms for use in a private organization repository have been reviewed and approved yet (prompt 00, section 17.1) | Patterns cover the credential types AgentForge expects: AWS, GitHub, Anthropic, Google, Slack and private keys. `.gitignore` covers `.env*`, keys and certificates. No secret exists in this repository or its CI. A local scan of all history on 2026-12-07 found 0 matches | Owner decision on a scanner at the 0B review; at the latest before Phase 1D introduces collector keys |

The implementing session accepts AR-0B-01 provisionally; owner acceptance is requested at the 0B review. B-11 and B-12 need owner action, not acceptance.

### 10.4 Residual risks

- R-01 and R-02 (section 8) apply to all future sensor data. A compromised host or kernel can falsify or suppress what ForgeSensor reports, and signing cannot make a dishonest source truthful. The 0B contract carries `source_kind`, boot and stream identity, sequence numbers, and monotonic time separate from UTC. These let later phases report gaps and corroborate one source against others. They do not make a single source trustworthy.
- R-13 (section 8) is new in 0B. It needs owner acknowledgment before the 0B gate closes.

### 10.5 Open items deferred to 1B and 2A

Deferred to Phase 1B (Linux integration of ForgeSensor):

- Loader privileges: which capabilities each hook needs on the lab kernel (`CAP_BPF` and `CAP_PERFMON`, with any exception justified), and separating the privileged loader from unprivileged processing (section 6.1, row E).
- The license string that BPF programs declare. Some kernel helpers are available only to GPL-compatible programs. Also the license review of libbpf (LGPL-2.1 OR BSD-2-Clause) and libelf (GPL-2.0-or-later OR LGPL-3.0-or-later) before either is linked (ADR-0009).
- Owner authorization to run `--generate-vmlinux` in the lab, and recording the kernel, BTF digest and generator version.
- Attach, detach and cleanup verification for the repository's own sensor, including after a failed attach.
- An x86-64 live environment: none is approved, so x86-64 live support stays unverified (R-08).
- Sequence, drop-counter and heartbeat behavior on the live path (section 6.1, rows R and D).

Deferred to Phase 2A (evidence envelope and integrity). Phase 2A implemented the canonical form, hashing, the envelope schema and key management; section 10K has the threats and their checks. Phase 2B (section 10I) maps `source_kind` to `source_type` and derives the tenant at ingestion:

- Canonical serialization (RFC 8785 or a versioned deterministic encoding) and domain-separated hashing.
- The evidence envelope schema `schemas/evidence/envelope.v1.schema.json` (FR-EVD-001, moved from 0B; owner confirmation pending, REC-0B-01).
- Mapping the sensor's `source_kind` to the envelope's `source_type` (REC-0B-02).
- Deriving the tenant from authenticated identity at ingestion, never from the payload.
- Key management: collector and batch signing keys, rotation, and verification of historical records.

## 10A. Phase 1A ForgeSensor portable core

This section covers branch `feat/forgesensor-portable-core`: the wire layout and parser, normalizer, clocks, workload resolver, sequencing, bounded queue, sinks, pipeline, health snapshot, strict configuration, the mock source library, fuzz harnesses and benchmarks. 1A still loads no BPF program, collects no live evidence, opens no network connection and adds no service or credential. Results are in the [Phase 1A evidence record](../evidence/phase-1a/README.md).

### 10A.1 Trust boundaries touched

| Boundary | What crosses it | 1A controls |
|---|---|---|
| Kernel-to-userspace records (exercised with the mock now, the eBPF ring buffer in 1B) | Raw bytes the parser must treat as untrusted: a buggy or hostile producer can send any length and content | Fixed-size layout with zero padding; parser checks length, size, magic, version, type, flags, reserved bits, padding and termination before copying; no allocation on the parse path |
| Configuration file to sensor | Operator-supplied JSON | Strict parser: 64 KiB cap, unknown and duplicate keys rejected, ranges checked, production profile refuses the mock |
| Sensor to sink and health consumers | Normalized events and health snapshots | Contract schemas; only the normalizer emits contract fields; the exec filename, argv and environment never leave the sensor |

### 10A.2 Threats and mitigations

| ID | STRIDE | Threat in 1A | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| S-01 | T, D | A malformed or hostile raw record crashes the parser, reads out of bounds or is misinterpreted | Bounds checks before every read; `memcpy` into typed fields (no buffer casts); unknown flags, types and versions rejected; one stable error code per rejection, counted in health | `wire_parser_test.cpp` (all 14 codes, boundary lengths, unaligned buffer); `fuzz_raw_event_parser` 60 s runs; corpus replay under ASan and UBSan | FR-SEN-015, NFR-SEN-002 | Implemented on branch; lab and fuzz results in the evidence |
| S-02 | I | Sensitive process data (paths, arguments, environment) leaks into events or health output | The layout carries no argv or environment; the filename is parsed but never emitted (DEC-1A-03); the command name is limited to 16 bytes and nulled when not valid UTF-8 | `privacy_test.cpp` plants markers in the filename, an argv-like region and the command-name tail and finds none in any output | FR-SEN-016 | Implemented on branch |
| S-03 | S | Mock or fixture data relabeled as live | `source_kind` comes only from `EventSource::kind()`; the mock lives in a separate test library; the production profile refuses the mock | Normalizer and configuration tests; the mock library is not linked by `agentforge_sensor` | FR-SEN-003, FR-SEN-022 | Implemented on branch |
| S-04 | R, T | Loss hidden: events dropped by the queue or a failing sink with no trace | Numbers assigned before the queue (gaps show downstream); every discard, failure and undrained event counted; degraded reasons derived from counters; counters always reconcile | `QueueOverflowShowsAsSequenceGaps`, `SinkFailuresDegradeHealth`, `CountsWhatMissesTheDrainDeadline`; property tests over random faults | FR-SEN-018, FR-SEN-019, FR-SEN-020 | Implemented on branch |
| S-05 | D | A burst or a slow sink exhausts memory | Bounded queue with an explicit overflow policy; bounded tracker memory and stream count; fixed-capacity reporters; config caps every size | Capacity tests; `allocation_test.cpp`; benchmark runs report 0 lost events at the configured capacity | NFR-SEN-008 | Implemented on branch |
| S-06 | T | A clock jump or reboot reorders or merges streams | Monotonic time and sequence order are independent of UTC; a boot change starts a new epoch; UTC mapping uncertainty is reported as unknown, never 0 | `clock_test.cpp`, `BootChangeStartsANewStream` | FR-SEN-017 | Implemented on branch |
| S-07 | D | A shutdown race loses events or hangs | Two threads with atomic stop flags; drain until a deadline, then count the remainder; the lost wake-up in `wait_until_idle` fixed (DEC-1A-12); TSan in the lab | Pipeline tests; `IdleWaitNeverMissesCompletion`; lab `tsan` run | FR-SEN-004 | Implemented on branch |
| S-08 | T | Linux-only code enters the portable core and changes behavior per platform | Portability check in CI; golden output compared byte for byte on every platform and compiler | `scripts/check-native-portability.sh`; `JsonOutputMatchesTheGoldenStream` on macOS, GCC and Clang | NFR-SEN-007, NFR-SEN-010 | Implemented on branch |

### 10A.3 Residual risks and open items

- The 1A parser rejects what it can see is malformed. A well-formed record with false content from a compromised kernel or producer passes (R-01, R-02 in section 8). Health counters show what the sensor saw, not what happened.
- `kernel_seq` gaps in the wire header hint at source-side loss but are per-CPU and not yet interpreted; 1B defines how ring-buffer loss is counted.
- Whether a redacted or hashed exec path is needed for investigations is an open owner decision (decisions log, "Exec filename in the contract").
- Hosted CI has not run any 1A job (billing block, B-11); the fuzz smoke and sanitizer results come from the lab only.

## 10B. Phase 1B ForgeSensor Linux eBPF process events

This section covers branch `feat/forgesensor-ebpf-exec-exit`: the restricted C programs on `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit`, the libbpf loader (`LibbpfProcessSource`), the cgroup allowlist, the kernel counters, the capability report, the lab tool `forge_sensor_smoke` and the lab harness. It is the first code that runs with kernel privileges. It runs only in the authorized `agentforge-lab` guest, started by Daniel through `sudo setpriv`; hosted CI compiles it without privileges and never loads it. It opens no network connection and adds no service, credential or persistent daemon. The privilege model is [ADR-0014](../adr/ADR-0014-sensor-privilege-model-and-process-hooks.md). Results are in the [Phase 1B evidence record](../evidence/phase-1b/README.md).

### 10B.1 Trust boundaries touched

| Boundary | What crosses it | 1B controls |
|---|---|---|
| Owner's `sudo` to the loader | Two capabilities for one process | `sudo -- setpriv` keeps only `CAP_BPF` and `CAP_PERFMON` in the effective, permitted, inheritable, ambient and bounding sets, for the non-root user; the loader refuses root, refuses `CAP_SYS_ADMIN` (unless a documented `--allow-sys-admin`), refuses a host other than `--confirm-host`, and holds a single-instance lock. Claude never types or captures the password; nothing is configured for passwordless use |
| Kernel to BPF program | Every process exec and exit on the guest | The program reads only PID, TGID, start time, parent PID and start time, UID, GID, cgroup ID, `comm` and the exit code; it drops events outside the allowlisted cgroups in the kernel and counts them as `filtered`; thread exits are counted and ignored. No filename, argv, environment, file content or network data is read |
| BPF ring buffer to userspace | Fixed-layout records | The 1A parser validates every record before use; `kernel_seq` per CPU makes reservation failures visible; counters reconcile `seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed` and `emitted = received + malformed + undelivered_at_stop` |
| Loader to the lab user's files | Events, health, capability report, summary | Written by the non-root user under `~/agentforge-lab-runs/`, outside the repository; files are created with the user's umask, never in the source tree |

### 10B.2 Threats and mitigations

| ID | STRIDE | Threat in 1B | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| L-01 | E | The loader runs with more privilege than it needs (root, `CAP_SYS_ADMIN`), so a loader bug becomes a full host compromise | BTF tracepoints (`tp_btf`) need no tracefs access, so `CAP_BPF` and `CAP_PERFMON` suffice on the lab kernel; `setpriv` drops every other capability from all five sets; the loader checks its own sets and refuses root and `CAP_SYS_ADMIN`; the capability report records the sets | `WithoutPrivilegesTheStartFailsClosed`; the refusal paths of `forge_sensor_smoke` (exit 3); the harness expectation `effective_capabilities = [cap_perfmon, cap_bpf]` | FR-SEN-009 | Implemented on branch; live check in the evidence record |
| L-02 | I | The sensor collects other users' activity or secrets on the guest | In-kernel cgroup allowlist (at most 1024 entries, ID 0 rejected; an empty allowlist refuses to start); allowlist filled before any hook attaches; no filename, argv or environment read; the control workload in another cgroup must produce zero events; privacy markers in the workload's arguments must appear in no output | Lab harness: control-workload check and `--forbid` marker scan of events, health, the loader log and the capability report | FR-SEN-006, FR-SEN-016 (FR-SEN-010 is 1C) | Implemented on branch; live check in the evidence record |
| L-03 | S | Synthetic or mock data is presented as live kernel evidence, or a failed attach is hidden | `source_kind` `live_kernel` comes only from `LibbpfProcessSource::kind()`; a failed required hook fails the start closed (exit 4) with each hook's status, the libbpf log and no events; an optional hook's failure is reported and the run continues on the required hooks | `attach-required` and `attach-optional` harness modes; the start-failure summary records `start_failed` | FR-SEN-008 | Implemented on branch; live check in the evidence record |
| L-04 | R, D | Kernel-side loss (ring buffer full) or a slow consumer goes unnoticed | `rb_reserve_failed` counted per CPU and reflected in `kernel_seq` gaps; the callback applies backpressure (`-ENOBUFS`) rather than discarding; undelivered records counted at stop; health degrades on loss | `overflow` harness mode (4 KiB ring, consumer paused 5 s): loss must be counted and reconcile, never silent | FR-SEN-006, FR-SEN-018 | Implemented on branch; live check in the evidence record |
| L-05 | D, T | Programs, maps or links stay loaded after a stop, a signal or a crash | RAII handles for the skeleton, ring buffer and probe object; no pinning, so the kernel frees everything when the last descriptor closes, including after `SIGKILL`; the harness compares `bpftool prog`, `map` and `link` lists with a baseline | `signal` and `sigkill` harness modes; descriptors left in the process reported as 0 | FR-SEN-004, FR-SEN-005 | Implemented on branch; live check in the evidence record |
| L-06 | T | A BPF object built from the wrong headers or kernel types misreads kernel memory | `vmlinux.h` generated for the lab kernel inside `build/` and recorded with the kernel release and BTF SHA-256; CO-RE relocations; the verifier rejects unsafe access; the CMake guard refuses a header outside the build tree | `--generate-vmlinux` record; object inspection in CI and the lab | FR-SEN-005, NFR-SEN-003 | Implemented on branch |
| L-07 | E | A second instance, or another user, interferes with a running sensor | Single-instance lock under `/run/user/<uid>`, opened with `O_NOFOLLOW`; the allowlist map is private to the process (not pinned) | Lock refusal (exit 3) | FR-SEN-009 | Implemented on branch |

### 10B.3 Residual risks and open items

- Root on the guest, or a compromised kernel, can read or falsify everything the sensor sees (R-01, R-02). The sensor reports what its hooks observed, not what happened.
- `CAP_BPF` with `CAP_PERFMON` still allows loading other tracing programs that read kernel memory: the loader process is trusted for its lifetime. Separating the privileged loader from unprivileged processing (FR-SEN-009 "where possible") is not done in 1B; the whole tool runs with the two capabilities. Recorded in ADR-0014.
- The BPF programs declare `Dual BSD/GPL` provisionally (DEC-1B-02); OD-06 stays open, and the BPF object is not distributed outside J-Wise Tech Solutions before legal review.
- x86-64 is compile-only in hosted CI; no x86-64 live run exists (R-08). The live results apply to the lab's ARM64 kernel `6.8.0-155-generic` only.
- The exec filename remains excluded from the contract through 1B (DEC-1A-03).

## 10C. Phase 1C ForgeSensor file and network metadata

This section covers branch `feat/forgesensor-file-network-metadata`: the restricted C programs on `tp_btf/sys_enter`, `tp_btf/sys_exit` and `tp_btf/inet_sock_set_state`, the hook groups of the loader, the redaction policy, the coverage report, the lab workload and its checker ([ADR-0015](../adr/ADR-0015-file-and-network-metadata-hooks.md)). The privileges, the loader's refusals and the lab-only execution are those of section 10B. The new hooks see more than the process hooks did: every system call on the guest passes the two syscall programs, and every TCP state change passes the network program. What they may read, and what leaves the sensor, is the subject of this section.

### 10C.1 Trust boundaries touched

| Boundary | What crosses it | 1C controls |
|---|---|---|
| Kernel to the file programs | Every system call entry and exit on the guest | The programs return after comparing the call number for every call they do not decode. For decoded calls of allowlisted cgroups they read the scalar arguments, at most 255 bytes of the requested path and the result. They read no file content, no read or write buffer, no argument vector, no environment and not the returned descriptor |
| Kernel to the network program | Every TCP state change on the guest | Only a connect by a task in an allowlisted cgroup creates a tracked socket; later transitions are reported only for tracked sockets, with the process recorded at connect. Addresses, ports, family and states are read; no packet, payload, DNS or TLS data and no socket option |
| BPF ring buffer to userspace | Fixed-layout records that can hold an unredacted requested path | The ring buffer belongs to the loader process alone (not pinned). The 1A parser validates each record. The normalizer applies the redaction policy before the event reaches the queue, a sink, a log or health; without a policy every path becomes `<redacted>` |
| Operator to the sensor configuration | Hook groups, the open mode, the redaction policy | Strict configuration parsing; an invalid policy prevents the start; `verbatim` is impossible as a default; the policy version is on every file event and in the capability report |
| Lab raw record capture to the repository | Raw kernel records kept as parser regression fixtures | Lab tool only, opt-in by flag, synthetic workload only, bounded count; a record is kept only if the policy writes every path in it verbatim or it holds no path; the checker scans the capture for the privacy markers before review (DEC-1C-06, DEC-1C-16, DEC-1C-23) |

### 10C.2 Threats and mitigations

| ID | STRIDE | Threat in 1C | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| M-01 | I | The sensor collects file or network activity of other users or workloads on the host | The cgroup allowlist is checked in the kernel before anything is read from the caller; the socket map is filled only by in-scope connects; out-of-scope invocations are only counted | Live `file-net` run: the same workload outside the allowlisted cgroup must produce no event while the kernel's filtered counters rise; `lab_check_file_net_test.cpp` | FR-SEN-010, NFR-PRV-003 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)) |
| M-02 | I | File content, network payload, arguments or environment reach an output | The wire layout and the contracts have no field for them; the programs never read them. Five random markers (argument, environment variable, file name under a redacted directory, file content, TCP payload) are planted by the workload and searched in every sensor output | `privacy_test.cpp`; live `file-net` run with `--forbid` for each marker over events, health, summary, capability report, raw capture and the loader log | NFR-PRV-003, FR-SEN-024, FR-SEN-025 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)) |
| M-03 | I | A sensitive path is written in clear | Redaction policy applied in the normalizer, before the queue; default `prefix_only` or `drop_event` only; a relative path cannot match a rule and is redacted; paths are never hashed; dropped events are counted | `redaction_test.cpp`, `file_net_normalizer_test.cpp`; live run: only paths under the synthetic root appear in clear, nothing under its `secret` directory appears at all | FR-SEN-026 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)) |
| M-04 | S | A TCP transition that runs in an interrupt is attributed to the unrelated task on the CPU | The running task is used only at the transition to SYN_SENT (the connect call's own context); every later transition takes the process from the socket map; a socket not in the map is counted as unattributed and not reported | Live run: every network event of a connection carries the connecting process's key and the same socket cookie; `net_unattributed` is reported | FR-SEN-025 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)) |
| M-05 | T | The requested path is taken for the file the kernel acted on (symlinks, `..`, a buffer changed by another thread) | Events say `path_resolution: unresolved_requested`; the coverage report lists `path_resolution` as not observed; ADR-0015 records that the path is read at return | Contract and normalizer tests; documentation | FR-SEN-024, FR-SEN-027 | Verified within the lab scope (DEC-1C-30) |
| M-06 | D | An open storm or connection flood exhausts the ring buffer or a map, or loss goes unnoticed | Fixed map sizes (pending calls and tracked sockets 8192 each, LRU); the ring buffer never blocks the kernel path; every reservation failure is counted in the kernel (`rb_reserve_failed`) and reconciled against the sequence allocation, and health degrades with `source_loss`. A sequence gap appears only when a later record of the same CPU is delivered: losses after the last delivered record leave no gap and show only in the counters (live overflow run: 426 lost, 0 gaps). `write_intent_only` reduces volume in the kernel | `lab_tools_test.cpp` reconciliation tests; live `file-net-overflow` run (4 KiB ring, consumer paused 5 s) | NFR-SEN-011 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)). Loss is detected and accounted; it is not prevented: bursts overrun the default ring (DC-SEN-023, section 10C.3) |
| M-07 | R | An investigator reads the absence of an event as proof that nothing happened | Coverage report with a status per operation and the list of what is never observed (content, reads and writes, inbound connections, UDP, 32-bit calls, DNS, HTTP); counters for skipped, unattributed and lost records | `coverage_report_test.cpp`; the checker compares the run's coverage with the expectations file | FR-SEN-027 | Verified within the lab scope (DEC-1C-30) |
| M-08 | E, D | The syscall hooks slow down or destabilize every process on the host | Programs are verified by the kernel, do no loops over user data, and leave after one comparison for calls they do not decode; the kernel skips a nested invocation and counts it; the cost is measured, not assumed | Live `file-net-timing` run: open and close cost without the sensor, attached out of scope, and in scope (indicative) | NFR-SEN-001 | Implemented (merged, `eb0289d`); indicative timing recorded at `d85dfbe` (748, 796 and 892 ns per open and close pair on the 2 vCPU guest); the benchmark of DC-SEN-020 is pending |
| M-09 | I | Raw kernel records kept as test fixtures leak a path or an identity | The capture rules above; only the lab's synthetic user and synthetic directory appear; each captured file is reviewed before it is committed | `lab_tools_test.cpp` (`LabToolsRawCapture.*`); checker raw-capture checks; review of the two captures committed as fixtures (`tests/data/live-kernel/`, `live_kernel_records_test.cpp`, `FixturesHoldOnlySyntheticPaths`) | DEC-1C-06 | Verified within the lab scope (DEC-1C-30); live check PASS at `d85dfbe` ([evidence](../evidence/phase-1c/README.md)) |

### 10C.3 Residual risks and open items

- Everything in section 10B.3 still applies: root or a compromised kernel can read or falsify what the sensor sees, and the loader process is trusted for its lifetime.
- Between the kernel program and the normalizer an unredacted requested path exists in the ring buffer and in the loader's memory. A core dump of the loader, or a debugger attached to it, could expose it. Nothing in 1C prevents that; hardening the production collector (no core dumps, no swap for these buffers) is a follow-up for 1D and Phase 13.
- Addresses and ports are not redacted. On a multi-tenant host a destination address can be sensitive; an address policy is a follow-up, not part of 1C.
- Visibility is at the system call and socket state level. A process that reaches a file through a descriptor it inherited, a memory mapping, `io_uring` or a call that is not decoded produces no file event. Inbound connections and UDP produce no network event.
- A connect that fails before the socket enters SYN_SENT, and the errno of any failed connect, are not observed.
- LRU eviction in the two maps is visible only through its effects (`file_exit_without_enter`, `net_unattributed`).
- x86-64 (legacy calls, compat detection) is compile-only; 32-bit calls cannot be exercised on the lab's CPU.
- **Delivery capacity (DC-SEN-023).** On the lab, a burst of file calls from an allowlisted workload overruns the default 256 KiB ring buffer: 91 % of in-scope records were lost in the timing run and 36 900 of 40 472 stored file calls in the owner demonstration. Every loss was counted and reconciled and health reported `source_loss`, so the gap is visible, but the records are gone. A workload inside the allowlist can therefore hide activity in a self-made flood of calls (a denial of observation, threat D and R); an investigator sees that records were lost, not which. The sustainable lossless rate is not measured. The investigation is written into prompt 01d; until then no claim of lossless collection is made beyond the rates of the functional runs (zero loss at 37 records per run).
- **Accepted designs, not implemented (Phase 1E slice 1E-2).** [ADR-0031](../adr/ADR-0031-descriptor-identity.md) (descriptor identity) and [ADR-0032](../adr/ADR-0032-resolved-file-identity.md) (resolved file identity) were accepted by the owner on 2026-12-22 as architectural and privacy designs; no implementation, privilege, hook or laboratory execution is authorized. They change no control, threat or residual risk of this section: no code exists, and M-05 keeps its present mitigation. Their failure modes and privacy assessments are in the ADRs; a slice that implements either adds its own threat model section with checks. Two risks the designs would leave open are named there and tracked in the deferred capabilities register by owner decision (DC-SEN-051, DC-SEN-053): in a descriptor table shared by threads, the identity read is not guaranteed to be the one the kernel used; and an identity can be written for a file in a redacted area when a symbolic link from an allowed place reaches it.

## 10D. Temporary public repository visibility (2026-12-08)

The development repository is public for a limited time by owner decision (DEC-OPS-06). The full record, the exposure review and the open actions are in [repository-visibility-exception.md](repository-visibility-exception.md); this section states what it changes in the threat model.

| Threat | Effect of public visibility | Mitigation or status |
|---|---|---|
| Information disclosure: source, designs, planning records and this threat model's known gaps are readable by anyone | Cannot be undone for what was public; an attacker can study the sensor's coverage limits and the lab description | Nothing is deployed; the lab is reachable only through the owner's Mac; no key, password or reachable address is in the repository. Restore private visibility |
| Information disclosure: a credential or personal data pushed by mistake is public at once | Higher impact than in a private repository | Local secret scan before every push and the CI secret scan; GitHub secret scanning and push protection are available but off (owner decision). The owner's e-mail address in commit metadata is already public |
| Tampering and elevation through pull requests from forks | Possible only while public | Workflows use `pull_request` (not `pull_request_target`), read-only tokens, no secrets, GitHub-hosted runners; first-time contributors need approval; no third-party pull request is merged. The repository's default workflow token permission is write: a risk for any new workflow without a `permissions` block (owner decision) |
| Spoofing and prompt injection through public issues, comments and pull requests | Anyone can now write text into the repository's collaboration surfaces | Treated as untrusted data, never as instructions (CLAUDE.md section 0 item 7); reported to the owner |
| Licensing: public source read as a license offer; forks that outlive the exception | Legal exposure, not a technical one | LICENSE grants nothing; the review is outstanding (OD-04, OD-06) |

Residual risk accepted by the owner for the duration of the exception: disclosure of everything listed in section 2 of the exception record.

## 10E. Platform administration and managed execution planning amendment (2026-12-08)

State on 2026-12-08. The part of Phase 3C is built since then: [section 10H](#10h-phase-3c-platform-administration).

This amendment adds requirements and design, not code. Nothing in it is implemented or verified, no infrastructure is provisioned, and every mitigation it names is **Planned**. Its threats are TH-14 to TH-30 (section 7.1) and its residual risks R-14 to R-19 (section 8).

| Topic | Statement |
|---|---|
| New actors | T-A13 (holder of a staff credential), T-A14 (abusive user of managed compute), T-A15 (rogue or impersonated worker) |
| New boundaries | TB-13 (staff to administration plane), TB-14 (control plane to managed worker), TB-15 (preview forwarding) |
| Trust-domain rule that does not change | No identity that can deploy or administer the platform can modify or delete evidence |
| Internal use (dogfooding, FR-ENT-006) | An ordinary tenant under the same controls as a customer workload. A rule keyed to the internal tenant or to staff would be an internal execution bypass, which is prohibited in every configuration (CON-022). The risk it removes: an unreviewed path by which AgentForge's agents change AgentForge |
| Integrity claims | A hash chain is tamper evidence for chained records. It is not described as preventing a privileged party from rewriting or truncating unanchored history (R-18) |
| Coverage claims | `attested` is not used until an attestation mechanism is implemented and validated; no managed configuration is described as complete capture (R-17) |
| Spending claims | No absolute real-time guarantee of provider spending; a stated overshoot bound instead (R-16) |
| Execution claims | No exactly-once execution of arbitrary external operations; at most one execution authority per run (TH-23) |
| Owner acknowledgment | R-14 and R-18: given for development only, and needed again before production (section 8). R-15, R-16, R-17 and R-19: before the Phase 9C gate closes |
| Slice threat models | Prompts 3C, 9C and 11C each add their own slice analysis when the work is done, as section 11 requires |

## 10F. Phase 1D ForgeSensor transport, spool and delivery

This section covers branch `feat/forgesensor-transport-spool` (PR #17): workload attribution and the workload registry, lifecycle events and heartbeats, health 1.3, the encrypted durable spool, transport protocol v1, TLS 1.3 with mutual authentication, the development PKI, the sender, the development test receiver and the collector composition ([ADR-0023](../adr/ADR-0023-sensor-transport-protocol-and-spool.md), [protocol](../../packages/contracts/transport/sensor-transport-v1.md), [spool review](reviews/forgesensor-spool-1d.md)). The code is tested on macOS, on Linux x86-64 in CI (with ASan, UBSan and TSan) and over loopback TLS with real processes. The live kernel source has not yet run with delivery, and nothing in this section is Verified. The production ingestion endpoint is Phase 2B; the receiver here is a loopback test tool.

### 10F.1 Trust boundaries touched

| Boundary | What crosses it | 1D controls |
|---|---|---|
| Collector process to its state directory | Spool segments holding event batches, the spool key, the commit state, the stream epoch record | Directory `0700` and files `0600`, owned by the process user, checked at open; every record AES-256-GCM under a per-segment key (HKDF-SHA256 of the spool key and a random segment salt); nonce from the segment ID and record index; damage fails closed or quarantines; byte budget with counted drop episodes |
| Collector to receiver over the network | Protocol v1 frames: HELLO, HELLO_ACK, BATCH, ACK, HEARTBEAT, ERROR | TLS 1.3 only, peer verification always on at both ends; the collector's identity comes from its certificate's URI SAN, never from a payload; the receiver is verified against `server_name` (DNS or IP SAN, partial wildcards refused); frames at most 1 MiB; strict decoding |
| Operator to the collector configuration | The 1.3 `spool` and `delivery` sections, TLS file paths | Strict parsing; absolute paths; key files must be private and owned by the process user; no option to skip verification; a delivery configuration that cannot be opened stops the collector |
| Development PKI to the repository and the disk | CA certificate, receiver and collector keys | The tool writes only below `build/` inside a work tree, never writes the CA key, gives certificates at most 90 days; keys are never committed (secret scan before every push and in CI) |
| Test receiver to its batch log (loopback only) | Stored BATCH payloads | Listens on numeric loopback addresses only; enrollment file; entries checksummed and fsynced before the ACK; a torn final entry is truncated, any other damage fails closed |

### 10F.2 Threats and mitigations

| ID | STRIDE | Threat in 1D | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| D-01 | S | A process that is not an enrolled collector delivers events, or one collector claims another's ID | Client certificate required; the collector ID is the certificate's single URI SAN `urn:agentforge:collector:<id>`; HELLO's `collector_id` must equal it and be enrolled, or ERROR `collector_id_mismatch` or `unknown_collector` | `tls_rejection_test.cpp` (missing certificate, no URI, two URIs, another collector's ID, other CA, expired); receiver session tests | FR-SEN-012 | Implemented (portable and CI; loopback TLS) |
| D-02 | S, I | The collector sends to an impostor receiver | The receiver's certificate must chain to the configured CA and name `server_name`; TLS 1.3 only; no switch disables verification, also in tests that expect success | `tls_rejection_test.cpp` (wrong name, wrong IP, other CA, not yet valid, TLS 1.2-only peer) | FR-SEN-012 | Implemented. No revocation checking (DC-SEN-030); no URI name for the receiver (DC-SEN-029) |
| D-03 | I, T | Spool contents are read or changed on disk, or a key and nonce pair repeats after the state directory is rolled back | AES-256-GCM per record, header and record index authenticated; per-segment key from a fresh random salt, so a rolled-back segment ID still gets a new key (spool review S-1); a record that fails authentication is quarantined and counted, never sent | Spool tests, `fuzz_spool_segment`, crash file system tests | FR-SEN-012 | Implemented. Development key custody only: the key sits next to the segments (section 10F.3) |
| D-04 | D, R | A full spool drops batches with no trace | Budget enforced at append; drop episodes bounded by markers; every dropped event counted in health `loss.spool` and in degraded reasons; `spool_loss_unrecorded` when a marker could not be written | Spool and `SpoolSink` tests; `TheLossLedger*` tests; library test scenarios F and G | FR-SEN-012 | Implemented on the Phase 1D branch (portable and CI; live spool-full run pending). Ranges that cannot get a marker are kept in a bounded loss ledger and replayed as markers (P-1, DEC-1D-18); the ledger is checksummed and bound to the key ID, not authenticated (wording corrected on 2026-12-18, DEC-1D-66; residual risk in section 10F.3); ledger overflow or a failed write is `spool_loss_unrecorded`. The final records have a 16 KiB terminal reserve (DC-SEN-036, DEC-1D-17). Quarantined segments are bounded; one that does not fit fails the open (P-2) |
| D-05 | T, R | A record is removed from the spool before the receiver holds it durably | The spool settles a record only on an ACK with `durable: true` or on the receiver's durable HELLO_ACK coverage; the receiver fsyncs before it acknowledges; at-least-once delivery, duplicates recognized by range | Sender tests; receiver tests; `collector_crash_test.sh` scenario A (receiver killed between store and ACK: settled by coverage, stored once) | FR-SEN-012 | Implemented (portable; real processes on the Mac and in CI) |
| D-06 | R, D | Loss in the collector's memory at a crash is silent | Lifecycle events: a stream without `sensor_stop` ended abnormally, and the next run uses the next epoch; health counts loss per stage | `collector_crash_test.sh` scenario B (SIGKILL during a run) | FR-SEN-012 | Partly mitigated: the loss is visible but its size is unknown (DC-SEN-035) |
| D-07 | T, R | A stream identity repeats, so the receiver takes new events for duplicates of old ones | Stream epochs are reserved durably before use (S-8), so a restart never repeats one | `StreamEpochStore` tests; crash test B; `ARestoredStateDirectoryCannotTurnANewRunIntoDuplicates` (fails with 4 duplicate settlements when the nonce is fixed) | FR-SEN-012 | Implemented on the Phase 1D branch (portable and CI). A 128-bit random `stream_nonce` per run joins the stream identity (DC-SEN-034, DEC-1D-16), so a restored state directory that repeats an epoch starts a distinct stream; the receiver counts the reuse. Two processes sharing one state directory is still not prevented (no lock) |
| D-08 | D | A peer exhausts the receiver or the collector with oversized or malformed frames, or with stalled handshakes | 1 MiB frame limit before HELLO_ACK and the announced limit after; strict decoding with typed errors; bounded handshake, HELLO and heartbeat timeouts; `max_sessions` with `server_busy` | Frame and protocol tests; `fuzz_frame_decoder`, `fuzz_protocol_message`; TLS timeout tests | FR-SEN-012 | Implemented. The test receiver runs handshakes one at a time, so a silent client delays others (DC-SEN-032); host name resolution is not bounded by the connect timeout (DC-SEN-033) |
| D-09 | D | A receiver that keeps the connection alive but never acknowledges stalls delivery | Records stay in the spool (not lost); the window stays full and health reports the oldest unacknowledged age | Sender tests | FR-SEN-012 | Open: no ACK timeout in protocol v1 (DC-SEN-028) |
| D-10 | I | Key material, event payloads or paths reach logs, health or error messages | Error messages carry no payload bytes or keys; health carries counts and reasons only; keys are never logged | Code review at the Phase 1D boundary | FR-SEN-012, NFR-PRV-003 | Implemented (by inspection; no automated check of error text) |
| D-11 | E, D | Delivery slows the producer or blocks the kernel path | The sender runs in its own thread and reads only the spool; the pipeline's queue and ring buffer are unchanged; the composition changes no ring, queue, collection or loss default | Pipeline tests; collector runtime tests | FR-SEN-012 | Implemented. The capacity with delivery in the loop is not measured (DC-SEN-023, DC-SEN-031); methodology proposed (DEC-1D-21) |
| D-12 | S | An event is attributed to the wrong workload after PID reuse or cgroup churn | Process identity is PID plus start time and boot ID; the registry maps cgroup IDs or paths to workloads with a recorded resolution method and confidence; an unattributable process is `unknown`, never guessed | Workload resolver and registry tests | FR-SEN-011 | Implemented (portable); live lab run pending |

### 10F.3 Residual risks and open items

- Everything in sections 10B.3 and 10C.3 still applies: root or a compromised kernel on the collector host can read or falsify everything, and the collector process is trusted for its lifetime.
- **Development key custody.** The spool key, the collector's TLS key and the test receiver's key are files on the same host as the data they protect. A user who can read the state directory can read the spool. Production custody (an enrolled device key or a KMS) is open (OD-07 family).
- **The test receiver is not an ingestion endpoint.** It assigns no tenant, verifies no evidence signature and keeps no custody record. A batch it acknowledged is durable in its log, nothing more. Phase 2B builds the real endpoint on the same protocol.
- **Restored state directory (DC-SEN-034).** Mitigated on the Phase 1D branch by the per-run stream nonce (DEC-1D-16): a repeated epoch no longer makes new events read as duplicates. Two collector processes that share one state directory are still not prevented; give each collector its own state directory.
- **Crash window (DC-SEN-035).** Events in the collector's memory when it is killed are lost without a marker. Its size depends on the batch delay and the queue, and is to be measured with the post-integration capacity test.
- **Stop record (DC-SEN-036).** Mitigated on the Phase 1D branch (DEC-1D-17): the queue drains and the sink seals before `sensor_stop`, and the final records have a terminal reserve. If the drain misses `drain_deadline_ms`, no `sensor_stop` is written (`stop_drain_timeout`), so the stream reads as a crash rather than a false clean stop. A damaged full segment larger than `max_quarantine_bytes` stops the collector from starting (P-2): an availability risk under review ([configuration 1.3 review](../operations/collector-config-1.3-review.md) section 4).
- **Power loss.** Crash consistency rests on the POSIX contract and fsync; no power-cut test on real hardware was run (spool review section 8).
- **Loss ledger and commit state integrity (DC-SEN-044).** Both are checksummed with an unkeyed, labelled SHA-256 and bound to the spool key ID; neither is authenticated. They detect accidental damage and a file from another key, not deliberate change: someone who can write the state directory can remove, add, widen, truncate or roll back ledger entries and recompute the checksum, so that spool loss markers are omitted or invented under the collector's identity. With the spool key in the same directory (development key custody, above), keyed authentication alone would not change this. Registered for architecture and threat-model review: key custody, replay, rollback, truncation, key rotation and recovery ([ADR-0023](../adr/ADR-0023-sensor-transport-protocol-and-spool.md), addendum on loss ledger integrity).

## 10G. Phases 3A and 3B: customer API, identity and access to evidence

This section covers `services/api-gateway` (the API process and the relay process), `infrastructure/identity` (Keycloak for development) and `packages/email`. The decisions behind the mitigations are in [ADR-0027](../adr/ADR-0027-control-plane-http.md) to [ADR-0029](../adr/ADR-0029-typescript-client.md), [ADR-0035](../adr/ADR-0035-sessions-sign-in-and-online-checks.md) and [ADR-0042](../adr/ADR-0042-organizations-roles-and-permission-matrix.md) to [ADR-0046](../adr/ADR-0046-transactional-email-and-operational-retention.md).

All of it runs on development machines and in CI only: loopback addresses, synthetic accounts, no real mailbox. "Implemented" below means built and covered by the named tests. Nothing here is Verified before the Phase 3 gate. Files named without a folder are in `services/api-gateway/test`. Results are in the [Phase 3B evidence](../evidence/phase-3b/README.md).

### 10G.1 Trust boundaries touched

| Boundary | What crosses it | Controls |
|---|---|---|
| Client to customer API (TB-02) | Requests with a session cookie or an access token | One guard for every operation: caller, limits, CSRF token, schema, permission. Operations are declared in one list, and a route that is not in it does not exist |
| API to identity provider (TB-04) | Sign-in, renewal, session checks, sign-out notices, registration of service clients | Fixed addresses from the settings, never from a token or a request; signed client assertions; signature, issuer, audience and time checked on everything that comes back |
| API and relay to PostgreSQL | Tenant data | Two database roles without ownership and without a way around row-level security, which is forced on every tenant table; the owner role only runs migrations |
| Relay to NATS and to the mail server | Events and messages | Events carry identifiers, no personal data. Message contents wait encrypted and are erased after delivery. TLS is required for a mail server that is not on the same machine |
| API to evidence store (TB-16) | Requests to read evidence, and the store's answers | A record of each attempt before the store is asked. Nothing is connected yet: without a store every read is refused. The way to the vault is in section 10L |

### 10G.2 Threats and mitigations

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| I-01 | S | A forged token, or one made for another application, realm or purpose, is accepted | Issuer, audience, client, token type, times and three allowed algorithms are checked; an ID token is no access token; keys come over HTTPS from the address the provider publishes and are kept for a limited time | `unit/identity.ts`: "everything else is refused, without a reason", "an algorithm that was never agreed, although its key is published", "signing keys", "nothing goes to the provider unencrypted, even where its own document says so"; `integration/signin.test.ts`: "tokens that are not for us" | FR-IDN-004 | Implemented |
| I-02 | S, E | A stolen, planted or guessed browser session, or a foreign page that uses one | The browser holds one random value in a `__Host-` cookie that scripts cannot read; the database holds only its hash; the value changes at every sign-in and step-up; changes need a CSRF token and our own origin; idle and absolute time limits | `integration/signin.test.ts`: "a planted cookie is not carried over", "a second factor gives the session a new value", "only our own pages can change something", "half an hour without a request" | FR-IDN-004 | Implemented. Malware on the person's machine can still use an open session |
| I-03 | S | A stolen refresh token is used | Refresh tokens stay on the server, encrypted; each works once, and after a second use neither it nor its successor works | `infrastructure/identity`: "refresh tokens rotate and cannot be replayed in either realm"; `integration/signin.test.ts`: "tokens are renewed once, however many requests need them" | FR-IDN-004 | Implemented |
| I-04 | E | Somebody signed out, disabled or removed keeps their access until a token expires | The account, the session and all roles are read from the database on every request; the provider's answer about the session is at most 30 seconds old, and for raw evidence and exports it is asked anew; the provider also reports ended sessions | `integration/signin.test.ts`: "the provider ends a session and says nothing", "what weighs most does not rely on a remembered answer", "a disabled account"; `live/keycloak.test.ts`: "the provider's notice arrives before a remembered answer runs out" | FR-IDN-004, FR-SEC-007 | Implemented. While the provider cannot be reached, a session we know stays usable until its token expires, at most five minutes; what needs a new answer is refused |
| I-05 | I, S | Finding out who has an account, or leading people to a foreign page | The same answer for an unknown account, a wrong password, a paused account and a reset request; return addresses only on our own origin; no names in messages to unconfirmed addresses; names cannot place links in messages | `infrastructure/identity/test`: "gives an unknown account and a wrong password the same answer", "answers the same for a known and an unknown address after a reset request"; `unit/identity.ts`: "where a browser may be sent after a sign-in"; `packages/email`: "a name cannot put a link, a line break or reversed text into a message" | FR-IDN-004 | Implemented. One exception: whoever arrives from Google or GitHub with an address that has an account is told so, because they must confirm the connection |
| I-06 | S | Taking over an account through another sign-in provider that states the same address | An address alone connects nothing: the person confirms by email or with the password, in the browser that started; the second factor is asked for as usual | `live/providers.test.ts`: "an address that already has an account" | FR-IDN-004 | Implemented, tested with simulated providers. With Google the owner tried it by hand on 2026-12-23: the message to the address and the second factor were asked for |
| I-07 | I, E | Reading or changing another organization's data by using its identifiers | The organization comes from the caller's roles in our database, never from the token or the identifier; without a role the answer is "not found"; forced row-level security and foreign keys that repeat the tenant are a second barrier | `integration/isolation.test.ts` runs every operation against a foreign organization and fails when an operation has no case; `integration/control.test.ts`: "application role cannot bypass policies or truncate audit", "references between rows of an organization name the organization" | FR-IDN-006, NFR-IDN-002 | Implemented |
| I-08 | E | Giving oneself or others more rights inside an organization | One permission matrix; nobody gives a role above their own or changes their own; the last owner stays; role changes wait for each other and are decided with the roles of that moment; a recent second factor for sensitive changes | `unit/matrix.ts` compares a second, hand-written table with every decision; `integration/roles.test.ts`; `integration/tenancy.test.ts`: "two owners who demote each other: the first one wins", "a request that waited is decided with the roles of its turn" | FR-IDN-006, FR-SEC-007 | Implemented |
| I-09 | S, E | A program's credential is stolen, or a program does what needs a person | Each program is its own client with one organization and a list of actions; people's actions (evidence, cases, members, approvals, other programs) cannot be on it; a secret is shown once and stored nowhere; rotation and disabling work with the next request | `integration/service-identities.test.ts`; `integration/evidence.test.ts`: "programs have no way to evidence" | FR-IDN-005, FR-SEC-007 | Implemented. The API's key for registering clients is a valuable target ([ADR-0044](../adr/ADR-0044-service-identities.md)) |
| I-10 | R, T | An action is denied later, or the record of it is changed | Changes, refusals and reads of sensitive data write an entry into a hash chain per organization, in the same transaction; the application may only append; an operation verifies the chain | `integration/audit.test.ts`: "a rewritten, removed or cut trail is found out"; `integration/control.test.ts`: "RLS without owner privileges and append-only audit" | FR-IDN-007 | Implemented. Not anchored outside the database (R-18) |
| I-11 | R, I | Evidence is read without a trace, or a missing store looks like an empty case | The attempt is stored before the store is asked and its outcome before anything is shown; if either cannot be stored, nothing is shown; an unavailable store is an error, never an empty list; lists say that completeness is not reported | `integration/evidence.test.ts`: "a request that cannot be written down is never made", "an outcome that cannot be written down is not shown", "every question fails, and no answer looks like an empty case" | FR-IDN-007 | API side implemented with a synthetic store. The real store is Phase 2B |
| I-12 | E, I | One person takes evidence out of a case alone | An export needs a request by one person and a decision by another, who must have given a second factor recently; both lapse with time and with every change of the scope; reading needs membership in the case, and nobody adds themselves | `integration/evidence.test.ts`: "nobody decides about their own request", "another scope ends every request and every approval"; `integration/cases.test.ts`: "members come from the organization, and nobody lets themselves in" | FR-IDN-007, FR-SEC-007 | Implemented up to the decision. No bundle can be created before Phase 2B |
| I-13 | S | An invitation link is passed on, guessed or used twice | The link holds a random value of which we store the hash; it works once, for a limited time, and only for the confirmed address it was sent to; every link that does not work gets the same answer | `integration/invitations.test.ts`: "only the invited, confirmed address can answer", "every link that does not work gets the same answer", "sending again replaces the link" | FR-IDN-005 | Implemented |
| I-14 | D | Floods of requests, large bodies, slow dependencies, floods of mail | Limits per process, caller and visitor address; limits for body size, depth and members; time limits for the database, the provider and shutdown; bounded caches and lists; at most 20 messages of one kind an hour for one address | `unit/http.ts`, `unit/common.ts`; the outage suite; `integration/invitations.test.ts`: "one address gets at most five an hour, from everyone together" | NFR-IDN-001 | Implemented. The limits count per process, so several processes allow several times as much |
| I-15 | I | Secrets or personal data in logs, errors, events or the audit trail | Logs hold no bodies, headers, cookies or credentials; errors carry codes, not causes; events carry identifiers; audit entries name fields that changed, not their content | `integration/signin.test.ts`: "nothing secret is logged"; `integration/cases.test.ts`: "nothing confidential reaches the audit trail or the events"; `unit/settings.ts`: "what is wrong is named, whatever it is, and its value never is" | FR-IDN-003, FR-PRV-002 | Implemented |
| I-16 | T, S | Text from a person changes a message, its headers or its recipient; a mail server is impersonated | Values are escaped, control characters removed; headers are built from checked parts; TLS with certificate checks, and passwords only over TLS; one sender for each message | `packages/email`: "a hostile value stays text", "nothing can add a header or a recipient", "encryption is used or nothing is sent", "words slipped in before the encryption began are not believed" | None of its own ([ADR-0046](../adr/ADR-0046-transactional-email-and-operational-retention.md)) | Implemented. Tried with a local mail catcher only |
| I-17 | S, E | Development shortcuts reach production: a test sign-in, weak or repeated secrets, plain HTTP | The server refuses to start without its settings, with two equal secrets, with an HTTP address in staging or production, or with the test sign-in outside a test | `unit/settings.ts`, `unit/shutdown.ts`; `unit/http.ts`: "bad config fails closed without values, production excludes test auth" | FR-SEC-007 | Implemented. No production deployment exists |
| I-18 | T, R | An event is lost, sent twice or handled for the wrong tenant | Events are written in the transaction of the change and published afterwards, at least once; a consumer keeps a list of what it handled and refuses an event whose tenant does not fit its subject | `integration/ack-recovery.test.ts`, `integration/control.test.ts`: "JetStream acknowledgement, scope checks and transactional inbox"; the crash suite | FR-IDN-003 | Implemented. No consumer exists outside the tests yet |
| I-19 | E, I | An owner gets around the second person: they empty an organization to be alone in it, declare it personal, or turn a personal workspace into an organization so that others see its history or they themselves decide about it | Only the server makes an organization personal, only when it is new, once for each account and confirmed address; the number of members means nothing; the conversion ends the personal roles and closes every case of that time to everybody; opening one takes the former owner, or an owner once they are gone, and a security administrator; records that arrive late are left out, and no copy of evidence leaves such an organization; the database refuses each of these on its own | `integration/personal.test.ts`: "nothing that a client sends decides that it is one", "one for each account and each confirmed address", "one member or none of the others left, it stays managed", "nobody who joins finds any of it, whatever their role", "nobody decides about something of their own", "what was recorded then and arrives now stays closed as well", "no copy of evidence leaves it, whoever asks and whoever agrees", "the database holds these rules on its own"; `integration/migrations.test.ts`: "organizations from before personal workspaces stay managed" | FR-IDN-007, FR-IDN-010 | Implemented with a synthetic store. The real store is Phase 2B |

### 10G.3 Residual risks and open items

- **The identity provider is a root of trust (R-20).** Who controls it can sign in as anybody.
- **Development keys are files.** The keys for sessions, client assertions and mail contents are in private files on the developer's machine. Custody in production is open (OD-07).
- **The development provider is not a production setup.** Keycloak runs in development mode over HTTP on the local machine. Which provider runs in production, and how it is protected, is OD-10.
- **Audit chains are not anchored.** Somebody with the database owner's rights can rewrite a chain from any entry on. A reader who kept an earlier hash finds out (R-18).
- **Evidence access is tested against a synthetic store.** The signed request to the vault, its confirmation of the scope and the reconciliation after a crash follow with Phase 2B.
- **Two accounts are not proof of two people.** Every approval by a second person can be faked by somebody who controls two accounts with two addresses. The record shows both accounts and not who is behind them.
- **Late records are judged by times that their source states.** A source whose clock was ahead can date a record from the personal time after the change of a workspace, and an ordinary case then shows it ([ADR-0048](../adr/ADR-0048-personal-workspaces.md)). Where the source states how far its times may be off, that is taken into account.
- **Google and GitHub** were tried by hand on 2026-12-23 and 2026-12-24. [What passed and what is open](../evidence/phase-3b/README.md#trying-google-and-github-for-real).
- **Not tried:** real mailboxes, Safari.

## 10H. Phase 3C: platform administration

This section covers the administration API, the commands for the first owner and for a recovery, what the relay process does for them, the support path of the customer API and the staff realm. How they work is in [ADR-0047](../adr/ADR-0047-administration-entry-point.md), the rules are in [platform administration](platform-administration.md). It refines TH-14 to TH-19.

All of it runs on development machines and in CI only, with synthetic staff, a software passkey and recovery keys made for each test. "Implemented" means built and covered by the named tests. Nothing here is Verified before the Phase 3 gate. Files named without a folder are in `services/api-gateway/test/administration`. Results are in the [Phase 3C evidence](../evidence/phase-3c/README.md).

### 10H.1 Trust boundaries touched

| Boundary | What crosses it | Controls |
|---|---|---|
| Staff browser to administration API (TB-13) | Requests with a staff session cookie | A realm, cookie, secrets and process of their own. No access token counts. Every operation names an action of one matrix, and changes need a recent second factor and a CSRF token |
| Administration API to PostgreSQL | The platform's own tables, and a few facts about customers | A database role that reads named columns of the customers' tables and no content, evidence or secrets. It cannot change or delete an entry of the trail. The tables compare roles and emergency access with their approval. That stops a mistake in the code, not a process that was taken over, because the same role writes the approvals |
| Staff browser to customer API, support path (TB-13) | A ticket for one support access | The ticket is checked in the database on every request, together with the access, the person and their session. Reading only |
| Relay process to the identity provider's administration (TB-04) | Creating, disabling and re-enabling accounts, ending sessions, removing second factors | One client for each realm, which may manage people and nothing else; work only from decisions stored in the database |
| Relay process to the anchor file | The head of the audit chain | Append only. Nothing in the program shortens or corrects the file |
| Operator's shell to the ceremonies | A bootstrap token, a signed recovery request, a passkey at the identity provider | No HTTP operation starts them. Everything is checked again at the end. The code that a ceremony shows opens nothing at the administration API |

### 10H.2 Threats and mitigations

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| I-20 | S | A credential of a customer or a program opens the administration, or one of the staff opens the customer API | Two realms, audiences, cookies and sets of secrets; the administration accepts no access token at all | `signin.test.ts`: "no credential of a customer or a program opens the administration", "no credential of staff opens the customer API" (both try every operation); `live/staff.test.ts`: "no token opens the administration, whoever it was made for" | FR-ADM-002, FR-IDN-009 | Implemented |
| I-21 | S, E | A phished password, a weaker second factor or a stolen staff session | A passkey for every sign-in, which the realm asks for whatever a request says. Only a link adds the first one, after an approved invitation or reset or from the administrator of the realm. Keycloak's own applications are off for staff. Changes need the passkey within the last minutes; sessions end after 15 minutes without a request and after eight hours; a suspension counts with the next request | `infrastructure/identity/test/staff.test.mjs` tries what a password opens, alone and with a code, in every way that a request can ask for less. `signin.test.ts`: "not with less than a passkey, whatever the provider lets through", "suspended staff are out at the next request"; `matrix.test.ts`: "no change is made with a second factor that is too old or too weak" | FR-ADM-004, FR-ADM-006, NFR-ADM-005 | Implemented. Malware on the person's machine can use an open session within its roles. The maker of a passkey is not checked (OD-17) |
| I-22 | E | Somebody who has taken over the customers' process administers the platform | Another process, database role and set of keys; the customers' contract and client name no operation of the staff | `boundary.test.ts`: "the customers' process sees nothing of the platform's tables", "no process can become another one"; `scripts/separation.test.mjs`, `scripts/boundaries.mjs` | FR-ADM-018, NFR-ADM-002, NFR-ADM-006 | Implemented on one computer, where both ports are on the loopback address. Separation by the network comes with the first deployment (OD-20) |
| I-23 | I | Staff read what customers keep here | The database role has no right to content, evidence or secrets; whatever the administration knows about customers comes through a few functions that return metadata | `boundary.test.ts`: "the administration sees of the customers' tables what stands here, and nothing else" (a new table fails it); `overview.test.ts`: "no answer of the administration can carry evidence or tell where it is"; `customers.test.ts`: "staff see who a customer is and nothing of what they keep here" | FR-ADM-008, NFR-ADM-001 | Implemented |
| I-24 | E | One person gives power to themselves or to a second account of theirs | One deny-by-default matrix; nobody decides about their own request or benefit, or closes a finding about themselves; roles that are held apart; class C never alone; acting alone ends for good; an operation without a label stops the process, and one that changes something never runs on a right to look; the table of roles asks for the approval as well | `matrix.test.ts`, with "a change that does not say what it takes is closed to whoever may only look"; `governance.test.ts`: "nobody decides about their own request or gets something from their own decision", "acting alone needs a period that the owner has decided, and never covers class C", "a second person ends acting alone, and their leaving does not bring it back", "roles that are held apart stay apart, and an elevated one runs out", "the tables ask for the approval of a role as well, whatever the code thinks"; `audit.test.ts`: "nobody closes what was found about themselves"; `unit/administration.ts`: "an operation that can change something and has no label stops the process" | FR-ADM-003, FR-ADM-005, FR-ADM-007 | Implemented. What one person decides alone stays one person's decision (R-14) |
| I-25 | T, E | Two decisions at the same moment, or an approval used for something else | One lock for all changes, which only somebody with the permission gets to wait for; the permission is looked at again under it; the request holds exactly what it will do and is checked again before it runs, once | `governance.test.ts`: "of two people who decide at the same moment, one does", "a decision counts only for what it was asked about", "the platform keeps an owner, also when two of them act at the same moment", "a repeated key repeats the answer and does nothing twice", "whoever may not decide waits for nobody, and what counts is what somebody may do at the end" | FR-ADM-005, FR-ADM-007, FR-ADM-010 | Implemented |
| I-26 | E | The first owner is made a second time, or a recovery is used to take over the platform | Bootstrap works only while the platform never had an owner, and only for the person named when its token was made; a recovery needs a signature from a key outside, a waiting period, notice to registered contacts and a passkey; at least one contact is not one of the staff; it can be cancelled, and gives one role to one person. Another key or other contacts are written down, and the staff and the former contacts are told | `ceremonies.test.ts`: "the first owner is appointed once, with a token and a passkey", "a recovery begins only with the right signature, and only when somebody has decided how", "a recovery takes somebody outside of the staff who hears of it", "another key or other contacts leave a trace, and those who would hear nothing more are told", "a lost owner is replaced after everybody was told and the waiting period is over", "the operations come back only as long as nobody can ask", "nothing that answers requests can do what a ceremony does" | FR-ADM-010, FR-ADM-011 | Implemented. Whoever holds a stolen key succeeds after the wait if nobody reads the notice (R-14), or if it never arrived (DC-ADM-011) |
| I-27 | R, T | An action of the staff is denied later, or its record is rewritten, removed or cut off | Allowed and refused decisions are chained in the same transaction; no process may change an entry; the head goes to a file outside the database every minute; an exported trail is checked without our services | `audit.test.ts`: "a copy that was changed, cut or made up is noticed without the platform"; `worker.test.ts`: "the head of the trail stands in a file outside, and a trail that was changed does not agree"; `governance.test.ts`: "a change that cannot be written down does not happen"; `scripts/audited.mjs` fails when an operation left no entry | FR-ADM-009, NFR-ADM-003 | Implemented. In development the file is on the same computer; between two anchors only the chain protects the entries (R-18) |
| I-28 | R | A customer never learns what the platform did to them | A copy of each decision goes to their trail once, and a comparison reports a missing one; they get a message | `worker.test.ts`: "a decision about a customer arrives in their trail once", "whatever fails and whenever, a record ends with one copy in the trail", "what does not arrive is reported until it does"; `customers.test.ts`: "an organization is closed at once, and two people open it again" | FR-ADM-009, FR-ADM-014, FR-ADM-015 | Implemented |
| I-29 | I, E | Support reads without consent, after its end or beyond its scope | The customer agrees, and the administration cannot do it for them; each read checks access, scope, person and session, also whether the session has been idle for too long, and is on record in both trails. The name that the customer sees is one that its person cannot change | `support.test.ts`: "support reads what a customer agreed to, and both trails say so", "an access for one project opens nothing else", "a ticket is worth nothing without its person, its session and its hour", "the administration cannot agree in the customer's place, whatever its code does", "what customers allowed a member of staff ends when they are suspended"; `integration/isolation.test.ts` asks each address of support about another organization; `infrastructure/identity/test/staff.test.mjs` tries to change a name | FR-ADM-012 | Implemented. During an access the person can copy what they see |
| I-30 | E, R | Emergency access becomes the usual way in | Class C; one organization, one kind of content, one purpose, one period; the customer is told at once or at the end of a documented legal delay. When nobody there can be told, that is a finding, and the platform keeps trying; reviews of the access and of the delay by somebody else; the database takes the access only as it was approved, in every part | `support.test.ts`: "an emergency takes two people, and the customer hears of it at once", "an emergency opens one kind of content, for as long as was agreed and no longer", "no emergency without the owner's limit or without somebody who can agree", "a law can keep the customer from hearing of it for a while, never for good", "an access of which nobody there could be told stays open as a finding", "a finding about a customer who could not be told closes once they were", "the tables ask for the approval of an emergency as well, whatever the code thinks" | FR-ADM-013 | Implemented. Two members of staff who work together can open it, and the customer sees that |
| I-31 | T, E | A setting or a switch weakens a control | Typed settings with bounds; a wider rule is class C, a sensitive switch class B; no switch decides who may do what | `configuration.test.ts`: "a looser rule takes two people, whoever asks", "nobody changes a setting that they have not seen", "a value has to be allowed, and there has to be something to change"; `effects.test.ts`: "no organization can be looser than the platform is now"; `scripts/boundaries.mjs` | FR-ADM-016, FR-ADM-028 | Implemented |
| I-32 | E | A suspension or a reset has no effect because the identity provider is away, or is undone by late work | Our own database refuses the person at once; work for the provider is stored, done in order and repeated; a worker that was too slow writes nothing | `provider.test.ts`: "while the provider is away a decision counts here, and the rest follows", "a suspension and a way back happen in the order in which they were decided", "a worker that was too slow writes nothing any more", "a reset leaves nothing with which anybody could sign in"; `live/outage.test.ts` | FR-ADM-015, FR-ADM-030 | Implemented |
| I-33 | S, E | Somebody adds an authenticator to the account of a member of staff | The provider's list is compared with ours at every sign-in and once an hour. A new passkey is expected only when a link from the platform explains it, or a visit from the console by somebody who had one already. A link explains one only once somebody has followed it, which the provider shows by the proven address. Each of them explains one, and a second link waits until the first one is over. Everything else is a finding that stays open until somebody has looked at it, and the person is told | `provider.test.ts`: "a factor that nobody asked for is found, told and written down", "everybody who has an account is looked at once an hour", "nobody has two links that work, and none keeps back what is decided meanwhile", "a lost connection never makes a second account and never loses the link", "a first passkey and an app are never expected from the console", "what somebody has when they come is theirs, and what they get later needs a reason", "a link explains no passkey of somebody who has not followed it"; `live/staff.test.ts`: "another passkey, and never without one" | FR-ADM-030 | Implemented. It is found afterwards, and not if the relay process itself was taken over (R-21). What an account has when its person first comes here is taken over without a question. When Keycloak's answer to a link gets lost, another one goes out while the first may work. A second passkey from them is a finding |
| I-34 | I | A secret or a customer's content leaves in an export | Exports have a closed schema and are searched for secrets and content before they are released; they need a second person and end after a day | `audit.test.ts`: "an export holds what was asked for and never a secret", "an export takes a second person, a recent factor and lasts for a day" | FR-ADM-029 | Implemented |
| I-35 | D | Nobody can administer the platform any more | The last owner stays; the API counts whether each decision still has enough people; recovery restores an owner, the operations or acting alone | `overview.test.ts`: "whether the platform can be governed is counted, not claimed"; `governance.test.ts`: "the platform keeps an owner, also when two of them act at the same moment"; `ceremonies.test.ts`: "one person decides alone again only after a recovery" | FR-ADM-005, FR-ADM-011, FR-ADM-026 | Implemented. Without the identity provider administration stops, on purpose |
| I-36 | R | Somebody keeps a warning from the staff by sending many harmless messages first | Messages about acting alone, about roles and ways to sign in, and about recoveries are always sent. For the others there is a limit per person, and one that is left out stands in the log (`mail.staff_limit`) | `decisions.test.ts`: "a warning gets through, however many messages were sent before it" | FR-ADM-007 | Implemented. A mail server that delivers nothing still keeps them back |
| I-37 | S, E | Somebody who was in the account of a member of staff comes back after a reset, with a page of the provider, a link, a session or a sign-in that they had begun | A reset gives the person a new account at the provider and deletes the one from before, to which all of these belong. It works for somebody who is suspended as well, and stops when the address on the account was changed. Our database refuses every session from before the decision, and every sign-in until the provider has done the work. A reset that fails leaves the account from before (DC-ADM-016) | `signin.test.ts`: "nobody signs in between a reset and the work at the provider"; `live/staff.test.ts`: "nothing from before a reset opens anything after it" (right after it and again once the person is back, for somebody active and somebody suspended); `provider.test.ts`: "a reset leaves nothing with which anybody could sign in", "somebody who is suspended is reset, and comes back with nothing from before", "a reset gives the account to nobody else" | FR-ADM-030 | Implemented |
| I-38 | S, E | Whoever was in a customer's account comes back after the reset: with a Google or GitHub account that they connected, a session, a token, a link, a page of the identity provider that was still open, or another address that they asked for and that waits for its confirmation | The customer gets a new account at the identity provider, and the one from before is deleted with everything that belongs to it. The new one takes over the name and the address and nothing else. Nobody can sign in from the decision until that is done, also if it fails halfway. The former account stays on record, so its tokens are refused as ended and never make a new person. Two people agree about one address, and the work stops if the account has another one by then. The customer is told | `live/providers.test.ts` with Keycloak: "a reset ends everything that somebody had prepared" tries each of these ways back in, for an active and for a disabled customer, "a link to another address from before a reset moves nothing", "an address that somebody asked for before a reset is not offered later", "another address in the last moment does not take the account over", "an account with somebody else's address goes back to its person"; `provider.test.ts`: "a lost connection never leaves a customer with the account from before", "somebody who takes the address in between does not get the customer's place", "after a reset the account from before is nobody, and the new one is the same person", "the relay changes whose account it is only for a customer whose reset it works on" | FR-ADM-015 | Implemented |

### 10H.3 Residual risks and open items

- **R-14, R-18 and R-21 are acknowledged for development only:** acting alone is not dual control, a chain shows a change and does not prevent it, and the relay process is a way to the staff accounts. Each needs a new owner decision before production (section 8).
- **The relay process is a way to the staff accounts (R-21).** It holds the keys that manage people in both realms, and it also sends the messages and makes the comparison that would show a misuse.
- **A recovery does not wait for its messages.** It takes effect at the end of its waiting period even if nobody was told. The owner has decided to change that before staging ([DC-ADM-011](../planning/deferred-capabilities.md#33-platform-administration-dc-adm)).
- **Whoever has an owner's account can stop every recovery.** That follows from the approved design, in which any owner may. [The way out](../operations/control-plane-operations.md#recovering-a-lost-owner) is to take the account away at the identity provider first.
- **A setup link that went out is only ended by a reset.** The reset deletes the account to which it leads. The next link still waits until the time of that one is over, and for up to four hours and a quarter another reset is refused ([DC-ADM-012](../planning/deferred-capabilities.md#33-platform-administration-dc-adm)).
- **Reinstating is no reset.** Somebody who is suspended and comes back without one has the account from before, with everything that was on it. [The operations page](../operations/control-plane-operations.md#when-an-account-or-a-link-is-in-the-wrong-hands) says to reset them first.
- **A reset ends the ways in, not what was done inside.** Service identities, invitations and roles that somebody else made as this person stay until the organization undoes them. [The operations page](../operations/control-plane-operations.md#a-customers-account) says so.
- **A customer's way back goes to their email address.** Whoever reads that email can use it after a reset too. Nobody on the platform can see whether that is so. [The operations page](../operations/control-plane-operations.md#a-customers-account) says to look at the address first, and to keep the account disabled while somebody else reads the email.
- **The list of former accounts only grows.** It holds the identity provider's ID of each account that a reset replaced and which providers were connected, and no address. It has no organization in it, because a person belongs to several or to none. The customers' API sees the one account that somebody signs in with, and the relay the one customer whose reset it works on. How long the list is kept is not decided.
- **Somebody can be tricked into entering the code of a ceremony.** What that gives opens nothing at the administration API. Together with access to the deployment it could finish a ceremony in that person's name. The operations page says never to enter a code that somebody sends.
- **No private network yet.** Both APIs listen on the loopback address. Which private access protects the console and the administration API is open (OD-20), and nothing may be deployed before that is decided.
- **The anchor file is not independent in development.** It shows how a rewritten trail is found out. A target that no administrator controls is open (OD-07).
- **Custody is not tried.** Who keeps the recovery key, and how the contacts are reached, is open (OD-18). The tests make their own keys and throw them away.
- **What is meant as evidence waits.** Bootstrap, recovery, grants and emergency access also belong into the evidence vault. They wait in a table until one is connected.

## 10I. Phase 2B development evidence vault

This section covers `native/forge-forensics`: the vault, the ingestion service `forge-ingestd`, the command line `forge-evidence` and, since 2026-12-28, the vault process that stays open, `forge-accessd` ([ADR-0040](../adr/ADR-0040-development-evidence-vault.md), [README](../../native/forge-forensics/README.md)). It runs on one development machine, on loopback, with synthetic data. "Implemented" means built and covered by the named tests of the component. Nothing here is Verified before the Phase 2 gate. Results, and what has not been run, are in the [Phase 2B evidence](../evidence/phase-2b/README.md).

**What the development vault is, and is not.** A directory tree on one host, written by one operating system account, for synthetic and development data. It makes alteration **detectable** against an independent copy of a checkpoint. It cannot **prevent** alteration: anyone with the same account, or an administrator, can change files, keys and anchors together. Its anchors are local files and are not independent. Its actor is unauthenticated. There is no write-once storage. Production guarantees come from Phase 9B.

### 10I.1 Trust boundaries touched

| Boundary | What crosses it | Controls |
|---|---|---|
| Collector to ingestion service | Batches over transport 1.0; signed batches as files | TLS 1.3 with client certificates, loopback only; the enrolled certificate key; size, session and queue limits; strict decoding |
| Signed batch to vault | Source records and their manifest | Signature by an enrolled key of that collector, source ownership, Merkle root, chain, contract schemas. The tenant comes from the enrollment |
| Vault process to its files | Logs, objects, keys, anchors | Owner-only directories checked at start; keys apart from data; full flush before an answer; every log verified before it is used |
| Calling service to vault (`forge-evidence access`) | Signed access requests and answers | A service key with one purpose; audience, tenant, case, scope and freshness checked before anything is read; a custody record before anything is released |
| Local caller to the open vault process (`forge-accessd`) | Signed access requests and answers over a Unix domain socket; no network port | A directory of mode 0700 and a socket of mode 0600; the caller's user, taken from the operating system before any byte counts; one request at a time, bounded in size and time; then the same checks and records as for `forge-evidence access` |
| Person at the command line to vault | Administration, queries, exports | Only the operating system account. Every record says that nobody authenticated the actor |
| Vault to an export directory | Signed bundles | A case or a selection of it only; redaction by default; never into the vault, the keystore, the anchors or a Git working tree |

### 10I.2 Threats and mitigations

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| V-01 | S | A stranger, a suspended collector, or another certificate with an enrolled name delivers evidence | The peer's certificate key must be the enrolled one; the status is checked for every submission | `IngestServiceTest.APeerWithoutAnEnrollmentIsTurnedAway`, `AnotherCertificateForAnEnrolledNameIsTurnedAway`; `IngestLoopbackTest.OnlyTheEnrolledCertificateOpensTheDoor`; `IngestorTest.ASuspendedCollectorIsRefusedAtOnceByARunningVault` | FR-FOR-004 | Implemented. Two certificates from one authority for one name were not tried |
| V-02 | S, E | A collector writes into another tenant, or for another collector's source | The tenant is the one of the enrollment; a batch that names a tenant is refused; sources and keys belong to one collector | `IngestorTest.ACollectorCannotUseASourceOrAKeyOfAnother`, `ACollectorCannotSubmitUnderAnothersName`, `TenantsWithEqualNamesStayApart`; `IsolationTest.NoCollectorWritesAsAnother` (two tenants with two collectors each, every pair); `SignedBatchFileTest.ARecordCannotNameATenant` | FR-EVD-002, FR-FOR-004 | Implemented |
| V-03 | T | A batch is altered on its way, or records in it are left out or replaced | Signature, Merkle root, content hashes and predecessor hashes are checked before anything is stored | `IngestorTest.EveryAlterationHasItsReason`; `ReasonsTest.EveryOneIsGivenAndRecorded`; `fuzz_batch_decoder` | FR-FOR-004 | Implemented. An unsigned batch has none of these; its envelopes say `unverified` |
| V-04 | T | Stored evidence or a log entry is changed, removed, repeated or moved | Chained logs, signed custody and registry entries, objects named by their hash, signed checkpoints with the heads of the other logs | `SegmentedLogTest`, `CheckpointTest`, `VerificationTest`, `ForgedLedgerTest`; `EvidenceToolTest.ACustodyEntryThatIsChangedRemovedOrMovedIsFound` | FR-FOR-003, FR-FOR-006 | Implemented. Who holds the files, the keys and the anchors together can rewrite all of it (R-07, R-18) |
| V-05 | R | Evidence is acknowledged and then lost | Flush before the answer; the order object, ledger, custody, answer; recovery never moves an entry that a later record rests on | The crash matrix (`StopAnywhereTest`, `RecoveryPartsTest`, and `ProcessDeathTest` with real processes); `IngestServiceTest.WhatIsAcknowledgedSurvivesALossOfPower` | FR-FOR-005 | Implemented against the death of the process and a modelled loss of power. **Not shown on real hardware** |
| V-06 | R | A statement of a loss hides evidence or closes a gap | Only a signed statement explains a gap, only for the numbers it covers, and it never fills one | `IngestorTest.ASignedStatementExplainsAGapAndDoesNotFillIt`, `AStatementThatCoversPartOfAGapDoesNotExplainIt`, `AnUnsignedStatementExplainsNothing` | FR-FOR-003 | Implemented |
| V-07 | R | Somebody reads, exports or disposes of evidence without a trace | The custody record is durable first; if it cannot be written, nothing is released or removed; an unfinished release is recorded as not known | `AccessTest.TheRecordIsDurableBeforeAnythingIsReleased`, `WithoutACustodyRecordNothingIsReleased`, `AnAbandonedReleaseIsClosedAsNotKnown`; `ExportTest.TheRecordComesBeforeTheBundle` | FR-FOR-006 | Implemented. The account that runs the vault can read the files directly, past every record |
| V-08 | I | A case, a tenant or a record is reached that the request does not cover, or its existence is learned | The vault applies its own registered scope; unknown and foreign cases get one answer; what is outside the scope looks like what does not exist | `AccessTest.TheScopeOfTheVaultDecidesNotTheRequest`, `WhatIsNotInScopeLooksLikeWhatDoesNotExist`, `ACaseOfAnotherTenantStaysUntouched`; `IsolationTest` (reads, cases, holds, dispositions and exports in both directions; `ARequestIsServedFromTheStoreOfItsTenantAlone`); `EvidenceToolTest.EvidenceOfAnotherTenantIsNotReached` | FR-FOR-005 | Implemented |
| V-09 | S | An access request is forged, changed, used twice or used late | Ed25519 signature over the whole request, one purpose for the key, lifetime, and the attempt number in the custody ledger | `AccessCommandTest.ASignedRequestIsServedOnce`, `ARevokedServiceKeyEndsItsAccess`; `AccessDoorTest`; `AccessTest.AnAttemptIsRememberedAfterARestart` | FR-FOR-006 | Implemented at the command-line boundary and at the local socket (V-16 to V-20). A vault process under a user of its own is not built |
| V-10 | I | An export shows more than the case, or lets a reader confirm guesses about removed values | Entries outside the case are elided; a policy names what stays, and everything else is left out; an entry with an unsalted hash of removed content is elided too | `ExportTest.ARedactedBundleHoldsNoneOfTheRemovedValues`, `ChosenRecordsShowNothingOfTheirNeighbours`, `TheHashOfAnUnsignedBatchIsShownOnlyWithItsBytes`, `WhatThePolicyDoesNotNameIsLeftOut` | FR-FOR-005 | Implemented. Custody records in a bundle are not redacted; what the policy removes waits for the owner (ADR-0040, open point 6) |
| V-11 | D | A flood of batches, refusals or connections fills the disk or stops others | Quotas for vault, tenant, quarantine and refusals; summaries under a flood; limits on sessions and waiting batches; a session of nothing but refusals ends | `IngestorTest.AFullTenantIsRefusedAndTheOtherGoesOn`, `AFloodOfRefusalsIsCountedAndSummarized`; `IngestServiceTest.ACollectorThatIsFasterThanTheDiskIsSlowedDown`, `ASessionWithNothingButRefusalsIsEnded` | FR-FOR-004 | Implemented. One writer serves all tenants, so a slow one delays the others. A tenant whose lock another program holds (an export, a long query) costs the others at most a quarter of each second: the writer waits 250 ms for a batch or a HELLO and then answers "come back", and its upkeep tries a lock once (ADR-0040 section 4; `IngestorTest.AHeldLockOfOneTenantDoesNotKeepAnotherWaiting`, `AfterAWaitInVainATenantIsLeftAloneForAWhile`, `UpkeepLeavesATenantThatIsNotFreeForTheNextRound`; `IngestServiceTest.AHeldLockOfOneTenantDoesNotKeepTheCollectorsOfAnotherWaiting`). Handshakes run one at a time |
| V-12 | T, E | Evidence is deleted to make room, by a timer, or under a hold | No code removes evidence by itself; a disposition needs an approval reference, an expired period and no hold, and leaves a tombstone | `RetentionTest.TheEndOfThePeriodMakesABatchEligibleAndNothingElse`; `DispositionTest.AHoldStopsItUntilTheLastOneEnds`, `ARefusalIsRecordedAndRemovesNothing` | FR-FOR-006 | Implemented. Nobody checks the approval reference in development |
| V-13 | T | A crash leaves a state in which old evidence is overwritten or new evidence is appended to a broken log | Damage that a crash does not explain blocks the tenant; recovery keeps the bytes it moves and records it | `RecoveryTest` (all), `SegmentedLogTest.EveryCutOfTheLastLineIsReportedAndNothingElse` | FR-FOR-003 | Implemented |
| V-14 | I | Private keys or the content of evidence reach a log, an error or the repository | Keys only in the keystore, mode 0600; errors and logs name places and rules, not values; the vault, its keys and its bundles are refused inside a Git working tree | `VaultTest.NothingInTheVaultIsOpenToOthersOrHoldsAPrivateKey`, `DirectoriesMustBeSeparateAndOutsideGit`; `IngestServiceTest.TheLogNamesNoContent` | FR-FOR-005 | Implemented |
| V-15 | S | A collector misunderstands an answer and gives up evidence | The service answers only in the published meaning of transport 1.0; otherwise the session ends and the collector keeps the batch | `WireAnswerTest.AFindingWithoutAPublishedAnswerLeavesTheBatchWithTheCollector`; `IngestSenderRulesTest`, `IngestSignedOnlyTest` (the sensor's own sender) | FR-FOR-004 | Implemented. One bad batch then holds up its stream until a person looks at it. A batch that contradicts held numbers is given up by the collector after the next greeting; the vault keeps the copy |
| V-16 | S, E | Another local user, or a caller whom the system does not name, asks the open process | The socket's directory and mode let only its user connect; the process asks the operating system who calls and turns everybody else away before the request counts; the attempt is noted | `LocalSocketTest.APlaceThatOthersCanReachIsRefused`; `AccessdProgramTest.AnotherLocalUserIsTurnedAwayBeforeItsRequestCounts`, `ACallerWhomTheSystemDoesNotNameIsTurnedAwayAsNotKnown`, `TheSocketMustNotLieInTheVault` | FR-FOR-005 | Implemented. The process and its caller run as the same user, so any program of that user can connect; its request still has to be signed |
| V-17 | D | A caller that leaves early, says nothing or asks too often ends the service or holds up the others | A connection that cannot be served is dropped and the next one taken; two seconds to send a request, which has a largest size; a bounded queue, and beyond it a refusal at once; the time in the queue counts | `LocalSocketTest.ACallerThatLeftBeforeItWasTakenIsNotTheEndOfTheListener`; `AccessdProgramTest.CallersThatLeaveBeforeTheyAreTakenDoNotEndTheService`, `WhoWaitsBehindOthersIsAnsweredWithinItsOwnTime`, `ARequestThatIsTooLongIsRefusedByItsHeader` | FR-FOR-005 | Implemented. One slow caller delays the next by up to two seconds. A process without file descriptors ends and has to be started again |
| V-18 | T | The files are changed while the process is open, and it answers from what it verified before | It looks at the files before it reads, after it read and just before an answer leaves; what it reads again is compared with the verified hash; a tenant whose content changed is refused until a restart; everything is verified in full again every 24 hours by default | `AccessServiceTest.AForgedCustodyRecordIsNotServedThoughTheFileLooksUntouched`, `AForgedCustodyRecordInAnOlderFileIsNotServedEither`, `AForgedRecordInTheNewestCustodyFileStopsACallThatDoesNotReadIt`, `AChangeJustBeforeTheReleaseIsFoundAndNothingLeaves`, `AVerifiedEntryThatChangedStopsTheTenantUntilTheNextStart`, `AScheduledVerificationFindsAForgedRecordThatNoCallRead`, `AScheduledVerificationFindsAForgedLedgerEntryThatNothingElseReads`, `AScheduledVerificationFindsAForgedRefusalThatNothingElseReads`; `LogWatchTest` | FR-FOR-003, FR-FOR-006 | Implemented. A change that hides from the looks and that no call reads is found by the next full verification only. Who can change the running program, its memory or its clock is not detected |
| V-19 | R | The process ends in the middle of an answer, and evidence has left without a record | The attempt is durable before the first byte leaves; an attempt without an outcome is closed later as not known | `AccessServiceTest.AStoppedReadIsOnRecordWheneverAByteOfItLeft`, `AnAttemptWhoseOutcomeMetAHeldLockIsClosedLaterAsNotKnown`; the kill test `kill_reads.py` | FR-FOR-006 | Implemented against the death of the process and a modelled loss of power. **Not shown on real hardware.** A call refused for a held lock or a changed log leaves no record in the vault (DC-EVD-018) |
| V-20 | D | Another program holds a lock, and every caller of the open process waits | A quarter of a second for one lock, then a clear refusal; every wait lies inside the time limit of the call | `AccessdProgramTest.AHeldLockIsAnsweredLongBeforeTheTimeLimit`, `AHeldRegistryLockBetweenTwoCallsHoldsUpNobody` | FR-FOR-005 | Implemented. The full verification of a tenant that was added or not yet verified runs in one piece, and calls wait behind it |

### 10I.3 Residual risks and open items

- **R-07 applies in full.** The account that runs the vault can change everything at once, and nothing inside the vault would show it.
- **The source is believed.** The vault proves what a source signed and when it arrived, never that it is true (R-02).
- **Every request through the command verifies every log of its tenant**, and a start of either service those of every tenant. The time grows with the tenant's evidence, so a large tenant is answered late or not at all within the caller's limit. The command still deviates from the access contract here (ADR-0040, section 15). `forge-accessd` verifies at its start and answers from there; whether it is fast enough has not been measured. The API is not connected to the vault until this is solved.
- **A process that stays open is a larger target** than a command that runs for one request. It serves all tenants of the vault, and its checks are worth what the program and the operating system under it are worth ([ADR-0040](../adr/ADR-0040-development-evidence-vault.md), section 12.7).
- **A failed flush needs a restart of the machine** before the vault is opened again. The program says so and cannot enforce it.
- **A redacted bundle still names people.** Its custody records are as they were written, with actors and reasons. The contract, the command's help and the README say so; whoever passes a bundle on has to know it (ADR-0040, section 10A).
- **A case of a converted personal workspace must not be exported yet** (ADR-0040, follow-ups). The vault cannot recognize such a case; the caller has to refuse it.
- **Not tried:** a real loss of power, a full disk below the vault's own quota, network and removable volumes beyond the refusal at the start.

## 10J. Phase 5A.1: the policy engine as a library

This section covers the first part of Phase 5A: the rules, the decision about one call and the fingerprint of a call. How they work is in [ADR-0049](../adr/ADR-0049-policy-rules-and-evaluation.md) and [ADR-0050](../adr/ADR-0050-canonical-form-and-fingerprint-of-a-call.md). It refines TB-05 and TB-06.

**Nothing calls the library yet, so it stops nobody.** The rows below say what the library answers, not what the platform enforces. Everything runs in tests with made-up organizations, people and calls. Files are in `packages/policy-engine/test`. Results are in the [Phase 5A.1 evidence](../evidence/phase-5a1/README.md).

### 10J.1 Trust boundaries touched

| Boundary | What crosses it | Controls |
|---|---|---|
| Caller to policy engine (TB-05) | Facts about one call, and the arguments that a model wrote | One reading that checks everything and gives back an object that nobody can change. Facts come from the caller's own records. "Unknown" is a value of its own |
| Rules to policy engine | The bundle of the platform and that of an organization | A closed schema; a bundle that could hide a mistake is refused; the hash of each bundle is in every decision |
| Tool registry to policy engine | The schema and the risk of a tool | An administrator states them. A listed part of JSON Schema only; the hash of the schema is part of the fingerprint |

### 10J.2 Threats and mitigations

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| P-01 | E | A model that was told what to do by a web page or a file talks its way past the rules | No text is judged, only facts and names of files. The mode, the risk and the resources never come from the model | `purity.test.ts`; `call.test.ts`: "refuses facts that are missing, unknown or not possible" | FR-POL-001, FR-POL-004 | In progress |
| P-02 | E | A mistake in a rule opens too much | No rule means no, and a denial always wins. An opening rule has to name everything it is about. The default rules are compared with the documents for every combination of facts, and what is closed for good stays closed even beside a rule that opens everything | `rules.test.ts`: "the default rules say what the documents say", "the same in every combination, and nothing else is closed for good"; `bundle.test.ts`: "refuses what could hide a mistake" | FR-POL-001 | In progress |
| P-03 | E | An organization's administrator, or whoever took over their account, opens what the platform keeps closed | The format of an organization's rules has no `allow`. They count only for calls of that organization | `evaluate.test.ts`: "one more denial, or a bundle of the organization, never makes a decision weaker", "the rules of another organization never judge a call, and it is denied" | FR-POL-001 | In progress |
| P-04 | E | Something that nobody knows is taken as harmless | A rule that holds back counts as soon as it may apply, one that opens only when it surely applies | `evaluate.test.ts`: "knowing less never makes a decision weaker" | FR-POL-001 | In progress |
| P-05 | T, E | A protected file is named in another spelling | One spelling of a path; every other one is refused. Holding back ignores upper and lower case and looks through other forms of a character | `paths.test.ts`: "catches a protected file however it is written", "no character has a form that looks like another file" | FR-POL-001 | In progress |
| P-06 | T | Another call is carried out than the one that somebody agreed to | The decision, the fingerprint and the arguments for the tool come from one object. Any change gives another fingerprint | `binding.test.ts`: "5A-N02: 10,000 calls, in any order of members, and with any one thing changed"; `call.test.ts`: "what is judged and what is fingerprinted come from one reading" | FR-POL-002 | In progress. Comparing it right before the call comes with 5A.2 |
| P-07 | T | A tool changes after it was approved | The hash of its schema, its server and its version are part of the fingerprint | `binding.test.ts`: "another tool, another version of it or another action is another fingerprint"; `tool.test.ts`: "only a tool that was pinned here can be called" | FR-POL-002, FR-MCP-002 | In progress. The registry comes with 5A.3 |
| P-08 | D | Rules, a schema or arguments are made to keep the engine busy | Limits for every input; no regular expression from outside; the time grows in step with the input | `evaluate.test.ts`: "nobody can make it stand still, with whatever rules and files"; `paths.test.ts`: "bounds the work, whatever a path or a glob looks like" | FR-POL-001 | In progress. The worst case measured is about 0.1 s, and twice as long on a busy computer |
| P-09 | I | A secret in the arguments shows up in a refusal or a log | A refusal names the place and what is wrong, and never the value | `call.test.ts`: "a refusal never repeats a value" | FR-POL-005 | In progress |
| P-10 | E, R | Somebody, or whoever took over their account, asks for a call and agrees to it alone | Somebody else has to agree in staging and production, to everything destructive and to the use of a credential. For a push, an installation or a protected file the default rules let a person agree alone, which is less than 5A-F07 asks for | `rules.test.ts`: "the default rules say what the documents say" | FR-POL-003 | Open. The owner decides (ADR-0049, item 9). Until then 5A.2 holds to 5A-F07 |

### 10J.3 Residual risks and open items

- **The library enforces nothing.** Until 5A.2 to 5A.4 and the runtime of Phase 4 use its decisions, no rule protects anything.
- **The facts are only as good as the caller.** A caller that states a wrong risk, mode or branch gets a wrong decision.
- **Names of files are judged, not files.** A link with a harmless name can lead to a protected file. The workspace of 4A has to refuse it.
- **Nobody knows which files a program touches.** The sandbox of 4C holds programs, not these rules.
- **The lists of protected files and of files with secrets are provisional**, and so is who may agree to what. The owner decides about both.
- **One decision can still take about 0.1 s** with rules of an organization and names of files that were made for that. No organization can store rules before 5A.2, which has to make sure that one organization cannot slow down another.
- **The default rules were reviewed once by a session that did not write them.** It found the two points about agreeing alone (P-10) and about files that can hold a password. Its last look at the corrected rules has to happen before the library is merged.

## 10K. Phase 2A evidence envelope and integrity library

This section covers `native/evidence-integrity`: canonical form, tagged hashing, Merkle trees, Ed25519 signatures, key records, verification policy v1, record chains, batch manifests, checkpoints and the evidence envelope ([ADR-0024](../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md), [ADR-0025](../adr/ADR-0025-evidence-signatures-keys-and-verification-policy.md), [ADR-0026](../adr/ADR-0026-evidence-envelope-chains-and-checkpoints.md), [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md) section 3). It is merged on `main` (PR #21, `cdbef49`). The three ADRs are Proposed. Phase 2A is a development baseline and has no final acceptance. "Implemented" means built and covered by the named tests, with synthetic test keys only.

### 10K.1 Trust boundary

The library verifies what it is given against trust inputs the caller supplies: the key registry, the policy and the trusted current time. It never decides trust from data inside the evidence it verifies, so a bundle cannot vouch for its own keys. Valid signatures prove possession of a key, not the truth of what was signed (R-02).

### 10K.2 Threats and mitigations

The nine threats of [prompt 02a](../../prompts/02a-evidence-envelope-integrity.md), section 11. The negative vectors are in `packages/contracts/fixtures/evidence/negative/` and are checked by both the C++ library and the TypeScript cross-check (`packages/contracts/test/evidence-vectors.test.ts`). The fuzz targets `fuzz_json_parser` and `fuzz_merkle_proof` run in the CI job "Evidence fuzz smoke (libFuzzer, 60 s per harness)".

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| G-01 | T | Parser ambiguity: duplicate keys, alternative escapes, number forms | A strict parser for the profile `agentforge-jcs-1` that rejects ambiguous input rather than normalizing it | `Parser.RejectsInvalidText`, `Parser.RejectsNumbersOutsideTheProfile`, `Canonical.ValuesBuiltInCodeAreValidated`; the negative vectors; `fuzz_json_parser` | FR-FOR-001, NFR-FOR-001 | Implemented |
| G-02 | T | Hash type confusion: a manifest hash accepted as a record hash | A distinct tag per object type, with length framing; signatures over a framed, tagged message | `Security.TagsSeparateHashDomains`, `Security.AManifestSignatureDoesNotVerifyAsACheckpoint`, `TaggedHash.FramesTagAndMessageLengths` | FR-FOR-001 | Implemented |
| G-03 | S | A key used for the wrong purpose | The purpose is checked on every verification | `PolicyTest.ChecksRunInTheDocumentedOrder` (`key_purpose_mismatch`), `Checkpoint.ChainVerifiesAndDetectsForksAndOmissions` | FR-FOR-002 | Implemented. The library's policy checks purpose, not which collector or vault owns a key. The 2B vault checks the owner when a collector is enrolled (`check_signing_keys` in `native/forge-forensics/src/registry.cpp`), and at ingestion it refuses a batch signed with a key that is not that collector's (`key_not_owned` in `native/forge-forensics/src/submission.cpp`; V-02) |
| G-04 | T, S | Algorithm downgrade or substitution | An allowlist per policy version; an unknown `alg` fails; the key ID binds the algorithm | `Security.AlgorithmSubstitutionFails`, `PolicyTest.ChecksRunInTheDocumentedOrder` (`algorithm_not_allowed`), `Keys.KeyIdIsDerivedFromAlgorithmAndPublicKey` | FR-FOR-002 | Implemented |
| G-05 | R | Backdating with a compromised key | Revocation with `effective_from_utc`; time is trusted only from anchored checkpoints | `PolicyTest.RevocationTakesPrecedenceAndNeverImprovesAnOutcome`, `PolicyTest.HistoricalModeNeedsAUsableExistenceProof`, `PolicyTest.RetirementGraceBoundaries` | FR-FOR-002 | Implemented in the library. Only the development local anchor exists, and it is never independent, so no anchored time is trusted yet. The outside anchor is decided before production |
| G-06 | I | Guessable hashes disclose content | A random salt per record; redacted exports show only salted hashes | `Security.SaltsAreUniqueAcross100000Records` | FR-EVD-006 | Implemented |
| G-07 | E | Test keys reach real use | `test_only` keys are rejected by the default policy | `PolicyTest.ChecksRunInTheDocumentedOrder` (`test_key_rejected` under the default policy) | NFR-SEC-002 | Implemented |
| G-08 | D | Deep or huge JSON | Limits on depth (32), string (64 KiB) and document (1 MiB), in parsing and in canonicalization | `Parser.EnforcesLimits`, `Canonical.RejectsBuiltValuesAboveTheDocumentLimit`; the negative vectors (for example `depth-33.json`); `fuzz_json_parser` | FR-FOR-001 | Implemented |
| G-09 | I | Private key material leaks | Private keys only in RAII OpenSSL objects, never logged or serialized; test keys derived at run time from public labels; no key files in Git | `Security.ErrorsNeverCarryKeyBytes`, `Parser.ErrorDetailsNameAnOffsetNotContent`; the secret scan in CI with no allowlist for key files | NFR-SEC-002 | Implemented for test keys. Production key custody is decided before production |

### 10K.3 Residual risks and open items

- **R-02 applies.** A valid signature proves which key signed, not that the content is true.
- **Production keys, key custody and the outside anchor are decided before production, not now.** Development uses local keys and made-up data only (owner answer of 2026-12-25, OD-07 and DC-ADM-005).
- **The clock fields of the envelope are provisional** (ADR-0026 section 3).
- **ADR-0024, ADR-0025 and ADR-0026 are Proposed**, and Phase 2A has no final acceptance.
- **Lab step 32 is FAIL** in the Phase 2A evidence record; it is not hidden by this section.

## 10L. Phase 3B: the API's side of the vault connection

This section covers the client with which the customer API asks the evidence vault, and how the relay tells the vault what each case may look at ([ADR-0052](../adr/ADR-0052-reading-evidence-through-the-vault.md)). It refines TB-16 from the side of the caller; section 10I has the side of the vault. "Implemented" means built and tested against a made-up vault on development machines and in CI. **No real vault is connected.** Files are in `services/api-gateway/test`: `integration/vault.test.ts` where nothing else is named.

### 10L.1 Threats and mitigations

| ID | STRIDE | Threat | Mitigation | Verifiable check | Requirement | Status |
|---|---|---|---|---|---|---|
| C-01 | R | Evidence is shown without a custody record | A read without the ID of its custody record is thrown away. Nothing is shown before the API has written its own outcome as well | "without its custody record a read is worth nothing", "four records stand around every answer, in this order", "whatever was shown stands in the ledger of the vault", "our own record of the outcome is missing: nothing is shown" | FR-IDN-007 | Implemented |
| C-02 | I, E | Evidence of another organization or another case is shown, because of a mistake or because the vault answers wrongly | The tenant and the case come from the session and the database, never from the request. The answer has to name this request, and each record of evidence is compared with the case. The entries of a custody history name no case. There the API only notices an access of its own for another case of the same organization, and relies on the vault alone for the rest | "nothing of another organization, whichever way it is asked for", "a custody history that mixes in another case is not shown"; `unit/vault.ts`: "it answers this request" | FR-IDN-007 | Implemented |
| C-03 | E | Somebody sees evidence after they lost the right, or after the case was closed | The right, the case and its scope are read again after the answer and before it is shown | "whoever loses the right to ask sees nothing, also in between", "a closed case shows no evidence, also when it closes in between" | FR-IDN-007 | Implemented |
| C-04 | D | A slow, hanging or dead vault holds up the API or other organizations | A limit for each call that ends the program and all it started; few calls at a time and one for each organization; the rest of the API does not wait, also when the client program cannot be started | "a vault that hangs, is busy or away"; `unit/vault.ts`: "a store that hangs is left, and does not hold up another organization", "at the limit it ends with everything it started", "a program that cannot be started, from the beginning or later" | FR-IDN-007 | Implemented. How long a read takes was measured in one test with the real vault process; whether these limits fit was not |
| C-05 | T | Half an answer, two answers or an answer that contradicts its exit code is taken for evidence | One document, read strictly, that passes every rule of the contract; everything else is thrown away whole | "every other end of a call is the same clear refusal"; `unit/vault.ts`: "an answer is used only when every rule of the contract holds" | FR-IDN-007 | Implemented |
| C-06 | R | Nobody knows whether something was released, and the records do not say so | Such an access is "unknown" and never "failed". The vault is told, up to three times, also after the API was killed. Each try is on record before the vault hears of it, and one without an end says that nobody knows how it ended. A try that reached nobody does not count | "not before the vault is certainly done with it, and then once", "what reaches nobody is no try", "a try stays on record when nobody can write its end down", "the API is killed in the middle: the attempt is open, never lost" | FR-IDN-007 | Implemented |
| C-07 | S | Somebody signs requests in the API's place, or uses one again | The key signs nothing else, and its file has to be closed to everybody else. A request counts for one vault, for ten seconds and once; the vault checks that | `unit/vault.ts`: "a key that somebody else could know is not used", "a request is worth something for ten seconds, once, and never leaves in another shape" | FR-IDN-007 | Implemented |
| C-08 | T | The vault has not verified itself for a long time, or has found something wrong since, and it is asked all the same | No read without a full verification of the organization in the last 26 hours, without a recent word of the vault about itself, or while the vault calls the organization anything else than ready | `unit/vault.ts`: "before anything is asked, the store has to be there, the right one and verified" and "an organization that the store has closed is not called verified"; `integration/vault.test.ts`: "an organization that the vault has closed, whatever time it gives" | FR-IDN-007 | Implemented. Until 1.17 only the time counted, so the API went on asking for an organization that the vault refused. The vault released nothing |
| C-09 | I | The log, the arguments or the environment of the program show evidence, a session or a key | The request goes in through standard input; the environment is empty; the log has identifiers, codes and times only | "the log names no evidence, no key and no session"; `unit/vault.ts`: "it sees no setting and no folder of this process", "what leaves this service and what it logs names nobody and opens nothing" | FR-IDN-007 | Implemented |
| C-10 | I | What the staff see about the vault tells them whose evidence it is about, or who asked for it | Moments and numbers only. The administration has no right to the accesses and none to the vault's name, and gets the number of unanswered questions from a function that returns nothing else | `administration/overview.test.ts`: "the evidence store is as well as the customer API last found it"; `administration/boundary.test.ts`; "how the vault is, noted for the staff without the name of anybody" | FR-ADM-008, FR-ADM-024 | Implemented |
| C-11 | R | The vault has stopped, or refuses an organization, and the staff are told that it works | What was noted counts for 150 seconds; after that, and when the customer API is down, the vault is shown as down. An organization that it refuses counts as not verified, and a vault that serves nobody as down | The same tests | FR-ADM-024 | Implemented. For up to about three minutes the old state can be shown. Until 1.17 a refused organization was not noticed |
| C-12 | E, I | A scope became narrower, and evidence is still read with the wider one | Nothing is read from the moment of the change until the vault has confirmed the new scope, and what is under way is not shown | `integration/scopes.test.ts`: "the scope becomes narrower while somebody reads", "a case shows nothing until the store has confirmed its scope" | FR-IDN-007 | Implemented |
| C-13 | T | Somebody changes the scope of a case in one of the two databases, past the application | Both sides are compared once a day and at each start of the relay. A difference stops the case and raises an alert; nothing is repaired by itself | `integration/scopes.test.ts`: "when the two sides disagree, the case stops until a person decides", "a difference that is found while somebody reads", "both sides are compared at the start and once a day" | FR-IDN-007 | Implemented. Up to a day can pass until it is found |
| C-14 | E | The relay or the API marks a scope as confirmed that the vault never confirmed | The database accepts a confirmation only from the role of the relay, and only while such an answer of the same vault is on record | `integration/scopes.test.ts`: "what the database refuses to the relay and to the API" | FR-IDN-007 | Implemented. It does not hold against a relay that was taken over: that one can write a false answer too |
| C-15 | T | A revision is lost, sent twice or sent in the wrong order, because a process is killed or two run at once | The note that there is something to tell is part of the change itself. Revisions go in order, and the vault takes the same one twice | `integration/scopes.test.ts`: "every change arrives, in order, also when the store was away", "the store said yes and nobody heard it", "the relay is killed between the yes of the store and its own record", "two relays at once register everything once" | FR-IDN-007 | Implemented |
| C-16 | R | The vault refuses what the relay asks and keeps no record of that, for example with `lock_timeout`, and nobody can tell that it was asked | Each question of the relay is on record on this side before the vault hears of it, with its number and the ID of the request, and the answer afterwards. What cannot be written down is not asked. A question without an answer says that nobody knows how it ended. The relay cannot read, change or delete a question | `integration/scopes.test.ts`: "a try that failed is on record, and made again, later each time", "an answer is on record, also when the case was stopped meanwhile", "a question stays on record when nobody can write its answer down", "nothing is asked that cannot be written down first" | FR-IDN-007 | Implemented. Tried in one test with the real vault process as well; DC-EVD-018 stays open |

### 10L.2 Residual risks and open items

- **Whoever takes over the API can ask for every case of every organization.** The vault checks the signature and compares the request with what is registered for the case. Who may see which case is decided by the API, and the vault believes it. Before anything is released, a custody record is written.
- **On a workstation the API and the vault run as the same user**, so the API's process could read the vault's files past every record. A user of its own for the vault is needed before staging.
- **Damage to a record that nobody reads can stay unnoticed for about a day**, between two full verifications.
- **A custody history is checked less than evidence.** Its entries name neither a case nor an organization. That it holds nothing of another organization rests on the vault alone. It was tried with the made-up vault and with the real vault process (`joint/vault.test.ts`: "a custody history names nothing of another case or organization").
- **Whoever takes over the relay can register scopes.** The vault believes the relay about them, as it believes the API about who may see a case. Each registration stands in the vault's ledger.
- **A person lets a stopped case go on with a statement in the database**, which leaves no entry in an audit trail. A command with a record is needed before staging.
- **The real vault process was tried in one test only,** on 28 December 2026, with made-up data and a throwaway vault, on one Mac and without a network ([what it covers](../evidence/phase-3b/README.md#with-the-real-vault-2026-12-28)). That test compares IDs, numbers and sources, and not the whole content of a record. **Not tried with the real process, among other things:** the API killed or without its database while the vault answers, and two sides that disagree about a scope, which were tried with the made-up vault; a custody log that cannot be written, which the vault's own tests show; a custody log that was changed by hand; a revoked key; a hold while a scope is narrowed; the relay's program as a whole; a loss of power; several computers.

## 11. Maintenance

- Each phase prompt adds a slice threat model, updates the relevant module table, and changes the status of mitigations only with evidence.
- Phase 13 performs a full review of this document, including an authorized penetration test in an isolated lab.
- New residual risks require owner acknowledgment before the phase gate closes.

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-06 | Initial threat model: assets, actors, boundaries, STRIDE per boundary and module, named threats, residual risks, Phase 0A website section |
| 0.2 | 2026-12-07 | Phase 0B section 10: trust boundaries, threats B-01 to B-13 with evidence, accepted risk AR-0B-01 (secret scanner), open items deferred to 1B and 2A. Residual risk R-13 added. W-14 and AR-0A-02 updated: actions are now pinned by SHA. Note on the owner-reported Vercel hosting of the website. Maintenance renumbered to section 11 |
| 0.3 | 2026-12-07 | Section 6.13: planned threats and mitigations for work tracking and team collaboration (SRS-AF-001 version 0.3) |
| 0.4 | 2026-12-07 | Phase 1A section 10A: trust boundaries of the portable sensor core, threats S-01 to S-08 with checks, residual risks and open items. Scope note updated. Numbered 0.3 on its branch; renumbered 0.4 when it merged after PR #4's 0.3 (REC-1A-05) |
| 0.5 | 2026-12-08 | Phase 1B section 10B: trust boundaries of the eBPF process hooks and the privileged loader, threats L-01 to L-07 with checks, residual risks |
| 0.6 | 2026-12-08 | Phase 1C section 10C: trust boundaries of the file and network hooks, the redaction policy and the raw record capture; threats M-01 to M-09 with checks; residual risks |
| 0.7 | 2026-12-08 | Section 10D: the temporary public repository visibility (DEC-OPS-06). This row was missing in 0.7 and is added with 0.8 |
| 0.8 | 2026-12-08 | Phase 1C closeout: live results at `d85dfbe` for M-01 to M-04, M-06, M-08 and M-09; M-06 corrected (a reservation failure leaves a sequence gap only when a later record of the same CPU is delivered); residual risk for ring-buffer delivery capacity (DC-SEN-023) |
| 0.9 | 2026-12-08 | Phase 1C accepted by the owner (DEC-1C-30): M-01 to M-07 and M-09 Verified within the lab scope; M-08 unchanged (benchmark pending, DC-SEN-020); the delivery capacity residual risk stays open (DC-SEN-023, a Phase 1D investigation, DEC-1C-31) |
| 1.0 | 2026-12-08 | Planning amendment for platform administration and managed cloud execution (SRS-AF-001 version 0.8, DEC-PAM-01 to DEC-PAM-36): actors T-A13 to T-A15, boundaries TB-13 to TB-15 with STRIDE rows, section 7.1 with threats TH-14 to TH-30, residual risks R-14 to R-19, section 10E. All new mitigations are Planned. Approved by the owner as version 1.0 on 2026-12-08 (DEC-PAM-37) |
| 1.1 | 2026-12-08 | Phase 1D section 10F: trust boundaries of the state directory, the TLS connection, the delivery configuration, the development PKI and the test receiver; threats D-01 to D-12 with checks, all Implemented at most (portable, CI and loopback; no live delivery run yet); open items DC-SEN-028 to DC-SEN-036, of which DC-SEN-034 (an epoch repeated after a restore) is a silent-loss path for the owner's decision |
| 1.2 | 2026-12-17 | Phase 1D boundary decisions (DEC-1D-16 to DEC-1D-21): D-04 and D-07 updated for the loss ledger, quarantine bound, terminal reserve and stream nonce (implemented on the branch, not verified); D-11 points to the capacity methodology; residual risks in 10F.3 updated |
| 1.3 | 2026-12-18 | Documentation correction approved by the owner (DEC-1D-66): row D-04 called the loss ledger "authenticated"; it is checksummed and bound to the spool key ID, not authenticated (spool FORMAT.md, the code). Section 10F.3 adds the residual risk of the ledger's and commit state's integrity and registers their cryptographic authentication for review (DC-SEN-044). No mitigation's status changed |
| 1.4 | 2026-12-22 | Phases 3A and 3B, section 10G: trust boundaries of the customer API, the relay and the identity provider; threats I-01 to I-18 with checks, Implemented at most (development machines and CI, synthetic accounts, a synthetic evidence store); boundary TB-16 between the API and the evidence vault; residual risk R-20 (the identity provider as root of trust), owner acknowledgment pending |
| 1.5 | 2026-12-23 | Phase 3C, section 10H: trust boundaries of the administration API, the support path, the relay's work at the identity provider and the ceremonies; threats I-20 to I-35 with checks, Implemented at most (development machines and CI, synthetic staff, software passkey); residual risk R-21 (the relay process and the staff accounts), owner acknowledgment pending; I-06 updated after the first try with Google and GitHub. I-19, added with Phase 3B, was missing in the row for 1.4 |
| 1.6 | 2026-12-24 | After an independent security review of Phase 3C: I-24, I-25, I-26, I-29, I-30 and I-33 updated and I-36 added; section 10H.1 says what the tables' checks of approvals stop and what not; three residual risks added to 10H.3. I-21 had changed with the rule that only a link adds a first passkey. The owner acknowledged R-14, R-18 and R-21 for development only. No status changed |
| 1.7 | 2026-12-24 | The reviewer of Phase 3C read the corrections and named three more points of low weight: a setup link that is still open, a reset for somebody who is suspended, and a customer's connected accounts, which a reset leaves. Added to 10H.3. No status changed |
| 1.8 | 2026-12-24 | A reset gives a member of staff a new account at the provider: I-37 added, I-33 updated, and the item about setup links in 10H.3 replaced by two |
| 1.9 | 2026-12-24 | Phase 2B, section 10I: the development evidence vault. Threats V-01 to V-15 with checks, Implemented at most (one development machine, synthetic evidence); residual risks and open items in 10I.3 |
| 1.10 | 2026-12-25 | After the owner's written decision of 24 December 2026 about resets (DEC-1D-301, recorded in coordination records not yet published): I-38 added for whoever was in a customer's account, three residual risks in 10H.3 that follow from the new way or are left by it, and the one about connected accounts removed, because a reset ends them now. No other status changed |
| 1.11 | 2026-12-25 | Phase 5A.1, section 10J: the policy engine as a library; threats P-01 to P-10 with checks, In progress at most, because nothing calls it yet |
| 1.12 | 2026-12-25 | Phase 2A, section 10K: the evidence envelope and integrity library. Threats G-01 to G-09 from prompt 02a section 11, each with its tests; residual risks and open items, production keys among them. Section 10.5 points to it |
| 1.13 | 2026-12-25 | Phase 3B, section 10L: the client with which the API asks the evidence vault. Threats C-01 to C-09 with checks, Implemented at most, against a made-up vault. No other status changed |
| 1.14 | 2026-12-26 | Phase 3B, section 10L: threats C-10 and C-11, what the staff see about the vault. With checks against a made-up vault. No other status changed |
| 1.15 | 2026-12-28 | Phase 2B, section 10I: the vault process that stays open (`forge-accessd`) and its local socket. One boundary and threats V-16 to V-20 with checks, Implemented at most; V-09 and two residual risks reworded. No other status changed |
| 1.16 | 2026-12-28 | Phase 3B, section 10L: the relay tells the evidence vault the scope of each case. Threats C-12 to C-16 with checks, Implemented at most, against a made-up vault; two more residual risks. No other status changed |
| 1.17 | 2026-12-28 | Phase 3B, section 10L: C-06 and C-16. Each question that the API or its relay asks the vault for itself is on record before it is asked. C-16 was Implemented in part and is Implemented, against a made-up vault. C-08 and C-11: an organization that the vault refuses is not asked about and not shown as verified; until now only the time of its last verification counted. No other status changed |
| 1.18 | 2026-12-28 | Phase 3B, section 10L: the real vault process was tried in one test (10L.2, C-04 and C-16), and what was not tried with it. No threat added; C-04 and C-16 stay "Implemented" |
