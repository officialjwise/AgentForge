# Phase 13: Enterprise hardening and private release

## 1. Header

| Field | Value |
|---|---|
| ID | 13 |
| Title | Enterprise hardening, reliability, private distribution, pilot and staged release |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions (final authority; risk acceptance, pilot participants, budgets and any release are owner decisions). Implementation by Claude Code sessions under owner review. |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): M9 is hardening and verification of the administration surface built in 3C and 11C; M11 pilot scope for managed execution |
| Parent phase | None. Phase 13 is a single file structured into twelve ordered milestones (M1 to M12). |
| Prerequisites | All prior phases (0A to 12) implemented with their gates recorded; at minimum Phases 3 to 12 gates PASS or their open items explicitly listed as blockers for the milestones that need them. AWS testbed and staging from Phase 9B with an owner-approved budget for any milestone that uses AWS. |
| Estimated session count | 12 to 20 sessions, typically one or two per milestone. Estimate, not a commitment. |
| Environment class | Local macOS (primary); authorized isolated Linux lab `agentforge-lab` via `ssh agentforge-lab` (sensor load, chaos and Linux isolation testing); AWS staging from Phase 9 only with owner-approved budget; hosted CI. Never the Coolify VPS. |

Each milestone is an independently reviewable PR and ends with recorded evidence. A session executes the next incomplete milestone recorded in `docs/planning/current.md` unless Daniel names one.

## 2. Objective and outcome

CLAUDE.md section 11 defines Phase 13 as: "Load, threat model review, pen-test in authorized lab, dependency review, chaos/backup/restore, tenant isolation, SLOs, retention, quotas, admin controls, runbooks, private distribution and pilot." CLAUDE.md section 9 adds the enterprise readiness list: SSO/OIDC, MFA, SCIM later if required, service accounts, RBAC/ABAC policies, organization/project/environment/case roles, usage limits, billing hooks, audit exports, backup restore, disaster recovery tests, runbook/on-call, incident handling, upgrade/migration and support; realistic SLOs and RPO/RTO only after measurement; no SLA or compliance claims before validation.

Outcome when Phase 13 is done:

1. Performance and reliability are measured with documented methodology, and SLOs, RPO and RTO are set from those measurements.
2. The threat model is reviewed end to end, an authorized lab penetration test has run under signed rules of engagement, and findings are fixed or formally accepted by the owner.
3. Dependencies are inventoried, licensed, scanned and pinned with an update policy.
4. Chaos, backup and restore drills have been executed with measured outcomes, including evidence-integrity verification after restore.
5. Tenant isolation is tested across every resource type and access path.
6. Retention, quotas and admin controls are enforced and tested.
7. Runbooks exist and the critical ones have been drilled.
8. A private distribution and pilot have run with owner-approved participants, and a staged release with a tested rollback has been executed for the pilot scope.
9. All release checks are green, unresolved risks are documented and accepted by the owner, and the owner has approved the staged release. No public launch (that is Phase 14).

### Milestone overview

| # | Milestone | Main output | Depends on |
|---|---|---|---|
| M1 | Load and performance baseline | Measured baselines with methodology | Phases 1 to 12 |
| M2 | Threat model review | Updated threat model, risk register | M1 (capacity facts) |
| M3 | Authorized lab penetration test | Rules of engagement, findings, retests | M2 |
| M4 | Dependency review | Inventory, licenses, vulnerabilities, update policy | Independent; may run in parallel with M3 |
| M5 | Chaos, backup and restore | Fault-injection results, restore drills, measured RPO/RTO | M1 |
| M6 | Tenant isolation | Cross-tenant test matrix results | M2, M3 findings |
| M7 | SLOs after measurement | SLIs, SLOs, error budgets, alerts | M1, M5 |
| M8 | Retention and quotas | Enforced policies, deletion and quota tests | M6 |
| M9 | Admin controls | Organization admin controls with tests; hardening and verification of the platform administration surface built in 3C and 11C | M6, M8 |
| M10 | Runbooks | Runbook set, drills | M5, M7, M9 |
| M11 | Private distribution and pilot | Pilot plan, private builds, pilot results | M1 to M10 |
| M12 | Staged release with rollback | Executed staged rollout and rollback drill, exit gate evidence | M11 |

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    PRIOR["Phases 0A to 12 gates recorded"] --> M1["M1: load and performance"]
    M1 --> M2["M2: threat model review"]
    M2 --> M3["M3: authorized lab pen-test"]
    PRIOR --> M4["M4: dependency review"]
    M1 --> M5["M5: chaos, backup, restore"]
    M2 --> M6["M6: tenant isolation"]
    M3 --> M6
    M1 --> M7["M7: SLOs after measurement"]
    M5 --> M7
    M6 --> M8["M8: retention and quotas"]
    M6 --> M9["M9: admin controls"]
    M8 --> M9
    M5 --> M10["M10: runbooks"]
    M7 --> M10
    M9 --> M10
    M3 --> M11["M11: private distribution and pilot"]
    M4 --> M11
    M10 --> M11
    M11 --> M12["M12: staged release with rollback"]
    M12 --> GATE["Phase 13 exit gate"]
    GATE --> P14["Phase 14"]
