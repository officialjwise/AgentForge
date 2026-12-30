# Linux validation

**Status:** Living document. First revision 2026-12-06 (Phase 0A initialization session); updated 2026-12-07 with the Phase 0B results.
**Lab status:** `agentforge-lab` is **operational and validated per owner-provided terminal transcripts (2026-12-06)**. On 2026-12-07 the Phase 0B session also reached it over SSH: it ran read-only checks and non-root builds, and installed no packages.
**Product status:** The verification script, its tests and the CMake presets exist on branch `chore/phase-0b-engineering-foundation` (Phase 0B, not yet merged). On 2026-12-07 the lab built commits `6a2e88a` and `5ea4878` (the last code commit of the branch) with GCC 13.3.0 and Clang 18.1.3 and passed the portable test suite, including ASan with UBSan and TSan builds (section 11). Those runs are portable tests and Linux compile-only checks: no BPF program was built, loaded or attached. ForgeSensor's Linux adapter and every live test remain **Planned** (Phase 1B onward).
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
| Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` (`agentforge-lab`) | Lab environment validated for a narrow out-of-repo reference experiment (owner-reported). Repository portable build and tests: **PASS** on 2026-12-07 for commits `6a2e88a` and `5ea4878` (Phase 0B: presets `ci-linux` with GCC and Clang, `linux-integration`, `asan`, `tsan`) and for `0cf91a5` (Phase 1A: the same presets plus `fuzz` and `bench`; see section 4.5). eBPF build prerequisites: `available` according to the verification script. AgentForge sensor support on this target: **Planned**, not yet tested. |
| Other Ubuntu 24.04 LTS releases or other validated 6.x kernels on `aarch64` | Not verified |
| x86-64 Linux | Compile-only CI jobs are defined (`native-linux`, `native-sanitizers` and `native-linux-integration-compile` on GitHub-hosted `ubuntu-24.04` runners). **NOT RUN**: hosted CI cannot start yet (REC-0A-11). Live support **not verified**; it needs a separately approved environment. ARM64 results never imply x86-64 support. |
| Linux 5.15 and later | Candidate compatibility floor only, not a guarantee |
| macOS | Portable code and mock tests only: `dev` and `release` presets **PASS** with Apple Clang 17 on 2026-12-07. Sanitizer presets **BLOCKED** by a local toolchain fault (REC-0B-08). No kernel collector is implemented or simulated on macOS. eBPF readiness is `unsupported`. |

Rules:

- Prefer Ubuntu 24.04 LTS (or another supported Ubuntu release) and a validated 6.x kernel.
- A kernel version alone does not establish hook, program-type, map-type or capability support. Verify each requirement on each target.
- The support matrix is recorded in ADR-0008 (Phase 0B record) and in [environment-matrix.md](environment-matrix.md), and is updated whenever a target is actually validated.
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

### 4.4 State after Phase 0B (2026-12-07)

The Phase 0B session observed these values with read-only commands over `ssh agentforge-lab`, as the non-root user (uid 1000), and with the verification script. Unlike sections 4.1 to 4.3, they are not owner-reported.

| Item | State |
|---|---|
| Baseline in 4.1 and toolchain in 4.2 | Unchanged: same OS, kernel, architecture, compilers, CMake, Ninja, libbpf 1.3.0, libelf 0.190 and bpftool 7.4.0 |
| Kernel settings read by the script | `/sys/kernel/btf/vmlinux` readable (`-r--r--r--`, 6995860 bytes); `/boot/config-6.8.0-155-generic` shows `CONFIG_BPF=y`, `CONFIG_BPF_SYSCALL=y` and `CONFIG_DEBUG_INFO_BTF=y`; `kernel.unprivileged_bpf_disabled=2` |
| Packages added | `zip` and `unzip`, installed by the owner on 2026-12-07 because the vcpkg bootstrap needs them. The session installed no package |
| Development packages present (read-only `dpkg-query`) | `libssl-dev` 3.0.13, `libelf-dev` 0.190, `libbpf-dev` 1.3.0, `zlib1g-dev` 1.3, `pkg-config` 1.8.1, GDB 15.1, `jq` 1.7.1, `curl` 8.5.0, `zip` 3.0, `unzip` 6.0. `clang` and `clang++` resolve to Clang 18, and the LLVM 18 libFuzzer runtime is installed |
| vcpkg | `~/vcpkg`: an anonymous, shallow HTTPS fetch of baseline `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31` from `github.com/microsoft/vcpkg`, checked out detached, no remote configured. Bootstrapped without sudo (`./bootstrap-vcpkg.sh -disableMetrics`, which downloads the prebuilt `vcpkg-arm64-glibc` tool), version `2026-11-30`. Binary cache in `~/.cache/vcpkg` |
| Repository | Bare repository `~/src/AgentForge.git`, filled by `git push` from the Mac; detached checkout `~/src/AgentForge` (section 7). No GitHub credential on the guest |
| Not installed (by decision) | `clang-format`, `clang-tidy` and `shellcheck` (DEC-0B-06). Formatting, linting and shellcheck run on the Mac and in CI |
| Other tools | Bash 5.2.21, Python 3.12.3, `setarch` (util-linux) |
| Disk | 29 GB total, 4.1 GB used, 24 GB available; build trees 180 MB, `~/vcpkg` 148 MB, `~/.cache/vcpkg` 4.5 MB |
| Memory | 1.9 GiB total; about 1.5 GiB available during the builds |
| Privileged actions | None: no sudo, no BPF program built, loaded or attached, no snapshot taken or restored |

### 4.5 Phase 1A runs (2026-12-07)

The Phase 1A session started the stopped VM headless (`VBoxManage startvm agentforge-lab --type headless`), connected with BatchMode SSH and ran only non-root builds, tests, bounded fuzz runs and benchmarks of commits pushed from the Mac. Baseline, toolchain and packages were unchanged from section 4.4; no package was installed, no sudo was used, no BPF program exists and no snapshot was touched. Results by commit are in the [Phase 1A evidence record](../evidence/phase-1a/README.md); the final code commit is `0cf91a5`. Guest at the end of the final run: 1.6 GiB memory available, 4.8 GB of 29 GB disk used (23 GB free); build trees 810 MB, logs `~/lab-runs` 3.6 MB.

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

Git is the only synchronization mechanism between the Mac and the lab. The guest never talks to GitHub for AgentForge source and holds no GitHub credential (owner decision 3, DEC-0B-04). The Mac pushes the exact commit over the existing SSH alias into a bare repository in the guest, and the lab checkout fetches from that bare repository.

1. Keep the Mac checkout authoritative for authoring and reviewing changes. Commit first: only committed source reaches the lab.
2. Push the commit to the private GitHub repository under the standing delivery authorization when the change is ready for review. Lab validation does not depend on that push. Never force-push.
3. Push the **exact commit** from the Mac to the lab's bare repository `~/src/AgentForge.git` over SSH, then check it out detached in the **separate, unprivileged checkout** `~/src/AgentForge`.
4. Check that the checkout is at the expected SHA and has no local changes before building.
5. Record the commit SHA, kernel, architecture, compiler and test results.
6. Do not sync uncommitted changes, secrets, `.env` files or production data.
7. VS Code Remote - SSH may be used for Linux compilation, debugging and reviewing the lab checkout. It edits remote files and does not synchronize the Mac tree. If a remote edit is necessary, review it, commit it explicitly, and bring it back to the Mac as a commit. Avoid parallel divergent edits.
8. Never paste private SSH keys or credentials into Claude. No standing root access for Claude Code.

One-time setup, already done on 2026-12-07 (shown so that an equivalent lab can be rebuilt):

```bash
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  'set -eu; mkdir -p ~/src; git init -q --bare ~/src/AgentForge.git; git clone -q ~/src/AgentForge.git ~/src/AgentForge'
```

For each validated commit:

```bash
# On macOS, in the repository
SHA=$(git rev-parse HEAD)          # record it
BRANCH=$(git rev-parse --abbrev-ref HEAD)
GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" \
  git push -q agentforge-lab:src/AgentForge.git "${SHA}:refs/heads/${BRANCH}"

