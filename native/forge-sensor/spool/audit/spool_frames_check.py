#!/usr/bin/env python3
"""Keyless cross-check of a ForgeSensor spool state directory (test-only, standard library only).

Run it as `python3 -I spool_frames_check.py --state-dir DIR`. It needs no key: it reads only what
native/forge-sensor/spool/FORMAT.md leaves in plaintext.

  * per segment: the header (magic, major version, flags, reserved bytes, segment ID against the
    file name, collector ID), then the number of frames, found by walking the plaintext length
    prefixes and record-index fields. It stops at a torn tail or an impossible length and reports
    them. It cannot tell an authentic frame from a damaged one: that is the audit tool's job.
  * the commit state: its SHA-256 checksum (label "agentforge.sensor.spool.commit.v1", a zero byte
    and the preceding bytes), the settled-through position and the out-of-order entries.

Read-only. It refuses symbolic links. One JSON document goes to stdout.

Exit status: 0 no finding; 1 findings (the report is still printed); 2 usage error or the
directory cannot be read.
"""

import hashlib
import json
import os
import re
import stat
import sys

SEGMENT_MAGIC = b"AFSPOOL\x00"
COMMIT_MAGIC = b"AFSPCMT\x00"
SEGMENT_NAME = re.compile(r"^segment-([0-9]{10})\.afs$")
HEADER_FIXED = 78
INDEX_BYTES = 8
BODY_FIXED = 96
MAX_PAYLOAD = 16 * 1024 * 1024
TAG_BYTES = 16
CHECKSUM_BYTES = 32
COMMIT_FIXED = 45
COMMIT_ENTRY = 13
MAX_COMMIT_ENTRIES = 1_000_000
MAX_SEGMENT_FILE = 1 << 30
COMMIT_LABEL = b"agentforge.sensor.spool.commit.v1"


class Unreadable(Exception):
    """The directory or a file in it cannot be read."""


def read_regular(path, limit):
    try:
        info = os.lstat(path)
    except OSError as error:
        raise Unreadable("cannot stat %s: %s" % (path, error.strerror))
    if stat.S_ISLNK(info.st_mode):
        raise Unreadable("refusing symbolic link %s" % path)
    if not stat.S_ISREG(info.st_mode):
        raise Unreadable("%s is not a regular file" % path)
    if info.st_size > limit:
        raise Unreadable("%s is larger than the check limit" % path)
    try:
        with open(path, "rb") as handle:
            return handle.read()
    except OSError as error:
        raise Unreadable("cannot read %s: %s" % (path, error.strerror))


def be(data):
    return int.from_bytes(data, "big")


def check_segment(path, file_name, name_id):
    data = read_regular(path, MAX_SEGMENT_FILE)
    report = {
        "file": file_name,
        "segment_id": name_id,
        "size_bytes": len(data),
        "header_ok": False,
        "problems": [],
        "encrypted": None,
        "collector_id": None,
        "frames": 0,
        "first_index": None,
        "last_index": None,
        "torn": None,
        "impossible_length": None,
        "index_findings": [],
    }
    problems = report["problems"]
    if len(data) < HEADER_FIXED:
        report["torn"] = {"offset": 0, "detail": "header cut short"}
        return report
    flags = be(data[12:14])
    collector_length = be(data[76:78])
    if data[0:8] != SEGMENT_MAGIC:
        problems.append("bad magic")
    if be(data[8:10]) != 2:
        problems.append("unsupported major version %d" % be(data[8:10]))
    if flags & ~1:
        problems.append("unknown flag bits")
    if be(data[14:16]) != 0:
        problems.append("reserved field is not zero")
    if be(data[16:20]) != name_id:
        problems.append("segment ID %d differs from the file name" % be(data[16:20]))
    if not 1 <= collector_length <= 128:
        problems.append("collector ID length out of range")
    elif len(data) < HEADER_FIXED + collector_length:
        report["torn"] = {"offset": 0, "detail": "header cut short"}
        return report
    else:
        collector = data[HEADER_FIXED:HEADER_FIXED + collector_length]
        if any(byte < 0x21 or byte > 0x7E for byte in collector):
            problems.append("collector ID is not printable ASCII")
        else:
            report["collector_id"] = collector.decode("ascii")
    if problems:
        return report  # the header cannot be trusted: its frames are not walked
    report["header_ok"] = True
    report["encrypted"] = bool(flags & 1)
    trailer = TAG_BYTES if report["encrypted"] else CHECKSUM_BYTES
    minimum = INDEX_BYTES + BODY_FIXED + trailer
    maximum = minimum + MAX_PAYLOAD
    offset = HEADER_FIXED + collector_length
    previous = None
    while offset < len(data):
        left = len(data) - offset
        if left < 4:
            report["torn"] = {"offset": offset, "detail": "incomplete length prefix"}
            break
        length = be(data[offset:offset + 4])
        if length < minimum or length > maximum:
            report["impossible_length"] = {"offset": offset, "length": length}
            break
        if left - 4 < length:
            report["torn"] = {
                "offset": offset,
                "detail": "incomplete frame (%d of %d bytes)" % (left - 4, length),
            }
            break
        index = be(data[offset + 4:offset + 4 + INDEX_BYTES])
        expected = 0 if previous is None else previous + 1
        if previous is not None and index <= previous:
            report["index_findings"].append(
                {"offset": offset, "kind": "repeated_or_decreasing_index", "index": index})
        elif index > expected:
            report["index_findings"].append(
                {"offset": offset, "kind": "gap", "expected": expected, "found": index})
        if previous is None or index > previous:
            previous = index
        if report["first_index"] is None:
            report["first_index"] = index
        report["last_index"] = index
        report["frames"] += 1
        offset += 4 + length
    return report


