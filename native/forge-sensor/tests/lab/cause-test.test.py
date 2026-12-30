#!/usr/bin/env python3
"""Tests of cause-test.py (1D-P baseline): one class per scenario of cause-test.test.sh. The loop needs Linux's
idle class; elsewhere its tests are skipped, and say so."""

import contextlib
import importlib.util
import io
import json
import os
import pathlib
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
TOOL = str(HERE / "cause-test.py")
spec = importlib.util.spec_from_file_location("cause_test", TOOL)
cause = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cause)
LINUX = unittest.skipUnless(hasattr(os, "SCHED_IDLE"), "Linux only: SCHED_IDLE")
S = 10**9


def wait_for(condition, seconds=10):
    end = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > end:
            raise AssertionError("it did not happen in time")
        time.sleep(0.05)


def end_group(group):
    """A program that outlives its starter must not outlive its test."""
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(group, signal.SIGKILL)


class Files(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.out = os.path.join(directory.name, "out.json")

    def start(self, *command):
        process = subprocess.Popen([sys.executable, "-I", TOOL, *command, "--out", self.out])
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process


class Calculation(Files):
    def test_once_a_second(self):
        process = self.start("calculation", "--rounds", "1500")
        time.sleep(2.5)
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(5), 0)
        record = cause.load(self.out)
        self.assertEqual((record["first_rounds"], record["later_rounds"]), (1500, 13500))
        found = record["calculations"]
        self.assertIn(len(found), (2, 3))
        for earlier, later in zip(found, found[1:]):
            self.assertAlmostEqual((later["monotonic_ns"] - earlier["monotonic_ns"]) / S, 1, delta=0.3)
        self.assertEqual(len({entry["value"] for entry in found}), 1)
        for entry in found:
            self.assertGreater(entry["later_cpu_ns"], entry["first_cpu_ns"])
            self.assertGreaterEqual(entry["later_elapsed_ns"], 0.9 * entry["later_cpu_ns"])

    def test_it_ends_with_its_starter(self):
        program = f"import subprocess, sys; subprocess.Popen([sys.executable, '-I', {TOOL!r}, 'calculation', '--rounds', '9', '--out', " \
                  f"{self.out!r}]); import time; time.sleep(1)"
        starter = subprocess.Popen([sys.executable, "-I", "-c", program], start_new_session=True)
        self.addCleanup(end_group, starter.pid)
        self.assertEqual(starter.wait(20), 0)
        wait_for(lambda: os.path.exists(self.out))

    def test_the_number_of_rounds(self):
        process = self.start("calculation", "--rounds", "300")
        time.sleep(0.5)
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(5), 0)
        record = cause.load(self.out)
        self.assertEqual((record["first_rounds"], record["later_rounds"]), (300, 2700))
        self.assertEqual(record["calculations"][0]["value"], cause.rounds(3000, 1))
        for refused in (["calculation"], ["calculation", "--rounds", "0"]):
            self.assertEqual(self.start(*refused).wait(5), 2)

    def test_the_work_is_done(self):
        value = 1
        for _ in range(3):
            value = (value * 1103515245 + 12345) % 2**31
        self.assertEqual(cause.rounds(3, 1), value)


