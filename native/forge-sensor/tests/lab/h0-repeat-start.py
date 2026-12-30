#!/usr/bin/env python3
"""The commands of the repeated measurement (h0-repeat.py), on the Mac. It changes nothing on the Mac's settings
and installs nothing.

  h0-repeat-start.py build --from REPOSITORY --kept DIR
      The two checkouts and the four builds in the lab, one after the other: build, copy what is kept to the
      Mac, check it there, remove the rest in the lab. After A's Debug build the comparison with the programs of
      8 December; when their machine code differs, it ends there. No password, no quiet time.
  h0-repeat-start.py check               every start condition, once; nothing is started
  h0-repeat-start.py run                 conditions, quiet time, the series, copies, final record
  h0-repeat-start.py finish <directory>  the steps after the series again, for a series that was cut off

  --config FILE   default ~/.agentforge/h0-repeat.json, with the members of baseline-start.json; "commit" and
                  "checkout" are those of these programs

The conditions, the quiet time, the samples, the answers to the lab and the way the password reaches ssh are those
of baseline-start.py and pilot-start.py, whose code this program uses. Beside them the Mac needs room for all event
files at their full size and 10 GiB more before the start. Before every single copy the 10 GiB are checked again.

Exit status: 0 done, and the series ended as it should; 1 it did not; 2 usage; 3 not started.
"""

import argparse
import datetime
import importlib.util
import json
import pathlib
import shlex
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


common = module("baseline-start")
repeat = module("h0-repeat")
start = common.start
start.SUMMARIES["-h0-repeat-series"] = "h0-repeat.json"

ALL_EVENT_FILES = 13 * 10**9  # 18 runs, by the plan's worst case for each
BUILD_LIMIT_S = 3 * 3600
ORDER = (("A", "debug"), ("B", "debug"), ("A", "release"), ("B", "release"))


def series_command(config):
    return (f"cd {start.lab_path(config['checkout'])} || exit 1; python3 -I {start.LAB_PATH}/h0-repeat.py "
            f"--confirm-host {start.LAB} --mac-timeout-s {start.CLOCK_TIMEOUT_S} "
            f"--copy-timeout-s {common.COPY_TIMEOUT_S}; s=$?; "
            'echo "[pilot-start] series exit $s"; exit "$s"')


def in_lab(config, log, *arguments):
    """h0-repeat-build.py in the lab, without a terminal; its output in the log. True when it ended with 0."""
    command = f"cd {start.lab_path(config['checkout'])} && python3 -I {start.LAB_PATH}/h0-repeat-build.py " + " ".join(
        start.lab_path(each) for each in arguments)
    start.say("lab: " + " ".join(arguments))
    with open(log, "ab") as file:
        try:
            done = subprocess.run([*start.SSH, command], stdin=subprocess.DEVNULL, stdout=file,
                                  stderr=subprocess.STDOUT, timeout=BUILD_LIMIT_S, check=False)
        except subprocess.TimeoutExpired:
            return False
    return done.returncode == 0


def copy_build(code, build, out):
    """The digest of the checked copy of one build's digest list, or None."""
    source = f"{repeat.CODE[code][1]}/{repeat.BUILDS[build]}"
    target = out / "builds" / f"{code}-{build}"
    target.mkdir(parents=True)
    text = start.output(*start.SSH, f"cat {shlex.quote(source)}/digests.sha256")
    names = [line.split("  ", 1)[1] for line in text.splitlines() if "  " in line]
    if not names or any(name.startswith("/") or ".." in name for name in names):
        return None
    if start.mac_free_bytes() < (start.MAC_KEEP_GIB + 1) * start.GIB:
        start.say("the Mac has too little room for the copy")
        return None
    done = subprocess.run(["rsync", "-a", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10", "--files-from=-",
                           f"{start.LAB}:{source}/", str(target)], check=False, text=True,
                          input="".join(f"{name}\n" for name in [*names, "digests.sha256"]))
    if done.returncode != 0:
        return None
    copied = (target / "digests.sha256").read_text(encoding="utf-8")
    if copied != text or any(start.sha256(target / name) != digest for digest, name in
                             (line.split("  ", 1) for line in copied.splitlines())):
        return None
    common.force_copy(target, out)
    return start.sha256(target / "digests.sha256")


