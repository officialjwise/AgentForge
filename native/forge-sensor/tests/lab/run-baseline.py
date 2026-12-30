#!/usr/bin/env python3
"""One series of the baseline (1D-P.3, part 1; docs/evidence/phase-1d-p/baseline-preregistration.md), in the
lab. Every run is one run-file-net.sh step; baseline-rules.py says which run comes next and when the series
ends. Runs on agentforge-lab only, as the non-root lab user, in a terminal (ssh -t): run-file-net.sh prints
every privileged command before sudo asks for the password, which the owner types. This program neither
reads nor stores it. Python 3 standard library only.

  run-baseline.py --confirm-host HOST --purpose space|trial|short|cause-test|baseline
                  --build-dir DIR
                  [--mac-timeout-s 120] [--copy-timeout-s 900]
  run-baseline.py --plan --purpose ...      prints the order and the longest possible series; runs nothing

Purposes: "space" shows that a run stops for lack of space: one run at a low rate, with a minimum just below
what is free, and a file of this program's own that takes the space while the load runs and is removed
afterwards; it is as it should be when the series ends with stopped_disk. "trial" is one run of each form at 100,000 opens per second; "short" is one
run of each kind at a low rate, of 10 s, and one burst of each form; "cause-test" is the pre-registered 40
runs, five at each of four points with the idle loop and five without, the calculation in all of them; "baseline" has the pre-registered values and needs a clean
checkout. Only the runs of a baseline count.

The Mac is asked by a line on the terminal and answers with a file; without an answer the question is
repeated once, then the series ends (stopped_no_answer):
  [baseline-ask] number=N phase=before attempt=A run_dir=SERIES window=none answer=FILE
      Is the Mac ready (clock snapshot, 10 GiB free)? Its answer carries the seconds since the first run began.
  [baseline-ask] number=N phase=after attempt=A run_dir=RUN window=START,END answer=FILE
      The judgements of the clocks and of both hosts, for the window of the run (guest time).
  [baseline-ask] number=N phase=copy attempt=A run_dir=RUN window=none answer=SERIES/copy/N.json
      Is the copy of the event file complete and as recorded in the lab? Asked after the row is written; the
      Mac copies only then, and the next run starts after its answer.

After a copy that was checked, a baseline, a trial and a cause test remove the event file of that run from the
lab (event-file.py remove, DEC-1D-311, DEC-1D-312); the space test and the short pass keep theirs. A copy that
failed or differs, or a removal that was refused, ends the series; nothing is deleted then.

Output: ~/agentforge-lab-runs/<utc>-baseline-series/ with series.json (before the first run), starts.ndjson,
rows.ndjson (one row per run that came to its end, also a failed one) and baseline.json (header, rows, table,
status), which is written however the series ends: complete, incomplete, stopped_failed, stopped_disk,
stopped_invalid, stopped_time, stopped_mac, stopped_no_answer, stopped_copy, stopped_removal, stopped_loop or
interrupted. A cause test begins with cause-test.py check (cause-check.json); when the idle loop takes something
from the other programs, or that is not known, no run is made (stopped_loop). Every other series begins only when
the service manager has the processor controller switched off again for the programs' slice (stopped_place).

Exit status: 0 the series is complete ("space": it stopped for lack of space); 1 it ended otherwise; 2 usage or refusal.
"""

import argparse
import datetime
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("baseline_rules", HERE / "baseline-rules.py")
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)

RING_BYTES = 4194304
PACING_TOLERANCE_PPM = 1000
MIN_FREE_BYTES = 2 << 30
RECEIVER_LIMIT_BYTES = 8 << 30
SPACE_MARGIN_BYTES, FILLER_BYTES = 64 << 20, 512 << 20
# The purposes whose event files leave the lab; event-file.py refuses every other one itself.
REMOVING = ("baseline", "trial", "cause-test")
ROUNDS = 1500  # of the calculation's first part, unless --rounds says otherwise; the second part has 9 times as many
CAUSE_POINTS = (("I1", 1000), ("I1", 2500), ("I2", 1000), ("I2", 2500))


def cause_test_runs():
    """Five rounds over the four points; each round starts at the next point. The run without the loop and the
    one with it are neighbours, and in every second round they change places."""
    return [{"rate": rate, "opens": None, "configuration": form, "loop": loop} for number in range(5)
            for form, rate in CAUSE_POINTS[number % 4:] + CAUSE_POINTS[:number % 4]
            for loop in ((False, True) if number % 2 == 0 else (True, False))]


