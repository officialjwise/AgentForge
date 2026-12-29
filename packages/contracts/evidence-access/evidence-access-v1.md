# Evidence access interface v1

| | |
|---|---|
| Status | Draft (Phase 2B). Contracts, golden vectors and pure rules only. **No vault, command or service implements this interface yet**, so no evidence can be read through it |
| Readers | Implementers of the vault (Phase 2B) and of the control plane's evidence client (Phase 3B) |
| Schemas | `schemas/evidence-access/case-scope.v1.schema.json`, `access-request.v1.schema.json`, `access-response.v1.schema.json` |
| Registries | `schemas/evidence-access/operations.json`, `error-codes.json` (append-only) |
| Vectors | `fixtures/evidence-access/`, written by `native/evidence-integrity/tools/evidence_access_vectors.cpp` |
| Reference code | `native/evidence-integrity/access/` (C++), `test/support/evidence-access.ts` (test reference in TypeScript) |

The schemas are the source of truth for each field. This document defines what a schema cannot express. Where they disagree, fix the disagreement; do not pick one silently. MUST, MUST NOT and MAY have their ordinary normative sense.

## 1. Who states what

- The control plane authenticates the person, authorizes the access and owns cases, members and scope versions. It signs one request document for each attempt.
- The vault authenticates the **service**, applies the scope it has registered, writes the custody records and releases data. It records the principal as attested by that service. It never claims to have authenticated the person.
- A signature shows that a key enrolled for the service signed the document. It does not show that the control plane's decision was right, or that a person saw the data.

## 2. Canonical form, hashes and signature

Profile `agentforge-jcs-1`, tagged SHA-256 and Ed25519 as in ADR-0024 and ADR-0025. Three tags are added:

| Value | Tag | Input |
|---|---|---|
| `scope_digest` | `agentforge/evidence/v1/case-scope` | The canonical case scope document |
| `query_hash` | `agentforge/evidence/v1/access-query` | The canonical `query` object |
| `signature.value` | `agentforge/evidence/v1/sig/access-request` | The canonical `request` object |

The document as sent does not have to be in canonical form: the vault parses it strictly and canonicalizes `request` itself. A document with a duplicate member name is refused.

## 3. One request, one use

- `access_id` names one access: one API request, or one page of a list. `idempotency_key` is the same for each of its attempts. `attempt` starts at 1.
- A retry is a new attempt: a new decision, a new nonce, new times, a new signature. The control plane stores the attempt number before it sends the request.
- The vault refuses a nonce it has already seen, an attempt number already used for the access, and an idempotency key used for a different request, all with `request_replayed`.
- Each service has its own space of idempotency keys. Two requests with one key are the same request when `tenant_id`, `case_id`, `operation`, `access_id` and `query_hash` are equal, and different otherwise. Nothing else is compared: a new attempt has a new decision, new times and a new nonce, and MAY name a newer scope version.
- The table of nonces is bounded and lives as long as the process. When it is full of live entries the vault refuses with `limit_exceeded`; it never admits a request it cannot remember. After a restart, the attempt number in the custody ledger is what refuses a second use.

## 4. Verification at receipt

Checked once, in this order, before the vault writes anything. The first failure is the answer.

| Step | Check | Answer when it fails |
|---|---|---|
| 1 | Strict parse, the request contract and its rules beyond the schema | `request_invalid` |
| 2 | `key_id` names a service key record (`evidence/service-key-record.v1`, purpose `access_request_signing`) of this `service_id` that the service's active enrollment lists. It is not revoked, the receipt time is within its validity, and it is not a test key unless the configuration allows test keys | `caller_not_authenticated` |
| 3 | The signature | `caller_not_authenticated` |
| 4 | `audience` is this vault | `request_invalid` |
| 5 | `expires_at_utc` is at most the maximum lifetime after `issued_at_utc` | `request_invalid` |
| 6 | `issued_at_utc` is at most the clock skew allowance ahead of the receipt time | `request_invalid` |
| 7 | The receipt time is before `expires_at_utc`; at the exact instant the request has expired | `request_expired` |
| 8 | `query_hash` | `request_invalid` |
| 9 | The operation is known, then its query is valid, including the order of two bounds; for `case_scope.register` the request's tenant, case, version and digest are the document's | `operation_unsupported`, then `request_invalid` |
| 10 | The nonce | `request_replayed` or `limit_exceeded` |
| 11 | The case scope (section 5) | The scope codes |

