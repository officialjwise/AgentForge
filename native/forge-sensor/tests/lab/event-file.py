#!/usr/bin/env python3
"""The event file of one capacity step: compressed, checked, copied, removed (1D-P baseline). Needs no
privilege; Python 3 standard library only. The names in a run directory are fixed:

  events.ndjson        the events as the loader wrote them (I1)
  events.ndjson.gz     the same content compressed
  event-file.json      lines, bytes and SHA-256 of the content, bytes and SHA-256 of the compressed file
  event-scan.json      what one pass over the content found
  space.ndjson         the free space, once a second; space.low exists once it was below the minimum
  events-removed.json  what was removed from the lab, on whose answer

  event-file.py need --opens N
      Prints the bytes a run of N opens can hold at its largest, its compressed copy included.
  event-file.py watch --run-dir DIR --min-free BYTES [--interval S]
      Until SIGTERM: the free space of DIR's file system, once every S seconds (1).
  event-file.py export --run-dir DIR --report FILE [--limit-s S] -- COMMAND ...
      Runs the export program, which writes to DIR/events.ndjson by way of DIR/events.ndjson.tmp, with a
      named pipe in that place, and compresses what comes out of it. The export program is unchanged.
  event-file.py pack --run-dir DIR [--limit-s S]
      Compresses DIR/events.ndjson. The original stays.
  event-file.py scan --run-dir DIR --workload-cgroup ID [--control-cgroup ID] [--forbid TEXT ...]
      One pass over the content, line by line, from the compressed file when there is one.
  event-file.py verify --run-dir DIR
      On a copy: the compressed file and its content against event-file.json. Prints one JSON object.
  event-file.py remove --series DIR --number N
      Removes events.ndjson and events.ndjson.gz, and nothing else, of run N of a series: the run directory
      is the one in the series' own finished row N, and the Mac's answer SERIES/copy/N.json shows a complete
      copy with the digests this program recorded in the lab, and at least 10 GiB free on the Mac. Refused
      unless the series is a baseline, a trial or a cause test.

export ends its program when its time is over, when space.low appears and on SIGTERM or SIGHUP. Limit: when
event-file.py itself is killed, the program ends at its next write into the pipe; one that hangs without
writing stays. The run has failed then (there is no event-file.json), and the next run refuses to start while
that program is there.

export and pack read the compressed file back before they say it is complete, and stop when space.low
appears or their time is over. A stopped export or pack leaves its source as it was.

Exit status: 0 done; 1 it failed or was refused, and nothing was removed; 2 usage; 3 stopped for lack of
space.
"""

import argparse
import datetime
import gzip
import hashlib
import json
import os
import re
import select
import signal
import stat
import subprocess
import sys
import time
import zlib

RAW, PACKED = "events.ndjson", "events.ndjson.gz"
RECORD, SCAN, REMOVED = "event-file.json", "event-scan.json", "events-removed.json"
SPACE, LOW = "space.ndjson", "space.low"
BLOCK = 1 << 20
GIB = 1 << 30
MAC_MIN_FREE = 10 * GIB
# The longest line of the pilot had 1,241 bytes; its files became 35 and 38 times smaller.
BYTES_PER_EVENT, COMPRESSION = 1250, 20
# The collector's spool (64 MiB) and the small files of a run.
OTHER_BYTES = 128 << 20
# DEC-1D-311: the baseline. DEC-1D-312: also the trials and the cause test, under the same rules.
# DEC-1D-329: also the load of 8 December again (1D-P.1).
REMOVAL_PURPOSES = ("baseline", "trial", "cause-test", "h0-repeat")
RUN_NAME = re.compile(r"[0-9]{8}T[0-9]{6}Z-file-net-capacity(-delivery)?\Z")


class Stopped(Exception):
    """Lack of space."""


