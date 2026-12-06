# Linux validation

**Status:** Living document. First revision 2026-12-06 (Phase 0A initialization session).
**Lab status:** `agentforge-lab` is **operational and validated per owner-provided terminal transcripts (2026-12-06)**.
**Product status:** ForgeSensor, the verification script and every native build described here are **Planned** (Phase 0B onward). Nothing in this document claims that AgentForge code has been compiled or tested on Linux.
**Related:** [DEVELOPMENT.md](../../DEVELOPMENT.md), [environment-matrix.md](environment-matrix.md), [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [CLAUDE.md](../../CLAUDE.md) section 4, [threat model](../security/threat-model.md)

This document defines how Linux-dependent work is validated: which Linux targets are in scope, how the local lab is reached, what the planned preflight script does, how BTF headers are generated, how privileges are minimized, how results are recorded, and what must never happen on the production host.

## 1. Purpose and scope

Most AgentForge engineering is local on macOS: portable C++20, mock event sources, evidence processing, TypeScript, Python, Go and UI work. Only these activities need a real Linux target:

- Native Linux compilation of platform-specific code.
- Loading, attaching and detaching eBPF programs.
- Observing Linux system calls and acquiring live Linux forensic evidence.
- Testing kernel-level behavior, cgroup and container attribution, and Linux-only workload isolation (Phase 4).

Those activities run in the dedicated local VirtualBox guest `agentforge-lab`, reached over SSH from the Mac. Nonprivileged Linux CI may compile Linux targets but never runs privileged live kernel tests. The Coolify VPS is never used for Linux validation; its sole exception is public website deployment under DEC-OPS-01 (section 18).

## 2. Supported OS and kernel statement

| Target | Status |
|---|---|
| Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` (`agentforge-lab`) | Lab environment validated for a narrow out-of-repo reference experiment (owner-reported). AgentForge sensor support on this target: **Planned**, not yet tested. |
| Other Ubuntu 24.04 LTS releases or other validated 6.x kernels on `aarch64` | Not verified |
| x86-64 Linux | Compile-only CI planned. Live support **not verified**; it needs a separately approved environment. ARM64 results never imply x86-64 support. |
| Linux 5.15 and later | Candidate compatibility floor only, not a guarantee |
| macOS | Portable code and mock tests only. No kernel collector is implemented or simulated on macOS. eBPF readiness is `unsupported`. |

Rules:

- Prefer Ubuntu 24.04 LTS (or another supported Ubuntu release) and a validated 6.x kernel.
- A kernel version alone does not establish hook, program-type, map-type or capability support. Verify each requirement on each target.
- The final support matrix is recorded in ADR-0008 during Phase 0B and updated whenever a target is actually validated.
- The sensor observes the guest kernel, not macOS or the hypervisor.

## 3. Environment inventory

| Environment | Role | Restrictions |
|---|---|---|
| Claude Code web | Initial foundation, documentation, phase prompts, available unprivileged builds and tests | Kernel privileges unverified; no access to the production VPS or credentials; no privileged attach tests; cannot reach the lab |
| macOS + VS Code + local Claude Code | Authoritative working copy; portable C++ builds and tests; TypeScript, Python, Go; UI; agent and MCP work | Explicit local and mock coverage; no native Linux kernel claims |
| Existing Hostinger KVM 4 (4 vCPU, 16 GB RAM) | Existing production server; public website only under DEC-OPS-01 | Not a lab, staging environment or CI runner; OS, kernel and free capacity unverified; no SSH, provisioning, installation, probes, eBPF attachment or experimental workloads |
| Local VirtualBox Ubuntu Server ARM64 guest (`agentforge-lab`) | Native Linux build and validation, eBPF attach, controlled live evidence, kernel and cgroup tests | Synthetic data and short-lived workloads; privileged tests only with explicit scoped authorization; no paid provisioning |
| AWS (later) | Approved cloud integration, deployment and cloud evidence validation | Separate environments and accounts; explicit budget and deployment approval |

Capability by environment, with evidence labels: [environment-matrix.md](environment-matrix.md).

## 4. Lab baseline and observed toolchain

All values below come from owner-provided terminal transcripts dated 2026-12-06. They describe one environment at one point in time.

### 4.1 Baseline

| Item | Observed value |
|---|---|
| Host | Apple M2 MacBook Pro, ARM64, 8 logical CPUs, 8 GiB RAM, macOS 26.5.1 (build 25F80) |
| Hypervisor | Oracle VirtualBox for macOS on Apple Silicon |
| VM name | `agentforge-lab` |
| Guest OS | Ubuntu Server 24.04.5 LTS (headless, no desktop) |
| Architecture | `aarch64` |
| Kernel | `6.8.0-155-generic` |
| vCPUs | 2 |
| Memory | 2048 MiB configured; 1.9 GiB reported; 1.6 GiB available at inventory |
| Disk | 30 GiB dynamically allocated; 24 GB available at inventory |
| Swap | None at inventory |
| User | `officialjwise` (non-root) |
| Network | NAT; host `127.0.0.1:2222` forwarded to guest TCP 22 (loopback only) |
| SSH | Public-key authentication, macOS alias `agentforge-lab`, both tested successfully; the key is passphrase-protected |
| Guest extras | No Guest Additions, shared folders or clipboard integration |

The private key never leaves the Mac: never copy it to the guest, the repository or any cloud service.

### 4.2 Observed toolchain

| Component | Observed version or state |
|---|---|
| GCC and G++ | 13.3.0 |
| Clang and LLVM | 18.1.3, with `bpf`, `bpfel` and `bpfeb` targets |
| CMake | 3.28.3 |
| Ninja | 1.11.1 |
| libbpf development package | 1.3.0 |
| bpftool | 7.4.0 (reports its own libbpf 1.4) |
| Kernel BTF | `/sys/kernel/btf/vmlinux` readable |

### 4.3 Observed kernel capabilities

A privileged feature probe, run by the owner in the lab, reported:

| Category | Reported |
|---|---|
| Core | BPF syscall, BPF JIT |
| Program types | kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup, LSM |
| Map types | hash, array, ringbuf |
| Unavailable | `inode_storage` |
| Uprobes | Configuration enabled; actual uprobe attachment **not** verified |
| BPF access | BPF syscalls restricted to privileged users (keep this restriction) |

LSM program-type support does not prove active BPF LSM enforcement. These are environment-specific observations, not universal support guarantees.

## 5. Snapshot facts

| Fact | State |
|---|---|
| Snapshot name | `AgentForge-Lab-Baseline-v1` |
| Snapshot UUID | `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611` |
| VM state when taken | Powered off |
| Creation | Successful |
| After the snapshot | SSH login and the reference smoke test passed |
| Restore | **Not exercised** |
| Standalone log or checksum preservation | Not confirmed |

Rules:

- Never restore a snapshot automatically. Restoring reverts guest disk changes.
- Do not fabricate a checksum, BTF digest or evidence manifest for the snapshot or the reference runs.
- A snapshot is not a substitute for independent backup or evidence retention.
- Take additional snapshots, or delete any, only with owner approval and enough disk space.
- Keep Ubuntu 24.04 LTS. No automatic distribution upgrade, kernel change, snapshot restore or delete, or package installation without owner approval.

## 6. Binding SSH workflow (local Claude Code only)

The Mac terminal is the control plane; all Linux commands execute through SSH, not the VirtualBox console. There is no need for a graphical guest, clipboard integration, shared folders or Guest Additions. Keep the authoritative working copy on macOS. Use these commands from macOS, with the owner starting or unlocking the VM when necessary:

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

Binding rules:

1. The start command is conditional on the VM being stopped. Never blindly restart a running guest.
2. If BatchMode fails because the key is locked or the VM is stopped, report the blocker and request owner intervention. Do not bypass authentication or disable host-key checks.
3. Validate the SSH target (hostname) and the expected repository checkout before running work.
4. Use bounded SSH commands, propagate remote exit codes, and record the exact command, commit SHA and sanitized output.
5. Use one build job by default (`cmake --build <build-dir> --parallel 1`); at most two if measured resources permit.
6. Run compilation as the non-root user.
7. Privileged tests require explicit, scoped authorization and, if needed, an owner-entered sudo password in an interactive terminal. Never capture the password; never configure unrestricted passwordless sudo.
8. Shut down only when approved and no work is running: `ssh -t agentforge-lab 'sudo poweroff'`. A closed SSH connection is expected but is not proof of shutdown; verify the VM state.
9. Snapshot restoration reverts guest disk changes; never restore automatically.
10. Cloud Claude Code and hosted CI cannot assume access to the Mac's loopback-only SSH alias or the local lab. They prepare scripts and docs and run available nonprivileged checks, deferring actual local execution to Daniel's local Claude Code session.

## 7. Local-to-Linux Git workflow

Git is the only synchronization mechanism between the Mac and the lab.

1. Keep the Mac checkout authoritative for authoring and reviewing changes.
2. Push validated, in-scope feature-branch commits (for example `feat/forgesensor-event-source`) to the private GitHub repository under the standing delivery authorization. Never force-push.
3. Fetch the **exact approved commit** in a **separate, unprivileged checkout** in the lab, using an enrolled, scoped repository credential. The lab checkout path is chosen by the owner.
4. Record the commit SHA, kernel, architecture, compiler and test results.
5. Do not sync uncommitted changes, secrets, `.env` files or production data.
6. VS Code Remote - SSH may be used for Linux compilation, debugging and reviewing the lab checkout. It edits remote files and does not synchronize the Mac tree. If a remote edit is necessary, review and commit it explicitly, then reconcile the branch on the Mac. Avoid parallel divergent edits.
7. Never paste private SSH keys or credentials into Claude. No standing root access for Claude Code.

```bash
# On macOS
git push -u origin feat/forgesensor-event-source
SHA=$(git rev-parse HEAD)    # record it

# Check out the exact SHA in the lab checkout (<lab-checkout> is owner-chosen)
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "set -eu; cd <lab-checkout> && git fetch --prune origin && git checkout --detach $SHA && git rev-parse HEAD && git status --short"
```

## 8. Planned `scripts/verify-ebpf-env.sh` (Phase 0B)

**Status: Planned.** Phase 0B creates the script and its tests ([prompts/00-engineering-foundation.md](../../prompts/00-engineering-foundation.md)); Phase 1 extends and tests it as needed ([prompts/01-forgesensor.md](../../prompts/01-forgesensor.md)). The behavior below is binding. Option names, output format and exit code values are a **proposed interface** to be finalized in Phase 0B and recorded in ADR-0008.

### 8.1 Default mode: read-only inventory

The default mode is safe to run as a non-root user on any machine, including macOS. It:

- **Does not** install anything, use `sudo`, modify the system, load or attach BPF programs, run privileged feature probes, make network requests, mount filesystems or write any file (including generated headers). Output goes to stdout and stderr only.
- Reports portable build readiness and eBPF readiness **separately**.
- Treats a missing tool or an unsupported kernel as a clear status, never as an implicit installation request.

Proposed invocation:

```text
scripts/verify-ebpf-env.sh [--scope portable|ebpf|all] [--format text|json]
scripts/verify-ebpf-env.sh --generate-vmlinux --out-dir <build-dir> [--format text|json]
scripts/verify-ebpf-env.sh --help
```

`--scope` defaults to `all`. On macOS, use `--scope portable`; the `ebpf` scope is `unsupported` there by design.

### 8.2 Checks

| Check | Scope | How (read-only) |
|---|---|---|
| Operating system and release | both | `/etc/os-release` on Linux, `sw_vers` on macOS |
| Kernel name and release | ebpf | `uname -s`, `uname -r` |
| Architecture | both | `uname -m` (expect `aarch64` in the lab) |
| Kernel BTF readable | ebpf | `test -r /sys/kernel/btf/vmlinux` |
| Kernel BPF configuration | ebpf | Read `/boot/config-$(uname -r)` or `/proc/config.gz` if readable (for example `CONFIG_BPF_SYSCALL`, `CONFIG_DEBUG_INFO_BTF`); `not_verified` if unreadable |
| Unprivileged BPF setting | ebpf | Read `/proc/sys/kernel/unprivileged_bpf_disabled` (informational) |
| C and C++ compilers | portable | `cc --version`, `c++ --version` |
| C++20 support | portable | Compile a small C++20 snippet from stdin with `-std=c++20 -fsyntax-only` (no output files) |
| Clang and LLVM | both | `clang --version` |
| Clang BPF backend | ebpf | `clang -print-targets` lists `bpf`, `bpfel`, `bpfeb` |
| CMake | portable | `cmake --version` |
| Ninja | portable | `ninja --version` |
| pkg-config | ebpf | `pkg-config --version` |
| libbpf | ebpf | `pkg-config --modversion libbpf` |
| libelf | ebpf | `pkg-config --modversion libelf` |
| zlib (libbpf dependency) | ebpf | `pkg-config --modversion zlib` |
| bpftool | ebpf | `bpftool version` (no privileges required) |
| Live attach, detach and event | ebpf, informational | Always `not_verified` in this mode; needs the separately authorized smoke test |
| Active BPF LSM enforcement | ebpf, informational | Always `not_verified` in this mode |

Minimum versions, where needed, are defined in Phase 0B from the verified toolchain (for example, the CMake minimum must be compatible with the lab's CMake 3.28.3 unless the owner approves an upgrade).

### 8.3 Statuses

| Status | Meaning |
|---|---|
| `available` | Present, version determined, and at or above any defined minimum |
| `missing` | Not installed or not found |
| `unsupported` | The platform or kernel cannot satisfy the check (for example the `ebpf` scope on macOS, or a version below the defined minimum) |
| `not_verified` | Cannot be determined without privileges or a live test, or the source is unreadable |

Informational checks (live attach, LSM enforcement) are always printed as `not_verified` so that a clean inventory is never mistaken for live readiness. They do not affect the exit code.

### 8.4 Output

Text output prints one line per check (`<check> <status> <detail>`) followed by two summary lines, `portable_readiness=<status>` and `ebpf_readiness=<status>`. JSON output carries the same data plus `schema_version`, `script_version` and `generated_at_utc`. Neither format includes secrets, environment variable values or file contents beyond version strings.

### 8.5 Exit codes (proposed)

The exit code reflects the most severe non-informational status in the selected scope.

| Code | Meaning |
|---|---|
| 0 | Every check in scope is `available` |
| 1 | At least one `not_verified`; nothing `missing` or `unsupported` |
| 2 | At least one `missing`; nothing `unsupported` |
| 3 | At least one `unsupported` |
| 4 | `--generate-vmlinux` failed (path rejected, BTF unreadable, bpftool missing or generation error); no partial output left behind |
| 64 | Usage error (unknown option, missing argument) |
| 70 | Internal error in the script |

### 8.6 `--generate-vmlinux` mode (authorized isolated lab only)

- Runs only when explicitly requested, only on Linux, and by policy only in the authorized isolated lab. It refuses to run on non-Linux hosts.
- Requires `--out-dir`. After resolving symlinks, the output directory must be inside the repository's Git-ignored build tree, must not be a tracked path, and must not already contain `vmlinux.h`. The script never overwrites tracked files or an existing header.
- Generates with `bpftool btf dump file /sys/kernel/btf/vmlinux format c`, writing to a temporary file in the output directory and renaming it atomically on success. On any failure the temporary file is removed.
- Writes a manifest next to the header recording kernel release, architecture, SHA-256 of `/sys/kernel/btf/vmlinux`, bpftool version, script version, output SHA-256 and generation time (UTC).
- Runs as the non-root user (the lab's BTF file is readable without privileges).
- Generation does **not** prove that loading or attachment works.
- Phase 0B decides whether an additional confirmation guard is needed for this mode.

### 8.7 Required tests (Phase 0B)

Tests use fixtures and stubbed tools, never real privileged operations:

| Case | Expected result |
|---|---|
| Required tool absent from `PATH` | `missing`, exit 2 |
| Kernel BTF absent in a fixture root | `missing` or `not_verified` as specified, correct exit code |
| Non-Linux platform with `--scope ebpf` | `unsupported`, exit 3 |
| Version below a defined minimum | `unsupported`, exit 3 |
| Stubbed command exits nonzero or prints garbage | Status degrades with a clear detail; no crash |
| Unknown option or missing argument | Exit 64 with usage text |
| Default mode | Writes no files (verified against a read-only fixture tree) |
| Script content | Contains no package manager, `sudo`, `mount`, network or program-load commands outside the documented generation path (static check) |
| `--generate-vmlinux` with output outside the build tree, a tracked path, a symlink escape or an existing header | Rejected, exit 4, nothing written |
| `--generate-vmlinux` with unreadable BTF or failing bpftool stub | Exit 4, temporary file removed |
| `--generate-vmlinux` success on a fixture | Header and manifest written, manifest fields complete |

A test-only filesystem root override (name set in Phase 0B) lets fixtures replace `/sys`, `/proc` and `/etc` paths. The test runner is chosen in Phase 0B; adding a new test dependency follows the license policy in [LICENSING.md](../../LICENSING.md).

## 9. BTF and `vmlinux.h` generation rules

- Generate `vmlinux.h` for the **target kernel** on that kernel, in a build directory. Never reuse a header across kernels or architectures.
- Never commit machine-specific headers. `.gitignore` excludes `vmlinux.h`; do not weaken that entry.
- Record the kernel release, architecture, BTF SHA-256 and generator version in the manifest. Report a BTF digest only if it was actually computed.
- CO-RE reduces, but does not remove, architecture differences. Select the matching BPF target architecture explicitly (for example the libbpf tracing macros need the target architecture defined, `arm64` in the lab) instead of hardcoding x86.
- Handle syscall ABI and register differences explicitly. For example, `aarch64` has no legacy `open` system call (it uses `openat`), so a hook written for an x86-64 tracepoint name may not exist in the lab.
- CO-RE relocation has **not** been verified in the lab yet. Treat it as a test target, not an assumption.

## 10. Privilege minimization

- BPF syscalls are restricted to privileged users in the lab. Keep that restriction; do not enable unprivileged BPF.
- Use the minimum capabilities: `CAP_BPF` and `CAP_PERFMON` where appropriate for loading and attaching tracing programs. Add other capabilities only when the specific hook or kernel requires them (for example networking program types). Avoid broad `CAP_SYS_ADMIN`; if it is needed, justify it in the report.
- Elevate only the narrow, reviewed loader or test command. Never elevate the compiler, the build, a shell, the IDE, a CI agent or the Claude Code session.
- How the loader is elevated is decided in Phase 1B. Candidates: the owner runs the reviewed loader interactively with `sudo` (as in the reference experiment); a reduced capability set through a capability-dropping wrapper; or file capabilities on a reviewed test binary, which is a persistent system change and needs owner approval and removal afterward.
- Record exactly which privileges a test needed (capabilities, tracefs access, other kernel settings).
- Separate the privileged loader from unprivileged event processing where possible.
- Fail closed: if a hook is unsupported or attachment fails, report the degraded or unsupported state. Never substitute synthetic events for live evidence.
- Scope every live test: known synthetic workload IDs, an allowlisted cgroup or workspace, bounded runtime and resources, guaranteed detach and cleanup, and no capture of unrelated payloads or secrets.
- Never configure unrestricted passwordless sudo. Never capture the owner's sudo password.

## 11. Compile commands, presets, sanitizers and live tests (Planned)

Nothing in this section exists yet. Phase 0B delivers the CMake project and presets; Phase 1 delivers the sensor targets. Commands below are placeholders until then.

### 11.1 Planned presets

| Preset (name final in 0B) | Purpose | Platforms |
|---|---|---|
| `dev` | Debug build of portable targets with tests | macOS, Linux |
| `asan` | AddressSanitizer and UndefinedBehaviorSanitizer build of portable targets | macOS, Linux |
| `release` | Optimized portable build | macOS, Linux |
| Linux integration preset(s) | Linux-only targets, including eBPF objects and the libbpf loader | Linux only |

ThreadSanitizer runs as a separate job. Presets must use a schema version supported by CMake 3.28 unless the owner approves a lab upgrade.

### 11.2 Placeholder commands

```bash
# macOS, portable targets
cmake --preset dev
cmake --build --preset dev --parallel 1
ctest --preset dev --output-on-failure

# Lab, Linux targets, after checking out the exact SHA (section 7)
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "set -eu; cd <lab-checkout> && test \"\$(git rev-parse HEAD)\" = \"$SHA\" && cmake --preset <linux-preset> && cmake --build --preset <linux-preset> --parallel 1 && ctest --preset <linux-preset> --output-on-failure"
```

The remote command checks that the lab checkout is at the expected SHA before building, and its exit status propagates back through SSH.

### 11.3 Sanitizers and fuzzing

- ASan and UBSan in one job, TSan in a separate job, on supported platforms.
- Sanitizer support differs between Apple Clang and the Linux toolchains. Record which sanitizers ran where; a sanitizer that did not run is NOT RUN, not PASS.
- libFuzzer is not available in every toolchain (it is not assumed for Apple Clang). Run fuzz targets where the toolchain supports them, for example LLVM Clang in the lab or Linux CI, with bounded time.

### 11.4 Live tests (authorized lab only)

A live test runs only after explicit, scoped owner authorization. Procedure:

1. Record the authorization: scope, allowed commands, date.
2. Verify the target: `hostname`, `uname -m`, `uname -r`, and the lab checkout SHA.
3. Run the read-only verification script and keep its output.
4. Build as the non-root user with one job.
5. Record the pre-test BPF program and link state with the authorized privileged listing commands (for example `bpftool prog show` and `bpftool link show`).
6. Run the reviewed loader or test under a timeout against a synthetic workload with a known ID.
7. Confirm the expected synthetic events, and record drop counters, sequence gaps and unsupported hooks.
8. Record the post-test program and link state and confirm that nothing from the test remains attached. Detach is verified, not assumed.
9. Clean up and export the sanitized report (section 15).

### 11.5 Result categories reported separately

| Category | Where it can run | What it proves |
|---|---|---|
| Portable and mock tests | macOS, Linux, CI | Logic against synthetic fixtures; nothing about the kernel |
| Linux compile-only | Linux CI, lab | Code compiles for Linux; nothing about loading or attachment |
| Environment preflight | Any (read-only script) | Tools and kernel features present; not live readiness |
| Real eBPF integration | Authorized lab only | Load, attach, event and detach on that kernel and architecture only |
| Production deployment | Not in scope | Not applicable to any current phase |

## 12. Evidence artifacts and reporting rules

### 12.1 Result labels

| Label | Use when |
|---|---|
| PASS | The check ran on the stated environment and commit and met its criteria |
| FAIL | The check ran and did not meet its criteria |
| BLOCKED | The check could not run because of a missing prerequisite (tool, capability, access, approval); the blocker is named |
| NOT RUN | The check was in scope but was not executed |
| NOT APPLICABLE | The check does not apply to this change or environment; the reason is stated |

### 12.2 Required fields for every validation result

- Date and time (UTC) and the person or session that ran it.
- Environment: macOS, lab (`agentforge-lab`), Linux CI, or cloud session; hostname for the lab.
- Architecture, kernel release and distribution.
- Exact commit SHA, or an explicit statement that the run used an out-of-repo reference.
- Toolchain versions (compiler, CMake, Ninja, libbpf, bpftool as relevant).
- Exact command, exit status and relevant sanitized output.
- Workload configuration, event counts, event loss and sequence gaps where applicable.
- Artifacts produced and their SHA-256 digests, only when actually computed.
- BTF digest, only when actually computed.
- Result label and known limitations.

### 12.3 Where results go

- Sanitized reports for a phase go under `docs/evidence/<phase-id>/` (for example `docs/evidence/phase-1b/`), created by the phase that produces them, following the pattern of [docs/evidence/phase-0a/](../evidence/phase-0a/README.md).
- Authorized synthetic evidence bundles and larger artifacts, with integrity manifests, go to approved private storage chosen by the owner.
- Never put raw sensitive telemetry, large dumps, secrets or production data in Git.

### 12.4 Report template

```text
Result:           PASS | FAIL | BLOCKED | NOT RUN | NOT APPLICABLE
Category:         portable/mock | Linux compile-only | environment preflight | live eBPF integration
Date (UTC):
Run by:
Environment:      agentforge-lab (hostname: ...) | macOS | Linux CI | cloud session
Architecture:
Kernel:
Distribution:
Commit SHA:       <full SHA> | out-of-repo reference (describe)
Toolchain:
Command:
Exit status:
Sanitized output: (relevant excerpt)
Workload:         (synthetic workload ID, duration, limits)
Events:           (observed, dropped, sequence gaps)
Artifacts:        (path and SHA-256, only if computed)
BTF digest:       (only if computed)
Limitations:
```

## 13. Reference smoke tests (historical owner-reported evidence)

**Label: historical reference evidence, owner-reported.** These two runs are recorded from owner-provided terminal transcripts. They exercised an experiment **outside the repository**. They are not repository test evidence, they were not executed by Claude, and they do not show that the AgentForge sensor has been implemented or tested.

### 13.1 Experiment

| Item | Description |
|---|---|
| Location (in the guest) | `~/agentforge-lab-tests/ebpf-smoke/` |
| Files | `sensor.bpf.c`, `collector.cpp`, `sensor.bpf.o`, `collector` |
| Hook | `tracepoint/syscalls/sys_enter_getpid` |
| Filter | The collector's own PID |
| Recorded fields | PID and monotonic kernel timestamp |
| Transport | BPF ring buffer to a native C++20 libbpf collector |
| Build outputs | Clang produced an eBPF ELF object; G++ produced an AArch64 Linux ELF executable |
| Resource handling | The reviewed reference uses RAII to release userspace resources and the attachment on exit |

### 13.2 Runs

| Run | Reported date | Target | Context | Reported PID | Reported timestamp (monotonic, ns) | Reported outcome |
|---|---|---|---|---|---|---|
| 1 | 2026-12-06 (transcript date; exact run time not recorded in the repository) | `agentforge-lab`, Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` | First execution | 2693 | 1389410861991 | Successful load, attach, live event capture and ring buffer communication; `ALL SMOKE TESTS PASSED` |
| 2 | 2026-12-06 (transcript date; exact run time not recorded in the repository) | Same | After shutdown, creation of snapshot `AgentForge-Lab-Baseline-v1` and restart | 981 | 89864725320 | Successful load, attach, live event capture and ring buffer communication; `ALL SMOKE TESTS PASSED` |

### 13.3 Scope and limitations

- PID and timestamp values are illustrative observations, not fixed assertions. The timestamp is a monotonic kernel clock value since boot, not wall-clock UTC, which is why it is smaller after the restart.
- Scope: one tracepoint, one self-filtered process, one event path, on one ARM64 kernel.
- Independent detach and leak verification is still outstanding.
- No log, checksum or evidence manifest was preserved for these runs; none may be invented.
- Not verified by these runs: CO-RE relocation, x86-64 live support, active BPF LSM enforcement, other hooks, load and long-running behavior, nested virtualization, full product integration and production readiness.
- The experiment may be reused as a reviewed reference, not as production code and not as a substitute for testing the repository's exact commit.
- Any new run must be labeled with its actual execution environment and exact commit, or explicitly identified as an out-of-repo reference run.
- New repository-specific smoke tests and cleanup verification are required before any applicable product phase (1B onward) is declared complete.

## 14. Resource budget

| Resource | Budget |
|---|---|
| Guest vCPUs | 2 |
| Guest memory | 2048 MiB; increase to 3072 MiB only when needed and host memory pressure permits |
| Guest disk | 30 GiB dynamically allocated; monitor actual usage including snapshots |
| Build jobs | 1 by default (`--parallel 1`); at most 2 if measured memory permits |
| Tests | Bounded duration, event buffers, workload count and storage; synthetic, short-lived workloads |
| Host concurrency | Never run the full platform stack, an IDE build, a Docker or Kubernetes cluster and live sensor stress tests at the same time on the 8 GiB Mac |
| Idle | Shut the VM down when not testing |
| Persistent services | None in the guest; no persistent platform deployment |

Monitor macOS memory pressure, guest available memory (`free -h`) and actual disk usage (`df -h /`). If the guest fails to boot or resources are inadequate, document the issue and propose an approved local alternative such as UTM or Multipass, never a paid server.

## 15. Cleanup and export checklist

- [ ] Probes detached and loader processes exited; detach verified against the post-test program and link listing.
- [ ] Synthetic workloads, fixtures and scratch files removed from the guest.
- [ ] Temporary credentials removed where appropriate; no secrets left in files or shell history.
- [ ] Sanitized report exported to the Mac with all fields from section 12.2.
- [ ] Authorized synthetic evidence exported with an integrity manifest to approved private storage; no raw sensitive telemetry or large dumps in Git.
- [ ] Results labeled, with portable, compile-only, preflight and live results kept separate.
- [ ] Guest disk usage checked and recorded if it changed materially.
- [ ] VM powered off if idle (owner-approved), state verified with `VBoxManage list runningvms`.
- [ ] Snapshots retained or removed only with owner approval.

## 16. Lab bootstrap reference (isolated lab only, non-executing)

The existing lab is already installed and has the observed toolchain. This section exists only to rebuild an **equivalent isolated lab** if the owner approves it. It is not a general-purpose server bootstrap and must never be applied to the production VPS. Nothing here runs without explicit owner approval.

1. Check the current Oracle VirtualBox release's support for macOS on Apple Silicon and for the guest: https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/installation.html and https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/Introduction.html.
2. Download the standard Ubuntu Server 24.04 LTS **ARM64** ISO (not AMD64) from https://cdimage.ubuntu.com/ubuntu/releases/24.04/release/ and verify its checksum before installation.
3. Create a headless guest with 2 vCPUs, 2048 MiB RAM, a 30 GiB dynamically allocated disk and NAT networking with a loopback-only forward from `127.0.0.1:2222` to guest port 22. No Guest Additions or shared folders.
4. Create a non-root development user, enable key-based SSH with a passphrase-protected key that stays on the Mac, and add a host-specific SSH alias on the Mac (not committed to the repository).
5. Install a minimal toolchain. Reference package set for Ubuntu 24.04 (verify names against the Ubuntu archive at the time of use; do not run without approval):

   ```bash
   sudo apt-get install build-essential clang llvm libbpf-dev libelf-dev zlib1g-dev \
     pkg-config cmake ninja-build git linux-tools-common "linux-tools-$(uname -r)"
   ```

6. Take a powered-off baseline snapshot only with owner approval and enough disk space.
7. Use separate, scoped Git credentials for the lab checkout. No production secrets.
8. Run the read-only verification script and record the inventory before any privileged work.

## 17. Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| `ssh -o BatchMode=yes ... agentforge-lab` fails | VM stopped or key locked | Check `VBoxManage list runningvms`; the owner starts the VM or unlocks the key. Report the blocker. Never disable host-key checks. |
| Host key changed warning | Guest rebuilt or restored, or wrong target | Stop. Ask the owner to confirm the guest identity before accepting any new key. |
| `bpftool` reports that no binary matches the running kernel | The kernel-specific tools package is missing for the running kernel | Report `bpftool` as `missing`. Installing packages needs owner approval. |
| `/sys/kernel/btf/vmlinux` missing or unreadable | Kernel built without BTF, or permissions | Report `missing` or `not_verified`. Do not change kernel configuration. |
| Verifier rejects the program | Unbounded loop, invalid memory access, wrong program type, or a GPL-only helper called from a program without a GPL-compatible license declaration | Capture the verifier log in the report. The eBPF program license declaration is an owner and legal decision ([LICENSING.md](../../LICENSING.md)). |
| Tracepoint not found | Architecture-specific syscall names (for example no `open` on `aarch64`) | Use the architecture-appropriate hook and record the difference. |
| Attach fails with a permission error | Missing capability | Report the exact error and the capability involved. Do not broaden privileges without authorization. |
| Ring buffer drops events | Buffer too small or consumer too slow | Record drop counters; adjust bounded sizes; never hide losses. |
| Build killed or very slow | Guest memory pressure | Keep `--parallel 1`, close other host workloads; raise guest RAM to 3072 MiB only if host pressure allows. |
| Guest disk nearly full | Build trees, caches, snapshots | Remove only your own temporary build output. Never delete owner data or snapshots without approval. |
| Timestamps look reset after a restart | Monotonic clock restarts at boot | Expected. Record the boot identity with monotonic timestamps; they are not wall-clock time. |

## 18. Production host protection (existing Coolify VPS)

The existing Hostinger KVM 4 server (4 vCPU, 16 GB RAM) runs Coolify with active production applications. It is not a dedicated lab, staging environment or CI runner. Its actual OS, architecture, kernel, capabilities and free capacity are unverified. Do not describe it as an empty Ubuntu server, and never reinstall it to match the lab preference.

Do not access or administer the host during AgentForge development. The website-only Coolify application deployment is the narrow exception; it does not authorize host access or the following actions, which remain prohibited:

- SSH into it, create users, install packages, upgrade or reboot it.
- Change SSH configuration or keys, UFW, iptables, nftables or provider firewalls, sysctls or kernel settings, or mount filesystems.
- Start or stop Docker or Coolify, modify reverse proxies, networks, volumes, containers or application deployments.
- Access production containers, volumes, logs, files, secrets or network traffic, or capture unrelated production workloads.
- Grant Docker socket access, add a self-hosted CI runner, open host ports, deploy platform/backend AgentForge services, use it as staging or collect production telemetry.
- Run active BPF hooks, privileged feature probes (even `bpftool feature probe kernel` may load probe programs), simulated security incidents, hostile workloads, stress tests or benchmarks.
- Use the production Docker socket or existing applications as fixtures, or assume its 4 vCPU and 16 GB are free.
- Apply generic server hardening. Coolify and Docker may publish ports outside ordinary UFW rules, and generic firewall changes may disrupt existing products.
- Request its passwords, private keys or tokens.

If the owner ever approves a compatibility inspection, it uses only non-root, non-disruptive, read-only checks with scoped output, under a reviewed impact and rollback plan, with resource ceilings and non-production data, outside normal development sessions. Missing tools are blockers, not permission to install them. Containers and cgroups on that host share its kernel and are not an isolation boundary for any test. No VPS purchase or rental is planned.

## 19. Unverified capabilities and open items

| Item | State | Where it is addressed |
|---|---|---|
| AgentForge sensor on the lab kernel | Planned | Phase 1B to 1D |
| CO-RE relocation | Not verified | Phase 1B |
| x86-64 live support | Not verified; needs a separately approved environment | Future, owner approval |
| Active BPF LSM enforcement | Not verified | Only if a phase needs it |
| Hooks beyond the reference tracepoint | Not verified | Phase 1B, 1C |
| Load and long-running tests, benchmarks | Not verified | Phase 1 gate, Phase 13 |
| Nested virtualization, `/dev/kvm`, Firecracker | Treated as unavailable | Deferred to an approved compatible environment |
| gVisor on ARM64 and its sensor visibility | Not verified | Phase 4C or later |
| Independent detach and leak verification of the reference experiment | Outstanding | Phase 1B repository smoke test |
| Snapshot restore | Not exercised | Only with owner approval |
| Lab checkout path and scoped Git credential | To be decided (owner) | Phase 0B |
| eBPF program license declaration | To be decided (owner and legal) | Before Phase 1B |

## 20. Related documents

- [DEVELOPMENT.md](../../DEVELOPMENT.md): developer setup and the same SSH workflow
- [environment-matrix.md](environment-matrix.md): environments against capabilities
- [ADR-0008 native Linux target and validation lab](../adr/ADR-0008-native-linux-target-and-validation-lab.md)
- [prompts/00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) and [prompts/01-forgesensor.md](../../prompts/01-forgesensor.md): the phases that implement this plan
- [docs/planning/current.md](../planning/current.md): current blockers
- [SECURITY.md](../../SECURITY.md): secret handling
