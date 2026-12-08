# AgentForge — Deferred Capabilities Register

**Owner:** J-Wise Tech Solutions  
**Document status:** Accepted. Daniel approved version 0.2 with all 22 entries, and the governance around it, on 2026-12-08 (DEC-1C-26). Version 0.3 records that approval and the scheduling of Phase 1E (DEC-1C-27). Priorities and review targets of entries outside Phase 1E stay proposals until an owner decision schedules them  
**Version:** 0.3  
**Date:** 2026-12-08  
**Path:** `docs/planning/deferred-capabilities.md`

## 1. Purpose and authority

This register prevents deliberately deferred capabilities, coverage gaps and unresolved engineering obligations from disappearing between implementation phases or agent sessions. It supplements the authoritative master prompt, SRS, phase index, ADRs, decisions, traceability matrix and phase handoffs. It does not authorize implementation, expand an active phase, amend an accepted ADR, or supersede any privacy or licensing restriction.

**Scope (owner decision, DEC-1C-26).** The register and its phase-boundary review apply to the whole AgentForge project, not only ForgeSensor. Entries so far come from the sensor phases and carry the prefix `DC-SEN`. A deferred capability, coverage gap, blocked test or postponed decision of any other module is recorded here in the same form under its own area prefix (`DC-<AREA>-NNN`, with the area codes of the SRS, for example `DC-EVD` for evidence or `DC-RUN` for the runtime), in a subsection of section 3 added when the first such entry exists.

The entries are grounded in repository records: [decisions.md](decisions.md) (DEC-1C-05, DEC-1C-09 to DEC-1C-23, REC-1C-01 to REC-1C-07), [ADR-0014](../adr/ADR-0014-sensor-privilege-model-and-process-hooks.md), [ADR-0015](../adr/ADR-0015-file-and-network-metadata-hooks.md), the [threat model](../security/threat-model.md) sections 10B and 10C, and the sensor's own list of what it does not observe (`kNotObserved` in `native/forge-sensor/include/agentforge/sensor/coverage_report.hpp`, which every capability report carries). Where an equivalent record exists, this register links to it and does not copy it. Priorities, future phase placement and acceptance criteria below are proposals, not approved commitments. No Phase 1C live-validation result is asserted here.

## 2. Baseline and proposed scheduling

Phase 1B is implemented, merged and owner-accepted. Phase 1C is in progress and targets selected file open/unlink/rename and TCP connect/established/close metadata. DEC-1C-10 retains raw wire version 1 and reserves types 35 (`tcp_accept`) and 36 (`udp_connect`); the parser rejects these reserved types until a compatible extension is approved. DEC-1C-12 identifies file paths as requested, not resolved. DEC-1C-11 does not retain the returned file descriptor of an open operation. DEC-1C-13 and DEC-1C-14 define redaction and policy-drop accounting. DEC-1C-17 keeps new collection groups off by default. DEC-1C-21 records that inbound accept, UDP, the errno of a failed connect and 32-bit system calls are not implemented in 1C.

Keep Phase 1C within its approved scope. Phase 1E (Extended File and Network Telemetry) is scheduled after Phase 1D by owner decision (DEC-1C-27); section 8 describes it and [prompts/01e-extended-file-network-telemetry.md](../../prompts/01e-extended-file-network-telemetry.md) is its phase prompt. Scheduling is not a start: 1E begins only on Daniel's authorization, and its slice 1E-3 stays conditional. Phase 2A does not depend on 1E. Every entry outside 1E remains unscheduled. If a feature is genuinely needed by Phase 2A, record its dependency and resolve scheduling before freezing the relevant evidence contracts. Separate optional coverage from release-critical prerequisites.

## 3. Deferred capability register

All `DC-SEN-*` identifiers are tracking keys, not SRS requirement IDs. FR-SEN-010 ("selected file metadata and network connection metadata") is the umbrella requirement. SRS-AF-001 version 0.7 gives the entries scheduled in Phase 1E their own requirements: FR-SEN-029 (DC-SEN-001), FR-SEN-030 (DC-SEN-002), FR-SEN-031 (DC-SEN-006) and the conditional FR-SEN-032 (DC-SEN-003, DC-SEN-004). The 1E-2 design entries (DC-SEN-005, DC-SEN-007) produce ADRs, not requirements. No other entry has a requirement of its own; new requirement IDs are added only through an approved SRS revision. Existing repository IDs take precedence where an equivalent record already exists.

