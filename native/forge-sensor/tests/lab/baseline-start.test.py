#!/usr/bin/env python3
"""Tests of baseline-start.py and baseline-final.py (1D-P baseline): one class per scenario of
baseline-start.test.sh. The real programs of the Mac and of the lab run against the stand-ins of
pilot-start.test.py and the stand-in step of run-baseline.test.py. Durations are shortened by this test, not by
an option. No lab, no privilege, no network. Nothing here is measured."""

import gzip
import hashlib
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
sys.dont_write_bytecode = True


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_").replace(".", "_"), HERE / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


bench = load("pilot-start.test.py")
driver = load("run-baseline.test.py")
start = load("baseline-start.py")
final = load("baseline-final.py")
GIB = 1 << 30
LAUNCH = '''import importlib.util, sys
spec = importlib.util.spec_from_file_location("baseline_start", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
pilot = module.start
pilot.QUIET_S, pilot.SAMPLE_S, pilot.QUIET_LIMIT_S, pilot.CLOCK_TIMEOUT_S = 1, 0.3, 20, 5
pilot.SHORTEST_INTERVAL_S = 0.05
module.SAMPLES_WAIT_S, module.COPY_TIMEOUT_S = 4, 10
free = sys.argv[2]
pilot.mac_free_bytes = lambda: int(open(free).read())
sys.argv = ["baseline-start.py", *sys.argv[3:]]
sys.exit(module.main())
'''
# A guest whose processors are idle: the counters of /proc grow, nothing is stolen and memory never stalls.
RAW = '''def raw(path, first_line=False):
    ticks = int(time.monotonic() * 100)
    return f"cpu  {ticks} 0 0 0 0 0 0 0 0 0" if path == "/proc/stat" else "full avg10=0.00 total=5"


def digest('''


class Bench(bench.Bench):
    """The Mac and the lab of the pilot's tests, with the programs and the step of a baseline."""

    def setUp(self):
        super().setUp()
        tools = self.lab / "home" / "src" / start.start.LAB_PATH
        for name in ("run-baseline.py", "baseline-rules.py", "baseline-reasons.jq", "event-file.py"):
            shutil.copy(HERE / name, tools)
        for name in ("baseline-start.py", "baseline-final.py", "baseline-rules.py", "event-file.py"):
            shutil.copy(HERE / name, self.mac / "tools")
        (tools / "step.py").write_text(driver.STEP)
        # The clock of the lab, which a test may set ahead of the Mac's or behind it.
        ahead = 'int(os.environ.get("SHIM_LAB_AHEAD_NS", 0))'
        self.change(tools / "step.py", "datetime.datetime.now(datetime.timezone.utc)",
                    f"(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(microseconds={ahead} // 1000))")
        self.change(tools / "pilot-records.py", "time.time_ns()", f"time.time_ns() + {ahead}")
        (tools / "run-file-net.sh").write_text('exec python3 -I "$(dirname -- "$0")/step.py" "$@"\n')
        self.change(tools / "run-baseline.py", "class End(Exception):",
                    f'SERIES["baseline"] = {driver.SMALL!r}\n\n\nclass End(Exception):')
        self.change(tools / "pilot-records.py", "def digest(", RAW)
        self.change(tools / "pilot-records.py", "default=10)", "default=0.3)")
        for name, text in (("du", 'for last; do :; done; printf "%s\\t%s\\n" "$(cat "$SHIM_LAB/facts/size")" "$last"'),
                           ("tail", 'exec /usr/bin/tail "$@"')):
            (self.lab / "bin" / name).write_text(f"#!/bin/sh\n{text}\n")
            (self.lab / "bin" / name).chmod(0o755)
        (self.lab / "facts" / "size").write_text("5000\n")
        # As rsync --exclude: the original stays behind.
        rsync = self.mac / "bin" / "rsync"
        rsync.write_text(rsync.read_text().replace('|| exit 1\n', '|| exit 1\ncase "$exclude" in *=events.ndjson) '
                                                   'rm -f "$last/$(basename "$1")/events.ndjson" ;; esac\n', 1)
                         .replace("for last; do", 'exclude="$*"; exclude="$(echo "$exclude" | tr " " "\\n" | '
                                  'grep -e --exclude=)"\nfor last; do', 1))
        (self.lab / "rules").write_text("{}")
        self.environment["SHIM_STEP_S"] = "0.8"

    def change(self, path, old, new):
        text = path.read_text()
        self.assertEqual(text.count(old), 1, (path.name, old))
        path.write_text(text.replace(old, new))

    def go(self, *arguments):
        # run_start() names pilot-start.py; the program of this test lies beside it.
        bench.LAUNCH = LAUNCH.replace("sys.argv[1])", 'sys.argv[1].replace("pilot-start.py", "baseline-start.py"))', 1)
        return self.run_start(*arguments)[0]

    def series(self):
        return next((self.lab / "home" / "agentforge-lab-runs").glob("*-baseline-series"))

    def rows(self):
        return json.loads((self.series() / "baseline.json").read_text())["rows"]

    def event_files(self, row, where="lab"):
        name = os.path.basename(row["run_dir"])
        base = self.out() / "lab" if where == "mac" else self.lab / "home" / "agentforge-lab-runs"
        return sorted(path.name for path in (base / name).glob("events*"))


