# 9B: AWS testbed, staging, CloudTrail and evidence vault

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS, and no deployment to it; **no AWS resource creation, `terraform apply`, or paid service use until Daniel's explicit approval of account, region, scope, duration and budget cap is recorded in `docs/planning/decisions.md`**; every apply follows a Terraform plan that Daniel has reviewed, with the plan hash recorded; no production deployment; no public endpoints or public deployment; no long-lived AWS access keys anywhere; no real secrets in chat, code, fixtures, logs, Terraform state in Git or CI; no fabricated plans, prices, costs, digests, validation results, test results, CI results, merges or completion claims. Prices come only from AWS tools or the owner. S3 Object Lock compliance mode is never enabled in the testbed without explicit written approval because it cannot be undone before retention expires.

## 1. Header

| Field | Value |
|---|---|
| ID | 9B |
| Title | AWS testbed, staging, CloudTrail, evidence vault |
| Status | **Planned** (AWS steps **Blocked** until owner approval is recorded) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | 9, read [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md) first |
| Prerequisites | 9A merged (build once, signing interfaces, provenance, verification policy, ForgeDeploy domain, templates); 2B (evidence ingestion, vault interface, custody); 8B (legal hold workflow); 7D (generated test app); Phase 1 sensor verified in the lab (for runtime evidence); owner approval record for AWS |
| Estimated sessions | 3 to 4: session 1 preparation without AWS access (stops for approval); session 2 bootstrap, plan review, apply, release pipeline, staging deploy and rollback; session 3 CloudTrail validation, vault, runtime evidence, evidence chain; session 4 budget, tag and teardown verification (may merge into session 3) |
| Environment class | Local macOS; Cloud (AWS after approval; GitHub Actions with OIDC); authorized isolated Linux lab for sensor pre-validation at the testbed commit |
| Requirement areas | FR-DEP-\*, NFR-DEP-\*, FR-EVD-\*, FR-FOR-\*, FR-OBS-\* (runtime telemetry inputs), SEC-\*, PRV-\* |

## 2. Objective and outcome

Prove the deployment and evidence chain in a real, small, approved AWS environment, then tear it down. When 9B is done:

- Terraform remote state is encrypted, locked and access-scoped; every apply followed an owner-reviewed plan with a recorded hash.
- A low-cost EC2 testbed exists only within the approved budget and duration, with IMDSv2, encrypted volumes, no inbound management ports, Systems Manager access, required tags and budget alerts.
- The release pipeline pushes to a private ECR repository and signs with a KMS-backed key using GitHub Actions OIDC short-lived credentials; ForgeDeploy deploys the approved, signed digest of the 7D test app (and optionally one AgentForge service) to staging with environment approval, health and smoke checks, and a demonstrated rollback by digest.
- CloudTrail runs with log file validation, and digest validation is actually executed for the test window; CloudTrail events are ingested as independent audit evidence and correlated with deployment records.
- An S3 evidence vault with Object Lock (only with the approved mode and retention), versioning and a dedicated KMS key receives evidence objects; legal hold works; a separate evidence account and KMS design is documented for the enterprise target.
- Runtime evidence from staging (ForgeSensor where the instance architecture and kernel load it, plus deployment and health events) links to the artifact digest and source commit, with gaps stated.
- Actual cost is read from AWS billing data, idle teardown works, and teardown is verified.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
  A9["9A provenance, signing, ForgeDeploy"] --> P1["Session 1: preparation (no AWS)"]
  P1 --> OA{"Owner approval recorded?"}
  OA -->|"no"| STOP["Stop: AWS steps BLOCKED"]
  OA -->|"yes"| S2["Session 2: bootstrap, plan review, apply, deploy, rollback"]
  LAB["Lab: sensor pre-validation at the same commit"] --> S3
  S2 --> S3["Session 3: CloudTrail validation, vault, runtime evidence"]
  S3 --> S4["Session 4: cost, tags, teardown verification"]
  S4 --> G{"Phase 9 exit gate"}
