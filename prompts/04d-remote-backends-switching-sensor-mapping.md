# 4D: Remote backends, enrollment, switching and sensor mapping

| Field | Value |
|---|---|
| ID | 4D |
| Title | Self-hosted VM/remote and managed sandbox backends, enrollment, capability reporting, switching, ForgeSensor workload mapping |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): tenancy verification and placement invariant; coverage mapped to six independent values; backend operator port; the real managed fleet is Phase 9C |
| Parent phase | [Phase 4 overview and exit gate](04-forgeruntime.md) |
| Prerequisites | 4C merged. 1D merged (workload attribution, cgroup allowlist interface, transport) for live sensor mapping; 2B ingestion contract for mapping records. Without 1D the live mapping part is Blocked. |
| Estimated sessions | 2 to 3 (1: enrollment PKI, worker-initiated mTLS, capability verification, managed double; 2: switching, migration with lineage, disconnect reconciliation; 3: lab remote-backend and sensor-mapping validation) |
| Environment class | Local macOS (broker, PKI, switching logic, managed double); **authorized isolated Linux lab** (`agentforge-lab`) as the remote worker host and for live sensor mapping; hosted CI for unit and loopback tests. Planned in addition (DEC-1D-196): a disposable Google Cloud Linux VM for remote execution, reconnect and source attribution, provisioned only after a separate authorization naming account, region, scope, duration, cost limit and teardown verification (DEC-1D-30, DEC-1D-37). Never the Coolify VPS. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. It must never be registered, enrolled or tested as a backend (full restriction in the [Phase 4 overview section 10](04-forgeruntime.md)).
- No paid managed sandbox provider and no cloud resources; the managed backend is a contract plus test double.
- No real secrets. The development CA and all certificates are generated locally into ignored directories; nothing private is committed.
- No fabricated results; sensor mapping results are reported only from actual lab runs with the actual sensor build.
- No changes to the lab's SSH daemon, network configuration or packages without Daniel's approval.

## 1. Objective and outcome

When 4D is done:

- Remote workers (self-hosted VM or server) enroll with a one-time token, generate their own key pair, receive a short-lived client certificate, and connect outbound to the broker over mutually authenticated TLS. The control plane never dials tenant-supplied addresses to reach workers.
- Capability reports from remote workers are recorded as self-reported until the broker verifies security-relevant capabilities with probe jobs; untrusted runs are scheduled only on backends with verified isolation. Placement invariant (CON-020, FR-MEX-003): runs of different tenants never execute under the same kernel at the same time unless a boundary reported and verified as `vm` or `microvm` separates them; a self-reported image digest or capability is never accepted as verification.
- A managed cloud sandbox adapter contract (short-lived identity, provider API lifecycle, capability reporting) exists with a test double covering failure modes; no provider is integrated.
- Backend switching changes the project's default backend for new runs only, preserves project context, never silently migrates running tasks, and never copies secrets or workspaces. Explicit migration checkpoints a run, transfers a hashed workspace snapshot, verifies hashes, preserves the run ID and creates a new attempt with lineage; secrets are re-brokered at the destination.
- Disconnect is distinct from cancel and terminate; status reconciliation, idle TTL, usage records for later quota and billing cleanup, certificate rotation and revocation work.
- SSRF and cross-tenant event spoofing are prevented and tested.
- Runtime emits workload mapping records (run, attempt, container, cgroup ID, boot ID, collector ID) and publishes the cgroup allowlist to ForgeSensor, so live sensor events in the lab resolve to run IDs, with coverage reported as available, partial, unsupported or not verified.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  C4["4C Docker isolation and egress"] --> E1["4D.1 Enrollment PKI and worker-initiated mTLS"]
  E1 --> E2["4D.2 Capability verification and managed double"]
  E2 --> E3["4D.3 Switching, migration lineage, reconciliation"]
  S1D["1D Workload attribution and cgroup allowlist"] --> E4["4D.4 Workload mapping and sensor scope"]
  F2B["2B Ingestion contract"] --> E4
  E3 --> E4
  E4 --> L["4D.5 Lab validation: remote worker and live mapping"]
  L --> G4{"Phase 4 exit gate"}
