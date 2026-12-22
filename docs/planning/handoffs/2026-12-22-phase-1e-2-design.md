# Handoff: Phase 1E-2 descriptor identity and resolved file identity (design)

| Field | Value |
|---|---|
| Date | 2026-12-22 (session end) |
| Phase or subphase | 1E-2 (prompt: `prompts/01e-extended-file-network-telemetry.md`) |
| Environment | macOS local only. `agentforge-lab` was not contacted |
| Branch | `docs/1e-2-design`, local, no upstream, not pushed |
| Starting `main` SHA | `ca951cc` |
| Ending state | No pull request. Two ADRs Proposed, waiting for Daniel's decision on each. Commits `7d6abb6` and `12edf6b`, then the commit that adds this handoff |
| Model and effort used | `fable`, High (effort as reported by the owner); Claude Code VS Code extension 2.1.353 (the separate command-line client on the Mac reports 2.1.337) |

## 1. Scope executed and scope not executed

- Executed: [ADR-0031](../../adr/ADR-0031-descriptor-identity.md) (descriptor identity) and [ADR-0032](../../adr/ADR-0032-resolved-file-identity.md) (resolved file identity), both Proposed, each with alternatives, privileges and kernel requirements, expected overhead, failure modes, a privacy assessment, the DC-SEN-012 and DC-SEN-013 calls named as included or excluded, and the statement that the Phase 1C file events do not change. Status and disposition of four register entries; one traceability row; one note in the threat model.
- Deliberately not executed: any code, kernel program, fixture or contract change (forbidden in 1E-2). Any contact with the lab: no window was allocated and the virtual machine was not running, so every lab fact is either a reading of the saved type header or NOT RUN. No push, pull request, CI run or merge. No edit of the ADR index, the SRS, `current.md`, the roadmap, the decisions log or the changelog, which belong to the coordinating session.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| The descriptor ADR says "which table is kept, where" | The proposal keeps no table: the kernel's own table is read at each use | Stated as decision 1 of ADR-0031, with the two shadow-table designs as rejected alternatives. Daniel decides |
| The resolved identity ADR weighs a function hook on the open path and BPF LSM | Both are recorded as candidates and neither is proposed; a third mechanism with no new hook is proposed | ADR-0032, candidate table and decision 1 |
| Lab facts with date, guest and exact read-only command | No lab window existed | Each fact carries its source: the type header saved from the lab on 2026-12-07 (digests in the Phase 1B evidence), the upstream Linux v6.8 source, or NOT RUN with the command |
| ADR numbers come from `docs/adr/README.md` | On `main` that file says the next free number is ADR-0024. ADR-0031 and ADR-0032 were reserved for 1E-2 in coordination records not yet published | The two numbers are used as reserved. The index is not edited on this branch; the coordinating session adds the two rows |
| The register and the threat model are current on the branch | The branch starts from `main`, which holds register version 0.26 and threat model version 1.3; newer versions exist in coordination records not yet published | Only rows that are identical in both versions were edited (checked line by line), and no version line or history row was added, so the coordinator's versions merge without conflict |
| Formatting check on changed files | `.prettierignore` excludes every Markdown file ("reviewed as prose, not reformatted") | The formatter check is NOT APPLICABLE to this slice. Links and table shapes were checked instead |

## 3. Files changed, decisions, ADRs and requirements

- Files:
  - `docs/adr/ADR-0031-descriptor-identity.md` (new)
  - `docs/adr/ADR-0032-resolved-file-identity.md` (new)
  - `docs/planning/deferred-capabilities.md` (section 3.2: the rows DC-SEN-005, DC-SEN-007, DC-SEN-012, DC-SEN-013; disposition, approval and review date only)
  - `docs/traceability/matrix.md` (row FR-SEN-032: design artifact and status wording)
  - `docs/security/threat-model.md` (one bullet at the end of section 10C.3)
  - `docs/planning/handoffs/2026-12-22-phase-1e-2-design.md` (this file)
- Decisions and ADRs: ADR-0031 and ADR-0032, Proposed. No decision ID was created: IDs are assigned by the coordinating session.
- Requirement IDs and traceability rows updated: FR-SEN-032 (still Planned and conditional). No SRS text changed, because no requirement changed. FR-SEN-024 is untouched: the 1C events stay as they are.