```

Verify before doing anything:

1. 9A handoff: build workflow, verification policy, `Signer` interfaces, templates, merge SHAs.
2. `docs/planning/decisions.md` contains an approval with: approver, date, AWS account, region, allowed modules and resources, monthly budget cap and alert thresholds, expiry date, automatic teardown permission (yes or no), Object Lock mode and retention (or "not enabled"), CloudTrail data events (yes or no), instance architecture and type, human access method. Missing fields mean the related step is **Blocked**.
3. Local tools and versions: Terraform or OpenTofu per the licensing decision, AWS CLI v2, Session Manager plugin (installing any of these on the Mac needs owner approval), Cosign, Docker.
4. The Phase 1 and 2C lab records for the sensor commit, and whether a container image or package of the sensor exists from 9A.
5. Never use the Coolify host as a substitute for anything here.

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 9, section 8 evidence vault and CloudTrail bullets, section 4 Delivery row and lab sections, section 12 database, CI and observability rules); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [docs/planning/decisions.md](../docs/planning/decisions.md); [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md); [09a-build-provenance-registry.md](09a-build-provenance-registry.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md). AWS documentation to read at implementation time: CloudTrail log file integrity validation (https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-intro.html), S3 Object Lock (https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html), IAM OIDC for GitHub Actions, EC2 IMDSv2, Systems Manager Session Manager, AWS Budgets, KMS key policies.

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high`; `xhigh` for the IAM, KMS key policy and bucket policy review in session 1 |
| Reason | Cloud IAM, key and retention policies have security, cost and irreversibility consequences |
| Lower-cost alternative | `sonnet` at `high` for runbooks and documentation only; not for policy or apply sessions |
| Escalation triggers | Any policy that grants wildcard actions or resources, any irreversible setting, any unexpected resource in a plan, or unexpected cost: stop and ask the owner; for a policy design review use `fable` at `high` if available, otherwise `opus` at `xhigh` |
| Start | `claude --model opus --effort high` (or `--effort xhigh` for the policy review), or `/model opus` then `/effort high`; confirm with `/effort status` |

`opus` requires Claude Code v2.1.280+; `fable` v2.1.321+, never the default, may bill to usage credits. Confirm in your own `/model` picker. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and tooling matrix

| Step | Environment | Notes |
|---|---|---|
| Terraform modules, policies, validators, runbooks | Local macOS, no AWS credentials | `init -backend=false`, `validate`, formatting, static analysis (for example tflint or Checkov; verify licenses) |
| CloudTrail digest-chain verifier | Local macOS | Go in `services/deployment/` or `services/evidence-api/` per module ownership; fixtures signed with a test key |
| Plan, apply, deploy, validation, teardown | AWS account and region from the approval record | Short-lived credentials only: owner SSO session or role assumption with MFA for humans; GitHub OIDC for the release pipeline |
| Release pipeline push and sign | GitHub Actions hosted runners with OIDC to AWS | Gated by the approval variable set by the owner |
| Sensor pre-validation | Authorized isolated lab, exact commit | See lab block |
| Coolify VPS | Never | Excluded |

### Authorized isolated Linux lab (sensor pre-validation)

Operational and validated per owner-provided transcripts (2026-12-06):

| Item | Observed baseline |
|---|---|
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, VirtualBox on Daniel's M2 Mac (8 GiB) |
| Resources | 2 vCPU; 2048 MiB RAM (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB dynamically allocated disk (24 GB available at inventory); no swap |
| Access | Non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS alias `agentforge-lab`; passphrase-protected key never copied to the guest, repository or cloud |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb); CMake 3.28.3; Ninja 1.11.1; libbpf development package 1.3.0; bpftool 7.4.0 (libbpf 1.4); readable kernel BTF |
| Probed capabilities | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array, ringbuf maps; inode_storage unavailable; uprobe configuration enabled, attachment not proven |
| Snapshot | `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`, powered off; restore never automatic, not yet exercised |