@LINUX
class Loop(Files):
    def test_every_processor_until_the_signal(self):
        process = self.start("loop")
        wait_for(lambda: os.path.exists(self.out))
        record = cause.load(self.out)
        self.assertEqual((record["running"], record["used_ns"]), (True, None))
        self.assertEqual(record["processors"], sorted(os.sched_getaffinity(0)))
        children = pathlib.Path(f"/proc/{process.pid}/task/{process.pid}/children").read_text().split()
        self.assertEqual(sorted(tuple(os.sched_getaffinity(int(child))) for child in children),
                         [(processor,) for processor in record["processors"]])
        self.assertEqual({os.sched_getscheduler(int(child)) for child in children}, {os.SCHED_IDLE})
        self.assertEqual(record["policy"], "SCHED_IDLE")
        time.sleep(1)
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(10), 0)
        record = cause.load(self.out)
        self.assertEqual(sorted(map(int, record["used_ns"])), record["processors"])
        self.assertGreater(sum(record["used_ns"].values()), 0)
        self.assertFalse([child for child in children if os.path.exists(f"/proc/{child}")])

    def test_a_killed_program_leaves_no_loop(self):
        process = self.start("loop")
        wait_for(lambda: os.path.exists(self.out))
        children = pathlib.Path(f"/proc/{process.pid}/task/{process.pid}/children").read_text().split()
        process.kill()
        process.wait()

        def gone(child):
            try:
                return pathlib.Path(f"/proc/{child}/stat").read_text().rpartition(")")[2].split()[0] == "Z"
            except FileNotFoundError:
                return True
        wait_for(lambda: all(gone(child) for child in children))

    def test_the_ordinary_loop(self):
        process = self.start("loop", "--ordinary")
        wait_for(lambda: os.path.exists(self.out))
        record = cause.load(self.out)
        children = pathlib.Path(f"/proc/{process.pid}/task/{process.pid}/children").read_text().split()
        self.assertEqual({os.sched_getscheduler(int(child)) for child in children}, {os.SCHED_OTHER})
        self.assertEqual((record["running"], record["policy"]), (True, "SCHED_OTHER"))

    def test_a_rival_beside_an_ordinary_loop(self):
        # The scopes need a service manager for this user, which not every test machine has.
        with mock.patch.object(cause, "PLACES", ("loader",)), mock.patch.object(cause, "scope", lambda _: []):
            measured = {"loader": {kind: {way: [] for way in ("with", "without", "ordinary")} for kind in cause.KINDS}}
            programs = {}
            cause.one_round("with", self.out, measured, programs)
            os.unlink(self.out)
            cause.one_round("ordinary", self.out + ".ordinary", measured, programs)
        busy = measured["loader"]["busy"]
        # No limit here: this machine is not the lab and has other work. Only that there is a share, and that an
        # ordinary loop is seen.
        self.assertEqual([len(busy[way]) for way in ("with", "without", "ordinary")], [1, 0, 1])
        self.assertEqual([len(measured["loader"]["waking"][way]) for way in ("with", "ordinary")], [1, 0])
        self.assertTrue(0 <= busy["with"][0] <= 1, busy)
        self.assertGreater(busy["ordinary"][0], 0.1)
        self.assertEqual(set(programs), {"loop", "loader"})
        self.assertNotIn(None, (programs["loop"]["cgroup"], programs["loader"]["cgroup"]))


SLICE = "/user.slice/user@1000.service/app.slice"
NOTHING = {"cgroup": None, "controllers_above": None, "groups": None}


def facts(name, idle="0", weight="100", slice_=SLICE):
    """A program in a scope of its own; what lies above does not decide."""
    return {"cgroup": f"{slice_}/{name}.scope", "controllers_above": {}, "groups": [
        {"path": "/user.slice", "idle": "0", "weight": "100"},
        {"path": f"{slice_}/{name}.scope", "idle": idle, "weight": weight}]}


def good():
    return {"loader": facts("step"), "generator": facts("load"), "loop": facts("loop", "1", "0")}


