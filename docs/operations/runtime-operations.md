# Runtime operations

For whoever runs the broker of ForgeRuntime (Phase 4A, [ADR-0051](../adr/ADR-0051-runtime-rpc-and-module-layout.md)). It runs in development and tests only: it refuses every `AGENTFORGE_ENV` but `dev` and `test`, and listens on loopback. The shared development database and NATS have no users for it yet. With `test` the broker may choose a fake backend by itself; with `dev` somebody has to name it.

**The local backend has no isolation.** Its processes have every right of the user that runs the worker.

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

`runtimectl runs get -run <ID>` shows it as `RUN_STATE_UNKNOWN_OUTCOME` with `needs_attention` and the reason `run.outcome_unknown`, and the broker logs a warning. The broker lost its worker for longer than 15 minutes, or the worker cannot say what became of the process. **The process may still run.** The run is not stopped and not finished. Until it is known that nothing is left, nobody can start a run in its workspace, use its files or destroy it.

`runtimectl runs cleanup -run <ID>` shows what is known:

| The report says | Meaning | What to do |
|---|---|---|
| No report yet | The worker has not been back | Start the worker with the same state folder |
| `still_runs` | The worker is back and holds the process | Let it end, or stop it: `runtimectl runs cancel -run <ID>` |
| `may_still_run` | Nobody can stop the process any more, and `runs cancel` fails with `run.outcome_unknown`. Its time limit does not hold any more | Look for it on the machine of the worker and end it by hand. The event `run.process.started` has its process ID. Another process may have that ID by now: compare the start time and the command first |

Once the process has ended, the worker finds that out by itself, at the latest after about half a minute, and the run closes. Its reason stays `run.outcome_unknown`. In a held workspace nobody looks before the release.

**Some of these runs never close in 4A.** If the state folder of the worker is lost, or if the worker crashed in the moment in which it started the process, nobody can say that nothing is left. The run and its workspace stay blocked, and there is no command to settle it yet (required for 4B). Use a new workspace. **Do not repair such a run in the database by hand:** its state, its events and its workspace belong together, and a workspace that is made usable again may still have a process in it.

"Nothing is left" means the process group. A child that has left the group is seen by nobody; the report then has `process_outside_group` with `cannot_be_seen`.

Such a run holds no place in the limits, so its process can run beside others, in other workspaces.

## What a cleanup left

`runtimectl runs cleanup -run <ID>` and `runtimectl workspaces cleanup -workspace <ID>` show the newest cleanup report. `retained` lists what is still there, or may be:

| Reason | Meaning |
|---|---|
| `retention` | An artifact, kept on purpose |
| `quarantined` | The workspace is on hold |
| `may_still_run`, `still_runs` | A process, see above |
| `cannot_be_seen` | Children that have left the process group, if there are any |
| `may_still_exist` | The files of a workspace that another worker made, or this one before it lost its state folder. Remove the folder with the ID of the workspace by hand |
| `root_not_authorized` | The files of a workspace in a directory that the worker was started without. It does not touch them. Start it with that root to have them removed, or remove the folder by hand |

`failed` lists what could not be removed.

A workspace whose files may still be there is `failed` and not `terminated`. Once the cause is gone, `runtimectl workspaces destroy` tries again. After files were removed by hand, a workspace of a lost worker stays `failed`, since nobody can confirm it.

## Work with files

A worker does 64 calls that work with files at a time, and further ones wait at the broker. A call that its caller gave up goes on at the worker. If such calls take every place, for example on a disk that does not answer, new ones fail with `backend.unavailable`. A stop of a run does not need a place. A digest is made of files up to 8 MiB only (`workspace.file_too_large`).
