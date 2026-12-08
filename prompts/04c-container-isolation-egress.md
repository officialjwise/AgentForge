# 4C: Docker isolation, egress, credentials and quotas

| Field | Value |
|---|---|
| ID | 4C |
| Title | Docker per-run isolation, deny-by-default egress, secret broker, quotas, gVisor evaluation |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0); amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): per-user and per-project quotas; resource limits re-verified on the managed fleet in 9C-2 |
| Parent phase | [Phase 4 overview and exit gate](04-forgeruntime.md) |
| Prerequisites | 4B merged (ForgeTerminal, cross-compiled lab workflow). Owner approval for Docker Engine in the lab if it is not already present. |
| Estimated sessions | 3 (1: Docker adapter, in-container supervisor, hardening defaults, portable tests; 2: egress proxy, SSRF corpus, secret broker; 3: lab validation, quotas, cleanup, optional gVisor evaluation) |
| Environment class | Local macOS for implementation and unit tests; **authorized isolated Linux lab** (`agentforge-lab`) for every isolation claim; hosted CI and Docker Desktop results are informative only. Never the Coolify VPS. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS: no SSH, no Docker socket, no containers, no probes, no tests, no deployment (full restriction in the [Phase 4 overview section 10](04-forgeruntime.md)). Its containers share a production kernel and are not an isolation boundary.
- Isolation claims require lab evidence at a recorded commit SHA. Results from Docker Desktop's Linux VM on the Mac are labeled "macOS Docker VM (informative)"; hosted CI Docker results are labeled "hosted CI Docker (informative)".
- Containers alone are not sufficient for hostile code. Capability reports must say `container`, not `vm`; never overstate.
- No paid resources, public deployment, real secrets (synthetic secrets only) or fabricated results. Do not install Docker Engine, gVisor or AppArmor/seccomp tooling without explicit owner approval.
- Security tests use synthetic canary data and isolated targets only; never scan or attack external hosts.

## 1. Objective and outcome

Make untrusted execution default to an isolated sandbox. When 4C is done:

- A Docker backend adapter runs each run in its own container with: non-root user, read-only root filesystem, all capabilities dropped, `no-new-privileges`, the default (or reviewed custom) seccomp profile, AppArmor profile where available, private PID/IPC/UTS namespaces, no devices, no host mounts except the per-run workspace and run directory, no Docker socket, CPU, memory (no swap), pids and file descriptor limits, and hard timeouts.
- Network egress is denied by default (`network none`). Approved destinations are reached only through an egress proxy that enforces an allowlist, resolves DNS itself, blocks private, loopback, link-local, metadata and other reserved ranges, pins the vetted IP to defeat DNS rebinding, and re-checks redirects.
- A secret broker issues short-lived, narrowly scoped credentials for a run, delivers them without environment variables, registers them with the ForgeTerminal redactor and expires or revokes them at run end. No ambient cloud credentials reach any container.
- Per-tenant quotas and per-run limits are enforced or honestly reported as advisory or unsupported (for example disk quotas on ext4 overlay).
- Cleanup leaves zero residue (containers, networks, volumes, run directories, credentials) and produces a report.
- gVisor (runsc) is evaluated in the lab only after owner approval and testing; it is never the default and its sensor visibility gap is documented.
- The 4A contract suite and a new isolation suite pass in the lab.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  B["4B ForgeTerminal"] --> D1["4C.1 Docker adapter and in-container supervisor"]
  D1 --> D2["4C.2 Hardening defaults and mount allowlist"]
  D2 --> D3["4C.3 Egress proxy and SSRF corpus"]
  D3 --> D4["4C.4 Secret broker and redaction registration"]
  D4 --> D5["4C.5 Quotas, cleanup, lab validation"]
  D5 --> D6["4C.6 Optional gVisor evaluation (approval)"]
  D5 --> N4D["4D Remote backends, switching, sensor mapping"]
