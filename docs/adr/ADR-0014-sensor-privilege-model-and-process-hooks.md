# ADR-0014: ForgeSensor privilege model and process hooks

| Field | Value |
|---|---|
| Status | Accepted (owner, 2026-12-08, DEC-1C-02) |
| Date | 2026-12-07 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 1B Claude Code session |
| Finalize in | Phase 1B owner gate review |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) (sequence semantics addendum); [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md) (kernel support); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md) section 3 (eBPF license); [prompt 01b](../../prompts/01b-linux-ebpf-process-events.md); [decisions.md](../planning/decisions.md) DEC-1B-01 to DEC-1B-12; [threat model](../security/threat-model.md) |

## Context

Phase 1B loads the first AgentForge eBPF programs: one for process execution, one for process exit, both filtered in the kernel to an allowlist of cgroups. The constitution requires the minimum privileges (CAP_BPF and CAP_PERFMON where possible, CAP_SYS_ADMIN only with a justification), elevation of only the narrow loader command, failure closed when a hook cannot attach, and no silent fallback to synthetic events.

Two hook families can observe exec and exit:

- Classic tracepoints (`SEC("tp/sched/sched_process_exec")`). libbpf attaches them through the perf event interface and needs the tracepoint's ID from tracefs (`/sys/kernel/tracing/events/sched/.../id`). On the lab kernel (Ubuntu 24.04, 6.8.0-155-generic, aarch64) `/sys/kernel/tracing` is mode `drwx------` owned by root (observed non-root on 2026-12-07). A loader with only CAP_BPF and CAP_PERFMON cannot read it; reading it needs root or CAP_DAC_READ_SEARCH, or a mount option change on the host.
- BTF-typed raw tracepoints (`SEC("tp_btf/sched_process_exec")`, program type `BPF_PROG_TYPE_TRACING`). libbpf resolves the target from the kernel's BTF (`/sys/kernel/btf/vmlinux`, mode 0444) and attaches with `bpf(BPF_RAW_TRACEPOINT_OPEN)` / `BPF_LINK_CREATE`. No tracefs access is needed. The program receives typed arguments (`struct task_struct *`, `struct linux_binprm *`) and reads fields with CO-RE relocations.

## Decision

1. **Hooks.** ForgeSensor uses `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` (Linux 5.5 or later with BTF). Both are **required**: if either fails to load or attach, the start fails closed, everything attached so far is detached and freed, and no event is produced. No kprobe, fentry, fexit, uprobe or LSM program is used in 1B (not attempted, not needed).
2. **Capabilities.** The loader needs exactly CAP_BPF and CAP_PERFMON in its effective set. The lab command is
   `sudo -- setpriv --reuid=<uid> --regid=<gid> --init-groups --inh-caps=-all,+bpf,+perfmon --ambient-caps=-all,+bpf,+perfmon --bounding-set=-all,+bpf,+perfmon -- forge_sensor_smoke ...`.
   The process runs as the non-root lab user with a bounding set of only those two capabilities. `sudo` elevates only this command and the read-only `bpftool prog|map|link show` detach checks; the build, the shell, the tests and Claude Code are never elevated.
