# 9A: Build provenance, signing and private registry

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS; no AWS resources or other paid services (AWS KMS and ECR integration are completed in 9B after owner approval); no public registry pushes, public packages or public transparency-log uploads without explicit owner approval; no real secrets in chat, code, fixtures, logs or Git (development signing keys are generated locally, stored outside the repository and never committed); no fabricated digests, signatures, SLSA level claims, test results, CI results, merges or completion claims.

## 1. Header

| Field | Value |
|---|---|
| ID | 9A |
| Title | Build provenance, signing, private registry |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | 9, read [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md) first |
| Prerequisites | Phase 3 (service identities, authorization); 5A (policy and approvals); 5B (GitHub App, required checks data); 7D (generated app and local preview deployment); 8A (SBOM generator and image scanning adapters); existing `.github/workflows/ci.yml` |
| Estimated sessions | 2 to 3 (session 1: ADR, ForgeDeploy domain, signing and provenance libraries, local registry, local end to end; session 2: GitHub Actions build workflow, pinning and permission checks, verification policy, promotion, templates; session 3 if needed: hardening, reproducibility experiment, docs) |
| Environment class | Local macOS; Cloud (GitHub Actions hosted runners within the plan's included minutes). No lab needed |
| Requirement areas | FR-DEP-\*, NFR-DEP-\*, FR-REL-\* (signing shared with release distribution), FR-EVD-\*, SEC-\* |

## 2. Objective and outcome

Make every deployable artifact traceable and verifiable before Phase 9B spends any money. When 9A is done:

- Container images (AgentForge services that exist, and generated user apps built in ForgeRuntime workspaces) are **built once** from an approved, merged commit and identified by digest; deployment and promotion use digests only.
- Each digest has a signature, an SBOM attestation and an in-toto Statement with a SLSA Provenance v1 predicate, verified against an explicit deployment policy (signer, builder, source repository, commit, required checks, SBOM present, finding policy) before anything runs.
- A private OCI registry runs locally for development; the ECR path is designed and switched on in 9B.
- GitHub Actions build workflows use least-privilege `permissions`, actions pinned to full commit SHAs (enforced by a CI check), no secrets for fork PRs, and OIDC-ready jobs that stay disabled until the 9B approval exists.
- ForgeDeploy (Go) has its domain model (environments, artifacts, deployment plans, promotions), the plan state machine from the phase overview, local executors and the first deployment templates for generated apps.
- The control-plane release pipeline and the customer-project deployment pipeline are separate and never share credentials.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  P3["3 identity"] --> A["9A provenance, signing, registry"]
  P5["5A policy, 5B GitHub data"] --> A
  P7["7D generated app, local preview"] --> A
  P8["8A SBOM and image scanning"] --> A
  A --> B["9B ECR, KMS signing, staging"]
  A --> R14["14D release distribution signing"]
```

Verify before writing code: Docker and Buildx availability and versions on the Mac; existing Compose files under `infrastructure/docker/`; Go module conventions from Phase 4; the 8A SBOM adapter and whether it can target an image digest; current `.github/workflows/*.yml` (how actions are referenced, `permissions` blocks); GitHub plan features for this private repository (environments with required reviewers, artifact attestations), checked in settings or documentation rather than assumed; ADR-0011 status and content.

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 9, section 4 Delivery and Identity/signing rows, section 12 CI and release rules, section 1 distribution rules); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md); [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [08a-security-scanning-findings.md](08a-security-scanning-findings.md); [07d-idea-to-application-e2e.md](07d-idea-to-application-e2e.md). External references to read at implementation time: SLSA (https://slsa.dev/), in-toto (https://in-toto.io/), Sigstore and Cosign documentation, GitHub Actions security hardening and OIDC documentation.

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Supply-chain signing, provenance and verification policy are security-critical, and CI permission mistakes are easy to miss |
| Lower-cost alternative | `sonnet` at `high` for workflow YAML, pinning checks and documentation once the ADR and libraries are merged |
| Escalation triggers | Disagreement about transparency-log use, verification semantics, or a verification bypass found in tests: `opus` at `xhigh` |
| Start | `claude --model opus --effort high`, or `/model opus` then `/effort high`; confirm with `/effort status` |

`opus` requires Claude Code v2.1.280+, `sonnet` v2.1.284+. Confirm in your own `/model` picker. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and tooling matrix

| Step | Environment | Tooling (verify versions, licenses and flags at implementation; pin; no `latest`) |
|---|---|---|
| ForgeDeploy domain, signing, provenance, verification | Local macOS | Go per Phase 4; Sigstore libraries (for example sigstore-go) or the Cosign CLI, license verified |
| Image builds | Local macOS, Docker Buildx, one build at a time on the 8 GiB Mac | Base images pinned by digest; target platform `linux/arm64` locally; other platforms only where validated |
| Private registry | Local macOS: an OCI distribution registry container pinned by digest, bound to `127.0.0.1` | Loopback only; no external exposure |
| SBOM | Local macOS through the 8A SBOM adapter (for example Syft) | CycloneDX or SPDX JSON |
| CI build workflow | GitHub Actions hosted Linux runners within plan minutes | Workflow linting (for example actionlint; verify license), pinning and permission checks |
| AWS KMS, ECR, OIDC to AWS | Not in 9A | Designed and stubbed; enabled in 9B after approval |
| Coolify VPS | Never | Excluded |

## 7. Scope and explicit exclusions

In scope: ADR for signing mode, transparency-log policy and provenance format; ForgeDeploy domain (environments, artifact records, deployment plans, promotions); `Signer` interface with a development key signer (and a KMS signer interface with a fake for tests); provenance statement builder; SBOM attachment; verification policy engine; local registry; local executor for `local-preview` and a local `staging-sim` environment; promotion by digest; GitHub Actions build workflow producing digest, SBOM and unsigned provenance as workflow artifacts; pinned-actions and permissions checks; deployment templates for generated apps; customer-project build path in ForgeRuntime workspaces using the same libraries; evidence records.

Excluded: AWS KMS signing, ECR, OIDC trust to AWS, EC2 and any AWS spend (9B); public keyless signing or public transparency-log uploads unless the owner approves; desktop installer signing and notarization (12C and 14D, reusing this ADR where relevant); production deployment; Kubernetes and Argo CD.

## 8. Architecture and module boundaries

```mermaid
flowchart TD
  M["Merged commit (required checks passed)"] --> B["Build once (CI or ForgeRuntime workspace)"]
  B --> D["Image digest"]
  D --> S["SBOM (8A adapter)"]
  D --> P["Provenance: in-toto Statement + SLSA v1 predicate"]
  D --> R["Registry (local now, ECR in 9B)"]
  S --> SG["Signer: dev key now, KMS in 9B"]
  P --> SG
  D --> SG
  SG --> R
  R --> V{"Verification policy"}
  V -->|"pass"| PR["Promotion by digest"]
  V -->|"fail"| X["Refused, recorded"]
  PR --> EX["Executor: local-preview / staging-sim (9B: EC2 staging)"]
  EX --> EV["Evidence records"]
```

- `services/deployment/` (Go module): `cmd/forge-deploy/`, `internal/artifacts/`, `internal/signing/` (`Signer`, `DevKeySigner`, `KMSSigner` interface with fake), `internal/provenance/`, `internal/sbom/` (calls the 8A adapter), `internal/verify/` (policy engine), `internal/plans/` (state machine), `internal/promote/`, `internal/executors/compose/`, `templates/`.
- Contracts in `packages/contracts/src/deploy/` with generated Go types or schema validation.
- CLI surface in the existing `apps/cli/` (`forge deploy ...`), calling the control plane, which calls ForgeDeploy.
- Pipelines: **control-plane release pipeline** in this repository's GitHub Actions (builds AgentForge's own images); **customer-project pipeline** run by ForgeDeploy inside ForgeRuntime workspaces with tenant-scoped credentials. Shared libraries, separate identities.

## 9. Functional and nonfunctional requirements

| Key | Area | Requirement |
|---|---|---|
| 9A-F01 | FR-DEP | Build only from a commit that is merged to the target branch with required checks passing (verified through the 5B connector for customer projects and through workflow triggers for AgentForge) |
| 9A-F02 | FR-DEP | Base images and build tools pinned by digest or version; build records include all resolved dependencies |
| 9A-F03 | FR-DEP | Deploy and promote by digest only; tags are informational and never trusted |
| 9A-F04 | FR-DEP | Provenance: in-toto Statement v1 with SLSA Provenance v1 predicate (build type, external parameters, resolved dependencies including source commit and base image digests, builder ID, invocation ID, timestamps); builder IDs and build-type URIs use repository URLs or identifiers documented in the ADR, never invented domains |
| 9A-F05 | FR-DEP | SBOM (CycloneDX or SPDX JSON) generated for every image and attached as an attestation |
| 9A-F06 | FR-DEP | Signature over the image digest and attestations by a `Signer`; development key in 9A, KMS-backed key in 9B; signing mode and transparency-log policy per the ADR |
| 9A-F07 | FR-DEP | Verification policy before any deployment or promotion: trusted signer key IDs, builder ID allowlist, expected source repository, commit merged with required checks, SBOM present, subject digest equals deploy digest, 8A finding policy satisfied or accepted risk recorded |
| 9A-F08 | FR-DEP | Deployment plans follow the phase overview state machine; approvals bound to the plan digest through 5A |
| 9A-F09 | FR-DEP | Promotions record `from`, `to`, digest, verification result, approval and evidence ID; promotion copies signatures and attestations with the image (for example with `cosign copy` in 9B) |
| 9A-F10 | FR-DEP | Deployment templates for generated apps documented and implemented: at least "single container web service with HTTP health endpoint" and "static frontend plus API service" |
| 9A-F11 | SEC | GitHub Actions: top-level `permissions: {}`, per-job minimum permissions, every external `uses:` pinned to a full 40-character commit SHA with a version comment, `persist-credentials: false` on checkout, no `pull_request_target` with untrusted code, no secrets to fork PRs, OIDC (`id-token: write`) only on jobs that need it and only when the 9B approval variable is set |
| 9A-F12 | FR-CLI | `forge deploy build|sign|attest|verify|plan|approve|promote|status` (customer-project path) |

| Key | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 9A-N01 | SEC | Pinned-actions check fails CI on any unpinned external action (tested with a fixture workflow) |
| 9A-N02 | SEC | Verification policy rejects 100% of negative cases (at least 12: unsigned, untrusted key, wrong digest, tag-only reference, wrong builder, wrong repository, unmerged commit, missing SBOM, expired or revoked key, tampered attestation, provenance subject mismatch, critical finding without accepted risk) |
| 9A-N03 | NFR-DEP | Digest stability: deploying the same digest twice is idempotent; the deployed digest always equals the verified digest (asserted by the executor) |
| 9A-N04 | NFR-DEP | Reproducibility experiment recorded: build the same commit twice locally and once in CI; report whether digests match; do not claim reproducible builds unless they match |
| 9A-N05 | SEC | Development private key never appears in the repository, CI logs or artifacts (secret scan plus path checks) |
| 9A-N06 | NFR-DEP | Local end-to-end (build, SBOM, sign, attest, verify, promote, run, health check) measured on the Mac and recorded; CI minutes used by the build workflow recorded |

## 10. Contracts, domain models, serialization and versioning

```ts
interface ArtifactRecord {
  artifactId: string; tenantId: string; projectId: string;
  kind: "container_image";
  repository: string;                // registry repository, no tag trust
  digest: string;                    // "sha256:<hex>"
  platform: string;                  // e.g. "linux/arm64"
  source: { repo: string; commitSha: string; mergedTo: string; requiredChecksPassed: boolean };
  build: { builderId: string; invocationId: string; startedAt: string; finishedAt: string };
  sbom: { format: "cyclonedx-json" | "spdx-json"; digest: string };
  provenance: { predicateType: "https://slsa.dev/provenance/v1"; digest: string };
  signatures: { keyId: string; mode: "dev-key" | "kms" | "keyless"; transparencyLog: "none" | "private" | "public" }[];
  createdAt: string;
}
interface Promotion { promotionId: string; artifactDigest: string; fromEnv: string; toEnv: string;
  verification: { policyVersion: string; result: "pass" | "fail"; failures: string[] };
  approvalId: string; evidenceId: string; createdAt: string }
```

Verification policy file (`infrastructure/policy/deploy-verification.yaml`, versioned):

```yaml
schema_version: 1
policy_id: staging-default
version: 1
trusted_signers: [{key_id: "<dev-key-id>", modes: [dev-key], environments: [local-preview, staging-sim]}]
builders_allowed:
  - "https://github.com/J-Wise-Tech-Solutions/AgentForge/.github/workflows/build-provenance.yml@refs/heads/main"
source_repositories_allowed: ["https://github.com/J-Wise-Tech-Solutions/AgentForge"]
require_merged_commit: true
require_sbom: true
findings: {block_on: [critical], allow_with_accepted_risk: true}
```

The development signer is valid only for `local-preview` and `staging-sim`; 9B adds the KMS key for `testbed` and `staging`. Policy and contract versions are explicit; a policy change is a reviewed change with a changelog entry.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Image from an untrusted builder or fork | Builder and repository allowlists in provenance verification | Fork provenance rejected |
| Tampering | Tag moved to a different image | Digest-only deployment; tags ignored | Re-tag attack rejected |
| Tampering | Compromised or mutable third-party action | Full-SHA pinning enforced; minimal permissions | Pinning check fixture |
| Repudiation | Unclear what was deployed from where | Provenance, signatures, promotion and evidence records | Evidence join test |
| Information disclosure | Signing key or tokens leak through CI logs | Keys outside repo; no long-lived secrets in CI; OIDC only in 9B; masked outputs | Secret scan, log inspection |
| Information disclosure | Public transparency log reveals private repository identity | Default: no public log; any public keyless signing needs owner approval recorded in the ADR | Configuration test |
| Denial of service | Registry disk exhaustion locally | Size limits and manual garbage collection of unreferenced digests only | Documented procedure |
| Elevation of privilege | Fork PR workflow gains write or secrets | No `pull_request_target` for untrusted code; read-only token for PRs | Workflow lint and permission check |

## 12. Evidence, audit and forensic impacts

Emit evidence records for build (commit, builder, invocation, resolved dependencies, digest), SBOM and provenance generation (digests), signing (key ID, mode, transparency-log mode), verification (policy version, result, failures), plan, approval, promotion and deployment. Generated-app builds link back to the 7D workflow, approvals and commits, so an investigator can follow idea → approved design → commit → digest → deployment.

## 13. Ordered implementation steps and target file layout

1. ADR: update ADR-0011 or add a linked ADR (next free number) "Internal artifact signing, transparency-log policy and provenance format", recording the KMS-backed Cosign key recommendation, the development key scope, the public-log decision as an owner item, and the SLSA claims policy (no SLSA Build level is claimed until each requirement is mapped to evidence).
2. Contracts in `packages/contracts/src/deploy/`; migrations for artifact records, plans, promotions.
3. `services/deployment/` libraries: signing, provenance, SBOM, verification, plans, promotion, Compose executor; unit tests.
4. Local registry profile in the development Compose file (loopback only, pinned digest).
5. Local end to end for an AgentForge service image and for the 7D generated app (customer-project path through a ForgeRuntime workspace).
6. `docs/build-types/container-image-v1.md` (the build type the provenance references).
7. `.github/workflows/build-provenance.yml`: on push to `main` and manual dispatch; `build` job with `contents: read` producing digest, SBOM and unsigned provenance uploaded as short-retention workflow artifacts; `sign-and-publish` job present but gated by a repository variable set only after 9B approval, with `id-token: write` scoped to that job.
8. `scripts/check-actions-pinned` (shell or Node) and a permissions check wired into `ci.yml`.
9. Deployment templates in `services/deployment/templates/` and `docs/operations/deployment-templates.md`.
10. CLI commands; docs `docs/operations/signing-and-provenance.md`; threat model; traceability; changelog.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Builds are keyed by `(commit, build definition digest, platform)`; a repeated request returns the existing artifact record unless a rebuild is explicitly requested and recorded. Signing and attestation are idempotent per `(digest, key ID, predicate type)`. Verification failures are terminal for that plan; a new plan is required after fixing the cause. Promotion copies are verified after copy by digest comparison. Executor deploy is idempotent by `(environment, digest)`; health-check failure moves the plan to `failed` and triggers rollback to the previous verified digest in `staging-sim`. Builds run one at a time on the Mac to respect the 8 GiB budget.

## 15. Test plan

Label results: unit, local integration, CI.

- **Unit:** provenance statement validated against the in-toto and SLSA v1 schemas; policy engine positive and all negative cases (9A-N02); plan state machine transitions; promotion idempotency; pinning check against fixtures (pinned, tag-pinned, branch-pinned, local action).
- **Local integration:** full chain for an AgentForge image and the 7D app: build, push to local registry, SBOM, sign, attest, verify, promote `local-preview` to `staging-sim`, run, health and smoke check, forced failure and rollback by digest; tamper cases (re-tag, unsigned digest, untrusted key, modified attestation).
- **CI:** build workflow on a branch or manual dispatch produces digest, SBOM and provenance artifacts; workflow linting; pinning and permission checks; record minutes used.
- **Security:** secret scan for key material; check that no workflow grants broader permissions than declared; fork PR simulation has a read-only token.
- **Reproducibility experiment:** recorded outcome, no claim beyond it.

## 16. Reproducible commands

Placeholders and flags to verify against the installed tool's `--help`.

```bash
(cd services/deployment && go test -race ./... && go vet ./...)
docker compose -f infrastructure/docker/compose.dev.yml --profile registry up -d     # placeholder profile
docker buildx build --platform linux/arm64 --provenance=false --sbom=false \
  -t localhost:5000/agentforge/<service>:<commit-sha> --push <context>               # verify flags
crane digest localhost:5000/agentforge/<service>:<commit-sha>                       # or docker buildx imagetools inspect
syft localhost:5000/agentforge/<service>@sha256:<digest> -o cyclonedx-json > build/sbom.cdx.json
cosign generate-key-pair                       # run in an ignored directory outside Git; owner enters the password
cosign sign --key <ignored-dir>/cosign.key --tlog-upload=false localhost:5000/agentforge/<service>@sha256:<digest>
cosign attest --key <ignored-dir>/cosign.key --type cyclonedx --predicate build/sbom.cdx.json --tlog-upload=false localhost:5000/agentforge/<service>@sha256:<digest>
forge deploy verify --artifact localhost:5000/agentforge/<service>@sha256:<digest> --policy infrastructure/policy/deploy-verification.yaml   # placeholder
forge deploy promote --artifact <digest> --from local-preview --to staging-sim     # placeholder
actionlint && <pinning-check-script>
```

## 17. CI, documentation and traceability updates

CI: Go tests for `services/deployment/`; workflow linting, pinning and permission checks in `ci.yml`; build workflow added (unsigned provenance until 9B). Docs: ADR; `docs/operations/signing-and-provenance.md`; `docs/operations/deployment-templates.md`; `docs/build-types/container-image-v1.md`; threat model (supply chain, CI); `docs/architecture/module-map.md` (ForgeDeploy); `docs/traceability/matrix.md` (DEP, REL IDs); `docs/planning/current.md`; `docs/planning/implementation-status.md`; `CHANGELOG.md`; `THIRD_PARTY_NOTICES.md` for new tools and libraries.

## 18. Acceptance criteria and definition of done

- [ ] ADR recorded with signing mode, transparency-log policy (public log only with owner approval) and SLSA claims policy.
- [ ] Local end to end passes for an AgentForge image and the generated app with digest-only deployment and rollback.
- [ ] All verification negative cases rejected.
- [ ] Build workflow runs in CI and produces digest, SBOM and provenance artifacts; pinning and permission checks enforced.
- [ ] No private key material in Git, logs or artifacts.
- [ ] Reproducibility experiment and timing and CI-minute measurements recorded honestly.
- [ ] Deployment templates documented and exercised locally.
- [ ] Docs, notices and traceability updated; CI green on the PR head.

## 19. Review, rollback and known limitations

Review focus: workflow permissions and pinning, verification policy completeness, key handling. Rollback: revert PRs; the build workflow can be disabled without affecting other CI. Known limitations: development signatures are not production trust; no public transparency-log inclusion proof unless approved; SLSA level not claimed; cross-architecture images not built unless validated; ECR, KMS and OIDC to AWS wait for 9B approval.

## 20. Git delivery

Branches `feat/forgedeploy-build-provenance` and `ci/pinned-actions-build-workflow`. Use the PR template with verification outputs. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks (a workflow change must not relax existing checks). If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop after 9A.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-9a.md` and update `docs/planning/current.md`: files changed, ADR, requirement IDs, digests and verification outputs from local runs, CI run links and minutes used, reproducibility result, PR URLs and merge SHAs, open owner decisions (signing mode, transparency log, registry beyond development, GitHub plan features), known issues, the exact list of inputs Daniel must decide before 9B (account, region, budget cap, duration, instance architecture, teardown permission), recommended model and effort for 9B, and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/09-forgedeploy-cloud-infrastructure.md and prompts/09a-build-provenance-registry.md completely. Execute only 9A (build once, signed digests, SBOM, in-toto/SLSA provenance, private local registry, hardened GitHub Actions; no AWS resources), validate with real local and CI runs, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
