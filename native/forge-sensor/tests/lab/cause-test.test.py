#!/usr/bin/env python3
"""Tests of cause-test.py (1D-P baseline): one class per scenario of cause-test.test.sh. The loop needs Linux's
idle class; elsewhere its tests are skipped, and say so."""

import contextlib
import importlib.util
import json
import os
import pathlib
import signal
import subprocess
import sys
import tempfile
import time
import unittest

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


class Figures(Files):
    """Made-up records: a calculation at each second from 10 to 70, the load from 12 to 62 s."""

    def figures(self, change=None, loop=True):
        calculation = {"first_rounds": 1, "later_rounds": 9, "calculations": [
            {"monotonic_ns": second * S, "first_cpu_ns": 100 + second, "first_elapsed_ns": 200, "value": 5,
             "later_cpu_ns": 1000 if second < 12 or second > 62 else 2000 + second, "later_elapsed_ns": 3000}
            for second in range(10, 71)]}
        idle = {"running": True, "policy": "SCHED_IDLE", "processors": [0, 1], "begin_monotonic_ns": str(9 * S),
                "end_monotonic_ns": str(69 * S), "used_ns": {"0": 30 * S, "1": 45 * S}}
        if change is not None:
            change(calculation, idle)
        paths = {}
        for name, value in (("calculation", calculation), ("loop", idle)):
            paths[name] = f"{self.out}.{name}"
            if value:
                cause.write_json(paths[name], value)
        done = subprocess.run([sys.executable, "-I", TOOL, "figures", "--loop", paths["loop"] if loop else "none",
                               "--calculation", paths["calculation"], "--from", str(12 * S), "--to", str(62 * S)],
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
        without = self.figures(loop=False)
        self.assertEqual((without["loop"], without["loop_figures"], without["faults"]), (False, None, []))

    def test_faults(self):
        for name, change in (
                ("calculation: no record", lambda calculation, _: calculation.clear()),
                ("calculation: 44 in", lambda calculation, _: calculation["calculations"].__delitem__(slice(10, 17))),
                ("calculation: not always", lambda calculation, _: calculation["calculations"][3].update(value=6)),
                ("loop: it did not run as", lambda _, idle: idle.clear()),
                ("loop: it did not run as", lambda _, idle: idle.update(running=False)),
                ("loop: it did not run as", lambda _, idle: idle.update(used_ns=None)),
                ("loop: it did not run from", lambda _, idle: idle.update(begin_monotonic_ns=str(13 * S))),
                ("loop: it did not run from", lambda _, idle: idle.update(end_monotonic_ns=str(61 * S))),
                ("loop: a processor", lambda _, idle: idle["used_ns"].pop("1"))):
            with self.subTest(name):
                faults = self.figures(change)["faults"]
                self.assertEqual(len(faults), 1, faults)
                self.assertTrue(faults[0].startswith(name), faults)


if __name__ == "__main__":
    unittest.main()