# In the lab: fetch from the bare repository (the checkout's origin) and check out the exact SHA
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "set -eu; cd ~/src/AgentForge && git fetch -q origin '${BRANCH}' && git checkout -q --detach '${SHA}' \
   && test \"\$(git rev-parse HEAD)\" = '${SHA}' && test -z \"\$(git status --short)\" && echo ok"
```

## 8. `scripts/verify-ebpf-env.sh`

**Status: In progress (Phase 0B), on branch `chore/phase-0b-engineering-foundation`.** The script and its tests exist; Phase 1 extends them where needed ([prompts/01-forgesensor.md](../../prompts/01-forgesensor.md)). ADR-0008 records the interface. The plan written in Phase 0A proposed `--scope`, `--format` and exit codes 3 and 4. The implementation replaced them with the interface below. `bash scripts/verify-ebpf-env.sh --help` prints the authoritative usage.

### 8.1 Usage and default mode

```text
bash scripts/verify-ebpf-env.sh [--json | --quiet]
bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir <dir> [--force] [--quiet]
bash scripts/verify-ebpf-env.sh --help | --version
```

The default mode is a read-only inventory, safe to run as a non-root user on macOS and on Linux. It:

- **Does not** use `sudo`, install anything, make a network request, change a kernel setting, mount anything, load or attach a BPF program, run a privileged feature probe or write any file. Output goes to stdout and stderr only. The script avoids here-documents (Bash may back them with temporary files), compiles its C++20 snippet from a pipe with `-fsyntax-only`, and reads the vcpkg checkout from its `.git` files instead of running `git` or `vcpkg`.
- Reports portable build readiness and eBPF build readiness **separately**.
- Treats a missing tool or an unsupported kernel as a status, never as an installation request.
- Bounds every external command with a 20-second limit.

Set `VCPKG_ROOT` first (`export VCPKG_ROOT="$HOME/vcpkg"`); without it the `vcpkg` check reports `missing` and the portable build is not ready.

### 8.2 Checks

| Check | Group | How (read-only) |
|---|---|---|
| `os` | info | `uname -s`; on Linux also `PRETTY_NAME` from `/etc/os-release` |
| `kernel_release` | info | `uname -r` |
| `architecture` | info | `uname -m` (`aarch64` in the lab, `arm64` on the Mac) |
| `kernel_btf` | ebpf | `/sys/kernel/btf/vmlinux` exists and is readable |
| `kernel_bpf_config` | info | `CONFIG_BPF`, `CONFIG_BPF_SYSCALL` and `CONFIG_DEBUG_INFO_BTF` from `/boot/config-<release>` or `/proc/config.gz`, if readable |
| `unprivileged_bpf` | info | `/proc/sys/kernel/unprivileged_bpf_disabled`, reported with its meaning |
| `c_compiler`, `cxx_compiler` | portable | `cc --version`, `c++ --version` |
| `cxx20` | portable | `c++ -std=c++20 -fsyntax-only` on a snippet that uses concepts, `std::span` and `starts_with` |
| `cmake` | portable | `cmake --version`; below 3.28 is `unsupported` |
| `ninja` | portable | `ninja --version` |
| `vcpkg` | portable | Executable `$VCPKG_ROOT/vcpkg`; tool version from `scripts/vcpkg-tool-metadata.txt`; checkout commit compared with `builtin-baseline` in `vcpkg.json` |
| `pkg_config` | portable on Linux, info on macOS | `pkg-config --version` |
| `clang_bpf_target` | ebpf | `clang -print-targets` lists `bpf`; if not, `llc --version` lists it |
| `libbpf`, `libelf` | ebpf | `pkg-config --modversion libbpf`, `pkg-config --modversion libelf` |
| `bpftool` | ebpf | `bpftool version` (no privileges needed) |

On macOS every `ebpf` check is `unsupported` by design. Live attachment, detachment and event delivery are never checked: `ebpf_live_ready` is always `not_verified`.

### 8.3 Statuses

| Status | Meaning |
|---|---|
| `available` | Present and working, and at or above any defined minimum |
| `missing` | Not present (a status, never a request to install anything) |
| `unsupported` | Not applicable on this host (for example eBPF on macOS) or below a defined minimum |
| `not_verified` | Present but could not be checked: unreadable, or the tool failed |

Checks in group `info` are reported but do not affect readiness.

### 8.4 Output

Text output prints a table (`CHECK`, `GROUP`, `STATUS`, `VERSION`, `DETAIL`) followed by three summary lines: `portable_build_ready`, `ebpf_build_ready` and `ebpf_live_ready`. `--json` prints one object with `tool`, `script_version`, `mode`, `checks` (each with `name`, `group`, `status`, `version` and `detail`, `null` when unknown) and the three readiness values. `--quiet` prints nothing. Neither format includes secrets, environment variable values or file contents beyond version strings and the kernel settings listed above.

### 8.5 Exit codes

| Code | Meaning |
|---|---|
| 0 | Portable build and eBPF build prerequisites available (generation mode: files written) |
| 1 | Portable build ready; eBPF build prerequisites missing, unsupported or not verified (the expected result on macOS) |
| 2 | Portable build prerequisites missing or not verified |
| 64 | Usage error, including a refused `--output-dir` or generation on a non-Linux host |
| 70 | Internal error |
| 73 | Generation failed: BTF unreadable, bpftool failed, or a metadata value could not be read (then the files are written with `null` for that value) |

Observed on 2026-12-07: exit 0 in the lab (commits `6a2e88a` and `5ea4878`) and exit 1 on the Mac with `VCPKG_ROOT` set.

### 8.6 `--generate-vmlinux` mode (authorized isolated lab only)

- Runs only when explicitly requested, only on Linux, and by policy only in the authorized isolated lab, after owner authorization. It was **not run** in Phase 0B.
- Runs `bpftool btf dump file /sys/kernel/btf/vmlinux format c` and writes `vmlinux.h` and `vmlinux.h.meta.json` into `--output-dir`, through temporary files and a rename, with a 300-second limit.
- The metadata records the kernel release, architecture, SHA-256 of the BTF file and of the header, bpftool version, script version and UTC time.
- `--output-dir` must be inside the repository's `build/` tree, or an absolute path outside the repository with no symlink in it. The script refuses `..`, a symlinked directory or file, a directory holding paths tracked by Git, and a checkout whose tracked paths cannot be checked. It replaces existing files only with `--force`.
- Never elevates privileges; the lab's BTF file is readable by the non-root user.
- A header proves only that one was produced for this kernel. It proves nothing about CO-RE relocation, loading or attachment.

### 8.7 Tests

`scripts/tests/verify-ebpf-env.test.sh` is plain Bash, compatible with 3.2 (macOS) and 5.x (Linux), with no test framework. Each case runs the script under `env -i` with a `PATH` holding only test doubles (`scripts/tests/fixtures/verify-ebpf-env`) and fake sysfs, proc, boot and vcpkg trees in one temporary directory, selected through `AGENTFORGE_VERIFY_SYSFS_ROOT`, `AGENTFORGE_VERIFY_PROC_ROOT` and `AGENTFORGE_VERIFY_BOOT_ROOT`. No case performs a real privileged operation.

| Group | Covers |
|---|---|
| 1 | macOS profile: eBPF checks `unsupported`, portable checks `available`, exit 1 |
| 2 | Linux full profile: everything `available`, exit 0, JSON parses, live readiness `not_verified` |
| 3 | Clang BPF backend: missing from Clang, found through `llc` only, and found in neither |
| 4 | Kernel BTF absent, then present but unreadable |
| 5 | A tool that exits non-zero: `not_verified` with detail; the inventory continues |
| 6 | Portable prerequisites missing: exit 2 |
| 7 | Default mode safety: shims for `sudo`, network, package and mount tools record any call and none is called; nothing is written anywhere |
| 8 | Usage errors exit 64; `--help` and `--version` exit 0 |
| 9 | Generation against a fake BTF file and a bpftool double: path safety (tracked paths, symlinks, `..`, `--force`), metadata, temporary-file cleanup, failure exit codes, and no forbidden command |
| 10 | shellcheck, where installed (CI installs it; the lab does not have it) |

Results on 2026-12-07: 181 passed on the Mac (Bash 3.2.57); 180 passed and 1 skipped (group 10) in the lab (Bash 5.2.21). CI runs the suite and shellcheck in the `verify-ebpf-env` job.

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
- How the loader is elevated was decided in Phase 1B ([ADR-0014](../adr/ADR-0014-sensor-privilege-model-and-process-hooks.md)): the owner runs `sudo -- setpriv --reuid=<uid> --regid=<gid> --init-groups --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon -- forge_sensor_smoke ...` in an interactive terminal. The loader runs as the non-root lab user with CAP_BPF and CAP_PERFMON only, refuses root and CAP_SYS_ADMIN, and logs its effective set. The hooks are `tp_btf` tracepoints, which need no tracefs access (on the lab kernel `/sys/kernel/tracing` is root-only, mode 0700). No file capabilities, no persistent change.
- Record exactly which privileges a test needed (capabilities, tracefs access, other kernel settings).
- Separate the privileged loader from unprivileged event processing where possible.
- Fail closed: if a hook is unsupported or attachment fails, report the degraded or unsupported state. Never substitute synthetic events for live evidence.
- Scope every live test: known synthetic workload IDs, an allowlisted cgroup or workspace, bounded runtime and resources, guaranteed detach and cleanup, and no capture of unrelated payloads or secrets.
- Never configure unrestricted passwordless sudo. Never capture the owner's sudo password.

## 11. Compile commands, presets, sanitizers and live tests

Phase 0B delivered the CMake project and presets (branch `chore/phase-0b-engineering-foundation`). Phase 1 adds the sensor's Linux targets. Live tests (section 11.4) remain Planned.

### 11.1 Presets

`CMakePresets.json` uses preset schema version 8 and requires CMake 3.28 or later, the lab's version. Every preset uses Ninja, the vcpkg toolchain file from `$VCPKG_ROOT`, the build directory `build/<preset>` and `CMAKE_EXPORT_COMPILE_COMMANDS=ON`.

| Preset | Purpose | Platforms |
|---|---|---|
| `dev` | Debug build of the portable targets with tests | macOS, Linux |
| `asan` | `dev` with AddressSanitizer and UndefinedBehaviorSanitizer (`AGENTFORGE_SANITIZE=address;undefined`) | Linux (macOS BLOCKED, REC-0B-08) |
| `tsan` | `dev` with ThreadSanitizer (`AGENTFORGE_SANITIZE=thread`) | Linux (macOS BLOCKED, REC-0B-08) |
| `release` | Optimized portable build with tests | macOS, Linux |
| `ci-linux` | `dev` with warnings as errors (`AGENTFORGE_WERROR=ON`) | Linux only |
| `linux-integration` | `dev` with `AGENTFORGE_ENABLE_EBPF=ON`: checks the eBPF build prerequisites (Clang BPF target, libbpf, libelf, bpftool) and, since Phase 1B, builds the BPF objects, the skeleton, the libbpf source, `forge_sensor_smoke` and the `ebpf` tests. Needs `build/linux-integration/generated/vmlinux.h` from `verify-ebpf-env.sh --generate-vmlinux` (section 8.6); configure fails with the command to run when it is missing | Linux only |
| `bench` | `release` with `AGENTFORGE_BUILD_BENCHMARKS=ON`, which enables the vcpkg feature `benchmarks` (Google Benchmark 1.10.0) and builds `forge_sensor_bench` (Phase 1A) | macOS, Linux |
| `fuzz` | `dev` with `AGENTFORGE_ENABLE_FUZZING=ON` and ASan with UBSan: builds `fuzz_raw_event_parser`, `fuzz_config_loader` and `fuzz_fixture_loader` with libFuzzer (Phase 1A). Needs LLVM Clang (`CC=clang-18 CXX=clang++-18`) | Linux only |

Build settings that apply to every preset:

- C++20 without compiler extensions.
- `CMAKE_CXX_SCAN_FOR_MODULES OFF`. AgentForge uses no C++20 named modules. With CMake 3.28 and Clang 16 or later, module scanning needs `clang-scan-deps`, which the lab and the CI Clang packages lack (DEC-0B-07, REC-0B-07).
- GoogleTest discovery runs at test time (`DISCOVERY_MODE PRE_TEST`), so a build never executes a test binary (DEC-0B-13).
- Dependencies come from vcpkg at the pinned baseline: GoogleTest 1.18.0 for tests and nlohmann-json 3.12.0 for the fixture loader (DEC-0B-03); Google Benchmark 1.10.0 only with the `bench` preset (DEC-1A-08).
- The allocation test replaces the global allocator, so it is its own executable and is left out of ThreadSanitizer builds, whose runtime defines the allocator itself: `tsan` runs one test fewer than the other presets (REC-1A-06).

### 11.2 Commands

```bash
# macOS, portable targets
export VCPKG_ROOT="$HOME/vcpkg"
cmake --preset dev
cmake --build --preset dev
ctest --preset dev

