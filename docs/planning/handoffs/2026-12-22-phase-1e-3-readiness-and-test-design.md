# Phase 1E-3 readiness: dependencies and test design for descriptor and file identity

| Field | Value |
|---|---|
| From | The Phase 1E-2 session, 2026-12-22 |
| To | Daniel, the coordinating session, and any session that later plans slice 1E-3 or implements a file identity |
| Status | **Preparation only.** Slice 1E-3 is conditional and not scheduled. This note starts nothing, authorizes nothing, and contains no code, no fixture and no contract. It is not the implementation plan the owner requires; that plan is written and reviewed separately when the prerequisites hold |
| Basis | [ADR-0031](../../adr/ADR-0031-descriptor-identity.md) and [ADR-0032](../../adr/ADR-0032-resolved-file-identity.md), accepted on 2026-12-22 within their architectural and privacy design scope; [prompt 01e](../../../prompts/01e-extended-file-network-telemetry.md) |
| Not run | Nothing in this note was executed. Every test below is a design |

## 1. What 1E-3 depends on

| # | Prerequisite | Source | State on 2026-12-22 | What closes it |
|---|---|---|---|---|
| P1 | The 1E-2 architecture is accepted | Prompt 01e section 7; FR-SEN-032 | **Met**, within the design scope. The three commitments flagged in the ADRs were decided by the owner later on 2026-12-22 (DEC-1D-162, recorded in coordination records not yet published; their "Owner decisions" sections); they set requirements for the plan and authorize no implementation | Nothing further |
| P2 | The overhead of the syscall hooks is measured in the lab with a recorded method, and a budget is derived from it | Prompt 01e section 7; DC-SEN-020; DEC-1D-34 (the measurement uses the approved 1D-P capacity harness, with comparative regression tests) | Not met. The harness is Phase 1D-P work in progress | A recorded lab measurement of the existing hooks, in-scope and out-of-scope tasks, and an owner-approved budget |
| P3 | A privacy review of the fields | Prompt 01e section 7 | Not done. The privacy assessments of the two ADRs are input to it, not the review | A review of the exact field list of the 1E-3 plan, confirmed by the owner |
| P4 | The delivery capacity of the sensor is known | Prompt 01e section 14; DC-SEN-023 | Not met for this purpose: 1E-3's plan has to state its record rate against a measured capacity | The integrated delivery baseline of Phase 1D-P |
| P5 | The counting design | DC-SEN-056; owner decision of 2026-12-22 | Not designed. It blocks implementation readiness | Section 4 below is the problem statement; the design belongs to the 1E-3 plan |
| P6 | A separately reviewed implementation plan | Owner decision of 2026-12-22 | Not written | Written when P1 to P5 hold, reviewed, approved by the owner |
| P7 | A new raw wire layout version and a new minor version of the file event contract, each with its own approval | Prompt 01e section 10; ADR-0032, expected overhead | Not started | ADRs and approvals in the implementing slice |
| P8 | The filesystem types on which an identity is reported | ADR-0032 rule 6; DC-SEN-054 | None tested | Section 3, tests F11 and F12, in an authorized lab run |
| P9 | A lab window and privileged runs typed by the owner | Constitution section 4; prompt 01e section 6 | Not allocated | The coordinating session and the owner |

```mermaid
flowchart LR
  P1["P1 architecture accepted"] --> P6["P6 reviewed implementation plan"]
  P2["P2 hook overhead measured, budget"] --> P6
  P3["P3 privacy review of fields"] --> P6
  P4["P4 delivery capacity known"] --> P6
  P5["P5 counting design"] --> P6
  DP["Phase 1D-P capacity harness and baseline"] --> P2
  DP --> P4
  P6 -->|"owner approval"| IMP["1E-3 implementation"]
  P7["P7 wire layout and contract versions"] --> IMP
  P9["P9 lab window"] --> IMP
  IMP --> P8["P8 filesystem validation"]
```

P2 and P4 both wait on Phase 1D-P. Nothing in this note can be brought forward ahead of it except writing: the test design below, and the problem statement of section 4.

