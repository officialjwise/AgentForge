# ADR-0019: Managed execution isolation and tenancy

| Field | Value |
|---|---|
| Status | Accepted (2026-12-08, DEC-PAM-38) within the scope stated under "Acceptance scope". No environment, account, region or spending is approved (OD-09, OD-22); same-tenant reuse, warm capacity, overcommit and density optimization are not approved for implementation (OD-24, DEC-PAM-40). Nothing in this record is implemented |
| Approval basis | The owner's final approval of the planning amendment, 2026-12-08, recorded as DEC-PAM-38 in [decisions.md](../planning/decisions.md), after a review that mapped every numbered decision to DEC-PAM-01 to DEC-PAM-24 (REC-PAM-09) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 9C (slice 9C-2 validates the initial architecture; the optional evaluations of 9C-E never block the 9C gate) |
| Related | CLAUDE.md sections 4, 6 and 9; [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md); [ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md); [ADR-0021](ADR-0021-sensor-placement-and-coverage-reporting.md); SRS FR-RUN-009, NFR-RUN-002, FR-MEX-001, FR-MEX-003, FR-MEX-004, FR-MEX-011 to FR-MEX-014, FR-MEX-020 to FR-MEX-022, FR-MEX-028, FR-MEX-031, NFR-MEX-007, FR-ENT-005, CON-020, CON-021; [managed execution architecture](../architecture/managed-execution.md); threat model TH-20 to TH-22, TH-25, TH-28, R-15, R-19; [decisions.md](../planning/decisions.md) |

## Context

The constitution requires a managed cloud sandbox with short-lived identity (section 6) and says that container boundaries alone are not sufficient for hostile code. Phase 4D defines the managed backend contract and a test double; no phase built the real fleet.

On a managed fleet, AgentForge runs code from customers who do not trust each other, and code written by agents. Two constraints narrow the options:

- No environment AgentForge has today offers KVM. The local lab has no nested virtualization, so microVM, Kata and gVisor configurations cannot be validated yet (CLAUDE.md section 4).
- ForgeSensor observes the kernel it is loaded into. A collector on a host sees a guest VM as a single process. The topology exercised in Phases 1B and 1C is a VM kernel observed from outside the workload.

## Decision

1. **The initial isolation boundary is the cloud provider's hypervisor.** Each managed run executes in a hardened container inside a provider-isolated worker VM. The container is defence in depth and resource control; the VM is the tenant boundary.
2. **One ephemeral VM per active run.** A worker VM serves one run and is destroyed. It is never reassigned to another tenant.
3. **No same-tenant sharing or reuse yet.** Two runs of one tenant do not share a VM, and a VM is not reused for a later run of the same tenant, until the workspace, privilege, residual-data and resource isolation controls for those cases have been evaluated and the owner approves (OD-24).
4. **Placement invariant.** Runs of different tenants never execute under the same kernel at the same time unless a boundary reported and verified as `vm` or `microvm` separates them. Shared-kernel containers are not sufficient isolation between mutually untrusted tenants (CON-020).
5. **Tenancy is reported.** The backend capability report carries `tenancy` (`shared_host`, `single_tenant_host`, `dedicated_pool`) and the worker architecture, each with a verification status, beside the existing isolation level (FR-RUN-009). "Single-tenant" describes AgentForge's placement of ordinary provider VMs; it does not mean provider dedicated hosts or physically dedicated servers.
6. **Dedicated pools.** An Enterprise organization may be given a pool of workers reserved for it (FR-MEX-021).
7. **Mandatory validation is separate from optional evaluation.** The provider-VM architecture is validated on a real fleet as part of the Phase 9C gate: cross-tenant reachability, metadata-service access, residual data after teardown, credential scope, enrollment forgery (NFR-MEX-007). gVisor, Firecracker or another microVM monitor, nested virtualization, bare-metal instances and microVM density are optional evaluations (slice 9C-E). They do not block the initial fleet, and each needs its own owner approval covering account, region, scope, duration, spending limit and teardown (CON-021).
8. **ARM64 first, x86-64 preserved.** The first managed worker architecture is ARM64. x86-64 compatibility remains a product requirement: images are catalogued by architecture, placement matches the workload's requirement and an architecture is never substituted silently. x86-64 telemetry coverage is not advertised before validation on a real x86-64 environment (OD-05, OD-34).
9. **Third-party sandbox providers are not on the default path.** The `BackendAdapter` seam stays. Adopting such a provider later needs a subprocessor, privacy, security, evidence-visibility, cost and contractual review and an owner decision.
10. **GPU compute is a non-goal for now.** Model inference uses external provider APIs.
11. **Availability is reported honestly.** Managed execution is reported as not available on every surface until the Phase 9C gate is Verified. FR-ENT-005 remains a required capability and is not weakened to fit the schedule; the private pilot may proceed on local and self-hosted execution.
12. **Nothing is provisioned by this decision.**

