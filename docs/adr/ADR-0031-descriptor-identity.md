# ADR-0031: ForgeSensor descriptor identity (resolved from the kernel's own descriptor table at the point of use; no shadow table)

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) within the architectural and privacy design scope, together with ADR-0032; the two items flagged under "Owner decisions" were decided by the owner later the same day. Design only: no code, no kernel program and no contract change exists for it, and nothing in it has been loaded, attached or measured |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 1E-2 Claude Code session |
| Approval basis | Owner decision of 2026-12-22, given to the Phase 1E-2 session after the [owner decision report](../planning/handoffs/2026-12-22-phase-1e-2-owner-decision-report.md). Decision DEC-1D-158, recorded in coordination records not yet published |
| Related | [ADR-0032](ADR-0032-resolved-file-identity.md) (what is read from the file object and what may be reported); [ADR-0014](ADR-0014-sensor-privilege-model-and-process-hooks.md) (privilege model); [ADR-0015](ADR-0015-file-and-network-metadata-hooks.md) (file hooks, redaction, loss accounting); [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) (evidence semantics); [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md) (kernel support); FR-SEN-024, FR-SEN-032, NFR-SEN-011, NFR-PRV-003; register entries DC-SEN-003, DC-SEN-004, DC-SEN-005, DC-SEN-012, DC-SEN-013, DC-SEN-020, DC-SEN-023 |

## Context

Phase 1C reports file opens, unlinks and renames with the path as the caller gave it. It deliberately does not carry the descriptor an open returns (DEC-1C-11): a descriptor number means nothing without knowing the descriptor table it belongs to. Slice 1E-3, if it is ever started, would report read and write metadata "per descriptor identity" (FR-SEN-032). A read or a write names its target only by a descriptor number. This ADR decides how the sensor learns what a descriptor number refers to.

Four terms are used with one meaning each:

| Term | Meaning |
|---|---|
| Descriptor number | The small integer a process passes to a call (`read(3, ...)`). It is an index into a descriptor table. The kernel reuses a number as soon as it is closed |
| Descriptor table | The table that maps numbers to open file descriptions. Threads of a process share one table. `fork` gives the child a copy. A process created with `CLONE_FILES` shares the parent's table |
| Open file description | The kernel object created by one successful open (`struct file`). It holds the access mode and the file offset. Several numbers, in several processes, can refer to the same one: after `dup`, after `fork`, and after a descriptor is passed over a Unix socket |
| File object | The file, directory, device, pipe or socket the description refers to (for a file on disk, its inode). What identifies it, and what may be reported about it, is ADR-0032 |

"Descriptor identity" in this ADR means: at the moment of a call that takes descriptor number N, which open file description, and through it which file object, N refers to in the calling task's table.

The constraints are those of Phase 1B and 1C and are not reopened here:

- The loader is non-root with CAP_BPF and CAP_PERFMON only; no CAP_SYS_ADMIN, no tracefs, nothing pinned (ADR-0014).
- The file programs sit on `tp_btf/sys_enter` and `tp_btf/sys_exit`. Hooks on internal kernel functions were rejected in 1B and 1C because their names and arguments change between kernels (ADR-0015, alternatives).
- Only tasks in allowlisted cgroups are read. No file content, no buffer, no payload.
- The ring buffer loses records under load, and every loss must be counted and reconciled (NFR-SEN-011). On the lab a burst of file calls lost 91 % of in-scope records (DC-SEN-023). Any design that is only correct when no record is lost is not acceptable.

## Decision