```

Verify before starting:

- 4B merged; ForgeTerminal is the executor; cross-compiled lab test workflow documented.
- In the lab, read-only: `command -v docker`, `docker version` (if present), `docker info --format '{{.SecurityOptions}} {{.CgroupVersion}} {{.Driver}}'`, `aa-status` availability, cgroup v2 mount. If Docker Engine is absent, prepare a lab-only, non-executing bootstrap section in `docs/operations/linux-validation.md` based on Docker's official Ubuntu ARM64 instructions (verify the current procedure, pin the package version) and request owner approval before running anything. Note that membership in the `docker` group is equivalent to root on that host; evaluate rootless Docker mode in an ADR.
- On the Mac: whether Docker Desktop or another engine is installed (owner decision recorded in Phase 3); it is optional for 4C.
- Base images: choose minimal images available for `linux/arm64` and `linux/amd64`, pin by index digest, record licenses.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 6 (sandbox defaults, container limits, gVisor visibility), section 5 (tools: no unrestricted sudo, host mounts, Docker socket or ambient credentials; dependency installation policy-gated), section 4 (lab, nested virtualization, production protection), section 8 (privacy, security testing only on authorized targets) and section 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 4 overview](04-forgeruntime.md); [4A](04a-backend-contract-workspace-lifecycle.md) and [4B](04b-forgeterminal-execution.md) prompts; [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md); SRS RUN, SEC and PRV sections. External references to read at implementation time: Docker Engine security documentation, Docker seccomp and AppArmor documentation, gVisor platforms guide (https://gvisor.dev/docs/architecture_guide/platforms/).

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `xhigh` |
| Reason | Security-critical isolation and egress design where a single missed path (host bridge IP, metadata address, redirect, environment leak) defeats the boundary. |
| Lower-cost alternative | `opus` at `high` for session 1 (adapter plumbing) and test authoring. |
| Escalation triggers | Any escape, egress leak or secret exposure in tests: switch to `fable` (`/model fable`, explicit, may bill to usage credits) for a threat-model review before fixing. |
| Start | `claude --model opus --effort xhigh` or `/model opus`, `/effort xhigh`. Settings `effortLevel` accepts `xhigh`. |

`opus` needs Claude Code v2.1.280+; `fable` needs v2.1.321+. Confirm availability in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | macOS | Hosted CI | Lab (`agentforge-lab`) |
|---|---|---|---|
| Adapter unit tests with a mocked Docker API | Yes | Yes | Optional |
| Container hardening and isolation suite | Docker Desktop VM, informative | Hosted Docker, informative | **Required** |
| Egress proxy unit tests and SSRF corpus against a local fake resolver | Yes | Yes | Yes |
| Egress enforcement end to end (container to proxy to allowlisted test server) | Informative | Informative | **Required** |
| Secret broker with fake provider | Yes | Yes | Yes |
| Quotas (memory OOM, pids, CPU) | Informative | Informative | **Required** |
| gVisor (runsc, Systrap) | No | No | Optional, approval required |
| Docker Engine client library | Candidate: official Docker Go SDK (Apache-2.0); verify module path and API version negotiation | | |

Allowlisted test destination for egress tests: a local test HTTP server started by the test inside the lab guest on a non-bridge address, or a loopback-only server reached through the proxy. Never use external internet hosts as test targets beyond a single owner-approved public endpoint, and never scan.

## 6. Operational Linux validation lab (binding)

Status: `agentforge-lab` is installed and validated per owner-provided transcripts (2026-12-06); never reintroduce "VM not installed" or "SSH pending" assumptions.

| Item | Baseline |
|---|---|
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` on VirtualBox, Apple M2 host with 8 GiB RAM |
| Resources | 2 vCPUs; 2048 MiB (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB disk (24 GB available at inventory); no swap at inventory |
| Access | User `officialjwise`; NAT `127.0.0.1:2222` to guest 22; alias `agentforge-lab`; passphrase-protected key never copied to guest, repository or cloud |
| Observed toolchain | GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb), CMake 3.28.3, Ninja 1.11.1, libbpf dev 1.3.0, bpftool 7.4.0 (libbpf 1.4), readable BTF |
| Probed kernel features | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array, ringbuf maps; `inode_storage` unavailable; uprobe config enabled but attachment unproven; BPF restricted to privileged users |
| Snapshot | `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore never exercised, never automatic |
| Not in baseline | Docker Engine, gVisor, Go toolchain (verify read-only; install only with approval) |
| Unverified | CO-RE relocation, x86-64 live support, actual LSM enforcement, other hooks, load and long-running tests, nested virtualization (`/dev/kvm`, Firecracker; treat as unavailable), full integration, production readiness |

Reference smoke tests (owner-reported historical reference evidence for the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/`; not repository test evidence; not proof the AgentForge sensor exists): run 1 PID 2693, monotonic timestamp 1389410861991 ns; run 2 after shutdown, snapshot and restart PID 981, timestamp 89864725320 ns; both `ALL SMOKE TESTS PASSED`; illustrative values, not wall-clock UTC; independent detach and leak verification outstanding.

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

