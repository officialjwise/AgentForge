# ADR-0032: ForgeSensor resolved file identity (device and inode read through the returned descriptor of an open; no resolved path; identity under the path redaction policy)

| Field | Value |
|---|---|
| Status | Accepted (2026-12-22) within the architectural and privacy design scope, together with ADR-0031; the two items flagged under "Owner decisions" were decided by the owner later the same day. Design only: no code, no kernel program and no contract change exists for it, and nothing in it has been loaded, attached or measured |
| Date | 2026-12-22 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 1E-2 Claude Code session |
| Approval basis | Owner decision of 2026-12-22, given to the Phase 1E-2 session after the [owner decision report](../planning/handoffs/2026-12-22-phase-1e-2-owner-decision-report.md). Decision DEC-1D-158, recorded in coordination records not yet published. Every new field, hook or privilege still needs its own approval in the slice that implements it, and no implementing slice is scheduled |
| Related | [ADR-0031](ADR-0031-descriptor-identity.md) (how a descriptor is resolved; this ADR depends on it); [ADR-0014](ADR-0014-sensor-privilege-model-and-process-hooks.md) (privilege model); [ADR-0015](ADR-0015-file-and-network-metadata-hooks.md) (requested path, redaction policy); [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md) (evidence semantics); FR-SEN-024, FR-SEN-026, FR-SEN-027, FR-SEN-032, NFR-PRV-003; DEC-1C-12, DEC-1C-13, DEC-1C-14, REC-1C-03; threat model section 10C (M-03, M-05); register entries DC-SEN-007, DC-SEN-012, DC-SEN-013 |

## Context

A Phase 1C file event carries the path as the caller gave it and says so: `path_resolution: unresolved_requested`. The requested path is not the file the kernel acted on. A symbolic link, `..`, a path relative to a directory, a rename by another process, or a buffer changed by another thread can each make the two differ (threat M-05; REC-1C-03). Register entry DC-SEN-007 asks for a reviewed mechanism that separates the requested name, the resolved identity and the confidence in it, keeps redaction intact, and records what is unavailable.

"Resolved" can mean two different things, and this ADR keeps them apart:

| Notion | What it is | Example |
|---|---|---|
| Requested path | The string the caller passed. Collected by 1C, redacted by policy | `../conf/app.yaml` |
| Resolved identity | Which file object the call ended up with, as numbers the kernel assigns | device 8:2, inode 1048731 |
| Resolved path | The name of that object as the kernel sees it, after links and mounts are followed | `/srv/tenant-a/conf/app.yaml` |

The constraints are those of ADR-0014 and ADR-0015: a non-root loader with CAP_BPF and CAP_PERFMON, the existing BTF-typed tracepoints, in-scope cgroups only, redaction in userspace before any output, paths never hashed, and every loss counted.

## Candidate mechanisms

| | A. Descriptor read at the end of the open | B. Function entry hook on the kernel's open path | C. BPF LSM hook on file open |
|---|---|---|---|
| How | The existing `tp_btf/sys_exit` program resolves the descriptor the open returned (ADR-0031) and reads the inode behind it | A tracing program attached to `security_file_open` receives the file object for every open | A program on the LSM hook `file_open` receives the file object for every open |
| Gives | Device, inode number, generation, object type, filesystem type | The same, and the resolved path through the kernel's path helper | The same, and the resolved path through the kernel's path helper |
| New attach point or program type | None | Yes: function entry or exit (BPF trampoline), on a function with no stability guarantee | Yes: LSM program (BPF trampoline) |
| Capabilities | CAP_BPF, CAP_PERFMON (unchanged) | Expected to be the same two; not established in the lab | Expected to be the same two; not established in the lab |
| Kernel configuration | None beyond BTF | Trampoline support. On arm64 in Linux v6.8 this needs ftrace direct calls, which the kernel selects only together with two other ftrace options. State in the lab: not established | The same trampoline support, `CONFIG_BPF_LSM`, and `bpf` in the list of active security modules. On Ubuntu the list is set at boot; adding `bpf` means a boot parameter that replaces the whole list |
| Can change the workload's behavior | No | No | Yes: an LSM program's return value can deny the open. A sensor defect could then refuse opens for every process on the host |
| Opens it sees | Successful `openat` and `openat2` of in-scope tasks | Every open in the kernel, including those made through `io_uring` and by the kernel itself | The same as B |
| Fails silently? | No: a missing field stops the load | No: an unsupported attach is refused | Possibly: public reports say a program attached while `bpf` is not an active module never runs. Not verified in the lab |
| Owner approval needed | The new fields | A new program type and hook, then the fields | A kernel boot parameter change, a new program type and hook, then the fields |