**Owner-reported historical reference evidence (not repository test evidence):** the out-of-repo `~/agentforge-lab-tests/ebpf-smoke/` experiment reported `ALL SMOKE TESTS PASSED` twice: PID 2693 with monotonic timestamp 1389410861991 ns, then after restart PID 981 with timestamp 89864725320 ns. Illustrative only; not proof that the AgentForge sensor works.

**Unverified:** x86-64 live support, CO-RE relocation across kernels, active BPF LSM enforcement, nested virtualization, other hooks, load and long-running tests. **Running the sensor on EC2 is the first test on a kernel other than the lab's.** The EC2 kernel and BTF differ from `6.8.0-155-generic`; CO-RE relocation is unverified; an x86-64 instance would also be the first x86-64 live run. If the sensor fails to load or attach on EC2, record **Blocked** with the error and continue with the other runtime evidence; never substitute synthetic events.

Binding SSH workflow:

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

Rules: start only if stopped, never blindly restart; on BatchMode failure report the blocker and ask the owner, never bypass authentication or host-key checks; validate hostname and the exact pushed commit; bounded commands with propagated exit codes; record command, commit SHA and sanitized output; non-root builds with `cmake --build <build-dir> --parallel 1` (at most 2 if measured); privileged loader runs only with explicit authorization and an owner-entered sudo password in `ssh -t`, never captured; approved shutdown with `ssh -t agentforge-lab 'sudo poweroff'` and verification with `VBoxManage list runningvms`. **Resource budget:** do not run the lab together with large local Docker builds or the full local stack on the 8 GiB Mac. **Cleanup and export:** stop workloads, verify probe detach (owner-run listing compared with the pre-test state), remove fixtures and temporary credentials, export sanitized results with hashes recorded on both sides, record commit, kernel, architecture and toolchain, power off when idle with approval, no snapshot changes without owner approval. Cloud sessions and hosted CI cannot reach the lab.

## 7. Scope and explicit exclusions

In scope: Terraform layout and modules (state backend, KMS keys, network, GitHub OIDC roles, ECR, EC2 testbed, CloudTrail, evidence vault, budgets, tagging); owner approval request and record; plan review procedure with plan hash; apply; release pipeline push and KMS signing; ForgeDeploy `ssm` executor for staging; environment approvals; health and smoke checks; rollback by digest; CloudTrail validation (AWS CLI and own verifier) and ingestion; evidence vault with Object Lock and legal hold test; separate evidence account and KMS design document; runtime evidence from staging; cost recording; idle teardown and verified teardown; runbooks.

Excluded: production environment; EKS, Argo CD, gVisor; RDS, CloudFront, WAF, NAT gateways, VPC interface endpoints and multi-region (documented in the target architecture, built only if the owner adds them to the approved scope); creating AWS Organizations accounts (design only unless separately approved); public DNS or public endpoints; any use of the Coolify host.

## 8. Architecture and module boundaries

```mermaid
flowchart LR
  subgraph GH["GitHub"]
    WF["Release workflow (OIDC)"]
  end
  subgraph AWS["Testbed account and approved region"]
    ECR["ECR (immutable tags)"]
    KMSS["KMS signing key (asymmetric)"]
    EC2["EC2 testbed: Docker, staging app, sensor (if supported)"]
    CT["CloudTrail (log file validation)"]
    CTB[("CloudTrail bucket")]
    VAULT[("Evidence vault: Object Lock, KMS")]
    BUD["Budgets and alerts"]
  end
  subgraph MAC["Daniel's Mac"]
    FD["ForgeDeploy + control plane"]
    ING["Evidence ingestion and CloudTrail verifier"]
  end
  WF -->|"push digest, sign"| ECR
  WF --> KMSS
  FD -->|"SSM send-command (deploy role)"| EC2
  EC2 -->|"pull by digest, verify"| ECR
  EC2 -->|"evidence objects (writer role)"| VAULT
  CT --> CTB
  ING -->|"read logs and digests"| CTB
  ING -->|"evidence records"| VAULT
```