- An unauthenticated caller receives no answer that depends on anything after step 3.
- A key that signs evidence (`evidence/key-record.v1`) never authenticates a request, and a service key never verifies evidence. The two are different contracts, and one `key_id` cannot be registered as both.
- Expiry is not checked again for the same call. A call that runs is bounded by the vault's own time limit.
- The skew allowance concerns the issue time only. It never extends the expiry.

| Setting | Range | Default |
|---|---|---|
| `access.request_max_lifetime` | 1 to 60 whole seconds | 10. Provisional, for local development; no production value is set |
| `access.clock_skew_allowance` | 0 to 5 whole seconds | 0 |

A value outside its range is refused. It never falls back to a default.

## 5. Case scope registration

Scope versions are numbered from 1 by the control plane. The vault keeps every version it registered and serves only under the last one.

**Registration.** The rows apply from the top; the first that matches decides.

| The vault holds, for this case identifier | Proposed | Decision |
|---|---|---|
| Nothing | Version 1 without a resolution | Append |
| Nothing | Another version | `scope_version_unregistered` |
| Nothing | Version 1 with a resolution | `request_invalid` |
| A case of another tenant | Anything | `not_found`, a rejection log entry and an operator alert. The other tenant's case, reads and records are untouched, and the answer carries nothing about it |
| A last version that is a revocation | A repeat | Acknowledge again |
| A last version that is a revocation | Anything else | `scope_revoked` |
| An open conflict | A valid resolution (below) | Append, and the conflict is closed |
| An open conflict | Anything else | `scope_conflict` |
| The same version with the same digest | No resolution, or the stored one | Acknowledge again; append nothing |
| The same version with the same digest | Another resolution | `request_invalid` |
| The same version with another digest | | Append a scope-conflict record; `scope_conflict`. Every read is refused from then on |
| A higher last version, the number superseded | | `scope_stale` |
| A last version more than one below | | `scope_version_unregistered` |
| The version directly below | With a resolution | `request_invalid` |
| The version directly below | Without a resolution | Append |

Every refusal within the tenant's own case carries the registered version number.

**A valid resolution** names the open conflict, has a version higher than the registered one, and lists **exactly** the numbers it skips: from the registered version plus one to its own version minus one, or null when it skips none. A superseded number can never be registered afterwards. The `decision_id` names the person's decision. The vault checks its form and records it; it cannot check that the person was entitled to decide, which is the control plane's authorization.

**Concurrency.** The vault decides and appends under one lock for the tenant. Of two resolutions of one conflict, the second meets the state that the first left.

**Requests.** Every operation with `scope_check` `exact` is served only when the request's version and digest equal the registered ones and its `purpose` equals the purpose of the registered scope. The rows apply from the top.

| The request names | Answer |
|---|---|
| A case this tenant has not registered, including a case of another tenant | `case_not_registered`. The two are indistinguishable |
| A revoked case | `scope_revoked` |
| A case with an open conflict | `scope_conflict` |
| An older version | `scope_stale` |
| A newer version | `scope_version_unregistered` |
| The registered version with another digest | `scope_conflict`, and the vault records the conflict |
| The registered version and digest with another purpose | `scope_outside_case` |

The purpose of a case changes only with a new scope version. For the operations with another `scope_check`, the request's `purpose` states why the call is made and is recorded without a comparison.

**Reason.** None of the operations in registry version 1 requires a `reason`, so none of them answers `reason_required`. A stated reason is recorded; null is accepted. An operation added later that requires one says so here.

**What a caller can still learn.** Registering a case identifier that is free succeeds and registering one that another tenant holds does not. An authenticated service with someone else's case identifier can therefore learn that it is in use. Case identifiers are issued by the control plane and not guessable, and each such attempt alerts the operator.

**What is in scope.** A record is in scope when its tenant is the case's, its `source_id` is listed, its ingestion time is within the bounds (lower inclusive, upper exclusive), and, when ranges are given, its evidence ID is in one of them.

When a scope is registered, the vault does not check that a listed source is enrolled. A scope with an unknown or mistyped `source_id` is registered like any other and finds nothing for that source. The next operation answers that question.

**Confirming the sources** (`case_scope.confirm_sources`, since minor version 1.1). The vault says which sources of the registered scope belong to the case's tenant. The query has no parameters. The scope is compared exactly, by the table above, so an answer belongs to one version of the scope.

| `enrolled` | Meaning |
|---|---|
| true | Some version of an enrollment of a collector of this tenant listed the source. The status of the enrollment does not matter: suspended, revoked and replaced ones count |
| false | No enrollment of this tenant ever listed it |

