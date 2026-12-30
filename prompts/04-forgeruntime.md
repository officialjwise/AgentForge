# Phase 4: ForgeRuntime (phase overview and exit gate)

| Field | Value |
|---|---|
| ID | 4 |
| Title | ForgeRuntime: backends, workspaces, runs, ForgeTerminal, isolation, switching (overview, shared context, exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-24 (DEC-1D-269, recorded in coordination records not yet published): in section 2.1, evidence timelines and verification reports belong to the 2C gate; amended 2026-12-27 (a written decision of 27 December 2026, taken under the owner's authority, recorded in coordination records not yet published): in section 2.1, the file of an approved export belongs to the 2C gate too |
| Parent | Build order, CLAUDE.md section 11 |
| Subphases | [4A](04a-backend-contract-workspace-lifecycle.md) BackendAdapter contract, workspace and run lifecycle; [4B](04b-forgeterminal-execution.md) ForgeTerminal; [4C](04c-container-isolation-egress.md) Docker isolation, egress, credentials, quotas; [4D](04d-remote-backends-switching-sensor-mapping.md) remote backends, enrollment, switching, sensor mapping |
| Prerequisites | Phase 3 gate passed (identity, service identities, tenancy). 4D additionally needs 1D (workload attribution, transport) for sensor mapping. **4A only** may instead enter under the narrow entry exception of section 2.1 ([DEC-1D-190, DEC-1D-200](../docs/planning/decisions.md)); 4B, 4C, 4D and the Phase 4 gate do not. |
| Estimated sessions | 4A: 2; 4B: 2 to 3; 4C: 3; 4D: 2 to 3; phase gate: 1 |
| Environment class | Local macOS for orchestration and portable tests; **Authorized isolated Linux lab** (`ssh agentforge-lab`) for Linux-specific isolation, cgroup and sensor-mapping tests; hosted Linux CI for compile and unprivileged tests. Never the Coolify VPS. |

## Binding boundaries

- No access to the Hostinger KVM 4 / Coolify production VPS (full restriction in section 10). No paid resources, no cloud provisioning, no public deployment, no real secrets, no fabricated results.
- Linux-specific isolation results count only when produced in the authorized lab at a recorded commit SHA. Results from Docker Desktop's internal Linux VM on the Mac or from hosted CI are labeled as such and never substituted for lab evidence.
- Do not install Docker Engine, gVisor or other packages in the lab or on the Mac without Daniel's explicit approval.
- Foundational observability only ([DEC-1D-201](../docs/planning/decisions.md)): the 3A structured-logging and correlation-ID conventions, trace context on runtime events, plain counters. No OpenTelemetry collector, dashboards or alerting until 10A is authorized.

## 1. Objective and outcome

Phase 4 delivers ForgeRuntime, the execution plane that later agents use to do real work. When Phase 4 is done:

- A common `BackendAdapter` contract covers register, capabilities, health, create/resume/cancel run, workspace lifecycle, streamed events, artifact references, resource limits and cleanup, with a shared contract test suite that every adapter passes.
- Backends exist for: **local** (explicit workspace authorization, least privilege, visibly weaker guarantees, opt-in only), **Docker** (isolated per run, no host Docker socket inside the agent), **self-hosted VM or remote server** (mutual authentication, worker-initiated connection), and the **managed cloud sandbox** contract with a test double (short-lived identity; no paid provider).
- ForgeTerminal (Go) runs real processes with argv invocation, an explicit shell mode, PTY sessions, bounded output, process groups, timeouts, descendant termination, exit code and signal recording, and authenticated streaming suitable for an xterm.js client.
- Untrusted code defaults to an isolated sandbox: read-only root where compatible, non-root user, resource quotas, deny-by-default egress with approved destinations, a secret broker, no ambient cloud credentials, hard timeouts.
- Backend switching preserves project context without silently migrating running tasks or copying secrets or workspaces; explicit migration preserves run IDs and creates new attempt lineage.
- Runtime workload identity is mapped to ForgeSensor scope (cgroup, container, boot ID) so Linux observations can be correlated with runs, and coverage is reported honestly.

## 2. Phase dependency graph and repository prerequisites

```mermaid
flowchart LR
  G3{"Phase 3 gate"} --> A["4A BackendAdapter contract, workspace and run lifecycle"]
  A --> B["4B ForgeTerminal execution"]
  B --> C["4C Docker isolation, egress, credentials, quotas"]
  C --> D["4D Remote backends, enrollment, switching, sensor mapping"]
  S1D["1D Workload attribution, transport, spool"] --> D
  A --> P5["5 ForgeMCP and Git (needs 3 and 4A)"]
  B --> P6["6 ForgeCore (needs 4B and 5A)"]
  B --> P6E["6E ForgeBrowser (needs 4B)"]
  D --> G4{"Phase 4 exit gate"}
```

Verify before starting any Phase 4 session:

- Phase 3 gate recorded as passed in `docs/planning/implementation-status.md`, or, for 4A only, every condition of the entry exception in section 2.1 met; service identities and tenancy endpoints exist in `services/api-gateway`.
- Migration mechanism and conventions from 3A (`docs/adr/`, `services/api-gateway/migrations/README.md`); Phase 4 owns a new `runtime` schema using the same runner.
- Go toolchain on the Mac: `go version` (a currently supported release; verify that it includes `os.Root`, introduced in Go 1.24, which 4A relies on for traversal-resistant file access). If Go is missing, report and ask Daniel before installing.
- Protobuf tooling decision (candidates: `buf` for lint and breaking checks, Connect or grpc-go for RPC); record in an ADR in 4A.
- For 4D: 1D delivered workload attribution interfaces in `native/forge-sensor` and the transport contract in `packages/contracts` (inspect exact paths).
- Lab reachability (local sessions only) using the workflow in section 9.

### 2.1 Entry exception for 4A only

**The Phase 3 gate is closed since 29 December 2026, for development with made-up data only ([report](../docs/planning/handoffs/2026-12-29-phase-3-gate.md#13-the-owners-answers)). 4A was built under this exception before that, and nothing needs it any more.** The rest of this section says what held until then.

This section records owner decisions [DEC-1D-190 and DEC-1D-200](../docs/planning/decisions.md). The Phase 3 gate is not passed while its evidence API part is **Blocked**. It stays Blocked until the evidence vault (2B) and its live dependencies exist and are verified, and nothing in this section changes that.

Phase 4A may begin without the complete evidence vault only when every one of these conditions holds and is recorded:

1. Phase 3C is merged.
2. Post-merge CI is green on the exact `main` revision the Phase 3 gate is run against.
3. The Phase 3 gate has been executed on that revision and its report records each item as Passed, Failed or Blocked.
4. Every applicable non-evidence gate item is Passed: cross-tenant isolation, permission matrix, identity and session flows, versioned contracts, secure logs, the 3C administration foundation and the remaining master-prompt items.
5. No critical identity, authorization, tenancy or isolation finding is unresolved.
6. The gate report names every evidence item that is still Blocked, with the dependency that blocks it.
7. The gate report confirms, item by item, that Phase 4A depends on none of those blocked capabilities. In particular, the runtime-to-evidence consumer of [4A section 11](04a-backend-contract-workspace-lifecycle.md#11-evidence-audit-and-forensic-impacts) stays out of scope until the 2B ingestion contracts are available. 4A emits runtime events through its outbox only.
8. Daniel has reviewed the gate report.
9. Daniel has separately instructed that 4A implementation begin. Meeting conditions 1 to 8 does not start it.

Outstanding Phase 3 items when this exception was published (2026-12-23, main `6ef2f74`). The gate report re-checks each at the revision it is run on, and a later fix is recorded there, not here:

| Item | State | Blocks the gate? | Needed by 4A? |
|---|---|---|---|
| 3C, platform administration foundation (FR-ADM-002 to 018, 024, 026, 028 to 030, FR-IDN-009, NFR-ADM-001 to 003, 005, 006) | Planned; not merged | Yes; condition 1 | No: 4A uses service identities and tenancy, not the staff realm |
| Evidence API reading the real vault (FR-IDN-007) | In progress. No longer Blocked for the gate: the API reads evidence from the real vault process in a [joint test](../docs/evidence/phase-3b/README.md#with-the-real-vault-2026-12-28), with made-up data and a vault made for that run, and from [one that stays](../docs/evidence/phase-3b/README.md#with-a-vault-that-stays-2026-12-29) on a developer's computer. No staging or production exists. Timelines and verification reports (DEC-1D-269, recorded in coordination records not yet published) and the file of an approved export (a written decision of 27 December 2026, taken under the owner's authority, recorded in coordination records not yet published) belong to the 2C gate ([Phase 3 overview section 17](03-identity-control-plane.md#17-phase-3-exit-gate-from-claudemd-section-11-verbatim-in-substance)) | Yes; the joint test has to pass at the gate's revision or with the same code. Timelines, verification reports and the export file do not block it | No: 4A emits runtime events to its outbox only (condition 7) |
| The platform's evidence submissions forwarded to the vault (FR-ADM-009; first cited here as FR-ADM-010, the first-owner ceremony, corrected 2026-12-24) | Recorded, not forwarded; not built. Moved to before staging by a written decision of the owner, 28 December 2026 (recorded in coordination records not yet published), on two conditions: it is mandatory before staging, and only made-up data is used until then ([DC-ADM-019](../docs/planning/deferred-capabilities.md)). The decisions of the customer API are a gap of their own, which that decision does not cover ([DC-EVD-041](../docs/planning/deferred-capabilities.md)) | No, since 28 December 2026. The gate report names it as moved, never as passed | No |
| Least privilege across the platform (FR-SEC-007) | In progress; the customer API part implemented | Partly; the gate report states which part | Yes, in its own scope: 4A applies deny-by-default to the runtime broker and its `runtime` schema |
| Refresh-token reuse rejection | Configured and checked by hand; automated test missing | Yes (identity flows) | Indirectly: 4A validates service tokens, not refresh tokens |
| Identity-provider readiness | Correction not merged | Yes (identity flows) | Indirectly: the broker needs a known readiness signal for token validation |
| Real-broker dead letter (G-5) | Real connection failures tested; broker-stopped case untested | No (outbox reliability follow-up) | Yes: 4A uses the same outbox pattern and inherits the gap until it is closed |
| Pinned action runtime in CI (G-1) | Open | No (CI hygiene) | No |
| Live Google and GitHub sign-in | In verification with the owner's local credentials | No (provider validation, recorded separately) | No |
| Real e-mail delivery | Not authorized | No | No |
| 3A and 3B requirements marked Implemented | Implemented. Both accepted for development only on 2026-12-28 (terms and limits of [3A](../docs/evidence/phase-3a/acceptance.md#acceptance) and [3B](../docs/planning/current.md#accepted-for-development-only)) | Gate items pass or fail on the gate run, not on this table | Yes: 4A builds on the 3B token format and JWKS, and the 3A migration runner |

**Added 2026-12-28:** the table is about the entry of 4A, and several rows still give the state of that day. 3A, 3B, 3C and 4A have since been [accepted for development only](../docs/planning/current.md#accepted-for-development-only).

Risks accepted by entering 4A early, each to be named in the gate report:

- **Contract drift.** 4A builds on 3B's service-token format, audience and JWKS, and on 3A's migration and outbox conventions, before 3B is formally accepted. A later change to them means rework in 4A. Mitigation: 4A pins the versions it consumes and its contract tests fail on drift.
- **An evidence gap.** Until 2B is merged, runtime events are not mapped to evidence. Runs made in that period have no independent evidence record. Mitigation: those runs are development-only and synthetic, and 4A records the gap in its coverage report.
- **Inherited reliability gap.** The outbox's dead letter with the broker stopped is untested (G-5). 4A must not claim more delivery guarantees than the outbox has shown.
- **Trusted local execution.** The local backend has weaker guarantees and must never be presented or selected as an isolated sandbox. Isolation arrives only with 4C.

Restrictions while 4A runs under the exception:

- 4A runs with synthetic workspaces and local development identities only. No customer data, real credentials, deployment, provisioning, public endpoint, real e-mail or lab privilege.
- Nothing in 4A reads or writes the evidence vault, case or custody records, or claims evidence coverage.
- 4A does not change 3A, 3B or 3C code, migrations or contracts. It consumes them, and any needed change goes to their owning session.
- Foundational observability only ([DEC-1D-201](../docs/planning/decisions.md)): the 3A structured-logging and correlation-ID conventions, trace context carried on runtime events, and plain counters for runs, cancellations and cleanups. No OpenTelemetry collector, dashboards or alerting; those stay with 10A, which is deferred.

Acceptance conditions:

- 4A may be merged when its own acceptance criteria and CI pass, under the normal delivery rules.
- Its formal acceptance is reviewed only after the Phase 3 gate passes in full, evidence items included, unless Daniel records an explicit decision accepting 4A with named open items. Starting or merging 4A is not acceptance of 4A or of Phase 3 ([DEC-1D-199](../docs/planning/decisions.md)).
- If a Phase 3 item fails after 4A has started, the 4A session stops, reports which 4A work depends on it, and waits for Daniel.

Limits of the exception:

- It applies to 4A alone. It does not extend to 4B, 4C, 4D, the Phase 4 gate, Phase 5 or any later phase or gate. Each of those either uses the normal prerequisites or needs its own owner decision.
- It does not record the Phase 3 gate as passed. `docs/planning/implementation-status.md` keeps Phase 3 at its actual status, with the evidence items Blocked, and notes that 4A entered under this exception.
- It authorizes no implementation by itself, and none has started.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely, especially section 4 (local-first policy, dedicated lab, production protection), section 5 (owned agent execution system, tools), section 6 (runtime and backend switching), section 8 and section 12. Then [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [docs/planning/current.md](../docs/planning/current.md), the latest handoff, [docs/operations/linux-validation.md](../docs/operations/linux-validation.md), [docs/operations/environment-matrix.md](../docs/operations/environment-matrix.md), [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md), [docs/security/threat-model.md](../docs/security/threat-model.md), [ADR-0006](../docs/adr/ADR-0006-polyglot-stack.md), [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md), SRS sections RUN, TRM, SEC, EVD, and prior prompts [03](03-identity-control-plane.md), [01d](01d-transport-spool-health.md), [02b](02b-ingestion-vault-custody.md).

## 4. Claude Code model and effort (phase gate session)

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | The gate correlates lab isolation evidence, credential and egress boundaries, cleanup and switching across four subphases. |
| Lower-cost alternative | `sonnet` at `high` if all subphase evidence is already complete and the session only re-runs and records checks. |
| Escalation triggers | Any isolation escape, egress leak, credential exposure or unexplained cleanup residue: switch to `fable` (`/model fable`, explicit, may bill to usage credits) for the security review. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+. Confirm availability in `/model`; entitlements are not assumed. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer. This is about the Claude Code session that builds AgentForge, not AgentForge's runtime providers.

## 5. Environment and tooling matrix

| Work | macOS (local) | Hosted Linux CI | Authorized lab (`agentforge-lab`) | Coolify VPS |
|---|---|---|---|---|
| Go build, unit tests, `go vet`, race tests | Yes | Yes | Optional compile check | Never |
| BackendAdapter contract suite with fake and local adapters | Yes | Yes | Optional | Never |
| PTY and process-group tests (POSIX) | Yes (macOS semantics) | Yes (Linux, unprivileged) | Yes (authoritative Linux semantics) | Never |
| cgroup v2 limits, `cgroup.kill`, descendant containment | No (not Linux) | Unprivileged checks only | **Required** | Never |
| Docker isolation (read-only root, caps, seccomp, network none, egress proxy) | Docker Desktop VM results labeled "macOS Docker VM", informative only | Labeled "hosted CI Docker", informative only | **Required for gate** (Docker Engine presence must be verified; install only with approval) | Never |
| gVisor evaluation | No | No | Optional, only after approval and testing | Never |
| Remote backend with mutual TLS | Broker on Mac | Unit and loopback integration | Worker runs in the guest, dials the Mac broker | Never |
| Sensor workload mapping with live ForgeSensor | No | No | **Required** if Phase 1 live sensor exists; otherwise Blocked | Never |
| Nested virtualization, `/dev/kvm`, Firecracker | No | No | Unavailable unless separately verified | Never |

Pin versions once verified; no `latest` tags; images pinned by multi-arch digest.

## 6. Scope and explicit exclusions

In scope: everything in section 1.

Excluded: Kubernetes and EKS backends (Phase 9, after isolation and coverage testing); gVisor as a default (evaluation only); Firecracker or other microVM implementations beyond contracts and test doubles (no compatible hardware environment is approved); paid managed sandbox providers (contract and double only); browser forwarding UI and terminal UI in Forge Web or IDE (Phases 11 and 12); MCP tools (Phase 5); agent loop (Phase 6); production deployment of any runtime component.

## 7. Phase-wide architecture and module boundaries

```mermaid
flowchart TD
  H["Callers: ForgeHarness (6), MCP gateway (5), runtimectl (dev)"] -->|"gRPC, service identity"| BR["runtime-broker (Go)"]
  BR --> REG["Backend registry and capability store"]
  BR --> SM["Run and workspace state machines (PostgreSQL runtime schema)"]
  BR --> PDV["Policy decision verifier seam (static dev verifier until 5A)"]
  BR -->|"worker-initiated mTLS stream"| W1["forge-worker: local backend (macOS)"]
  BR --> W2["forge-worker: Docker backend (lab)"]
  BR --> W3["forge-worker: remote VM backend (lab guest)"]
  BR --> W4["managed sandbox contract (test double)"]
  W2 --> CT["Per-run container: non-root, read-only root, no Docker socket"]
  CT --> EG["Egress proxy: deny by default, allowlist, SSRF checks"]
  W2 --> SB["Secret broker: short-lived scoped grants"]
  W2 --> MAP["Workload mapping record: run, attempt, container, cgroup, boot ID"]
  MAP --> EV["Evidence ingestion (2B)"]
  SEN["ForgeSensor (1D) scoped by cgroup allowlist"] --> EV
```

- Go module `services/sandbox-manager` (name from the CLAUDE.md layout) with binaries `cmd/runtime-broker`, `cmd/forge-worker`, `cmd/runtimectl`. ForgeTerminal is a package inside the worker (`internal/terminal`), not a separate service, until an ADR justifies otherwise.
- Contracts: `packages/protobuf/forge/runtime/v1/*.proto` for broker and worker RPC; JSON Schemas for run events in `packages/contracts/runtime/`.
- The broker is the policy enforcement point for runtime actions: no run starts without a verified policy decision reference (static development verifier refuses to operate outside `dev` and `test` environments; 5A replaces it).
- Callers never talk to workers directly; workers never receive control-plane credentials.

## 8. Phase-wide contracts and state

Shared identifiers: `tenant_id`, `principal_id`, `project_id`, `backend_id`, `workspace_id`, `run_id`, `attempt_id`, `process_id` (runtime-assigned, not the OS PID), `trace_id`. OS PIDs, container IDs, cgroup IDs and boot IDs are recorded as observed attributes, never as identity keys alone (PID reuse).

Run lifecycle (detailed in 4A):

```mermaid
stateDiagram-v2
  [*] --> accepted
  accepted --> provisioning
  provisioning --> ready
  provisioning --> failed
  ready --> running
  running --> stopping: cancel or timeout
  running --> exited
  running --> lost: worker disconnected
  stopping --> exited
  lost --> reconciling
  reconciling --> exited
  reconciling --> unknown_outcome
  exited --> cleaning_up
  failed --> cleaning_up
  unknown_outcome --> cleaning_up
  cleaning_up --> closed
  closed --> [*]
```

`exited` carries a terminal result: `succeeded`, `failed`, `cancelled`, `timed_out` or `killed`. Client disconnect never cancels a run; cancel is an explicit, authorized request.

## 9. Operational Linux validation lab (binding; carried from CLAUDE.md section 4)

**Status:** `agentforge-lab` is installed, SSH-accessible and validated per owner-provided transcripts (2026-12-06). Do not reintroduce any "VM not installed" or "SSH pending" assumption.

| Item | Baseline |
|---|---|
| Host | Apple M2 MacBook Pro, ARM64, 8 logical CPUs, 8 GiB RAM, macOS 26.5.1; Oracle VirtualBox |
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Resources | 2 vCPUs; 2048 MiB configured (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB virtual disk (24 GB available at inventory); no swap at inventory |
| Access | Non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; passphrase-protected key, never copied to the guest, repository or cloud |
| Observed toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb); CMake 3.28.3; Ninja 1.11.1; libbpf dev 1.3.0; bpftool 7.4.0 (own libbpf 1.4); readable kernel BTF |
| Probed kernel features | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array, ringbuf maps; `inode_storage` unavailable; uprobe config enabled (attachment not proven); BPF restricted to privileged users (retain) |
| Snapshot | Powered-off baseline `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore never exercised; never restore automatically |
| Not in the recorded baseline | Docker Engine, container runtimes, gVisor, Go toolchain: verify read-only; installation requires explicit owner approval and a documented lab-only bootstrap |
| Unverified | CO-RE relocation, x86-64 live support, actual LSM enforcement, other hooks, load and long-running tests, nested virtualization, full product integration, production readiness |

**Reference smoke tests (owner-reported historical reference evidence, not repository test evidence, not proof that the AgentForge sensor exists):** the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/` attaches a C program to `tracepoint/syscalls/sys_enter_getpid`, filters by the collector PID and sends PID plus monotonic timestamp through a BPF ring buffer to a C++20/libbpf collector. First run: PID 2693, timestamp 1389410861991 ns. Second run after shutdown, snapshot and restart: PID 981, timestamp 89864725320 ns. Both reported `ALL SMOKE TESTS PASSED`. Values are illustrative, timestamps are not wall-clock UTC, and independent detach/leak verification is outstanding.

**Binding SSH workflow (local Claude Code only):**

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

Rules: start the VM only if it is stopped; never blindly restart a running guest. If BatchMode fails (locked key or stopped VM), report the blocker and ask Daniel; never bypass authentication or disable host-key checks. Validate hostname and the expected checkout before work. Use bounded SSH commands, propagate remote exit codes, record the exact command, commit SHA and sanitized output. Push the reviewed feature branch, then fetch and check out the exact commit in a separate unprivileged checkout in the guest; never sync uncommitted changes, secrets or `.env` files. Compile as the non-root user; one build job by default, at most two if measured memory permits. Privileged steps (Docker daemon access, cgroup writes, BPF) need explicit scoped authorization and an owner-entered sudo password in an interactive terminal; never capture the password or configure unrestricted passwordless sudo. Shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'`, then verify with `VBoxManage list runningvms`. Cloud sessions and hosted CI cannot reach the lab; they prepare scripts and docs and defer execution to Daniel's local session.

**Resource budget:** 2 vCPUs and 2048 MiB by default; raise to 3072 MiB only when needed, host memory pressure permits and Daniel agrees. At most two concurrent test containers in the guest, each with memory at most 256 MiB unless a test documents more. Do not run Docker Desktop on the Mac, the full platform stack, an IDE build and lab isolation tests concurrently on the 8 GiB host. Bound test duration (each lab test under 10 minutes), output and disk use.

**Cleanup and export checklist (every lab session):**

- [ ] Remove all containers, networks and volumes created by the run (label filter `agentforge.test-run=<id>`); verify none remain.
- [ ] Stop workers and helper processes; verify with `pgrep -u officialjwise -fl forge-` that none remain.
- [ ] Remove temporary enrollment tokens, test certificates and brokered credentials from the guest.
- [ ] Record `df -h /` and `free -h` before and after.
- [ ] Export sanitized reports with a SHA-256 manifest to `docs/evidence/phase-4x/` (small text only) or approved private storage; no raw telemetry or large dumps in Git.
- [ ] Power off when idle (with approval) and verify VM state.
- [ ] Take or delete snapshots only with owner approval and sufficient disk space.

**Nested virtualization:** treat nested KVM, `/dev/kvm`, Firecracker and hardware-backed inner VM tests as unavailable on the M2/VirtualBox lab unless separately verified. They are not dependencies for Docker, cgroups, eBPF or the portable forensic engine. Implement capability-aware adapters that report `unsupported` or `not_verified` explicitly; develop VM/microVM contracts and test doubles without claiming real runtime tests. gVisor Systrap does not require nested virtualization, but ARM64 and kernel support and sensor visibility must be verified separately. No purchase, provisioning or silent isolation downgrade.

## 10. Production-host restriction (binding; restated for Phase 4)

The existing Hostinger KVM 4 VPS (4 vCPU, 16 GB RAM) runs Coolify with active production applications. It is not a lab, staging environment or CI runner, and its OS, kernel, capabilities and free capacity are unverified. During Phase 4 never: SSH to it; create users; install packages; change SSH configuration or keys, UFW/iptables/nftables or provider firewalls; change sysctls or kernel settings; mount filesystems; upgrade or reboot; start or stop Docker or Coolify; modify reverse proxies or networks; access production containers, volumes, logs or credentials; open ports; run a self-hosted CI runner; deploy AgentForge; collect telemetry; run BPF probes (even `bpftool feature probe` can load programs), hostile workloads, isolation experiments or stress tests; or use its Docker socket or applications as fixtures. Containers and cgroups there share the production kernel and are not an isolation boundary. Coolify's Docker-published ports can bypass ordinary UFW rules, so generic hardening must not be applied. Any exception needs separate, specific owner approval with an impact and rollback plan, outside this phase.

## 11. Phase-wide security and evidence summary

| Threat | Phase 4 control |
|---|---|
| Hostile code escapes workspace | Container isolation defaults (4C); VM backend for stronger isolation where validated; capability report never overstates |
| Agent reaches Docker daemon | No socket mounts; broker-only daemon access; test asserts socket absent in containers |
| Credential exfiltration | Secret broker with short-lived scoped grants; egress deny-by-default; no ambient cloud credentials |
| Backend spoofing or event injection | mTLS enrollment, identity from certificate, run-to-backend binding, per-stream sequence numbers |
| SSRF through backend URLs | Worker-initiated connections; URL validation and private-range blocking for any outbound dial |
| Silent migration or secret copy | Explicit authorized migration only; secrets re-brokered, never copied |
| Orphaned processes and resources | Process groups, cgroup kill, cleanup reports verified in tests |

Evidence: runtime emits process start/exit records, exit codes and signals, output digests, workspace file hashes for changed files, cleanup reports, and workload mapping records to ingestion (2B), with coverage indicators. Runtime records are agent-side operational evidence; ForgeSensor observations are independent corroboration where available.

## 12. Subphase order and gate procedure

1. [4A](04a-backend-contract-workspace-lifecycle.md), 2. [4B](04b-forgeterminal-execution.md), 3. [4C](04c-container-isolation-egress.md), 4. [4D](04d-remote-backends-switching-sensor-mapping.md); each in its own sessions, each merged before the next.
5. Gate session: on `main` at a recorded commit, re-run portable suites locally, then the lab suites over SSH, collect sanitized evidence in `docs/evidence/phase-4/README.md`, update status and stop.

## 13. Error handling and recovery (phase rules)

Persist run and workspace state before side effects; reconcile `lost` runs by querying the worker after reconnect; when the outcome cannot be established, mark `unknown_outcome` and never replay a consequential process automatically. Cleanup is idempotent and produces a report listing what was removed and what could not be removed. Fail closed for high-risk actions if policy verification, secret broker or egress proxy is unavailable.

## 14. Phase gate test plan

| Check | Label |
|---|---|
| Contract suite for local, fake, Docker, remote and managed-double adapters | macOS local and hosted CI (mock and local); lab for Docker and remote |
| ForgeTerminal process, PTY, timeout, descendant termination | macOS and lab, separately reported |
| Isolation: non-root, read-only root, capabilities, seccomp, no Docker socket, quotas | **Lab** |
| Egress: default deny, allowlisted destination, SSRF to private ranges and metadata addresses blocked | **Lab** |
| Credentials: no ambient credentials, brokered secret scoped and expired | **Lab** and local |
| Cancellation and cleanup with residue check | macOS and lab |
| Backend switch without silent migration; explicit migration with lineage | Local and lab |
| Coverage report: sensor available, partial, unsupported | Lab (live sensor) or Blocked |

## 15. Reproducible commands (placeholders until tools exist)

```bash
cd services/sandbox-manager && go test ./... && go test -race ./... && go vet ./...
cd services/sandbox-manager && go run ./cmd/runtimectl contract-test --backend=fake
git push origin <feature-branch>      # then, in the lab:
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'cd ~/src/AgentForge && git fetch origin && git checkout --detach <commit-sha> && git rev-parse HEAD'
ssh agentforge-lab 'cd ~/src/AgentForge/services/sandbox-manager && go test ./internal/isolation/... -run Lab -count=1 -p 1'
```

The lab checkout path `~/src/AgentForge` is a proposal; record the actual path used.

## 16. CI, documentation and traceability

CI gains a Go job (gofmt check, `go vet`, `go test -race`, golangci-lint as configured, protobuf lint and breaking check) and keeps privileged and lab tests out of hosted CI. Update `docs/operations/linux-validation.md` (Phase 4 lab procedures and results), `docs/operations/environment-matrix.md`, `docs/architecture/module-map.md`, `docs/architecture/trust-domains.md`, `docs/security/threat-model.md`, `docs/traceability/matrix.md` (FR-RUN-*, FR-TRM-*, NFR-RUN-*, FR-SEC-*, FR-EVD-*), `DEVELOPMENT.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md` and planning records.

## 17. Phase 4 EXIT GATE (from CLAUDE.md section 11, verbatim in substance)

Phase 4 builds the local/remote contract, isolated Docker/VM workspace, backend enrollment and capability/health, workspace and run state, cancellation, ForgeTerminal (real processes and PTYs), secure file/process execution and sensor mapping. The exit gate is:

- [ ] **Reproducible isolated run**, with Linux-only isolation tests executed in the dedicated lab (`agentforge-lab`), never on the Coolify production host, at a recorded commit SHA.
- [ ] **Credential and egress boundaries** tested: no ambient credentials, brokered short-lived secrets, deny-by-default egress, allowlisted destinations, SSRF and metadata-address blocking.
- [ ] **Cancellation and cleanup** tested: graceful and forced cancel, descendant termination, residue checks for processes, containers, networks, volumes and credentials.
- [ ] **Backend switch** tested: project context preserved, no silent migration of running tasks, no secret or workspace copy, explicit migration with hash verification, preserved run ID and new attempt lineage.
- [ ] **Coverage tests**: capability and sensor coverage reported as available, partial, unsupported or not verified; never claimed beyond evidence.
- [ ] Master prompt row 4 satisfied: enrolled execution workers, isolation/egress/credential/resource limits, ForgeTerminal real processes and PTYs, cancellation, cleanup, backend switching and sensor mapping; Linux-specific container/VM isolation in the dedicated lab only.
- [ ] Lab cleanup checklist completed and recorded; nested virtualization recorded as unavailable unless separately verified.

If the lab is unavailable or Docker Engine installation is not approved, Linux isolation items are **Blocked**, not passed; portable work may still merge.

## 18. Acceptance and definition of done (phase)

All gate items checked with evidence; all four subphases merged with their own acceptance met; no unresolved critical isolation or credential finding; ADRs for runtime RPC, isolation defaults and enrollment PKI recorded; owner review requested.

## 19. Review, rollback and known limitations

Rollback through revert PRs and lab cleanup; snapshot restore only with owner approval. Known limitations to state: macOS local backend has weak isolation by design; ARM64 lab only (x86-64 live behavior unverified); no microVM backend; gVisor not default; managed sandbox is a test double. Owner decisions: Docker Engine installation in the lab (to be decided, owner), gVisor evaluation (to be decided, owner), managed sandbox provider (to be decided, owner; no paid provider in Phase 4).

## 20. Git delivery

One branch per subphase (`feat/runtime-backend-contract`, `feat/forgeterminal`, `feat/runtime-container-isolation`, `feat/runtime-remote-backends`) and `docs/phase-4-gate-evidence`. Standing delivery policy: inspect the actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop at the phase boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-4-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md), plus updates to [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): commit SHA, each gate item with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, environment for each result (macOS, hosted CI, macOS Docker VM, lab), exact commands and exit codes, lab resource readings and cleanup confirmation, owner decisions, PR URLs and merge SHAs, next prompt (Phase 5 overview and 5A) with model and effort.

## 22. Session start instruction (phase gate)

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/04-forgeruntime.md completely. Execute only the Phase 4 exit-gate verification: confirm 4A to 4D are merged, re-run portable suites locally and Linux isolation suites in agentforge-lab over SSH at a recorded commit, complete the lab cleanup checklist, record evidence and status, merge eligible in-scope documentation PRs under the delivery policy, report results and stop at the phase boundary. Never access the Coolify VPS; no paid resources, public deployment or real secrets.
