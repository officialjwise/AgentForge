#!/usr/bin/env python3
"""Tests of the driver of a baseline series, run-baseline.py, in a real pseudo-terminal and with the real
rules, reasons and event-file programs. Stand-ins: the step (real records of two lab runs, with a small event
file that event-file.py really compresses), the Mac's answers, and uname, df and git. Nothing is measured.
Run through run-baseline.test.sh, one class per scenario."""

import importlib.util
import json
import os
import pathlib
import pty
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
ASK = re.compile(r"\[baseline-ask\] number=(\d+) phase=(before|after|copy) attempt=(\d) run_dir=(\S+) "
                 r"window=(\S+) answer=(\S+)")
SMALL = {"rates": [1000], "null_rates": [], "seconds": 10, "narrowing_steps": 3, "burst_opens": 0}
STEP = r'''
import datetime, getpass, json, os, pathlib, signal, subprocess, sys, time
work, here = pathlib.Path(os.environ["SHIM_WORK"]), pathlib.Path(__file__).resolve().parent
assert os.isatty(0), "no terminal"
args, options, flags = sys.argv[1:], {}, set()
while args:
    name = args.pop(0)
    if args and not args[0].startswith("--"):
        options[name] = args.pop(0)
    else:
        flags.add(name)
with open(work / "calls", "a") as calls:
    calls.write(json.dumps(sys.argv[1:]) + "\n")
number = len((work / "calls").read_text().splitlines())
rule = json.loads((work / "rules").read_text()).get(str(number), "")
form = "I2" if "--delivery" in flags else "I1-null" if "--no-event-file" in flags else "I1"
opens = int(options.get("--burst-opens", 0))
rate, seconds = int(options.get("--rate", 0)), int(options.get("--seconds", 0))
if number == 1 and os.environ.get("SHIM_PASSWORD"):
    if getpass.getpass("[sudo] password for tester: ") != os.environ["SHIM_PASSWORD"]:
        sys.exit(1)
stamp = (datetime.datetime(2026, 12, 30) + datetime.timedelta(seconds=number)).strftime("%Y%m%dT%H%M%SZ")
run = pathlib.Path(os.path.realpath(os.environ["HOME"])) / "agentforge-lab-runs" / (
    f"{stamp}-file-net-capacity" + ("-delivery" if form == "I2" else ""))
run.mkdir()
utc = lambda: datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f000Z")
print(f"[harness] run directory: {run}", flush=True)
begin = utc()
if rule == "survives":
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
if rule == "norundir":
    sys.exit(1)
print("[harness] the gate is open", number, flush=True)
time.sleep(1.5 if rule == "slow" else float(os.environ.get("SHIM_STEP_S", 0)))
if rule == "hang":
    print("[harness] hanging", flush=True)
    time.sleep(30)
if rule == "filled":
    end = time.monotonic() + 5
    filler = lambda: list(run.parent.glob("*-baseline-series/filler"))
    while not filler() and time.monotonic() < end:
        time.sleep(0.02)
    sys.exit(3 if filler() else 0)
if rule in ("fail", "disk"):
    sys.exit(1 if rule == "fail" else 3)
if "--compress-events" in flags:
    (run / "events.ndjson").write_text("".join(json.dumps({"event": n}) + "\n" for n in range(50)))
    subprocess.run([sys.executable, "-I", str(here / "event-file.py"), "pack", "--run-dir", str(run)], check=True,
                   stdout=subprocess.DEVNULL)
step = json.loads((work / "fixtures" / ("I2.json" if form == "I2" else "I1.json")).read_text())
offered = opens or rate * seconds
step.update(schema_version="1.7", configuration=form, requested_rate_per_second=rate, burst_opens=opens,
            requested_seconds=seconds, ring_bytes=int(options["--ring-bytes"]), workload_target_opens=offered,
            offered_opens=offered, control={"complete": True}, measure_faults=[],
            workload_elapsed_ns=(seconds or 3) * 10**9, window={
                "cpu_start": {"utc": begin}, "drain_end": {"utc": utc()}, "cpu_end": {"utc": utc()}})
step["loader_cpu"] = {"pid": number, "start_time": number, "process_ns": 3 * 10**9}
for name in ("summary.json", "health.ndjson"):
    (run / name).touch()
if form == "I2":
    (run / "lifecycle.ndjson").touch()
    (run / "latency.ndjson").touch()
    step["delivery"].update(collector_certificate_sha256=f"certificate {number}", receiver_recovered_entries=0,
                            first_sequence="1", latency={"complete": True, **{name: {
                                "p50": 2000000, "p95": 5000000, "p99": 9000000} for name in (
                                    "send_to_ack", "append_to_ack")}})
    step["receiver_cpu"] = {"ns": 2 * 10**9}
    step["delivery"]["stream"]["stream_nonce"] = f"nonce {number}"
    step["receiver_limit"] = {"max_collector_bytes": int(options["--max-collector-bytes"]), "capacity_rejections": 0}
if "--calculation" in options:
    loop = "--idle-loop" in flags
    step["cause_test"] = {"loop": loop, "loop_figures": {} if loop else None, "faults": [], "calculation": {
        "first_rounds": int(options["--calculation"]), "later_rounds": 9 * int(options["--calculation"]), "calculations": seconds, "median_ns": dict.fromkeys(
            ("first_cpu_ns", "first_elapsed_ns", "later_cpu_ns", "later_elapsed_ns"), 1000000)}}
checks = {"loader_exit": 0, "detach_ok": True, "check_exit": 0, "delivery_exit": 0, "exported": True,
          "failing_lines": []}
code = 0
if rule == "pacing":
    step["offered_opens"] -= offered // 100
elif rule == "lossy":
    step["sensor_counters"]["kernel_groups"]["file"]["store_failed"] = "5"
elif rule == "limit":
    step["receiver_limit"]["capacity_rejections"], checks["delivery_exit"], code = 7, 1, 1
    checks["failing_lines"] = ["capacity"]
elif rule == "noloop":
    step["cause_test"]["loop"] = False
elif rule == "rounds":
    step["cause_test"]["calculation"]["first_rounds"] += 1
elif rule == "setting":
    step["receiver_limit"]["max_collector_bytes"] = 1048624
elif rule == "replace":
    build = pathlib.Path(options["--build-dir"])
    (build / "native/forge-sensor/linux/af_lab_workload").write_text("another program")
(run / "step-checks.json").write_text(json.dumps(checks))
(run / "capacity-step.json").write_text('{"schema": ' if rule == "broken" else json.dumps(step))
sys.exit(code)
'''


