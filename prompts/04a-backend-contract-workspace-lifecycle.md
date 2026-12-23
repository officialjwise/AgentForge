# 4A: BackendAdapter contract, workspace and run lifecycle

| Field | Value |
|---|---|
| ID | 4A |
| Title | BackendAdapter contract, workspace and run lifecycle |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): capability report gains `tenancy`; run requests reference a compute profile |
| Parent phase | [Phase 4 overview and exit gate](04-forgeruntime.md) |
| Prerequisites | Phase 3 gate passed (service identities, tenancy, migration mechanism, outbox pattern), or every condition of the 4A entry exception in [Phase 4 overview section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only) (DEC-1D-190, recorded in coordination records not yet published). |
| Estimated sessions | 2 (1: contracts, state machines, persistence, fake adapter, contract suite; 2: local backend, workspace file API, artifacts, event stream, runtimectl, CI) |
| Environment class | Local macOS; hosted Linux CI. The Linux lab is optional for a compile and contract-suite check only. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS (see [Phase 4 overview section 10](04-forgeruntime.md)).
- No paid resources, public deployment, real secrets or fabricated results.
- Do not install Go, protobuf tools or other software without Daniel's approval; report missing tools as blockers.
- The local backend is trusted execution with weaker guarantees. It must never be presented or selected as an isolated sandbox.

## 1. Objective and outcome

Define and implement the execution-plane contract that every backend satisfies, plus durable workspace and run lifecycles. When 4A is done:

- `BackendAdapter` (Go interface) and the broker RPC (`packages/protobuf/forge/runtime/v1`) cover register, capabilities, health, create/resume/cancel run, workspace lifecycle, streamed events, artifact references, resource limits and cleanup.
- Run, attempt and workspace state machines are typed, validated on every transition, persisted in PostgreSQL (`runtime` schema) before side effects, and emit ordered events.
- A reusable contract test suite (`backendtest`) passes for the fake adapter and the local adapter; 4C and 4D adapters must pass the same suite.
- The local backend runs only inside an explicitly authorized workspace root, reports `isolation_level = trusted_local_none` and refuses requests that require isolation.
- A path-safe workspace file API (read, list, stat, create, atomic edit with expected hash, delete) uses traversal-resistant primitives (`os.Root`) and rejects a corpus of escape attempts.
- Artifacts are content-addressed (SHA-256) with metadata records; cleanup produces auditable reports.
- A policy decision verifier seam blocks runs without a verified decision reference; the development verifier refuses to operate outside `dev` and `test`.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  G3{"Phase 3 gate"} --> P1["4A.1 ADR: runtime RPC and module layout"]
  P1 --> P2["4A.2 Protobuf contracts and Go types"]
  P2 --> P3["4A.3 State machines and runtime schema"]
  P3 --> P4["4A.4 Fake adapter and contract suite"]
  P4 --> P5["4A.5 Local adapter, workspace file API, artifacts"]
  P5 --> P6["4A.6 Event stream, outbox, runtimectl, CI"]
  P6 --> N4B["4B ForgeTerminal"]
  P6 --> N5["5 ForgeMCP (needs 3 and 4A)"]
