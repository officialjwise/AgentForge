#!/usr/bin/env python3
"""Tests of the repeated measurement: h0-repeat.py, h0-repeat-build.py, h0-repeat-start.py and h0-repeat-final.py.
Real: the records of all 27 steps of 8 December, the rules, event-file.py, a pseudo-terminal. Stand-ins: the step,
the Mac's answers, uname, df, git, cmake, objcopy and ssh. Nothing is measured. Run through h0-repeat.test.sh, one
class per scenario."""

import hashlib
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
import types
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
SWEEP = HERE / "../../../../docs/evidence/phase-1d/lab-runs/capacity-corrected-60fb75a"
H0 = SWEEP / "20261208T163903Z-file-net-capacity"
ASK = re.compile(r"\[baseline-ask\] number=(\d+) phase=(before|after|copy) attempt=(\d) run_dir=(\S+) "
                 r"window=(\S+) answer=(\S+)")
PROGRAMS = ("linux/forge_sensor_smoke", "linux/af_lab_workload", "forge_sensor_lab_check")
KEPT = [*(f"native/forge-sensor/{name}" for name in PROGRAMS), "CMakeCache.txt", "compile_commands.json", "build.log"]
STEP = r'''
import datetime, json, os, pathlib, shutil, sys
work, h0 = pathlib.Path(os.environ["SHIM_WORK"]), pathlib.Path(os.environ["SHIM_H0"])
assert os.isatty(0), "no terminal"
with open(work / "calls", "a") as calls:
    calls.write(json.dumps(sys.argv[1:]) + "\n")
number = len((work / "calls").read_text().splitlines())
options = dict(zip(sys.argv[2::2], sys.argv[3::2]))
code = "A" if "h0-60fb75a" in sys.argv[1] else "B"
rule = json.loads((work / "rules").read_text()).get(str(number), "")
stamp = (datetime.datetime(2027, 1, 2) + datetime.timedelta(seconds=number)).strftime("%Y%m%dT%H%M%SZ")
run = pathlib.Path(os.path.realpath(os.environ["HOME"])) / "agentforge-lab-runs" / f"{stamp}-file-net-capacity"
run.mkdir()
print(f"[harness] run directory: {run}", flush=True)
if rule == "norecord":
    sys.exit(1)
for name in ("loader-cpu-start.txt", "loader-cpu-end.txt", "capacity-workload.json"):
    shutil.copyfile(h0 / name, run / name)
step = json.loads((h0 / "capacity-step.json").read_text())
accepted = 40 if code == "A" else 60 if rule != "same" else 40
step["commit"] = {"A": "60fb75ad69f71c920d98cf41b1d8c6edaf8db72f", "B": "ca951cc01a7fc75ded3668a8513d2840ec71c213"}[code]
step.update(records_numbered_by_kernel="100", records_accepted_by_sink=str(accepted), queue_dropped=str(100 - accepted))
step["sensor_counters"]["pipeline"].update(queue_dropped=str(100 - accepted), sink_accepted=str(accepted))
lines = accepted - (rule == "line")
if rule == "pacing":
    load = json.loads((run / "capacity-workload.json").read_text())
    load["opens"] -= 1000
    (run / "capacity-workload.json").write_text(json.dumps(load))
if rule == "detach":
    step["detach"]["ok"] = False
if rule == "replace":
    program = pathlib.Path(options["--build-dir"]) / "native/forge-sensor/linux/af_lab_workload"
    program.write_text("another program")
if rule != "noevents":
    (run / "events.ndjson").write_text("".join(json.dumps({"event": n}) + "\n" for n in range(lines)))
(run / "capacity-step.json").write_text(json.dumps(step))
sys.exit(1 if rule in ("fail", "detach") else 0)
'''
GIT = '''#!/bin/sh
[ -z "${SHIM_GIT_DIRTY:-}" ] || case "$*" in *"$SHIM_GIT_DIRTY"*status*) echo "?? file"; exit 0 ;; esac
case "$*" in
  *cat-file*) exit "${SHIM_NO_COMMIT:-0}" ;;
  *clone*) for last; do :; done; mkdir -p "$last" ;;
  *h0-60fb75a*rev-parse*) echo 60fb75ad69f71c920d98cf41b1d8c6edaf8db72f ;;
  *h0-ca951cc*rev-parse*) echo ca951cc01a7fc75ded3668a8513d2840ec71c213 ;;
  *rev-parse*) echo 0123456789abcdef0123456789abcdef01234567 ;;
esac
echo "$*" >>"$SHIM_WORK/git"
'''
CMAKE = r'''#!/usr/bin/env python3
import os, pathlib, sys
arguments = sys.argv[1:]
with open(pathlib.Path(os.environ["SHIM_WORK"]) / "cmake", "a") as log:
    log.write(" ".join(arguments) + f" VCPKG={os.environ.get('VCPKG_FORCE_SYSTEM_BINARIES')}\n")
print("cmake says", arguments[0])
if arguments[0] == "--preset":
    out = pathlib.Path(arguments[arguments.index("-B") + 1])
    kind = os.environ.get("SHIM_TYPE") or arguments[-1].split("=")[1]
    (out / "CMakeCache.txt").write_text(f"//x\nCMAKE_BUILD_TYPE:STRING={kind}\n")
    (out / "compile_commands.json").write_text("[]")
    (out / "vcpkg_installed" / "lib").mkdir(parents=True)
    (out / "vcpkg_installed" / "lib" / "a.a").write_text("library")
    (out / "outside").symlink_to(os.environ["SHIM_WORK"] + "/precious")
else:
    if os.environ.get("SHIM_BUILD_FAILS"):
        sys.exit(1)
    out = pathlib.Path(arguments[1]) / "native/forge-sensor"
    (out / "linux").mkdir(parents=True)
    for name in arguments[arguments.index("--target") + 1:]:
        place = out if name == "forge_sensor_lab_check" else out / "linux"
        (place / name).write_text(f"{name} code\n{out}\n")
        (place / f"{name}.o").write_text("object")
'''
# "Machine code" is the first line of a stand-in program.
OBJCOPY = '#!/bin/sh\nhead -n 1 "$4" >"$5"\n'


def setUpModule():
    global WORK, LAB
    WORK = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="h0-repeat-test.")))
    LAB = WORK / "lab"
    LAB.mkdir()
    (WORK / "bin").mkdir()
    for name in HERE.glob("*.py"):
        if not name.name.endswith(".test.py"):
            shutil.copy(name, LAB)
    change(LAB / "h0-repeat.py", "PAUSE_S = 20", "PAUSE_S = 0.05")
    shims = {"uname": '#!/bin/sh\n[ "$1" = -s ] && echo Linux || echo test\n', "git": GIT, "cmake": CMAKE,
             "objcopy": OBJCOPY, "df": '#!/bin/sh\necho Avail\necho "${SHIM_FREE:-12884901888}"\n', "jq": "#!/bin/sh\n"}
    for name, text in shims.items():
        (WORK / "bin" / name).write_text(text)
        (WORK / "bin" / name).chmod(0o755)


def tearDownModule():
    shutil.rmtree(WORK)