1. **No shadow table.** The sensor keeps no copy of any process's descriptor table, neither in a kernel map nor in userspace. The kernel's own table is the only table.
2. **Resolution at the point of use.** For a decoded call of an in-scope task, the program on the existing `tp_btf/sys_enter` hook reads the slot for descriptor N in the calling task's own table (calling task, its descriptor table, slot N), after checking N against the table's size. The slot gives the open file description, from which the program reads the fields ADR-0032 names. For a descriptor that a call returns (an open), the same read is done on `tp_btf/sys_exit` with the returned number. Nothing is remembered between two calls.
3. **The number is a label, never an identity.** A record may carry the descriptor number as the caller gave it, as 1C already does for directory descriptors. The number is never used as a key across calls, across time or across processes.
4. **Table sharing is read and reported.** The program reads how many users the calling task's table has.
   - *Exclusive table (one user).* Only the calling task can change its table, and it is inside the call. The description read at entry is the one the kernel acts on. The kernel uses the same test for its own lock-free lookup.
   - *Shared table (threads, `CLONE_FILES`).* Another thread can close or replace N between the sensor's read and the kernel's own lookup. The program reads the slot again when the call returns. If the slot changed, the identity is unknown (`changed_during_call`). If it is the same, the identity is reported and marked `shared_table`: equal at both ends of the call, which is strong but is not proof for the time in between.
5. **The read checks itself.** In a shared table the description could be released while it is being read, and the kernel may reuse the memory for another description at once. The program therefore reads the slot, reads the fields, and reads the slot again; a difference gives `changed_during_call`. In an exclusive table this cannot happen, because the table itself keeps the description alive.
6. **Kernel addresses stay in the kernel program.** The address of a description or of an inode is never written to a record, a counter, a log or health. If a later slice keys a map by such an address, the address stays inside the map, and the entry is validated against the file identity on every use, because addresses are reused.
7. **Descriptor operations are not followed and not reported.** `close`, `dup`, `dup2`, `dup3`, `fcntl` duplication, inheritance over `fork`, close-on-exec and descriptor passing need no tracking for attribution, because every use is resolved afresh against the kernel's table (see the table below). They are also not reported as events: the coverage key `file_descriptor_operations` stays in the not-observed list. Reporting them is a separate capability with its own volume and privacy questions, and this ADR does not propose it.
8. **Unknown is explicit and has a reason.** An identity that could not be established is reported as unknown with one of the reasons below. It is never left empty, never zero, never guessed from an earlier call.
9. **The Phase 1C file events do not change.** Their fields, their contract version and their meaning stay as they are. In particular DEC-1C-11 stays: a 1C record does not carry the returned descriptor. A resolved identity, if ADR-0032 is accepted and an implementation is later approved, is an additional field with its own confidence. It never replaces the requested path.
10. **Privileges, hooks and helpers do not change.** CAP_BPF and CAP_PERFMON; the two existing syscall hooks; the kernel read helpers the 1B and 1C programs already use. No new attach point, no new program type, no kernel configuration change.

### How each descriptor operation is handled

| Operation | What the kernel does | What this design does | What stays unseen |
|---|---|---|---|
| Open | Creates a description and assigns the lowest free number | Resolves the returned number at exit (ADR-0032) | Nothing for this ADR |
| Close | Frees the number; releases the description when its last user is gone | Nothing. The next use of N resolves to whatever is in the slot then. A call on a closed number finds an empty slot (`slot_empty`), matching the kernel's `EBADF` | The close itself; the lifetime of a description |
| Number reused | A later open gets the same number | Nothing. No mapping is kept, so no stale mapping can exist | Nothing |
| `dup`, `dup2`, `dup3`, `fcntl` duplication | Two numbers refer to one description | Each number resolves to the same description and the same file identity | That the two numbers share one description and one offset |
| `fork` (no `CLONE_FILES`) | The child gets a copy of the table | The child's calls resolve in the child's table; the process key differs, the file identity is the same | That parent and child share a description and its offset |
| Threads, `CLONE_FILES` | One table, several users | Decision 4 | A replacement between the two reads that is undone before the second read |
| `exec` | Keeps the table, closes the close-on-exec numbers | Nothing. Calls after the exec resolve in the same table; the 1B exec event marks the change of program | Which numbers were closed by the exec |
| Descriptor passing (`SCM_RIGHTS`), `pidfd_getfd` | The receiver gets a new number for the same description | The receiver's calls resolve in the receiver's table | The passing itself (Unix sockets are not observed); that sender and receiver share a description |
| Descriptors opened before the sensor attached | Already in the table | Resolved like any other | Nothing. A shadow table would not know them |
| `io_uring` registered files | Kept in a table of the ring, not in the descriptor table; operations are not system calls of the task | Not resolvable by this design | Everything (see the calls table) |