```

Verify before each milestone (inspect, do not assume):

- `git status`, branch, `docs/planning/current.md`, the latest handoff, open PRs, and every prior phase gate status in [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).
- Existing observability (Phase 10A dashboards, metrics, traces), runbooks, threat model, SBOM tooling (9A), release pipeline (12C), identity and admin APIs (Phase 3), quotas and budgets (Phase 6A, 4C), evidence verifier (2C).
- AWS staging state from Phase 9B: which accounts and resources exist, budget alerts, teardown scripts, whether the owner approved budget for Phase 13 use. Do not create AWS resources without that approval.
- Lab state through the SSH workflow in section 6; record hostname, `uname -m`, `uname -r`, memory and disk before work.
- Owner decisions needed per milestone (see section 7).

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 4 (lab baseline, SSH workflow, resource budget, production-host protection), section 8 (threat model, evidence, privacy), section 9 (enterprise operations), sections 11 and 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md).
3. [docs/planning/current.md](../docs/planning/current.md), [implementation-status.md](../docs/planning/implementation-status.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [docs/security/threat-model.md](../docs/security/threat-model.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md), [docs/architecture/overview.md](../docs/architecture/overview.md), [docs/operations/linux-validation.md](../docs/operations/linux-validation.md), [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md).
5. All ADRs via [docs/adr/README.md](../docs/adr/README.md), especially [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md).
6. [SRS-AF-001](../docs/srs/SRS-AF-001.md) nonfunctional requirements across all areas, and `ENT`, `SEC`, `PRV`, `OBS`, `REL` sections; [docs/traceability/matrix.md](../docs/traceability/matrix.md).
7. Phase prompts for the components under test, at minimum [01](01-forgesensor.md), [02](02-forgeforensics.md), [03](03-identity-control-plane.md), [04](04-forgeruntime.md), [05](05-forgemcp-git-infrastructure.md), [06](06-forgecore-ai-agents.md), [09](09-forgedeploy-cloud-infrastructure.md), [10](10-forgeobserve-automations.md), [11](11-web-vscode-extension.md), [12](12-forgeide.md).
8. [SECURITY.md](../SECURITY.md), [LICENSING.md](../LICENSING.md), [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## 5. Recommended Claude Code model and effort

| Milestone | Model and effort | Reason |
|---|---|---|
| M1 load and performance | `opus`, `high` | Workload design and measurement interpretation across services and native code |
| M2 threat model review | `fable` if available to you, otherwise `opus` at `xhigh` | Cross-layer security reasoning; the master prompt reserves the strongest model for this |
| M3 pen-test | `opus`, `high`; analysis of findings at `xhigh` | Careful scoped testing and triage |
| M4 dependency review | `sonnet`, `high` | Systematic inventory work |
| M5 chaos, backup, restore | `opus`, `high` | Distributed failure behavior, evidence integrity after restore |
| M6 tenant isolation | `opus`, `xhigh` | High-impact security boundary |
| M7 SLOs | `sonnet`, `high` | Derivation from measured data |
| M8 retention and quotas | `opus`, `high` | Legal hold conflicts, races |
| M9 admin controls | `opus`, `high` | Privilege boundaries |
| M10 runbooks | `sonnet`, `high` | Structured operational writing with exact commands |
| M11 pilot | `sonnet`, `medium` | Planning and coordination |
| M12 staged release | `opus`, `high` | Rollout and rollback safety |

Lower-cost alternative: `sonnet` at `high` for documentation-only follow-ups in any milestone. Escalation triggers: any critical or high finding, any cross-tenant leak, any evidence verification failure after restore, any rollback failure: escalate to `fable` or `opus` at `xhigh`.

Start: `claude --model opus --effort high` (or the model and effort in the table), or `/model <alias>` and `/effort <level>`, then `/effort status`. Minimum Claude Code versions: `opus` v2.1.280, `sonnet` v2.1.284, `fable` v2.1.321 (`claude update`). Fable is never the default, must be selected explicitly with `/model fable`, and may bill to usage credits instead of plan limits; confirm in your own `/model` picker. `max` effort exists but settings files accept only up to `xhigh`; use `max` only with a clear reason. These choices concern the sessions that build AgentForge, not AgentForge's runtime providers.

## 6. Environment and language/tooling matrix

| Work | Environment | Notes |
|---|---|---|
| Planning, threat model, dependency review, runbooks, SLO derivation, admin controls code | Local macOS | Authoritative working copy |
| Local load and chaos tests on the service stack | Local macOS with Docker | Bounded; do not run with the lab VM or IDE builds at the same time |
| Sensor load, sensor chaos (collector restart, ring buffer overflow, attach failure), Linux runtime isolation tests, lab pen-test of runtime boundaries | Authorized isolated Linux lab `agentforge-lab` via SSH | Minimal stack only; see lab section below |
| Service-level load, backup/restore of managed services, staged rollout | AWS staging from Phase 9 | Only with owner-approved budget and teardown plan; never production unless separately approved |
| Compile-only and non-privileged checks | Hosted CI | No privileged runners |
| Existing Hostinger KVM 4 / Coolify VPS | Never | See production-host protection below |

Tools are chosen per milestone from those already in the repository where possible. Candidates to evaluate (verify license and version at implementation; copyleft or paid tools need owner approval): load generators such as k6 (AGPL-3.0, so license review needed even for internal use) or autocannon (MIT), Google Benchmark for native code (Phase 1), Toxiproxy (MIT) for network faults, the configured SCA and secret scanners, OWASP ZAP (Apache-2.0) for authorized web testing. Pin versions; no `latest`.

### Authorized isolated Linux lab (binding for this phase)

**Operational baseline (owner-provided transcripts, 2026-12-06):** `agentforge-lab` is installed, SSH-accessible and has passed a real eBPF smoke test twice. Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 2048 MiB configured RAM (1.9 GiB reported, 1.6 GiB available at inventory), 30 GiB virtual disk (24 GB available at inventory), no swap at inventory. Non-root user `officialjwise`. NAT forwards host `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; public-key authentication tested; the key is passphrase-protected and must never be copied to the guest, the repository or the cloud.