The kernel's path helper (`bpf_d_path`) is not available to mechanism A. In the Linux v6.8 source it is allowed only for iterator programs, for LSM programs on hooks that may sleep (the `file_open` hook is one), and for tracing programs attached to a fixed list of functions (`security_file_open` is one). The existing BTF-typed tracepoint programs are in none of these groups, so a program that called it would not load.

## Decision

1. **Mechanism A is the architecture.** The identity of an opened file is read at the end of a successful `openat` or `openat2`, through the returned descriptor, in the calling task's own table, by the primitive of ADR-0031. No new hook, no new program type, no new privilege, no kernel configuration change.
2. **The resolved identity is a set of numbers, and nothing else.** Read from the file object: the device of its filesystem (major and minor), the inode number, the inode generation where the filesystem maintains one, the object type (regular file, directory, symbolic link, character device, block device, pipe, socket) and the filesystem type. Not read and not reported: the resolved path, the file's name, size, owner, permission bits, timestamps, link count, the filesystem's label or UUID, the mount identity, and any content. Each of these would be a separate decision.
3. **No resolved path is collected.** Mechanisms B and C are not proposed. They stay recorded here as candidates, with what each would need, in case a later decision asks for a resolved path or for coverage of opens that mechanism A cannot see.
4. **The requested path of Phase 1C does not change.** Its field, its meaning and `path_resolution: unresolved_requested` stay. The coverage key `path_resolution` stays in the not-observed list, because no path is resolved. The identity is an additional field with its own method and confidence. It never replaces, corrects or completes the requested path, and the sensor never states that the two belong together beyond "this open, with this requested path, returned a descriptor that referred to this object".
5. **What the identity proves, and what it does not.** It is the object the returned descriptor referred to when the call returned. With an exclusive descriptor table (ADR-0031, decision 4) that is the object the open produced. With a shared table it carries the `shared_table` mark. It does not prove that the requested path named this object before or after the call, and it does not prove that anything was read or written.
6. **Identity is reported only for filesystem types on a tested list.** The pair of device and inode number does not identify a file on every filesystem: some reuse numbers across sub-volumes, some take the numbers from a remote server or from a process in user space, and pseudo-filesystems assign them arbitrarily. For a filesystem type that is not on the list, the event carries the object type and the filesystem type, and the identity is unknown with the reason `unsupported_object`. The list starts with the types an authorized lab run has tested and grows only by test. It starts empty: nothing is tested yet.
7. **Scope of validity.** An identity is valid on one host within one boot, and names one file at one time. The boot identity is already on every event. Inode numbers are reused after a file is deleted; the generation narrows that where the filesystem maintains it and is reported as not available where it does not. Device numbers of filesystems that are not on a disk partition are assigned when they are mounted. Identities from two hosts, or from two boots, are never comparable by the sensor.
8. **Identity follows the path policy: it is written only where the full requested path is written.** The redaction policy of 1C decides per event: `verbatim` (the requested path is written in full), `prefix_only`, or `drop_event`. For `verbatim` the identity is written. For `prefix_only` the identity is withheld (`withheld_by_policy`): the prefix says roughly where the file is, and a stable number for the exact file would let a reader link every event about it and, with access to the filesystem, find its name. For `drop_event` there is no event. A relative path matches no rule in 1C and is redacted; its identity is withheld in the same way. There is no option in this design to write an identity for a redacted path.
9. **An identity is never hashed, truncated or masked.** It is written in full or it is absent with a reason. A hash of an inode number is the same identifier in another form.
10. **Unknown and withheld are different and both explicit.** The reasons are those of ADR-0031. A zero device or inode number is never written as an identity.
11. **Calls without a descriptor get no resolved identity.** A failed open returns no descriptor (`not_applicable`). `unlinkat`, `renameat` and `renameat2` name their targets by path only; mechanism A cannot resolve them, and their events stay as they are in 1C. The same holds for the path arguments of the DC-SEN-012 calls.
12. **Identity for read and write metadata (1E-3), if it is ever started,** uses the same fields and the same rule 8. A read or a write has no path, so the policy cannot be evaluated on the call itself. The collector therefore keeps, in memory only, a bounded table from identity to the policy decision of the last in-scope open that returned it. An identity with no entry is withheld: the counts are reported without it. The safe side is the default; losing an entry can only withhold, never disclose.