```

Verify before starting:

- 4C merged; Docker adapter, egress proxy and secret broker in place; capability keys defined.
- 1D outputs in `native/forge-sensor` (allowlist interface, collector identity, event fields including cgroup ID and boot ID) and transport contract in `packages/contracts`; record the actual interface names. If 1D is not merged, implement mapping records and the allowlist publisher against the contract with a fake sensor and mark live mapping Blocked.
- 2B ingestion contract for submitting runtime records as evidence.
- 3B authorization actions available for `backend.enroll`, `backend.disable`, `project.backend.switch`, `run.migrate`; add them to the permission matrix if absent (in this PR, with tests).
- Lab: SSH works per section 6; `AllowTcpForwarding` state readable from `sshd -T` only if permitted without sudo (otherwise test the forward directly); do not modify sshd.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 6 (backend switching paragraph in full: identity, credential scope, repository/ref, capabilities, LLM profile, MCP registrations, automation and run history kept distinct; no silent migration; hashes; run IDs and attempt lineage; disconnect versus cancel; reconciliation; idle TTL; quota/billing cleanup; certificate rotation; offline/unsupported sensor modes; SSRF; private-network access; cross-tenant spoofing), section 8 (ForgeSensor, evidence contract, provenance), section 4 (lab, production protection, nested virtualization); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 4 overview](04-forgeruntime.md); [4A](04a-backend-contract-workspace-lifecycle.md), [4B](04b-forgeterminal-execution.md), [4C](04c-container-isolation-egress.md); [01d-transport-spool-health.md](01d-transport-spool-health.md); [02b-ingestion-vault-custody.md](02b-ingestion-vault-custody.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md); SRS RUN, SEN, EVD, SEC sections. Design reference (concepts only, no code reuse): https://docs.openhands.dev/openhands/usage/agent-canvas/backends

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high`; `xhigh` for the enrollment PKI and spoofing design |
| Reason | Mutual authentication, certificate lifecycle, migration integrity and cross-layer correlation with the native sensor. |
| Lower-cost alternative | `sonnet` at `high` for the managed test double and switching API plumbing after the design is merged. |
| Escalation triggers | Any accepted spoofed event, a migration that bypasses hash verification, or ambiguous sensor-to-run mapping: use `fable` (`/model fable`, explicit, may bill to usage credits) for a focused review. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm in `/model`; entitlements not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | macOS | Hosted CI | Lab |
|---|---|---|---|
| Enrollment, PKI, mTLS (Go standard `crypto/tls`, `crypto/x509`) | Yes, loopback | Yes, loopback | Worker side |
| Managed sandbox double | Yes | Yes | Not needed |
| Switching and migration logic | Yes | Yes | Migration to lab backend |
| Remote worker connecting to the Mac broker | Broker | No | **Required** (via SSH reverse forward) |
| Live ForgeSensor mapping | No (sensor is Linux-only; macOS reports `unsupported`) | No | **Required** if 1D merged; else Blocked |
| Nested virtualization | Unavailable | Unavailable | Unavailable unless separately verified |

Lab connectivity proposal (no configuration changes): the broker listens on `127.0.0.1:7443` on the Mac; a bounded SSH session `ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:7443:127.0.0.1:7443 agentforge-lab` exposes it on the guest's loopback; the guest worker dials `127.0.0.1:7443`. VirtualBox NAT host addressing is an alternative only after verification. mTLS still applies; the SSH tunnel is transport, not authentication.

## 6. Operational Linux validation lab (binding)

Status: `agentforge-lab` is installed and validated per owner-provided transcripts (2026-12-06); never reintroduce "VM not installed" or "SSH pending".

