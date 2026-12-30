# Runtime operations

For whoever runs the broker and the workers of ForgeRuntime (Phase 4A, [ADR-0051](../adr/ADR-0051-runtime-rpc-and-module-layout.md); commands since 4B, [ADR-0054](../adr/ADR-0054-supervised-execution.md)). It runs in development and tests only: it refuses every `AGENTFORGE_ENV` but `dev` and `test`, and listens on loopback. The shared development database and NATS have no users for it yet. With `test` the broker may choose a fake backend by itself; with `dev` somebody has to name it.

**The local backend has no isolation, and nothing has before Phase 4C.** Its processes have every right of the user that runs the worker. Run made-up test work only.

## Settings of `runtime-broker`

| Variable | For | Meaning |
|---|---|---|
| `AGENTFORGE_ENV` | both | `dev` or `test`. It is also part of every event subject |
| `RUNTIME_OWNER_DATABASE_URL` | `migrate` | The owner of the schema `runtime` |
| `RUNTIME_OWNER_NATS_URL` | `migrate` | A NATS user that may make streams. Without it, `migrate` says that it made none |
| `RUNTIME_DATABASE_URL` | serving | The role `af_runtime` |
| `RUNTIME_RELAY_DATABASE_URL` | serving, with a relay | The role `af_runtime_relay` |
| `RUNTIME_NATS_URL` | serving, with a relay | A NATS user that may publish `af.*.runtime.>`, ask `$JS.API.STREAM.INFO.AF_RUNTIME_V1` and receive the answers. Without it no relay runs, and events wait in the outbox |
| `RUNTIME_LISTEN` | serving | A loopback address, `127.0.0.1:7410` unless set |
| `RUNTIME_ISSUER`, `RUNTIME_JWKS_URL` | serving | The identity provider and its keys |
| `RUNTIME_DIRECTORY`, `RUNTIME_DECISIONS` | serving | The development files for services and workers, and for policy decisions. Whoever can write them controls the broker |

## Settings of `forge-worker`

| Setting | Meaning |
|---|---|
| `AGENTFORGE_ENV` | `dev` or `test`. The local backend does not start with anything else, since nothing is isolated, and since no redaction of output finds every secret |
| `FORGE_WORKER_CREDENTIAL` | The credential of the worker, at least 32 characters |
| `-backend`, `-broker`, `-state` | `local` or `fake`; the broker on this machine; a folder for the journal, the output and the homes of runs |
| `-root`, `-path` | Directories for workspaces (no default) and for programs. Both may be repeated |

While a run lasts, `ps` shows two processes of the worker's own binary for it: a supervisor (`supervise`) and, for a moment, a gate (`gate`), which becomes the program. **Do not kill a supervisor.** It keeps the time limit, the output and the result of its run. If a worker is stopped in the normal way, it ends its runs first. If it crashes, they go on under their supervisors until the worker is back or their time is over.

Before the binary of the worker is replaced, stop the worker in the normal way. A new version may not understand the supervisors of the old one, and their runs then end as unknown.

## Order of a start

1. `runtime-broker migrate` applies the schema and makes the stream `AF_RUNTIME_V1`, or brings its settings up to date. Repeating it is safe. A NATS server, or an account of it, holds the stream of one environment only: if it is there for another one, `migrate` leaves it alone and fails. The schema is applied by then, and nothing has to be undone. Set `RUNTIME_OWNER_NATS_URL` to the right server or account and run `migrate` again: it skips what is applied and makes the stream.
2. `runtime-broker` serves. With `RUNTIME_NATS_URL` it first looks at the stream. If that is not there or belongs to another environment, it stops and says so. No event is touched.

## Events that were set aside

The relay tries an event ten times, which takes about ten to fourteen minutes, and then sets it aside. The log has an error line `an event was not published` with `set_aside` true. The event stays in the database with its number of attempts and its last error, and does not hold up the others. Nothing sends it again by itself, and there is no command for it yet. Once the cause is gone, the administrator of the database looks at what is there and releases it by its ID:

```sql
SELECT id, tenant_id, event->>'event_type' AS type, attempts, last_error_code, dead_lettered_at
  FROM runtime.outbox_events WHERE dead_lettered_at IS NOT NULL AND published_at IS NULL
 ORDER BY dead_lettered_at;

UPDATE runtime.outbox_events SET dead_lettered_at=NULL, attempts=0, available_at=now()
 WHERE id='<ID>' AND dead_lettered_at IS NOT NULL AND published_at IS NULL;
```

This needs a role that row-level security does not stop, which neither `af_runtime` nor `af_runtime_relay` is. An event with `EVENT_INVALID` does not fit its row: find out why, and do not release it. A released event arrives late, so consumers order events by `aggregate_sequence` and not by arrival.

## Counters

Once a minute, if something has changed, and when it stops, the broker logs plain numbers since its start. They name no tenant and no run.

| Log line | Numbers |
|---|---|
| `counters` | `runs_accepted`, `runs_resumed`, `runs_closed`, `runs_unknown`, `cancellations`, `cleanups`, `cleanups_failed` |
| `relay counters` | `published`, `retried`, `set_aside` |

Only what was committed counts. A termination after a graceful stop is one cancellation. `cleanups` counts stored reports, also those about a run that needs attention.

## A run that needs attention

`runtimectl runs get -run <ID>` shows it as `RUN_STATE_UNKNOWN_OUTCOME` with `needs_attention` and the reason `run.outcome_unknown`, and the broker logs a warning. The broker lost its worker for longer than 15 minutes, or the worker cannot say what became of the process. **The process may still run.** If its supervisor lives, it runs no longer than its time limit allows. The run is not stopped and not finished. Until it is known that nothing is left, nobody can start a run in its workspace, use its files or destroy it.

`runtimectl runs cleanup -run <ID>` shows what is known:

| The report says | Meaning | What to do |
|---|---|---|
| No report yet | The worker has not been back | Start the worker with the same state folder |
| `still_runs` | The worker is back and holds the process | Let it end, or stop it: `runtimectl runs cancel -run <ID>` |
| Nothing is kept, and the run is still unknown | The process has ended, and the worker has not given all its reports yet | Wait: the broker asks again, at least about once a minute. Its log has a warning with `run_id`, `stored_reports` and `reports_of_worker`, at once and then every 10 minutes. If the first number does not grow, restart the worker with the same state folder |
| `may_still_run` | Nobody can stop the process any more, and `runs cancel` fails with `run.outcome_unknown`. If its supervisor is gone, or a worker of 4A started it, no time limit holds any more | Look for it on the machine of the worker and end it by hand. The event `run.process.started` has its process ID. Another process may have that ID by now: compare the start time and the command first. The same is said if the broker does not know the answer of the worker, because their versions differ: then update the older one |

Once the process has ended, the worker finds that out by itself, at the latest after about half a minute, and the run closes. Its reason stays `run.outcome_unknown`, unless the worker was back in time with the true result. Then the run has that result, and the events show that it was unknown first. In a held workspace nobody looks before the release.

**Some of these runs never close by themselves.** If the state folder of the worker is lost, nobody can say that nothing is left. The same is true for a run of a 4A worker that crashed in the moment in which it started the process. The run and its workspace stay blocked until a person settles the run (next section). **Do not repair such a run in the database by hand:** its state, its events and its workspace belong together, and a workspace that is made usable again may still have a process in it.

### Settle such a run

Only a person can do this, and only after looking. The outcome stays unknown for good. What the person states decides whether the workspace is used again, so a wrong statement can let two programs write to the same files.

1. Find out what became of the process, on the machine of the worker. If it is still there, end it.
2. Choose the statement that is true: `process_ended`, `machine_restarted` or `machine_gone`. While a worker is connected, the last two are refused unless it reports another start of the machine.
3. `runtimectl runs settle-hash -run <ID> -statement <STATEMENT> -reason "<WORDS>"` prints the attempt, what is known now, and the hash that the decision is bound to.
4. Get a policy decision for the action `runtime.run.settle` on this run with that hash. It has to name the person and carry `asked_by_person`. On a development machine it is a file in `RUNTIME_DECISIONS`.
5. `runtimectl runs settle` with the same values and `-decision <ID>`. The caller needs the permission `runtime.run.settle`.