Terraform layout (`infrastructure/terraform/`): `versions.tf` (pinned Terraform or OpenTofu and provider versions; commit `.terraform.lock.hcl`), `modules/state-backend/`, `modules/kms/`, `modules/network/`, `modules/iam-github-oidc/`, `modules/ecr/`, `modules/ec2-testbed/`, `modules/cloudtrail/`, `modules/evidence-vault/`, `modules/budgets/`, `envs/bootstrap/` (local state, creates the backend, then migrates), `envs/testbed/`. Variables with account-specific values live in an ignored `*.auto.tfvars`; `.tfvars.example` shows placeholders. Runbooks in `docs/operations/aws-testbed.md`. Design document `docs/architecture/aws-evidence-account.md`.

Key design choices (record in an ADR, next free number, "AWS testbed topology and evidence vault"):

- **Network:** one VPC, one subnet, a security group with **no inbound rules**, egress limited to TCP 443 (port-level only; host-level egress filtering would need paid components and is a documented limitation); access through Systems Manager Session Manager and port forwarding, never SSH from the internet. Public IPv4 addresses and any NAT or endpoint options carry charges; the owner chooses within the budget.
- **Instance:** image chosen from the vendor's published, pinned image ID (Ubuntu 24.04 LTS keeps parity with the lab), architecture per approval (ARM64 recommended), IMDSv2 required with hop limit 1 so containers cannot reach instance credentials, encrypted root volume, minimal instance profile (ECR pull, Systems Manager core, evidence writer only), CloudWatch alarm that stops the instance after a sustained idle period.
- **Identity:** GitHub OIDC provider with roles whose trust policy pins `aud` to `sts.amazonaws.com` and `sub` to this repository and the specific GitHub environment; separate roles for `plan` (read-only), `apply` (scoped to tagged resources and listed services), `release` (ECR push and `kms:Sign` on the signing key only), `deploy` (Systems Manager send-command on tagged instances only), `evidence-writer` (put objects into the vault only), `evidence-reader` (get objects, used by the case service), `break-glass` (governance bypass, MFA required, use recorded). Role session names carry the ForgeDeploy run ID or plan digest prefix so CloudTrail events correlate deterministically.
- **Keys:** separate KMS keys for state, evidence and signing (asymmetric, sign and verify); key administrators distinct from key users; rotation where supported for symmetric keys; deletion waiting period at the maximum the owner accepts.
- **State backend:** S3 with versioning, SSE-KMS, public access block, TLS-only bucket policy and locking (S3-native lock file where the pinned version supports it, otherwise a DynamoDB lock table; verify in the documentation for the pinned version).
- **CloudTrail:** a trail for management events (read and write) with log file validation enabled, delivering to a dedicated bucket with restricted policy and KMS; data events only if approved.
- **Evidence vault:** bucket created with Object Lock enabled, versioning, default retention in the approved mode and period (recommended for the testbed: governance mode, the shortest period that exercises the feature, for example one day), SSE-KMS with the evidence key, policy denying non-TLS access, unencrypted puts and governance bypass for every principal except `break-glass`.
- **Budgets and tags:** monthly cost budget with the approved cap and notification thresholds to an owner address supplied through ignored variables; provider `default_tags` with `agentforge:project`, `agentforge:environment`, `agentforge:phase`, `agentforge:owner`, `agentforge:expires-at`, `agentforge:managed-by`.

## 9. Functional and nonfunctional requirements

