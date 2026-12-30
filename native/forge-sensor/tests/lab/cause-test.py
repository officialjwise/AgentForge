#!/usr/bin/env python3
"""What the cause test adds to a step (1D-P.3; docs/evidence/phase-1d-p/baseline-preregistration.md, "Cause
test"): a loop that keeps the guest's processors awake, and a small calculation that shows how fast they are.
In the lab, without privilege. Python 3 standard library only.

  cause-test.py loop --out FILE [--ordinary]
      One process for each processor this program may use, bound to it, in the scheduler's idle class
      (SCHED_IDLE): it runs only when nothing else wants the processor. Until SIGTERM or SIGHUP. FILE is written
      once when all of them run ("running": true) and once more at the end, with the processor time of each.
      Both commands also end when the program that started them has ended. The idle class gives way only inside
      one group of the scheduler. So the loop has a session of its own and gives that session's automatic group
      the lowest weight (19 in /proc/self/autogroup). With --ordinary the same loop in the normal class and
      with the normal weight, for the counter-test of check only.
  cause-test.py groups --out FILE loop=PID loader=PID generator=PID [receiver=PID]
      In which groups of the scheduler these programs are: cgroup, automatic group, and where on the way to the
      cgroup the processor controller is switched on. "problems": why the loop may not give way to one of them.
  cause-test.py check --out FILE
      Before a cause test, about 30 s: whether the loop takes nothing from a program at the loader's place and
      from one at the load generator's place. The second counts as well: a load that comes in bunches spares the
      sensor wake-ups. A stand-in is measured alone and always busy; then one at each place at the same time,
      waking 1,000 times a second. Three times with the loop, three times without. The figure is the time it
      waits for a processor, as a share of the time.
        takes nothing   with the loop at most 0.02 more than the largest value without it, everywhere
        quiet           each value without the loop is at most 0.02; else the machine was disturbed. Only then
                        the whole measurement is made once more; both are kept, and the second one counts
        can see         with an ordinary loop instead the busy stand-in waits at least 0.10 more than the largest
                        value without; else this measurement cannot see competition
      Status 1: one of them does not hold, or something is not known.
  cause-test.py figures --loop FILE|none [--groups FILE] --calculation FILE --from NS --to NS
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
    try:
        with open(path, encoding="utf-8") as file:
            return file.read()
    except OSError:
        return None


def group_facts(pid):
    """Where a program stands; what cannot be read is None."""
    cgroup = next((line[3:] for line in (read_text(f"/proc/{pid}/cgroup") or "").splitlines()
                   if line.startswith("0::")), None)
    switched_on = None
    if cgroup is not None:
        parts = [part for part in cgroup.split("/") if part]
        above = ["/" + "/".join(parts[:number]) for number in range(len(parts))]
        controls = {path: read_text(f"{ROOT}{path}/cgroup.subtree_control") for path in above}
        if None not in controls.values():
            switched_on = [path for path, text in controls.items() if "cpu" in text.split()]
    autogroup = read_text(f"/proc/{pid}/autogroup")
    return {"cgroup": cgroup, "cpu_switched_on_in": switched_on,
            "autogroup": None if autogroup is None else autogroup.strip()}


def processor_group(facts):
    """The nearest cgroup on the path, itself included, whose parent has the controller switched on. "" when there
    is none: only then the automatic groups count."""
    if not facts["cpu_switched_on_in"]:
        return ""
    last = facts["cpu_switched_on_in"][-1].strip("/")
    parts = [part for part in facts["cgroup"].split("/") if part]
    return "/" + "/".join(parts[:len(last.split("/")) + 1 if last else 1])


def problems(programs, enabled):
    """{program: why the loop may not give way to it}; empty: it gives way to all of them."""
    found, loop = {}, programs["loop"]
    for name, other in programs.items():
        if name == "loop":
            continue
        if None in (loop["cgroup"], loop["cpu_switched_on_in"], other["cgroup"], other["cpu_switched_on_in"]):
            found[name] = "the cgroups are not known"
        elif processor_group(loop) != processor_group(other):
            found[name] = "another processor group than the loop's"
        elif processor_group(loop) != "" or enabled == "0":
            continue
        elif enabled != "1" or None in (loop["autogroup"], other["autogroup"]):
            found[name] = "the automatic groups are not known"
        elif not loop["autogroup"].endswith(" nice 19") and loop["autogroup"] != other["autogroup"]:
            found[name] = "the loop's automatic group has not the lowest weight"
    return found


def stands(programs):
    text = read_text("/proc/sys/kernel/sched_autogroup_enabled")
    enabled = None if text is None else text.strip()
    return {"programs": programs, "sched_autogroup_enabled": enabled,
            "problems": [f"{name}: {why}" for name, why in problems(programs, enabled).items()]}


def command_groups(arguments):
    pids = dict(entry.partition("=")[::2] for entry in arguments.programs)
    if set(pids) - {"receiver"} != {"loop", *PLACES} or not all(pid.isdigit() for pid in pids.values()):
        print("cause-test: groups needs loop=PID loader=PID generator=PID", file=sys.stderr)
        return 2
    write_json(arguments.out, {"schema": "agentforge.lab.cause_groups", "schema_version": "1.0",
                               **stands({name: group_facts(pid) for name, pid in pids.items()})})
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
    """{place: answer}, all at the same time. Each is started as run-file-net.sh starts the program it stands
    for: the loader comes through sudo in a session of its own, the load generator in a scope of its own."""
    started = {}
    for place in places:
        command = [sys.executable, "-I", os.path.abspath(__file__), "rival", "--kind", kind]
        if place == "generator":
            command = ["systemd-run", "--user", "--scope", "--quiet", "--collect", "--", *command]
        try:
            started[place] = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                              stderr=subprocess.PIPE, text=True, start_new_session=True)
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
        loop = subprocess.Popen([sys.executable, "-I", os.path.abspath(__file__), "loop", "--out", out,
                                 *(["--ordinary"] if way == "ordinary" else [])], stdin=subprocess.DEVNULL)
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
    nothing = {"cgroup": None, "cpu_switched_on_in": None, "autogroup": None}
    where = stands({name: programs.get(name) or nothing for name in ("loop", *PLACES)})
    quiet, found = True, []
    for place, kinds in measured.items():
        for kind, shares in kinds.items():
            own, against = judge(shares)
            quiet = quiet and own
            found += [f"{place}, {kind}: {why}" for why in against]
    return quiet, {"waited_share": measured, "groups": where, "problems": found + where["problems"]}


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

def lowest_group():
    """A session of its own, whose automatic group has the lowest weight; what the kernel then says of it."""
    if os.getsid(0) != os.getpid():
        os.setsid()
    text = None
    for _ in range(2):  # the kernel limits how often this may be written; what was read back counts
        try:
            with open("/proc/self/autogroup", "w", encoding="ascii") as file:
                file.write("19")
        except OSError:
            pass
        text = read_text("/proc/self/autogroup")
        if text is None or text.strip().endswith(" nice 19"):
            break
        time.sleep(0.2)
    return None if text is None else text.strip()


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
    if arguments.ordinary:
        if os.getsid(0) != os.getpid():
            os.setsid()
        autogroup = None
    else:
        autogroup = lowest_group()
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
              "policy": "SCHED_OTHER" if arguments.ordinary else "SCHED_IDLE", "autogroup": autogroup,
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


def loop_figures(record, where, start, end, faults):
    if where is None or "problems" not in where:
        faults.append("loop: whether it gives way is not known")
    else:
        faults += [f"loop: it may not give way: {problem}" for problem in where["problems"]]
    if record is None or record.get("running") is not True or record.get("used_ns") is None:
        faults.append("loop: it did not run as asked for")
        return None
    begin, finish = int(record["begin_monotonic_ns"]), int(record["end_monotonic_ns"])
    if not begin <= start < end <= finish:
        faults.append("loop: it did not run from before the load until after it")
    if sorted(map(int, record["used_ns"])) != record["processors"]:
        faults.append("loop: a processor's loop did not report")
    return {"processors": record["processors"], "policy": record["policy"], "groups": where,
            "share_of_processor": {name: used / (finish - begin) for name, used in record["used_ns"].items()}}


def command_figures(arguments):
    faults = []
    start, end = arguments.start, arguments.end
    if not start < end:
        print("cause-test: --from is not before --to", file=sys.stderr)
        return 2
    asked = arguments.loop != "none"
    loop = loop_figures(load(arguments.loop), load(arguments.groups or ""), start, end, faults) if asked else None
    result = {"loop": asked, "loop_figures": loop, "calculation": calculation_figures(load(arguments.calculation), start, end, faults), "faults": faults}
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
    figures.add_argument("--groups")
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