# Lab: after pushing and checking out the exact SHA (section 7). One build job, vcpkg limited to one job.
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  "set -eu; cd ~/src/AgentForge && test \"\$(git rev-parse HEAD)\" = '${SHA}' && test -z \"\$(git status --short)\" \
   && export VCPKG_ROOT=\"\$HOME/vcpkg\" VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1 \
   && cmake --preset ci-linux && cmake --build --preset ci-linux --parallel 1 && ctest --preset ci-linux"
```

The remote command checks the SHA and the clean state before building, and its exit status propagates back through SSH. The lab environment variables:

| Variable | Why |
|---|---|
| `VCPKG_ROOT=$HOME/vcpkg` | Location of the pinned vcpkg checkout (section 4.4) |
| `VCPKG_FORCE_SYSTEM_BINARIES=1` | vcpkg on arm64 Linux must use the system CMake and Ninja instead of downloading its own |
| `VCPKG_MAX_CONCURRENCY=1` | Builds dependencies with one job, within the 2 GiB memory budget |
| `VCPKG_DISABLE_METRICS=1` | No telemetry from vcpkg |

To build with Clang 18 instead of GCC 13, run the configure step with `CC=clang-18 CXX=clang++-18` and remove `build/<preset>` first, because CMake keeps the compiler of an existing build directory. The Phase 0B lab runs used this sequence for `ci-linux` (GCC and Clang), `linux-integration` (GCC), and `asan` and `tsan` (Clang). Each run removed the build directory first and bounded every step with `timeout`. The [evidence record](../evidence/phase-0b/README.md) has the full command and the results.

### 11.3 Sanitizers and fuzzing

- ASan with UBSan in one preset and job, TSan in a separate one. In the lab and in CI the sanitizer test runs use `setarch "$(uname -m)" -R ctest --preset <asan|tsan>`. That turns address randomization off for `ctest` and the test processes it starts, because LLVM 18 sanitizer runtimes can fail under the high mmap randomization of recent Ubuntu kernels. No host setting changes (DEC-0B-11).
- On 2026-12-07 both sanitizer presets passed in the lab with Clang 18.1.3: 31 of 31 tests, with no sanitizer report.
- On the Mac they are BLOCKED. A hello-world built with `-fsanitize=address` hangs on macOS 26.5.1 with Apple Clang 17 and with Homebrew LLVM 18, and a ThreadSanitizer hello-world crashes (REC-0B-08).
- Sanitizer support differs between Apple Clang and the Linux toolchains. Record which sanitizers ran where; a sanitizer that did not run is NOT RUN, not PASS.
- libFuzzer is not available in every toolchain. On the Mac, Apple Clang 17 from the Command Line Tools ships no libFuzzer runtime; Homebrew LLVM 18 ships one (`libclang_rt.fuzzer_osx.a`), but its ASan hangs on macOS 26.5.1, so a fuzz build with ASan is not expected to run there either (not tried). The lab's LLVM 18 includes the libFuzzer runtime. Run fuzz targets where the toolchain supports them, for example LLVM Clang in the lab or Linux CI, with bounded time and under `setarch -R` like the sanitizer tests. Phase 1A added the `fuzz` preset and three harnesses; the lab commands are in `DEVELOPMENT.md` section 11.5. Each libFuzzer run gets a scratch output directory before the checked-in corpus and `-artifact_prefix` outside the checkout, so a run never writes into the repository.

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

### 11.6 Phase 1B live runs (authorized lab only)

Authorization: DEC-1B-04 (2026-12-07). Claude Code prepares and pushes the exact commit, builds it as the non-root user and hands over each privileged command; Daniel runs it in an interactive terminal and types the sudo password himself. Every command below refuses to run anywhere but `agentforge-lab`.

Build (non-root, by Claude Code over BatchMode SSH, after section 7's push and checkout):

```bash
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  'cd ~/src/AgentForge && bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir build/linux-integration/generated --force; echo "exit=$?"'
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab \
  'cd ~/src/AgentForge && export VCPKG_ROOT="$HOME/vcpkg" VCPKG_FORCE_SYSTEM_BINARIES=1 VCPKG_MAX_CONCURRENCY=1 VCPKG_DISABLE_METRICS=1 \
   && cmake --preset linux-integration -DAGENTFORGE_WERROR=ON && cmake --build --preset linux-integration --parallel 1 && ctest --preset linux-integration'