## Acceptance scope

Accepted by the owner on 2026-12-08 (DEC-PAM-38). Each numbered decision is within a decision the owner had already made:

| Decision | Owner decision |
|---|---|
| 1, 2, 3, 4, 5, 6 | DEC-PAM-12 (provider-isolated worker VMs with hardened workload containers; one ephemeral VM per active run; no reassignment across tenants; no same-tenant sharing or reuse until evaluated and approved; dedicated pools may be supported for Enterprise; single-tenant placement does not mean provider dedicated hosts; shared-kernel containers are not sufficient) |
| 7, 12 | DEC-PAM-13 (nothing provisioned; mandatory provider-VM validation separate from optional evaluations; each paid evaluation separately approved) |
| 8 | DEC-PAM-16 (ARM64 first, x86-64 preserved, no silent substitution) |
| 9, 10 | DEC-PAM-19 and DEC-PAM-20 (third-party sandbox providers off the default path; GPU a non-goal) |
| 11 | DEC-PAM-11 (managed execution reported as unavailable until the 9C gate is verified; FR-ENT-005 preserved) |

Acceptance selects no cloud account, region, instance type, container runtime or worker image, fixes no production configuration and commits no spending. Real customer managed execution does not become available before the evidence, isolation, authorization, spending-limit and operational gates of Phase 9C are satisfied, and the 9C-1 simulator is not live isolation or fleet verification (DEC-PAM-40).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Shared hosts with hardened containers per tenant | One kernel between mutually untrusted tenants; the constitution rules it out |
| gVisor on shared hosts | ARM64 behaviour and sensor visibility are unverified; application system calls are served by a user-space kernel, so a host collector does not see them. Kept as an optional evaluation |
| Firecracker or another microVM monitor from the start | Needs KVM, which means bare-metal instances or nested virtualization (announced by the provider for Intel instance families only); needs a guest collector and a guest kernel build; cannot be validated in any current environment. Kept as the candidate density tier |
| Kata Containers on Kubernetes | Requires Kubernetes and KVM; the constitution defers Kubernetes until isolation and coverage are tested |
| A third-party sandbox service | A subprocessor that runs customer code where ForgeSensor cannot observe; removes the product's differentiator on the managed path |
| One VM per tenant, reused across that tenant's runs | Cheaper and faster, but residual data, credentials and processes of one run reach the next; needs controls that are not designed yet. Deferred, not rejected (OD-24) |
| Provider dedicated hosts | A cost and procurement commitment that the tenancy requirement does not need |

## Consequences

### Positive

- The tenant boundary is one that exists today and needs no infrastructure AgentForge cannot yet obtain or validate.
- Teardown is the strongest residual-data control available: the VM and its volumes are destroyed.
- The collector placement is the one already exercised: a VM kernel, observed outside the workload's container.
- The decision can be revisited by adding a tier, without changing the contract: tenancy and isolation are reported attributes.

### Negative and risks

- Start-up latency is a VM boot, not a container start. The warm pool is zero until measured ([ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md)), so a run may wait. The latency is measured in 9C before any promise is made (NFR-MEX-001).
- Cost granularity is a whole VM per run, with host overhead paid per run. This is the price of the conservative policy and is the main input to the density evaluation.
- The boundary is the provider's hypervisor. AgentForge cannot verify it and relies on the provider's assurance (R-15).
- A workload that gains root on its worker VM can interfere with the supervisor and the collector on that VM (R-19). The reach is one run and one VM; it is not zero.
- ARM64-first means some customer repositories will not build on the first fleet. They are refused with an explicit reason, not run on a substituted architecture.

## Follow-ups

- Phase 4A and 4D: add `tenancy` and architecture to the capability report and the managed test double.
- Phase 9C-2: provisioner, supervisor, enrollment, network policy, teardown, and the isolation validation.
- Phase 9C-E: optional evaluations, each with its own approval.
- Revisit same-tenant reuse and the density tier after 9C measurements.

## Owner decisions pending

- OD-09, OD-22: account, region, scope, duration, spending limit and teardown for the fleet and each evaluation.
- OD-24: same-tenant sharing and reuse.
- OD-25: which optional evaluations to run; any third-party provider.
- OD-34, OD-05: x86-64 workers and their validation environment.
- None for acceptance: accepted on 2026-12-08 (DEC-PAM-38).

## References

- CLAUDE.md section 6 ("Container boundaries alone are not sufficient for hostile code") and section 4 (nested virtualization).
- AWS, nested virtualization on EC2 virtual instances (announcement of 2026-02-16): https://aws.amazon.com/about-aws/whats-new/2026/02/amazon-ec2-nested-virtualization-on-virtual
- Firecracker getting-started guide (host requirements): https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md
- gVisor platform guide: https://gvisor.dev/docs/architecture_guide/platforms/
- [docs/architecture/managed-execution.md](../architecture/managed-execution.md), sections 4, 5, 7 and 11.