### 3.1 Entries

"Coverage key" is the identifier the sensor reports under `coverage.not_observed`. DC-SEN-001 to DC-SEN-011 are the owner's entries from version 0.1; DC-SEN-012 to DC-SEN-022 were found during the reconciliation of 2026-12-08.

| ID | Capability | Origin in the repository | Coverage key | Reason deferred and dependency |
|---|---|---|---|---|
| DC-SEN-001 | Inbound TCP accept metadata | DEC-1C-10 (type 35 reserved), DEC-1C-21, ADR-0015 decision 6 | `tcp_inbound_accept` | Reserved type 35. Distinguish accepting process, socket and peer; asynchronous state transitions are not proof of accept |
| DC-SEN-002 | UDP connect metadata | DEC-1C-10 (type 36 reserved), DEC-1C-21, ADR-0015 decision 6 | `udp` | Reserved type 36. UDP connect selects a peer and does not establish a TCP-style session; unconnected datagrams are separate coverage (DC-SEN-014) |
| DC-SEN-003 | File read operation metadata | ADR-0015 decision 2; prompt 01c section 7 (excluded) | `file_read_write_data` (the operation; the data itself is prohibited, section 5) | Not currently observed as general read activity. Requires descriptor identity (DC-SEN-005), bounded overhead and explicit syscall and operation coverage |
| DC-SEN-004 | File write operation metadata | ADR-0015 decision 2; prompt 01c section 7 (excluded) | `file_read_write_data` | Open write intent is not proof of bytes written. Requires descriptor identity (DC-SEN-005) and outcome accounting |
| DC-SEN-005 | File descriptor lifecycle and identity | DEC-1C-11 | `file_descriptor_operations` | Proposed prerequisite for reliable read and write attribution; handle close, reuse, dup, inheritance and descriptor sharing. DEC-1C-11 intentionally excludes the returned descriptor in current scope |
| DC-SEN-006 | TCP connect syscall outcomes and errno | DEC-1C-21, ADR-0015 decision 6 and consequences | `tcp_connect_errno` | Distinguish syscall result, EINPROGRESS, refusal, timeout and later TCP state transitions. Today a refused connect shows as connect then close, and a connect that fails before SYN_SENT produces no event |
| DC-SEN-007 | Resolved file identity and path | DEC-1C-12, REC-1C-03, ADR-0015 decision 3 and alternatives (BPF LSM, `bpf_d_path`) | `path_resolution` | DEC-1C-12 records unresolved requested paths; resolution requires a new reviewed design, hooks and privileges, and a privacy assessment |
| DC-SEN-008 | 32-bit compatibility syscall coverage | DEC-1C-21, ADR-0015 decision 6 | `compat_32bit_syscalls` | Native and compatibility ABIs need independent validation. In-scope 32-bit calls are counted (`file_compat_ignored`). The lab's CPU cannot run AArch32 code, so even the counter is not exercised live; needs an approved environment (OD-05) |
| DC-SEN-009 | DNS metadata | Prompt 01c section 7 (excluded) | `dns_names` | Domain names can be sensitive; requires opt-in policy, a reviewed collection mechanism and explicit visibility limits |
| DC-SEN-010 | Selected HTTP metadata | Prompt 01c section 7 (excluded) | `http_metadata` | Application-layer collection changes privacy and architecture assumptions; encrypted traffic is not assumed visible |
| DC-SEN-011 | Executable filename metadata | DEC-1B-06, DEC-1C-05 | None (the wire record has the field; the kernel program does not fill it and the contract has no such field) | DEC-1C-05 excludes exec filenames throughout 1C. No inclusion without a new decision on purpose, redaction, scope and compatibility |
| DC-SEN-012 | Other path system calls: truncate, link, symlink, mkdir, chmod, chown, mknod, utimensat and similar | ADR-0015 decision 1 (decoded calls); `af_file.bpf.c` header | `other_path_syscalls` | Only open, unlink and rename are decoded. Each further call needs its fields, its redaction rule and its volume assessed |
| DC-SEN-013 | File access that bypasses read and write calls: `mmap`, `io_uring`, `splice`, `sendfile`, `copy_file_range` | Prompt 01c section 7 (excluded); ADR-0015 | `mmap`, `io_uring`, `splice_sendfile_copy_file_range` | Must be named as covered or not covered in any read and write design (DC-SEN-003, DC-SEN-004); `io_uring` does not pass the syscall tracepoints per operation |
| DC-SEN-014 | Unconnected UDP send and receive metadata | Prompt 01c section 8 ("`sendto` and `recvmsg` are not observed") | `udp` | High frequency; no session to attribute; separate from UDP connect (DC-SEN-002) |
| DC-SEN-015 | Unix domain, raw and packet sockets; protocols other than TCP | Prompt 01c section 7 (excluded); `af_net.bpf.c` header | `unix_sockets`, `raw_and_packet_sockets` | Different hooks and identity models; raw and packet sockets are a detection concern (ForgeShield) more than connection metadata |
| DC-SEN-016 | Policy for network addresses and ports (minimization or redaction) | Threat model section 10C.3 | None | Addresses are written as observed. On a multi-tenant host a destination can be sensitive. Needs a policy contract like the path policy before any non-lab deployment |
| DC-SEN-017 | Kernel-side path filters | Prompt 01c section 21 (named as an open decision); ADR-0015 alternatives | None | Would reduce volume before the ring buffer. Prefix matching in the kernel is limited by the verifier; decide from measured overhead (DC-SEN-020) |
| DC-SEN-018 | Privileged loader separated from unprivileged processing | FR-SEN-009 ("where possible"); ADR-0014; threat model section 10B.3 | None | The whole lab tool runs with CAP_BPF and CAP_PERFMON. A long-running collector should parse, redact and transport without them |
| DC-SEN-019 | Collector hardening for unredacted data in memory (no core dumps, no swap for these buffers) | Threat model section 10C.3 | None | Between the ring buffer and the normalizer a requested path exists unredacted in the loader's memory |
| DC-SEN-020 | Overhead budget and benchmark of the syscall hooks under load | NFR-SEN-001; ADR-0015 consequences and follow-ups; threat M-08 | None | `tp_btf/sys_enter` and `sys_exit` run on every system call of the host. Phase 1C records an indicative timing only (`file-net-timing`); numeric targets and a recorded benchmark belong to the Phase 1 gate |
| DC-SEN-021 | Redaction policy reload without a restart | Prompt 01c section 14 ("policy reload is not supported in 1C") | None | A policy change needs a restart with a new configuration version; acceptable for the lab, a limitation for a long-running collector |
| DC-SEN-022 | Direct accounting of LRU evictions in the pending-call and socket maps | Prompt 01c section 14; ADR-0015 consequences | None | Eviction is visible only through its effects (`file_exit_without_enter`, `net_unattributed`), which also have other causes |