def setUpModule():
    global WORK, LAB
    WORK = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="run-baseline-test.")))
    LAB = WORK / "lab"
    subprocess.run(["bash", str(HERE / "capacity-driver-fixtures.sh"), str(WORK)], check=True)
    for name in ("run-baseline.py", "baseline-rules.py", "baseline-reasons.jq", "event-file.py"):
        shutil.copy(HERE / name, LAB)
    (LAB / "step.py").write_text(STEP)
    (LAB / "cause-test.py").write_text(CHECK)
    (WORK / "bin" / "fallocate").write_text('#!/bin/sh\n[ "$1 $2" = "-l 536870912" ] && : >"$3"\n')
    (WORK / "bin" / "fallocate").chmod(0o755)
    # A scope: its options are kept, and the command after them is run.
    (WORK / "bin" / "systemd-run").write_text(
        '#!/bin/sh\nwords=""\nwhile [ "$1" != -- ]; do words="$words $1"; shift; done\nshift\n'
        'case "$*" in *cause-test.py*) name=check ;; *run-file-net.sh*) name=step ;; esac\n'
        'echo "$name$words" >>"$SHIM_WORK/scopes"\nexec "$@"\n')
    (WORK / "bin" / "systemd-run").chmod(0o755)
    (LAB / "run-file-net.sh").write_text('exec python3 -I "$(dirname -- "$0")/step.py" "$@"\n')


