#!/usr/bin/env python3
"""What the cause test adds to a step (1D-P.3; docs/evidence/phase-1d-p/baseline-preregistration.md, "Cause
test"): a loop that keeps the guest's processors awake, and a small calculation that shows how fast they are.
In the lab, without privilege. Python 3 standard library only.

  cause-test.py loop --out FILE
      One process for each processor this program may use, bound to it, in the scheduler's idle class
      (SCHED_IDLE): it runs only when nothing else wants the processor. Until SIGTERM or SIGHUP. FILE is written
      once when all of them run ("running": true) and once more at the end, with the processor time of each.
      Both commands also end when the program that started them has ended.
  cause-test.py calculation --rounds N --out FILE
      Once a second, until SIGTERM or SIGHUP, the same calculation: N rounds and then LATER_SHARE times N,
      each part with its own processor time and elapsed time. The first part pays for the wake-up itself; the
      predictions use the processor time of the later part only.
  cause-test.py figures --loop FILE|none --calculation FILE --from NS --to NS
      From both files, for the time between two moments of the monotonic clock, one JSON object: medians and
      number of the calculations, the loop's share of each processor, and "faults", empty when all is there.

The amount of work is fixed for all runs of a cause test; the figures carry it.

Exit status: 0 done; 1 the loop could not start as described; 2 usage.
"""

import argparse
import json
import os
import signal
import statistics
import sys
import time

LATER_SHARE = 9
INTERVAL_S = 1
# Fewer than this share of the planned calculations is a fault.
MIN_SHARE = 0.9
PARTS = ("first_cpu_ns", "first_elapsed_ns", "later_cpu_ns", "later_elapsed_ns")


def write_json(path, value):
    with open(path + ".tmp", "w", encoding="utf-8") as file:
        json.dump(value, file)
        file.write("\n")
    os.replace(path + ".tmp", path)


def load(path):
    try:
        with open(path, encoding="utf-8") as file:
            value = json.load(file)
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def until_stopped():
    """A list that is no longer empty after a signal to stop."""
    stopped = []
    for name in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, lambda *_: stopped.append(True))
    return stopped


# --- the loop ------------------------------------------------------------------------------------

def spin(processor, parent, report):
    """One processor's loop. It ends with its parent, however that ends."""
    os.sched_setaffinity(0, {processor})
    os.sched_setscheduler(0, os.SCHED_IDLE, os.sched_param(0))
    stopped = until_stopped()
    good = os.sched_getscheduler(0) == os.SCHED_IDLE and os.sched_getaffinity(0) == {processor}
    os.write(report, b"1" if good else b"0")
    while not stopped and os.getppid() == parent:
        for _ in range(100000):
            pass
    os.write(report, f"{processor} {time.process_time_ns()}\n".encode())


def command_loop(arguments):
    stopped, starter = until_stopped(), os.getppid()
    parent, processors, children = os.getpid(), sorted(os.sched_getaffinity(0)), []
    begin = time.monotonic_ns()
    for processor in processors:
        source, target = os.pipe()
        child = os.fork()
        if child == 0:
            os.close(source)
            status = 1
            try:
                spin(processor, parent, target)
                status = 0
            finally:
                os._exit(status)
        os.close(target)
        children.append((child, source))
    running = all(os.read(source, 1) == b"1" for _, source in children)
    record = {"schema": "agentforge.lab.cause_loop", "schema_version": "1.0", "running": running,
              "policy": "SCHED_IDLE", "processors": processors, "begin_monotonic_ns": str(begin),
              "end_monotonic_ns": None, "used_ns": None}
    write_json(arguments.out, record)
    while running and not stopped and os.getppid() == starter:
        time.sleep(0.2)
    used = {}
    for child, source in children:
        try:
            os.kill(child, signal.SIGTERM)
        except ProcessLookupError:
            pass
        with os.fdopen(source, encoding="ascii") as text:
            for line in text:
                processor, nanoseconds = line.split()
                used[processor] = int(nanoseconds)
        os.waitpid(child, 0)
    write_json(arguments.out, {**record, "end_monotonic_ns": str(time.monotonic_ns()), "used_ns": used})
    return 0 if running else 1