class Whole(Bench):
    def test_a_baseline(self):
        # A new month begins during the series: the lab's package log is renamed and an empty one begins.
        step, log, entry = self.lab / "home/src" / start.start.LAB_PATH / "run-file-net.sh", self.package_log, \
            self.package_log.read_text().strip()
        step.write_text(f"[ -e '{log}.1' ] || {{ mv '{log}' '{log}.1'; : >'{log}'; }}\n{step.read_text()}")
        self.assertEqual(self.go("baseline"), 0)
        self.assertEqual((log.read_text(), log.with_name("dpkg.log.1").read_text().strip()), ("", entry))
        self.assertEqual([self.read(f"toolchain-{when}.json")["dpkg_history"]["last_entry"]
                          for when in ("before", "after")], [entry] * 2)
        rows = self.rows()
        self.assertEqual([row["result"] for row in rows], ["valid"] * 10)
        for row in rows:
            self.assertEqual(self.event_files(row), ["events-removed.json"])
            self.assertEqual(self.event_files(row, "mac"), ["events-removed.json", "events.ndjson.gz"])
            content = gzip.decompress((self.out() / "lab" / os.path.basename(row["run_dir"]) /
                                       "events.ndjson.gz").read_bytes())
            self.assertEqual(len(content.splitlines()), 50)
        record = self.read("baseline-final.json")
        self.assertEqual((record["usable"], record["status"], record["changed_points"], record["tries"]["valid"]),
                         (True, "complete", [], 10), record["checks"])
        self.assertEqual(record["forms"]["I1"]["text"], "no loss in 5 of 5 runs of 10 s at 1000 events per second")
        self.assertTrue(self.read("transfer.json")["mac"]["verified"])
        self.assertEqual((self.read("state.json")["series_exit"], self.read("state.json")["ssh_exit"]), (0, 0))
        elapsed = [row["clock_guard"]["before"]["elapsed_s"] for row in rows]
        self.assertEqual(elapsed, sorted(elapsed))
        self.assertLess(elapsed[0], 3)
        self.assertGreater(elapsed[9], 9 * 0.8)
        for path in self.root.rglob("*"):
            if path.is_file() and path.name != "config.json":
                self.assertNotIn(bench.PASSWORD.encode(), path.read_bytes(), path)
        self.second_judgement()

    def second_judgement(self):
        """The complete files of the same series, with one listed program that the first judgement did not see."""
        out, series = self.out(), next((self.out() / "lab").glob("*-baseline-series"))

        def final():
            subprocess.run([sys.executable, "-I", str(HERE / "baseline-final.py"), "--series", str(series), "--mac",
                            str(out), "--out", str(out / "again.json")], check=True, stdout=subprocess.DEVNULL)
            return json.loads((out / "again.json").read_text())

        window = self.rows()[0]["window"]
        samples = (out / "host-mac.ndjson").read_text()
        changed = [json.loads(line) for line in samples.splitlines()]
        for sample in changed:
            if window["cpu_start"]["utc"] < sample["utc"] < window["cpu_end"]["utc"]:
                sample["listed_programs"] = ["clang"]
        (out / "host-mac.ndjson").write_text("".join(json.dumps(sample) + "\n" for sample in changed))
        record = final()
        first = record["runs"][0]
        self.assertEqual((first["result"], first["first_result"], first["reasons"]),
                         ("invalid", "valid", ["host_limited"]))
        self.assertEqual(record["usable"], False)
        point = {name: first[name] for name in ("rate", "opens", "configuration")}
        self.assertEqual(record["changed_points"], [point])
        entry = next(entry for entry in record["points"] if entry["configuration"] == first["configuration"])
        self.assertEqual((entry["first"]["state"], entry["state"], entry["valid"]), ("measured", "incomplete", 4))
        (out / "host-mac.ndjson").write_text(samples)

        judge = out / "clock" / "2-judge.json"
        text = judge.read_text()
        judge.write_text(text.replace("PASS", "FAIL"))
        self.assertEqual(final()["runs"][1]["reasons"], ["clock_guard"])
        judge.write_text(text)
        run = out / "lab" / os.path.basename(self.rows()[0]["run_dir"])
        (run / "event-file.json").rename(run / "elsewhere")
        self.assertEqual([check["rule"] for check in final()["checks"] if not check["met"]],
                         ["the records of every valid run are preserved with digests"])
        (run / "elsewhere").rename(run / "event-file.json")
        self.assertTrue(final()["usable"])
        # Cut off before the summary: the rows are still there, and the status says so.
        (series / "baseline.json").unlink()
        self.assertEqual((final()["status"], final()["usable"], len(final()["runs"])), ("interrupted", False, 10))