### What "unknown" means

The names are proposals for the contract of an implementing slice; this ADR changes no contract.

| Reason | Meaning | What it does not mean |
|---|---|---|
| `not_attempted` | Identity resolution is switched off in the configuration, or the hook group is off | That the file is unknown to the kernel |
| `not_applicable` | The call has no descriptor to resolve (a failed open returns none) | A failure of the sensor |
| `slot_empty` | The number was not open in the table when it was read, or is beyond the table's size | That the call did nothing: the result field says what the kernel returned |
| `read_failed` | A kernel read returned an error | That the descriptor is invalid |
| `changed_during_call` | Shared table, and the slot differed between two reads | Which of the two descriptions the kernel used |
| `not_tracked` | The entry half of the call was not stored (pending-call table full and evicted, or the call began before the sensor attached) | Loss of the event itself, which 1C already counts as `file_exit_without_enter` |
| `unsupported_object` | The description is not one for which a file identity is reported (ADR-0032 decides the classes) | That nothing was read or written |
| `withheld_by_policy` | The sensor established the identity and the policy forbids writing it (ADR-0032). This is not "unknown", and is kept apart so that the two are never confused | A gap in collection |

Every reason has a counter, and the counters are part of the reconciliation of NFR-SEN-011.

### Bounds and eviction

- **Descriptor table.** None is kept, so there is nothing to bound and nothing to evict.
- **Pending calls.** The existing bounded map of 1C (8192 entries, least recently used) carries the identity read at entry to the exit half, in the same entry as the stored arguments. Its eviction behavior and its counter are unchanged.
- **Aggregation, if 1E-3 is started.** Read and write metadata would be counted per process and file identity, not sent as one record per call (prompt 01e, section 11). This ADR sets three rules for that table and leaves its design to 1E-3:
  1. It has a fixed size, and it must not use an eviction that drops counts without counting them. A least-recently-used map does exactly that, so it is not acceptable for a table that holds counts.
  2. When the table is full, the operation is added to an overflow count that has no file identity, and a counter records it. Per-file counts plus the overflow count must equal the number of decoded operations.
  3. Userspace empties the table at intervals. The emptying must not lose an increment made at the same moment. The mechanism (two tables that swap roles is the candidate) has to be designed and shown to reconcile in 1E-3. If it cannot reconcile, the aggregation is not built.
- **Aggregation key.** Recommended for 1E-3: process key and file identity. A key that contains the address of the description would merge two different files when the kernel reuses the address, unless it is validated as in decision 6.

### DC-SEN-012 and DC-SEN-013: calls named as included or excluded

"Included" means the architecture of this ADR covers the descriptor arguments of the call. It does not schedule the call for implementation: each stays in the register with its own status until Daniel schedules it.

| Register entry | Calls | In this architecture | Reason and limit |
|---|---|---|---|
| DC-SEN-003, DC-SEN-004 | `read`, `write`, `pread64`, `pwrite64`, `readv`, `writev`, `preadv`, `pwritev`, `preadv2`, `pwritev2` | Included | One descriptor argument, resolved at entry. The result gives completed bytes. Buffers are never read |
| DC-SEN-013 | `sendfile`, `splice`, `copy_file_range` | Included | Two descriptor arguments, both resolved at entry; the result is the number of bytes moved |
| DC-SEN-013 | `mmap` with a descriptor | Included, with a narrow meaning | The descriptor is resolved at entry. The record could say that a mapping of that file was created with given protections. It cannot say what was read or written through the mapping, and no design at this layer can |
| DC-SEN-013 | `io_uring` (`io_uring_setup`, `io_uring_enter`, `io_uring_register`) | Excluded | Operations are submitted through shared memory and run in kernel context; registered files are not in the descriptor table. Nothing at the system call layer shows which file an operation touched. `io_uring` stays in the not-observed list |
| DC-SEN-012 | `ftruncate`, `fchmod`, `fchown`, `fallocate`, and `utimensat` given a descriptor and no path | Included | One descriptor argument, resolved at entry |
| DC-SEN-012 | The directory descriptor of `linkat`, `symlinkat`, `mkdirat`, `mknodat`, `fchmodat`, `fchownat`, `utimensat`, and of the 1C calls `openat`, `openat2`, `unlinkat`, `renameat`, `renameat2` | Included | The directory descriptor is resolved at entry like any other. What is reported about the directory is ADR-0032 |
| DC-SEN-012 | The path argument of the same calls, and `truncate` | Outside this ADR | No descriptor is involved. ADR-0032 decides |
| DC-SEN-012 | Legacy forms that exist on x86-64 only (`mkdir`, `chmod`, `chown`, `link`, `symlink`, `mknod` and similar) | Not assessed | The lab is aarch64, where these calls do not exist. x86-64 is compile-only and unverified (OD-05) |

