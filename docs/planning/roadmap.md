# Planning roadmap: acceptance criteria and blocked items

| Field | Value |
|---|---|
| Last updated | 2026-12-25 (section 2.5: Phase 3C accepted for development only). Earlier: 2026-12-24 (section 2.5: Phase 3C merged). Earlier: 2026-12-19 (priority sequence after Phase 1D, DEC-1D-84, section 1). Earlier: 2026-12-18 (standing product engineering principles, DEC-1D-60, section 5; Phase 1D-P planning decisions, DEC-1D-58, section 2.3a). Earlier: 2026-12-08 (platform administration and managed cloud execution planning amendment: subphases 3C and 11C, separately gated extension 9C, milestone DF-1, DEC-PAM-01 to DEC-PAM-36; earlier the same day: Phase 1C accepted as Verified within the lab scope, DEC-1C-30; Phase 1 gate after 1D, DEC-1C-32; closeout: DC-SEN-023 recorded; Phase 1E scheduled after 1D, DEC-1C-27; temporary public visibility exception, DEC-OPS-06) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Summary view | [ROADMAP.md](../../ROADMAP.md) (phases, gates, subphases, environments) |
| Prompt index | [prompts/PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) |
| Sources | [CLAUDE.md](../../CLAUDE.md) sections 1, 4, 11 and 13; [ADR-0002](../adr/ADR-0002-website-first-sequencing.md) |

This is the detailed planning record that [CLAUDE.md](../../CLAUDE.md) section 0 asks for. The root [ROADMAP.md](../../ROADMAP.md) gives the overview; this file holds the sequencing refinements, concrete acceptance criteria for the next phases and every item that is blocked or waiting on an owner decision. Change it only when sequencing or dependencies change, with an ADR or a [decisions.md](decisions.md) entry as the reference.

## 1. Sequencing

The backbone is linear: 0A, 0B, then Phases 1 to 14 ([ADR-0002](../adr/ADR-0002-website-first-sequencing.md) moved the website ahead of the native foundation). Refinements recorded from the shared planning brief and used by [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md):

