#!/usr/bin/env python3
"""The one command of a baseline evening, on the Mac (1D-P.3, part 1;
docs/evidence/phase-1d-p/baseline-preregistration.md). It changes nothing on the Mac and installs nothing.

  baseline-start.py check               every start condition, once; nothing is started
  baseline-start.py space|trial|short|cause-test|baseline
                                        conditions, quiet time, the series of this purpose (run-baseline.py),
                                        copies, final record
  baseline-start.py finish <directory>  the steps after the series again, for a series that was cut off

  --rounds N      only for cause-test: the rounds of the calculation's first part instead of 1,500, when the
                  short pass showed that they do not fit (pre-registration, section 8)
  --config FILE   default ~/.agentforge/baseline-start.json, with the members of pilot-start.json; no
                  burst_judge is needed

The conditions, the quiet time, the samples of the Mac and the way the password reaches ssh are those of
pilot-start.py, whose code this program uses: the password goes from the terminal straight to ssh, and this
program cannot see, store or log it. No condition can be switched off.

During the series it answers the lab's questions (run-baseline.py):
  before  a clock snapshot and whether the Mac still has 10 GiB free; with the seconds since the first
          question of the series, on a clock that also runs while the Mac sleeps
  after   the judgement of the clocks, and that of both hosts by the rules and limits of the pilot
          (pilot-final.py). It waits until both hosts have a sample later than the end of the window; when none
          comes in time there is no answer
  copy    copies the run directory without the original event file, when 10 GiB stay free; forces every
          copied file and its directories to the disk itself, past the disk's own memory (F_FULLFSYNC),
          because after the removal the Mac has the only copy; then reads the compressed file and its content
          and compares them with the lab's record. A copy that failed is an answer: the lab then deletes
          nothing and ends the series

Exit status: 0 the series ended as it should and is copied and checked; 1 it is not; 2 usage; 3 not started.
"""

import argparse
import datetime
import fcntl
import importlib.util
import json
import os
import pathlib
import re
import shlex
import stat
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


start = module("pilot-start")
final = module("pilot-final")

SAMPLES_WAIT_S = 60
COPY_TIMEOUT_S = 900
LAB_SAMPLES = 400  # more than an hour before the end of the window
ASK = re.compile(r"\[baseline-ask\] number=(\d+) phase=(before|after|copy) attempt=(\d) run_dir=(\S+) "
                 r"window=(\S+) answer=(\S+)")
SERIES_DIR = re.compile(r"\[baseline\] series directory: (\S+)")
SAMPLE_NOW = "[baseline] sample now"


def clock_s():
    """Seconds on a clock that goes on while the Mac sleeps."""
    return time.clock_gettime(time.CLOCK_MONOTONIC)


def force_to_disk(path):
    """What path holds is on the disk when this returns. On macOS fsync() alone may leave it in the disk's own
    memory; F_FULLFSYNC does not. Other systems (the tests in CI) have fsync() only."""
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        if sys.platform == "darwin":
            fcntl.fcntl(descriptor, fcntl.F_FULLFSYNC)
        else:
            os.fsync(descriptor)
    finally:
        os.close(descriptor)


def force_copy(run_copy, out):
    """Every file of a copied run, then its directories up to the one that holds out. OSError when one of them
    could not be read or forced."""
    def fail(error):
        raise error

    for directory, _, names in os.walk(run_copy, topdown=False, onerror=fail):
        for name in names:
            path = os.path.join(directory, name)
            if stat.S_ISREG(os.lstat(path).st_mode):  # a link or a pipe is only an entry of its directory
                force_to_disk(path)
        force_to_disk(directory)
    for directory in (run_copy.parent, out, out.parent):
        force_to_disk(directory)