class Trials(Bench):
    def test_the_event_files_leave_the_lab(self):
        self.assertEqual(self.go("trial"), 0)
        rows = self.rows()
        self.assertEqual([row["configuration"] for row in rows], ["I1-null", "I2", "I1"])
        self.assertEqual([self.event_files(row) for row in rows], [[], driver.REMOVED, driver.REMOVED])
        self.assertEqual([self.event_files(row, "mac") for row in rows],
                         [[], *[["events-removed.json", "events.ndjson.gz"]] * 2])
        record = self.read("baseline-final.json")
        self.assertEqual((record["usable"], record["status"]), (False, "complete"))
        self.assertEqual([check["rule"] for check in record["checks"] if not check["met"]], [])

    def test_bursts_get_a_sample_of_their_own(self):
        self.environment["SHIM_STEP_S"] = "1.2"
        self.change(self.lab / "home" / "src" / start.start.LAB_PATH / "pilot-records.py", "default=0.3)", "default=8)")
        # Further ahead than a sample comes after the beginning of a burst: without the difference none is inside.
        self.environment["SHIM_LAB_AHEAD_NS"] = str(900_000_000)
        with self.patched("0.3, 20, 5", "6, 40, 5"):
            self.go("short")
        lines = [json.loads(line) for line in (self.out() / "host-mac.ndjson").read_text().splitlines()]
        bursts = [row for row in self.rows() if row["opens"]]
        self.assertEqual(len(bursts), 2)
        for row in bursts:
            begin, end = (final.pilot.seconds(row["window"][name]["utc"]) for name in ("cpu_start", "drain_end"))
            times = [(final.pilot.seconds(line["utc"]), line) for line in lines]
            inside = [line for at, line in times if begin < at + 0.9 < end]
            self.assertTrue(inside, row["number"])
            self.assertIsNotNone(inside[0]["cpu_others_percent"])
            self.assertNotIn("host_limited", row["reasons"], row["host_judgement"])
        looks = {run["number"]: run["second_judgement"] for run in self.read("baseline-final.json")["runs"]}
        for row in bursts:
            self.assertEqual(looks[row["number"]]["host_reasons"], [])
            for ahead in looks[row["number"]]["host_figures"]["lab_ahead_s"]:
                self.assertAlmostEqual(ahead, 0.9, places=6)
        # The lab keeps these event files; the Mac gets only the compressed ones, and its copy is checked.
        with_file = [row for row in self.rows() if row["configuration"] != "I1-null"]
        self.assertTrue(with_file)
        for row in with_file:
            self.assertEqual((self.event_files(row), self.event_files(row, "mac")), (driver.KEPT, driver.KEPT[1:]))
        self.assertTrue(self.read("transfer.json")["mac"]["verified"])

    def patched(self, old, new):
        test = self

        class Patch:
            def __enter__(self):
                global LAUNCH
                self.before = LAUNCH
                test.assertEqual(LAUNCH.count(old), 1)
                LAUNCH = LAUNCH.replace(old, new)

            def __exit__(self, *_):
                global LAUNCH
                LAUNCH = self.before
        return Patch()