| Item | Baseline |
|---|---|
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, VirtualBox on Apple M2 (8 GiB host) |
| Resources | 2 vCPUs; 2048 MiB (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB disk (24 GB available at inventory); no swap at inventory |
| Access | `officialjwise`; NAT `127.0.0.1:2222` to 22; alias `agentforge-lab`; passphrase-protected key never copied |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb); CMake 3.28.3; Ninja 1.11.1; libbpf dev 1.3.0; bpftool 7.4.0 (libbpf 1.4); readable BTF |
| Kernel features probed | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup, LSM program types; hash, array, ringbuf maps; `inode_storage` unavailable; uprobe attach unproven; BPF privileged-only (retain) |
| Snapshot | `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore never exercised, never automatic |
| Unverified | CO-RE relocation, x86-64 live support, actual LSM enforcement, other hooks, load and long-running tests, nested virtualization, full integration, production readiness |

Reference smoke tests (owner-reported historical reference evidence for the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/`; not repository evidence; not proof the AgentForge sensor exists): run 1 PID 2693, monotonic 1389410861991 ns; run 2 after shutdown, snapshot and restart PID 981, monotonic 89864725320 ns; both `ALL SMOKE TESTS PASSED`; illustrative values, not wall-clock UTC; detach and leak verification outstanding. 4D needs the repository's own sensor build from Phase 1, not this reference experiment.

Binding SSH workflow (local Claude Code only):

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

Rules: start only if stopped; report BatchMode failures to Daniel; never bypass authentication or host-key checks; validate hostname and checkout; bounded commands with propagated exit codes; record command, commit SHA, digests and sanitized output; non-root by default; privileged steps (sensor loader with `CAP_BPF`/`CAP_PERFMON`, Docker access) only with explicit scoped authorization and an owner-entered sudo password interactively; never configure passwordless sudo; run only the narrow loader command with elevated privileges.

Resource budget: the sensor, one worker, the egress proxy and at most two small containers (256 MiB each) together; no concurrent Docker Desktop, IDE build or full stack on the Mac; each lab test under 10 minutes; one build or test job at a time.

Cleanup and export checklist: stop the reverse tunnel; stop the worker and sensor and verify detach (no leftover BPF programs from the test: `sudo bpftool prog show` only if authorized, otherwise record NOT RUN); remove containers, networks and volumes by label; delete worker keys, certificates and enrollment tokens from the guest; record `free -h`, `df -h /` before and after; export sanitized mapping reports with a SHA-256 manifest to `docs/evidence/phase-4d/`; power off when idle with approval and verify; snapshots only with approval. Cloud sessions and hosted CI cannot reach the lab.

## 7. Scope and explicit exclusions

In scope: enrollment API and tokens; development CA (ignored local files); worker key generation and CSR; certificate issuance, renewal, revocation; worker-initiated mTLS streams; identity binding of events; capability verification probes; managed sandbox adapter contract and double; project default backend and switching; explicit migration with snapshot manifests; disconnect handling and reconciliation; idle TTL enforcement; usage records per run (seam for 14C metering); workload mapping records; cgroup allowlist publication to the sensor; coverage reporting; SSRF protections for any broker-initiated outbound call; lab validation.

Excluded: production PKI or KMS (Phase 9 and 13); Kubernetes backends; paid managed sandboxes; automatic failover between backends (forbidden as silent migration); billing calculations (14C); UI for backend selection (11).

## 8. Architecture and module boundaries

```mermaid
sequenceDiagram
  participant Admin as "Tenant admin (API, 3B authz)"
  participant API as "api-gateway"
  participant BR as "runtime-broker"
  participant WK as "forge-worker (remote host)"
  Admin->>API: "POST enrollment (backend name, kind, capability ceiling)"
  API->>BR: "create one-time token (hashed at rest, TTL 15 min)"
  API-->>Admin: "token + broker CA fingerprint (shown once)"
  WK->>WK: "generate key pair locally; key never leaves host"
  WK->>BR: "Enroll(token, CSR, self-reported facts) over server-auth TLS pinned to CA fingerprint"
  BR->>BR: "verify token unused, unexpired, tenant-bound; consume token"
  BR-->>WK: "client certificate (24 h), identity urn:agentforge:backend:<tenant>:<backend>"
  WK->>BR: "Connect (mTLS), bidirectional stream, heartbeats every 10 s"
  BR->>WK: "capability probe jobs; then run assignments"
  WK->>BR: "events (run_id, attempt_id, seq) verified against assignment"
```