What the two ADRs propose, in short:

| ADR | Proposal | New hook, privilege or kernel setting |
|---|---|---|
| ADR-0031 | No shadow descriptor table. For each decoded call, the existing syscall hook reads the slot of the descriptor in the calling task's own table. The number is a label only. A table shared by threads is marked on the record, and a slot that changes during the call gives "unknown". Descriptor operations (close, dup, passing) are neither followed nor reported | None |
| ADR-0032 | The identity of an opened file (device, inode, generation, object type, filesystem type) is read through the returned descriptor when the open returns. No resolved path is collected. An identity is written only where the policy writes the requested path in full, and only on filesystem types that have been tested | None. A function hook on the open path and BPF LSM are recorded as alternatives and not proposed |

## 4. Commands and results

All on the Mac, on 2026-12-22. "Branch" is `docs/1e-2-design`.

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Only documents changed | macOS | `12edf6b` | `git diff --stat origin/main...docs/1e-2-design` | 0 | PASS | 5 Markdown files under `docs/` before this handoff; this handoff is the sixth |
| Links in the changed documents | macOS | `12edf6b` | a local script that resolves every relative Markdown link of the changed files | 0 | PASS | 5 files, 0 broken links; rerun after this handoff was added (section 8) |
| Table shape of the two ADRs | macOS | `12edf6b` | a local script that counts unescaped column separators per table row | 0 | PASS | 0 rows with a wrong column count |
| Formatter | macOS | `12edf6b` | `prettier --check` on the changed files | 0 | NOT APPLICABLE | Markdown is excluded by `.prettierignore`; the exit code proves nothing for these files |
| Secret scan of the outgoing commits | macOS | `12edf6b` | `gitleaks git --log-opts="origin/main..docs/1e-2-design" --redact` | 0 | PASS | 2 commits scanned, no leaks found |
| Local paths and personal addresses in the added lines | macOS | `12edf6b` | `git diff origin/main...HEAD`, added lines searched for home paths and addresses | 0 | PASS | 0 matches |
| Commit identity | macOS | `12edf6b` | `git log origin/main..HEAD --format='%an <%ae> %cn'` | 0 | PASS | Both commits: the repository's no-reply identity as author and committer |
| Branch not on the remote | macOS | `12edf6b` | `git ls-remote origin 'refs/heads/docs/1e-2*'` | 0 | PASS | 0 refs |
| Saved lab type header is the recorded one | macOS | not a repository file | `shasum -a 256 vmlinux.h` | 0 | PASS | Equals the header SHA-256 in the Phase 1B evidence (`4b3b4ea0...4a0556`) |
| Type fields named in the ADRs | macOS, saved lab header | not a repository file | `awk '/^struct fdtable \{/,/^\};/' vmlinux.h`, and the same for `files_struct`, `file`, `inode`, `super_block`, `fs_struct`, `ftrace_ops` | 0 | PASS as a type-level reading | Proves that the types exist in the lab kernel's BTF of 2026-12-07. Proves nothing about loading, attaching or the verifier |
| Upstream facts | macOS | Linux v6.8 tag | eight source files fetched from the public `torvalds/linux` mirror at tag `v6.8`, then `grep` | 0 | PASS as a reading of the upstream source | Files and digests below. Ubuntu builds from a modified tree |
| Build, unit tests, contract tests | — | — | — | — | NOT APPLICABLE | Documents only |
| Every lab check | `agentforge-lab` | — | section 6 | — | NOT RUN | No lab window; the virtual machine was not running |

Upstream files read (tag `v6.8`, SHA-256 of the fetched file, first 16 hexadecimal digits):

| File | SHA-256 | Used for |
|---|---|---|
| `kernel/trace/bpf_trace.c` | `f5537c7e6c8e5e8d` | The path helper's allowed program types and function list; the kernel-read helper and lockdown; the RCU section around a raw tracepoint program |
| `kernel/bpf/bpf_lsm.c` | `8e5351b62a926416` | The LSM hooks that may sleep |
| `kernel/bpf/trampoline.c` | `3a519c8d8c5714fc` | The refusal of a function entry attach without ftrace direct calls |
| `arch/arm64/Kconfig` | `bb4a31373a3e309a` | The options that select ftrace direct calls on arm64 |
| `fs/file.c` | `c129e331b9042443` | The kernel's own descriptor lookup and its single-user test |
| `fs/file_table.c` | `b27545c59c85415f` | The reuse of the memory of open file descriptions |
| `security/security.c` | `9439196ddc7d5c48` | The signatures of the file security functions |
| `kernel/bpf/task_iter.c` | `71592cf95ae47f64` | The iterator over the files of tasks (rejected alternative) |