class Groups(Files):
    def test_what_is_read(self):
        files = {"/proc/5/cgroup": "0::/a/b/c", "/sys/fs/cgroup/cgroup.subtree_control": "cpuset cpu io",
                 "/sys/fs/cgroup/a/cgroup.subtree_control": "cpuset memory",
                 "/sys/fs/cgroup/a/b/cgroup.subtree_control": "memory cpu", "/sys/fs/cgroup/a/cpu.idle": "0",
                 "/sys/fs/cgroup/a/cpu.weight": "100", "/sys/fs/cgroup/a/b/cpu.idle": "7",
                 "/sys/fs/cgroup/a/b/c/cpu.idle": "1", "/sys/fs/cgroup/a/b/c/cpu.weight": "0"}
        with mock.patch.object(cause, "read_text", lambda path: files.get(os.path.normpath(path))):
            self.assertEqual(cause.group_facts(5), {
                "cgroup": "/a/b/c",
                "controllers_above": {"/": "cpuset cpu io", "/a": "cpuset memory", "/a/b": "memory cpu"},
                "groups": [{"path": "/a", "idle": "0", "weight": "100"},
                           {"path": "/a/b/c", "idle": "1", "weight": "0"}]})
            del files["/sys/fs/cgroup/a/b/c/cpu.idle"]
            self.assertEqual(cause.group_facts(5)["groups"][1], {"path": "/a/b/c", "idle": None, "weight": "0"})
            del files["/sys/fs/cgroup/a/cgroup.subtree_control"]
            self.assertIsNone(cause.group_facts(5)["groups"])
            files["/proc/5/cgroup"] = "0::/"
            self.assertEqual(cause.group_facts(5)["groups"], [])
            self.assertEqual(cause.group_facts(6), NOTHING)
        with open(self.out, "w", encoding="ascii") as file:
            file.write("cpu memory\n")
        self.assertEqual((cause.read_text(self.out), cause.read_text(self.out + ".none")), ("cpu memory", None))

    def test_where_they_must_stand(self):
        self.assertEqual(cause.problems(good()), [])
        self.assertEqual(cause.problems({**good(), "receiver": facts("step")}), [])
        without = good()
        del without["loop"]
        self.assertEqual(cause.problems(without), [])
        elsewhere, apart = "/user.slice/user-1000.slice", "the groups are not side by side"
        for name, change, why in (
                ("the loop is not marked", {"loop": facts("loop")}, "loop: cpu.idle is 0, cpu.weight is 100"),
                ("the mark is not known", {"loop": facts("loop", None, "0")}, "loop: cpu.idle is None, cpu.weight is 0"),
                ("the loader is marked", {"loader": facts("step", "1", "0")}, "loader: cpu.idle is 1, cpu.weight is 0"),
                ("another weight", {"generator": facts("load", "0", "90")},
                 "generator: cpu.idle is 0, cpu.weight is 90"),
                ("the pilot's place", {"loader": facts("session-4", slice_=elsewhere)}, apart),
                ("the generator elsewhere", {"generator": facts("load", slice_=elsewhere)}, apart),
                ("the loop elsewhere", {"loop": facts("loop", "1", "0", elsewhere)}, apart),
                ("one inside the other", {"loop": facts("loop", "1", "0", SLICE + "/step.scope")}, apart),
                ("one group for two", {"generator": facts("step")}, apart),
                ("the receiver elsewhere", {"receiver": facts("load")}, "receiver: not in the loader's group"),
                ("not known", {"generator": NOTHING}, "generator: its groups are not known"),
                ("no controller", {"loader": {**facts("step"), "groups": []}}, "loader: no group of its own"),
                ("only a level above it", {"loader": {**facts("step"), "groups": facts("step")["groups"][:1]}},
                 "loader: no group of its own")):
            with self.subTest(name):
                self.assertEqual(cause.problems({**good(), **change}), [why])

    def test_the_command(self):
        def groups(*programs):
            return subprocess.run([sys.executable, "-I", TOOL, "groups", "--out", self.out, *programs],
                                  stderr=subprocess.DEVNULL, check=False).returncode
        for refused in (["loop=1", "loader=1"], ["loader=1", "generator="], ["loop=1", "generator=1"],
                        ["loader=1", "generator=1", "other=1"]):
            self.assertEqual((groups(*refused), os.path.exists(self.out)), (2, False), refused)
        own = str(os.getpid())
        for more in ([], ["loop", "receiver"]):
            names = ["loader", "generator", *more]
            self.assertEqual(groups(*(f"{name}={own}" for name in names)), 0)
            record = cause.load(self.out)
            self.assertEqual(set(record["programs"]), set(names))
            self.assertTrue(record["problems"])  # never side by side: it is one program
            if not os.path.exists("/proc/self/cgroup"):
                self.assertEqual(record["problems"], [f"{name}: its groups are not known" for name in names])

    def test_the_scopes(self):
        self.assertEqual(cause.scope("idle"), ["systemd-run", "--user", "--scope", "--quiet", "--collect",
                                               "--property=CPUWeight=idle", "--"])
        started = []

        def popen(command, **_):
            started.append(command)
            return mock.Mock(pid=1, poll=lambda: 1, communicate=lambda timeout: ("{}", ""))
        measured = {place: {"busy": {"ordinary": [], "with": []}, "waking": {"with": []}} for place in cause.PLACES}
        with mock.patch.object(cause.subprocess, "Popen", popen), mock.patch.object(cause, "rivals", lambda *_: {}):
            cause.one_round("with", self.out, measured, {})
            cause.one_round("ordinary", self.out, measured, {})
        with mock.patch.object(cause.subprocess, "Popen", popen):
            cause.rivals(cause.PLACES, "busy")
        weights = [[word for word in command if "CPUWeight" in word] for command in started]
        usual = "--property=CPUWeight=100"
        self.assertEqual(weights, [["--property=CPUWeight=idle"], [usual], [], [usual]])
        self.assertEqual(["--ordinary" in command for command in started], [False, True, False, False])


