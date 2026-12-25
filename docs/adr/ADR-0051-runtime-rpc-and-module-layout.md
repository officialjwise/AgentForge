# ADR-0051: Runtime RPC, module layout, run-spec hashing and local backend guarantees

| Field | Value |
|---|---|
| Status | Proposed (Phase 4A). Choices below that prompt 04a left open are provisional: made from the approved documents under Daniel's instruction of 2026-12-24, and his to change |
| Date | 2026-12-24 |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Phase 4A Claude Code session |
| Finalize in | The review of the Phase 4A pull request |
| Related | CLAUDE.md sections 3, 4, 6 and 12; [ADR-0006](ADR-0006-polyglot-stack.md) (Go for runtime, Protobuf where a service boundary needs it); [ADR-0020](ADR-0020-compute-profiles-admission-and-execution-authority.md) decision 10 (execution authority, fencing); [ADR-0024](ADR-0024-evidence-canonicalization-hashing-and-merkle.md) (canonical form `agentforge-jcs-1`, tagged hashing); [ADR-0027](ADR-0027-control-plane-http.md) and [ADR-0028](ADR-0028-control-plane-postgres.md) (event subjects, outbox, migrations, roles); [ADR-0044](ADR-0044-service-identities.md) (service identities); [API conventions](../api/conventions.md) sections 3.6, 4 and 5; FR-RUN-001 to FR-RUN-003, FR-RUN-009; [runtime state machines](../architecture/runtime-state-machines.md) |

## Context

Phase 4A defines the contract every execution backend satisfies and the durable lifecycles of workspaces, runs and attempts ([prompt 04a](../../prompts/04a-backend-contract-workspace-lifecycle.md) sections 1 and 7). Prompt 04a step 2 asks for one ADR covering four choices: the runtime RPC technology, the Go module layout, the deterministic encoding of the run spec for `spec_hash`, and the guarantees of the trusted local backend.

Constraints that shape the choices:

- **Callers in three languages.** ForgeHarness is Python (Phase 6), the MCP gateway is TypeScript (Phase 5), and `runtimectl` and the workers are Go. Callers depend only on the Protobuf contracts (04a section 7).
- **Worker-initiated, long-lived streams.** Remote workers dial the broker over mutual TLS and keep a bidirectional stream open (prompt 04 section 7; 4D). 4A's local worker uses the same shape on loopback.
- **The 4A entry exception.** While 4A runs under prompt 04 section 2.1, it consumes 3A, 3B and 3C and changes none of their code, migrations or contracts. It emits runtime events to its own outbox only.
- **Accepted conventions win over the prompt's spellings.** The API conventions (ADR-0027, accepted) fix error codes as `<domain>.<reason>` in lowercase and event types as `<domain>.<entity>.<past_tense_verb>`. Prompt 04a lists `POLICY_DECISION_REQUIRED` and `run.state_changed`; this ADR maps them to the convention (decision 6).

## Decision

### 1. RPC: Connect for Go, speaking the gRPC protocol between services