| Rule | Reason |
|---|---|
| Phase 2 portable work depends on the 1A fixtures and can overlap with 1B to 1E | The forensic engine is portable and must not wait for the lab |
| 1E (extended file and network telemetry) follows 1D. Neither Phase 2A nor any other phase depends on it; its slice 1E-3 is conditional on architecture acceptance, overhead measurements and a privacy review | Owner decision DEC-1C-27. 1E extends the hook groups of 1C and the collector of 1D; the evidence envelope of 2A keeps the event type registry open, so new sensor event types are additive |
| The Phase 1 exit-gate criteria do not include 1E | CLAUDE.md section 11 is unchanged. The baseline gate review runs after 1D (owner decision DEC-1C-32), with the 1E capabilities and DC-SEN-023's result listed; 1E stays an approved extension with its own acceptance requirements |
| Phase 1D-P (performance engineering and capacity optimization) begins after the Phase 1D merge and the baseline Phase 1 gate review, under its own implementation approval (DEC-1D-27) | Owner decision DEC-1D-27; [Phase 1D-P plan](phase-1d-p-plan.md) |
| Phase 1E and 1D-P (partial dependency, DEC-1D-34): 1E-1 waits for the 1D-P.3 integrated delivery (I2) baseline and Daniel's review of it; 1E-2 needs only its existing gates and authorization; 1E-3 keeps its criteria and uses the 1D-P capacity harness with comparative regression tests. No 1E slice waits for every 1D-P optimization | Keeps existing bottlenecks distinguishable from the overhead of new hooks |
| Phase 2 and 1D-P (partial dependency, DEC-1D-35): 2A does not wait for the 1D-P acceptance; 2B may be implemented under controlled workloads after its prerequisites and authorization. Production ingestion capacity commitments, throughput defaults, resource sizing and integrated performance acceptance need measured capacity evidence. Overlapping implementation workstreams need explicit approval | Contracts and controlled ingestion do not depend on capacity; production commitments do |
| Phase 3 can start after 0B, but its evidence API needs the 2A contracts | Identity is independent; evidence endpoints are not |
| 4D needs 1D | Sensor mapping for remote backends needs the transport and health work |
| Phase 5 needs Phase 3 and 4A; Phase 6 needs 4B and 5A; 6E needs 4B | Policy and workspaces come before agent tools |
| Phase 7 needs Phase 6; Phase 8 needs Phases 2 and 5 | Lifecycle builds on the coding agent; investigation needs evidence and connectors |
| Phase 9 needs Phases 3 and 5 and 2B; Phase 10 needs Phases 3 and 5 | Deployment evidence needs the vault; automations need identity and policy |
| Phase 11 needs Phases 3 and 6 and the 0A tokens; Phase 12 needs Phase 11 | Shared UI before the editor |
| Phase 13 needs all prior phases; Phase 14 needs 3, 9, 11, 12 and 13; 14A can start after 11A | Commercial launch is last |
| FR-EVD-001 (the draft evidence envelope schema and its fixture) is delivered in 2A, not 0B | A fixture's `content_hash` depends on the canonical form that 2A defines (REC-0B-01 in [decisions.md](decisions.md); owner confirmation pending) |
| 3C (platform administration foundation, API only) follows 3B and is inside the Phase 3 gate. 5A uses its Security Administrator role and approval records | Owner decision DEC-PAM-09. Phase 5A named a platform administrator that no earlier phase defined (REC-PAM-02) |
| 11C (Platform Administration Console, `apps/admin`) follows 3C and 11A (M1) and is inside the Phase 11 gate. Each panel needs the phase that implements its operator port; a panel without one states "not yet available". Phase 13 M9 hardens and verifies; it no longer builds the surface | Owner decision DEC-PAM-10 (REC-PAM-01); the placement inside the Phase 11 gate was confirmed by the owner on 2026-12-08 (DEC-PAM-37) |
| 9C (managed cloud execution fleet) is a separately gated extension, outside the Phase 9 gate. 9C-1 (admission, scheduling, entitlements, simulator; no cloud) needs the Phase 4 gate, 6B and 3C. 9C-2 (provider-VM fleet, isolation validation) needs 9C-1, 9A, 9B and a recorded owner approval. 9C-3 needs 9C-2, 6C and 6E. 9C-4 needs 9C-2, 1D, 2B and 2C. 9C-5 needs 9C-2 and 10A | Owner decision DEC-PAM-11. Live managed execution depends on runtime, identity, evidence transport, ingestion and verification (DEC-PAM-34) |
| 10A does not depend on 9C. 9C-1 emits the managed-execution metrics; their dashboards and the cost ledger are built in 9C-5 after 10A | Avoids a cycle between 9C and 10A (DEC-PAM-34, REC-PAM-06) |
| The optional evaluations 9C-E (gVisor, microVM, nested virtualization, bare metal, density) are never a prerequisite of the 9C gate or of any phase; each needs its own owner approval | Owner decision DEC-PAM-13; CON-021 |
| The fleet simulator of 9C-1 verifies scheduling and execution-authority invariants. It cannot verify tenant isolation, which needs the real fleet | DEC-PAM-34; NFR-MEX-007 |
| Fleet validation before 9C-4 and 9C-5 are complete uses authorized synthetic workloads only, under a separately approved budget. Real customer managed execution is not available until the evidence, isolation, authorization, spending-limit and operational gates of 9C are satisfied and the owner approves. Same-tenant reuse, warm capacity, CPU overcommit and density optimization are not approved for implementation | Owner decision DEC-PAM-40; FR-MEX-031; OD-22, OD-24 |
| Phase 11C delivers only panels backed by implemented and authorized service capabilities. A panel whose service belongs to a later phase stays explicitly deferred or unavailable; no fabricated operational data | Owner decision DEC-PAM-41; FR-ADM-001; prompt 11C |
| Pre-commercial entitlements, quotas and spending limits for managed execution are enforced from 9C-1, independent of Phase 14C; 14C later feeds the same enforcement points | The pilot needs enforceable limits without checkout (DEC-PAM-34; FR-MEX-029) |
| The Phase 13 private pilot includes managed execution only if the 9C gate is Verified; otherwise it runs on local and self-hosted execution and FR-ENT-005 stays open | Owner decision DEC-PAM-11. Nothing unverified is represented as complete or commercially available |
| Milestone DF-1 (controlled internal dogfooding) is optional (DEC-1D-03), follows the Phase 6 gate and is not part of it or of any later gate, the pilot or a release; on managed execution only after the 9C gate | Owner decision DEC-PAM-32; placement confirmed by the owner (DEC-PAM-37); credentials and budget stay open (OD-31) |
| 5B and 5C order: the filesystem server (5C step group 1) may run before 5B when strict constitution order is preferred | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) section 11; record the order actually used in [decisions.md](decisions.md) |
| 5D (connector catalogue, Plugins, projects, tasks, reminders and reviewed actions) follows 5A, 5B and 5C and is inside the Phase 5 gate. Phases 7, 9, 10 and 11A consume its capabilities | Owner decision DEC-1D-196 (2026-12-23) |

