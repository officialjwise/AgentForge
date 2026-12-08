# Phase 9: ForgeDeploy and AWS (overview and exit gate)

> **Boundaries for every Phase 9 session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS, and **no deployment of AgentForge or any generated application to it**; **no automatic paid provisioning**: no `terraform apply`, AWS resource creation or paid service use until Daniel has recorded explicit approval of account, region, scope, duration and a budget cap; no production deployment by default; no public deployment or public endpoints; no real secrets in chat, code, fixtures, logs, Terraform state in Git or CI variables beyond approved OIDC role ARNs; no fabricated plans, costs, digests, signatures, test results, CI results, merges or completion claims. Prices are never invented; cost figures come only from AWS tools or the owner.

## 1. Header

| Field | Value |
|---|---|
| ID | 9 (phase overview; subphases 9A, 9B; separately gated extension 9C) |
| Title | ForgeDeploy and AWS |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): separately gated extension 9C (managed cloud execution fleet) added; it is not part of the Phase 9 exit gate |
| Parent | Build order in [CLAUDE.md](../CLAUDE.md) section 11; [PHASE-INDEX.md](PHASE-INDEX.md) |
| Prerequisites | Phase 3 (identity, service identities, authorization); Phase 5 (policy and approvals, GitHub App, build/test connector); 2B (evidence ingestion, vault interface, custody); Phase 7 (generated app and deployment plan artifacts); 8A (SBOM, image and IaC scanning inputs); Phase 1 sensor lab results (for runtime telemetry on the testbed) |
| Subphase files | [09a-build-provenance-registry.md](09a-build-provenance-registry.md), [09b-aws-testbed-staging-evidence.md](09b-aws-testbed-staging-evidence.md); separately gated extension: [09c-managed-cloud-execution-fleet.md](09c-managed-cloud-execution-fleet.md) |
| Estimated sessions | 9A: 2 to 3; 9B: 3 to 4 (one preparation session that needs no AWS access, then gated apply, deploy and teardown sessions); gate review: 1 |
| Environment class | Local macOS; Cloud (GitHub Actions hosted runners within plan quota for 9A; AWS only after recorded owner approval for 9B); authorized isolated Linux lab for pre-validating the sensor build used on the testbed |
| Requirement areas | FR-DEP-\*, NFR-DEP-\*, FR-EVD-\*, FR-FOR-\*, FR-OBS-\* (runtime telemetry inputs), FR-REL-\* (signing shared with release distribution), SEC-\*, PRV-\* |

## 2. Objective and outcome

Phase 9 delivers governed cloud delivery with provenance. When Phase 9 is done:

- Artifacts are **built once**, identified by digest, signed, accompanied by an SBOM and in-toto/SLSA provenance, stored in a private registry and promoted between environments by digest only, never rebuilt.
- GitHub Actions uses OIDC short-lived credentials, least-privilege workflow tokens and actions pinned to full commit SHAs; the control-plane release pipeline is separate from the customer-project deployment pipeline.
- ForgeDeploy manages environment-specific desired state, preview plans, release approvals, rollout, health and smoke checks, and rollback by digest, with audit and evidence records (cloud request IDs, Terraform plan hash, approval, artifact, environment, rollback lineage) and deployment plans for generated user apps with documented first templates.
- A low-cost AWS EC2 testbed, created only after owner budget approval with a Terraform plan reviewed before apply, hosts an authorized staging deployment, CloudTrail with digest validation actually performed, a protected evidence vault (S3 Object Lock only with approved retention), runtime telemetry, budget alerts, tags and idle teardown.
- The chain **approved code → signed artifact → staging → runtime evidence** is demonstrated with independent cloud audit, rollback, cost and teardown checks. Nothing is deployed to production by default; EKS and gVisor are not introduced until coverage and isolation testing justify them.

## 3. Subphase order, dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3["Phase 3 identity"] --> A["9A build provenance, signing, registry"]
  P5["Phase 5 policy, GitHub App"] --> A
  P8A["8A SBOM and scanners"] --> A
  A --> B["9B AWS testbed, staging, CloudTrail, vault"]
  P2B["2B ingestion, vault interface, custody"] --> B
  P7["Phase 7 generated app, deployment plans"] --> B
  P1["Phase 1 sensor (lab validated)"] --> B
  OA{"Owner approval: account, region, budget, duration"} --> B
  B --> G{"Phase 9 exit gate"}