# --- the calculation -----------------------------------------------------------------------------

def rounds(number, value):
    for _ in range(number):
        value = (value * 1103515245 + 12345) & 0x7FFFFFFF
    return value


def calculate(first):
    """One calculation: when it began, and the time of its two parts."""
    begin = time.monotonic_ns()
    moments = [(time.thread_time_ns(), time.perf_counter_ns())]
    value = 1
    for number in (first, LATER_SHARE * first):
        value = rounds(number, value)
        moments.append((time.thread_time_ns(), time.perf_counter_ns()))
    times = [later[clock] - earlier[clock] for earlier, later in zip(moments, moments[1:]) for clock in (0, 1)]
    return {"monotonic_ns": begin, **dict(zip(PARTS, times)), "value": value}


def command_calculation(arguments):
    stopped, starter = until_stopped(), os.getppid()
    found = []
    due = time.monotonic()
    while not stopped and os.getppid() == starter:
        found.append(calculate(arguments.rounds))
        due += INTERVAL_S
        while not stopped and (left := due - time.monotonic()) > 0:
            time.sleep(left)
    write_json(arguments.out, {"schema": "agentforge.lab.cause_calculation", "schema_version": "1.0",
                               "first_rounds": arguments.rounds, "later_rounds": LATER_SHARE * arguments.rounds,
                               "calculations": found})
    return 0


# --- the figures ---------------------------------------------------------------------------------

def calculation_figures(record, start, end, faults):
    result = {"first_rounds": None, "later_rounds": None, "calculations": None, "median_ns": None}
    if record is None:
        faults.append("calculation: no record")
        return result
    inside = [entry for entry in record["calculations"] if start <= entry["monotonic_ns"] <= end]
    if len(inside) < MIN_SHARE * int((end - start) / 1e9 / INTERVAL_S) or not inside:
        faults.append(f"calculation: {len(inside)} in {(end - start) / 1e9:.1f} s")
    if len({entry["value"] for entry in record["calculations"]}) > 1:
        faults.append("calculation: not always the same result")
    result.update(first_rounds=record["first_rounds"], later_rounds=record["later_rounds"], calculations=len(inside))
    if inside:
        result["median_ns"] = {name: statistics.median(entry[name] for entry in inside) for name in PARTS}
    return result


def loop_figures(record, start, end, faults):
    if record is None or record.get("running") is not True or record.get("used_ns") is None:
        faults.append("loop: it did not run as asked for")
        return None
    begin, finish = int(record["begin_monotonic_ns"]), int(record["end_monotonic_ns"])
    if not begin <= start < end <= finish:
        faults.append("loop: it did not run from before the load until after it")
    if sorted(map(int, record["used_ns"])) != record["processors"]:
        faults.append("loop: a processor's loop did not report")
    return {"processors": record["processors"], "policy": record["policy"],
            "share_of_processor": {name: used / (finish - begin) for name, used in record["used_ns"].items()}}


def command_figures(arguments):
    faults = []
    start, end = arguments.start, arguments.end
    if not start < end:
        print("cause-test: --from is not before --to", file=sys.stderr)
        return 2
    asked = arguments.loop != "none"
    result = {"loop": asked, "loop_figures": loop_figures(load(arguments.loop), start, end, faults) if asked else None,
              "calculation": calculation_figures(load(arguments.calculation), start, end, faults), "faults": faults}
    json.dump(result, sys.stdout)
    print()
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    for name, run in (("loop", command_loop), ("calculation", command_calculation)):
        command = commands.add_parser(name)
        command.add_argument("--out", required=True)
        command.set_defaults(run=run)
        if name == "calculation":
            command.add_argument("--rounds", type=int, required=True)
    figures = commands.add_parser("figures")
    figures.add_argument("--loop", required=True)
    figures.add_argument("--calculation", required=True)
    figures.add_argument("--from", dest="start", type=int, required=True)
    figures.add_argument("--to", dest="end", type=int, required=True)
    figures.set_defaults(run=command_figures)
    arguments = parser.parse_args()
    if arguments.command == "calculation" and arguments.rounds < 1:
        parser.error("--rounds must be at least 1")
    return arguments.run(arguments)


if __name__ == "__main__":
    sys.exit(main())