Rules: start only if stopped; on BatchMode failure report and ask Daniel; never bypass authentication or host-key checks; validate hostname and target paths; bounded commands with propagated exit codes; record command, commit SHA, binary and image digests and sanitized output. Non-root by default; Docker daemon access or installation is a privileged step requiring explicit scoped approval and an owner-entered sudo password interactively; never configure passwordless sudo.

Resource budget for 4C: at most two concurrent test containers, each limited to 256 MiB memory and 0.5 CPU unless a test documents more; pre-pull images once and record digests; each lab test under 10 minutes; image cache under 3 GiB (check `docker system df`); shut down Docker Desktop on the Mac while running the lab suite; do not run IDE builds or the full stack concurrently; raise guest RAM to 3072 MiB only with owner agreement and measured host headroom.

Cleanup and export checklist:

- [ ] `docker ps -a --filter label=agentforge.test-run=<id>` empty; same for networks and volumes; remove with label filters only (never `docker system prune -a` without approval, it may delete owner data).
- [ ] Egress proxy and worker processes stopped (`pgrep -u officialjwise -fl forge-` shows none).
- [ ] Per-run directories and brokered test credentials removed; fake provider shows tokens revoked or expired.
- [ ] `free -h`, `df -h /` and `docker system df` recorded before and after.
- [ ] Sanitized report with SHA-256 manifest exported to `docs/evidence/phase-4c/`; no raw dumps.
- [ ] Guest powered off when idle with approval (`ssh -t agentforge-lab 'sudo poweroff'`, verify with `VBoxManage list runningvms`); snapshots only with approval.

Cloud sessions and hosted CI cannot reach the lab; they prepare code and docs only.

## 7. Scope and explicit exclusions

In scope: Docker adapter; in-container supervisor; hardening defaults; mount and image allowlists; internal networks; egress proxy (HTTP forward and CONNECT) with SSRF protections; secret broker interface, development store, fake provider and delivery mechanisms; redactor registration; quota enforcement and reporting; cleanup; isolation and egress test suites; capability report updates; ADRs for isolation defaults, rootless versus rootful Docker, egress design and secret delivery; optional gVisor evaluation.

Excluded: TLS-intercepting proxy and proxy-side credential injection into HTTPS (only with a separate ADR and owner approval); Kubernetes; microVMs; production secret manager integration (Phase 9); real cloud credentials; dependency installation policy content (5A); browser sandboxing details (6E, which reuses this egress proxy).

## 8. Architecture and module boundaries

```mermaid
flowchart LR
  BR["runtime-broker"] -->|"mTLS RPC"| WK["forge-worker (host, Docker API access)"]
  WK -->|"Docker Engine API (host only)"| DE["Docker Engine"]
  DE --> CT["Run container: PID 1 forge-exec supervisor, uid 65532, read-only root"]
  WK <-->|"Unix socket in per-run dir, per-run token"| CT
  CT -->|"only route: internal network"| PX["Egress proxy (per host, per-run identity)"]
  PX -->|"allowlisted, vetted IP"| EXT["Approved destination"]
  SBK["Secret broker"] -->|"short-lived scoped grant"| WK
  WK -->|"tmpfs file or on-demand helper via socket"| CT
  WK -->|"register exact values"| RED["ForgeTerminal redactor"]
```