```

Order: 9A first; it needs no AWS spending (local private registry, local or KMS-less development signing for tests, hosted CI within plan quota). 9B starts with a preparation session (Terraform modules, policies, `terraform validate`, static checks, cost-estimate request) that needs no AWS credentials, then stops for owner approval before any `plan` against a real account or any `apply`.

Verify before writing code (inspect, do not assume): Phases 3, 5 and 7 **Verified**; 8A SBOM and scanner adapters available; `.github/workflows/` contents and how actions are pinned today; the GitHub plan features actually available for this private repository (environments with required reviewers, artifact attestations), checked in repository settings or GitHub documentation, not assumed; `docs/planning/decisions.md` for any recorded AWS approval (account, region, budget cap, duration, auto-teardown permission). If no approval is recorded, every AWS step is **Blocked** and must be reported as such.

**Separately gated extension 9C (DEC-PAM-11).** The managed cloud execution fleet is [9C](09c-managed-cloud-execution-fleet.md). It builds on 9A (image provenance) and 9B (accounts, Terraform, evidence vault) but is **not** part of the Phase 9 exit gate in section 11: Phase 9 can be Verified, and Phase 10 can start, without it. 9C has its own gate, its own owner approvals for every cloud slice (account, region, scope, duration, spending limit, teardown) and optional evaluations (9C-E) that never block anything. The Phase 9 testbed deploys a generated application; it is not a managed run environment, and a run environment is never a deployment target ([managed execution architecture](../docs/architecture/managed-execution.md), section 2).

## 4. Mandatory reading (phase level)

[CLAUDE.md](../CLAUDE.md) completely (section 9 in full, section 4 Delivery and Identity/signing rows, section 8 evidence vault and CloudTrail, section 12 CI and release rules); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [docs/planning/decisions.md](../docs/planning/decisions.md); [docs/architecture/overview.md](../docs/architecture/overview.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); prompts [05b](05b-git-github-app.md), [07d](07d-idea-to-application-e2e.md), [08a](08a-security-scanning-findings.md).

## 5. Model and effort (phase level)

| Session | Model alias | Effort | Reason | Lower-cost alternative | Escalate when |
|---|---|---|---|---|---|
| 9A | `opus` | `high` | Supply-chain signing, provenance verification and CI permission design | `sonnet` (`sonnet`) at `high` for workflow YAML and documentation after the design is merged | Signing or verification semantics unclear: `opus` at `xhigh` |
| 9B preparation | `opus` | `high` | IAM, KMS, Object Lock and network design | none | IAM or key policy review: `opus` at `xhigh`, or `fable` (`fable`) at `high` if available |
| 9B apply, deploy, teardown | `opus` | `high` | Careful, approval-gated execution with real cost | none | Any unexpected AWS behavior: stop and report |
| Gate review | `opus` | `high` | Independent verification | `sonnet` at `high` | Evidence gaps |

Start with `claude --model opus --effort high`, or `/model opus` and `/effort high`, checking `/effort status`. `opus` needs Claude Code v2.1.280+, `sonnet` v2.1.284+, `fable` v2.1.321+ (`claude update`); Fable is never the default, is selected explicitly and may bill to usage credits; confirm in your own `/model` picker.

## 6. Environment and tooling matrix (phase level)

| Work | Where | Notes |
|---|---|---|
| ForgeDeploy service, signing and verification code | Local macOS | Go per CLAUDE.md module table |
| Private registry for development | Local macOS (an OCI registry container in Docker Compose, pinned by digest, loopback only) | No external registry needed for 9A |
| Release pipeline | GitHub Actions hosted runners within the plan's included minutes | Watch minute usage; macOS runners are not needed; record actual usage |
| Terraform authoring, validation, static checks | Local macOS | Terraform or OpenTofu per the licensing decision below; pinned version and provider lock file |
| AWS plan, apply, deploy, teardown | AWS, only after recorded owner approval | Region and account to be decided (owner) |
| Sensor pre-validation at the testbed commit | Authorized isolated lab `ssh agentforge-lab` | See lab summary below and 9B |
| Coolify VPS | Never | Not a staging host, CI runner or deployment target |

### Authorized isolated Linux lab (sensor pre-validation only)

Operational and validated per owner-provided transcripts (2026-12-06): Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`; 2 vCPU; 2048 MiB RAM (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB disk (24 GB available at inventory); no swap; user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; alias `agentforge-lab`; passphrase-protected key never copied out. Toolchain: GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb), CMake 3.28.3, Ninja 1.11.1, libbpf-dev 1.3.0, bpftool 7.4.0 (libbpf 1.4), readable BTF. Snapshot `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`), restore never automatic. Owner-reported historical reference evidence only: the out-of-repo `ebpf-smoke` experiment passed twice (PID 2693, timestamp 1389410861991 ns; after restart PID 981, timestamp 89864725320 ns); not repository test evidence. Unverified: x86-64 live support, CO-RE relocation, BPF LSM enforcement, nested virtualization. Cloud sessions and hosted CI cannot reach the lab.

