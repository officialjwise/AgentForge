# ADR-0055: The provenance graph and the timeline

| Field | Value |
|---|---|
| Status | Proposed (Phase 2C) |
| Date | 2026-12-26 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 2C Claude Code session |
| Finalize in | Phase 2 gate review |
| Related | [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md); [ADR-0026](ADR-0026-evidence-envelope-chains-and-checkpoints.md); [ADR-0053](ADR-0053-offline-verifier-and-trust-file.md) (the verifier); [prompt 02c](../../prompts/02c-provenance-timeline-verifier.md); SRS FR-FOR-007, FR-FOR-008, NFR-FOR-001 |

## Context

An investigator asks two things of verified records: what is connected with what, and what came first. Both answers are easy to overstate. Two events that are close in time are not connected by that. A clock that is wrong by a second turns an order around. A process that is named as a parent may never have been observed.

## Decision

### 1. An engine that verifies nothing

`native/provenance-engine` is a library of pure functions: no storage, clock, network, randomness or model. Its caller, the offline verifier, says for each record how far it can be relied on:

| Standing | Meaning | Effect |
|---|---|---|
| `verified` | The signature of its batch, its place there and everything derived from it are good | It can make a relation `observed` |
| `unverifiable` | Nothing contradicts it, and something could not be checked. A redacted record is never better than this | A relation that rests on such records alone is `inferred` with low confidence |
| `excluded` | A check failed | It supports nothing and is listed |

**What excludes a record** is a failed check of the record itself, of its place in the stream, of its batch or of the manifest of the batch. Four checks are the exception, because they say nothing about the content of a record that is there: a record of the batch that is missing from the export (`record_in_export`), the batch as it was received (`batch_original`), its custody entries (`custody`) and the time of its arrival (`arrival_times`). A failure elsewhere, for example in a ledger, excludes no record either. It makes the verdict `fail`, which every output repeats.

**A record is `verified`** only when a key that the reader trusts signed its batch, its place in the batch and its derived fields were checked with a good result, and no check of the record or of the key was left open. An unsigned batch gives `unverifiable`.

Every output names the export, the trust file, the verdict, the number of findings of each kind and the versions of the engine, its mapping and its rules. It counts the records by `source_kind`, so that a synthetic event is never taken for one that a kernel gave.

### 2. The graph

Nodes have the three kinds of W3C PROV. Activities are processes. Entities are files, network endpoints, records and batches. Agents are workloads, users and collectors.

**The ID of a node is readable** and made of what identifies the thing. The prompt proposed a hash. A readable ID can be checked by eye and compared between bundles, and it needs no tag of its own.

| Node | ID | When two records mean the same thing |
|---|---|---|
| Process | boot, process ID, start time | Always. A process ID that is used again has another start time |
| File | boot, cgroup, path | Only for an absolute, complete, verbatim path with a known cgroup, and never in a redacted export. Every other path is a node of its own record |
| Endpoint | protocol, address, port; for an address that is not public also boot and cgroup | Two containers can use one private address for two machines. A redacted address is a node of its own record |
| Workload | collector, workload ID | The ID comes from that collector's configuration |
| User | boot, numeric user ID | No name is looked up |

A file node is a path as a program asked for it, not the file behind it. There is no node for an executable: no event states the path of one. The task name is an attribute of the process, because a program can choose it.

| Edge | From what | Status |
|---|---|---|
| process `started_by` process | The parent that an exec states. Never an exit: by then the kernel may have given the process another parent | `observed`; `unknown` when no exec of the parent is at hand |
| process `used` file | A successful open, rename or unlink. An open says which access was asked for, not that anything was read or written | `observed` |
| process `used` endpoint | An established connection | `observed`; `unknown` for a connect whose end nobody saw |
| file `derived_from` file | A successful rename. Names can be exchanged, so these edges can form a circle | `observed` |
| process `associated` workload | The sensor's own rule | `inferred`: `high` for a configured cgroup, `medium` for a pattern of cgroup paths, otherwise `low`, and never more than the event states |
| process `associated` user; process `observed_by` collector; record `derived_from` batch | The record itself | `observed` |

`generated` and `deployed_as` are in the vocabulary. Nothing that is collected today states them, so no mapping gives them. `started_by` is an addition to the edges of the constitution.

**Status rules, version 1.**

