# ADR-0054: Supervised execution of commands

| Field | Value |
|---|---|
| Status | Proposed (Phase 4B). It describes the first slice of 4B: commands without a terminal |
| Date | 2026-12-29 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 4B Claude Code session |
| Finalize in | The review of the pull request of the first slice, after its measurements |
| Related | [Prompt 04b](../../prompts/04b-forgeterminal-execution.md); [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md) (worker, journal, local backend); [runtime state machines](../architecture/runtime-state-machines.md) (R12, R13, R20, R22, A11); [runtime operations](../operations/runtime-operations.md); [threat model, section 6.6](../security/threat-model.md); FR-TRM-001 to FR-TRM-004, NFR-RUN-001 |

**Nothing is isolated until Phase 4C.** What this ADR describes keeps track of a program and ends it. It does not confine it. A program of the local backend has every right of the user who runs the worker, so only made-up test work may run.

## Context

In 4A the worker held the process of a run, its output and its clock. When the worker died, the program went on without a time limit, its output was lost, and a restarted worker could not say what had become of it. The run stayed in `unknown_outcome`, often for good.

4B has to give a command:

- a time limit that holds also when the worker is gone;
- a stop that ends everything the command has started, as far as the system can show it;
- bounded output that can be read while the command runs;
- a true result after a restart of the worker, or an honest "unknown".

ForgeTerminal is part of `services/sandbox-manager` and no service of its own. The supervisor is in `internal/supervisor`.

## Decision

### 1. A supervisor for each run

The worker does not start the program. It starts a small supervisor, which is the same binary with the argument `supervise`, in a session of its own and with an empty environment. The supervisor starts the program, keeps its time limit, its output and its result, and leaves last.

- What to run reaches it through a socket pair and never through its arguments or environment, where other programs of the machine could read it.
- The first thing it does is close every file that it was not given on purpose. Whoever started the worker can have left files open in it, and the system hands them on. The supervisor closes them and does not only keep them from the program, because it can outlive its worker and would hold somebody else's pipe open for all that time. So the program gets its input, its two outputs and no other open file. If the supervisor cannot list its open files, nothing starts. The run then ends as not started with a general error code, and the log of the worker has the reason and the ID of the run.
- It holds a file lock for as long as it lives. A free lock means that it is gone, and no process number has to be guessed from.
- It writes what happens to the file `record`, one JSON line each, and listens on a Unix socket in the private folder of the attempt. A worker that comes back connects there.
- A program has the same user and can write in that folder too. So a worker that comes back opens only plain files there, reads neither a record nor a message beyond a fixed length, waits only for a fixed time until the start is decided, passes on no more of an output than the limit of each output, and believes no result that no program can have.
- A worker that is stopped in the normal way still ends its runs first. The supervisor is for a worker that crashes or is killed.

Every program that uses the local backend calls `supervisor.Handle()` first in `main`. The backend refuses to start without it.

### 2. The gate: nothing runs unrecorded

The supervisor starts a child that waits, the gate. The child becomes the program (`exec`) only after these steps, in this order:

1. The worker writes to its journal that it intends to start the attempt.
2. The child waits at the gate, and the supervisor reports its process number, start time, session and the identity of the machine's present start.
3. The worker writes these into its journal and syncs it.
4. The worker says "go".

So a journal with an intent and without a child means that nothing has run, also after a crash. If the supervisor or the worker dies before step 4, the pipe closes and the child leaves. A worker that comes back marks such an attempt as abandoned, and a supervisor that is late finds the mark.

The records `result`, `not_started` and `abandoned` are synced to disk. The others only have to survive the death of a process, which a plain write does. After a restart of the machine they are not needed, since nothing runs any more.

### 3. What a returning worker reports

| It finds | It reports |
|---|---|
| An intent and no child, with a folder of the supervisor | Not started |
| A supervisor that lives | The run goes on, with its output and its limit |
| A result that matches | The true result, marked as recovered |
| No result, and the supervisor is gone | Outcome unknown. It ends the process group first if it is certainly the right one |
| A result that is partial or belongs to something else | Outcome unknown |
| Another start of the machine and no result | Outcome unknown, and nothing is left of the program |
| A journal of 4A | As in 4A |