def change(path, old, new):
    text = path.read_text(encoding="utf-8")
    assert text.count(old) == 1, (path, old)
    path.write_text(text.replace(old, new), encoding="utf-8")


def load_module(name, place=HERE):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), place / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def digest(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


repeat = load_module("h0-repeat")
A, B = (repeat.CODE[code][0] for code in "AB")


def row(run, accepted, result="valid", numbered=1000):
    return {**run, "result": result, "figures": {"accepted": accepted, "numbered": numbered, "share": accepted / numbered,
                                                 "consumer_ns_per_record": 100, "bytes_per_event": 1000.0}}


def series_rows(changes, a=400, numbered=100000, release=None):
    """Rows of a whole series; changes are B's records against 100 * a of A, for the six Debug pairs."""
    result = []
    for pair in range(1, 10):
        b = changes[pair - 1] if pair <= 6 else (release or 400)
        result += [row(run, 100 * a if run["code"] == "A" else 100 * b, numbered=numbered)
                   for run in repeat.runs_of(pair, 1)]
    return result


class Order(unittest.TestCase):
    def play(self, bad=()):
        """The runs of a series in which the runs with these numbers do not count."""
        rows = []
        while (run := repeat.next_run(rows)) is not None:
            rows.append(row(run, 400, "invalid" if len(rows) + 1 in bad else "valid"))
            self.assertLess(len(rows), 40)
        return rows

    @staticmethod
    def short(rows):
        return " ".join(f"{each['pair']}{each['code']}" + "'" * (each["attempt"] - 1) for each in rows)

    def test_the_planned_order(self):
        rows = self.play()
        self.assertEqual(self.short(rows), "1A 1B 2B 2A 3B 3A 4A 4B 5A 5B 6B 6A 7A 7B 8B 8A 9A 9B")
        self.assertEqual([each["build"] for each in rows], ["debug"] * 12 + ["release"] * 6)
        self.assertEqual(repeat.missing_pairs(rows), [])

    def test_a_whole_pair_is_repeated_at_the_end(self):
        self.assertTrue(self.short(self.play(bad=[4])).endswith("9A 9B 2B' 2A'"))
        self.assertTrue(self.short(self.play(bad=[3, 4])).endswith("9A 9B 2B' 2A'"))
        self.assertEqual(len(self.play(bad=[4])), 20)

    def test_two_pairs_at_most_and_debug_first(self):
        rows = self.play(bad=[1, 13, 15])
        self.assertTrue(self.short(rows).endswith("9B 1A' 1B' 7A' 7B'"), self.short(rows))
        self.assertEqual(repeat.missing_pairs(rows), [8])
        # The pair with fewer attempts goes first; a pair that failed again gets what is left.
        self.assertTrue(self.short(self.play(bad=[1, 13, 19])).endswith("9B 1A' 1B' 7A' 7B'"))
        rows = self.play(bad=[1, 19, 21])
        self.assertTrue(self.short(rows).endswith("9B 1A' 1B' 1A'' 1B''"), self.short(rows))
        self.assertEqual((len(rows), repeat.missing_pairs(rows)), (22, [1]))

    def test_the_plan_of_the_command(self):
        done = subprocess.run([sys.executable, "-B", "-I", str(HERE / "h0-repeat.py"), "--plan"], capture_output=True,
                              text=True, check=True)
        self.assertEqual(json.loads(done.stdout), {
            "pairs": [["debug", order] for order in ("AB", "BA", "BA", "AB", "AB", "BA")]
            + [["release", order] for order in ("AB", "BA", "AB")],
            "rate": 20000, "seconds": 30, "ring_bytes": 4194304, "pause_s": 20, "tolerance_ppm": 1000,
            "repeated_pairs_at_most": 2, "limit": 0.05, "nearly_all": 0.95, "owner_decision": "DEC-1D-329, DEC-1D-333",
            "code": {"A": "60fb75ad69f71c920d98cf41b1d8c6edaf8db72f", "B": "ca951cc01a7fc75ded3668a8513d2840ec71c213"}})


class Verdict(unittest.TestCase):
    def verdict(self, changes, **options):
        return repeat.answer(series_rows(changes, **options), "debug")

    def test_improves_and_worsens(self):
        for changes, expected in (([420] * 6, "improves"), ([401, 401, 420, 420, 500, 500], "improves"),
                                  ([380] * 6, "worsens"), ([399, 399, 380, 380, 300, 300], "worsens")):
            found = self.verdict(changes)
            self.assertEqual((found["verdict"], found["valid_pairs"]), (expected, 6), changes)

    def test_the_same_sign_in_all_six(self):
        for changes in ([399, 500, 500, 500, 500, 500], [400, 500, 500, 500, 500, 500],
                        [401, 300, 300, 300, 300, 300], [400, 300, 300, 300, 300, 300]):
            self.assertEqual(self.verdict(changes)["verdict"], "no clear answer", changes)

    def test_maintains_is_within_the_limit(self):
        for changes, expected in (([400] * 6, "maintains"), ([380, 420, 400, 400, 400, 400], "maintains"),
                                  ([401, 401, 401, 419, 419, 419], "maintains"),
                                  ([399, 399, 399, 381, 381, 381], "maintains"),
                                  ([379, 400, 400, 400, 400, 400], "no clear answer"),
                                  ([421, 400, 400, 400, 400, 400], "no clear answer"),
                                  ([401, 401, 401, 419, 419, 500], "no clear answer")):
            self.assertEqual(self.verdict(changes)["verdict"], expected, changes)

    def test_the_limit_is_exact(self):
        rows = series_rows([420] * 6)
        for each in rows:
            if each["code"] == "B" and each["pair"] <= 6:
                each["figures"]["accepted"] = 41999
        self.assertEqual(repeat.answer(rows, "debug")["verdict"], "maintains")

    def test_nearly_all_stored_gives_no_verdict(self):
        found = self.verdict([1000] * 6, a=950)
        self.assertEqual((found["verdict"], found["text"]),
                         (None, "both store at least 95 %; loss does not tell them apart"))
        self.assertEqual(found["values"][0]["consumer_ns_per_record_A"], 100)
        self.assertEqual(self.verdict([1000] * 6, a=949)["verdict"], "improves")
        self.assertEqual(self.verdict([949] * 6, a=1000)["verdict"], "worsens")

    def test_every_value_is_shown(self):
        found = self.verdict([420, 380, 400, 440, 400, 400])
        self.assertEqual([round(each["change"], 6) for each in found["values"]], [0.05, -0.05, 0, 0.1, 0, 0])
        self.assertEqual((found["smallest"], found["largest"], found["median"]), (-0.05, 0.1, 0))
        self.assertEqual(found["median_share"], {"A": 0.4, "B": 0.4})

    def test_release_is_a_reference(self):
        found = repeat.answer(series_rows([400] * 6, release=800), "release")
        self.assertEqual((found["verdict"], found["text"], found["median"]), (None, "reference only, no verdict", 1.0))

    def test_a_missing_pair_gives_no_verdict(self):
        rows = series_rows([420] * 6)
        rows[5]["result"] = "invalid"
        found = repeat.answer(rows, "debug")
        self.assertEqual((found["verdict"], found["valid_pairs"], found["text"]),
                         (None, 5, "incomplete: 5 of 6 pairs count"))
        # A series that was cut off inside the repeat: one run is not a pair.
        found = repeat.answer([*rows, row(repeat.runs_of(3, 2)[0], 40000, numbered=100000)], "debug")
        self.assertEqual((found["verdict"], found["valid_pairs"]), (None, 5))
        # Its repeat counts, with both runs of the repeat and neither of the first try.
        rows += [row(run, 40000 if run["code"] == "A" else 43000, numbered=100000) for run in repeat.runs_of(3, 2)]
        found = repeat.answer(rows, "debug")
        self.assertEqual((found["verdict"], round(found["largest"], 6)), ("improves", 0.075))


class Records(unittest.TestCase):
    def run_dir(self, **changes):
        place = pathlib.Path(tempfile.mkdtemp(dir=WORK))
        for name in ("capacity-step.json", "capacity-workload.json", "loader-cpu-start.txt", "loader-cpu-end.txt"):
            shutil.copyfile(H0 / name, place / name)
        for name, function in changes.items():
            path = place / f"capacity-{name}.json"
            value = json.loads(path.read_text())
            function(value)
            path.write_text(json.dumps(value))
        return place

    def reasons(self, status=0, commit=A, **changes):
        return repeat.judge(str(self.run_dir(**changes)), status, commit)[1]

    def test_all_steps_of_8_december_add_up(self):
        steps = sorted(SWEEP.glob("*-file-net-capacity/capacity-step.json"))
        self.assertEqual(len(steps), 27)
        self.assertEqual({repeat.unaccounted(json.loads(step.read_text())) for step in steps}, {0})

    def test_h0_itself(self):
        figures, reasons = repeat.judge(str(self.run_dir()), 0, A)
        self.assertEqual(reasons, [])
        self.assertEqual((figures["numbered"], figures["accepted"], figures["queue_dropped"], figures["lost_in_kernel"]),
                         (600042, 243607, 356435, 0))
        # The consumer is the second thread: 28.65 s for 243,607 records.
        self.assertEqual(figures["consumer_ns_per_record"], round(28.65e9 / 243607))
        # The old script's flag is null and the generator's own is false; the counts say that the rate was met.
        self.assertIs(figures["generator"]["met_requested_rate"], False)

    def test_what_does_not_count(self):
        def counters(step):
            step["sensor_counters"]["pipeline"]["queue_dropped"] = "356434"
        cases = {"counts": {"step": counters}, "not_as_asked": {"step": lambda step: step.update(ring_bytes=1048576)},
                 "detach": {"step": lambda step: step["detach"].update(ok=False)},
                 "pacing": {"workload": lambda load: load.update(opens=599399)}}
        for reason, changes in cases.items():
            self.assertEqual(self.reasons(**changes), [reason])
        self.assertEqual(self.reasons(step=lambda step: step.update(reconciliation_ok=False)), ["counts"])
        self.assertEqual(self.reasons(step=lambda step: step["sensor_counters"].pop("undelivered_at_stop")), ["counts"])
        self.assertEqual(self.reasons(status=1), ["step_failed"])
        self.assertEqual(self.reasons(commit=B), ["not_as_asked"])
        for name in ("requested_rate_per_second", "requested_seconds", "burst_opens"):
            self.assertEqual(self.reasons(step=lambda step, name=name: step.update({name: 7})), ["not_as_asked"])
        self.assertEqual(self.reasons(step=lambda step: step.update(format="pretty")), ["not_as_asked"])

    def test_the_rate_from_the_counts(self):
        load = {"opens": 600000, "failed": 0, "elapsed_ns": 30 * 10**9}
        for changes, expected in (({}, True), ({"opens": 599400}, True), ({"opens": 599399}, False),
                                  ({"elapsed_ns": 30030030030}, True), ({"elapsed_ns": 30030030031}, False),
                                  ({"opens": 300000, "elapsed_ns": 15 * 10**9}, False),
                                  ({"failed": 1}, None), ({"opens": None}, None), ({"elapsed_ns": 0}, None),
                                  ({"met_requested_rate": False}, True), ({"met_requested_rate": None}, True)):
            self.assertIs(repeat.met_rate({**load, **changes}), expected, changes)

    def test_records_that_cannot_be_read(self):
        place = self.run_dir()
        (place / "capacity-step.json").write_text("{")
        self.assertEqual(repeat.judge(str(place), 0, A), (None, ["record_unreadable"]))
        self.assertEqual(repeat.judge(None, 1, A), (None, ["step_failed", "record_unreadable"]))
        place = self.run_dir()
        (place / "loader-cpu-end.txt").write_text("1 a 2 3\n")
        self.assertIsNone(repeat.judge(str(place), 0, A)[0]["consumer_ns_per_record"])

    def test_the_window_is_when_the_files_were_written(self):
        place = self.run_dir()
        os.utime(place / "loader-cpu-start.txt", (1000000000, 1000000000))
        os.utime(place / "loader-cpu-end.txt", (1000000032.5, 1000000032.5))
        self.assertEqual(repeat.window(str(place)), {
            "cpu_start": {"utc": "2001-09-09T01:46:40.000000Z"}, "drain_end": {"utc": "2001-09-09T01:47:12.500000Z"},
            "cpu_end": {"utc": "2001-09-09T01:47:12.500000Z"}})
        (place / "loader-cpu-end.txt").unlink()
        self.assertIsNone(repeat.window(str(place)))


def make_builds(home):
    """Both checkouts with the stand-in step, and four cleaned builds."""
    for code, (_, name) in repeat.CODE.items():
        lab = home / name / "native/forge-sensor/tests/lab"
        lab.mkdir(parents=True)
        (lab / "run-file-net.sh").write_text('exec python3 -I "$SHIM_WORK/step.py" "$0" "$@"\n')
        for build in repeat.BUILDS.values():
            for kept in KEPT:
                path = home / name / build / kept
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(f"{code} {build} {kept}")
            (home / name / build / "digests.sha256").write_text("".join(
                f"{digest(home / name / build / kept)}  {kept}\n" for kept in KEPT))


class Lab:
    """One series: its result, its rows, and what the stand-ins saw."""

    def __init__(self, rules=None, answers=None, environment=None, lab=None, hang_up=None, spoil=None):
        self.work = pathlib.Path(tempfile.mkdtemp(dir=WORK, prefix="case."))
        self.answers, self.asked, self.hang_up = answers or {}, [], hang_up
        home = self.work / "home"
        home.mkdir()
        make_builds(home)
        (self.work / "calls").touch()
        (self.work / "rules").write_text(json.dumps(rules or {}))
        (self.work / "step.py").write_text(STEP)
        if spoil is not None:
            spoil(home)
        self.command = [sys.executable, "-B", "-I", str((lab or LAB) / "h0-repeat.py")]
        self.variables = {**os.environ, "HOME": str(home), "SHIM_WORK": str(self.work), "SHIM_H0": str(H0.resolve()),
                          "PATH": f"{WORK / 'bin'}:{os.environ['PATH']}", **(environment or {})}
        self.code, self.log = self.drive([*self.command, "--confirm-host", self.host(), "--mac-timeout-s", "0.6",
                                          "--copy-timeout-s", "0.6"])
        found = list(home.glob("agentforge-lab-runs/*-h0-repeat-series"))
        self.dir = found[0] if found else None
        self.result = json.loads((self.dir / "h0-repeat.json").read_text()) if found else None
        self.rows = self.result["rows"] if found else []
        self.calls = [json.loads(line) for line in (self.work / "calls").read_text().splitlines()]

    @staticmethod
    def host():
        return subprocess.run(["hostname"], capture_output=True, text=True, check=True).stdout.strip()

    def drive(self, command):
        child, terminal = pty.fork()
        if child == 0:
            os.execvpe(command[0], command, self.variables)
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
                if self.hang_up and not sent and self.hang_up in line:
                    sent = True
                    os.killpg(child, signal.SIGHUP)
                if match := ASK.search(line):
                    self.answer(*match.groups())
        _, status = os.waitpid(child, 0)
        return os.waitstatus_to_exitcode(status), text.decode()

    def answer(self, number, phase, attempt, run_dir, window, path):
        self.asked.append((int(number), phase, int(attempt), window))
        value = {"number": int(number), "phase": phase, "run_dir": run_dir, "verdict": "pass", "elapsed_s": 1}
        if phase == "after":
            value["host"] = {"limited": False, "reasons": []}
        if phase == "copy":
            verify = subprocess.run([sys.executable, "-B", "-I", str(HERE / "event-file.py"), "verify", "--run-dir", run_dir],
                                    capture_output=True, text=True)
            value.update(json.loads(verify.stdout), mac_free_bytes=20 << 30)
        new = self.answers.get((int(number), phase), {})
        if new is None:
            return
        with open(path + ".tmp", "w", encoding="utf-8") as file:
            json.dump({**value, **new}, file)
        os.replace(path + ".tmp", path)

    def files(self, number):
        return sorted(entry.name for entry in pathlib.Path(self.rows[number - 1]["run_dir"]).glob("events*"))


REMOVED, STAYS = ["events-removed.json"], ["events.ndjson", "events.ndjson.gz"]


class Series(unittest.TestCase):
    def test_the_whole_series(self):
        lab = Lab()
        self.assertEqual((lab.code, lab.result["status"], lab.result["stop_reason"]), (0, "complete", None), lab.log)
        self.assertEqual("".join(each["code"] for each in lab.rows), "ABBABAABABBAABBAAB")
        self.assertEqual({each["result"] for each in lab.rows}, {"valid"})
        home = lab.work / "home"
        for call, each in zip(lab.calls, lab.rows, strict=True):
            place = home / repeat.CODE[each["code"]][1]
            self.assertEqual(call, [
                str(place / "native/forge-sensor/tests/lab/run-file-net.sh"), "--confirm-host", lab.host(), "--mode",
                "file-net-capacity", "--build-dir", str(place / repeat.BUILDS[each["build"]]), "--ring-bytes", "4194304",
                "--format", "json", "--rate", "20000", "--seconds", "30"])
        self.assertEqual([lab.files(number) for number in range(1, 19)], [REMOVED] * 18)
        self.assertEqual([asked[:2] for asked in lab.asked], [
            (number, phase) for number in range(1, 19) for phase in ("before", "after", "copy")])
        self.assertRegex(lab.asked[1][3], r"^\S+Z,\S+Z$")
        self.assertEqual((lab.result["answers"]["debug"]["verdict"], lab.result["answers"]["debug"]["median"]),
                         ("improves", 0.5))
        self.assertIsNone(lab.result["answers"]["release"]["verdict"])
        self.assertIs(lab.result["programs_unchanged"], True)

    def test_a_run_that_does_not_count(self):
        lab = Lab(rules={"4": "pacing"}, answers={(13, "after"): {"host": {"limited": True, "reasons": []}}})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (0, "complete", 22), lab.log)
        self.assertEqual([lab.rows[number - 1]["reasons"] for number in (3, 4, 13, 14)],
                         [[], ["pacing"], ["host_limited"], []])
        self.assertEqual([(each["pair"], each["attempt"], each["code"]) for each in lab.rows[18:]],
                         [(2, 2, "B"), (2, 2, "A"), (7, 2, "A"), (7, 2, "B")])
        # Its event file leaves the lab like every other one, and its row stays.
        self.assertEqual(lab.files(4), REMOVED)

    def test_too_many_that_do_not_count(self):
        lab = Lab(rules={"1": "pacing", "3": "pacing", "5": "pacing"})
        self.assertEqual((lab.code, lab.result["status"], lab.result["stop_reason"], len(lab.rows)),
                         (1, "incomplete", "no valid runs for pair 3", 22))
        self.assertIsNone(lab.result["answers"]["debug"]["verdict"])

    def test_the_lines_must_be_the_accepted_records(self):
        lab = Lab(rules={"2": "line"})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (1, "stopped_lines", 2))
        self.assertIn("59 lines in the event file, 60 records accepted", lab.result["stop_reason"])
        self.assertEqual((lab.files(1), lab.files(2)), (REMOVED, STAYS))
        self.assertNotIn((2, "copy"), [asked[:2] for asked in lab.asked])

    def test_the_clocks_after_a_run(self):
        lab = Lab(answers={(2, "after"): {"verdict": "fail", "reason": "made up"}})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (0, "complete", 20), lab.log)
        self.assertEqual([(each["result"], each["reasons"]) for each in lab.rows[:3]],
                         [("valid", []), ("invalid", ["clock_guard"]), ("valid", [])])
        self.assertEqual([(each["pair"], each["attempt"], each["code"]) for each in lab.rows[18:]],
                         [(1, 2, "A"), (1, 2, "B")])

    def test_the_copy(self):
        for wrong, status in (({"verdict": "fail", "reason": "made up"}, "stopped_copy"), (None, "stopped_no_answer"),
                              ({"gz_sha256": "0" * 64}, "stopped_removal"),
                              ({"mac_free_bytes": (10 << 30) - 1}, "stopped_removal")):
            lab = Lab(answers={(2, "copy"): wrong})
            self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (1, status, 2), wrong)
            self.assertEqual(lab.files(2), STAYS)

    def test_a_failed_detach_ends_it(self):
        lab = Lab(rules={"3": "detach"})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (1, "stopped_detach", 3))
        self.assertEqual(lab.rows[2]["reasons"], ["step_failed", "detach"])

    def test_a_step_without_records(self):
        lab = Lab(rules={"2": "norecord", "3": "noevents"})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (0, "complete", 22), lab.log)
        self.assertEqual(lab.rows[1]["reasons"], ["step_failed", "record_unreadable", "no_event_file"])
        self.assertEqual(lab.rows[2]["reasons"], ["no_event_file"])
        self.assertEqual(lab.asked[4][3], "none")

    def test_the_mac_and_the_space(self):
        lab = Lab(answers={(2, "before"): {"verdict": "fail", "reason": "made up"}})
        self.assertEqual((lab.code, lab.result["status"], len(lab.rows)), (1, "stopped_mac", 1))
        lab = Lab(answers={(1, "after"): None})
        self.assertEqual((lab.code, lab.result["status"], lab.files(1)), (1, "stopped_no_answer", STAYS))
        # 600,000 events at their longest with the packed copy, the small files, and 2 GiB beside them.
        need = 750000000 * 21 // 20 + (128 << 20) + (2 << 30)
        lab = Lab(environment={"SHIM_FREE": str(need - 1)})
        self.assertEqual((lab.code, lab.result["status"], len(lab.calls)), (1, "stopped_disk", 0))

    def test_a_hang_up_and_a_changed_program(self):
        lab = Lab(hang_up="run 2: pair 1")
        self.assertEqual((lab.code, lab.result["status"]), (1, "interrupted"))
        self.assertLess(len(lab.rows), 4)
        lab = Lab(rules={"18": "replace"})
        self.assertEqual((lab.code, lab.result["programs_unchanged"]), (0, False))

    def test_what_is_refused(self):
        def program(home):
            (home / "src/h0-ca951cc/build/linux-int-release/native/forge-sensor/linux/af_lab_workload").write_text("x")

        def missing(home):
            (home / "src/h0-60fb75a/build/linux-integration/digests.sha256").unlink()
        for options, text in (({"spoil": program}, "not the recorded one"), ({"spoil": missing}, "not the recorded one"),
                              ({"environment": {"SHIM_GIT_DIRTY": "h0-ca951cc"}}, "is not a clean checkout"),
                              ({"environment": {"SHIM_GIT_DIRTY": str(LAB)}}, "needs a clean checkout")):
            lab = Lab(**options)
            self.assertEqual((lab.code, lab.dir, lab.calls), (2, None, []))
            self.assertIn(text, lab.log)

    def test_nothing_without_the_owners_decision(self):
        place = pathlib.Path(tempfile.mkdtemp(dir=WORK)) / "lab"
        shutil.copytree(LAB, place)
        change(place / "h0-repeat.py", 'OWNER_DECISION = "DEC-1D-329, DEC-1D-333"', "OWNER_DECISION = None")
        lab = Lab(lab=place)
        self.assertEqual((lab.code, lab.dir, lab.calls), (2, None, []))
        self.assertIn("the owner has not decided", lab.log)

    def test_ready_starts_nothing(self):
        lab = Lab(environment={"SHIM_FREE": "0"})
        done = subprocess.run([*lab.command, "--ready"], env=lab.variables, stdin=subprocess.DEVNULL, capture_output=True,
                              text=True)
        self.assertEqual((done.returncode, lab.calls), (0, []), done.stderr)
        done = subprocess.run([*lab.command, "--ready"], env={**lab.variables, "SHIM_GIT_DIRTY": "h0-60fb75a"},
                              stdin=subprocess.DEVNULL, capture_output=True, text=True)
        self.assertEqual(done.returncode, 2)