### DC-SEN-012 and DC-SEN-013: calls named as included or excluded

"Included" means this architecture gives the call a resolved identity. It schedules nothing.

| Register entry | Calls | Resolved identity in this architecture | Reason |
|---|---|---|---|
| Phase 1C (FR-SEN-024) | `openat`, `openat2`, successful | Included | The returned descriptor is resolved at exit |
| Phase 1C (FR-SEN-024) | `openat`, `openat2`, failed; `unlinkat`; `renameat`, `renameat2` | Excluded | No descriptor names the target. The requested path stays the only name |
| DC-SEN-012 | `truncate`, `linkat`, `symlinkat`, `mkdirat`, `mknodat`, `fchmodat`, `fchownat`, `utimensat` with a path | Excluded | The target is named by path only. Resolving it needs a hook where the kernel has already looked the path up (mechanisms B or C, one attach point per operation), which is not proposed |
| DC-SEN-012 | `ftruncate`, `fchmod`, `fchown`, `fallocate`, `utimensat` with a descriptor and no path | Included | The descriptor argument is resolved at entry (ADR-0031); rule 12 applies, because the call has no path |
| DC-SEN-012 | The directory descriptor of the `*at` calls, and the working directory for `AT_FDCWD` | Excluded for now | It could be resolved (ADR-0031 covers the descriptor). It is left out because a relative path is redacted by 1C, so by rule 8 the identity of its directory would be withheld in every case. It should be reconsidered together with any change to how relative paths are handled |
| DC-SEN-013 | `mmap` with a descriptor; `sendfile`, `splice`, `copy_file_range` | Included | Descriptor arguments, resolved at entry; rule 12 applies |
| DC-SEN-013 | `io_uring` | Excluded | ADR-0031. This includes opens made through `io_uring`, which Phase 1C does not see either |
| DC-SEN-012 | Legacy calls that exist on x86-64 only | Not assessed | x86-64 is compile-only and unverified (OD-05) |

## What this does for the DC-SEN-007 criteria

| Criterion (register, section 4) | With this design |
|---|---|
| Relative paths | The opened object is identified however the path was given. The relative path itself stays redacted, so by rule 8 its identity is withheld under the present policy |
| Directory descriptors | The same: the result of the open is identified; the directory is not (table above) |
| Symbolic links | The identity is that of the object the open reached, after the kernel followed the links. Two names with one identity, or one name with two identities over time, become visible where the policy writes them |
| Renames | The identity does not change when a file is renamed. The rename event itself carries no identity |
| Namespaces | The identity does not depend on the caller's mount namespace, root directory or bind mounts, where the requested path does. On a layered filesystem, as containers use, the identity is expected to be that of the layered filesystem and not of the underlying file; this is not verified and such filesystems are off the list of rule 6 until tested |
| Requested name, resolved identity, confidence kept apart | Rules 4, 5 and 10 |
| Redaction preserved | Rules 8, 9 and 12 |
| Unavailable fields recorded | Rule 10 and the reasons of ADR-0031; the generation is marked not available where the filesystem has none |

## Privileges and kernel requirements

