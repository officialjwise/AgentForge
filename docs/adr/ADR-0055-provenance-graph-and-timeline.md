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
| `excluded` | A check failed | It supports nothing and is listed. A loss that it states explains no gap |

**What excludes a record** is a failed check of its own proof (the record, its place in the batch, the batch, the manifest and what the ledger says about them), or a contradiction with another record or batch that a trusted collector signed. When two signed batches cover the same numbers, the records of both are excluded, because nothing says which is right. The batches after them are judged without the two. Four checks are the exception, because they say nothing about the content of a record that is there: a record of the batch that is missing from the export (`record_in_export`), the batch as it was received (`batch_original`), its custody entries (`custody`) and the time of its arrival (`arrival_times`). A failure elsewhere excludes no record either. It makes the verdict `fail`, which every output repeats. A record that no trusted collector signed is excluded when any check of it or of its batch failed.

**The report does not decide the standing of a signed record.** It is made of everything in the bundle, and one added line can make a good record fail in it, for example a manifest that overlaps the good ones. So the verifier checks the signed part again and alone: the manifests that trusted collectors signed, and of each record the envelope that the ledger names. In a full export nobody can take the standing of a record away by adding a manifest, a record, an envelope or a proof without the key of a trusted collector. The verdict stays `fail`.

**A time proof counts for the standing only when it is whole.** With `--allow-local-anchors` the time of an anchor decides whether the signature of a key that has ended still counts. Nobody signs the receipt of an anchor, so the verifier takes the time in the signed checkpoint when it is the later one (ADR-0053, section 5). The time reaches a batch only through the ledger. So the chain of the evidence ledger has to be whole, the files of the checkpoints and receipts have to be the ones that the export manifest names, and the signature of that manifest has to be good. Otherwise the standing is what it is without the option: a key without an end needs no time proof, and the records of a key that has ended are not verified. The other side of it: whoever breaks the receipts also removes the proof that a batch is older than its key, and its records can then be verified, as without the option.

Other changes can still take it away:

- A change of what the record is checked with: its own lines, the ledger (an added entry too), the scope of the case or the manifest of the export. The ledger says which envelope and which batch are meant, and without it nothing does.
- Any change of the ledger, the checkpoints or the receipts, for the records of a key that has ended. They lose their time proof.
- An original that is removed. In an export of whole batches nothing else has what the source signed, so the records of that batch cannot be compared with it and are excluded. The verifier cannot tell this from a source record that was changed.
- An empty or an unfinished line. The whole file is then not read, and without the envelopes or the manifests of the batches no record is verified.
- A record of a key that names an earlier end of it than the trust file, whoever added it. The reader has to ask then, and the records are `unverifiable`.

**In a redacted export there is no second check.** Its ledger names no record, so nothing says which of two envelopes is meant. No record of it is ever verified, and an added line can turn some of them from `unverifiable` into `excluded`. Only the hash of each file in the signed manifest shows that nothing was added, and the report says when it does not fit.

**A record is `verified`** only when a key that the reader trusts signed its batch, its place in the batch and its derived fields were checked with a good result, the ledger names it, and nothing about the content of the record or about the key was left open. An open point about its neighbours in the stream, for example a record before it that is missing, does not lower it: the signature covers its own number. An unsigned batch gives `unverifiable`.

**Records that are not verified change nothing that is said on the ground of verified ones.** Anybody can write an unsigned record that names a good collector, its boot and its processes. So:

- A verified exec, connect or relation is completed by verified records only.
- When a relation has records of both kinds, the verified ones alone decide its status, confidence and time.
- Every node, and every name, exec and exit of a process, says whether a verified record states it. That a workload could not be resolved is taken from verified records alone as soon as one of them names the process, also only as a parent.
- What a redaction took out is not called unknown or unresolved where the record still tells the two apart. A workload that was found in the map of the sensor has no node in a redacted export and does not count as unresolved. One that was found only through `/proc` does count, because a redacted record does not tell it from one that was not found. A hidden path is not called a relative one. A connection without its address has the reason `remote_side_redacted` in a redacted export: the record does not show the other end, and it may not show either whether the sensor knew it.
- In the timeline they have lanes of their own. The undecided parts are listed once for all entries and once for the verified ones.
- They fill no gap and end no silence of a stream that has verified records.