def build_all(config, out, origin, kept):
    log = out / "build.log"
    if repeat.OWNER_DECISION is None:
        start.say("NOT STARTED: the owner has not decided about the removals of this series")
        return 3
    if not in_lab(config, log, "sources", "--from", origin):
        start.say(f"NOT DONE: the checkouts; see {log}")
        return 1
    for code, build in ORDER:
        which = ("--code", code, "--build", build)
        if not in_lab(config, log, "make", *which):
            start.say(f"NOT DONE: the build; see {log}")
            return 1
        if (code, build) == ORDER[0] and not in_lab(config, log, "same-code", "--kept", kept):
            start.say(f"STOP: not shown that the machine code is that of 8 December; see {log}")
            return 1
        digest = copy_build(code, build, out)
        if digest is None:
            start.say(f"NOT DONE: the copy of {code} {build} is not as in the lab; nothing of it is removed")
            return 1
        if not in_lab(config, log, "clean", *which, "--copied", digest):
            start.say(f"NOT DONE: the cleaning; see {log}")
            return 1
    start.say(f"four builds made, copied, checked and cleaned; {out}")
    return 0


def enough_room(free):
    return free >= ALL_EVENT_FILES + start.MAC_KEEP_GIB * start.GIB


def not_ready(config):
    """None when the lab has the recorded checkouts and builds; otherwise what it says."""
    command = f"cd {start.lab_path(config['checkout'])} && python3 -I {start.LAB_PATH}/h0-repeat.py --ready"
    try:
        done = subprocess.run([*start.SSH, command], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                              timeout=120, check=False)
    except subprocess.TimeoutExpired:
        return "nothing"
    return None if done.returncode == 0 else (done.stdout + done.stderr).strip()[-500:] or "nothing"


def run_series(config, out, sampler):
    state = {"purpose": repeat.PURPOSE, "started_utc": start.now(), "series": None, "series_exit": None, "also": []}
    start.write_json(out / "state.json", state)
    start.say("\a>>> NOW: when the line \"[sudo] password\" appears, type the lab password and press Enter. <<<")
    code = None
    try:
        code = common.Series(out, state, config, sampler).run(series_command(config))
    finally:
        sampler.stop()
        start.write_json(out / "state.json", {**state, "ended_utc": start.now(), "ssh_exit": code})
    start.say(f"the series ended with exit {state['series_exit']}")
    return state


def finish(config, out, state):
    return start.finish(config, out, state, "h0-repeat-final") and state["series_exit"] == 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=("build", "check", "run", "finish"))
    parser.add_argument("directory", nargs="?")
    parser.add_argument("--config", default="~/.agentforge/h0-repeat.json")
    parser.add_argument("--from", dest="origin")
    parser.add_argument("--kept")
    arguments = parser.parse_args()
    if (arguments.action == "finish") != (arguments.directory is not None):
        parser.error("finish, and only finish, takes the directory of the results")
    if (arguments.action == "build") != (None not in (arguments.origin, arguments.kept)):
        parser.error("build, and only build, takes --from and --kept")
    config = start.read_config(arguments.config)
    if arguments.action == "finish":
        out = pathlib.Path(arguments.directory).resolve()
        return 0 if finish(config, out, json.loads((out / "state.json").read_text(encoding="utf-8"))) else 1
    if arguments.action == "run" and not sys.stdin.isatty():
        parser.error("needs a terminal: the lab password is typed here")

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = pathlib.Path(config["out_root"]) / f"{stamp}-h0-repeat-{arguments.action}"
    out.mkdir(mode=0o700, parents=True)
    start.say(f"results: {out}")
    if arguments.action == "build":
        return build_all(config, out, arguments.origin, arguments.kept)
    free = start.mac_free_bytes()
    if not enough_room(free):
        start.say(f"NOT STARTED: the Mac has {free} bytes free, needed: {ALL_EVENT_FILES} for the event files and "
                  f"{start.MAC_KEEP_GIB} GiB beside them")
        return 3
    if (reason := not_ready(config)) is not None:
        start.say(f"NOT STARTED: the lab says: {reason}")
        return 3
    sampler, code = start.until_quiet(config, out, arguments.action)
    if sampler is None:
        return code
    good = finish(config, out, run_series(config, out, sampler))
    start.say(f"results: {out}")
    start.say("DONE. The series ended as it should; its records are copied and checked." if good else
              "The series or a step after it is not complete. Please leave everything as it is.")
    return 0 if good else 1


if __name__ == "__main__":
    sys.exit(main())
