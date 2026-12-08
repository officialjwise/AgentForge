# 9C: Managed cloud execution fleet

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS; **no cloud resource creation, `terraform apply` or paid service use until Daniel's explicit approval of account, region, scope, duration, spending limit and teardown is recorded in `docs/planning/decisions.md` for the slice being run (CON-021, OD-22)**; slice 9C-1 needs no cloud at all; the optional evaluations of 9C-E each need their own separate approval and never block the 9C gate; no production deployment; no customer workload; no real secrets in the repository or the chat.

| Field | Value |
|---|---|
| ID | 9C |
| Title | Managed cloud execution fleet: admission and scheduling, provider-VM workers, persistent workspaces and previews, sensor placement and coverage, autoscaling, cost and abuse controls |
| Status | **Planned** (cloud slices **Blocked** until owner approval is recorded) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-08 (planning amendment DEC-PAM-01 to DEC-PAM-36; SRS-AF-001 version 0.8) |
| Parent phase | [Phase 9 overview](09-forgedeploy-cloud-infrastructure.md). 9C is a **separately gated extension**: it is not part of the Phase 9 exit gate and has its own gate (DEC-PAM-11) |
| Prerequisites | By slice. 9C-1: Phase 4 gate (4D managed contract and test double), 6B (durable runs, leases), 3C (platform roles, protective controls). 9C-2: 9C-1, 9A, 9B, recorded owner approval. 9C-3: 9C-2, 6C, 6E. 9C-4: 9C-2, 1D, 2B, 2C. 9C-5: 9C-2, 10A. 9C-E: 9C-2 and its own approval |
| Estimated sessions | 9C-1: 3. 9C-2: 3 to 4. 9C-3: 2. 9C-4: 2. 9C-5: 2 to 3. 9C-E: per evaluation. Estimates, not commitments |
| Environment class | 9C-1: local macOS and hosted CI only. 9C-2 to 9C-5: an owner-approved AWS account for short-lived test fleets, plus local development. Linux lab for collector builds only |

## Binding boundaries

- Nothing is provisioned without a recorded approval naming account, region, scope, duration, spending limit and teardown. Every apply follows a Terraform plan Daniel has reviewed, with the plan hash recorded. Every session that creates resources ends with a verified teardown and a cost check.
- The mandatory work validates the **initial provider-VM architecture**. gVisor, Firecracker or other microVM monitors, nested virtualization, bare-metal instances and microVM density are **optional evaluations** (9C-E).
- Initial tenancy policy: one ephemeral provider-isolated VM per active run. No sharing between tenants, no same-tenant sharing and no VM reuse (DEC-PAM-12).
- Warm pool zero. No CPU overcommit. Memory is never overcommitted. Same-tenant reuse, warm capacity, CPU overcommit and density optimization are not approved for implementation (DEC-PAM-40, OD-24).
- ARM64 first. An architecture is never substituted silently.
- No third-party sandbox provider. No GPU.
- Synthetic tenants and synthetic repositories only. No customer workload runs before the 9C gate is Verified and Daniel approves. Before 9C-4 and 9C-5 are complete, any fleet validation uses authorized synthetic workloads only, under a separately approved budget. Real customer managed execution does not become available until the evidence, isolation, authorization, spending-limit and operational gates of Phase 9C are satisfied and Daniel approves. The 9C-1 simulator is not live isolation or managed fleet verification. (DEC-PAM-40)
- Managed execution is reported as not available on every surface until the 9C gate is Verified (FR-MEX-031).
- No price, quota or host specification is finalized here; measured values are proposed to Daniel.
- The simulator verifies scheduling rules. It does not verify tenant isolation, and no result from it is reported as an isolation result.
- No fabricated results. PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE are reported per environment with commands, exit codes and commit SHAs.

## 1. Objective and outcome

Build the real managed backend that Phase 4D defined as a contract and a test double, so that FR-ENT-005 can be met with a managed option whose isolation, evidence handling, cost controls and operations have been verified. When 9C is done:

- A compute-profile catalogue separates the workload's allocation from gross host capacity, and rejects a mapping the host cannot serve.
- Admission is deterministic and concurrency-safe, with budget reservations that have a full lifecycle, and hard ceilings whose maximum overshoot is derived and documented.
- A durable, tenant-aware queue and a fair scheduler grant execution authority to at most one attempt per run through fenced leases.
- Operator-assigned entitlements, quotas and spending limits are enforced on the server, without Phase 14C.
- Workers are ephemeral provider VMs, enrolled only on independently verified provisioning, running one run each in a hardened container, and destroyed with provider-confirmed teardown.
- The isolation of that architecture is validated on a real fleet.
- Workspaces persist through encrypted checkpoints independent of any VM; previews are reachable only through authenticated, expiring, run-scoped forwarding.
- ForgeSensor runs on each worker outside the workload container; each run reports six independent coverage values; evidence is acknowledged before a worker is released.
- Usage is metered, provider cost is recorded in a ledger and reconciled, and abuse controls and fleet operator ports exist.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  G4{"Phase 4 gate (4D managed contract)"} --> S1["9C-1 Profiles, admission, reservations, queue, scheduler, entitlements, simulator (no cloud)"]
  P6B["6B durable runs"] --> S1
  P3C["3C platform roles and protective controls"] --> S1
  S1 --> S2["9C-2 Provider-VM fleet: provisioner, supervisor, enrollment, network policy, teardown, isolation validation"]
  P9A["9A provenance and registry"] --> S2
  P9B["9B AWS testbed"] --> S2
  S2 --> S3["9C-3 Persistent workspaces, checkpoint storage, secure previews"]
  P6C["6C memory and checkpoints"] --> S3
  P6E["6E browser and preview forwarding"] --> S3
  S2 --> S4["9C-4 Sensor placement, coverage report, evidence acknowledgment"]
  P1D["1D transport and spool"] --> S4
  P2BC["2B ingestion, 2C verification"] --> S4
  S2 --> S5["9C-5 Autoscaling within ceilings, cost ledger, abuse controls, fleet operator ports, dashboards"]
  P10A["10A observability"] --> S5
  S3 --> G9C{"9C gate"}
  S4 --> G9C
  S5 --> G9C
  S2 -.->|"optional, separately approved, never blocks the gate"| SE["9C-E Density and isolation evaluations"]