Slice 1E-1 is independent of all of this. It waits for the 1D-P.3 baseline and the owner's review (DEC-1D-34), and is neither started nor changed here.

## 2. Test design for descriptor identity (ADR-0031)

"Portable" tests run on the Mac and in CI against the mock source. "Lab" tests need the Linux guest; "privileged" ones load programs and are typed by the owner. All files are synthetic and created by the test workload inside its own directory.

### 2.1 Portable

| ID | Test | Expected | Shows |
|---|---|---|---|
| D-P1 | The parser accepts a record of the new layout with an identity, and one with each unknown reason | Accepted; each reason maps to its contract value | The layout and the reasons are decodable |
| D-P2 | The parser rejects a record whose identity is present and zero, or whose reason is outside the defined set | Rejected with a typed error | A zero identity cannot reach an output |
| D-P3 | Contract validation of every fixture in C++ and TypeScript | Equal results | The two validators agree |
| D-P4 | An older contract version is negotiated | No new field is emitted | An older reader is never given the new field |
| D-P5 | Counter reconciliation with identities resolved, unknown for each reason, and withheld | The identity counters sum to the decoded calls | NFR-SEN-011 holds for the new counters |
| D-P6 | Search of every output of a mock run for a value shaped like a kernel address | None | No output field can carry one (a structural check; it does not prove the kernel program) |

### 2.2 Lab

| ID | Privileged | Setup | Expected | Shows, and what it does not show |
|---|---|---|---|---|
| D-L1 | Yes | Load the programs with the reads of ADR-0031 | The kernel's verifier accepts them. If it does not, the diagnostic output is kept and the program is corrected; privileges are not broadened | The first open fact of the design. Nothing about other kernels |
| D-L2 | Yes | One thread opens a file, reads, closes | The identity on the read equals what the workload's own `fstat` printed; table marked exclusive | The basic read path |
| D-L3 | Yes | Open A, close, open B so that it gets the same number, read | The read carries B's identity | Number reuse leaves no stale mapping |
| D-L4 | Yes | `dup` and `dup2` of one descriptor, a read on each number | The same identity on both | Duplicates resolve correctly. It does not show that they share one description: the design does not report that |
| D-L5 | Yes | `fork`, the child reads an inherited descriptor | The child's process key, the parent's identity | Inheritance needs no tracking |
| D-L6 | Yes | `exec` with one inherited descriptor and one close-on-exec descriptor; the new program reads both | The first resolves; the second call fails with `EBADF` and gives `slot_empty` | The kernel's table is the source of truth across `exec` |
| D-L7 | Yes | One in-scope process passes a descriptor to another over a Unix socket; the receiver reads | The receiver's read resolves to the same identity; no event for the passing | Passing needs no tracking, and stays unobserved |
| D-L8 | Yes | The workload opens a file, then the sensor attaches, then the workload reads | Resolved | Descriptors older than the sensor are covered |
| D-L9 | Yes | Two threads, one table, each reads its own descriptor | Resolved, marked `shared_table` | The mark is set |
| D-L10 | Yes | Thread A blocks in a read on a FIFO; thread B replaces that number with `dup2`; a writer then releases A | `changed_during_call` on A's read, and its counter | A change during a call is caught. A replacement that is undone before the call returns is not, by design (DC-SEN-051) |
| D-L11 | Yes | A read on a closed number, on a number far beyond the table, on a negative number | `slot_empty`; the result field shows `EBADF` | Bounds handling |
| D-L12 | Yes | The same workload outside the allowlisted cgroup | No event and no identity read (a counter stays at zero) | Scope is enforced before any read |
| D-L13 | Yes | Reads on a pipe, a socket and a character device | The object type only; `unsupported_object` | No file identity is invented for non-files |
| D-L14 | Yes | The workload reads a file through `io_uring` | No read event. If the counter is approved: it increases, and the coverage report says an in-scope process used `io_uring` | The gap is visible, not closed (DC-SEN-052) |
| D-L15 | Yes | A burst that overruns the ring buffer, followed by D-L3 | Loss is counted and reconciles; the later identity is still correct | Correctness does not depend on delivery |
| D-L16 | Yes | Random markers in file content and in a buffer that is written | The markers appear in no output | No content is read |
| D-L17 | Yes | Detach | No program, map or link is left | Cleanup |
| D-L18 | No | Compile for x86-64 in CI | Compiles | Compile-only; no live claim for x86-64 (OD-05) |