| Item | Mechanism A (proposed) | Mechanism B (not proposed) | Mechanism C (not proposed) |
|---|---|---|---|
| Capabilities | CAP_BPF, CAP_PERFMON | Expected the same; to be established | Expected the same; to be established |
| Attach point | `tp_btf/sys_exit` (existing) | `security_file_open` by function entry or exit | LSM hook `file_open` |
| Stability of the attach point | The tracepoint and the system call numbers are long-standing; the system call interface is the kernel's stable boundary | An internal function. It can be renamed, inlined or given other arguments in any release | The LSM hook list is an internal kernel interface that changes less often than ordinary functions; it is still no stable boundary |
| Stability of what is read | Internal structures (`file`, `inode`, `super_block`), relocated by CO-RE; a missing field stops the load | The same structures | The same structures |
| Kernel configuration | BTF | BTF; BPF trampoline (on arm64: ftrace direct calls) | BTF; BPF trampoline; `CONFIG_BPF_LSM`; `bpf` among the active security modules |
| Change to the lab guest | None | None expected if the trampoline is available | A boot parameter. Not approved, and not asked for here |
| Kernel lockdown | As ADR-0031: the program does not load if kernel reads by BPF are forbidden | The same | The same |

## Expected overhead

Nothing has been measured. These are counts of work, not timings.

- **Mechanism A, per successful open of an in-scope task:** the reads of ADR-0031 for one slot, then about six more reads for the inode and its filesystem. No string is copied. Tasks out of scope and calls that are not decoded do no added work.
- **Record size:** an open record grows by roughly 24 to 32 bytes for the identity fields. The ring buffer then holds fewer records, and the loss under an open storm measured in 1C (DC-SEN-023) gets slightly worse. The amount has to be measured. The raw wire layout cannot take these fields without changing an existing record, so an implementing slice needs a new layout version by its own ADR (prompt 01e, section 10).
- **Collector memory for rule 12:** one bounded table, only if 1E-3 is built.
- **Mechanisms B and C, for comparison:** a program on every open of every task on the host, where A adds nothing to tasks out of scope; and a copy of a path of up to 4096 bytes for each in-scope open if the resolved path is read.

## Failure modes

| Failure | Effect | How it shows |
|---|---|---|
| A structure or field is missing on the running kernel | The program does not load | Hook group `failed` or capability `unsupported` |
| The descriptor could not be resolved | Identity unknown | The reasons and counters of ADR-0031 |
| Filesystem type not on the tested list | Identity unknown; object type and filesystem type reported | `unsupported_object` and its counter |
| Two different files share device and inode number on a listed filesystem | Two files would be taken for one | Prevented only by rule 6: a type is listed after a test that includes this case. Residual risk for a filesystem that behaves differently under conditions the test did not cover |
| An inode number is reused after a deletion | Two files at different times carry the same pair | The generation differs where maintained; where it is not available, the event says so and a consumer must not link across a deletion |
| The requested path is written in full, and a symbolic link leads to a file under a redacted area | The identity of a file in a redacted area is written, next to the allowed name that reached it | Not detected by the sensor, because it does not know the resolved path. Residual risk; see the privacy assessment |
| Shared descriptor table, descriptor replaced right after the open | The identity of another object could be read | `changed_during_call` or the `shared_table` mark (ADR-0031) |
| The policy table of rule 12 loses an entry | The identity is withheld for later reads and writes | `withheld_by_policy`; never a disclosure |
| A consumer treats the identity as proof of access to content | Misreading | The event states the method and what it proves (rule 5) |
| A compromised kernel or root | Can falsify every value read | Unchanged residual risk (threat model, section 10B.3) |

## Privacy assessment

**A resolved path against the requested path of Phase 1C.** The requested path is what the workload chose to say. A resolved path is what the system knows: the real location after links are followed, which shows directory names the workload never mentioned, the layout of the host and of other mounts, and the targets of links that someone else created. It would make the redaction rules more accurate, because a rule would be applied to where the file really is; it would also collect strictly more, and it needs mechanisms B or C. This design collects no resolved path. The benefit it gives up is named under the failure modes: a redaction rule can be bypassed for the identity (not for the path) by a link from an allowed place.

**Are inode and device numbers identifiers that need a policy?** Yes. The pair, with the generation, is a stable pseudonym of one file on one host. It is not derived from the name or the content, so it cannot be reversed by guessing, as a hash of a name can. But it links every event about the same file, across processes and across renames, and anyone who can read the filesystem's metadata can turn it into a name. It therefore has the sensitivity of the path it stands for, and it gets the same decision as that path (rule 8). The device number and the filesystem type say something about the host's storage layout; they are written only together with an identity.