```

10A does not depend on 9C. 9C-1 emits the metrics of FR-OBS-004; the dashboards are built in 9C-5 on the 10A stack. There is no cycle.

Verify before starting each slice:

- The actual `BackendAdapter` contract, the managed test double (`managedfake`, 4D-F07), the capability report including `tenancy` and architecture (FR-RUN-009), and the coverage contract from 4D.
- How 6B implements leases, attempts, checkpoints and `needs_attention`; how 6A implements budget reservations; how 4C implements quotas and the credential broker.
- The 3C protective-control registry and the roles that may stop admission.
- 9A's image build, signing and provenance; 9B's Terraform layout, state handling and account separation.
- For 9C-4: the 1D transport and spool as actually built, and the Phase 1D result on delivery capacity (DC-SEN-023).
- The recorded owner approval for the slice, if it uses cloud resources.
- Current provider documentation for every service used: instance identity documents, instance metadata service options, security groups, per-second billing, billing exports. Verify; do not assume.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) (sections 4 environment policy, 6, 8 and 9), [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), the latest handoff, [Phase 9 overview](09-forgedeploy-cloud-infrastructure.md), [9B prompt](09b-aws-testbed-staging-evidence.md), [4D prompt](04d-remote-backends-switching-sensor-mapping.md), [managed execution architecture](../docs/architecture/managed-execution.md), [ADR-0019](../docs/adr/ADR-0019-managed-execution-isolation-and-tenancy.md) to [ADR-0022](../docs/adr/ADR-0022-provider-cost-attribution.md), [threat model](../docs/security/threat-model.md) (TH-20 to TH-30, R-15 to R-17, R-19, section 10E), [SRS-AF-001](../docs/srs/SRS-AF-001.md) section 10.36 and NFR-MEX-001 to NFR-MEX-007, [decisions.md](../docs/planning/decisions.md) DEC-PAM-11 to DEC-PAM-22 and DEC-PAM-25 to DEC-PAM-30, [deferred-capabilities.md](../docs/planning/deferred-capabilities.md) (DC-MEX entries and DC-SEN-023), [linux-validation.md](../docs/operations/linux-validation.md).

## 4. Claude Code model and effort

| Slice | Model | Effort | Reason | Escalation |
|---|---|---|---|---|
| 9C-1 | `opus` | `high`; `xhigh` for admission, reservations and leases | Concurrency and money: a wrong invariant double-spends or double-executes | An invariant that fails in the simulator without explanation: `fable` design review |
| 9C-2 design and code | `opus` | `high`; `xhigh` for enrollment and network policy | Tenant boundary and worker identity | Any ambiguity about what the provider guarantees: stop, read the documentation, ask |
| 9C-2 apply, validation, teardown | `opus` | `high` | Approval-gated execution with real cost | Any unexpected provider behaviour or cost: stop and report |
| 9C-3 | `opus` | `high` | Data that outlives a VM; preview exposure | Cross-tenant test result that the design does not explain |
| 9C-4 | `opus` | `high` | Evidence honesty | Any pressure to merge coverage values into one grade: refuse and surface |
| 9C-5 | `opus` | `high` | Cost attribution and abuse policy | Reconciliation differences that cannot be explained |
| Repetitive Terraform, tests, documentation | `sonnet` | `high` | After designs are merged | none |

[MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Component | Environment | Verify at implementation time |
|---|---|---|
| Admission, queue, scheduler, reservations, catalogue | Local Docker Compose (PostgreSQL), CI | Transaction isolation level and locking used; idempotency keys |
| Fleet simulator | Local, CI | Deterministic seed; virtual clock; fault injection points |
| Supervisor | Go, local unit tests; Linux lab for build and container tests; real workers in 9C-2 | Reuse of ForgeTerminal process control from 4B |
| Provisioner and infrastructure | Terraform and provider SDK against the approved account | Current provider documentation; plan reviewed and hashed before apply |
| Worker images | 9A pipeline | Pinned inputs, signature, catalogue entry by architecture and digest |
| ForgeSensor on workers | Built in the lab or CI for the worker's architecture and kernel | Kernel version, BTF, hook support of the worker image actually used; a new kernel is a new support-matrix row |
| Checkpoint storage | Local development store; approved object storage in 9C-3 | Encryption, key scope, lifecycle and legal-hold behaviour from provider documentation |
| Preview forwarding | Local with 6E; approved account in 9C-3 | Origin isolation and revocation |
| Cost data | Provider billing export in the approved account | Export delay and granularity as documented and as observed |
| Local resource limits | 8 GiB Mac | Do not run the simulator's large scenarios with the identity provider and the lab VM build at once |

## 6. Scope and explicit exclusions

In scope: everything in section 1, in the six slices of section 12.

Excluded: customer workloads and commercial availability (owner decision after the gate); checkout, subscriptions and plan prices (14C); Kubernetes and EKS (FR-RUN-008 stays "Could"); same-tenant VM sharing or reuse, warm capacity and CPU overcommit (OD-24, only after measurement and approval); third-party sandbox providers; GPU; multi-region; x86-64 workers unless separately scheduled (OD-34); an attestation mechanism (OD-30); the administration console panels (11C), for which 9C delivers operator ports.

## 7. Architecture and module boundaries

The component view, the lifecycle table and the coverage model are in the [managed execution architecture](../docs/architecture/managed-execution.md), sections 3 and 8 to 13. Boundaries that this phase must keep:

- Admission, queue, scheduler, reservations and the catalogue are modules of ForgeRuntime's control-plane code. The supervisor is the only new binary. No new deployable service.
- The run queue is in PostgreSQL, in one transaction with the reservation. NATS JetStream stays the event transport.
- The execution plane is in a separate account and network from the control plane and from the evidence account (9B). Workers reach only the control-plane endpoints they need, the evidence ingestion endpoint and policy-approved egress.
- The supervisor holds the enrolled worker identity. The workload container holds no identity and cannot reach the supervisor, the collector, the evidence transport, the instance metadata service or another worker.
- Operator ports expose operational metadata and aggregates only (3C rules).
- The cost ledger is separate from the customer billing ledger ([ADR-0022](../docs/adr/ADR-0022-provider-cost-attribution.md)).

## 8. Requirements

| Local ID | Requirement | SRS | Slice |
|---|---|---|---|
| 9C-F01 | Versioned compute-profile catalogue: workload allocation separate from gross host capacity; per-host-type reservations for operating system, supervisor, sensor and spool, container runtime, proxy and monitoring, temporary disk and headroom; a mapping whose allocation plus reservations exceeds host capacity is rejected | FR-MEX-002 | 9C-1 |
| 9C-F02 | Durable tenant-aware queue with leases and fencing tokens | FR-MEX-005 | 9C-1 |
| 9C-F03 | Deterministic admission in the fixed order (tenant state and entitlement; per-user, per-project, per-tenant quotas; budget reservation; platform capacity) with accept, queue with position, or typed rejection | FR-MEX-006 | 9C-1 |
| 9C-F04 | Concurrency-safe admission: reservation and queue entry in one transaction or a reconciled saga with pending state and expiry; idempotency key per submission; bounded retries | FR-MEX-006 | 9C-1 |
| 9C-F05 | Reservation lifecycle: create, expire, release, renew per retry, settle against metered usage, failed provisioning as platform cost, reconciler for orphans in both directions | FR-MEX-023 | 9C-1 |
| 9C-F06 | Weighted fair scheduling across tenants; first in, first out within tenant and class; interactive, standard and background classes; no pre-emption of running work | FR-MEX-007 | 9C-1 |
| 9C-F07 | Hard ceilings per plan and platform on concurrent workers, worker lifetime and reserved budget; raising a ceiling is an approved audited action | FR-MEX-008 | 9C-1, 9C-5 |
| 9C-F08 | Load shedding in the fixed documented order; running work never terminated to admit new work | FR-MEX-010 | 9C-1 |
| 9C-F09 | Execution authority: durable run identity, unique attempt identity, at most one valid authority per run, stale tokens rejected, idempotent control-plane operations, explicit reconciliation of uncertain outcomes | FR-MEX-024 | 9C-1 |
| 9C-F10 | Placement invariant and architecture-aware placement from the capability report; unverified tenancy or architecture treated as unsupported; no silent substitution | FR-MEX-003, FR-MEX-028 | 9C-1 |
| 9C-F11 | Operator-assigned entitlements, quotas and spending limits enforced on the server; trial entitlements only with every required limit and an expiry | FR-MEX-029, FR-COM-014 | 9C-1 |
| 9C-F12 | Emergency stop of new managed admission, global and per tenant, registered as a class A control in the 3C framework; running work and evidence delivery continue | FR-ADM-028 | 9C-1 |
| 9C-F13 | Managed-execution metrics exported with bounded cardinality; admission reads the same series | FR-OBS-004 | 9C-1 |
| 9C-F14 | Fleet simulator with virtual clock and fault injection for every invariant above | NFR-MEX-002, NFR-MEX-003 | 9C-1 |
| 9C-F15 | Real managed backend implementing `BackendAdapter`; one ephemeral provider-isolated VM per active run with a hardened container; never reassigned or reused | FR-MEX-001, FR-MEX-004 | 9C-2 |
| 9C-F16 | Worker enrollment from independently verified provisioning metadata and the approved image catalogue; short-lived single-use credential bound to the instance; revocation; quarantine of a worker that fails verification | FR-MEX-011 | 9C-2 |
| 9C-F17 | Sandbox restrictions: no metadata service, no other worker, no supervisor, collector or evidence transport, no ambient credential; deny-by-default egress | FR-MEX-012 | 9C-2 |
| 9C-F18 | Worker images from pinned inputs, signed, catalogued by architecture and digest | FR-MEX-013 | 9C-2 |
| 9C-F19 | Teardown: destroy host-local keys and volumes, terminate, record provider-confirmed destruction; reaper for orphans; checkpoints under retention are never destroyed by teardown | FR-MEX-014 | 9C-2 |
| 9C-F20 | Host-loss recovery: reconcile, resume from last verified checkpoint as a new attempt with lineage; no blind replay of a consequential operation | FR-MEX-015 | 9C-2 |
| 9C-F21 | Workspace quarantine: network cut, compute frozen or snapshotted, state preserved, release only by an authorized role with a reason | FR-MEX-022 | 9C-2 |
| 9C-F22 | Isolation validation of the provider-VM architecture on the real fleet | FR-MEX-020, NFR-MEX-007 | 9C-2 |
| 9C-F23 | Persistent workspaces: encrypted checkpoint storage outside workers, repository revision identity, restore verification, resource-specific retention, secure deletion, legal hold, storage metering | FR-MEX-025 | 9C-3 |
| 9C-F24 | Secure previews: authenticated, expiring, run-scoped forwarding on isolated origins; no public port; revocation; request validation; resource limits | FR-MEX-026 | 9C-3 |
| 9C-F25 | Sensor on each worker outside the workload container; per-run report of six independent coverage values; loss reported even when hooks stay attached | FR-MEX-016 | 9C-4 |
| 9C-F26 | Evidence acknowledged by ingestion before worker release, up to a bound; shortfall recorded as a gap with counts | FR-MEX-018 | 9C-4 |
| 9C-F27 | Untrusted worker: later records quarantined, earlier accepted evidence preserved, provenance-uncertainty note, nothing discarded silently | FR-MEX-030 | 9C-4 |
| 9C-F28 | Usage metering per run by profile and billable worker lifetime, distinct from run duration, reconciled with provider records | FR-MEX-019 | 9C-5 |
| 9C-F29 | Provider cost ledger; classification of every line; reconciliation with the provider's bill; cost visible to the Finance Administrator role | FR-COM-012, NFR-MEX-004 | 9C-5 |
| 9C-F30 | Autoscaling out within ceilings, in only by drain; warm capacity stays zero unless approved (Should) | FR-MEX-009 | 9C-5 |
| 9C-F31 | Abuse prevention and response: combined signals, reversible containment, authorized review, tenant notification, audit; no single-heuristic classification | FR-MEX-027 | 9C-5 |
| 9C-F32 | Fleet operator ports: backends, pools, capability and coverage, cordon, drain, ceilings | FR-ADM-021 | 9C-5 |
| 9C-F33 | Dedicated worker pool for an Enterprise organization (Should) | FR-MEX-021 | 9C-5 |
| 9C-F34 | Managed execution reported as not available on every surface until the 9C gate is Verified | FR-MEX-031 | all |
| 9C-N01 | No admitted run lost and never two valid execution authorities, under injected faults: stale credentials, lease expiry, partition, duplicate delivery, scheduler crash at every step, orphaned infrastructure | NFR-MEX-002 | 9C-1, 9C-2 |
| 9C-N02 | Fairness: each tenant with queued work receives at least its weighted share of placements per window under contention; the interactive wait bound is set after measurement (OD-27) | NFR-MEX-003 | 9C-1 |
| 9C-N03 | Maximum spending overshoot derived from the ceilings, documented, and checked by test | NFR-MEX-006 | 9C-1 |
| 9C-N04 | Time from placement to ready sandbox measured with method and distribution before any objective is stated | NFR-MEX-001 | 9C-2 |
| 9C-N05 | Per-sandbox resource limits hold under a process bomb, a memory hog and a disk filler on a real worker | NFR-RUN-002 | 9C-2 |
| 9C-N06 | Capacity model with measured host reservations, gross against workload capacity and occupancy, re-measured | NFR-MEX-005 | 9C-5 |

FR-MEX-017 (`guest_observed`) applies only if a guest collector is adopted after 9C-E.

## 9. Contracts, domain model, serialization and versioning

- **Capability report** (4A, 4D): `isolation_level`, `tenancy`, `architecture`, each with a verification status; profile support; coverage capabilities.
- **Catalogue**: profile revision (allocation, limits, network class, allowed isolation and architectures, minimum coverage); host type revision (gross capacity, reservations); mapping.
- **Admission**: submission (idempotency key, run identity, profile, priority class); decision (accept, queue with position, reject with code); reservation (amount, expiry, state `pending → held → settled | released | expired`).
- **Queue entry and lease**: run identity, attempt identity, fencing token, lease expiry.
- **Worker**: provider instance identity, image digest and architecture from the catalogue, enrollment state (`pending`, `enrolled`, `quarantined`, `revoked`, `terminated`), teardown confirmation.
- **Coverage report**: the six dimensions and their values exactly as in [ADR-0021](../docs/adr/ADR-0021-sensor-placement-and-coverage-reporting.md); a schema test fails if a consumer collapses them.
- **Checkpoint**: content hash, repository revision, encryption key reference, retention class, legal-hold flag.
- **Preview grant**: run, principal, origin, expiry, revoked.
- **Ledger line**: source, amount, period, classification (`attributed`, `overhead` with category, `unattributed`), run reference where attributed.
- **Errors (typed):** not entitled; quota exceeded (which quota); budget insufficient; capacity unavailable (retryable); admission stopped; architecture unsupported; coverage requirement unmet; managed execution not available.
- Schemas are versioned in `packages/contracts`; protobuf for the supervisor boundary if 4D chose gRPC there.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation |
|---|---|---|
| Spoofing | Forged or replayed worker enrollment (TH-21) | Provider-verified provisioning metadata; catalogued image; single-use bound credential |
| Tampering | Stale worker writes after lease expiry (TH-23) | Fencing tokens checked on every state write |
| Tampering | Tampered image (TH-25) | Pinned inputs, signature, catalogue |
| Repudiation | Disputed usage or cost | Metered lifetime from provider records; ledger; reconciliation |
| Information disclosure | Cross-tenant access, residual data, credential theft (TH-20, TH-22, TH-28) | VM per run, destroyed; no metadata service; run-scoped credentials; no worker-to-worker traffic |
| Information disclosure | Preview exposure (TH-29) | Authenticated run-scoped forwarding; isolated origins; revocation |
| Denial of service | Starvation, cost exhaustion, abuse (TH-23, TH-24, TH-30) | Fair queueing, quotas, reservations, ceilings, emergency stop, abuse controls |
| Elevation of privilege | Workload reaches supervisor or collector (TH-26) | Container hardening; collector outside the container; residual risk R-19 stated |

Provider resource tags carry opaque identifiers only. Checkpoints may contain customer source code: they are tenant content, encrypted per workspace, and never reachable by a platform role without delegated access or break-glass.

## 11. Evidence, audit and forensic impacts

- Placement, enrollment, lease, teardown and quarantine decisions are control-plane records linked to run and attempt identities; they are supporting records, not independent observations.
- Sensor records from a worker are evidence with source trust `host_observed`. `attested` is not used.
- Evidence acknowledgment gates worker release; an unacknowledged remainder is a recorded gap.
- DC-SEN-023 stays open unless Phase 1D closed it with evidence; builds are expected to show `loss_reported`.
- Phase 1C privacy limits apply unchanged on workers.
- Live results on the fleet are labelled with account class, region, instance type, architecture, kernel, image digest, commit and date. A lab or simulator result is never presented as a fleet result.

## 12. Ordered implementation steps

**9C-1 (no cloud).** Catalogue and validation; admission and reservations; queue and leases; scheduler and shedding; entitlements; emergency stop; metrics; simulator; fault-injection suite; overshoot derivation. Gate for the slice: all 9C-1 tests pass in CI; nothing provisioned.

**9C-2 (approved account).** Record the approval. Worker image through 9A. Provisioner and Terraform; plan review and hash. Supervisor. Enrollment. Network policy. Teardown and reaper. Host-loss recovery. Quarantine. Isolation validation. Start-up measurement. Teardown of everything and cost check.

**9C-3.** Checkpoint storage and keys; restore verification; retention, deletion and legal hold; storage metering; preview forwarding on isolated origins; cross-tenant tests.

**9C-4.** Collector build for the worker image; placement outside the container; coverage report; acknowledgment before release; untrusted-worker handling; live burst and loss tests.

**9C-5.** Metering; ledger and reconciliation; autoscaling within ceilings; abuse controls; fleet operator ports; dashboards on 10A; capacity model with measured inputs.

**9C-E (optional, separately approved, any time after 9C-2).** One evaluation per approval: question, environment, method, measurements, recommendation. No result changes the default architecture without a new ADR and an owner decision.

Stop and ask Daniel before: any apply; any cost above the approved limit; any change to the tenancy policy, warm capacity or overcommit; any result that would be reported as isolation evidence without a real fleet.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Every control-plane operation is idempotent; provider calls carry client tokens where the provider supports them, and are reconciled otherwise.
- Provisioning failure: bounded retry with backoff, then typed capacity error; the cost is recorded as overhead.
- Scheduler or supervisor crash at any step: recovery from durable state; the fault-injection suite enumerates the steps.
- Orphaned infrastructure: the reaper finds instances and volumes without a live lease and destroys them; an instance that cannot be attributed raises an alert.
- Provider API throttling: backoff; admission degrades to queueing, never to unbounded retries.
- Billing export delay: reconciliation tolerates the documented delay; no admission decision waits for it.
- No exactly-once promise for external operations performed by customer code.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit and property | Catalogue validation; admission order; reservation state machine; lease and fencing; fairness share; shedding order | Local and CI |
| Concurrency | Parallel submissions against one quota and one budget; reservation and queue atomicity; reconciler | Local Docker Compose and CI |
| Simulator | Seeded scenarios with virtual clock: bursts, mixed classes, ceilings, host loss, scheduler crash at each step, duplicate delivery, partition, stale credentials | Simulator (label; never an isolation result) |
| Contract | `BackendAdapter` suite against `managedfake` and the real backend | Local; real fleet |
| Enrollment | Forged instance, wrong image, replayed credential, revoked worker | Real fleet (approved account) |
| Isolation validation | Metadata service, worker-to-worker, supervisor and collector reachability from the sandbox; residual data after teardown; credential scope; cross-tenant placement attempts | Real fleet |
| Resource limits | Process bomb, memory hog, disk filler | Real fleet; lab for the container part |
| Workspaces | Checkpoint, destroy VM, restore on a new VM, verify hashes and revision; retention, deletion, legal hold | Real fleet; local store |
| Previews | Other tenant, expired grant, revoked grant, public port scan, origin isolation | Real fleet |
| Coverage and evidence | Burst workload reports loss with hooks attached; delayed acknowledgment at teardown; untrusted-worker scenario | Real fleet with live sensor (label kernel, architecture, image digest) |
| Cost | Ledger against the provider export for the test window; classification totals; injected difference detected | Real fleet |
| Abuse | Combined-signal containment and review; a legitimate high-CPU build not classified by one signal | Simulator and real fleet |

## 15. Reproducible commands (placeholders until scripts exist)

```bash
# 9C-1: local only
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
go test ./services/sandbox-manager/... -race
go run ./services/sandbox-manager/cmd/fleet-sim --scenario scenarios/contention.yaml --seed 1
pnpm --filter @agentforge/api-gateway test:admission