1. Something that is named and not shown is `unknown`.
2. Without a verified record a relation is `inferred` with low confidence.
3. What a rule concludes is `inferred` with the confidence of the rule. More records of the same kind do not raise it.
4. What a verified record states is `observed`.
5. It is `corroborated` when two verified records come from independent sources. These differ in source, kind of source and collector. Two streams of one sensor do not corroborate each other. With today's sources only test data reaches this status.

**No rule looks at how close in time two records are.**

Failed calls, connections that were never established and events without a mapping give no edge. They are listed with the reason, so nothing disappears silently.

### 3. The timeline

**Lanes.** Records of one collector on one boot are ordered by its monotonic clock. Records without that clock are ordered by the numbers of their stream. Two records of different streams with the same clock value have no order.

**Intervals.** Each record has an interval in UTC in which the event happened. A missing bound is never read as no error: that side is open. An interval says what it rests on:

| Basis | Interval |
|---|---|
| Time of the event, with a bound | Both sides |
| Time of the observation, with a bound | Only the latest moment. How long the event had waited before somebody saw it is not stated |
| Assumption of the reader | Both sides |

`--assume-max-skew-ms` lets the reader assume how far a stated time is from the event at most, for every record without a bounded event time. The assumption never makes an interval narrower than the source's own bound. The output says so in the entry and at the top.

A ForgeSensor event states an observation time and no event time. For kernel events both are the moment of the hook, but whether that counts as the event time is still open (ADR-0026, DC-SEN-049). Until it is decided, sensor events of two machines have a proven order only with that assumption.

**Order between lanes.** The order inside a lane narrows the intervals of its entries: nothing later can have happened earlier. An entry comes before one of another lane only when the whole of its interval does. When the bounds of a lane contradict its proven order, at least one of them is wrong, and none of that lane is used.

**What is shown.** The entries stand in one order that agrees with everything proven, and the document says that it is not the only one. Each entry names the last entries of other lanes that are proven to be earlier. Parts of the list where some pair cannot be ordered are marked as undecided, with the reason: overlapping intervals, or no bound.

### 4. Coverage

Graph and timeline carry the same annotations about what was collected: gaps with the part that a declared loss or the scope of the export explains, a stream of which every record is excluded, loss markers and counts, the hooks at the start and their changes, silences, a missing start, and the end of the stream, which no contract states yet.

No record says how often a heartbeat is due. The usual time is the median of at least three intervals. A silence of more than twice that is reported. With fewer heartbeats the annotation is `heartbeat_absent`.

**A list without an annotation does not show that nothing is missing.** Both documents say so.

### 5. The same input gives the same bytes

The output is canonical JSON (ADR-0024) and does not depend on the order of the records. Above a limit there is an error and no partial graph. The optional Mermaid drawing shows the verdict and how many records were left out, because a picture is passed on without its document. It leaves records and batches out, and reduces text from evidence to a small set of signs, so that nothing in it can end a label.

### 6. Contracts and commands

The two documents have contracts, `provenance-graph.v1` and `timeline.v1`. The verifier writes them with `graph` and `timeline`. Each command checks the bundle first and gives the verdict as its exit status. It writes the document for every verdict, because an investigator of a damaged bundle needs what is left of it. When the export manifest cannot be read there is no document, since nothing then says what the bundle is.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Hashes as node IDs | They hide what a node stands for. Short values such as a user ID can be guessed from them anyway |
| Connect events that are close in time | Time proximity alone is not attribution (constitution, section 8) |
| Take the time of an observation for the time of the event | What was seen late would be "proven" to have happened late |
| One list sorted by time | It states an order that the clocks do not support |
| Use the good bounds of a lane that contradicts itself | Nothing shows which of them are good |
| Read `heartbeat_missing` from the ledger only | It speaks of what arrived at the vault. The records show when the collector itself was silent. The verifier reports the ledger's entry (ADR-0053) |

## Consequences

- With bounds missing in many sensor records, most lanes of different machines stay undecided. That is the true state of the evidence.
- A path under two cgroups gives two nodes, also when both see the same file.
- An investigator reads processes by boot, process ID and start time, and not by program.

## Follow-ups

- Mappings for model, tool, Git, build and deployment evidence, with the phases that collect it. They are the first that can give `corroborated`, `generated` and `deployed_as`.
