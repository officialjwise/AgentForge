# Ground-truth manifest, format 1.1 (capacity methodology section 4, prerequisite P-e)

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

A workload writes one manifest of what it did, operation by operation. The manifest is the research and test oracle of the capacity evaluation. It is stored next to the sensor's output, never inside it. The sensor and the receiver never read it, and no inference or reconstruction logic uses it. `ground-truth.py` validates a manifest and reconciles manifests with the sensor's events.

## Lines

A manifest is JSON Lines in UTF-8. Times are decimal strings of nanoseconds, so that no reader loses precision.

**Line 1, the header:**

| Field | Content |
| --- | --- |
| `schema` | `agentforge.sensor.lab_ground_truth` |
| `schema_version` | `1.1` (`1.0` without identities). A reader accepts major version 1 with any minor version |
| `workload_id` | The synthetic workload ID the sensor will report, matching `^[A-Za-z0-9._-]{1,128}$` |
| `generator`, `mode` | The program and its mode, for example `af_lab_workload` and `rate-opens` |
| `started_monotonic_ns`, `started_realtime_ns` | `CLOCK_MONOTONIC` and `CLOCK_REALTIME` when the workload started |
| `generator_pid` | Optional (1.1): the PID of the generator's own process, for the window rule below |
| Other fields | Allowed: for example the cgroup, the offered rate, the duration and the generator version |

**One line per operation:**

| Field | Content |
| --- | --- |
| `n` | The operation counter: 1, 2, 3 and so on, without a gap |
| `op` | `file_open`, `file_close`, `exec`, `exit`, `tcp_connect` or `tcp_close` |
| `monotonic_ns`, `realtime_ns` | When the operation returned. `monotonic_ns` never goes back |
| `target` | The synthetic path or address, as the sensor is expected to write it under the lab redaction policy |
| `result` | `ok`, the errno name, or for an `exit` the child's status (`exit_status_<n>`, `signal_<n>`, `wait_failed`). A workload of the evaluation expects every operation to succeed: one that does not makes the trial invalid |
| `identity` | Optional (1.1): the operation's identity, below. Omitted, the operation can only be counted |

**Identity (1.1).** Facts the generator knows independently of the sensor, from its own system calls, never from the sensor's output. It has exactly the fields its operation lists:

| Operation | `identity` fields | Where the generator gets them |
| --- | --- | --- |
| `file_open` | `pid`, `tid` | `getpid()`, `gettid()` of the thread that opened |
| `exec`, `exit` | `pid` | The child's PID, returned by `fork()` or `posix_spawn()` |
| `tcp_connect`, `tcp_close` | `src_port`, `dst_addr`, `dst_port` | `getsockname()` after the connect, and the address it connected to |
| `file_close` | None: nothing is expected | |

To make each operation identifiable, a generator gives every open its own path and every connection its own local port. Where it cannot, matching falls back to order (below).

**The last line, the trailer:**

| Field | Content |
| --- | --- |
| `end` | `true` |
| `operations` | The number of operation lines |
| `by_op` | The count per `op` |
| `finished_monotonic_ns`, `finished_realtime_ns` | When the workload finished |

**A manifest without its trailer is incomplete.** The workload stopped before it finished writing, so the manifest states nothing about completeness, and a trial that has one is invalid.

## What the sensor must report (mapping 1)

| Operation | Expected events | Note |
| --- | --- | --- |
| `file_open` | file event `open` | `openat` and `openat2`; also `open` and `creat` on x86-64 |
| `file_close` | None | The sensor has no close hook: excluded by rule, before any event is read |
| `exec` | process event `process_exec` | |
| `exit` | process event `process_exit` | |
| `tcp_connect` | network events `tcp_connect` and `tcp_established` | A successful connect |
| `tcp_close` | network event `tcp_close` | |

A change to this table is a new mapping version, recorded in every reconciliation report.

## Reconciliation, count level

`ground-truth.py reconcile` compares, per workload and per event kind, the events the manifests expect with the events the sensor reported for that `synthetic_workload_id`:

- **Loss-free (exit 0):** every count matches.
- **Lossy (exit 1):** fewer events than expected, and the run's counted losses (`--counted-losses`, by stage) cover the whole shortfall. Counted losses are not attributed to workloads, so the comparison is between totals.
- **Invalid (exit 3):**
  - a shortfall larger than the counted losses, which is silent loss;
  - more events than expected;
  - any event of a `--control` workload;
  - a manifest that fails validation;
  - an operation that did not succeed.