```text
services/sandbox-manager/internal/backend/docker/      # adapter, container spec builder, cleanup
services/sandbox-manager/internal/isolation/            # hardening profile, mount and image allowlists, validators
services/sandbox-manager/internal/isolation/seccomp/    # reviewed profile (start from Docker default; document changes)
services/sandbox-manager/cmd/forge-exec/                # static supervisor binary (ForgeTerminal job runner as PID 1)
services/sandbox-manager/internal/egress/               # proxy, resolver, IP policy, redirect handling, connection log
services/sandbox-manager/cmd/egress-proxy/
services/sandbox-manager/internal/secrets/              # SecretBroker interface, dev store, fake provider, delivery
services/sandbox-manager/internal/quota/                # tenant and run quota evaluation
services/sandbox-manager/test/isolation/                # lab suite (build tag lab)
infrastructure/docker/runtime-images/                   # Dockerfiles for minimal run images (digest-pinned bases)
```

Design decisions to record in ADRs:

- One container per run. Cancelling or finishing a run stops and removes its container; all descendants die with the PID namespace. Within a run, ForgeTerminal inside the container manages per-job process groups.
- The worker is the only component with Docker API access. The Docker socket is never mounted into any container; the adapter's mount validator rejects socket paths, `/proc`, `/sys`, `/`, home directories, credential directories (`.aws`, `.config/gcloud`, `.docker`, `.ssh`, `.gitconfig`, `.npmrc`) and anything outside the per-run directories.
- The supervisor communicates over a Unix socket in a per-run host directory (mode 0700, owned by the container user ID), authenticated with a per-run random token.
- Disk quotas: report `advisory` (periodic usage check and termination on breach) unless the storage driver supports enforced quotas in the lab; never claim enforcement without a test.

## 9. Requirements

Map to FR-RUN-*, NFR-RUN-*, FR-SEC-*, FR-PRV-*, FR-EVD-*.

Functional:

| Local ID | Requirement |
|---|---|
| 4C-F01 | Container defaults: non-root UID/GID 65532, read-only root, `CapDrop ALL`, `no-new-privileges`, seccomp profile, AppArmor profile when the host supports it, private PID, IPC and UTS namespaces, no devices, no privileged mode, `network none`. |
| 4C-F02 | Writable paths only: `/workspace` (per-run bind), `/tmp` and `$HOME` as tmpfs with size limits (defaults 256 MiB and 64 MiB) and `nosuid,nodev`, `/run/forge` (supervisor socket and secrets tmpfs, 1 MiB). |
| 4C-F03 | Limits: memory with swap equal to memory, CPU quota, pids limit (default 256), nofile limit (default 1,024), wall timeout from the run, output limits via ForgeTerminal. |
| 4C-F04 | Images: allowlisted repositories, pinned by digest, digest recorded per run; pulls only from approved registries; no `latest` tags. |
| 4C-F05 | Egress default deny; per-run egress policy lists exact hostnames and ports; non-HTTP egress denied. |
| 4C-F06 | Egress proxy resolves DNS itself, rejects any resolved address in denied ranges (IPv4: 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16 including 169.254.169.254, 172.16.0.0/12, 192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4, 255.255.255.255; IPv6: ::/128, ::1/128, ::ffff:0:0/96 mapped forms re-checked as IPv4, fc00::/7, fe80::/10, ff00::/8; plus the host's own and Docker bridge addresses), connects to the vetted IP only, and re-validates every redirect target. Private destinations are allowed only through an explicit CIDR allowlist entry approved by policy for self-hosted cases. |
| 4C-F07 | The proxy rejects non-canonical host forms (decimal, octal, hexadecimal IPv4 encodings, trailing dots, userinfo tricks) by canonicalizing before policy evaluation. |
| 4C-F08 | Proxy connection log per request: run, tenant, destination host, port, resolved IP, decision, bytes in and out, duration; no payloads or headers. |
| 4C-F09 | Secret broker: `Grant(run, secret_ref, scope, ttl)` returns a short-lived credential (TTL default 15 minutes, never longer than the run's remaining timeout and the provider's maximum); delivery through a tmpfs file (mode 0400) or on demand through the supervisor socket (for example a Git credential helper); never as environment variables; registered with the redactor; revoked at run end where the provider supports revocation, otherwise left to expire and recorded. |
| 4C-F10 | No ambient credentials: container environment is constructed from scratch; metadata addresses blocked; credential directories never mounted; tests assert absence. |
| 4C-F11 | Quotas: per-tenant maximum concurrent runs, total memory and CPU reservations, and per-user and per-project concurrency limits within the tenant quota; per-run limits checked against these quotas before scheduling; breaches return `QUOTA_EXCEEDED` naming the quota. The managed fleet's admission controller (9C-1, FR-MEX-006) reuses these checks; it does not define a second quota model. NFR-RUN-002 is verified here on a single lab host and again on real workers in 9C-2. |
| 4C-F12 | Cleanup on success, failure, cancel, timeout and worker restart: container, internal network, per-run directories, proxy grants and credentials removed; report produced; leftovers detected by label scan on worker start. |
| 4C-F13 | Capability report keys updated with tested status: `read_only_root`, `non_root`, `cap_drop_all`, `seccomp`, `apparmor`, `network_none`, `egress_proxy`, `secret_broker`, `mem_limit`, `cpu_limit`, `pids_limit`, `disk_quota` (likely `advisory`), `isolation_level = container`. |
| 4C-F14 | Quarantine: on suspected escape attempt indicators (denied mount request, repeated metadata access, seccomp kills), the workspace can be moved to `quarantined` with its container stopped (not removed) for evidence review, subject to policy. |
| 4C-F15 | gVisor evaluation (optional, approved): run the isolation and egress suites with `runsc` (Systrap platform) in the lab; record startup overhead and ForgeSensor visibility; capability `container_gvisor` remains `not_verified` until the suite passes; never default. |

Nonfunctional (lab unless stated):

| Local ID | Target |
|---|---|
| 4C-N01 | Container start to supervisor ready p95 under 2 seconds with a pre-pulled image (50 runs). |
| 4C-N02 | Memory limit breach results in `oom_killed` recorded within 1 second of the kill. |
| 4C-N03 | Fork bomb limited by pids; guest remains responsive (SSH command round trip under 2 seconds during the test). |
| 4C-N04 | SSRF and egress deny corpus (at least 40 cases including metadata IP, IPv6 forms, encoded IPv4, DNS rebinding with a test resolver, redirect to private address) blocked 100 percent; allowlisted destination succeeds. |
| 4C-N05 | After 50 consecutive runs including cancels and timeouts: zero labeled containers, networks, volumes or run directories remain. |
| 4C-N06 | Brokered secret absent from container environment, `/proc/*/environ`, image layers, docker inspect output, logs and stored output (redacted); expiry within TTL verified by the fake provider. |
| 4C-N07 | Docker socket absent in every container and any configured attempt to mount it is rejected before reaching the Docker API. |

## 10. Contracts, domain model, serialization and versioning

- `IsolationProfile` (versioned, `isolation-profile.v1`): user, read-only root, capabilities, seccomp profile ID and digest, AppArmor profile, namespaces, tmpfs mounts, limits. The profile digest is recorded per run.
- `EgressPolicy` (`egress-policy.v1`): `{ default: deny, allow: [{ host, ports[], purpose }], private_cidrs: [] }`, digest recorded per run; 5A policy decisions will produce it.
- `SecretGrant`: `{ grant_id, run_id, secret_ref, scope, delivery: file|helper, expires_at, revocable }`; never contains the value in records.
- Protobuf additions under `forge.runtime.v1`: `IsolationProfileRef`, `EgressPolicy`, `SecretGrantRef` fields on `RunSpec`; capability keys as listed. Additive changes only.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Container talks to the worker pretending to be another run | Per-run socket directory and token; test with wrong token |
| Tampering | Writes to root filesystem or host paths | Read-only root and mount allowlist; tests attempt writes |
| Repudiation | Disputed network access | Proxy connection log tied to run and tenant |
| Information disclosure | Secret in env, logs or output; metadata credentials | 4C-F09, F10; tests (4C-N06) |
| Information disclosure | Container reaches host services on the bridge gateway | Internal network without host reachability; worker and proxy admin endpoints bound to loopback; test attempts to reach host addresses |
| Denial of service | Fork bomb, memory exhaustion, disk fill, output flood | pids, memory, advisory disk check, output caps; tests |
| Elevation | Capability or privilege gain, setuid binaries | `CapDrop ALL`, `no-new-privileges`, non-root; test running a setuid helper shows no privilege gain |
| Elevation | Docker socket access | Never mounted; validator rejects; test |
| Elevation | Kernel exploit from container | Residual risk: containers share the guest kernel; VM backends (4D) and future microVMs are stronger; documented, never hidden |

Privacy: proxy logs exclude payloads and headers; secrets never stored in records; redaction policy version recorded.

## 12. Evidence, audit and forensic impacts

Per run: isolation profile digest, image digest, egress policy digest, proxy connection log, secret grant metadata (no values), quota decisions, cleanup report, quarantine actions. Container ID and cgroup path are recorded for ForgeSensor correlation (4D). gVisor changes host telemetry visibility (host eBPF sees the sentry, not application syscalls); record coverage as `partial` or `unsupported` accordingly and never claim full capture.

## 13. Ordered implementation steps

1. Inspect prerequisites and lab state read-only; plan into `docs/planning/current.md`; request owner approval for Docker Engine installation in the lab if needed (provide the exact non-executing steps first).
2. ADRs: isolation defaults, rootless versus rootful Docker, egress proxy design, secret delivery.
3. Build `forge-exec` supervisor (static, CGO disabled) and the minimal run image Dockerfile with digest-pinned base.
4. Implement the Docker adapter with the container spec builder, mount and image validators, labels, cleanup and leftover scan; unit tests with a mocked Docker API.
5. Implement the egress proxy with canonicalization, resolver, IP policy, vetted-IP dialing, redirect re-validation and connection log; SSRF corpus unit tests with a fake resolver.
6. Implement the secret broker interface, development store (ignored local file or OS keychain for the dev broker), fake provider with revocation, file and helper delivery, redactor registration.
7. Implement quota evaluation in the broker.
8. Update capability reporting with test-derived statuses.
9. Run the 4A contract suite and the isolation, egress, secret and quota suites in the lab via the SSH workflow; record digests and outputs; complete the cleanup checklist.
10. Optional, with approval: gVisor evaluation and report.
11. CI (unit and informative hosted Docker tests), docs, traceability; open PR.

## 14. Error handling, retries, idempotency, concurrency, performance and recovery

- Container creation is idempotent by a deterministic container name derived from run and attempt IDs; a repeated start finds the existing container.
- Image pull failures: retry 3 times with backoff; then fail the run with `IMAGE_UNAVAILABLE`; never fall back to an unpinned tag.
- Proxy unavailable: runs that require egress fail closed with `EGRESS_UNAVAILABLE`; runs with `network none` continue.
- Secret broker unavailable: runs requiring secrets fail closed with `SECRET_BROKER_UNAVAILABLE`.
- Worker restart: leftover scan by label; reconcile with broker state; remove or quarantine per policy; report.
- Concurrency: per-host semaphore bounded by capability `max_concurrent_runs` (default 2 in the lab).

## 15. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Spec builder output, mount validator (socket, credential dirs, traversal), image validator, IP policy, canonicalization, redirect handling, secret grant lifecycle, quota math | macOS, CI |
| Isolation | Non-root, read-only root writes fail, capabilities empty (`/proc/self/status` CapEff zero), `no_new_privs` set, seccomp mode active, no devices, no docker.sock, host path writes fail, setuid helper gains nothing | **Lab** (informative runs on Docker Desktop and hosted CI labeled) |
| Egress | Default deny (direct TCP fails), allowlisted host succeeds via proxy, SSRF corpus blocked, DNS rebinding blocked, host bridge unreachable | **Lab** |
| Secrets | Delivery by file and helper, absence in env and inspect output, redaction of output echo, expiry and revocation with fake provider | **Lab** and macOS |
| Quotas | OOM, pids, CPU throttling observed, tenant quota rejection | **Lab** |
| Cleanup | 50-run soak with cancels and timeouts; leftover scan after forced worker kill | **Lab** |
| Contract | 4A `backendtest` with the Docker adapter | **Lab** |
| gVisor (optional) | Same suites with runsc; sensor visibility check | **Lab**, approval required |

## 16. Reproducible commands (placeholders until code exists)

```bash
cd services/sandbox-manager
go test ./internal/isolation/... ./internal/egress/... ./internal/secrets/... ./internal/quota/... -count=1
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o out/forge-exec ./cmd/forge-exec
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o out/egress-proxy ./cmd/egress-proxy
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go test -c -tags lab -o out/isolation.test ./test/isolation
shasum -a 256 out/*
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'free -h; df -h /; docker system df'
scp out/* agentforge-lab:~/agentforge-runs/<run-id>/
ssh agentforge-lab 'cd ~/agentforge-runs/<run-id> && sha256sum * && ./isolation.test -test.v -test.count=1 -test.timeout=10m'; echo "exit=$?"
ssh agentforge-lab 'docker ps -a --filter label=agentforge.test-run=<run-id> --format "{{.ID}}"; docker network ls --filter label=agentforge.test-run=<run-id> -q'
```

## 17. CI, documentation and traceability updates

CI: unit suites; optional hosted-Docker informative job clearly named (for example `isolation-informative-hosted`) that cannot satisfy the gate; no privileged steps. Docs: `docs/operations/linux-validation.md` (Docker in the lab, procedures, results, cleanup), `docs/architecture/trust-domains.md` (execution plane boundaries, residual kernel risk), `docs/security/threat-model.md`, `docs/operations/environment-matrix.md`, `THIRD_PARTY_NOTICES.md` (images and libraries), `CHANGELOG.md`, `docs/traceability/matrix.md`, ADRs, planning records.

## 18. Acceptance criteria and definition of done

- [ ] 4C-F01 to 4C-F14 implemented and tested; 4C-F15 completed or explicitly NOT RUN with reason.
- [ ] 4C-N01 to 4C-N07 measured in the lab at a recorded commit with image and binary digests; informative results labeled separately.
- [ ] SSRF corpus and secret absence tests pass in the lab.
- [ ] 4A contract suite passes for the Docker adapter in the lab.
- [ ] Lab cleanup checklist completed; zero residue.
- [ ] Capability report reflects tested statuses only.
- [ ] ADRs, docs, traceability updated; CI green; PR merged or blocker reported. If Docker Engine installation was not approved, lab items are BLOCKED and the slice is not declared complete.

## 19. Review, rollback and known limitations

Review focus: mount validator completeness, proxy canonicalization and vetted-IP dialing, host reachability from internal networks, secret delivery paths, cleanup on every failure path. Rollback: revert PR; remove lab images and networks by label; snapshot restore only with owner approval. Known limitations: containers share the guest kernel; disk quotas likely advisory; no HTTPS credential injection; ARM64-only lab evidence; gVisor unverified unless evaluated.

## 20. Git delivery

Branch `feat/runtime-container-isolation`. PR template with results labeled lab, macOS Docker VM, hosted CI. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 4C boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-4c-isolation-egress.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include approvals obtained (Docker install, gVisor), image and binary digests, lab readings, every suite result with PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, cleanup confirmation, limitations, PR URL, merge SHA, and next prompt [4D](04d-remote-backends-switching-sensor-mapping.md) with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/04-forgeruntime.md and prompts/04c-container-isolation-egress.md completely. Execute only 4C (Docker per-run isolation without host Docker socket, read-only root, non-root, quotas, deny-by-default egress proxy with SSRF protections, secret broker, cleanup; gVisor evaluation only with my approval) and run every isolation claim in agentforge-lab over SSH at a recorded commit, validate and document actual results by environment, merge eligible in-scope PRs under the delivery policy, report results and stop at the 4C boundary. Never access the Coolify VPS; no paid resources, public deployment or real secrets.
