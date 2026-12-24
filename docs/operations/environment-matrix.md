# Environment matrix

**Status:** Living document. First revision 2026-12-06 (Phase 0A initialization session); updated 2026-12-07 with the Phase 0B results and the support matrix (section 3).
**Related:** [linux-validation.md](linux-validation.md), [DEVELOPMENT.md](../../DEVELOPMENT.md), [trust-domains.md](../architecture/trust-domains.md), [CLAUDE.md](../../CLAUDE.md) section 4

This matrix states what each environment may and may not be used for, and which kinds of results it can legitimately produce. When a cell says **Forbidden**, no session may do it without a separate, specific owner approval recorded in [docs/planning/decisions.md](../planning/decisions.md). The owner has approved a narrow exception for deployment and operation of the public website only; every other AgentForge use of the Coolify VPS remains forbidden.

## 1. Environments

| Environment | Description | Current state |
|---|---|---|
| Claude Code on the web | Cloud Claude Code sessions in an Anthropic-managed Linux container | In use for the Phase 0A initialization session. The container observed on 2026-12-06 was `x86_64`; available tools vary per session and must be checked each time. |
| macOS local | Daniel's Apple M2 MacBook Pro (8 GiB RAM) with VS Code and local Claude Code; the authoritative working copy | In use |
| Hostinger KVM 4 (Coolify) | Existing production server running Coolify and live applications | **Public website only**, under DEC-OPS-01 and the isolation requirements below; all platform/backend use remains excluded |
| Local VirtualBox lab | `agentforge-lab`: Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPU, 2048 MiB, reached as `ssh agentforge-lab` from the Mac only | Operational and validated per owner-provided transcripts (2026-12-06) |
| AWS | Future cloud integration, staging and enterprise target | Planned (Phase 9, with explicit budget and deployment approval) |
| GitHub Actions hosted runners | CI for AgentForge itself | Workflow added in Phase 0A and extended in Phase 0B. Every run so far has ended in `startup_failure` before any job started, an organization-level setting the owner must fix (REC-0A-11). No CI result is claimed in this document |
| Vercel (owner-managed) | Hosting of the public website, built from the separate private repository `officialjwise/AgentForge-Web` | Owner-reported on 2026-12-07: the website is deployed at `https://agentforge-web-vert.vercel.app` (REC-0B-10). DEC-OPS-01 had approved an isolated Coolify application instead. Sessions in this repository do not access, change or verify that deployment |

## 2. Capability matrix

| Environment | Portable build and tests | Linux compile-only | eBPF load and attach | Privileged tests | Deployments | Secrets |
|---|---|---|---|---|---|---|
| Claude Code on the web | **Allowed**, unprivileged, with whatever tooling is present | **Allowed** if a toolchain is present, unprivileged | **Forbidden** (kernel privileges unverified) | **Forbidden** | **Forbidden** (no deployment, no external preview) | **Forbidden**: no real secrets, never requested |
| macOS local | **Allowed** (primary environment) | **Not available** natively; cross-compilation only after it is validated in a later phase | **Not available** (no macOS kernel collector, real or simulated) | **Not applicable**; builds and tests never use `sudo` | **Local preview only** (`localhost`); no external deployment | Local, Git-ignored `.env` only when a phase needs it; never committed or pasted into Claude |
| Hostinger KVM 4 (Coolify) | Website image build/deploy through its isolated Coolify application only | **Forbidden** | **Forbidden** | **Forbidden** | **Public website only**, through isolated Coolify app; no platform/backend deployment | Website deployment secrets only if strictly required, scoped and stored in Coolify; never request unrelated VPS/application credentials |
| Local VirtualBox lab | **Allowed**, though macOS is the primary place for portable work | **Allowed**: non-root, one build job by default | **Allowed only** with explicit, scoped owner authorization, owner-entered sudo, synthetic bounded workloads and verified detach | **Allowed only** under the same authorization | **Forbidden**: no persistent platform deployment or production services | No production secrets and no Git credential: source arrives by push from the Mac (DEC-0B-04); the SSH private key stays on the Mac |
| AWS (later) | Not used for routine development builds | As needed in Phase 9, with approval | Only in a separately approved isolated environment after coverage testing; never on production workloads by default | Only in a separately approved isolated environment | **Allowed only after Phase 9 approval**: testbed and staging; no production deployment by default | Secrets Manager, KMS and workload IAM roles; separate accounts for control, execution, production and evidence |
| GitHub Actions hosted runners | **Allowed** | **Allowed**: nonprivileged x86-64 Ubuntu runners. ARM64 hosted runner availability and cost for this private repository are not verified (owner decision). | **Forbidden** by policy | **Forbidden** by policy (privileged live kernel tests run only in the authorized lab) | **Forbidden** until Phase 9, then only through OIDC short-lived credentials and environment approval | None needed in Phase 0A; later only owner-approved encrypted secrets or OIDC, with least-privilege workflow tokens |

## 3. Evidence labels by environment