# 9C-2 onward: only after the recorded approval
terraform -chdir=infrastructure/terraform/managed-fleet plan -out=fleet.plan
sha256sum infrastructure/terraform/managed-fleet/fleet.plan      # record; Daniel reviews the plan
# terraform apply fleet.plan                                     # only with approval for this plan hash
scripts/managed-fleet/validate-isolation.sh --run-id <synthetic>
scripts/managed-fleet/teardown-verify.sh
```

Paths are placeholders; use the layout the repository actually has.

## 16. CI, documentation and traceability updates

- CI: admission, reservation, scheduler and simulator suites on every pull request. No job creates cloud resources.
- Docs: `docs/architecture/managed-execution.md` (statuses only with evidence), ADR-0019 to ADR-0022 statuses and follow-ups, `docs/security/threat-model.md` (9C slice section), `docs/operations/` runbooks (fleet operations, teardown, incident containment), the internal capacity and cost model with measured inputs (kept out of public records unless Daniel approves), `docs/commerce/entitlements-and-billing.md`, `docs/traceability/matrix.md`, `docs/planning/implementation-status.md`, `docs/planning/deferred-capabilities.md`, `CHANGELOG.md`.

## 17. Acceptance criteria and definition of done

- [ ] 9C-1: every invariant passes in CI and the simulator, including the fault-injection list; the overshoot bound is derived and tested; entitlements and emergency stop work.
- [ ] 9C-2: a synthetic run executes end to end on an ephemeral worker VM in the approved account; enrollment negatives pass; the isolation validation passes on the real fleet; teardown is provider-confirmed; start-up time is measured and recorded.
- [ ] 9C-3: a workspace survives the destruction of its VM and restores with verified hashes and revision; previews pass the cross-tenant, expiry, revocation and public-port tests.
- [ ] 9C-4: each run reports six independent coverage values; a burst shows `loss_reported` with hooks attached; evidence acknowledgment gates release; the untrusted-worker scenario preserves accepted evidence.
- [ ] 9C-5: usage is metered; the ledger reconciles with the provider export within the recorded tolerance; every cost line is classified; abuse containment and review work; operator ports exist.
- [ ] Every cloud session ended with verified teardown and a cost check within the approved limit.
- [ ] No simulator result is reported as an isolation result. No requirement is marked Verified without fleet evidence where the requirement needs it.
- [ ] Managed execution is still reported as not available until Daniel accepts the gate.
- [ ] R-15, R-16, R-17 and R-19 are presented to Daniel for acknowledgment; measured values are proposed for OD-23, OD-24 and OD-27.

## 18. Review, rollback and known limitations

- Review focus: the admission transaction; fencing on every write path; the enrollment verification; the security group and metadata-service configuration; teardown.
- Rollback: the managed backend can be unregistered without affecting local and self-hosted backends; admission can be stopped at once.
- Known limitations to state: the tenant boundary is the provider's hypervisor (R-15); spending is bounded by a stated overshoot (R-16); collection can lose records under bursts (R-17); root on a worker compromises that worker's reports (R-19); x86-64 is not validated; start-up includes a VM boot; no optimization of density has been evaluated.

## 19. Owner decisions to surface

OD-09 and OD-22 (account, region, scope, duration, spending limit, teardown, per slice), OD-23 (profiles and hosts), OD-24 (reuse, warm capacity, overcommit), OD-25 (optional evaluations), OD-26 (trial limits), OD-27 (thresholds), OD-28 (retention), OD-29 (abuse policy), OD-30 (attestation), OD-34 (x86-64). Acceptance of ADR-0019 to ADR-0022.

## 20. Git delivery

One branch and pull request per slice: `feat/managed-fleet-admission-scheduling` (9C-1), `feat/managed-fleet-workers` (9C-2), `feat/managed-fleet-workspaces-previews` (9C-3), `feat/managed-fleet-sensor-coverage` (9C-4), `feat/managed-fleet-cost-abuse-operations` (9C-5). Use the PR template with requirement IDs and results labelled by environment (simulator, local, lab, real fleet with account class and region). Delivery policy as in every prompt: inspect the actual diff, target, head SHA, reviews, conflicts and CI for that revision; prefer squash; verify the merge and record the SHA; no force-push, protection bypass or weakened checks; never report a pending PR as merged. Stop at each slice boundary.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<YYYY-MM-DD>-phase-9c-<slice>.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record files changed, requirement IDs, commands with exit codes by environment, the approval record used, plan hashes, resources created and their confirmed destruction, measured cost for the session, measurements with method, blocked items, owner decisions, PR URL and merge SHA.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/09-forgedeploy-cloud-infrastructure.md, docs/architecture/managed-execution.md and prompts/09c-managed-cloud-execution-fleet.md completely. Execute only the 9C slice Daniel names. For 9C-1 use local services and the simulator only. For any slice that needs cloud resources, first confirm that Daniel's approval of account, region, scope, duration, spending limit and teardown is recorded in docs/planning/decisions.md; if it is not, prepare everything that needs no resources, report the slice as Blocked and stop. Never treat a simulator result as an isolation result, never provision an optional evaluation without its own approval, validate and document actual results, tear down and verify, merge eligible in-scope PRs under the delivery policy and stop at the slice boundary.