```

Privileged steps (Daniel, interactive):

```bash
# 1. Feature probe: wraps 'sudo bpftool feature probe kernel', prints only what 1B uses.
#    bpftool cannot probe helpers for program type tracing (libbpf returns EOPNOTSUPP), so the
#    script reports them not_probeable and checks them under raw_tracepoint as a labeled proxy;
#    the verifier accepting af_process.bpf.o at load is the authoritative check (REC-1B-07).
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash scripts/lab/probe-ebpf-features.sh --confirm-host agentforge-lab'

# 2. Lab runs: non-root setup, then sudo for the loader and for read-only bpftool listings only
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke'
#    --mode overflow | signal | sigkill | attach-optional | attach-required
```

`run-exec-exit-smoke.sh` starts the synthetic workload (`workload-exec-exit.sh`) in its own transient cgroup with `systemd-run --user --scope`, where it records its cgroup and waits at a FIFO gate. It records the BPF object state (`bpftool -j prog|map|link show`), prints the full loader command, runs it, and when the loader reports ready it opens the gate. It then runs the control workload (`control-workload.sh`) in its own session cgroup, outside the allowlist, and stops the loader with the mode's signal. Afterwards it lists the BPF state again and runs `forge_sensor_lab_check` against `expectations/exec-exit.json`. Outputs and a sanitized `run-summary.txt` go to `~/agentforge-lab-runs/<utc>-<mode>/`, outside the repository.

| Mode | Loader options | Pass criteria |
|---|---|---|
| `smoke` | defaults (256 KiB ring) | Loader exit 0; exactly 2N+7 events (N = `true_runs`): each `/bin/true` child's exec and exit with matching PID, start time, parent process key, command name and status 0; the exit-7 child; the nested shell (status 3) and its grandchild linked to it; the workload's own exit; no control workload event; zero loss; kernel and userspace counters reconcile; effective capabilities exactly `cap_perfmon`, `cap_bpf`; privacy marker (argv and environment) absent from every output; no `af_` program or map and the link count back to the baseline afterwards |
| `overflow` | `--ring-bytes 4096 --pause-consumer-ms 5000`, 60 children | Reservation failures counted (`rb_reserve_failed` > 0), per-CPU `kernel_seq` gaps equal to them, health degraded with `source_loss`, counters reconcile, clean detach |
| `signal` | stopped with SIGTERM | `stop_reason` SIGTERM, counters reconcile, clean detach |
| `sigkill` | killed with SIGKILL | Loader status 137, no summary (by design), workload complete, no marker in partial output, and the kernel released every `af_` program, map and link |
| `attach-optional` | `--probe-object af_attach_probe.bpf.o --probe-optional` | The probe's attach fails (real kernel error), it is reported as failed and the sensor is degraded with `hook_unavailable`; the event set is still complete |
| `attach-required` | same with `--probe-required` | Loader exit 4; `result` `start_failed`; no event; every hook detached; nothing left loaded |

Two-terminal owner demonstration (`--format pretty`): see [DEVELOPMENT.md](../../DEVELOPMENT.md) section 9.8. It is recorded separately from the automated runs.

**Results recorded (2026-12-08).** All six modes PASS at commit `8e0857a` on `6.8.0-155-generic` `aarch64` (loader exits 0, 0, 0, 137, 0 and 4 as expected; detach check clean after each), and the owner demonstration at `070ffd5` PASS. Counters, run directories and checksums: [Phase 1B evidence](../evidence/phase-1b/README.md) sections 6 and 7. The first line of every start's health stream is `starting` with `hook_unavailable` (hooks `not_attempted` before attachment); the UTC bound printed with each event follows the kernel's `adjtimex` maximum error and grows between time-daemon polls (evidence section 7).

Troubleshooting verifier errors: `forge_sensor_smoke` prints the bounded libbpf log (warnings and the verifier log, at most 16 KiB) when the start fails. A verifier rejection is a start failure (exit 4), never a partial start.

### 11.7 Phase 1C live runs (authorized lab only)

Authorization: the hooks, the metadata fields and the unchanged privileges of [ADR-0015](../adr/ADR-0015-file-and-network-metadata-hooks.md) need Daniel's explicit approval before the first load. As in 1B, Claude Code pushes the exact commit, builds it as the non-root user and hands over each privileged command; Daniel runs it in an interactive terminal and types the sudo password himself. The loader command is the 1B one (`sudo -- setpriv`, CAP_BPF and CAP_PERFMON only, the non-root user) with more options; the only other elevated commands are the read-only `bpftool -j prog|map|link show` listings.

Build: as in section 11.6 (`linux-integration`, one job). It also builds `af_file.bpf.o`, `af_net.bpf.o`, their skeletons and the unprivileged workload helper `af_lab_workload`.

Privileged steps (Daniel, interactive):

```bash
# File and network run (run it twice: the second run is the repeat)
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net'
# Loss accounting: 4 KiB ring buffer, consumer paused 5 s, burst of 400 opens
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net-overflow'
# Indicative cost of the file hooks
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net-timing'
# Phase 1B regression: the process object is recompiled with -mcpu=v3, so its smoke run is repeated
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke'
```

`run-file-net.sh` creates two synthetic directories under `/run/user/<uid>/af-lab-<random>/` (`root` for the workload, `control` for the negative test) and removes them when it ends. It writes the lab redaction policy for `root` with `af_lab_workload --print-policy` (`policy_version` `lab-file-net-1`): `<root>/secret` dropped, `<root>/private` prefix only, the rest of `<root>` verbatim, every other path redacted. The workload wrapper (`workload-file-net.sh`) starts in its own transient cgroup (`systemd-run --user --scope`), records its cgroup and waits at a FIFO gate. The script lists the BPF state, prints the full loader command and runs it with `--file-hooks required --network-hooks required --file-open-mode all --redaction-policy <file>`. When the loader reports ready the gate opens and `af_lab_workload` runs once: a fixed sequence of file system calls under `root` and loopback TCP connections to a listener it opens itself. It writes a manifest of what the sensor must report. The script then runs the same helper outside the allowlisted cgroup against `control` (the negative test), stops the loader with SIGINT, lists the BPF state again and runs `forge_sensor_lab_check`. Outputs and a sanitized `run-summary.txt` go to `~/agentforge-lab-runs/<utc>-<mode>/`.

The workload's steps: create and write a file, read it, open a missing file (`ENOENT`), create an existing file (`EEXIST`), open the root directory, open a file relative to that directory descriptor (redacted: a relative path matches no rule), `openat2`, a 300-byte name (`ENAMETOOLONG`, truncated), a file under `private` (prefix only), a file under `secret` (dropped), a bad path pointer (`EFAULT`, path unavailable), an open from a second thread, `renameat2` with `RENAME_NOREPLACE`, a rename of a missing file, `renameat`, unlink, unlink of a missing file, removal of a directory; then an IPv4 loopback connection with a request and a response, a refused IPv4 connection and an IPv6 loopback connection. Five random markers are planted: in an argument, in an environment variable, in file names that the policy redacts or drops, in file content and in the TCP payload.

| Mode | Loader options | Pass criteria |
|---|---|---|
| `file-net` | both groups `required`, `--file-open-mode all`, the lab policy, `--raw-capture-out` (at most 64 records) | Loader exit 0; five hooks attached; effective capabilities exactly `cap_perfmon`, `cap_bpf`; every manifest step reported in order with the right operation, `dirfd`, path after redaction, flags, mode, result and thread; nothing else in clear and nothing under `secret`; `dropped_by_policy` equal to the manifest; every file and network event carries the workload's process key, UID and cgroup, and the workload's exec and exit are present; each connection's events share a socket cookie (connect, established, close; for the refused one connect and close only); no event of the control workload while the kernel's filtered counters rise; zero loss; all six reconciliation identities hold; coverage in the summary equals the capability report and the expectations (`not_applicable` for the legacy calls on aarch64); no marker in any sensor output; the raw capture is bounded, in scope, free of markers and holds file and network records; no `af_` program or map and the link count back to the baseline afterwards |
| `file-net-overflow` | `--ring-bytes 4096 --pause-consumer-ms 5000`, burst of 400 opens | Reservation failures counted (`rb_reserve_failed` > 0 in a group), sequence gaps no more than the records lost, `dropped_at_source` equal to them, health degraded with `source_loss`, identities hold, clean detach |
| `file-net-timing` | both groups `required`, `--file-open-mode all` | Loader exit 0, stopped by SIGINT, identities hold, clean detach, and three timings recorded: 20000 open and close calls of one synthetic file without the sensor, with the sensor attached but outside the allowlisted cgroup, and inside it. The times are indicative (2 vCPU guest) and have no threshold |

If the IPv6 loopback step cannot run on the guest, the workload records it as unavailable and the checker prints a `NOT RUN` note for it; the run still needs every other check.

Three-terminal owner demonstration (`--format pretty`, a loopback HTTP server outside the observed cgroup, an out-of-scope negative test): see [DEVELOPMENT.md](../../DEVELOPMENT.md) section 9.9. It is recorded separately from the automated runs.

A missing file or network event is not proof that nothing happened: the coverage report in every capability report lists what these hooks do not observe.

Results of the runs at `d85dfbe` on 2026-12-08 (all PASS), the owner demonstration and the ring-buffer loss they measured (DC-SEN-023): [Phase 1C evidence](../evidence/phase-1c/README.md). Bursts of file calls overrun the default ring buffer on this guest; a run that loses records still passes when every loss is counted and reconciled, which shows loss accounting, not lossless collection.

### 11.8 Phase 1D delivery-capacity sweep (authorized lab only, DC-SEN-023)

Authorization: each sweep is a series of privileged loader runs with the Phase 1C privileges (CAP_BPF and CAP_PERFMON only); Daniel approves the sweep and types the sudo password himself. Measurement only (DEC-1C-31): no default changes. Ring sizes are limited to 256 KiB (the default), 1 MiB and 4 MiB (DEC-1D-08).

```bash
# Full sweep: json at the three ring sizes, pretty at the default ring; 30 s per paced step
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-capacity.sh --confirm-host agentforge-lab'
# One step by hand
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net-capacity --rate 5000 --seconds 30 --ring-bytes 262144 --format json'
```

Each step is one `run-file-net.sh --mode file-net-capacity` run: the workload wrapper starts in its own transient cgroup, the loader attaches with both hook groups required, and `af_lab_workload --rate-opens <r> --seconds <s>` paces open and close pairs of one synthetic file (catch-up schedule; it reports the rate actually achieved and whether it met the request), or `--time-opens <n>` runs one unpaced burst. The harness samples the loader's CPU per thread from `/proc/<pid>/task/*/stat` (no privilege: the loader runs as the lab user) when the gate opens and two seconds after the workload ends, stops the loader and checks detach. `capacity-step.json` (schema 1.2) records the requested rate and the generator's own counts, copied as reported by `capacity-workload.jq` (offered opens, target opens, elapsed nanoseconds, the generator's truncated integer rate and its `met_requested_rate` flag, the largest backlog of the catch-up schedule) with the exact achieved rate (opens / elapsed), and the counters of every stage: records numbered by the kernel, file records stored, emitted by the kernel (`file_records_emitted_by_kernel`; the older field `file_records_delivered` holds the same kernel emission count, not sink acceptance) and lost to ring reservation, sequence gaps, queue drops, sink rejections and records accepted by the sink, plus a copy of the loader's stage counters (`sensor_counters`), reconciliation, CPU seconds per thread, the loader's peak and current RSS and the guest's `MemAvailable` (from `/proc`, no privilege) at gate open and after the workload, and the detach counts before and after the run. With `--format pretty` the event lines go to `events.pretty.txt` in the run directory (formatting cost, not terminal cost).

`capacity-classify.jq` classifies each step. It is **invalid** when a counter is missing or is not a decimal string, the loader's reconciliation failed, or a stage identity does not hold (kernel numbered = received + dropped at source; dropped at source = reservation failures of all hook groups + undelivered at stop; gaps ≤ dropped at source; received = parser accepted + rejected; sequenced = sink accepted + queue dropped + sink rejected). It is **loss-free** only when every record the kernel numbered was accepted by the sink and every loss counter at every stage is zero: reservation failures of the file, network and process groups, store and tracking failures, recursion misses, source drops, sequence gaps, undelivered records, malformed, parser, normalizer, policy, queue and sink. Otherwise it is **lossy**, with the stages named. Reservation failures are checked directly because sequence gaps are counted per CPU and miss trailing loss (a record lost after the last delivered record of its CPU). The counters are compared as numbers only after validation: at `422ac47` the sweep compared the decimal strings with the number 0, marked every step lossy and searched downward (section 11.8.1).

**Delivery steps (configuration I2, `--delivery`, step schema 1.5).** The step record adds a `delivery` member (drained, spool and transport loss, the sender's counts, the receiver's stored events and lifecycle records, the delivered stream's identity and the spool's commit-state counters) and `health_figures.at_stop`, the collector's own counts from its last health record (`capacity-health.jq`, figures schema 1.1). In delivery mode the collector sequences its own lifecycle records (start, configuration, heartbeats, stop) with the data events, so `sink_accepted` counts both. The classifier therefore counts the two kinds apart: data handed to the sequencer = parser accepted − filtered − dropped by policy − normalizer failures; data accepted by the sink = sink accepted − lifecycle records sequenced, which must equal the records the kernel numbered; the receiver's events must equal that data count; and the receiver's lifecycle records must equal the lifecycle records the collector generated. A delivery step is **invalid** when it is of schema 1.4 or older, when `at_stop` is missing, malformed, not in state `stopped`, of another boot or stream epoch than the delivered stream, or disagrees with the summary's `sequenced`, and when normalized ≠ data handed to the sequencer or normalized + lifecycle generated ≠ sequenced + exhausted drops. Spool, transport and sender losses, a spool not drained, exhausted sequence numbers and any receiver shortfall make it **lossy**. An I1 step (no `delivery` member) must have no lifecycle records in its sequence; any it has makes it invalid. In a capacity step the delivery check (`delivery-check.jq`, expectation `measured`, chosen by `delivery_expectation`) prints a counted and marked loss as a `MEASURED` line instead of failing: a spool loss, loss marked in the stream and stop-record losses. It still fails the step for a spool not drained, records pending in the sender, any transport loss, a stream the receiver does not hold contiguous, sequences that do not add up (a gap no marker covers), and a stop record whose spool loss differs from the collector's. Regression tests: `capacity-lib.test.sh` sections 10 and 11, `capacity-health.test.sh` section 8 and `delivery-health.test.sh` section E (pilot pre-registration revisions 3 and 4, 2026-12-25).

**Step schema 1.6 (capacity pilot).** `capacity-measures.py` adds the window of the step on both clocks, an out-of-scope control that opens a file ten times a second during the load, the CPU time of each loader thread and of the receiver in nanoseconds, the losses by stage and category, and in delivery mode the send-to-ACK and spool-append-to-durable-ACK latencies. A measure that is incomplete makes a repetition of the pilot invalid; it does not change the class.

**Step schema 1.7 (baseline).** With `--compress-events`, `run-file-net.sh` keeps the event file compressed and guards the free space. An I2 export is compressed while the export program writes it, through a named pipe, so the full text never lies on the disk; an I1 file is compressed after the run and the original stays. `event-file.py` does both, reads the compressed copy back and records the digest, size and number of lines of the compressed copy and of the text in it (`event-file.json`). The checks for forbidden markers and event kinds read the compressed copy line by line. Before the start the step needs room for the largest possible size of its event file plus `--min-free-bytes` (default 2 GiB); without it the step refuses and nothing runs. During load, drain, export and compression the free space is read once a second (`space.ndjson`); below the reserve the step stops in order, keeps everything and exits with 3. The step record adds `event_file` and `space`. Without these options the step works as in the pilot and keeps schema 1.6.

**The receiver's limit, and I1 without an event file.** `--max-collector-bytes` gives the test receiver another limit for its log (the baseline uses 8 GiB); the limit and the number of batches refused at it are in the step record, and a baseline run with a refusal is not valid. `--no-event-file` (configuration `I1-null`) writes the events to `/dev/null`. Such a step proves less: no file shows that each number arrived once and in order, so the record compares the counters only (`counter_check`), and its result is never pooled with I1. The waiting time of each thread for a processor is recorded beside its processor time. [baseline-reasons.jq](../../native/forge-sensor/tests/lab/baseline-reasons.jq) names why a run of a baseline is not valid. State: tested with stand-ins; not yet run in the lab.

**Cause test.** With `--calculation <rounds>` a step times the same small calculation once a second during the load; with `--idle-loop` as well, a loop in Linux's idle scheduling class keeps each processor awake (`cause-test.py`). It gives way only when its control group does, so `run-baseline.py` starts these steps in a scope of the user's service manager (`systemd-run --user --scope`, no privilege), and the loop gets a scope beside it with `CPUWeight=idle` (systemd 252 or later). Each step with `--calculation` records the groups and is invalid when they are not as expected. `cause-test.py check` measures before a cause test whether the loop takes something; if so, the test is not made (series status `stopped_loop`). Every other series starts only when no such scope is left (`stopped_place`). Both run without privilege outside the workload's cgroup and end with the step. The step record adds `cause_test` and, for each thread, how often it went to sleep. State: tested with stand-ins; the loop itself is tested on Linux only and has not yet run in the lab.

**Removing an event file from the lab.** `event-file.py verify` runs on the Mac and compares the copy with the lab's record: the digest of the compressed file and the digest, size and number of lines of its unpacked content. `event-file.py remove` runs in the lab and removes only the event file of one finished run of a baseline, of the trials or of the cause test, only when the Mac's answer for that run agrees in all five values and the Mac still has 10 GiB free, and records what it removed (`events-removed.json`). Summary, counters, logs and digests stay. If the copy is missing or differs, nothing is removed and the series stops. State: tested with stand-ins; not yet run in the lab.

**A baseline evening.** `baseline-start.py check|space|trial|short|cause-test|baseline` runs on the Mac and uses the start conditions, the quiet time, the samples and the password path of `pilot-start.py`. In the lab `run-baseline.py` runs the series: `baseline-rules.py` names each next run, and after every run the Mac judges the clocks and both hosts, copies the run, forces the copy to its disk and checks it. A series with the purpose `baseline`, `trial` or `cause-test` then removes the run's event file from the lab; `space` and `short` keep theirs. A series does not start without room for its whole first block, and it ends in order when space, time, a copy or an answer is missing. `baseline-final.py` judges every run a second time from the copied records and writes the result. The rules are in the [baseline pre-registration](../evidence/phase-1d-p/baseline-preregistration.md). `baseline-start.py finish <results>` repeats the steps after a series that was cut off. State: tested with stand-ins; not yet run in the lab.

**The load of 8 December again (1D-P.1).** `h0-repeat-start.py build|check|run` on the Mac and `h0-repeat.py` in the lab run the code of 8 December (`60fb75a`) and the Phase 1D merge (`ca951cc`) in pairs under the load of the run `20261208T163903Z-file-net-capacity`: 18 runs of 20,000 opens per second for 30 s, each with its own commit's `run-file-net.sh`. `h0-repeat-build.py` makes the four builds one after the other, compares the machine code with the programs of 8 December, and cleans each build after the Mac has copied and checked its programs, digests and records. After each run the lines of the event file must be the records that the sink accepted; only then is it copied, checked and removed. `h0-repeat-final.py` writes the result. Nothing is built, run or removed while `OWNER_DECISION` in `h0-repeat.py` is `None`. The rules are in the [pre-registration](../evidence/phase-1d-p/h0-repeat-preregistration.md). State: tested with stand-ins; not yet run in the lab.

**A pilot day.** `pilot-start.py check|rehearsal|pilot` runs on the Mac from a clean checkout of the pilot's commit. It checks every start condition and names those that do not hold, waits for ten quiet minutes, says when to type the lab password (which goes from the terminal to `ssh`; the script does not see it), starts `run-pilot.sh`, samples the Mac, answers the driver's clock requests, copies the records, checks their digests and writes the final record with `pilot-final.py`. `pilot-start.py finish <results>` repeats the steps after a series that was cut off. The rules are in the [pilot pre-registration](../evidence/phase-1d-p/pilot-preregistration.md). State: tested with stand-ins; not yet run in the lab.

Loss-free means 100 % capture of the step: there is no loss threshold. Separately, `capacity-pacing.jq` decides whether the load generator offered the requested load. A paced step is **met** when the generator issued at least target × (1 − tolerance) opens and its exact achieved rate is at least the requested rate × (1 − tolerance), with the tolerance `--pacing-tolerance-ppm` (default 1 000 ppm, 0.1 %, which covers the few opens the 30 s deadline cuts); a paced step without those counts is invalid. Pacing is not a capture criterion: it only prevents a loss-free step from being counted as evidence for a rate the generator did not reach. The generator's own `met_requested_rate` flag is kept for reference but not used: it is false whenever the deadline cut a single open (section 11.8.2).

`run-capacity.sh` (search in `capacity-lib.sh`) raises the requested rate (default 1 000, 5 000, 20 000, 100 000 per second) while each step is loss-free and met its rate; the first lossy or unmet step stops the rise, and three bisection steps then narrow the bound between the highest good rate (0 if none) and that step. An invalid or failed step aborts the search for that ring and format and fails the sweep (exit 1). After each search it runs one burst of 20 000 opens. `sweep.json` (schema 1.2, with `pacing_tolerance_ppm`) lists one search per ring and format (highest loss-free requested and achieved rate, lowest lossy or unmet rate and why, the rates in the order they ran) and every step with its classification and pacing decision. A step passes its checks when the loader stops cleanly, every reconciliation identity holds, the workload reported its count and no marker leaked; loss is the result being measured, not a failure. Regression tests: `bash native/forge-sensor/tests/lab/capacity-lib.test.sh` (portable, bash 3.2 or later and jq; run in CI).

Limits of the method: the workload, the sensor and the consumer share the guest's two vCPUs; the Mac's own load and power state (concurrent builds, battery with macOS Low Power Mode) change the guest's effective CPU and are not controlled or recorded by the script; the guest's wall clock lags real time after the Mac sleeps with the VM running, until NTP steps it; single runs without CPU isolation are indicative until the DC-SEN-020 benchmark method is in place; only file open records (360 bytes each) are offered.

#### 11.8.1 Defective search of the `422ac47` baseline sweep

The first sweep (2026-12-08, `20261208T155344Z-capacity-sweep`, 20 steps, run by Daniel) used the defective comparison: every step was marked lossy, so for each ring and format the search ran 1 000 per second, bisected down to 500, 250 and 125, and ran the burst; 5 000, 20 000 and 100 000 per second were never offered. The sweep is preserved unchanged as evidence of the defect and is not a capacity investigation. Its individual measurements (counters, achieved rates, CPU, detach, reconciliation) remain usable after per-step validation, recorded in `docs/evidence/phase-1d/`.

#### 11.8.2 Pacing defect of the corrected `60fb75a` sweep

The corrected sweep (2026-12-08, `20261208T162914Z-capacity-sweep`, 27 steps, run by Daniel) classified loss correctly, but its pacing check was inert. `run-file-net.sh` wrote the generator's flag as `($w.met_requested_rate // null)`, and jq's `//` replaces `false` as well as `null`, so `false` became `null`; `run-capacity.sh` then read it with `// true`, so every paced step counted as met. The search therefore gated on loss alone. The generator's flag was itself too strict: it was false on 16 of the 23 paced steps only because the 30 s deadline cut the last few opens (at most 57 of 375 000, 152 ppm). Post hoc, every one of the 23 paced steps meets the 0.1 % pacing tolerance, so the search decisions of that sweep are unchanged. The fix (`capacity-workload.jq`, `capacity-pacing.jq`, `capacity_pacing` and `capacity_pacing_met` in `capacity-lib.sh`) uses no `//` on the flag, decides pacing from the exact counts, and is covered by regression tests that fail against both forms of the defect. Evidence and analysis: `docs/evidence/phase-1d/README.md` section 2.

### 11.9 Phase 1D delivery runs (authorized lab only)

**Status:** the six runs below were made at `a5898c1` on 2026-12-17 and 2026-12-18 ([evidence README](../evidence/phase-1d/README.md)). The harness has been corrected since (DEC-1D-59, DC-SEN-043); the corrected harness is checked against copies of the preserved runs, and a targeted `restart --delivery` run of the final engineering candidate is still to be made. That candidate is `fc23fa2`: its non-root lab build and checks passed on 2026-12-18 (869 of 869, with the ASan and UBSan, TSan and fuzz replay builds), and the targeted run is required before the merge (DEC-1D-62). Its commit-pinned command and pass criteria are in [evidence section 18.8](../evidence/phase-1d/README.md#188-the-targeted-restart---delivery-run). Daniel ran it on 2026-12-19: PASS, accepted within its scope (DEC-1D-72, [evidence section 19](../evidence/phase-1d/README.md#19-targeted-live-run-at-fc23fa2-restart---delivery-2026-12-19)). The delivery steps are tested with the mock collector in the loader's place (`ctest --preset dev -R forge_sensor_lab_delivery_lib_test`, scenarios A to H, [DEVELOPMENT.md](../../DEVELOPMENT.md) section 11.6).

**Preserved evidence and build comparisons (2026-12-19).**
- The raw records of these runs are private (DEC-1D-79). The tests that read them take their directory from `AGENTFORGE_PRIVATE_EVIDENCE`. Before a push, run CTest twice:
  - without the variable: exactly the two private-evidence tests are Skipped, and `python3 -I scripts/testing/check-ctest-skips.py <junit.xml>` passes;
  - with it and `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1`: nothing is skipped, and the check passes with `--private-evidence`.
- **A build comparison needs fresh build directories at the same path under one recorded toolchain.** Build the reference and the candidate one after the other in `build/linux-integration`, moving each aside. A rebuild in place is no comparison after a package upgrade: dpkg keeps file times, so Ninja may reuse objects of the old compiler.
- Unattended upgrades are enabled in the lab. On 2026-12-19 they replaced GCC, binutils and libbpf ([evidence section 20.3](../evidence/phase-1d/README.md)). Check `/var/log/dpkg.log` since the reference build before comparing digests.

Authorization: each run is a privileged loader run with the Phase 1C privileges (CAP_BPF and CAP_PERFMON only, as the non-root user under `sudo -- setpriv`), plus the read-only `bpftool` listings before and after. Daniel approves each run and types the sudo password himself. Nothing else is elevated: the development PKI, the test receiver (on 127.0.0.1), the export of its log and the checks run as the lab user. The loader's ring buffer and queue stay the tool's defaults, and every delivery setting keeps its default except the spool size of the spool-full run.

Build: as in section 11.6 (`linux-integration`, one job, non-root). It also builds `forge-sensor-test-receiver`, `forge-sensor-receiver-export` and `forge-dev-pki`.

Privileged steps (Daniel, interactive):

```bash
# End to end with live hooks: the workload's events through the spool and the sender to the receiver
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke --delivery'
# The same, stopped by SIGTERM
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode signal --delivery'
# Collector restart: SIGKILL after the workload, then a second loader run on the same spool
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode restart --delivery'
# Receiver outage: the receiver exits after storing the first batch, before its ACK, and comes back
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke --delivery --receiver-outage'
# Spool full: a 32 KiB spool, and the receiver down until the spool drops records
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-exec-exit-smoke.sh --confirm-host agentforge-lab --mode smoke --delivery --spool-full'
# File and network metadata through the delivery path
ssh -t agentforge-lab 'cd ~/src/AgentForge && bash native/forge-sensor/tests/lab/run-file-net.sh --confirm-host agentforge-lab --mode file-net --delivery'
```

With `--delivery` the script makes a private run directory with a development PKI for the run (`forge-dev-pki`), starts the test receiver on a free port of 127.0.0.1 and writes the collector's configuration 1.3 (the loader's `--delivery-config`, with `--collector-id lab-forge-sensor`). The loader then writes no event file: its events and lifecycle records go through the encrypted spool and the sender over TLS 1.3 with mutual authentication. After the run the script stops the receiver, exports its log with `forge-sensor-receiver-export` (read-only), always removes the PKI and removes the spool and the log only when the export succeeded. The checker judges what the receiver stored (`--lifecycle`, `--workload-id`, `--export-report`), and `delivery-check.jq` reconciles the loader's account (its summary's `delivery` member) with the receiver's. A failed export keeps the stores for diagnosis and fails the run.

Since the pre-merge harness correction (DEC-1D-59; [pre-merge validation plan](../planning/phase-1d-premerge-validation.md) sections 2 and 3), `delivery-check.txt` also holds the session-end checks of `delivery-sessions.jq` for the run's profile: how each receiver session ended, the ERROR codes received and sent, connection failures, the reconciliation of the receivers' and the sender's sessions, the orderly stop, the injected failures and the scenario's criteria. The receiver's summary of version 2 lists each session's end (I-1), so the checks also attribute each session to the collector run it served; a reset (`connection_failed`) is accepted only for the killed run's session in the restart run, with the kill established (DEC-1D-57). The 64-bit values of the loader's summary 1.2 `delivery` member are decimal strings (DC-SEN-038); the checks still read summary 1.1, which wrote numbers, for the preserved runs. `run-summary.txt` records receiver r1's exit status (`first_receiver_exit=`) in the outage and spool-full runs. `tests/lab/revalidate-preserved-run.sh` applies these checks, read-only, to a preserved run directory; `revalidate-preserved-runs.test.sh` does so for copies of the six preserved runs and for mutated copies that must fail.

| Run | What differs | Pass criteria |
|---|---|---|
| `smoke --delivery` | The receiver runs for the whole run | The Phase 1B smoke criteria on what the receiver stored; data events and lifecycle records numbered 1..n together; every event attributed to `lab-exec-exit-smoke` from the configured cgroup with high confidence as a synthetic test workload; `sensor_start` (both process hooks attached) and `config_loaded` first, `sensor_stop` last, at least one heartbeat, uptimes increasing; zero loss at every stage and no loss marker, in the stream and in the export report. Reconciliation: the loader drained its spool (nothing pending, quarantined, unsendable or unsettled), reports no spool or transport loss; the receiver holds the stream contiguous to the loader's last sequence, with no duplicated or rejected batch, in order, every sequence accounted for once. The receiver stopped cleanly and refused nothing; the PKI, the spool and the log were removed after the export; no marker in any output; clean detach |
| `signal --delivery` | SIGTERM instead of SIGINT | The same, stopped by SIGTERM. Since DC-SEN-043 the lab check's signal mode judges the complete expected event set as the smoke mode does (manifest, each true child, the exit-code and nested children, UID and cgroup, nothing incidental, no control-workload event); at `a5898c1` it judged only the stop, loss and health, and the independent `workload-detail-check.jq` covered the rest |
| `restart --delivery` | SIGKILL after the workload (the killed run writes no summary); a second loader run on the same spool with `--cgroup-id`, stopped by SIGINT after 3 s | The killed run's stream contiguous from 1 without `sensor_stop` and holding workload events (`delivery-check-crashed.jq`); since DC-SEN-043 also the lab check's killed mode on what the receiver stored of the killed run's stream (`--mode killed --killed-epoch`): the capability report (both process hooks attached, capabilities as expected, one allowlisted cgroup), `sensor_start` and `config_loaded` first and no `sensor_stop`, data events and lifecycle records numbered 1..n together, each true child, the exit-code and nested children, UID and cgroup, attribution, nothing incidental, no control-workload event, no loss marker, and no loss up to the last health report, whose emitted count the stored events must cover. What only the killed run's summary or `sensor_stop` could show is reported as not judged: the final reconciliation, records lost at the kill after the last health report (DC-SEN-035), what was undelivered at the stop, the loader's descriptors at the stop and the stop reason (the harness checks exit status 137 and the BPF detach). The restarted run (the next stream epoch) whole and drained, exit 0; the reconciliation of the restarted run; clean detach after both runs; no marker in any output |
| `smoke --delivery --receiver-outage` | The receiver's test hook ends it (exit 86) after the first batch is durable and before its ACK; the watcher starts it again on the same port and log after the workload. Drain timeout 120 s, because the default backoff reaches 30 s | The smoke criteria; the receiver crashed at its crash point; the batch stored before the crash was settled by HELLO_ACK coverage or answered `duplicate`, never stored twice |
| `smoke --delivery --spool-full` | Spool budget 32 KiB, segments 8 KiB, records and batches 4 KiB (the workload's burst fits even if none of it is trimmed in time). After the workload the watcher stops the receiver, waits up to 180 s for health to report the spool's loss with `spool_full`, starts the receiver again on the same port and log, waits up to 120 s for new acknowledgments and no `spool_full`, lets 3 s of heartbeats pass and sends SIGINT. Default duration 300 s | Every workload event delivered (the smoke criteria on the workload's events). The checker and the reconciliation run with the spool-loss expectation (`--expect-loss spool`, `delivery_check ... spool`): every loss marker in the export report and every `loss_marker` record is the spool's, at least one of each; the markers cover exactly the loader's spool loss; data events, lifecycle records and loss-marked sequences together number 1..n; heartbeats and `sensor_stop` report zero loss at every other stage, and `sensor_stop` reports the loader's spool loss. The first receiver stopped cleanly; health reported `spool_full` and the loss while the receiver was down and no `spool_full` at the end |
| `run-file-net.sh --mode file-net --delivery` | The Phase 1C file and network run, delivered | The Phase 1C `file-net` criteria on what the receiver stored, every event attributed to `lab-file-net`, and the lifecycle, export report and reconciliation checks of the smoke delivery run |

Outputs go to `~/agentforge-lab-runs/<utc>-<mode>-delivery/` (`-outage`, `-spoolfull` for those runs): besides the usual files, `lifecycle.ndjson` and `events.ndjson` (exported from the receiver's log), `export-report.json`, `delivery-check.txt` and, in `delivery/`, the receiver instances' summaries and outputs and the exported report (the PKI, the spool and the receiver's log are removed from it); `run-summary.txt` adds the delivery result and a projection of the export report.

Not covered by these runs: x86-64; hooks other than the process, file and network hooks; a receiver on another host or an ingestion service (the test receiver is a loopback development tool); load and long runs (the post-integration capacity test, whose method awaits Daniel's approval, evidence section 2.8); the size of the crash loss window (DC-SEN-035); a restored state directory (DC-SEN-034, mitigated by the per-run stream nonce and tested portably; the lab VM's snapshot is still never restored without Daniel's approval); a stop drain that misses its deadline (DC-SEN-036, tested portably). The spool-full run's budget, 32 KiB, is exactly the minimum of configuration 1.3 with 8 KiB segments: one segment plus two marker slots and the 16 KiB terminal reserve, so its `sensor_stop` is stored from the reserve.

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

- Sanitized reports for a phase go under `docs/evidence/<phase-id>/` (for example `docs/evidence/phase-1b/`), created by the phase that produces them, following the pattern of [docs/evidence/phase-0a/](../evidence/phase-0a/README.md). Phase 0B results are in [docs/evidence/phase-0b/](../evidence/phase-0b/README.md).
- Full build and test logs of lab runs stay in the guest's home directory (for Phase 0B, `~/lab-final-*.log`) and are not committed. The evidence record quotes the relevant sanitized lines.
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

Measured on 2026-12-07 (Phase 0B, one build job, `VCPKG_MAX_CONCURRENCY=1`, warm vcpkg binary cache): about 1.5 GiB of guest memory available during every build, builds of 21 to 32 seconds per preset, 24 GB of disk free afterwards, build trees 180 MB. The first `ci-linux` run with a cold vcpkg cache took 107 seconds to configure, because vcpkg built GoogleTest and nlohmann-json, and 46 seconds to build.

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
     pkg-config cmake ninja-build git curl zip unzip tar \
     linux-tools-common "linux-tools-$(uname -r)"
   ```

   `curl`, `zip`, `unzip` and `tar` are needed by the vcpkg bootstrap and port downloads.

6. Take a powered-off baseline snapshot only with owner approval and enough disk space.
7. Create the bare repository and checkout of section 7, and set up vcpkg at the `vcpkg.json` baseline as in section 4.4. The guest gets no Git credential: source arrives only by push from the Mac (DEC-0B-04). No production secrets.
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
| Clang configure fails in the Threads check with `CMAKE_CXX_COMPILER_CLANG_SCAN_DEPS-NOTFOUND` | CMake 3.28 scans C++20 sources for module imports, and the lab has no `clang-scan-deps` | Fixed in the repository: `CMAKE_CXX_SCAN_FOR_MODULES OFF` in the root `CMakeLists.txt` (DEC-0B-07). If it reappears, check that the setting still precedes every `find_package()`. Do not install packages to work around it. |
| vcpkg bootstrap or a port download fails | `zip`, `unzip`, `curl` or `tar` missing, no network, or `VCPKG_FORCE_SYSTEM_BINARIES` unset on arm64 | Report the missing tool; installing it needs owner approval (the owner installed `zip` and `unzip` on 2026-12-07). Set the variables in section 11.2. |
| vcpkg reports a baseline different from `vcpkg.json` | `~/vcpkg` is at another commit | Fetch the baseline commit as in section 4.4 and check it out detached; never update vcpkg to a floating branch. |
| Sanitizer tests crash or hang at startup | Address randomization incompatible with the sanitizer runtime | Run the tests under `setarch "$(uname -m)" -R` (section 11.3). Do not change `vm.mmap_rnd_bits` or other host settings. |
| `ctest` fails before any test runs, with a discovery error or timeout | The test binary failed or hung while listing its tests (`PRE_TEST` discovery) | Run the binary directly with `--gtest_list_tests` and read its error; on the Mac with sanitizers this is the known REC-0B-08 fault. |
| The lab checkout is not at the expected SHA, or has local changes | Push or checkout step skipped, or a remote edit | Repeat section 7. Never build a dirty checkout; bring a needed remote edit back to the Mac as a commit. |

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
| Load and long-running tests | Not verified | Phase 1 gate, Phase 13 |
| Benchmarks | Portable microbenchmarks only (Phase 1A, `bench` preset, [evidence](../evidence/phase-1a/README.md) section 6); no kernel-path benchmark yet | Phase 1B to 1D |
| Nested virtualization, `/dev/kvm`, Firecracker | Treated as unavailable | Deferred to an approved compatible environment |
| gVisor on ARM64 and its sensor visibility | Not verified | Phase 4C or later |
| Independent detach and leak verification of the reference experiment | Outstanding | Phase 1B repository smoke test |
| Snapshot restore | Not exercised | Only with owner approval |
| Lab checkout path and source transfer | Decided: `~/src/AgentForge`, filled from the bare repository `~/src/AgentForge.git` that the Mac pushes to; no Git credential on the guest (DEC-0B-04) | Done in Phase 0B |
| `vmlinux.h` generation in the lab | Not run; needs owner authorization | Phase 1B |
| `clang-format`, `clang-tidy` and `shellcheck` in the lab | Not installed by decision (DEC-0B-06) | Only if a later phase needs them in the lab |
| Repository native build on x86-64 Linux | CI jobs defined; NOT RUN because hosted CI cannot start (REC-0A-11) | Owner fixes the organization's Actions settings |
| eBPF program license declaration | To be decided (owner and legal) | Before Phase 1B |

## 20. Related documents

- [DEVELOPMENT.md](../../DEVELOPMENT.md): developer setup and the same SSH workflow
- [environment-matrix.md](environment-matrix.md): environments against capabilities
- [ADR-0008 native Linux target and validation lab](../adr/ADR-0008-native-linux-target-and-validation-lab.md)
- [prompts/00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) and [prompts/01-forgesensor.md](../../prompts/01-forgesensor.md): the phases that implement this plan
- [docs/planning/current.md](../planning/current.md): current blockers
- [docs/evidence/phase-0b/README.md](../evidence/phase-0b/README.md): Phase 0B validation results
- [SECURITY.md](../../SECURITY.md): secret handling