```text
services/sandbox-manager/internal/enroll/       # tokens, CSR validation, issuance, renewal, revocation
services/sandbox-manager/internal/pki/          # dev CA (keys in ignored dir), certificate profiles
services/sandbox-manager/internal/workerconn/   # mTLS stream server, identity binding, heartbeats
services/sandbox-manager/internal/backend/remote/   # remote adapter (broker side)
services/sandbox-manager/internal/backend/managed/  # managed sandbox contract + managedfake double
services/sandbox-manager/internal/capverify/    # probe jobs and verification records
services/sandbox-manager/internal/switching/    # project defaults, migration orchestration, snapshot manifests
services/sandbox-manager/internal/mapping/      # workload mapping records, sensor allowlist publisher
services/sandbox-manager/internal/outbound/     # SSRF-safe dialer shared with 4C IP policy
services/api-gateway/src/modules/runtime-admin/ # REST: enrollments, backends, switch, migrations (authz from 3B)
```

Kept distinct per project (never merged by a switch): backend identity, credential scope, repository and ref, capabilities, LLM profile reference, MCP registrations, automation bindings, run history.

## 9. Requirements

Map to FR-RUN-*, NFR-RUN-*, FR-SEN-*, FR-EVD-*, FR-SEC-*.

Functional:

| Local ID | Requirement |
|---|---|
| 4D-F01 | Enrollment tokens: 256-bit random, stored as SHA-256 hash, single use, TTL 15 minutes, bound to tenant, backend name, kind and capability ceiling; created only with `backend.enroll`. |
| 4D-F02 | Workers generate keys locally (ECDSA P-256 or Ed25519, decided in ADR); CSR subject and SAN validated; issued certificates carry identity `urn:agentforge:backend:<tenant_id>:<backend_id>`, validity 24 hours (configurable), key usage client auth only. |
| 4D-F03 | Renewal at two thirds of lifetime over the authenticated channel; revocation by disabling the backend (checked on every connect and renewal) plus short certificate lifetime; revoked backends are disconnected within 60 seconds. |
| 4D-F04 | Workers dial out; the broker never connects to tenant-supplied worker addresses. |
| 4D-F05 | Every event is accepted only if the run and attempt are assigned to the connected backend identity and tenant, and `seq` is the next expected value (gaps recorded, duplicates ignored idempotently); mismatches are rejected, logged as security events and counted; repeated violations quarantine the backend. |
| 4D-F06 | Capability statuses carry `verified_by` (`self_report`, `broker_probe`, `lab_test`). Untrusted runs require `isolation_level` and egress capabilities verified by probe; self-report alone never satisfies them. |
| 4D-F07 | Managed sandbox contract: provider adapter interface (create sandbox with short-lived identity, status, exec via worker in sandbox, destroy, quotas) and `managedfake` double with failure modes: slow start, quota exceeded, identity expired mid-run, provider 5xx, lost sandbox. The double reports `tenancy`, architecture and profile support like a real backend. This subphase delivers the contract and the double only; the real fleet is [Phase 9C](09c-managed-cloud-execution-fleet.md), and managed execution is reported as not available until the 9C gate is Verified (FR-MEX-031). |
| 4D-F08 | Switching: `POST /v1/projects/{id}/backend` sets the default for new runs; running runs stay on their backend; the response lists active runs left in place; an audit and outbox event is written. |
| 4D-F09 | Explicit migration (`run.migrate` permission and policy decision): quiesce the run at a safe point (processes stopped through ForgeTerminal), produce a deterministic workspace snapshot (sorted tar, normalized metadata) with a manifest of per-file SHA-256 and a manifest digest, transfer as an artifact, verify at the destination, start a new attempt with `parent_attempt_id` and `migration_id`; the run ID is unchanged; secrets are not transferred and are re-granted at the destination by policy; tampered snapshots are rejected. |
| 4D-F10 | No automatic failover: backend loss puts runs into `lost` then reconciliation; if unresolved, `unknown_outcome` for upstream decision. |
| 4D-F11 | Disconnect versus cancel versus terminate: worker disconnect leaves runs `lost` for a grace period (default 5 minutes) and reconciles on reconnect; cancel is explicit per run; terminate backend disables it, cancels assigned runs and requests cleanup. |
| 4D-F12 | Idle TTL for workspaces and idle backends enforced; usage records per run (wall time, CPU seconds where measured, peak memory, egress bytes) written for later metering (14C seam). |
| 4D-F13 | Broker-initiated outbound calls (managed provider APIs only) go through the SSRF-safe dialer with a configured host allowlist; tenant-supplied URLs are validated (HTTPS only, resolved IP checks, no redirects) and managed backends cannot reach private networks. |
| 4D-F14 | Workload mapping record per run attempt on Linux Docker backends: tenant, run, attempt, workspace, backend, host collector ID (from sensor enrollment), boot ID, container ID, cgroup v2 path and cgroup ID, PID namespace inode, init PID with start time, start and end times, mapping method `runtime_assigned`; submitted to ingestion as evidence. |
| 4D-F15 | The broker publishes the cgroup allowlist for authorized workloads to the sensor through the 1D interface; sensor scope never includes unauthorized workloads; removal on run end. |
| 4D-F16 | Coverage per backend and per run: sensor `available`, `partial` (for example gVisor), `unsupported` (macOS local, managed double), `offline` or `not_verified`; included in run evidence and capability reports. The contract carries these as two of six independent coverage values ([ADR-0021](../docs/adr/ADR-0021-sensor-placement-and-coverage-reporting.md), FR-MEX-016): declared capability coverage per capability (`available`, `missing`, `unsupported`, `not_verified`; `partial` is expressed by the per-capability values) and collector operational health (`healthy`, `degraded`, `offline`, `unknown`). The fields for record completeness, source trust, cryptographic integrity and attribution confidence exist in the contract from 4D and are reported as `unknown`, `unverified` or `pending` until the phases that produce them (1D, 2B, 2C, 9C-4). No consumer collapses the six values into one grade. |
| 4D-F17 | Tenancy and architecture verification: the broker verifies `tenancy` and architecture with probe jobs or provider metadata, never from the worker's own report; unverified values are treated as unsupported for multi-tenant placement, and the placement invariant is enforced with a test that attempts a violating placement (FR-RUN-009, FR-MEX-003). |
| 4D-F18 | Backend operator port for the Infrastructure Administrator role: registered backends with capability and coverage reports, enrollment approval and revocation; operational metadata only, through the 3C administration entry point (FR-ADM-021). Fleet pools, cordon, drain and ceilings are added in 9C-5. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 4D-N01 | Token reuse, expiry, wrong tenant and wrong CA fingerprint are rejected 100 percent. |
| 4D-N02 | Connections without a valid client certificate are rejected; a certificate for backend A cannot submit events for a run on backend B (100 percent of spoofing corpus rejected). |
| 4D-N03 | Certificate renewal during two active runs causes no run loss or duplicate events. |
| 4D-N04 | Killing the worker moves its runs to `lost` within 30 seconds (heartbeat 10 seconds, three missed); reconnect within grace reconciles correct terminal states. |
| 4D-N05 | 20 switching scenarios: zero running runs migrated without an explicit request; explicit migration verifies manifests; a one-byte tampered snapshot is rejected. |
| 4D-N06 | Live mapping (lab): for a synthetic workload with a known marker and N exec events, every received sensor event whose cgroup ID is in the allowlist resolves to exactly one run attempt; ambiguity count 0; sensor drop counters reported alongside. N and results recorded, not assumed. |
| 4D-N07 | Enrollment to first heartbeat under 5 seconds on loopback (measured). |