**Observed toolchain and kernel capabilities:** GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF, bpfel and bpfeb targets), CMake 3.28.3, Ninja 1.11.1, libbpf development package 1.3.0, bpftool 7.4.0 (reports its own libbpf 1.4), readable kernel BTF. Privileged feature probe reported BPF syscall and JIT, kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program-type support, hash/array/ringbuf maps; inode_storage unavailable. Uprobe configuration is enabled, which does not prove uprobe attachment. BPF syscalls are restricted to privileged users; keep that restriction. LSM program-type probing does not prove active BPF LSM enforcement. These are environment-specific observations.

**Reference smoke tests (owner-reported historical reference evidence, not repository test evidence):** an out-of-repo experiment in `~/agentforge-lab-tests/ebpf-smoke/` attached a C eBPF program to `tracepoint/syscalls/sys_enter_getpid`, filtered by the collector's PID and sent PID and monotonic kernel timestamp through a BPF ring buffer to a C++20/libbpf collector. First run: PID 2693, timestamp 1389410861991 ns. After shutdown, snapshot and restart: PID 981, timestamp 89864725320 ns. Both reported `ALL SMOKE TESTS PASSED`. Values are illustrative, the timestamp is not wall-clock UTC, independent detach and leak verification is outstanding, and these runs do not prove that the AgentForge sensor exists or works. Phase 13 lab results must come from the repository's exact commit.

**Binding SSH workflow (local Claude Code only).** The Mac terminal is the control plane; all Linux commands run through SSH, not the VirtualBox console:

```bash
VBoxManage list runningvms
# If stopped, start the existing VM; do not create a new one.
VBoxManage startvm agentforge-lab --type headless
# After boot, connect or run bounded remote commands.
ssh agentforge-lab
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
# Owner-interactive reference test, only within the authorized lab:
ssh -t agentforge-lab 'cd ~/agentforge-lab-tests/ebpf-smoke && sudo ./collector'
VBoxManage snapshot agentforge-lab list
```

Start the VM only if it is stopped; never blindly restart a running guest. If BatchMode fails because the key is locked or the VM is stopped, report the blocker and ask Daniel to intervene; never bypass authentication or disable host-key checks. Validate the hostname and the expected repository checkout and commit SHA before running work; use bounded commands; propagate remote exit codes; record the exact command, commit SHA and sanitized output. Compile as the non-root user. Privileged tests need explicit scoped authorization and, if needed, an owner-entered sudo password in an interactive terminal; never capture the password or configure passwordless sudo. Shutdown only when approved and idle: `ssh -t agentforge-lab 'sudo poweroff'`, then verify VM state with `VBoxManage list runningvms` (a closed SSH connection is not proof). Cloud sessions and hosted CI cannot reach this loopback-only alias.

**Resource budget:** one build job by default (`cmake --build <build-dir> --parallel 1`), at most two if measured memory permits. Increase guest RAM to 3072 MiB only when needed and host memory pressure permits (owner action). Bound test duration, event rates, workload counts and storage; monitor macOS memory pressure and guest memory and disk, including snapshot usage. Never run the full platform stack, an IDE build, a Docker or Kubernetes cluster and live sensor stress tests at the same time on the 8 GiB Mac; for sensor load, run only the minimal ingestion path needed. Lab load results describe this 2 vCPU, 2 GiB ARM64 guest only and must not be generalized.

**Snapshot:** powered-off baseline `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`). Restore has never been exercised; it reverts guest disk changes and is never automatic. Additional snapshots only with owner approval and enough disk space. A snapshot is not a backup or evidence retention.

**Cleanup and export checklist (every lab session):** detach all probes and verify detachment; stop test workloads and remove fixtures; remove temporary credentials; export sanitized reports and synthetic evidence with integrity manifests to approved private storage (no raw sensitive telemetry or large dumps in Git); record architecture, kernel, BTF digest if actually computed, toolchain versions, workload configuration, outcomes, event loss and limitations; power off the guest when idle if approved; leave snapshots unchanged unless the owner approves.

