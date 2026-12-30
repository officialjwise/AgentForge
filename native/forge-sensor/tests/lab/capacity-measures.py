#!/usr/bin/env python3
"""Measures of one capacity step that the loader and the load generator cannot state themselves
(capacity pilot, docs/evidence/phase-1d-p/pilot-preregistration.md section 3). Read-only, needs no
privilege, Python 3 standard library only.

  capacity-measures.py cpu --out FILE NAME=PID [NAME=PID ...]
      One reading of each process: every thread's run time and waiting time in nanoseconds
      (/proc/<pid>/task/<tid>/schedstat), its run time in clock ticks (stat) and how often it went to sleep
      or was put aside (status), the process's own ticks and its start time, with the moment of the reading on both clocks. The run time of a process is the sum over its threads:
      /proc/<pid>/schedstat is the main thread alone.

  capacity-measures.py figures --run-dir DIR --configuration I1|I2|I1-null [--compressed-events]
                               [--max-collector-bytes N] [--calculation [--idle-loop]]
      From the files of one step, one JSON object for its record (step schema 1.6): window, control,
      loader_cpu, receiver_cpu, queue_policy, losses, measure_faults, and for I2 "delivery" with
      the latencies and what shows that the receiver was fresh. With --compressed-events (step schema
      1.7) also event_file and space, from the files of event-file.py; the events themselves are then
      not read again, and in I2 receiver_limit: the limit the receiver was given, what it refused at it,
      and how busy its busiest thread was until the end of the load. I1-null (step schema 1.7 as well) is
      I1 without an event file: event_file is null and counter_check says what the counters show. With
      --calculation also cause_test, from the files of cause-test.py. A missing or malformed input never
      becomes zero: the value is null (a count: "unknown") and measure_faults says what is missing.
      measure_faults does not repeat an incomplete latency or control: those have their own
      "complete" and "incomplete" members.

Exit status: 0 the reading or the record was written; 2 usage, or a process that cannot be read.
"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import time

DECIMAL = re.compile(r"(0|[1-9][0-9]{0,19})\Z")
UTC = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{9}Z\Z")
ROLES = {"I1": ("main", "producer", "consumer"),
         "I1-null": ("main", "producer", "consumer"),
         "I2": ("main", "producer", "consumer", "sender", "bridge")}
# From this share of one core on, the text names the test receiver as the limit.
BUSY_SHARE = 0.9
CPU_AGREEMENT_S = 0.05
# Of each thread between two readings: run time in ns and ticks, time it waited for a processor, times it went
# to sleep, times it was put aside for another.
COUNTERS = ("ns", "ticks", "wait_ns", "slept", "put_aside")
CONTROL_RATE = 10
CONTROL_MIN_SHARE = 0.95
SPACE_GAP_S = 10
LATENCY_SCHEMA = "agentforge.sensor.lab_delivery_latency"


# --- readings -----------------------------------------------------------------------------------

def moment():
    monotonic = time.clock_gettime_ns(time.CLOCK_MONOTONIC)
    seconds, nanoseconds = divmod(time.time_ns(), 1_000_000_000)
    utc = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    return {"utc": f"{utc:%Y-%m-%dT%H:%M:%S}.{nanoseconds:09d}Z", "monotonic_ns": str(monotonic)}


def read_text(path):
    with open(path, encoding="utf-8", errors="replace") as file:
        return file.read()


def stat_fields(path):
    """The name and the fields after it; the name may contain spaces and parentheses."""
    text = read_text(path)
    return text[text.index("(") + 1:text.rindex(")")], text[text.rindex(")") + 2:].split()


def switches(path):
    """(times the thread went to sleep, times it was put aside for another) from its status file."""
    found = dict(re.findall(r"^(voluntary|nonvoluntary)_ctxt_switches:\s*(\d+)$", read_text(path), re.MULTILINE))
    return int(found["voluntary"]), int(found["nonvoluntary"])


def read_process(proc, pid):
    base = os.path.join(proc, str(pid))
    _, fields = stat_fields(os.path.join(base, "stat"))
    threads = []
    for tid in sorted(os.listdir(os.path.join(base, "task")), key=int):
        task = os.path.join(base, "task", tid)
        name, thread = stat_fields(os.path.join(task, "stat"))
        run_time = read_text(os.path.join(task, "schedstat")).split()
        slept, put_aside = switches(os.path.join(task, "status"))
        threads.append({"tid": int(tid), "name": name, "ticks": int(thread[11]) + int(thread[12]),
                        "ns": int(run_time[0]), "wait_ns": int(run_time[1]), "slept": slept,
                        "put_aside": put_aside})
    return {"pid": pid, "start_time": int(fields[19]),
            "ticks": int(fields[11]) + int(fields[12]), "threads": threads}


def command_cpu(arguments):
    processes = {}
    taken = moment()
    for item in arguments.process:
        name, separator, pid = item.partition("=")
        if not separator or not name or not pid.isdigit():
            print(f"capacity-measures: not NAME=PID: {item}", file=sys.stderr)
            return 2
        try:
            processes[name] = read_process(arguments.proc, int(pid))
        except (OSError, ValueError, IndexError, KeyError) as error:
            print(f"capacity-measures: cannot read process {pid}: {error}", file=sys.stderr)
            return 2
    write_json(arguments.out, {"taken": taken, "ticks_per_second": os.sysconf("SC_CLK_TCK"),
                               "processes": processes})
    return 0


def write_json(path, value):
    with open(path + ".tmp", "w", encoding="utf-8") as file:
        json.dump(value, file)
        file.write("\n")
    os.replace(path + ".tmp", path)


# --- inputs -------------------------------------------------------------------------------------

def load(path):
    """A JSON object, or None."""
    try:
        value = json.loads(read_text(path))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def member(value, *path):
    for key in path:
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


def decimal(value):
    return int(value) if isinstance(value, str) and DECIMAL.match(value) else None


def count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def valid_moment(value):
    if (isinstance(member(value, "utc"), str) and UTC.match(value["utc"])
            and decimal(member(value, "monotonic_ns")) is not None):
        return {"utc": value["utc"], "monotonic_ns": value["monotonic_ns"]}
    return None


def at(value):
    return decimal(member(value, "monotonic_ns"))


def key_values(path):
    try:
        return dict(line.split("=", 1) for line in read_text(path).splitlines() if "=" in line)
    except OSError:
        return {}


# --- figures ------------------------------------------------------------------------------------

def window_figures(workload, summary, start, end, faults):
    window = {"load_start": valid_moment(member(workload, "start")),
              "load_end": valid_moment(member(workload, "end")),
              "drain_end": valid_moment(member(summary, "window", "drain_end")),
              "cpu_start": valid_moment(member(start, "taken")),
              "cpu_end": valid_moment(member(end, "taken"))}
    missing = [name for name, value in window.items() if value is None]
    if missing:
        faults.append("window: missing " + ", ".join(missing))
    elif not (at(window["cpu_start"]) <= at(window["load_start"]) < at(window["load_end"])
              <= at(window["cpu_end"]) and at(window["load_end"]) <= at(window["drain_end"])):
        faults.append("window: the times are not in order")
    return window


def cpu_figures(name, start, end, roles):
    """The run time between both readings, and what is wrong with it (None: nothing)."""
    first, last = member(start, "processes", name), member(end, "processes", name)
    if first is None or last is None:
        return None, "a reading is missing"
    figures = {"pid": last["pid"], "start_time": last["start_time"]}
    if (first["pid"], first["start_time"]) != (last["pid"], last["start_time"]):
        return figures, "the readings are of two processes"
    before = {thread["tid"]: thread for thread in first["threads"]}
    if set(before) != {thread["tid"] for thread in last["threads"]}:
        return figures, "the threads are not the same at both readings"
    threads = []
    for thread in last["threads"]:
        role = "main" if thread["tid"] == last["pid"] else thread["name"]
        threads.append({"role": role, "tid": thread["tid"],
                        **{field: thread[field] - before[thread["tid"]][field] for field in COUNTERS}})
    total = sum(thread["ns"] for thread in threads)
    process_seconds = (last["ticks"] - first["ticks"]) / end["ticks_per_second"]
    figures.update({"threads": threads, "ns": total, "process_ticks": last["ticks"] - first["ticks"],
                    "ticks_per_second": end["ticks_per_second"]})
    if any(thread[field] < 0 for thread in threads for field in COUNTERS):
        return figures, "a counter went down"
    if roles is not None and sorted(thread["role"] for thread in threads) != sorted(roles):
        return figures, "the threads are not " + ", ".join(roles)
    if abs(total / 1e9 - process_seconds) > CPU_AGREEMENT_S:
        return figures, "the threads' run time and the process's own time differ by more than 0.05 s"
    return figures, None


def receiver_limit_figures(run_dir, limit, start, faults):
    """The limit of the test receiver's log, what it refused at it, and how much of one core each of its
    threads used from the first reading to the one right after the load. Unknown stays unknown."""
    end = load(os.path.join(run_dir, "cpu-load-end.json"))
    refused = count(member(load(os.path.join(run_dir, "delivery", "r1-summary.json")),
                           "store", "run", "capacity_rejections"))
    result = {"max_collector_bytes": limit, "capacity_rejections": refused, "threads": None, "busiest_share": None,
              "limited_by_receiver": None, "busy_from": BUSY_SHARE}
    if refused is None:
        faults.append("receiver_limit: the refusals at the limit are unknown")
    first, last = member(start, "processes", "receiver"), member(end, "processes", "receiver")
    begin, stop = at(member(start, "taken")), at(member(end, "taken"))
    if first is None or last is None or begin is None or stop is None or not begin < stop:
        return result
    before = {thread["tid"]: thread for thread in first["threads"]}
    if (first["pid"], first["start_time"]) != (last["pid"], last["start_time"]) or \
            set(before) != {thread["tid"] for thread in last["threads"]}:
        return result
    threads = []
    for thread in last["threads"]:
        used = {name: thread[name] - before[thread["tid"]][name] for name in ("ns", "wait_ns")}
        if min(used.values()) < 0:
            return result
        threads.append({"tid": thread["tid"], "role": "main" if thread["tid"] == last["pid"] else thread["name"],
                        **used, "share": used["ns"] / (stop - begin)})
    share = max(thread["share"] for thread in threads)
    result.update(threads=threads, busiest_share=share, limited_by_receiver=share >= BUSY_SHARE)
    return result


def cause_test_figures(run_dir, window, idle_loop, faults):
    """The calculations during the load, whether the idle loop ran all that time, and whether the programs stood in
    the expected groups of the scheduler (cause-test.py)."""
    begin, end = at(window["load_start"]), at(window["load_end"])
    if begin is None or end is None or not begin < end:
        faults.append("cause_test: the time of the load is unknown")
        return None
    program = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cause-test.py")
    done = subprocess.run([sys.executable, "-I", program, "figures", "--loop",
                           os.path.join(run_dir, "idle-loop.json") if idle_loop else "none", "--groups",
                           os.path.join(run_dir, "cause-groups.json"), "--calculation",
                           os.path.join(run_dir, "calculation.json"), "--from", str(begin), "--to", str(end)],
                          capture_output=True, text=True, check=False)
    if done.returncode != 0:
        faults.append("cause_test: no figures")
        return None
    figures = json.loads(done.stdout)
    faults += [f"cause_test: {fault}" for fault in figures["faults"]]
    return figures


def counter_check(workload, control, summary, faults):
    """I1 without an event file. Each record of the workload's cgroup is one of the offered opens or one of its
    few own ones (18 in every run of the pilot); had the control been captured as well, there would be at least
    its number of operations more. Counted before the ring, so that loss does not change it."""
    stored = decimal(member(summary, "kernel_groups", "file", "stored"))
    failed = decimal(member(summary, "kernel_groups", "file", "store_failed"))
    offered, operations = count(member(workload, "opens")), control["operations"]
    result = {"basis": "counters", "offered_opens": offered, "records_beyond_offered": None, "control_apart": None}
    if None in (stored, failed, offered):
        faults.append("counter_check: a counter is missing")
        return result
    beyond = result["records_beyond_offered"] = stored + failed - offered
    if beyond < 0:
        result["control_apart"] = False
    elif operations:
        result["control_apart"] = beyond < operations
    else:  # it never ran, and the record says that it is incomplete
        result["control_apart"] = beyond < CONTROL_RATE
    return result


def cgroup_counts(path, workload_cgroup, control_cgroup):
    """Data events of the control's cgroup, and of any cgroup but the workload's (the control's
    included); None when the file cannot be read or a line has no cgroup ID."""
    control = outside = 0
    try:
        with open(path, encoding="utf-8") as file:
            for line in file:
                cgroup = json.loads(line)["cgroup_id"]
                control += cgroup == control_cgroup
                outside += cgroup != workload_cgroup
    except (OSError, ValueError, KeyError, TypeError):
        return None, None
    return control, outside


def event_file_figures(run_dir, summary, export, configuration, faults):
    """The compressed event file: complete, read back as recorded, and with every event it should hold."""
    record = load(os.path.join(run_dir, "event-file.json"))
    scan = load(os.path.join(run_dir, "event-scan.json"))
    problems = []
    if member(record, "complete") is not True:
        problems.append(f"it is not complete: {member(record, 'fault') or 'no record'}")
    if member(scan, "as_recorded") is not True:
        problems.append("the pass over it did not find what was recorded")
    if member(scan, "malformed_lines") != 0 or member(scan, "lines_without_cgroup") != 0:
        problems.append("it has lines that are not events")
    expected = (decimal(member(summary, "pipeline", "sink_accepted")) if configuration == "I1"
                else count(member(export, "records", "events")))
    if expected is None or expected != count(member(record, "lines")):
        problems.append(f"{member(record, 'lines')} lines, expected {'unknown' if expected is None else expected}")
    faults.extend("event_file: " + problem for problem in problems)
    return {**{name: member(record, name) for name in
               ("source", "complete", "command_exit", "elapsed_s", "lines", "bytes", "sha256", "gz_bytes",
                "gz_sha256")},
            "sequence": member(scan, "sequence")}


def space_figures(run_dir, window, faults):
    """The free space from the first CPU reading to the end of the drain and beyond, without a long gap."""
    samples = []
    try:
        with open(os.path.join(run_dir, "space.ndjson"), encoding="utf-8") as file:
            samples = [json.loads(line) for line in file]
    except (OSError, ValueError):
        pass
    times = [at(sample) for sample in samples]
    free = [count(member(sample, "free_bytes")) for sample in samples]
    if not samples or None in times or None in free:
        faults.append("space: not watched")
        return None
    gap = max((later - earlier for earlier, later in zip(times, times[1:])), default=0) / 1e9
    result = {"samples": len(samples), "largest_gap_s": round(gap, 3), "smallest_free_bytes": min(free),
              "min_free_bytes": count(member(samples[0], "min_free_bytes"))}
    start, end = at(window["cpu_start"]), at(window["drain_end"])
    if gap > SPACE_GAP_S or start is None or end is None or not times[0] <= start < end <= times[-1]:
        faults.append(f"space: not watched throughout, or more than {SPACE_GAP_S} s without a reading")
    if result["min_free_bytes"] is None or result["smallest_free_bytes"] < result["min_free_bytes"]:
        faults.append("space: below the minimum")
    return result


def scanned_counts(run_dir):
    scan = load(os.path.join(run_dir, "event-scan.json"))
    if member(scan, "as_recorded") is not True:
        return None, None
    return (count(member(scan, "events_from_control_cgroup")),
            count(member(scan, "events_outside_workload_cgroup")))


def control_figures(run_dir, workload_pre, window, summary, source):
    """source of the events: "file", "scan" (of the compressed file) or None (there is no event file)."""
    record = load(os.path.join(run_dir, "control.json"))
    control_cgroup = key_values(os.path.join(run_dir, "control.pre")).get("cgroup_id")
    try:
        status = int(read_text(os.path.join(run_dir, "control.exit")))
    except (OSError, ValueError):
        status = None
    known = control_cgroup is not None and control_cgroup != workload_pre.get("cgroup_id")
    events = outside = None
    if source == "scan":
        events, outside = scanned_counts(run_dir)
    elif source == "file":
        events, outside = cgroup_counts(os.path.join(run_dir, "events.ndjson"),
                                        workload_pre.get("cgroup_id"), control_cgroup)
    planned, operations = count(member(record, "planned")), count(member(record, "operations"))
    start, end = valid_moment(member(record, "start")), valid_moment(member(record, "end"))
    problems = []
    if member(record, "rate_per_second") != CONTROL_RATE:
        problems.append("its rate is not 10 per second")
    if not planned or operations is None or operations < CONTROL_MIN_SHARE * planned:
        problems.append("fewer than 95 % of the planned operations")
    if member(record, "failed") != 0 or member(record, "stopped_by_file") is not True or status != 0:
        problems.append("it failed or was not stopped by the harness")
    if not known:
        problems.append("it has no cgroup of its own")
    if None in (at(start), at(end), at(window["load_start"]), at(window["load_end"])) or not (
            at(start) <= at(window["load_start"]) and at(window["load_end"]) <= at(end)):
        problems.append("it did not run from before the load to after it")
    return {"rate": member(record, "rate_per_second"), "planned": planned, "operations": operations,
            "cgroup_id": control_cgroup, "pid": member(record, "pid"), "start": start, "end": end,
            "exit": status, "complete": not problems, "incomplete": problems,
            "events_from_control_cgroup": events if known else None,
            "events_outside_workload_cgroup": outside,
            "enter_filtered_rise": member(summary, "kernel_groups", "file", "enter_filtered"),
            "enter_filtered_rise_use": "lower bound only: other programs raise it too"}


def nearest_rank(ordered, percent):
    return ordered[max((percent * len(ordered) + 99) // 100, 1) - 1]


def latency_member(values):
    ordered = sorted(values)
    if not ordered:
        return {"unit": "ns", "samples": 0, "p50": None, "p95": None, "max": None, "p99": None,
                "p99_use": "for information only"}
    return {"unit": "ns", "samples": len(ordered), "p50": nearest_rank(ordered, 50),
            "p95": nearest_rank(ordered, 95), "max": ordered[-1], "p99": nearest_rank(ordered, 99),
            "p99_use": "for information only"}


def latency_line(text):
    """(line, times) of one line of the delivery time file; ValueError when it is not one."""
    line = json.loads(text)
    times = [decimal(member(line, name)) for name in
             ("created_monotonic_ns", "send_start_monotonic_ns", "sent_monotonic_ns",
              "acked_monotonic_ns")]
    if (member(line, "schema") != LATENCY_SCHEMA or member(line, "schema_version") != "1.0"
            or None in times or count(member(line, "data_events")) is None
            or count(member(line, "lifecycle_records")) is None
            or not isinstance(member(line, "loss_marker"), bool)):
        raise ValueError("not a delivery time line")
    return line, times


def latency_figures(run_dir, summary, export, window):
    problems = []
    lines = []
    readable = True
    try:
        with open(os.path.join(run_dir, "latency.ndjson"), encoding="utf-8") as file:
            lines = [latency_line(text) for text in file]
    except (OSError, ValueError):
        readable = False
        problems.append("the file is missing or a line is malformed")
    delivery = member(summary, "delivery")
    sender = member(delivery, "sender")
    counts = {"lines": len(lines) if readable else None,
              "samples": count(member(delivery, "latency_log", "samples")),
              "durable_acks": count(member(sender, "durable_acks")),
              "receiver_batches_new": count(member(export, "batches", "new"))}
    if None in counts.values() or len(set(counts.values())) != 1 or not lines:
        problems.append("lines, samples, durable acknowledgments and new batches are not one number")
    for name, value in (
            ("samples not kept", member(delivery, "latency_log", "not_kept")),
            ("lifecycle numbers not kept", member(delivery, "latency_log", "lifecycle_numbers_not_kept")),
            ("batches settled by coverage", member(sender, "settled_by_coverage")),
            ("acknowledgments that are not durable", member(sender, "non_durable_acks")),
            ("duplicates", member(sender, "duplicates")),
            ("pending records", member(sender, "pending_records"))):
        if count(value) != 0:
            problems.append(f"{name}: {'unknown' if count(value) is None else value}")
    if member(delivery, "drained") is not True:
        problems.append("the spool was not drained")
    if any(line.get("spool_answer") != "applied" or line.get("duplicate") is not False
           for line, _ in lines):
        problems.append("the spool did not apply every acknowledgment once")
    # A batch's own split cannot show a contradiction (its lifecycle count is capped at its events),
    # so both sums must be what the receiver stored.
    for name, stored in (("data_events", "events"), ("lifecycle_records", "lifecycle")):
        total, held = sum(line[name] for line, _ in lines), member(export, "records", stored)
        if total != held:
            problems.append(f"{name}: {total} in the lines, "
                            f"{'unknown' if count(held) is None else held} at the receiver")
    if any(line.get("current_boot") is not True or times != sorted(times) for line, times in lines):
        problems.append("a line's times are not in order or not of this boot")
    load_start = at(window["load_start"])
    if load_start is None:
        problems.append("the start of the load is unknown")
    with_data = [times for line, times in lines if line["data_events"] > 0]
    counted = [times for times in with_data if load_start is not None and times[3] >= load_start]
    if not counted:
        problems.append("no batch counts")
    return {"complete": not problems, "incomplete": problems, "counts": counts,
            "not_counted": {"loss_markers": sum(line["loss_marker"] for line, _ in lines),
                            "lifecycle_only": sum(not line["loss_marker"] and line["data_events"] == 0
                                                  for line, _ in lines),
                            "before_load": len(with_data) - len(counted)},
            "send_to_ack": latency_member([times[3] - times[1] for times in counted]),
            "append_to_ack": latency_member([times[3] - times[0] for times in counted])}


def difference(first, *others):
    if first is None or None in others:
        return None
    left = first - sum(others)
    return left if left >= 0 else None


def losses(summary, health_last, export, configuration):
    """One line per stage and category, never summed (pre-registration, "Loss categories")."""
    result = []

    def line(stage, category, value, source):
        result.append({"stage": stage, "category": category,
                       "count": "unknown" if value is None else str(value), "source": source})

    def number(*path):
        return decimal(member(summary, *path))

    file = {name: number("kernel_groups", "file", name) for name in
            ("stored", "store_failed", "emitted", "rb_reserve_failed", "skipped_by_mode",
             "exit_without_enter", "compat_ignored")}
    pipeline = {name: number("pipeline", name) for name in
                ("parser_accepted", "parser_rejected", "filtered", "dropped_by_policy",
                 "normalize_failed", "sequenced", "queue_dropped", "sink_accepted", "sink_rejected")}
    line("kernel_file_ring", "exact", file["rb_reserve_failed"], "kernel_groups.file.rb_reserve_failed")
    line("kernel_network_ring", "exact", number("kernel_groups", "network", "rb_reserve_failed"),
         "kernel_groups.network.rb_reserve_failed")
    line("kernel_process_ring", "exact", number("kernel_counters", "rb_reserve_failed"),
         "kernel_counters.rb_reserve_failed")
    line("kernel_file_arguments", "exact", file["store_failed"], "kernel_groups.file.store_failed")
    line("kernel_file_no_report", "exact",
         difference(file["stored"], file["emitted"], file["rb_reserve_failed"], file["skipped_by_mode"]),
         "kernel_groups.file: stored - emitted - rb_reserve_failed - skipped_by_mode")
    line("ring_at_stop", "exact", number("undelivered_at_stop"), "undelivered_at_stop")
    line("reader_malformed", "exact", number("source_counters", "malformed"), "source_counters.malformed")
    line("reader_rejected", "exact", pipeline["parser_rejected"], "pipeline.parser_rejected")
    line("normalizer_failed", "exact", pipeline["normalize_failed"], "pipeline.normalize_failed")
    line("normalizer_policy", "exact", pipeline["dropped_by_policy"], "pipeline.dropped_by_policy")
    if configuration == "I2":
        line("sequencer_exhausted", "exact",
             decimal(member(health_last, "counters", "sequencer", "exhausted_drops")),
             "health.ndjson, last record: counters.sequencer.exhausted_drops")
    line("queue", "exact", pipeline["queue_dropped"], "pipeline.queue_dropped")
    line("sink", "exact", pipeline["sink_rejected"], "pipeline.sink_rejected")
    if configuration == "I2":
        for name in ("spool_loss", "transport_loss"):
            value = number("delivery", name)
            line(name, "exact" if value is not None else "unknown", value, f"delivery.{name}")
        for name in ("quarantined_events", "unsendable_records", "pending_records"):
            line(name, "exact", count(member(summary, "delivery", "sender", name)), f"delivery.sender.{name}")
        data = difference(pipeline["parser_accepted"], pipeline["filtered"],
                          pipeline["dropped_by_policy"], pipeline["normalize_failed"])
        lifecycle = difference(pipeline["sequenced"], data) if data is not None else None
        accepted = difference(pipeline["sink_accepted"], lifecycle) if lifecycle is not None else None
        line("receiver", "exact", difference(accepted, count(member(export, "records", "events"))),
             "data events the spool accepted - export-report.json records.events")
    line("kernel_sequence_gaps", "lower_bound", number("kernel_seq_gaps"), "kernel_seq_gaps")
    line("kernel_recursion", "unknown", number("kernel_groups", "recursion_misses"),
         "kernel_groups.recursion_misses")
    line("kernel_network_tracking", "unknown", number("kernel_groups", "network", "track_failed"),
         "kernel_groups.network.track_failed")
    line("exit_without_enter", "possible_unrecorded", file["exit_without_enter"],
         "kernel_groups.file.exit_without_enter (1 expected)")
    line("compat_ignored", "possible_unrecorded", file["compat_ignored"],
         "kernel_groups.file.compat_ignored (0 expected)")
    return result


def last_line(path):
    try:
        value = json.loads(read_text(path).splitlines()[-1])
    except (OSError, ValueError, IndexError):
        return None
    return value if isinstance(value, dict) else None


def queue_figures(summary, health_last, faults):
    """The running configuration's policy, and what the queue itself did besides dropping the newest."""
    policy = member(summary, "queue", "policy")
    if policy != "drop_newest":
        faults.append(f"queue: the policy is {json.dumps(policy)}, not drop_newest")
    for name in ("dropped_oldest", "block_timeouts"):
        value = member(health_last, "counters", "queue", name)
        if decimal(value) != 0:
            faults.append(f"queue: {name} is {json.dumps(value)}, not 0")
    return policy


