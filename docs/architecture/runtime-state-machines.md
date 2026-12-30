# Runtime state machines (Phase 4A)

Status: the tables that `services/sandbox-manager/internal/statemachine` implements ([ADR-0051](../adr/ADR-0051-runtime-rpc-and-module-layout.md)). A unit test compares its tables with sections 1 to 3 of this file, so neither can change alone. The property tests of 4A-N02 check section 5.

Sources: [prompt 04](../../prompts/04-forgeruntime.md) sections 8 and 13; [prompt 04a](../../prompts/04a-backend-contract-workspace-lifecycle.md) sections 8, 9 and 13; [ADR-0020](../adr/ADR-0020-compute-profiles-admission-and-execution-authority.md) decision 10; the contracts in `packages/protobuf/forge/runtime/v1/`.

## 0. Rules common to every machine

- **Exhaustive tables.** A transition not listed is illegal and fails with `run.invalid_state_transition`, without any change.
- **Persist first.** A transition row and its event commit in one transaction **before** the adapter is called. The adapter's answer is applied as a second transition (04a section 13).
- **Optimistic versioning.** Every transition is `UPDATE … WHERE id = $1 AND version = $2`; a lost race re-reads and re-evaluates the guard. It never overwrites.
- **One event per transition.** Each committed transition appends one event with the next per-run `seq` and one outbox row in the same transaction.
- **Disconnect is not cancel.** Neither a caller's nor a worker's disconnect cancels a run. Only `CancelRun` from an authorized caller, or a timeout, does.
- **Never replay blindly.** An attempt that was dispatched and whose outcome cannot be established ends in `unknown_outcome`. No automatic retry follows (prompt 04 section 13).

## 1. Run

States: `accepted`, `provisioning`, `ready`, `running`, `stopping`, `exited` (with result), `lost`, `reconciling`, `unknown_outcome`, `failed`, `cleaning_up`, `closed`.