| Key | Area | Requirement |
|---|---|---|
| 9B-F01 | FR-DEP | Approval gate: tooling refuses `plan` against a real account and `apply` unless the approval record is present and unexpired; refusal is recorded |
| 9B-F02 | FR-DEP | Plan review: `terraform plan -out` file, human-readable and JSON renderings, SHA-256 of the plan file recorded; apply uses exactly that plan file; the owner's review of that hash is recorded |
| 9B-F03 | FR-DEP | Remote state encrypted, versioned, locked, access-scoped to `plan` and `apply` roles |
| 9B-F04 | FR-DEP | EC2 testbed per section 8 design with required tags, IMDSv2, encryption and no inbound rules |
| 9B-F05 | FR-DEP | Release pipeline: OIDC role assumption, push to ECR by digest with immutable tags, KMS signing of digest and attestations, promotion copies signatures and attestations |
| 9B-F06 | FR-DEP | Staging deployment through ForgeDeploy: plan, environment approval bound to plan digest, Systems Manager executor runs a reviewed fixed script with the digest as parameter, on-instance signature verification before run, health checks (`/healthz`, `/readyz` or template-defined), smoke tests through port forwarding |
| 9B-F07 | FR-DEP | Rollback by digest to the previous verified digest, triggered by a forced failing release and verified |
| 9B-F08 | FR-EVD | CloudTrail validation executed with `aws cloudtrail validate-logs` and with the AgentForge verifier for the same window; results compared and recorded |
| 9B-F09 | FR-EVD | CloudTrail ingestion as `cloud_audit` evidence with event ID, request ID, event time, principal ARN and session name, event source and name, resources; correlation with deployment records via role session names and request IDs |
| 9B-F10 | FR-FOR | Evidence vault writes with Object Lock retention as approved; legal hold set and released on a synthetic object through the 8B workflow; deletion of a locked version is refused and recorded |
| 9B-F11 | FR-EVD | Runtime evidence from staging: deployment and health events always; ForgeSensor process events scoped to staging containers where the sensor loads; gaps recorded |
| 9B-F12 | FR-DEP | Cost: budget alerts verified as configured; actual cost read from AWS billing data for the test window and recorded with the data source and timestamp |
| 9B-F13 | FR-DEP | Idle teardown: CloudWatch idle stop alarm; at `expires-at`, a destroy plan is produced and the owner notified; destroy executes automatically only if the approval allows it; vault and state retention respected |
| 9B-F14 | FR-DEP | Teardown verification: state listing and tag-based resource search show only approved retained resources; CloudTrail search for resources created by the apply role that are not in state |
| 9B-F15 | FR-DEP | Separate evidence account and KMS design document for the enterprise target, including account boundaries, cross-account write-only paths, key policy separation and guardrails against disabling CloudTrail or changing retention |

| Key | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 9B-N01 | SEC | IAM policy review: zero `"Action": "*"` or `"Resource": "*"` grants except where AWS requires `*` for a specific read action, each justified in the ADR |
| 9B-N02 | SEC | No long-lived access keys exist for any AgentForge principal (IAM credential report or equivalent check recorded) |
| 9B-N03 | NFR-DEP | 100% of taggable resources in the plan carry the required tags (checked from `terraform show -json`) |
| 9B-N04 | NFR-DEP | Deployed digest equals the signed, verified digest for every deployment (asserted on the instance) |
| 9B-N05 | NFR-DEP | Rollback completes and health checks pass again within a measured time, recorded (target: under 5 minutes) |
| 9B-N06 | NFR-EVD | CloudTrail validation reports for the test window recorded, including any missing or invalid digest files and the reason |
| 9B-N07 | NFR-DEP | Actual cost for the testbed window stays within the approved cap; if a budget alert fires, the session stops and reports |

## 10. Contracts, domain models, serialization and versioning

ForgeDeploy additions in `packages/contracts/src/deploy/`: `EnvironmentTarget {environment, provider: "aws", accountRef, region, executor: "ssm", instanceSelectorTags}`, `TerraformPlanRecord {planId, envDir, planFileSha256, jsonSha256, renderedSummaryArtifactId, createdBy, reviewedBy?, reviewedAt?, approvalId?, appliedAt?, applyRunId?}`, `CloudAuditEvidence` mapping (CloudTrail record fields to the evidence envelope, keeping the raw log object reference and digest), `TeardownRecord {expiresAt, destroyPlanSha256, executedBy, verifiedAt, retainedResources[]}`. The approval record format in `docs/planning/decisions.md`:

```markdown
### AWS testbed approval (Phase 9B)
- Approved by / date:
- Account (reference) and region:
- Allowed modules and resources:
- Monthly budget cap and alert thresholds:
- Expiry date (agentforge:expires-at):
- Automatic teardown permitted: yes | no
- Object Lock mode and retention: governance <days> | not enabled
- CloudTrail data events: yes | no
- Instance architecture and type:
- Human access method:
```

The CloudTrail verifier implements the documented digest-file scheme (digest file hashes and signatures chained through previous-digest references, public keys obtained through the documented API) and reports per file: `valid`, `invalid`, `missing`, `not_yet_delivered`. Versioning: verifier output schema versioned; Terraform module versions tagged in Git; provider versions changed only through reviewed lock file updates.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Workflow from a fork or another repository assumes the AWS role | OIDC trust conditions on `aud`, `sub`, environment | Trust policy unit check; failed assumption from a non-matching ref recorded |
| Tampering | Unsigned or different image deployed | On-instance verification, digest-only pulls, immutable ECR tags | Unsigned digest refused |
| Tampering | CloudTrail logs altered or deleted | Log file validation, restricted bucket policy, KMS, independent verification | Validation report; altered fixture detected by own verifier |
| Repudiation | Unclear who changed infrastructure | CloudTrail with role session names carrying plan or run IDs | Correlation report |
| Information disclosure | Containers obtain instance credentials | IMDSv2 hop limit 1; no credentials passed to app containers | In-container credential fetch fails |
| Information disclosure | Evidence readable by deployers | Separate writer and reader roles, KMS key policy separation | Deploy role read attempt denied |
| Denial of service (cost) | Runaway spend | Budget alerts, approved cap, idle stop alarm, expiry and teardown | Alert configuration verified; teardown verified |
| Elevation of privilege | Apply role modifies IAM beyond scope | Permission boundaries and scoped apply policy | Policy review, plan review |

Privacy: CloudTrail records include source IP addresses and principal identities; minimize what is copied into evidence metadata to what investigations need, keep raw logs in the restricted bucket, apply retention, and record the redaction policy version.

## 12. Evidence, audit and forensic impacts

This slice adds the first independent cloud audit source. Evidence records: plan hash, approval, apply run ID, ECR push and signing events, deployment plan and approval, Systems Manager command IDs, health and smoke results, rollback lineage, CloudTrail validation results and coverage (trail, regions, event selectors, missing digests), vault object versions and retention settings, legal hold events, sensor coverage on the instance. Correlations are labeled `observed`, `corroborated`, `inferred` or `unknown` per the 8B rules. The local development vault and the testbed vault keep separate, explicitly different guarantees.

## 13. Ordered implementation steps and target file layout

**Session 1 (no AWS access):**

1. ADR "AWS testbed topology and evidence vault"; owner decision list from the phase overview.
2. Terraform modules and environments; `.tfvars.example`; `init -backend=false`, `validate`, formatting, static analysis.
3. IAM, KMS and bucket policies with the 9B-N01 review; trust policies for OIDC.
4. Tag checker script reading `terraform show -json`; approval gate check script used by ForgeDeploy and runbooks.
5. CloudTrail verifier with fixtures signed by a test key that mirror the documented format (labeled as synthetic fixtures).
6. ForgeDeploy `ssm` executor and fixed deploy script (reviewed, parameterized only by digest and template config).
7. `docs/architecture/aws-evidence-account.md`, `docs/operations/aws-testbed.md` runbooks (bootstrap, plan review, apply, deploy, rollback, validation, teardown, break-glass).
8. Resource list for owner pricing (no invented prices) and the approval request; sensor pre-validation in the lab at the testbed commit if planned.
9. **Stop.** Report that AWS steps are Blocked pending approval, unless the approval record already exists.