SERIES = {
    "space": {"runs": [{"rate": 2000, "opens": None, "configuration": "I1", "loop": False}], "repeat": False,
              "seconds": 10},
    "trial": {"runs": [{"rate": 100000, "opens": None, "configuration": form, "loop": False}
                       for form in ("I1-null", "I2", "I1")], "repeat": False, "seconds": 60},
    "short": {"runs": [{"rate": rate, "opens": opens, "configuration": form, "loop": False} for rate, opens, form in
                       ((2000, None, "I1"), (2000, None, "I2"), (2000, None, "I1-null"),
                        (None, 20000, "I1"), (None, 20000, "I2"))]
              + [{"rate": 2000, "opens": None, "configuration": "I1", "loop": True}], "repeat": False, "seconds": 10},
    "cause-test": {"runs": cause_test_runs(), "repeat": True, "seconds": 60, "calculation": True},
    "baseline": {"rates": [1000, 5000, 10000, 20000, 50000, 100000], "null_rates": [20000, 50000, 100000],
                 "seconds": 60, "narrowing_steps": 3, "burst_opens": 20000}}
PROGRAMS = ("linux/forge_sensor_smoke", "linux/af_lab_workload", "forge_sensor_lab_check",
            "receiver/forge-sensor-test-receiver", "receiver/forge-sensor-receiver-export", "tls/forge-dev-pki")
EXPORT_PROGRAM = "forge-sensor-receiver-export"
RUN_DIR = re.compile(r"\[harness\] run directory: (\S+)")
# A run with the calculation, and the check before a cause test, get a scope of their own beside the load
# generator's, so that the idle loop can stand beside both. All other runs stay where the pilot's were.
SCOPE = ("systemd-run", "--user", "--scope", "--quiet", "--collect", "--property=CPUWeight=100", "--")
APP_SLICE = "/sys/fs/cgroup/user.slice/user-{0}.slice/user@{0}.service/app.slice/cgroup.subtree_control"
PLACE_WAIT_S = 30
GATE = "[harness] the gate is open"
INPUTS = "reasons-inputs.json"