**What redaction means for a resolved identity.** Redaction of a path removes the part of the name that identifies the file. An identity identifies the file exactly. So a redacted path and a written identity contradict each other, and the design does not allow the combination. Withholding is complete: no partial number, no hash, no stand-in (rule 9). The event still says that an identity existed and was withheld, so that a reader does not take the absence for a gap in collection.

**What is newly held in memory.** Between the kernel program and the normalizer, the identity exists unredacted in the ring buffer and in the loader's memory, as the requested path already does (threat model, section 10C.3). The policy table of rule 12 would hold identities and decisions, bounded, in the collector's memory only, never in an output. The hardening follow-up of 1C (no core dumps, no swap for these buffers) covers them as well.

**Shared files.** System files have the same identity in every workload on a host. That an in-scope process opened a common library is already visible from its requested path. An identity of a file in another tenant's area appears only in the events of a process that opened that file, and then only where the policy writes its path in full.

**What is not collected.** No name, no resolved path, no owner, no permissions, no size, no timestamps, no content, and nothing about tasks outside the allowlist.

## Alternatives considered

| Alternative | Why not proposed |
|---|---|
| Mechanism B: function entry hook on `security_file_open` | A new program type on a function without a stability guarantee, on the open path of every task on the host, depending on kernel options whose state in the lab is not established. Its two advantages (opens made through `io_uring` or by the kernel; the resolved path) are not asked for by any current requirement. First candidate if they ever are, because it needs no boot parameter |
| Mechanism C: BPF LSM `file_open` | Needs a boot parameter change that replaces the list of active security modules (a mistake there can switch another module off), may fail silently when the module is not active, and gives the sensor the technical ability to deny operations, which an observer must not have |
| Calling the kernel's path helper from the existing programs | Not allowed for this program type (Linux v6.8 source); the program would not load |
| Building the path in the program by walking from the file's directory entry up to the root | Possible with kernel reads, but it races with renames, does not cross mount points without reading further internal structures, costs many reads per open, and produces exactly the resolved path this design chooses not to collect |
| Resolving the requested path in the collector (`realpath`, `stat`) | The collector is in another mount namespace and has another root and other permissions than the workload; the answer would be about a different file, later in time |
| Reading `/proc/<pid>/fd/<n>` | Needs access to other users' processes, races with short-lived processes, returns a resolved path outside the redaction path |
| fanotify or the audit subsystem | Need CAP_SYS_ADMIN or audit capabilities; both exceed the privilege model of ADR-0014 |
| Writing an identity for redacted paths, to keep events linkable | Contradicts the redaction (privacy assessment). A deployment that needs it can write the path in full by policy, which is an explicit decision |
| A hash of the identity in place of the identity | The same identifier in another form; hashing is not redaction (constitution, section 8) |
| Reporting an identity on every filesystem | Wrong on filesystems where the pair is not unique or not trustworthy; rule 6 reports unknown until a type is tested |

## Consequences

### Positive

- An opened file is identified independently of how its path was given, with no new privilege, hook or kernel configuration.
- The requested path keeps its meaning; nothing that 1C reports is reinterpreted.
- The identity can never disclose more than the path policy already allows for the same event, except in the one named case of a link from an allowed place.
- Unknown, unsupported and withheld are three separate, counted states.
- The lab guest needs no change.

### Negative and risks

- No resolved path. An investigator learns that two names reached one object, not where that object is.
- Under the default policy most paths are written as a prefix only, so most events will carry no identity. The capability is useful mainly for the areas a deployment decides to write in full, such as a run's workspace.
- Unlinks, renames, failed opens and the path-only calls of DC-SEN-012 get no identity.
- Opens through `io_uring`, and by the kernel itself, are not seen.
- Until a filesystem type has been tested it gives no identity. Layered filesystems, which container runtimes use, are the important untested case and matter for Phase 4.
- The identity is a pseudonym valid for one host and one boot; correlation across hosts needs other evidence.
- Every statement about the lab kernel here is a reading of types and of the upstream source. Nothing has been compiled, verified by the kernel's verifier, loaded or attached.

## Facts and their status