One compensating measure is proposed for the `io_uring` exclusion and needs Daniel's approval like any new field: count the `io_uring_setup` calls of in-scope tasks, so that the coverage report can say that an in-scope process used `io_uring` during the collection. It is a count on the existing hook, not an event, and it carries no argument.

## Privileges and kernel requirements

| Item | Requirement | Compared with Phase 1C |
|---|---|---|
| Capabilities | CAP_BPF and CAP_PERFMON on a non-root loader | Unchanged |
| Attach points | `tp_btf/sys_enter`, `tp_btf/sys_exit` | Unchanged; no new attach point |
| Program type | BTF-typed raw tracepoint | Unchanged; no trampoline, no LSM, no tracefs |
| Helpers | Current task as a typed pointer; kernel memory read; typed field reads | All three are already used by the 1B and 1C programs |
| Kernel configuration | BTF for the running kernel | Unchanged; no boot parameter, no sysctl |
| Kernel types read | `task_struct.files`, `files_struct.count`, `files_struct.fdt`, `fdtable.max_fds`, `fdtable.fd`, `file.f_inode`, `file.f_mode`, `file.f_flags` | New reads of existing structures, relocated by CO-RE |
| Kernel lockdown | If lockdown forbids kernel reads by BPF, the kernel refuses the read helper and the program does not load | Unchanged: the 1B and 1C programs use the same helper, so they already fail to load in that case. The failure is at load, never silent |

The structures named above are internal to the kernel and have no stability guarantee. CO-RE relocates field offsets and makes a missing field visible at load time; it does not make a redesign of the descriptor table harmless. The lookup this design copies is the kernel's own (`fs/file.c`), which has kept this shape for many releases, but a kernel that changes it would need a reviewed change to the program. A kernel on which a field is missing must report the capability as unsupported, not load a program that reads something else.

## Expected overhead

Nothing has been measured. The figures below are counts of work, not timings.

- **Tasks out of scope, and calls that are not decoded:** no added work. The hooks already run on every system call, and the comparison of the call number is the same. Adding the read and write family to the decoded list adds comparisons for every call of every task on the host; how many depends on the implementation and has to be measured.
- **Decoded call of an in-scope task:** about six to ten additional reads of kernel memory at entry (task, table, size, slot, description, inode, and the fields of ADR-0032), one or two more for the check of decision 5, and for a shared table one more slot read at exit. No user memory is read, no string is copied, and the loop-free program shape of 1C is kept.
- **Volume:** reads and writes are far more frequent than opens. This is why identity resolution alone decides nothing about 1E-3: the ring buffer limit of DC-SEN-023 and the measured hook cost (DC-SEN-020) are separate preconditions, and aggregation in the kernel is the only form in which read and write metadata can fit.
- **Memory:** no new map for identity. The pending-call entry grows by the size of the identity fields.

The overhead of the syscall hooks under a bounded workload is to be measured on the lab with a recorded method before any budget is set (DC-SEN-020). That measurement needs an approved lab window and is NOT RUN.

## Failure modes

