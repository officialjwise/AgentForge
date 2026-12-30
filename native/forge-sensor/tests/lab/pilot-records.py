#!/usr/bin/env python3
"""Records of a capacity pilot series in the guest, and their check on the Mac (pre-registration
sections 3 and 6). Reads and writes files only; no privilege; Python 3 standard library.

  pilot-records.py sample --out-dir DIR [--interval S]
      Until SIGTERM or SIGHUP, every S seconds (10): one line in DIR/host-lab.ndjson with the raw CPU line of
      /proc/stat, the raw /proc/pressure files and the load average, on both clocks. A file that
      cannot be read is null. Started by run-pilot.sh for the time of a series. SIGUSR1: one line at once,
      beside the regular ones.

  pilot-records.py manifest --series DIR [--also DIR ...]
      Writes DIR/MANIFEST.sha256 over every file of the series directory, of the run directories its
      step logs name, and of the further directories, with paths relative to DIR's parent. Prints one
      JSON object: the manifest's own digest, the number of files, their bytes, the directories. An event
      file that was removed after its copy was checked (events-removed.json) is listed with the digest
      the lab recorded; an original beside its compressed copy is not copied, and named in "not_listed".

  pilot-records.py check --root DIR --manifest FILE
      Compares the copies below DIR with the manifest: every file is there with its digest, and no
      other file is in its directories. Prints one JSON object. Exit 1 when it does not hold.
"""

import argparse
import datetime
import hashlib
import json
import os
import re
import signal
import sys
import time

MANIFEST = "MANIFEST.sha256"
RUN_DIRECTORY = re.compile(r"^\[harness\] run directory: (\S+)\s*$", re.MULTILINE)


def moment():
    monotonic = time.clock_gettime_ns(time.CLOCK_MONOTONIC)
    seconds, nanoseconds = divmod(time.time_ns(), 1_000_000_000)
    utc = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    return {"utc": f"{utc:%Y-%m-%dT%H:%M:%S}.{nanoseconds:09d}Z", "monotonic_ns": str(monotonic)}


def raw(path, first_line=False):
    try:
        with open(path, encoding="ascii") as file:
            return (file.readline() if first_line else file.read()).strip()
    except (OSError, ValueError):
        return None


def command_sample(arguments):
    stopping, asked = [], []
    for name in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, lambda *_: stopping.append(True))
    signal.signal(signal.SIGUSR1, lambda *_: asked.append(True))
    due = time.monotonic()
    with open(os.path.join(arguments.out_dir, "host-lab.ndjson"), "a", encoding="utf-8") as file:
        while True:
            line = {"schema": "agentforge.lab.host_sample", "schema_version": "1.0", "host": "lab",
                    **moment(), "ticks_per_second": os.sysconf("SC_CLK_TCK"),
                    "cpu": raw("/proc/stat", first_line=True), "loadavg": raw("/proc/loadavg"),
                    "pressure": {name: raw(f"/proc/pressure/{name}") for name in ("cpu", "io", "memory")}}
            file.write(json.dumps(line) + "\n")
            file.flush()
            if stopping:  # one last sample after the stop, so that the window has an end
                return 0
            if asked:
                asked.pop()
            else:
                due += arguments.interval
            while not stopping and not asked and time.monotonic() < due:
                time.sleep(min(0.2, max(0.0, due - time.monotonic())))


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            value.update(block)
    return value.hexdigest()


def files_below(root, directory):
    """Every file below root/directory, as paths relative to root; a link is an error."""
    found = []
    for base, directories, names in os.walk(os.path.join(root, directory)):
        directories.sort()
        for name in sorted(names):
            path = os.path.join(base, name)
            if os.path.islink(path) or not os.path.isfile(path):
                raise ValueError(f"not a regular file: {path}")
            found.append(os.path.relpath(path, root))
    return found