Evidence files: none added under `docs/evidence/`. The slice produced no run.

## 5. Security, privacy and evidence impact

- Nothing changes in what the sensor collects, in any trust boundary or in any evidence semantics: no code exists for either proposal.
- The proposals keep the privilege model of ADR-0014 exactly: CAP_BPF and CAP_PERFMON, the two existing syscall hooks, no boot parameter, no LSM, no trampoline.
- Privacy position proposed for Daniel's decision: device and inode numbers are identifiers that need a policy; an identity is written only where the requested path is written in full; it is never hashed or masked; no resolved path is collected.
- Two risks the designs would leave open, both written into the ADRs and noted in the threat model, section 10C.3: in a descriptor table shared by threads the identity read is not guaranteed to be the one the kernel used; and an identity can be written for a file in a redacted area when a symbolic link from an allowed place reaches it.
- Threat model: one note added; no threat, mitigation or status changed, because mitigations there are changed only with evidence.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| The guest still runs kernel `6.8.0-155-generic` with the recorded BTF | NOT RUN | A lab window allocated by the coordinating session | `uname -r; sha256sum /sys/kernel/btf/vmlinux` |
| ftrace direct calls in the lab kernel's configuration (matters only for the rejected function-hook alternative) | NOT RUN | A lab window | `grep -E 'CONFIG_DYNAMIC_FTRACE_WITH_(DIRECT_CALLS\|CALL_OPS\|ARGS)=' /boot/config-$(uname -r)` |
| `security_file_open` present in the lab kernel's BTF (same alternative) | NOT RUN | A lab window | `bpftool btf dump file /sys/kernel/btf/vmlinux format raw \| grep -w "FUNC 'security_file_open'"` |
| BPF LSM built and active (matters only for the rejected LSM alternative) | NOT RUN | A lab window | `grep -E 'CONFIG_BPF_LSM=\|CONFIG_LSM=' /boot/config-$(uname -r); cat /sys/kernel/security/lsm; cat /proc/cmdline` |
| Kernel lockdown state | NOT RUN | A lab window | `cat /sys/kernel/security/lockdown` |
| Root filesystem type | NOT RUN in this slice (ext4 per the Phase 1D evidence, section 21.6) | A lab window | `findmnt -no FSTYPE /` |
| The kernel's verifier accepts the reads of ADR-0031 in a `tp_btf` program | NOT RUN, and not possible in a design slice | An implementing slice approved by Daniel | The first lab test of that slice |
| Cost per call, and the effect of a larger open record on ring buffer loss | NOT RUN | An implementation and the measurement of DC-SEN-020 | Defined by that slice |
| On which filesystem types device and inode identify a file; layered filesystems | NOT RUN | An implementation and an authorized lab run with synthetic files | Defined by that slice |
| Anything on x86-64 | BLOCKED | No x86-64 environment is authorized (OD-05) | — |
| The ADR index does not list ADR-0031 and ADR-0032 | Open | The coordinating session owns `docs/adr/README.md` | Add two rows when the branch is integrated |

All lab commands above only read files, run as the non-root user and change nothing. None of them is needed to decide either ADR.

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md). The four entries below were reconciled on 2026-12-22 at commit `12edf6b`. The register as a whole was not reconciled by this session: the coordinating session owns it, and its current version exists only in coordination records not yet published. Of that version this session read sections 1, 2, 3.1, 3.2 and 4 to 8 completely, and the rest only by entry ID.