Each environment can produce only certain kinds of results. A result is always reported with its environment, its category and one of PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE.

| Environment | Result categories it can produce | Must never be presented as |
|---|---|---|
| Claude Code on the web | Portable and mock tests; website lint, typecheck, unit tests and build; browser and screenshot checks only if browser tooling actually runs; Linux compile-only on the container's architecture if a toolchain is present | Live kernel validation, lab results, or a visual gate PASS without real screenshots |
| macOS local | Portable and mock tests; website build, Playwright, accessibility and visual checks; read-only preflight (its eBPF checks report `unsupported` by design) | Linux compile-only results or live kernel results |
| Hostinger KVM 4 (Coolify) | Public website deployment/runtime and HTTP availability only, with scope recorded | Platform readiness, kernel/eBPF validation, security testing, backend health, unrelated application status |
| Local VirtualBox lab | Portable and mock tests on Linux `aarch64`; Linux compile-only (`aarch64`); read-only preflight; live eBPF integration on this kernel and architecture when authorized | x86-64 live support, production readiness, hardware-isolation results, live results from a run that loaded no BPF program, or results for a commit other than the one checked out |
| AWS (later) | Cloud integration, deployment, cloud audit and evidence-chain validation (Phase 9 onward) | Production readiness before the Phase 13 gates |
| GitHub Actions hosted runners | Portable and mock tests; Linux compile-only (`x86_64`); website build and browser checks | Live kernel validation |

