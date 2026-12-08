# ADR-0015: ForgeSensor file and network metadata hooks, attribution and redaction

| Field | Value |
|---|---|
| Status | Accepted (2026-12-08, DEC-1C-25): the owner approved all ten decisions for implementation and controlled live validation in `agentforge-lab`. The license string of the BPF objects stays provisional (OD-06) |
| Date | 2026-12-08 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 1C Claude Code session |
| Finalize in | Accepted before the first load in the lab kernel. The Phase 1C owner gate review covers the live results, not these decisions |
| Related | [ADR-0014](ADR-0014-sensor-privilege-model-and-process-hooks.md) (privilege model, process hooks, loss accounting); [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) (evidence semantics); [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md) (kernel support); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md) section 3 (eBPF license); [prompt 01c](../../prompts/01c-file-network-metadata.md); [decisions.md](../planning/decisions.md) DEC-1C-05, DEC-1C-06 and DEC-1C-09 to DEC-1C-17 |

## Context

Phase 1B observes process execution and exit of allowlisted cgroups. Phase 1C adds two kinds of metadata for the same workloads: selected file operations and outbound TCP connections. The constitution limits what may be collected (no file content, no network payload, no secrets, no activity of other users) and requires that the report says which operations are observed and which are not, that the privileges stay minimal, and that every loss is counted.

The constraints that shaped the choice:

- The loader has CAP_BPF and CAP_PERFMON only (ADR-0014). On the lab kernel tracefs is readable by root only, so classic tracepoints (`tp/syscalls/sys_enter_openat`) and kprobes cannot be attached with these capabilities. BTF-typed tracepoints (`tp_btf/`) can.
- The LSM hooks that would see resolved files (`lsm/file_open`) need BPF LSM enabled in the kernel's boot parameters. The lab's probe reported the LSM program type, which does not prove BPF LSM is active, and enabling it would be a kernel configuration change the owner has not approved.
- A requested path is metadata, but it can name sensitive things. Paths therefore need a policy that decides what is written, applied before anything leaves the sensor.
- A TCP state change after `connect` often runs in an interrupt, on top of an unrelated task. Attributing it to "the current task" would be wrong.

## Decision