They are shown all the same, and marked. The drawing marks every node and every relation that rests on no verified record, because a picture is passed on without its document. In a redacted export nothing is verified, and the same rules then work with what there is. Tests compare the results with and without such records.

Every output names the export, the trust file, the verdict, the number of findings of each kind and the versions of the engine, its mapping and its rules. It counts the records by `source_kind`, the verified ones apart from the others, so that a synthetic event is never taken for one that a kernel gave.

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
| process `started_by` process | The parent at the time of an exec | `inferred`, `medium`; `unknown` when no exec of the parent is at hand |
| process `used` file | A successful open, rename or unlink. An open says which access was asked for, not that anything was read or written | `observed` |
| process `used` endpoint | An established connection | `observed`; `unknown` for a connect whose end nobody saw |
| file `derived_from` file | A successful rename. Names can be exchanged, so these edges can form a circle | `observed` |
| process `associated` workload | The sensor's own rule | `inferred`: `high` for a configured cgroup, `medium` for a pattern of cgroup paths, otherwise `low`, and never more than the event states |
| process `associated` user; process `observed_by` collector; record `derived_from` batch | The record itself | `observed` |

**Why `started_by` is not `observed`.** The prompt asked for that. The sensor reads the parent at the moment of the exec. When the process that started another one ends before that, as a shell does that puts a program in the background, the kernel has already given it another parent. The record then names the init process or a subreaper. What is observed is only who the parent was at the exec, and that it started the process is a conclusion. The method is named `sensor_parent_at_exec`. The parent at an exit is less certain still and gives no edge.

**A closed connection** counts as one that was established only after a state that needs one (`established`, `fin_wait1`, `fin_wait2`, `close_wait`, `last_ack`, `closing`, `time_wait`). After `syn_sent` the connect failed. Any other state shows nothing.

`generated` and `deployed_as` are in the vocabulary. Nothing that is collected today states them, so no mapping gives them. `started_by` is an addition to the edges of the constitution.

**Status rules, version 1.**

1. Something that is named and not shown is `unknown`.
2. Without a verified record a relation is `inferred` with low confidence.
3. What a rule concludes is `inferred` with the confidence of the rule. More records of the same kind do not raise it.
4. What a verified record states is `observed`.
5. It is `corroborated` when two verified records come from independent sources. These differ in source, kind of source and collector, and both collectors are known: an unknown one can be the same. Two streams of one sensor do not corroborate each other. With today's sources only test data reaches this status.

**No rule looks at how close in time two records are.**

Failed calls, connections that were never established and events without a mapping give no edge, and no file or endpoint either. They are listed with the reason, so nothing disappears silently. So is a connect whose connection another event of the same socket shows (`part_of_an_established_connection`): that event supports the relation, and the connect is not among its records.

### 3. The timeline

**Lanes.** Records of one collector on one boot are ordered by its monotonic clock, the verified ones apart from the others. Two records of different streams with the same clock value have no order. Records without that clock form a lane by stream that nothing orders: a source numbers its records in some order, which is no order in time. The prompt took the numbers for an order. With the clock at hand the code finds streams that were numbered otherwise. Only the intervals of such records order them.

**Intervals.** Each record has an interval in UTC in which the event happened. A missing bound is never read as no error: that side is open. An interval says what it rests on:

| Basis | Interval |
|---|---|
| Time of the event, with a bound | Both sides |
| Time of the observation, with a bound | Only the latest moment. How long the event had waited before somebody saw it is not stated |
| Assumption of the reader | Both sides |

`--assume-max-skew-ms` lets the reader assume how far a stated time is from the event at most, for every record without a bounded event time. The assumption never makes an interval narrower than the source's own bound. The output says so in the entry and at the top.

