#!/usr/bin/env python3
"""What the cause test adds to a step (1D-P.3; docs/evidence/phase-1d-p/baseline-preregistration.md, "Cause
test"): a loop that keeps the guest's processors awake, and a small calculation that shows how fast they are.
In the lab, without privilege. Python 3 standard library only.

  cause-test.py loop --out FILE [--ordinary]
      One process for each processor this program may use, bound to it, in the scheduler's idle class
      (SCHED_IDLE): it runs only when nothing else wants the processor. Until SIGTERM or SIGHUP. FILE is written
      once when all of them run ("running": true) and once more at the end, with the processor time of each.
      Both commands also end when the program that started them has ended. The idle class gives way only inside
      one group of the scheduler; that the whole group gives way to its neighbours takes a scope with
      CPUWeight=idle, which the caller makes. With --ordinary the same loop in the normal class, for the
      counter-test of check only.
  cause-test.py groups --out FILE loader=PID generator=PID [receiver=PID] [loop=PID]
      In which groups of the scheduler these programs are: cgroup, controllers switched on above it, cpu.idle and
      cpu.weight. "problems" is empty when loader, generator and loop have one each below the same parent, only the
      loop's is marked idle, and the receiver is in the loader's.
  cause-test.py check --out FILE
      Before a cause test, about 30 s, started in a scope like the step's: whether the loop takes nothing from a
      program at the loader's place and from one at the load generator's place. The second counts as well: a load
      that comes in bunches spares the sensor wake-ups. A stand-in is measured alone and always busy; then one at each place at the same time,
      waking 1,000 times a second. Three times with the loop, three times without. The figure is the time it
      waits for a processor, as a share of the time. The groups must be as for the command groups.
        takes nothing   with the loop at most 0.02 more than the largest value without it, everywhere
        quiet           each value without the loop is at most 0.02; else the machine was disturbed. Only then
                        the whole measurement is made once more; both are kept, and the second one counts
        can see         with an ordinary loop instead the busy stand-in waits at least 0.10 more than the largest
                        value without; else this measurement cannot see competition
      Status 1: one of them does not hold, or something is not known.
  cause-test.py figures --loop FILE|none --groups FILE --calculation FILE --from NS --to NS
      From both files, for the time between two moments of the monotonic clock, one JSON object: medians and
      number of the calculations, the loop's share of each processor, and "faults", empty when all is there.

The amount of work is fixed for all runs of a cause test; the figures carry it.

Exit status: 0 done; 1 the loop could not start as described, or it does not give way; 2 usage.
"""

import argparse
import json
import os
import signal
import statistics
import subprocess
import sys
import tempfile
import time

LATER_SHARE = 9
INTERVAL_S = 1
# Fewer than this share of the planned calculations is a fault.
MIN_SHARE = 0.9
# check: shares of the time.
ALLOWED, QUIET, SEEN = 0.02, 0.02, 0.10
REPEATS, RIVAL_S, WAKE_S, WAKE_WORK_S = 3, 1.0, 0.001, 0.00002
KINDS, PLACES = ("busy", "waking"), ("loader", "generator")
ROOT = "/sys/fs/cgroup"
# cpu.idle and cpu.weight of the loop's group and of the others.
IDLE, USUAL = ("1", "0"), ("0", "100")
PARTS = ("first_cpu_ns", "first_elapsed_ns", "later_cpu_ns", "later_elapsed_ns")


def moment_ns():
    """The clock of the load generator's record; Python's own monotonic clock is another one on macOS."""
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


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


# --- the groups of the scheduler -----------------------------------------------------------------

def read_text(path):
    """One file of the kernel, without the end of its line."""
    try:
        with open(path, encoding="utf-8") as file:
            return file.read().strip()
    except OSError:
        return None