## 3. Test design for file identity (ADR-0032)

| ID | Privileged | Setup | Expected | Shows, and what it does not show |
|---|---|---|---|---|
| F1 | Yes | Open a file by an absolute path that the policy writes in full | The identity equals the workload's own `fstat` output (device, inode); object type regular | The basic case |
| F2 | Yes | Two hard links to one file, opened by each name | One identity, two requested paths | Two names, one object |
| F3 | Yes | Open, close, rename the file, open by the new name | The same identity | Identity survives a rename. The rename event itself carries none (DC-SEN-055) |
| F4 | Yes | Delete the file, create a new one with the same name, open | Record what the filesystem does: a new inode number, or the same number with another generation, or the same pair | Whether the pair with the generation separates the two files on this filesystem. The result decides what the event may say |
| F5 | Yes | A symbolic link whose name and target are both written in full | The identity of the target | Links are followed by the kernel, not by the sensor |
| F6 | Yes | A symbolic link from a place written in full to a file under a redacted prefix | The identity of the redacted file **is written**. The test records this as the known limit DC-SEN-053; it must be labelled so and never reported as protection | The limit exists as documented |
| F7 | Yes | Open under a `prefix_only` rule, and under a `drop_event` rule | `withheld_by_policy` and its counter; no event | The identity follows the path decision |
| F8 | Yes | Open by a relative path, and through a directory descriptor | The path is redacted as in 1C; the identity is withheld | Rule 8 for relative paths |
| F9 | Yes | A failed open; an open with `O_PATH`; an unnamed temporary file; a directory | `not_applicable` for the failure; the others resolve with their object type | The edges of "an open returned a descriptor" |
| F10 | Yes | Open a file on a filesystem type that is not on the tested list | `unsupported_object` with the filesystem type; no identity | Untested types give no identity |
| F11 | Yes | Qualification of one filesystem type: many files, each opened once | As many distinct pairs as files; each equal to `fstat`; where the filesystem has sub-volumes or snapshots, the same check across them | Whether the type may go on the list. A type passes only for the configurations tested |
| F12 | Yes | A layered filesystem as a container runtime mounts it: the same lower file reached through two mounts, and a file copied up by a write | Record which identities appear and whether they are stable | What an identity means inside a container. This is the prerequisite of the applicable Phase 4B acceptance (DC-SEN-054) |
| F13 | No | Review of every output and fixture | No identity of zero, no hashed or shortened identity | Rules 9 and 10 |

### 3.1 The table from identity to redaction decision (ADR-0032 rule 12)

The owner approved this table as a design direction with withholding as the default. An unknown, ambiguous, expired or conflicting mapping must not result in unintended disclosure, and the plan must account for identity reuse, mapping invalidation, resource exhaustion and privacy-preserving failure behaviour. Tests the plan needs, all on synthetic files:

| ID | Privileged | Setup | Expected | Shows |
|---|---|---|---|---|
| R1 | No | A read on an identity with no entry | Withheld, counted | Unknown gives no disclosure |
| R2 | No | The same identity opened once under a rule that writes the path in full and once under a redacted rule (two hard links) | Withheld for both from then on, counted as conflicting | A conflict is never resolved towards disclosure |
| R3 | Yes | A file under a full-path rule is deleted; a new file under a redacted prefix receives the same device and inode | The read on the new file is withheld | Identity reuse does not carry an old decision over |
| R4 | No | An entry from before a restart of the collector, a new boot identity, or past its configured lifetime | Withheld | An expired mapping is not used |
| R5 | No | The table is full and a new identity arrives | The new identity, and any entry removed to make room, give withheld; an exhaustion counter increases; memory does not grow | Exhaustion fails towards withholding |
| R6 | No | An injected failure of the lookup or of the insert | Withheld, counted; the event is still delivered without an identity | A failure never defaults to writing |
| R7 | Yes | A policy reload that turns a full-path rule into a redacted one while descriptors are open | Reads after the reload are withheld | Invalidation follows the policy |