| # | From | To | Trigger | Guard | Effect and event |
|---|---|---|---|---|---|
| R1 | (none) | `accepted` | `CreateRun` | Decision verified, bound to `spec_hash` and not used before; idempotency key new for the tenant; workspace `ready`, `in_use` or `idle`; R-G1 and R-G2 hold now | Row with tenant, project, principal and mode from the decision; attempt 1 `created` with fencing token 1; `run.state.changed` |
| R2 | `accepted` | `provisioning` | The engine takes the run | Backend connected and not `unavailable`; R-G1 and R-G2 hold again; the connected worker was asked about each attempt that a person has settled in this workspace and of which it has the records, and has no process of it ([ADR-0059](../adr/ADR-0059-settling-a-run-with-an-unknown-outcome.md)); active runs of the backend and of the tenant below their limits, counted under a row lock; the decision has not ended, looked at once more after all locks are held, by the clock of the database | The current attempt `dispatched`; then the adapter is called |
| R3 | `accepted` | `failed` | No longer possible | Guard of R2 fails with a registry code. A full backend is no failure, and neither is a worker that was not asked yet: the run stays `accepted` | `reason_code` = `backend.capability_unsatisfied`, `run.isolation_required`, `backend.unavailable` (after 30 seconds without the backend, counted from when the run finds it missing), `workspace.not_ready`, `workspace.local_root_not_authorized`, or `policy.decision_required` when the decision has expired or its grant has ended meanwhile; attempt `not_started` |
| R4 | `provisioning` | `ready` | Adapter event `prepared` | Current attempt | The attempt stays `dispatched` until the process starts |
| R5 | `provisioning`, `ready` | `failed` | Adapter event `not_started`, or a definite refusal of the start | Current attempt | Attempt `not_started` |
| R6 | `ready` | `running` | Adapter event `process_started` | Current attempt | Attempt `started`; `run.process.started` |
| R7 | `provisioning`, `ready`, `running` | `stopping` | `CancelRun`, or adapter event `stopping` at the wall timeout | Caller authorized for the run, or timeout fired | Stored first, then the cancel command with its mode; grace default 5 s |
| R8 | `running` | `exited` | Adapter event `process_exited` | Current attempt | `result` = `succeeded` (exit 0) or `failed`; attempt `finished`; `run.process.exited` |
| R9 | `stopping` | `exited` | Adapter event `process_exited` or `not_started` | Current attempt | `result` = `cancelled`, `timed_out` or `killed`. If the process had ended by itself before the stop reached it, the result says so: `succeeded` or `failed` |
| R10 | `provisioning`, `ready`, `running`, `stopping` | `lost` | Worker stream closed, or no heartbeat for 30 s, or the broker restarted | None | Attempt `lost` |
| R11 | `lost` | `reconciling` | Worker reconnects, or the reconciliation bound passes | None | `QueryAttempt` sent if a worker is there |
| R12 | `reconciling` | `exited` | Adapter event `process_exited`, read again from the journal of a worker that followed the process to its end | Current attempt | As R8 or R9. If the worker has the end only from the supervisor or its record, R14 and R22 apply instead, in one transaction |
| R13 | `reconciling` | `running` | Worker reports the attempt running and no stop was requested | Current attempt | Attempt `started` |
| R14 | `reconciling` | `unknown_outcome` | Worker cannot say, did not return within the reconciliation bound, or is there and gave no usable answer within it | None | Attempt `unknown_outcome`; `reason_code` = `run.outcome_unknown`; the run needs attention |
| R15 | `exited`, `failed`, `unknown_outcome` | `cleaning_up` | Automatically after the terminal transition | From `unknown_outcome`: the worker that had the run finds nobody in the group of its process, and the workspace is not `quarantined` | Cleanup command; idempotent |
| R16 | `cleaning_up` | `closed` | Cleanup report received, or nothing was ever dispatched | Report stored; workspace not `quarantined`. A hold that is asked for during a cleanup waits for its end | `runtime.cleanup.completed` |
| R17 | `closed` | `accepted` | `ResumeRun` | The newest attempt is `unknown_outcome`, `not_started`, or `finished` without success; no process of it may still run; a new decision verified; the workspace still usable | New attempt `created` with `attempt_no + 1`, `parent_attempt_id` and fencing token + 1; result and reason cleared (4A-F11) |
| R18 | `accepted` | `exited` | `CancelRun` before anything was dispatched | Caller authorized for the run | `result` = `cancelled`; attempt `not_started` |
| R19 | `reconciling` | `failed` | Worker confirms that it never started the attempt | Same journal as at dispatch | `reason_code` = `backend.unavailable`; attempt `not_started` |
| R20 | `reconciling` | `stopping` | Worker reports the attempt running and a stop was requested | Current attempt | Attempt `started`; the cancel command is sent again |
| R21 | `reconciling` | `ready` | Worker reports the attempt prepared and not started yet, or finally not started | Current attempt | Attempt `dispatched`. If a stop was requested, R7 follows in the same transaction |
| R22 | `unknown_outcome` | `exited` | The worker that had the run comes back and proves how the process ended | Same backend and journal as at dispatch (the backend follows from the name in the worker's credential); back within the reconciliation bound after the loss, and the answer within the same time after that | As R8 or R9, marked as recovered; attempt `finished`; `reason_code` cleared. The earlier change to `unknown_outcome` stays in the history |
| R23 | `unknown_outcome` | `closed` | `SettleRun`: a person states what became of the process | The decision is about this step, and the person asked for it; nothing new is known since; a connected worker neither has the process nor knows its end ([ADR-0059](../adr/ADR-0059-settling-a-run-with-an-unknown-outcome.md)) | `run.settled`; the attempt stays `unknown_outcome` and `reason_code` stays `run.outcome_unknown`; W6 follows unless the workspace is on hold or in use by another run |

Notes:

- **A resume instead of a retry loop.** A resume is a new consequential action with its own decision. There is no automatic resume, and none before the earlier attempt is reconciled and cleaned up.
- **What the diagram of prompt 04 does not show.** R7 from `provisioning` and `ready`, and R18, exist because 4A-F10 lets a caller cancel at any time. R19 to R21 complete the ways out of `reconciling`. R17 leaves `closed` because cleanup follows an end at once.
- **A lost cancel is not lost.** The request is stored with the run, so R20 repeats it after a reconnect. If the outcome was called unknown first, it is passed on once the worker is there. If no worker can reach the process any more, the stop is refused. Whether R13 or R20 applies is decided in the transaction of the change, since a stop may be asked for while the worker is asked.
- **A new connection is asked at once.** Only a connection on which a run was lost before, while it still holds, is asked again after a growing pause.
- **Unknown means never.** After a worker has answered that it does not know an attempt, it refuses to start it. R19 depends on this: a start command may still be on its way when the broker asks.
- **Waiting for the worker.** A run whose worker never returns ends as `unknown_outcome` after the reconciliation bound (15 minutes). The bound begins again when a worker returns, and holds for one that is there and cannot answer too. The run stays in `unknown_outcome` for as long as that worker is away.
- **An unknown outcome is no end.** The process may still run. So the run stays in `unknown_outcome` and is shown with `needs_attention`, and never as stopped or finished, until the worker that had it finds nobody in the group of the process. Then R15 and R16 follow in one transaction. `reason_code` and the attempt's state keep the mark after `closed`, unless R22 came first.
- **The true result can still come (4B).** A supervisor keeps the time limit and records the result while no worker is there ([ADR-0054](../adr/ADR-0054-supervised-execution.md)). If the worker comes back in time, R22 shows that result. Nobody is told that the outcome was known all along: first there is the event of `unknown_outcome`, then `run.process.exited` with `recovered`, then `exited`. Nothing is cleaned up before the broker has stored every report of the worker. If reading them breaks off, it goes on later, and the run stays as it is meanwhile. Two things are not stored: whatever follows an impossible report, which ends the reading, and "not started" if it comes only after the outcome was called unknown. If the broker does not know the answer of a worker, it removes nothing either.
- **Too late means a note.** A result that comes after the bound, or from a worker with another journal, never changes the outcome. From the right worker it is still recorded: `run.process.exited` with `recovered`, while the run stays in `unknown_outcome`. The bound counts from the last time the broker lost the run. A worker that comes back, is lost once more and returns after the bound is too late.
- **A program that still runs** when its worker is back in time goes on by R13 or R20, and its outcome never was unknown. Its result is marked as recovered too, since the worker has it from the supervisor.
- **What the worker can say.** It looks for the whole process group, and only the answer that the group does not exist counts as its end. A process ID that was given out again therefore blocks and never frees. A child that has left the group is seen by nobody. The cleanup report then has an item `process_outside_group` with the reason `cannot_be_seen`, and "nothing is left" means the group only. After a restart of the machine nothing is left at all. The worker can tell that on Linux and, for runs since 4B, on macOS too.
- **Its workspace is blocked.** While a run of a workspace is in `unknown_outcome`, `CreateRun`, the resume of another run and every use of the files fail with `workspace.not_ready`. The runs are asked each time, so a hold and its release change nothing about it. `DestroyWorkspace` and the idle time remove nothing, since the run is not closed. A run that was accepted before fails with the same code (R3). While another run of the workspace is still `lost` or `reconciling`, an accepted one waits.
- **A stop of such a run.** It is stored and passed on as soon as the worker is there, also while the workspace is held, and changes no state by itself. If nobody can reach the process, `CancelRun` fails with `run.outcome_unknown` instead of answering as if it had stopped something: a worker cannot stop what it started before its own restart, and one with another journal does not know the attempt. `GetCleanupReport` says which it is, without asking for a stop: the process is `still_runs` if its worker holds it, and `may_still_run` if nobody can reach it. In a held workspace nobody looks for the process before the release, so `may_still_run` is said there without a look.
- **The time limit holds without the worker (4B).** The supervisor of a run keeps it, also while the worker is away. A run that a worker of 4A started has no supervisor, so nobody ends its process after a restart. The same is true if the supervisor itself was killed: the next worker ends what it can find.
- **Some of these runs stay for good.** If the journal of the worker is lost, nobody can say that nothing is left. Such a run stays in `unknown_outcome` and its workspace stays blocked. Only a person can close it then (R23). A crash between the intent and the start is no such case any more: a program runs only after the worker has recorded its process, so without that record nothing has run. For runs of a 4A worker it still is one.
- **Settled is not known (4B).** R23 closes a run on the word of a person. It never looks successful, stopped or finished, and a result that comes later changes nothing. Whoever settles needs a decision that says that the person asked for this step; one for a service or an agent is refused. If the worker with the records of the attempt comes back and still has the process, nothing new starts in the workspace and its files stay, the event `run.settlement.contradicted` says so, the workspace goes on hold (W10), and the process is ended.
- **It holds no place.** A run in `unknown_outcome` does not count against the limits of the backend and the tenant, or a few of them would block a backend for good. Its process may run beside others, in other workspaces.
- **No second process beside the first.** `ResumeRun` fails with `run.outcome_unknown` until the run is closed, and the worker refuses the start as well while a process of an earlier attempt may run.
- **A key that is known answers first.** `CreateRun` with a key that made a run before returns that run, without looking at the decision. Tenant, key and spec have to match.
- **A decision ends.** A run that waits for its backend or for a place does not start after its decision has expired. It can be resumed with a new one. What counts is the moment in which R2 is stored. The adapter is called after that, with a limit of 30 seconds, and the request does not carry the end of the decision. So a worker can begin a little later, and it cannot check the end itself.
- **Patience with a backend.** The 30 seconds belong to one absence of the backend. What the run waited for before does not count, and after a restart of the broker they begin anew, since every worker has to come back first.

Guards:

- **R-G1, isolation.** `trust = untrusted` requires a backend with `isolation_level` of `container` or stronger, and that value `available` (verified). `trusted_local_none` never satisfies it (4A-F07, FR-RUN-009).
- **R-G2, limits.** For every limit with `required = true`, the backend reports that capability `available` with `enforcement = enforced`. `advisory` or `none` fails the run (4A-F06). There is no downgrade.

## 2. Attempt

| # | From | To | Trigger |
|---|---|---|---|
| A1 | (none) | `created` | R1, R17 |
| A2 | `created` | `dispatched` | R2 (persisted before the adapter call) |
| A3 | `dispatched` | `started` | R6 with the current token |
| A4 | `created`, `dispatched`, `lost` | `not_started` | R3, R5, R9 before a start, R18, R19 |
| A5 | `started` | `finished` | R8, R9 |
| A6 | `dispatched`, `started` | `lost` | R10 |
| A7 | `lost` | `started` | R13, R20 |
| A8 | `lost` | `finished` | R12 |
| A9 | `lost` | `unknown_outcome` | R14 |
| A10 | `lost` | `dispatched` | R21: the worker still holds the prepared attempt. Nothing is sent again |
| A11 | `unknown_outcome` | `finished` | R22 |

- **Fencing.** Each attempt holds the run's fencing token at its creation. The broker applies an event only while its attempt is the run's current one, and a worker refuses a command with a lower token than it has seen for the run (`run.attempt_superseded`).
- **Idempotent start.** `StartAttempt` is idempotent per `attempt_id`: a worker that already started the attempt answers with its state. `StartRun` is retried only when the adapter confirms the attempt was not started (04a section 13).
- Terminal attempt states: `finished`, `not_started`, `unknown_outcome`. Only A11 leaves one of them, while the run is still in `unknown_outcome`. The contract also has `superseded` for 9C, where a lease can move an attempt to another worker. 4A never sets it, because R17 needs a terminal attempt first.

## 3. Workspace

States: `requested`, `provisioning`, `ready`, `in_use`, `idle`, `terminating`, `terminated`, `failed`, `quarantined` (4A-F08).

| # | From | To | Trigger | Guard |
|---|---|---|---|---|
| W1 | (none) | `requested` | `CreateWorkspace` | Decision verified and not used before; idempotency key new; local backend: an active `lwa_` authorization of the same principal |
| W2 | `requested` | `provisioning` | Command sent to the worker | Backend healthy |
| W3 | `provisioning` | `ready` | Worker confirms | None |
| W4 | `provisioning` | `failed` | Worker reports failure, or the permission for the directory was taken back | None |
| W5 | `ready`, `idle` | `in_use` | A run enters `provisioning` on it | Not held |
| W6 | `in_use` | `idle` | Its last active run is `closed` | None |
| W7 | `idle` | `terminating` | Idle TTL passed (default 30 min) or `DestroyWorkspace` | No hold, no legal hold, no run active |
| W8 | `ready` | `terminating` | `DestroyWorkspace` | As W7 |
| W9 | `terminating` | `terminated` | Cleanup report received | Report persisted, and it says that the files are gone |
| W10 | any except `terminated`, `quarantined` | `quarantined` | Security hold by an authorized role, with a reason | None; no new runs from now on |
| W11 | `quarantined` | `idle` | Release by an authorized role, with a reason | Every run is closed; it was usable before the hold |
| W12 | `failed` | `terminating` | `DestroyWorkspace` | As W7 |
| W13 | `requested` | `failed` | The backend refuses, or is not there, or the permission for the directory was taken back | None |
| W14 | `terminating` | `failed` | Cleanup report received | Report persisted, and by it the files may still be there |
| W15 | `quarantined` | `failed` | Release by an authorized role, with a reason | No active run; it was not usable before the hold |
| W16 | `quarantined` | `in_use` | Release by an authorized role, with a reason | No active run, and one that is not closed; it was usable before the hold |

Illegal workspace transitions fail with `run.invalid_state_transition` as well (one code for all three machines, so the registry stays small; the message says which machine). Contents of a `quarantined` workspace are preserved; `DestroyWorkspace` removes nothing and returns a report that lists the workspace as retained with the reason `quarantined`. Runs that ended in it wait in `cleaning_up` until the release, so their files are kept too, and one in `unknown_outcome` stays there.

A workspace stays `terminating`, and `DestroyWorkspace` fails with `workspace.not_ready`, until its worker was asked about the settled runs in it (R23). The removal is then done by itself. If the worker still has a process, the workspace goes on hold instead (W10). After the release it is `idle` (W11), so the removal has to be asked for again or waits for the idle time.

`terminated` says that the files are gone, so W14 applies whenever that is not known: the files could not be removed (`internal.error`), the worker was started without the root that they are in (`workspace.local_root_not_authorized`), or it is not the worker that made them (`backend.unavailable`). `DestroyWorkspace` can be repeated from `failed` (W12). A hold does not make such a workspace usable: W15 brings it back to `failed`, and one that was held before it was made as well.

A run has the trust of its workspace. Otherwise a trusted run would execute what an untrusted one wrote.

## 4. Backend health

`healthy`, `degraded`, `unavailable` (4A-F03). A heartbeat every 10 seconds; after 30 seconds without one the backend is `unavailable` for scheduling and its active attempts move to `lost` (R10). The broker closes such a stream, so a worker comes back only with a new stream and a new `Hello`, and its active attempts are reconciled.

## 5. Invariants the property tests check (4A-N02)

1. No sequence of transitions reaches a state not in the tables.
2. At most one attempt per run is non-terminal.
3. The fencing token of a run never decreases, and only the newest attempt holds the current one.
4. A run leaves `closed` only by R17, with a new attempt.
5. `seq` per run is strictly increasing with no gap among committed events.
6. A run with `trust = untrusted` is never dispatched to a backend whose verified `isolation_level` is below `container`.
7. No attempt returns to `created`, and none is dispatched twice (no blind replay). R21 records what a worker still holds.
8. Tenant, project and principal of a run never change after R1.

## 6. Canonical projection of the run spec (for `spec_hash`)

`spec_hash = H("agentforge/runtime/run-spec/v1", agentforge_jcs_1(projection))`, with `H` and the profile from [ADR-0024](../adr/ADR-0024-evidence-canonicalization-hashing-and-merkle.md). The projection is built from the domain type, field by field, not from `protojson`:

```json
{
  "workspace_id": "wsp_…",
  "trust": "trusted | untrusted",
  "command": {
    "argv": ["…"],
    "working_directory": "relative/path or empty string",
    "environment": { "NAME": "value" },
    "mode": "shell",
    "shell": "/bin/sh",
    "script": "…",
    "input": { "sha256": "64 lower-case hex digits", "size": "decimal string" }
  },
  "limits": {
    "cpu_millis":   { "value": "decimal string", "required": true },
    "memory_bytes": { "value": "decimal string", "required": false },
    "pids":         { "…": "…" },
    "disk_bytes":   { "…": "…" },
    "open_files":   { "…": "…" },
    "output_bytes": { "…": "…" },
    "wall_timeout_ms": { "value": "decimal string", "required": true }
  },
  "profile": { "profile_id": "…", "catalogue_version": "…" },
  "required_isolation": "trusted_local_none | container | container_gvisor | vm | microvm"
}
```

Rules:

- A limit that is not requested is **absent**, not `null` and not zero, so that "no limit" and "limit 0" hash differently.
- `limits` is always present, as an empty object if nothing is limited. `profile` is absent when no profile is named.
- `environment` is always present, `working_directory` is an empty string for the workspace root, and `required_isolation` is `container` for untrusted runs that name nothing, `trusted_local_none` for trusted ones.
- `mode`, `shell` and `script` are there only for a run in the mode shell, and `argv` is an empty array then. `mode` is never written as `argv`: a run without a shell has the hash that it had before these members existed.
- `input` is absent if a run has none. The bytes themselves are not in the projection. The broker and the worker compare them with it.
- A value that is not in this projection does not exist for a run: the broker refuses request fields it does not know.
- Enum values are lower-case names without the Protobuf prefix; an unknown or `UNSPECIFIED` value makes the spec invalid (`request.validation_failed`) before any hash is computed.
- Object member order is the profile's (UTF-16 code units). `environment` is an object, so its keys are ordered the same way.
- Values that could exceed 2^53 − 1 are decimal strings (`^(0|[1-9][0-9]{0,19})$`), as ADR-0024 requires.
- Tenant, project, principal and the decision are not in the projection: they come from the decision that binds the hash.

Test vectors for this projection are in `packages/contracts/fixtures/runtime/run-spec/`, each with its canonical form and hash. Go and an independent TypeScript test compute the same.

## 7. Ordering at the broker for one transition

1. Read the run and its current attempt with `version`.
2. Evaluate the guard. On failure: answer with the registry code; nothing is written.
3. In one transaction: update the run (and attempt) with `version + 1`, insert the event with the next `seq`, insert the outbox row. Commit.
4. Only then send the command to the worker, carrying the attempt's fencing token and a `command_id`.
5. Apply the worker's answer as the next transition (back to step 1).
6. If the broker crashes between 3 and 5, every run that was with a worker is `lost` when it starts again. The worker reconnects and is asked about each of them (R11 to R14 and R19 to R21). Within 30 seconds of the worker reconnecting, every such run is reconciled (4A-N04).