class Copies(Bench):
    """The lab deletes nothing and starts nothing more after a copy that is not good."""

    def stopped(self, reason, purpose="baseline"):
        self.assertEqual(self.go(purpose), 1)
        result = json.loads((self.series() / "baseline.json").read_text())
        self.assertEqual((result["status"], len(result["rows"])), ("stopped_copy", 1))
        self.assertIn(reason, result["stop_reason"])
        self.assertEqual(self.event_files(result["rows"][0]), driver.KEPT)

    def test_broken(self):
        (self.mac / "copy-fault").write_text('for f in "$last"/*/events.ndjson.gz; do [ ! -e "$f" ] || '
                                             'printf x >>"$f"; done\n')
        self.stopped("not as recorded: gz_bytes, gz_sha256")

    def test_missing(self):
        (self.mac / "copy-fault").write_text('rm -f "$last"/*/events.ndjson.gz\n')
        self.stopped("events.ndjson.gz is missing")

    def test_another_checksum(self):
        (self.mac / "copy-fault").write_text(
            'for f in "$last"/*/event-file.json; do [ ! -e "$f" ] || sed -i.bak '
            '\'s/"gz_sha256": "[0-9a-f]*"/"gz_sha256": "%s"/\' "$f"; done\n' % hashlib.sha256(b"").hexdigest())
        self.stopped("not as recorded: gz_sha256")

    def test_the_mac_is_almost_full(self):
        # 40 GiB are free; the copy would leave one byte less than 10.
        (self.lab / "facts" / "size").write_text(f"{30 * GIB + 1}\n")
        self.stopped("could not be copied")

    @unittest.skipIf(os.geteuid() == 0, "root reads every file")
    def test_not_forced_to_the_disk(self):
        """The event file is as recorded, but one copied file cannot be opened to force it to the disk."""
        (self.mac / "copy-fault").write_text('for d in "$last"/*-file-net-capacity; do [ ! -d "$d" ] || '
                                             '{ : >"$d/x"; chmod 000 "$d/x"; }; done\n')
        self.stopped("could not be forced to the Mac's disk")

    def test_rsync_fails(self):
        (self.mac / "copy-fault").write_text("exit 12\n")
        self.stopped("could not be copied")