def group_facts(pid):
    """Where a program stands: its cgroup, the controllers switched on in each level above it, and each level that is
    therefore a group of the scheduler, with cpu.idle and cpu.weight. All as the kernel says it; None: not readable."""
    cgroup = next((line[3:] for line in (read_text(f"/proc/{pid}/cgroup") or "").splitlines()
                   if line.startswith("0::")), None)
    if cgroup is None:
        return {"cgroup": None, "controllers_above": None, "groups": None}
    parts = [part for part in cgroup.split("/") if part]
    levels = ["/" + "/".join(parts[:number]) for number in range(len(parts) + 1)]
    above = {path: read_text(f"{ROOT}{path}/cgroup.subtree_control") for path in levels[:-1]}
    groups = None
    if None not in above.values():
        groups = [{"path": path, "idle": read_text(f"{ROOT}{path}/cpu.idle"),
                   "weight": read_text(f"{ROOT}{path}/cpu.weight")}
                  for parent, path in zip(levels, levels[1:]) if "cpu" in above[parent].split()]
    return {"cgroup": cgroup, "controllers_above": above, "groups": groups}


def problems(programs):
    """Why these programs do not stand as they must; empty: loader, generator and loop each have a group of their own
    below the same parent, only the loop's is marked idle, and the receiver is in the loader's."""
    found, places = [], {}
    for name, facts in programs.items():
        own = facts["groups"][-1] if facts["groups"] else {"path": None}
        if facts["groups"] is None:
            found.append(f"{name}: its groups are not known")
        elif own["path"] != facts["cgroup"]:
            found.append(f"{name}: no group of its own")
        else:
            places[name] = own["path"]
            if (own["idle"], own["weight"]) != (IDLE if name == "loop" else USUAL):
                found.append(f"{name}: cpu.idle is {own['idle']}, cpu.weight is {own['weight']}")
    if len(places) < len(programs):
        return found
    if places.pop("receiver", places["loader"]) != places["loader"]:
        found.append("receiver: not in the loader's group")
    if len(set(places.values())) < len(places) or len({os.path.dirname(path) for path in places.values()}) > 1:
        found.append("the groups are not side by side")
    return found


def scope(weight):
    """The words before a command that give it a scope of its own beside the others."""
    return ["systemd-run", "--user", "--scope", "--quiet", "--collect", f"--property=CPUWeight={weight}", "--"]


def command_groups(arguments):
    pids = dict(entry.partition("=")[::2] for entry in arguments.programs)
    if set(pids) - {"loop", "receiver"} != set(PLACES) or not all(pid.isdigit() for pid in pids.values()):
        print("cause-test: groups needs loader=PID generator=PID", file=sys.stderr)
        return 2
    programs = {name: group_facts(pid) for name, pid in pids.items()}
    write_json(arguments.out, {"schema": "agentforge.lab.cause_groups", "schema_version": "1.0",
                               "programs": programs, "problems": problems(programs)})
    return 0


# --- whether the loop takes something ------------------------------------------------------------

def waited_ns():
    return int(read_text("/proc/self/schedstat").split()[1])


def command_rival(arguments):
    """One program for each processor, always busy or waking often; the longest waiting, as a share of the time."""
    children = []
    for processor in sorted(os.sched_getaffinity(0)):
        source, target = os.pipe()
        child = os.fork()
        if child == 0:
            status = 1
            try:
                os.sched_setaffinity(0, {processor})
                begin, waited = time.monotonic(), waited_ns()
                while (moment := time.monotonic()) < begin + RIVAL_S:
                    if arguments.kind == "waking":
                        while time.monotonic() < moment + WAKE_WORK_S:
                            pass
                        time.sleep(WAKE_S)
                share = (waited_ns() - waited) / 1e9 / (time.monotonic() - begin)
                os.write(target, json.dumps(share).encode())
                status = 0
            finally:
                os._exit(status)
        os.close(target)
        children.append((child, source))
    shares = []
    for child, source in children:
        with os.fdopen(source, encoding="ascii") as text:
            shares.append(json.loads(text.read() or "null"))
        os.waitpid(child, 0)
    print(json.dumps({"pid": os.getpid(), "groups": group_facts(os.getpid()),
                      "waited_share": None if None in shares else max(shares)}))
    return 0