| Register ID | Change in this slice (added, updated, closed, none) | Disposition | Record (SRS, ADR, decision, evidence) |
|---|---|---|---|
| DC-SEN-005 | Updated (disposition, approval, review date) | Design proposed, owner decision pending; implementation not approved | ADR-0031 |
| DC-SEN-007 | Updated (disposition, approval, review date) | Design proposed, owner decision pending; implementation not approved | ADR-0032 |
| DC-SEN-012 | Updated (disposition, review date) | Deferred; reviewed, calls named as included or excluded; nothing scheduled | ADR-0031 and ADR-0032, the calls tables |
| DC-SEN-013 | Updated (disposition, review date) | Deferred; reviewed, `io_uring` named as excluded; nothing scheduled | ADR-0031 and ADR-0032, the calls tables |
| DC-SEN-003, DC-SEN-004 | None | Conditional, unchanged: the three conditions of 1E-3 are not met | FR-SEN-032; ADR-0031, bounds and eviction |
| DC-SEN-020, DC-SEN-023 | None | Unchanged | Named in both ADRs as preconditions and limits |

Limitations, unobserved operations and postponed decisions found in this slice, and where each is recorded. None of them has a register ID of its own; whether any needs one is for the coordinating session and Daniel:

1. Shared descriptor table: the identity read is not guaranteed to be the one the kernel used. ADR-0031, decision 4 and failure modes; threat model 10C.3.
2. Descriptor lifecycle operations (close, dup, passing) stay unobserved by proposal. ADR-0031, decision 7. This is the "lifecycle" half of DC-SEN-005, which the entry's row now says.
3. `io_uring`: file access and opens through it stay unobserved; a counter of `io_uring_setup` calls is proposed as a coverage indicator and needs approval. ADR-0031, calls table.
4. A symbolic link from an allowed place can cause an identity to be written for a file in a redacted area. ADR-0032, failure modes and privacy assessment; threat model 10C.3.
5. The list of tested filesystem types starts empty; layered filesystems, which containers use, are untested and matter for Phase 4. ADR-0032, decision 6 and follow-ups.
6. Unlinks, renames, failed opens and the path-only calls of DC-SEN-012 get no resolved identity. ADR-0032, decision 11.
7. The directory that anchors a relative path is not identified, by proposal. ADR-0032, calls table.
8. The x86-64 legacy call forms are not assessed. Both ADRs; OD-05.
9. The function-hook and BPF LSM alternatives were not checked in the lab. ADR-0032, facts table; section 6 above.
10. The aggregation table of 1E-3 (its emptying without losing counts) is not designed; three rules are set for it. ADR-0031, bounds and eviction.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. The guest was not contacted, nothing was loaded, attached, written or installed there, and this session did not start or stop the virtual machine.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| None | the commit that adds this handoff, on top of `12edf6b` | NOT RUN (no pull request; a push to a branch without one starts nothing) | — | — | Local branch `docs/1e-2-design`, no upstream, not pushed. Opening a pull request, CI and the merge need Daniel's authorization and are coordinated by the coordinating session |

Commits: `7d6abb6` (the two ADRs), `12edf6b` (register, traceability, threat model, one sentence of ADR-0031), then this handoff. A backup push is permitted by the session protocol after its publication checks; it was not made, because it also needs a row in the visibility log, which is a shared record.

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| ADR-0031: accept resolution at the point of use, with no shadow table | Accept | Correct under record loss, no new privilege or hook, smallest collection |
| ADR-0031: report an identity from a shared descriptor table with a mark, and not as unknown | Accept | Withholding would remove every multi-threaded process |
| ADR-0031: keep descriptor operations unreported | Accept for now | No stated need; volume and privacy cost |
| ADR-0031: count `io_uring_setup` calls of in-scope tasks as a coverage indicator | Accept in principle | Keeps an absence of read events from being misread; the field is approved with the slice that implements it |
| ADR-0032: accept the identity through the returned descriptor of an open | Accept | No new hook, privilege or kernel setting |
| ADR-0032: collect no resolved path; keep the function hook and BPF LSM as recorded candidates only | Accept | No current requirement needs a resolved path; both candidates need new approvals, and BPF LSM a boot parameter |
| ADR-0032: the field set (device, inode, generation, object type, filesystem type) as an upper bound | Accept as a bound | Each field is approved again with the contract change |
| ADR-0032: write an identity only where the requested path is written in full, with no override | Accept | The conservative reading of the redaction policy; it can be loosened later, not tightened for data already written |
| ADR-0032: report an identity only on tested filesystem types | Accept | The pair is not unique or not trustworthy on some filesystems |
| A read-only lab window for the checks of section 6 | Optional | They only make the record of the rejected alternatives factual; neither ADR depends on them |
| BPF LSM boot parameter | Not requested | The existing "not approved" stands |
| Publication of `docs/1e-2-design` (backup push, pull request) | Daniel's choice, with the coordinating session | Documents only; nothing depends on it yet |

