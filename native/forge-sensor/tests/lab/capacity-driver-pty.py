#!/usr/bin/env python3
"""Test helper: runs a command in a pseudo-terminal and answers its clock requests.

  capacity-driver-pty.py --log <file> [--answers <file>] [--kill-at <text>] -- <command> [args]

The command gets a real terminal on standard input, output and error, as `ssh -t` gives it. Its
output goes to the log. For each line "[pilot-clock] request ..." the helper writes the answer
file, as the Mac's script does over SSH. The answers file has lines "<number> <phase> <what>" for the
answers that are not "pass" at the first request:
  fail       the verdict is fail
  silent     no answer
  second     no answer to the first attempt, "pass" to the second
  wrong      an answer with another number (the driver must not take it)
  otherdir   an answer for another run directory
--kill-at sends SIGHUP to the command's process group when its output holds the text.
Exit code: the command's, or 128 plus the signal.
"""
import argparse
import json
import os
import pty
import re
import signal
import sys

REQUEST = re.compile(
    r"\[pilot-clock\] request number=(\d+) phase=(before|after) attempt=(\d) run_dir=(\S+) answer=(\S+)"
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--log", required=True)
    parser.add_argument("--answers")
    parser.add_argument("--kill-at")
    parser.add_argument("command", nargs="+")
    options = parser.parse_args()
    special: dict[tuple[str, str], str] = {}
    if options.answers:
        with open(options.answers, encoding="utf-8") as lines:
            for line in lines:
                number, phase, what = line.split()
                special[(number, phase)] = what

    pid, terminal = pty.fork()
    if pid == 0:
        os.execvp(options.command[0], options.command)
    killed = False
    pending = b""
    with open(options.log, "wb") as log:
        while True:
            try:
                data = os.read(terminal, 65536)
            except OSError:  # Linux: EIO when the command has closed the terminal
                break
            if not data:
                break
            log.write(data)
            log.flush()
            pending += data
            *lines, pending = pending.split(b"\n")
            for raw in lines:
                line = raw.decode("utf-8", "replace").rstrip("\r")
                if options.kill_at and not killed and options.kill_at in line:
                    killed = True
                    os.killpg(pid, signal.SIGHUP)
                match = REQUEST.search(line)
                if match is None:
                    continue
                number, phase, attempt, run_dir, answer = match.groups()
                what = special.get((number, phase), "pass")
                if what == "silent" or (what == "second" and attempt == "1"):
                    continue
                body = {
                    "number": int(number) + (1 if what == "wrong" else 0),
                    "phase": phase,
                    "run_dir": "/another/run" if what == "otherdir" else run_dir,
                    "verdict": "fail" if what == "fail" else "pass",
                }
                with open(answer + ".tmp", "w", encoding="utf-8") as out:
                    json.dump(body, out)
                os.replace(answer + ".tmp", answer)
    _, status = os.waitpid(pid, 0)
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return os.WEXITSTATUS(status)


if __name__ == "__main__":
    sys.exit(main())