Guest: `agentforge-lab`, `aarch64`, kernel `6.8.0-155-generic`. The guest was not contacted in this slice: no lab window was allocated and the virtual machine was not running.

| Fact | Status | Source or command |
|---|---|---|
| `file.f_inode`, `inode.i_ino`, `inode.i_sb`, `inode.i_mode`, `inode.i_generation`, `super_block.s_dev`, `super_block.s_magic` exist in the lab kernel's type information | Type-level indication only | Read on 2026-12-22, on the Mac, from the type header generated non-root in the lab on 2026-12-07 (kernel `6.8.0-155-generic`, `aarch64`; BTF SHA-256 `4857c5b6...e19f7c`, header SHA-256 `4b3b4ea0...4a0556`, recorded in [the Phase 1B evidence](../evidence/phase-1b/README.md)). Command: `awk '/^struct inode \{/,/^\};/' vmlinux.h`, and the same for `file` and `super_block` |
| The path helper is allowed only for iterators, sleepable LSM hooks and a fixed list of functions; `security_file_open` is on the function list and `file_open` among the sleepable hooks | Read from the upstream source, not from the lab | Linux v6.8, `kernel/trace/bpf_trace.c` (`bpf_d_path_allowed`, `btf_allowlist_d_path`) and `kernel/bpf/bpf_lsm.c` (`sleepable_lsm_hooks`). Ubuntu's kernel is built from a modified tree |
| On arm64, function entry programs need ftrace direct calls, selected only with two other ftrace options; without them the attach is refused | Read from the upstream source | Linux v6.8, `arch/arm64/Kconfig`, `kernel/bpf/trampoline.c` (`register_fentry`) |
| The lab kernel was built with ftrace direct calls | Type-level indication only: the type `ftrace_ops` in the lab header has the field `direct_call` | NOT RUN: `grep -E 'CONFIG_DYNAMIC_FTRACE_WITH_(DIRECT_CALLS\|CALL_OPS\|ARGS)=' /boot/config-$(uname -r)` |
| `security_file_open` exists as a function in the lab kernel's BTF | NOT RUN | `bpftool btf dump file /sys/kernel/btf/vmlinux format raw \| grep -w "FUNC 'security_file_open'"` |
| The lab kernel was built with `CONFIG_BPF_LSM` | Not established. The owner's privileged probe of Phase 0B reported the LSM program type as supported and the inode storage map as unavailable; the constitution records that this does not prove an active BPF LSM | NOT RUN: `grep -E 'CONFIG_BPF_LSM=\|CONFIG_LSM=' /boot/config-$(uname -r)` |
| `bpf` is among the active security modules of the guest | NOT RUN. Public reports say Ubuntu builds the module and does not activate it by default | `cat /sys/kernel/security/lsm; cat /proc/cmdline` |
| An LSM program attached while the module is inactive never runs | Public reports only | Not to be tested without Daniel's authorization: it needs a privileged load |
| Filesystem type of the guest's root | ext4, from the record of the lab recovery check, section 21.6 of [the Phase 1D evidence](../evidence/phase-1d/README.md) | Confirm with `findmnt -no FSTYPE /` (NOT RUN in this slice) |
| On which filesystem types device and inode number identify a file, and what a layered filesystem reports | NOT RUN | Needs an implementation and synthetic files in an authorized lab run |
| Cost per open, and the effect of the larger record on ring buffer loss | NOT RUN | Needs an implementation and the measurement of DC-SEN-020 |
| x86-64 | Unverified | No x86-64 environment is authorized (OD-05) |

The four commands marked NOT RUN that only read files are non-root and change nothing. They need a lab window allocated by the coordinating session. None of them is needed to decide this ADR; they matter only for mechanisms B and C.

## Follow-ups

- If accepted and an implementation is later scheduled: a new wire layout version and a new minor version of the file event contract with the optional identity field, each by its own ADR and approval; an older reader must never receive the new field (prompt 01e, section 10).
- The tested list of filesystem types, starting with the lab's root filesystem and a memory filesystem, using synthetic files: hard links, a rename, a deletion followed by a new file, a symbolic link from an allowed place to a redacted one, a relative open, an open through a directory descriptor.
- A layered filesystem test before Phase 4 relies on identities inside containers.
- A coverage report entry for the identity (per operation: attached, unsupported, not attempted) and counters for every unknown and withheld reason.
- The read-only lab checks above, when a window exists.
- Threat M-05 keeps its present mitigation until an implementation exists; this design, once built, would reduce it for opens whose path is written in full and leave it unchanged elsewhere.