A ForgeSensor event states an observation time and no event time. For kernel events both are the moment of the hook, but whether that counts as the event time is still open (ADR-0026, DC-SEN-049). Until it is decided, sensor events of two machines have a proven order only with that assumption.

**Order between lanes.** The clock of a lane narrows the intervals of its entries: nothing later can have happened earlier. A bound that comes from an assumption keeps that mark on every entry it reaches. An entry comes before one of another lane only when the whole of its interval does. When the bounds of a lane contradict its proven order, at least one of them is wrong, and none of that lane is used.

**What is shown.** The entries stand in one order that agrees with everything proven, and the document says that it is not the only one. Each entry names, of every other lane, the entry that ends last among those proven to be earlier. Parts of the list where some pair cannot be ordered are marked as undecided, with the reason: overlapping intervals, or no bound.

### 4. Coverage

Graph and timeline carry the same annotations about what was collected: gaps with the part that a declared loss or the scope of the export explains, a stream of which every record is excluded, loss markers and counts, the hooks at the start and their changes, silences, a missing start, and the end of the stream, which no contract states yet.

No record says how often a heartbeat is due. The usual time is the median of at least three intervals. A silence of more than twice that is reported. With fewer heartbeats the annotation is `heartbeat_absent`.

Three things that the prompt asked for as annotations are elsewhere. Unverified items, anchors that are missing or not independent, and checkpoints concern the ledgers of the vault and no place in a stream: both documents count the first two by reason in `verification.findings`, and the verifier's report names each of them. Redacted fields are said once for the whole document (`input.is_redacted`), because an export is redacted as a whole. In place of an annotation for every record that could not be verified there is one for each stream (`unverified_records`), and every entry and node carries its standing.

That records are outside the export (`outside_export`) is the statement of the vault under its export key, and no proof. In a full export it covers only the numbers that the ledger does not name. A record that the ledger names and that is not there is unexplained.

**A list without an annotation does not show that nothing is missing.** Both documents say so.

### 5. The same input gives the same bytes

The output is canonical JSON (ADR-0024) and does not depend on the order of the records. Above a limit there is an error and no partial result. A timeline has at most 2,000 lanes, because the work and the result grow with their square. Records that are not verified count towards the limits too. So whoever adds enough of them causes an error and no document; a wrong document they cannot cause. The optional Mermaid drawing shows the verdict and how many records were left out, because a picture is passed on without its document. It leaves records and batches out, and reduces text from evidence to a small set of signs, so that nothing in it can end a label.

### 6. Contracts and commands

The two documents have contracts, `provenance-graph.v1` and `timeline.v1`. The verifier writes them with `graph` and `timeline`. Each command checks the bundle first and gives the verdict as its exit status. It writes the document for every verdict, because an investigator of a damaged bundle needs what is left of it. When the export manifest cannot be read there is no document, since nothing then says what the bundle is.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Hashes as node IDs | They hide what a node stands for. Short values such as a user ID can be guessed from them anyway |
| Connect events that are close in time | Time proximity alone is not attribution (constitution, section 8) |
| Take the time of an observation for the time of the event | What was seen late would be "proven" to have happened late |
| Leave out every record that is not verified | A redacted export would show nothing, and a reader would not learn what else was there |
| Take the standing from the report | One added line would exclude every record of a stream |
| Use such records and mark the result as a whole | One unsigned record would then take the certainty from everything a good one says |
| One list sorted by time | It states an order that the clocks do not support |
| Use the good bounds of a lane that contradicts itself | Nothing shows which of them are good |
| Read `heartbeat_missing` from the ledger only | It speaks of what arrived at the vault. The records show when the collector itself was silent. The verifier reports the ledger's entry (ADR-0053) |

## Consequences

- With bounds missing in many sensor records, most lanes of different machines stay undecided. That is the true state of the evidence.
- A path under two cgroups gives two nodes, also when both see the same file.
- An investigator reads processes by boot, process ID and start time, and not by program.

## Follow-ups

- Mappings for model, tool, Git, build and deployment evidence, with the phases that collect it. They are the first that can give `corroborated`, `generated` and `deployed_as`.