**Priority sequence after Phase 1D (DEC-1D-84, planning approval only, 2026-12-19).** (1) Complete and merge 1D; (2) the baseline Phase 1 review; (3) 1D-P and its reproducible performance baseline; (4) 2A alongside 1D-P where practical, under its own authorization; (5) 1E under its requirements; (6) 2B and 2C; (7) Phases 3 to 6, prioritized towards a functional AI software engineering product; (8) DF-1 after Phase 6, kept as an important controlled internal validation milestone and still optional and non-blocking (DEC-1D-03). This is an order of priority, not a set of new dependencies: the rules above stay as they are (2B does not wait for 1E), every gate is kept, and each step needs its own authorization. Windows compatibility and future ETW telemetry, Google Cloud validation, realistic workloads and independent workload ground truth stay in scope. Product readiness, forensic reliability, research validity and performance capacity keep separate acceptance criteria. Work runs within the Mac's and the lab's resource limits: parallel slices do not run heavy builds, sweeps or live tests at the same time.

Any overlap between phases beyond these rules needs Daniel's explicit authorization.

## 2. Near-term acceptance criteria

### 2.1 Phase 0A (implemented)

Accepted when all of these are true (status at the end of 0A in the [0A handoff](handoffs/2026-12-06-phase-0a-cloud-session.md) and the [0A evidence](../evidence/phase-0a/README.md)):

1. `apps/website` builds, lints, typechecks and passes unit, navigation, interaction, demo and accessibility tests on the merged commit, in CI and locally.
2. Screenshots at 1440, 1024, 768 and 390 px, dark and light, are committed and match the merged design.
3. No page offers a fake download, account, checkout, form, price, status figure, testimonial, certification or social account; every mock UI carries a visible preview label; simulated telemetry and synthetic cases carry their own badge.
4. No request leaves the site's origin, no cookie is set, private preview is `noindex`.
5. The design docs, evidence record, handoff and traceability rows are current.
6. Daniel has reviewed the site locally, including the live reference comparison, and recorded his decision. **(Done: Daniel reported 0A complete and authorized 0B on 2026-12-07, DEC-0B-01.)** Item 1 still lacks a CI run, because hosted CI cannot start: a GitHub organization billing restriction blocks it (REC-0A-11, REC-0B-12).

### 2.2 Phase 0B (current, in progress)