## 10. Contracts, domain model, serialization and versioning

- Protobuf: `forge.runtime.v1.WorkerService` (bidirectional `Connect` stream with `WorkerMessage` and `BrokerMessage` oneofs: heartbeat, capability report, probe result, run assignment, event batch, cleanup report), `EnrollmentService.Enroll`, `EnrollmentService.Renew`.
- JSON Schemas: `workload-mapping.v1.schema.json`, `migration-manifest.v1.schema.json` (`{ migration_id, run_id, from_attempt, to_attempt, files: [{path, sha256, mode, size}], manifest_sha256, created_at }`), `backend-coverage.v1.schema.json`.
- Tables (`runtime` schema): `enrollment_tokens(token_hash, tenant_id, backend_name, kind, ceiling jsonb, expires_at, used_at)`, `backend_certificates(serial, backend_id, tenant_id, not_before, not_after, revoked_at)`, `capability_verifications(backend_id, key, status, verified_by, evidence_ref, verified_at)`, `project_backend_defaults(tenant_id, project_id, backend_id, changed_by, changed_at)`, `migrations(id, tenant_id, run_id, from_attempt_id, to_attempt_id, manifest_sha256, state)`, `workload_mappings(...)`, `usage_records(...)`.
- Compatibility: worker and broker negotiate `protocol_version` in the first message; the broker rejects unsupported versions with a typed error. Additive fields only within `v1`.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Rogue worker enrolls | One-time tenant-bound token, CA fingerprint pinning, short-lived certificates; tests |
| Spoofing | Worker injects events for another tenant's run | Identity from certificate; assignment and seq checks; quarantine; spoofing corpus |
| Tampering | Workspace snapshot altered in transit | Manifest digests verified at destination; tamper test |
| Repudiation | Disputed switch or migration | Audit entries with actor, decision, manifest digest |
| Information disclosure | Secrets copied during migration | Secrets never in snapshots (tmpfs secrets dir excluded and verified); re-brokered; test scans snapshot for registered fake secrets |
| Information disclosure | SSRF via backend or callback URLs | Worker-initiated connections; SSRF-safe dialer; tests |
| Denial of service | Event floods from a worker | Per-backend rate and size limits; back-pressure on the stream |
| Elevation | Self-reported `vm` isolation used for untrusted code | Probe verification required (4D-F06); test with a lying fake worker |
| Elevation | Sensor scoped to unauthorized workloads | Allowlist from broker only for authorized runs; test |