```

Verify before starting:

- Phase 3 gate status and the migration runner and conventions (`services/api-gateway/migrations/README.md`, ADRs). If the gate's evidence items are Blocked, 4A starts only under the entry exception of [Phase 4 overview section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only), with all nine conditions recorded; otherwise stop and report.
- Service identity token format and JWKS endpoint from 3B (the broker validates caller tokens with audience `forge-runtime`).
- `go version` on the Mac (supported release that includes `os.Root`; check which `os.Root` methods exist in that version, since some methods such as `Rename` and `RemoveAll` were added in releases after 1.24).
- Whether `packages/protobuf` exists from 0B and which tooling it expects.
- `docs/api/conventions.md` event envelope and ID conventions; reuse them for runtime events.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) sections 3, 4, 5 (execution contract and tools), 6 and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [Phase 4 overview](04-forgeruntime.md); [Phase 3 overview](03-identity-control-plane.md); [docs/api/conventions.md](../docs/api/conventions.md); [docs/architecture/module-map.md](../docs/architecture/module-map.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md); SRS RUN and SEC sections in [SRS-AF-001](../docs/srs/SRS-AF-001.md).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Contract design and state machines that four backends and three later phases depend on; concurrency and idempotency correctness. |
| Lower-cost alternative | `sonnet` at `high` for session 2 once contracts and state machines are merged, or `opusplan`. |
| Escalation triggers | Ambiguous state transitions under crash, idempotency races, or path-safety gaps: stay on `opus` and raise to `xhigh`; use `fable` (`/model fable`) only for a focused contract review if a design dispute remains. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; confirm availability in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Notes |
|---|---|---|
| Go module `services/sandbox-manager` | macOS, hosted CI | gofmt, `go vet`, `go test -race`; golangci-lint pinned when configured |
| Protobuf and RPC | macOS, CI | Candidates: `buf` (lint, breaking), grpc-go or Connect for Go; TypeScript client generation deferred until a TS caller needs it; decide in ADR, record licenses |
| PostgreSQL | Local Docker Compose from 3A, CI service container | New `runtime` schema via the 3A migration runner |
| Go DB driver | macOS, CI | Candidate `pgx` (MIT); verify |
| JWT validation in Go | macOS, CI | Candidates `github.com/lestrrat-go/jwx` or `github.com/golang-jwt/jwt/v5` with a JWKS cache; verify license and maintenance |
| Linux lab | Optional | Compile and run the contract suite in the guest following the workflow in the [overview section 9](04-forgeruntime.md); not required for acceptance |

Lab facts for reference (full block in the overview): Ubuntu Server 24.04.5 LTS `aarch64`, kernel `6.8.0-155-generic`, 2 vCPU, 2048 MiB, user `officialjwise`, alias `agentforge-lab`, snapshot `AgentForge-Lab-Baseline-v1` (never restore automatically), one build job by default. Nested virtualization unavailable unless separately verified.

## 6. Scope and explicit exclusions

In scope: ADR for runtime RPC and module layout; protobuf contracts; Go domain types; state machines; `runtime` schema migrations; broker skeleton with service-identity authentication; fake adapter; local adapter; minimal `Executor` interface with a basic argv executor used for lifecycle tests; workspace file API; artifact store (local, content-addressed); run event stream with sequence numbers and resume; runtime outbox and relay; cleanup reports; policy decision verifier seam; `runtimectl` dev CLI; contract test suite; CI job.

Excluded: complete ForgeTerminal (PTY, shell mode, process groups, descendant termination, streaming to xterm.js) is 4B and replaces the basic executor behind the same interface; Docker, egress proxy, secret broker, quotas enforcement (4C); remote and managed backends, enrollment, switching, sensor mapping (4D); MCP tools (5); harness (6); any UI.

## 7. Architecture and module boundaries

```text
services/sandbox-manager/
  go.mod                               # module path recorded in ADR; GOPRIVATE documented
  cmd/runtime-broker/main.go
  cmd/forge-worker/main.go             # hosts adapters that execute on a machine
  cmd/runtimectl/main.go               # dev CLI: backends, workspaces, runs, contract-test
  internal/domain/                     # IDs, RunSpec, WorkspaceSpec, ResourceLimits, CapabilityReport, errors
  internal/statemachine/               # run, attempt, workspace transition tables and guards
  internal/store/                      # pgx repositories, transactions, optimistic versioning
  internal/outbox/                     # runtime outbox writer and relay (pattern from 3A)
  internal/backend/                    # BackendAdapter interface, registry
  internal/backend/fake/               # scripted adapter for tests
  internal/backend/local/              # trusted local adapter
  internal/backend/backendtest/        # shared contract suite
  internal/exec/                       # Executor interface + basic argv executor (4B replaces)
  internal/workspacefs/                # os.Root-based file API
  internal/artifacts/                  # content-addressed store and metadata
  internal/policy/                     # DecisionVerifier interface, StaticDevVerifier
  internal/auth/                       # service-token validation (JWKS from 3B)
  migrations/                          # runtime schema SQL, applied by the 3A runner
  test/                                # integration tests with PostgreSQL