class Answers(start.Answers):
    """The answers to the lab, one after the other. A judgement stays as it is: a second question for it gets
    the same one. Whatever goes wrong before there is an answer is no answer."""

    def __init__(self, out, config, state):
        super().__init__(out, config)
        self.state, self.began, self.given = state, None, {}

    def answer(self, number, phase, run_dir, window, target):
        key = (number, phase)
        if key not in self.given:
            make = {"before": self.before, "after": self.after, "copy": self.copy}[phase]
            self.given[key] = {"number": int(number), "phase": phase, "run_dir": run_dir,
                               **make(number, run_dir, window)}
        # Asked twice, the snapshot is the first one's, the time of the series is not.
        fresh = {"elapsed_s": round(clock_s() - self.began, 3)} if phase == "before" else {}
        start.put_in_lab(json.dumps({**self.given[key], **fresh}), target)

    def snapshot(self, number, phase):
        path = self.directory / f"{number}-{phase}.json"
        path.unlink(missing_ok=True)
        if start.clock_tool("snapshot", "--out", str(path)) != 0:
            raise ValueError(f"no clock snapshot {phase} run {number}")
        return path

    def before(self, number, _run_dir, _window):
        if self.began is None:
            self.began = clock_s()
        path = self.snapshot(number, "before")
        free = start.mac_free_bytes()
        enough = free >= start.MAC_KEEP_GIB * start.GIB
        return {"verdict": "pass" if enough else "fail", "utc": start.now(), "snapshot_sha256": start.sha256(path),
                "reason": None if enough else f"the Mac has {free} bytes free", "mac_free_bytes": free}

    def after(self, number, _run_dir, window):
        path = self.snapshot(number, "after")
        judge = self.directory / f"{number}-judge.json"
        judge.unlink(missing_ok=True)
        good = start.clock_tool("judge", "--before", str(self.directory / f"{number}-before.json"), "--after",
                                str(path), "--json-out", str(judge)) == 0
        asked = {"verdict": "pass" if good else "fail", "utc": start.now(), "snapshot_sha256": start.sha256(path)}
        return {**asked, "host": self.host(number, window, asked)}

    def host(self, number, window, asked):
        """By the pilot's own code. The window is in the lab's time; the Mac's samples are converted to it."""
        first, _, last = window.partition(",")
        row = {"window": {"cpu_start": {"utc": first}, "drain_end": {"utc": last}, "cpu_end": {"utc": last}},
               "clock_guard": {"before": self.given.get((number, "before")), "after": asked}}
        end = final.seconds(last)
        offsets = final.clock_offsets(self.directory, number)
        least = min((offset for offset in offsets if offset is not None), default=0)
        mac = lab = []
        give_up = time.monotonic() + SAMPLES_WAIT_S
        while end is not None:
            mac = final.timed(final.lines(self.out / "host-mac.ndjson")[0])
            lab = final.timed(self.lab_samples())
            if mac and lab and mac[-1][0] + least > end and lab[-1][0] > end:
                break
            if time.monotonic() >= give_up:
                raise ValueError(f"run {number}: a host has no sample after the end of the window")
            time.sleep(1)
        limited, reasons, figures = final.host_figures(row, mac, lab, offsets)
        start.say(f"run {number}: the hosts {'disturbed it: ' + json.dumps(reasons) if limited else 'were quiet'}")
        return {"limited": limited, "reasons": reasons, "figures": figures}

    def lab_samples(self):
        text = start.output(*start.SSH, f"tail -n {LAB_SAMPLES} {shlex.quote(self.state['series'])}/host-lab.ndjson")
        found = []
        for line in text.splitlines():
            try:
                found.append(json.loads(line))
            except ValueError:
                continue
        return [value for value in found if isinstance(value, dict)]

    def copy(self, number, run_dir, _window):
        """Whether the Mac holds the event file as the lab recorded it, on its disk."""
        start.say(f"run {number}: copying")
        copies = self.out / "lab"
        result = {"verified": False, "reason": "the run could not be copied"}
        copied = start.copy_from_lab(run_dir, copies, ["events.ndjson"])
        if copied:
            try:
                force_copy(copies / os.path.basename(run_dir), self.out)
            except OSError as error:
                copied, result["reason"] = False, f"the copy could not be forced to the Mac's disk: {error}"
        if copied:
            done = subprocess.run([sys.executable, "-I", str(HERE / "event-file.py"), "verify", "--run-dir",
                                   str(copies / os.path.basename(run_dir))], capture_output=True, text=True,
                                  timeout=COPY_TIMEOUT_S, check=False, stdin=subprocess.DEVNULL)
            result = json.loads(done.stdout)
        good = result["verified"] is True
        start.say(f"run {number}: copy {'as recorded in the lab' if good else 'NOT GOOD: ' + str(result['reason'])}")
        return {**result, "verdict": "pass" if good else "fail", "utc": start.now(),
                "mac_free_bytes": start.mac_free_bytes()}