A result matches if run, attempt, process number, start time, session and start of the machine are those in the worker's journal. Before the worker signals a group whose supervisor is gone, it compares the session of every member and the start time of the first process. A number alone proves nothing, since the system gives it out again.

Everything that a worker learns in this way about a program that an earlier life of it started is marked `recovered`.

### 4. A true result after the outcome was called unknown

A run that is lost for longer than 15 minutes, or whose worker cannot answer, goes to `unknown_outcome` with its event. This is never taken back. A true result can follow as a later event with `recovered` (R22 and A11), only if all of this holds:

- it comes from the same backend and the same journal. The backend follows from the name in the credential of the worker, so a renewed credential with this name counts as the same;
- the worker was back within 15 minutes after the run was last lost, and no more than 15 minutes have passed since it came back;
- nobody has settled the run meanwhile. [ADR-0059](ADR-0059-settling-a-run-with-an-unknown-outcome.md) describes how a person settles a run.

A result that is too late is added as a note and changes no outcome. If the worker says only now that the program was never started, the run closes with an unknown outcome and without a note.

The broker lets the worker remove something only when it has stored every report that the worker has:

- If the process is still there, nothing is removed until it has ended. A program that ends between the answer and the cleanup would lose its result.
- If reading breaks off, the broker compares the number of the last report that it stored with that of the worker, and reads on later. For as long as the worker gives nothing, the run stays as it is.
- A report that is impossible, for example one with a gap before it, ends the reading for good. It is logged, the outcome stays unknown, and the run can close.

### 5. The time limit

10 minutes by default (4A: one hour). It is wall-clock time and counts the sleep of the machine: `CLOCK_BOOTTIME` on Linux, `CLOCK_MONOTONIC_RAW` on macOS. Neither follows a change of the time of day, by their documentation. The supervisor reads the clock at least every 250 ms, since a timer of the system does not count the sleep. At the limit it sends SIGTERM to the group, waits 5 seconds and sends SIGKILL. A program that has left its own group gets the same signals.

### 6. What a stop ends

The supervisor learns that the first process has ended **without** reaping it (`waitid` with `WNOWAIT` on Linux, `kqueue` on macOS). It ends the group while the number is still taken, and reaps last. A program counts as ended only when its group is empty too.

| System | Ended | Not ended |
|---|---|---|
| Linux | The group and every other descendant. The supervisor adopts orphans (`PR_SET_CHILD_SUBREAPER`) and ends them until none is left | Descendants outside the group, if the supervisor itself was killed first. A cgroup closes this in a later slice |
| macOS | The program and its process group | Every other process that left the group, in a new session or in a group of its own, as the jobs of a shell with `set -m` do. The supervisor does not find it, so every cleanup report says so (`process_outside_group`, `cannot_be_seen`) |

On macOS, NFR-RUN-001 (no descendant is left) is therefore met for the process group only.

### 7. Output

- **Limits.** 16 MiB for each output, and 32 MiB for both together, unless the run asks for less. The run's `output_bytes` counts both. A quarter of it is reserved for each output, so a loud one cannot push out the error message of the other. An output that is alone gets at most three quarters. What exceeds a limit is read, counted and dropped. The program never waits.
- **Parts.** The supervisor writes to files. The worker reads them, stores parts of at most 64 KiB by their digest, and only then reports each part with its position.
- **Reading.** `StreamRunOutput` gives an output from any byte position and follows it if asked. The broker reads the positions from its own events, fetches each part from the worker, checks its length and digest, and stores no content. Content that is not there any more is reported as a number of missing bytes. The position to continue from holds across a lost connection and a restart of the worker.
- **Permission.** Reading needs `runtime.output.read`, a permission of its own, because output is more sensitive than states.
- **A slow reader** is cut off if it takes longer than 30 seconds for one part. It never holds up the program or another reader.
- **No redaction yet.** Until a later slice of 4B adds it, the broker refuses to show output, and the local backend refuses to start at all, unless the environment is `dev` or `test`.