**Still unverified:** x86-64 live support, CO-RE relocation, actual LSM enforcement, other hooks, load and long-running tests (M1 and M5 produce the first bounded results), nested virtualization (treat `/dev/kvm`, Firecracker and hardware-backed inner VMs as unavailable), full product integration and production readiness. Do not claim any of these from ARM64 lab results.

### Production-host protection (binding)

The existing Hostinger KVM 4 VPS runs Coolify with active production applications and is excluded from AgentForge. Do not SSH to it, probe it, scan it, load-test it, include it in pen-test scope, install anything on it, deploy to it, collect telemetry from it, use its Docker socket, run a CI runner on it, or use its applications as fixtures. Any exception needs separate, specific owner approval outside Phase 13 with a reviewed impact and rollback plan.

**Hard boundaries:** no Coolify VPS access; no paid resources (including AWS usage, external pen-test vendors, paid tools, extra CI minutes) without explicit owner approval and budget; no public deployment or public release; no production deployment except an owner-approved pilot scope in M12; no real secrets in the repository, prompts, chat, logs or fixtures; testing only on owned, authorized targets; no fabricated results, metrics, SLAs, certifications or completion claims.

## 7. Scope and explicit exclusions

In scope: the twelve milestones.

Owner decisions to request or record (never invent): budget for AWS staging use and any external services; pen-test rules of engagement signature and whether an external vendor is engaged; risk acceptance for each unresolved finding; SLO targets after measurement; retention defaults and bounds; quota defaults; on-call staffing; pilot participants, pilot agreement and data handling; managed pilot environment and region; release approval.

Excluded: public launch, public website changes, commerce, live billing and public downloads (Phase 14); compliance certification claims (SOC 2, ISO 27001 and similar) without independent audit; multi-region HA or DR beyond tested objectives; scanning or testing any system not owned and authorized; production data.

## 8. Architecture and module boundaries

Phase 13 hardens existing modules; it does not add new services unless a milestone proves the need (ADR required). Placement:

```text
docs/security/threat-model.md               # updated (M2)
docs/security/risk-register.md              # new (M2), owner-accepted risks
docs/security/pentest/                      # rules of engagement, findings, retests (M3); no exploit payloads that target third parties
docs/security/dependency-review.md          # new (M4)
docs/operations/performance/                # baselines and methodology (M1)
docs/operations/reliability/                # chaos results, restore drills, RPO/RTO (M5)
docs/operations/slos.md                     # new (M7)
docs/operations/retention-and-quotas.md     # new (M8)
docs/operations/runbooks/                   # new runbook set (M10)
docs/operations/pilot/                      # pilot plan and results without personal data (M11)
docs/operations/release-train.md            # new (M12)
tests/load/                                 # workload definitions and drivers (M1)
tests/chaos/                                # fault-injection scenarios (M5)
tests/isolation/                            # cross-tenant matrix suite (M6)
tests/retention/  tests/quotas/  tests/admin/
docs/evidence/phase-13/<milestone>/         # evidence per milestone
```

Code changes land in the owning modules (identity, policy, runtime, harness, evidence, observe, web, extension, IDE) with their own tests. Retention, quota and admin features extend existing control-plane modules behind the same contracts and authorization.

## 9. Functional and nonfunctional requirements

Map to concrete IDs in `ENT`, `SEC`, `PRV`, `OBS`, `REL` and the affected component areas in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Requirement | Verification |
|---|---|---|
| 13-R01 | Load and performance baselines for API, run creation, harness concurrency (mocked providers), event ingestion, evidence verification, terminal and SSE streams, web console and sensor pipeline, with p50/p95/p99 latency, throughput, error rate, resource use and drops | M1 reports with methodology and hardware |
| 13-R02 | Threat model covers every trust domain and phase; each high risk has a control and a test or an owner-accepted residual risk | M2 review record |
| 13-R03 | Pen-test within signed rules of engagement; every finding has severity, evidence, remediation and retest status; no open critical or high findings without owner risk acceptance | M3 report |
| 13-R04 | Complete dependency inventory with licenses, known vulnerabilities, pinning and update policy; no unapproved copyleft or paid dependency | M4 report and CI |
| 13-R05 | Fault injection shows bounded, recoverable behavior with no duplicate consequential mutations and visible gaps; restore drills recover data and evidence verifies after restore | M5 results |
| 13-R06 | Zero cross-tenant reads or writes across the full isolation matrix; denials audited | M6 suite |
| 13-R07 | SLIs and SLOs with error budgets derived from measurement; RPO and RTO stated as measured values from drills; no SLA claims | M7 document |
| 13-R08 | Tenant-configurable retention within platform bounds, legal hold precedence, verified deletion, quota enforcement without races | M8 tests |
| 13-R09 | Admin controls with separation of duties and full audit; platform administration (3C API, 11C console) hardened and verified: least privilege, action classes, delegated access and break-glass, administration boundary penetration-tested | M9 tests |
| 13-R10 | Runbooks for defined incident classes; critical runbooks drilled | M10 drill records |
| 13-R11 | Private distribution and pilot executed under owner approval with predefined success criteria | M11 results |
| 13-R12 | Staged release with health gates and an executed rollback drill | M12 evidence |

