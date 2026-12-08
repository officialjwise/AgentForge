# ADR-0020: Compute profiles, admission and execution authority

| Field | Value |
|---|---|
| Status | Proposed (direction approved by the owner on 2026-12-08, DEC-PAM-14, DEC-PAM-22, DEC-PAM-25, DEC-PAM-26; acceptance of this record is the owner's; every numeric value is open, OD-23, OD-24, OD-26, OD-27) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 9C (slice 9C-1 for admission, reservations, scheduling and the simulator; 9C-2 and 9C-5 for measured values) |
| Related | CLAUDE.md sections 5, 6 and 9; [ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md); [ADR-0022](ADR-0022-provider-cost-attribution.md); [ADR-0010](ADR-0010-commerce-entitlements-and-billing-boundary.md); SRS FR-MEX-002, FR-MEX-005 to FR-MEX-010, FR-MEX-015, FR-MEX-023, FR-MEX-024, FR-MEX-029, NFR-MEX-002, NFR-MEX-003, NFR-MEX-006, FR-COM-014, FR-ADM-028; [managed execution architecture](../architecture/managed-execution.md) sections 6 and 8 to 10; threat model TH-23, TH-24, R-16; [decisions.md](../planning/decisions.md) |

## Context

A managed fleet spends the company's money on behalf of customers. Three problems must be solved before the first worker starts:

- **What a customer receives.** A profile that advertises 2 vCPU and 4 GiB cannot be served by a host of exactly that size: the host's operating system, the supervisor, the collector and its spool, the container runtime and the network proxy all take capacity first.
- **Who may start work, and when it must stop.** Two concurrent submissions must not both pass a quota check that only one can satisfy. A provider's bill arrives hours later, so it cannot be the control that stops spending.
- **What happens when things fail.** Workers disappear, schedulers crash and messages are delivered twice. A promise of exactly-once execution of arbitrary external operations cannot be kept by any distributed system and must not be made.

## Decision

1. **Five provisional profile classes.** Small, Standard, Performance, Advanced and Enterprise are approved as classes. Their resource guarantees, plan entitlements and host specifications are not final (OD-23).
2. **A profile states the workload's allocation; the host must exceed it.** A profile defines workload CPU, memory, workspace disk, time limit, process limit, output limit, network class, allowed isolation levels and architectures, and minimum coverage. The catalogue records, per host type, the reservations for the host operating system, supervisor, ForgeSensor and the evidence spool, container runtime, network proxy and monitoring, temporary disk and headroom. A mapping whose allocation plus reservations exceeds the host's capacity is rejected. Reservation values are measured in Phase 9C, not assumed.
3. **No overcommit by default.** The initial warm pool is zero. CPU is not overcommitted until measured and approved. Memory is never overcommitted (OD-24).
4. **Admission is deterministic and precedes any spending.** Order: tenant state and entitlement; per-user, per-project and per-tenant concurrency and rate quotas; budget reservation; platform capacity. The result is accept, queue with a position, or reject with a typed error. A model does not take part in the decision.
5. **Admission is concurrency-safe.** The reservation and the durable queue entry are created in one local transaction where both are in the same database; otherwise by a saga with an explicit pending state, an expiry and a reconciler. Quota counters change under a lock. A submission carries an idempotency key.
6. **Reservations have a full lifecycle.** Created at admission for the run's maximum cost under its limits; released on rejection, cancellation before start and expiry; renewed for each retry, with retries bounded; settled against metered usage at the end. Failed provisioning is platform cost and is not charged to the customer. A reconciler reports a reservation without a run and a run without a reservation.
7. **Ceilings are enforced on what the platform controls.** Hard limits per plan and for the whole platform apply to the number of concurrent workers, the maximum lifetime of a worker and the sum of reserved budget. Provider budget alerts supplement them. No absolute real-time guarantee of provider spending is claimed; the maximum overshoot the ceilings allow is derived and documented (NFR-MEX-006). Raising a ceiling is an approved, audited action.
8. **Emergency stop of admission.** An authorized role can stop new managed admission at once, globally or per tenant (class A). Running work and evidence delivery continue. Nothing is destroyed arbitrarily.
9. **Scheduling.** Weighted fair queueing across tenants; first in, first out within a tenant and priority class; three classes (interactive, standard, background). Running work is not pre-empted. Load is shed in a fixed order that delays and then refuses new background work before anything else, and never terminates running work to admit new work.
10. **Execution authority, not exactly-once.** Each run has a durable logical identity and each attempt a unique identity. At most one attempt holds execution authority for a run, through a lease with a fencing token; a worker with a stale token has its writes rejected. Control-plane operations are idempotent. An operation whose external outcome is uncertain is reconciled explicitly, not retried blindly.
11. **Recovery.** After host loss a run becomes `needs_attention`, is reconciled and resumes from its last verified checkpoint as a new attempt with preserved lineage.
12. **Entitlements exist before commerce.** Operator-assigned entitlements, quotas and spending limits for managed execution are enforced on the server from Phase 9C. Phase 14C later feeds the same enforcement points from subscription state. The private pilot therefore has enforceable limits without checkout.
13. **Trial compute is a limited entitlement.** Hard compute and token limits, concurrency limits, expiry, rate limiting and account abuse controls. No unlimited or unrestricted recurring free managed compute. At a limit, admission rejects or queues.
14. **A simulator checks the rules, not the isolation.** A fleet simulator verifies admission, fairness, shedding, lease and recovery invariants without cloud resources. It cannot verify tenant isolation ([ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md)).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Profile equals host size | The workload would receive less than advertised, or the collector and supervisor would be starved; either breaks a promise |
| Check quotas at admission without a reservation | Two concurrent submissions both pass; spending limits become advisory |
| Rely on provider budget alerts and billing data to stop spending | Billing data is delayed by hours; the overshoot is unbounded |
| Claim exactly-once execution | Not achievable for arbitrary external side effects; the constitution forbids the claim for delivery (section 3) and the same reasoning applies here |
| First in, first out across all tenants | One tenant's burst starves every other tenant |
| Pre-empt running background work for interactive work | Wastes paid compute and complicates evidence continuity; revisit only with measurements |
| Queue on NATS JetStream | Admission needs one transaction with the reservation, and administrators need to inspect and reorder; PostgreSQL gives both. JetStream stays the event transport |
| Warm pool from the start | Idle cost with no demand data; start-up latency is measured first |
| Wait for Phase 14C to enforce limits | The pilot would run managed compute with no enforceable limit |

## Consequences

### Positive

- A customer's advertised allocation is what the workload receives, by construction of the catalogue.
- Spending is bounded by controls the platform owns, with a stated overshoot instead of an unstated one.
- Duplicate delivery, a crashed scheduler or a returning stale worker cannot produce two valid execution authorities.
- The pilot does not wait for commerce.

### Negative and risks

- Reservations for a run's maximum cost reduce how much concurrent work a budget admits; customers with tight budgets will see queueing or rejection that a looser model would have allowed.
- Reconciliation is permanent operational work: reservations, leases, orphaned infrastructure and the provider bill each need a reconciler and an alert.
- Weighted fairness needs weights, and the wait bound needs measurement; both are open (OD-27). Until then fairness is verified as a share per window, not as a latency promise.
- An idempotent control plane does not make customer code idempotent. A resumed attempt may repeat a side effect that the customer's own program performed; the run record states that an attempt was resumed.
- Zero warm capacity means the first run after idle pays a full VM start.

## Follow-ups

- Phase 4C: per-user and per-project quotas beside the tenant quota.
- Phase 9C-1: catalogue, admission, reservation, queue, scheduler, simulator, pre-commercial entitlements.
- Phase 9C-2 and 9C-5: measure reservations, start-up latency and overshoot; propose values for OD-23, OD-24 and OD-27.
- Phase 14C: connect subscription state to the existing enforcement points.

## Owner decisions pending

- OD-23: profile guarantees, host specifications, reservation and headroom values, plan entitlements.
- OD-24: same-tenant reuse, warm capacity, CPU overcommit.
- OD-26: trial limits and the final Free plan.
- OD-27: thresholds set after measurement.
- Acceptance of this ADR.

## References

- CLAUDE.md section 3 ("do not claim exactly-once distributed delivery"), section 5 (budgets, idempotency keys, reconciliation of unknown outcomes) and section 6.
- AWS EC2 On-Demand billing (per second, 60-second minimum): https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-on-demand-instances.html
- [docs/architecture/managed-execution.md](../architecture/managed-execution.md).