### 8. A window for events

A worker sends event `n` of an attempt only if `n` is at most 128 above the last one that the broker has confirmed. The broker confirms after it has stored an event, when more than half of the window is used. A worker that sends more is cut off. So a worker cannot fill the memory of the broker, and little is repeated after a lost connection.

### 9. Rights

| Forbidden by prompt 04b | What is done now | What stays open until 4C |
|---|---|---|
| `sudo` and other setuid programs | The worker refuses to start a program with a setuid or setgid bit. On Linux the child also sets `no_new_privs`, which everything it starts inherits | macOS: an allowed program can still call `sudo` itself, and gets as far as the user would without a password |
| Docker socket | No variable and no open file is passed on | A program can talk to Docker if the user may. On Linux that is as good as root |
| Ambient credentials | The environment starts empty, and `HOME` is a folder of the run | Files of the user, such as keys and cloud settings, can be read by their full path |
| Host mounts | The runtime makes none | The whole disk is there anyway, with the rights of the user |

## Alternatives considered

| Alternative | Why not |
|---|---|
| The worker keeps the clock, and a restarted worker ends old programs | The program runs without a limit until somebody starts the worker again |
| One supervisor for all runs of a worker | Its death would take the clock and output of every run. One for each run keeps a failure to one run |
| A service of the system (systemd, launchd) for each run | It needs a different design for each system, and rights that the worker should not have |
| Start the program first and record it afterwards | It saves the gate, and leaves a moment in which a program runs that nobody knows of |
| The supervisor alone records the child, and the worker journals it later | The worker would have to believe the folder of the attempt, which the program can write to. Its journal could not contradict it |
| Send output through the broker's database | It would store content that may hold secrets in a place that is hard to clear |
| Show a recovered result in place of the unknown one | It would hide that the outcome was unknown, and what was done meanwhile because of it |

## Consequences

**Positive**

- A time limit holds without the worker. After a crash of the worker most runs keep their true result.
- A crash between the intent and the start is no unknown outcome any more.
- "Unknown" is left for cases in which it is true.

**Negative and risks**

- **Slower start.** Two more programs start before the real one, and the journal is synced once more. The target is 50 ms at p95 (N01). On an Apple M2 with macOS, 1,000 starts took 10 ms at the median and 12 ms at p95; the longest took 85 ms (2026-12-30). Linux is measured in the hosted checks and not in the lab yet.
- **The supervisor has the same user as the program.** A program can kill its supervisor, connect to its socket or write into the folder of its attempt. The comparison with the journal finds a record of another process. It does not find a result that the program itself forges in its own record. A separate user comes with the first isolated backend.
- If the supervisor is killed, the result is lost, and on Linux descendants outside the group are not found.
- Between the last look at a group and the signal lies a moment in which its number could be given out again. This concerns only a worker whose supervisor is gone.
- The address of a Unix socket is short. For a long path the worker connects through a temporary link.
- A worker built anew can meet a supervisor of the build before. Messages and records carry a protocol number. With another number the outcome is unknown, and the program is left to its supervisor, which still keeps the limit.

## Follow-ups

Later slices of 4B: on macOS, a search in the whole session for processes that only changed their group; redaction; hashes of the files that a command changed; terminals; containment by cgroup on Linux. Phase 4C: isolation, a separate user and a closed network.

A change of the time of day and a sleep of a real machine are not tested. Tests move the clock of the supervisor instead. A real test needs an administrator, and so the lab.

## Owner decisions pending

None. The product owner has decided that a true result may follow an unknown one under the conditions of section 4. The limits in sections 5, 7 and 8 are provisional.

## References

- `waitid(2)`, `prctl(2)` (`PR_SET_CHILD_SUBREAPER`, `PR_SET_NO_NEW_PRIVS`), `clock_gettime(2)` and `unix(7)` of the Linux manual pages
- `kqueue(2)`, `setsid(2)` and `clock_gettime(3)` of the macOS manual pages