- `sources` holds exactly the sources of the registered version, in the order of the scope.
- true does not mean that the source belongs to this tenant only: two tenants can enroll the same name. It does not mean that the source may send now, or that it ever sent anything.
- The vault looks only at the enrollments of the case's tenant. A source of another tenant and one that nobody has are answered alike, and nothing else, a record included, shows a difference.
- false can become true through a later enrollment. true stays true as long as the vault's registry log is whole. A caller that was told true and later hears false for the same tenant and vault treats that as an alarm, because the log may have been replaced by an older one, and not as a change.
- The answer releases no evidence. The vault appends no custody record for it, and `custody_id` is null. A refusal is recorded like that of every other operation.
- As with every operation whose scope is compared, a request that names the registered version with another digest opens a conflict. Every read of the case is then refused until the conflict is resolved.

**What is not in scope** is answered in one of two ways, so that an answer never shows that a record outside the case exists:

- What the request itself shows, from the scope alone: a `source_ids` filter with a source the scope does not list, or another purpose. `scope_outside_case`.
- An evidence ID that is not a record in scope: `not_found`, whether the tenant has such a record or not. `custody.record_access` with one such ID records nothing for any of them.

## 6. The response

One document per request. It is not signed: the channel is local. A vault on another host would need that decision again.

A caller uses a response only when **all** of these hold, and otherwise discards everything it received:

1. The exit code and the document agree (section 7): 0 with `served`, or the exit code that `error-codes.json` registers for the code of a `refused` response. A code the caller does not know is a refusal when the exit code is 3, 4 or 5. Every other combination counts as exit code 1.
2. The document parses strictly and satisfies the response contract.
3. `access_id`, `attempt` and `operation` are those of its own request. In a refusal all three MAY be null instead, when the vault could not authenticate the request and so does not repeat what it said.
4. For `served`: `result` satisfies the definition that `operations.json` names, each envelope satisfies `evidence/envelope.v1`, and a read names its `custody_id`.
5. For `case_scope.register`: `registered.scope_version` and `scope_digest` are the ones it sent, unless its version was an old one repeated.
6. For `case_scope.confirm_sources`: `registered.scope_version` and `scope_digest` are the ones it sent, and `sources` names exactly the sources of that scope. An answer that fails this says nothing: it is not a false.

A refusal carries a code and, for the scope codes, the registered version. It carries no message text and no evidence data. The registry states for each code whether another attempt can help.

**Pages.** A page can hold fewer entries than its limit, because the vault also bounds the size of a document (1 MiB). Only `next_cursor` null means the last page.

- The first page fixes the last ledger position that the list covers, and the cursor carries it. Later entries do not appear in this list, so the pages have no hole and no repetition. A new list shows them. The position is fixed before the vault appends the custody record of the first page, so a `custody.history` never contains the records of its own reading.
- A cursor is bound to the tenant, the case, the scope version, the operation and the filters. Used with another value of any of them it is `cursor_invalid`. After a new scope version the caller therefore starts the list again. The limit MAY change from page to page.
- `ingest_from_utc` and `ingest_until_utc` of `evidence.list` are intersected with the bounds of the scope. A bound outside the scope is not refused and never widens it. When both are set, the second must be later than the first, otherwise the request is `request_invalid`.

**What `custody.history` returns.**

| Query | Returned |
|---|---|
| `evidence_id` null | The custody records whose `case_id` is the case |
| `evidence_id` set | Of those, the accesses that name this record in `evidence_ids`, each with the outcome records of the same `access_id` and attempt, which do not name it themselves. In addition the acquisition, verification, hold and disposal records of the batch that contains it |

- Without an `evidence_id` this is the history of the **case**, not the full chain of custody of its evidence: acquisition, verification and disposal records often belong to no case (`case_id` null) and are then not among them. A caller MUST NOT present it as the full chain of custody.
- A record of another case is never returned, and nothing in the answer shows that there is one.
- For a record that belongs to no case, `evidence_count` and `reason` are null, because both could say something about evidence outside the case.
- `retention.state` and `hold_custody_ids` of `evidence.get` show the holds of this case only. A hold of another case still blocks disposal, but it does not show. An `eligible` record can therefore be one that cannot be disposed of.

`retention.state` is computed when the record is read. `original_disposed` means that an explicit command removed the acquired original. It is not erasure, and the record is not presented as verified now.