A comparison with `fstat` is made by the workload on its own descriptor and printed into its manifest; the checker compares manifest and events. The sensor never calls `stat`.

**Coverage states.** By owner decision the calls that the two ADRs name as included are proposed coverage. Every test report keeps three states apart: proposed (named in an ADR), implemented (code merged) and live-verified (demonstrated on a named kernel with evidence). A call moves to the next state only with the record that shows it.

Nothing in these tests supports a claim of complete filesystem coverage. Each result holds for one kernel, one architecture and the filesystem configurations that were run.

## 4. The counting design: problem statement (DC-SEN-056)

This section states the problem and what any design has to pass. It proposes no design; the owner's decision makes the design part of the separately reviewed 1E-3 plan.

**What has to be counted.** For each in-scope process and file identity: the number of read and of write operations, requested and completed bytes if those fields are approved, and the first and last time. One record per call is excluded by volume: reads and writes are the most frequent calls of a host, and the ring buffer already lost 91 % of records in a burst of opens (DC-SEN-023).

**Why it is hard.**

1. The table lives in the kernel and has a fixed size. Something must happen when it is full, and it must not be the silent loss of counts.
2. Userspace has to take the counts out at intervals. A program can add to an entry at the same moment that userspace reads and removes it; that increment is then lost unless the design prevents it.
3. The key must identify the file and not a memory address that the kernel reuses.
4. Whatever happens, the totals must reconcile (NFR-SEN-011): per-file counts plus counted overflow equals decoded operations.

**Candidates to evaluate in the plan.** Two tables that swap roles, so that userspace only ever empties the one no program writes to; per-CPU entries summed by userspace; a record sent when an entry has to make room; no aggregation at all, with reporting limited to write-intent descriptors. Each has a cost that has to be stated: the swap needs a way to know that no program still writes to the old table; per-CPU tables multiply memory; records on eviction bring back the ring buffer limit; per-call records bring back the volume.

**The test any design has to pass.** A workload performs a known number of reads and writes on known files while userspace empties the table as often as it can, with the table sized so small that it overflows. Afterwards: the per-file counts plus the overflow count equal the known numbers exactly, in every run, on every CPU count the lab offers. A design that cannot pass this is not built.

**The owner's requirements (DEC-1D-162, 2026-12-22).** Five are mandatory for the design and for its acceptance: no silent eviction of accumulated counts; explicit and observable overflow accounting; no lost increments during collection and draining; bounded resource consumption; honest reporting of incomplete measurements. Aggregation per process and file identity is the preferred direction, subject to validation of correctness, resource consumption, identity stability and concurrency. If the guarantees cannot be demonstrated, the capability stays unverified.

The test above covers the first three. The other two add:

- **Bounded resources.** The memory of the table and of the userspace side is fixed by configuration, stated in the capability report and measured in the lab run; no workload makes it grow.
- **Incomplete measurements.** Whenever the overflow count of an interval is not zero, or a drain failed, the output marks that interval as incomplete. No report, summary or fixture presents per-file counts of such an interval as complete, and a test asserts the mark.
- **Identity stability and concurrency.** The aggregation key is validated with the reuse cases of section 3 (F3, F4) and with writers on every CPU the lab offers during the drain.

## 5. What needs the laboratory, privilege or approval

| Activity | Lab | Privileged | Approval needed first |
|---|---|---|---|
| P2, the overhead of the existing hooks | Yes | Yes | A lab window; the 1D-P harness |
| Every test marked "Yes" in sections 2 and 3 | Yes | Yes | An approved implementing slice, the field approvals, a lab window, each run typed by the owner |
| D-P1 to D-P6, F13 | No | No | An approved implementing slice |
| The read-only checks for the two rejected alternatives (handoff section 6) | Yes | No | A lab window; not authorized by the acceptance |
| Anything on x86-64 beyond compilation | An x86-64 environment | Yes | OD-05 |

## 6. What this note does not do

It does not schedule 1E-3, lift a condition, approve a field, a hook or a privilege, design the counting table, or claim that any test has run.