| Failure | Effect | How it shows |
|---|---|---|
| A structure or field is missing on the running kernel | The program does not load | Hook group `failed` or capability `unsupported`; with a required group the start fails closed (FR-SEN-028) |
| Kernel lockdown forbids kernel reads | The program does not load | As above |
| A kernel read fails at run time | Identity unknown for that call | `read_failed` and its counter |
| Descriptor number not open, negative, or beyond the table | Identity unknown for that call | `slot_empty`; the call's result shows the kernel's error |
| Shared table, slot changed during the call | Identity unknown for that call | `changed_during_call` and its counter |
| Shared table, slot replaced and restored between the two reads | The identity of a description the kernel did not use could be reported | Not detectable. Bounded by the `shared_table` mark on every such record. Residual risk |
| The pending-call entry was evicted | The event is not reported at all (1C behavior) | `file_exit_without_enter` |
| The identity is taken as proof that the process read the file | Misreading by a consumer | The record states the method, the table sharing and the result; a successful `mmap` or a zero-byte read is not access to content |
| A compromised kernel or root | Can falsify everything the program reads | Unchanged residual risk of the threat model, section 10B.3 |

## Privacy assessment

- This ADR by itself adds no reported field. The mechanism reads kernel bookkeeping about in-scope tasks only: the cgroup check happens before any read, as in 1C.
- The mechanism reads no file content, no buffer and no path. The descriptor table shows which objects a process has open; the program reads one slot, the one the call names, and never walks the table.
- Not building a shadow table is the smaller collection: the sensor never holds a list of everything a process has open, and never learns about descriptors the process does not use in a decoded call.
- Kernel addresses would help an attacker against the kernel's address randomization. Decision 6 keeps them out of every output.
- What becomes reportable through this mechanism, and under which policy, is the subject of ADR-0032. Accepting this ADR without ADR-0032 would establish a mechanism with nothing it is allowed to report.
- Not reporting descriptor operations (decision 7) also keeps descriptor passing between processes, which can reveal relationships between workloads, out of the collection.

## Alternatives considered

| Alternative | Why not proposed |
|---|---|
| Shadow table in userspace, built from open, close, dup, fork and exec events | It is correct only if every table-changing call is seen, in order, without loss. The ring buffer loses records under load (DC-SEN-023), calls started before the attach are unknown, and descriptor passing needs Unix socket message hooks that do not exist. After one lost close, every later use of that number would be attributed to the wrong file with no way to notice |
| Shadow table in a kernel map keyed by process and descriptor number | Removes the ring buffer loss, but still needs hooks for every way a table changes (`close`, `close_range`, `dup` family, `fcntl`, `fork`, `exec`, descriptor passing, `pidfd_getfd`), a copy of the whole table on `fork`, and cleanup at exit. It duplicates state the kernel already holds, needs a large bounded map, and is wrong wherever one of those paths is missed |
| Hooks on the kernel functions that receive the description itself (function entry hooks on `vfs_read`, `vfs_write`, `security_file_permission`, `fd_install`) | Exact: the kernel hands over the description it acts on, with a reference, so there is no race, and one hook can cover `sendfile`, `splice` and `io_uring` as well. But it is a new program type for the sensor (BPF trampoline), attached to internal functions (rejected for stability in 1B and 1C), it puts a new program on the read and write path of every task on the host, and on arm64 it depends on kernel options whose state in the lab is not established. It stays the documented upgrade if the residual risk of decision 4 is judged too high; evaluating it needs its own approval and a lab window |
| A BPF iterator over the files of tasks | Gives a consistent snapshot of open descriptions, but not at the moment of a call. It walks whole tables, which is a broader collection than one slot, and it is not needed because point-of-use resolution already covers descriptors opened before the attach |
| Reading `/proc/<pid>/fd` from the collector | Needs access to other users' processes (more privilege than the loader has), is racy against short-lived processes, and reveals resolved paths outside the redaction path |
| Carrying only the descriptor number and leaving resolution to the consumer | The consumer has no table either. This is the situation DEC-1C-11 rejected |
| Keying read and write metadata by descriptor number alone | A number is reused; two calls on number 3 a second apart can be two different files |

