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
--relay stands in for `ssh -t`: the output also goes to standard output, the input of the caller's
terminal is passed on, and no request is answered (the caller does that).
--kill-at sends SIGHUP to the command's process group when its output holds the text, and goes on
sending it until the group has ended: a lost connection hangs up more than once.
Exit code: the command's, or 128 plus the signal.
"""
import argparse
import json
import os
import pty
import re
import select
import signal
import sys
import threading
import time
import tty

REQUEST = re.compile(
    r"\[pilot-clock\] request number=(\d+) phase=(before|after) attempt=(\d) run_dir=(\S+) answer=(\S+)"
)


def hang_up(group: int) -> None:
    for _ in range(500):
        try:
            os.killpg(group, signal.SIGHUP)
        except OSError:
            return
        time.sleep(0.02)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--log", required=True)
    parser.add_argument("--answers")
    parser.add_argument("--kill-at")
    parser.add_argument("--relay", action="store_true")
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
    if options.relay:
        tty.setraw(sys.stdin.fileno())
    killed = False
    pending = b""
    with open(options.log, "wb") as log:
        while True:
            if options.relay and sys.stdin in select.select([terminal, sys.stdin], [], [])[0]:
                os.write(terminal, os.read(sys.stdin.fileno(), 1024))
                continue
            try:
                data = os.read(terminal, 65536)
            except OSError:  # Linux: EIO when the command has closed the terminal
                break
            if not data:
                break
            log.write(data)
            log.flush()
            if options.relay:
                os.write(sys.stdout.fileno(), data)
            pending += data
            *lines, pending = pending.split(b"\n")
            for raw in lines:
                line = raw.decode("utf-8", "replace").rstrip("\r")
                if options.kill_at and not killed and options.kill_at in line:
                    killed = True
                    threading.Thread(target=hang_up, args=(pid,), daemon=True).start()
                match = REQUEST.search(line)
                if match is None or options.relay:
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