Residual risks to document: a compromised remote host can falsify its own events and sensor data (signing cannot make a dishonest source truthful); the SSH tunnel in the lab is a test transport, not a production design.

## 12. Evidence, audit and forensic impacts

New evidence: enrollment and certificate lifecycle events, capability verifications, switch and migration records with manifest digests, workload mappings, coverage states, spoofing rejections. In provenance terms, the mapping links runtime entities to sensor observations: sensor events are `observed_by` the collector; the run-to-cgroup link is `observed` by the runtime; agreement of the two independent sources makes the run-to-process relationship `corroborated`. Time proximity alone is never used for attribution. Missing sensor coverage is recorded as a gap.

## 13. Ordered implementation steps

1. Inspect prerequisites; plan into `docs/planning/current.md`; confirm 1D and 2B interfaces.
2. ADRs: enrollment PKI (key types, lifetimes, CA storage in development, production KMS later), worker connection model, migration snapshot format.
3. Implement tokens, development CA, CSR validation, issuance, renewal, revocation; unit tests.
4. Implement worker-initiated mTLS stream, identity binding, heartbeats, event verification, quarantine; spoofing corpus tests.
5. Implement capability verification probes reusing the 4C isolation checks; scheduling guard.
6. Implement the managed sandbox contract and `managedfake` with failure-mode tests.
7. Implement switching API (api-gateway module with 3B authz) and migration orchestration with manifests; tamper tests.
8. Implement disconnect reconciliation, idle TTL, usage records.
9. Implement workload mapping records, ingestion submission, allowlist publisher, coverage reporting; fake-sensor tests.
10. Lab validation: start tunnel, enroll a lab worker, run the 4A contract suite remotely, run probe verification, run migration from the Mac local backend to the lab Docker backend, run the live sensor mapping test (if 1D merged) with owner-entered sudo for the loader; cleanup.
11. CI, docs, traceability; open PR.

## 14. Error handling, retries, idempotency, concurrency, performance and recovery

- Enrollment is idempotent only within the token's single use; a retried request after success returns `ENROLLMENT_TOKEN_USED`; the worker must store its certificate before acknowledging.
- Stream reconnects use exponential backoff with jitter (1 second to 60 seconds); event batches are resent from the last acknowledged seq.
- Migration is a state machine (`requested -> quiescing -> snapshotting -> transferring -> verifying -> starting -> completed`, plus `failed` and `aborted`); each step is persisted before execution; failure leaves the source attempt intact and the run `paused` pending a decision.
- Allowlist publication failures fail closed for sensor scope (no collection for that run) and record a coverage gap; they never widen scope.