**Session 2 (approved):** bootstrap state backend (plan, owner review, apply, migrate state); testbed plan, owner review of the recorded hash, apply; set the GitHub approval variable (owner action) and run the release workflow to push and sign; ForgeDeploy staging deploy with environment approval; health and smoke checks; forced failing release and rollback by digest.

**Session 3:** wait for CloudTrail digest delivery (AWS documents periodic, roughly hourly, delivery; verify), run both validators, ingest CloudTrail, correlate with deployment records; vault writes, legal hold test, locked deletion refusal; runtime evidence from staging including the sensor attempt; evidence chain report.

**Session 4 (or end of 3):** budget alert verification, actual cost from billing data, teardown (automatic only if approved, otherwise owner-confirmed destroy plan), teardown verification, retained-resource list and the date the vault retention ends.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Never retry an apply blindly: after any error, run a fresh plan, review the difference, and get approval for the corrective plan. Use `force-unlock` only with owner approval after confirming no apply is running. Deployments are idempotent by `(environment, digest, plan digest)`; unknown outcomes are reconciled by querying the instance's running container digest before any retry. Systems Manager commands have timeouts; a timed-out deploy is reconciled, not repeated. CloudTrail ingestion is idempotent by event ID; `not_yet_delivered` digests are rechecked later, not reported as invalid. Teardown order: compute and network, then ECR images (after recording digests), then CloudTrail if approved, then the vault only after retention expires, then the state backend last with owner confirmation. If anything could leave paid resources running, report the resource list immediately.

## 15. Test plan

Label results: local (no AWS), CI, AWS live, lab.

- **Local:** Terraform validate and static analysis; policy review checks (no wildcards, trust conditions present); tag checker on a fixture plan JSON; approval gate script refuses without a record; CloudTrail verifier against synthetic fixtures (valid chain, altered log, missing digest, broken previous-digest link); `ssm` executor unit tests with a fake.
- **AWS live (approved):** OIDC assumption from the main-branch release environment succeeds and from a non-matching ref fails; push and sign; unsigned digest refused on the instance; staging deploy, health and smoke checks; forced failure and rollback; in-container credential fetch fails (IMDS hop limit); deploy role cannot read the vault; locked object version deletion refused; legal hold set and released; CloudTrail validation with both tools; correlation of deployment records to CloudTrail events via session names; budget configuration present; teardown verification.
- **Lab:** sensor build and repository smoke test at the testbed commit on ARM64 Ubuntu 24.04 before deploying it to EC2.
- **Recording:** every command, exit code, request ID and output summary stored under `docs/evidence/phase-9/` with secrets and account-specific values redacted as the runbook specifies.

## 16. Reproducible commands

Placeholders and flags to verify against the installed versions and the AWS documentation.

```bash
# Session 1 (no AWS)
terraform -chdir=infrastructure/terraform/envs/testbed init -backend=false
terraform -chdir=infrastructure/terraform/envs/testbed validate
terraform fmt -check -recursive infrastructure/terraform
<tag-checker> infrastructure/terraform/fixtures/plan.json          # placeholder
(cd services/deployment && go test ./internal/cloudtrail/...)       # placeholder path
# Session 2+ (only with the approval record and owner-provided short-lived credentials)
terraform -chdir=infrastructure/terraform/envs/testbed plan -out=build/tf/testbed.tfplan
terraform -chdir=infrastructure/terraform/envs/testbed show -json build/tf/testbed.tfplan > build/tf/testbed.plan.json
shasum -a 256 build/tf/testbed.tfplan build/tf/testbed.plan.json
terraform -chdir=infrastructure/terraform/envs/testbed apply build/tf/testbed.tfplan     # after owner review of the hash
forge deploy plan --env staging --artifact <ecr-repo>@sha256:<digest>                     # placeholder
forge deploy approve <plan-id>                                                            # placeholder; human approval
aws ssm start-session --target <instance-id> --document-name AWS-StartPortForwardingSession --parameters 'portNumber=<app-port>,localPortNumber=<local-port>'
aws cloudtrail validate-logs --trail-arn <trail-arn> --start-time <iso-start> --end-time <iso-end> --verbose
forge evidence cloudtrail verify --bucket <ct-bucket> --start <iso-start> --end <iso-end>   # placeholder, own verifier
aws resourcegroupstaggingapi get-resources --tag-filters Key=agentforge:environment,Values=testbed
terraform -chdir=infrastructure/terraform/envs/testbed plan -destroy -out=build/tf/destroy.tfplan
```