def event_files(root, name):
    """(lines for removed files, their bytes, paths that stay in the lab) of one directory's event files."""
    base = os.path.join(root, name)

    def load(file):
        try:
            with open(os.path.join(base, file), encoding="utf-8") as source:
                value = json.load(source)
        except (OSError, ValueError):
            return {}
        return value if isinstance(value, dict) else {}

    def there(file):
        return os.path.lexists(os.path.join(base, file))

    removed, record = load("events-removed.json"), load("event-file.json")
    if removed.get("removed") is True and not there("events.ndjson.gz"):
        return [f"{removed['gz_sha256']}  {name}/events.ndjson.gz\n"], removed["gz_bytes"], []
    if record.get("complete") is True and there("events.ndjson.gz") and there("events.ndjson"):
        return [], 0, [f"{name}/events.ndjson"]
    return [], 0, []


def command_manifest(arguments):
    series = os.path.abspath(arguments.series)
    root = os.path.dirname(series)
    directories = [series]
    for name in sorted(os.listdir(series)):
        if name.startswith("step-") and name.endswith(".log"):
            with open(os.path.join(series, name), encoding="utf-8", errors="replace") as file:
                directories += RUN_DIRECTORY.findall(file.read())
    directories += arguments.also
    names = []
    for directory in directories:
        directory = os.path.abspath(directory)
        if os.path.dirname(directory) != root or not os.path.isdir(directory):
            print(f"pilot-records: not a directory beside the series: {directory}", file=sys.stderr)
            return 2
        if os.path.basename(directory) not in names:
            names.append(os.path.basename(directory))
    lines, size, not_listed = [], 0, []
    for name in names:
        gone, gone_bytes, kept = event_files(root, name)
        lines += gone
        size += gone_bytes
        not_listed += kept
        for path in files_below(root, name):
            if path == os.path.join(names[0], MANIFEST) or path in kept:
                continue
            lines.append(f"{digest(os.path.join(root, path))}  {path}\n")
            size += os.path.getsize(os.path.join(root, path))
    target = os.path.join(series, MANIFEST)
    with open(target + ".tmp", "w", encoding="utf-8") as file:
        file.writelines(lines)
    os.replace(target + ".tmp", target)
    json.dump({"manifest_sha256": digest(target), "files": len(lines), "bytes": size,
               "directories": names, "not_listed": not_listed}, sys.stdout)
    print()
    return 0


def command_check(arguments):
    with open(arguments.manifest, encoding="utf-8") as file:
        entries = [line.rstrip("\n").split("  ", 1) for line in file]
    expected = {path: value for value, path in entries}
    missing, different, size = [], [], 0
    for path, value in expected.items():
        copy = os.path.join(arguments.root, path)
        if not os.path.isfile(copy):
            missing.append(path)
        elif digest(copy) != value:
            different.append(path)
        else:
            size += os.path.getsize(copy)
    present = set()
    for directory in {path.split("/", 1)[0] for path in expected}:
        if os.path.isdir(os.path.join(arguments.root, directory)):
            present.update(files_below(arguments.root, directory))
    extra = sorted(present - set(expected) - {os.path.relpath(arguments.manifest, arguments.root)})
    good = bool(expected) and not (missing or different or extra)
    json.dump({"verified": good, "manifest_sha256": digest(arguments.manifest), "files": len(expected),
               "bytes": size, "missing": missing, "different": different, "extra": extra}, sys.stdout)
    print()
    return 0 if good else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    sample = commands.add_parser("sample")
    sample.add_argument("--out-dir", required=True)
    sample.add_argument("--interval", type=float, default=10)
    sample.set_defaults(run=command_sample)
    manifest = commands.add_parser("manifest")
    manifest.add_argument("--series", required=True)
    manifest.add_argument("--also", action="append", default=[])
    manifest.set_defaults(run=command_manifest)
    check = commands.add_parser("check")
    check.add_argument("--root", required=True)
    check.add_argument("--manifest", required=True)
    check.set_defaults(run=command_check)
    arguments = parser.parse_args()
    return arguments.run(arguments)


if __name__ == "__main__":
    sys.exit(main())