## 10. Model and effort

`fable`, effort High as reported by the owner, Claude Code VS Code extension 2.1.353 (the separate command-line client on the Mac reports 2.1.337). No escalation, no subagent, no second session. The same session slot also holds the Phase 2A work, in its own worktree; the two were not mixed.

## 11. Recommended next model and effort

- Revisions of these two ADRs after Daniel's decisions: `fable` `high` (MODEL-STRATEGY, row 1E: "1E-2 architecture and its privacy assessment").
- Slice 1E-1 (socket system calls), which this slice neither starts nor changes: `opus` `high`.
- Slice 1E-3 stays conditional and is not recommended for scheduling: its three conditions are not met.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/01e-extended-file-network-telemetry.md completely. Continue 1E-2 from Daniel's decisions on ADR-0031 and ADR-0032 only: record each decision in the ADR and the shared records, revise what he asks for, write no code, load nothing in the lab, report results and stop at the slice boundary.

## 13. After the stop point: the owner's decisions of 2026-12-22

Sections 1 to 12 describe the state when the two ADRs were Proposed. Daniel then decided (DEC-1D-158, recorded in coordination records not yet published):

| Subject | Decision | Where it is recorded on this branch |
|---|---|---|
| ADR-0031 and ADR-0032 | Accepted together, within the architectural and privacy design scope of the [owner decision report](2026-12-22-phase-1e-2-owner-decision-report.md). Not authorized: implementation, additional privileges, new kernel hooks, laboratory execution, changes to production security policy, claims of complete filesystem coverage | The Status and "Owner decisions" of each ADR |
| Commitments in the ADRs that the report did not spell out | Flagged to him, then **decided by him later the same day** (DEC-1D-162, recorded in coordination records not yet published). The counting table of 1E-3: five mandatory design and acceptance requirements (no silent eviction, observable overflow accounting, no lost increments, bounded resources, honest reporting of incomplete measurements), aggregation per process and file identity as the preferred direction subject to validation, and "unverified" where the guarantees cannot be demonstrated. The calls named as included: proposed coverage only, kept apart from implemented and live-verified coverage. Rule 12 of ADR-0032: a design direction with default withholding; no unintended disclosure from unknown, ambiguous, expired or conflicting mappings. None of it authorizes 1E-3 implementation or kernel privileges | "Owner decisions" of each ADR; DC-SEN-012, DC-SEN-013, DC-SEN-053 and DC-SEN-056 in the register; the readiness note, sections 3.1 and 4 |
| Limitations 1, 3, 4, 5, 6 and 10 of section 6A | Own register entries, with the recommended severities and targets | DC-SEN-051 to DC-SEN-056 in the register, sections 3.1 and 3.2 |
| Limitations 2 and 7 | Tracked in existing entries | DC-SEN-005 and DC-SEN-012 |
| Limitation 8 | Tracked under OD-05 | The coordinating session's decision log, not this branch |
| Limitation 9 | This handoff, section 6 | No register entry |
| 1E-1 | Still waits for the 1D-P.3 baseline and the owner's review | Unchanged |
| 1E-3 | Still conditional on its three prerequisites, and on a separately reviewed implementation plan. The first prerequisite is met | FR-SEN-032 in the traceability matrix; DC-SEN-056 |

The register rows DC-SEN-051 to DC-SEN-056 are written here because this branch publishes them; the coordinating session's register records only the allocation of the identifiers. On `main` the sensor entries end at DC-SEN-045, so the rows follow that entry here, and the coordinating session places DC-SEN-046 to DC-SEN-050 before them when the branches are integrated.

A note on dependencies and test design for a later implementing slice is in [2026-12-22-phase-1e-3-readiness-and-test-design.md](2026-12-22-phase-1e-3-readiness-and-test-design.md). It starts nothing.