class Failed(Exception):
    pass


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def write_json(path, value):
    with open(path + ".tmp", "w", encoding="utf-8") as file:
        json.dump(value, file)
        file.write("\n")
        file.flush()
        os.fsync(file.fileno())
    os.replace(path + ".tmp", path)


def load(path):
    try:
        with open(path, encoding="utf-8") as file:
            value = json.load(file)
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def is_digest(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def file_digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(BLOCK), b""):
            value.update(block)
    return value.hexdigest()


# --- space ----------------------------------------------------------------------------------------

def command_need(arguments):
    content = arguments.opens * BYTES_PER_EVENT
    # I1 holds the original and its compressed copy; I2 the receiver's log and the compressed export.
    print(content + content // COMPRESSION + OTHER_BYTES)
    return 0


def free_bytes(path):
    state = os.statvfs(path)
    return state.f_bavail * state.f_frsize


def command_watch(arguments):
    stopping = []
    for name in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(name, lambda *_: stopping.append(True))
    low = os.path.join(arguments.run_dir, LOW)
    due = time.monotonic()
    with open(os.path.join(arguments.run_dir, SPACE), "a", encoding="utf-8") as file:
        while True:
            last = bool(stopping)
            sample = {"utc": utc_now(), "monotonic_ns": str(time.clock_gettime_ns(time.CLOCK_MONOTONIC)),
                      "free_bytes": free_bytes(arguments.run_dir), "min_free_bytes": arguments.min_free}
            if sample["free_bytes"] < arguments.min_free and not os.path.exists(low):
                write_json(low, sample)
            file.write(json.dumps(sample) + "\n")
            file.flush()
            if last:  # one sample after the stop, so that the watch has an end
                return 0
            due = max(due + arguments.interval, time.monotonic())
            while not stopping and time.monotonic() < due:
                time.sleep(min(0.1, max(0.0, due - time.monotonic())))


# --- compression ----------------------------------------------------------------------------------

class Limits:
    """Both stops of export and pack: the time limit, and space.low."""

    def __init__(self, run_dir, seconds):
        self.low, self.seconds = os.path.join(run_dir, LOW), seconds
        self.end, self.next = time.monotonic() + seconds, 0.0

    def check(self):
        now = time.monotonic()
        if now > self.end:
            raise Failed(f"not done within {self.seconds} s")
        if now >= self.next:
            self.next = now + 0.2
            if os.path.exists(self.low):
                raise Stopped("the free space fell below the minimum")


class Packer:
    """Writes events.ndjson.gz; it has its name only when finish() returned."""

    def __init__(self, run_dir):
        self.path = os.path.join(run_dir, PACKED)
        self.temporary = self.path + ".tmp"
        descriptor = os.open(self.temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        self.file = os.fdopen(descriptor, "wb")
        self.gzip = gzip.GzipFile(filename="", mode="wb", compresslevel=1, fileobj=self.file, mtime=0)
        self.digest, self.lines, self.bytes, self.last = hashlib.sha256(), 0, 0, b"\n"

    def write(self, data):
        self.digest.update(data)
        self.lines += data.count(b"\n")
        self.bytes += len(data)
        self.last = data[-1:]
        self.gzip.write(data)

    def finish(self, limits):
        self.gzip.close()
        self.file.flush()
        os.fsync(self.file.fileno())
        self.file.close()
        if self.last != b"\n":
            raise Failed("the last line is cut off")
        found = {"lines": self.lines, "bytes": self.bytes, "sha256": self.digest.hexdigest(),
                 "gz_bytes": os.path.getsize(self.temporary), "gz_sha256": file_digest(self.temporary)}
        if content_figures(self.temporary, limits) != {name: found[name] for name in ("lines", "bytes", "sha256")}:
            raise Failed("the compressed file does not give the content back")
        os.replace(self.temporary, self.path)
        directory = os.open(os.path.dirname(self.path), os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
        return found

    def discard(self):
        """A cut-off copy; its source is still there."""
        self.gzip.fileobj = None  # nothing is written any more, not even when it is collected
        self.file.close()
        try:
            os.unlink(self.temporary)
        except FileNotFoundError:
            pass


def content_figures(path, limits=None):
    digest, lines, size = hashlib.sha256(), 0, 0
    with gzip.open(path, "rb") as file:
        while data := file.read(BLOCK):
            digest.update(data)
            lines += data.count(b"\n")
            size += len(data)
            if limits is not None:
                limits.check()
    return {"lines": lines, "bytes": size, "sha256": digest.hexdigest()}


def absent(run_dir, *names):
    for name in names:
        if os.path.lexists(os.path.join(run_dir, name)):
            raise Failed(f"{name} is already there")


def packing(arguments, source, work):
    """Runs work(packer, limits, record) and writes event-file.json, however it ends."""
    record = {"schema": "agentforge.lab.event_file", "schema_version": "1.0", "source": source, "complete": False,
              "fault": None, "limit_s": arguments.limit_s, "started_utc": utc_now()}
    begin, code, packer = time.monotonic(), 1, None
    try:
        absent(arguments.run_dir, RECORD, PACKED, PACKED + ".tmp")
        limits = Limits(arguments.run_dir, arguments.limit_s)
        packer = Packer(arguments.run_dir)
        work(packer, limits, record)
        record["complete"], code = True, 0
    except Stopped as error:
        record["fault"], code = str(error), 3
    except (Failed, OSError, EOFError, ValueError, zlib.error) as error:
        record["fault"] = str(error)
    finally:
        if code != 0 and packer is not None:
            packer.discard()
    record["elapsed_s"] = round(time.monotonic() - begin, 3)
    if record["fault"] is not None:
        print(f"event-file: {source}: {record['fault']}", file=sys.stderr)
        if record["fault"].endswith("is already there"):
            return code  # the record of an earlier call stays
    write_json(os.path.join(arguments.run_dir, RECORD), record)
    return code


def command_pack(arguments):
    def work(packer, limits, record):
        path = os.path.join(arguments.run_dir, RAW)
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "rb") as file:
            before = os.fstat(file.fileno())
            if not stat.S_ISREG(before.st_mode):
                raise Failed(f"{RAW} is not a regular file")
            while data := file.read(BLOCK):
                packer.write(data)
                limits.check()
            after = os.fstat(file.fileno())
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns) or packer.bytes != after.st_size:
            raise Failed(f"{RAW} changed while it was read")
        record.update(packer.finish(limits), original={"bytes": after.st_size, "mtime_ns": str(after.st_mtime_ns)})

    return packing(arguments, "pack", work)


def drain(pipe, child, packer, limits):
    """Everything the child writes into the pipe, until it has ended and the pipe is empty."""
    while True:
        limits.check()
        ended = child.poll() is not None  # before the read: what it wrote is in the pipe by then
        ready, _, _ = select.select([pipe], [], [], 0.2)
        try:
            data = os.read(pipe, BLOCK) if ready else None
        except BlockingIOError:
            data = None
        if data:
            packer.write(data)
        elif ended:
            return
        elif data == b"":  # no writer: before it opens the pipe, and after it closed it
            time.sleep(0.01)


def end_child(child):
    if child is None or child.poll() is not None:
        return
    child.terminate()
    try:
        child.wait(5)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()


def command_export(arguments):
    command = arguments.command[1:] if arguments.command[:1] == ["--"] else arguments.command
    if not command:
        print("event-file: export needs a command", file=sys.stderr)
        return 2
    places = [os.path.join(arguments.run_dir, name) for name in (RAW + ".tmp", RAW)]

    def work(packer, limits, record):
        absent(arguments.run_dir, RAW, RAW + ".tmp")
        child = pipe = None
        try:
            os.mkfifo(places[0], 0o600)
            # Open for reading before the program starts: its own open then never waits.
            pipe = os.open(places[0], os.O_RDONLY | os.O_NONBLOCK)
            child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
            drain(pipe, child, packer, limits)
        finally:
            end_child(child)
            record["command_exit"] = None if child is None else child.returncode
            if pipe is not None:
                os.close(pipe)
            for place in places:  # before any later reader
                if os.path.lexists(place) and stat.S_ISFIFO(os.lstat(place).st_mode):
                    os.unlink(place)
        if child.returncode != 0:
            raise Failed(f"the export program ended with {child.returncode}")
        if any(os.path.lexists(place) for place in places):
            raise Failed("the export program did not write into the pipe")
        found = packer.finish(limits)
        report = load(arguments.report)
        stored = report.get("records") if report else None
        expected = count(stored.get("events")) if isinstance(stored, dict) else None
        if expected != found["lines"]:
            os.unlink(packer.path)
            raise Failed(f"{found['lines']} lines, but the export report says "
                         f"{'nothing' if expected is None else expected}")
        record.update(found)

    return packing(arguments, "export", work)


# --- one pass over the content --------------------------------------------------------------------

def sequence_figures():
    return {"first": None, "last": None, "missing": 0, "not_increasing": 0, "without_number": 0}


def note_sequence(figures, value):
    if not (isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{0,19}", value)):
        figures["without_number"] += 1
        return
    number = int(value)
    if figures["first"] is None:
        figures["first"] = figures["last"] = number
    elif number <= figures["last"]:
        figures["not_increasing"] += 1
    else:
        figures["missing"] += number - figures["last"] - 1
        figures["last"] = number


def command_scan(arguments):
    packed = os.path.join(arguments.run_dir, PACKED)
    record = load(os.path.join(arguments.run_dir, RECORD))
    source = PACKED if os.path.lexists(packed) else RAW
    path = os.path.join(arguments.run_dir, source)
    forbidden = [text.encode() for text in arguments.forbid]
    digest, lines, size, malformed, found = hashlib.sha256(), 0, 0, 0, 0
    control = outside = without = 0
    kinds, sequence = {}, sequence_figures()
    try:
        with (gzip.open(path, "rb") if source == PACKED else open(path, "rb")) as file:
            for line in file:
                digest.update(line)
                lines += 1
                size += len(line)
                found += any(text in line for text in forbidden)
                try:
                    event = json.loads(line)
                    cgroup = event.get("cgroup_id")
                    kind = f"{event.get('schema')} {event.get('event_type') or event.get('operation')}"
                except (ValueError, AttributeError):
                    malformed += 1
                    continue
                kinds[kind] = kinds.get(kind, 0) + 1
                without += not isinstance(cgroup, str)
                control += cgroup is not None and cgroup == arguments.control_cgroup
                outside += cgroup != arguments.workload_cgroup
                note_sequence(sequence, event.get("sequence"))
    except (OSError, EOFError, ValueError, zlib.error) as error:
        print(f"event-file: scan: {error}", file=sys.stderr)
        return 1
    known = malformed == 0 and without == 0
    content = {"lines": lines, "bytes": size, "sha256": digest.hexdigest()}
    write_json(os.path.join(arguments.run_dir, SCAN), {
        "schema": "agentforge.lab.event_scan", "schema_version": "1.0", "source": source, **content,
        "as_recorded": None if source == RAW else
        record is not None and content == {name: record.get(name) for name in content},
        "malformed_lines": malformed, "lines_without_cgroup": without, "lines_with_forbidden_text": found,
        "events_from_control_cgroup": control if known else None,
        "events_outside_workload_cgroup": outside if known else None,
        "events_by_kind": dict(sorted(kinds.items())), "sequence": sequence})
    return 0


# --- the copy and the removal ---------------------------------------------------------------------

def command_verify(arguments):
    """Whether this directory holds the compressed file that its record names, with its content."""
    record = load(os.path.join(arguments.run_dir, RECORD))
    path = os.path.join(arguments.run_dir, PACKED)
    result = {"verified": False, "reason": None}
    try:
        if record is None or record.get("complete") is not True:
            result["reason"] = "no complete event-file.json"
        elif os.path.islink(path) or not os.path.isfile(path):
            result["reason"] = f"{PACKED} is missing"
        else:
            found = {"gz_bytes": os.path.getsize(path), "gz_sha256": file_digest(path)}
            if found["gz_sha256"] == record.get("gz_sha256"):
                found.update(content_figures(path))
            result.update(found)
            wrong = [name for name in ("gz_bytes", "gz_sha256", "lines", "bytes", "sha256")
                     if found.get(name) is None or found[name] != record.get(name)]
            result["verified"] = not wrong
            result["reason"] = "not as recorded: " + ", ".join(wrong) if wrong else None
    except (OSError, EOFError, ValueError, zlib.error) as error:
        result["reason"] = f"not readable: {error}"
    json.dump(result, sys.stdout)
    print()
    return 0 if result["verified"] else 1


def refusal(arguments, run_dir, record, answer):
    """Why nothing may be removed, or None. Every value is compared with what the lab itself recorded."""
    if record is None or record.get("complete") is not True:
        return "event-file.json is missing or says that the file is not complete"
    if not all(is_digest(record.get(name)) for name in ("sha256", "gz_sha256")) or not all(
            count(record.get(name)) is not None for name in ("lines", "bytes", "gz_bytes")):
        return "event-file.json has no valid digests and sizes"
    if answer is None:
        return "there is no readable answer of the Mac"
    if count(answer.get("number")) != arguments.number or answer.get("run_dir") != run_dir:
        return "the answer is for another run"
    if answer.get("verdict") != "pass":
        return f"the Mac says: {answer.get('reason') or 'not passed'}"
    for name in ("gz_sha256", "sha256", "gz_bytes", "bytes", "lines"):
        if answer.get(name) != record[name] or isinstance(answer.get(name), bool):
            return f"{name} of the Mac's copy is not the one recorded in the lab"
    free = count(answer.get("mac_free_bytes"))
    if free is None or free < MAC_MIN_FREE:
        return f"the Mac has {'an unknown number of' if free is None else free} bytes free, needed: {MAC_MIN_FREE}"
    return None


def finished_run(series, number):
    """The run directory of the series' row N. The row is written after the last reader of the event file."""
    if not os.path.isabs(series) or os.path.realpath(series) != series or not os.path.isdir(series):
        raise Failed("the series directory is not a plain absolute path")
    if (load(os.path.join(series, "series.json")) or {}).get("purpose") not in REMOVAL_PURPOSES:
        raise Failed("nothing is removed for a series of this purpose")
    with open(os.path.join(series, "rows.ndjson"), encoding="utf-8") as file:
        rows = [json.loads(line) for line in file]
    found = [row.get("run_dir") for row in rows if count(row.get("number")) == number]
    if len(found) != 1 or not isinstance(found[0], str):
        raise Failed(f"the series has {len(found)} finished rows with the number {number}")
    return found[0]


def wrong_place(run_dir, root):
    """The run directory must be a real directory of this user directly below the root."""
    if not os.path.isabs(run_dir) or os.path.normpath(run_dir) != run_dir or os.path.realpath(run_dir) != run_dir:
        return "the run directory is not a plain absolute path"
    if os.path.dirname(run_dir) != root or not RUN_NAME.fullmatch(os.path.basename(run_dir)):
        return "the run directory is not one of a capacity step beside the series"
    state = os.lstat(run_dir)
    if not stat.S_ISDIR(state.st_mode) or state.st_uid != os.getuid():
        return "the run directory is not a directory of this user"
    return None


def files_to_remove(directory, record):
    """Name and size of the event files, seen through the open directory; Failed when one is not as recorded."""
    found = {}
    for name in (PACKED, RAW):
        try:
            state = os.stat(name, dir_fd=directory, follow_symlinks=False)
        except FileNotFoundError:
            if name == PACKED or record.get("source") == "pack":
                raise Failed(f"{name} is missing in the lab") from None
            continue
        if not stat.S_ISREG(state.st_mode) or state.st_nlink != 1:
            raise Failed(f"{name} is not a plain file")
        found[name] = state
    if RAW in found:
        original = record.get("original") or {}
        if (found[RAW].st_size, str(found[RAW].st_mtime_ns)) != (original.get("bytes"), original.get("mtime_ns")):
            raise Failed(f"{RAW} is not the file that was compressed")
    descriptor = os.open(PACKED, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=directory)
    digest = hashlib.sha256()
    with os.fdopen(descriptor, "rb") as file:
        for block in iter(lambda: file.read(BLOCK), b""):
            digest.update(block)
    if digest.hexdigest() != record["gz_sha256"]:
        raise Failed(f"{PACKED} in the lab is not as recorded")
    return {name: state.st_size for name, state in found.items()}


def command_remove(arguments):
    try:
        run_dir = finished_run(arguments.series, arguments.number)
        if (reason := wrong_place(run_dir, os.path.dirname(arguments.series))) is not None:
            raise Failed(reason)
        directory = os.open(run_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            record = load(os.path.join(run_dir, RECORD))
            answer = load(os.path.join(arguments.series, "copy", f"{arguments.number}.json"))
            if (reason := refusal(arguments, run_dir, record, answer)) is not None:
                raise Failed(reason)
            files = files_to_remove(directory, record)
            note = {"schema": "agentforge.lab.events_removed", "schema_version": "1.0", "number": arguments.number,
                    "removed": False, "files": files, "answer": answer, "utc": utc_now(),
                    **{name: record[name] for name in ("lines", "bytes", "sha256", "gz_bytes", "gz_sha256")}}
            # The note first: a cut between the two steps leaves files too many, never an unexplained gap.
            write_json(os.path.join(run_dir, REMOVED), note)
            for name in files:
                os.unlink(name, dir_fd=directory)
            write_json(os.path.join(run_dir, REMOVED), {**note, "removed": True, "utc": utc_now()})
        finally:
            os.close(directory)
    except (Failed, OSError, ValueError, AttributeError) as error:
        print(f"event-file: nothing more is removed: {error}", file=sys.stderr)
        return 1
    print(f"removed {', '.join(files)} ({sum(files.values())} bytes)")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="action", required=True)
    need = commands.add_parser("need")
    need.add_argument("--opens", type=int, required=True)
    need.set_defaults(run=command_need)
    parsers = {}
    for name, run in (("watch", command_watch), ("export", command_export), ("pack", command_pack),
                      ("scan", command_scan), ("verify", command_verify)):
        parsers[name] = commands.add_parser(name)
        parsers[name].add_argument("--run-dir", required=True)
        parsers[name].set_defaults(run=run)
    parsers["watch"].add_argument("--min-free", type=int, required=True)
    parsers["watch"].add_argument("--interval", type=float, default=1)
    for name in ("export", "pack"):
        parsers[name].add_argument("--limit-s", type=float, default=900)
    parsers["export"].add_argument("--report", required=True)
    parsers["export"].add_argument("command", nargs=argparse.REMAINDER)
    parsers["scan"].add_argument("--workload-cgroup", required=True)
    parsers["scan"].add_argument("--control-cgroup")
    parsers["scan"].add_argument("--forbid", action="append", default=[])
    remove = commands.add_parser("remove")
    remove.add_argument("--series", required=True)
    remove.add_argument("--number", type=int, required=True)
    remove.set_defaults(run=command_remove)
    arguments = parser.parse_args()
    if arguments.action != "watch":
        # So that a hang-up or a stop still ends the export program and takes the pipe away.
        for name in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(name, lambda number, _: sys.exit(128 + number))
    return arguments.run(arguments)


if __name__ == "__main__":
    sys.exit(main())