## 15. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Token lifecycle, CSR validation, certificate profiles, seq handling, manifest generation determinism, SSRF dialer | macOS, CI |
| Integration (loopback) | Enroll, connect, renew, revoke, spoofing corpus, lying worker, managed double failure modes, switching scenarios, migration with tamper | macOS, CI |
| Contract | 4A `backendtest` against the remote adapter (worker on loopback) and managed double | macOS, CI |
| Lab remote | Worker in guest via reverse tunnel: enroll, probes, remote contract suite, disconnect and reconnect, migration Mac to lab | **Lab** |
| Lab live mapping | Synthetic workload with marker in a container, sensor attached to allowlisted cgroup, mapping resolution, drop counters, detach | **Lab**, requires 1D and owner-authorized loader privileges; else BLOCKED |
| Coverage | Capability and run coverage values per backend type | macOS, CI, lab |

## 16. Reproducible commands (placeholders until code exists)

```bash
cd services/sandbox-manager && go test ./internal/enroll/... ./internal/workerconn/... ./internal/switching/... ./internal/mapping/... -count=1
go run ./cmd/runtime-broker --config ./dev/broker.dev.yaml --listen 127.0.0.1:7443
go run ./cmd/runtimectl enrollments create --tenant <dev-tenant> --name lab-worker --kind remote_vm
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o out/forge-worker ./cmd/forge-worker && shasum -a 256 out/forge-worker
scp out/forge-worker agentforge-lab:~/agentforge-runs/<run-id>/
ssh -N -o ExitOnForwardFailure=yes -R 127.0.0.1:7443:127.0.0.1:7443 agentforge-lab &   # bounded; stop after tests
ssh agentforge-lab '~/agentforge-runs/<run-id>/forge-worker enroll --broker 127.0.0.1:7443 --token-file ~/agentforge-runs/<run-id>/token --ca-fingerprint <fp>'
go run ./cmd/runtimectl contract-test --backend=remote --backend-id <id>
```

## 17. CI, documentation and traceability updates

CI: unit and loopback integration suites, protobuf breaking check. Docs: `docs/operations/linux-validation.md` (remote worker and live mapping procedures and results), `docs/architecture/trust-domains.md` (enrollment, worker identity), `docs/architecture/module-map.md`, `docs/security/threat-model.md`, `docs/api/conventions.md` (switch and migration endpoints if refined), `CHANGELOG.md`, `docs/traceability/matrix.md`, ADRs, planning records.

## 18. Acceptance criteria and definition of done

- [ ] 4D-F01 to 4D-F18 implemented and tested; 4D-N01 to 4D-N07 measured with environment labels.
- [ ] Remote worker in the lab enrolled with mTLS and passed the contract suite at a recorded commit.
- [ ] Switching and migration scenarios pass, including tamper rejection and no silent migration.
- [ ] Live sensor mapping PASS in the lab, or BLOCKED with the exact missing prerequisite (for example 1D not merged).
- [ ] Coverage reported for every backend type.
- [ ] Lab cleanup completed; docs, ADRs, traceability updated; CI green; PR merged or blocker reported.

## 19. Review, rollback and known limitations

Review focus: certificate validation paths, event acceptance checks, migration verification, secret exclusion from snapshots, allowlist scoping. Rollback: revert PR; revoke all development certificates; delete lab worker artifacts. Known limitations: development CA only; lab tunnel is test transport; managed sandbox is a double; ARM64-only live mapping; compromised hosts can lie about themselves.

## 20. Git delivery

Branch `feat/runtime-remote-backends`. PR template with results labeled macOS, CI and lab. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 4D boundary; the Phase 4 gate is a separate session.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-4d-remote-switching-mapping.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include enrollment and spoofing results, switching scenarios, migration digests, live mapping counts and drop counters (or BLOCKED reason), lab readings and cleanup, owner decisions (managed provider, production PKI), PR URL, merge SHA and next step: the [Phase 4 gate session](04-forgeruntime.md).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/04-forgeruntime.md and prompts/04d-remote-backends-switching-sensor-mapping.md completely. Execute only 4D (worker enrollment with mutual TLS, capability verification, managed sandbox contract and double, backend switching without silent migration, explicit migration with attempt lineage, SSRF and spoofing protections, ForgeSensor workload mapping) on macOS and validate the remote worker and live mapping in agentforge-lab over SSH at a recorded commit, document actual results by environment, merge eligible in-scope PRs under the delivery policy, report results and stop at the 4D boundary. Never access the Coolify VPS; no paid resources, public deployment or real secrets.