class Check(Files):
    """The rule on made-up shares; the lab measures them."""

    GOOD = {"without": 0.001, "with": 0.004, "ordinary": 0.5}

    def check(self, *changes, where=None):
        """command_check on one table of shares for each measurement: {(place, kind, way): [three shares]}."""
        made = []

        def one_round(way, _, measured, programs):
            if way == "without" and not measured["loader"]["busy"]["without"]:
                made.append(changes[len(made)])
            programs.update({**good(), **(where or {})})
            for place, kinds in measured.items():
                for kind, ways in kinds.items():
                    if way in ways:
                        shares = made[-1].get((place, kind, way), [self.GOOD[way]] * 3)
                        ways[way].append(shares[len(ways[way])])
        with mock.patch.object(cause, "one_round", one_round), contextlib.redirect_stderr(io.StringIO()):
            code = cause.command_check(mock.Mock(out=self.out))
        self.assertEqual(len(made), len(changes))
        record = cause.load(self.out)
        self.assertEqual((record["takes_nothing"], len(record["measurements"])), (code == 0, len(changes)))
        for kinds in (kinds for one in record["measurements"] for kinds in one["waited_share"].values()):
            self.assertEqual({(kind, way): len(shares) for kind, ways in kinds.items() for way, shares in ways.items()},
                             {("busy", "without"): 3, ("busy", "with"): 3, ("busy", "ordinary"): 1,
                              ("waking", "without"): 3, ("waking", "with"): 3})
        return record["problems"]

    def test_it_takes_nothing(self):
        self.assertEqual(self.check({}), [])
        # At the limits: 2 % more than the largest without, 2 % without, 10 % more beside an ordinary loop.
        self.assertEqual(self.check({("loader", "busy", "without"): [0, 0.02, 0],
                                     ("loader", "busy", "with"): [0.04] * 3,
                                     ("loader", "busy", "ordinary"): [0.12000001]}), [])

    def test_it_takes_something(self):
        for place in cause.PLACES:
            for kind in cause.KINDS:
                with self.subTest((place, kind)):
                    found = self.check({(place, kind, "with"): [0.001, 0.0211, 0.001]})
                    self.assertEqual(found, [f"{place}, {kind}: it waits 2.1% of the time with the loop, "
                                             "0.1% without it"])
        # Quiet, so it is not measured again.
        self.assertEqual(len(self.check({(place, "busy", "with"): [0.9] * 3 for place in cause.PLACES})), 2)

    def test_the_counter_test(self):
        found = self.check({("generator", "busy", "ordinary"): [0.1009]})
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0].startswith("generator, busy: the measurement cannot see competition"), found)

    def test_a_disturbed_measurement_is_repeated_once(self):
        disturbed = {("loader", "waking", "without"): [0.001, 0.021, 0.001]}
        self.assertEqual(self.check(disturbed, {}), [])
        found = self.check(disturbed, disturbed)
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0].startswith("loader, waking: disturbed"), found)
        # The second one counts, whatever the first one said of the loop.
        self.assertEqual(len(self.check(disturbed, {("loader", "busy", "with"): [0.9] * 3})), 1)

    def test_what_was_not_measured(self):
        for way in ("without", "with", "ordinary"):
            self.assertEqual(self.check({("loader", "busy", way): [None] * 3}), ["loader, busy: not measured"])

    def test_the_groups_count_as_well(self):
        self.assertEqual(self.check({}, where={"loop": facts("loop")}), ["loop: cpu.idle is 0, cpu.weight is 100"])
        self.assertEqual(self.check({}, where={"generator": None}), ["generator: its groups are not known"])

    def test_a_program_that_cannot_start(self):
        with mock.patch.object(cause.sys, "executable", os.path.join(self.out, "none")), \
                contextlib.redirect_stderr(io.StringIO()):
            found = cause.rivals(cause.PLACES, "busy")
        self.assertEqual(found, {place: {"groups": None, "waited_share": None} for place in cause.PLACES})

    def test_a_loop_that_does_not_run(self):
        measured = {place: {kind: {"with": []} for kind in cause.KINDS} for place in cause.PLACES}
        with mock.patch.object(cause.subprocess, "Popen", return_value=mock.Mock(pid=1, poll=lambda: 1)), \
                mock.patch.object(cause, "rivals", lambda places, _: {
                    place: {"groups": None, "waited_share": 0.0} for place in places}):
            cause.one_round("with", self.out, measured, {})
        self.assertEqual(measured, {place: {kind: {"with": [None]} for kind in cause.KINDS} for place in cause.PLACES})