class End(Exception):
    """The series ends here."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status, self.reason = status, reason


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def say(text):
    write_out(f"[baseline] {text}\n".encode())


def write_out(data):
    """To the terminal; when it is gone, the series still ends in order."""
    try:
        os.write(sys.stdout.fileno(), data)
    except OSError:
        pass


def write_json(path, value):
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(value, file)
        file.write("\n")
        file.flush()
        os.fsync(file.fileno())
    temporary.replace(path)


def append(path, value):
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(value) + "\n")
        file.flush()
        os.fsync(file.fileno())


def load(path):
    try:
        value = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def output(*command):
    done = subprocess.run(command, capture_output=True, text=True, check=False, stdin=subprocess.DEVNULL)
    return done.stdout.strip() if done.returncode == 0 else None


def jq(program, path, *arguments, before=""):
    """What a jq program of this directory makes of a JSON file, or None."""
    text = output("jq", "-c", *arguments, before + (HERE / program).read_text(encoding="utf-8"), str(path))
    try:
        return json.loads(text) if text else None
    except ValueError:
        return None


def program_digests(build):
    result = {}
    for name in PROGRAMS:
        try:
            data = (build / "native/forge-sensor" / name).read_bytes()
        except OSError:
            return None
        result[os.path.basename(name)] = hashlib.sha256(data).hexdigest()
    return result


def free_bytes(path):
    text = (output("df", "-B1", "--output=avail", "--", str(path)) or "").splitlines()
    return int(text[-1]) if text and text[-1].strip().isdigit() else None


def export_still_there():
    """An export program that an earlier run left behind (event-file.py does not wait for one that hangs), as its
    number and command; "" when there is none, None when it cannot be told."""
    text = output("ps", "-eo", "pid=,args=")
    if text is None:
        return None
    found = [line.strip() for line in text.splitlines() if line.split()[1:2]
             and os.path.basename(line.split()[1]) == EXPORT_PROGRAM]
    return "; ".join(found)


def event_room(opens):
    text = output(sys.executable, "-I", str(HERE / "event-file.py"), "need", "--opens", str(opens))
    return int(text) if text and text.isdigit() else None


def plan_room(purpose, series):
    """The free space the first block needs with all that stays of it. In a series that removes no event files
    (REMOVING) each one stays, compressed (a twentieth of its size) and in I1 also as it was written."""
    empty, most, kept = event_room(0), 0, 0
    for run in rules.plan(series)["first_block"]:
        opens = 0 if run["configuration"] == "I1-null" else run.get("opens") or run["rate"] * series["seconds"]
        room = event_room(opens)
        if None in (empty, room):
            return None
        most = max(most, kept + room + MIN_FREE_BYTES)
        if purpose not in REMOVING:
            kept += room - empty if run["configuration"] == "I1" else (room - empty) // 21
    return most


class Driver:
    def __init__(self, arguments, series, header, directory):
        self.arguments, self.series, self.directory = arguments, series, directory
        self.build = pathlib.Path(arguments.build_dir)
        self.header, self.rows, self.samplers = header, [], []
        self.min_free, self.filler = MIN_FREE_BYTES, directory / "filler"
        self.interrupted = None

    # --- the hosts --------------------------------------------------------------------------------

    def start_samplers(self):
        with open(self.directory / "sampler.err", "ab") as errors:
            self.samplers = [subprocess.Popen(
                [sys.executable, "-I", str(HERE / "pilot-records.py"), "sample", "--out-dir", str(self.directory)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=errors)]
        if shutil.which("vmstat"):
            with open(self.directory / "vmstat.txt", "ab") as out:
                self.samplers.append(subprocess.Popen(["vmstat", "-n", "-t", "10"], stdin=subprocess.DEVNULL,
                                                      stdout=out, stderr=subprocess.STDOUT))

    def stop_samplers(self):
        for sampler in self.samplers:
            if sampler.poll() is None:
                sampler.terminate()
        for sampler in self.samplers:
            sampler.wait()
        self.samplers = []

    # --- the Mac ----------------------------------------------------------------------------------

    def ask(self, number, phase, run_dir, window="none"):
        """The Mac's answer to exactly this question, or End."""
        answer = self.directory / ("copy" if phase == "copy" else "mac") / (
            f"{number}.json" if phase == "copy" else f"{number}-{phase}.json")
        limit = self.arguments.copy_timeout_s if phase == "copy" else self.arguments.mac_timeout_s
        for attempt in (1, 2):
            write_out(f"[baseline-ask] number={number} phase={phase} attempt={attempt} run_dir={run_dir} "
                      f"window={window} answer={answer}\n".encode())
            end = time.monotonic() + limit
            while time.monotonic() < end:
                self.check_signal()
                found = load(answer)
                if (found is not None and found.get("number") == number and found.get("phase") == phase
                        and found.get("run_dir") == str(run_dir) and found.get("verdict") in ("pass", "fail")):
                    return found
                time.sleep(0.1)
        raise End("stopped_no_answer", f"run {number}: the Mac did not answer ({phase})")

    def check_signal(self):
        if self.interrupted is not None:
            raise End("interrupted", f"signal {self.interrupted}")

    # --- one run ----------------------------------------------------------------------------------

    def calculation(self, request):
        """The rounds of the timed calculation; 0 for a run without it."""
        return self.arguments.rounds if request["loop"] or self.series.get("calculation") else 0

    def step_arguments(self, request):
        burst = request["opens"] is not None
        arguments = ["--confirm-host", self.arguments.confirm_host, "--mode", "file-net-capacity",
                     "--ring-bytes", str(RING_BYTES), "--format", "json", "--build-dir", str(self.build),
                     "--min-free-bytes", str(self.min_free)]
        arguments += (["--burst-opens", str(request["opens"])] if burst else
                      ["--rate", str(request["rate"]), "--seconds", str(self.series["seconds"])])
        if request["configuration"] == "I1-null":
            return arguments + ["--no-event-file"]
        arguments.append("--compress-events")
        if self.calculation(request):
            arguments += ["--calculation", str(self.calculation(request))] + (["--idle-loop"] if request["loop"] else [])
        if request["configuration"] == "I2":
            arguments += ["--delivery", "--max-collector-bytes", str(RECEIVER_LIMIT_BYTES)]
        return arguments

    def check_space(self, request):
        opens = 0 if request["configuration"] == "I1-null" else (
            request["opens"] or request["rate"] * self.series["seconds"])
        need = event_room(opens)
        free = free_bytes(self.directory)
        if self.arguments.purpose == "space" and None not in (free, need):
            self.min_free = max(MIN_FREE_BYTES, free - need - SPACE_MARGIN_BYTES)
        if free is None or need is None or free < need + MIN_FREE_BYTES:
            raise End("stopped_disk", f"{free} bytes free, the next run needs {need} and {MIN_FREE_BYTES} beside it")
        return free

    def run_step(self, number, request):
        """(exit status, run directory) of one step in this terminal, its output also in a log."""
        name = f"step-{number:03d}-{request['rate'] or 'burst'}-{request['configuration']}.log"
        run_dir, pending = None, b""
        process = subprocess.Popen([*(SCOPE if self.calculation(request) else ()), "bash",
                                    str(HERE / "run-file-net.sh"), *self.step_arguments(request)],
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        with open(self.directory / name, "wb") as log:
            while data := os.read(process.stdout.fileno(), 65536):
                write_out(data)
                log.write(data)
                *lines, pending = (pending + data).split(b"\n")
                for raw in lines:
                    line = raw.decode("utf-8", "replace").rstrip("\r")
                    if run_dir is None and (match := RUN_DIR.search(line)):
                        run_dir = match[1]
                    if self.arguments.purpose == "space" and GATE in line:
                        output("fallocate", "-l", str(FILLER_BYTES), str(self.filler))
                    if request["opens"] is not None and GATE in line and self.samplers:
                        # One sample more on both hosts, inside the few seconds of a burst.
                        self.samplers[0].send_signal(signal.SIGUSR1)
                        say("sample now")
        self.filler.unlink(missing_ok=True)
        return process.wait(), run_dir

    def judge(self, request, status, run_dir):
        """(the step's record or {}, what goes into the row)."""
        step = load(os.path.join(run_dir, "capacity-step.json")) if run_dir else None
        checks = load(os.path.join(run_dir, "step-checks.json")) if run_dir else None
        result = {"step_exit": status, "checks": checks, "classification": None, "pacing": None}
        if step is None:
            result["reasons"] = ["disk"] if status == 3 else ["record_unreadable"] if status == 0 else ["step_failed"]
            return {}, result
        path = os.path.join(run_dir, "capacity-step.json")
        result["classification"] = jq("capacity-classify.jq", path)
        result["pacing"] = jq("capacity-pacing.jq", path, "--argjson", "tolerance_ppm", str(PACING_TOLERANCE_PPM))
        burst = request["opens"] is not None
        asked = {"rate": request["rate"] or 0, "opens": request["opens"] or 0, "configuration": request["configuration"],
                 "seconds": 0 if burst else self.series["seconds"], "ring_bytes": RING_BYTES,
                 "max_collector_bytes": RECEIVER_LIMIT_BYTES, "calculation": self.calculation(request),
                 "loop": request["loop"]}
        inputs = {"step": step, "classification": result["classification"], "pacing": result["pacing"],
                  "checks": checks, "exit": status, "asked": asked}
        # In a file: a step's record can be longer than one argument may be.
        write_json(self.directory / INPUTS, inputs)
        names = "".join(f".{name} as ${name} | " for name in inputs)
        found = jq("baseline-reasons.jq", self.directory / INPUTS, before=names)
        result["reasons"] = found if isinstance(found, list) else ["record_unreadable"]
        return step, result

    def one_run(self, number, request, before, free):
        append(self.directory / "starts.ndjson", {"number": number, "started_utc": now(), **request})
        say(f"run {number}: {request['block']}, {request['configuration']}, "
            + (f"burst of {request['opens']} opens" if request["opens"] else f"{request['rate']} per second")
            + (", with the idle loop" if request["loop"] else ""))
        status, run_dir = self.run_step(number, request)
        step, result = self.judge(request, status, run_dir)
        moments = [((step.get("window") or {}).get(name) or {}).get("utc") for name in
                   ("cpu_start", "drain_end", "cpu_end")]
        window = "none" if None in moments else f"{moments[0]},{max(moments[1:])}"
        ended = None
        try:
            after = self.ask(number, "after", run_dir or self.directory, window)
        except End as error:
            after, ended = {"number": number, "phase": "after", "verdict": "no_answer"}, error
        if after["verdict"] != "pass":
            result["reasons"].append("clock_guard")
        host = after.get("host")
        if not isinstance(host, dict) or host.get("limited") is not False:
            result["reasons"].append("host_limited")
        row = {**step, **result, **request, "number": number, "purpose": self.arguments.purpose, "run_dir": run_dir,
               "class": (result["classification"] or {}).get("class"), "figures": rules.figures(step),
               "free_bytes_before": free, "clock_guard": {"verdict": after["verdict"], "before": before, "after": after},
               "host_judgement": host}
        row["result"] = rules.kind(row)
        append(self.directory / "rows.ndjson", row)
        self.rows.append(row)
        say(f"run {number}: {row['result']}, class {row['class']}"
            + (f", reasons: {', '.join(row['reasons'])}" if row["reasons"] else ""))
        if ended is not None:
            raise ended
        return row

    def copy_and_remove(self, row):
        """Only after the row: it is what allows the removal. A run without a whole event file stays as it is."""
        number, run_dir = row["number"], row["run_dir"]
        if row["result"] in ("failed", "disk") or (load(os.path.join(run_dir, "event-file.json")) or {}).get(
                "complete") is not True:
            return
        answer = self.ask(number, "copy", run_dir)
        if answer["verdict"] != "pass":
            raise End("stopped_copy", f"run {number}: {answer.get('reason')}")
        if self.arguments.purpose not in REMOVING:
            return
        done = subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "remove", "--series",
                               str(self.directory), "--number", str(number)], capture_output=True, text=True,
                              check=False, stdin=subprocess.DEVNULL)
        say(f"run {number}: {(done.stdout + done.stderr).strip()}")
        if done.returncode != 0:
            raise End("stopped_removal", f"run {number}: {done.stderr.strip()}")

    # --- the series -------------------------------------------------------------------------------

    def check_place(self):
        """Before every other series: the scopes of a cause test are gone. While one is there, the service manager
        keeps the processor controller switched on, and the programs would stand in other groups than the pilot's."""
        end = time.monotonic() + PLACE_WAIT_S
        while True:
            try:
                found = pathlib.Path(APP_SLICE.format(os.getuid())).read_text(encoding="utf-8").strip()
            except FileNotFoundError:
                found = "no slice"
            except OSError as error:
                raise End("stopped_place", f"the controllers of the slice cannot be read: {error}") from error
            self.header["app_slice_controllers"] = found
            if "cpu" not in found.split():
                return
            if time.monotonic() >= end:
                raise End("stopped_place", f"the slice of the programs still has these controllers: {found}")
            self.check_signal()
            time.sleep(0.5)

    def check_loop(self):
        """Before the first run of a cause test: the idle loop takes nothing from the other programs."""
        say("whether the idle loop takes anything from the other programs; about 30 s, twice that when it is repeated")
        path = self.directory / "cause-check.json"
        done = subprocess.run([*SCOPE, sys.executable, "-I", str(HERE / "cause-test.py"), "check", "--out", str(path)],
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False)
        found = self.header["loop_check"] = load(path)
        self.check_signal()
        if done.returncode != 0 or not isinstance(found, dict) or found.get("takes_nothing") is not True:
            why = found.get("problems") if isinstance(found, dict) else None
            raise End("stopped_loop", "the idle loop may take time from the other programs: "
                      + ("; ".join(why) if why else done.stderr.strip()[-500:] or "no answer"))
        say("the idle loop takes nothing")

    def run(self):
        """(status, reason)"""
        if self.arguments.purpose == "cause-test":
            self.check_loop()
        else:
            self.check_place()
        while True:
            self.check_signal()
            decision = rules.decide(self.series, self.rows, 0)
            if decision["action"] == "end":
                return decision["status"], decision["reason"]
            number = len(self.rows) + 1
            before = self.ask(number, "before", self.directory)
            if before["verdict"] != "pass":
                raise End("stopped_mac", f"before run {number}: {before.get('reason')}")
            elapsed = before.get("elapsed_s")
            if not isinstance(elapsed, (int, float)) or isinstance(elapsed, bool) or elapsed < 0:
                raise End("stopped_mac", f"before run {number}: the Mac did not say how long the series has run")
            decision = rules.decide(self.series, self.rows, elapsed)
            if decision["action"] == "end":
                return decision["status"], decision["reason"]
            request = {name: decision[name] for name in ("block", "rate", "opens", "configuration", "loop")}
            free = self.check_space(request)
            if self.samplers[0].poll() is not None:
                # It costs the runs it missed (host_limited), not the rest of the series.
                say("the host sampler had ended; starting it again")
                self.stop_samplers()
                self.start_samplers()
            row = self.one_run(number, request, before, free)
            self.check_signal()
            self.copy_and_remove(row)

    def finish(self, status, reason):
        self.stop_samplers()
        (self.directory / INPUTS).unlink(missing_ok=True)
        digests = program_digests(self.build)
        write_json(self.directory / "baseline.json", {
            **self.header, "status": status, "stop_reason": reason, "finished_utc": now(), "programs_end": digests,
            "programs_unchanged": digests is not None and digests == self.header["programs_start"],
            "table": rules.table(self.series, self.rows), "rows": self.rows})
        say(f"the series ended: {status}{'' if reason is None else ', ' + reason}; {self.directory}/baseline.json")


