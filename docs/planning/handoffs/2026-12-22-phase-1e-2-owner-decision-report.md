# Owner decision report: Phase 1E-2, ADR-0031 and ADR-0032

| Field | Value |
|---|---|
| For | Daniel Amoako Kodua, for his decision on the two ADRs |
| From | The Phase 1E-2 session (Session 3's slot), 2026-12-22 |
| Branch and state | `docs/1e-2-design`, local, not pushed. Documents only |
| Decides | Nothing. It summarizes [ADR-0031](../../adr/ADR-0031-descriptor-identity.md) and [ADR-0032](../../adr/ADR-0032-resolved-file-identity.md); where this report and an ADR differ, the ADR is the record |
| Outcome | Daniel decided on 2026-12-22 after reading this report. The decisions are recorded in the two ADRs ("Owner decisions") and in section 13 of the [1E-2 handoff](2026-12-22-phase-1e-2-design.md). This report is kept as written |
| Basis | No code exists for either ADR. Nothing was compiled, loaded, attached or measured. The lab was not contacted. Facts about the lab kernel are readings of its saved type information or of the upstream Linux v6.8 source |

## 1. The two decisions in one paragraph

Phase 1C reports which path a process asked to open. It cannot say which file the kernel actually opened, and it cannot follow what a process later does with the descriptor it got back. ADR-0031 proposes how the sensor learns what a descriptor number refers to. ADR-0032 proposes how it identifies the file behind an open. Both use the two system call hooks the sensor already has, with no new privilege and no kernel setting. I recommend accepting both. Accepting them authorizes no implementation: it meets one of the three conditions of slice 1E-3 and nothing else.

## 1A. The package under five headings

The coordinating session records your request for one decision package that separates five things. This table gives each of them for both ADRs; sections 2 to 6 hold the detail.

| Heading | ADR-0031, descriptor identity | ADR-0032, resolved file identity | Detail |
|---|---|---|---|
| Architectural decisions | No copy of any descriptor table. Each use is resolved from the kernel's own table in the existing hooks. The number is a label. A shared table is marked on the record. Descriptor operations are not reported | The identity is read through the descriptor an open returns: device, inode, generation, object type, filesystem type. No resolved path. Only tested filesystem types. The 1C requested path is unchanged | Sections 2 and 3 |
| Privacy implications | No new reported field. One slot is read per call, in-scope processes only. The sensor never holds a list of a process's open files | Device and inode are identifiers. An identity is written only where the full requested path is written, never hashed or masked. No resolved path, name, owner, size or content | Sections 2 and 3 |
| Implementation requirements | None now. If scheduled: more reads in the two existing kernel programs, a new wire layout version, contract fields, counters, lab tests starting with the kernel verifier | None now. If scheduled: about six more reads per open, a new wire layout and contract version, the redaction step extended, the tested filesystem list, lab tests with synthetic files | Sections 2 and 3 |
| Deferred risks | Limitations 1, 2, 3 and 10; limitations 8 and 9 apply to both | Limitations 4, 5, 6 and 7 | Section 4 |
| Recommended dispositions | Accept | Accept. Register entries for limitations 1, 3, 4, 5, 6 and 10; notes for 2, 7 and 8; none for 9 | Section 6 |

## 2. ADR-0031: descriptor identity

**The problem.** A read or a write names its target by a small number, the descriptor. The number is only an index into a table that belongs to the process, and the kernel reuses a number as soon as it is closed. Two reads on "descriptor 3" a second apart can be two different files. Phase 1C therefore does not carry descriptor numbers at all (DEC-1C-11). Without a way to resolve a number, read and write metadata (FR-SEN-032) cannot be attributed to anything.

**The proposed architecture.** Keep no copy of any descriptor table. At each decoded call of an in-scope process, the existing hook reads the one slot the call names in the calling task's own table, and through it the file object. Nothing is remembered between calls. The number is a label on the record, never an identity. If threads share the table, the record is marked `shared_table`, and a slot that changes during the call gives an explicit "unknown" with its reason.

**What it enables in AgentForge.**

- The precondition for read and write metadata per file (1E-3), which is what lets an investigation say "this agent process wrote to this file" and not only "it opened a path".
- The resolved file identity of ADR-0032, which uses the same primitive.
- Correct handling, with no extra mechanism, of descriptors that are inherited, duplicated, passed between processes or were open before the sensor started.

**What implementation it would need, if later scheduled.**

- Kernel programs: additional reads of kernel bookkeeping in the two existing syscall programs; the pending-call entry grows by the identity fields; a counter for each "unknown" reason.
- Userspace: a new wire layout version with its parser, normalizer and mock support; new contract fields; coverage report entries.
- Tests: portable parser, normalizer and contract tests; in the lab, first that the kernel's verifier accepts the reads, then exclusive and shared tables, number reuse, `dup`, `fork`, `exec`, a passed descriptor, an empty slot and a slot replaced during a call, with synthetic files.
- For read and write metadata itself (1E-3): the decoding of the read and write calls and a counting table that userspace empties without losing counts. That table is not designed yet.

**Security and digital forensic implications.**

- No new privilege, hook, program type or kernel setting, so no new attack surface on the host.
- Correct under record loss. A design that mirrors the table from events becomes silently wrong after one lost "close"; the lab lost 91 % of records in a burst (DC-SEN-023). This design cannot go wrong that way.
- Kernel addresses never leave the kernel program.
- The programs read internal kernel structures. If a kernel changes them, the program fails to load and the capability is reported as unsupported; it does not read something else.
- For an investigator: the identity is what the sensor observed at the call, with the method stated. It is not proof that content was accessed, and with a shared table it is not proof of which object the kernel used.

**Privacy and data collection implications.** The ADR adds no reported field by itself. It reads one slot per call, for in-scope processes only, and never the content or a path. Not keeping a table means the sensor never holds a list of everything a process has open. Descriptor passing between processes, which can reveal relationships between workloads, stays out of the collection.

**Alternatives considered.**

| Alternative | Why not |
|---|---|
| A copy of each table in userspace, built from events | Wrong after any lost record; blind to descriptors opened earlier and to passed descriptors |
| A copy of each table in a kernel map | Needs a hook for every way a table changes and a copy on every `fork`; wrong wherever a path is missed |
| Hooks on the kernel functions that handle the file object | Exact, and would also cover `io_uring`. But a new program type on internal functions, on the read and write path of every process on the host, depending on kernel options not established in the lab. Kept as the documented upgrade |
| A kernel iterator over open files, or reading `/proc` | Not at the moment of the call; broader collection; `/proc` needs more privilege |

**Trade-offs and residual risks.**

- In a multi-threaded process the identity is not guaranteed to be the one the kernel used. The record says so.
- Close, dup and descriptor passing are not reported. The sensor cannot show that two processes share one open file, or when a file was closed.
- `io_uring` file access stays unobserved, and a workload can use it to avoid read and write reporting.
- Everything rests on a reading of types and source. The first lab test of an implementation could still fail.

**Recommended decision.** Accept, with the four sub-decisions as recommended in the ADR: no shadow table; report a shared-table identity with a mark; keep descriptor operations unreported; count `io_uring_setup` calls as a coverage indicator in principle.

**What approving or deferring blocks.**

| If you | Effect |
|---|---|
| Accept | One half of the first 1E-3 condition is met (the other half is ADR-0032). Nothing is scheduled or authorized |
| Defer | 1E-3 stays blocked. Nothing else waits: not 1E-1, not 1D-P, not the Phase 1 gate (its criteria name no 1E capability), not Phase 2 |
| Reject | DC-SEN-005 returns to "deferred pending review" and needs another design. The function-hook alternative would be the next candidate and needs a lab evaluation you would have to authorize |

## 3. ADR-0032: resolved file identity

**The problem.** The path in a 1C file event is what the process asked for. A symbolic link, `..`, a relative path, a rename by another process or a changed buffer can make it differ from the file the kernel opened (threat M-05). An investigator cannot tell from the sensor whether two names were the same file, or whether one name pointed to two different files over time.

**The proposed architecture.** When a successful open returns, read the file behind the returned descriptor (by ADR-0031) and take five values: device, inode number, inode generation, object type and filesystem type. That set is the resolved identity. No resolved path is collected. The identity is written only where the redaction policy already writes the requested path in full, and only on filesystem types that an authorized lab run has tested. The requested path of 1C stays exactly as it is.

**What it enables in AgentForge.**

- Linking events about the same file across processes, names and renames, within one host and one boot.
- Detecting that two names reached one object, or that one name led to different objects at different times (a replaced file, a link swapped under a process).
- A file identity for read and write metadata, if 1E-3 is ever built.
- Later, in the forensic plane, joining sensor events to build artifacts by file, where the policy writes them.

**What implementation it would need, if later scheduled.**

- Kernel program: about six more reads at the end of an in-scope open.
- A new wire layout version and a new minor version of the file event contract with an optional identity field, each by its own ADR and approval; older readers must never receive the new field.
- The redaction step in the normalizer extended so that the identity follows the path decision.
- The list of tested filesystem types, a coverage report entry, counters for every unknown and withheld reason.
- Lab tests with synthetic files: hard links, a rename, a deletion followed by a new file, a link from an allowed place to a redacted one, a relative open, an open through a directory descriptor; and a layered filesystem before containers rely on it.

**Security and digital forensic implications.**

- No new privilege, hook or kernel setting. BPF LSM is not requested; the lab needs no change.
- It reduces threat M-05 for opens whose path is written in full, and leaves it unchanged elsewhere.
- The identity is a statement about one host and one boot. It is not comparable across hosts, and the sensor never claims that it is.
- It proves which object the returned descriptor referred to. It does not prove that the path named that object before or after, or that anything was read.
- On a filesystem where the two numbers do not identify a file, a wrong link between two files would be worse than no identity. This is why untested filesystem types give "unknown".

**Privacy and data collection implications.**

- Device and inode numbers are identifiers and need a policy. Together they are a stable pseudonym of one file: they link every event about it, and anyone who can read the filesystem can turn them into a name.
- The proposal therefore gives the identity the same decision as the path it stands for. A redacted path with a written identity would contradict itself, and the design does not allow it. An identity is never hashed or masked: it is written in full or absent with a reason.
- No resolved path is collected. A resolved path would show the real location, including directory names the workload never mentioned.
- Not collected at all: name, owner, permissions, size, timestamps, content.

**Alternatives considered.**

| Alternative | Why not |
|---|---|
| A function hook on the kernel's open path | Would also give the resolved path and see opens through `io_uring`. New program type, internal function, a program on every open of every process, kernel options not established in the lab. First candidate if a resolved path is ever required |
| BPF LSM | Needs a boot parameter that replaces the list of active security modules, may fail silently when the module is not active, and gives the sensor the technical ability to deny operations |
| Resolving the path in the collector, or reading `/proc` | Wrong namespace, wrong time, more privilege, outside the redaction path |
| fanotify or the audit subsystem | Need capabilities beyond the approved privilege model |
| Writing an identity for redacted paths, or a hash of it | Contradicts the redaction; a hash is the same identifier |

**Trade-offs and residual risks.**

- Under the default policy most paths are written as a prefix only, so most events would carry no identity. The capability is useful mainly where a deployment writes paths in full, such as a run's workspace.
- A symbolic link from an allowed place to a file in a redacted area causes that file's identity to be written. The sensor cannot detect this without a resolved path.
- Unlinks, renames, failed opens and calls that name their target by path only get no identity.
- No identity on any filesystem type until it has been tested; layered filesystems are the important open case for Phase 4.

**Recommended decision.** Accept, with the sub-decisions as recommended in the ADR: identity through the returned descriptor; no resolved path; the five fields as an upper bound; identity only where the full path is written, with no override; identity only on tested filesystem types.

**What approving or deferring blocks.**

| If you | Effect |
|---|---|
| Accept | The other half of the first 1E-3 condition is met. No field, contract or code is approved by it |
| Defer | 1E-3 stays blocked. Threat M-05 keeps its present mitigation (the event says the path is unresolved). No other phase waits |
| Reject | DC-SEN-007 returns to "deferred pending review". The remaining candidates both need new approvals, and one of them a boot parameter change |

The two ADRs can be decided separately, but ADR-0032 depends on ADR-0031: accepting ADR-0032 alone would approve an identity with no approved way to reach it.

## 4. The ten limitations without a register ID

They exist only on paper until something is implemented. Severity uses the register's scale. "Affects" names where the limitation matters once the capability is built: research validity (what a study of the sensor may claim), development (it blocks or shapes later work), production (a deployed system behaves differently because of it), release readiness (it must be closed or documented before a release).

| # | Limitation | Severity | Tracking owner | Target | Affects | Recommended tracking |
|---|---|---|---|---|---|---|
| 1 | Shared descriptor table: the identity read may not be the one the kernel used | Medium | Native and eBPF engineering; security | The slice that implements identity; shown to investigators in Phase 8 | Research validity: yes, attribution claims must state it. Production: yes. Development: no. Release: a documented limit | Own register entry |
| 2 | Close, dup and descriptor passing are not reported | Low | Architecture; product owner | A future coverage review, with no phase | Research validity: a coverage statement only. Production: minor. Others: no | A note under DC-SEN-005, no new entry |
| 3 | `io_uring`: file access and opens through it are unobserved, so a workload can avoid reporting; a usage counter is proposed | High | Native and eBPF engineering; security | The counter with the next sensor slice that is approved; a runtime rule on `io_uring` in sandboxes to be decided in Phase 4A | Research validity: yes. Production: yes. Release: yes, as a stated coverage limit. Development: shapes Phase 4 | Own register entry, linked to DC-SEN-013 |
| 4 | A link from an allowed place can cause an identity to be written for a file in a redacted area | Medium | Security and privacy | The slice that implements identity (a test), and the privacy review of Phase 13 | Production: yes (privacy). Release: yes, as a documented limit. Research validity: no. Development: no | Own register entry |
| 5 | No filesystem type is tested yet; layered filesystems, which containers use, are untested | High | Native and eBPF engineering; runtime engineering | The lab's own filesystem with the implementing slice; a layered filesystem before the Phase 4B gate | Development: yes, Phase 4 cannot rely on identities. Production: yes. Research validity: yes for any experiment inside containers. Release: yes | Own register entry |
| 6 | Unlinks, renames, failed opens and path-only calls get no resolved identity | Medium | Architecture; forensics engineering | With the review of DC-SEN-012 | Research validity: yes, a deletion cannot be tied to an object. Production: yes. Development: no. Release: a documented limit | Own register entry, linked to DC-SEN-012 |
| 7 | The directory that anchors a relative path is not identified | Low | Architecture | With any change to how relative paths are redacted | Little in any dimension while relative paths are redacted | A note under DC-SEN-012 |
| 8 | The x86-64 legacy call forms are not assessed | Medium | Native and eBPF engineering | The x86-64 validation of Phase 1D-P (OD-05) | Production and release: yes, x86-64 is the usual server architecture. Research validity: only for claims about x86-64. Development: no | Under OD-05, no new entry |
| 9 | The two rejected alternatives were not checked in the lab | Low | Coordinating session | The next lab window that exists for another reason | None. It only keeps the record of the alternatives factual | The handoff is enough |
| 10 | The counting table of 1E-3 is not designed: how userspace empties it without losing counts | High, for 1E-3 only | Native and eBPF engineering | The plan of 1E-3, before any code | Development: yes, it blocks 1E-3. Research validity: yes, loss accounting claims depend on it. Production and release: only if 1E-3 is built | Own register entry, linked to DC-SEN-003 and DC-SEN-004 |

These are recommendations. Identifiers are assigned by the coordinating session, and the register changes only by your decision.

## 5. Phase 1E as a whole

| Slice | What it is | State on 2026-12-22 | What exists | What remains | Laboratory validation needed |
|---|---|---|---|---|---|
| 1E-1 | Inbound TCP accept, UDP connect, the result of `connect` (FR-SEN-029 to FR-SEN-031; DC-SEN-001, DC-SEN-002, DC-SEN-006) | Planned, not started. It waits for the integrated delivery baseline of Phase 1D-P (slice 1D-P.3) and your review of it (DEC-1D-34), and for your instruction to start | The requirements in the SRS; wire record types 35 and 36, reserved in 1C and rejected by the parser; the not-observed coverage keys; the prompt. No ADR, no code, no branch | Its ADR, accepted before any kernel load; wire layout, parser, normalizer; a new version of the network contract; kernel programs and loader; lab workload and checker; evidence | Yes. Live runs typed by you: the full run twice, an overflow run, the Phase 1B and 1C regression runs; x86-64 compile-only |
| 1E-2 | Architecture for descriptor identity and resolved file identity (DC-SEN-005, DC-SEN-007; DC-SEN-012 and DC-SEN-013 named) | At its stop point. Design only | ADR-0031 and ADR-0032, Proposed; the register, traceability and threat model notes; the handoff; this report | Your decision on each ADR; then, by the coordinating session, the decision records, the ADR index rows and the publication of the branch | None to decide. Six optional read-only checks are listed in the handoff, section 6 |
| 1E-3 | Read and write metadata per file (FR-SEN-032; DC-SEN-003, DC-SEN-004) | Conditional, not scheduled. No plan of its own yet | Nothing beyond the two proposed ADRs and three rules for its counting table | All three conditions, each confirmed by you: the 1E-2 architecture accepted (pending); the hook overhead measured with a recorded method (DC-SEN-020), not done; a privacy review of the fields, not done. Also the delivery capacity (DC-SEN-023) known. Then its own plan, design and implementation | Yes, extensively: the overhead measurement with the 1D-P capacity harness; verifier acceptance; the identity tests of ADR-0031 and ADR-0032; reconciliation under load |

Summary by kind:

- **Implemented in Phase 1E:** nothing. No 1E code exists on any branch.
- **Design only:** 1E-2, the two ADRs.
- **Remains:** all of 1E-1; your two ADR decisions; all of 1E-3 if its conditions are ever lifted.
- **Needs the laboratory:** the live validation of 1E-1; the overhead measurement that 1E-3 depends on; every implementation test of the two identity designs. Nothing in 1E-2 as it stands.
- **Excluded from all of 1E:** file content, buffers, payloads, TLS content, DNS names, HTTP metadata, unconnected UDP, Unix, raw and packet sockets, 32-bit calls, the exec file name, and any new privilege, hook type or kernel setting without its own approval.

Phase 1E is not part of the Phase 1 gate, and Phase 2 does not depend on it (DEC-1C-27).

## 6. What I need from you

| # | Decision | Recommendation |
|---|---|---|
| 1 | ADR-0031 | Accept |
| 2 | ADR-0032 | Accept |
| 3 | Which of the ten limitations get register entries | Entries for 1, 3, 4, 5, 6 and 10; notes for 2, 7 and 8; none for 9 |
| 4 | A read-only lab window for the six optional checks | Not needed now |
| 5 | Publication of `docs/1e-2-design` | With the coordinating session, when you decide; nothing depends on it yet |