def rivals(places, kind):
    """{place: answer}, all at the same time. As in a step, the loader's place is the scope this program was
    started in, and the load generator has one of its own."""
    started = {}
    for place in places:
        command = [sys.executable, "-I", os.path.abspath(__file__), "rival", "--kind", kind]
        if place == "generator":
            command = [*scope(100), *command]
        try:
            started[place] = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                              stderr=subprocess.PIPE, text=True)
        except OSError:
            started[place] = None
    found = {}
    for place, process in started.items():
        out, err = ("", "it could not be started") if process is None else process.communicate(timeout=60)
        try:
            found[place] = json.loads(out)
        except ValueError:
            found[place] = {"groups": None, "waited_share": None}
            print(f"cause-test: {place}: {err.strip()[-500:]}", file=sys.stderr)
    return found


def judge(shares):
    """What the shares of one place and kind say: {"way": [shares]}; ways "without", "with" and, for the busy
    kind, "ordinary". (whether the machine was quiet, why the loop may take something)"""
    ways = {"without": REPEATS, "with": REPEATS, **({"ordinary": 1} if "ordinary" in shares else {})}
    if any(len(shares[way]) != number or None in shares[way] for way, number in ways.items()):
        return True, ["not measured"]
    largest, found = max(shares["without"]), []
    if largest > QUIET:
        found.append(f"disturbed: it waits {largest:.1%} of the time without the loop")
    if max(shares["with"]) > largest + ALLOWED:
        found.append(f"it waits {max(shares['with']):.1%} of the time with the loop, {largest:.1%} without it")
    if "ordinary" in shares and shares["ordinary"][0] < largest + SEEN:
        found.append(f"the measurement cannot see competition: {shares['ordinary'][0]:.1%} beside an ordinary loop, "
                     f"{largest:.1%} without")
    return largest <= QUIET, found


def one_round(way, out, measured, programs):
    """One way at every place. The ordinary loop is for the busy kind only."""
    loop = None
    if way != "without":
        command = [sys.executable, "-I", os.path.abspath(__file__), "loop", "--out", out]
        loop = subprocess.Popen([*scope(100), *command, "--ordinary"] if way == "ordinary" else
                                [*scope("idle"), *command], stdin=subprocess.DEVNULL)
        give_up = time.monotonic() + 5
        while not os.path.exists(out) and loop.poll() is None and time.monotonic() < give_up:
            time.sleep(0.05)
    try:
        running = loop is None or (load(out) or {}).get("running") is True
        if way == "with":
            programs["loop"] = group_facts(loop.pid)
        together = [((place,), "busy") for place in PLACES] + ([(PLACES, "waking")] if way != "ordinary" else [])
        for places, kind in together:
            for place, answer in rivals(places, kind).items():
                programs[place] = answer["groups"] or programs.get(place)
                measured[place][kind][way].append(answer["waited_share"] if running else None)
    finally:
        if loop is not None:
            loop.terminate()
            loop.wait()


def measurement():
    """(whether the machine was quiet, everything measured with what speaks against the loop)"""
    measured = {place: {"busy": {"without": [], "with": [], "ordinary": []}, "waking": {"without": [], "with": []}}
                for place in PLACES}
    programs = {}
    with tempfile.TemporaryDirectory(prefix="cause-check.") as directory:
        for number, way in enumerate(("without", "with") * REPEATS + ("ordinary",)):
            one_round(way, os.path.join(directory, f"loop-{number}.json"), measured, programs)
    nothing = {"cgroup": None, "controllers_above": None, "groups": None}
    programs = {name: programs.get(name) or nothing for name in ("loop", *PLACES)}
    against = problems(programs)
    quiet, found = True, []
    for place, kinds in measured.items():
        for kind, shares in kinds.items():
            own, reasons = judge(shares)
            quiet = quiet and own
            found += [f"{place}, {kind}: {why}" for why in reasons]
    return quiet, {"waited_share": measured, "groups": programs, "problems": found + against}