class Cuts(Bench):
    def test_no_snapshot_is_no_answer(self):
        (self.mac / "clock-faults").write_text("2-before")
        self.assertEqual(self.go("trial"), 1)
        self.assertEqual(json.loads((self.series() / "baseline.json").read_text())["status"], "stopped_no_answer")
        self.assertEqual(self.read("baseline-final.json")["status"], "stopped_no_answer")

    def test_a_failed_clock_judgement(self):
        (self.mac / "clock-faults").write_text("1-judge")
        self.assertEqual(self.go("trial"), 1)
        self.assertEqual([row["reasons"] for row in self.rows()], [["clock_guard"], [], []])
        # A reason that only the first judgement found stays in the final record.
        judge = self.out() / "clock" / "1-judge.json"
        judge.write_text(judge.read_text().replace("FAIL", "PASS"))
        series = next((self.out() / "lab").glob("*-baseline-series"))
        subprocess.run([sys.executable, "-I", str(HERE / "baseline-final.py"), "--series", str(series), "--mac",
                        str(self.out()), "--out", str(self.out() / "again.json")], check=True, stdout=subprocess.DEVNULL)
        record = self.read("again.json")
        first = record["runs"][0]
        self.assertEqual((first["result"], first["reasons"], first["second_judgement"]["reasons"]),
                         ("invalid", ["clock_guard"], []))
        self.assertEqual(record["tries"]["valid"], 2)

    def test_finish_again(self):
        (self.mac / "copy-fault").write_text('[ "${1%baseline-series}" = "$1" ] || exit 12\n')
        self.assertEqual(self.go("trial"), 1)
        self.assertFalse((self.out() / "baseline-final.json").exists())
        (self.mac / "copy-fault").unlink()
        # After a lost connection the lab's driver may still be writing: its summary comes 3 s late.
        summary = self.series() / "baseline.json"
        summary.rename(summary.with_name("late"))
        late = threading.Timer(3, summary.with_name("late").rename, (summary,))
        late.start()
        self.addCleanup(late.join)
        self.assertEqual(self.go("finish", str(self.out())), 0)
        self.assertEqual(self.read("baseline-final.json")["status"], "complete")
        self.assertTrue((self.out() / "lab" / self.series().name / "baseline.json").exists())

    def test_not_started(self):
        (self.mac / "names").write_text("clang\n")
        self.assertEqual(self.go("trial"), 3)
        self.assertFalse((self.lab / "calls").exists())
        self.assertEqual(self.go("check"), 3)