Nonfunctional rules for every milestone: results are measured, never estimated or invented; every number carries method, environment, configuration, commit SHA and date; lab results are labeled "ARM64 lab guest, 2 vCPU, 2 GiB" and never generalized; mock, compile-only, lab and AWS staging results are reported separately.

## 10. Contracts, domain models, serialization and versioning

Use versioned Markdown tables or YAML front matter consistently so later tooling can parse them:

- **Performance result:** `id, milestone, component, workload, environment, hardware, commit_sha, config_ref, duration, rate, p50, p95, p99, throughput, error_rate, cpu, memory, drops, method, date, limitations`.
- **Risk register entry:** `risk_id, title, description, affected_components, threat_category, likelihood, impact, severity, controls, tests, residual_risk, owner, status (open, mitigated, accepted, transferred), acceptance_by, acceptance_date, review_date`.
- **Pen-test finding:** `finding_id, title, target, technique_class, severity (CVSS vector where applicable), evidence_ref (sanitized), impact, remediation, status (open, fixed, accepted), retest_result, retest_date`.
- **SLO definition:** `slo_id, sli, measurement_query, window, target, error_budget, alert_policy, data_source, derived_from (performance or drill result IDs)`.
- **Retention policy:** `data_class, default_retention, min, max, tenant_configurable, legal_hold_behavior, deletion_method, verification_method`.
- **Quota definition:** `quota_id, resource, scope (tenant, project, user), default, hard_limit, enforcement_point, behavior_on_exhaustion, reset_window`.
- **Runbook header:** `runbook_id, trigger, severity, roles, prerequisites, steps, verification, communication, evidence_preservation, rollback, last_drill_date, drill_result`.

Versioning: retention and quota changes are versioned configuration with audit; changing a retention policy never shortens retention for data under legal hold; quota changes take effect for new consumption and are recorded. Migrations follow CLAUDE.md section 12 (reviewed, rollback or forward-fix plan, restore tested).

## 11. Security, privacy and trust boundaries

Phase 13 reviews all trust domains: control plane, execution plane, telemetry plane, forensic plane, client surfaces, release pipeline and the lab itself.

| STRIDE | Phase 13 focus | Milestone |
|---|---|---|
| Spoofing | Collector and backend enrollment, service identities, OIDC sessions, update manifests, webhook sources | M2, M3, M6 |
| Tampering | Evidence chains, approvals binding (TOCTOU), artifact provenance, migrations, restore integrity | M3, M5 |
| Repudiation | Audit completeness for admin, approval, export and operator actions | M9 |
| Information disclosure | Cross-tenant paths, secrets in logs and traces, browser traces and terminal output, exports | M6, M8 |
| Denial of service | Load limits, quota bypass, ingestion floods, terminal bursts, queue backlogs | M1, M5, M8 |
| Elevation of privilege | Sandbox escape attempts, prompt injection to tool use, admin escalation, agent self-grant | M3, M9 |

Testing safety: test only owned and authorized targets listed in the rules of engagement; synthetic data and canary secrets only; destructive tests only in disposable environments; sandbox-escape tests in the lab use bounded, known techniques and stop on first success to report; nothing touches the Coolify VPS, third-party systems or provider APIs beyond their published testing policies (check the current AWS penetration testing policy before testing staging).

## 12. Evidence, audit and forensic impacts

- Chaos and restore drills must show that required evidence is not sampled away, that sequence gaps and missing heartbeats are reported, and that evidence verification (hash chains, signatures, checkpoints) passes after restore or reports exactly what failed.
- Pen-test activity in the lab and staging is itself recorded (who, when, what scope) so investigators can distinguish test traffic from real incidents.
- Retention and deletion jobs create custody records for evidence disposition and never delete evidence under legal hold.
- Admin and operator actions, risk acceptances and release approvals are audited with actor, time, reason and scope.

## 13. Ordered implementation: milestones

### M1: Load and performance baseline

1. Define workload models per component with realistic shapes (bursty event ingestion, concurrent runs with mocked providers, long terminal sessions, many SSE subscribers, large diffs in the console).
2. Implement drivers in `tests/load/` and native benchmarks where Phase 1 and 2 already have them; record tool licenses.
3. Run locally (bounded), in the lab for the sensor-to-ingestion path (minimal stack, bounded rates and duration), and in AWS staging only with approved budget.
4. Record results with the performance result schema; identify bottlenecks; fix only clear, low-risk issues in scope and re-measure; log larger issues as risks.

Acceptance: baselines recorded for every component in 13-R01 or marked BLOCKED with reason; no invented targets.

### M2: Threat model review