class Series(start.Series):
    """The lab's command in this terminal, as in pilot-start.py; other lines, other answers."""

    def __init__(self, out, state, config, sampler):
        super().__init__(out, state, config)
        self.answers, self.sampler = Answers(out, config, state), sampler

    def line(self, text):
        if SAMPLE_NOW in text:
            self.sampler.sample_now()
        elif match := SERIES_DIR.search(text):
            if start.LAB_RUN.match(match[1]) and self.state["series"] is None:
                self.state["series"] = match[1]
                start.write_json(self.out / "state.json", self.state)
        elif match := start.SERIES_EXIT.search(text):
            self.state["series_exit"] = int(match[1])
            start.write_json(self.out / "state.json", self.state)
        elif match := ASK.search(text):
            number, phase, _, run_dir, window, target = match.groups()
            place = "copy/{}.json" if phase == "copy" else "mac/{}-" + phase + ".json"
            if (self.state["series"] is not None and start.LAB_RUN.match(run_dir)
                    and target == f"{self.state['series']}/{place.format(number)}"):
                self.answers.requests.put((self.answers.answer, number, phase, run_dir, window, target))


def series_command(config, purpose, rounds=None):
    more = "" if rounds is None else f"--rounds {rounds} "
    return (f"cd {start.lab_path(config['checkout'])} || exit 1; python3 -I {start.LAB_PATH}/run-baseline.py "
            f"--confirm-host {start.LAB} --purpose {purpose} --build-dir {start.lab_path(config['build_dir'])} {more}"
            f"--mac-timeout-s {start.CLOCK_TIMEOUT_S} --copy-timeout-s {COPY_TIMEOUT_S}; s=$?; "
            f'echo "[pilot-start] series exit $s"; exit "$s"')


def run_series(config, out, purpose, sampler, rounds=None):
    state = {"purpose": purpose, "rounds": rounds, "started_utc": start.now(), "series": None, "series_exit": None, "also": []}
    start.write_json(out / "state.json", state)
    start.say("\a>>> NOW: when the line \"[sudo] password\" appears, type the lab password and press Enter. <<<")
    code = None
    try:
        code = Series(out, state, config, sampler).run(series_command(config, purpose, rounds))
    finally:
        sampler.stop()
        start.write_json(out / "state.json", {**state, "ended_utc": start.now(), "ssh_exit": code})
    start.say(f"the series ended with exit {state['series_exit']}")
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=("check", "space", "trial", "short", "cause-test", "baseline", "finish"))
    parser.add_argument("directory", nargs="?")
    parser.add_argument("--config", default="~/.agentforge/baseline-start.json")
    parser.add_argument("--rounds", type=int)
    arguments = parser.parse_args()
    if arguments.rounds is not None and (arguments.action != "cause-test" or arguments.rounds < 1):
        parser.error("--rounds N is for the cause test only")
    if (arguments.action == "finish") != (arguments.directory is not None):
        parser.error("finish, and only finish, takes the directory of the results")
    config = start.read_config(arguments.config)
    if arguments.action == "finish":
        out = pathlib.Path(arguments.directory).resolve()
        state = json.loads((out / "state.json").read_text(encoding="utf-8"))
        return 0 if start.finish(config, out, state, "baseline-final") and state["series_exit"] == 0 else 1
    if arguments.action != "check" and not sys.stdin.isatty():
        parser.error("needs a terminal: the lab password is typed here")

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = pathlib.Path(config["out_root"]) / f"{stamp}-baseline-{arguments.action}"
    out.mkdir(mode=0o700, parents=True)
    start.say(f"results: {out}")
    sampler, code = start.until_quiet(config, out, arguments.action)
    if sampler is None:
        return code
    state = run_series(config, out, arguments.action, sampler, arguments.rounds)
    good = start.finish(config, out, state, "baseline-final") and state["series_exit"] == 0
    start.say(f"results: {out}")
    start.say("DONE. The series ended as it should; its records are copied and checked." if good else
              "The series or a step after it is not complete. Please leave everything as it is.")
    return 0 if good else 1


if __name__ == "__main__":
    sys.exit(main())