class Answer(unittest.TestCase):
    """One answer at a time, with the clocks, the samples and the lab as this test says."""

    def setUp(self):
        self.sent, self.free = [], 20 * GIB
        self.saved = {name: getattr(start.start, name) for name in ("clock_tool", "put_in_lab", "mac_free_bytes", "sha256")}
        self.wait, start.SAMPLES_WAIT_S = start.SAMPLES_WAIT_S, 0
        start.start.clock_tool = lambda *_: 0
        start.start.put_in_lab = lambda text, _target: self.sent.append(json.loads(text))
        start.start.mac_free_bytes = lambda: self.free
        start.start.sha256 = lambda _: "0" * 64
        self.answers = start.Answers(pathlib.Path("/nowhere"), {}, {"series": "/x"})
        self.lines, start.final.lines = start.final.lines, lambda _: (self.mac, 0)
        self.offsets, self.ahead = start.final.clock_offsets, [0.0, 0.0]
        start.final.clock_offsets = lambda directory, number: {("/nowhere/clock", "1"): self.ahead}[str(directory), number]
        self.answers.lab_samples = lambda: self.guest

    def tearDown(self):
        for name, value in self.saved.items():
            setattr(start.start, name, value)
        start.final.lines, start.SAMPLES_WAIT_S = self.lines, self.wait
        start.final.clock_offsets = self.offsets

    def moments(self, *seconds):
        self.mac = [{"utc": f"2026-12-30T20:00:{second:02d}Z", "power": "AC", "low_power_mode": 0, "sleep_time": 1,
                     "heat_warning": False, "pressure_level": 1, "listed_programs": [], "cpu_others_percent": 1,
                     "wake_time": 1} for second in seconds]
        self.guest = [{"utc": sample["utc"], "cpu": f"cpu {number} 0 0 0 0 0 0 0",
                       "pressure": {"memory": "full total=1"}} for number, sample in enumerate(self.mac)]

    def ask(self, phase, window="none"):
        self.answers.answer("1", phase, "/run", window, "/target")
        return self.sent[-1]

    def test_before(self):
        first = self.ask("before")
        self.assertEqual((first["verdict"], first["number"], first["phase"], first["run_dir"]),
                         ("pass", 1, "before", "/run"))
        self.answers.began -= 100
        again = self.ask("before")
        self.assertEqual(again["utc"], first["utc"])
        self.assertGreaterEqual(again["elapsed_s"], 100)

    def test_ten_gib(self):
        self.free = 10 * GIB - 1
        self.assertEqual(self.ask("before")["verdict"], "fail")
        self.answers.given.clear()
        self.free = 10 * GIB
        self.assertEqual(self.ask("before")["verdict"], "pass")

    def copied(self, force):
        """The answer about a good copy, with force() in the place of the system's call; what it was given."""
        out = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="baseline-answer.")))
        self.addCleanup(shutil.rmtree, out)
        run, forced = out / "evening/lab/run", []
        (run / "delivery").mkdir(parents=True)
        (run / "events.ndjson").write_text('{"sequence": "1"}\n')
        subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "pack", "--run-dir", str(run)], check=True)
        (run / "events.ndjson").unlink()
        (run / "delivery/r1.json").write_text("{}")
        (run / "link").symlink_to("/nowhere")

        real = subprocess.run

        def check(*arguments, **options):
            forced.append("read back")
            return real(*arguments, **options)

        def each(path):
            self.assertEqual(self.sent, [], "nothing is answered before")
            forced.append(str(pathlib.Path(path).relative_to(out)))
            force(path)
        self.answers.out = out / "evening"
        with mock.patch.object(start.start, "copy_from_lab", lambda *_: True), \
                mock.patch.object(start, "force_to_disk", each), mock.patch.object(start.subprocess, "run", check):
            return self.ask("copy"), forced

    def test_a_copy_is_on_the_disk_first(self):
        answer, forced = self.copied(lambda _: None)
        self.assertEqual((answer["verdict"], answer["verified"]), ("pass", True))
        run = "evening/lab/run"
        self.assertEqual(forced.pop(), "read back", "after all of them")
        self.assertEqual(sorted(forced), sorted([f"{run}/event-file.json", f"{run}/events.ndjson.gz",
                                                 f"{run}/delivery/r1.json", f"{run}/delivery", run, "evening/lab",
                                                 "evening", "."]))
        for before, after in ((f"{run}/events.ndjson.gz", run), (f"{run}/delivery/r1.json", f"{run}/delivery"),
                              (f"{run}/delivery", run)):
            self.assertLess(forced.index(before), forced.index(after), "a directory after what it holds")

    def test_a_copy_that_is_not_on_the_disk(self):
        for name in ("events.ndjson.gz", "r1.json", "run", "lab", "evening"):
            def force(path, name=name):
                if os.path.basename(path) == name:
                    raise OSError(5, "planted")
            with self.subTest(name=name):
                self.sent.clear()
                self.answers.given.clear()
                answer, _ = self.copied(force)
                self.assertEqual((answer["verdict"], answer["verified"]), ("fail", False))
                self.assertIn("could not be forced to the Mac's disk", answer["reason"])

    @unittest.skipIf(os.geteuid() == 0, "root reads every directory")
    def test_a_directory_that_cannot_be_read(self):
        with tempfile.TemporaryDirectory() as directory:
            run = pathlib.Path(directory, "evening/lab/run")
            (run / "delivery").mkdir(parents=True)
            (run / "delivery").chmod(0)
            try:
                with self.assertRaises(PermissionError):
                    start.force_copy(run, run.parent.parent)
            finally:
                (run / "delivery").chmod(0o700)

    def test_the_call_of_the_system(self):
        with tempfile.NamedTemporaryFile() as file:
            with mock.patch.object(start.fcntl, "fcntl") as full, mock.patch.object(start.os, "fsync") as plain:
                start.force_to_disk(file.name)
            start.force_to_disk(file.name)  # and it works on a file and on a directory of this system
            start.force_to_disk(os.path.dirname(file.name))
        if sys.platform == "darwin":
            self.assertEqual([call.args[1] for call in full.call_args_list], [start.fcntl.F_FULLFSYNC])
        else:
            plain.assert_called_once()

    def test_after_waits_for_both_hosts(self):
        window = "2026-12-30T20:00:10Z,2026-12-30T20:00:30Z"
        self.moments(5, 15, 25, 35)
        full = self.mac, self.guest
        for self.mac, self.guest in ((full[0][:3], full[1]), (full[0], full[1][:3]), ([], full[1]), (full[0], [])):
            with self.assertRaises(ValueError):
                self.ask("after", window)
        self.assertEqual(self.sent, [])
        self.mac, self.guest = full
        # The Mac's own two answers must enclose the window; here they are of today.
        self.answers.given["1", "before"] = {"utc": "2026-12-30T20:00:09Z"}
        now, start.start.now = start.start.now, lambda: "2026-12-30T20:00:31Z"
        try:
            self.assertEqual(self.ask("after", window)["host"]["reasons"], [])
            self.assertIs(self.sent[-1]["host"]["limited"], False)
        finally:
            start.start.now = now

    def test_after_waits_in_the_time_of_the_lab(self):
        """The Mac's last sample, at 31 s on its own clock, against the end of the window at 30 s in the lab's time."""
        window = "2026-12-30T20:00:10Z,2026-12-30T20:00:30Z"
        self.moments(5, 15, 25, 31)
        mac = self.mac
        self.moments(5, 15, 25, 35)
        self.mac = mac
        self.answers.given["1", "before"] = {"utc": "2026-12-30T20:00:02Z"}
        with mock.patch.object(start.start, "now", lambda: "2026-12-30T20:00:38Z"):
            for self.ahead in ([-2.0, -2.0], [0.0, -2.0], [-2.0, 0.0]):
                with self.assertRaises(ValueError):
                    self.ask("after", window)
            for ahead in (0.0, 2.0, -0.5):
                self.answers.given.pop(("1", "after"), None)
                self.ahead = [ahead, ahead]
                self.assertEqual(self.ask("after", window)["host"]["reasons"], [])
            # With no difference there is an answer, and it says so: waiting longer would not help.
            self.answers.given.pop(("1", "after"), None)
            self.ahead = [0.0, None]
            self.assertEqual([reason["what"] for reason in self.ask("after", window)["host"]["reasons"]],
                             ["difference between the clocks"])

    def test_after_without_a_window(self):
        self.moments(5)
        self.assertIs(self.ask("after")["host"]["limited"], True)


