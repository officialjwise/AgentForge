#!/usr/bin/env python3
"""The load of 8 December 2026 (H-0) again, in the lab: the code of that day (A, 60fb75a) against the Phase 1D
merge (B, ca951cc), run in pairs (1D-P.1). Runs on agentforge-lab only, as the non-root lab user, in a terminal
(ssh -t): each commit's own run-file-net.sh prints every privileged command before sudo asks for the password,
which the owner types. This program neither reads nor stores it. Python 3 standard library only.

  h0-repeat.py --confirm-host HOST [--mac-timeout-s 120] [--copy-timeout-s 900]
  h0-repeat.py --ready       whether the checkouts and the programs are the recorded ones; runs nothing
  h0-repeat.py --plan        prints the order and the rules; runs nothing

18 runs: 20,000 opens per second for 30 s, ring of 4 MiB, JSON into a file. Debug, 6 pairs (AB BA BA AB AB BA),
gives the answer; Release, 3 pairs (AB BA AB), is a reference without a verdict. A pair with a run that does not
count is repeated as a whole at the end, two pairs at most, Debug first. Loss never makes a run invalid. After a
failed detach the series ends.

Before every run: the disk is synced, then the same PAUSE_S seconds, then the Mac's answer and the free space.
After it: the event file is packed, both hosts are judged, the row is written; the file's lines must be the
records that the sink accepted, or nothing is removed and the series ends (stopped_lines); the Mac copies and
checks it; event-file.py removes it. The questions to the Mac and their answers are those of run-baseline.py,
whose code this program uses.

The generator's own met_requested_rate is only kept: at A the script turned false into null. Whether a run met
its rate is worked out here from the generator's counts, at 1,000 ppm.

Nothing runs while OWNER_DECISION is None: the event files do not fit in the lab beside each other, and removing
them needs the owner's own yes for this series.

Exit status: 0 the series is complete; 1 it ended otherwise; 2 usage or refusal.
"""

import argparse
import datetime
import fractions
import hashlib
import importlib.util
import json
import os
import pathlib
import signal
import statistics
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


baseline = module("run-baseline")
End, say, load = baseline.End, baseline.say, baseline.load

OWNER_DECISION = "DEC-1D-329, DEC-1D-333"  # the owner's decisions on the two removals of this series
PURPOSE = "h0-repeat"
baseline.REMOVING = (PURPOSE,)  # in this program's own copy of run-baseline.py; event-file.py decides by itself
RATE, SECONDS, RING_BYTES = 20000, 30, 4194304
PAUSE_S = 20
TOLERANCE_PPM = 1000
REPEATED_PAIRS = 2
LIMIT = fractions.Fraction(5, 100)
NEARLY_ALL = fractions.Fraction(95, 100)
# The checkouts' names have the length of the one of 8 December ("AgentForge"), and the build directories one
# length: the paths are part of the programs.
CODE = {"A": ("60fb75ad69f71c920d98cf41b1d8c6edaf8db72f", "src/h0-60fb75a"),
        "B": ("ca951cc01a7fc75ded3668a8513d2840ec71c213", "src/h0-ca951cc")}
BUILDS = {"debug": "build/linux-integration", "release": "build/linux-int-release"}
PROGRAMS = ("linux/forge_sensor_smoke", "linux/af_lab_workload", "forge_sensor_lab_check")
PAIRS = tuple([("debug", order) for order in ("AB", "BA", "BA", "AB", "AB", "BA")]
              + [("release", order) for order in ("AB", "BA", "AB")])


# --- the order and the answer ---------------------------------------------------------------------

def runs_of(pair, attempt):
    build, order = PAIRS[pair - 1]
    return [{"pair": pair, "attempt": attempt, "build": build, "code": code} for code in order]


def attempts(rows, pair):
    """The finished attempts of a pair, each as {code: row}."""
    found = {}
    for row in rows:
        if row["pair"] == pair:
            found.setdefault(row["attempt"], {})[row["code"]] = row
    return [found[number] for number in sorted(found) if len(found[number]) == 2]


def valid_pair(rows, pair):
    """The one attempt whose two runs both count, or None."""
    good = [each for each in attempts(rows, pair) if all(row["result"] == "valid" for row in each.values())]
    return good[-1] if good else None


def missing_pairs(rows):
    return [pair for pair in range(1, len(PAIRS) + 1) if valid_pair(rows, pair) is None]