class Figures(Files):
    """Made-up records: a calculation at each second from 10 to 70, the load from 12 to 62 s."""

    def figures(self, change=None, loop=True):
        calculation = {"first_rounds": 1, "later_rounds": 9, "calculations": [
            {"monotonic_ns": second * S, "first_cpu_ns": 100 + second, "first_elapsed_ns": 200, "value": 5,
             "later_cpu_ns": 1000 if second < 12 or second > 62 else 2000 + second, "later_elapsed_ns": 3000}
            for second in range(10, 71)]}
        idle = {"running": True, "policy": "SCHED_IDLE", "processors": [0, 1], "begin_monotonic_ns": str(9 * S),
                "end_monotonic_ns": str(69 * S), "used_ns": {"0": 30 * S, "1": 45 * S}}
        where = {"programs": {"loader": 1, "generator": 1, **({"loop": 1} if loop else {})}, "problems": []}
        if change is not None:
            change(calculation, idle, where)
        paths = {}
        for name, value in (("calculation", calculation), ("loop", idle), ("groups", where)):
            paths[name] = f"{self.out}.{name}"
            if value:
                cause.write_json(paths[name], value)
        done = subprocess.run([sys.executable, "-I", TOOL, "figures", "--loop", paths["loop"] if loop else "none",
                               "--groups", paths["groups"], "--calculation", paths["calculation"], "--from", str(12 * S), "--to", str(62 * S)],
                              capture_output=True, text=True, check=True)
        for path in paths.values():
            pathlib.Path(path).unlink(missing_ok=True)
        return json.loads(done.stdout)

    def test_good(self):
        found = self.figures()
        self.assertEqual(found["faults"], [])
        self.assertEqual(found["calculation"], {"first_rounds": 1, "later_rounds": 9, "calculations": 51, "median_ns": {
            "first_cpu_ns": 137, "first_elapsed_ns": 200, "later_cpu_ns": 2037, "later_elapsed_ns": 3000}})
        self.assertEqual(found["loop_figures"]["share_of_processor"], {"0": 0.5, "1": 0.75})
        self.assertEqual(found["groups"]["problems"], [])
        without = self.figures(loop=False)
        self.assertEqual((without["loop"], without["loop_figures"], without["faults"]), (False, None, []))

    def test_faults(self):
        for name, change in (
                ("calculation: no record", lambda calculation, *_: calculation.clear()),
                ("calculation: 44 in", lambda calculation, *_: calculation["calculations"].__delitem__(slice(10, 17))),
                ("calculation: not always", lambda calculation, *_: calculation["calculations"][3].update(value=6)),
                ("loop: it did not run as", lambda _, idle, __: idle.clear()),
                ("loop: it did not run as", lambda _, idle, __: idle.update(running=False)),
                ("loop: it did not run as", lambda _, idle, __: idle.update(used_ns=None)),
                ("loop: it did not run from", lambda _, idle, __: idle.update(begin_monotonic_ns=str(13 * S))),
                ("loop: it did not run from", lambda _, idle, __: idle.update(end_monotonic_ns=str(61 * S))),
                ("loop: a processor", lambda _, idle, __: idle["used_ns"].pop("1")),
                ("groups: not known", lambda _, __, where: where.clear()),
                ("groups: not known", lambda _, __, where: where.pop("problems")),
                ("groups: not known", lambda _, __, where: where["programs"].pop("loop")),
                ("groups: loader: x", lambda _, __, where: where.update(problems=["loader: x"]))):
            with self.subTest(name):
                faults = self.figures(change)["faults"]
                self.assertEqual(len(faults), 1, faults)
                self.assertTrue(faults[0].startswith(name), faults)
        # Also without the loop, where a loop beside the programs is not known to be another run's.
        for change in (lambda _, __, where: where.update(problems=["x"]),
                       lambda _, __, where: where["programs"].update(loop=1)):
            self.assertEqual(len(self.figures(change, loop=False)["faults"]), 1)


if __name__ == "__main__":
    unittest.main()