class Predictions(unittest.TestCase):
    """The four predictions of the cause test on made-up runs: milliseconds of the calculation's two parts and
    seconds of the loader's processor time for each group (form, rate, loop)."""

    GOOD = {("I1", 1000, False): (0.3, 2.0, 8.9), ("I1", 1000, True): (0.1, 1.0, 5.0),
            ("I1", 2500, False): (0.2, 1.5, 7.1), ("I1", 2500, True): (0.1, 1.0, 6.0),
            ("I2", 1000, False): (0.3, 2.0, 4.3), ("I2", 1000, True): (0.1, 1.0, 3.0),
            ("I2", 2500, False): (0.2, 1.5, 4.8), ("I2", 2500, True): (0.1, 1.0, 4.0)}
    CALM, WILD = (1, 1.01, 0.99, 1, 1), (1, 1.2, 0.8, 1, 1)

    def records(self, changes=None, spread=None):
        records = []
        for key, values in {**self.GOOD, **(changes or {})}.items():
            factors = (spread or {("I2", 1000, False): self.WILD}).get(key, self.CALM)
            first, later, loader = values
            for factor in factors:
                records.append({
                    "number": len(records) + 1, "result": "valid", "configuration": key[0], "rate": key[1],
                    "loop": key[2], "figures": {"loader_cpu": loader * factor * 1e9, "receiver_cpu": factor * 1e9},
                    "loader_threads": [{"role": "consumer", "slept": 40, "wait_ns": 7},
                                       {"role": "consumer", "slept": 2, "wait_ns": 5}],
                    "cause_test": {"calculation": {"median_ns": {
                        "first_cpu_ns": first * 1e6, "first_elapsed_ns": first * 1e6, "later_cpu_ns": later * 1e6,
                        "later_elapsed_ns": later * 1e6}}}})
        return records

    def answers(self, *arguments):
        result = final.cause_test(self.records(*arguments))
        return [entry["answer"] for entry in result["predictions"]], result["answer"]

    def test_all_true(self):
        self.assertEqual(self.answers(), (["as predicted"] * 4, "supported, not proven"))
        groups = final.cause_test(self.records())["groups"]
        information = final.cause_test(self.records())["predictions"][3]["for_information_receiver_cv"]
        self.assertGreater(information[0], 0.1)
        self.assertLess(information[1], 0.05)
        self.assertEqual((len(groups), groups[0]["times_a_thread_went_to_sleep"]["consumer"]["mean"]), (8, 42))
        self.assertEqual(groups[0]["time_a_thread_waited_ns"]["consumer"]["mean"], 12)

    def test_the_check_of_the_loop(self):
        good = {"takes_nothing": True, "problems": []}
        found = final.cause_test_record({"loop_check": good}, self.records())
        self.assertEqual((found["loop_check"], found["answer"]), (good, "supported, not proven"))
        # Without it nothing is judged, also when there are runs.
        for check in (None, {}, {"takes_nothing": False, "problems": ["x"]}):
            for records in ([], self.records()):
                found = final.cause_test_record({"loop_check": check}, records)
                self.assertEqual((found["loop_check"], found["predictions"]), (check, None))
                self.assertTrue(found["answer"].startswith("not measured: "), found)

    def expect(self, number, answer, *arguments):
        found, together = self.answers(*arguments)
        self.assertEqual((found[number - 1], together), (answer, "cause not known"))
        self.assertEqual([place for place, other in enumerate(found, 1) if other != "as predicted"], [number])

    def test_one_not_true(self):
        self.expect(1, "not as predicted", {("I2", 2500, True): (0.1, 1.06, 4.0)})
        self.expect(3, "refuted: idling is not the cause", {("I1", 1000, True): (0.1, 1.0, 6.0)})
        self.expect(3, "says nothing: without the loop the lower rate does not need more",
                    {("I1", 1000, False): (0.3, 2.0, 7.1)})
        self.expect(4, "not as predicted", None, {("I2", 1000, loop): self.WILD for loop in (False, True)})
        self.expect(4, "says nothing: below the limit without the loop too", None, {("I1", 1000, False): self.CALM})

    def test_the_second_prediction(self):
        here = ("I1", 1000, False)
        self.expect(2, "refuted: no slower cores", {here: (0.1, 1.0, 8.9)})
        self.expect(2, "not separated: only the first part is slower", {here: (0.3, 1.0, 8.9)})
        # Slower in one comparison is neither what was predicted nor its opposite.
        for first, later in ((0.1, 1.5), (0.1, 1.64), (0.3, 1.5), (0.2, 1.0)):
            self.expect(2, "not as predicted, not refuted", {here: (first, later, 8.9)})
        shown = final.cause_test(self.records({here: (0.2, 1.5, 8.9)}))["predictions"][1]
        self.assertEqual([len(shown[name]) for name in ("later_part_ratios", "first_part_ratios")], [2, 2])
        self.assertEqual(self.answers({here: (0.2, 1.65001, 8.9)})[0][1], "as predicted")

    def test_nothing_to_explain(self):
        """Without the pilot's difference nothing is refuted; what prediction 2 says otherwise stays."""
        here, nothing = ("I1", 1000, False), "says nothing: without the loop the lower rate does not need more"
        for first, later, answer in ((0.1, 1.0, nothing), (0.3, 1.0, "not separated: only the first part is slower"),
                                     (0.2, 1.0, "not as predicted, not refuted"), (0.3, 2.0, "as predicted")):
            with self.subTest(answer):
                found, together = self.answers({here: (first, later, 7.1)})
                self.assertEqual((found[1], found[2], together), (answer, nothing, "cause not known"))

    def test_too_few_runs(self):
        records = self.records()
        for change in ({"result": "invalid"}, {"cause_test": None}, {"figures": {"loader_cpu": None}}):
            with self.subTest(change):
                result = final.cause_test([{**records[0], **change}, *records[1:]])
                self.assertEqual((result["predictions"], result["answer"]), (None, "incomplete: not judged"))


if __name__ == "__main__":
    unittest.main()