Status of each item: [implementation-status.md, section 1A](implementation-status.md#1a-delivered-in-phase-0b) and the [Phase 0B evidence record](../evidence/phase-0b/README.md) (the checklist that was in `current.md` during Phase 0B is no longer there). From [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) section 18, in short: a clean Mac checkout builds and tests native C++20 with CMake presets, Ninja and vcpkg (dev, asan, release); a minimal `native/forge-sensor` library passes GoogleTest against a mock event source and synthetic fixtures from a versioned contract in `packages/contracts`; Linux compile-only CI is green; `scripts/verify-ebpf-env.sh` is read-only by default with an explicit lab-only `--generate-vmlinux` mode, both tested; VS Code workspace support; foundational docs finalized; no secrets; live kernel capability recorded as unverified; Phase 1 plan approved.

### 2.3 Phase 1 (after 0B)

1A portable core with mock source and fixtures; 1B real exec and exit events in `agentforge-lab` through the binding SSH workflow, with attach, event, detach and cleanup evidence for the exact repository commit; 1C file and network metadata in authorized workloads; 1D transport, spool and health. The live gate stays open until real lab evidence exists.

### 2.3a Phase 1D-P (approved 2026-12-17, DEC-1D-27; in progress: slice 1D-P.0, nothing merged)

Performance engineering and capacity optimization, in slices 1D-P.0 to 1D-P.9 ([plan](phase-1d-p-plan.md)). Acceptance, as measured evidence rather than thresholds:

1. **H-0 comparison.** The historical result H-0 is reproduced under its own conditions at `60fb75a` and at the Phase 1D merge commit. The result states whether the current implementation improves, maintains or worsens it.
2. **Integrated evaluation.** I1 and I2 are measured with B0 and B1 on the methodology's grid, with repetitions. Every trial satisfies the seven reconciliation identities or is reported invalid.
3. **Optimizations.** Each one has a record of baseline, hypothesis, change, result, regressions and rollback, and violates none of DEC-1D-28's constraints.
4. **Sustained and recovery results.** Long-duration, outage, restart under load (DC-SEN-035 window size) and stop drain at queue capacity (DC-SEN-036).
5. **x86-64 and Windows.** x86-64 cloud results (separately authorized) and Windows portable results (separately authorized) are reported as their own environments.
6. **Envelope.** Daniel accepts or rejects a measured loss-free operating envelope per environment as the DC-SEN-023 target.
7. **Ground truth and reporting (DEC-1D-60).** Loss is measured against independently established workload ground truth, not only internal counter reconciliation. Every report distinguishes offered workload, workload actually generated, eligible, observed, intentionally excluded, lost, durably delivered and independently verified events.

**Planning decisions of 2026-12-18 (DEC-1D-58).** C-3, C-5 and C-6 approved (CLAUDE.md sections 4 and 11 amended), C-4 covered by DEC-1D-34, and A-1 to A-12 approved for incorporation into the methodology during 1D-P.0. Planning approval only: nothing is implemented. The historical 20,000 events/s benchmark with its loss of about 60% (H-0) remains an unresolved performance concern, and the six functional live runs of Phase 1D are not performance acceptance.

### 2.4 Phase 1E (after 1D; scheduled 2026-12-08, not started)

From [01e-extended-file-network-telemetry.md](../../prompts/01e-extended-file-network-telemetry.md), in short:

1. **1E-1** (FR-SEN-029 to FR-SEN-031): in `agentforge-lab`, a synthetic workload inside the allowlisted cgroup produces accept, UDP connect and connect result metadata with success and failure cases; a control workload outside the cgroup produces none; no payload or datagram byte appears; counters reconcile; the network contract changes only through a new version; every new hook, field or privilege has its own owner approval.
2. **1E-2**: two ADRs, descriptor tracking and resolved file identity, each with alternatives, privileges, kernel requirements, overhead expectations and a privacy assessment, presented for the owner's decision. No code.
3. **1E-3** (FR-SEN-032, conditional): nothing is implemented until Daniel confirms that the 1E-2 architecture is accepted, overhead numbers exist and the privacy review is done.

### 2.5 Phase 3C, Phase 11C and Phase 9C (planned 2026-12-08; 3C merged 2026-12-23)

**3C** is merged ([PR #45](https://github.com/officialjwise/AgentForge/pull/45), corrections [PR #48](https://github.com/officialjwise/AgentForge/pull/48) and [PR #62](https://github.com/officialjwise/AgentForge/pull/62)) and was accepted by the owner for development only on 2026-12-25, after the staff reset tests of [PR #71](https://github.com/officialjwise/AgentForge/pull/71) merged with all checks green and the independent security review session confirmed the merged tree. The acceptance covers no staging or production; DC-ADM-011 to DC-ADM-018 keep their due dates. What was checked, and what was not, is in its [evidence](../evidence/phase-3c/README.md). A preview of the staff console on example data was merged as Phase 3E ([PR #26](https://github.com/officialjwise/AgentForge/pull/26)); Phase 11C has not started.

For 11C, 9C and DF-1 this is still planning only (DEC-PAM-01): no implementation, purchase or provisioning is authorized. In short, from the prompts:

1. **3C** ([prompt](../../prompts/03c-platform-administration-foundation.md)): staff realm and administration entry point contained from the customer API; nine-role matrix with action labels passing cell by cell; class C refused with one operator and single-operator mode never restored automatically; bootstrap once and governed recovery; database negative coverage showing that no platform role reads tenant content, evidence or secrets; audit chain verified against an anchor and reconciled with tenant trails; delegated access and break-glass refused when expired, out of scope or revoked. API only.
2. **11C** ([prompt](../../prompts/11c-platform-administration-console.md)): `apps/admin` on the shared design system with its own origin and sessions; per-role end-to-end suite equal to the matrix; every panel backed by an implemented port or stating "not yet available"; no fabricated operational data.
3. **9C** ([prompt](../../prompts/09c-managed-cloud-execution-fleet.md)), own gate: admission, reservation and execution-authority invariants under fault injection; a synthetic run on an ephemeral provider VM with verified enrollment and provider-confirmed teardown; isolation of the provider-VM architecture validated on a real fleet; workspaces that survive their VM; previews passing cross-tenant tests; six independent coverage values per run; cost ledger reconciled; verified teardown and cost check for every cloud session.
4. **DF-1**, optional (DEC-1D-03) ([Phase 6 overview](../../prompts/06-forgecore-ai-agents.md)): a recorded run on the AgentForge repository in an ordinary tenant under the same controls as a customer workload, with no tenant-keyed or staff-keyed rule.

## 3. Blocked items and waiting decisions

| Item | Affects | Status | What unblocks it |
|---|---|---|---|
| Live review of reference sites (Linear, Cursor, sensor and forensics references) | 0A design record | Blocked in cloud (DNS lookups failed) | Local session with normal internet access |
| Hosted CI (GitHub Actions) | Every gate and every merge (DEC-0B-05) | **Running under a temporary exception.** 2026-12-07: the organization billing block (REC-0B-12) ended with the transfer to `officialjwise/AgentForge` (ADR-0013). 2026-12-08: Actions refused every job of the private repository for a billing reason on the personal account; Daniel made the repository temporarily public, after which jobs start again (DEC-OPS-06) | Daniel settles the billing and restores private visibility. Nothing is paid or changed on his behalf |
| Repository visibility | Confidentiality of source, planning records and evidence; licensing and distribution review | **Public temporarily** (owner-approved exception, DEC-OPS-06); no license is granted | Private visibility restored; the review in [repository-visibility-exception.md](../security/repository-visibility-exception.md) section 5 closed |
| GitHub branch protection on `main` | Merge enforcement (NFR-SEC-001) | Unavailable on the GitHub Free plan; temporary owner exception with procedural enforcement (DEC-OPS-03) | Daniel upgrades to GitHub Pro; then require the CI jobs on `main` |
| LGPL review before distributing libvips | Any container image, desktop or server bundle that contains `@img/sharp-libvips-*` and goes to anyone outside J-Wise Tech Solutions | Condition of the approval (DEC-0B-14) | An LGPL compliance review of that artifact |
| Mac sanitizer presets | 0B gate item for `asan` on the Mac | Blocked by a macOS 26.5.1 sanitizer runtime fault (REC-0B-08) | A macOS or Command Line Tools update; the lab and CI cover sanitizers meanwhile |
| `--generate-vmlinux` in the lab | 1B | Not run | Owner authorization |
| Live kernel validation of AgentForge code | 1B to 1D, 2 (sensor integration), 4C, 4D | Not started: the portable core exists (0B); no BPF program before 1B | Phase 1 work plus the lab, owner-approved privileged steps |
| x86-64 live kernel support | Support matrix | Unverified; no approved x86-64 lab | A separately approved environment |
| Nested virtualization, Firecracker, hardware-backed isolation | 4C, 13 | Treated as unavailable on the M2 VirtualBox lab | A future approved compatible environment |
| AWS account, region, budget | Phase 9 onward | Owner decision | Approval with a budget and a reviewed Terraform plan |
| Managed execution environments | 9C-2 to 9C-5, each 9C-E evaluation | **Nothing provisioned; no environment approved** (DEC-PAM-13, CON-021). 9C-1 needs none | A recorded owner approval per slice naming account, region, scope, duration, spending limit and teardown (OD-22); region candidates stay open (OD-09) |
| Independent second approver | Class C administration actions (customer MFA reset by staff, break-glass to tenant content, high-risk privilege expansion and adjustments) | Unavailable while J-Wise has a single operator (ASM-015, DC-ADM-001) | A genuinely independent second approver; never a fallback to self-approval |
| Recovery custody, staff authenticators, administration access mechanism | Phase 3C procedures in production, Phase 13 M9 | Owner decisions (OD-17, OD-18, OD-20); no purchase authorized | Owner approval before production implementation |
| Publication of the planning amendment | Pushing branch `docs/platform-admin-managed-cloud-amendment` | **Resolved 2026-12-08:** the owner approved publication of the sanitized branch (DEC-PAM-42); [PR #14](https://github.com/officialjwise/AgentForge/pull/14) merged as `aa60b71`. The full proposal branch stays local while the repository is public (DEC-PAM-24) | Nothing further for the amendment. Publishing any internal proposal document needs the owner's explicit approval |
| Production domain and indexing | FR-WEB-027, FR-WEB-028, Phase 14 | Owner decision (OD-03 in the SRS) | Approved origin, then `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_SITE_INDEXABLE` |
| Prices, currencies, payment provider eligibility (including Ghana-based settlement), taxes, trial | 14C | Owner and legal decisions | Provider eligibility review and approval |
| Code signing and notarization identities | 12C, 14D | Not available | Owner-procured certificates, keys in KMS or the platform keychain |
| Legal review of draft privacy, terms and notices | 14B, public launch | Drafts only | Legal review |
| Dedicated secret scanner | Every phase that handles credentials | Pattern scan only, accepted provisionally (AR-0B-01). SHA pinning of actions is done on the 0B branch | Owner decision on a scanner whose license and terms permit private use ([decisions.md](decisions.md)) |

## 4. Out of scope for every phase unless separately approved

The existing Hostinger and Coolify VPS remains excluded except for public website deployment under DEC-OPS-01. No platform/backend work, testing or unrelated app access is allowed there. Paid infrastructure, DNS changes, live billing, domain purchase, real secrets in chat or Git, and automatic progression to the next phase remain outside scope.

## 5. Standing product engineering principles (DEC-1D-60, 2026-12-18)

AgentForge is a commercial enterprise AI software engineering and digital forensics platform. Research benefits from the product's engineering and validation; the roadmap stays driven by real operational needs. These principles apply to every phase. Each is enforced where the table says.

| # | Principle | Where it is enforced |
| --- | --- | --- |
| 1 | Performance optimization never compromises forensic accuracy, evidence integrity, encryption, durability, privacy, attribution or security guarantees | DEC-1D-28's acceptance rules ([1D-P plan](phase-1d-p-plan.md) sections 1 and 7, every optimization record); register DC-SEN-023 criterion (7) and (8) |
| 2 | Phase 1D-P establishes workload ground truth independently, so that events missed before sequence allocation can be measured; internal counter reconciliation alone cannot establish complete observation | 1D-P plan section 13; [capacity methodology](../operations/capacity-evaluation-methodology.md) section 4 (ground-truth manifests); 1D-P.2 prerequisite P-e; DC-SEN-023 criterion (8) |
| 3 | Realistic AI software engineering workload validation (repository operations, dependency installation, compilation, automated tests, concurrent agent activity, file modifications, network activity) stays in the roadmap alongside controlled synthetic benchmarks | Register DC-VAL-001; Phase 4, the Phase 6 gate and 9C (CLAUDE.md sections 5 and 11) |
| 4 | Native Windows telemetry, ETW included, is a required future capability with its own requirements, architecture and acceptance criteria | Register DC-WIN-001; [Windows assessment](windows-compatibility-assessment.md) section 5; CLAUDE.md section 4 (amended 2026-12-18) |
| 5 | DC-SEN-023, P-2 (DC-SEN-025), P-3 (DC-SEN-026), the Dependabot alert and every other unresolved finding stay traceable until their acceptance criteria are met | [Register](deferred-capabilities.md) sections 3 and 5; [readiness report](phase-1d-readiness.md) findings table; [decisions](decisions.md) open items |
| 6 | Performance reports distinguish offered workload, workload actually generated, eligible, observed, intentionally excluded, lost, durably delivered and independently verified events | 1D-P plan section 13; DC-SEN-023 criterion (8); the 1D-P.9 final report |
| 7 | Separate acceptance criteria for product readiness, forensic reliability, research validity and performance capacity | 1D-P plan section 13; the Phase 1D readiness report's acceptance matrix; [research traceability](research-traceability.md) |