For a kind compared at this level the report says `"comparison": "count_level"`. Count level shows that the numbers agree. **It does not show event-level completeness:** a lost event and a duplicate of another can cancel out. The report then says `"event_level_completeness": "not_established: …"`.

## The generator's own startup and teardown (1.1)

A generator's process does things the sensor sees before its first operation and after its last: its own exec, the dynamic loader's opens, creating its files, its own exit. When the header names `generator_pid`, an event of that process whose `monotonic_ns` is before `started_monotonic_ns` or after the trailer's `finished_monotonic_ns` is excluded by rule. It is counted in the report as `excluded_generator_outside_window`, and is not compared. The sensor's `monotonic_ns` and the manifest's are the same clock, `CLOCK_MONOTONIC`, on the same host.

The rule is decided from the header and from each event's own process and time, before any matching. Inside the window, every event of the workload's processes must be explained by an operation. A child's events are never excluded. An exec'd program that opens files, such as a dynamically linked one loading its libraries, therefore makes the trial invalid: the capacity runs use a statically linked program.

## Reconciliation, event level (identity 1, DEC-1D-124)

When every operation of a kind in a workload carries an identity, that kind is compared event by event.

| Expected event | Key from the manifest | Key from the sensor event |
| --- | --- | --- |
| file `open` | `pid`, `tid`, `target` | `process.pid`, `tid`, `path` |
| `process_exec`, `process_exit` | `pid` | `process.pid` |
| `tcp_connect`, `tcp_established`, `tcp_close` | `src_port`, `dst_addr`, `dst_port` | `src_port`, `dst_addr`, `dst_port` |

Operations with the same key are paired with events of that key in operation order against monotonic order. Each kind then reports:

- `matched`;
- `missing`, with up to 20 operation numbers in `missing_operations`;
- `duplicate`: further events for a key, beyond its operations;
- `unexpected`: events with a key no operation has.

Rules:

- **Missing.** Missing events count towards the shortfall, which the counted losses must cover, as at count level.
- **Duplicate or unexpected.** Any duplicate or unexpected event makes the trial invalid, even when the counts balance.
- **Compensating omission.** When a missing event is hidden behind a duplicate or an unexpected event, so that a count comparison would not show it, the report names it as a compensating omission.
- **Repeated record.** A record that appears twice with the same `collector_id`, `boot_id`, `stream_epoch` and `sequence` is counted once and makes the trial invalid. The evaluation's inputs are deduplicated, so a repeat is a defect of the input or the export.

The report's `comparison` is `event_level`, `count_level` or `mixed`. `event_level_completeness` is `matched_by_identity` only when every compared kind was event level.

**What a match does not show:**

- *Other fields.* A match shows that an event with the operation's identity arrived. It does not show that the event's other fields are right.
- *PID reuse.* A PID reused within one workload is resolved by order alone.
- *Redacted paths.* A path the redaction policy rewrites matches only if `target` is written as the sensor will write it.
- *Key fields not filled.* Whether the sensor fills every key field for every kind has not been validated live. For example, `src_port` of `tcp_connect` at the moment of connecting is unknown. The first 1D-P.1 runs check this. A field the sensor leaves null shows as one missing and one unexpected event, so the trial is invalid rather than silently passing.

A change to either key table is a new identity version, recorded in every report as `identity_version`.

## Generators (prerequisite P-k)

`af_capacity_workload` (`native/forge-sensor/tools/posix/af_capacity_workload.cpp`) writes format 1.1 manifests with identities and `generator_pid`. It needs no privilege and builds on Linux and macOS. On macOS it is tested at low rates without a sensor (`capacity-workload.test.sh`).

| Mode | Workload | Operations |
| --- | --- | --- |
| `file` | W-file | `openat(O_RDONLY)` of one of `--files` pre-created files under `--root`, cycled, then `close` |
| `exec` | W-exec | `posix_spawn` of `--program` with no arguments and an empty environment, then `waitpid` |
| `net` | W-net | `connect` to its own IPv4 loopback listener, then `close`. The listener's side is not observed: the sensor tracks connections from a connect call only |

W-mix is three generators with separate workload IDs, started together by the harness, in separate cgroups.

Pacing follows `--rate` for `--seconds`. Operations due by the elapsed time are issued, so a slow interval is caught up. The trailer adds `offered_operations`, `paced_operations`, `achieved_per_second`, `max_backlog` and `failed`. A run is bounded at 20 million operations, a manifest of about 4 GB. A longer or faster step needs a compact manifest form, which is not designed yet.

**Not validated live.** Whether the sensor reports what these manifests expect, field by field, is first checked in 1D-P.1, on the lab. Until then the identities are known to be what the generator observed, not what the sensor writes.