def refuse(text):
    print(f"run-baseline: refusing: {text}", file=sys.stderr)
    sys.exit(2)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--purpose", required=True, choices=sorted(SERIES))
    parser.add_argument("--plan", action="store_true")
    parser.add_argument("--confirm-host")
    parser.add_argument("--build-dir")
    parser.add_argument("--mac-timeout-s", type=float, default=120)
    parser.add_argument("--copy-timeout-s", type=float, default=900)
    parser.add_argument("--rounds", type=int, default=ROUNDS)
    arguments = parser.parse_args()
    if arguments.rounds < 1 or (arguments.rounds != ROUNDS and arguments.purpose != "cause-test"):
        parser.error("--rounds is the calculation's number of rounds, and only the cause test may have another one")
    series = SERIES[arguments.purpose]
    if arguments.plan:
        print(json.dumps({"purpose": arguments.purpose, "series": series, **rules.plan(series)}, indent=1))
        return 0
    if output("uname", "-s") != "Linux":
        refuse("not Linux; run it inside agentforge-lab")
    host = output("hostname")
    if not arguments.confirm_host or arguments.confirm_host != host:
        refuse("--confirm-host must equal this machine's hostname")
    if os.getuid() == 0:
        refuse("run as the non-root lab user")
    if not sys.stdin.isatty():
        refuse("needs an interactive terminal for sudo (use ssh -t)")
    if not arguments.build_dir or shutil.which("jq") is None:
        refuse("needs --build-dir and jq")
    commit = output("git", "-C", str(HERE), "rev-parse", "HEAD")
    changed = output("git", "-C", str(HERE), "status", "--porcelain")
    if arguments.purpose == "baseline" and (commit is None or changed != ""):
        refuse("a baseline needs a clean checkout")
    digests = program_digests(pathlib.Path(arguments.build_dir))
    if digests is None:
        refuse(f"a program is missing in {arguments.build_dir}")
    left = export_still_there()
    if left != "":
        refuse("the processes cannot be listed" if left is None else
               f"an export program of an earlier run is still there and is not ended by this program: {left}")

    root = pathlib.Path.home() / "agentforge-lab-runs"
    root.mkdir(exist_ok=True)
    room, free = plan_room(arguments.purpose, series), free_bytes(root)
    if None in (room, free) or free < room:
        refuse(f"the series needs {room} bytes free on the lab, there are {free}")
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    directory = root.resolve() / f"{stamp}-baseline-series"
    directory.mkdir(mode=0o700)
    for name in ("mac", "copy"):
        (directory / name).mkdir(mode=0o700)
    for name in ("rows.ndjson", "starts.ndjson"):
        (directory / name).touch()
    header = {"schema": "agentforge.lab.baseline_series", "schema_version": "1.0", "purpose": arguments.purpose,
              "started_utc": now(), "commit": commit, "changed_files": len((changed or "").splitlines()),
              "host": host, "kernel": output("uname", "-r"), "architecture": output("uname", "-m"),
              "series": series, "ring_bytes": RING_BYTES, "pacing_tolerance_ppm": PACING_TOLERANCE_PPM,
              "min_free_bytes": MIN_FREE_BYTES, "max_collector_bytes": RECEIVER_LIMIT_BYTES,
              "calculation_rounds": arguments.rounds, "programs_start": digests, "plan": rules.plan(series),
              "note": "Only the runs of a complete series with the purpose baseline count."}
    write_json(directory / "series.json", header)
    driver = Driver(arguments, series, header, directory)

    def stopped_by(number, _):
        # A hang-up or Ctrl-C reaches the step in this terminal too. Its end is waited for in any case, then
        # the summary is written.
        driver.interrupted = driver.interrupted or signal.Signals(number).name
    for name in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(name, stopped_by)
    say(f"series directory: {directory}")
    say(f"purpose {arguments.purpose}, commit {commit}, longest possible series "
        f"{header['plan']['longest_possible_runs']} runs, no new run after {rules.TIME_LIMIT_S} s")
    status, reason = "interrupted", "the driver failed"
    try:
        driver.start_samplers()
        status, reason = driver.run()
    except End as end:
        status, reason = end.status, end.reason
    finally:
        driver.finish(status, reason)
    return 0 if status == ("stopped_disk" if arguments.purpose == "space" else "complete") else 1


if __name__ == "__main__":
    sys.exit(main())