## Consequences

### Positive

- No new privilege, hook, helper family or kernel configuration.
- Correct under record loss: a lost record never makes a later record wrong.
- Descriptor reuse, inherited descriptors, descriptors passed between processes and descriptors opened before the attach need no special handling.
- No table of open files per process is held anywhere, which is the smallest collection that can still attribute a call.
- One primitive serves read and write attribution (1E-3), the directory descriptor of the 1C calls and the returned descriptor of an open (ADR-0032).

### Negative and risks

- In a shared table the reported identity is not guaranteed to be the one the kernel used. The record says so; it cannot be removed without the function entry hooks described above.
- The program reads internal kernel structures. A kernel that changes them needs a reviewed program change; the failure is at load time, not silent.
- Descriptor lifecycle events (close, dup, passing) stay unobserved. An investigator cannot tell from the sensor that two processes share one description, or when a file was closed.
- `io_uring` file access stays unobserved, and a workload can use it to avoid read and write reporting.
- Every statement about the lab kernel in this ADR is a reading of types and of the upstream source. No program implementing this design has been compiled, verified by the kernel's verifier, loaded or attached.

## Facts and their status

Guest: `agentforge-lab`, `aarch64`, kernel `6.8.0-155-generic`. The guest was not contacted in this slice: no lab window was allocated and the virtual machine was not running.

| Fact | Status | Source or command |
|---|---|---|
| The structures and fields of the requirements table exist in the lab kernel's type information | Type-level indication only | Read on 2026-12-22, on the Mac, from the type header generated non-root in the lab on 2026-12-07 by `scripts/verify-ebpf-env.sh --generate-vmlinux` (kernel `6.8.0-155-generic`, `aarch64`; BTF SHA-256 `4857c5b6...e19f7c`, header SHA-256 `4b3b4ea0...4a0556`, both recorded in [the Phase 1B evidence](../evidence/phase-1b/README.md)). Command: `awk '/^struct fdtable \{/,/^\};/' vmlinux.h`, and the same for `files_struct`, `file`, `inode` |
| The guest still runs that kernel build | NOT RUN in this slice | `uname -r; sha256sum /sys/kernel/btf/vmlinux`. Last record on `main`: the lab recovery check after 2026-12-19, section 21.6 of [the Phase 1D evidence](../evidence/phase-1d/README.md) (same kernel, same BTF digest) |
| The kernel's verifier accepts a `tp_btf` program that performs the reads of decision 2 | NOT RUN, and cannot be run in a design slice | Needs a program, which 1E-2 may not write. It is the first thing an implementing slice has to show |
| The helpers named are available to the 1B and 1C program type with CAP_BPF and CAP_PERFMON | Established for the existing programs | The programs under `native/forge-sensor/ebpf/` use them (read at `main` `ca951cc`), and programs of that directory were loaded in the Phase 1B, 1C and 1D lab runs, each at its own commit |
| A raw tracepoint program runs inside an RCU read-side section, cannot sleep, and the kernel's own lookup uses the single-user test | Read from the upstream source, not from the lab | Linux v6.8, `kernel/trace/bpf_trace.c` (`__bpf_trace_run`) and `fs/file.c` (`__fget_light`, `__fget_files_rcu`). Ubuntu's kernel is built from a modified tree; a difference there is not excluded |
| Open file descriptions come from a cache whose memory can be reused at once after release | Read from the upstream source and documentation | Linux v6.8, `fs/file_table.c`; kernel documentation `filesystems/files.html` |
| Kernel lockdown state of the guest | NOT RUN | `cat /sys/kernel/security/lockdown` |
| Cost of the reads per call | NOT RUN | Needs an implementation and the measurement of DC-SEN-020 |
| x86-64 | Unverified | No x86-64 environment is authorized (OD-05) |

## Follow-ups