class Build(unittest.TestCase):
    def setUp(self):
        self.work = pathlib.Path(tempfile.mkdtemp(dir=WORK, prefix="build."))
        self.home = self.work / "home"
        (self.work / "precious").mkdir(parents=True)
        (self.work / "precious" / "file").write_text("stays")
        self.home.mkdir()
        self.variables = {**os.environ, "HOME": str(self.home), "SHIM_WORK": str(self.work),
                          "PATH": f"{WORK / 'bin'}:{os.environ['PATH']}"}

    def call(self, *arguments, lab=None, user=os.getuid(), **environment):
        code = f"import os, runpy, sys, types; os.uname = lambda: types.SimpleNamespace(sysname='Linux'); " \
               f"os.getuid = lambda: {user}; " \
               f"sys.argv = {['h0-repeat-build.py', *arguments]!r}; " \
               f"runpy.run_path({str((lab or LAB) / 'h0-repeat-build.py')!r}, run_name='__main__')"
        done = subprocess.run([sys.executable, "-B", "-I", "-c", code], env={**self.variables, **environment},
                              stdin=subprocess.DEVNULL, capture_output=True, text=True)
        self.said = done.stdout + done.stderr
        return done.returncode

    def sources(self):
        self.assertEqual(self.call("sources", "--from", str(self.work / "origin")), 0, self.said)
        for _, name in repeat.CODE.values():
            (self.home / name / "scripts").mkdir()
            (self.home / name / "scripts/verify-ebpf-env.sh").write_text('mkdir -p "$3" && echo x >"$3/vmlinux.h"\n')

    def place(self, code="A", build="debug"):
        return self.home / repeat.CODE[code][1] / repeat.BUILDS[build]

    def files(self, code="A", build="debug"):
        place = self.place(code, build)
        return sorted(str(path.relative_to(place)) for path in place.rglob("*") if not path.is_dir() or path.is_symlink())

    def clean(self, code="A", build="debug", copied=None, **options):
        return self.call("clean", "--code", code, "--build", build, "--copied",
                         copied or digest(self.place(code, build) / "digests.sha256"), **options)

    def test_the_paths_have_the_old_lengths(self):
        self.assertEqual({len(name) for _, name in repeat.CODE.values()}, {len("src/AgentForge")})
        self.assertEqual({len(name) for name in repeat.BUILDS.values()}, {len("build/linux-integration")})

    def test_the_checkouts(self):
        self.sources()
        calls = (self.work / "git").read_text()
        for commit, name in repeat.CODE.values():
            self.assertIn(f"clone -q --shared --no-checkout {self.work / 'origin'} {self.home / name}\n", calls)
            self.assertIn(f"-C {self.home / name} checkout -q --detach {commit}\n", calls)
        self.assertEqual(self.call("sources", "--from", str(self.work / "origin")), 1)
        self.assertIn("is there already", self.said)

    def test_a_commit_that_is_not_there(self):
        self.assertEqual(self.call("sources", "--from", str(self.work / "origin"), SHIM_NO_COMMIT="1"), 1)
        self.assertFalse((self.home / "src").exists())

    def test_one_build_and_its_cleaning(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "release"), 0, self.said)
        place = self.place("A", "release")
        self.assertEqual((self.work / "cmake").read_text().splitlines(), [
            f"--preset linux-integration -B {place} -DCMAKE_BUILD_TYPE=Release VCPKG=1",
            f"--build {place} --parallel 1 --target forge_sensor_smoke af_lab_workload forge_sensor_lab_check VCPKG=1"])
        self.assertIn("cmake says --build", (place / "build.log").read_text())
        self.assertTrue((place / "generated/vmlinux.h").exists())
        self.assertEqual([line.split("  ")[1] for line in (place / "digests.sha256").read_text().splitlines()], KEPT)
        # The next build waits for the cleaning.
        self.assertEqual(self.call("make", "--code", "B", "--build", "debug"), 1)
        self.assertIn("is not cleaned yet", self.said)
        before = {name: digest(place / name) for name in KEPT}
        self.assertEqual(self.clean("A", "release"), 0, self.said)
        self.assertEqual(self.files("A", "release"), sorted([*KEPT, "digests.sha256"]))
        self.assertEqual({name: digest(place / name) for name in KEPT}, before)
        self.assertEqual((self.work / "precious" / "file").read_text(), "stays")
        self.assertEqual(self.call("make", "--code", "B", "--build", "debug"), 0, self.said)

    def test_what_is_not_cleaned(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        files = self.files()
        self.assertEqual(self.clean(copied="0" * 64), 1)
        program, text = self.place() / KEPT[0], (self.place() / KEPT[0]).read_text()
        program.write_text("another")
        self.assertEqual(self.clean(), 1)
        program.write_text(text)
        entries = self.place() / "digests.sha256"
        whole = entries.read_text()
        entries.write_text("".join(whole.splitlines(keepends=True)[1:]))
        self.assertEqual(self.clean(), 1)
        entries.write_text(whole)
        place = pathlib.Path(tempfile.mkdtemp(dir=WORK)) / "lab"
        shutil.copytree(LAB, place)
        change(place / "h0-repeat.py", 'OWNER_DECISION = "DEC-1D-329, DEC-1D-333"', "OWNER_DECISION = None")
        self.assertEqual(self.clean(lab=place), 1)
        self.assertIn("the owner has not decided", self.said)
        self.assertEqual(self.files(), files)
        self.assertEqual(self.clean(), 0, self.said)

    def test_nothing_without_the_owners_decision(self):
        place = pathlib.Path(tempfile.mkdtemp(dir=WORK)) / "lab"
        shutil.copytree(LAB, place)
        change(place / "h0-repeat.py", 'OWNER_DECISION = "DEC-1D-329, DEC-1D-333"', "OWNER_DECISION = None")
        self.assertEqual(self.call("sources", "--from", str(self.work / "origin"), lab=place), 1)
        self.assertIn("the owner has not decided", self.said)
        self.assertFalse((self.home / "src").exists())
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug", lab=place), 1)
        self.assertIn("the owner has not decided", self.said)
        self.assertEqual((self.place().exists(), (self.work / "cmake").exists()), (False, False))

    def test_a_build_directory_that_is_a_link(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        shutil.move(self.place(), self.work / "moved")
        self.place().symlink_to(self.work / "moved")
        self.assertEqual(self.clean(), 1)
        self.assertTrue((self.work / "moved" / "vcpkg_installed/lib/a.a").exists())

    def everything(self):
        """{path: content, or where a link leads} of all that this test has made."""
        return {str(path): os.readlink(path) if path.is_symlink() else digest(path)
                for top in (self.home, self.work / "precious", self.work / "moved")
                for path in top.rglob("*") if path.is_symlink() or path.is_file()}

    def test_every_kept_file_is_compared_first(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        before = self.everything()
        for name in KEPT:
            path, aside = self.place() / name, self.work / "aside"
            shutil.move(path, aside)
            for what, spoil in (("missing", lambda: None), ("another", lambda: path.write_text("another")),
                                ("a link", lambda: path.symlink_to(aside))):
                with self.subTest(name=name, what=what):
                    spoil()
                    spoiled = self.everything()
                    self.assertEqual(self.clean(), 1)
                    self.assertEqual(self.everything(), spoiled)
                    path.unlink(missing_ok=True)
            shutil.move(aside, path)
        self.assertEqual(self.everything(), before)
        self.assertEqual(self.clean(), 0, self.said)

    def test_nothing_outside_the_folder_is_reached(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        # The other three folders, each not cleaned; links that lead out, to a file and to a directory.
        for code, build in (("A", "release"), ("B", "debug"), ("B", "release")):
            shutil.copytree(self.place(), self.place(code, build), symlinks=True)
        (self.place() / "native/a-file").symlink_to(self.work / "precious/file")
        (self.place() / "native/a-directory").symlink_to(self.home / repeat.CODE["B"][1])
        before, inside = self.everything(), f"{self.place()}/"
        for arguments in (("--code", "../..", "--build", "debug"), ("--code", "A", "--build", "../../../../precious"),
                          ("--code", "A", "--build", "build"), ("--code", "C", "--build", "debug")):
            self.assertEqual(self.call("clean", *arguments, "--copied", digest(self.place() / "digests.sha256")), 2)
        self.assertEqual(self.clean(user=os.getuid() + 1), 1)
        self.assertEqual(self.everything(), before)
        self.assertEqual(self.clean(), 0, self.said)
        kept = {inside + name for name in (*KEPT, "digests.sha256")}
        self.assertEqual(self.everything(), {path: value for path, value in before.items()
                                             if not path.startswith(inside) or path in kept})

    def test_a_link_above_the_folder(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        above = self.place().parent
        shutil.move(above, self.work / "moved")
        above.symlink_to(self.work / "moved")
        before = self.everything()
        self.assertEqual(self.clean(), 1)
        self.assertIn("is not a plain directory of this user", self.said)
        self.assertEqual(self.everything(), before)

    def test_a_build_that_fails_or_has_another_type(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug", SHIM_BUILD_FAILS="1"), 1)
        self.assertFalse((self.place() / "digests.sha256").exists())
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 1)
        self.assertIn("is there already", self.said)
        shutil.rmtree(self.place())
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug", SHIM_TYPE="Release"), 1)
        self.assertIn("does not have the asked type", self.said)

    def test_the_machine_code_of_8_december(self):
        self.sources()
        self.assertEqual(self.call("make", "--code", "A", "--build", "debug"), 0, self.said)
        kept = self.work / "kept"
        kept.mkdir()
        place = pathlib.Path(tempfile.mkdtemp(dir=WORK)) / "lab"
        shutil.copytree(LAB, place)
        old = {"forge_sensor_smoke": "2fc725cc285e45fd48b30a583f616f4aee5d2f45e02050a7db2aca923f1f2f40",
               "af_lab_workload": "38be8239c57c087166895bdff95f5f4460627077cb8e67f428fe0e329f61ecc5"}
        for name, value in old.items():
            (kept / f"old-{name}").write_text(f"{name} code\nanother path\n")
            change(place / "h0-repeat-build.py", value, digest(kept / f"old-{name}"))
        self.assertEqual(self.call("same-code", "--kept", str(kept), lab=place), 0, self.said)
        self.assertEqual(self.said.count("machine code the same"), 2)
        # The real digests: none of these files has them.
        self.assertEqual(self.call("same-code", "--kept", str(kept)), 1)
        self.assertIn("has the recorded digest of forge_sensor_smoke", self.said)
        program = self.place() / "native/forge-sensor/linux/af_lab_workload"
        program.write_text("other code\n")
        self.assertEqual(self.call("same-code", "--kept", str(kept), lab=place), 1)
        self.assertIn("af_lab_workload: machine code DIFFERENT", self.said)


class Mac(unittest.TestCase):
    def setUp(self):
        self.start = load_module("h0-repeat-start", LAB)
        self.out = pathlib.Path(tempfile.mkdtemp(dir=WORK, prefix="mac."))
        self.config = {"checkout": "~/src/tools", "build_dir": "~/b", "commit": "c", "out_root": str(self.out)}
        mock.patch.object(self.start.start, "say", lambda text: self.said.append(text)).start()
        self.said, self.asked = [], []
        self.addCleanup(mock.patch.stopall)

    def build(self, fails=None, copies=True):
        def in_lab(_config, _log, *arguments):
            self.asked.append(" ".join(arguments))
            return fails is None or not self.asked[-1].startswith(fails)

        def copy(code, build, _out):
            self.asked.append(f"copy {code} {build}")
            return "d" * 64 if copies is True or (code, build) != copies else None
        with mock.patch.object(self.start, "in_lab", in_lab), mock.patch.object(self.start, "copy_build", copy):
            return self.start.build_all(self.config, self.out, "~/r", "~/k")

    def test_one_build_after_the_other(self):
        self.assertEqual(self.build(), 0)
        expected = ["sources --from ~/r"]
        for code, build in (("A", "debug"), ("B", "debug"), ("A", "release"), ("B", "release")):
            expected.append(f"make --code {code} --build {build}")
            expected += ["same-code --kept ~/k"] if len(expected) == 2 else []
            expected += [f"copy {code} {build}", f"clean --code {code} --build {build} --copied {'d' * 64}"]
        self.assertEqual(self.asked, expected)

    def test_where_it_ends(self):
        for fails, last in (("sources", "sources"), ("make", "make --code A"), ("same-code", "same-code"),
                            ("clean", "clean --code A")):
            self.asked = []
            self.assertEqual(self.build(fails), 1)
            self.assertTrue(self.asked[-1].startswith(last), self.asked)
        self.asked = []
        for code, build in (("A", "debug"), ("B", "debug"), ("A", "release"), ("B", "release")):
            self.asked = []
            self.assertEqual(self.build(copies=(code, build)), 1)
            self.assertEqual(self.asked[-1], f"copy {code} {build}")
        self.asked = []
        with mock.patch.object(self.start.repeat, "OWNER_DECISION", None):
            self.assertEqual(self.build(), 3)
        self.assertEqual(self.asked, [])

    def copier(self, home, copies, on_the_way=lambda target: None, status=None):
        """copy_build() of B debug, with home as the lab; on_the_way may change what has arrived."""
        real = subprocess.run

        def local(command, **options):
            # The lab is a directory of this machine.
            if command[0] == "rsync":
                copies.append(command)
                command = [each for each in command if each not in ("-e", "ssh -o BatchMode=yes -o ConnectTimeout=10")]
                command = [each.replace("agentforge-lab:", f"{home}/") for each in command]
                done = real(command, **options)
                on_the_way(pathlib.Path(command[-1]))
                return done if status is None else types.SimpleNamespace(returncode=status)
            return real(command, **options)

        def output(*command, **_):
            return real(["bash", "-c", command[-1]], cwd=home, capture_output=True, text=True).stdout

        def copy(number):
            with mock.patch.object(self.start.subprocess, "run", local), \
                    mock.patch.object(self.start.start, "output", output):
                return self.start.copy_build("B", "debug", self.out / f"copy{number}")
        return copy

    def test_the_copy_of_a_build(self):
        home, copies = self.out / "lab-home", []
        make_builds(home)
        copy, source = self.copier(home, copies), home / "src/h0-ca951cc/build/linux-integration"
        self.assertEqual(copy(1), digest(source / "digests.sha256"))
        copied = self.out / "copy1/builds/B-debug"
        self.assertEqual({str(path.relative_to(copied)): digest(path) for path in copied.rglob("*") if path.is_file()},
                         {name: digest(source / name) for name in (*KEPT, "digests.sha256")})
        with mock.patch.object(self.start.start, "mac_free_bytes", lambda: 10 << 30):
            self.assertIsNone(copy(2))
        (source / KEPT[0]).write_text("not as listed")
        self.assertIsNone(copy(3))
        self.assertEqual(len(copies), 2)
        # A name that leads out of the folder: nothing is copied at all.
        for number, name in ((4, "../../x"), (5, "/x")):
            (source / "digests.sha256").write_text(f"{'0' * 64}  {name}\n")
            self.assertIsNone(copy(number))
        self.assertEqual(len(copies), 2)

    def test_a_copy_that_is_not_whole(self):
        home = self.out / "lab-home"
        make_builds(home)
        source, numbers = home / "src/h0-ca951cc/build/linux-integration", iter(range(100))
        for name in KEPT:
            text = (source / name).read_text()
            for what, spoil in (("another in the lab", lambda path: path.write_text("another")),
                                ("missing in the lab", pathlib.Path.unlink)):
                with self.subTest(name=name, what=what):
                    spoil(source / name)
                    self.assertIsNone(self.copier(home, [])(next(numbers)))
                    (source / name).write_text(text)
            with self.subTest(name=name, what="damaged on the way"):
                damage = self.copier(home, [], lambda target, name=name: (target / name).write_text("damaged"))
                self.assertIsNone(damage(next(numbers)))

        def shorter(target):
            lines = (target / "digests.sha256").read_text().splitlines(keepends=True)
            (target / "digests.sha256").write_text("".join(lines[1:]))
        self.assertIsNone(self.copier(home, [], shorter)(next(numbers)))
        self.assertIsNone(self.copier(home, [], status=23)(next(numbers)))
        self.assertIsNotNone(self.copier(home, [])(next(numbers)))

    def test_the_room_on_the_mac(self):
        need = 13 * 10**9 + (10 << 30)
        self.assertIs(self.start.enough_room(need), True)
        self.assertIs(self.start.enough_room(need - 1), False)

    def main(self, action, free=1 << 40, ready=None):
        """main() with stand-ins for what needs the lab and the quiet time; which of them were reached."""
        root = pathlib.Path(tempfile.mkdtemp(dir=self.out))
        path = root / "config.json"
        path.write_text(json.dumps({**self.config, "out_root": str(root), "digests": "d", "toolchain": "t"}))
        reached = []

        def step(name, value):
            return lambda *_: (reached.append(name), value)[1]
        sampler = object()
        with mock.patch.object(self.start.start, "mac_free_bytes", lambda: free), \
                mock.patch.object(self.start, "not_ready", step("ready", ready)), \
                mock.patch.object(self.start.start, "until_quiet", step(
                    "quiet", (None, 0) if action == "check" else (sampler, None))), \
                mock.patch.object(self.start, "run_series", step("series", {"series_exit": 0})), \
                mock.patch.object(self.start.start, "finish", step("finish", True)), \
                mock.patch.object(sys, "stdin", types.SimpleNamespace(isatty=lambda: True)), \
                mock.patch.object(sys, "argv", ["h0-repeat-start.py", action, "--config", str(path)]):
            return self.start.main(), reached

    def test_the_way_to_the_series(self):
        self.assertEqual(self.main("run"), (0, ["ready", "quiet", "series", "finish"]))
        self.assertEqual(self.main("check"), (0, ["ready", "quiet"]))
        self.assertEqual(self.main("run", free=20 << 30), (3, []))
        self.assertEqual(self.main("run", ready="made up"), (3, ["ready"]))

    def test_the_commands_for_the_lab(self):
        command = self.start.series_command(self.config)
        self.assertTrue(command.startswith('cd "$HOME"/src/tools || exit 1; python3 -I native/forge-sensor/tests/lab/'
                                           "h0-repeat.py --confirm-host agentforge-lab "), command)
        self.assertIn('echo "[pilot-start] series exit $s"; exit "$s"', command)
        calls = []

        def run(command, **_):
            calls.append(command)
            return types.SimpleNamespace(returncode=len(calls) - 1)
        with mock.patch.object(self.start.subprocess, "run", run):
            self.assertIs(self.start.in_lab(self.config, self.out / "log", "same-code", "--kept", "~/a b"), True)
            self.assertIs(self.start.in_lab(self.config, self.out / "log", "clean"), False)
        self.assertEqual(calls[0][:-1], self.start.start.SSH)
        self.assertEqual(calls[0][-1], 'cd "$HOME"/src/tools && python3 -I native/forge-sensor/tests/lab/'
                         "h0-repeat-build.py same-code --kept \"$HOME\"/'a b'")
        # The end of this series is waited for by its own summary.
        self.assertEqual(self.start.start.SUMMARIES["-h0-repeat-series"], "h0-repeat.json")


class Final(unittest.TestCase):
    def final(self, lab, quiet=True, spoil=None, mac_files=None, no_clock=()):
        """The final record of a copied series, with samples of both hosts every 5 s around it."""
        mac = pathlib.Path(tempfile.mkdtemp(dir=WORK, prefix="final."))
        series = mac / "lab" / lab.dir.name
        shutil.copytree(lab.dir, series)
        rows = [json.loads(line) for line in (series / "rows.ndjson").read_text().splitlines()]
        if spoil:
            spoil(series, rows)
        last = {"dpkg_history": {"last_entry": "2026-12-19 08:59:39"}}
        files = {"conditions": {"checks": [{"name": "power", "ok": True}], "quiet": {"ok": True}},
                 "toolchain-verdict": {"unchanged": True}, "toolchain-before": last, "toolchain-after": last,
                 "transfer": {"mac": {"verified": True, "manifest_sha256": "0" * 64}}, **(mac_files or {})}
        for name, value in files.items():
            if value is not None:
                (mac / f"{name}.json").write_text(json.dumps(value))
        # The lab's clock is 184 ms ahead of the Mac's, before every run and after it.
        (mac / "clock").mkdir()
        for name in (f"{row['number']}-{phase}" for row in rows for phase in ("before", "after")):
            if name not in no_clock:
                (mac / "clock" / f"{name}.json").write_text(json.dumps({
                    "mac_before": {"wall_ns": "1767607200000000000"}, "mac_after": {"wall_ns": "1767607200000200000"},
                    "guest": {"realtime_ns": "1767607200184100000"}}))
        out = mac / "h0-repeat-final.json"
        # The pilot's judgement has its own tests; here only how it is asked, and what is done with its answer.
        code = ("import inspect, runpy, sys; m = runpy.run_path(sys.argv[1], run_name='final'); "
                "asked = inspect.signature(m['pilot'].host_figures); "
                "m['pilot'].host_figures = lambda *given: (lambda row, mac, lab, offsets: "
                f"(row['number'] in {[] if quiet else [2]} or offsets != [0.184] * 2, ['made up'], {{}}))"
                "(*asked.bind(*given).args); "
                "sys.argv = sys.argv[1:]; sys.exit(m['main']())")
        done = subprocess.run([sys.executable, "-B", "-I", "-c", code, str(LAB / "h0-repeat-final.py"), "--series",
                               str(series), "--mac", str(mac), "--out", str(out)], capture_output=True, text=True)
        self.said = done.stdout + done.stderr
        return done.returncode, json.loads(out.read_text()) if out.exists() else None

    @classmethod
    def setUpClass(cls):
        cls.lab = Lab(rules={"4": "pacing"})

    def test_the_whole_record(self):
        code, record = self.final(self.lab)
        self.assertEqual((code, record["status"], len(record["runs"]), record["changed_runs"]), (0, "complete", 20, []),
                         self.said)
        self.assertEqual(record["answers"], self.lab.result["answers"])
        self.assertEqual((record["h0"]["accepted"], record["h0"]["numbered"]), (243607, 600042))
        self.assertIn("debug: improves; B stores more", self.said)
        self.assertIn("8 December, one run, other conditions, not compared: 40.6%", self.said)

    def test_the_second_judgement_counts(self):
        code, record = self.final(self.lab, quiet=False)
        self.assertEqual((code, record["changed_runs"], record["runs"][1]["reasons"]), (0, [2], ["host_limited"]))
        self.assertEqual((record["answers"]["debug"]["verdict"], record["answers"]["debug"]["valid_pairs"]), (None, 5))

    def test_the_difference_between_the_clocks_of_every_run(self):
        code, record = self.final(self.lab, no_clock=("2-before", "5-after"))
        self.assertEqual((code, record["changed_runs"]), (0, [2, 5]), self.said)

    def test_changed_programs_give_no_answer(self):
        def spoil(series, _):
            summary = json.loads((series / "h0-repeat.json").read_text())
            (series / "h0-repeat.json").write_text(json.dumps({**summary, "programs_unchanged": False}))
        code, record = self.final(self.lab, spoil=spoil)
        self.assertEqual((code, record["answers"]["debug"]["verdict"]), (0, None))
        self.assertEqual(record["answers"]["debug"]["text"], "no answer; not shown: the programs did not change")

    def test_no_answer_on_a_basis_that_is_not_good(self):
        conditions, toolchain, copy = ("every start condition held",
                                       "the toolchain and the installed packages did not change", "the copy is verified")
        good, bad = {"name": "power", "ok": True}, {"name": "updates", "ok": False}
        for files, rule in (({"conditions": {"checks": [good, bad], "quiet": {"ok": True}}}, conditions),
                            ({"conditions": {"checks": [good], "quiet": {"ok": False}}}, conditions),
                            ({"conditions": {"checks": [], "quiet": {"ok": True}}}, conditions),
                            ({"conditions": None}, conditions), ({"toolchain-verdict": {"unchanged": False}}, toolchain),
                            ({"toolchain-verdict": None}, toolchain),
                            ({"toolchain-after": {"dpkg_history": {"last_entry": "2027-01-02 06:00:00"}}}, toolchain),
                            ({"toolchain-before": None, "toolchain-after": None}, toolchain),
                            ({"transfer": {"mac": {"verified": False}}}, copy), ({"transfer": None}, copy)):
            with self.subTest(files=files):
                code, record = self.final(self.lab, mac_files=files)
                self.assertEqual((code, [each["rule"] for each in record["checks"] if not each["met"]]), (0, [rule]))
                for found in record["answers"].values():
                    self.assertEqual((found["verdict"], found["text"]), (None, f"no answer; not shown: {rule}"))
                self.assertEqual(len(record["answers"]["debug"]["values"]), 6, "the values stay")

    def test_a_series_that_was_cut_off(self):
        def spoil(series, _):
            (series / "h0-repeat.json").unlink()
            with open(series / "rows.ndjson", "a") as file:
                file.write('{"number": 21, "pa')
        code, record = self.final(self.lab, spoil=spoil)
        self.assertEqual((code, record["status"], record["unreadable_rows"], record["answers"]["debug"]["verdict"]),
                         (0, "interrupted", 1, None))

    def test_a_series_that_cannot_be_read(self):
        def spoil(series, _):
            (series / "h0-repeat.json").unlink()
            (series / "series.json").unlink()
        self.assertEqual(self.final(self.lab, spoil=spoil), (2, None))


if __name__ == "__main__":
    unittest.main()