1. Update data-flow diagrams per trust domain; walk STRIDE per component, including agents, MCP, runtime, evidence, clients, IDE updates and the release pipeline.
2. Build attack trees for top risks: agent credential misuse, prompt injection leading to unauthorized tools, tenant escape, evidence tampering or suppression, supply-chain compromise, update compromise, insider abuse.
3. Map each risk to controls and tests; create `docs/security/risk-register.md`.
4. Independent review by a different human or role (the owner or an owner-designated reviewer); an AI review supplements, never replaces it.

Acceptance: review record signed off by the owner; register complete.

### M3: Authorized lab penetration test

1. Write rules of engagement: targets (lab services, local stack, approved AWS staging), out-of-scope systems (Coolify VPS, third parties, production, real customer data), techniques, tools, windows, stop conditions, data handling, reporting; owner signs.
2. Test areas: authentication and session handling, authorization and IDOR, input validation and injection (SQL, command, path traversal), SSRF through ForgeBrowser and preview forwarding, egress bypass, sandbox escape attempts and container hardening (capabilities, seccomp, mounts, user), MCP tool and schema injection, prompt injection leading to unauthorized actions, approval binding and TOCTOU, webhook spoofing and replay, evidence tampering and verifier robustness, client token theft paths, update manifest attacks, cross-tenant access.
3. Record findings with the finding schema; fix in owning modules; retest.
4. An external vendor is optional and paid; only with owner approval.

Acceptance: report complete; no open critical or high findings without owner risk acceptance in the register.

### M4: Dependency review

1. Inventory dependencies across pnpm, uv, Go modules, vcpkg, container base images, GitHub Actions, Code - OSS upstream and Electron; generate SBOMs for every deliverable.
2. License review against [LICENSING.md](../LICENSING.md); flag copyleft or restrictive licenses for owner decision.
3. Vulnerability scan with the configured SCA tooling; triage and fix or record.
4. Check pinning, integrity (lockfiles, digests), unmaintained packages, typosquatting risk, private scope configuration.
5. Write the update policy (cadence, emergency path, who approves) and configure automated update PRs if the owner approves the tool.

Acceptance: `docs/security/dependency-review.md` complete; CI enforces license and vulnerability gates as configured.

### M5: Chaos, backup and restore

1. Fault scenarios: worker killed mid-tool (harness reconciles, no duplicate mutation); NATS outage (outbox backlog, replay, idempotent consumers); PostgreSQL restart; Redis loss; sensor disconnect and collector restart (spool, sequence gaps, heartbeat absence); ring buffer overflow (drop counters); attach failure (degraded mode, never synthetic substitution); clock skew; spool disk full; model provider errors and timeouts (mocked; visible fallback policy); control-to-execution network partition; terminal gateway restart; preview forwarder crash; webhook storms (dedupe).
2. Tools: Docker Compose stop, kill and pause; Toxiproxy for network faults; `tc netem` in the lab only with owner-entered sudo for that command; AWS fault-injection services only with approval.
3. Backups: PostgreSQL logical backups and point-in-time recovery in staging; evidence vault (dev vault, S3 versioning; Object Lock only with approved policy); JetStream stream backups; artifact storage; configuration; Terraform state; KMS key deletion protection.
4. Restore drills into an isolated environment; verify data integrity and run the evidence verifier; measure actual RPO and RTO.

Acceptance: each scenario PASS/FAIL with observations; restore drills with measured RPO and RTO; evidence verification result recorded.

### M6: Tenant isolation

1. Build the matrix: resource types (projects, runs, artifacts, evidence, cases, findings, deployments, automations, backends, MCP registrations, memory and index entries, usage and billing records, audit logs) by access path (REST, SSE, WebSocket, MCP tools, search and index, object storage, caches, queues and subjects, automation triggers, webhooks, model gateway context, exports, previews, terminal streams).
2. Implement generated tests (property-based where helpful) that attempt cross-tenant references with valid credentials for another tenant, service-identity confused-deputy cases, and forged tenant fields in payloads.
3. Verify storage-level controls (row-level security if used, prefix and IAM policies, NATS permissions, cache key namespaces, index filters).

Acceptance: zero cross-tenant access; every denial audited; results by path recorded.

### M7: SLOs after measurement

1. Choose SLIs (API availability and latency, run start latency, ingestion lag, evidence verification success, stream latency, update service availability, console availability).
2. Derive targets from M1 and M5 data with stated windows and error budgets; configure ForgeObserve alerts and dashboards.
3. Document RPO and RTO from drills; mark anything unmeasured as unknown.

Acceptance: `docs/operations/slos.md` with derivations; alerts tested; no SLA language.

### M8: Retention and quotas

1. Define retention per data class (runs, artifacts, scratchpads, logs, telemetry, browser traces, screenshots, terminal recordings, evidence, audit) with tenant-configurable bounds and legal hold precedence.
2. Implement or complete retention jobs with dry-run, verification and custody records for evidence disposition; deletion and export workflows.
3. Define and enforce quotas (runs, concurrency, workspaces, storage, tokens, cost, terminal sessions, previews, automations, MCP servers, API rates) at the owning enforcement points; provide the seam Phase 14C uses for hard spending limits.
4. Tests for eligibility, holds, races and exhaustion behavior.

