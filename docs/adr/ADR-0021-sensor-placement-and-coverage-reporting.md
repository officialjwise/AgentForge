# ADR-0021: Sensor placement and coverage reporting on managed workers

| Field | Value |
|---|---|
| Status | Proposed (direction approved by the owner on 2026-12-08, DEC-PAM-17, DEC-PAM-27, DEC-PAM-30; acceptance of this record is the owner's; depends on Phase 1D results and on OD-30) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the platform administration and managed execution planning session |
| Finalize in | Phase 9C (slice 9C-4), after Phase 1D (transport) and Phases 2B and 2C (ingestion and verification) |
| Related | CLAUDE.md sections 6 and 8; [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); [ADR-0014](ADR-0014-sensor-privilege-model-and-process-hooks.md); [ADR-0015](ADR-0015-file-and-network-metadata-hooks.md); [ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md); SRS FR-MEX-011, FR-MEX-016 to FR-MEX-018, FR-MEX-030; deferred capability DC-SEN-023; [managed execution architecture](../architecture/managed-execution.md) sections 11 and 13; threat model TH-21, TH-26, TH-27, R-01, R-17, R-19; [decisions.md](../planning/decisions.md) |

## Context

ForgeSensor is the product's independent witness. On a managed fleet the question is where the witness stands and what it may honestly say.

- An eBPF collector observes the kernel it is loaded into. On a host it sees a guest VM as one hypervisor process and nothing inside the guest.
- Phase 4D defines a single coverage state per backend (`available`, `partial`, `unsupported`, `offline`, `not_verified`). One value cannot express that hooks were attached while records were lost, or that records verified while the collector's position is weak.
- The earlier proposal used the label `guest_attested` for a collector inside a guest. No attestation mechanism exists; the word would claim one.
- Phase 1C showed that file-event bursts from builds can exceed the default ring buffer (DC-SEN-023). That limit is open and is investigated in Phase 1D.
- A hash chain shows that records were not altered after they were chained. It does not stop a party that controls the source from never sending a record, or from rewriting an unanchored tail.

## Decision

1. **Placement on the initial fleet.** The collector runs on the worker VM, outside the workload's container, with the privilege model of ADR-0014. The workload cannot reach the collector, the supervisor or the evidence transport. This is the same relationship between collector and workload that Phases 1B and 1C exercised.
2. **Coverage is six independent values.** A run's coverage report carries, separately:

   | Dimension | Values |
   |---|---|
   | Declared capability coverage, per capability | `available`, `missing`, `unsupported`, `not_verified` |
   | Collector operational health | `healthy`, `degraded`, `offline`, `unknown` |
   | Record completeness and loss accounting | `no_loss_reported`, `loss_reported` with counts, `unknown` |
   | Source trust and attestation status | `host_observed`, `guest_observed`, `attested` (reserved), `unverified` |
   | Cryptographic evidence integrity | `verified`, `failed`, `pending` |
   | Attribution confidence | `observed`, `corroborated`, `inferred`, `unknown` |

   No surface collapses them into one grade. The Phase 4D states map into the first two dimensions; `partial` is expressed by the per-capability values.
3. **Full coverage has one meaning.** "Full declared coverage" means every hook in the declared set was attached and verified for the whole run. It does not mean every event was captured, and it is never shown without the completeness value beside it.
4. **Loss is reported whenever it happens.** A collector that lost records reports the loss with counts even when every hook stayed attached. `no_loss_reported` means the collector's loss counters were zero and its sequence was continuous for the run's window; it says nothing about activity outside the declared hooks.
5. **`guest_observed`, not `guest_attested`.** A collector inside a guest is `guest_observed`. The value `attested` is used only after an attestation mechanism has been implemented and validated (OD-30). A guest collector is part of the optional microVM tier and is specified only after that evaluation.
6. **Enrollment decides trust, not self-report.** A collector's and a worker's identity come from enrollment that the control plane verifies independently ([ADR-0019](ADR-0019-managed-execution-isolation-and-tenancy.md), FR-MEX-011). A reported capability or image digest is checked, not believed.
7. **Evidence is acknowledged before the worker is released.** Teardown waits, up to a bound, for the evidence service to acknowledge the run's records. Unacknowledged records at the bound are recorded as a gap with counts; they are not dropped silently (FR-MEX-018).
8. **An untrusted worker does not erase evidence.** When an enrolled worker becomes untrusted, records received after the point of suspicion are quarantined, evidence accepted before it stays preserved and verifiable, and the affected runs carry a provenance-uncertainty note. Potentially relevant evidence is never discarded silently (FR-MEX-030).
9. **Integrity claims are limited to what the mechanism gives.** Hash chaining is described as tamper evidence for chained records. Protection against rewriting or truncation by a privileged party comes from signatures verified at ingestion, protected evidence submission outside the worker, and externally verifiable checkpoints (ADR-0007, OD-07), and is claimed only to the extent those are implemented.
10. **Phase 1C limits carry over unchanged.** Metadata only, allowlisted scope, no payloads, requested paths that are not resolved identities, the listed unobserved operations and DC-SEN-023. The collector's memory and spool on a worker are sized from Phase 1D results, and are a capacity input ([ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md)).
11. **No claim of complete capture or of intent.** No configuration is described as complete capture, and telemetry alone is never presented as proof of what an agent intended.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| One coverage grade per run (the 4D model) | Hides the cases that matter: hooks attached but records lost; records verified but source weak |
| `guest_attested` for any in-guest collector | Claims a mechanism that does not exist |
| Collector only on a shared host, watching many tenants' containers | Requires shared-kernel tenancy, which is ruled out (CON-020) |
| Collector inside the workload container | Inside the workload's privilege domain; the workload can stop or feed it |
| Sample events under load | The constitution forbids sampling required evidence; loss is counted, not chosen silently |
| Release the worker without waiting for acknowledgment | Evidence still in the spool is destroyed with the VM |
| Discard everything from a worker once it is untrusted | Destroys potentially relevant evidence and the record that something went wrong |
| Describe the audit and evidence chains as tamper-proof | False for a privileged party before anchoring |

## Consequences

### Positive

- A reader of a run's coverage can tell what was watched, whether the watcher was healthy, whether it lost records, where it stood and whether the records verified, without one of these hiding another.
- The vocabulary leaves room for real attestation without having claimed it early.
- Managed runs inherit a placement that has been exercised, and its known limits, not an untested one.

### Negative and risks

- Six values are harder to present than one. Surfaces need a designed summary that does not reduce them to a grade (Phase 11B and 11C).
- A workload that reaches root on its worker VM can interfere with the collector from then on (R-19, R-01). Corroboration from sources outside the worker (Git provider, CI attestations, cloud audit, control-plane records) remains necessary.
- Waiting for acknowledgment keeps a paid VM alive after the run ends; the bound trades cost against a recorded gap.
- Builds are the burst case of DC-SEN-023. Until Phase 1D resolves it, `loss_reported` may be common for build-heavy runs, and that will be visible to customers.
- x86-64 coverage is unverified live (OD-05); it is reported as `not_verified`.

## Follow-ups

- Phase 1D: transport, spool, delivery capacity (DC-SEN-023).
- Phase 4D: map the single coverage state to the six dimensions in the contract.
- Phase 9C-4: placement on real workers, coverage report, acknowledgment before release, untrusted-worker handling, with live tests on the fleet.
- Phase 9C-E: guest collector design, only if a microVM tier is evaluated.

## Owner decisions pending

- OD-30: an attestation mechanism.
- OD-07: external anchoring of checkpoints.
- OD-05, OD-34: x86-64 validation.
- Acceptance of this ADR.

## References

- CLAUDE.md section 6 ("gVisor changes host telemetry visibility; test coverage inside/outside and surface gaps, never claim full capture") and section 8 (ForgeSensor; evidence contract).
- gVisor runtime monitoring: https://gvisor.dev/docs/user_guide/runtimemonitor/
- [docs/planning/deferred-capabilities.md](../planning/deferred-capabilities.md), DC-SEN-023.