## Owner decisions (2026-12-22)

Daniel accepted this ADR and ADR-0031 together on 2026-12-22, within the architectural and privacy design scope described in the owner decision report. The acceptance does not authorize implementation, additional privileges, new kernel hooks, laboratory execution, changes to production security policy, or any claim of complete filesystem coverage. It establishes the first of the three prerequisites of slice 1E-3 together with the other ADR, and nothing else.

| Decision | Outcome |
|---|---|
| Mechanism A, identity through the returned descriptor of an open (rule 1) | Accepted |
| No resolved path is collected; the function hook and BPF LSM stay recorded candidates only (rules 3 and 4) | Accepted. Neither candidate is authorized, and no boot parameter change is requested or approved |
| The identity fields of rule 2 (device, inode, generation, object type, filesystem type) | Accepted as an upper bound. Each field is approved again with the contract change |
| An identity is written only where the requested path is written in full, with no override; never hashed or masked (rules 8 to 10) | Accepted |
| An identity is reported only on tested filesystem types (rule 6); the scope of validity (rule 7); no identity for calls without a descriptor (rule 11) | Accepted. Validation of container and other relevant filesystems is a prerequisite of the applicable Phase 4B acceptance |
| The read-only lab checks for mechanisms B and C | Not authorized. No laboratory execution is authorized by this acceptance |

Two items of this ADR were not spelled out in the report the owner accepted. They were flagged to him before their acceptance was recorded, and he decided them later on 2026-12-22 (decision DEC-1D-162, recorded in coordination records not yet published). That decision does not independently authorize the implementation of 1E-3 or additional kernel privileges, and it does not change the decisions above.

1. **Rule 12, the bounded in-memory table from file identity to redaction decision.** Approved as a design direction, with withholding as the default. Unknown, ambiguous, expired or conflicting identity mappings must not result in unintended disclosure. The implementation plan must account for identity reuse, mapping invalidation, resource exhaustion and privacy-preserving failure behaviour.
2. **The calls table.** The calls named as included are retained as the **proposed coverage** of the design. They are not unconditional implementation commitments and do not silently expand an approved future slice. Three states are kept apart in every record: proposed coverage (this table), implemented coverage (code merged) and live-verified coverage (demonstrated on a kernel, with evidence). Today every call named as included is proposed coverage only. The exclusions (calls without a descriptor, the directory of a relative path, `io_uring`) are accepted as limitations and tracked.

Limitations the owner ordered to be tracked in the deferred capabilities register, with the severities and targets of the report: an identity written for a file in a redacted area through a link from an allowed place (DC-SEN-053); the untested filesystem types, layered filesystems included (DC-SEN-054); and the absence of a resolved identity for unlinks, renames, failed opens and calls that name their target by path only (DC-SEN-055). No claim of complete filesystem coverage may be made on the basis of this ADR.

## References

- Linux v6.8 source: `kernel/trace/bpf_trace.c`, `kernel/bpf/bpf_lsm.c`, `kernel/bpf/trampoline.c`, `arch/arm64/Kconfig`, `security/security.c` (https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/?h=v6.8). Read on 2026-12-22.
- The path helper for LSM and tracing programs: https://lore.kernel.org/lkml/20201112171907.373433-2-kpsingh@chromium.org/
- BPF trampoline on arm64: https://lwn.net/Articles/900453/ ; ftrace direct calls on arm64: https://lore.kernel.org/lkml/20230403113552.2857693-1-revest@chromium.org/T/
- Ubuntu and the BPF security module: https://bugs.launchpad.net/ubuntu/+source/linux/+bug/2054810
- [Phase 1E prompt](../../prompts/01e-extended-file-network-telemetry.md), sections 7, 8, 10 and 11; [deferred capabilities register](../planning/deferred-capabilities.md), DC-SEN-007, DC-SEN-012, DC-SEN-013; [threat model](../security/threat-model.md), sections 10B and 10C.