### 3.2 Status

Every entry: no implementation, no pull request, no test, no evidence. An entry is never marked implemented before code exists on `main`, and never verified before the required evidence and the owner gate exist. Closed entries stay in the table with a reference to their closure.

| ID | Priority (proposed) | Review target (proposed) | Responsible role | Disposition | Approval | Last reviewed |
|---|---|---|---|---|---|---|
| DC-SEN-001 | High | 1E-1 | Native and eBPF engineering | Scheduled (Phase 1E slice 1E-1); not started | Approved for 1E-1 (DEC-1C-27); new hooks, fields or privileges still need their own approval | 2026-12-08 |
| DC-SEN-002 | High | 1E-1 | Native and eBPF engineering | Scheduled (Phase 1E slice 1E-1); not started | Approved for 1E-1 (DEC-1C-27); new hooks, fields or privileges still need their own approval | 2026-12-08 |
| DC-SEN-003 | High | 1E-3, conditional: after the 1E-2 architecture is accepted, overhead is measured (DC-SEN-020) and a privacy review is done | Native and eBPF engineering | Conditional (Phase 1E slice 1E-3); not scheduled for implementation | Not approved for implementation (DEC-1C-27) | 2026-12-08 |
| DC-SEN-004 | High | 1E-3, conditional: after the 1E-2 architecture is accepted, overhead is measured (DC-SEN-020) and a privacy review is done | Native and eBPF engineering | Conditional (Phase 1E slice 1E-3); not scheduled for implementation | Not approved for implementation (DEC-1C-27) | 2026-12-08 |
| DC-SEN-005 | High | 1E-2 (architecture and ADR, no code) | Architecture; native and eBPF engineering | Scheduled for design (Phase 1E slice 1E-2); not started | Design approved (DEC-1C-27); implementation not approved | 2026-12-08 |
| DC-SEN-006 | High | 1E-1 | Native and eBPF engineering | Scheduled (Phase 1E slice 1E-1); not started | Approved for 1E-1 (DEC-1C-27); new hooks, fields or privileges still need their own approval | 2026-12-08 |
| DC-SEN-007 | High | 1E-2 (architecture and ADR, privilege and privacy decision; no code) | Architecture; security | Scheduled for design (Phase 1E slice 1E-2); not started | Design approved (DEC-1C-27); implementation not approved | 2026-12-08 |
| DC-SEN-008 | Medium | Platform coverage review, with OD-05 | Native and eBPF engineering | Blocked: no approved environment that runs 32-bit tasks | Not approved | 2026-12-08 |
| DC-SEN-009 | Medium | Future network coverage review | Architecture; security and privacy | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-010 | Review required | Separate design and owner gate | Architecture; security and privacy | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-011 | Review required | Future owner decision | Product owner | Deferred pending review (excluded through 1C by DEC-1C-05) | Not approved | 2026-12-08 |
| DC-SEN-012 | Medium | 1E-2 design review (named inclusion or exclusion) | Native and eBPF engineering | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-013 | Medium | 1E-2 design review, then with DC-SEN-003 and DC-SEN-004 | Native and eBPF engineering | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-014 | Low | Future network coverage review | Native and eBPF engineering | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-015 | Low | Phase 8 (ForgeShield) scoping | Security | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-016 | Medium | Before any non-lab deployment; at the latest the Phase 1 gate review | Security and privacy | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-017 | Low | After DC-SEN-020 has numbers | Native and eBPF engineering | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-018 | High | 1D design; at the latest Phase 13 | Architecture; security | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-019 | Medium | 1D; at the latest Phase 13 | Security | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-020 | High | Phase 1 gate (NFR-SEN-001) | Native and eBPF engineering | Scheduled by an existing requirement (NFR-SEN-001, Phase 1 gate); the 1C timing is indicative only | Requirement exists | 2026-12-08 |
| DC-SEN-021 | Low | 1D review | Native engineering | Deferred pending review | Not approved | 2026-12-08 |
| DC-SEN-022 | Low | With any change to the two maps | Native and eBPF engineering | Deferred pending review | Not approved | 2026-12-08 |

