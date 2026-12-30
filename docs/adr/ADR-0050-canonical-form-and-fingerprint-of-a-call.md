# ADR-0050: The canonical form and the fingerprint of a call

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-24; items 6, 7 and 9 changed on 2026-12-30 with Phase 5A.2 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 5A.1 Claude Code session |
| Finalize in | Phase 5A gate review, before the first program stores a fingerprint. Until then the form is a draft |
| Related | [ADR-0049](ADR-0049-policy-rules-and-evaluation.md); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md) (canonical form of evidence); [ADR-0061](ADR-0061-decisions-approvals-and-permissions.md) (approvals and permissions); [prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md) (5A-F06, 5A-N02); FR-POL-002, NFR-POL-001 |

## Context

Whoever agrees to something agrees to one exact call: this tool, these arguments, this repository. If anything about the call changes, the agreement must not cover it any more (FR-POL-002). So a call needs a fingerprint that is the same for the same call and different for any other one.

That is harder than it sounds. The same JSON can be written in many ways. A schema fills in defaults. `src/../.env` and `.env` are the same file. If the program that decides reads a call differently from the program that carries it out, something else happens than what somebody agreed to.

## Decision

1. **One call, made once.** `prepare(facts)` checks everything and gives back a call that nobody can change any more, or a refusal. The decision and the fingerprint both come from this one object. The same object holds the arguments that go to the tool, so nobody reads them a second time from another source.

2. **RFC 8785, written by us, and strict.** What has no canonical form is refused and never repaired: a missing value, an infinite number, half of a character, a computed member, an object that is no plain data. A refusal says what is wrong and where, and never contains the value, because arguments can hold secrets.

3. **Arguments are checked against the schema of the tool.** Defaults are filled in. A member that the schema does not name is refused, also where the schema forgot to say so. A value of the wrong type is refused and not converted.

4. **A path has one spelling.** A path with `..`, `./`, a backslash, a colon, two slashes, an invisible character, or a short name of Windows is refused and not worked out.

5. **A tool is pinned before it is used.** An administrator registers the schema, the risk, and what the arguments say about files. The fingerprint contains the tool's server, version and name and the hash of its schema. A changed schema is another tool.

6. **Schemas can use a listed part of JSON Schema.** Other words are refused when the tool is registered. That includes `pattern`: a regular expression from somebody else can keep the engine busy for minutes, and leaving it out in silence would be worse. 5A.3 decides on a matcher that always ends in time. `uniqueItems` is permitted for lists of simple values only, because every list or object in it would be compared with every other one.

7. **The fingerprint** is `sha256:` and the SHA-256 of the canonical JSON of these members. 5A-F06 lists them, except for the three that came with Phase 5A.2:

   `domain` (`agentforge/approval-binding/v1`), `tenant_id`, `project_id`, `principal_id`, `principal_type`, `action`, `starts`, `tool` (`server_id`, `server_version`, `tool_name`, `schema_sha256`, or null), `arguments`, `resources` (sorted), `environment`, `run_id`, `attempt_id`.

   - `project_id`: it decides who may agree. Null for what belongs to no project.
   - `principal_type`: whether the person asked, or an agent for this person, or a program, or whether nobody knows. The ID of the principal is the same for a person and their agent, so without this member both calls would have one fingerprint.
   - `starts`: whether it starts a program, a shell or a terminal, or nothing.

   For the steps of the runtime, `arguments` holds `request_hash`: the hash that the runtime makes over what it is about to do (Phase 4A), for a run the hash of its specification. When a run is resumed, `arguments` also holds the attempt before, because the specification does not contain it. The fingerprint takes this hash as it is. Where an approver is shown the content, it is made again out of that content and compared (ADR-0061, item 6).

8. **What was judged is part of it, as far as it is about the target.** A resource stands in the fingerprint with its branch and whether that branch is protected. If somebody protects the branch after the agreement, the agreement no longer counts. The mode, the risk of the tool, the state of the organization and the budget are not part of it. They are judged again right before the call is carried out.

9. **The fingerprint is not the approval.** The end and the one-time value that FR-POL-002 asks for belong to the approval. It has a fingerprint of its own, which contains this one (ADR-0061, item 5).

[`fixtures/policy/binding.v1.json`](../../packages/contracts/fixtures/policy/binding.v1.json) has examples for programs in other languages. A separate program that shares no code with the engine worked them out.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| The canonical function that the API already has | It drops missing members, turns an infinite number into `null` and accepts broken characters. That is fine for its purpose, and not for this one |
| The form of the evidence contract (ADR-0024) as it is | It allows whole numbers only. Tools also take fractions. The two do not meet: evidence gets the fingerprint, never the arguments |
| Repairing input, for example resolving `..` | Two programs would have to repair in exactly the same way for ever |
| Hashing the text that the model wrote | The same call in another spelling would need another agreement, and defaults of the schema would be missing |
| A library for RFC 8785 | About sixty lines, and the refusals of item 2 would still be ours |

## Consequences

### Positive

- An agreement covers exactly one call. In a test with 10,000 made-up calls, every single change gave another fingerprint, and another order of members never did (5A-N02).
- What is judged, what is agreed to and what is carried out cannot drift apart as long as callers use the prepared call.

### Negative and risks

- Some tools cannot be registered as they are, because their schema uses a word that is not listed. Their schema has to be rewritten, or 5A.3 extends the list.
- Some honest calls are refused, for example a file with a colon in its name.
- A new attempt of a run needs a new agreement, because the attempt is part of the fingerprint.
- Changing the form later makes stored fingerprints useless. That is why it stays a draft until 4A is reviewed and 5A.2 starts to store them.

## Follow-ups

- 5A.3: which regular expressions a schema may contain, and what checks them.
- 4A: the specification of a run and its hash are a draft as well. Both become final together.

## Owner decisions pending

None. The form is a technical choice. The owner decides at the gate of Phase 5A whether it is accepted.

## References

- [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), JSON Canonicalization Scheme
- [JSON Schema 2020-12](https://json-schema.org/draft/2020-12)
- [Prompt 05a](../../prompts/05a-policy-approval-mcp-gateway.md)