**Custody.** For every served read the vault appended `release_attempted`, durably, before the first byte left it. It appends `release_completed` after the whole document was written and flushed to the caller's channel. Neither states that a person saw the data.

For `evidence.list` and `evidence.get` the `release_attempted` record names the evidence records of the page or read in `evidence_ids`, sorted, with their number in `evidence_count`. An empty page has an empty list. The ledger alone therefore answers who was given an item.

**Reporting an access the control plane served itself** (`custody.record_access`), for example from its cache. The vault appends one record with the phase `access_recorded`, marked as reported by the control plane, with the evidence IDs of the query. It is neither `release_attempted` nor `release_completed`, because the vault released nothing in this call.

**Stating an outcome** (`custody.record_outcome`). It is accepted for a revoked case and for a case with an open conflict, because it is a fact about a past access and releases nothing.

| The target attempt, for the request's service, tenant and case | Answer |
|---|---|
| Is not in the custody ledger, or belongs to another service, tenant or case | `not_found`. The cases are indistinguishable |
| Has no outcome yet | The stated phase is appended and marked as reported by the control plane; `appended` is true |
| Has an outcome already, whoever recorded it | Nothing is appended; `appended` is false and `recorded_custody_id` names the record that stands |

The caller MUST NOT state an outcome while its call may still be running: it waits for the process to end, or ends it first. Otherwise the vault could complete the release after the outcome was stated.

## 7. The development command boundary

The contract of the command that the vault of Phase 2B provides ([README](../../../native/forge-forensics/README.md)). It does not meet one rule yet: opening the vault for a request still verifies every log of the request's tenant ([ADR-0040](../../../docs/adr/ADR-0040-development-evidence-vault.md), section 15).

```text
forge-evidence access --root <vault> --keystore <directory>
```

- Standard input: one signed request document, at most 256 KiB, then end of input. Arguments never carry request data.
- Standard output: one response document followed by a line feed, at most 1 MiB, and nothing else. Diagnostics go to standard error; they are not contract and never hold evidence data.
- One request per process. The caller starts the program from a fixed configured path, without a shell, with a time limit, a bound on concurrent processes and a cap on the output it reads.

| Exit code | Meaning |
|---|---|
| 0 | A `served` response was written completely, and its outcome is recorded |
| 1 | Reserved for a crash or an unhandled fault. Discard any output |
| 2 | Wrong usage: arguments or configuration. No response document |
| 3 | A `refused` response: the request |
| 4 | A `refused` response: the vault cannot serve now |
| 5 | A `refused` response: `internal_error` |

Any other exit, a signal or a time limit counts as 1. The caller cannot tell how far the vault came, so it records the access as failed or not known (`custody.record_outcome`), never as completed.

**Time limits.** There are three, and they are independent:

| Limit | Set by | At the limit |
|---|---|---|
| The request's lifetime | The control plane, within the vault's maximum | Checked once, at receipt. A call that has started is not stopped by it |
| The vault's call deadline | A typed setting of the vault, 30 seconds by default | Before the first byte: refused with `limit_exceeded`, exit code 4. After it: `release_failed` is recorded and the exit code is 1 |
| The caller's limit on the process | The control plane | The process is ended. How far it came is not known |

The caller's limit must be longer than the vault's deadline. Otherwise a slow call ends as an unknown outcome instead of a recorded one.

One process per request means that every call opens the vault again. Opening it for a request MUST NOT verify the whole ledger, because the time would grow with the vault. The full verification is a command of its own.

**What this boundary does not give.** The program runs under the caller's own account, which can read the vault's files directly. The boundary therefore cannot enforce custody against a caller that has been compromised. It serves development and fixtures only. The target is a local socket to a vault process under its own operating system user, with the same documents.

## 8. Test keys

The vectors use public test keys whose seed anyone can derive: `SHA-256("agentforge/evidence/test-key/v1/" + label)`. A vault refuses them unless its configuration allows them, which only a fixture or test configuration may.

## 9. Versions

A new operation, error code, purpose, access kind or outcome code is an addition to an open set or registry. A reader that does not know a value refuses it; it never treats it as another value or as success. A new optional field is a minor version. Everything else is a new major version with its own schema file.

| Minor version | Added |
|---|---|
| 1.0 | Seven operations |
| 1.1 | `case_scope.confirm_sources`, with one definition for its query and one for its result |

`access_request_version` and `access_response_version` stay "1": a minor version changes no document that exists. A vault of version 1.0 answers `operation_unsupported` to the operation of 1.1.