## 4. Minimum acceptance criteria by capability

- **DC-SEN-001:** Authorized loopback listener accepts an inbound connection; correlate with the accepting process and socket identity. Exercise successful accept, failed/nonblocking cases where covered, concurrent connections, closure and out-of-scope controls. Do not label passive TCP establishment as userspace accept.
- **DC-SEN-002:** Exercise connected UDP over loopback, peer changes/disconnects and failed calls where covered. Never label UDP as TCP-established. Record limitations on unconnected send/receive and asynchronous errors. Do not read datagram payloads.
- **DC-SEN-003/004/005:** Use synthetic files to demonstrate actual read/write return results, requested versus completed byte counts if approved, partial operations, EOF, errors, descriptor reuse and applicable shared/inherited descriptors. Define which syscalls and mechanisms are covered (e.g. vectored I/O, mmap, io_uring and zero-copy paths are not assumed covered; DC-SEN-013). Never read file contents or read/write buffers. Establish correctness and overhead budgets before enabling high-frequency hooks. Unknown file identity must remain unknown.
- **DC-SEN-006:** Test loopback success, connection refused, nonblocking progress and completion where observable. Keep syscall outcomes distinct from socket state and do not invent an errno from TCP closure.
- **DC-SEN-007:** Establish a reviewed path/identity mechanism for relative paths, directory descriptors, symlinks, renames and relevant namespaces. Clearly distinguish requested name, resolved identity and confidence; preserve redaction and explicitly record unavailable fields.
- **DC-SEN-008:** Validate native versus compatibility ABI detection and syscall/register decoding on approved environments. Unsupported ABIs must be skipped/reported rather than incorrectly interpreted.
- **DC-SEN-009/010/011:** First approve a narrowly scoped purpose, data fields, collection mechanism, default-off configuration, redaction, retention, access controls and privacy threat model. These are design candidates, not authorization to parse payloads, intercept TLS, read secrets or record full paths.
- **DC-SEN-012 to DC-SEN-015:** For each added call or socket family: named fields, a redaction rule for every path or address, a coverage report entry, a synthetic lab workload with success and failure cases, an out-of-scope control, and counters that reconcile. Nothing is labeled covered that the workload did not exercise.
- **DC-SEN-016:** A versioned address policy with tests for each action, applied before any output, and its version on every network event.
- **DC-SEN-018, DC-SEN-019:** A design record (ADR) for the process split and the hardening measures, then tests that the unprivileged part holds no capability and that the measures are in force.
- **DC-SEN-020:** A recorded benchmark on stated hardware and kernel with method, load, CPU cost per system call for unobserved and observed tasks, drops, and the numeric targets derived from it. Indicative numbers are labeled as such.