def check_commit(path):
    report = {"present": False, "checksum_ok": False, "problem": None, "key_id": None,
              "settled_through": None, "out_of_order": []}
    try:
        os.lstat(path)
    except FileNotFoundError:
        return report
    except OSError as error:
        raise Unreadable("cannot stat %s: %s" % (path, error.strerror))
    report["present"] = True
    limit = COMMIT_FIXED + MAX_COMMIT_ENTRIES * COMMIT_ENTRY + CHECKSUM_BYTES
    data = read_regular(path, limit)
    if len(data) < COMMIT_FIXED + CHECKSUM_BYTES:
        report["problem"] = "shorter than the smallest commit state"
        return report
    content, stored = data[:-CHECKSUM_BYTES], data[-CHECKSUM_BYTES:]
    if hashlib.sha256(COMMIT_LABEL + b"\x00" + content).digest() != stored:
        report["problem"] = "checksum mismatch"
        return report
    report["checksum_ok"] = True
    if content[0:8] != COMMIT_MAGIC:
        report["problem"] = "bad magic"
        return report
    report["key_id"] = content[12:28].hex()
    major = be(content[8:10])
    if major != 1:
        report["problem"] = "unsupported major version %d" % major
        return report
    has_pointer = content[28]
    extras = be(content[41:45])
    if has_pointer > 1 or extras > MAX_COMMIT_ENTRIES or len(content) - COMMIT_FIXED != extras * COMMIT_ENTRY:
        report["problem"] = "layout does not match"
        return report
    if has_pointer == 1:
        report["settled_through"] = {"segment_id": be(content[29:33]), "record_index": be(content[33:41])}
    for position in range(extras):
        start = COMMIT_FIXED + position * COMMIT_ENTRY
        state = content[start + 12]
        report["out_of_order"].append({
            "segment_id": be(content[start:start + 4]),
            "record_index": be(content[start + 4:start + 12]),
            "state": {1: "acknowledged", 2: "quarantined"}.get(state, "unknown(%d)" % state),
        })
    return report


def run(state_dir):
    try:
        info = os.lstat(state_dir)
    except OSError as error:
        raise Unreadable("cannot read the state directory %s: %s" % (state_dir, error.strerror))
    if stat.S_ISLNK(info.st_mode):
        raise Unreadable("refusing symbolic link %s" % state_dir)
    if not stat.S_ISDIR(info.st_mode):
        raise Unreadable("%s is not a directory" % state_dir)
    try:
        names = sorted(os.listdir(state_dir))
    except OSError as error:
        raise Unreadable("cannot list %s: %s" % (state_dir, error.strerror))
    segments = []
    for name in names:
        full = os.path.join(state_dir, name)
        if stat.S_ISLNK(os.lstat(full).st_mode):
            raise Unreadable("refusing symbolic link %s" % full)
        match = SEGMENT_NAME.match(name)
        if match and 1 <= int(match.group(1)) <= 0xFFFFFFFF:
            segments.append(check_segment(full, name, int(match.group(1))))
    commit = check_commit(os.path.join(state_dir, "commit"))
    findings = 0
    for segment in segments:
        findings += len(segment["problems"]) + len(segment["index_findings"])
        findings += 1 if segment["torn"] else 0
        findings += 1 if segment["impossible_length"] else 0
    findings += 1 if commit["present"] and commit["problem"] else 0
    totals = {
        "segments": len(segments),
        "frames": sum(segment["frames"] for segment in segments),
        "torn": sum(1 for segment in segments if segment["torn"]),
        "impossible_length": sum(1 for segment in segments if segment["impossible_length"]),
        "bad_headers": sum(1 for segment in segments if segment["problems"]),
    }
    return {
        "format": "agentforge.sensor.spool_frames_check",
        "version": 1,
        "state_dir": state_dir,
        "totals": totals,
        "segments": segments,
        "commit": commit,
        "findings": findings,
        "status": "ok" if findings == 0 else "findings",
    }


def main(argv):
    state_dir = None
    arguments = list(argv)
    while arguments:
        argument = arguments.pop(0)
        if argument in ("--help", "-h"):
            sys.stdout.write(__doc__)
            return 0
        if argument == "--state-dir" and arguments:
            state_dir = arguments.pop(0)
        else:
            sys.stderr.write("spool_frames_check: unknown or incomplete argument: %s\n" % argument)
            sys.stderr.write("usage: python3 -I spool_frames_check.py --state-dir DIR\n")
            return 2
    if state_dir is None:
        sys.stderr.write("spool_frames_check: --state-dir is required\n")
        return 2
    try:
        report = run(state_dir)
    except Unreadable as error:
        sys.stderr.write("spool_frames_check: %s\n" % error)
        return 2
    json.dump(report, sys.stdout, indent=2)
    sys.stdout.write("\n")
    return 0 if report["findings"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