Acceptance: policies documented and enforced; tests PASS.

### M9: Admin controls

1. Organization admin: SSO and OIDC configuration, MFA enforcement, service accounts with scoped, rotating credentials, RBAC/ABAC policy management with simulation, organization, project, environment and case roles, audit export, retention and quota settings, allowed models and fallback policy, bring-your-own-key profiles where approved, egress and MCP allowlists, backend enrollment approvals, session policies. SCIM only if required (record the decision).
2. Platform administration surface: **not built here.** The administration API is Phase 3C and the console (`apps/admin`) is Phase 11C. M9 hardens and verifies them: re-run the 3C and 11C suites at the release candidate; penetration-test the administration boundary in the authorized lab (customer-API compromise containment, realm and audience confusion, step-up, approval bypass, delegated access and break-glass misuse, export leakage); review every platform grant and every single-operator decision recorded so far; decide and deploy the production access mechanism (OD-20) only with owner approval; confirm whether single-operator mode is still in force and record Daniel's acceptance of residual risk R-14 if it is. Phase 14 adds its panels (support, billing reconciliation, release metadata) to the existing console.
3. Tests: escalation attempts, separation of duties (an org admin cannot read case evidence without a case role), audit completeness.

Acceptance: organization controls implemented in Forge Web and APIs with tests PASS; platform administration suites PASS at the release candidate, the boundary penetration test has no unresolved critical or high finding, and the grant and single-operator reviews are recorded.

### M10: Runbooks

1. Write runbooks in `docs/operations/runbooks/`: incident response and severity, on-call, sensor degraded or coverage loss, evidence verification failure, suspected tampering, key rotation and compromise (evidence, release, OIDC), credential leak, tenant deletion request, legal hold, backup restore, restore-based disaster recovery, upgrade and migration with rollback, release rollback and revocation (link the 12C runbook), provider outage, cost or budget breach, abuse handling, vulnerability disclosure per [SECURITY.md](../SECURITY.md).
2. Each runbook uses the header schema with exact commands and verification steps.
3. Drill at least backup restore and release rollback live (staging or lab), and run tabletop exercises for incident response and key compromise.

Acceptance: runbooks reviewed; drill records with outcomes and follow-ups.

### M11: Private distribution and pilot

1. Pilot plan: owner-approved participants (personal data stays out of the repository; reference pilot IDs only), pilot agreement (owner and legal), environment (owner-approved managed pilot scope or pilot-hosted), data handling (non-production repositories, consent), support channel, predefined success and exit criteria based on measurable outcomes, incident handling.
2. Private distribution of Forge IDE, extension and CLI through the internal or pilot channel from 12C; no public channel.
3. Run the pilot; collect results honestly, including failures.
4. Managed cloud execution in the pilot (DEC-PAM-11): include it only if the [Phase 9C](09c-managed-cloud-execution-fleet.md) gate is Verified (fleet, security boundaries, evidence handling, cost controls and operational gates) and Daniel approves the pilot's entitlements and spending limits, which are enforced by the 9C-1 pre-commercial entitlements without checkout. Otherwise the pilot proceeds on local and self-hosted execution, the pilot records state managed execution as not yet available, and FR-ENT-005 stays open; it is not reduced and nothing is represented as commercially available.

Acceptance: pilot results recorded against predefined criteria; incidents handled through runbooks.

### M12: Staged release with rollback

1. Release train document: internal, pilot cohorts, and later public (Phase 14). Server-side feature flags with audit; service rollouts by signed digest with health gates (canary or rolling per Phase 9 decisions); client rollouts through 12C manifest percentages; automatic halt on SLO burn.
2. Database migrations use expand and contract with a forward-fix plan; verify restore before risky migrations.
3. Execute a staged release to the pilot scope (only with owner approval) and a deliberate rollback drill (service by digest, client by rollback manifest); record results.
4. Run the full release check suite and compile exit-gate evidence.

Acceptance: staged release and rollback evidence recorded; exit gate checklist complete.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Every test driver and fault script is idempotent, bounded in time and resources, and cleans up on exit (trap handlers, teardown scripts, verification that containers, probes and cloud resources are gone).
- Lab commands propagate remote exit codes; partial results are recorded as partial, never rounded up to PASS.
- Restores never target the source environment; drills use isolated targets.
- AWS work uses budget alerts, tags and teardown scripts from Phase 9; a failed teardown is an incident to report immediately.
- Fixes made during milestones follow the owning modules' idempotency and retry rules; consequential operations are never blindly retried.

## 15. Test plan