1. **File hooks.** `tp_btf/sys_enter` and `tp_btf/sys_exit`. They fire for every system call of every task; the programs compare the call number and return at once for every call they do not decode. Decoded calls: `openat`, `openat2`, `unlinkat`, `renameat`, `renameat2`, and on x86-64 also the legacy `open`, `creat`, `unlink` and `rename` (aarch64 does not have them). System call numbers and argument registers are defined per build target; a target that is not listed does not build.
2. **File fields.** Only for tasks whose cgroup v2 ID is in the allowlist, the kernel program reads: the call's scalar arguments (directory descriptor number, flags, mode; for `openat2` the first 16 bytes of `open_how`), the requested path string (at most 255 bytes, marked truncated when longer), and the result, kept as 0 or the negated errno. It never reads file content, the buffers of read or write calls, arguments, the environment, or the descriptor a successful open returned (DEC-1C-11). Paths are the path as requested: not resolved, possibly relative (DEC-1C-12).
3. **Path read at exit.** The path is read when the call returns. By then the kernel has just read the same memory, so the read does not fault; a read at entry can fail on memory that is not resident yet. The price: another thread of the same process could change the buffer between the kernel's read and ours, so the record shows what the buffer held at return (REC-1C-03). The events say `path_resolution: unresolved_requested`, and this limit is in the coverage report (`path_resolution` under "not observed").
4. **Network hook.** `tp_btf/inet_sock_set_state`, for TCP over IPv4 and IPv6. Reported: `tcp_connect` (the socket entered SYN_SENT), `tcp_established`, `tcp_close` (a close directly after SYN_SENT is a failed connect). Fields: family, protocol, source and destination address and port, the two states, the socket cookie, and an address scope computed in userspace (`loopback`, `private`, `link_local`, `public` or `unknown`). No packet, payload, DNS, TLS or HTTP data and no socket option is read.
5. **Network attribution.** Only the transition to SYN_SENT runs in the context of the task that called `connect`. The program records that task once, in a bounded LRU map keyed by the kernel's socket cookie (8192 entries), and every later transition takes the process from the map (`attribution: socket_map`; the connect itself is `process_context`). The running task is never used for later transitions. A transition of a socket that is not in the map is counted (`net_unattributed`) and not reported. Entries are removed at CLOSE; the LRU evicts entries whose close was never seen.
6. **Not implemented in 1C.** Inbound connections (accept), UDP, Unix sockets, the errno of a failed connect, and 32-bit (compat) system calls. Each is listed in the coverage report as not observed; in-scope 32-bit calls are counted (`file_compat_ignored`). Record types 35 (`tcp_accept`) and 36 (`udp_connect`) stay reserved and are rejected by the parser (DEC-1C-10).
7. **Privileges unchanged.** CAP_BPF and CAP_PERFMON, the same `sudo setpriv` command as in ADR-0014. No root, no CAP_SYS_ADMIN, no CAP_NET_ADMIN, no tracefs access, nothing pinned.
8. **Three objects, shared maps.** The process, file and network programs are three BPF objects. The file and network objects reuse the process object's ring buffer, cgroup allowlist and counter map, so the allowlist is complete before any hook attaches and all records share one stream. Each group is configured `off`, `optional` or `required` (DEC-1C-17): a required group that cannot load or attach fails the start closed; an optional one is reported as unavailable in health and coverage while the others run. The default is `off` for both new groups: an existing deployment behaves as in Phase 1B.
9. **Loss accounting.** Each group has its own counters and identity (file entry half, file exit half, network), and one shared allocation of kernel sequence numbers: `seq_allocated = Σ (emitted + rb_reserve_failed)` over the three groups. The number is taken with an atomic add because the network program can interrupt another program on the same CPU. This needs BPF instruction set v3 (`-mcpu=v3`, kernel 5.12 or later), which also recompiles the Phase 1B process object.
10. **Open volume control.** `file_open_mode` is `all` or `write_intent_only`. In the second mode the kernel program skips opens without `O_WRONLY`, `O_RDWR`, `O_CREAT`, `O_TRUNC` or `O_APPEND` and counts them (`file_skipped_by_mode`); the coverage report states the mode.
11. **Redaction in userspace, before anything is written.** The redaction policy (DEC-1C-13, DEC-1C-14) is applied in the normalizer: ordered prefix rules with `verbatim`, `prefix_only` or `drop_event`, and a default that can only be `prefix_only` or `drop_event`. Without a policy every path becomes `<redacted>`. A dropped event is counted (`dropped_by_policy`). Paths are never hashed. The unredacted path exists only in the ring buffer record and in the loader's memory until the normalizer has handled it; it is never logged, queued or put in health.
12. **Thread identity.** File and network events carry the thread ID next to the process key (PID and start time), so an operation by another thread of the process stays attributed to the process and can still be told apart.
13. **License.** The two new BPF objects declare `Dual BSD/GPL` to the kernel, like the process object (provisional, DEC-1B-02; OD-06 stays open). No new library and no new helper family: `bpf_probe_read_user_str`, `bpf_probe_read_user`, `bpf_get_socket_cookie`, map helpers, the ring buffer helpers and BTF field reads.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Classic syscall tracepoints (`tp/syscalls/sys_enter_openat`) | Need a tracepoint ID from tracefs, which only root can read on the lab kernel; would need more privilege than CAP_BPF and CAP_PERFMON (REC-1B-01) |
| kprobes or fentry on `do_sys_openat2`, `do_unlinkat`, `tcp_connect` | kprobes need tracefs or `perf_event_open` with a kprobe PMU; fentry attaches to internal functions whose names and arguments change between kernels. The raw syscall tracepoints are a stable interface |
| BPF LSM (`lsm/file_open`, `lsm/socket_connect`) | Sees resolved objects and denials, but needs `lsm=...,bpf` in the kernel's boot parameters: a kernel configuration change, not approved. Kept as a follow-up |
| Resolving paths in the kernel (`bpf_d_path`) | Only allowed in a few program types and hooks, none of them available here; a resolved path would also be more sensitive than the requested one |
| Reading the path at entry | The read fails when the page is not resident, which is common for strings a program has not touched yet; the record would then carry no path |
| Attributing TCP transitions to the current task | Wrong for every transition that runs in an interrupt; would blame unrelated processes |
| Cgroup socket programs (`cgroup/connect4`) | Attach to a cgroup, need CAP_NET_ADMIN, and can change behavior of the workload's sockets; a tracing hook only observes |
| Redaction in the kernel program | Prefix rules do not fit the verifier's limits without fixing a small rule count; userspace applies them before any output, and the ring buffer is readable only by the loader |
| Hashing redacted paths | A hash of a guessable name is not redaction (constitution, section 8) |
| One BPF object for everything | A file or network hook that cannot load would then take the process hooks down with it |

## Consequences

### Positive