def command_check(arguments):
    quiet, first = measurement()
    made = [first] if quiet else [first, measurement()[1]]
    found = made[-1]["problems"]
    write_json(arguments.out, {"schema": "agentforge.lab.cause_check", "schema_version": "1.0",
                               "takes_nothing": not found, "problems": found, "measurements": made,
                               "limits": {"allowed": ALLOWED, "quiet": QUIET, "seen": SEEN}})
    for line in found:
        print(f"cause-test: {line}", file=sys.stderr)
    return 1 if found else 0


# --- the loop ------------------------------------------------------------------------------------

def spin(processor, parent, report, policy):
    """One processor's loop. It ends with its parent, however that ends."""
    os.sched_setaffinity(0, {processor})
    os.sched_setscheduler(0, policy, os.sched_param(0))
    stopped = until_stopped()
    good = os.sched_getscheduler(0) == policy and os.sched_getaffinity(0) == {processor}
    os.write(report, b"1" if good else b"0")
    while not stopped and os.getppid() == parent:
        for _ in range(100000):
            pass
    os.write(report, f"{processor} {time.process_time_ns()}\n".encode())


def command_loop(arguments):
    stopped, starter = until_stopped(), os.getppid()
    policy = os.SCHED_OTHER if arguments.ordinary else os.SCHED_IDLE
    parent, processors, children = os.getpid(), sorted(os.sched_getaffinity(0)), []
    begin = moment_ns()
    for processor in processors:
        source, target = os.pipe()
        child = os.fork()
        if child == 0:
            os.close(source)
            status = 1
            try:
                spin(processor, parent, target, policy)
                status = 0
            finally:
                os._exit(status)
        os.close(target)
        children.append((child, source))
    running = all(os.read(source, 1) == b"1" for _, source in children)
    record = {"schema": "agentforge.lab.cause_loop", "schema_version": "1.0", "running": running,
              "policy": "SCHED_OTHER" if arguments.ordinary else "SCHED_IDLE",
              "processors": processors, "begin_monotonic_ns": str(begin), "end_monotonic_ns": None, "used_ns": None}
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
    write_json(arguments.out, {**record, "end_monotonic_ns": str(moment_ns()), "used_ns": used})
    return 0 if running else 1


# --- the calculation -----------------------------------------------------------------------------

def rounds(number, value):
    for _ in range(number):
        value = (value * 1103515245 + 12345) & 0x7FFFFFFF
    return value


def calculate(first):
    """One calculation: when it began, and the time of its two parts."""
    begin = moment_ns()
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
    groups = load(arguments.groups)
    if groups is None or "problems" not in groups or ("loop" in groups.get("programs", ())) != asked:
        faults.append("groups: not known")
    else:
        faults += [f"groups: {problem}" for problem in groups["problems"]]
    loop = loop_figures(load(arguments.loop), start, end, faults) if asked else None
    result = {"loop": asked, "loop_figures": loop, "groups": groups, "faults": faults,
              "calculation": calculation_figures(load(arguments.calculation), start, end, faults)}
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
        if name == "loop":
            command.add_argument("--ordinary", action="store_true")
        else:
            command.add_argument("--rounds", type=int, required=True)
    place = commands.add_parser("groups")
    place.add_argument("--out", required=True)
    place.add_argument("programs", nargs="+")
    place.set_defaults(run=command_groups)
    check = commands.add_parser("check")
    check.add_argument("--out", required=True)
    check.set_defaults(run=command_check)
    other = commands.add_parser("rival")
    other.add_argument("--kind", choices=KINDS, required=True)
    other.set_defaults(run=command_rival)
    figures = commands.add_parser("figures")
    figures.add_argument("--loop", required=True)
    figures.add_argument("--groups", required=True)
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