packages/protobuf/forge/runtime/v1/
  broker.proto  backend.proto  workspace.proto  run.proto  events.proto  files.proto
packages/contracts/runtime/
  run-event.v1.schema.json  capability-report.v1.schema.json
```

Dependency direction: `cmd` -> `internal/backend` and services -> `internal/domain`. Adapters depend on `domain`, `exec`, `workspacefs`, `artifacts`; they never import `store` (the broker persists state; adapters report). Callers (harness, MCP gateway) depend only on the protobuf contracts.

```go
// internal/backend/adapter.go (shape; finalize in implementation)
type BackendAdapter interface {
    Register(ctx context.Context, req RegistrationRequest) (Registration, error)
    Capabilities(ctx context.Context) (CapabilityReport, error)
    Health(ctx context.Context) (HealthReport, error)
    CreateWorkspace(ctx context.Context, spec WorkspaceSpec) (WorkspaceHandle, error)
    DestroyWorkspace(ctx context.Context, id WorkspaceID, opts DestroyOptions) (CleanupReport, error)
    StartRun(ctx context.Context, spec RunSpec, attempt AttemptID) (RunHandle, error) // idempotent per attempt
    ResumeRun(ctx context.Context, run RunID, prev AttemptID, next AttemptID) (RunHandle, error)
    CancelRun(ctx context.Context, run RunID, attempt AttemptID, mode CancelMode) error
    Events(ctx context.Context, run RunID, attempt AttemptID, fromSeq uint64) (<-chan RunEvent, error)
    Artifacts(ctx context.Context, run RunID) ([]ArtifactRef, error)
    Files(ws WorkspaceID) (WorkspaceFS, error)
    Cleanup(ctx context.Context, req CleanupRequest) (CleanupReport, error)
}
```

## 8. Requirements

Map to FR-RUN-*, NFR-RUN-*, FR-SEC-*, FR-EVD-* in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

Functional:

| Local ID | Requirement |
|---|---|
| 4A-F01 | Backends register with kind (`local`, `docker`, `remote_vm`, `managed_sandbox`, `fake`), tenant, name and capability report; registration is idempotent by (tenant, name). |
| 4A-F02 | Capability report lists each capability with `status` (`available`, `missing`, `unsupported`, `not_verified`), `enforcement` (`enforced`, `advisory`, `none`), `verified_at` and an evidence reference; plus `isolation_level` (`trusted_local_none`, `container`, `container_gvisor`, `vm`, `microvm`), `tenancy` (`shared_host`, `single_tenant_host`, `dedicated_pool`), OS, architecture, kernel and maximum concurrent runs. `isolation_level`, `tenancy` and architecture each carry a verification status; a value that is not verified is treated as unsupported for multi-tenant placement (FR-RUN-009). |
| 4A-F03 | Health reports `healthy`, `degraded` or `unavailable` with reason codes and last heartbeat; stale heartbeats beyond 30 seconds mark the backend `unavailable` for scheduling. |
| 4A-F04 | `CreateRun` requires an idempotency key unique per tenant; repeated calls with the same key and spec return the same run; same key with a different spec returns `IDEMPOTENCY_KEY_REUSED`. |
| 4A-F05 | `CreateRun` requires a `decision_ref`. Tenant, project and principal are taken from the verified decision, not from request fields. Without verification the run is rejected with `POLICY_DECISION_REQUIRED`. |
| 4A-F06 | Resource limits (`cpu_millis`, `memory_bytes`, `pids`, `disk_bytes`, `open_files`, `wall_timeout`, `output_bytes`) are requested per run; if a requested limit is marked `required` and the backend cannot enforce it, the run fails with `CAPABILITY_UNSATISFIED`. No silent downgrade. |
| 4A-F07 | Isolation requirement: runs with `trust = untrusted` require `isolation_level` of `container` or stronger; the local backend rejects them. |
| 4A-F08 | Workspace lifecycle: `requested -> provisioning -> ready -> in_use <-> idle -> terminating -> terminated`, plus `failed` and `quarantined` (security hold: no new runs, contents preserved pending review). Idle TTL (default 30 minutes, configurable) moves `idle` to `terminating` unless held. |
| 4A-F09 | Run lifecycle per the overview diagram; attempts are first-class: each run has one or more attempts with `attempt_no`, `parent_attempt_id`, backend and timestamps. |
| 4A-F10 | `CancelRun` modes: `graceful` (signal then wait grace period, default 10 seconds) and `terminate` (immediate kill). Client disconnect never cancels. |
| 4A-F11 | `ResumeRun` creates a new attempt only after the previous attempt is reconciled to a terminal or `unknown_outcome` state; it never re-executes an operation recorded as dispatched without reconciliation. |
| 4A-F12 | Events: every state change and process lifecycle event is persisted with a per-run monotonically increasing `seq` before being streamed; `StreamRunEvents(from_seq)` resumes without gaps or duplicates. Output is streamed as bounded chunks with artifact references, not unbounded inline text. |
| 4A-F13 | Workspace file API: read, list, stat, create, edit (requires `expected_sha256` of current content, writes atomically, returns new hash and line diff stats), delete; all through `os.Root`; refuses writes through symlinks; reports symlinks as such on list and stat; read and write size default limit 8 MiB per call. |
| 4A-F14 | Artifacts are stored content-addressed (SHA-256) with media type, size, run, tenant, redaction state and retention class; references are returned instead of content. |
| 4A-F15 | Cleanup is idempotent and returns a report: removed items, retained items with reasons (for example `quarantined`, `legal_hold`), and failures. |
| 4A-F16 | Local backend requires an explicitly configured and authorized workspace root (no default to the home directory); the authorization record stores principal, path and time; processes run with an explicit environment allowlist, not the broker's environment. |
| 4A-F17 | Broker authenticates callers with service-identity tokens (audience `forge-runtime`) from 3B; local development may add mTLS on loopback. |
| 4A-F18 | Compute profile in the contract: a run request names a profile from a versioned catalogue whose entries state the workload's allocation (CPU, memory, workspace disk, time, process and output limits, network class, allowed isolation levels and architectures, minimum coverage); a backend reports which profiles it can serve. The catalogue with host reservations and its validation is built in 9C-1 (FR-MEX-002). |

Nonfunctional (measure and record):

| Local ID | Target |
|---|---|
| 4A-N01 | 100 concurrent `CreateRun` calls with one idempotency key produce exactly one run row (integration test). |
| 4A-N02 | Property test: random transition sequences never reach an illegal state; illegal transitions return `INVALID_STATE_TRANSITION`. |
| 4A-N03 | Event stream of 10,000 events resumed at 100 random offsets shows no gaps or duplicates. |
| 4A-N04 | After a broker restart, all runs in non-terminal states are reconciled (or marked `lost` then reconciled) within 30 seconds of the worker reconnecting. |
| 4A-N05 | Path-escape corpus of at least 50 cases (`..`, absolute paths, symlink to outside, symlink chains, symlink swap during operation, NUL bytes, overlong components, Unicode lookalikes, case-folding collisions on macOS) is rejected 100 percent. |
| 4A-N06 | Contract suite for fake and local adapters completes in under 2 minutes on the Mac. |
| 4A-N07 | Broker idle RSS under 100 MiB on the Mac (measured). |

## 9. Contracts, domain model, serialization and versioning

Runtime schema (illustrative):

```text
runtime.backends(id, tenant_id, kind, name, status, isolation_level, capability_report jsonb,
                 capability_verified_at, registered_by, created_at, version)