- The broker and the workers use [Connect for Go](https://connectrpc.com/docs/go/getting-started) (`connectrpc.com/connect`) with generated code from `protoc-gen-go` and `protoc-gen-connect-go`.
- Service-to-service calls use the **gRPC protocol** on HTTP/2. A Connect server answers gRPC, gRPC-Web and the Connect protocol from one handler, so a Python `grpcio` client (Phase 6) and a TypeScript client (Phase 5, Connect-ES or `@grpc/grpc-js`) call it without a gateway.
- Handlers are ordinary `net/http` handlers. Authentication, tenant derivation and logging are HTTP middleware, the same pattern as the control plane, and tests use `httptest` without a network listener.
- Long-lived worker streams are bidirectional streaming RPCs over HTTP/2 with TLS. Keepalive is application-level (`Heartbeat` messages every 10 seconds; a backend is unavailable after 30 seconds without one, 4A-F03), so it does not depend on transport keepalive settings that differ between libraries.
- **Fallback.** If a measured need appears that Connect does not meet (for example HTTP/2 flow-control tuning on many concurrent worker streams in 9C), the same `.proto` files generate `grpc-go` code instead. The contract does not change; only the generated server and client code does.
- Pinned versions and licences, read from the module sources: Go 1.26.12 (BSD-3-Clause), `connectrpc.com/connect` 1.21.1 (Apache-2.0), `google.golang.org/protobuf` 1.36.12 (BSD-3-Clause), `pgx` 5.13.0 (MIT), `golang-jwt/jwt` 5.4.0 (MIT), `nats.go` 1.56.0 (Apache-2.0).
- `golang-jwt` was chosen over `jwx` because it has no dependencies of its own. The key set follows the rules of the control plane's (`services/api-gateway/src/identity/keys.ts`) and is small.

### 2. Module layout

```text
services/sandbox-manager/        # github.com/officialjwise/AgentForge/services/sandbox-manager
  cmd/runtime-broker/            # CallerService (callers) and WorkerService (workers), outbox relay
  cmd/forge-worker/              # dials the broker; hosts the adapter that executes on this machine
  cmd/runtimectl/                # development CLI
  internal/domain/               # IDs, specs, limits, capability report, events, error codes
  internal/canon/                # agentforge-jcs-1 and tagged hashing (decision 3)
  internal/statemachine/         # one transition table per machine
  internal/store/                # pgx repositories, migration runner, row-level security scope
  internal/outbox/               # envelope v2 and relay
  internal/backend/              # BackendAdapter interface
  internal/backend/{fake,local,backendtest}/
  internal/workerlink/           # BackendAdapter over the worker stream, both ends
  internal/broker/               # engine, reconciliation, CallerService
  internal/{exec,workspacefs,artifacts,events,policy,auth,devfile,wire}/
  internal/pgtest/               # a throwaway database per test
  internal/gen/                  # generated code, committed, never edited
  migrations/                    # runtime schema SQL
  tools/, tools/buf/             # pinned build tools, in modules of their own
packages/protobuf/               # contracts, buf.yaml, buf.gen.yaml
packages/contracts/runtime/      # JSON Schemas of events and the capability report, codes, prefixes
```

- **One interface on both sides.** A worker hosts a `BackendAdapter`. The broker sees a connected worker as a `BackendAdapter` too: `workerlink` carries each call over the stream. The shared contract suite therefore runs against an adapter directly and through the link, and 4C and 4D add adapters without changing the broker.
- **Generated code is committed**, so building needs only the Go toolchain. CI generates it again and fails on any difference.
- **Tools are pinned in the project.** `buf`, `protoc-gen-go`, `protoc-gen-connect-go` and `staticcheck` are Go tools with `go.sum` checksums, built into an ignored folder. `buf` has a module of its own because it needs a pre-release of the Protobuf module, which must not decide the version of the generators. Nothing is installed on the machine.
- **`golangci-lint` is not used.** Its licence is GPL-3.0, which needs the owner's approval ([ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md)). `go vet` and `staticcheck` (MIT) take its place.
- **Licences are checked against the files.** `tools/licenses.json` lists every module that the programs and tests are built from, with its licence and the SHA-256 of its licence files. CI fails for a module that is missing, changed or outside the allowed list of `scripts/license-policy.json`.
- **The relay is tested against `nats-server` 2.15.3** (Apache-2.0) inside the test process. It is in no program. 2.15.4 needs Go 1.27.
- **`CallerService` and `WorkerService` are separate services with separate authentication.** A caller token is refused on `WorkerService`, and a worker credential on `CallerService`.
- **Dependency direction** as in prompt 04a section 7: adapters never import `store`; callers depend only on the contracts.

### 3. Run-spec hashing: `agentforge-jcs-1` with a tagged hash

- `spec_hash = H("agentforge/runtime/run-spec/v1", canonical_json(run_spec))`, where `H(tag, m) = SHA-256(u32be(len(tag)) || tag || u64be(len(m)) || m)` and `canonical_json` is the `agentforge-jcs-1` profile of ADR-0024. The tag is the domain-separation string that prompt 04a section 9 names.
- The canonical JSON is a **fixed projection of the domain `RunSpec`**, defined field by field in [the state machines, section 6](../architecture/runtime-state-machines.md), not `protojson` output. `protojson` is not a canonical encoding: field order, default-value emission and number formatting are not guaranteed stable across versions.
- Unsigned 64-bit values (`memory_bytes`, `disk_bytes`, `output_bytes`) are canonical decimal strings, as ADR-0024 requires for values outside the safe-integer range; durations are integer milliseconds.
- Why not Protobuf deterministic marshalling: its output is stable only for one implementation and version, and the Protobuf documentation says it is not canonical across languages. A decision made in TypeScript (5A) names this hash, so a second language has to be able to recompute it, and the platform already has one canonical form with cross-language vectors.

### 4. Local backend guarantees

- The local adapter reports `isolation_level = trusted_local_none`, `tenancy = single_tenant_host` with status `not_verified`, and `enforcement = none` for every resource limit it cannot enforce. On macOS, memory, PID and disk limits are `unsupported` (04a section 18).
- It refuses any run with `trust = untrusted` (`run.isolation_required`, 4A-F07) and any run whose required limit it cannot enforce (`backend.capability_unsatisfied`, 4A-F06). There is no downgrade path. The broker checks before it stores the run and again before it dispatches it, and the adapter checks once more.
- **Two permissions for a root.** A principal authorizes a directory (`runtime.local_authorizations`), and the worker has to be started with the same directory. Neither is enough alone. There is no default root, and the home directory, a directory above it and `/` are refused (04a section 19).
- Child processes get an environment built from nothing: a fixed `PATH`, a `HOME` and `TMPDIR` of their own, and what the run spec names. Nothing is copied from the worker.
- It refuses writes to a file whose link count is above 1 (hard-link escape, 04a section 18). Reading such a file is not refused: whoever can make a hard link to a file has the rights of the worker's user on this backend anyway.
- It is never selected automatically. A caller names it, and every capability report says "Trusted local execution, no isolation". The fake backend isolates nothing either, whatever its report says, so the broker selects it by itself only with `AGENTFORGE_ENV=test`.
- Its process can read and change whatever its user can. The file API is confined to the workspace; a process is not.

### 5. Runtime schema migrations: own runner, same conventions

The 3A runner (`services/api-gateway/src/db/migrate.ts`) reads one directory, numbers files in one sequence and keeps its history in `control.migrations`. Applying a separate `runtime` schema with it would need a change to 3A code, which the entry exception forbids.

- 4A ships its own runner that follows the 3A conventions: sequential immutable files `NNNN_name.sql`, a SHA-256 digest per file, history in `runtime.migrations`, refusal of unknown, missing or changed history, one transaction under an advisory lock, and a data class comment on every table. It has no reset command.
- Whether the two runners later become one is a question for the owning session of 3A.
- The roles are `af_runtime` (the broker) and `af_runtime_relay` (the outbox relay). 3A's owning session will add them to `infrastructure/docker/roles.sql` with `CONNECT` only when the broker first needs the shared database; until then `services/sandbox-manager/dev/roles.sql` creates them in a disposable one. Their rights come from 4A's migrations, on 4A's tables only.
- The schema has no foreign key into `control`. Tenant, project and principal come from verified decisions.
- The broker's role cannot delete, and cannot change what a run was accepted with (tenant, project, principal, spec, decision), an event, a report or a used decision. The rights are per column, so this holds whatever the program does.
- Every security hold of a workspace and its release are kept with actor and reason in `runtime.workspace_holds`. The free text is in no event.
- Rows are locked in one order (run, workspace, permission, tenant, backend) and with `FOR NO KEY UPDATE`. `FOR UPDATE` conflicts with the foreign key of every event that is written, and led to deadlocks in the tests.
- One broker works on a database at a time. It holds an advisory lock and stops when it loses it.

### 6. Names follow the accepted conventions

Error codes. They are in `packages/contracts/runtime/error-codes.v1.json` until 3B's owning session adds them to the shared registry, which it agreed to do; codes are added, never renamed:

| Prompt 04a name | Code | HTTP equivalent | Retryable |
|---|---|---|---|
| `POLICY_DECISION_REQUIRED` | `policy.decision_required` | 403 | No |
| `CAPABILITY_UNSATISFIED` | `backend.capability_unsatisfied` | 422 | No |
| `BACKEND_UNAVAILABLE` | `backend.unavailable` (exists) | 503 | Yes |
| `INVALID_STATE_TRANSITION` | `run.invalid_state_transition` | 409 | No |
| `WORKSPACE_NOT_READY` | `workspace.not_ready` | 409 | Yes (after delay) |
| `PATH_OUTSIDE_WORKSPACE` | `workspace.path_outside` | 422 | No |
| `SYMLINK_WRITE_DENIED` | `workspace.symlink_write_denied` | 422 | No |
| `FILE_TOO_LARGE` | `workspace.file_too_large` | 413 | No |
| `EXPECTED_HASH_MISMATCH` | `workspace.expected_hash_mismatch` | 412 | No (read again) |
| `RUN_OUTCOME_UNKNOWN` | `run.outcome_unknown` | 409 | No |
| `IDEMPOTENCY_KEY_REUSED` | `idempotency.key_reused` (exists) | 422 | No |
| (new) untrusted run on a backend without isolation | `run.isolation_required` | 422 | No |
| (new) stale fencing token | `run.attempt_superseded` | 409 | No |
| (new) directory of the machine that the principal did not authorize, or whose permission was taken back | `workspace.local_root_not_authorized` | 403 | No |
| (new) file on a path that exists, or a write to a file with several links | `workspace.path_conflict` | 409 | No |

RPC errors carry the code in a `google.rpc.ErrorInfo`-shaped detail (`reason` = code, `domain` = `runtime.agentforge`), mapped to the nearest gRPC status. Clients use the code, never the message.

Event types (envelope v2 of the control plane, data schemas in `packages/contracts/runtime/events/`, subject `af.<env>.runtime.<event_type>.v<major>`):

| Prompt 04a name | Event type |
|---|---|
| `run.state_changed` | `run.state.changed` |
| `process.started` | `run.process.started` |
| `process.output_chunk` | `run.output.recorded` |
| `process.exited` | `run.process.exited` |
| `artifact.created` | `run.artifact.created` |
| `workspace.file_changed` | `workspace.file.changed` |
| `cleanup.completed` | `runtime.cleanup.completed` |
| (new) state of a workspace | `workspace.state.changed` |
| `heartbeat` | not an event: a message on the worker stream only |

Inside a run's stream, events also carry the per-run `seq`; in the envelope it is `aggregate_sequence` with subject `{type: "run", id}`.

The Go code writes one sample of every event into `packages/contracts/fixtures/runtime/events/`, and a TypeScript test checks them against the schemas. The correlation ID is always made by the broker; the caller's trace context is taken over if it is valid.

New ID prefixes, listed in `packages/contracts/runtime/id-prefixes.v1.json` until they are added to conventions section 5: `prc` (runtime process), `cln` (cleanup report), `lwa` (local workspace authorization). Existing ones are reused: `bke`, `wsp`, `run`, `att`, `art`, `pdc`, `svc`, `tnt`, `prj`, `evt`.

### 7. Execution authority on attempts

Each attempt carries a `fencing_token` (unsigned 64-bit, strictly increasing per run). The broker issues it when the attempt is created, and every command about that attempt carries it. A worker refuses a command whose token is lower than the highest it has seen for the run with `run.attempt_superseded`. Its reports carry no token: they belong to a subscription that the broker made for one attempt on that connection, and the broker applies them only while that attempt is the current one of its run. This is the 4A seam for ADR-0020 decision 10. 4A does not build the 9C queue, leases or reservations.

### 8. Events survive both ends

- An adapter numbers the events of an attempt from 1 without gaps (`source_seq`) and keeps them until the attempt is cleaned up. The local adapter writes them to a journal on disk before it reports them, and records its intention to start a process before it starts it.
- The broker stores an event, the state change that follows from it, the new `source_seq` and the outbox row in one transaction. After any interruption it subscribes again from the next number. A repeated delivery changes nothing.
- After a restart of the worker, a process that was running can no longer be observed. Its attempt is `indeterminate`, and the run ends in `unknown_outcome`. It is never started again on its own.
- An attempt that the worker's journal does not know was never started only if the journal is the one the broker dispatched to (`journal_id`). Otherwise its outcome is unknown as well.
- A worker that has called an attempt unknown refuses to start it from then on. Without this, a start command that was slow on its way could still start a process after the broker had recorded that there was none.

### 9. Development seams, refused elsewhere

Three things that later phases provide are files in 4A. The broker refuses to start unless `AGENTFORGE_ENV` is `dev` or `test`, and it listens on loopback only.

| Seam | In 4A | Replaced by |
|---|---|---|
| Policy decisions | `StaticDevVerifier` reads one decision document per ID from a folder. A document binds the action, `spec_hash`, tenant, project, principal, mode, grant and end. One decision starts one attempt | 5A.2, behind the same `DecisionVerifier` interface |
| Which tenant a service client belongs to, and what it may do | A file that lists client, service identity, tenant and permissions. An unlisted client may do nothing | An online check against 3B's service identities |
| Worker enrollment | A credential per worker, stored as a hash with its tenant, backend name and kind | Mutual TLS enrollment (4D) |

Token checks themselves are real: signature against the issuer's keys, issuer, audience `forge-runtime`, type, times and algorithm. 3B issues no token with that audience yet, so the tests sign their own. The rules are 3B's, written a second time in Go: both sides are tested with the cases of `packages/contracts/fixtures/runtime/service-tokens`, so a change on one side alone fails a test.

### 10. Delivery of events

The outbox follows ADR-0028: the row is written with the change, a relay publishes it at least once with the event ID as the deduplication key, retries are bounded and exhausted rows are set aside. 4A claims no more than that (G-5 of the Phase 3A handoff is about the control plane's relay, not this one). Events of the runtime go to a stream of their own, `AF_RUNTIME_V1` (subjects `af.<env>.runtime.>`, 256 MiB, 14 days, new events refused when full). `runtime-broker migrate` makes the stream with the owner's address (`RUNTIME_OWNER_NATS_URL`) and refuses to change one that was made for another environment, and a broker with a relay (`RUNTIME_NATS_URL`) does not start without it, because every event would be tried in vain and then set aside. The relay's own user needs to publish `af.*.runtime.>` and to read the state of this one stream. No development NATS user has these rights yet, so the relay is tested against a broker inside the test process. How to release what was set aside is in [runtime operations](../operations/runtime-operations.md).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| `grpc-go` as the primary library | The reference implementation, with mature transport tuning. Not chosen first because handlers outside `net/http` need separate middleware and test harnesses, and nothing measured yet needs its transport. Kept as the fallback over the same contracts |
| REST with JSON for broker and worker | Bidirectional worker streams and binary output chunks fit poorly; prompt 04 section 7 and ADR-0006 name gRPC for this boundary |
| Protobuf deterministic marshal for `spec_hash` | Not canonical across languages or versions, and 5A is TypeScript |
| `protojson` for `spec_hash` | Output stability is not guaranteed; defaults and ordering vary |
| Extending the 3A migration runner | Changes 3A code, forbidden under the entry exception |
| Migrations in the 3A directory | One sequence shared with sessions that add 3C files; a runtime file would interleave with control-plane history |
| The prompt's upper-case error names | Contradict the accepted error-code convention |

## Consequences

### Positive

- One contract serves Python, TypeScript and Go callers without a gateway.
- One canonical form in the platform. The run-spec vectors are checked in Go and, independently, in TypeScript.
- 4A changes nothing that 3A, 3B or 3C own.
- The fencing seam keeps stale workers from writing after reconciliation, before 9C exists.

### Negative and risks

- A Go implementation of `agentforge-jcs-1` is new code with cryptographic consequences; it must pass every shared vector before `spec_hash` is used.
- Two migration runners exist until the owning session of 3A decides otherwise.
- Connect's long-lived streams over `net/http` have not been measured in 9C conditions; the fallback costs a regeneration, not a contract change.
- The three development files of decision 9 are trusted input. Whoever can write them controls the broker, which is why it refuses every other environment.

## Follow-ups

| Item | Where |
|---|---|
| Service tokens with audience `forge-runtime`, the two database roles, and a NATS user for `af.*.runtime.>` | 3B's and 3A's owning session, when the broker first runs against the shared services |
| Add the error codes and ID prefixes to the shared registry and conventions | 3B's owning session, after the 4A review |
| Merge or keep the two migration runners | Owning session of 3A, after 4A |

## Owner decisions pending

- Module path and private proxy settings: `github.com/officialjwise/AgentForge/services/sandbox-manager` and `GOPRIVATE=github.com/officialjwise/*` (provisional).
- Connect for Go as the RPC library, with `grpc-go` as the fallback (provisional).
- Whether `golangci-lint` may be used as a development tool despite its licence.

## References

- Connect for Go: https://connectrpc.com/docs/go/getting-started ; protocol support: https://connectrpc.com/docs/protocol
- Protocol Buffers, "Deterministic serialization is not canonical": https://protobuf.dev/programming-guides/serialization-not-canonical/
- RFC 8785 (JSON Canonicalization Scheme); ADR-0024 profile `agentforge-jcs-1`
- Go `os.Root`: https://pkg.go.dev/os#Root
- gRPC status codes and error details: https://grpc.io/docs/guides/error/