- If accepted: the first implementing slice proves the verifier accepts the reads on the lab kernel, and tests exclusive and shared tables, descriptor reuse, `dup`, inheritance over `fork` and `exec`, a passed descriptor, an empty slot and a slot replaced during a call, with synthetic files (register section 4, DC-SEN-003 to DC-SEN-005).
- The aggregation table of 1E-3, with the three rules above, in the ADR or the plan of that slice.
- The function entry hook alternative, as a read-only lab check first (kernel options, function presence), then as an attach test only with Daniel's separate approval.
- A decision on reporting descriptor lifecycle operations stays open in the register (DC-SEN-005, lifecycle part).

## Owner decisions (2026-12-22)

Daniel accepted this ADR and ADR-0032 together on 2026-12-22, within the architectural and privacy design scope described in the owner decision report. The acceptance does not authorize implementation, additional privileges, new kernel hooks, laboratory execution, changes to production security policy, or any claim of complete filesystem coverage. It establishes the first of the three prerequisites of slice 1E-3 together with the other ADR, and nothing else.

| Decision | Outcome |
|---|---|
| Point-of-use resolution with no shadow table as the descriptor identity architecture (decisions 1 to 3, 5, 6, 8 to 10) | Accepted |
| An identity from a shared descriptor table is reported with the `shared_table` mark, and a slot that changes during the call gives unknown (decision 4) | Accepted |
| Descriptor operations stay unreported; `file_descriptor_operations` stays not observed (decision 7) | Accepted. Tracked under DC-SEN-005, with no separate register entry |
| Counting `io_uring_setup` calls of in-scope tasks as a coverage indicator | Accepted in principle. The field is approved with the slice that implements it. The `io_uring` coverage limitation is register entry DC-SEN-052, severity High |
| Evaluating the function entry hook alternative in the lab | Not authorized. No laboratory execution and no new hook is authorized by this acceptance |

Two items of this ADR were not spelled out in the report the owner accepted. They were flagged to him before their acceptance was recorded, and he decided them later on 2026-12-22 (decision DEC-1D-162, recorded in coordination records not yet published). That decision does not independently authorize the implementation of 1E-3 or additional kernel privileges, and it does not change the decisions above.

1. **The counting table of 1E-3 ("Bounds and eviction").** The following are mandatory design and acceptance requirements for the conditional 1E-3 implementation:
   - no silent eviction of accumulated counts;
   - explicit and observable overflow accounting;
   - no lost increments during collection and draining;
   - bounded resource consumption;
   - honest reporting of incomplete measurements.

   Aggregation per process and file identity is accepted as the preferred design direction, subject to validation of correctness, resource consumption, identity stability and concurrency. If these guarantees cannot be demonstrated, the affected capability must remain unverified. The owner's wording is the binding one where it differs from the three rules of "Bounds and eviction": it adds the fourth and fifth requirements and names the consequence of a failed demonstration.
2. **The calls table.** The calls named as included are retained as the **proposed coverage** of the design. They are not unconditional implementation commitments and do not silently expand an approved future slice. Three states are kept apart in every record: proposed coverage (this table), implemented coverage (code merged) and live-verified coverage (demonstrated on a kernel, with evidence). Today every call named as included is proposed coverage only. The exclusion of `io_uring` is accepted and tracked (DC-SEN-052).

Limitations the owner ordered to be tracked in the deferred capabilities register, with the severities and targets of the report: the shared-table residual risk (DC-SEN-051), the `io_uring` coverage limitation (DC-SEN-052), and the undesigned counting table of 1E-3 (DC-SEN-056).

## References

- Linux v6.8 source: `fs/file.c`, `fs/file_table.c`, `kernel/trace/bpf_trace.c` (https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/?h=v6.8). Read on 2026-12-22.
- Kernel documentation, file management in the kernel: https://www.kernel.org/doc/html/v6.7/filesystems/files.html
- libbpf overview and CO-RE: https://www.kernel.org/doc/html/latest/bpf/libbpf/libbpf_overview.html
- [Phase 1E prompt](../../prompts/01e-extended-file-network-telemetry.md), sections 7, 8 and 11; [deferred capabilities register](../planning/deferred-capabilities.md), DC-SEN-003 to DC-SEN-005, DC-SEN-012, DC-SEN-013.