CHECK = '''
import json, os, sys
assert sys.argv[1:3] == ["check", "--out"]
answer, status = os.environ.get("SHIM_LOOP", "true 0").split()
if answer != "none":
    with open(sys.argv[3], "w") as file:
        json.dump({"takes_nothing": answer == "true", "problems": [] if answer == "true" else ["loader: made up"]}, file)
sys.exit(int(status))
'''


def tearDownModule():
    shutil.rmtree(WORK)


class Series:
    """One series: its result, its rows, and what the stand-ins saw."""

    def __init__(self, purpose="baseline", rules=None, answers=None, small=SMALL, hang_up=None, environment=None,
                 options=(), terminal=True):
        self.work = pathlib.Path(tempfile.mkdtemp(dir=WORK, prefix="case."))
        self.answers, self.asked = answers or {}, []
        (self.work / "home").mkdir()
        (self.work / "calls").touch()
        (self.work / "rules").write_text(json.dumps(rules or {}))
        lab = self.work / "lab"
        shutil.copytree(LAB, lab)
        build = self.work / "build"
        shutil.copytree(WORK / "build", build)
        if small is not None:
            with open(lab / "run-baseline.py", encoding="utf-8") as file:
                text = file.read()
            place = "class End(Exception):"
            assert text.count(place) == 1
            (lab / "run-baseline.py").write_text(text.replace(place, f'SERIES["baseline"] = {small!r}\n\n\n{place}'))
        command = [sys.executable, "-I", str(lab / "run-baseline.py"), "--confirm-host", os.uname().nodename,
                   "--purpose", purpose, "--build-dir", str(build), "--mac-timeout-s", "0.6", "--copy-timeout-s", "0.6",
                   *options]
        variables = {**os.environ, "HOME": str(self.work / "home"), "SHIM_WORK": str(self.work),
                     "PATH": f"{WORK / 'bin'}:{os.environ['PATH']}", **(environment or {})}
        (self.work / "fixtures").symlink_to(WORK / "fixtures")
        if terminal:
            self.code, self.log = self.drive(command, variables, hang_up)
        else:
            done = subprocess.run(command, env=variables, stdin=subprocess.DEVNULL, capture_output=True, text=True)
            self.code, self.log = done.returncode, done.stdout + done.stderr
        found = list((self.work / "home").glob("agentforge-lab-runs/*-baseline-series"))
        self.dir = found[0] if found else None
        self.result = json.loads((self.dir / "baseline.json").read_text()) if found else None
        self.rows = self.result["rows"] if found else []
        scopes = self.work / "scopes"
        self.scopes = scopes.read_text().splitlines() if scopes.exists() else []
        self.calls = [json.loads(line) for line in (self.work / "calls").read_text().splitlines()]

    def drive(self, command, variables, hang_up):
        child, terminal = pty.fork()
        if child == 0:
            os.execvpe(command[0], command, variables)
        text, pending, sent = b"", b"", False
        while True:
            try:
                data = os.read(terminal, 65536)
            except OSError:
                break
            if not data:
                break
            text += data
            *lines, pending = (pending + data).split(b"\n")
            for line in lines:
                line = line.decode().rstrip("\r")
                if hang_up and not sent and hang_up in line:
                    sent = True
                    os.killpg(child, signal.SIGHUP)
                if match := ASK.search(line):
                    self.answer(*match.groups())
        _, status = os.waitpid(child, 0)
        return os.waitstatus_to_exitcode(status), text.decode()

    def answer(self, number, phase, attempt, run_dir, window, path):
        self.asked.append((int(number), phase, int(attempt), run_dir, window))
        value = {"number": int(number), "phase": phase, "run_dir": run_dir, "verdict": "pass", "elapsed_s": 1}
        if phase == "after":
            value["host"] = {"limited": False, "reasons": []}
        if phase == "copy":
            verify = subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "verify", "--run-dir", run_dir],
                                    capture_output=True, text=True)
            value.update(json.loads(verify.stdout), mac_free_bytes=20 << 30)
        change = self.answers.get((int(number), phase), {})
        if change is None or change == "second" and attempt == "1":
            return
        value.update({} if change == "second" else change)
        value = {name: entry for name, entry in value.items() if entry != "absent"}
        with open(path + ".tmp", "w", encoding="utf-8") as file:
            json.dump(value, file)
        os.replace(path + ".tmp", path)

    def files(self, number):
        run_dir = pathlib.Path(self.rows[number - 1]["run_dir"])
        return sorted(entry.name for entry in run_dir.glob("events*"))