runtime.workspaces(id, tenant_id, project_id, backend_id, state, root_ref, trust, idle_ttl_seconds,
                   last_activity_at, hold_reason NULL, created_by, created_at, version)
runtime.runs(id, tenant_id, project_id, workspace_id, backend_id, principal_id, idempotency_key,
             spec_hash bytea, decision_ref, state, result NULL, created_at, updated_at, version,
             UNIQUE (tenant_id, idempotency_key))
runtime.run_attempts(id, tenant_id, run_id, attempt_no, parent_attempt_id NULL, backend_id, state,
                     started_at NULL, ended_at NULL, exit jsonb NULL, UNIQUE (run_id, attempt_no))
runtime.run_events(tenant_id, run_id, seq, attempt_id, type, payload jsonb, occurred_at,
                   PRIMARY KEY (run_id, seq))
runtime.artifacts(id, tenant_id, run_id, attempt_id, kind, sha256, size_bytes, media_type,
                  storage_ref, redaction_state, retention_class, created_at)
runtime.cleanup_reports(id, tenant_id, scope_type, scope_id, report jsonb, created_at)
runtime.local_authorizations(id, tenant_id, principal_id, root_path, created_at, revoked_at NULL)
runtime.outbox_events(...)   -- same shape as control.outbox_events
```

All tables carry `tenant_id` and RLS consistent with 3A. Optimistic concurrency via `version` columns: transitions use `UPDATE ... WHERE id = $1 AND version = $2`.

Run event JSON (`run-event.v1.schema.json`): `{ run_id, attempt_id, seq, type, occurred_at, tenant_id, payload }` where `type` is one of `run.state_changed`, `process.started`, `process.output_chunk` (stream, byte range, artifact ref, truncated flag), `process.exited` (exit code or signal, duration), `artifact.created`, `workspace.file_changed` (path, old and new SHA-256), `cleanup.completed`, `heartbeat`.

Spec hashing: `spec_hash` is SHA-256 over a deterministic encoding of the run spec (protobuf deterministic marshal or RFC 8785 JSON canonicalization; choose one and document), with a domain-separation prefix `agentforge/runtime/run-spec/v1`. 5A approval binding will reuse this hash.

Compatibility: protobuf package `forge.runtime.v1`; field numbers never reused; `buf breaking` against `main` in CI. New capability keys are additive; unknown keys are treated as `not_verified` by older readers.

Error codes (append to the registry): `POLICY_DECISION_REQUIRED`, `CAPABILITY_UNSATISFIED`, `BACKEND_UNAVAILABLE`, `INVALID_STATE_TRANSITION`, `WORKSPACE_NOT_READY`, `PATH_OUTSIDE_WORKSPACE`, `SYMLINK_WRITE_DENIED`, `FILE_TOO_LARGE`, `EXPECTED_HASH_MISMATCH`, `RUN_OUTCOME_UNKNOWN`.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Caller impersonates harness | Service-token validation, audience check, tenant from decision; tests with wrong audience and wrong issuer |
| Tampering | Run spec altered after decision | `spec_hash` bound to the decision; verifier compares; test |
| Tampering | Path traversal or symlink swap | `os.Root`, no-follow for writes, escape corpus (4A-N05) |
| Repudiation | Disputed run or file change | Persisted events with seq, file hashes before and after, principal and decision refs |
| Information disclosure | Local backend reads outside root | Explicit root authorization; `os.Root`; environment allowlist; test that broker env vars are absent in child processes |
| Denial of service | Unbounded output or files | Output chunking with byte limits, file size limits, event retention bounds |
| Elevation | Untrusted run routed to local backend | 4A-F07 rejection test; no downgrade path |

Privacy: output and file contents are referenced by digest; content stays in the workspace or artifact store with retention class; logs contain IDs and digests, not content.

## 11. Evidence, audit and forensic impacts

Runtime events are agent-side operational evidence: run and attempt lineage, decision references, process start and exit, file hashes, artifact digests and cleanup reports. 4A emits them through the runtime outbox; when 2B ingestion contracts are available, a consumer maps them (not part of 4A while it runs under the entry exception of [Phase 4 overview section 2.1](04-forgeruntime.md#21-entry-exception-for-4a-only)) to evidence envelopes with `source_type = runtime_broker` and `provenance_confidence = observed_by_runtime` (not independently corroborated). Quarantined workspaces are preserved for evidence review. Never delete artifacts referenced by a case or legal hold.

## 12. Ordered implementation steps

1. Inspect prerequisites; record the plan in `docs/planning/current.md`.
2. ADR: runtime RPC technology, Go module layout, deterministic spec hashing, local backend guarantees.
3. Write protobuf contracts and JSON Schemas; add `buf` lint and breaking configuration.
4. Implement `domain` and `statemachine` with exhaustive transition tables and unit plus property tests.
5. Write `runtime` schema migrations; repositories with optimistic versioning and RLS session setting.
6. Implement `DecisionVerifier` and `StaticDevVerifier` (refuses unless `AGENTFORGE_ENV` is `dev` or `test`; test proves it).
7. Implement the broker service: registry, scheduling to a registered backend that satisfies capabilities, idempotent `CreateRun`, transitions, events, outbox.
8. Implement the fake adapter (scripted outcomes: success, failure, timeout, disconnect, unknown outcome) and the `backendtest` contract suite.
9. Implement `workspacefs` with the escape corpus, `artifacts`, the basic `exec` executor and the local adapter with explicit root authorization.
10. Implement reconciliation after broker restart and worker reconnect.
11. Implement `runtimectl` commands: `backends list`, `workspaces create|destroy`, `runs create|get|cancel|events`, `contract-test --backend=<kind>`.
12. Add CI job, docs, traceability; run all checks; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Persist first: a transition row and event are committed before the adapter is called; adapter results are applied as a second transition. If the broker crashes between, reconciliation queries the adapter by `(run_id, attempt_id)`.
- Adapter calls are idempotent per attempt ID; adapters must return the existing handle for a repeated `StartRun`.
- Retries: transient adapter errors retry up to 3 times with jittered backoff for read-only calls; `StartRun` retries only when the adapter can confirm the attempt was not started.
- Unknown outcomes: state `unknown_outcome` with `RUN_OUTCOME_UNKNOWN`; surfaced to callers; never auto-replayed.
- Concurrency: per-tenant and per-backend concurrency limits enforced with database counters under row locks; `max_concurrent_runs` from capabilities.
- Graceful shutdown: broker stops scheduling, drains in-flight RPCs for 10 seconds, leaves runs in their persisted state for reconciliation.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Transition tables, guards, spec hashing determinism, capability evaluation, limit satisfaction, verifier refusal outside dev and test | macOS, CI |
| Property | Random transition sequences; idempotency key collisions; event resume offsets | macOS, CI |
| Contract | `backendtest` suite against fake and local adapters: register, capabilities, health, workspace lifecycle, start, cancel graceful and terminate, resume after reconciliation, events from seq, artifacts, cleanup idempotency | macOS, CI |
| Integration | PostgreSQL-backed broker: concurrent `CreateRun`, broker restart reconciliation, outbox publish to NATS | Local Docker Compose, CI service containers |
| Security | Escape corpus, symlink swap race (loop creating and replacing a symlink while reading), environment leakage, untrusted-to-local rejection, wrong service token | macOS and CI (Linux semantics); optional lab run labeled |
| Fuzz | Go native fuzzing on path normalization and protobuf decoding of run specs | macOS, CI (bounded time) |

Fixtures: synthetic workspace trees under `services/sandbox-manager/test/fixtures/` created at test time (no real repositories).

## 15. Reproducible commands (placeholders until code exists)

```bash
cd services/sandbox-manager
gofmt -l . && go vet ./... && go test ./... && go test -race ./...
go test ./internal/workspacefs -run Escape -count=1
go test -fuzz=FuzzNormalizePath -fuzztime=60s ./internal/workspacefs
buf lint packages/protobuf && buf breaking packages/protobuf --against '.git#branch=main'
docker compose -f infrastructure/docker/compose.dev.yaml up -d postgres nats
pnpm --filter @agentforge/api-gateway db:migrate      # if the runner applies all module migrations; else the documented runtime command
go run ./cmd/runtime-broker --config ./dev/broker.dev.yaml
go run ./cmd/runtimectl contract-test --backend=fake
go run ./cmd/runtimectl contract-test --backend=local --root "$AGENTFORGE_LOCAL_WORKSPACE_ROOT"
```

## 16. CI, documentation and traceability updates

CI: Go job (format, vet, tests, race, fuzz smoke with short time, golangci-lint when configured), protobuf lint and breaking check, integration tests with PostgreSQL. Docs: `docs/architecture/module-map.md` (sandbox-manager layout, ownership), `docs/architecture/trust-domains.md` (execution plane, local backend guarantees), `docs/api/conventions.md` (runtime event conventions if refined), `docs/security/threat-model.md`, `docs/operations/environment-matrix.md`, `DEVELOPMENT.md` (Go setup, broker dev run), `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `docs/traceability/matrix.md`, planning records, ADRs.