def next_run(rows):
    """The next run, or None when there is none. Only finished rows decide. A repeat goes to the pair with the
    fewest attempts, Debug first."""
    planned = [run for pair in range(1, len(PAIRS) + 1) for run in runs_of(pair, 1)]
    for _ in range(REPEATED_PAIRS):
        done = rows[:len(planned)]
        if len(done) < len(planned):
            break
        if not (missing := missing_pairs(done)):
            return None
        pair = min(missing, key=lambda each: (len(attempts(done, each)), each))
        planned += runs_of(pair, len(attempts(done, pair)) + 1)
    return planned[len(rows)] if len(rows) < len(planned) else None


def answer(rows, build):
    """What the pairs of one build say. The rules are those of the plan, fixed before the first run."""
    numbers = [number for number, (kind, _) in enumerate(PAIRS, 1) if kind == build]
    found = {number: valid_pair(rows, number) for number in numbers}
    result = {"pairs": len(numbers), "valid_pairs": sum(pair is not None for pair in found.values()), "values": [],
              "smallest": None, "largest": None, "median": None, "median_share": None, "verdict": None}
    for number, pair in found.items():
        if pair is not None:
            a, b = pair["A"]["figures"], pair["B"]["figures"]
            result["values"].append({"pair": number, "change": float(change(a, b)), **{
                f"{name}_{code}": figures[name] for code, figures in (("A", a), ("B", b))
                for name in ("share", "accepted", "consumer_ns_per_record", "bytes_per_event")}})
    if result["valid_pairs"] < len(numbers):
        result["text"] = f"incomplete: {result['valid_pairs']} of {len(numbers)} pairs count"
        return result
    pairs = list(found.values())
    changes = [change(pair["A"]["figures"], pair["B"]["figures"]) for pair in pairs]
    shares = {code: statistics.median([share(pair[code]["figures"]) for pair in pairs]) for code in ("A", "B")}
    middle = statistics.median(changes)
    result.update(smallest=float(min(changes)), largest=float(max(changes)), median=float(middle),
                  median_share={code: float(value) for code, value in shares.items()})
    if build != "debug":
        result["text"] = "reference only, no verdict"
    elif min(shares.values()) >= NEARLY_ALL:
        result["text"] = "both store at least 95 %; loss does not tell them apart"
    elif min(changes) > 0 and middle >= LIMIT:
        result.update(verdict="improves", text="B stores more: the same sign in all pairs, median at least 5 %")
    elif max(changes) < 0 and middle <= -LIMIT:
        result.update(verdict="worsens", text="B stores less: the same sign in all pairs, median at least 5 %")
    elif max(abs(value) for value in changes) <= LIMIT:
        result.update(verdict="maintains", text="no difference of 5 % or more found")
    else:
        result.update(verdict="no clear answer", text="no clear answer; no runs are added to get one")
    return result


def change(a, b):
    return fractions.Fraction(b["accepted"], a["accepted"]) - 1


def share(figures):
    return fractions.Fraction(figures["accepted"], figures["numbered"])


# --- one run's record -----------------------------------------------------------------------------

def whole(value):
    """A count, which the records hold as a number or as its digits; None for everything else."""
    if isinstance(value, str) and value.isascii() and value.isdigit():
        return int(value)
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def member(value, *names):
    for name in names:
        value = value.get(name) if isinstance(value, dict) else None
    return value


def unaccounted(step):
    """Records the kernel numbered that are neither stored nor counted as lost at a stage; None when unknown.
    On all 27 steps of 8 December it is 0."""
    counters = step.get("sensor_counters")
    pipeline = [("pipeline", name) for name in ("queue_dropped", "parser_rejected", "filtered", "dropped_by_policy",
                                                "normalize_failed", "sink_rejected")]
    lost = [whole(member(counters, *path)) for path in (
        *pipeline, ("undelivered_at_stop",), ("source_counters", "malformed"),
        ("kernel_groups", "file", "rb_reserve_failed"), ("kernel_groups", "network", "rb_reserve_failed"),
        ("kernel_counters", "rb_reserve_failed"))]
    numbered, accepted = (whole(step.get(name)) for name in ("records_numbered_by_kernel", "records_accepted_by_sink"))
    return None if None in (*lost, numbered, accepted) else numbered - accepted - sum(lost)


def met_rate(record):
    """By the rule of capacity-pacing.jq, from the generator's own counts; None when it cannot be told."""
    opens, elapsed = whole(member(record, "opens")), whole(member(record, "elapsed_ns"))
    if opens is None or not elapsed or member(record, "failed") != 0:
        return None
    target = RATE * SECONDS
    return ((target - opens) * 1000000 <= target * TOLERANCE_PPM
            and opens * 10**9 * 1000000 >= RATE * elapsed * (1000000 - TOLERANCE_PPM))