## 5. Related obligations — track without duplicating existing records

| Existing obligation | Disposition |
|---|---|
| DEC-1C-04 / FR-SEN-020: startup health reporting | Already scheduled for Phase 1D; preserve its additive compatibility requirement. |
| OD-05: Linux target floor and approved x86-64 live environment | Open/blocked; compile-only evidence is not live validation. The x86-64 legacy calls (`open`, `creat`, `unlink`, `rename`) and compat detection of Phase 1C are compile-only. No new host, purchase or privilege authorization implied. |
| OD-06: eBPF licensing and libelf review | Open legal gate; retain existing distribution restrictions. The two Phase 1C objects declare the same provisional `Dual BSD/GPL`. |
| DEC-1C-06/16/23: raw kernel record fixtures | Approved bounded lab-only feature within 1C, not a deferred feature. Open within 1C until done: review the captured records of a live run and commit them as parser regression fixtures. |
| ADR-0015 owner decisions | Approved on 2026-12-08 (DEC-1C-25) for controlled live validation in the lab, with conditions: non-root CAP_BPF and CAP_PERFMON only; a requested path is never presented as a resolved identity; socket attribution, isolation, redaction, bounded maps and loss accounting preserved; OD-06 open. |
| Temporary public repository visibility (DEC-OPS-06) | Owner-approved exception; restore private visibility after the billing is settled. The licensing and distribution review of what was public is outstanding (OD-04, OD-06). Tracked in [repository-visibility-exception.md](../security/repository-visibility-exception.md). |
| FR-SEN-011, FR-SEN-012 (workload attribution beyond the cgroup ID, transport, spool) | Scheduled requirements of Phase 1D and 4D; not deferred. |
| File contents, file read/write data buffers, packet payloads and TLS content (coverage keys `file_content`, `packet_payloads`, `tls_content`) | Prohibited under current privacy scope; not a future implementation commitment. |

## 6. Shared engineering and validation gates

Every future telemetry extension must preserve process identity and shared sequence semantics, cgroup authorization, default-off collection where applicable, privacy policy and accurate coverage reporting. Distinguish intentional policy drops, unsupported operations, correlation failures, kernel recursion misses, ring-buffer losses and downstream losses. Never claim absence of an operation from an incomplete or disabled collection mechanism.

Before implementation: link real SRS requirements, record scope and approved hooks/privileges, document ABI and contract compatibility, obtain explicit approval for new sensitive fields or privileged operations, and review licenses. Reserve existing wire identifiers; do not reinterpret old records or modify frozen schemas. Use a new compatible contract or version where necessary. Any kernel-level change needs bounded resource and performance assessment, portable and Linux tests, negative scope and privacy checks, live tests on approved targets, and clean detach verification. Keep owner-operated live demonstrations separate from automated evidence; use synthetic files and loopback network traffic in the isolated lab. No production access or paid resources without authorization.

## 7. Mandatory phase-boundary review

At the start of each phase, read this register alongside the phase prompt and handoff. At closeout, reconcile every newly discovered limitation, `not_observed` operation, reserved event type, TODO/FIXME relevant to requirements, blocked test and postponed owner decision with an existing SRS/ADR/decision/traceability entry or a new register entry. Record an explicit disposition: scheduled, deferred pending review, blocked with reason, rejected with owner decision, or prohibited by policy. A known gap must not silently disappear.