- The same two capabilities as Phase 1B; no tracefs, no kernel configuration change.
- Each observed operation is named in the coverage report, each unobserved one too.
- Every record that is produced, skipped, filtered or lost is in a counter, and the counters reconcile per group and across groups.
- A failure of an optional group degrades coverage visibly without stopping process collection.

### Negative and risks

- `sys_enter` and `sys_exit` run on every system call of the host. The programs leave after one comparison for calls they do not decode, but the cost is not zero; it is to be measured in the lab (bounded benchmark) and recorded, not assumed.
- The requested path is not the resolved file: symlinks, `..`, relative paths and renames by other processes are not followed. A path relative to a directory descriptor cannot be matched to a prefix rule and is redacted.
- The path is read at return and can differ from what the kernel acted on if another thread changes the buffer in between.
- A connect that fails synchronously before the socket enters SYN_SENT (for example an unreachable network) produces no event. The errno of a failed connect is not available at this hook.
- If the socket map is full of live entries, the LRU evicts one; the evicted socket's later transitions are counted as unattributed and not reported.
- A call that starts before the sensor attaches and returns after it has no stored arguments and is not reported (`file_exit_without_enter`).
- The live validation is on aarch64 only. The x86-64 build is compile-only (CI); its legacy calls and compat detection are not exercised live (OD-05).
- AArch32 tasks cannot run on the lab's CPU, so the compat counter is not exercised live.

## Follow-ups

- Measure the overhead of the syscall hooks under a bounded workload and record the method and numbers.
- Inbound connections, UDP connect and the connect result: scheduled as Phase 1E slice 1E-1 (DEC-1C-27); every new hook, field or privilege there needs its own owner approval.
- Resolved file identity and descriptor identity: design and ADRs in Phase 1E slice 1E-2. BPF LSM is one candidate mechanism and stays unapproved.
- OD-06: the license string and the libelf review, before any distribution.

## Owner decisions (2026-12-08)

Daniel approved all ten decisions on 2026-12-08 (DEC-1C-25 in [decisions.md](../planning/decisions.md)) for implementation and controlled live validation in `agentforge-lab` only.

| Decision | Outcome |
|---|---|
| Hooks `tp_btf/sys_enter`, `tp_btf/sys_exit`, `tp_btf/inet_sock_set_state` in the lab kernel | Approved |
| File and network metadata fields as listed in decisions 2, 4 and 12, including the socket cookie and the thread ID | Approved; no content, no payload, no descriptor |
| Path read at return (decision 3) | Approved with the documented limit |
| Privileges unchanged (CAP_BPF, CAP_PERFMON, non-root) | Confirmed; no CAP_SYS_ADMIN and no further privilege is authorized |
| `-mcpu=v3`, which recompiles the Phase 1B process object | Approved; the Phase 1B smoke run is repeated live with the new object |
| New BPF objects declare `Dual BSD/GPL` (provisional) | Accepted for internal development and validation; OD-06 stays open |
| Inbound accept, UDP and the connect result not implemented in 1C | Confirmed; scheduled as Phase 1E slice 1E-1 (DEC-1C-27) |

Conditions attached to the approval, each already a rule of this ADR and restated here so that it cannot be relaxed without a new owner decision:

1. **Requested path, not resolved identity.** A path in a file event is what the process passed to the system call, read when the call returns. It is never presented as the file the kernel resolved: no event, report, timeline or user interface may call it an authoritative filesystem identity (decision 3; FR-SEN-024; the contract field is documented as the requested path).
2. **Socket attribution.** A TCP transition that happens outside the connecting process's context is attributed through the bounded socket map keyed by the socket cookie, or it is not emitted (`net_unattributed`). It is never attributed to the task that happens to be running (decision 5; FR-SEN-025).
3. **Unchanged protections.** Workload isolation by the in-kernel cgroup allowlist, redaction before any output, bounded maps and reconciled loss accounting stay in force (decisions 8 to 11; FR-SEN-026, NFR-SEN-011, NFR-PRV-003).
4. **Verifier rejection.** If the kernel verifier rejects a program, the diagnostic output is preserved and the program is corrected; privileges are not broadened to make it load.

## References

- Linux kernel documentation, BPF: https://www.kernel.org/doc/html/latest/bpf/
- libbpf overview: https://www.kernel.org/doc/html/latest/bpf/libbpf/libbpf_overview.html
- `include/trace/events/sock.h` (`inet_sock_set_state`), `include/trace/events/syscalls.h` (`sys_enter`, `sys_exit`) in the Linux source tree