def fresh_receiver(run_dir, export, faults):
    result = {"collector_certificate_sha256": None,
              "receiver_recovered_entries": count(member(
                  load(os.path.join(run_dir, "delivery", "r1-summary.json")), "store", "recovery", "entries")),
              "first_sequence": None}
    try:
        digest = read_text(os.path.join(run_dir, "collector-certificate.sha256")).split()[0]
        if re.fullmatch(r"[0-9a-f]{64}", digest):
            result["collector_certificate_sha256"] = digest
    except (OSError, IndexError):
        pass
    streams = member(export, "streams")
    if isinstance(streams, list) and len(streams) == 1:
        result["first_sequence"] = member(streams[0], "first_sequence")
    if (result["collector_certificate_sha256"] is None or result["receiver_recovered_entries"] != 0
            or result["first_sequence"] != "1"):
        faults.append("delivery: not shown to be a fresh collector and an empty receiver")
    return result


def command_figures(arguments):
    run_dir, configuration = arguments.run_dir, arguments.configuration

    def path(name):
        return os.path.join(run_dir, name)

    faults = []
    summary, export = load(path("summary.json")), load(path("export-report.json"))
    start, end = load(path("cpu-start.json")), load(path("cpu-end.json"))
    health_last = last_line(path("health.ndjson"))
    workload, without_file = load(path("capacity-workload.json")), configuration == "I1-null"
    source = None if without_file else "scan" if arguments.compressed_events else "file"
    window = window_figures(workload, summary, start, end, faults)
    loader, fault = cpu_figures("loader", start, end, ROLES[configuration])
    if loader is not None and "ns" in loader:
        loader["process_ns"] = loader.pop("ns")
    if fault is not None:
        faults.append("loader_cpu: " + fault)
    result = {"window": window,
              "control": control_figures(run_dir, key_values(path("workload.pre")), window, summary, source),
              "loader_cpu": loader, "receiver_cpu": None,
              "queue_policy": queue_figures(summary, health_last, faults),
              "losses": losses(summary, health_last, export, configuration)}
    if configuration == "I2":
        result["receiver_cpu"], fault = cpu_figures("receiver", start, end, None)
        if fault is not None:
            faults.append("receiver_cpu: " + fault)
        result["delivery"] = {**fresh_receiver(run_dir, export, faults),
                              "latency": latency_figures(run_dir, summary, export, window)}
    if arguments.compressed_events:
        result["event_file"] = event_file_figures(run_dir, summary, export, configuration, faults)
        if configuration == "I2":
            result["receiver_limit"] = receiver_limit_figures(run_dir, arguments.max_collector_bytes, start, faults)
    if without_file:
        result["event_file"] = None
        result["counter_check"] = counter_check(workload, result["control"], summary, faults)
    if arguments.calculation:
        result["cause_test"] = cause_test_figures(run_dir, window, arguments.idle_loop, faults)
    if source != "file":
        result["space"] = space_figures(run_dir, window, faults)
    unknown = [entry["stage"] for entry in result["losses"] if entry["count"] == "unknown"]
    if unknown:
        faults.append("losses: unknown " + ", ".join(unknown))
    result["measure_faults"] = faults
    json.dump(result, sys.stdout)
    print()
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    cpu = commands.add_parser("cpu")
    cpu.add_argument("--out", required=True)
    cpu.add_argument("--proc", default="/proc", help="for the tests")
    cpu.add_argument("process", nargs="+", metavar="NAME=PID")
    cpu.set_defaults(run=command_cpu)
    figures = commands.add_parser("figures")
    figures.add_argument("--run-dir", required=True)
    figures.add_argument("--configuration", required=True, choices=sorted(ROLES))
    figures.add_argument("--compressed-events", action="store_true")
    figures.add_argument("--max-collector-bytes", type=int)
    figures.add_argument("--calculation", action="store_true")
    figures.add_argument("--idle-loop", action="store_true")
    figures.set_defaults(run=command_figures)
    arguments = parser.parse_args()
    return arguments.run(arguments)


if __name__ == "__main__":
    sys.exit(main())