For each entry maintain: stable ID; origin/decision; description; reason deferred; priority; dependency; assigned phase or review trigger; responsible engineering role; approval status; implementation PR/commit; tests and evidence; last-reviewed date. Never mark implemented until code exists; never mark verified until the required evidence and owner gate exist. Closed items remain in the register with references to their closure. Avoid duplicate sources of truth by linking to authoritative records instead of copying them.

This review is binding through: [CLAUDE.md](../../CLAUDE.md) section 0 ("How Claude Code must work", item 8); [prompts/SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md) sections 3.1, 3.3, 9.1 and 9.2; the handoff [template](handoffs/TEMPLATE.md), section 6A; and the pull request template. Scheduling changes go into `prompts/PHASE-INDEX.md`, the roadmap, the SRS and the traceability matrix only after Daniel approves them. Daniel approved this governance for the whole project on 2026-12-08 (DEC-1C-26). Completed Phase 1B evidence is not reopened or modified.

## 8. Phase 1E: Extended File and Network Telemetry (scheduled after Phase 1D)

Daniel approved the addition of Phase 1E on 2026-12-08 (DEC-1C-27). It is in the phase index, the roadmaps, the SRS (version 0.7) and the traceability matrix, and its phase prompt is [prompts/01e-extended-file-network-telemetry.md](../../prompts/01e-extended-file-network-telemetry.md). It does not start without Daniel's authorization, and never during Phase 1C or 1D.

**Purpose.** Close the highest-priority gaps of Phase 1C for the same allowlisted workloads, with the same privacy rules: who accepted a connection, where UDP sockets were pointed, how a connect call ended, and what was read from and written to which file (as operations and counts, never data).

**Slices.** The entries differ a lot in risk, so each slice has its own owner gate.

| Slice | Entries | What it needs | Risk |
|---|---|---|---|
| 1E-1: socket system calls | DC-SEN-001, DC-SEN-002, DC-SEN-006 | The two syscall hooks Phase 1C already attaches (`tp_btf/sys_enter`, `tp_btf/sys_exit`), decoding `connect`, `accept` and `accept4`; reading a socket address from the caller's memory (an address, not data); wire types 35 and 36, already reserved; a new minor version of the network event contract or a second contract (an enum addition to a released contract is a breaking change, DEC-1C-09). No new hook, no new privilege expected; to be confirmed in the lab | Low to medium |
| 1E-2: design gates | DC-SEN-005, DC-SEN-007 (and DC-SEN-012, DC-SEN-013 as named exclusions or inclusions) | Two ADRs before any code. Descriptor identity: which table to keep, where (kernel map or userspace), how close, dup, fork, exec and descriptor passing are followed, and what "unknown" means. Resolved identity: which mechanism (candidates to verify on the lab kernel: a BTF-typed function hook on the kernel's open path that can read the file's device and inode, or BPF LSM, which needs a boot parameter change), what new privilege or kernel configuration it needs, and the privacy assessment of a resolved path | High (design), needs owner decisions on hooks, privileges and fields |
| 1E-3: read and write metadata (**conditional**) | DC-SEN-003, DC-SEN-004 | The approved designs of 1E-2; an overhead budget from DC-SEN-020 before enabling hooks on the most frequent system calls of a host; probably aggregation per descriptor rather than one event per call | High (volume and correctness) |

**Dependencies.**

- Phase 1C merged and accepted (the hook groups, the shared maps, the coverage report and the lab harness are what 1E extends).
- Phase 1D is not a technical prerequisite of 1E-1, but 1D changes the loader into a long-running collector (transport, spool, privilege split DC-SEN-018). Doing 1E after 1D avoids building on the lab tool twice.
- DC-SEN-020 (overhead numbers) before 1E-3.
- Owner approval per slice for every new hook, field, privilege or kernel configuration, as in ADR-0014 and ADR-0015. OD-05 and OD-06 stay as they are.
- The lab as it is (aarch64, kernel 6.8); x86-64 stays compile-only.

**Roadmap implications.**