## 17. Acceptance criteria and definition of done

- [ ] 4A-F01 to 4A-F18 implemented with tests; 4A-N01 to 4A-N07 measured and recorded.
- [ ] Contract suite passes for fake and local adapters and is documented as mandatory for future adapters.
- [ ] Escape corpus rejected completely; symlink swap race test passes.
- [ ] Local backend refuses untrusted runs and requires explicit root authorization.
- [ ] Development verifier refuses outside `dev` and `test` (test).
- [ ] Protobuf breaking check and Go CI job green on the head SHA.
- [ ] ADRs, docs, traceability and changelog updated; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: transition guards, persist-before-side-effect ordering, reconciliation logic, `os.Root` usage and write no-follow, environment allowlist. Rollback: revert PR; migrations additive. Known limitations: local backend provides no isolation; macOS cannot enforce memory limits for local runs (report `unsupported`); hard-link escape within a workspace is a documented limitation for the local backend (refuse writes to files with link count above 1 and document); basic executor lacks PTY and descendant guarantees until 4B.

## 19. Owner decisions to surface

Go module path and private module proxy settings (to be decided, owner). Default local workspace root location is configured explicitly by Daniel; no default is assumed.

## 20. Git delivery

Branch `feat/runtime-backend-contract`. PR template with requirement IDs and results labeled macOS, CI or lab. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify merge and record SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks. If blocked, leave open and report blocker and next action. Never report a pending PR as merged. Stop at the 4A boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-4a-backend-contract.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include files, ADRs, requirement IDs, commands with exit codes and environment, measured NFRs, escape corpus size and result, known limitations, PR URL and merge SHA, and next prompt [4B](04b-forgeterminal-execution.md) with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/04-forgeruntime.md and prompts/04a-backend-contract-workspace-lifecycle.md completely. Execute only 4A (BackendAdapter contract, protobuf contracts, run/attempt/workspace state machines, runtime schema, fake and local adapters, path-safe workspace file API, artifacts, event stream, contract suite) locally on macOS, validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 4A boundary. Never access the Coolify VPS; no paid resources, public deployment or real secrets.