3. **Refusals.** `forge_sensor_smoke` refuses to run as UID 0 or with CAP_SYS_ADMIN in its effective set (`--allow-sys-admin` exists only to diagnose a kernel that requires it and is not used in the lab runs), on a host other than `--confirm-host`, or while another instance holds its lock file. It logs its effective capability set and records it in the capability report and the run summary; the lab checker fails a run whose effective set is not exactly `cap_perfmon`, `cap_bpf`.
4. **No persistence.** Nothing is pinned in bpffs. Programs, links and maps live only as long as the loader's file descriptors: a normal stop detaches and frees them; if the loader is killed, the kernel frees them when the process's descriptors close. Detach is verified after every lab run with `bpftool prog show`, `map show` (no `af_` objects) and `link show` (link count back to the baseline).
5. **Kernel-side scope and minimization.** The cgroup allowlist is filled before the programs attach, so no out-of-scope event can be emitted during start. Out-of-scope invocations are counted (`filtered`), never sent. The kernel programs read PID, TGID, UID, GID, cgroup ID, the task's start time, the parent's TGID and start time, the 16-byte command name and, at exit, the raw exit code. They do not read the exec filename, argv, environment or any file content (DEC-1B-06).
6. **Loss accounting in the kernel.** A per-CPU counter array records `seen`, `filtered`, `thread_exits_ignored`, `emitted`, `rb_reserve_failed` and `read_errors`. A ring buffer reservation failure is counted, never retried. Each CPU numbers its records with `kernel_seq = emitted + rb_reserve_failed + 1`, so a gap in one CPU's sequence equals that CPU's reservation losses. The identity `seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed` must hold at stop; userspace adds `emitted = received + malformed + undelivered_at_stop`.
7. **Exit semantics.** Only thread-group leaders (PID equal to TGID) produce exit events; other thread exits are counted as `thread_exits_ignored`. The exit code is the raw wait status (`exit_code` in `task_struct`), decoded only for display.
8. **License string.** The BPF object declares `Dual BSD/GPL`, provisionally (DEC-1B-02, ADR-0009 section 3). The object is not distributed outside J-Wise Tech Solutions before the legal review (OD-06).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Classic `tp/` tracepoints | Need tracefs. On the lab kernel that requires root or CAP_DAC_READ_SEARCH (which bypasses all file read permission checks), or changing tracefs permissions on the host. Both widen privilege for no gain in coverage |
| kprobes on `do_exit` / `bprm_execve` | Unstable kernel internals; tracepoints are the stable interface for these events |
| fentry/fexit | Same type of program as `tp_btf`, but bound to function signatures that change between kernels |
| Run the loader as root, or with CAP_SYS_ADMIN | Violates least privilege; CAP_SYS_ADMIN is a superset of many unrelated privileges |
| Unprivileged BPF | Disabled on the lab kernel (`kernel.unprivileged_bpf_disabled=2`) and must stay disabled; tracing programs need CAP_BPF and CAP_PERFMON in any case |
| File capabilities (`setcap cap_bpf,cap_perfmon+ep`) on the binary | Persistent privilege on a file in a build tree that a non-root user can replace; `setpriv` under `sudo` grants them per run, after a password |

## Consequences

### Positive

- The loader holds two capabilities and nothing else; the tracefs directory stays root-only.
- Typed arguments and CO-RE relocations avoid hand-coded structure offsets.
- A missing hook is a visible start failure, never silent partial collection.

### Negative and risks

- Requires BTF (`CONFIG_DEBUG_INFO_BTF=y`) and a kernel with `tp_btf` support (5.5 or later). Kernels without BTF are unsupported, not degraded.
- `sudo setpriv` needs the owner's password for every run in the lab; there is no service mode yet (excluded from 1B).
- A compromised kernel can suppress or forge events; the sensor's counters cannot detect that (threat model, residual risk).
- `tp_btf` arguments follow the tracepoint's prototype in the running kernel; a kernel that changes `sched_process_exec`'s arguments needs a program change, which the load step would reveal as a verifier or attach failure.

## Follow-ups

- Phase 1C adds file and network hooks under the same model; each hook is required or optional by explicit configuration.
- Phase 1D moves the loader into a privileged component separated from the unprivileged processing (constitution section 8), with transport and enrolled identity.
- Record x86-64 live results only after a separately approved environment exists (OD-05).

## Owner decisions pending

- Accept this ADR at the 1B gate.
- OD-06: final eBPF license string after legal review.

## References

- Linux kernel documentation: BPF program types and `BPF_PROG_TYPE_TRACING`; `capabilities(7)` (CAP_BPF, CAP_PERFMON since Linux 5.8); `setpriv(1)` (util-linux 2.39.3 in the lab).
- libbpf documentation: program section names (`tp_btf/`), skeletons, ring buffer API.