| Refused with | Meaning |
|---|---|
| `run.outcome_unknown` | The worker has the process. Stop the run instead |
| `run.invalid_state_transition` | The run is not in this state, or the worker knows the result and the run closes by itself. If it does not close because the worker never gives its reports, stop that worker first |
| `backend.unavailable` | The worker is connected and does not answer. Try again, or stop the worker |
| `precondition.failed` | More is known since step 3, or the statement does not fit the machine. Begin again at step 3 |
| `policy.denied` | The decision is for a service or an agent, or does not say that the person asked |

If the worker of the run comes back with its records and still has the process, the event `run.settlement.contradicted` says so and the log has a warning. The process is ended and the workspace is on hold. Look at its files before the release.

**This does not find every process.** One that the worker cannot follow any more is neither reported nor ended. If the worker can still recognize it, it refuses each new run in that workspace with `workspace.not_ready`: end the process by hand then. If the worker has lost its records or cannot recognize the process, nothing keeps a new run out. So step 1 counts.

Right after a worker has connected, a run may have to wait until the worker was asked about the settled runs of the workspace. A use of the files and a removal fail with `workspace.not_ready` until then. The removal is then done by itself, unless the worker still has a process: the workspace goes on hold, and after the release the removal has to be asked for again or waits for the idle time.

"Nothing is left" means the process group. On macOS a child that has left the group is seen by nobody, so the report of every run has `process_outside_group` with `cannot_be_seen`, also after a normal end. On Linux the supervisor finds such a child as long as it lives itself.

Such a run holds no place in the limits, so its process can run beside others, in other workspaces.

## What a cleanup left

`runtimectl runs cleanup -run <ID>` and `runtimectl workspaces cleanup -workspace <ID>` show the newest cleanup report. `retained` lists what is still there, or may be:

| Reason | Meaning |
|---|---|
| `retention` | An artifact, kept on purpose |
| `quarantined` | The workspace is on hold |
| `may_still_run`, `still_runs` | A process, see above |
| `cannot_be_seen` | Children that have left the process group, if there are any. On macOS after every run |
| `may_still_exist` | The files of a workspace that another worker made, or this one before it lost its state folder. Remove the folder with the ID of the workspace by hand |
| `root_not_authorized` | The files of a workspace in a directory that the worker was started without. It does not touch them. Start it with that root to have them removed, or remove the folder by hand |

`failed` lists what could not be removed.

A workspace whose files may still be there is `failed` and not `terminated`. Once the cause is gone, `runtimectl workspaces destroy` tries again. After files were removed by hand, a workspace of a lost worker stays `failed`, since nobody can confirm it.

## A program that did not start

A run that ends with `internal.error` before its program has started shows no reason. The log of the worker has it, in a warning `a program did not start` with the ID of the run and of the attempt. With `"unknown":true` the program may have run all the same, and the run stays unknown.

## The output of a run

`runtimectl runs output -run <ID>` writes what the program wrote to its standard output, byte for byte. `-stream stderr` gives the other output, `-from <BYTE>` begins at a position, and `-follow` goes on until the program has ended. The caller needs the permission `runtime.output.read`.

**The output is redacted, and is still sensitive.** `[redacted]` stands where a registered value, a private key or a key of a known format was. A secret that is encoded, broken up or of another format stays in the output. So the broker shows it in `dev` and `test` only. The result of the run says how much was replaced.

- Kept are at most 16 MiB of each output and 32 MiB of both together, or less if the run asks for less. A quarter of the sum is reserved for each output. What exceeds a limit is dropped. The command then says at which byte, and fails after it has written the rest.
- Missing bytes are named in the same way. They are missing if the worker could not store them, or if its state folder has lost them.
- The content is on the machine of the worker. While that worker is away, the command fails with `backend.unavailable`. Try again later with `-from` and the position that was reached.
- A reader that takes longer than 30 seconds for one part is cut off. The program does not wait for it.

## Work with files

A worker does 64 calls that work with files at a time, and further ones wait at the broker. A call that its caller gave up goes on at the worker. If such calls take every place, for example on a disk that does not answer, new ones fail with `backend.unavailable`. A stop of a run does not need a place. A digest is made of files up to 8 MiB only (`workspace.file_too_large`).