SCOPE = "--user --scope --quiet --collect --property=CPUWeight=100"


def driver_module():
    spec = importlib.util.spec_from_file_location("run_baseline", HERE / "run-baseline.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


KEPT = ["events.ndjson", "events.ndjson.gz"]
REMOVED = ["events-removed.json"]


class Whole(unittest.TestCase):
    def test_the_preregistered_series(self):
        series = Series(small=None)
        self.assertEqual((series.code, series.result["status"], series.result["stop_reason"]), (0, "complete", None))
        # 15 points three times, the highest rate of each form twice more, 6 bursts.
        self.assertEqual(len(series.rows), 57)
        self.assertEqual([row["number"] for row in series.rows], list(range(1, 58)))
        self.assertEqual({row["result"] for row in series.rows}, {"valid"})
        plan = [(run["rate"], run["configuration"]) for run in series.result["plan"]["first_block"]]
        self.assertEqual([(row["rate"], row["configuration"]) for row in series.rows[:45]], plan)
        self.assertEqual({form: value["highest_loss_free_rate"] for form, value in
                          series.result["table"]["forms"].items()}, {"I1": 100000, "I2": 100000, "I1-null": 100000})
        for row in series.rows:
            null = row["configuration"] == "I1-null"
            self.assertEqual(series.files(row["number"]), [] if null else REMOVED)
        self.assertIs(series.result["programs_unchanged"], True)
        self.assertFalse((series.dir / "reasons-inputs.json").exists())

    def test_what_each_kind_of_run_gets(self):
        series = Series("short", rules={"4": "slow"})
        self.assertEqual((series.code, series.result["status"], len(series.rows)), (0, "complete", 6))
        common = ["--confirm-host", os.uname().nodename, "--mode", "file-net-capacity", "--ring-bytes", "4194304",
                  "--format", "json", "--build-dir", str(series.work / "build"), "--min-free-bytes", "2147483648"]
        delivery = ["--compress-events", "--delivery", "--max-collector-bytes", "8589934592"]
        paced, burst = ["--rate", "2000", "--seconds", "10"], ["--burst-opens", "20000"]
        self.assertEqual(series.calls, [
            common + paced + ["--compress-events"], common + paced + delivery, common + paced + ["--no-event-file"],
            common + burst + ["--compress-events"], common + burst + delivery,
            common + paced + ["--compress-events", "--calculation", "1500", "--idle-loop"]])
        # Only the run with the calculation leaves the pilot's place.
        self.assertEqual(series.scopes, [f"step {SCOPE}"])
        # Copied and checked, but only a baseline removes.
        self.assertEqual([asked[0] for asked in series.asked if asked[1] == "copy"], [1, 2, 4, 5, 6])
        self.assertEqual([series.files(number) for number in (1, 2, 4, 5, 6)], [KEPT] * 5)
        # A sample of the lab inside the window of the burst, not only one every ten seconds.
        window = series.rows[3]["window"]
        samples = [json.loads(line)["utc"] for line in (series.dir / "host-lab.ndjson").read_text().splitlines()]
        self.assertTrue([utc for utc in samples if window["cpu_start"]["utc"] < utc < window["cpu_end"]["utc"]],
                        (window, samples))

    def test_the_cause_test(self):
        series = Series("cause-test", rules={"2": "noloop"}, answers={(4, "before"): None})
        self.assertEqual(series.result["plan"]["longest_possible_runs"], 40 + 8 * 2 + 8)
        runs = [(run["configuration"], run["rate"], run["loop"]) for run in series.result["plan"]["first_block"]]
        self.assertEqual(runs[:4], [("I1", 1000, False), ("I1", 1000, True), ("I1", 2500, False), ("I1", 2500, True)])
        self.assertEqual(runs[8:10], [("I1", 2500, True), ("I1", 2500, False)])
        self.assertEqual({run: runs.count(run) for run in runs}, {
            (form, rate, loop): 5 for form in ("I1", "I2") for rate in (1000, 2500) for loop in (False, True)})
        self.assertEqual(series.result["calculation_rounds"], 1500)
        self.assertEqual(series.result["loop_check"], {"takes_nothing": True, "problems": []})
        self.assertEqual([("--calculation" in call, "--idle-loop" in call) for call in series.calls],
                         [(True, False), (True, True), (True, False)])
        self.assertEqual(series.scopes, [f"check {SCOPE}"] + [f"step {SCOPE}"] * 3)
        # A record without the loop that was asked for is another run.
        self.assertEqual([row["reasons"] for row in series.rows], [[], ["record_mismatch"], []])
        self.assertEqual(series.files(1), REMOVED)

    def test_a_loop_that_takes_something(self):
        for answer, check, why in (
                ("false 1", {"takes_nothing": False, "problems": ["loader: made up"]}, "loader: made up"),
                ("false 0", {"takes_nothing": False, "problems": ["loader: made up"]}, "loader: made up"),
                ("true 1", {"takes_nothing": True, "problems": []}, "no answer"), ("none 1", None, "no answer")):
            with self.subTest(answer):
                series = Series("cause-test", environment={"SHIM_LOOP": answer})
                self.assertEqual((series.result["status"], series.rows, series.calls), ("stopped_loop", [], []))
                self.assertEqual(series.result["loop_check"], check)
                self.assertTrue(series.result["stop_reason"].endswith("other programs: " + why), series.result)
        self.assertNotIn("loop_check", Series("trial", environment={"SHIM_LOOP": "false 1"}).result)

    def test_other_rounds(self):
        series = Series("cause-test", answers={(2, "before"): None}, options=["--rounds", "3000"])
        self.assertEqual((series.result["calculation_rounds"], series.rows[0]["reasons"]), (3000, []))
        self.assertEqual(series.calls[0][series.calls[0].index("--calculation") + 1], "3000")

    def test_the_trials(self):
        series = Series("trial", rules={"1": "pacing"}, environment={"SHIM_DIRTY": "1"})
        self.assertEqual([(row["rate"], row["configuration"], row["result"]) for row in series.rows],
                         [(100000, "I1-null", "miss"), (100000, "I2", "valid"), (100000, "I1", "valid")])
        self.assertEqual((series.result["status"], series.result["changed_files"]), ("incomplete", 1))
        self.assertEqual(series.files(3), REMOVED)
        self.assertEqual((series.scopes, series.result["app_slice_controllers"]), ([], "no slice"))

    def test_the_place_of_the_other_series(self):
        driver, place = driver_module(), WORK / "subtree_control"
        self.addCleanup(place.unlink)
        ended = driver.Driver(types.SimpleNamespace(purpose="trial", build_dir="x"), {}, {}, WORK)
        with mock.patch.multiple(driver, APP_SLICE=str(place), PLACE_WAIT_S=1.2):
            place.write_text("cpuset memory pids\n")
            ended.check_place()
            self.assertEqual(ended.header["app_slice_controllers"], "cpuset memory pids")
            place.write_text("cpu memory pids\n")
            with self.assertRaises(driver.End) as found:
                ended.run()
            self.assertEqual((found.exception.status, ended.header["app_slice_controllers"]),
                             ("stopped_place", "cpu memory pids"))
            later = threading.Timer(0.3, place.write_text, ["memory pids"])
            later.start()
            ended.check_place()
            later.join()
            self.assertEqual(ended.header["app_slice_controllers"], "memory pids")
        with mock.patch.object(driver, "APP_SLICE", str(WORK)), self.assertRaises(driver.End):
            ended.check_place()  # there, but not readable as a file


class Questions(unittest.TestCase):
    def test_what_the_mac_is_asked(self):
        series = Series()
        self.assertEqual((series.code, len(series.rows)), (0, 10))
        first = series.rows[0]
        window = f"{first['window']['cpu_start']['utc']},{first['window']['cpu_end']['utc']}"
        self.assertEqual(series.asked[:3], [(1, "before", 1, str(series.dir), "none"),
                                            (1, "after", 1, first["run_dir"], window),
                                            (1, "copy", 1, first["run_dir"], "none")])
        self.assertEqual(json.loads((series.dir / "series.json").read_text())["purpose"], "baseline")

    def test_a_second_attempt_counts(self):
        series = Series(answers={(1, "before"): "second", (1, "after"): "second", (1, "copy"): "second"})
        self.assertEqual((series.result["status"], len(series.rows)), ("complete", 10))
        self.assertEqual([asked[1:3] for asked in series.asked[:6]],
                         [(phase, attempt) for phase in ("before", "after", "copy") for attempt in (1, 2)])

    def test_no_answer_before_a_run(self):
        series = Series(answers={(2, "before"): None})
        self.assertEqual((series.code, series.result["status"], len(series.rows), len(series.calls)),
                         (1, "stopped_no_answer", 1, 1))

    def test_an_answer_to_another_question(self):
        for change in ({"number": 9}, {"run_dir": "/another"}, {"phase": "copy"}, {"verdict": "yes"}):
            with self.subTest(change):
                self.assertEqual(Series(answers={(1, "before"): change}).result["status"], "stopped_no_answer")

    def test_no_answer_after_a_run_keeps_its_row(self):
        series = Series(answers={(2, "after"): None})
        self.assertEqual((series.result["status"], len(series.rows)), ("stopped_no_answer", 2))
        self.assertEqual((series.rows[1]["reasons"], series.rows[1]["clock_guard"]["verdict"]),
                         (["clock_guard", "host_limited"], "no_answer"))
        self.assertEqual(series.files(2), KEPT)

    def test_the_mac_is_not_ready(self):
        series = Series(answers={(2, "before"): {"verdict": "fail", "reason": "less than 10 GiB free"}})
        self.assertEqual((series.result["status"], len(series.calls)), ("stopped_mac", 1))
        self.assertIn("less than 10 GiB free", series.result["stop_reason"])

    def test_the_time_of_the_series(self):
        for elapsed, status, runs in ((18000, "stopped_time", 2), ("absent", "stopped_mac", 2), (True, "stopped_mac", 2),
                                      (-1, "stopped_mac", 2), (17999.9, "complete", 10)):
            with self.subTest(elapsed):
                series = Series(answers={(3, "before"): {"elapsed_s": elapsed}})
                self.assertEqual((series.result["status"], len(series.calls)), (status, runs))


class Judgement(unittest.TestCase):
    def test_reasons_and_repeats(self):
        limited = {"host": {"limited": True, "reasons": [{"rule": 1}]}}
        series = Series(rules={"1": "pacing", "2": "lossy"},
                        answers={(3, "after"): limited, (4, "after"): {"verdict": "fail"}, (5, "after"): {"host": "absent"}})
        self.assertEqual([(row["result"], row["class"], row["reasons"]) for row in series.rows[:6]],
                         [("miss", "loss_free", ["pacing"]), ("valid", "lossy", []),
                          ("invalid", "loss_free", ["host_limited"]), ("invalid", "loss_free", ["clock_guard"]),
                          ("invalid", "loss_free", ["host_limited"]), ("valid", "loss_free", [])])
        self.assertEqual(series.rows[2]["host_judgement"], limited["host"])
        self.assertEqual((series.result["status"], series.code), ("complete", 0))
        self.assertGreater(len(series.rows), 10)

    def test_the_receivers_limit(self):
        numbers = [number for number, row in enumerate(Series().rows, 1) if row["configuration"] == "I2"]
        series = Series(rules={str(numbers[0]): "limit"})
        row = series.rows[numbers[0] - 1]
        self.assertEqual((row["result"], row["reasons"], row["checks"]["failing_lines"]),
                         ("invalid", ["receiver_limit"], ["capacity"]))
        self.assertEqual(series.result["status"], "complete")
        series = Series(rules={str(numbers[0]): "setting"})
        self.assertEqual((series.result["status"], series.rows[-1]["reasons"]), ("stopped_failed", ["receiver_setting"]))

    def test_a_failed_step(self):
        for rule, status, reason in (("fail", "stopped_failed", "step_failed"), ("disk", "stopped_disk", "disk"),
                                     ("norundir", "stopped_failed", "step_failed"),
                                     ("broken", "stopped_failed", "record_unreadable")):
            with self.subTest(rule):
                series = Series(rules={"2": rule})
                self.assertEqual((series.code, series.result["status"], len(series.rows), len(series.calls)),
                                 (1, status, 2, 2))
                self.assertIn(reason, series.rows[1]["reasons"])
                self.assertNotIn((2, "copy"), [asked[:2] for asked in series.asked])

    def test_other_rounds_than_asked_for(self):
        series = Series("cause-test", rules={"1": "rounds"}, answers={(3, "before"): None})
        self.assertEqual([row["reasons"] for row in series.rows], [["record_mismatch"], []])

    def test_a_changed_program(self):
        series = Series(rules={"2": "replace"})
        self.assertIs(series.result["programs_unchanged"], False)


class Copy(unittest.TestCase):
    def test_a_copy_that_failed(self):
        series = Series(answers={(2, "copy"): {"verdict": "fail", "reason": "not as recorded: sha256"}})
        self.assertEqual((series.code, series.result["status"], len(series.calls)), (1, "stopped_copy", 2))
        self.assertIn("not as recorded: sha256", series.result["stop_reason"])
        self.assertEqual((series.files(1), series.files(2)), (REMOVED, KEPT))

    def test_no_answer_about_the_copy(self):
        series = Series(answers={(2, "copy"): None})
        self.assertEqual((series.result["status"], series.files(2)), ("stopped_no_answer", KEPT))

    def test_a_removal_that_is_refused(self):
        for change in ({"sha256": "0" * 64}, {"mac_free_bytes": (10 << 30) - 1}, {"lines": 49}):
            with self.subTest(change):
                series = Series(answers={(1, "copy"): change})
                self.assertEqual((series.result["status"], len(series.calls), series.files(1)),
                                 ("stopped_removal", 1, KEPT))


class Ends(unittest.TestCase):
    def test_a_lost_connection(self):
        series = Series(rules={"3": "hang"}, hang_up="[harness] hanging")
        self.assertEqual((series.code, series.result["status"], series.result["stop_reason"]),
                         (1, "interrupted", "signal SIGHUP"))
        self.assertEqual([series.files(number) for number in (1, 2)], [REMOVED] * 2)
        self.assertEqual((len(series.calls), series.rows[2]["result"]), (3, "failed"))
        self.assertEqual({entry["state"] for entry in series.result["table"]["unfinished"]}, {"incomplete"})

    def test_a_run_that_survives_a_lost_connection(self):
        for purpose in ("baseline", "cause-test"):
            with self.subTest(purpose):
                series = Series(purpose, rules={"2": "survives"}, hang_up="the gate is open 2")
                self.assertEqual((series.result["status"], series.result["stop_reason"]), ("interrupted", "signal SIGHUP"))
                row = series.rows[1]
                # The step ended well, and still the run does not count: nobody judged the clocks and the host.
                self.assertEqual((len(series.rows), row["step_exit"], row["class"]), (2, 0, "loss_free"))
                self.assertEqual((row["result"], row["reasons"]), ("invalid", ["clock_guard", "host_limited"]))

    def test_little_space(self):
        # One look before the series and one before each run: 1000 bytes at the third.
        series = Series(environment={"SHIM_DISK_LOW": "3"})
        self.assertEqual((series.code, series.result["status"], len(series.calls)), (1, "stopped_disk", 1))

    def test_the_room_of_the_whole_plan(self):
        driver = driver_module()
        largest = 134217728 + 6000000 * 1250 * 21 // 20 + (2 << 30)
        self.assertEqual(driver.plan_room("baseline", driver.SERIES["baseline"]), largest)
        self.assertEqual(driver.plan_room("trial", driver.SERIES["trial"]), largest)
        # Nothing is removed in the short pass: what the earlier runs wrote is still there when the last one starts.
        runs = [("I1", 60000), ("I2", 60000), ("I1", 150000)]
        series = {"runs": [{"rate": opens // 60, "opens": None, "configuration": form} for form, opens in runs],
                  "repeat": False, "seconds": 60}
        self.assertEqual(driver.plan_room("short", series),
                         60000 * 1250 * 21 // 20 + 60000 * 1250 // 20 + 134217728 + 150000 * 1250 * 21 // 20 + (2 << 30))

    def test_the_trial_of_little_space(self):
        series = Series("space", rules={"1": "filled"})
        self.assertEqual((series.code, series.result["status"], len(series.calls)), (0, "stopped_disk", 1))
        need = int(subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "need", "--opens", "20000"],
                                  capture_output=True, text=True, check=True).stdout)
        minimum = series.calls[0][series.calls[0].index("--min-free-bytes") + 1]
        self.assertEqual(int(minimum), 12884901888 - need - (64 << 20))
        self.assertFalse((series.dir / "filler").exists())
        # One that does not stop has not shown it.
        self.assertEqual(Series("space").code, 1)

    def test_no_sampler_is_left(self):
        series = Series(answers={(1, "before"): None})
        found = subprocess.run(["pgrep", "-f", f"sample --out-dir {series.dir}"], capture_output=True, text=True)
        self.assertEqual(found.stdout, "")


class Refusals(unittest.TestCase):
    def test_an_export_program_of_an_earlier_run(self):
        program = "/build/receiver/forge-sensor-receiver-export"
        left = subprocess.Popen([program, "60"], executable=shutil.which("sleep"))
        try:
            series = Series("trial")
            self.assertEqual((series.code, series.dir, series.calls), (2, None, []))
            self.assertIn(f"{left.pid} {program} 60", series.log)
            self.assertIsNone(left.poll(), "it is named, not ended")
        finally:
            left.kill()
            left.wait()

    def test_refusals(self):
        for text, arguments in (("needs a clean checkout", {"environment": {"SHIM_DIRTY": "1"}}),
                                ("hostname", {"options": ["--confirm-host", "another"]}),
                                ("a program is missing", {"options": ["--build-dir", "/nowhere"]}),
                                ("bytes free on the lab, there are 1000", {"environment": {"SHIM_DISK_LOW": "1"}}),
                                ("only the cause test may", {"options": ["--rounds", "3000"]}),
                                ("interactive terminal", {"terminal": False})):
            with self.subTest(text):
                series = Series(**arguments)
                self.assertEqual((series.code, series.dir, series.calls), (2, None, []))
                self.assertIn(text, series.log)


if __name__ == "__main__":
    unittest.main()
