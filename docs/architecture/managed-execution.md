# Managed cloud execution architecture

| Field | Value |
|---|---|
| Version | 1.0 |
| Status | Planning record, approved by the owner on 2026-12-08 as a planning record only (DEC-PAM-11 to DEC-PAM-17, DEC-PAM-19, DEC-PAM-20, DEC-PAM-25 to DEC-PAM-30, DEC-PAM-37, DEC-PAM-40); nothing described here is built, provisioned or measured. ADR-0019 is Accepted; ADR-0020 to ADR-0022 are Proposed. Items in section 17 are open owner decisions |
| Date | 2026-12-08 |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) section 10.36 (FR-MEX-001 to FR-MEX-031), NFR-MEX-001 to NFR-MEX-007, FR-RUN-009, NFR-RUN-002, FR-OBS-004, FR-COM-012, FR-COM-014, CON-020, CON-021 |
| Decisions | [ADR-0019](../adr/ADR-0019-managed-execution-isolation-and-tenancy.md), [ADR-0020](../adr/ADR-0020-compute-profiles-admission-and-execution-authority.md), [ADR-0021](../adr/ADR-0021-sensor-placement-and-coverage-reporting.md), [ADR-0022](../adr/ADR-0022-provider-cost-attribution.md) |
| Related | [trust domains](trust-domains.md), [module map](module-map.md), [threat model](../security/threat-model.md) (TH-20 to TH-30, R-15 to R-17, R-19), [platform administration](../security/platform-administration.md), prompt [9C](../../prompts/09c-managed-cloud-execution-fleet.md) |

Statements about third-party technology cite the vendor's own documentation, retrieved on 2026-12-08. They are not AgentForge test results. No managed execution capacity exists, and none is provisioned without a recorded owner approval (CON-021).

## 1. Three execution models

| Model | Who runs the worker | Isolation guarantee | Status |
|---|---|---|---|
| Local | The user's machine | Opt-in trusted execution with visibly weaker guarantees (CLAUDE.md section 6) | Approved, Phase 4A to 4C |
| Self-hosted | The customer's VM or server | What the enrolled backend verifiably reports (Phase 4D) | Approved, Phase 4D |
| Managed cloud | J-Wise, on J-Wise cloud accounts | Must hold between mutually untrusted tenants | Contract and test double in 4D (4D-F07); real fleet in Phase 9C |

All three implement the same `BackendAdapter` contract. In every model the run is durable in the control plane (Phase 6B): closing the IDE, browser or CLI detaches the client and does not stop the run (FR-MEM-002).

Managed execution is reported as not available on every surface until the Phase 9C gate is Verified (FR-MEX-031). FR-ENT-005 remains a required capability; an unavailable environment leaves it open, not reduced.

**Activation gates (DEC-PAM-40).** Before 9C-4 and 9C-5 are complete, any fleet validation uses authorized synthetic workloads only, under a separately approved budget. Real customer managed execution does not become available until the evidence, isolation, authorization, spending-limit and operational gates of Phase 9C are satisfied and Daniel approves. The 9C-1 simulator is not live isolation or managed fleet verification. Same-tenant reuse, warm capacity, CPU overcommit and density optimization are not approved for implementation at this stage, and the optional microVM evaluations stay independent of the initial provider-VM implementation.

## 2. Four kinds of infrastructure

| Kind | Lifetime | Runs whose code | Trust domain | Owner module |
|---|---|---|---|---|
| Temporary run environments | Minutes to hours | Untrusted customer and agent-generated code | Execution | ForgeRuntime |
| Customer deployments | Long-lived | The customer's application | The customer's account or a customer-scoped environment | ForgeDeploy |
| Trusted platform services | Long-lived | AgentForge's own code | Production | Control plane |
| Evidence infrastructure | Retention-controlled | AgentForge's own code, write-once data | Evidence | ForgeForensics |