def thread_ticks(run_dir, name):
    """{thread: clock ticks}, or None. The loader's threads: main, consumer, producer, in this order."""
    try:
        lines = pathlib.Path(run_dir, name).read_text(encoding="utf-8").splitlines()
        return {int(line.split()[0]): sum(map(int, line.split()[-2:])) for line in lines}
    except (OSError, ValueError, IndexError):
        return None


def consumer_ns(run_dir):
    """The processor time of the thread that writes the events, from the gate's opening to 2 s after the load."""
    first, last = (thread_ticks(run_dir, f"loader-cpu-{name}.txt") for name in ("start", "end"))
    if not first or not last or sorted(first) != sorted(last) or len(first) != 3:
        return None
    thread = sorted(first)[1]
    return (last[thread] - first[thread]) * 10**9 // os.sysconf("SC_CLK_TCK")


def window(run_dir):
    """The old records have no times: the two CPU files are written when the gate opens and 2 s after the load."""
    try:
        first, last = (os.stat(os.path.join(run_dir, f"loader-cpu-{name}.txt")).st_mtime for name in ("start", "end"))
    except OSError:
        return None
    moments = [datetime.datetime.fromtimestamp(each, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
               for each in (first, last)]
    return {"cpu_start": {"utc": moments[0]}, "drain_end": {"utc": moments[1]}, "cpu_end": {"utc": moments[1]}}


def judge(run_dir, status, commit):
    """(figures or None, why the run does not count) of one finished step."""
    step = load(os.path.join(run_dir, "capacity-step.json")) if run_dir else None
    record = load(os.path.join(run_dir, "capacity-workload.json")) if run_dir else None
    reasons = [] if status == 0 else ["step_failed"]
    if step is None or record is None:
        return None, reasons + ["record_unreadable"]
    asked = {"commit": commit, "ring_bytes": RING_BYTES, "format": "json", "requested_rate_per_second": RATE,
             "requested_seconds": SECONDS, "burst_opens": 0}
    if any(step.get(name) != value for name, value in asked.items()):
        reasons.append("not_as_asked")
    if step.get("reconciliation_ok") is not True or unaccounted(step) != 0:
        reasons.append("counts")
    if member(step, "detach", "ok") is not True:
        reasons.append("detach")
    if met_rate(record) is not True:
        reasons.append("pacing")
    numbered, accepted = (whole(step.get(name)) for name in ("records_numbered_by_kernel", "records_accepted_by_sink"))
    if not numbered or not accepted:
        return None, reasons + ["record_unreadable"]
    used = consumer_ns(run_dir)
    return {"numbered": numbered, "accepted": accepted, "share": accepted / numbered,
            "queue_dropped": whole(step.get("queue_dropped")),
            "lost_in_kernel": whole(step.get("file_records_lost_in_kernel")),
            "consumer_ns_per_record": None if used is None else round(used / accepted),
            "generator": record, "bytes_per_event": None}, reasons


# --- the series -----------------------------------------------------------------------------------

def checkout(code):
    return pathlib.Path.home() / CODE[code][1]


def build_dir(code, build):
    return checkout(code) / BUILDS[build]


def program_digests():
    """{"A debug": {program: digest}} of all four builds, or None when one is missing."""
    result = {}
    for code in CODE:
        for build in BUILDS:
            try:
                result[f"{code} {build}"] = {
                    os.path.basename(name): hashlib.sha256(
                        (build_dir(code, build) / "native/forge-sensor" / name).read_bytes()).hexdigest()
                    for name in PROGRAMS}
            except OSError:
                return None
    return result


def recorded_digests():
    """The same from the digest lists that h0-repeat-build.py wrote."""
    result = {}
    for code in CODE:
        for build in BUILDS:
            try:
                lines = (build_dir(code, build) / "digests.sha256").read_text(encoding="utf-8").splitlines()
            except OSError:
                return None
            listed = {name: digest for digest, name in (line.split("  ", 1) for line in lines)}
            result[f"{code} {build}"] = {os.path.basename(name): listed.get(f"native/forge-sensor/{name}")
                                         for name in PROGRAMS}
    return result


def wrong_checkout(code):
    commit, path = CODE[code][0], str(checkout(code))
    head = baseline.output("git", "-C", path, "rev-parse", "HEAD")
    changed = baseline.output("git", "-C", path, "status", "--porcelain")
    return None if head == commit and changed == "" else f"{path} is not a clean checkout of {commit[:12]}"


class Driver(baseline.Driver):
    def step_command(self, request):
        return ["bash", str(checkout(request["code"]) / "native/forge-sensor/tests/lab/run-file-net.sh"),
                "--confirm-host", self.arguments.confirm_host, "--mode", "file-net-capacity",
                "--build-dir", str(build_dir(request["code"], request["build"])), "--ring-bytes", str(RING_BYTES),
                "--format", "json", "--rate", str(RATE), "--seconds", str(SECONDS)]

    def step(self, number, request):
        """(exit status, run directory) of one step in this terminal, its output also in a log."""
        run_dir, pending = None, b""
        process = subprocess.Popen(self.step_command(request), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        with open(self.directory / f"step-{number:03d}-{request['code']}-{request['build']}.log", "wb") as log:
            while data := os.read(process.stdout.fileno(), 65536):
                baseline.write_out(data)
                log.write(data)
                *lines, pending = (pending + data).split(b"\n")
                for raw in lines:
                    match = baseline.RUN_DIR.search(raw.decode("utf-8", "replace").rstrip("\r"))
                    if run_dir is None and match:
                        run_dir = match[1]
        return process.wait(), run_dir

    def pack(self, run_dir):
        """event-file.json of the packed event file, or None."""
        done = subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "pack", "--run-dir", run_dir],
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False)
        record = load(os.path.join(run_dir, "event-file.json"))
        if done.returncode != 0 or record is None or record.get("complete") is not True:
            say(f"the event file is not packed: {done.stderr.strip()[-300:]}")
            return None
        return record

    def one_run(self, number, request, before, free):
        baseline.append(self.directory / "starts.ndjson", {"number": number, "started_utc": baseline.now(), **request})
        say(f"run {number}: pair {request['pair']}, {request['build']}, {request['code']} "
            f"({CODE[request['code']][0][:7]})" + (", repeated" if request["attempt"] > 1 else ""))
        status, run_dir = self.step(number, request)
        figures, reasons = judge(run_dir, status, CODE[request["code"]][0])
        packed = self.pack(run_dir) if run_dir and os.path.exists(os.path.join(run_dir, "events.ndjson")) else None
        if packed is None:
            reasons.append("no_event_file")
        elif figures is not None and packed["lines"]:
            figures["bytes_per_event"] = round(packed["bytes"] / packed["lines"], 1)
        seen = window(run_dir) if run_dir else None
        ended = None
        try:
            after = self.ask(number, "after", run_dir or self.directory,
                             "none" if seen is None else f"{seen['cpu_start']['utc']},{seen['cpu_end']['utc']}")
        except End as error:
            after, ended = {"number": number, "phase": "after", "verdict": "no_answer"}, error
        if after["verdict"] != "pass":
            reasons.append("clock_guard")
        host = after.get("host")
        if not isinstance(host, dict) or host.get("limited") is not False:
            reasons.append("host_limited")
        row = {**request, "number": number, "purpose": PURPOSE, "run_dir": run_dir, "step_exit": status,
               "result": "invalid" if reasons else "valid", "reasons": reasons, "figures": figures, "window": seen,
               "event_lines": packed and packed["lines"], "free_bytes_before": free, "host_judgement": host,
               "clock_guard": {"verdict": after["verdict"], "before": before, "after": after}}
        baseline.append(self.directory / "rows.ndjson", row)
        self.rows.append(row)
        say(f"run {number}: {row['result']}" + (f", {figures['share']:.1%} stored" if figures else "")
            + (f", reasons: {', '.join(reasons)}" if reasons else ""))
        if ended is not None:
            raise ended
        return row

    def leave_lab(self, row):
        """Only after the row. A file whose lines are not the records that the sink accepted stays, and so does
        everything after it: the series ends."""
        if row["event_lines"] is None:
            return  # nothing packed: what the run left stays as it is
        if row["figures"] is None or row["event_lines"] != row["figures"]["accepted"]:
            raise End("stopped_lines", f"run {row['number']}: {row['event_lines']} lines in the event file, "
                      f"{member(row['figures'], 'accepted')} records accepted; nothing of it is removed")
        self.copy_and_remove(row)

    def run(self):
        """(status, reason)"""
        self.check_place()
        while True:
            self.check_signal()
            request = next_run(self.rows)
            if request is None:
                missing = ", ".join(map(str, missing_pairs(self.rows)))
                return ("incomplete", f"no valid runs for pair {missing}") if missing else ("complete", None)
            os.sync()
            end = time.monotonic() + PAUSE_S
            while time.monotonic() < end:
                self.check_signal()
                time.sleep(0.1)
            number = len(self.rows) + 1
            before = self.ask(number, "before", self.directory)
            if before["verdict"] != "pass":
                raise End("stopped_mac", f"before run {number}: {before.get('reason')}")
            free = self.check_space({"configuration": "I1", "opens": None, "rate": RATE})
            if self.samplers[0].poll() is not None:
                say("the host sampler had ended; starting it again")
                self.stop_samplers()
                self.start_samplers()
            row = self.one_run(number, request, before, free)
            self.check_signal()
            self.leave_lab(row)
            if "detach" in row["reasons"]:
                raise End("stopped_detach", f"run {number}: a program of the sensor may still be attached")

    def finish(self, status, reason):
        self.stop_samplers()
        digests = program_digests()
        baseline.write_json(self.directory / "h0-repeat.json", {
            **self.header, "status": status, "stop_reason": reason, "finished_utc": baseline.now(),
            "programs_end": digests,
            "programs_unchanged": digests is not None and digests == self.header["programs_start"],
            "answers": {build: answer(self.rows, build) for build in BUILDS}, "rows": self.rows})
        say(f"the series ended: {status}{'' if reason is None else ', ' + reason}; {self.directory}/h0-repeat.json")