Binding SSH workflow (from macOS, owner starting or unlocking the VM when necessary):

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

Rules: start only if stopped, never blindly restart a running guest; if BatchMode fails (locked key or stopped VM), report the blocker and ask the owner, never bypass authentication or host-key checks; validate hostname and the expected checkout of the exact pushed commit before running work; use bounded SSH commands and propagate exit codes; record command, commit SHA and sanitized output; compile as the non-root user with `cmake --build <build-dir> --parallel 1` (at most 2 if measured memory permits); privileged steps need explicit scoped authorization and an owner-entered sudo password in an interactive terminal, never captured, never passwordless sudo; shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'`, then verify with `VBoxManage list runningvms`.

**Lab cleanup and export checklist:** stop synthetic workloads; detach probes and verify none remain (owner-run listing compared with the pre-test state); remove fixtures and temporary credentials; export sanitized reports with integrity manifests to approved private storage (no raw telemetry or large dumps in Git); record commit SHA, architecture, kernel, toolchain versions, workload configuration, outcomes and limitations (compute any digest from real data, never invent one); power off when idle with approval and verify state; no snapshot creation, restore or deletion without owner approval. Subphase details are in [09b-aws-testbed-staging-evidence.md](09b-aws-testbed-staging-evidence.md) section 6.

**Architecture note for the testbed:** the lab has verified ARM64 only. An ARM64 (Graviton) EC2 instance keeps the sensor on a verified architecture and kernel family (kernel and BTF still differ and must be verified on the instance); an x86-64 instance would be the first x86-64 live sensor run and must be labeled and treated as a new, unverified target. The choice is an owner decision recorded before apply.

## 7. Phase scope and exclusions

In scope: 9A build-once pipeline, image and artifact digests, signing, SBOM, in-toto/SLSA provenance, verification policy, private registry (local now, ECR in 9B), GitHub Actions hardening with OIDC and pinned actions, ForgeDeploy domain and promotion by digest, deployment plan templates for generated apps; 9B Terraform remote state, EC2 testbed, staging deployment with approvals, health and smoke checks, rollback by digest, CloudTrail with digest validation, CloudTrail ingestion into evidence, S3 Object Lock evidence vault with approved retention, separate evidence account and KMS design, runtime telemetry from the testbed, budget alerts, tags, idle teardown.

Excluded: production deployment (requires a later, separate owner policy); EKS, Argo CD and gVisor (only after coverage and isolation testing, and Kubernetes need); CloudFront, WAF, RDS, NAT gateways and HA or DR (target architecture documented, not built, unless the owner approves in the budget); public endpoints; multi-region; Coolify host of any kind; public release of artifacts (Phase 14D).

## 8. Phase-wide architecture and contracts

```mermaid
flowchart LR
  PR["Approved, merged commit"] --> CI["GitHub Actions: build once"]
  CI --> DG["Image digest + SBOM + provenance"]
  DG --> SG["Signature and attestations"]
  SG --> REG["Private registry (local, then ECR)"]
  REG --> FD["ForgeDeploy: plan, approval, promote by digest"]
  FD --> ST["Staging on EC2 testbed"]
  ST --> HC["Health and smoke checks"]
  HC -->|"fail"| RB["Rollback to previous digest"]
  ST --> RT["Runtime telemetry and sensor evidence"]
  CT["CloudTrail + digest validation"] --> EV["Evidence ingestion"]
  RT --> EV
  FD --> EV
  EV --> VA["Evidence vault (Object Lock, approved retention)"]
```

