# Handoff for Phase 3A API foundation and persistence

2026-12-21 · Local macOS ARM64 · feat/3a-api-foundation · assigned Codex Astra High

The [Section 17 reconciliation](../../evidence/phase-3a/acceptance.md) supersedes the earlier test counts and resolves the pgAdmin timeout below. See the [3B prerequisites and coordinator actions](2026-12-21-phase-3a-to-3b.md).

## Coordinator review addendum

The formal gate remains open. The reviewed baseline 8a1fb39 was followed by reconciliation ee3e205 and focused tests 26e2ab2. Changes since the baseline are limited to gateway tests and workstream documentation. [Sessions 1 and 4](2026-12-21-phase-3a-consumers.md) have a contract brief for handoff. The [evidence key](../../evidence/phase-3a/acceptance.md#evidence-key) identifies tested revisions and historical measurements lacking an exact revision. Keep the earlier command history below for provenance. No shared record, branch integration or package change was made during review.

## 1. Scope executed and scope not executed

Implemented prompts/03a-api-foundation-persistence.md locally. The public probes work. The normal process denies tenant routes until 3B supplies identity. Tests use a separately compiled, explicitly enabled authenticator. No OIDC, authorization matrix, evidence ingestion, staff administration, registry storage, UI work or deployment.

## 2. Starting state and discrepancies

The worktree was clean at c3edd9b on the reserved branch. Local main was 78e2714. Verified 0B merge 7afebdb and checked the newer coordinator records via git show without switching branches. The concurrent handoff §§0,2 overrides the generic delivery instructions. No project AGENTS.md. Desktop initially lacked its socket. Daniel started Desktop and approved the pinned images and tests. The optional pgAdmin request is local only.

## 3. Files changed, decisions, ADRs and requirements

- services/api-gateway, infrastructure/docker, .env.example, private SDK and additive contract paths. Added the permitted services workspace line, root script and lockfile changes, and one CI job using the same pinned Compose services and roles as local checks. Existing independent secret scan retained.
- Proposed [ADR-0027](../../adr/ADR-0027-control-plane-http.md), [ADR-0028](../../adr/ADR-0028-control-plane-postgres.md) and [ADR-0029](../../adr/ADR-0029-typescript-client.md).
- [API notes, setup, migration and operations](../../api/phase-3a.md). No public package. Local-only viewer overlay and synthetic records. See the coordinator section for traceability.

## 4. Commands and results

[Local measurements, environment and reproduction](../../evidence/phase-3a/README.md). Final checks cover the implementation at 9eb01a9. Initial migration, recovery and timing runs were made during development before final test and configuration refinements. Run gateway commands from services/api-gateway and repository commands from the root.

| Environment | Command | Exit | Result |
| --- | --- | --- | --- |
| Mac | node --version, pnpm --version, docker compose version | 0 | 22.23.5, 10.28.0, 5.1.1 |
| Desktop | docker version | 1 then 0 | Initially no socket, recovered on Desktop 29.3.1 |
| Root | pnpm install --ignore-scripts --child-concurrency=1 --network-concurrency=4, pnpm install --frozen-lockfile --ignore-scripts --offline | 0 | Existing website peer warnings |
| Root | node infrastructure/docker/env.mjs, docker compose --env-file .env -f infrastructure/docker/compose.dev.yaml config -q, pull, up -d --wait | 0 | Both approved images pinned by digest and healthy |
| Gateway | pnpm build, pnpm db:migrate (equivalent node command timed), pnpm db:status, pnpm stream:setup | 0 | Three clean migrations, JetStream initialized |
| Root | pnpm check | 0 | Formatting, lint, strict type checks, recursive suites and website production build passed |
| Gateway | pnpm test | 0 | 13 unit/property tests and 1 approval guard test, coverage in evidence |
| Gateway | pnpm test:integration | 0 | 6 passing, including parent, real SDK, RLS, rollback, replay, contention, publication and inbox |
| Gateway | pnpm test:relay-crash, pnpm bench, pnpm bench:idle, pnpm test:outages | 0 | Recovery and timing results in evidence |
| Root | pnpm contracts:export, pnpm contracts:check | 0 | Compared with main, first release has no previous snapshot |
| Root | pnpm licenses list --json, node scripts/check-licenses.mjs --pnpm &lt;inventory&gt; | 0, 1 then 0 | 659 packages, 635 allowed and 24 approved. One exception added after approval |
| Root | node --test scripts/tests/check-licenses.test.mjs | 0 | 16 passed |
| Gateway | CONTRACT_BASE=HEAD node scripts/contracts.mjs --check | 0 | Checked against the committed baseline 9eb01a9 |
| Root | docker pull (pgAdmin digest in the runbook), node infrastructure/docker/pgadmin.mjs | 0 | Local UI available, login and saved connection verified, no secret values recorded |
| Root | git diff --cached --check, git diff --cached piped to gitleaks stdin --redact --no-banner | 0 | No matches |

A plain form POST to the pgAdmin login returned 405. Used the browser UI to sign in and save the synthetic viewer credential. A fresh Chromium login reconnected automatically and expanded the agentforge database, control schema and Tables group. An automated locator timed out on the individual tenants node. Direct SQL checks with the same viewer login confirmed row visibility and grants. The data grid itself was not verified. Earlier development failures included module resolution, a nullable JetStream message, the import boundary catching a controller type import and a formatting check. Fixed without weakening gates.

## 5. Security, privacy and evidence impact

Only synthetic fixtures and generated ignored credentials. Caller-provided tenant IDs never grant membership. The app role cannot update or delete audit entries. The local viewer uses a separate login. A database superuser or untrusted code controlling session variables remains outside the isolation guarantee. Standalone API and gateway tests have separate compilation paths. Request logs omit credentials and bodies. Domain events provide operational correlation only. No sensor or evidence changes.

## 6. Known issues, BLOCKED and NOT RUN items

Hosted CI, publication, review and merge excluded by Daniel. No destructive database reset, volume deletion, production deployment, enterprise restore drill, authenticated end-user workflow or Phase 3 exit gate. No OIDC, entitlement enforcement, administration or evidence API in this slice. The additive compatibility check cannot establish semantic compatibility. Recheck limits, relay backlog and query plans under representative membership cardinalities before rollout.

## 6A. Deferred capabilities review

Reviewed the register at c3edd9b. No coordinator-owned register row changed or closed. Scope, retention cleanup, test gaps, role limitations and later gates are recorded here and in the API notes. Forward outstanding tracking to the coordinator.

## 7. Lab cleanup checklist

Not applicable. No lab or VM access. The database and viewer are intentionally available for Daniel. Non-destructive stop commands are documented.

## 8. Commit and PR status

Implementation commit 9eb01a9. Local commits only. No PR, remote push, hosted CI or merge. DEC-1D-116 remains in force.

## 9. Open owner decisions

ADRs 0027–0029 remain Proposed. Review route aliases and conventions precedence, subject cardinality, error URI origin, private package scope and registry before release. The local Docker and specific license approvals do not authorize other installs or a general exception.

## 10. Model and effort

Assigned Codex Astra High per DEC-1D-119, confirmed by DEC-1D-126. No model change or additional agent session.

## 11. Recommended next model and effort

Codex Astra High for 3A review fixes. The matrix recommends opus high for 3B after its entry gates. Daniel starts further sessions.

## 11A. Workstream ownership

Only feat/3a-api-foundation in ~/Desktop/AgentForge-worktrees/feat-3a-api-foundation. Kept coordinator planning, tracing and changelog files unchanged. No apps, UI packages, native implementation, evidence or sensor schemas touched. Additions to the shared contracts export map are limited to new errors, events and settings paths. Root notices received a separate 3A section. The license-policy exception is explicitly authorized. No other implementation session was started.

### For the coordinator

- Reconcile root manifest scripts, shared export map, notices and lockfile when combining worktrees. Regenerate the lockfile on the integrated tree. Keep the control-plane CI block and services workspace line. Register proposed ADRs 0027–0029 in the shared index.
- Record Daniel's 2026-12-21 ADR-0009 §2 approval only for unmodified tweetnacl 1.0.3, Unlicense, transitive via official NATS clients in the private gateway. No other version or use. See scripts/license-policy.json, gateway scripts/nats-license.mjs, preserved LICENSE and THIRD_PARTY_NOTICES.md. Assign any decision ID centrally.
- Record the §3 conventions conflicts. Dotted codes, 16–128 visible key range, server-owned request IDs, versioned snake_case event envelope and prefixed UUIDv7 IDs win. Both prompted and canonical route forms work. The transaction lock represents in-progress work without crash-stale leases.
- Map F01–F05, F07–F08 and F12–F13 to FR-IDN-001/003 and NFR-IDN-001. Map F06 and F08–F11 to FR-IDN-002/003, FR-SEC-007. Map redaction, dependencies and build checks to FR-PRV-001/002, FR-SEC-002/003/004. FR-IDN-005/006 remain partial through 3B. N01–N09 are local evidence only. Carry the limitations above into the status, architecture, threat model, traceability, register, environment and changelog records. No phase acceptance or merge claimed.
- 3D and 3E can review packages/contracts/settings/v1.ts via @agentforge/contracts/settings/v1 and packages/contracts/openapi/control-plane.v1.json via packages/sdk-typescript/src/generated/control-plane.v1.ts. The SDK exports controlPlane. The settings surface is types only. 3C owns governed configuration and staff enforcement. 3B owns identity and membership. Keep 2A evidence schemas separate.

## 12. Next-session instruction

Review local 3A implementation, ADRs and measurements with Daniel. Re-run the documented checks on the integrated branch when authorized. Hold 3B until 2A and 3A meet their merge prerequisites. Do not auto-start the next phase.
