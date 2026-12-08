# ADR-0008: Native Linux target and validation lab

| Field | Value |
|---|---|
| Status | Accepted (owner, 2026-12-08, DEC-1C-02) |
| Date | 2026-12-06 |
| Updated | 2026-12-07: Phase 0B record (support matrix, lab results, verification script); status unchanged until the owner confirms. 2026-12-08: accepted by the owner (DEC-1C-02) |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Claude Code initialization session |
| Finalize in | Phase 0B (engineering foundation) |
| Related | [`CLAUDE.md`](../../CLAUDE.md) section 4; [`docs/operations/linux-validation.md`](../operations/linux-validation.md); [`docs/operations/environment-matrix.md`](../operations/environment-matrix.md); [ADR-0006](ADR-0006-polyglot-stack.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-SEN-*, NFR-SEN-003, CON-003, CON-009, CON-010 |

## Context

ForgeSensor needs real Linux kernel behavior (eBPF load, attach, events, detach; cgroup and container attribution). Most other work, including the portable sensor core and the forensic engine, does not. The owner develops on an Apple M2 Mac with 8 GiB RAM. No VPS is purchased or rented. The existing Hostinger KVM 4 runs Coolify with production applications. DEC-OPS-01 later approved only the public website in an isolated Coolify application; this does not change the exclusion for lab validation, platform/backend work, security testing or privileged activity.

Current lab state, from owner-provided terminal transcripts dated 2026-12-06:

| Item | Observed value |
|---|---|
| Host | Apple M2 MacBook Pro, ARM64, 8 logical CPUs, 8 GiB RAM, macOS 26.5.1 |
| Hypervisor | Oracle VirtualBox (macOS, Apple Silicon) |
| Guest | `agentforge-lab`, Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Resources | 2 vCPUs, 2048 MiB configured RAM (1.9 GiB reported, 1.6 GiB available at inventory), 30 GiB virtual disk (24 GB available at inventory), no swap at inventory |
| Access | Non-root user `officialjwise`; NAT forward host `127.0.0.1:2222` to guest port 22; passphrase-protected key; macOS SSH alias `agentforge-lab` |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb targets); CMake 3.28.3; Ninja 1.11.1; libbpf development package 1.3.0; bpftool 7.4.0 (reports libbpf 1.4); readable kernel BTF |
| Kernel feature probe | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array and ringbuf maps; `inode_storage` unavailable; uprobe configuration enabled (actual uprobe attachment not proven); BPF syscalls restricted to privileged users |
| Snapshot | Powered-off baseline `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore not exercised |
| Reference experiment | `~/agentforge-lab-tests/ebpf-smoke/` (outside the repository): tracepoint `syscalls/sys_enter_getpid`, PID filter, ring buffer to a C++20/libbpf collector; two runs reported `ALL SMOKE TESTS PASSED` (PID 2693, timestamp 1389410861991 ns; after restart PID 981, timestamp 89864725320 ns) |

The two smoke tests are owner-reported historical reference evidence for an out-of-repository experiment. They are not repository test evidence and do not show that the AgentForge sensor exists. The timestamps are monotonic kernel values, not wall-clock UTC. Independent detach and leak verification is outstanding. CO-RE relocation, x86-64 live support, active BPF LSM enforcement, other hooks, load and long-running tests, nested virtualization, full product integration and production readiness are unverified.

## Decision

1. **Portable first.** The ForgeSensor core (`EventSource`, `Normalizer`, `EventSink`, `Clock`, `WorkloadResolver`, `HealthReporter`) and the forensic engine are portable C++20 that builds and tests on macOS with mock sources and synthetic fixtures. No fake macOS kernel collector is built and no simulated event is labeled live.
2. **Linux behind explicit targets.** eBPF programs (restricted C, CO-RE) and the libbpf loader are compiled only by explicit Linux CMake targets and presets. `vmlinux.h` is generated for the target kernel into a build directory, never committed as a machine-specific header by accident. Architecture-specific definitions (syscall ABI, registers) are selected for the target, not hard-coded for x86.
3. **Validation lab.** Live kernel validation runs in `agentforge-lab` through the binding SSH workflow in `CLAUDE.md` section 4, from the owner's Mac: the Mac checkout is authoritative; the lab fetches the exact reviewed commit into a separate non-root checkout; results are recorded with commit SHA, kernel, architecture, compiler and sanitized output. One build job by default (`cmake --build <build-dir> --parallel 1`), at most two if measured resources permit. Privileged steps are limited to the narrow loader or test command with owner-entered credentials; no passwordless sudo; no automatic snapshot restore, upgrade, kernel change or package installation.
4. **Target support policy.** Ubuntu 24.04 LTS with a validated 6.x kernel is the reference target. Linux 5.15+ is a candidate compatibility floor, not a guarantee. A target is "validated" only after repository-specific tests on that target. ARM64 is the only live-testable architecture today; x86-64 is covered by nonprivileged compile-only CI until a suitable environment is approved. Unsupported kernels fail closed with an explicit status.
5. **Result categories.** Every report separates: portable/mock tests; Linux compile-only checks; environment inventory (`scripts/verify-ebpf-env.sh`); live eBPF attach, event and detach; backend-specific isolation. Mock or compile-only results never count as live validation; missing capabilities are BLOCKED, never PASS.
6. **Environment roles.** Cloud Claude Code sessions and hosted CI cannot reach the lab (loopback-only alias on the Mac); they prepare scripts and documentation and run nonprivileged checks. No privileged CI runner exists anywhere. The Coolify VPS is never used for lab validation or platform/backend work. The separate website deployment exception authorizes no host probing, administration or unrelated application access.
7. **Capabilities.** The loader uses `CAP_BPF` and `CAP_PERFMON` where sufficient; any broader capability (for example `CAP_SYS_ADMIN`) needs a documented justification per hook and kernel.
8. **Nested virtualization.** Nested KVM, `/dev/kvm`, Firecracker and hardware-backed inner VMs are treated as unavailable on the lab. gVisor (Systrap) does not need nested virtualization but its ARM64 support and its effect on sensor visibility must be verified before use. No silent isolation downgrade.
9. **Fallbacks.** If the lab fails or lacks resources, the issue is documented and an approved local alternative (for example UTM or Multipass) is proposed; no paid server is provisioned.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Rent or buy a VPS or bare-metal Linux server | Owner decision: no VPS purchase or rental is planned. Adds cost and an internet-exposed host. |
| Use the existing Coolify VPS | Live production host with other applications; privileged probes and eBPF attachment could disrupt them; Docker-published ports and firewall interactions make changes risky. Remains excluded for lab, platform/backend and privileged activity. The separately approved public website is isolated and gets no host privileges or unrelated app access (DEC-OPS-01). |
| Docker Desktop's Linux VM on the Mac | Its kernel and privileges are not representative of customer Linux hosts and are harder to control and record; not chosen as the validation target. |
| Privileged GitHub-hosted or self-hosted CI runner | Privileged runners increase blast radius; hosted runners do not guarantee BPF privileges; a self-hosted runner on the production host is prohibited. |
| AWS EC2 lab now | Requires paid resources and account decisions; reserved for Phase 9 or a separately approved x86-64 validation environment. |
| macOS kernel instrumentation (for example Endpoint Security) | Different product scope and entitlements; would invite a fake equivalence with Linux evidence. Not in the current plan. |

## Consequences

### Positive

- Portable work proceeds on the Mac without waiting for Linux access.
- Live results are attributable to an exact commit and environment.
- The production host and the owner's other applications are never at risk.

### Negative and risks

- A single ARM64 lab VM is a narrow validation base; x86-64 live behavior remains unverified (residual risk R-08 in the [threat model](../security/threat-model.md)).
- 2048 MiB of guest RAM limits build parallelism and test scale; RAM may be raised to 3072 MiB only when needed and host memory pressure permits.
- Live validation depends on the owner being available to start or unlock the VM and enter sudo credentials.

## Phase 0B record (2026-12-07)

**Support matrix after 0B** (details and evidence: [environment matrix](../operations/environment-matrix.md), [Phase 0B evidence](../evidence/phase-0b/README.md)):

| Target | Portable build and unit tests | eBPF build | Live kernel validation |
|---|---|---|---|
| macOS arm64 (owner's Mac) | Supported: `dev` and `release` PASS (31 of 31); `asan` and `tsan` BLOCKED by a macOS 26.5.1 toolchain issue (REC-0B-08) | Unsupported by design | Unsupported |
| Linux aarch64, Ubuntu 24.04.5, kernel 6.8.0-155-generic (`agentforge-lab`) | Supported: `ci-linux` with GCC 13.3.0 and Clang 18.1.3, `linux-integration`, `asan` and `tsan` PASS (31 of 31 each), non-root, one build job | Prerequisites present (Clang 18 BPF target, libbpf 1.3.0, libelf 0.190, bpftool 7.4.0, readable BTF); no BPF program exists before 1B | Not verified for the AgentForge sensor; planned from 1B |
| Linux x86-64 (hosted CI) | Configured (`native-linux`, `native-sanitizers`); no run yet (REC-0A-11) | Compile-only job configured; programs arrive in 1B | Not verified; needs a separately approved environment |
| Linux 5.15+, other distributions | Candidate floor only | Not verified | Not verified |
| Windows | Not supported for native code | Not applicable | Not applicable |
| Existing Coolify VPS | Excluded | Excluded | Excluded |

- **Lab baseline, re-observed 2026-12-07** by `scripts/verify-ebpf-env.sh` and bounded SSH commands: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, `CONFIG_BPF=y`, `CONFIG_BPF_SYSCALL=y`, `CONFIG_DEBUG_INFO_BTF=y`, `kernel.unprivileged_bpf_disabled=2`, 2 vCPUs, 1.9 GiB RAM (about 1.5 GiB available during builds), 24 GB free disk. Builds used about 180 MB of build trees, 148 MB for vcpkg and 4.5 MB of binary cache.
- **Verification script.** `scripts/verify-ebpf-env.sh` reports `available`, `missing`, `unsupported` or `not_verified` for each check, separates portable from eBPF readiness, and exits 0 (ready), 1 (eBPF not ready), 2 (portable not ready), 64 (usage), 70 (internal) or 73 (generation failed). Its default mode is read-only, proven by tests (NFR-SEC-003). `--generate-vmlinux` writes `vmlinux.h` and a metadata file (kernel release, architecture, BTF SHA-256, header SHA-256, bpftool version, UTC time) only inside a `build/` directory of the repository or an absolute path outside it, never over a tracked file or through a symlink, and atomically. It was not run in 0B (DEC-0B-01 scope; open decision).
- **CO-RE and `vmlinux.h`.** The header is generated per target kernel into a build directory and never committed (`.gitignore` covers `vmlinux.h` and `vmlinux.h.meta.json`). BPF programs select the BPF target architecture of the kernel they build for; no x86 definitions are hard-coded.
- **Source transfer.** Exact commits reach the lab over SSH into a bare repository; the guest holds no GitHub credentials (DEC-0B-04).
- **Still unverified:** BPF load, attach and detach by AgentForge code, CO-RE relocation, x86-64 live support, BPF LSM enforcement, uprobes and other hooks, load and long-running tests, nested virtualization, snapshot restore.

## Phase 1B record (2026-12-08)

- **First AgentForge BPF programs on the lab kernel.** `af_process.bpf.o` (restricted C, CO-RE, `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit`, ring buffer, cgroup allowlist, per-CPU counters) loaded, attached, produced events and detached on Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`, in six automated harness runs at `8e0857a` (smoke, overflow, SIGTERM, SIGKILL, optional and required attach failure) and in the owner's two-terminal demonstration at `070ffd5`. After every run: no `af_` program or map, links back to the baseline. Evidence: [Phase 1B evidence](../evidence/phase-1b/README.md).
- **Privileges.** The loader ran as uid 1000 with exactly CAP_BPF and CAP_PERFMON through `sudo setpriv`; BTF tracepoints avoid the root-only tracefs (ADR-0014).
- **`vmlinux.h`.** Generated non-root by `verify-ebpf-env.sh --generate-vmlinux` into the build tree (BTF SHA-256 `4857c5b6...19f7c`); CI generates its own from the runner's BTF (x86-64, compile-only).
- **Feature probe.** bpftool cannot probe helpers for program type `tracing`; the lab probe reports them `not_probeable` and checks them under `raw_tracepoint` as a proxy (REC-1B-07). The verifier's acceptance at load is the authoritative check.
- **Time.** The lab guest's UTC bound comes from `adjtimex` `maxerror` and grew to ±404 ms between `systemd-timesyncd` polls; ordering uses the monotonic clock and sequence (open decision in `decisions.md`).
- **Support matrix after 1B:** [environment-matrix.md section 3.2](../operations/environment-matrix.md#32-support-matrix-after-phase-1b-2026-12-08). x86-64 live remains BLOCKED.

## Follow-ups

- Phase 0B (done on branch `chore/phase-0b-engineering-foundation`): `scripts/verify-ebpf-env.sh` and its tests, the CMake presets including `linux-integration`, Linux compile-only CI, and the 0B updates to `docs/operations/linux-validation.md` (section above).
- Phase 1: repository-specific smoke tests in the lab with attach, event, detach and cleanup verification (done for the process hooks in 1B; file and network hooks in 1C); benchmark methodology (1D).
- Later: propose an x86-64 live validation environment for owner approval before claiming x86-64 support.

## Owner decisions pending

- Kernel and architecture support matrix for the first customer release.
- Whether and when to approve an x86-64 live validation environment (and its cost).
- Increasing guest RAM to 3072 MiB when needed; additional snapshots (disk space).
- License declaration for eBPF programs (see [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md)).

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 4 (local-first development, lab, SSH workflow, production protection)
- libbpf overview: https://www.kernel.org/doc/html/latest/bpf/libbpf/libbpf_overview.html
- VirtualBox installation and introduction: https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/installation.html , https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/Introduction.html
- Ubuntu 24.04 releases: https://cdimage.ubuntu.com/ubuntu/releases/24.04/release/
- gVisor platforms: https://gvisor.dev/docs/architecture_guide/platforms/
