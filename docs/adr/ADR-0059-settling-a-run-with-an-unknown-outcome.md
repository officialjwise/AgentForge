# ADR-0059: A person settles a run whose outcome nobody can determine

| Field | Value |
|---|---|
| Status | Proposed (Phase 4B). It describes the second slice of 4B |
| Date | 2026-12-30 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 4B Claude Code session |
| Finalize in | The review of the pull request of the second slice |
| Related | [Prompt 04b](../../prompts/04b-forgeterminal-execution.md); [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md); [ADR-0054](ADR-0054-supervised-execution.md), section 4; [runtime state machines](../architecture/runtime-state-machines.md) (R23, W6, W10); [runtime operations](../operations/runtime-operations.md); [threat model, section 6.6](../security/threat-model.md) |

## Context

A run stays in `unknown_outcome` until the worker that had it finds nobody in the process group ([ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md)). Its workspace is blocked for that long, because a process may still write to it. If the worker has lost its records, or its machine is gone, that moment never comes. The run then stays open for good, and so does the block.

Only a person can end this: somebody who looks at the machine, or who knows that it no longer exists. The runtime must not take that statement for knowledge of its own. It must also be clear later who said it, and what turned out to be wrong.

## Decision

### 1. What a settlement is

`SettleRun` closes a run in `unknown_outcome` (rule R23) on the word of a person. The person states one of three things and gives a reason in words:

- `process_ended`: I checked that the process has ended;
- `machine_restarted`: the machine was restarted since;
- `machine_gone`: the machine no longer exists.

The run becomes `closed` and keeps `run.outcome_unknown`. Its attempt stays `unknown_outcome`. **It is never shown as successful, stopped or finished**, and a true result that comes later changes nothing. The workspace becomes `idle`, unless it is on hold or another run still uses it.

### 2. Who can do it

- The calling service needs the permission `runtime.run.settle`.
- The policy decision has to be about this action and this run. It is bound to the run, the attempt, the statement, the words of the reason, the number of the last event and the last cleanup report. If more is known by the time of the request, a new decision is needed.
- The decision has to name a person (`usr_`) and carry the mark that **the person asked for this step** (`asked_by_person`). A decision for a service, for an agent, or without the mark is refused, each with words of its own. The mode has to be `ask`, `plan` or `edit`, in which a person takes each step. Every other mode is refused, also with the mark.
- The decision must not have expired. That is checked again just before the settlement is stored, by the clock of the database.
- The request has no field for the mark. Nothing that the calling service sends can replace it.

### 3. The worker is asked first

If a worker is connected, its answer counts more than the statement.

| The worker | Answer |
|---|---|
| Is not connected | Allowed, with any statement |
| Has other records than at the start of the attempt | Allowed: what it says about the past is worth nothing |
| Has the same records and does not know what became of the process | Allowed |
| Has the process | Refused with `run.outcome_unknown`: the run can be stopped instead |
| Knows how it ended | Refused: the run closes by itself |
| Gives no answer | Refused with `backend.unavailable`, until it answers or is gone |

`machine_restarted` and `machine_gone` are compared with the start of the machine that the worker reports. If that is the same as at the start of the attempt, or if one of the two is missing, they are refused. `process_ended` is always possible.

If a worker comes or goes between its answer and the closing, the question is asked again.

### 4. What is kept

- The table `runtime.run_settlements` has one row for each settled attempt: person, mode, service, decision, statement, reason, what was known then, and what the worker could add (`away`, `same_records`, `other_records`). The runtime can add rows and can neither change nor delete them.
- The event `run.settled` has the run, the attempt, the decision, the person, the statement and what the worker could add. The reason, the mode, the service and what was known then are only in the table. Free text does not belong in the places where events go. The hash in the decision covers the words.

### 5. If the person was wrong

Each worker that connects with the records of a settled attempt is asked about it. This is repeated until the process has ended or the worker can no longer say what became of it.

If the process is still there, the broker first stores the finding, the event `run.settlement.contradicted` and a hold on the workspace, in one transaction. Then it ends the process. What the person stated stays as it is.

This hold does not wait for what is under way in the workspace, unlike one that a person asks for. Otherwise the process would go on for that long. So a use of the files that has begun goes to its end, and nothing new begins. A removal has not begun by then, because it waits for the answer of the worker.

If the worker gives an error or an answer that cannot be read about one settlement, the others are looked at all the same, and it is asked again.

### 6. What keeps others out of the workspace

After a settlement the workspace can be used again. If the person was wrong, two programs could work on the same files. Two things stand against that:

- **The broker waits for the answer.** After a worker has connected, no run starts in the workspace, nobody uses its files and nobody removes it until this worker was asked about each settled attempt there of which it has the records. If it has the process, all of that waits until the process has ended or the worker can no longer say what became of it, also if somebody releases the hold before that. In the second case only the look of the worker is left.
- **The worker looks for itself.** It refuses to start a run in a workspace if it sees that a process still runs there which it cannot follow any more, for example because its supervisor is of another version. Number, start time, session and start of the machine have to match.

**Nothing guards the workspace in these cases, and only the statement stands:**

- The worker has lost its records (`other_records`), or none comes back (`away`).
- The worker has the records and cannot recognize the process with certainty: its number may belong to another program by now, or the system does not say. That does not block other runs, because otherwise such a workspace could never be used again. Only a resume of the settled run itself is refused then.
- A process has left its process group, so the look at the group does not find it.

The look of the worker is only about new runs. If it recognizes a process and cannot follow it, the files of the workspace can still be used and removed after a settlement.

A process that the worker cannot follow is also neither reported as a contradiction nor ended. A person has to look for it.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Close such runs after some days | Time proves nothing about a process, and nobody would be answerable for it |
| Let the calling service settle | A service cannot look at a machine. An agent could then free the workspace that its own lost process still uses |
| A result such as `failed` or `cancelled` | It would claim to know how the program ended |
| Allow it against the answer of the worker | The worker is the one witness that can see the process |
| Repair in the database | It leaves no trace of who decided it, and state, events and workspace fall apart |

## Consequences

**Positive**

- No run and no workspace stays blocked for good.
- Who said what, and on which knowledge, can be read later, and so can an error.

**Negative and risks**

- A person can be wrong or lie. In the cases named in section 6 nobody finds out, and two programs can then write to the same files.
- A worker that is connected and never answers about a settled attempt holds up the workspace. A run that waits there ends when its decision expires or when somebody stops it.
- Until Phase 5A.2 decisions are files on the development machine. Whoever can write them can also write the mark. The mark is only as good as whoever writes the decision.
- The broker compares starts of a machine as the worker reports them. Until 4D nothing but its own word supports a worker.

## Follow-ups

- Phase 5A.2: the approval service writes the mark, and this action joins those that only a person can ask for.
- Phase 11: a view for it. Until then there are `runtimectl runs settle-hash` and `runtimectl runs settle`.

## Owner decisions pending

None. The product owner has required a way for an authorized person to settle such a run, and that a settled run is never overwritten by a later result.