## 17. CI, documentation and traceability updates

CI: Terraform formatting and validation (no backend), static analysis, policy and tag checks on fixture plans, verifier tests; the gated release job runs only with the owner-set approval variable. Docs: ADR; `docs/architecture/aws-evidence-account.md`; `docs/architecture/overview.md` (target AWS architecture versus testbed); `docs/operations/aws-testbed.md`; `docs/operations/environment-matrix.md` (testbed row); threat model; `docs/traceability/matrix.md` (DEP, EVD, FOR IDs); `docs/planning/decisions.md` (approval and decisions); `docs/planning/current.md`; `docs/planning/implementation-status.md`; `CHANGELOG.md`.

## 18. Acceptance criteria and definition of done

- [ ] Session 1 outputs merged: modules, policies, verifier, runbooks, design document, approval request.
- [ ] Approval record present before any real `plan` or `apply`; every applied plan hash matches an owner-reviewed hash.
- [ ] Testbed created with required tags, IMDSv2, encryption, no inbound rules; no long-lived keys.
- [ ] Signed digest from the release pipeline deployed to staging with approval; health and smoke checks pass; rollback by digest demonstrated.
- [ ] CloudTrail validation executed with both tools; results recorded; CloudTrail events correlated with deployment records.
- [ ] Evidence vault configured exactly as approved; legal hold and locked-deletion refusal demonstrated (or Object Lock recorded as not enabled by owner decision).
- [ ] Runtime evidence linked to digest and commit; sensor result on EC2 recorded honestly (PASS or BLOCKED with error).
- [ ] Actual cost recorded from billing data within the cap; budget alerts verified; teardown executed and verified with retained resources listed.
- [ ] Docs, ADR and traceability updated; CI green on each PR head. If approval was never given: all non-AWS work complete and every AWS item recorded as **Blocked**.

## 19. Review, rollback and known limitations

Review focus: IAM and key policies, trust conditions, plan contents, retention settings, teardown completeness. Rollback: infrastructure through reviewed destroy or corrective plans; application through rollback by digest. Known limitations: single account, so the evidence vault separation is weaker than the enterprise target; port-level egress filtering only; single region; no HA or DR; sensor on EC2 is a first cross-kernel test; Object Lock retention can delay full teardown and accrue storage cost until it expires.

## 20. Git delivery

Branches `feat/aws-testbed-terraform` (session 1), `ops/aws-testbed-apply-<date>` (records and fixes from live sessions), `docs/aws-evidence-account-design`. Never commit state files, plan files, account-specific tfvars or credentials. Use the PR template. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Merge authorization never implies AWS spending authorization. Stop after 9B; the gate review uses [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md).

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-9b.md` and update `docs/planning/current.md`: approval reference, plan hashes and review records, resources created and destroyed, retained resources and retention end dates, deployment digests and verification outputs, rollback timing, CloudTrail validation outputs from both tools, correlation summary, vault and legal-hold results, sensor result on EC2, actual cost with data source, budget alert configuration, teardown verification output, results by environment (local, CI, AWS, lab), PR URLs and merge SHAs, open owner decisions, known issues, recommended model and effort for the Phase 9 gate review, and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/09-forgedeploy-cloud-infrastructure.md and prompts/09b-aws-testbed-staging-evidence.md completely. Execute only 9B: complete the no-AWS preparation, then perform AWS steps only within my recorded approval and budget (reviewed plan before every apply), validate CloudTrail, the evidence vault, rollback, cost and teardown with real evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