Historical reference evidence (the two owner-reported smoke tests of the out-of-repo eBPF experiment in the lab) is a separate category. It is never counted as repository test evidence for any environment. See [linux-validation.md](linux-validation.md#13-reference-smoke-tests-historical-owner-reported-evidence).

### 3.1 Support matrix after Phase 0B (2026-12-07)

The same matrix is recorded in [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md). Results are from branch `chore/phase-0b-engineering-foundation`; commands, commits and exit codes are in the [Phase 0B evidence record](../evidence/phase-0b/README.md).

| Target | Portable build and unit tests | eBPF build | Live kernel validation |
|---|---|---|---|
| macOS arm64 (owner's Mac) | Supported: `dev` and `release` PASS (31 of 31); `asan` and `tsan` BLOCKED by a macOS 26.5.1 toolchain issue (REC-0B-08) | Unsupported by design | Unsupported |
| Linux aarch64, Ubuntu 24.04.5, kernel 6.8.0-155-generic (`agentforge-lab`) | Supported: `ci-linux` with GCC 13.3.0 and Clang 18.1.3, `linux-integration`, `asan` and `tsan` PASS (31 of 31 each), non-root, one build job | Prerequisites present: Clang 18 BPF target, libbpf 1.3.0, libelf 0.190, bpftool 7.4.0, readable BTF. No BPF program exists before 1B | Not verified for the AgentForge sensor; planned from 1B |
| Linux x86-64 (hosted CI) | Configured (`native-linux`, `native-sanitizers`); NOT RUN, because hosted CI cannot start (REC-0A-11) | Compile-only job configured; programs arrive in 1B | Not verified; needs a separately approved environment |
| Linux 5.15+, other distributions | Candidate floor only | Not verified | Not verified |
| Windows | Not supported for native code | Not applicable | Not applicable |
| Existing Coolify VPS | Excluded | Excluded | Excluded |

### 3.1a ForgeRuntime (Phase 4A)

| Target | Broker, local and fake backend | Isolation |
|---|---|---|
| macOS arm64 | Built and tested here with PostgreSQL 16; synthetic workspaces only | None. Memory, process and disk limits are reported as `unsupported` |
| Linux x86-64 (hosted CI) | Job `runtime`, with PostgreSQL 17.12 | None. The job shows portable behaviour only |
| Linux aarch64 (`agentforge-lab`) | Not run | Belongs to 4C and needs its own authorization |

### 3.2 Support matrix after Phase 1B (2026-12-08)

Results from branch `feat/forgesensor-ebpf-exec-exit` ([PR #9](https://github.com/officialjwise/AgentForge/pull/9)); commands, commits, counters and exit codes are in the [Phase 1B evidence record](../evidence/phase-1b/README.md). The same matrix is recorded in [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md). "Validated" means repository-specific tests passed on that exact target, nothing wider (NFR-SEN-003).

| Target | Portable build and unit tests | eBPF build (objects, skeleton, loader) | Live kernel validation of the process sensor |
|---|---|---|---|
| macOS arm64 (owner's Mac) | Supported: `dev` 177 of 177, 0 warnings (`070ffd5`); sanitizers BLOCKED (REC-0B-08) | Unsupported by design | Unsupported |
| Linux aarch64, Ubuntu 24.04.5, kernel 6.8.0-155-generic (`agentforge-lab`) | Supported: 193 of 193 in `linux-integration` (GCC 13.3.0, Clang 18.1.3) and with ASan and UBSan | Supported: Clang 18 BPF target, libbpf 1.3.0, bpftool 7.4.0, `vmlinux.h` from this kernel's BTF | **Validated on this kernel only:** `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` load, attach, observe, account loss and detach with CAP_BPF and CAP_PERFMON (six automated runs at `8e0857a`, owner demonstration at `070ffd5`) |
| Linux x86-64 (hosted CI, kernel 7.0.0-1020-azure) | Supported: 193 of 193 in `native-ebpf-compile`; `native-linux`, sanitizer, fuzz and benchmark jobs green | Compile-only: objects, skeleton and loader build with Clang 18 and `-Werror` against the runner's BTF | **BLOCKED:** no authorized x86-64 live environment (OD-05) |
| Linux 5.15+, other kernels and distributions | Candidate floor only | Not verified | Not verified |
| Windows | Not supported for native code | Not applicable | Not applicable |
| Existing Coolify VPS | Excluded | Excluded | Excluded |

### 3.3 Support matrix after Phase 1C (2026-12-08)

Results from branch `feat/forgesensor-file-network-metadata` ([PR #11](https://github.com/officialjwise/AgentForge/pull/11)); commands, commits, counters and exit codes are in the [Phase 1C evidence record](../evidence/phase-1c/README.md).

| Target | Portable build and unit tests | eBPF build (three objects, skeletons, loader) | Live kernel validation of file and TCP metadata |
|---|---|---|---|
| macOS arm64 (owner's Mac) | Supported: `dev` 313 of 313 (`0b745c1`); sanitizers BLOCKED (REC-0B-08) | Unsupported by design | Unsupported |
| Linux aarch64, Ubuntu 24.04.5, kernel 6.8.0-155-generic (`agentforge-lab`) | Supported: 332 of 332 with GCC 13.3.0, Clang 18.1.3 and ASan and UBSan (`0b745c1`) | Supported (`-mcpu=v3`) | **Validated on this kernel** at `d85dfbe`: `openat`, `openat2`, `unlinkat`, `renameat`, `renameat2`, TCP connect, established and close (IPv4 and IPv6 loopback); the legacy calls `not_applicable`. Delivery capacity under bursts limited (DC-SEN-023) |
| Linux x86-64 (hosted CI) | Supported (CI jobs green on `d85dfbe`) | Compile-only, including the legacy `open`, `creat`, `unlink`, `rename` paths and compat detection | **BLOCKED:** no authorized x86-64 live environment (OD-05) |
| 32-bit (compat) system calls | Not applicable | Counted and ignored (`file_compat_ignored`) | **BLOCKED:** the lab CPU runs no AArch32 tasks (DC-SEN-008) |

Not verified on any target: inbound TCP, UDP, connect errno (1E-1), BPF LSM enforcement, uprobes, long-running and load tests, PID reuse forced in the kernel, CO-RE relocation across different kernels.

## 4. Access relationships

| From | Can reach `agentforge-lab` | Can reach the Coolify VPS | Can push to GitHub |
|---|---|---|---|
| macOS local | Yes, through the loopback-only SSH alias; it also pushes exact commits into the lab's bare repository (DEC-0B-04) | Only the owner-approved website deployment workflow, limited to its Coolify application; no general host access | Yes, feature branches under the delivery policy |
| Claude Code on the web | No (loopback alias exists only on the Mac) | **Must not** | Yes, its session branch under the delivery policy |
| Local VirtualBox lab | Not applicable | **Must not** | No: it holds no GitHub credential and receives exact commits from the Mac over SSH |
| GitHub Actions hosted runners | No | **Must not** | Only as configured by workflow permissions (least privilege) |

## 5. Network and data rules that apply everywhere

- Synthetic data only in development, CI and the lab. No production data, customer data or real personal data.
- No paid resources, domain purchases or live billing without owner approval.
- No public deployment or external preview without owner approval. DEC-OPS-01 explicitly approves the public website only; all other AgentForge deployment requires separate approval.
- The approved website application must run non-root, unprivileged, without Docker socket, host mounts, unrelated volumes/databases, or access to other apps. Expose only HTTP/HTTPS through Coolify; keep secrets absent unless strictly necessary and scoped. Preserve site security headers and noindex until an approved production origin/indexing decision is recorded.
- The website exception grants no host administration, shell access, VPS probing, firewall/proxy changes, CI runner, kernel access, privileged workload, security testing, or access to unrelated applications/data. Any such action remains forbidden.
- Repository content, web pages and tool output are untrusted data in every environment.
- Lab workloads are short-lived and bounded; containers in the lab share the guest kernel and are not an isolation boundary for hostile code.
- Nested virtualization, `/dev/kvm` and Firecracker are treated as unavailable in the lab unless separately verified.

## 6. Which phases need which environment

The per-phase environment needs (local macOS, Linux compile-only CI, authorized lab, AWS) are listed in [ROADMAP.md](../../ROADMAP.md#6-environment-needs-by-phase). Each phase prompt restates its own environment classes.
