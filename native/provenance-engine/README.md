# Provenance engine

From records that somebody else verified to a graph of what they state (FR-FOR-007) and a timeline that shows which order is proven (FR-FOR-008). The rules and their reasons are in [ADR-0055](../../docs/adr/ADR-0055-provenance-graph-and-timeline.md).

**Status:** in progress (Phase 2C), for development with synthetic data. What was run is in [the evidence record](../../docs/evidence/phase-2c/README.md).

It is a library of pure functions: no storage, clock, network, randomness or model. **It verifies nothing.** Its caller says for each record whether it is verified, unverifiable or excluded. Today the caller is [`forge-evidence-verify`](../forge-forensics/verifier/README.md), which is also the way to use it.

| Function | Gives |
|---|---|
| `build_graph`, `graph_to_json`, `graph_to_mermaid` | Nodes and relations, each with its status, method, confidence and evidence IDs; the document; a drawing |
| `build_timeline`, `timeline_to_json` | Lanes, entries with intervals, what is proven to come first, and the parts that stay undecided |
| `describe_coverage` | Gaps, declared losses, silences and what else is known to be missing. Both documents carry it |

Records that are not verified change nothing that is said on the ground of verified ones. They have nodes, relations and lanes of their own, each of them marked.

## What the results do not say

- No annotation does not mean that nothing is missing.
- The order of the entries in a timeline is one of several that agree with the evidence. Only `proven_after` and the lanes state what is proven.
- A file is a path as a program asked for it, and a process has a boot, a number and a start time, not a program.
- `started_by` is a conclusion from the parent at the time of the exec. It names the wrong process when the one that started it had already ended.
- The engine draws no conclusion from two events being close in time. A reader who does goes beyond the evidence.

## Tests

`ctest --preset dev -R '^Provenance\.'`, and `ProvenanceInputTest` in the verifier for real bundles.