def refuse(text):
    print(f"h0-repeat: refusing: {text}", file=sys.stderr)
    sys.exit(2)


def rules():
    return {"pairs": [list(pair) for pair in PAIRS], "rate": RATE, "seconds": SECONDS, "ring_bytes": RING_BYTES,
            "pause_s": PAUSE_S, "tolerance_ppm": TOLERANCE_PPM, "repeated_pairs_at_most": REPEATED_PAIRS,
            "limit": float(LIMIT), "nearly_all": float(NEARLY_ALL),
            "code": {name: commit for name, (commit, _) in CODE.items()}, "owner_decision": OWNER_DECISION}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--plan", action="store_true")
    parser.add_argument("--ready", action="store_true")
    parser.add_argument("--confirm-host")
    parser.add_argument("--mac-timeout-s", type=float, default=120)
    parser.add_argument("--copy-timeout-s", type=float, default=900)
    arguments = parser.parse_args()
    if arguments.plan:
        print(json.dumps(rules(), indent=1))
        return 0
    if OWNER_DECISION is None:
        refuse("the owner has not decided about the removals of this series")
    if baseline.output("uname", "-s") != "Linux" or os.getuid() == 0:
        refuse("runs inside agentforge-lab, as the non-root lab user")
    commit = baseline.output("git", "-C", str(HERE), "rev-parse", "HEAD")
    if commit is None or baseline.output("git", "-C", str(HERE), "status", "--porcelain") != "":
        refuse("needs a clean checkout")
    for code in CODE:
        if (wrong := wrong_checkout(code)) is not None:
            refuse(wrong)
    digests = program_digests()
    if digests is None or digests != recorded_digests():
        refuse("a program of the four builds is missing or not the recorded one")
    if arguments.ready:
        say("the checkouts and the four builds are the recorded ones")
        return 0
    host = baseline.output("hostname")
    if not arguments.confirm_host or arguments.confirm_host != host:
        refuse("--confirm-host must equal this machine's hostname")
    if not sys.stdin.isatty():
        refuse("needs an interactive terminal for sudo (use ssh -t)")

    root = pathlib.Path.home() / "agentforge-lab-runs"
    root.mkdir(exist_ok=True)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    directory = root.resolve() / f"{stamp}-h0-repeat-series"
    directory.mkdir(mode=0o700)
    for name in ("mac", "copy"):
        (directory / name).mkdir(mode=0o700)
    for name in ("rows.ndjson", "starts.ndjson"):
        (directory / name).touch()
    header = {"schema": "agentforge.lab.h0_repeat_series", "schema_version": "1.0", "purpose": PURPOSE,
              "started_utc": baseline.now(), "commit": commit, "host": host, "kernel": baseline.output("uname", "-r"),
              "architecture": baseline.output("uname", "-m"), "rules": rules(), "programs_start": digests}
    baseline.write_json(directory / "series.json", header)
    arguments.purpose, arguments.build_dir = PURPOSE, str(build_dir("A", "debug"))
    driver = Driver(arguments, {"seconds": SECONDS}, header, directory)

    def stopped_by(number, _):
        # As in run-baseline.py: the step's end is waited for, then the summary is written.
        driver.interrupted = driver.interrupted or signal.Signals(number).name
    for name in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(name, stopped_by)
    say(f"series directory: {directory}")
    status, reason = "interrupted", "the driver failed"
    try:
        driver.start_samplers()
        status, reason = driver.run()
    except End as end:
        status, reason = end.status, end.reason
    finally:
        driver.finish(status, reason)
    return 0 if status == "complete" else 1


if __name__ == "__main__":
    sys.exit(main())