- **ForgeDeploy** (`services/deployment/`, Go): environments, deployment plans, approvals through 5A, promotion by digest, rollout, checks, rollback, Terraform plan handling, cost estimate references, records and evidence. Customer-project deployments run in ForgeRuntime workspaces with tenant-scoped credentials; the AgentForge control-plane release pipeline runs in this repository's GitHub Actions. They never share credentials.
- **Deployment plan state machine (phase-wide contract):**

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> planned : plan computed (diff, Terraform plan hash, cost reference, risk)
  planned --> awaiting_approval
  awaiting_approval --> approved : environment approval bound to plan digest
  awaiting_approval --> rejected
  approved --> expired : approval TTL elapsed
  approved --> deploying
  deploying --> verifying
  verifying --> succeeded : health and smoke checks pass
  verifying --> failed
  failed --> rolling_back
  rolling_back --> rolled_back
  draft --> cancelled
  planned --> cancelled
```

- Environments: `local-preview` (Phase 7), `testbed` and `staging` (9B), `production` defined but disabled by policy.

## 9. Phase-wide security, privacy and trust boundaries

Account and network boundaries between control, execution, production and evidence; no public databases; restricted egress; short-lived credentials only (no long-lived AWS access keys anywhere); least-privilege IAM per role (plan, apply, deploy, evidence writer, evidence reader, break-glass); Terraform state encrypted, locked and access-scoped; signing keys in KMS or a controlled store, never in source or client apps; credentials never cross tenant boundaries; deployments verify signatures and provenance before running anything; separation between evidence writers and admin or deployment identities.

## 10. Phase-wide evidence and audit impacts

Record for every deployment: tenant, project, environment, artifact digest, signature and attestation references, SBOM digest, Terraform plan hash, approval IDs, cloud request IDs, health and smoke results, rollback lineage. CloudTrail is an independent audit source; digest validation results and coverage (event selectors, regions, gaps) are evidence. The evidence vault is not normal application log storage and is never sampled.

## 11. Phase exit gate (CLAUDE.md section 11, verbatim in substance)

**Build and deliver:** build provenance, private registry, Terraform EC2 testbed, authorized staging deployment, CloudTrail validation, protected vault, runtime telemetry; EKS/gVisor only after coverage and isolation testing.

**Exit gate:** approved code → signed artifact → staging → runtime evidence chain; independent cloud audit, rollback, cost and teardown checks; no prod deployment by default.

Gate checklist (real evidence, PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, under `docs/evidence/phase-9/` or the session protocol's location):

- [ ] 9A and 9B acceptance criteria met; PRs merged with recorded merge SHAs.
- [ ] Owner approval record exists for account, region, scope, duration and budget cap before the first apply; reviewed Terraform plan hash matches the applied plan.
- [ ] A merged commit is built once; the deployed digest equals the built digest; signature and provenance verify against policy before deployment; SBOM attached.
- [ ] Staging deployment approved, health and smoke checks pass; a forced failure triggers rollback by digest, verified.
- [ ] Runtime evidence from staging (sensor and telemetry inputs) is linked to the deployment, artifact digest and source commit, with coverage gaps stated.
- [ ] CloudTrail digest validation actually executed for the test window with results recorded; CloudTrail events correlated with deployment records.
- [ ] Evidence vault configured with the approved Object Lock mode and retention (or explicitly not enabled, with reason, if the owner did not approve retention).
- [ ] Budget alerts and required tags verified; actual cost recorded from AWS billing data, not estimated as fact.
- [ ] Teardown executed and verified (no tagged resources left except approved retained ones such as a locked vault); no production deployment occurred.
- [ ] Docs, runbooks, ADRs, traceability and changelog updated; owner review recorded.

## 12. Ordered implementation across subphases

1. 9A: signing and provenance ADR, local registry, build-once workflow, signing, SBOM, provenance, verification policy, ForgeDeploy domain, promotion by digest locally, deployment plan templates.
2. 9B preparation (no AWS): Terraform modules, IAM and key policies, Object Lock design, evidence account and KMS design document, CloudTrail validator, runbooks, static checks, owner approval request with the inputs the owner needs.
3. 9B gated: state backend bootstrap, testbed apply, staging deploy, checks, rollback test, CloudTrail validation, vault test, telemetry, budget and tag verification, teardown.
4. Gate review session.

## 13. Phase-wide failure handling

Applies are never retried blindly: after a failed or interrupted apply, run `plan` again, review the difference, and get approval for the corrective plan. Deployments are idempotent by `(environment, digest, plan digest)`. Unknown deployment outcomes are reconciled from the target's actual state before any retry. Rollback targets are always previously verified digests. Teardown is verified by state listing and tag-based resource search. Any failure that could leave paid resources running is reported immediately with the resource list.

## 14. Phase test strategy

Unit tests for plan state machine, policy evaluation, digest promotion and CloudTrail digest-chain verification (with AWS documentation examples or self-generated fixtures signed by a test key); integration tests with the local registry and Compose; workflow linting and permission checks; Terraform `validate`, formatting and static analysis; gated live tests in AWS with recorded outputs. Label local, CI and AWS results separately.

## 15. Reproducible commands (placeholders until tools exist)

```bash
(cd services/deployment && go test -race ./...)
docker compose -f infrastructure/docker/compose.dev.yml --profile registry up -d   # placeholder
terraform -chdir=infrastructure/terraform/envs/testbed init -backend=false && terraform -chdir=infrastructure/terraform/envs/testbed validate
forge deploy plan --env staging --artifact <digest>      # placeholder
forge deploy rollback --env staging --to <digest>        # placeholder
```

## 16. CI, documentation and traceability

Each PR updates `docs/traceability/matrix.md` (DEP, EVD, FOR, REL IDs), `docs/architecture/overview.md` (target AWS architecture and testbed subset), `docs/operations/` runbooks (apply, deploy, rollback, teardown, CloudTrail validation), `docs/security/threat-model.md`, ADRs (signing mode and provenance format; registry; Terraform or OpenTofu; testbed topology; evidence account and KMS), `docs/planning/decisions.md` (owner approvals), `docs/planning/current.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`.

## 17. Definition of done (phase)

All section 11 items PASS with real evidence, or are BLOCKED only because the owner has not approved AWS spending (recorded, with all non-AWS work complete); no unresolved critical findings; status **Verified** only after the gate review.

## 18. Review, rollback and known limitations

Infrastructure changes roll back through reviewed plans, never manual console edits. Known limitations: single region; testbed is not production; HA and DR untested; EKS and gVisor deferred; Object Lock in compliance mode is irreversible until retention expires and is not used in the testbed without explicit approval; sensor coverage on the testbed depends on instance architecture and kernel verification.

## 19. Open owner decisions (record in docs/planning/decisions.md)

AWS account structure and region; monthly budget cap and alert thresholds; testbed duration and whether automatic teardown may execute without a further prompt; instance architecture (ARM64 recommended for sensor continuity); Terraform (Business Source License) versus OpenTofu (MPL-2.0) for customer-facing ForgeDeploy use, which needs legal review before ForgeDeploy runs IaC for customers; signing mode (KMS-backed Cosign key recommended; public keyless Sigstore records signing identity, including repository name, in a public transparency log and needs explicit approval); registry choice beyond development (ECR recommended; GitHub Container Registry only with approval given the "no GitHub Packages release" policy); Object Lock mode and retention for the testbed; CloudTrail data events (additional charges); separate evidence account creation; human AWS access method; staging access path (Systems Manager port forwarding recommended over any inbound rule).

## 20. Git delivery

Branches such as `feat/forgedeploy-build-provenance`, `feat/aws-testbed-terraform`, `ops/aws-testbed-apply-<date>`, `docs/phase-9-gate-review`. Use the PR template. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. The merge authorization does not authorize AWS spending, production deployment or credential access; those need the separate owner approval above. Stop at the phase boundary.

## 21. Completion and handoff report

Record `docs/planning/handoffs/<date>-phase-9-gate.md` and update `docs/planning/current.md`: gate checklist with evidence paths, approval references, plan hashes, digests, verification outputs, CloudTrail validation output, actual cost data source and figures as reported by AWS, teardown verification, PR URLs and merge SHAs, open owner decisions, known issues, recommended model and effort for Phase 10A, and the exact next-session instruction.

## 22. Session start instruction

Subphases start from their own files. For the gate review session, Daniel pastes:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/09-forgedeploy-cloud-infrastructure.md completely. Execute only the Phase 9 exit-gate review: verify 9A and 9B are merged and their evidence is real, re-verify signatures, CloudTrail validation and teardown state (AWS steps only within my recorded approval), merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