| Milestone | Tests | Environment labels |
|---|---|---|
| M1 | Load drivers, native benchmarks, console performance traces | Local, lab, AWS staging (separately labeled) |
| M2 | Control-to-test mapping review | Document review |
| M3 | Scoped pen-test cases and retests | Lab, local, AWS staging |
| M4 | License, vulnerability, pinning and SBOM checks | CI |
| M5 | Fault-injection scenarios, restore drills, evidence verification after restore | Local, lab, AWS staging |
| M6 | Cross-tenant matrix suite, property-based reference tests | Local stack, staging |
| M7 | Alert firing tests on synthetic SLI breaches | Local or staging |
| M8 | Retention eligibility, legal hold, deletion verification, quota races | Local stack |
| M9 | Escalation and separation-of-duties tests, audit completeness | Local stack |
| M10 | Drills and tabletops | Lab, staging, tabletop |
| M11 | Pilot success criteria measurements | Pilot environment |
| M12 | Staged rollout health gates, rollback drill, full release suite | Staging or approved pilot scope |

Every result: PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, with exact command, exit status, commit SHA and environment.

## 16. Reproducible commands

Placeholders until the milestone creates the script; lab commands follow the binding SSH workflow.

```bash
pnpm check                                                   # existing
pnpm test:load -- --workload api-runs --duration 300         # placeholder (M1)
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
ssh agentforge-lab 'cd ~/agentforge && git rev-parse HEAD'   # placeholder checkout path; verify before work
ssh agentforge-lab 'cd ~/agentforge && cmake --build build/lab --parallel 1'   # placeholder preset directory
pnpm test:chaos -- --scenario nats-outage                    # placeholder (M5)
pnpm test:isolation                                          # placeholder (M6)
<offline evidence verifier from Phase 2C> verify <bundle>    # placeholder; use the actual command name
```

## 17. CI, documentation and traceability updates

Per milestone: CI jobs for new suites that can run non-privileged (isolation, retention, quotas, admin, license and vulnerability gates); lab and AWS suites documented as local or staging only. Update [docs/security/threat-model.md](../docs/security/threat-model.md), the new documents in section 8, [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md), [docs/operations/linux-validation.md](../docs/operations/linux-validation.md) (lab load and chaos procedures), [SECURITY.md](../SECURITY.md), [docs/traceability/matrix.md](../docs/traceability/matrix.md), [CHANGELOG.md](../CHANGELOG.md) and [docs/planning/implementation-status.md](../docs/planning/implementation-status.md).

## 18. Phase 13 exit gate and acceptance criteria

**Exit gate (CLAUDE.md section 11, verbatim in substance):** Measured acceptance and reliability, all release checks green, unresolved risks documented/accepted, owner approval; staged release with rollback.

- [ ] M1 to M12 complete with evidence, or remaining items explicitly listed as blockers that keep the gate open.
- [ ] Performance and reliability measured; SLOs, RPO and RTO derived from measurements.
- [ ] All release checks green for the exact release revision (build, tests, security, SBOM, licenses, signatures, migrations).
- [ ] No open critical or high findings without owner risk acceptance; risk register reviewed and accepted by the owner.
- [ ] Zero cross-tenant access in the isolation matrix.
- [ ] Critical runbooks drilled; backup restore and release rollback executed successfully.
- [ ] Pilot completed under owner approval with recorded results.
- [ ] Staged release executed with a successful rollback drill; owner approval recorded.
- [ ] Lab cleanup checklist completed for every lab session; no Coolify VPS access occurred.
- [ ] Docs, traceability, evidence and handoffs updated.

## 19. Review, rollback and known limitations

Review: owner review per milestone; independent human review for M2, M3 and M6; owner approval for M11 and M12. Rollback: milestone PRs revert independently; configuration changes (retention, quotas, flags) are versioned and reversible; release rollback per M12 and the 12C runbook. Known limitations to record honestly: ARM64 lab results do not generalize; x86-64 live, CO-RE relocation, LSM enforcement and nested virtualization remain unverified unless separately tested; single-region scope; any milestone blocked on budget or approvals.

## 20. Git delivery

Branches: `feat/enterprise-hardening-m<N>-<slug>` (for example `feat/enterprise-hardening-m6-tenant-isolation`), `chore/phase-13-gate`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within the session scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization does not include production deployment, paid resources, public distribution, credential access or Coolify VPS access, and the M11 pilot and M12 release need separate owner approval. Stop at the milestone boundary; never start Phase 14.

## 21. Completion and handoff report

Per milestone: `docs/planning/handoffs/<date>-phase-13-m<N>.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md), and updates to [docs/planning/current.md](../docs/planning/current.md): milestone delivered, files changed, commands and exit codes by environment (local, lab with commit SHA and kernel, AWS staging with account alias and cost observed, CI), results with PASS/FAIL/BLOCKED/NOT RUN/NOT APPLICABLE, measurements with method, findings and risk register changes, lab cleanup confirmation, owner decisions requested, PR URLs and merge SHAs, next milestone, recommended model and exact next-session instruction. The final gate handoff summarizes the exit checklist.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/13-enterprise-hardening-release.md completely. Execute only Phase 13, next incomplete milestone (M1 to M12) recorded in docs/planning/current.md: verify prerequisites, use the lab only through the binding SSH workflow and AWS only with approved budget, never touch the Coolify VPS, record real evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary (for this session, the end of that milestone).