A managed run environment is never a deployment target, never hosts platform services and holds evidence only in a bounded transit spool.

## 3. Execution-plane components

```mermaid
flowchart TB
  subgraph CP["Control plane (production domain)"]
    ORC["Orchestrator: durable runs (6B)"]
    ADM["Admission, quotas and reservations"]
    Q[("Run queue (PostgreSQL)")]
    SCH["Placement scheduler"]
    BRK["ForgeRuntime broker (4A)"]
    CB["Credential broker (4C)"]
    MTR["Metering and cost attribution"]
    CKP[("Checkpoint storage")]
  end
  subgraph EP["Execution plane (separate account and network)"]
    PROV["Worker provisioner"]
    subgraph W["Ephemeral worker VM: one run"]
      SUP["Supervisor"]
      WS["Workspace manager"]
      SBX["Hardened container: customer code"]
      EGR["Egress proxy and network policy"]
      SEN["ForgeSensor collector"]
    end
    CLN["Cleanup and reaper"]
  end
  ORC --> ADM --> Q --> SCH --> BRK --> PROV --> SUP
  SUP --> SBX
  SUP --> WS
  WS -->|"encrypted checkpoints"| CKP
  SBX --> EGR
  SEN -->|"authenticated transport"| EV["Evidence ingestion (evidence domain)"]
  SUP -->|"health, usage"| MTR
  CB -->|"short-lived, run-scoped"| SUP
  CLN --> PROV
```

| Component | Responsibility | New or existing |
|---|---|---|
| Admission | Accept, queue or reject from tenant state, entitlement, quotas, budget reservation and capacity | New; extends 4C-F11 and the 6A reservations |
| Run queue | Durable, tenant-aware queue with leases and fencing | New; the lease pattern of 6B and 10B |
| Placement scheduler | Chooses a worker that satisfies profile, isolation, tenancy, architecture and coverage | New |
| Runtime broker | Backend registry, capability and health | Existing (4A) |
| Worker provisioner | Creates and destroys worker capacity | New |
| Supervisor | Per-worker agent and enrolled worker identity: start, stop, limit, report | New; reuses ForgeTerminal process control |
| Workspace manager | Checkout, scratch space, checkpoints, wipe | Extends 4A |
| Credential broker | Short-lived, run-scoped credentials; nothing ambient | Existing (4C) |
| Network policy | Deny-by-default egress, metadata-service block, no worker-to-worker traffic | Extends 4C |
| Metering | Usage per run, reconciled with provider records | Extends 10A and the 14C seam |
| ForgeSensor | Independent observation of the workload | Existing module, new placement |
| Cleanup | Reaps orphans, enforces time-to-live, verifies destruction | New |

Admission, queue and scheduler are modules of ForgeRuntime's control-plane code; the supervisor is the only new binary. No new deployable service is introduced. The run queue is on PostgreSQL because admission needs a transaction with the reservation and administrators need to inspect it; NATS JetStream remains the event transport.

## 4. Isolation options

These are not equivalent: they differ in what separates two tenants.

| Option | Boundary between tenants | Shares a kernel between tenants | Needs KVM | What a collector on the host sees | Assessment |
|---|---|---|---|---|---|
| Hardened container (runc) | Namespaces, cgroups, seccomp | Yes | No | Everything in the container | Sufficient inside a single-tenant host; **not sufficient between mutually untrusted tenants** (CON-020) |
| gVisor | User-space kernel | Same host kernel, reduced surface | Not with the Systrap platform | The user-space kernel's own system calls, not the application's | Optional evaluation; ARM64 support and sensor visibility unverified |
| Kata Containers | Hardware virtualization per pod | No | Yes | The hypervisor process only | Not before Kubernetes is in use |
| MicroVM (Firecracker, Cloud Hypervisor) | Hardware virtualization per sandbox | No | Yes | The hypervisor process only | Optional density tier after evaluation; needs a guest collector |
| **Provider-isolated VM per run** | The cloud provider's hypervisor | No | No | Everything in the VM: it is the VM's own kernel | **Approved initial architecture** (DEC-PAM-12) |
| Nested virtualization | Makes KVM available on ordinary instances | — | Provides it | — | An enabler for microVMs; announced by the provider for Intel instance families only |
| Bare-metal instances | Makes KVM available with full hardware access | — | Provides it | — | Only at sustained, measured scale |
| Third-party sandbox provider | The provider's | Provider-defined | — | Nothing, unless the provider allows a guest collector | Excluded from the default path (DEC-PAM-19); the adapter seam stays |
| Kubernetes | None by itself | Depends on the runtime class | — | Depends on the runtime class | An orchestrator, not an isolation technology (FR-RUN-008 stays "Could") |