- Phase 2A does not depend on 1E. Per prompt 02a the evidence envelope validates an event's metadata by the per-event-type sensor schema, and 2A needs only the 1A fixtures. New sensor event types or contract versions are additive as long as 2A keeps the event type registry open, which prompt 02a now states as an acceptance criterion. So "before Phase 2A" is a preference, not a necessity; 2A's portable work may overlap 1E, as it may overlap 1B to 1D today.
- The Phase 1 exit gate (CLAUDE.md section 11) does not require any 1E entry, and its criteria are unchanged. Whether the gate review runs after 1D (with these entries listed as known coverage limits) or after 1E-1 and 1E-2 is an open owner decision, to be taken when 1D closes ([decisions.md](decisions.md#open-owner-decisions)).
- Phase 2C (sensor end to end) and Phase 8 (investigation) gain evidence value from 1E-1 and 1E-3, but can be built and tested without them.
- Estimated effort, as an order of magnitude only: 1E-1 one to two sessions including lab runs; 1E-2 one session for the two ADRs and lab feasibility checks; 1E-3 two to three sessions. Each slice has owner-typed privileged lab steps.

**Owner decision (DEC-1C-27).** 1E-1 and 1E-2 are scheduled as subphase 1E after 1D. 1E-3 is conditional: it is implemented only after the 1E-2 architecture is accepted, overhead numbers exist (DC-SEN-020) and a privacy review is done, each confirmed by Daniel. Phase 2A does not depend on 1E-3 or on any other part of 1E. DC-SEN-008 to DC-SEN-011 and DC-SEN-014 to DC-SEN-022 stay outside 1E with their own review targets.

## 9. Reconciliation record

| Date | Session | What was checked | Result |
|---|---|---|---|
| 2026-12-08 | Phase 1C (local Mac session) | Version 0.1 against SRS-AF-001 0.6, prompts 01, 01c and 02a, `prompts/PHASE-INDEX.md`, the roadmap, ADR-0014, ADR-0015, decisions DEC-1B and DEC-1C, the threat model, the traceability matrix, the sensor's `kNotObserved` list and the lab expectations | All eleven entries of 0.1 confirmed against a repository record. Differences: (1) the sensor reports 18 not-observed identifiers, the lab expectations file listed 10; the expectations file now lists all 18, and each identifier maps to an entry in section 3 or to the prohibited row in section 5; (2) eleven further gaps had a record but no entry (DC-SEN-012 to DC-SEN-022); (3) the draft's source `Pasted markdown(10).md` is not in the repository, so origins now cite repository records; (4) no SRS requirement, phase index row or roadmap row exists for any entry, by design until approval; (5) no `TODO` or `FIXME` exists in `native/forge-sensor` sources. Phase 1C live results are not yet available; the register is reviewed again at the 1C closeout |
| 2026-12-08 | Phase 1C (local Mac session), after the owner decisions | The owner's decisions of 2026-12-08 against every entry, the SRS, the phase index, the roadmaps and the traceability matrix | All 22 entries kept. DC-SEN-001, DC-SEN-002 and DC-SEN-006 scheduled in 1E-1; DC-SEN-005 and DC-SEN-007 scheduled for design in 1E-2; DC-SEN-003 and DC-SEN-004 conditional in 1E-3; the other 15 unchanged. No entry is implemented or verified. The Phase 1C closeout review is recorded in a further row when the live runs are in |

## 10. Revision history

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-08 | Initial proposed register based on Phase 1C transcript and owner request to preserve deferred capabilities. Pending reconciliation and approval. |
| 0.2 | 2026-12-08 | Reconciled with the repository by the Phase 1C session: origins and coverage keys per entry, a status table, DC-SEN-012 to DC-SEN-022 added, related obligations extended, the Phase 1E proposal (section 8, not scheduled), the reconciliation record, and the references that make the phase-boundary review binding. Priorities, review targets and Phase 1E remain proposals. |
| 0.3 | 2026-12-08 | Owner approval of version 0.2 and of the governance, project-wide (DEC-1C-26). Phase 1E scheduled after 1D (DEC-1C-27): statuses of DC-SEN-001 to DC-SEN-007, DC-SEN-012 and DC-SEN-013, section 2 and section 8 updated; requirement IDs FR-SEN-029 to FR-SEN-032 linked. ADR-0015 approval and the temporary public visibility exception added to section 5. No entry removed. |