Sources: nested virtualization on EC2 virtual instances, [AWS announcement of 2026-02-16](https://aws.amazon.com/about-aws/whats-new/2026/02/amazon-ec2-nested-virtualization-on-virtual); Firecracker host requirements, [getting-started guide](https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md); gVisor platforms and runtime monitoring, [platform guide](https://gvisor.dev/docs/architecture_guide/platforms/) and [runtime monitoring](https://gvisor.dev/docs/user_guide/runtimemonitor/). The local lab has no nested virtualization (CLAUDE.md section 4), so no microVM, Kata or gVisor configuration can be validated in any environment AgentForge has today. No proprietary hypervisor is planned.

## 5. Tenancy and the initial architecture

The capability report gains two attributes beside `isolation_level`, each with a verification status (FR-RUN-009):

| Attribute | Values |
|---|---|
| `tenancy` | `shared_host` (sandboxes of different tenants may run on one host at once), `single_tenant_host` (a host serves one tenant and is destroyed, not handed to another), `dedicated_pool` (hosts reserved for one tenant) |
| `architecture` | The worker's processor architecture |

**Placement invariant (CON-020, FR-MEX-003):** runs of different tenants never execute under the same kernel at the same time unless a boundary reported and verified as `vm` or `microvm` separates them.

**Initial policy (DEC-PAM-12, FR-MEX-004):**

- Each active managed run gets its own ephemeral, provider-isolated worker VM. The workload runs in a hardened container inside it, and the collector runs on the VM outside that container.
- A VM is never reassigned to another tenant.
- Two runs of the same tenant do not share a VM, and a VM is not reused for a later run of the same tenant, until the workspace, privilege, residual-data and resource isolation controls for those cases have been evaluated and approved (OD-24).
- An Enterprise organization may be given a dedicated worker pool (FR-MEX-021).
- "Single-tenant" describes AgentForge's placement of ordinary provider VMs. It does not mean provider dedicated hosts or physically dedicated servers.

Why this starting point: it is the only strong multi-tenant boundary that can be built without first acquiring KVM-capable infrastructure; it is the topology ForgeSensor has actually been exercised on (a VM kernel observed by a collector outside the workload's container); and it works on ARM64. Its costs are start-up latency and whole-VM granularity, which are measured in Phase 9C before any optimization is approved.

## 6. Compute profiles and host capacity

Five provisional profile classes are approved as classes only (DEC-PAM-14): Small, Standard, Performance, Advanced and Enterprise. Resource guarantees, commercial entitlements and host instance specifications are not final (OD-23).

A profile states what the **workload** receives: CPU, memory, workspace disk, time limit, process limit, maximum output, network class, allowed isolation levels and architectures, and the minimum coverage it requires. The host must provide that **after** its own needs (FR-MEX-002):

| Host capacity is consumed by | Notes |
|---|---|
| Advertised workload CPU and memory | What the profile promises |
| Host operating system | Kernel, system services |
| Supervisor | Process control, reporting |
| ForgeSensor and the evidence spool | Buffer memory grows with event rate; see section 13 and DC-SEN-023 |
| Container runtime | Per-container overhead |
| Network proxy and monitoring | Egress proxy, metrics |
| Workspace storage and temporary disk | Separate from the profile's workspace disk where needed |
| Capacity headroom | Margin against bursts |

A host whose capacity equals the profile's workload allocation therefore does not satisfy the profile. Catalogue validation rejects a profile-to-host mapping whose allocation plus recorded reservations exceeds the host's capacity. The reservation values are measured in Phase 9C.

Further rules: the initial warm pool is zero, and warm capacity is enabled only after launch latency, demand and idle cost are measured and the owner approves; CPU is not overcommitted until measured and approved; memory is never overcommitted (FR-MEX-009). GPU compute is a current non-goal: model inference uses external provider APIs (DEC-PAM-20).

## 7. Processor architecture

ARM64 is the first managed worker architecture (DEC-PAM-16). x86-64 compatibility remains a product requirement. Worker images are held in an architecture-aware catalogue, placement matches the workload's declared or detected requirement, and an architecture is never substituted silently; a repository is not assumed to build on ARM64 (FR-MEX-028). x86-64 telemetry coverage is reported as not verified until validated on a real x86-64 environment (OD-05, OD-34).

## 8. Admission, reservations and spending control

**Admission** is deterministic and happens before any capacity is consumed (FR-MEX-006), in this order: tenant state and entitlement for the profile; per-user, per-project and per-tenant concurrency and rate quotas; budget reservation; platform capacity. The answer is always explicit: accept, queue with a position, or reject with a typed, retryable error.

**Concurrency safety.** The reservation and the durable queue entry are created in one local transaction where both live in the same database; otherwise by a saga with an explicit pending state, an expiry and a reconciler. Quota counters are updated under a lock. A submission carries an idempotency key, so a retry creates neither a second reservation nor a second queue entry. Retries are bounded.

**Reservation lifecycle (FR-MEX-023):**

| Event | Effect |
|---|---|
| Admission accepted | Reservation created for the run's maximum cost under its limits |
| Rejected, cancelled before start, or reservation expired | Reservation released |
| Attempt retried | A new reservation before the retry starts; retries beyond the bound are refused |
| Provisioning failed | Recorded as platform cost; not charged to the customer |
| Run finished | Settled against metered usage; the remainder is released |
| Periodic reconciliation | Reports a reservation without a run and a run without a reservation |
| Provider bill arrives later | Reconciled with the ledger (section 15); never the basis for a real-time decision |

**Ceilings (FR-MEX-008).** Hard limits exist per plan and for the platform as a whole. They are enforced on things the platform controls directly: the number of concurrent workers, the maximum lifetime of a worker and the sum of reserved budget. Provider budget alerts are a supplement. Because provider billing data arrives late, **no absolute real-time guarantee of provider spending is claimed**; instead the maximum overshoot that the ceilings allow is derived and documented (NFR-MEX-006). Only an approved, audited action raises a ceiling.

**Emergency stop (FR-ADM-028).** An authorized role can stop admission of new managed tasks at once, globally or for one tenant. Running work and evidence delivery continue; nothing is destroyed arbitrarily.

**Before commerce exists (FR-MEX-029).** Entitlements, quotas and spending limits for managed execution are assigned by an operator and enforced on the server from Phase 9C, so that the private pilot has enforceable limits without checkout or subscriptions. Phase 14C later supplies the same enforcement points from subscription state.

**Trials (FR-COM-014).** Managed compute for trials or evaluation is a limited entitlement with hard compute and token limits, concurrency limits, an expiry, rate limiting and account abuse controls. Unlimited or unrestricted recurring free managed compute is not offered. The final Free plan stays open (OD-26).

## 9. Scheduling and scaling

| Topic | Design |
|---|---|
| Fairness | Weighted fair queueing across tenants; first in, first out within a tenant and priority class. Bound: NFR-MEX-003 |
| Priority classes | Interactive, standard, background (automations and scheduled work). Pre-emption of running work is not enabled |
| Load shedding | A fixed order: delay background work; stop admitting background work; stop admitting work on the affected profile; stop managed admission. Running work is never terminated to admit new work (FR-MEX-010) |
| Autoscaling | Scale out on queued demand within ceilings; scale in only by drain |
| Drain | Cordon; wait for completion or a checkpoint up to a deadline; checkpoint and requeue the rest as new attempts with preserved lineage; verify wipe; terminate |
| Warm capacity | Zero initially (section 6) |
| Host loss | Runs become `needs_attention`, are reconciled and resume from the last verified checkpoint as new attempts (FR-MEX-015) |

A fleet simulator verifies these scheduling rules without cloud resources. It cannot verify tenant isolation; that needs the real fleet (NFR-MEX-007).

## 10. Execution correctness

The platform does **not** promise exactly-once execution of arbitrary external operations (FR-MEX-024, NFR-MEX-002). It guarantees:

- a durable logical identity for each run and a unique identity for each attempt;
- execution authority for a run held by at most one attempt at a time, through a lease with a fencing token; a worker with a stale token has its writes rejected;
- idempotent control-plane operations;
- explicit reconciliation of any operation whose external outcome is uncertain, instead of a blind retry.

Fault-injection tests cover stale worker credentials, lease expiry, network partition, duplicate delivery, scheduler crash at every step and orphaned infrastructure.

## 11. Worker security

Enrollment never trusts what a worker says about itself (FR-MEX-011):

| Control | Detail |
|---|---|
| Independent provisioning proof | The control plane checks that the instance is one its provisioner launched and that its image identity is in the approved catalogue, using the provider's own metadata, not the worker's report |
| Enrollment credential | Short-lived, single-use and bound to that instance |
| Identity binding | The worker identity is bound to the instance; capability and sensor coverage are re-verified after enrollment |
| Revocation and quarantine | A worker's credentials can be revoked at once; a worker that fails verification is quarantined and receives no run |
| Image provenance | Images and any guest kernel are built from pinned inputs, signed and catalogued by architecture and digest (FR-MEX-013) |
| Protection from the workload | The sandbox cannot reach the instance metadata service, other workers, the supervisor, the collector or the evidence transport, and holds no ambient credential (FR-MEX-012) |

Residual risk, stated plainly (R-19): a workload that escapes to root on the worker VM, or a compromised worker kernel, can falsify or suppress what that worker reports from then on. No telemetry or integrity mechanism removes that risk; controls limit its reach to one run and one VM and make suppression visible as a gap.

## 12. Workspaces and previews

**Lifecycle on the managed fleet:**

| Step | What happens | On failure |
|---|---|---|
| Admit | Reservation and queue entry (section 8) | Typed rejection |
| Place | The scheduler leases a slot with a fencing token | Lease expiry returns the run to the queue |
| Provision | New ephemeral VM; supervisor enrolls; capability and coverage verified | A worker that fails verification is quarantined |
| Prepare | Workspace volume encrypted with a per-workspace key; repository checked out with a short-lived scoped credential | The credential is never written to the image or a checkpoint |
| Run | Durable steps; checkpoints at tool boundaries (6B) | Host loss: reconcile and resume as a new attempt |
| Idle | Idle time-to-live, then checkpoint and release compute | State survives in checkpoint storage |
| Resume | New placement; restore; verify hashes and the recorded repository revision | Mismatch: workspace quarantined |
| Complete | Artifacts exported; evidence acknowledged before the worker is released (FR-MEX-018) | Unacknowledged evidence is held up to a bound, then recorded as a gap |
| Destroy | Host-local keys and volumes destroyed, VM terminated, destruction confirmed by the provider and recorded | The reaper retries; unverified destruction raises an alert |
| Quarantine | Network cut, compute frozen or snapshotted, preserved for investigation (FR-MEX-022) | Released only by an authorized role with a reason |

**Persistence independent of the VM (FR-MEX-025).** A workspace's durable state is its checkpoints, not its VM. Checkpoints are held in encrypted checkpoint storage outside the execution plane's workers, each with the repository revision it belongs to. Restore verifies content hashes and that revision. Retention is specific to each resource type (checkpoints, scratch data, artifacts, traces). Deletion is secure and is blocked under legal hold. Stored bytes are metered. Terminating a worker never destroys a checkpoint that still falls under retention.

**Previews (FR-MEX-026).** An application running in a managed workspace is reachable only through authenticated, expiring, run-scoped forwarding on an isolated origin, extending FR-BRW-002. No worker port is publicly reachable. A preview can be revoked at once, requests are validated, each preview has resource limits, and preview origins share nothing with the control plane or with each other. Tests include access attempts by another tenant.

## 13. ForgeSensor placement and coverage reporting

An eBPF collector observes the kernel it is loaded into. A collector on a host sees a guest VM as one hypervisor process and nothing of the processes, files or connections inside the guest. This decides placement:

| Configuration | Collector placement | Source trust |
|---|---|---|
| Provider-isolated VM per run (approved) | On the VM, outside the workload container | `host_observed`: the collector is outside the workload's privilege domain; a container escape to VM root can still interfere |
| MicroVM per sandbox (optional, later) | Inside the guest on an AgentForge-built kernel and measured image, streaming records off the guest at once; host-side lifecycle and network-flow observations in addition | `guest_observed` |
| gVisor (optional evaluation) | To be evaluated | Not verified |
| Third-party sandbox provider | None unless permitted | Unsupported |

**Coverage is reported as six independent values, never as one grade** (FR-MEX-016, DEC-PAM-17):

| Dimension | What it says | Values |
|---|---|---|
| Declared capability coverage | Which hooks were attached and verified for the whole run, per capability | The existing capability vocabulary: `available`, `missing`, `unsupported`, `not_verified` |
| Collector operational health | Whether the collector was running and delivering | `healthy`, `degraded`, `offline`, `unknown` |
| Record completeness | Whether the collector reported loss in the run's window | `no_loss_reported`, `loss_reported` with counts, `unknown` |
| Source trust and attestation | Where the collector ran relative to the workload, and whether that is attested | `host_observed`, `guest_observed`, `attested` (reserved), `unverified` |
| Cryptographic evidence integrity | Whether signatures and chains verified at ingestion | `verified`, `failed`, `pending` |
| Attribution confidence | How strongly records are tied to the run | The existing labels: `observed`, `corroborated`, `inferred`, `unknown` |

Precise meanings that follow:

- **Full declared coverage** means every hook in the declared set was attached and verified for the whole run. It does not mean every event was captured. A run with full declared coverage can have lost records.
- A collector that lost records reports the loss even when every hook stayed attached. Hook state and loss are separate values.
- `no_loss_reported` means the collector's loss counters were zero and its sequence was continuous for the window. It says nothing about activity outside the declared hooks.
- `attested` is used only when an attestation mechanism has been implemented and validated (OD-30). Running inside a guest without that is `guest_observed` (FR-MEX-017).
- No configuration is described as complete capture, and telemetry alone is never presented as proof of an agent's intent.

**DC-SEN-023 is preserved and is a capacity input.** Builds and dependency installs are the file-event bursts that overran the default ring buffer in Phase 1C. On the managed fleet this determines how much memory the collector needs on each worker (section 6), how much evidence one build produces, and how often `loss_reported` will appear. Nothing here resolves DC-SEN-023; Phase 1D investigates it. Required evidence is never sampled silently, and the Phase 1C privacy limits (metadata only, allowlisted scope, no payloads) are unchanged.

**An enrolled worker that becomes untrusted (FR-MEX-030).** Records received after the point of suspicion are quarantined, evidence accepted before it stays preserved and verifiable, and the affected runs carry a provenance-uncertainty note. Potentially relevant evidence is not discarded silently.

## 14. Abuse of managed compute

Addressed threats: unauthorized mining, spam, malicious scanning, resource exhaustion, fraudulent account creation and misuse of outbound network access (FR-MEX-027, TH-30).

| Layer | Control |
|---|---|
| Prevention | Deny-by-default egress with scoped allowlists; quotas and ceilings; account controls for trials (FR-COM-014) |
| Detection | Several independent signals combined. One heuristic, such as sustained high CPU, never classifies work as abuse: compilation and authorized security work are legitimate |
| Containment | Reversible: stop the tenant's admission or quarantine a workspace (class A protective actions) |
| Review | An authorized role reviews, confirms or lifts the containment; the tenant is told; everything is audited |

The signals, thresholds, reviewing authority and appeal path are an open decision (OD-29).

## 15. Capacity and cost modelling

A capacity and cost model is maintained as an internal planning document. It is not part of the published records while the repository is public, and no price, quota or host specification is final. The requirements fix what it must contain (NFR-MEX-005, FR-COM-012, NFR-MEX-004):

- gross host capacity against available workload capacity, with CPU and memory reservations and sensor and evidence-spool overhead;
- failed and retried provisioning, and provisioning and teardown occupancy;
- peak against mean concurrency, and idle or warm capacity;
- storage and checkpoint retention, network and NAT;
- database and control-plane costs; evidence ingestion, verification and retention;
- model provider charges, taxes and relevant operating expenses;
- uncertainty and sensitivity analysis, with every input either measured (date and method) or labelled an assumption.

Facts already established from the provider's documentation: On-Demand Linux instances are billed per second with a 60-second minimum ([AWS EC2 On-Demand documentation](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-on-demand-instances.html)); billable worker lifetime is measured separately from run duration (FR-MEX-019). The hypothesis that model cost exceeds compute cost for most runs is unverified (ASM-016). The model does not depend on startup credits (OD-32). Provider cost is recorded in a ledger, attributed to run, tenant and plan, and reconciled with the provider's bill; every line is classified as attributed, named overhead or unattributed.

## 16. Staged infrastructure

Consolidation is the default; separation is added where a trust boundary or a measured need requires it. This is not a provisioning request.

| Stage | Control plane | Execution plane | Evidence |
|---|---|---|---|
| Development (now) | Docker Compose on the Mac | Local Docker, the lab VM, the fleet simulator | Local development vault |
| Staging | The Phase 9B testbed | A few on-demand workers, created for a test and destroyed afterwards | Test bucket |
| Private pilot | Consolidated; backup and restore tested | Ephemeral worker VMs within a hard ceiling; warm pool zero | Separate account and bucket from the start |
| Early commercial | Two availability zones; managed database | Pools per profile and architecture; further tiers only if their evaluation passed | Separate account; retention as approved |

Never consolidated at any stage: the evidence account and its keys, execution-plane identities, and the administration origin and realm.

## 17. Open owner decisions

| ID | Decision |
|---|---|
| OD-09, OD-22 | Account, region, scope, duration, spending limit and teardown for the fleet and for each evaluation. US East, Ireland and Cape Town are evaluation candidates, compared on price, user latency, model API latency, service availability, data residency, disaster recovery and operational restrictions |
| OD-23 | Profile guarantees, host specifications, reservation and headroom values, plan-to-profile entitlements |
| OD-24 | Same-tenant VM sharing and reuse, warm capacity, CPU overcommit |
| OD-25 | Optional isolation and density evaluations; any third-party sandbox provider |
| OD-26 | Trial limits and the final Free plan |
| OD-27 | Thresholds set after measurement |
| OD-28 | Checkpoint and workspace retention defaults |
| OD-29 | Abuse policy |
| OD-30 | Attestation mechanism |
| OD-34, OD-05 | x86-64 managed workers and their validation environment |
